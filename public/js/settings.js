// Settings: you, the household, the Claude connector, sign out.
import { store, clear } from './store.js';
import { api, esc, $, toast, confirmSheet, day } from './ui.js';
import { icon } from './icons.js';
import { topbar } from './app.js';
import { pinProblem } from './pin.js';

export async function settings(root) {
  const me = store.me.offline ? store.me : (store.me = await api('/api/me'));
  const mcp = `${location.origin}/mcp`;
  root.innerHTML = `${topbar()}<main class="narrow">
    <h1>Settings</h1>
    <div class="section"><h2>You</h2>
      <form id="name" class="row" style="flex-wrap:nowrap"><input type="text" name="name" value="${esc(me.name)}" aria-label="Your name" required><button class="btn">Save</button></form>
      <form id="pin" style="margin-top:14px"><label class="field"><span>New PIN</span><input class="pin" type="password" name="pin" inputmode="numeric" pattern="[0-9]*" minlength="6" maxlength="8" autocomplete="new-password" required></label>
        <button class="btn">Change PIN</button></form>
    </div>
    <div class="section"><h2>Household</h2>
      <p>Everyone here shares one book. Each person signs in with their own PIN.</p>
      <ul class="people">${(me.household || []).map((p) => `<li><span>${esc(p.name)}</span>${p.id === me.id ? '<span class="muted">you</span>' : ''}</li>`).join('')}</ul>
      <form id="add"><div class="grid2"><label class="field"><span>Name</span><input type="text" name="name" required></label>
        <label class="field"><span>Their PIN</span><input class="pin" type="password" name="pin" inputmode="numeric" pattern="[0-9]*" minlength="6" maxlength="8" autocomplete="new-password" required></label></div>
        <button class="btn">${icon('users')} Add person</button></form>
    </div>
    <div class="section"><h2>Claude</h2>
      ${me.claude?.connected ? `<p>Connected since ${day(me.claude.since)}. Send Claude a link, a photo of a cookbook page or a recipe card, and say "save this to Mise". Ask it to find recipes too: "what can I make with chicken and lemons?"</p>
        <button class="btn danger" id="disconnect">Disconnect Claude</button>`
        : `<p>Add Mise to Claude once, then send it links and photos from your phone and it saves them here.</p>
        <ol class="howto"><li>In Claude, open Settings, then Connectors, and choose Add custom connector.</li><li>Name it Mise and paste this URL:</li></ol>
        <div class="copyline"><input type="text" value="${esc(mcp)}" readonly id="mcp"><button class="btn" id="copy">${icon('copy')} Copy</button></div>
        <ol class="howto" start="3" style="margin-top:12px"><li>Choose Connect, pick your name and enter your PIN.</li></ol>`}
    </div>
    <div class="section"><h2>On your phone</h2>
      <p>On iPhone, open Mise in Safari, tap Share, then Add to Home Screen. It opens full screen and keeps the book for cooking offline. Cook mode keeps the screen on; timers ring when Mise is on screen.</p>
    </div>
    <div class="section"><button class="btn" id="out">Sign out</button></div>
  </main>`;

  $('#name').addEventListener('submit', async (e) => {
    e.preventDefault();
    store.me = await api('/api/me', { method: 'PATCH', body: { name: new FormData(e.target).get('name') } });
    toast('Saved');
  });
  $('#pin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = new FormData(e.target).get('pin');
    const bad = pinProblem(pin);
    if (bad) return toast(bad);
    await api('/api/me', { method: 'PATCH', body: { pin } });
    e.target.reset();
    toast('PIN changed');
  });
  $('#add').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const bad = pinProblem(fd.get('pin'));
    if (bad) return toast(bad);
    try {
      await api('/api/profiles', { method: 'POST', body: { name: fd.get('name'), pin: fd.get('pin') } });
      toast(`Added ${fd.get('name')}`);
      settings(root);
    } catch (err) { toast(err.message); }
  });
  $('#copy')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(mcp); toast('Copied'); } catch { $('#mcp').select(); }
  });
  $('#disconnect')?.addEventListener('click', async () => {
    if (!(await confirmSheet({ title: 'Disconnect Claude?', text: 'Claude will no longer be able to add or find recipes until you connect it again.', ok: 'Disconnect' }))) return;
    await api('/api/claude/disconnect', { method: 'POST' });
    toast('Disconnected');
    settings(root);
  });
  $('#out').addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    clear();
    location.replace('/');
  });
}
