// The book: search, filter by tag or source, sort, and the recipe cards.
import { store, pref } from './store.js';
import { esc, $, $$, toast } from './ui.js';
import { searchRecipes } from './search.js';
import { minutes } from './kitchen.js';
import { icon } from './icons.js';
import { topbar, pull } from './app.js';
import { activeCook } from './cook.js';

const state = { q: '', tag: '', source: '', sort: pref('sort') || 'new' };
export const setFilter = (f) => Object.assign(state, { tag: '', source: '' }, f);

const SORTS = { new: 'Newest', az: 'A to Z', source: 'By source', cooked: 'Most cooked', quick: 'Quickest' };
export const timeOf = (r) => r.total_min || (r.prep_min || 0) + (r.cook_min || 0) || null;

export function photo(r) {
  if (r.image) return `<img src="${esc(r.image)}" alt="" loading="lazy" decoding="async">`;
  return `<div class="placeholder"><span>${esc((r.title || '?').trim()[0] || '?')}</span></div>`;
}

function card(r, why) {
  const t = timeOf(r);
  const meta = [t && `<span class="t">${icon('clock')}${minutes(t)}</span>`, r.source_name && `<span>${esc(r.source_name)}</span>`].filter(Boolean).join('');
  const reason = why && why.field !== 'title'
    ? `<div class="why">${why.field === 'ingredient' && why.text ? esc(why.text) : `in ${esc(why.field === 'step' ? 'the steps' : why.field)}`}</div>` : '';
  return `<a class="card" href="#r/${r.id}"><div class="ph">${photo(r)}</div>
    <h3>${r.favorite ? `<svg class="fav" viewBox="0 0 24 24"><path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/></svg> ` : ''}${esc(r.title)}</h3>
    <div class="meta">${meta}</div>${reason}</a>`;
}

function counts(list, pick) {
  const m = new Map();
  for (const r of list) for (const k of [].concat(pick(r) || [])) if (k) m.set(k, (m.get(k) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function sorted(hits) {
  const by = {
    new: (a, b) => b.recipe.created_at - a.recipe.created_at,
    az: (a, b) => a.recipe.title.localeCompare(b.recipe.title),
    source: (a, b) => (a.recipe.source_name || '~').localeCompare(b.recipe.source_name || '~') || a.recipe.title.localeCompare(b.recipe.title),
    cooked: (a, b) => b.recipe.cooked_count - a.recipe.cooked_count || (b.recipe.last_cooked || 0) - (a.recipe.last_cooked || 0),
    quick: (a, b) => (timeOf(a.recipe) || 1e9) - (timeOf(b.recipe) || 1e9),
  }[state.sort];
  return [...hits].sort(by);
}

const empty = () => `<div class="empty">
  <h2>An empty book</h2>
  <p>Add your first recipe from a link, a photo of a cookbook page, or type it in. You can also send links and photos to Claude once it's connected in Settings.</p>
  <div class="row" style="justify-content:center">
    <a class="btn primary" href="#add">${icon('link')} From a link</a>
    <a class="btn" href="#add?photo=1">${icon('camera')} From a photo</a>
    <a class="btn" href="#new">${icon('pen')} Type it in</a>
  </div></div>`;

export async function library(root) {
  root.innerHTML = `${topbar()}<main class="view wrap">
    <div id="resume"></div>
    <div class="lib-head"><h1>The book</h1><span class="count" id="count"></span>
      <button class="iconbtn" id="pull" aria-label="Check for new recipes" title="Check for new recipes">${icon('refresh')}</button></div>
    <div id="book"></div></main>`;
  $('#pull').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (b.classList.contains('busy')) return;
    const before = new Set(store.recipes.map((r) => r.id));
    b.classList.add('busy');
    try {
      await pull();
      const added = store.recipes.filter((r) => !before.has(r.id)).length;
      toast(added ? `${added} new ${added === 1 ? 'recipe' : 'recipes'}` : 'Up to date');
    } catch (err) {
      toast(err.message || 'Could not reach Mise');
    } finally { b.classList.remove('busy'); }
  });
  const resume = activeCook();
  if (resume) {
    $('#resume').innerHTML = `<div class="resume"><div class="grow"><span class="eyebrow">Cooking now</span><br><b>${esc(resume.title)}</b> <span class="muted">· step ${resume.step + 1} of ${resume.total}</span></div>
      <a class="btn primary" href="#cook/${resume.id}">Resume</a></div>`;
  }
  const draw = () => {
    if (!store.recipes.length) { $('#count').textContent = ''; $('#book').innerHTML = empty(); return; }
    if (!$('#q')) shell();
    results();
  };
  draw();
  window.addEventListener('mise:book', draw);
  return () => window.removeEventListener('mise:book', draw);
}

function shell() {
  $('#book').innerHTML = `
    <div class="searchbox">${icon('search')}<input id="q" type="search" placeholder="Search titles, ingredients, sources, tags" value="${esc(state.q)}" autocomplete="off" enterkeyhint="search">
      <button class="iconbtn clear" id="clear" aria-label="Clear search" ${state.q ? '' : 'hidden'}>${icon('x')}</button></div>
    <div class="controls">
      <select id="sort" aria-label="Sort">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${state.sort === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <select id="source" aria-label="Source"></select>
    </div>
    <nav class="tagbar" id="tags" aria-label="Tags"></nav>
    <div id="results"></div>`;
  const q = $('#q');
  q.addEventListener('input', () => { state.q = q.value; $('#clear').hidden = !q.value; results(); });
  $('#clear').addEventListener('click', () => { q.value = state.q = ''; $('#clear').hidden = true; results(); q.focus(); });
  $('#sort').addEventListener('change', (e) => { state.sort = pref('sort', e.target.value); results(); });
  $('#source').addEventListener('change', (e) => { state.source = e.target.value; results(); });
  $('#tags').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.tag = b.dataset.tag;
    results();
  });
}

