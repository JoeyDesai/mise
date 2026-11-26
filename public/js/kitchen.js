// Recipe math shared by the app and the Worker: read ingredient lines, scale them, find timers in steps.
// An ingredient line stays as written ("1 1/2 cups flour, sifted"); parse() pulls the amount out at render time.

const FRACTIONS = { '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' };
const NUM = String.raw`\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?|\.\d+`;

// Canonical unit -> spellings. kind: how it converts when scaled.
const UNITS = {
  tsp: { words: ['teaspoons', 'teaspoon', 'tsps', 'tsp', 't'], kind: 'vol', tsp: 1 },
  tbsp: { words: ['tablespoons', 'tablespoon', 'tbsps', 'tbsp', 'tbls', 'tbl', 'tbs', 'T'], kind: 'vol', tsp: 3 },
  cup: { words: ['cups', 'cup', 'c'], kind: 'vol', tsp: 48, plural: 'cups' },
  'fl oz': { words: ['fluid ounces', 'fluid ounce', 'fl. oz.', 'fl oz', 'fl. oz'] },
  pint: { words: ['pints', 'pint', 'pt'], plural: 'pints' },
  quart: { words: ['quarts', 'quart', 'qt'], plural: 'quarts' },
  gallon: { words: ['gallons', 'gallon', 'gal'], plural: 'gallons' },
  ml: { words: ['milliliters', 'milliliter', 'millilitres', 'millilitre', 'ml', 'mL'], kind: 'ml', ml: 1 },
  l: { words: ['liters', 'liter', 'litres', 'litre', 'l', 'L'], kind: 'ml', ml: 1000 },
  oz: { words: ['ounces', 'ounce', 'oz'], kind: 'oz', oz: 1 },
  lb: { words: ['pounds', 'pound', 'lbs', 'lb'], kind: 'oz', oz: 16 },
  g: { words: ['grams', 'gram', 'gr', 'g'], kind: 'g', g: 1 },
  kg: { words: ['kilograms', 'kilogram', 'kilos', 'kilo', 'kg'], kind: 'g', g: 1000 },
  pinch: { words: ['pinches', 'pinch'], plural: 'pinches' },
  dash: { words: ['dashes', 'dash'], plural: 'dashes' },
  clove: { words: ['cloves', 'clove'], plural: 'cloves' },
  can: { words: ['cans', 'can'], plural: 'cans' },
  stick: { words: ['sticks', 'stick'], plural: 'sticks' },
  slice: { words: ['slices', 'slice'], plural: 'slices' },
  sprig: { words: ['sprigs', 'sprig'], plural: 'sprigs' },
  bunch: { words: ['bunches', 'bunch'], plural: 'bunches' },
  handful: { words: ['handfuls', 'handful'], plural: 'handfuls' },
  package: { words: ['packages', 'package', 'pkgs', 'pkg'], plural: 'packages' },
  jar: { words: ['jars', 'jar'], plural: 'jars' },
  head: { words: ['heads', 'head'], plural: 'heads' },
  piece: { words: ['pieces', 'piece'], plural: 'pieces' },
};
const SPELLINGS = Object.entries(UNITS)
  .flatMap(([unit, u]) => u.words.map((w) => [w, unit]))
  .sort((a, b) => b[0].length - a[0].length);
// Single letters only count in their usual case (t = tsp, T = tbsp, c = cup) and must stand alone.
const unitRe = new RegExp(`^(${SPELLINGS.map(([w]) => w.replace(/\./g, '\\.')).join('|')})(?![a-z])\\.?\\s*`, 'i');

const tidy = (s) => String(s ?? '').replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, (c, i, all) => (/\d/.test(all[i - 1] || '') ? ' ' : '') + FRACTIONS[c]).replace(/⁄/g, '/').replace(/\s+/g, ' ').trim();

function value(s) {
  s = s.trim();
  const mixed = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return +mixed[1] + mixed[2] / mixed[3];
  const frac = s.match(/^(\d+)\/(\d+)$/);
  if (frac) return frac[2] > 0 ? frac[1] / frac[2] : null;
  return +s;
}

