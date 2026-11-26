// Imports made in the app: a recipe page (its schema.org Recipe data, or the page text read by Workers AI)
// and a photo of a cookbook page or recipe card (read by Workers AI). Through the Claude connector,
// Claude reads links and photos itself and only falls back to readPage when it can't open a page.
import { BROWSER_UA, validUrl } from './recipes.js';
import { fail } from './util.js';

const MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';

// ---------- a recipe page ----------

// { recipe, how: 'schema' | 'ai' } where recipe has the fields createRecipe takes, plus image_url.
export async function readPage(env, url) {
  const u = validUrl(url);
  if (!u) throw fail('That is not a web link');
  let res;
  try {
    res = await fetch(u, { redirect: 'follow', headers: {
      'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9',
    } });
  } catch {
    throw fail("Couldn't reach that site");
  }
  if (!res.ok) throw fail(res.status === 403 || res.status === 401 ? 'That site blocks apps from reading its recipes' : `That page returned an error (${res.status})`, 422);
  const html = (await res.text()).slice(0, 4_000_000);
  const finalUrl = res.url || u;
  const site = siteName(html, finalUrl);

  const ld = schemaRecipe(html);
  if (ld) {
    const r = fromSchema(ld, finalUrl);
    if (r.ingredients.length && r.steps.length) return { recipe: { ...r, source_name: r.source_name || site, source_url: finalUrl }, how: 'schema' };
  }
  if (!env.AI) throw fail("Couldn't find a recipe on that page", 422);
  const text = pageText(html);
  if (text.length < 200) throw fail("Couldn't find a recipe on that page", 422);
  const r = await ask(env, [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `Web page: ${finalUrl}\n\n${text.slice(0, 60000)}` },
  ]);
  if (!r.is_recipe) throw fail("Couldn't find a recipe on that page", 422);
  return { recipe: { ...fromAi(r), source_name: site, source_url: finalUrl, image_url: ogImage(html, finalUrl) }, how: 'ai' };
}

function siteName(html, url) {
  const og = meta(html, 'og:site_name');
  if (og) return og;
  const host = new URL(url).hostname.replace(/^www\./, '');
  return host;
}

function meta(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop.replace(/[:.]/g, '\\$&')}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  const content = tag && tag.match(/content=["']([^"']*)["']/i)?.[1];
  return content ? decode(content).trim() : null;
}

const ogImage = (html, base) => { const v = meta(html, 'og:image'); try { return v ? new URL(v, base).href : null; } catch { return null; } };

// The first schema.org Recipe in the page's JSON-LD blocks.
function schemaRecipe(html) {
  for (const m of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(m[1].trim().replace(/[\u0000-\u001f]+/g, ' ')); } catch { continue; }
    const found = findRecipe(data, 0);
    if (found) return found;
  }
  return null;
}

function findRecipe(node, depth) {
  if (!node || typeof node !== 'object' || depth > 6) return null;
  if (Array.isArray(node)) { for (const n of node) { const r = findRecipe(n, depth + 1); if (r) return r; } return null; }
  const type = [].concat(node['@type'] || []);
  if (type.some((t) => String(t).toLowerCase() === 'recipe')) return node;
  for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item']) {
    const r = findRecipe(node[k], depth + 1);
    if (r) return r;
  }
  return null;
}

function fromSchema(ld, base) {
  const steps = [];
  const walk = (x) => {
    if (!x) return;
    if (typeof x === 'string') {
      const t = clean(x);
      // One long block: split into paragraphs or numbered lines when the page gives no steps.
      const parts = t.includes('\n') ? t.split(/\n+/) : t.length > 500 ? t.split(/(?<=\.)\s+(?=[A-Z])/) : [t];
      for (const p of parts.map((s) => s.trim()).filter(Boolean)) steps.push(p);
      return;
    }
    if (Array.isArray(x)) return void x.forEach(walk);
    const type = [].concat(x['@type'] || []).join(' ');
    if (/HowToSection/i.test(type)) {
      if (x.name) steps.push(`# ${clean(x.name)}`);
      return void walk(x.itemListElement);
    }
    if (x.itemListElement) return void walk(x.itemListElement);
    walk(x.text || x.name);
  };
  walk(ld.recipeInstructions);
  const yields = [].concat(ld.recipeYield || []).map((y) => clean(String(y)));
  const yieldText = yields.sort((a, b) => b.length - a.length)[0] || null;
  // "4 dozen cookies" is a batch, not 4 servings; "Serves 4", "4 servings" and "Makes 16" are servings.
  const batch = yieldText && !/serv|people|person|portion/i.test(yieldText) && /[a-z]{3,}/i.test(yieldText.replace(/makes|yields?|about|approx\.?|approximately/gi, ''));
  const servings = batch ? null : yields.map((y) => parseFloat(y)).find((n) => n > 0) || null;
  const tags = [...[].concat(ld.recipeCategory || []), ...[].concat(ld.recipeCuisine || [])]
    .flatMap((t) => String(t).split(','))
    .map((t) => clean(t).toLowerCase())
    .filter((t) => t && t.length <= 24);
  const authors = [].concat(ld.author || []).map((a) => (typeof a === 'string' ? a : a?.name)).filter(Boolean);
  return {
    title: clean(ld.name || ld.headline || ''),
    description: clean(ld.description || '') || null,
    author: authors.length ? clean(authors.join(', ')) : null,
    source_name: clean(ld.publisher?.name || '') || null,
    servings, yield_text: yieldText && !/^\d+(\.\d+)?$/.test(yieldText) ? yieldText : null,
    prep_min: duration(ld.prepTime), cook_min: duration(ld.cookTime), total_min: duration(ld.totalTime),
    ingredients: [].concat(ld.recipeIngredient || ld.ingredients || []).map((s) => clean(String(s))).filter(Boolean),
    steps, tags: [...new Set(tags)].slice(0, 6), image_url: imageOf(ld.image, base),
  };
}

