// Recipes: cleaning what comes in (app, link import, photo import, Claude), storing, reading back.
import { servingsOf } from '../public/js/kitchen.js';
import { randomHex } from './util.js';

const str = (v, max) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, max) : null; };
const para = (v, max) => { const s = String(v ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(); return s ? s.slice(0, max) : null; };
const mins = (v) => (v === '' || v == null || isNaN(+v) || +v <= 0 ? null : Math.min(60 * 24 * 14, Math.round(+v)));
const pos = (v) => (+v > 0 && +v < 1000 ? +v : null);

export function validUrl(v) {
  try {
    const u = new URL(String(v || '').trim());
    return /^https?:$/.test(u.protocol) ? u.href.slice(0, 1000) : null;
  } catch { return null; }
}

// Lines from anywhere: a string with one line per row, or an array of strings ("# For the sauce" is a heading),
// { text }, { section }, or groups { section, items: [...] }. Out: [{ text } | { section }].
export function lines(input, { steps = false } = {}) {
  const out = [];
  const add = (x) => {
    if (x == null) return;
    if (typeof x === 'string' || typeof x === 'number') {
      let s = String(x).replace(/\s+/g, ' ').trim();
      if (!s) return;
      const h = s.match(/^#+\s*(.+?):?$/);
      if (h) return void out.push({ section: h[1].slice(0, 120) });
      if (steps) s = s.replace(/^(?:step\s*)?\d{1,2}[.):]\s+/i, ''); // "1. ", "Step 2: "
      else s = s.replace(/^[-•*▢□☐]\s*/, ''); // bullets and checkboxes from copied lists
      if (s) out.push({ text: s.slice(0, 2000) });
      return;
    }
    if (Array.isArray(x)) return void x.forEach(add);
    if (Array.isArray(x.items)) {
      const name = str(x.section ?? x.name, 120);
      if (name) out.push({ section: name });
      return void x.items.forEach(add);
    }
    if (x.section) out.push({ section: str(x.section, 120) });
    else if (x.text) add(String(x.text));
  };
  if (Array.isArray(input)) input.forEach(add);
  else String(input ?? '').split('\n').forEach(add);
  // A heading with nothing under it says nothing.
  return out.filter((l, i) => !l.section || (out[i + 1] && out[i + 1].text)).slice(0, 400);
}

export function tagList(v) {
  const raw = Array.isArray(v) ? v : String(v ?? '').split(',');
  const out = [];
  for (const t of raw) {
    const s = String(t ?? '').toLowerCase().replace(/^#/, '').replace(/\s+/g, ' ').trim().slice(0, 32);
    if (s && !out.includes(s)) out.push(s);
  }
  return out.slice(0, 16);
}

// Columns for whatever the body carries (a partial update leaves the rest alone).
export function fields(b) {
  const f = {};
  if ('title' in b) f.title = str(b.title, 200);
  if ('description' in b) f.description = para(b.description, 2000);
  if ('notes' in b) f.notes = para(b.notes, 8000);
  for (const k of ['source_name', 'author', 'yield_text']) if (k in b) f[k] = str(b[k], 200);
  if ('source_url' in b) f.source_url = validUrl(b.source_url);
  if ('servings' in b) f.servings = pos(b.servings);
  for (const k of ['prep_min', 'cook_min', 'total_min']) if (k in b) f[k] = mins(b[k]);
  if ('ingredients' in b) f.ingredients = JSON.stringify(lines(b.ingredients));
  if ('steps' in b) f.steps = JSON.stringify(lines(b.steps, { steps: true }));
  if ('tags' in b) f.tags = JSON.stringify(tagList(b.tags));
  if ('favorite' in b) f.favorite = b.favorite ? 1 : 0;
  if (f.servings == null && 'yield_text' in b && !('servings' in b && b.servings) && !isBatch(b.yield_text)) f.servings = pos(servingsOf(b.yield_text || ''));
  return f;
}

// "Makes 24 cookies" or "One 9-inch loaf" is a batch, not servings; "Serves 4", "4 servings" and "Makes 16" are servings.
export const isBatch = (y) => !!y && !/serv|people|person|portion/i.test(y) && /[a-z]{3,}/i.test(String(y).replace(/makes|yields?|about|approx\.?|approximately/gi, ''));

const LIST_SQL = `SELECT r.*, p.name AS added_by_name,
    (SELECT COUNT(*) FROM cooks c WHERE c.recipe_id = r.id) AS cooked_count,
    (SELECT MAX(at) FROM cooks c WHERE c.recipe_id = r.id) AS last_cooked
  FROM recipes r LEFT JOIN profiles p ON p.id = r.added_by`;

export function view(r) {
  if (!r) return null;
  return {
    id: r.id, title: r.title, description: r.description, source_name: r.source_name, source_url: r.source_url, author: r.author,
    image: r.image ? `/img/${r.image}` : null, scan: r.scan ? `/img/${r.scan}` : null,
    servings: r.servings, yield_text: r.yield_text, prep_min: r.prep_min, cook_min: r.cook_min, total_min: r.total_min,
    ingredients: JSON.parse(r.ingredients || '[]'), steps: JSON.parse(r.steps || '[]'), notes: r.notes, tags: JSON.parse(r.tags || '[]'),
    favorite: !!r.favorite, added_by: r.added_by_name || null, added_via: r.added_via,
    cooked_count: r.cooked_count || 0, last_cooked: r.last_cooked || null, created_at: r.created_at, updated_at: r.updated_at,
  };
}

export async function listRecipes(env) {
  const { results } = await env.DB.prepare(`${LIST_SQL} ORDER BY r.created_at DESC`).all();
  return results.map(view);
}

export async function getRecipe(env, id) {
  return view(await env.DB.prepare(`${LIST_SQL} WHERE r.id = ?`).bind(+id).first());
}

export async function findByUrl(env, url) {
  const u = validUrl(url);
  if (!u) return null;
  const bare = u.replace(/[?#].*$/, '').replace(/\/$/, '');
  // The same page with any query string: every string that starts with `bare?` sorts between `bare?` and `bare@`.
  const row = await env.DB.prepare('SELECT id FROM recipes WHERE source_url IN (?, ?, ?) OR (source_url >= ? AND source_url < ?) LIMIT 1')
    .bind(u, bare, `${bare}/`, `${bare}?`, `${bare}@`).first();
  return row ? row.id : null;
}

// b: recipe fields. Returns the new id. Throws { status: 400 } without a title.
export async function createRecipe(env, b, { by = null, via = 'app' } = {}) {
  const f = fields(b);
  if (!f.title) throw Object.assign(new Error('Give the recipe a title'), { status: 400 });
  const now = Date.now();
  const cols = { ...f, added_by: by, added_via: via, created_at: now, updated_at: now };
  const keys = Object.keys(cols);
  const row = await env.DB.prepare(`INSERT INTO recipes (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING id`)
    .bind(...keys.map((k) => cols[k])).first();
  if (b.image_url) await saveRemoteImage(env, row.id, b.image_url).catch((e) => console.warn('image', e.message));
  return row.id;
}

export async function updateRecipe(env, id, b) {
  const f = fields(b);
  if ('title' in f && !f.title) throw Object.assign(new Error('Give the recipe a title'), { status: 400 });
  const keys = Object.keys(f);
  if (keys.length) {
    const r = await env.DB.prepare(`UPDATE recipes SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .bind(...keys.map((k) => f[k]), Date.now(), +id).run();
    if (!r.meta.changes) throw Object.assign(new Error('No such recipe'), { status: 404 });
  }
  if (b.image_url) await saveRemoteImage(env, +id, b.image_url);
  if (b.image_url === null || b.remove_image) await setImage(env, +id, 'image', null);
}

export async function deleteRecipe(env, id) {
  const r = await env.DB.prepare('DELETE FROM recipes WHERE id = ? RETURNING image, scan').bind(+id).first();
  if (!r) return false;
  const keys = [r.image, r.scan].filter(Boolean);
  if (keys.length) await env.PHOTOS.delete(keys);
  return true;
}

export async function markCooked(env, id, pid, servings) {
  await env.DB.prepare('INSERT INTO cooks (recipe_id, profile_id, servings, at) SELECT id, ?, ?, ? FROM recipes WHERE id = ?')
    .bind(pid, pos(servings), Date.now(), +id).run();
}

// ---------- photos ----------

const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
const MAX_IMAGE = 12 * 1024 * 1024;

// field: 'image' (the dish) or 'scan' (the page it came from). bytes null removes it.
export async function setImage(env, id, field, bytes, type) {
  const old = await env.DB.prepare(`SELECT ${field} AS k FROM recipes WHERE id = ?`).bind(+id).first();
  if (!old) throw Object.assign(new Error('No such recipe'), { status: 404 });
  let key = null;
  if (bytes) {
    const ext = TYPES[type];
    if (!ext) throw Object.assign(new Error('Use a JPEG, PNG or WebP photo'), { status: 400 });
    if (bytes.byteLength > MAX_IMAGE) throw Object.assign(new Error('That photo is too large (12 MB max)'), { status: 413 });
    ({ bytes, type } = await fit(env, bytes, type, field === 'scan' ? 2000 : 1600));
    key = `${field}/${id}-${randomHex(6)}.${TYPES[type]}`;
    await env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' } });
  }
  await env.DB.prepare(`UPDATE recipes SET ${field} = ?, updated_at = ? WHERE id = ?`).bind(key, Date.now(), +id).run();
  if (old.k) await env.PHOTOS.delete(old.k);
  return key;
}

// Recipe sites often serve 4000-pixel photos; keep at most `max` pixels wide (free: .info; a resize counts
// as one Images transformation). On any trouble, keep the original.
async function fit(env, bytes, type, max) {
  if (!env.IMAGES || type === 'image/gif') return { bytes, type };
  try {
    const info = await env.IMAGES.info(new Blob([bytes]).stream());
    if (!(info.width > max) && bytes.byteLength < 600_000) return { bytes, type };
    const out = await env.IMAGES.input(new Blob([bytes]).stream())
      .transform({ width: Math.min(max, info.width || max), fit: 'scale-down' })
      .output({ format: 'image/jpeg', quality: 82 });
    return { bytes: await out.response().arrayBuffer(), type: 'image/jpeg' };
  } catch (err) {
    console.warn('resize', err.message);
    return { bytes, type };
  }
}

export async function saveRemoteImage(env, id, url) {
  const u = validUrl(url);
  if (!u) throw new Error('Bad image URL');
  const res = await fetch(u, { headers: { 'User-Agent': BROWSER_UA, Accept: 'image/avif,image/webp,image/jpeg,image/png,*/*;q=0.5' } });
  if (!res.ok) throw new Error(`Image fetch failed (${res.status})`);
  const type = (res.headers.get('Content-Type') || '').split(';')[0].trim();
  const bytes = await res.arrayBuffer();
  return setImage(env, id, 'image', bytes, type);
}

export const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
