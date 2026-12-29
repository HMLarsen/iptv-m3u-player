/*
 * Mugar IPTV remote. Keeps, for one owner, a set of lists, a set of TVs and which list each TV uses, and rings
 * a doorbell (a WebSocket message from the Hub below) the moment something a TV or the portal shows changes.
 *
 * The server never sees a list address, the owner's password, a TV name or a key:
 *   - the portal turns the password into two keys in the browser; one unwraps the vault key, the other proves
 *     who is signing in, and only a hash of it is stored here;
 *   - lists and TV names arrive encrypted with the vault key;
 *   - each TV's key is agreed by the portal and the TV with ECDH (P-256): the TV shows its public key in the QR
 *     code, the portal answers with a public key of its own through this server. Neither public key, nor
 *     anything else in the QR code, is enough to read what is sent to the TV;
 *   - a TV proves itself with a token whose hash (from the QR code) the owner registers when pairing.
 * The doorbell carries no data: on hearing it, a TV or the portal asks again over HTTPS, so a missed ring only
 * delays an update until the next check, never loses it.
 */
import { DurableObject } from 'cloudflare:workers';

const SESSION_DAYS = 30;
const MAX_FAILS = 5, LOCK_BASE = 15 * 60, LOCK_MAX = 24 * 3600;   // wrong tries per address, then a lock that doubles each time
const BODY_MAX = 64 * 1024;
const BLOB_MAX = 8192;          // an encrypted list is a few hundred bytes
const SEND_MAX = 50;            // TVs re-sent at once when a list is saved
const SEEN_EVERY = 300;         // a TV's "last seen" is written at most this often (s)

const LIST_ID = /^[0-9a-f]{32}$/;
const TV_ID = /^(?:[0-9a-f]{32}|[A-Za-z0-9_-]{22})$/;   // hex: TVs noted by the first portal; base64url: everything since
const TOKEN = /^[A-Za-z0-9_-]{43}$/;                    // 32 random bytes
const TOKEN_HASH = /^[A-Za-z0-9_-]{22}$/;               // first 16 bytes of SHA-256(token)
const PUB = /^[A-Za-z0-9_-]{87}$/;                      // P-256 public key, uncompressed (65 bytes)
const SESSION = /^[0-9a-f]{64}$/;
const B64 = /^[A-Za-z0-9_-]+$/;

/* ---------- schema: each step runs once, in order, and may safely run twice ---------- */
const STEPS = [
  // 1: the first server (3.5)
  [
    'CREATE TABLE IF NOT EXISTS account (id INTEGER PRIMARY KEY CHECK (id = 1), salt TEXT NOT NULL, iter INTEGER NOT NULL, auth_hash TEXT NOT NULL, vault TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0)',
    'CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS lists (id TEXT PRIMARY KEY, enc TEXT NOT NULL, updated INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS tvs (id TEXT PRIMARY KEY, token_hash TEXT, name TEXT NOT NULL, key TEXT, list_id TEXT, payload TEXT, payload_at INTEGER NOT NULL DEFAULT 0, status TEXT, status_at INTEGER NOT NULL DEFAULT 0, seen_at INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)',
  ],
  // 2: wrong tries per address; the portal's half of each TV's key agreement
  [
    'CREATE TABLE IF NOT EXISTS tries (who TEXT PRIMARY KEY, fails INTEGER NOT NULL, until INTEGER NOT NULL, locks INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL DEFAULT 0)',
    'ALTER TABLE tvs ADD COLUMN pair_pub TEXT',
    'CREATE INDEX IF NOT EXISTS tvs_list ON tvs (list_id)',
  ],
  // 3 (3.7.1): TVs are added only by pairing. Notes without the app, and TVs paired the old way (no key
  // agreement, so nothing can be sent to them), are dropped; a real TV just shows its QR code again.
  [
    'DELETE FROM tvs WHERE token_hash IS NULL OR pair_pub IS NULL',
  ],
];
let ready = null;
function prepare(db) {
  if (!ready) ready = migrate(db).catch(error => { ready = null; throw error; });
  return ready;
}
async function migrate(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)').run();
  const row = await db.prepare("SELECT v FROM meta WHERE k = 'schema'").first();
  for (let step = row ? row.v : 0; step < STEPS.length; step++) {
    for (const sql of STEPS[step]) {
      try { await db.prepare(sql).run(); } catch (error) {
        if (!/duplicate column/i.test(String(error && error.message))) throw error;   // another instance got there first
      }
    }
    await db.prepare("INSERT INTO meta (k, v) VALUES ('schema', ?1) ON CONFLICT(k) DO UPDATE SET v = MAX(v, ?1)").bind(step + 1).run();
  }
}

