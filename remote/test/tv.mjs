// A TV speaking the same protocol as the app: its identity, its requests, its key and its live connection.
// Used by remote.test.mjs and shots.mjs.
const enc = new TextEncoder(), dec = new TextDecoder();
export const b64u = bytes => Buffer.from(bytes).toString('base64url');
const sha = async data => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
export async function makeTv(server) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const tv = { id: b64u(crypto.getRandomValues(new Uint8Array(16))), token: b64u(crypto.getRandomValues(new Uint8Array(32))), priv: pair.privateKey,
    pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), rings: [], closed: null, ws: null };
  tv.tokenHash = b64u((await sha(tv.token)).slice(0, 16));
  const h = Buffer.from(await sha(Buffer.from(tv.pub, 'base64url'))).toString('hex').toUpperCase();
  tv.code = h.slice(0, 4) + '-' + h.slice(4, 8);
  tv.link = server.base + '/#p=' + tv.id + '.' + tv.tokenHash + '.' + tv.pub;
  tv.call = (action, body, token) => fetch(server.base + '/api/device/' + action, { method: 'POST', headers: { Authorization: 'Bearer ' + (token || tv.token), 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ id: tv.id }, body || {})) });
  tv.check = async () => { const res = await tv.call('check'); return { status: res.status, body: await res.json() }; };
  tv.key = async pairPub => {
    const theirs = await crypto.subtle.importKey('raw', Buffer.from(pairPub, 'base64url'), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, tv.priv, 256);
    const hkdf = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('mugar-pair-v2'), info: enc.encode('tv|' + tv.id) }, hkdf, 256);
    return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']);
  };
  tv.open = async (text, pairPub) => { const all = Buffer.from(text, 'base64url'); return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, await tv.key(pairPub), all.subarray(12)))); };
  tv.report = async (pairPub, status) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await tv.key(pairPub), enc.encode(JSON.stringify(status))));
    return tv.call('status', { status: b64u(Buffer.concat([iv, data])) });
  };
  tv.listen = paired => new Promise(resolve => {
    if (tv.ws) { try { tv.ws.close(); } catch (e) { /* gone */ } }
    const ws = new WebSocket(server.base.replace('http', 'ws') + '/api/live', ['mugar.v1', paired ? 'tv.' + tv.id + '.' + tv.token : 'wait.' + tv.id]);
    tv.ws = ws; tv.closed = null;
    clearInterval(tv.ping);
    tv.ping = setInterval(() => { try { ws.send('ping'); } catch (e) { /* closed */ } }, 20000);   // as the app does
    ws.onopen = () => resolve(true);
    ws.onerror = () => resolve(false);
    ws.onmessage = m => { if (m.data !== 'pong') tv.rings.push(m.data); };
    ws.onclose = e => { if (tv.ws === ws) { tv.closed = e.code; clearInterval(tv.ping); } resolve(false); };
  });
  return tv;
}
