// The server in Cloudflare's own runtime (workerd, local D1 and Durable Object), the portal in a phone-sized
// browser, and TVs played by this script speaking the same protocol as the TV app. Covers what an outsider can
// and cannot do, what travels on the wire, what is stored, and that the stored data stays consistent through
// every change. Run: npm run test:remote
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './dev.mjs';
import { makeTv, b64u } from './tv.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(here, 'out');
fs.mkdirSync(OUT, { recursive: true });
const PORT = 8791, CODE = 'instalar-123', PASS = 'uma senha comprida', PASS2 = 'outra senha bem longa';
const LIST = 'http://provedor.exemplo:8080/get.php?username=fulano&password=s3gredo&type=m3u_plus';
const LIST2 = 'http://provedor.exemplo:8080/get.php?username=fulano&password=n0va&type=m3u_plus';
const SECRETS = /provedor|fulano|s3gredo|n0va|Principal|Reserva|TV da sala|TV da mãe|TV antiga|senha comprida|bem longa/;   // the one-time set-up code is sent on purpose (to be checked), so it is not here
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, more) => { if (!ok) failed++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || more === undefined ? '' : '  ' + more)); };
const until = async (fn, ms) => { const end = Date.now() + (ms || 8000); while (Date.now() < end) { try { if (await fn()) return true; } catch (e) { /* not yet */ } await sleep(100); } return false; };

/* ---------- what is stored ---------- */
function snapshot(server) {
  const db = new DatabaseSync(server.dbFile(), { readOnly: true });
  const all = sql => db.prepare(sql).all();
  const out = { tvs: all('SELECT * FROM tvs ORDER BY id'), lists: all('SELECT * FROM lists ORDER BY id'), sessions: all('SELECT * FROM sessions'), account: all('SELECT * FROM account'), tries: all('SELECT * FROM tries'), meta: all('SELECT * FROM meta') };
  db.close();
  return out;
}
function consistent(snap) {
  const lists = new Set(snap.lists.map(l => l.id)), problems = [];
  for (const tv of snap.tvs) {
    if (tv.list_id && !lists.has(tv.list_id)) problems.push('tv ' + tv.id + ' points at a missing list');
    if (tv.token_hash && !!tv.list_id !== !!tv.payload) problems.push('tv ' + tv.id + ' list and payload disagree');
    if (tv.token_hash && !/^[A-Za-z0-9_-]{22}$/.test(tv.token_hash)) problems.push('tv ' + tv.id + ' bad token hash');
    if (tv.token_hash && !tv.pair_pub) problems.push('tv ' + tv.id + ' paired without the portal key');
  }
  if (snap.account.length > 1) problems.push('more than one account');
  if (!snap.meta.some(m => m.k === 'schema' && m.v === 3)) problems.push('schema version');
  return problems;
}

