// The whole path: owner sets up and signs in on the portal, pairs a TV, links a list; the TV (played here by
// plain fetch calls, the way the app will do it) downloads and decrypts it. And what the server must refuse.
import { createRequire } from 'node:module';
import { webcrypto as crypto } from 'node:crypto';
import { start } from './local.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

const PORT = 8791, BASE = 'http://localhost:' + PORT, CODE = 'instalar-123', PASS = 'uma senha comprida';
const LIST = 'http://provedor.exemplo:8080/get.php?username=fulano&password=s3gredo&type=m3u_plus';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, more) => { if (!ok) failed++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || more === undefined ? '' : '  ' + more)); };

const enc = new TextEncoder(), dec = new TextDecoder();
const toB64 = bytes => Buffer.from(bytes).toString('base64url');
const sha = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
const hex = bytes => Buffer.from(bytes).toString('hex');
// --- the TV's side of the protocol ---
async function tvKeys(secret) { return { token: toB64(await sha('mugar-tv-token|' + secret)), key: await sha('mugar-tv-key|' + secret) }; }
async function tvOpen(key, text) {
  const all = Buffer.from(text, 'base64url'), k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, k, all.subarray(12))));
}
async function tvSeal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(JSON.stringify(value))));
  return toB64(Buffer.concat([iv, data]));
}
const tvGet = (id, token) => fetch(BASE + '/api/tv/' + id, { headers: token ? { Authorization: 'Bearer ' + token } : {} });

const { server, env } = await start(PORT, CODE);
const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 420, height: 900 } });
const errors = []; page.on('pageerror', e => errors.push(e.message));
page.on('dialog', d => d.accept(d.type() === 'prompt' ? 'TV renomeada' : undefined));
const notice = () => page.textContent('#notice');

// a TV before pairing
const tvId = hex(crypto.getRandomValues(new Uint8Array(16))), secret = toB64(crypto.getRandomValues(new Uint8Array(32)));
const tv = await tvKeys(secret);
check('unknown TV: not paired', (await tvGet(tvId, tv.token)).status === 404);

// first visit, with the pairing link: account first
await page.goto(BASE + '/#p=' + tvId + '.' + secret); await page.waitForSelector('#view-setup:not(.hidden)');
check('pairing secret leaves the address bar at once', !(await page.evaluate(() => location.href)).includes(secret));
await page.fill('#setup-code', 'errado'); await page.fill('#setup-pass', PASS); await page.fill('#setup-pass2', PASS); await page.click('#setup-go');
await page.waitForFunction(() => /instalação/.test(document.getElementById('notice').textContent), null, { timeout: 30000 });
check('wrong install code refused', /instalação/.test(await notice()));
await page.fill('#setup-code', CODE); await page.click('#setup-go');
await page.waitForSelector('#view-main:not(.hidden)', { timeout: 30000 });
check('account created, pairing offered', await page.isVisible('#pair'));
await page.fill('#pair-name', 'TV da sala'); await page.click('#pair-go');
await page.waitForFunction(() => document.querySelectorAll('#tvs .card').length === 1);
check('TV paired', (await page.textContent('#tvs .card h3')).includes('TV da sala'));
let got = await (await tvGet(tvId, tv.token)).json();
check('paired TV with no list gets nothing', got.paired === true && got.payload === null, JSON.stringify(got));
check('TV with a wrong token refused', (await tvGet(tvId, 'x' + tv.token)).status === 401 && (await tvGet(tvId, '')).status === 401);

// a list, then linked to the TV
await page.click('#list-add'); await page.fill('#list-name', 'Principal'); await page.fill('#list-url', 'não é endereço'); await page.click('#list-save');
await page.waitForFunction(() => /endereço/.test(document.getElementById('notice').textContent));
check('something that is not an address refused', true);
await page.fill('#list-url', LIST); await page.click('#list-save');
await page.waitForFunction(() => document.querySelectorAll('#lists .card').length === 1);
check('list shows its server only', (await page.textContent('#lists .card')).includes('provedor.exemplo:8080') && !(await page.content()).includes('s3gredo') && !(await page.content()).includes('fulano'));
await page.selectOption('#tvs select', { label: 'Principal' });
await page.waitForFunction(() => /Aguardando/.test(document.querySelector('#tvs .state').textContent));
got = await (await tvGet(tvId, tv.token)).json();
const first = await tvOpen(tv.key, got.payload);
check('TV decrypts its list', first.url === LIST && first.name === 'Principal', JSON.stringify(first));

