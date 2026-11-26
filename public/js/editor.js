// Type a recipe in, or fix one up. Ingredients and steps are one per line; "# Heading" starts a group.
import { store, byId, put, drop } from './store.js';
import { api, esc, $, toast, confirmSheet, shrink } from './ui.js';
import { icon } from './icons.js';
import { go } from './app.js';

const toText = (lines, gap = '\n') => lines.map((l) => (l.section ? `# ${l.section}` : l.text)).join(gap);

export async function editor(root, id) {
  const r = id ? byId(id) || put(await api(`/api/recipes/${id}`)) : null;
  const v = (k) => esc(r?.[k] ?? '');
  const allTags = [...new Set(store.recipes.flatMap((x) => x.tags))].sort();
  let newPhoto = null; // a Blob waiting to upload
  let removePhoto = false;

  root.innerHTML = `<main class="editor">
    <a class="textbtn" href="${r ? `#r/${r.id}` : '#'}">${icon('back')} ${r ? 'Back to recipe' : 'The book'}</a>
    <h1>${r ? 'Edit recipe' : 'New recipe'}</h1>
    <form id="f" autocomplete="off">
      <label class="field"><span>Title</span><input type="text" name="title" value="${v('title')}" required placeholder="Grandma's pot roast"></label>
      <div class="field"><span>Photo</span><div class="photo-field">
        <div class="thumb" id="thumb">${r?.image ? `<img src="${esc(r.image)}" alt="">` : icon('image')}</div>
        <div class="row"><label class="btn">${icon('camera')} ${r?.image ? 'Replace' : 'Add photo'}<input type="file" accept="image/*" id="photo" hidden></label>
        ${r?.image ? '<button type="button" class="textbtn" id="nophoto">Remove</button>' : ''}</div></div></div>
      <div class="grid2">
        <label class="field"><span>Source</span><input type="text" name="source_name" value="${v('source_name')}" placeholder="Website, cookbook and page, or person"></label>
        <label class="field"><span>Link</span><input type="url" name="source_url" value="${v('source_url')}" placeholder="https://"></label>
      </div>
      <div class="grid2">
        <label class="field"><span>Serves</span><input type="number" name="servings" value="${v('servings')}" min="0" step="any" inputmode="decimal" placeholder="4"></label>
        <label class="field"><span>Makes</span><input type="text" name="yield_text" value="${v('yield_text')}" placeholder="24 cookies (optional)"></label>
      </div>
      <div class="grid3">
        <label class="field"><span>Prep min</span><input type="number" name="prep_min" value="${v('prep_min')}" min="0" inputmode="numeric"></label>
        <label class="field"><span>Cook min</span><input type="number" name="cook_min" value="${v('cook_min')}" min="0" inputmode="numeric"></label>
        <label class="field"><span>Total min</span><input type="number" name="total_min" value="${v('total_min')}" min="0" inputmode="numeric"></label>
      </div>
      <label class="field"><span>Tags</span><input type="text" name="tags" value="${esc((r?.tags || []).join(', '))}" placeholder="dinner, italian, chicken" list="taglist">
        <datalist id="taglist">${allTags.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
        <small>Separate with commas.${allTags.length ? ` In use: ${esc(allTags.slice(0, 12).join(', '))}` : ''}</small></label>
      <label class="field"><span>Description</span><textarea name="description" rows="2" style="min-height:70px">${v('description')}</textarea></label>
      <label class="field"><span>Ingredients</span><textarea class="lines" name="ingredients" placeholder="2 cups all-purpose flour&#10;1 tsp baking soda&#10;# For the glaze&#10;1 cup powdered sugar">${esc(toText(r?.ingredients || []))}</textarea>
        <small>One per line, amount first. A line starting with # is a heading.</small></label>
      <label class="field"><span>Steps</span><textarea class="lines" name="steps" placeholder="Heat the oven to 350°F.&#10;&#10;Whisk the flour and baking soda.">${esc(toText(r?.steps || [], '\n\n'))}</textarea>
        <small>One step per line. Times like "bake 25 minutes" become one-tap timers in cook mode.</small></label>
      <label class="field"><span>Notes</span><textarea name="notes" rows="3">${v('notes')}</textarea></label>
      <div class="savebar">
        ${r ? `<button type="button" class="btn danger" id="del">${icon('trash')} Delete</button>` : ''}
        <span class="grow"></span>
        <a class="btn" href="${r ? `#r/${r.id}` : '#'}">Cancel</a>
        <button class="btn primary" id="save">Save</button>
      </div>
    </form></main>`;

  $('#photo').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    newPhoto = await shrink(file, 1800, 0.85);
    removePhoto = false;
    $('#thumb').innerHTML = `<img src="${URL.createObjectURL(newPhoto)}" alt="">`;
  });
  $('#nophoto')?.addEventListener('click', () => { removePhoto = true; newPhoto = null; $('#thumb').innerHTML = icon('image'); });

  $('#del')?.addEventListener('click', async () => {
    if (!(await confirmSheet({ title: 'Delete this recipe?', text: `"${r.title}" will be gone for everyone in the household. This can't be undone.`, ok: 'Delete', danger: true }))) return;
    await api(`/api/recipes/${r.id}`, { method: 'DELETE' });
    drop(r.id);
    toast('Deleted');
    go('#');
  });

  $('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = Object.fromEntries(['title', 'source_name', 'source_url', 'servings', 'yield_text', 'prep_min', 'cook_min', 'total_min', 'tags', 'description', 'ingredients', 'steps', 'notes'].map((k) => [k, fd.get(k)]));
    if (body.source_url && !/^https?:\/\//i.test(body.source_url)) body.source_url = `https://${body.source_url}`;
    const btn = $('#save');
    btn.disabled = true;
    try {
      let saved = r ? await api(`/api/recipes/${r.id}`, { method: 'PATCH', body }) : await api('/api/recipes', { method: 'POST', body });
      if (newPhoto) saved = await api(`/api/recipes/${saved.id}/image`, { method: 'PUT', raw: newPhoto, type: newPhoto.type || 'image/jpeg' });
      else if (removePhoto) saved = await api(`/api/recipes/${saved.id}/image`, { method: 'DELETE' });
      put(saved);
      toast('Saved');
      go(`#r/${saved.id}`);
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
    }
  });
}