function unitOf(spelled) {
  const exact = SPELLINGS.find(([w]) => w === spelled);
  if (exact) return exact[1];
  const lower = spelled.toLowerCase();
  if (lower === 't' || lower === 'c' || lower === 'l') return null; // single letters only in their own case
  return (SPELLINGS.find(([w]) => w.toLowerCase() === lower) || [])[1] || null;
}

// "1 1/2 cups flour, sifted" -> { q: 1.5, q2: null, unit: 'cup', name: 'flour, sifted' }
export function parse(text) {
  const s = tidy(text);
  const m = s.match(new RegExp(`^(${NUM})(?:\\s*(?:-|–|to)\\s*(${NUM}))?\\s*`));
  if (!m) return { q: null, q2: null, unit: null, name: s };
  let rest = s.slice(m[0].length);
  let unit = null;
  const u = rest.match(unitRe);
  if (u) {
    unit = unitOf(u[1].replace(/\.$/, ''));
    if (unit) rest = rest.slice(u[0].length);
  }
  rest = rest.replace(/^of\s+/i, '');
  return { q: value(m[1]), q2: m[2] ? value(m[2]) : null, unit, name: rest };
}

// ---------- numbers ----------

const NICE = [0, 1 / 8, 1 / 4, 1 / 3, 3 / 8, 1 / 2, 5 / 8, 2 / 3, 3 / 4, 7 / 8, 1];
const NICE_TEXT = ['', '1/8', '1/4', '1/3', '3/8', '1/2', '5/8', '2/3', '3/4', '7/8', ''];

function nearestFraction(n) {
  const whole = Math.floor(n);
  const f = n - whole;
  let best = 0;
  for (let i = 1; i < NICE.length; i++) if (Math.abs(NICE[i] - f) < Math.abs(NICE[best] - f)) best = i;
  return { whole: whole + (best === NICE.length - 1 ? 1 : 0), part: NICE_TEXT[best], err: Math.abs(NICE[best] - f) / Math.max(n, 0.01) };
}

// A quantity the way a cook writes it: 1 1/2, 2/3, 12, 250.
export function fmtNumber(n, metric = false) {
  if (n == null || !isFinite(n)) return '';
  if (metric) return n >= 100 ? String(Math.round(n / 5) * 5) : n >= 10 ? String(Math.round(n)) : String(Math.round(n * 10) / 10);
  if (n >= 20) return String(Math.round(n));
  if (n >= 10) return String(Math.round(n * 2) / 2).replace('.5', ' 1/2');
  const { whole, part } = nearestFraction(n);
  if (!whole && !part) return n > 0 ? '1/8' : '0';
  return [whole || '', part].filter(Boolean).join(' ');
}

// How cleanly a number reads as a kitchen fraction (lower is better).
const roughness = (n) => (n >= 10 ? 0 : nearestFraction(n).err);

function unitLabel(unit, n) {
  const u = UNITS[unit];
  if (!u) return unit || '';
  return u.plural && n > 1 ? u.plural : unit;
}

// Scaled volumes, weights and metric amounts move to the unit that reads best: 6 tsp -> 2 tbsp, 20 oz -> 1 1/4 lb.
function bestUnit(unit, n) {
  const u = UNITS[unit];
  if (!u || !u.kind) return { unit, n };
  if (u.kind === 'vol') {
    const tsp = n * u.tsp;
    const options = [['cup', 48, 0.25], ['tbsp', 3, 1], ['tsp', 1, 0]]
      .filter(([, size, min]) => tsp / size >= min - 1e-9)
      .map(([name, size]) => ({ unit: name, n: tsp / size }));
    const clean = options.filter((o) => roughness(o.n) < 0.04 && o.n <= (o.unit === 'tsp' ? 6 : o.unit === 'tbsp' ? 8 : Infinity));
    const same = clean.find((o) => o.unit === unit);
    if (same && !(unit === 'tsp' && same.n >= 3) && !(unit === 'tbsp' && same.n >= 8)) return same;
    return clean[0] || { unit, n };
  }
  if (u.kind === 'oz') { const oz = n * u.oz; return oz >= 16 ? { unit: 'lb', n: oz / 16 } : { unit: 'oz', n: oz }; }
  if (u.kind === 'g') { const g = n * u.g; return g >= 1000 ? { unit: 'kg', n: g / 1000 } : { unit: 'g', n: g }; }
  if (u.kind === 'ml') { const ml = n * u.ml; return ml >= 1000 ? { unit: 'l', n: ml / 1000 } : { unit: 'ml', n: ml }; }
  return { unit, n };
}

