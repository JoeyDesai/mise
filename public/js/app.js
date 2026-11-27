// Mise: boot, sign-in check and hash routes.
//   #            the book          #r/12        a recipe        #r/12/edit   edit it
//   #new         type one in       #add         add from a link or photo
//   #cook/12     cook mode         #tag/soup    the book filtered by a tag   #settings
import { store, refresh } from './store.js';
import { api, SignedOut, toast } from './ui.js';
import { library, setFilter } from './library.js';
import { recipeView } from './recipe.js';
import { editor } from './editor.js';
import { addView } from './add.js';
import { cookView } from './cook.js';
import { settings } from './settings.js';
import { signIn } from './signin.js';
import { MARK, icon } from './icons.js';
import { mountFloating } from './timers.js';

const root = document.getElementById('app');
let cleanup = null;

export function topbar() {
  return `<header class="topbar"><div class="wrap">
    <a class="brand" href="#">${MARK}<span>Mise</span></a>
    <div class="spacer"></div>
    <a class="btn primary" href="#add">${icon('plus')}<span class="add-label">Add recipe</span></a>
    <a class="iconbtn" href="#settings" aria-label="Settings">${icon('settings')}</a>
  </div></header>`;
}

export function go(hash) {
  if (location.hash === hash || (hash === '#' && !location.hash)) route();
  else location.hash = hash;
}

async function route() {
  cleanup?.();
  cleanup = null;
  if (!store.me) return;
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  const [path, query = ''] = h.split('?');
  const parts = path.split('/');
  const params = new URLSearchParams(query);
  let out;
  try {
    if (parts[0] === 'r' && parts[2] === 'edit') out = await editor(root, +parts[1]);
    else if (parts[0] === 'r') out = await recipeView(root, +parts[1], params);
    else if (parts[0] === 'new') out = await editor(root, null);
    else if (parts[0] === 'add') out = await addView(root, params);
    else if (parts[0] === 'cook') out = await cookView(root, +parts[1]);
    else if (parts[0] === 'settings') out = await settings(root);
    else if (parts[0] === 'tag') { setFilter({ tag: parts.slice(1).join('/'), q: '' }); history.replaceState(null, '', '#'); out = await library(root); }
    else if (parts[0] === 'source') { setFilter({ source: parts.slice(1).join('/'), q: '' }); history.replaceState(null, '', '#'); out = await library(root); }
    else out = await library(root);
  } catch (err) {
    if (err instanceof SignedOut) return start();
    console.error(err);
    toast(err.message);
  }
  cleanup = typeof out === 'function' ? out : null;
  if (!parts[0].startsWith('cook')) window.scrollTo(0, 0);
}

async function start() {
  // Android share sheet: /share?url=…&text=… (iOS: share to Claude, or paste the link in Add).
  if (location.pathname === '/share') {
    const p = new URLSearchParams(location.search);
    const link = p.get('url') || (p.get('text') || '').match(/https?:\/\/\S+/)?.[0] || '';
    history.replaceState(null, '', `/#add?url=${encodeURIComponent(link)}`);
  }
  try {
    store.me = await api('/api/me');
  } catch (err) {
    if (err instanceof SignedOut) {
      store.me = null;
      return signIn(root, () => start());
    }
    // Offline with a saved book: cook from what's on the phone.
    if (store.loaded) store.me = { offline: true, name: '' };
    else { root.innerHTML = `<div class="signin"><div class="brand">${MARK}<span>Mise</span></div><p class="lede">${err.message}. Open Mise again when you're back online.</p></div>`; return; }
  }
  route();
  if (!store.me.offline) {
    pull().catch((e) => { if (e instanceof SignedOut) start(); });
  }
}

// Fetch the book again, so recipes Claude saved show up without closing the app.
let pulledAt = 0;
export async function pull() {
  pulledAt = Date.now();
  await refresh();
  window.dispatchEvent(new Event('mise:book'));
}

// A home-screen app is resumed, not reopened, so pull again when it comes back after a while.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !store.me || store.me.offline || Date.now() - pulledAt < 30_000) return;
  pull().catch((e) => { if (e instanceof SignedOut) start(); });
});

window.addEventListener('hashchange', route);
mountFloating();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
start();
