// /authorize: the page Claude opens when someone adds the Mise connector.
// Pick a profile, enter its PIN, allow. The grant carries { pid } to the MCP handler.
import { AuthorizationError, CimdFetchError } from '@cloudflare/workers-oauth-provider';
import { checkPin } from './index.js';
import { MARK } from '../public/js/icons.js';

const SCOPES = ['mise', 'offline_access'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(body, status = 200, headers = new Headers()) {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  // Never inside another page's frame, so nobody can lay this page under theirs and steer the clicks.
  headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  headers.set('X-Frame-Options', 'DENY');
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Connect to Mise</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Young+Serif&family=Figtree:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/styles.css">
<style>
  .auth { max-width: 440px; margin: 0 auto; padding: calc(env(safe-area-inset-top) + 32px) 16px 40px; }
  .auth .brand { margin-bottom: 32px; }
  .auth h1 { font-family: var(--serif); font-size: 32px; line-height: 1.1; margin: 0 0 10px; font-weight: 400; }
  .auth p { color: var(--ink2); margin: 0 0 18px; }
  .who { display: grid; gap: 8px; margin: 0 0 18px; }
  .who label { display: flex; align-items: center; gap: 12px; padding: 14px; border: 1px solid var(--line); border-radius: var(--r); cursor: pointer; background: var(--card); }
  .who input { accent-color: var(--accent); width: 18px; height: 18px; }
  .who label:has(input:checked) { border-color: var(--accent); background: var(--accent-soft); }
  .auth .row { display: flex; gap: 10px; margin-top: 20px; }
  .auth .row .btn { flex: 1; justify-content: center; }
  .auth .small { font-size: 13px; color: var(--muted); margin-top: 18px; }
  .auth .error { color: var(--danger); margin: 0 0 14px; }
</style></head><body><div class="gingham"></div><main class="auth"><div class="brand">${MARK}<span>Mise</span></div>${body}</main></body></html>`, { status, headers });
}

const message = (text) => page(`<h1>Can't connect</h1><p>${esc(text)}</p><p class="small">Close this window and add the connector again.</p>`, 400);

function form(details, handle, profiles, { error, pid } = {}) {
  const name = esc(details.clientName || 'An app');
  return `<h1>Connect ${name}</h1>
    <p>${name} will be able to read, add and edit recipes in your household's book. Access goes to <b>${esc(details.redirectHost)}</b>.</p>
    ${details.redirectIsLoopback ? '<p class="error">This sends access to an app on this computer. Continue only if you just started connecting from it.</p>' : ''}
    ${error ? `<p class="error">${esc(error)}</p>` : ''}
    <form method="post">
      <input type="hidden" name="handle" value="${esc(handle)}">
      <div class="who">${profiles.map((p, i) => `<label><input type="radio" name="pid" value="${p.id}" ${(pid ? +pid === p.id : i === 0) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>
      <label class="field"><span>PIN</span><input class="pin" type="password" name="pin" inputmode="numeric" pattern="[0-9]*" minlength="6" maxlength="8" autocomplete="current-password" required autofocus></label>
      <div class="row">
        <button class="btn" name="decision" value="deny" formnovalidate>Cancel</button>
        <button class="btn primary" name="decision" value="approve">Allow</button>
      </div>
    </form>
    <p class="small">You can disconnect any time in Mise, Settings.</p>`;
}

export async function authorize(req, env) {
  const oauth = env.OAUTH_PROVIDER;
  try {
    const request = await oauth.parseAuthRequest(req);
    const details = await oauth.describeConsent(request);
    const { results: profiles } = await env.DB.prepare('SELECT id, name FROM profiles ORDER BY id').all();
    if (!profiles.length) return message('Open Mise and set up your household first.');

    if (req.method === 'GET') {
      const consent = await oauth.beginConsent(request);
      return page(form(details, consent.handle, profiles), 200, consent.headers);
    }

    const f = await req.formData();
    const handle = String(f.get('handle') || '');
    if (f.get('decision') !== 'approve') {
      const denied = await oauth.denyConsent(req, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    const pid = +f.get('pid');
    const check = await checkPin(env, req, pid, String(f.get('pin') || ''));
    if (!check.ok) return page(form(details, handle, profiles, { error: check.error, pid }), 401);

    const scope = request.scope.filter((s) => SCOPES.includes(s));
    const approved = await oauth.approveConsent(req, handle, { scope });
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: String(pid),
      metadata: { profile: profiles.find((p) => p.id === pid)?.name, connected_at: Date.now() },
      scope: approved.request.scope,
      props: { pid },
    });
    approved.headers.set('Location', redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (err) {
    if (err instanceof AuthorizationError && err.redirectTo) return Response.redirect(err.redirectTo, 302);
    if (err instanceof AuthorizationError) return message(err.description || 'That sign-in request is not valid or has expired.');
    if (err instanceof CimdFetchError) return message('This app could not be verified.');
    throw err;
  }
}