// The amount part of an ingredient at a scale, e.g. "1 1/2 cups" or "2–3". Empty when the line has no amount.
export function amount(ing, factor = 1) {
  if (ing.q == null) return '';
  let { unit } = ing;
  let q = ing.q * factor;
  let q2 = ing.q2 != null ? ing.q2 * factor : null;
  if (factor !== 1 && unit && q2 == null) ({ unit, n: q } = bestUnit(unit, q));
  const metric = ['g', 'kg', 'ml', 'l'].includes(unit) && q >= 10;
  const nums = fmtNumber(q, metric) + (q2 != null ? `–${fmtNumber(q2, metric)}` : '');
  return unit ? `${nums} ${unitLabel(unit, q2 ?? q)}` : nums;
}

// The full line at a scale: { amount, name }.
export function scaleLine(text, factor = 1) {
  const p = parse(text);
  if (p.q == null) return { amount: '', name: p.name };
  if (factor === 1) return { amount: amount(p), name: p.name };
  // Amounts later in the line scale too ("plus 1 Tbsp. (200 g) flour"), but not a package size: "2 (15 oz) cans".
  const pack = p.name.match(/^\([^)]*\)\s*(?=(?:cans?|packages?|pkgs?|jars?|bags?|box(?:es)?|cartons?|bottles?|containers?|tins?|pouch(?:es)?|blocks?|sticks?|envelopes?)\b)/i);
  const keep = pack ? pack[0] : '';
  return { amount: amount(p, factor), name: keep + scaleStep(p.name.slice(keep.length), factor).map((x) => x.text).join('') };
}

// ---------- quantities inside step text ----------

const STEP_UNITS = SPELLINGS.filter(([w, u]) => UNITS[u].kind && (w.length > 1 || w === 'g')).map(([w]) => w.replace(/\./g, '\\.'));
const stepAmountRe = new RegExp(`(?<![\\d/.])(${NUM})(?:\\s*(?:-|–|to)\\s*(${NUM}))?\\s*(${STEP_UNITS.join('|')})(?![a-z])`, 'gi');

// Step text split into plain and scaled parts: [{ text }, { text, scaled: true }].
export function scaleStep(text, factor = 1) {
  const s = tidy(text);
  if (factor === 1) return [{ text: s }];
  const out = [];
  let last = 0;
  for (const m of s.matchAll(stepAmountRe)) {
    const unit = unitOf(m[3]);
    if (!unit) continue;
    out.push({ text: s.slice(last, m.index) });
    out.push({ text: amount({ q: value(m[1]), q2: m[2] ? value(m[2]) : null, unit }, factor), scaled: true });
    last = m.index + m[0].length;
  }
  out.push({ text: s.slice(last) });
  return out.filter((p) => p.text);
}

// ---------- timers ----------

const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, sixty: 60, ninety: 90, half: 0.5 };
const DUR = String.raw`(\d+(?:\.\d+)?|\d+\/\d+|${Object.keys(WORDS).join('|')})`;
const durRe = new RegExp(`(?<![\\w])${DUR}(?:\\s*(?:-|–|to|or)\\s*${DUR})?\\s*(?:more\\s+|additional\\s+|extra\\s+)?(hours?|hrs?|minutes?|mins?|seconds?|secs?)(?![a-z])`, 'gi');
const SECS = (unit) => (/^h/i.test(unit) ? 3600 : /^m/i.test(unit) ? 60 : 1);
const num = (s) => { const k = s.toLowerCase(); return k in WORDS ? WORDS[k] : value(s); };

