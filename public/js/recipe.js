// One recipe, ready to read or scale, with the way into cook mode.
import { store, byId, put, drop } from './store.js';
import { api, esc, $, toast, sheet, confirmSheet, day, hostOf } from './ui.js';
import { scaleLine, scaleStep, minutes } from './kitchen.js';
import { icon } from './icons.js';
import { topbar, go } from './app.js';

// Scale chosen per recipe, kept while the app is open (cook mode starts from it).
export const scales = new Map();

export const servingsText = (n) => (Math.round(n * 10) / 10).toString();

// The stepper's next value: whole servings when the recipe says how many it serves, else halves of the batch.
export function stepScale(r, factor, dir) {
  if (r.servings) {
    const now = r.servings * factor;
    const next = dir > 0 ? Math.floor(now + 1e-9) + 1 : Math.ceil(now - 1e-9) - 1;
    return Math.max(1, next) / r.servings;
  }
  return Math.max(0.5, factor + dir * 0.5);
}

export const scaleLabel = (r, f) => (r.servings ? `<b>${servingsText(r.servings * f)}</b> serving${r.servings * f === 1 ? '' : 's'}` : `<b>×${servingsText(f)}</b> batch`);

export function ingredientList(r, f) {
  return r.ingredients.map((l) => {
    if (l.section) return `<li class="sec">${esc(l.section)}</li>`;
    const s = scaleLine(l.text, f);
    return s.amount
      ? `<li><span class="amt ${f !== 1 ? 'scaled' : ''}">${esc(s.amount)}</span><span>${esc(s.name)}</span></li>`
      : `<li class="noamt"><span>${esc(s.name)}</span></li>`;
  }).join('');
}

export const stepHtml = (text, f) => scaleStep(text, f).map((p) => (p.scaled ? `<mark class="q">${esc(p.text)}</mark>` : esc(p.text))).join('');

const ingredientsHead = (f) => `Ingredients ${f !== 1 ? `<small>scaled ×${servingsText(f)}</small>` : ''}`;
const stepList = (r, f) => r.steps.map((l) => (l.section ? `<li class="sec">${esc(l.section)}</li>` : `<li><span>${stepHtml(l.text, f)}</span></li>`)).join('');

