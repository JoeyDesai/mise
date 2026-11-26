// Search across the book, shared by the app and the Claude connector.
// Every word has to match somewhere (title, tag, source, ingredient, notes or steps); title hits rank first.
// "quoted phrases" stay together; tag:soup and source:"smitten kitchen" filter.

const FIELDS = [
  ['title', 10], ['tag', 6], ['source', 5], ['ingredient', 4], ['description', 2], ['notes', 2], ['step', 1],
];

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function terms(query) {
  const out = { words: [], tag: [], source: [] };
  for (const m of fold(query).matchAll(/(?:(tag|source):)?(?:"([^"]+)"|(\S+))/g)) {
    const t = (m[2] || m[3] || '').trim();
    if (t) (m[1] ? out[m[1]] : out.words).push(t);
  }
  return out;
}

function texts(r) {
  return {
    title: [fold(r.title)],
    tag: (r.tags || []).map(fold),
    source: [fold(r.source_name), fold(r.author), fold(r.source_url && r.source_url.replace(/^https?:\/\/(www\.)?/, ''))].filter(Boolean),
    ingredient: (r.ingredients || []).filter((l) => l.text).map((l) => fold(l.text)),
    description: [fold(r.description)],
    notes: [fold(r.notes)],
    step: (r.steps || []).filter((l) => l.text).map((l) => fold(l.text)),
  };
}

// Plural-tolerant: "tomatoes" finds "tomato" and the other way round.
const stem = (w) => (w.length > 4 ? w.replace(/(es|s)$/, '') : w);

// [{ recipe, score, why }] best first; why says where a non-title word matched ("ingredient: 2 lemons").
export function searchRecipes(list, query) {
  const t = terms(query);
  if (!t.words.length && !t.tag.length && !t.source.length) return list.map((recipe) => ({ recipe, score: 0, why: null }));
  const out = [];
  for (const recipe of list) {
    const x = texts(recipe);
    if (t.tag.some((tag) => !x.tag.some((v) => v === tag || v.includes(tag)))) continue;
    if (t.source.some((s) => !x.source.some((v) => v.includes(s)))) continue;
    let score = 0;
    let why = null;
    let all = true;
    for (const w of t.words) {
      const s = stem(w);
      let best = 0;
      for (const [field, weight] of FIELDS) {
        const hit = x[field].find((v) => v.includes(s));
        if (hit && weight > best) {
          best = weight;
          if (field !== 'title' && (!why || why.weight < weight)) {
            const original = field === 'ingredient' ? recipe.ingredients.filter((l) => l.text).find((l) => fold(l.text) === hit)?.text : null;
            why = { field, text: original || null, weight };
          }
          if (field === 'title') break;
        }
      }
      if (!best) { all = false; break; }
      score += best;
    }
    if (!all) continue;
    out.push({ recipe, score: score + (recipe.favorite ? 1 : 0), why: why && why.weight < 10 ? { field: why.field, text: why.text } : null });
  }
  return out.sort((a, b) => b.score - a.score || a.recipe.title.localeCompare(b.recipe.title));
}