function results() {
  const all = store.recipes;
  // Tag and source lists come from the whole book, so a filter never hides its own way back.
  const tags = counts(all, (r) => r.tags);
  const favs = all.some((r) => r.favorite);
  $('#tags').innerHTML = [['', 'All'], ...(favs ? [['*', 'Favorites']] : []), ...tags.map(([t]) => [t, t])]
    .map(([k, label]) => `<button data-tag="${esc(k)}" class="${state.tag === k ? 'on' : ''}">${esc(label)}</button>`).join('');
  const sources = counts(all, (r) => r.source_name);
  if (state.source && !sources.some(([s]) => s === state.source)) state.source = '';
  $('#source').innerHTML = `<option value="">All sources</option>${sources.map(([s, n]) => `<option value="${esc(s)}" ${state.source === s ? 'selected' : ''}>${esc(s)} (${n})</option>`).join('')}`;
  $('#source').hidden = !sources.length;

  let list = all;
  if (state.tag === '*') list = list.filter((r) => r.favorite);
  else if (state.tag) list = list.filter((r) => r.tags.includes(state.tag));
  if (state.source) list = list.filter((r) => r.source_name === state.source);
  let hits = searchRecipes(list, state.q);
  if (!state.q.trim()) hits = sorted(hits);
  $('#count').textContent = `${hits.length} ${hits.length === 1 ? 'recipe' : 'recipes'}`;

  const box = $('#results');
  if (!hits.length) {
    box.innerHTML = `<div class="empty"><h2>Nothing found</h2><p>No recipe matches every word${state.tag || state.source ? ' with this filter' : ''}. Try fewer words, or search for one ingredient.</p></div>`;
    return;
  }
  if (state.sort === 'source' && !state.q.trim()) {
    const groups = new Map();
    for (const h of hits) {
      const k = h.recipe.source_name || 'Your own';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(h);
    }
    box.innerHTML = [...groups].map(([name, g]) => `<div class="group-h"><h2>${esc(name)}</h2><span>${g.length}</span></div>
      <div class="cards">${g.map((h) => card(h.recipe)).join('')}</div>`).join('');
  } else {
    box.innerHTML = `<div class="cards">${hits.map((h) => card(h.recipe, h.why)).join('')}</div>`;
  }
  $$('.card img', box).forEach((img) => img.addEventListener('error', () => { img.replaceWith(Object.assign(document.createElement('div'), { className: 'placeholder', innerHTML: '<span>·</span>' })); }, { once: true }));
}
