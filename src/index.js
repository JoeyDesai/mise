// Mise — the household recipe book. One Worker serves the API, photos and the Claude connector; the app comes from ./public.
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { mcpHandler } from './mcp.js';
import { authorize } from './authorize.js';
import { json, cookie, randomHex, fail } from './util.js';
import { listRecipes, getRecipe, createRecipe, updateRecipe, deleteRecipe, markCooked, setImage, findByUrl } from './recipes.js';
import { readPage, readPhoto } from './importer.js';
import { pinProblem } from '../public/js/pin.js';

// __Host-: only this exact host can set it, so a sibling *.ridgelineva.com page can't plant a session here.
const COOKIE = '__Host-mise_s';
const COOKIE_ATTRS = 'Path=/; HttpOnly; Secure; SameSite=Strict';
const YEAR = 365 * 864e5;
const NET_TRIES = 20; // wrong PINs a day from one network, across all profiles
const NO_SIGNUP = 'Ask someone in your household to add you in Settings';

const app = {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === '/authorize') return authorize(req, env);
    if (/^\/img\/(image|scan)\//.test(url.pathname)) return photo(env, url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      return await route(req, env, ctx, url);
    } catch (err) {
      if (!err.status) console.error(err);
      return json({ error: err.message || 'Server error' }, err.status || 500);
    }
  },
};

// OAuth 2.1 in front of everything: /mcp needs a token (the Claude connector); all else falls through to the app.
const providers = new Map(); // by origin, so `wrangler dev` works too
function oauth(origin) {
  if (!providers.has(origin)) providers.set(origin, new OAuthProvider({
    apiRoute: '/mcp',
    apiHandler: mcpHandler,
    defaultHandler: app,
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: ['mise', 'offline_access'],
    resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin], resource_name: 'Mise' },
    requiredScopes: ['mise'],
    refreshTokenTTL: 365 * 86400,
    refreshTokenIdleTTL: 120 * 86400,
    clientRegistrationTTL: 365 * 86400,
  }));
  return providers.get(origin);
}

export default {
  fetch: (req, env, ctx) => oauth(new URL(req.url).origin).fetch(req, env, ctx),
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(env.DB.prepare('DELETE FROM pin_tries WHERE at < ?').bind(Date.now() - 864e5).run());
  },
};

// Photos are public by unguessable key, cached for good (a new photo gets a new key).
async function photo(env, url) {
  const key = decodeURIComponent(url.pathname.slice(5));
  if (!/^(image|scan)\/\d+-[0-9a-f]+\.\w+$/.test(key)) return new Response('Not found', { status: 404 });
  const obj = await env.PHOTOS.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('ETag', obj.httpEtag);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  return new Response(obj.body, { headers });
}