export async function recipeView(root, id, params) {
  let r = byId(id);
  if (!r) r = put(await api(`/api/recipes/${id}`));
  let f = scales.get(id) || 1;

  const draw = () => {
    const meta = [
      r.source_name || r.source_url ? `<div><span>Source</span><span>${r.source_url ? `<a href="${esc(r.source_url)}" target="_blank" rel="noopener">${esc(r.source_name || hostOf(r.source_url))}</a>` : esc(r.source_name)}</span></div>` : '',
      r.author ? `<div><span>By</span><span>${esc(r.author)}</span></div>` : '',
      r.prep_min ? `<div><span>Prep</span><span>${minutes(r.prep_min)}</span></div>` : '',
      r.cook_min ? `<div><span>Cook</span><span>${minutes(r.cook_min)}</span></div>` : '',
      r.total_min ? `<div><span>Total</span><span>${minutes(r.total_min)}</span></div>` : '',
      r.yield_text ? `<div><span>Makes</span><span>${esc(r.yield_text.replace(/^makes\s+/i, ''))}</span></div>` : r.servings ? `<div><span>Serves</span><span>${servingsText(r.servings)}</span></div>` : '',
    ].join('');
    const banner = params.get('imported') ? `<div class="banner">${icon('check')}<div class="grow">${params.get('imported') === 'photo'
      ? 'Read from your photo. Check the amounts against the page (Original page, at the bottom).'
      : params.get('imported') === 'ai' ? 'This page had no recipe data, so it was read from the page text. Give it a quick check.' : 'Saved from the link.'}</div>
      <a class="textbtn" href="#r/${r.id}/edit">Edit</a></div>` : '';
    root.innerHTML = `${topbar()}<main class="view wrap recipe">
      <div class="crumbs"><a class="textbtn" href="#">${icon('back')} The book</a></div>
      ${banner}
      ${r.image ? `<div class="hero"><img src="${esc(r.image)}" alt=""></div>` : ''}
      <div class="r-head"><h1>${esc(r.title)}</h1></div>
      ${r.description ? `<p class="r-desc">${esc(r.description)}</p>` : ''}
      ${meta ? `<div class="r-meta">${meta}</div>` : ''}
      ${r.tags.length ? `<div class="tags">${r.tags.map((t) => `<a href="#tag/${encodeURIComponent(t)}">${esc(t)}</a>`).join('')}</div>` : ''}
      <div class="r-actions">
        <a class="btn primary big" href="#cook/${r.id}">${icon('play')} Start cooking</a>
        <div class="stepper" role="group" aria-label="Servings">
          <button data-scale="-1" aria-label="Fewer">${icon('minus')}</button><output>${scaleLabel(r, f)}</output><button data-scale="1" aria-label="More">${icon('plus')}</button>
        </div>
        <span class="grow"></span>
        <button class="iconbtn ${r.favorite ? 'on' : ''}" id="fav" aria-label="${r.favorite ? 'Remove from favorites' : 'Add to favorites'}" title="Favorite">${icon('star')}</button>
        <a class="iconbtn" href="#r/${r.id}/edit" aria-label="Edit" title="Edit">${icon('pen')}</a>
        <button class="iconbtn" id="del" aria-label="Delete" title="Delete">${icon('trash')}</button>
      </div>
      <div class="r-body">
        <section><h2 class="ings-h">${ingredientsHead(f)}</h2><ul class="ings">${ingredientList(r, f)}</ul></section>
        <section><h2>Method</h2><ol class="steps">${stepList(r, f)}</ol>
          ${r.notes ? `<div class="notes"><span class="eyebrow">Notes</span>${esc(r.notes)}</div>` : ''}</section>
      </div>
      <div class="r-foot">
        <span>Added ${day(r.created_at)}${r.added_by ? ` by ${esc(r.added_by)}` : ''}${r.added_via === 'claude' ? ' through Claude' : r.added_via === 'photo' ? ' from a photo' : r.added_via === 'link' ? ' from a link' : ''}</span>
        ${r.cooked_count ? `<span>Cooked ${r.cooked_count === 1 ? 'once' : `${r.cooked_count} times`}, last ${day(r.last_cooked)}</span>` : ''}
        ${r.scan ? `<button class="textbtn" id="scan">${icon('page')} Original page</button>` : ''}
      </div></main>`;

    // Only the amounts change, so a quick run of taps never waits on the whole page (photo included) redrawing.
    root.querySelectorAll('[data-scale]').forEach((b) => b.addEventListener('click', () => {
      f = stepScale(r, f, +b.dataset.scale);
      scales.set(r.id, f);
      $('.stepper output', root).innerHTML = scaleLabel(r, f);
      $('.ings-h', root).innerHTML = ingredientsHead(f);
      $('.ings', root).innerHTML = ingredientList(r, f);
      $('.steps', root).innerHTML = stepList(r, f);
    }));
    $('#fav').addEventListener('click', async () => {
      r = put(await api(`/api/recipes/${r.id}`, { method: 'PATCH', body: { favorite: !r.favorite } }));
      draw();
    });
    $('#del').addEventListener('click', async () => {
      if (!(await confirmSheet({ title: 'Delete this recipe?', text: `"${r.title}" and its photos will be gone for everyone in the household. This can't be undone.`, ok: 'Delete', danger: true }))) return;
      await api(`/api/recipes/${r.id}`, { method: 'DELETE' });
      drop(r.id);
      toast('Deleted');
      go('#');
    });
    $('#scan')?.addEventListener('click', () => sheet(`<h2>Original page</h2><img src="${esc(r.scan)}" alt="The photographed recipe" style="width:100%;border:1px solid var(--line);margin-top:12px"><div class="row"><button class="btn" data-close>Close</button></div>`));
  };
  draw();

  // Someone else may have changed it; show the latest without moving the page.
  if (!store.me.offline) {
    api(`/api/recipes/${id}`).then((fresh) => {
      if (fresh.updated_at !== r.updated_at || fresh.cooked_count !== r.cooked_count) { r = put(fresh); const y = scrollY; draw(); scrollTo(0, y); }
    }).catch(() => {});
  }
}
