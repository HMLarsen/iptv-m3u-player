// The TV app, the portal and the server together, the server in Cloudflare's own runtime (workerd, through
// `wrangler dev`, local D1 and Durable Object). Real scenarios, end to end: a TV with no list shows only its
// code; it is paired and given lists from a phone; it hears every change at once; it refuses a list that does
// not open; it waits for a video to end; it survives the server going away; it is removed and paired again;
// two TVs follow one list. Nothing here may unpair a TV by mistake or lose its list.
// With OLD_TV the TVs are the older engine and the phone is today's browser: it is how an older TV is paired for real.
const engine = require('playwright'), { chromium, devices } = engine.today ? engine.today() : engine;
const fs = require('fs'), http = require('http');
const path = require('path');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const { startServer } = await import(require('url').pathToFileURL(path.join(__dirname, '..', '..', 'remote', 'test', 'dev.mjs')).href);
  const PORT = 8795;
  let server = await startServer(PORT, 'codigo');
  const portalUrl = server.base;
  const b = await chromium.launch(), tvs = engine.today ? await engine.chromium.launch() : b;
  const errs = [];
  const fail = msg => console.log('LASTERROR ' + msg);
  const until = async (fn, ms) => { const end = Date.now() + (ms || 15000); while (Date.now() < end) { try { if (await fn()) return true; } catch (e) { /* page reloading */ } await sleep(150); } return false; };
  const list = (host, pass) => 'http://' + host + ':8765/get.php?username=teste&password=' + (pass || 'segredo') + '&type=m3u_plus&output=m3u8';
  const TV = 'http://localhost:8765/';

  async function openTv(name) {
    const ctx = await tvs.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(name + ': ' + e.message));
    await page.addInitScript(fs.readFileSync(path.join(__dirname, 'avmock.js'), 'utf8'));
    // only the live connection may bring news quickly: the fallback asking is slowed down, reconnecting is fast
    await page.addInitScript(u => { window.MUGAR_TEST_REMOTE = u; document.addEventListener('DOMContentLoaded', () => { PAIR_POLL = 600000; LIVE_RETRY = 300; REMOTE_AGAIN = 1500; }, true); }, portalUrl);
    await page.goto(TV);
    return page;
  }
  const tvState = tv => tv.evaluate(() => ({ id: LIST_ID, url: localStorage.getItem(LS_URL) ? new URL(localStorage.getItem(LS_URL)).hostname : '', pass: localStorage.getItem(LS_URL) ? new URL(localStorage.getItem(LS_URL)).searchParams.get('password') : '',
    paired: remote.paired, tvId: remote.id, content: hasContent() ? 1 : 0, setup: !document.getElementById('setup').classList.contains('hidden'), live: liveOpen() }));
  const loaded = tv => until(() => tv.evaluate(() => data.live.items.length > 0 && data.movies.loaded && data.series.loaded), 60000);
  // the app started again with the list it saved (not just saved it, about to restart)
  const runningOn = (tv, host) => until(() => tv.evaluate(h => !!localStorage.getItem(LS_URL) && new URL(localStorage.getItem(LS_URL)).hostname === h && LIST_ID === listIdOf(localStorage.getItem(LS_URL)) && data.live.items.length > 0 && data.movies.loaded && data.series.loaded, host), 60000);
  // the QR code on screen is exactly the pairing link: every module read back from the canvas
  const qrMatches = tv => tv.evaluate(() => {
    const link = remoteBase() + '/#p=' + remote.id + '.' + remote.tokenHash + '.' + remote.pub, q = MugarQR.encode(link), c = document.getElementById('pair-qr');
    const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, cell = Math.floor(c.width / (q.size + 8)), pad = Math.floor((c.width - cell * q.size) / 2);
    let wrong = 0;
    for (let r = 0; r < q.size; r++) for (let col = 0; col < q.size; col++) { const i = ((pad + r * cell + (cell >> 1)) * c.width + pad + col * cell + (cell >> 1)) * 4; if ((px[i] < 128) !== q.dark(r, col)) wrong++; }
    return { link, wrong, shown: getComputedStyle(document.getElementById('pair-code')).display !== 'none', code: document.getElementById('pair-short').textContent.replace('Código desta TV: ', ''), version: q.version };
  });

  // the owner's phone
  const phone = await b.newContext(Object.assign({}, devices['Pixel 7']));
  const portal = await phone.newPage();
  portal.on('pageerror', e => errs.push('portal: ' + e.message));
  const tvCard = name => portal.evaluate(n => { const card = Array.from(document.querySelectorAll('#tvs .card')).find(c => c.querySelector('h3').textContent.includes(n)); return card ? card.textContent : ''; }, name);
  const addList = async (name, url) => { await portal.click('#list-add'); await portal.fill('#list-name', name); await portal.fill('#list-url', url); await portal.click('#list-save'); await portal.waitForFunction(n => [...document.querySelectorAll('#lists .card h3')].some(h => h.textContent.includes(n)), name); };
  const choose = async (tvName, listName) => {
    const idx = await portal.evaluate(n => Array.from(document.querySelectorAll('#tvs .card')).findIndex(c => c.querySelector('h3').textContent.includes(n)), tvName);
    await portal.click('#tvs .card:nth-child(' + (idx + 1) + ') [data-act=pick]'); await portal.locator('#pick-list button').filter({ has: portal.getByText(listName, { exact: true }) }).click();
    await portal.waitForFunction(() => /enviada|Anotado|sem lista/.test(document.getElementById('notice').textContent));
  };
  const pairFrom = async (tv, name) => {
    const q = await qrMatches(tv);
    await portal.goto(q.link); await portal.waitForSelector('#pair[open]', { timeout: 30000 });
    await portal.waitForFunction(c => document.getElementById('pair-code').textContent === c, q.code);
    await portal.fill('#pair-name', name); await portal.click('#pair-go');
    await portal.waitForFunction(n => Array.from(document.querySelectorAll('#tvs .card h3')).some(h => h.textContent.includes(n)), name);
  };

  /* 1. no list: only the code, nothing to type, nothing behind it */
  const tv = await openTv('tv');
  await tv.waitForSelector('#setup:not(.hidden)'); await tv.waitForSelector('#splash.hidden', { state: 'attached', timeout: 15000 });
  await until(() => tv.evaluate(() => !!remote.id && liveOpen()));
  const q1 = await qrMatches(tv);
  const first = await tv.evaluate(() => ({ fields: document.querySelectorAll('#setup input, #setup textarea').length, back: getComputedStyle(document.getElementById('btn-cancel-setup')).display, solo: document.getElementById('setup').classList.contains('solo'), text: document.getElementById('setup').innerText, focus: document.activeElement.id }));
  await tv.screenshot({ path: path.join(__dirname, 'out', 'remote-tv-pairing.jpg'), type: 'jpeg', quality: 80 });
  if (!q1.shown || q1.wrong || !/^[0-9A-F]{4}-[0-9A-F]{4}$/.test(q1.code) || first.fields || first.back !== 'none' || !first.solo || first.focus !== 'btn-pair-check' || !/Aguardando o pareamento/.test(first.text)) fail('pairing screen: ' + JSON.stringify({ q1, first }));
  if (!/#p=[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{87}$/.test(q1.link)) fail('link shape: ' + q1.link);

  /* 2. the owner pairs it: the TV hears it at once (the slow fallback is off) */
  await portal.goto(q1.link); await portal.waitForSelector('#view-setup:not(.hidden)');
  await portal.fill('#setup-code', 'codigo'); await portal.fill('#setup-pass', 'senha bem comprida'); await portal.fill('#setup-pass2', 'senha bem comprida'); await portal.click('#setup-go');
  await portal.waitForSelector('#pair[open]', { timeout: 30000 });
  const portalCode = await portal.textContent('#pair-code');
  if (portalCode !== q1.code) fail('codes differ: tv ' + q1.code + ' portal ' + portalCode);
  await portal.fill('#pair-name', 'TV da sala'); await portal.click('#pair-go');
  if (!(await until(() => tv.evaluate(() => remote.paired && /escolha a lista/.test(document.getElementById('pair-state').textContent)), 6000))) fail('TV did not hear the pairing at once: ' + JSON.stringify(await tvState(tv)));
  const paired = await tv.evaluate(() => getComputedStyle(document.getElementById('pair-code')).display);
  if (paired !== 'none') fail('code still shown after pairing');
  if (!(await until(async () => /Ligada/.test(await tvCard('TV da sala')), 8000))) fail('portal does not see the TV online: ' + await tvCard('TV da sala'));

  /* 3. a list that does not open: refused, the TV stays as it is, the portal is told why */
  await addList('Senha errada', list('localhost', 'errada')); await choose('TV da sala', 'Senha errada');
  if (!(await until(() => tv.evaluate(() => /não abriu/.test(document.getElementById('pair-state').textContent)), 15000))) fail('bad list not refused');
  const refused = await tv.evaluate(() => ({ url: localStorage.getItem(LS_URL), all: document.getElementById('setup').innerText }));
  if (refused.url || /errada|get\.php|localhost/.test(refused.all)) fail('bad list: ' + JSON.stringify(refused));
  if (!(await until(async () => /não conseguiu abrir.*usuário ou senha/.test(await tvCard('TV da sala')), 8000))) fail('portal not told: ' + await tvCard('TV da sala'));

  /* 3b. a list whose server does not answer yet (the provider down, the network late): it is not refused for good, the TV tries again by itself */
  const LATE = 8765 + 31;
  await addList('Fora do ar', list('localhost').replace(':8765', ':' + LATE)); await choose('TV da sala', 'Fora do ar');
  if (!(await until(() => tv.evaluate(() => /não respondeu.*tentar de novo sozinho/.test(document.getElementById('pair-state').textContent)), 15000))) fail('a list with no answer: ' + await tv.evaluate(() => document.getElementById('pair-state').textContent));
  const relay = http.createServer((ask, res) => http.get({ host: '127.0.0.1', port: 8765, path: ask.url }, up => { res.writeHead(up.statusCode, up.headers); up.pipe(res); }).on('error', () => res.destroy()));
  await new Promise(done => relay.listen(LATE, done));
  if (!(await until(() => tv.evaluate(port => !!localStorage.getItem(LS_URL) && new URL(localStorage.getItem(LS_URL)).port === port && LIST_ID === listIdOf(localStorage.getItem(LS_URL)) && data.live.items.length > 0, String(LATE)), 40000))) fail('a list whose server came back was not tried again');

  /* 4. a good list: the TV takes it and starts again with it; the portal sees it applied */
  await addList('Principal', list('localhost')); await choose('TV da sala', 'Principal');
  await until(() => tv.evaluate(port => new URL(localStorage.getItem(LS_URL)).port === port, String(8765)), 30000); relay.close(); relay.closeAllConnections();
  await runningOn(tv, 'localhost');
  let s = await tvState(tv);
  if (s.url !== 'localhost' || s.setup || !s.content || !s.paired) fail('good list not adopted: ' + JSON.stringify(s));
  if (!(await until(async () => /Aplicada e sincronizada/.test(await tvCard('TV da sala')), 20000))) fail('portal does not show it applied: ' + await tvCard('TV da sala'));
  if (!(await until(() => tv.evaluate(() => liveOpen()), 8000))) fail('no live connection after the restart');
  const listA = s.id;
  // the account's end date (the mock says 40 days from now) reaches the portal with the report
  if (!(await until(async () => /Vence em (39|40) dias· \d\d\/\d\d\/\d{4}/.test(await portal.textContent('#lists')), 20000))) fail('end date not on the portal: ' + await portal.textContent('#lists'));

  /* 4b. "Recarregar o app na TV" from the phone: the app starts again, with the same list, and is back online */
  await tv.evaluate(() => { window.__before = 1; });
  await portal.click('#tvs .card [data-act=more]'); await portal.locator('#more button', { hasText: 'Recarregar' }).click(); await portal.waitForSelector('#ask[open]'); await portal.click('#ask-ok');
  if (!(await until(() => tv.evaluate(() => !window.__before).catch(() => false), 15000))) fail('the TV did not restart');
  await runningOn(tv, 'localhost');
  if (!(await until(() => tv.evaluate(() => liveOpen()), 10000))) fail('no live connection after the restart from the portal');
  if (!(await until(async () => /Ligada/.test(await tvCard('TV da sala')), 15000))) fail('portal does not see it back');

  /* 5. a change while a film plays in full screen waits for the film to stop (the same login at another address: what the user has goes along) */
  const loved = await tv.evaluate(() => { const c = data.live.items.find(i => !isFav(i) && !i.adult); toggleFav(c); return c.key; });
  await tv.evaluate(() => { const film = data.movies.items[0]; playItem(film, { full: true }); });
  await until(() => tv.evaluate(() => player.full && !!player.item), 8000);
  await addList('Outra', list('127.0.0.1')); await choose('TV da sala', 'Outra');
  if (!(await until(() => tv.evaluate(() => !!remote.pending), 15000))) fail('change during playback not held: ' + JSON.stringify(await tvState(tv)));
  const held = await tvState(tv);
  if (held.url !== 'localhost' || !held.content) fail('the film was interrupted: ' + JSON.stringify(held));
  if (!(await until(async () => /troca quando o vídeo parar/.test(await tvCard('TV da sala')), 8000))) fail('portal not told of the wait: ' + await tvCard('TV da sala'));
  await tv.evaluate(() => { stopVideo(); document.body.classList.remove('fullscreen'); player.full = false; });
  if (!(await runningOn(tv, '127.0.0.1'))) fail('held list not applied after the film');
  s = await tvState(tv);
  if (s.id === listA || !s.content) fail('second list: ' + JSON.stringify(s));
  if (!(await tv.evaluate(k => !!favs.live[k] && isFav(liveByKey(k)), loved))) fail('the favourites did not follow the provider to its new address');
  if (!(await until(async () => /Aplicada/.test(await tvCard('TV da sala')), 20000))) fail('portal: second list not applied');

  /* 6. any answer that is not certainly the server's never unpairs the TV */
  const odd = await tv.evaluate(async () => {
    const real = window.fetch, out = [];
    for (const [status, body] of [[404, 'Not Found'], [404, '{"paired":false}'], [500, '{}'], [401, 'nope'], [200, '<html>']]) {
      window.fetch = () => Promise.resolve(new Response(body, { status }));
      out.push(await remoteCheck(false) + ':' + remote.paired);
    }
    window.fetch = real;
    return out;
  });
  if (odd.some(x => x !== 'offline:true')) fail('a stray answer changed the pairing: ' + odd.join(' '));

  /* 7. the server goes away: the TV keeps its list and its pairing; when it is back, a change made meanwhile arrives */
  await server.stop();
  await sleep(1500);
  const down = await tv.evaluate(async () => ({ r: await remoteCheck(true), paired: remote.paired, content: hasContent() ? 1 : 0, setup: !document.getElementById('setup').classList.contains('hidden') }));
  if (down.r !== 'offline' || !down.paired || !down.content || down.setup) fail('server down: ' + JSON.stringify(down));
  server = await startServer(PORT, 'codigo', server.dir);
  await portal.reload(); await portal.waitForSelector('#view-main:not(.hidden)', { timeout: 30000 });
  await portal.waitForFunction(() => /TV da sala/.test(document.getElementById('tvs').textContent));
  if (!(await until(() => tv.evaluate(() => liveOpen()), 20000))) fail('the TV did not reconnect');
  await choose('TV da sala', 'Principal');
  if (!(await runningOn(tv, 'localhost'))) fail('change after the outage not followed');

  /* 8. removed on the portal: unpaired, keeps its list; its code (nothing secret) pairs it again */
  const idx = await portal.evaluate(() => Array.from(document.querySelectorAll('#tvs .card')).findIndex(c => /TV da sala/.test(c.textContent)));
  await portal.click('#tvs .card:nth-child(' + (idx + 1) + ') [data-act=more]'); await portal.locator('#more button', { hasText: 'Remover' }).click(); await portal.waitForSelector('#ask[open]'); await portal.click('#ask-ok');
  if (!(await until(async () => !(await tvState(tv)).paired, 10000))) fail('removed TV still paired');
  s = await tvState(tv);
  if (s.url !== 'localhost' || !s.content || s.setup) fail('removed TV lost its list or shows the code over it: ' + JSON.stringify(s));
  const settingsSays = await tv.evaluate(() => { switchTab('settings', true); renderSettings(); return document.getElementById('btn-setup-value').textContent; });
  if (settingsSays !== 'Não pareada') fail('settings: ' + settingsSays);
  await tv.evaluate(() => document.getElementById('btn-setup').click());
  await until(() => tv.evaluate(() => getComputedStyle(document.getElementById('pair-code')).display !== 'none'), 5000);
  const q2 = await qrMatches(tv);
  if (q2.wrong || !q2.shown || q2.link !== q1.link) fail('code after removal: ' + JSON.stringify(q2));
  await tv.screenshot({ path: path.join(__dirname, 'out', 'remote-tv-unpaired.jpg'), type: 'jpeg', quality: 80 });
  await portal.goto(q2.link); await portal.waitForSelector('#pair[open]', { timeout: 30000 });
  await portal.fill('#pair-name', 'TV da sala'); await portal.click('#pair-go');
  await portal.waitForFunction(() => /TV da sala/.test(document.getElementById('tvs').textContent));
  if (!(await until(() => tv.evaluate(() => remote.paired), 8000))) fail('re-pairing with the same code did not work');
  await choose('TV da sala', 'Principal');
  if (!(await until(async () => /Aplicada/.test(await tvCard('TV da sala')), 20000))) fail('same list after re-pairing not reported as applied: ' + await tvCard('TV da sala'));
  await tv.evaluate(() => hideSetup());

  /* 9. two TVs on one list: an edit reaches both */
  const tv2 = await openTv('tv2');
  await tv2.waitForSelector('#setup:not(.hidden)'); await until(() => tv2.evaluate(() => !!remote.id && liveOpen()));
  await pairFrom(tv2, 'TV da mãe');
  await choose('TV da mãe', 'Principal');
  if (!(await runningOn(tv2, 'localhost'))) fail('second TV did not get the list');
  const lIdx = await portal.evaluate(() => Array.from(document.querySelectorAll('#lists .card')).findIndex(c => /Principal/.test(c.querySelector('h3').textContent)));
  const chips = await portal.evaluate(i => Array.from(document.querySelectorAll('#lists .card')[i].querySelectorAll('.chip')).map(c => c.textContent), lIdx);
  if (!chips.includes('TV da sala') || !chips.includes('TV da mãe')) fail('list chips: ' + chips.join(', '));
  // only its name changed: the TV takes the name, does not start again, and says the list is applied
  // (by name: a list just saved moves to the end of the page)
  const edit = name => portal.locator('#lists .card').filter({ has: portal.getByRole('heading', { name, exact: true }) }).locator('[data-act=edit]').click();
  await tv.evaluate(() => { window.__same = 1; });
  for (const [was, name] of [['Principal', 'Principal nova'], ['Principal nova', 'Principal']]) {
    await edit(was); await portal.fill('#list-name', name); await portal.click('#list-save');
    await portal.waitForFunction(n => [...document.querySelectorAll('#lists h3')].some(h => h.textContent === n), name);
    if (!(await until(() => tv.evaluate(n => remote.listName === n, name), 8000))) fail('the TV did not take the new name: ' + name);
    if (!(await until(async () => /Aplicada e sincronizada/.test(await tvCard('TV da sala')), 10000))) fail('renamed list not reported as applied: ' + await tvCard('TV da sala'));
  }
  if (!(await tv.evaluate(() => window.__same === 1))) fail('renaming a list started the app again');
  await edit('Principal'); await portal.click('#list-change');
  await portal.fill('#list-url', list('127.0.0.1')); await portal.click('#list-save');
  await portal.waitForFunction(() => /enviada para/.test(document.getElementById('notice').textContent));
  const both = (await runningOn(tv, '127.0.0.1')) && (await runningOn(tv2, '127.0.0.1'));
  if (!both) fail('edit did not reach both TVs: ' + JSON.stringify([await tvState(tv), await tvState(tv2)]));

  /* 10. the TV's identity never goes into a backup, and nothing secret is on its screens */
  const leak = await tv.evaluate(() => { const text = backupText(); return { backup: text.includes(remote.token) || /mugarIptv\.remote/.test(text) || text.includes(JSON.stringify(remote.priv.d)), screen: /segredo|get\.php|username=/.test(document.body.innerText) }; });
  if (leak.backup || leak.screen) fail('leak: ' + JSON.stringify(leak));

  /* 11. the server refusing this TV's token twice: a new identity, the list on screen kept */
  const oldId = (await tvState(tv)).tvId;
  const renewed = await tv.evaluate(async () => {
    const real = window.fetch;
    window.fetch = () => Promise.resolve(new Response('{"mugar":1,"error":"not this tv"}', { status: 401 }));
    const a = await remoteCheck(false), c = await remoteCheck(false);
    window.fetch = real;
    return { a, c, paired: remote.paired, content: hasContent() ? 1 : 0, url: localStorage.getItem(LS_URL) ? 1 : 0 };
  });
  const newId = (await tvState(tv)).tvId;
  if (renewed.a !== 'offline' || renewed.c !== 'unpaired' || renewed.paired || !renewed.content || !renewed.url || newId === oldId) fail('token refused twice: ' + JSON.stringify(renewed));

  if (errs.length) fail('page errors: ' + errs.join(' | '));
  console.log('remote-tv', JSON.stringify({ code: q1.code, qrVersion: q1.version }));
  if (tvs !== b) await tvs.close();
  await b.close(); await server.stop();
})().catch(e => { console.log('LASTERROR ' + e.message); process.exit(1); });