/* ---------- small helpers ---------- */
const now = () => Math.floor(Date.now() / 1000);
const blob = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= (max || BLOB_MAX) && B64.test(value);
function hex(bytes) { let out = ''; for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0'); return out; }
function b64u(bytes) { let text = ''; for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]); return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function digest(text) { return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))); }
const sha256 = async text => hex(await digest(text));
const tokenHash = async token => b64u((await digest(token)).slice(0, 16));
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const SAFE = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer' };
// The TV app is not served from this origin, so the device endpoints answer any origin. They carry no cookie:
// the TV proves itself with its own token. The owner's endpoints send no CORS headers at all.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400' };
function json(body, status, cors) { return new Response(JSON.stringify(body), { status: status || 200, headers: cors ? Object.assign({}, SAFE, CORS) : SAFE }); }
async function readBody(request) {
  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > BODY_MAX) return { tooBig: true };
  const text = await request.text();
  if (text.length > BODY_MAX) return { tooBig: true };
  try { const value = JSON.parse(text); return value && typeof value === 'object' && !Array.isArray(value) ? { value } : {}; } catch (e) { return {}; }
}
function bearer(request) {
  const header = request.headers.get('Authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}
// Cloudflare sets this header itself; a client cannot choose it.
const addressOf = request => request.headers.get('CF-Connecting-IP') || 'local';

/* ---------- wrong tries, counted per network address: a stranger guessing locks out only himself ---------- */
// Each try is counted before the password is looked at, in one statement: any number of tries sent at the same moment
// still gives at most MAX_FAILS answers. A right password erases the count (`cleared`).
async function tries(db, kind, request) {
  const who = await sha256('try|' + kind + '|' + addressOf(request)), at = now();
  const locked = await db.prepare('SELECT until FROM tries WHERE who = ? AND until > ?').bind(who, at).first();
  if (locked) return { who, wait: locked.until - at };   // already locked: nothing is written, so insisting does not use up the day's writes
  const done = await db.batch([
    db.prepare('DELETE FROM tries WHERE last < ?').bind(at - 2 * LOCK_MAX),
    db.prepare(`INSERT INTO tries (who, fails, until, locks, last) VALUES (?1, 1, 0, 0, ?2)
      ON CONFLICT(who) DO UPDATE SET last = ?2,
        fails = CASE WHEN until > ?2 THEN MAX(fails, ?3) + 1 WHEN until > 0 OR ?2 - last > ?4 THEN 1 ELSE fails + 1 END,
        until = CASE WHEN until > ?2 THEN until WHEN until = 0 AND ?2 - last <= ?4 AND fails + 1 >= ?3 THEN ?2 + MIN(?4, ?5 << MIN(locks, 7)) ELSE 0 END,
        locks = CASE WHEN until > ?2 THEN locks WHEN ?2 - last > ?4 THEN 0 WHEN until = 0 AND fails + 1 >= ?3 THEN locks + 1 ELSE locks END
      RETURNING fails, until`).bind(who, at, MAX_FAILS, LOCK_MAX, LOCK_BASE),
  ]);
  const row = done[1].results[0];
  return { who, wait: row.fails > MAX_FAILS ? Math.max(1, row.until - at) : 0 };
}
const cleared = (db, t) => db.prepare('DELETE FROM tries WHERE who = ?').bind(t.who).run();
const lockedOut = wait => json({ error: 'muitas tentativas erradas; espere ' + Math.ceil(wait / 60) + ' min' }, 429);

/* ---------- sessions ---------- */
async function signedIn(db, value) {
  if (!SESSION.test(value || '')) return false;
  const row = await db.prepare('SELECT expires FROM sessions WHERE token_hash = ?').bind(await sha256(value)).first();
  return !!row && row.expires > now();
}
async function openSession(db) {
  const value = hex(crypto.getRandomValues(new Uint8Array(32)));
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires < ?').bind(now()),
    db.prepare('INSERT INTO sessions (token_hash, expires) VALUES (?, ?)').bind(await sha256(value), now() + SESSION_DAYS * 86400),
  ]);
  return value;
}

