// Cook mode: how many servings, gather the ingredients, then one step at a time with timers.
// The session (scale, step, what's checked off) is saved on the phone, so a reload or a detour picks up where you were.
import { byId, put } from './store.js';
import { api, esc, $, $$, toast, sheet } from './ui.js';
import { scaleLine, stepIngredients, findTimers, clock } from './kitchen.js';
import { icon } from './icons.js';
import { go } from './app.js';
import { scales, servingsText, stepHtml } from './recipe.js';
import { startTimer, mountDock, timers, clearRecipeTimers } from './timers.js';

const KEY = 'mise.cook';
const STALE = 12 * 3600e3;

function load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } }
function save(s) { try { localStorage.setItem(KEY, JSON.stringify({ ...s, at: Date.now() })); } catch { /* ignore */ } }
function end() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }

// For the "Cooking now" banner on the book.
export function activeCook() {
  const s = load();
  if (!s || Date.now() - s.at > STALE || s.phase === 'serve' || s.phase === 'done') return null;
  return { id: s.id, title: s.title, step: s.step, total: s.total };
}

// "Makes 24 cookies" at ×2 -> "Makes 48 cookies".
const scaledYield = (text, f) => (f === 1 ? text : text.replace(/\d+(?:\.\d+)?/, (n) => servingsText(n * f)));