// the TV reports back; the portal shows it
await fetch(BASE + '/api/tv/' + tvId + '/status', { method: 'POST', headers: { Authorization: 'Bearer ' + tv.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: await tvSeal(tv.key, { for: got.at, ok: true, live: 1800, movies: 20000, series: 6000, app: '3.5.0' }) }) });
await page.reload(); await page.waitForSelector('#tvs .state.ok');
check('portal shows the list as applied', /Aplicada · 1\.800 canais/.test(await page.textContent('#tvs .state')), await page.textContent('#tvs .state'));

// editing the list (name only: the address field starts empty and stays the saved one) reaches the TV again
await page.click('#lists .card button.ghost');
check('edit form never shows the saved address', (await page.inputValue('#list-url')) === '');
await page.fill('#list-name', 'Principal 2'); await page.click('#list-save');
await page.waitForFunction(() => /Principal 2/.test(document.querySelector('#lists .card h3').textContent));
const again = await (await tvGet(tvId, tv.token)).json(), second = await tvOpen(tv.key, again.payload);
check('edited list re-sent to its TV', second.name === 'Principal 2' && second.url === LIST && again.at >= got.at);
await page.waitForFunction(() => /Aguardando/.test(document.querySelector('#tvs .state').textContent));
check('an older report no longer counts as applied', true);

// what is stored: nothing readable
const dump = JSON.stringify([env.DB.raw.prepare('SELECT * FROM account').all(), env.DB.raw.prepare('SELECT * FROM lists').all(), env.DB.raw.prepare('SELECT * FROM tvs').all(), env.DB.raw.prepare('SELECT * FROM sessions').all()]);
check('database holds no address, login, password, name, secret or token', !/provedor|fulano|s3gredo|Principal|TV da sala|senha comprida/.test(dump) && !dump.includes(secret) && !dump.includes(tv.token) && !dump.includes(CODE));

// the owner's endpoints need the session
for (const [method, path] of [['GET', 'data'], ['PUT', 'lists/' + tvId], ['DELETE', 'tvs/' + tvId], ['PUT', 'tvs/' + tvId]]) {
  const res = await fetch(BASE + '/api/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
  if (res.status !== 401) check('no session: ' + method + ' ' + path + ' refused', false, String(res.status));
}
check('owner endpoints refuse a visitor', true);
check('a second account cannot be created', (await fetch(BASE + '/api/setup', { method: 'POST', body: JSON.stringify({ code: CODE, salt: 'aaaa', iter: 600000, auth: 'bbbb', vault: 'cccc' }) })).status === 409);

// sign out, wrong password, lock, right password on another "device"
await page.click('#logout'); await page.waitForSelector('#view-login:not(.hidden)');
check('signing out clears this device', await page.evaluate(() => !localStorage.getItem('mugar.session') && !localStorage.getItem('mugar.key')));
await page.fill('#login-pass', 'senha errada mesmo'); await page.click('#login-go');
await page.waitForFunction(() => /senha errada/.test(document.getElementById('notice').textContent), null, { timeout: 30000 });
check('wrong password refused', true);
await page.fill('#login-pass', PASS); await page.click('#login-go');
await page.waitForSelector('#view-main:not(.hidden)', { timeout: 30000 });
await page.waitForFunction(() => document.querySelectorAll('#lists .card').length === 1);
check('right password opens the vault again', (await page.textContent('#lists .card h3')).includes('Principal 2'));
let locked = 0;
for (let i = 0; i < 6; i++) locked = (await fetch(BASE + '/api/login', { method: 'POST', body: JSON.stringify({ auth: 'errada' + i }) })).status;
check('five wrong tries lock the sign-in', locked === 429);

// rename, a TV kept as a note, delete list, remove TV
await page.click('#tvs .card button.ghost'); await page.waitForFunction(() => /TV renomeada/.test(document.querySelector('#tvs .card h3').textContent));
check('TV renamed', true);
await page.click('#lists .card button.danger'); await page.waitForFunction(() => !document.querySelector('#lists .card'));
got = await (await tvGet(tvId, tv.token)).json();
check('deleting a list leaves its TV with nothing new', got.payload === null);
await page.click('#tvs .card button.danger'); await page.waitForFunction(() => !document.querySelector('#tvs .card'));
check('removed TV is unpaired', (await tvGet(tvId, tv.token)).status === 404);
const pre = await fetch(BASE + '/api/tv/' + tvId, { method: 'OPTIONS' });
check('TV endpoints answer other origins', pre.status === 204 && pre.headers.get('access-control-allow-origin') === '*');
check('no page errors', !errors.length, errors.join(' | '));

await browser.close(); server.close();
console.log(failed ? failed + ' check(s) failed' : 'all good');
process.exit(failed ? 1 : 0);
