// The book, kept in memory and in localStorage so the app opens instantly and works offline in the kitchen.
import { api } from './ui.js';

const KEY = 'mise.recipes';
export const store = { recipes: [], me: null, loaded: false };

try { store.recipes = JSON.parse(localStorage.getItem(KEY) || '[]'); store.loaded = store.recipes.length > 0; } catch { /* private mode */ }

const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store.recipes)); } catch { /* full or blocked */ } };

export async function refresh() {
  store.recipes = await api('/api/recipes');
  store.loaded = true;
  save();
  return store.recipes;
}

export const byId = (id) => store.recipes.find((r) => r.id === +id) || null;

// Put a fresh copy of one recipe in the list (after an edit, import or cook).
export function put(recipe) {
  const i = store.recipes.findIndex((r) => r.id === recipe.id);
  if (i >= 0) store.recipes[i] = recipe; else store.recipes.unshift(recipe);
  save();
  return recipe;
}

export function drop(id) {
  store.recipes = store.recipes.filter((r) => r.id !== +id);
  save();
}

export function clear() {
  store.recipes = [];
  store.me = null;
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

// Per-device preferences (sort, view).
export function pref(key, value) {
  const k = `mise.pref.${key}`;
  try {
    if (value === undefined) return localStorage.getItem(k);
    localStorage.setItem(k, value);
  } catch { return null; }
  return value;
}