/* ---------- the doorbell ---------- */
const hub = env => env.HUB.get(env.HUB.idFromName('hub'));
function ring(env, ctx, what) {
  ctx.waitUntil(hub(env).fetch('https://hub/notify', { method: 'POST', body: JSON.stringify(what) }).catch(() => null));
}
async function onlineTvs(env) {
  try { const res = await hub(env).fetch('https://hub/presence'); return (await res.json()).online || []; } catch (e) { return []; }
}

/* ---------- a TV ---------- */
async function device(request, env, ctx, action) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json({ error: 'not found' }, 404, true);
  const body = await readBody(request);
  if (body.tooBig) return json({ error: 'too big' }, 413, true);
  const data = body.value || {}, token = bearer(request), db = env.DB;
  if (!TV_ID.test(data.id || '') || !TOKEN.test(token)) return json({ error: 'bad request' }, 400, true);
  const tv = await db.prepare('SELECT token_hash, pair_pub, payload, payload_at, seen_at FROM tvs WHERE id = ?').bind(data.id).first();
  // "mugar: 1" lets the TV tell this answer from any other 404 (a wrong address, a page of the host)
  if (!tv || !tv.token_hash) return json({ mugar: 1, paired: false }, 404, true);
  if (!same(await tokenHash(token), tv.token_hash)) return json({ mugar: 1, error: 'not this tv' }, 401, true);
  if (action === 'check') {
    if (now() - tv.seen_at >= SEEN_EVERY) await db.prepare('UPDATE tvs SET seen_at = ? WHERE id = ?').bind(now(), data.id).run();
    return json({ mugar: 1, paired: true, pub: tv.pair_pub || null, payload: tv.payload || null, at: tv.payload_at }, 200, true);
  }
  if (action === 'status') {
    if (!blob(data.status)) return json({ error: 'bad status' }, 400, true);
    await db.prepare('UPDATE tvs SET status = ?, status_at = ?, seen_at = ? WHERE id = ?').bind(data.status, now(), now(), data.id).run();
    ring(env, ctx, { owner: true });
    return json({ mugar: 1, ok: true }, 200, true);
  }
  return json({ error: 'not found' }, 404, true);
}

/* ---------- the live connection (TV or portal) ---------- */
async function live(request, env) {
  if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return json({ error: 'expected websocket' }, 426);
  const offered = (request.headers.get('Sec-WebSocket-Protocol') || '').split(',').map(p => p.trim());
  if (!offered.includes('mugar.v1')) return json({ error: 'bad protocol' }, 400);
  const cred = offered.find(p => p !== 'mugar.v1') || '', db = env.DB;
  let tag = '';
  if (cred.startsWith('owner.')) {
    if (await signedIn(db, cred.slice(6))) tag = 'owner';
  } else if (cred.startsWith('tv.')) {
    // tv.<id>.<token>: ids may hold "." only as the separator
    const cut = cred.lastIndexOf('.'), id = cred.slice(3, cut), token = cred.slice(cut + 1);
    if (TV_ID.test(id) && TOKEN.test(token)) {
      const tv = await db.prepare('SELECT token_hash FROM tvs WHERE id = ?').bind(id).first();
      if (tv && tv.token_hash && same(await tokenHash(token), tv.token_hash)) tag = 'tv:' + id;
    }
  } else if (cred.startsWith('wait.')) {
    // a TV showing its code: it hears when it is paired. Nothing secret travels on this socket.
    const id = cred.slice(5);
    if (TV_ID.test(id)) tag = 'wait:' + id;
  }
  if (!tag) return json({ error: 'not allowed' }, 401);
  const headers = new Headers(request.headers);
  headers.set('X-Hub-Tag', tag);
  headers.set('X-Hub-From', (await sha256('ip|' + addressOf(request))).slice(0, 16));
  return hub(env).fetch(new Request('https://hub/connect', { headers }));
}

