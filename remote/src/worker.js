/*
 * Mugar IPTV remote. Keeps, for one owner, a set of lists, a set of TVs and which list each TV uses.
 *
 * The server never sees a list address or the owner's password:
 *   - the portal derives two keys from the password in the browser; only the second (auth) is sent, and only
 *     its hash is stored. The first unwraps the vault key, which also never leaves the browser in the clear;
 *   - lists, TV names and TV keys arrive encrypted with the vault key;
 *   - what a TV downloads (its list) arrives encrypted with that TV's own key, which came to the portal inside
 *     the QR code's fragment and never through this server.
 * All this server can do is hand opaque blobs to whoever proves they may have them.
 */
const SESSION_DAYS = 30;
const MAX_FAILS = 5, LOCK_MINUTES = 15;
const BLOB_MAX = 8192;   // an encrypted list is a few hundred bytes
const ID = /^[0-9a-f]{32}$/;
const B64 = /^[A-Za-z0-9_-]+$/;

let ready = null;
function prepare(db) {
  if (!ready) {
    ready = db.batch([
      db.prepare('CREATE TABLE IF NOT EXISTS account (id INTEGER PRIMARY KEY CHECK (id = 1), salt TEXT NOT NULL, iter INTEGER NOT NULL, auth_hash TEXT NOT NULL, vault TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0)'),
      db.prepare('CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS lists (id TEXT PRIMARY KEY, enc TEXT NOT NULL, updated INTEGER NOT NULL)'),
      db.prepare('CREATE TABLE IF NOT EXISTS tvs (id TEXT PRIMARY KEY, token_hash TEXT, name TEXT NOT NULL, key TEXT, list_id TEXT, payload TEXT, payload_at INTEGER NOT NULL DEFAULT 0, status TEXT, status_at INTEGER NOT NULL DEFAULT 0, seen_at INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)'),
    ]).catch(error => { ready = null; throw error; });
  }
  return ready;
}

const now = () => Math.floor(Date.now() / 1000);
const blob = value => typeof value === 'string' && value.length > 0 && value.length <= BLOB_MAX && B64.test(value);
async function sha256(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function token() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}
function json(body, status, cors) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (cors) Object.assign(headers, CORS);
  return new Response(JSON.stringify(body), { status: status || 200, headers });
}
// The TV app is not served from this origin, so its two endpoints answer any origin. They carry no cookie:
// the TV proves itself with its own token.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '86400' };
async function body(request) {
  const text = await request.text();
  if (text.length > BLOB_MAX * 4) return null;
  try { const value = JSON.parse(text); return value && typeof value === 'object' && !Array.isArray(value) ? value : null; } catch (e) { return null; }
}
function bearer(request) {
  const header = request.headers.get('Authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}
async function signedIn(request, db) {
  const value = bearer(request);
  if (!/^[0-9a-f]{64}$/.test(value)) return false;
  const row = await db.prepare('SELECT expires FROM sessions WHERE token_hash = ?').bind(await sha256(value)).first();
  return !!row && row.expires > now();
}
async function openSession(db) {
  const value = token();
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires < ?').bind(now()),
    db.prepare('INSERT INTO sessions (token_hash, expires) VALUES (?, ?)').bind(await sha256(value), now() + SESSION_DAYS * 86400),
  ]);
  return value;
}

async function tvApi(request, db, id, action) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (!ID.test(id)) return json({ error: 'bad id' }, 400, true);
  const tv = await db.prepare('SELECT token_hash, payload, payload_at FROM tvs WHERE id = ?').bind(id).first();
  // an unknown TV and a TV added by hand (no token) look the same from outside: not paired
  if (!tv || !tv.token_hash) return json({ paired: false }, 404, true);
  if (!same(await sha256(bearer(request)), tv.token_hash)) return json({ error: 'not allowed' }, 401, true);
  if (action === '' && request.method === 'GET') {
    await db.prepare('UPDATE tvs SET seen_at = ? WHERE id = ?').bind(now(), id).run();
    return json({ paired: true, payload: tv.payload || null, at: tv.payload_at }, 200, true);
  }
  if (action === 'status' && request.method === 'POST') {
    const data = await body(request);
    if (!data || !blob(data.status)) return json({ error: 'bad status' }, 400, true);
    await db.prepare('UPDATE tvs SET status = ?, status_at = ?, seen_at = ? WHERE id = ?').bind(data.status, now(), now(), id).run();
    return json({ ok: true }, 200, true);
  }
  return json({ error: 'not found' }, 404, true);
}