export async function cookView(root, id) {
  let r = byId(id);
  if (!r) r = put(await api(`/api/recipes/${id}`));
  const stepAt = r.steps.map((l, i) => (l.text ? i : -1)).filter((i) => i >= 0); // step number -> line index
  const uses = stepIngredients(r.ingredients, r.steps);

  let s = load();
  if (!s || s.id !== r.id || Date.now() - s.at > STALE || s.phase === 'done') {
    s = { id: r.id, title: r.title, phase: 'serve', factor: scales.get(r.id) || 1, step: 0, checked: [], total: stepAt.length };
  }
  s.total = stepAt.length;
  s.step = Math.min(s.step, Math.max(0, stepAt.length - 1));
  const set = (patch) => { Object.assign(s, patch); save(s); draw(); };

  document.body.classList.add('cooking');
  root.innerHTML = `<div class="cook">
    <div class="cook-top"><div class="bar">
      <a class="iconbtn" href="#r/${r.id}" aria-label="Leave cook mode">${icon('x')}</a>
      <div class="title"><b>${esc(r.title)}</b><span id="sub"></span></div>
      <button class="iconbtn" id="timerBtn" aria-label="Set a timer">${icon('timer')}</button>
      <button class="iconbtn" id="ingBtn" aria-label="Ingredients">${icon('list')}</button>
    </div><div class="progress"><i id="bar"></i></div></div>
    <div class="dock" id="dock"></div>
    <div class="cook-main" id="main"><div class="cook-inner" id="inner"></div></div>
    <div class="cook-foot"><div class="bar" id="foot"></div></div>
  </div>`;
  const main = $('#main');
  const inner = $('#inner');

  const amt = (i) => scaleLine(r.ingredients[i].text, s.factor);
  const checklist = () => `<ul class="checklist">${r.ingredients.map((l, i) => {
    if (l.section) return `<li class="sec">${esc(l.section)}</li>`;
    const a = amt(i);
    return `<li><button data-check="${i}" class="${s.checked.includes(i) ? 'done' : ''}"><span class="box">${icon('check')}</span>
      <span class="amt ${s.factor !== 1 ? 'scaled' : ''}">${esc(a.amount)}</span><span class="nm">${esc(a.name)}</span></button></li>`;
  }).join('')}</ul>`;
  const toggle = (i) => set({ checked: s.checked.includes(i) ? s.checked.filter((x) => x !== i) : [...s.checked, i] });

  const timerLabel = (n, text, t) => {
    const sentence = text.slice(0, t.end).split(/(?<=[.;!?])\s+/).pop().slice(0, 60);
    return `Step ${n + 1} · ${sentence.length < 60 ? sentence : `${sentence.slice(0, 57)}…`}`;
  };

  function draw() {
    const phase = s.phase;
    $('#bar').style.width = phase === 'steps' ? `${((s.step + 1) / stepAt.length) * 100}%` : phase === 'done' ? '100%' : '0%';
    $('#sub').textContent = phase === 'serve' ? 'Servings' : phase === 'gather' ? 'Gather' : phase === 'steps' ? `Step ${s.step + 1} of ${stepAt.length}` : 'Done';
    const foot = $('#foot');

    if (phase === 'serve') {
      const known = !!r.servings;
      const big = known ? servingsText(r.servings * s.factor) : `×${servingsText(s.factor)}`;
      const opts = [[0.5, 'Half'], [1, 'As written'], [2, 'Double'], [3, 'Triple']];
      inner.innerHTML = `<div class="serve">
        <h1>${known ? 'How many are you feeding?' : 'How big a batch?'}</h1>
        <p class="as-written">${known ? `As written it serves ${servingsText(r.servings)}${r.yield_text ? ` (${esc(r.yield_text)})` : ''}.` : r.yield_text ? `As written it makes ${esc(r.yield_text.replace(/^makes\s+/i, ''))}.` : 'Everything scales with it.'}</p>
        <div class="big-stepper">
          <button data-step="-1" aria-label="Fewer">${icon('minus')}</button>
          <output>${big}<small>${known ? (r.servings * s.factor === 1 ? 'serving' : 'servings') : 'batch'}${r.yield_text && s.factor !== 1 ? ` · ${esc(scaledYield(r.yield_text, s.factor))}` : ''}</small></output>
          <button data-step="1" aria-label="More">${icon('plus')}</button>
        </div>
        <div class="multipliers">${opts.map(([k, label]) => `<button data-x="${k}" class="${Math.abs(s.factor - k) < 1e-9 ? 'on' : ''}"><b>${known ? servingsText(r.servings * k) : `×${servingsText(k)}`}</b>${label}</button>`).join('')}</div>
      </div>`;
      $$('[data-x]', inner).forEach((b) => b.addEventListener('click', () => set({ factor: +b.dataset.x })));
      $$('[data-step]', inner).forEach((b) => b.addEventListener('click', () => {
        const dir = +b.dataset.step;
        let f = s.factor;
        if (known) { const now = r.servings * f; f = Math.max(1, dir > 0 ? Math.floor(now + 1e-9) + 1 : Math.ceil(now - 1e-9) - 1) / r.servings; }
        else f = Math.max(0.5, f + dir * 0.5);
        set({ factor: f });
      }));
      foot.innerHTML = `<button class="btn primary" id="fwd">Gather ingredients ${icon('next')}</button>`;
      $('#fwd').onclick = () => { scales.set(r.id, s.factor); set({ phase: 'gather' }); };
      return;
    }

    if (phase === 'gather') {
      inner.innerHTML = `<div class="gather"><h1>Mise en place</h1>
        <p>Get everything out before you start${s.factor !== 1 ? `, scaled ×${servingsText(s.factor)}` : ''}. Tap each one as it's ready.</p>${checklist()}</div>`;
      $$('[data-check]', inner).forEach((b) => b.addEventListener('click', () => toggle(+b.dataset.check)));
      foot.innerHTML = `<button class="btn back" id="bk" aria-label="Back">${icon('back')}</button><button class="btn primary" id="fwd">Start step 1 ${icon('next')}</button>`;
      $('#bk').onclick = () => set({ phase: 'serve' });
      $('#fwd').onclick = () => set({ phase: 'steps', step: 0 });
      return;
    }

    if (phase === 'steps') {
      let n = -1;
      inner.innerHTML = `<ol class="flow">${r.steps.map((l, i) => {
        if (l.section) return `<li class="sec">${esc(l.section)}</li>`;
        n++;
        const cls = n === s.step ? 'now' : n < s.step ? 'done' : '';
        let extra = '';
        if (n === s.step) {
          const need = uses[i].map((k) => { const a = amt(k); return `<div>${a.amount ? `<b class="${s.factor !== 1 ? 'scaled' : ''}">${esc(a.amount)}</b> ` : ''}${esc(a.name)}</div>`; }).join('');
          const ts = findTimers(l.text);
          extra = (need ? `<div class="uses"><span class="eyebrow">For this step</span>${need}</div>` : '')
            + (ts.length ? `<div class="timer-btns">${ts.map((t, k) => `<button class="btn" data-timer="${k}">${icon('timer')} ${esc(t.label)}</button>`).join('')}</div>` : '');
        }
        return `<li class="st ${cls}" data-n="${n}"><span class="n">${n + 1}</span><div><div class="tx">${stepHtml(l.text, s.factor)}</div>${extra}</div></li>`;
      }).join('')}</ol>`;
      $$('.st', inner).forEach((el) => el.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        const k = +el.dataset.n;
        if (k !== s.step) set({ step: k });
      }));
      const line = r.steps[stepAt[s.step]].text;
      const ts = findTimers(line);
      $$('[data-timer]', inner).forEach((b) => b.addEventListener('click', () => {
        const t = ts[+b.dataset.timer];
        startTimer({ recipe: r.id, title: r.title, label: timerLabel(s.step, line, t), step: s.step, seconds: t.seconds });
        toast(`Timer set: ${clock(t.seconds)}`);
      }));
      const last = s.step === stepAt.length - 1;
      foot.innerHTML = `<button class="btn back" id="bk" aria-label="Previous step">${icon('back')}</button>
        <button class="btn primary" id="fwd">${last ? `Finish ${icon('check')}` : `Next step ${icon('next')}`}</button>`;
      $('#bk').onclick = () => (s.step ? set({ step: s.step - 1 }) : set({ phase: 'gather' }));
      $('#fwd').onclick = () => (last ? finish() : set({ step: s.step + 1 }));
      // Keep the current step in view, a little above the middle.
      requestAnimationFrame(() => {
        const now = $('.st.now', inner);
        if (now) main.scrollTo({ top: Math.max(0, now.offsetTop - main.clientHeight * 0.22), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      });
      return;
    }

    // done
    inner.innerHTML = `<div class="finish"><h1>Done.</h1><p>Enjoy the ${esc(r.title.toLowerCase().startsWith('the ') ? r.title.slice(4) : r.title)}.</p>
      <div class="row" style="justify-content:center"><a class="btn primary" href="#r/${r.id}">Back to the recipe</a><a class="btn" href="#">The book</a></div></div>`;
    foot.innerHTML = '';
  }

  async function finish() {
    set({ phase: 'done' });
    end();
    try {
      put(await api(`/api/recipes/${r.id}/cooked`, { method: 'POST', body: { servings: r.servings ? r.servings * s.factor : null } }));
    } catch { /* offline: not counted */ }
  }

  // Ingredients sheet, from any step.
  $('#ingBtn').addEventListener('click', () => {
    const sh = sheet(`<h2>Ingredients</h2><p class="muted">${s.factor !== 1 ? `Scaled ×${servingsText(s.factor)}. ` : ''}Tap to check off.</p>${checklist()}<div class="row"><button class="btn" data-close>Close</button></div>`);
    sh.addEventListener('click', (e) => {
      const b = e.target.closest('[data-check]');
      if (!b) return;
      toggle(+b.dataset.check);
      b.classList.toggle('done', s.checked.includes(+b.dataset.check));
    });
  });

  // A timer of your own.
  $('#timerBtn').addEventListener('click', () => {
    const sh = sheet(`<h2>Set a timer</h2>
      <div class="custom-timer"><input type="number" id="tm" min="1" max="600" value="10" inputmode="numeric"><span>minutes</span></div>
      <div class="multipliers" style="grid-template-columns:repeat(4,1fr)">${[1, 5, 15, 30].map((m) => `<button data-m="${m}"><b>${m}</b>min</button>`).join('')}</div>
      <div class="row"><button class="btn" data-close>Cancel</button><button class="btn primary" id="go">Start</button></div>`);
    const begin = (m) => {
      if (!(m > 0)) return;
      const n = s.phase === 'steps' ? s.step : 0;
      startTimer({ recipe: r.id, title: r.title, label: s.phase === 'steps' ? `Step ${n + 1} · ${m} min` : `${m} min`, step: n, seconds: Math.round(m * 60) });
      sh.close();
    };
    $$('[data-m]', sh).forEach((b) => b.addEventListener('click', () => begin(+b.dataset.m)));
    $('#go', sh).addEventListener('click', () => begin(+$('#tm', sh).value));
  });

  const stopDock = mountDock($('#dock'), {
    onGoto: (recipe, step) => (recipe === r.id ? set({ phase: 'steps', step }) : go(`#cook/${recipe}`)),
  });

  // Arrow keys and swipes move between steps.
  const key = (e) => {
    if (s.phase !== 'steps' || e.target.closest('input, textarea') || document.querySelector('.sheet-bg')) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ') { e.preventDefault(); $('#fwd')?.click(); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); $('#bk')?.click(); }
  };
  let touch = null;
  const ts = (e) => { touch = [e.touches[0].clientX, e.touches[0].clientY]; };
  const te = (e) => {
    if (!touch || s.phase !== 'steps') return;
    const dx = e.changedTouches[0].clientX - touch[0];
    const dy = e.changedTouches[0].clientY - touch[1];
    touch = null;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50) (dx < 0 ? $('#fwd') : $('#bk'))?.click();
  };
  document.addEventListener('keydown', key);
  main.addEventListener('touchstart', ts, { passive: true });
  main.addEventListener('touchend', te, { passive: true });

  // Keep the screen awake while cooking.
  let lock = null;
  const wake = async () => { try { if (document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed */ } };
  document.addEventListener('visibilitychange', wake);
  wake();

  save(s);
  draw();

  return () => {
    document.body.classList.remove('cooking');
    document.removeEventListener('keydown', key);
    document.removeEventListener('visibilitychange', wake);
    lock?.release().catch(() => {});
    stopDock();
    // Finished with nothing left running: tidy this recipe's rung-out timers.
    if (s.phase === 'done' && !timers().some((t) => t.recipe === r.id && !t.ringing)) clearRecipeTimers(r.id);
  };
}