/* ---------- the owner ---------- */
async function owner(request, env, ctx, path) {
  const db = env.DB, method = request.method;
  if (path === 'state' && method === 'GET') {
    const account = await db.prepare('SELECT salt, iter FROM account WHERE id = 1').first();
    return json(account ? { setup: true, salt: account.salt, iter: account.iter } : { setup: false });
  }
  if (method !== 'POST') return json({ error: 'not found' }, 404);
  // a page of another site can only send plain text here without asking first (and it is never allowed): it cannot
  // spend the owner's tries for him
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') || '')) return json({ error: 'pedido inválido' }, 415);
  const body = await readBody(request);
  if (body.tooBig) return json({ error: 'pedido grande demais' }, 413);
  const data = body.value;
  if (!data) return json({ error: 'pedido inválido' }, 400);

  if (path === 'setup') {
    if (await db.prepare('SELECT id FROM account WHERE id = 1').first()) return json({ error: 'a conta já existe' }, 409);
    const t = await tries(db, 'setup', request);
    if (t.wait) return lockedOut(t.wait);
    // without SETUP_CODE (deleted after the account is made) nobody can ever create one
    if (!env.SETUP_CODE || !same(String(data.code || ''), String(env.SETUP_CODE))) return json({ error: 'código de instalação errado' }, 403);
    if (!blob(data.salt, 64) || !blob(data.auth, 64) || !blob(data.vault, 256) || !(data.iter >= 100000 && data.iter <= 5000000)) return json({ error: 'dados inválidos' }, 400);
    const made = await db.prepare('INSERT OR IGNORE INTO account (id, salt, iter, auth_hash, vault) VALUES (1, ?, ?, ?, ?)').bind(data.salt, Math.floor(data.iter), await sha256(data.auth), data.vault).run();
    if (!made.meta || !made.meta.changes) return json({ error: 'a conta já existe' }, 409);
    await cleared(db, t);
    return json({ session: await openSession(db) });
  }
  if (path === 'login') {
    const t = await tries(db, 'login', request);
    if (t.wait) return lockedOut(t.wait);
    const account = await db.prepare('SELECT auth_hash, vault FROM account WHERE id = 1').first();
    if (!account || !blob(data.auth, 64) || !same(await sha256(data.auth), account.auth_hash)) return json({ error: 'senha errada' }, 401);
    await cleared(db, t);
    return json({ session: await openSession(db), vault: account.vault });
  }

  // everything below needs a session
  const session = bearer(request);
  if (!(await signedIn(db, session))) return json({ error: 'entre de novo' }, 401);

  if (path === 'logout') {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(session)).run();
    return json({ ok: true });
  }
  if (path === 'logout-all') {
    await db.prepare('DELETE FROM sessions').run();
    ring(env, ctx, { closeOwners: true });
    return json({ ok: true });
  }
  if (path === 'password') {
    // the old password is proved again; the vault key stays the same, wrapped by the new password
    const t = await tries(db, 'login', request);
    if (t.wait) return lockedOut(t.wait);
    const account = await db.prepare('SELECT auth_hash FROM account WHERE id = 1').first();
    if (!blob(data.old, 64) || !same(await sha256(data.old), account.auth_hash)) return json({ error: 'senha atual errada' }, 401);
    await cleared(db, t);
    if (!blob(data.salt, 64) || !blob(data.auth, 64) || !blob(data.vault, 256) || !(data.iter >= 100000 && data.iter <= 5000000)) return json({ error: 'dados inválidos' }, 400);
    await db.batch([
      db.prepare('UPDATE account SET salt = ?, iter = ?, auth_hash = ?, vault = ? WHERE id = 1').bind(data.salt, Math.floor(data.iter), await sha256(data.auth), data.vault),
      db.prepare('DELETE FROM sessions WHERE token_hash <> ?').bind(await sha256(session)),
    ]);
    ring(env, ctx, { closeOwners: true });
    return json({ ok: true });
  }
  if (path === 'data') {
    const online = await onlineTvs(env);   // first: a TV found gone gets its "last seen" written, read just below
    const [lists, tvs] = await db.batch([
      db.prepare('SELECT id, enc, updated FROM lists ORDER BY updated'),
      db.prepare('SELECT id, name, key, list_id, payload_at, status, status_at, seen_at, created, token_hash IS NOT NULL AS paired FROM tvs ORDER BY created, id'),
    ]);
    return json({ lists: lists.results, tvs: tvs.results, online, now: now() });
  }

  if (path === 'list/save') {
    // the list and its copy for every TV that uses it, in one transaction: never one without the other
    if (!LIST_ID.test(data.id || '') || !blob(data.enc)) return json({ error: 'dados inválidos' }, 400);
    const send = Array.isArray(data.send) ? data.send : [];
    if (send.length > SEND_MAX || !send.every(s => s && TV_ID.test(s.tv || '') && blob(s.payload))) return json({ error: 'dados inválidos' }, 400);
    const at = now();
    await db.batch([
      db.prepare('INSERT INTO lists (id, enc, updated) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET enc = ?2, updated = ?3').bind(data.id, data.enc, at),
      ...send.map(s => db.prepare('UPDATE tvs SET payload = ?, payload_at = MAX(payload_at + 1, ?) WHERE id = ? AND list_id = ?').bind(s.payload, at, s.tv, data.id)),
    ]);
    ring(env, ctx, { owner: true, tvs: send.map(s => s.tv) });
    return json({ ok: true });
  }
  if (path === 'list/remove') {
    if (!LIST_ID.test(data.id || '')) return json({ error: 'dados inválidos' }, 400);
    const users = (await db.prepare('SELECT id FROM tvs WHERE list_id = ?').bind(data.id).all()).results.map(r => r.id);
    // a TV that used it keeps what it has on screen, and is given nothing new
    await db.batch([
      db.prepare('UPDATE tvs SET list_id = NULL, payload = NULL, payload_at = MAX(payload_at + 1, ?) WHERE list_id = ?').bind(now(), data.id),
      db.prepare('DELETE FROM lists WHERE id = ?').bind(data.id),
    ]);
    ring(env, ctx, { owner: true, tvs: users });
    return json({ ok: true });
  }

  if (path === 'tv/pair') {
    if (!TV_ID.test(data.id || '') || !blob(data.name) || !TOKEN_HASH.test(data.tokenHash || '') || !PUB.test(data.pub || '') || !blob(data.key, 256)) return json({ error: 'pareamento inválido' }, 400);
    const listId = data.listId || null, payload = data.payload || null, replace = data.replace || null;
    if (listId !== null && (!LIST_ID.test(listId) || !blob(payload))) return json({ error: 'lista inválida' }, 400);
    if (replace !== null && (!TV_ID.test(replace) || replace === data.id)) return json({ error: 'TV a substituir inválida' }, 400);
    if (await db.prepare('SELECT id FROM tvs WHERE id = ?').bind(data.id).first()) return json({ error: 'esta TV já está pareada' }, 409);
    let results;
    try {
      // one transaction: the new TV (only if its list still exists), then the old one it replaces (only if the new went in)
      results = await db.batch([
        db.prepare('INSERT INTO tvs (id, token_hash, name, key, pair_pub, list_id, payload, payload_at, created) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8 WHERE ?6 IS NULL OR EXISTS (SELECT 1 FROM lists WHERE id = ?6)')
          .bind(data.id, data.tokenHash, data.name, data.key, data.pub, listId, payload, now()),
        db.prepare('DELETE FROM tvs WHERE id = ?1 AND EXISTS (SELECT 1 FROM tvs WHERE id = ?2)').bind(replace || '', data.id),
      ]);
    } catch (error) {
      if (/UNIQUE|PRIMARY/i.test(String(error && error.message))) return json({ error: 'esta TV já está pareada' }, 409);
      throw error;
    }
    if (!results[0].meta.changes) return json({ error: 'a lista escolhida não existe mais' }, 409);
    ring(env, ctx, { owner: true, tvs: [data.id], drop: replace ? [replace] : [] });
    return json({ ok: true });
  }
  if (path === 'tv/rename') {
    if (!TV_ID.test(data.id || '') || !blob(data.name)) return json({ error: 'dados inválidos' }, 400);
    const done = await db.prepare('UPDATE tvs SET name = ? WHERE id = ?').bind(data.name, data.id).run();
    if (!done.meta.changes) return json({ error: 'esta TV não existe mais' }, 404);
    ring(env, ctx, { owner: true });
    return json({ ok: true });
  }
  if (path === 'tv/assign') {
    // which list, and that list encrypted for this TV: both or neither, and only a list that exists
    if (!TV_ID.test(data.id || '')) return json({ error: 'dados inválidos' }, 400);
    const listId = data.listId || null, payload = listId ? data.payload : null;
    if (listId !== null && (!LIST_ID.test(listId) || !blob(payload))) return json({ error: 'lista inválida' }, 400);
    const done = await db.prepare('UPDATE tvs SET list_id = ?1, payload = ?2, payload_at = MAX(payload_at + 1, ?3) WHERE id = ?4 AND (?1 IS NULL OR EXISTS (SELECT 1 FROM lists WHERE id = ?1))')
      .bind(listId, payload, now(), data.id).run();
    if (!done.meta.changes) return json({ error: 'a TV ou a lista não existe mais' }, 409);
    ring(env, ctx, { owner: true, tvs: [data.id] });
    return json({ ok: true });
  }
  if (path === 'tv/reload') {
    // restart the app on a TV that is on now (to unstick it from afar); the TV gets only {"t":"reload"}
    if (!TV_ID.test(data.id || '')) return json({ error: 'dados inválidos' }, 400);
    const tv = await db.prepare('SELECT token_hash FROM tvs WHERE id = ?').bind(data.id).first();
    if (!tv || !tv.token_hash) return json({ error: 'esta TV não existe mais' }, 404);
    let sent = { sent: 0 };
    try { sent = await (await hub(env).fetch('https://hub/reload', { method: 'POST', body: JSON.stringify({ id: data.id }) })).json(); } catch (e) { /* hub away */ }
    if (sent.wait) return json({ error: 'a TV acabou de receber esse pedido: espere alguns segundos' }, 429);
    if (!sent.sent) return json({ error: 'a TV está desligada' }, 409);
    return json({ ok: true });
  }
  if (path === 'tv/remove') {
    if (!TV_ID.test(data.id || '')) return json({ error: 'dados inválidos' }, 400);
    await db.prepare('DELETE FROM tvs WHERE id = ?').bind(data.id).run();
    // the TV hears it, finds itself unpaired, keeps the list it has and shows its code again
    ring(env, ctx, { owner: true, tvs: [data.id], drop: [data.id] });
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const path = url.pathname.slice(5), isDevice = path.startsWith('device/');
    try {
      await prepare(env.DB);
      if (isDevice) return await device(request, env, ctx, path.slice(7));
      if (path === 'live') return await live(request, env);
      return await owner(request, env, ctx, path);
    } catch (error) {
      console.log('error', path, String(error && error.message));
      return json({ error: 'erro no servidor' }, 500, isDevice);
    }
  },
};

