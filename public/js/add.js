// Add a recipe: paste a link, photograph a page, or type it in.
import { put } from './store.js';
import { api, esc, $, toast, shrink } from './ui.js';
import { icon } from './icons.js';
import { topbar, go } from './app.js';

export async function addView(root, params) {
  root.innerHTML = `${topbar()}<main class="add">
    <a class="textbtn" href="#">${icon('back')} The book</a>
    <h1 style="margin-top:14px">Add a recipe</h1>
    <p class="muted">Links and photos are read for you: ingredients, steps, times, servings and the photo.</p>
    <div class="ways">
      <form class="way" id="byLink">${icon('link')}<div class="body">
        <div><b>From a link</b><span>Any recipe page: a blog, NYT Cooking, Serious Eats, Allrecipes.</span></div>
        <div class="row" style="flex-wrap:nowrap"><input type="url" id="url" placeholder="https://" value="${esc(params.get('url') || '')}" required inputmode="url" enterkeyhint="go">
        <button class="btn primary" id="go">Import</button></div>
        <button type="button" class="textbtn" id="paste" style="justify-self:start">Paste from clipboard</button>
      </div></form>
      <label class="way" id="byPhoto">${icon('camera')}<div class="body">
        <div><b>From a photo</b><span>A cookbook page, recipe card, magazine or screenshot. Shoot it flat and close.</span></div>
        <input type="file" accept="image/*" id="photo" hidden>
      </div></label>
      <a class="way" href="#new">${icon('pen')}<div class="body"><div><b>Type it in</b><span>Family recipes and your own.</span></div></div></a>
    </div>
    <div id="work"></div>
    <p class="claude-note">With Claude connected (Settings), you can also send Claude a link or a photo and say "save this to Mise".</p>
  </main>`;

  const busy = (text) => { $('#work').innerHTML = text ? `<div class="working"><div class="spinner"></div><div>${esc(text)}</div></div>` : ''; };

  const importLink = async (force = false) => {
    const url = $('#url').value.trim();
    if (!url) return;
    busy('Reading the page…');
    $('#go').disabled = true;
    try {
      const out = await api('/api/import/url', { method: 'POST', body: { url: /^https?:\/\//i.test(url) ? url : `https://${url}`, force } });
      put(out.recipe);
      if (out.duplicate) {
        busy('');
        $('#work').innerHTML = `<div class="banner"><div class="grow">Already in the book: <a href="#r/${out.recipe.id}">${esc(out.recipe.title)}</a></div><button class="textbtn" id="again">Save another copy</button></div>`;
        $('#again').addEventListener('click', () => importLink(true));
        return;
      }
      go(`#r/${out.recipe.id}?imported=${out.how === 'ai' ? 'ai' : 'link'}`);
    } catch (err) {
      busy('');
      $('#work').innerHTML = `<div class="banner"><div class="grow">${esc(err.message)}. You can send the link to Claude instead, or <a href="#new">type it in</a>.</div></div>`;
    } finally {
      const b = $('#go');
      if (b) b.disabled = false;
    }
  };

  $('#byLink').addEventListener('submit', (e) => { e.preventDefault(); importLink(); });
  $('#paste').addEventListener('click', async () => {
    try {
      const t = await navigator.clipboard.readText();
      const link = t.match(/https?:\/\/\S+/)?.[0];
      if (!link) return toast('No link on the clipboard');
      $('#url').value = link;
      importLink();
    } catch { toast('Paste it into the box instead'); }
  });

  $('#photo').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    busy('Reading the recipe in your photo… this takes about 20 seconds.');
    try {
      const img = await shrink(file, 1400, 0.85);
      const out = await api('/api/import/photo', { method: 'POST', raw: img, type: 'image/jpeg' });
      put(out.recipe);
      go(`#r/${out.recipe.id}?imported=photo`);
    } catch (err) {
      busy('');
      $('#work').innerHTML = `<div class="banner"><div class="grow">${esc(err.message)}</div></div>`;
    }
    e.target.value = '';
  });

  if (params.get('url')) importLink();
  else if (params.get('photo')) $('#photo').click();
}
