// Sign in with your name and PIN, or set up the household's book on the very first visit.
import { api, esc, $, $$ } from './ui.js';
import { MARK } from './icons.js';
import { pinProblem } from './pin.js';

export async function signIn(root, done) {
  let people = [];
  try { people = await api('/api/profiles'); } catch (err) {
    root.innerHTML = `<div class="signin"><div class="brand">${MARK}<span>Mise</span></div><p class="lede">${esc(err.message)}</p></div>`;
    return;
  }
  const head = `<div class="brand">${MARK}<span>Mise</span></div>`;

  if (!people.length) {
    root.innerHTML = `<main class="signin">${head}<p class="lede">The household recipe book. Start yours.</p>
      <form id="f">
        <label class="field"><span>Your name</span><input type="text" name="name" required autocomplete="given-name"></label>
        <label class="field"><span>Choose a PIN</span><input class="pin" type="password" name="pin" inputmode="numeric" pattern="[0-9]*" minlength="6" maxlength="8" autocomplete="new-password" required>
          <small>6 to 8 digits. Not an easy one like 123456.</small></label>
        <label class="field"><span>PIN again</span><input class="pin" type="password" name="pin2" inputmode="numeric" pattern="[0-9]*" minlength="6" maxlength="8" autocomplete="new-password" required></label>
        <p class="error" id="err"></p>
        <button class="btn primary big" style="width:100%;justify-content:center">Create the book</button>
      </form></main>`;
    $('#f').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const pin = fd.get('pin');
      const bad = pinProblem(pin) || (pin !== fd.get('pin2') ? "The PINs don't match" : null);
      if (bad) return void ($('#err').textContent = bad);
      try {
        await api('/api/profiles', { method: 'POST', body: { name: fd.get('name'), pin } });
        done();
      } catch (err) { $('#err').textContent = err.message; }
    });
    return;
  }

  let pick = people.length === 1 ? people[0].id : null;
  try { pick = +localStorage.getItem('mise.who') || pick; } catch { /* ignore */ }
  root.innerHTML = `<main class="signin">${head}<p class="lede">The household recipe book.</p>
    <form id="f">
      <div class="who">${people.map((p) => `<button type="button" data-id="${p.id}" class="${p.id === pick ? 'on' : ''}">${esc(p.name)}</button>`).join('')}</div>
      <label class="field"><span>PIN</span><input class="pin" type="password" name="pin" inputmode="numeric" pattern="[0-9]*" minlength="4" maxlength="8" autocomplete="current-password" required></label>
      <p class="error" id="err"></p>
      <button class="btn primary big" style="width:100%;justify-content:center">Open the book</button>
    </form></main>`;
  $$('.who button').forEach((b) => b.addEventListener('click', () => {
    pick = +b.dataset.id;
    $$('.who button').forEach((x) => x.classList.toggle('on', x === b));
    $('input[name=pin]').focus();
  }));
  $('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pick) return void ($('#err').textContent = 'Choose who you are');
    try {
      await api('/api/login', { method: 'POST', body: { profile_id: pick, pin: new FormData(e.target).get('pin') } });
      try { localStorage.setItem('mise.who', pick); } catch { /* ignore */ }
      done();
    } catch (err) { $('#err').textContent = err.message; }
  });
}