/*
 * The Hub: one Durable Object that holds the open WebSockets of the TVs and of the portal, and rings them.
 * It keeps nothing but the sockets (hibernation: an idle socket costs nothing) and answers pings by itself.
 * A TV counts as online while its socket has pinged in the last 75 s. When it goes, "last seen" is written: now for
 * a connection that closes, the last ping for one that went silent (power cut, network gone).
 */
const ONLINE_FOR = 75000, SOCKETS_MAX = 200, PER_ADDRESS = 12, WAITING_MAX = 20;
export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/connect') return this.connect(request);
    if (path === '/notify') { this.notify(await request.json()); return new Response(null, { status: 204 }); }
    if (path === '/presence') { const online = this.online(); await this.saving; return Response.json({ online }); }
    if (path === '/reload') return Response.json(this.reload(String((await request.json()).id || '')));
    return new Response('not found', { status: 404 });
  }
  connect(request) {
    const tag = request.headers.get('X-Hub-Tag') || '', from = 'from:' + (request.headers.get('X-Hub-From') || '');
    if (!tag) return new Response('no tag', { status: 400 });
    if (this.ctx.getWebSockets().length >= SOCKETS_MAX) return new Response('busy', { status: 503 });
    if (this.ctx.getWebSockets(from).length >= PER_ADDRESS) return new Response('too many', { status: 429 });
    const waiting = tag.startsWith('wait:');
    if (waiting && this.ctx.getWebSockets('wait').length >= WAITING_MAX) return new Response('too many', { status: 429 });
    // one socket per TV: a new one replaces the old
    if (tag !== 'owner') for (const old of this.ctx.getWebSockets(tag)) this.close(old, 4000, 'replaced');
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, waiting ? [tag, from, 'wait'] : [tag, from]);
    server.serializeAttachment({ tag, at: Date.now() });
    if (tag === 'owner') server.send(JSON.stringify({ t: 'presence', online: this.online() }));
    if (tag.startsWith('tv:')) this.presence();
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'mugar.v1' } });
  }
  close(ws, code, reason) { try { ws.close(code, reason); } catch (e) { /* already closed */ } }
  send(tag, message) { for (const ws of this.ctx.getWebSockets(tag)) { try { ws.send(message); } catch (e) { /* closing */ } } }
  online(except) {
    const ids = new Set(), quiet = new Map(), at = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const info = ws.deserializeAttachment() || {};
      if (!info.tag || !info.tag.startsWith('tv:')) continue;
      const id = info.tag.slice(3), alive = this.alive(ws, info);
      if (at - alive > ONLINE_FOR) { this.close(ws, 4001, 'quiet'); quiet.set(id, alive); continue; }
      ids.add(id);
    }
    quiet.forEach((alive, id) => { if (!ids.has(id)) this.left(id, alive); });
    return Array.from(ids);
  }
  // the last sign of life of a socket (ms)
  alive(ws, info) {
    const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws);
    return Math.max(info.at || 0, pinged ? pinged.getTime() : 0);
  }
  // a TV went off: its "last seen" (never moved back)
  left(id, ms) {
    const at = Math.floor(ms / 1000);
    const save = this.env.DB.prepare('UPDATE tvs SET seen_at = ?1 WHERE id = ?2 AND seen_at < ?1').bind(at, id).run().catch(() => null);
    this.saving = Promise.all([this.saving, save]).then(() => null);
    this.ctx.waitUntil(this.saving);
  }
  presence(except) { this.send('owner', JSON.stringify({ t: 'presence', online: this.online(except) })); }
  notify(what) {
    for (const id of what.tvs || []) { this.send('tv:' + id, '{"t":"check"}'); this.send('wait:' + id, '{"t":"check"}'); }
    for (const id of what.drop || []) for (const ws of this.ctx.getWebSockets('tv:' + id)) this.close(ws, 4002, 'removed');
    if (what.owner) this.send('owner', '{"t":"refresh"}');
    if (what.closeOwners) for (const ws of this.ctx.getWebSockets('owner')) this.close(ws, 4003, 'signed out');
    if ((what.drop || []).length) this.presence();
  }
  // one restart per TV every 20 seconds at most; only to a TV that is on now
  reload(id) {
    this.reloaded = this.reloaded || new Map();
    const at = Date.now(), last = this.reloaded.get(id) || 0;
    if (!this.online().includes(id)) return { sent: 0 };
    if (at - last < 20000) return { sent: 0, wait: true };
    this.reloaded.set(id, at);
    if (this.reloaded.size > 500) this.reloaded.clear();
    this.send('tv:' + id, '{"t":"reload"}');
    return { sent: 1 };
  }
  webSocketMessage(ws, message) { if (message === 'ping') ws.send('pong'); }
  webSocketClose(ws) { this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }
  gone(ws) {
    const info = ws.deserializeAttachment() || {};
    this.close(ws, 1000, 'bye');
    if (!info.tag || !info.tag.startsWith('tv:')) return;
    const id = info.tag.slice(3), at = Date.now(), alive = this.alive(ws, info);
    if (!this.online(ws).includes(id)) this.left(id, at - alive > ONLINE_FOR ? alive : at);
    this.presence(ws);
  }
}