function imageOf(img, base) {
  const first = [].concat(img || [])[0];
  const url = typeof first === 'string' ? first : first?.url || first?.contentUrl;
  try { return url ? new URL(url, base).href : null; } catch { return null; }
}

// ISO 8601 "PT1H15M" -> 75.
function duration(v) {
  const m = String(v || '').match(/^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+)S)?)?$/i);
  if (!m) return null;
  const total = (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0) + Math.round((+m[4] || 0) / 60);
  return total > 0 ? Math.round(total) : null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', frac12: '½', frac14: '¼', frac34: '¾', deg: '°', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', eacute: 'é', egrave: 'è' };
function decode(s) {
  return String(s).replace(/&(#x?[0-9a-f]+|[a-z]+\d*);/gi, (all, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1); return Number.isFinite(n) ? String.fromCodePoint(n) : all; }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

// Text out of HTML, keeping line breaks from block tags.
function clean(s) {
  return decode(decode(String(s ?? ''))
    .replace(/<br\s*\/?>|<\/(p|li|div|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function pageText(html) {
  const body = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe|aside)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  return clean(body).split('\n').filter((l) => l.length > 1).join('\n');
}

// ---------- a photo ----------

// bytes: a JPEG/PNG/WebP of a cookbook page, recipe card or screenshot.
export async function readPhoto(env, bytes, type) {
  if (!env.AI) throw fail('Photo import is not set up', 501);
  const b64 = toBase64(new Uint8Array(bytes));
  const r = await ask(env, [
    { role: 'system', content: `${SYSTEM}\nThe user photographed a recipe (a cookbook page, a handwritten card, a magazine or a screenshot). Transcribe it faithfully; if the page holds more than one recipe, take the most complete one. If a cookbook title or page number is visible, put it in source_name ("Salt Fat Acid Heat, p. 214").` },
    { role: 'user', content: [{ type: 'text', text: 'Read the recipe in this photo.' }, { type: 'image_url', image_url: { url: `data:${type};base64,${b64}` } }] },
  ]);
  if (!r.is_recipe) throw fail("Couldn't read a recipe in that photo. Try a sharper, straight-on shot.", 422);
  return { ...fromAi(r), source_name: r.source_name || null };
}

function toBase64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}

// ---------- the model ----------

const SYSTEM = `You extract recipes into JSON. Copy ingredient lines and steps exactly as written: keep every quantity, unit and note, never invent or convert amounts. One ingredient per line ("1 1/2 cups all-purpose flour, sifted"). One step per instruction paragraph, without step numbers. If ingredients or steps are grouped under headings ("For the sauce"), keep the groups. Times are whole minutes. tags: 2 to 5 short lowercase words a cook would filter by (course, cuisine, main ingredient, e.g. "dinner", "italian", "chicken"). If there is no recipe, set is_recipe to false.`;

// The shape the model writes. (Strict JSON-schema decoding made image reads take minutes, so the shape is asked for in words.)
const SHAPE = `Reply with only a JSON object, no other text:
{"is_recipe": true, "title": "", "description": "", "source_name": "", "author": "", "servings": 4, "yield_text": "",
 "prep_min": 0, "cook_min": 0, "total_min": 0,
 "ingredients": [{"section": "", "items": ["1 cup flour"]}], "steps": [{"section": "", "items": ["Heat the oven to 350°F."]}],
 "notes": "", "tags": ["dinner"]}
Leave a field empty ("" or 0) when the recipe doesn't say. Use one group with an empty section when there are no headings.`;

async function ask(env, messages) {
  messages = [{ ...messages[0], content: `${messages[0].content}\n\n${SHAPE}` }, ...messages.slice(1)];
  let out;
  try {
    out = await env.AI.run(MODEL, { messages, max_tokens: 4096, temperature: 0 });
  } catch (err) {
    console.error('ai', err);
    throw fail('The recipe reader is busy. Try again in a minute.', 503);
  }
  let r = out?.response ?? out?.choices?.[0]?.message?.content ?? out;
  if (typeof r === 'string') {
    const body = r.slice(r.indexOf('{'), r.lastIndexOf('}') + 1);
    try { r = JSON.parse(body); } catch { throw fail("Couldn't read a recipe there", 422); }
  }
  return r || {};
}

function fromAi(r) {
  const groups = (g) => (Array.isArray(g) ? g.flatMap((x) => [...(x.section ? [`# ${x.section}`] : []), ...(x.items || [])]) : []);
  const n = (v) => (+v > 0 ? +v : null);
  return {
    title: r.title, description: r.description || null, author: r.author || null,
    servings: n(r.servings), yield_text: r.yield_text || null,
    prep_min: n(r.prep_min), cook_min: n(r.cook_min), total_min: n(r.total_min),
    ingredients: groups(r.ingredients), steps: groups(r.steps), notes: r.notes || null, tags: r.tags || [],
  };
}