// Durations in a step, for one-tap timers: [{ seconds, max, label, index }].
// "25 to 30 minutes" starts at 25 (check early); "1 hour 15 minutes" is one timer.
export function findTimers(text) {
  const s = tidy(text);
  const found = [];
  for (const m of s.matchAll(durRe)) {
    const lo = num(m[1]) * SECS(m[3]);
    const hi = m[2] ? num(m[2]) * SECS(m[3]) : null;
    if (!(lo > 0)) continue;
    const prev = found[found.length - 1];
    const gap = prev ? s.slice(prev.end, m.index) : null;
    // "1 hour and 15 minutes", "1 hour, 15 minutes": add to the timer before it.
    if (prev && /^\s*(?:and|,)?\s*$/i.test(gap) && SECS(m[3]) < prev.unit && !prev.max) {
      prev.seconds += lo;
      prev.end = m.index + m[0].length;
      prev.label = clock(prev.seconds);
      continue;
    }
    found.push({ seconds: lo, max: hi, unit: SECS(m[3]), index: m.index, end: m.index + m[0].length, label: hi ? `${lo / SECS(m[3])}–${hi / SECS(m[3])} ${{ 3600: 'hr', 60: 'min', 1: 's' }[SECS(m[3])]}` : clock(lo) });
  }
  return found.filter((t) => t.seconds >= 10 && t.seconds <= 24 * 3600).map(({ seconds, max, label, index, end }) => ({ seconds, max, label, index, end }));
}

// 90 -> "1 min 30 s", 4500 -> "1 hr 15 min".
export function clock(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  return [h && `${h} hr`, m && `${m} min`, s && `${s} s`].filter(Boolean).join(' ') || '0 s';
}

// 754 -> "12:34", 3754 -> "1:02:34".
export function countdown(sec) {
  const t = Math.max(0, Math.ceil(sec));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

// ---------- which ingredients a step uses ----------

const DESCRIPTORS = new Set(('fresh freshly ground large small medium extra virgin whole dried chopped minced diced sliced grated shredded ' +
  'unsalted salted boneless skinless kosher fine coarse coarsely finely roughly thinly thick thin softened melted room temperature cold warm hot ' +
  'packed light dark plus divided about optional for the and or of to taste more needed serving garnish cut into inch pieces peeled seeded ' +
  'halved quartered trimmed rinsed drained cooked uncooked raw lean low sodium reduced fat free organic good quality store bought homemade ' +
  'pure ripe firm crushed toasted beaten lightly well large-ish heaping level scant generous').split(' '));
const singular = (w) => w.replace(/(ies)$/, 'y').replace(/(oes|ches|shes|sses)$/, (x) => x.slice(0, -2)).replace(/(?<!s)s$/, '');

function keywords(name) {
  const main = name.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[,;]/)[0];
  const words = main.match(/[a-z][a-z'-]+/g) || [];
  const kept = words.filter((w) => !DESCRIPTORS.has(w) && w.length > 2 && !UNITS[w] && !SPELLINGS.some(([s]) => s === w));
  return [...new Set(kept.map(singular))];
}

// For each step, the indexes of the ingredient lines it mentions.
export function stepIngredients(ingredients, steps) {
  const keys = ingredients.map((ing) => (ing.text ? keywords(parse(ing.text).name) : []));
  return steps.map((st) => {
    if (!st.text) return [];
    const words = new Set((st.text.toLowerCase().match(/[a-z][a-z'-]+/g) || []).map(singular));
    return keys.map((k, i) => (k.length && k.some((w) => words.has(w)) ? i : -1)).filter((i) => i >= 0);
  });
}

// ---------- servings ----------

// "Serves 4-6", "4 servings", "Makes 24 cookies" -> 4 / 24. Null if there's no number.
export function servingsOf(text) {
  const m = tidy(text).match(new RegExp(`(${NUM})`));
  return m ? value(m[1]) : null;
}

// Minutes as "1 hr 15 min".
export const minutes = (m) => (m ? clock(m * 60) : '');
