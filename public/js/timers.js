// Kitchen timers. They live outside any one screen (and in localStorage, by end time), so they keep counting
// when you look at another recipe, reload, or lock the phone, and ring as soon as Mise is on screen again.
import { countdown } from './kitchen.js';
import { esc } from './ui.js';

const KEY = 'mise.timers';
let list = [];
try { list = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { /* private mode */ }
const subs = new Set();
let ticker = null;
let alarm = null;
let audio = null;

const save = () => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* ignore */ } };
const emit = (kind) => subs.forEach((f) => f(kind));
export const onTimers = (fn) => { subs.add(fn); return () => subs.delete(fn); };
export const timers = () => list;
export const left = (t) => (t.paused ? t.left : (t.end - Date.now()) / 1000);

export function startTimer({ recipe, title, label, step, seconds }) {
  unlockAudio();
  askToNotify();
  list.push({ id: Math.random().toString(36).slice(2, 9), recipe, title, label, step, total: seconds, end: Date.now() + seconds * 1000, paused: false, left: seconds, ringing: false });
  changed();
}

export function pauseTimer(id) { const t = find(id); if (t && !t.paused && !t.ringing) { t.left = left(t); t.paused = true; changed(); } }
export function resumeTimer(id) { const t = find(id); if (t && t.paused) { t.end = Date.now() + t.left * 1000; t.paused = false; changed(); } }
export function addMinute(id) {
  const t = find(id);
  if (!t) return;
  if (t.ringing) { t.ringing = false; t.notified = false; t.end = Date.now() + 60000; t.paused = false; }
  else if (t.paused) t.left += 60;
  else t.end += 60000;
  t.total += 60;
  changed();
}
export function dismissTimer(id) { list = list.filter((t) => t.id !== id); changed(); }
export function clearRecipeTimers(recipe) { list = list.filter((t) => t.recipe !== recipe); changed(); }
const find = (id) => list.find((t) => t.id === id);

function changed() {
  save();
  emit('change');
  run();
}

function run() {
  if (list.length && !ticker) ticker = setInterval(tick, 250);
  if (!list.length && ticker) { clearInterval(ticker); ticker = null; }
  const ringing = list.some((t) => t.ringing);
  if (ringing && !alarm) { ring(); alarm = setInterval(ring, 1600); }
  if (!ringing && alarm) { clearInterval(alarm); alarm = null; }
}

function tick() {
  let rang = false;
  for (const t of list) {
    if (!t.paused && !t.ringing && t.end <= Date.now()) { t.ringing = true; rang = true; notify(t); }
  }
  if (rang) changed();
  else emit('tick');
}

// ---------- sound, buzz, notification ----------

// iOS only lets a page make sound after a tap, so the first timer start opens the audio.
function unlockAudio() {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch { /* no audio */ }
}

function ring() {
  navigator.vibrate?.([250, 120, 250]);
  if (!audio) return;
  const now = audio.currentTime;
  for (const [i, freq] of [[0, 880], [1, 1175], [2, 880]]) {
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, now + i * 0.22);
    g.gain.exponentialRampToValueAtTime(0.35, now + i * 0.22 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.22 + 0.2);
    o.connect(g).connect(audio.destination);
    o.start(now + i * 0.22);
    o.stop(now + i * 0.22 + 0.22);
  }
}

function askToNotify() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}

async function notify(t) {
  if (t.notified || !('Notification' in window) || Notification.permission !== 'granted' || document.visibilityState === 'visible') return;
  t.notified = true;
  const reg = await navigator.serviceWorker?.getRegistration();
  const opts = { body: `${t.title}: ${t.label}`, tag: `mise-${t.id}`, renotify: true, data: { url: `/#cook/${t.recipe}` } };
  if (reg) reg.showNotification('Timer done', opts); else new Notification('Timer done', opts);
}

// Catch up the moment the app comes back to the screen.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && list.length) { unlockAudio(); tick(); } });

// ---------- the dock ----------

export function timerChip(t) {
  const s = left(t);
  return `<div class="tmr ${t.ringing ? 'ring' : ''} ${t.paused ? 'paused' : ''}" data-tid="${t.id}">
    <div class="tl" data-goto="${t.recipe}:${t.step}"><b data-left>${t.ringing ? 'Done' : countdown(s)}</b><span>${esc(t.label)}</span></div>
    <button data-t="add" aria-label="Add a minute">+1</button>
    ${t.ringing ? '' : t.paused ? '<button data-t="resume" aria-label="Resume"><svg class="icon" viewBox="0 0 24 24"><path d="m7 4 13 8-13 8z"/></svg></button>'
      : '<button data-t="pause" aria-label="Pause"><svg class="icon" viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg></button>'}
    <button data-t="dismiss" aria-label="${t.ringing ? 'Stop' : 'Cancel timer'}"><svg class="icon" viewBox="0 0 24 24"><path d="${t.ringing ? 'M20 6 9 17l-5-5' : 'M18 6 6 18M6 6l12 12'}"/></svg></button>
  </div>`;
}

// Fill `el` with timer chips and keep it current. onGoto(recipe, step) when a chip's time is tapped. Returns a stop function.
export function mountDock(el, { onGoto, only } = {}) {
  const shown = () => list.filter((t) => !only || only(t));
  const draw = () => { el.innerHTML = shown().map(timerChip).join(''); };
  const tick = () => {
    for (const t of shown()) {
      const b = el.querySelector(`[data-tid="${t.id}"] [data-left]`);
      if (b && !t.ringing) b.textContent = countdown(left(t));
    }
  };
  const click = (e) => {
    const chip = e.target.closest('[data-tid]');
    if (!chip) return;
    const id = chip.dataset.tid;
    const act = e.target.closest('[data-t]')?.dataset.t;
    if (act === 'add') addMinute(id);
    else if (act === 'pause') pauseTimer(id);
    else if (act === 'resume') resumeTimer(id);
    else if (act === 'dismiss') dismissTimer(id);
    else if (e.target.closest('[data-goto]')) {
      const [recipe, step] = chip.querySelector('[data-goto]').dataset.goto.split(':').map(Number);
      const t = find(id);
      if (t?.ringing) dismissTimer(id);
      onGoto?.(recipe, step);
    }
  };
  el.addEventListener('click', click);
  draw();
  const off = onTimers((kind) => (kind === 'tick' ? tick() : draw()));
  return () => { off(); el.removeEventListener('click', click); };
}

// Away from cook mode, running timers sit in a strip at the bottom of every screen.
export function mountFloating() {
  const el = document.createElement('div');
  el.className = 'floatdock';
  document.body.append(el);
  let stop = null;
  const update = () => {
    const show = list.length > 0 && !document.body.classList.contains('cooking');
    if (show && !stop) {
      el.innerHTML = '<div class="dock"></div>';
      stop = mountDock(el.firstChild, { onGoto: (recipe) => { location.hash = `#cook/${recipe}`; } });
    }
    if (!show && stop) { stop(); stop = null; el.innerHTML = ''; }
  };
  onTimers((kind) => kind === 'change' && update());
  new MutationObserver(update).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  update();
  run();
}