async function api(request, env, path) {
  const db = env.DB, method = request.method;
  await prepare(db);
  const parts = path.split('/').filter(Boolean);   // after /api

  if (parts[0] === 'tv') return tvApi(request, db, parts[1] || '', parts[2] || '');

  if (parts[0] === 'state' && method === 'GET') {
    const account = await db.prepare('SELECT salt, iter FROM account WHERE id = 1').first();
    return json(account ? { setup: true, salt: account.salt, iter: account.iter } : { setup: false });
  }
  if (parts[0] === 'setup' && method === 'POST') {
    const data = await body(request);
    if (!env.SETUP_CODE || !data || !same(String(data.code || ''), String(env.SETUP_CODE))) return json({ error: 'código de instalação errado' }, 403);
    if (!blob(data.salt) || !blob(data.auth) || !blob(data.vault) || !(data.iter >= 100000 && data.iter <= 5000000)) return json({ error: 'dados inválidos' }, 400);
    const made = await db.prepare('INSERT OR IGNORE INTO account (id, salt, iter, auth_hash, vault) VALUES (1, ?, ?, ?, ?)').bind(data.salt, Math.floor(data.iter), await sha256(data.auth), data.vault).run();
    if (!made.meta || !made.meta.changes) return json({ error: 'a conta já existe' }, 409);
    return json({ session: await openSession(db) });
  }
  if (parts[0] === 'login' && method === 'POST') {
    const data = await body(request);
    const account = await db.prepare('SELECT auth_hash, vault, fails, locked_until FROM account WHERE id = 1').first();
    if (!account || !data || !blob(data.auth)) return json({ error: 'senha errada' }, 401);
    if (account.locked_until > now()) return json({ error: 'muitas tentativas; espere ' + Math.ceil((account.locked_until - now()) / 60) + ' min' }, 429);
    if (!same(await sha256(data.auth), account.auth_hash)) {
      const fails = account.fails + 1, lock = fails >= MAX_FAILS;
      await db.prepare('UPDATE account SET fails = ?, locked_until = ? WHERE id = 1').bind(lock ? 0 : fails, lock ? now() + LOCK_MINUTES * 60 : 0).run();
      return json({ error: 'senha errada' }, 401);
    }
    await db.prepare('UPDATE account SET fails = 0, locked_until = 0 WHERE id = 1').run();
    return json({ session: await openSession(db), vault: account.vault });
  }

  // everything below is the owner's
  if (!(await signedIn(request, db))) return json({ error: 'entre de novo' }, 401);

  if (parts[0] === 'logout' && method === 'POST') {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(bearer(request))).run();
    return json({ ok: true });
  }
  if (parts[0] === 'data' && method === 'GET') {
    const [lists, tvs] = await db.batch([
      db.prepare('SELECT id, enc, updated FROM lists ORDER BY updated'),
      db.prepare('SELECT id, name, key, list_id, payload_at, status, status_at, seen_at, created, token_hash IS NOT NULL AS paired FROM tvs ORDER BY created'),
    ]);
    return json({ lists: lists.results, tvs: tvs.results, now: now() });
  }
  if (parts[0] === 'lists' && ID.test(parts[1] || '')) {
    if (method === 'PUT') {
      const data = await body(request);
      if (!data || !blob(data.enc)) return json({ error: 'dados inválidos' }, 400);
      await db.prepare('INSERT INTO lists (id, enc, updated) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET enc = ?2, updated = ?3').bind(parts[1], data.enc, now()).run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      // a TV that used it keeps what it already has on screen, but is given nothing from now on
      await db.batch([
        db.prepare('UPDATE tvs SET list_id = NULL, payload = NULL, payload_at = MAX(payload_at + 1, ?) WHERE list_id = ?').bind(now(), parts[1]),
        db.prepare('DELETE FROM lists WHERE id = ?').bind(parts[1]),
      ]);
      return json({ ok: true });
    }
  }
  if (parts[0] === 'tvs' && ID.test(parts[1] || '')) {
    if (method === 'PUT') {
      const data = await body(request);
      if (!data) return json({ error: 'dados inválidos' }, 400);
      const old = await db.prepare('SELECT id FROM tvs WHERE id = ?').bind(parts[1]).first();
      if (!old) {
        // pairing (token and key from the QR code) or a TV kept only as a note (neither)
        if (!blob(data.name)) return json({ error: 'falta o nome' }, 400);
        const paired = data.tokenHash !== undefined || data.key !== undefined;
        if (paired && (!/^[0-9a-f]{64}$/.test(data.tokenHash || '') || !blob(data.key))) return json({ error: 'pareamento inválido' }, 400);
        await db.prepare('INSERT INTO tvs (id, token_hash, name, key, created) VALUES (?, ?, ?, ?, ?)').bind(parts[1], paired ? data.tokenHash : null, data.name, paired ? data.key : null, now()).run();
      } else if (data.name !== undefined) {
        if (!blob(data.name)) return json({ error: 'nome inválido' }, 400);
        await db.prepare('UPDATE tvs SET name = ? WHERE id = ?').bind(data.name, parts[1]).run();
      }
      if (data.listId !== undefined) {
        // which list, and that list encrypted for this TV; both together or neither
        // payload_at only ever grows, even within one second: a TV's report names the version it applied
        const none = data.listId === null;
        if (!none && (!ID.test(data.listId) || !blob(data.payload))) return json({ error: 'lista inválida' }, 400);
        if (!none && !(await db.prepare('SELECT id FROM lists WHERE id = ?').bind(data.listId).first())) return json({ error: 'lista não existe' }, 404);
        await db.prepare('UPDATE tvs SET list_id = ?, payload = ?, payload_at = MAX(payload_at + 1, ?) WHERE id = ?').bind(none ? null : data.listId, none ? null : data.payload, now(), parts[1]).run();
      }
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM tvs WHERE id = ?').bind(parts[1]).run();
      return json({ ok: true });
    }
  }
  return json({ error: 'not found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await api(request, env, url.pathname.slice(4));
    } catch (error) {
      return json({ error: 'erro no servidor' }, 500, url.pathname.startsWith('/api/tv/'));
    }
  },
};