const server = await startServer(PORT, CODE);
const api = (route, body, opts) => fetch(server.base + '/api/' + route, Object.assign({ method: body === undefined ? 'GET' : 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, (opts && opts.headers) || {}), body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) }, {}));
const browser = await chromium.launch();
let tv1, tv2;
try {
  /* ---------- an outsider, before and after the account exists ---------- */
  check('state before set-up', (await (await api('state')).json()).setup === false);
  for (const route of ['data', 'list/save', 'list/remove', 'tv/pair', 'tv/note', 'tv/rename', 'tv/assign', 'tv/reload', 'tv/remove', 'logout', 'logout-all', 'password']) {
    const res = await api(route, {});
    if (res.status !== 401) check('no session: ' + route + ' refused', false, String(res.status));
  }
  check('every owner endpoint refuses a visitor', true);
  check('a forged session is refused', (await api('data', {}, { headers: { Authorization: 'Bearer ' + 'a'.repeat(64) } })).status === 401);
  check('a body too large is refused', (await api('setup', JSON.stringify({ code: 'x'.repeat(70000) }))).status === 413);
  check('broken JSON is refused', (await api('setup', '{nope')).status === 400);
  check('an unknown route reveals nothing', [401, 404].includes((await api('nothing', {})).status) && (await api('../src/worker.js')).status === 404 && (await fetch(server.base + '/wrangler.toml')).status === 404);
  let lastSetup = 0;
  for (let i = 0; i < 6; i++) lastSetup = (await api('setup', { code: 'chute' + i }, { headers: { 'CF-Connecting-IP': '198.51.100.7' } })).status;
  check('guessing the set-up code locks that address', lastSetup === 429);
  const owners = await (await api('data', {}, { headers: { Authorization: 'Bearer x' } })).json();
  check('error answers say nothing useful', JSON.stringify(owners) === '{"error":"entre de novo"}');
  const page0 = await (await fetch(server.base + '/')).text(), headers0 = (await fetch(server.base + '/portal.js')).headers;
  check('the page itself holds no data', !/provedor|fulano|s3gredo|senha comprida|instalar-123/.test(page0) && !/salt|vault/i.test(page0));
  check('security headers on the page and its script', /script-src 'self'/.test(headers0.get('content-security-policy') || '') && headers0.get('x-frame-options') === 'DENY' && headers0.get('x-content-type-options') === 'nosniff');

  /* ---------- the owner, on a phone ---------- */
  const phone = await browser.newContext(Object.assign({}, devices['Pixel 7']));
  const page = await phone.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const wire = [];
  page.on('request', r => { if (r.url().includes('/api/')) wire.push('-> ' + r.method() + ' ' + r.url() + ' ' + JSON.stringify(r.headers()) + ' ' + (r.postData() || '')); });
  page.on('response', async r => { if (r.url().includes('/api/')) { try { wire.push('<- ' + (await r.text())); } catch (e) { /* no body */ } } });
  page.on('websocket', ws => { wire.push('ws ' + ws.url()); ws.on('framesent', f => wire.push('ws-> ' + f.payload)); ws.on('framereceived', f => wire.push('ws<- ' + f.payload)); });
  const notice = () => page.textContent('#notice');
  const noticeSays = re => page.waitForFunction(r => new RegExp(r).test(document.getElementById('notice').textContent), re.source, { timeout: 30000 });
  const shot = name => page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });

  // TV 1 shows its code and listens, waiting to be paired
  tv1 = await makeTv(server);
  check('unpaired TV: told so, in the server\'s own words', await (async () => { const r = await tv1.check(); return r.status === 404 && r.body.mugar === 1 && r.body.paired === false; })());
  check('a waiting TV can listen', await tv1.listen(false));

  await page.goto(tv1.link); await page.waitForSelector('#view-setup:not(.hidden)');
  check('the pairing link leaves the address bar at once', !(await page.evaluate(() => location.href)).includes('#'));
  await shot('01-setup');
  await page.fill('#setup-code', 'errado'); await page.fill('#setup-pass', PASS); await page.fill('#setup-pass2', PASS); await page.click('#setup-go');
  await noticeSays(/instalação/);
  check('wrong set-up code refused on the page', true);
  await page.fill('#setup-code', CODE); await page.click('#setup-go');
  await page.waitForSelector('#pair[open]', { timeout: 30000 });
  await page.waitForFunction(c => document.getElementById('pair-code').textContent === c, tv1.code);
  check('account created; the pairing window shows the code the TV shows', true);
  check('a second account cannot be created', (await api('setup', { code: CODE, salt: 'aaaa', iter: 600000, auth: 'bbbb', vault: 'cccc' })).status === 409);
  await page.waitForSelector('#live-dot:not(.hidden)');
  check('the portal is live', true);
  await shot('02-pair');
  // closed without an answer, the TV waits on the page and is not forgotten
  await page.keyboard.press('Escape');
  check('a pairing window closed by accident can be taken up again', await page.isVisible('#pair-wait') && await page.isDisabled('#pair-go') && (await page.textContent('#pair-wait-code')) === tv1.code);
  await page.click('#pair-open'); await page.fill('#pair-name', 'TV da sala'); await page.click('#pair-go');
  await page.waitForFunction(() => document.querySelectorAll('#tvs .card').length === 1);
  check('the waiting TV hears it is paired at once', await until(() => tv1.rings.includes('{"t":"check"}'), 4000));
  let r = await tv1.check();
  check('paired TV: the portal key, no list yet', r.status === 200 && r.body.paired === true && /^[A-Za-z0-9_-]{87}$/.test(r.body.pub) && r.body.payload === null, JSON.stringify(r.body));
  const pairPub = r.body.pub;
  check('a wrong token is refused, and named as ours', await (async () => { const x = await tv1.call('check', {}, 'A'.repeat(43)); return x.status === 401 && (await x.json()).mugar === 1; })());
  check('a TV cannot listen with a wrong token', !(await (async () => { const t = Object.assign({}, tv1, { token: 'B'.repeat(43) }); const ws = new WebSocket(server.base.replace('http', 'ws') + '/api/live', ['mugar.v1', 'tv.' + tv1.id + '.' + t.token]); return new Promise(res => { ws.onopen = () => { ws.close(); res(true); }; ws.onerror = () => res(false); }); })()));
  check('the paired TV listens with its token', await tv1.listen(true));
  check('the portal sees the TV online, live', await until(() => page.evaluate(() => /Ligada/.test(document.querySelector('#tvs .card').textContent))));

  // lists: both fields required; the TV on a list hears every change and reads it with its own key
  const urlSays = re => page.waitForFunction(x => new RegExp(x).test(document.getElementById('list-url-err').textContent), re.source, { timeout: 5000 });
  await page.click('#list-add'); const off = [await page.isDisabled('#list-save')];
  await page.fill('#list-name', 'Principal'); off.push(await page.isDisabled('#list-save'));
  check('a list is saved only with both fields', off[0] && off[1]);
  await page.fill('#list-url', 'não é endereço'); await page.click('#list-save'); await urlSays(/não parece um endereço/);
  await page.evaluate(() => { navigator.clipboard.readText = () => Promise.reject(new Error('no')); }); await page.click('#list-paste'); await urlSays(/Toque e segure/);
  check('a refused paste says what to do, in the field', await page.evaluate(() => document.activeElement.id === 'list-url'));
  await page.fill('#list-url', LIST); await page.click('#list-save');
  await page.waitForFunction(() => document.querySelectorAll('#lists .card.list').length === 1);
  check('a list shows its server only', (await page.textContent('#lists .card')).includes('provedor.exemplo:8080') && !/fulano|s3gredo/.test(await page.content()));
  tv1.rings.length = 0;
  await page.click('#tvs .card [data-act=pick]'); await page.locator('#pick-list button', { hasText: 'Principal' }).click();
  check('the TV hears its new list at once', await until(() => tv1.rings.length > 0, 4000));
  r = await tv1.check();
  const got = await tv1.open(r.body.payload, pairPub);
  check('the TV opens its list with its own key', got.url === LIST && got.name === 'Principal', JSON.stringify(got));
  check('the portal shows it is on its way', await until(() => page.evaluate(() => /Enviando para a TV/.test(document.querySelector('#tvs .card').textContent))));
  await page.waitForFunction(() => /TV da sala/.test(document.querySelector('#lists .card .chips').textContent));
  check('the list carries a chip for the TV on it, with its online dot', await page.evaluate(() => !!document.querySelector('#lists .card .chip.on')));
  await tv1.report(pairPub, { for: r.body.at, ok: true, live: 1800, movies: 20000, series: 6000, app: '3.7.0' });
  check('the portal shows it applied, live, without reloading', await until(() => page.evaluate(() => /Aplicada e sincronizada.*1\.800.*20\.000.*6\.000/.test(document.querySelector('#tvs .card').textContent))));
  // the end date of the list's account, as the TV read it from the provider
  const day = 86400, nowS = () => Math.floor(Date.now() / 1000), full = { for: r.body.at, ok: true, live: 1800, movies: 20000, series: 6000, app: '3.7.0' };
  await tv1.report(pairPub, Object.assign({ exp: nowS() + 3 * day + 3600 }, full));
  const says = (sel, re) => until(() => page.evaluate(([q, x]) => { const n = document.querySelector(q); return !!n && new RegExp(x).test(n.textContent); }, [sel, re.source]));
  check('the end date is on its list and in the summary, amber when it is near', await says('#lists .exp', /^Vence em 3 dias· \d\d\/\d\d\/\d{4}$/) && await says('#lists .exp .warn', /^3 dias$/) && await says('#kpis .kpi:nth-child(2)', /3 dias\d\d\/\d\d\/\d{4}/) && !/Vence/.test(await page.textContent('#tvs')));
  await tv1.report(pairPub, Object.assign({ exp: nowS() - day }, full));
  check('an ended account says so', await says('#lists .exp .bad', /^Venceu em/) && await says('#kpis .bad', /^Vencida$/));
  await tv1.report(pairPub, Object.assign({ exp: 0 }, full));
  check('an account with no end date says so', await says('#lists .exp', /Sem vencimento/));
  await tv1.report(pairPub, Object.assign({ exp: nowS() + 200 * day }, full));
  check('a far end date is plain', await says('#lists .exp', /Vence em/) && await until(() => page.evaluate(() => !document.querySelector('.exp .warn, .exp .bad, #kpis .warn, #kpis .bad'))));
  await shot('03-applied');

  // the "more" menu of a card: open it and choose
  const more = async (sel, text) => { await page.click(sel + ' [data-act=more]'); await page.locator('#more button', { hasText: text }).click(); };
  const canReload = async () => { await page.click('#tvs .card [data-act=more]'); const has = /Recarregar/.test(await page.textContent('#more')); await page.keyboard.press('Escape'); return has; };
  // restarting the app on a TV from the portal: only to a TV that is on, at most every 20 seconds
  const owner = { headers: { Authorization: 'Bearer ' + await page.evaluate(() => localStorage.getItem('mugar.session')) } };
  tv1.rings.length = 0;
  await more('#tvs .card', 'Recarregar'); await page.waitForSelector('#ask[open]'); await page.click('#ask-ok');
  check('"Recarregar" reaches the TV at once, and nothing else travels with it', await until(() => tv1.rings.includes('{"t":"reload"}'), 4000) && tv1.rings.every(m => m === '{"t":"reload"}'));
  await noticeSays(/recarregando/);
  check('a second restart right after is held', (await api('tv/reload', { id: tv1.id }, owner)).status === 429);
  check('a TV that does not exist cannot be restarted', (await api('tv/reload', { id: 'A'.repeat(22) }, owner)).status === 404);
  check('nobody else can restart a TV', (await api('tv/reload', { id: tv1.id })).status === 401);
  // "last seen" is when the TV left, not when it last asked for its list
  const lastAsked = nowS() - 2 * 3600;
  { const db = new DatabaseSync(server.dbFile()); db.exec('PRAGMA busy_timeout = 3000'); db.prepare('UPDATE tvs SET seen_at = ? WHERE id = ?').run(lastAsked, tv1.id); db.close(); }
  await page.reload(); await until(() => page.evaluate(() => /Ligada/.test(document.querySelector('#tvs .card').textContent)));
  tv1.ws.close(); clearInterval(tv1.ping);
  check('a TV that leaves is "vista há pouco" at once, live', await until(() => page.evaluate(() => /vista há poucoDesligada/.test(document.querySelector('#tvs .card').textContent)), 15000), await page.textContent('#tvs .card'));
  const seenAt = () => snapshot(server).tvs.find(t => t.id === tv1.id).seen_at;
  check('and that is what is stored', await until(() => nowS() - seenAt() < 30, 5000), String(nowS() - seenAt()));
  const fresh = await (await api('data', {}, owner)).json();
  check('and what the portal reads when it opens', !fresh.online.includes(tv1.id) && nowS() - fresh.tvs.find(t => t.id === tv1.id).seen_at < 30);
  check('a TV that is off has no restart button', !(await canReload()));
  check('nor can it be restarted', (await api('tv/reload', { id: tv1.id }, owner)).status === 409);
  await tv1.listen(true);
  await until(() => page.evaluate(() => !!document.querySelector('#tvs .pill.on')), 8000); check('back on, it can be restarted again', await canReload());

  // editing: the address is never shown and must be typed again; the TV gets the new one in the same request
  await page.click('#lists .card [data-act=edit]');
  check('the edit window never shows the saved address, only its server', (await page.inputValue('#list-url')) === '' && (await page.inputValue('#list-name')) === 'Principal' && (await page.textContent('#list-masked')) === 'http://provedor.exemplo:8080/••••••' && !/fulano|s3gredo/.test(await page.content()));
  // the name alone: the address stays, and the TV gets the same address with the new name
  check('editing asks for the name only, and has nothing to save yet', await page.isHidden('#list-url') && await page.isDisabled('#list-save'));
  await page.fill('#list-name', 'Só o nome'); await page.click('#list-save'); await noticeSays(/Nome da lista salvo/);
  const named = await tv1.check(), gotName = await tv1.open(named.body.payload, pairPub);
  check('a list renamed alone keeps its address, also on the TV', gotName.url === LIST && gotName.name === 'Só o nome' && named.body.at > r.body.at, JSON.stringify(gotName));
  r = named;
  await page.click('#lists .card [data-act=edit]'); await page.fill('#list-name', 'Outro'); await page.click('#list-change'); await page.fill('#list-url', LIST2); await page.click('#list-change');
  check('"Manter" puts the address field away and forgets what was typed', await page.isHidden('#list-url') && (await page.inputValue('#list-url')) === '' && await page.isEnabled('#list-save'));
  await page.click('#list-change');
  check('with the address field open, an empty address is refused', await page.isDisabled('#list-save') && await page.evaluate(() => document.activeElement.id === 'list-url'));
  await page.fill('#list-name', ''); await page.fill('#list-url', LIST2);
  check('and with an empty name', await page.isDisabled('#list-save') && /nome/.test(await page.textContent('#list-name-err')));
  await page.fill('#list-name', 'Principal 2'); tv1.rings.length = 0; await page.click('#list-save');
  await page.waitForFunction(() => /Principal 2/.test(document.querySelector('#lists .card h3').textContent));
  check('the TV hears the edit', await until(() => tv1.rings.length > 0, 4000));
  const before = r.body.at; r = await tv1.check();
  const got2 = await tv1.open(r.body.payload, pairPub);
  check('the edit reaches the TV, as a newer version', got2.url === LIST2 && got2.name === 'Principal 2' && r.body.at > before);
  check('an old report no longer counts as applied', await until(() => page.evaluate(() => /Enviando|Aguardando/.test(document.querySelector('#tvs .card').textContent))));
  await tv1.report(pairPub, { for: r.body.at, ok: true, pending: true });
  check('a TV that waits for the video to stop says so', await until(() => page.evaluate(() => /troca quando o vídeo parar/.test(document.querySelector('#tvs .card').textContent))));
  await tv1.report(pairPub, { for: r.body.at, ok: false, error: 'usuário ou senha não aceitos pelo provedor' });
  check('a TV that cannot open a list says why', await until(() => page.evaluate(() => /não conseguiu abrir.*usuário ou senha/.test(document.querySelector('#tvs .card').textContent))));
  let problems = consistent(snapshot(server));
  check('the stored data is consistent', !problems.length, problems.join('; '));

  // the same TV's code read again: nothing changes
  const beforeSnap = JSON.stringify(snapshot(server).tvs);
  await page.goto(tv1.link); await page.waitForSelector('#view-main:not(.hidden)');
  await noticeSays(/já está pareada/);
  check('reading a paired TV\'s code again changes nothing', JSON.stringify(snapshot(server).tvs) === beforeSnap && await page.isHidden('#pair') && await page.isHidden('#pair-wait'));

  /* ---------- the server must refuse what the portal would never send ---------- */
  const session = await page.evaluate(() => localStorage.getItem('mugar.session'));
  const as = (route, body) => api(route, body, { headers: { Authorization: 'Bearer ' + session } });
  const listId = snapshot(server).lists[0].id;
  check('pairing an id that exists is refused', (await as('tv/pair', { id: tv1.id, name: 'aaaa', tokenHash: 'A'.repeat(22), pub: 'A'.repeat(87), key: 'aaaa' })).status === 409);
  check('assigning a list that does not exist is refused', (await as('tv/assign', { id: tv1.id, listId: 'f'.repeat(32), payload: 'aaaa' })).status === 409);
  check('assigning a list without its copy is refused', (await as('tv/assign', { id: tv1.id, listId })).status === 400);
  check('ids that are not ids are refused', (await as('tv/assign', { id: "x' OR 1=1 --", listId: null })).status === 400 && (await as('list/remove', { id: '../../x' })).status === 400);
  check('a copy for a TV on another list is not written', await (async () => {
    const other = '0'.repeat(32), res = await as('list/save', { id: other, enc: 'aaaa', send: [{ tv: tv1.id, payload: 'bbbb' }] });
    const snap = snapshot(server), t = snap.tvs.find(x => x.id === tv1.id);
    await as('list/remove', { id: other });
    return res.ok && t.payload !== 'bbbb' && t.list_id === listId;
  })());
  problems = consistent(snapshot(server));
  check('still consistent after the refusals', !problems.length, problems.join('; '));

  /* ---------- a reinstalled TV replaces the old one, keeping name and list ---------- */
  tv2 = await makeTv(server);
  await tv2.listen(false);
  await page.goto(tv2.link); await page.waitForSelector('#pair[open]');
  await page.waitForFunction(c => document.getElementById('pair-code').textContent === c, tv2.code);
  await page.selectOption('#pair-replace', { label: 'Sim, substitui "TV da sala"' });
  await page.click('#pair-go');
  await page.waitForFunction(() => document.querySelectorAll('#tvs .card').length === 1 && /TV da sala/.test(document.querySelector('#tvs .card h3').textContent) && !document.getElementById('pair').open);
  r = await tv2.check();
  const got3 = r.body.payload ? await tv2.open(r.body.payload, r.body.pub) : {};
  check('the new TV takes the old one\'s place, with its list', got3.url === LIST2 && got3.name === 'Principal 2');
  const oldTv = (await tv1.check()).status; const closedOk = await until(() => tv1.closed === 4002, 12000);
  check('the old TV is unpaired and its live connection closed', oldTv === 404 && closedOk, oldTv + ' ' + tv1.closed);
  problems = consistent(snapshot(server));
  check('consistent after the replacement', !problems.length && snapshot(server).tvs.length === 1, problems.join('; '));

  /* ---------- TVs come only from pairing; renaming and the remove confirmation ---------- */
  await page.goto(server.base + '/#p=' + 'a'.repeat(22) + '.' + 'b'.repeat(43)); await page.waitForSelector('#view-main:not(.hidden)');
  check('a QR code from an old app says so', await until(() => page.evaluate(() => /versão nova/.test(document.getElementById('notice').textContent) && !document.getElementById('pair').open && !location.hash), 8000));
  check('the main action of every window is on the right', await page.evaluate(() => [['pair-no', 'pair-go'], ['list-cancel', 'list-save'], ['ask-no', 'ask-ok']].every(([a, b]) => document.getElementById(a).compareDocumentPosition(document.getElementById(b)) & Node.DOCUMENT_POSITION_FOLLOWING)));
  check('nothing that deletes is a button on a card', await page.evaluate(() => !/Remover|Apagar/.test(document.getElementById('view-main').textContent) && document.getElementById('more').classList.contains('hidden')));
  await page.click('#menu-btn');
  const menuOpen = await page.evaluate(() => { const m = document.getElementById('menu').getBoundingClientRect(), b = document.getElementById('menu-btn'); return !document.getElementById('menu').classList.contains('hidden') && b.getAttribute('aria-expanded') === 'true' && m.top >= b.getBoundingClientRect().bottom - 1 && m.right <= innerWidth && m.left >= 0 && document.getElementById('menu').querySelectorAll('button').length === 3; });
  await page.mouse.click(20, 500);
  const closedOutside = await page.evaluate(() => document.getElementById('menu').classList.contains('hidden'));
  await page.click('#menu-btn'); await page.keyboard.press('ArrowDown'); const second = await page.evaluate(() => document.activeElement.id); await page.keyboard.press('Escape');
  check('account menu under the name: opens, fits the screen, arrows, closes outside and on Escape', menuOpen && closedOutside && second === 'logout' && await page.evaluate(() => document.getElementById('menu').classList.contains('hidden') && document.activeElement.id === 'menu-btn'));
  await page.setViewportSize({ width: 1440, height: 800 }); await page.click('#menu-btn');
  check('on a computer it opens upwards from the bottom left corner', await page.evaluate(() => { const m = document.getElementById('menu').getBoundingClientRect(), b = document.getElementById('menu-btn').getBoundingClientRect(); return m.bottom <= b.top && m.left < 40 && m.top >= 0 && b.bottom > innerHeight - 40; }));
  await page.keyboard.press('Escape'); await page.setViewportSize({ width: 412, height: 839 });
  // windows: every way out, and the focus back on the button that opened them
  const rename = '#tvs .card [data-act=rename]', outs = [];
  for (const out of [() => page.keyboard.press('Escape'), () => page.click('#ask .x'), () => page.click('#ask-no'), () => page.mouse.click(200, 20)]) { await page.click(rename); await page.waitForSelector('#ask[open]'); const sel = await page.evaluate(() => { const i = document.activeElement; return i.value.slice(i.selectionStart, i.selectionEnd) === i.value && document.getElementById('ask-ok').disabled; }); await out(); outs.push(sel && await page.evaluate(() => !document.getElementById('ask').open && document.activeElement.dataset.act === 'rename')); }
  check('a window closes with Escape, X, Cancel and a tap outside, and gives the focus back', outs.every(Boolean), JSON.stringify(outs));
  await page.click(rename); await page.fill('#ask-name', '');
  check('an empty name cannot be saved, and says why', await page.isDisabled('#ask-ok') && /Dê um nome/.test(await page.textContent('#ask .err'))); await page.keyboard.press('Escape');
  check('no way to add a TV without the app', await (async () => { await page.click('#tv-add'); const how = await page.isVisible('#how') && !(await page.locator('#how input').count()) && /QR code/.test(await page.textContent('#how')); await page.keyboard.press('Escape'); return how; })());
  check('the old note route is gone', (await api('tv/note', { id: 'A'.repeat(22), name: 'eA' }, { headers: { Authorization: 'Bearer ' + session } })).status === 404);
  await page.click(rename); await page.fill('#ask-name', 'TV antiga'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => /TV antiga/.test(document.querySelector('#tvs').textContent));
  check('renamed with Enter, and the focus is back on the button of the new card', await until(() => page.evaluate(() => !document.getElementById('ask').open && document.activeElement.dataset.act === 'rename')));
  await more('#tvs .card:nth-child(1)', 'Remover'); await page.waitForSelector('#ask[open]');
  check('removing asks, with the focus on Cancel', await page.evaluate(() => document.activeElement.id === 'ask-no')); await page.click('#ask-no');
  check('cancelling keeps it', (await page.locator('#tvs .card').count()) === 1 && (await tv2.check()).status === 200);

  /* ---------- a second phone, live; signing out everywhere ---------- */
  const phone2 = await browser.newContext(Object.assign({}, devices['iPhone 13'], { defaultBrowserType: undefined }));
  const page2 = await phone2.newPage();
  page2.on('pageerror', e => errors.push('phone 2: ' + e.message));
  await page2.goto(server.base + '/'); await page2.waitForSelector('#view-login:not(.hidden)');
  await page2.fill('#login-pass', PASS); await page2.click('#login-go');
  await page2.waitForSelector('#view-main:not(.hidden)', { timeout: 30000 });
  await page2.waitForSelector('#live-dot:not(.hidden)');
  await page.click('#list-add'); await page.fill('#list-name', 'Reserva'); await page.fill('#list-url', LIST); await page.click('#list-save');
  check('another phone sees a change at once', await until(() => page2.evaluate(() => /Reserva/.test(document.getElementById('lists').textContent)), 5000));
  // the live connection drops: the page catches up when it comes back
  await page2.evaluate(() => { window.__drops = 0; const W = window.WebSocket; window.WebSocket = function (u, p) { const ws = new W(u, p); if (!window.__drops++) setTimeout(() => ws.close(), 50); return ws; }; window.WebSocket.prototype = W.prototype; });
  await page2.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await sleep(300);
  await more('#lists .card:nth-child(2)', 'Apagar'); await page.waitForSelector('#ask[open]'); await page.click('#ask-ok');
  check('after a dropped connection, the page catches up', await until(() => page2.evaluate(() => !/Reserva/.test(document.getElementById('lists').textContent)), 12000));
  await page.click('#menu-btn'); await page.click('#logout-all'); await page.waitForSelector('#ask[open]'); await page.click('#ask-ok');
  await page.waitForSelector('#view-login:not(.hidden)');
  check('signing out everywhere signs out the other phone too, at once', await until(() => page2.evaluate(() => !document.getElementById('view-login').classList.contains('hidden')), 6000));
  check('nothing of the session or the key stays on the phone', await page.evaluate(() => !localStorage.getItem('mugar.session') && !localStorage.getItem('mugar.key')));
  check('no session is left on the server', snapshot(server).sessions.length === 0);

  /* ---------- wrong passwords; changing the password ---------- */
  await page.fill('#login-pass', 'senha errada mesmo'); await page.click('#login-go');
  await noticeSays(/senha errada/);
  let locked = 0;
  for (let i = 0; i < 6; i++) locked = (await api('login', { auth: 'errada' + i }, { headers: { 'CF-Connecting-IP': '203.0.113.9' } })).status;
  const tries = snapshot(server).tries.find(t => t.until > 0);
  check('five wrong passwords lock that address, for 15 minutes the first time', locked === 429 && !!tries && tries.until - Math.floor(Date.now() / 1000) > 800);
  // many tries at the same moment (each is counted before the password is looked at) and tries sent by a page of another site
  const from = ip => ({ headers: { 'CF-Connecting-IP': ip } });
  const burst = await Promise.all(Array.from({ length: 40 }, (_, i) => api('login', { auth: 'junto' + i }, from('203.0.113.10')).then(r => r.status)));
  check('forty wrong passwords at once: five answers, the rest refused', burst.filter(s => s === 401).length === 5 && burst.filter(s => s === 429).length === 35, burst.join());
  const plain = []; for (let i = 0; i < 7; i++) plain.push((await api('login', { auth: 'x' }, { headers: { 'Content-Type': 'text/plain', 'CF-Connecting-IP': '203.0.113.11' } })).status);
  check('another site cannot spend the owner\'s tries', plain.every(s => s === 415) && (await api('login', { auth: 'x' }, from('203.0.113.11'))).status === 401, plain.join());
  check('the owner, from another address, is not locked out', (await api('login', { auth: 'x' }, { headers: { 'CF-Connecting-IP': '192.0.2.44' } })).status === 401);
  await page.fill('#login-pass', PASS); await page.click('#login-go');
  await page.waitForSelector('#view-main:not(.hidden)', { timeout: 30000 });
  await page.waitForFunction(() => /Principal 2/.test(document.getElementById('lists').textContent));
  check('the right password opens everything again', true);
  await page.click('#menu-btn'); await page.click('#password'); await page.waitForSelector('#ask[open]');
  const inputs = page.locator('#ask-fields input');
  await inputs.nth(0).fill('não é a senha'); await inputs.nth(1).fill(PASS2); await inputs.nth(2).fill(PASS2); await page.click('#ask-ok');
  check('a wrong current password is said in the window, which stays', await until(() => page.evaluate(() => /senha atual errada/.test(document.querySelector('#ask .err').textContent) && document.getElementById('ask').open), 15000));
  await inputs.nth(0).fill(PASS); await inputs.nth(1).fill(PASS2); await inputs.nth(2).fill(PASS2); await page.click('#ask-ok');
  await noticeSays(/Senha trocada/);
  const st = await (await api('state')).json();
  const oldKeys = await page.evaluate(async ([p, salt, iter]) => {
    const b = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(p), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b(salt), iterations: iter }, base, 512));
    return btoa(String.fromCharCode(...bits.slice(32))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }, [PASS, st.salt, st.iter]);
  check('the old password no longer opens', (await api('login', { auth: oldKeys }, { headers: { 'CF-Connecting-IP': '192.0.2.45' } })).status === 401);
  await page.click('#menu-btn'); await page.click('#logout'); await page.waitForSelector('#view-login:not(.hidden)');
  await page.fill('#login-pass', PASS2); await page.click('#login-go');
  await page.waitForSelector('#view-main:not(.hidden)', { timeout: 30000 });
  await page.waitForFunction(() => /Principal 2/.test(document.getElementById('lists').textContent) && /TV antiga/.test(document.getElementById('tvs').textContent));
  check('the new password opens the same lists and TVs', true);
  r = await tv2.check();
  check('the TV is untouched by the password change', (await tv2.open(r.body.payload, r.body.pub)).url === LIST2);

  /* ---------- the live connection cannot be abused ---------- */
  const sock = proto => new Promise(res => { const ws = new WebSocket(server.base.replace('http', 'ws') + '/api/live', proto); ws.onopen = () => res(ws); ws.onerror = () => res(null); });
  check('no live connection without the protocol', !(await sock(['chat'])));
  check('no live connection for a forged owner', !(await sock(['mugar.v1', 'owner.' + 'c'.repeat(64)])));
  const many = [];
  for (let i = 0; i < 25; i++) many.push(await sock(['mugar.v1', 'wait.' + b64u(crypto.getRandomValues(new Uint8Array(16)))]));
  const opened = many.filter(Boolean).length;
  check('one address cannot open many waiting connections', opened > 0 && opened <= 12, String(opened));
  many.forEach(ws => ws && ws.close());

  /* ---------- on the wire, and in the database: nothing readable ---------- */
  const sent = wire.join('\n'), snap = snapshot(server), dump = JSON.stringify(snap);
  const leak = wire.find(w => SECRETS.test(w));
  check('requests and answers carry no address, login, password or name', wire.length > 40 && !leak, leak ? leak.slice(0, 300) : String(wire.length));
  check('every request goes to a fixed address (no ids in URLs)', !wire.filter(w => w.startsWith('-> ')).some(w => /\/api\/[^ ?]*[A-Za-z0-9_-]{22}/.test(w.split(' ')[2])));
  check('the database holds no address, login, password, name, token or TV key', !SECRETS.test(dump) && !dump.includes(tv1.token) && !dump.includes(tv2.token) && !dump.includes(PASS));
  problems = consistent(snap);
  check('the stored data is consistent at the end', !problems.length, problems.join('; '));

  /* ---------- the phone layout ---------- */
  await shot('04-main');
  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 800 });
    await sleep(150);
    const lay = await page.evaluate(() => {
      const fields = Array.from(document.querySelectorAll('input:not([hidden]), textarea, select')).map(f => parseFloat(getComputedStyle(f).fontSize));
      const small = Array.from(document.querySelectorAll('button')).filter(b => b.offsetParent && b.getBoundingClientRect().height < 40).map(b => b.id || b.textContent);
      return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, minFont: Math.min.apply(null, fields), small };
    });
    // phones draw the page with their own letters, some much wider than the ones here: 10% wider must still fit
    const wide = await page.evaluate(() => { const all = [...document.querySelectorAll('*')].filter(e => e.style); all.forEach(e => e.style.setProperty('letter-spacing', '.1em', 'important'));
      const W = document.documentElement.clientWidth, out = { over: document.documentElement.scrollWidth - W, who: [...document.querySelectorAll('body *')].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > W + .5).map(e => e.id || e.className || e.tagName).slice(0, 4) };
      all.forEach(e => e.style.removeProperty('letter-spacing')); return out; });
    check('width ' + width + ': wide letters fit too', wide.over <= 0, JSON.stringify(wide));
    check('width ' + width + ': no sideways scroll, fields at 16px (no zoom on typing), buttons easy to tap', lay.overflow <= 0 && lay.minFont >= 16 && !lay.small.length, JSON.stringify(lay));
  }
  await page.setViewportSize({ width: 320, height: 700 }); await shot('05-narrow');
  check('no page errors', !errors.length, errors.join(' | '));
  await phone.close(); await phone2.close();
} finally {
  [tv1, tv2].forEach(tv => { clearInterval(tv && tv.ping); try { tv.ws.close(); } catch (e) { /* gone */ } });
  await browser.close();
  await server.stop();
}
console.log(failed ? failed + ' check(s) failed' : 'all good');
process.exit(failed ? 1 : 0);