async function route(req, env, ctx, url) {
  const { pathname: p } = url;
  const m = req.method;

  // Writes come only from Mise's own pages: browsers send Origin with every POST, PUT, PATCH and DELETE.
  const origin = req.headers.get('Origin');
  if (m !== 'GET' && origin && origin !== new URL(env.APP_URL || url.origin).origin) return json({ error: 'Forbidden' }, 403);

  // Public: profile picker, sign-in, the very first profile.
  if (p === '/api/profiles' && m === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, name FROM profiles ORDER BY id').all();
    return json(results);
  }
  if (p === '/api/profiles' && m === 'POST') {
    const me = await currentProfile(req, env);
    if (!me && (await env.DB.prepare('SELECT 1 FROM profiles LIMIT 1').first())) return json({ error: NO_SIGNUP }, 403);
    return createProfile(req, env, me);
  }
  if (p === '/api/login' && m === 'POST') return login(req, env);

  const me = await currentProfile(req, env);
  if (!me) return json({ error: 'Sign in' }, 401);

  if (p === '/api/logout' && m === 'POST') {
    const token = cookie(req, COOKIE);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Max-Age=0; ${COOKIE_ATTRS}` });
  }
  if (p === '/api/me' && m === 'GET') return json(await meView(env, me));
  if (p === '/api/me' && m === 'PATCH') {
    const b = await req.json();
    const name = String(b.name ?? '').trim().slice(0, 40);
    if (name) await env.DB.prepare('UPDATE profiles SET name = ? WHERE id = ?').bind(name, me.id).run();
    if ('pin' in b) {
      const bad = pinProblem(b.pin);
      if (bad) return json({ error: bad }, 400);
      const f = await pinFields(String(b.pin));
      await env.DB.prepare('UPDATE profiles SET pin_hash = ?, pin_salt = ? WHERE id = ?').bind(f.pin_hash, f.pin_salt, me.id).run();
    }
    return json(await meView(env, { ...me, name: name || me.name }));
  }
  if (p === '/api/claude/disconnect' && m === 'POST') {
    const { items } = await env.OAUTH_PROVIDER.listUserGrants(String(me.id));
    await Promise.all(items.map((g) => env.OAUTH_PROVIDER.revokeGrant(g.id, String(me.id))));
    return json({ ok: true });
  }

  // ---------- recipes ----------
  if (p === '/api/recipes' && m === 'GET') return json(await listRecipes(env));
  if (p === '/api/recipes' && m === 'POST') {
    const id = await createRecipe(env, await req.json(), { by: me.id, via: 'app' });
    return json(await getRecipe(env, id), 201);
  }
  const r = p.match(/^\/api\/recipes\/(\d+)(?:\/(image|scan|cooked))?$/);
  if (r) {
    const [, id, sub] = r;
    if (!sub && m === 'GET') { const x = await getRecipe(env, id); return x ? json(x) : json({ error: 'No such recipe' }, 404); }
    if (!sub && m === 'PATCH') { await updateRecipe(env, id, await req.json()); return json(await getRecipe(env, id)); }
    if (!sub && m === 'DELETE') return (await deleteRecipe(env, id)) ? json({ ok: true }) : json({ error: 'No such recipe' }, 404);
    if ((sub === 'image' || sub === 'scan') && m === 'PUT') {
      await setImage(env, id, sub, await req.arrayBuffer(), (req.headers.get('Content-Type') || '').split(';')[0]);
      return json(await getRecipe(env, id));
    }
    if ((sub === 'image' || sub === 'scan') && m === 'DELETE') { await setImage(env, id, sub, null); return json(await getRecipe(env, id)); }
    if (sub === 'cooked' && m === 'POST') { await markCooked(env, id, me.id, (await req.json()).servings); return json(await getRecipe(env, id)); }
  }

  // ---------- imports ----------
  if (p === '/api/import/url' && m === 'POST') {
    const { url: link, force } = await req.json();
    const dupe = !force && (await findByUrl(env, link));
    if (dupe) return json({ duplicate: true, recipe: await getRecipe(env, dupe) });
    const { recipe, how } = await readPage(env, link);
    const id = await createRecipe(env, recipe, { by: me.id, via: 'link' });
    return json({ recipe: await getRecipe(env, id), how }, 201);
  }
  if (p === '/api/import/photo' && m === 'POST') {
    const type = (req.headers.get('Content-Type') || '').split(';')[0];
    if (!/^image\/(jpeg|png|webp)$/.test(type)) throw fail('Use a JPEG, PNG or WebP photo');
    const bytes = await req.arrayBuffer();
    if (bytes.byteLength > 8 * 1024 * 1024) throw fail('That photo is too large', 413);
    const recipe = await readPhoto(env, bytes, type);
    const id = await createRecipe(env, recipe, { by: me.id, via: 'photo' });
    await setImage(env, id, 'scan', bytes, type); // keep the page, to check the reading against
    return json({ recipe: await getRecipe(env, id) }, 201);
  }

  return json({ error: 'Not found' }, 404);
}

// ---------- profiles & sessions ----------

// `me` is the member adding someone; null for the first profile.
async function createProfile(req, env, me) {
  const b = await req.json();
  const name = String(b.name || '').trim().slice(0, 40);
  if (!name) return json({ error: 'Enter a name' }, 400);
  const bad = pinProblem(b.pin);
  if (bad) return json({ error: bad }, 400);
  const f = await pinFields(String(b.pin));
  // Signed out, the row goes in only while there are no profiles at all, in the same statement as that check.
  const row = await env.DB.prepare(`INSERT INTO profiles (name, pin_hash, pin_salt, created_at)
    SELECT ?, ?, ?, ? WHERE ? OR NOT EXISTS (SELECT 1 FROM profiles) RETURNING id`)
    .bind(name, f.pin_hash, f.pin_salt, Date.now(), me ? 1 : 0).first();
  if (!row) return json({ error: NO_SIGNUP }, 403);
  return me ? json({ ok: true, id: row.id }) : startSession(env, row.id);
}

async function login(req, env) {
  const { profile_id, pin } = await req.json();
  const r = await checkPin(env, req, profile_id, pin);
  if (!r.ok) return json({ error: r.error }, r.status);
  return startSession(env, r.profile.id);
}

// PIN check, shared with the connector sign-in page (same rules as Forge):
// - by network (an IPv4 address or an IPv6 /64): 20 wrong PINs a day, across all profiles;
// - by profile: the 5th wrong try locks it for 15 minutes, each wrong try after that twice as long, up to a day.
export async function checkPin(env, req, profileId, pin) {
  const now = Date.now();
  const day = now - 864e5;
  const id = typeof profileId === 'string' ? Number(profileId) : profileId;
  if (!Number.isSafeInteger(id)) return { ok: false, status: 404, error: 'Unknown profile' };
  const net = network(req);
  const t = await env.DB.prepare(`INSERT INTO pin_tries (net, at) SELECT ?1, ?2
    WHERE (SELECT COUNT(*) FROM pin_tries WHERE net = ?1 AND at > ?3) < ?4 RETURNING id`).bind(net, now, day, NET_TRIES).first();
  if (!t) {
    const o = await env.DB.prepare('SELECT MIN(at) AS at FROM pin_tries WHERE net = ? AND at > ?').bind(net, day).first();
    return { ok: false, status: 429, error: `Too many wrong PINs from this network. Try again in ${wait(o.at + 864e5 - now)}.` };
  }
  const uncount = env.DB.prepare('DELETE FROM pin_tries WHERE id = ?').bind(t.id);
  const n = 'CASE WHEN failed_at > ?2 OR locked_until > ?2 THEN failed_pins + 1 ELSE 1 END';
  const p = await env.DB.prepare(`UPDATE profiles SET failed_pins = ${n}, failed_at = ?1,
      locked_until = CASE WHEN ${n} >= 5 THEN ?1 + MIN(86400000, 900000 << MIN(${n} - 5, 7)) ELSE locked_until END
    WHERE id = ?3 AND (locked_until IS NULL OR locked_until <= ?1) RETURNING *`).bind(now, day, id).first();
  if (!p) {
    await uncount.run();
    const l = await env.DB.prepare('SELECT locked_until FROM profiles WHERE id = ?').bind(id).first();
    if (!l) return { ok: false, status: 404, error: 'Unknown profile' };
    return { ok: false, status: 429, error: `Too many tries. Try again in ${wait(l.locked_until - now)}.` };
  }
  if ((await hashPin(String(pin ?? ''), p.pin_salt)) !== p.pin_hash) return { ok: false, status: 401, error: 'Wrong PIN' };
  await env.DB.batch([
    env.DB.prepare('UPDATE profiles SET failed_pins = 0, locked_until = NULL, failed_at = NULL WHERE id = ? AND failed_pins = ?').bind(p.id, p.failed_pins),
    uncount,
  ]);
  return { ok: true, profile: p };
}

function network(req) {
  const ip = req.headers.get('CF-Connecting-IP') || '';
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail] = ip.split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const groups = tail === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill('0'), ...b];
  return `${groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

const wait = (ms) => (ms < 90 * 60000 ? `${Math.max(1, Math.ceil(ms / 60000))} min` : `${Math.ceil(ms / 3600000)} hours`);

async function startSession(env, pid) {
  const token = randomHex(32);
  await env.DB.prepare('INSERT INTO sessions (token, profile_id, created_at) VALUES (?, ?, ?)').bind(token, pid, Date.now()).run();
  return json({ ok: true, id: pid }, 200, { 'Set-Cookie': `${COOKIE}=${token}; Max-Age=${YEAR / 1000}; ${COOKIE_ATTRS}` });
}

async function currentProfile(req, env) {
  const token = cookie(req, COOKIE);
  if (!token) return null;
  return env.DB.prepare('SELECT p.* FROM sessions s JOIN profiles p ON p.id = s.profile_id WHERE s.token = ?').bind(token).first();
}

async function meView(env, p) {
  const { items } = await env.OAUTH_PROVIDER.listUserGrants(String(p.id));
  const { results: household } = await env.DB.prepare('SELECT id, name FROM profiles ORDER BY id').all();
  return {
    id: p.id, name: p.name, household,
    claude: { connected: items.length > 0, since: items.length ? Math.min(...items.map((g) => g.createdAt * 1000)) : null },
  };
}

async function hashPin(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function pinFields(pin) {
  const salt = randomHex(16);
  return { pin_hash: await hashPin(pin, salt), pin_salt: salt };
}
