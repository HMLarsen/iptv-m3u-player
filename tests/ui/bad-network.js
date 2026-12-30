// A provider, or a network, in trouble: answers that stop half way, are cut, come slowly or come empty. Nothing may be left
// waiting for ever, nothing that is on the screen may be lost, and what did not come is asked for again by itself.
const { chromium } = require('playwright');
const fs = require('fs'), http = require('http');
const PORT = 8765, FRONT = PORT + 1500, sleep = ms => new Promise(r => setTimeout(r, ms));

// The mock provider seen through a bad line. A rule says what happens to an answer: `stall` (half of it, and the line stays
// open), `cut` (half of it, and the line closes), `slow` (in pieces), `status`, `text` (another answer), `dead` (none).
const rules = [], seen = new Map();   // seen: how many times each thing was asked for
const front = http.createServer((req, res) => {
  const action = (/action=(\w+)/.exec(req.url) || [])[1] || (/player_api/.test(req.url) ? 'account' : /get\.php/.test(req.url) ? 'm3u' : 'other');
  seen.set(action, (seen.get(action) || 0) + 1);
  const rule = rules.find(r => r.on === action && r.times !== 0);
  if (rule && rule.times > 0) rule.times--;
  const cors = { 'Access-Control-Allow-Origin': '*' };
  if (rule && rule.do === 'dead') return;
  if (rule && rule.do === 'status') { res.writeHead(rule.status, cors); res.end('no'); return; }
  if (rule && rule.do === 'text') { res.writeHead(200, cors); res.end(rule.text); return; }
  if (action === 'm3u') { res.writeHead(200, cors); res.end('#EXTM3U\n#EXTINF:-1 group-title="Abertos",Canal Um\nhttp://127.0.0.1:' + FRONT + '/um.ts\n#EXTINF:-1 group-title="Abertos",Canal Dois\nhttp://127.0.0.1:' + FRONT + '/dois.ts\n'); return; }
  http.get({ host: '127.0.0.1', port: PORT, path: req.url }, up => {
    const parts = [];
    up.on('data', d => parts.push(d));
    up.on('end', () => {
      const body = Buffer.concat(parts);
      res.writeHead(up.statusCode, Object.assign({ 'Content-Type': 'application/json', 'Content-Length': body.length }, cors));
      if (!rule) res.end(body);
      else if (rule.do === 'slow') { let at = 0; const next = () => { if (at >= body.length) { res.end(); return; } res.write(body.slice(at, at += Math.ceil(body.length / rule.pieces))); setTimeout(next, rule.every); }; next(); }
      else { res.write(body.slice(0, body.length >> 1)); if (rule.do === 'cut') setTimeout(() => res.destroy(), 150); }
    });
  }).on('error', () => res.destroy());
});

(async () => {
  await new Promise(done => front.listen(FRONT, '127.0.0.1', done));
  const b = await chromium.launch(), errs = [], out = {};
  const list = 'http://127.0.0.1:' + FRONT + '/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8';
  const fail = msg => console.log('LASTERROR ' + msg);
  const mock = fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8');
  let p, context;
  // a TV with nothing saved opens its list, with that rule in force; the waits are short so that the test is
  const waits = "document.addEventListener('DOMContentLoaded', () => { BODY_WAIT = 1500; VOD_RETRY = 1200; REOPEN_WAIT = 1200; });";
  const start = async rule => {
    if (context) await context.close();
    seen.clear();
    rules.length = 0; rules.push(rule);
    context = await b.newContext({ viewport: { width: 1920, height: 1080 } }); p = await context.newPage();
    p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(mock); await p.addInitScript(waits);
    await p.goto('http://localhost:' + PORT + '/?url=' + encodeURIComponent(list));
  };
  const shown = id => p.evaluate(i => !document.getElementById(i).classList.contains('hidden'), id);
  const text = id => p.evaluate(i => document.getElementById(i).textContent, id);
  const until = (fn, what, ms) => p.waitForFunction(fn, null, { timeout: ms || 20000 }).then(() => true, () => { fail(what); return false; });

  // 1. the first start: the channels stop half way. It says so, tries again by itself and opens; the M3U file is not asked for.
  await start({ on: 'get_live_streams', do: 'stall', times: 1 });
  await until(() => !document.getElementById('setup-error').classList.contains('hidden'), 'an answer that stops half way says nothing');
  out.said = await text('setup-error');
  if (!/parou no meio/.test(out.said) || !/continuar tentando/.test(out.said) || await shown('loading')) fail('the first start, stopped half way: ' + out.said);
  await until(() => data.live.items.length > 100 && document.getElementById('setup').classList.contains('hidden') && document.getElementById('loading').classList.contains('hidden'), 'the list was not tried again by itself');
  if (seen.get('m3u')) fail('the whole M3U file was asked for because of the network');

  // 2. films cut in the middle: the section says that they have not come, and is drawn when they do, with the cursor in it
  rules.push({ on: 'get_vod_streams', do: 'cut', times: 2 });
  await p.evaluate(() => { switchTab('movies', true); });
  await until(() => !document.getElementById('vod-empty').classList.contains('hidden'), 'films that did not come: nothing said');
  out.films = await text('vod-empty');
  const numbers = await p.evaluate(() => document.getElementById('vod-count').textContent + Array.from(document.querySelectorAll('#vod-cats .c-count')).map(e => e.textContent).join(''));
  if (!/ainda não chegaram/.test(out.films) || numbers) fail('films that did not come: ' + out.films + ' / ' + numbers);
  await until(() => data.movies.loaded && document.querySelectorAll('#rails .poster').length > 3 && document.getElementById('vod-empty').classList.contains('hidden'), 'the films were not asked for again');
  if (!await p.evaluate(() => { const el = document.activeElement; return !!el && document.getElementById('screen-vod').contains(el); })) fail('the cursor was lost when the films came');
  await until(() => data.series.loaded, 'the series did not come', 30000);

  // 3. the refresh of every hour stops half way: the next one works. Empty answers, or without categories, change nothing.
  const refresh = () => p.evaluate(() => refreshCatalog().then(() => ({ ch: data.live.items.length, f: data.movies.items.length, s: data.series.items.length, busy: !!ui.refreshing, cats: getIndex(data.live.items).cats.Esportes.length })));
  const whole = await refresh();
  rules.push({ on: 'get_live_streams', do: 'stall', times: 1 });
  const stopped = await refresh();
  for (const on of ['get_live_streams', 'get_vod_streams', 'get_series', 'get_live_categories', 'get_vod_categories', 'get_series_categories']) for (const text of ['[]', '{"user_info":{"auth":1},"server_info":{"url":"x"}}']) {
    rules.length = 0; rules.push({ on, do: 'text', text, times: 1 });
    const after = await refresh();
    if (JSON.stringify(after) !== JSON.stringify(whole)) fail('the answer ' + text + ' to ' + on + ' changed the lists: ' + JSON.stringify(after));
  }
  if (stopped.busy || JSON.stringify(stopped) !== JSON.stringify(whole)) fail('the refresh that stopped half way: ' + JSON.stringify(stopped));
  out.whole = whole;

  // 4. "Recarregar lista" with the provider down: the list on the screen stays, on the disk too, and a notice says why
  await p.evaluate(() => new Promise(r => setTimeout(r, 3200)));   // what was read has gone to the disk
  rules.length = 0; rules.push({ on: 'account', do: 'status', status: 502, times: -1 });
  await p.evaluate(u => { switchTab('live', true); localStorage.setItem(LS_URL, u); reloadPlaylist(); }, list);
  await until(() => /Não consegui recarregar/.test(document.getElementById('toast').textContent), 'a reload that failed says nothing');
  const kept = await p.evaluate(async () => ({ ch: data.live.items.length, setup: document.getElementById('setup').classList.contains('hidden'), load: document.getElementById('loading').classList.contains('hidden'), disk: !!(await cacheGet('live')) && !!(await cacheGet('movies')), src: !!data.source && data.source.type }));
  if (kept.ch !== whole.ch || !kept.setup || !kept.load || !kept.disk || kept.src !== 'xtream') fail('a reload that failed: ' + JSON.stringify(kept));
  rules.length = 0;
  await p.evaluate(() => { reloadPlaylist(); });
  await until(() => data.live.items.length > 100 && data.movies.loaded && data.series.loaded && document.getElementById('loading').classList.contains('hidden'), 'the reload after that did not work', 40000);

  // 4b. the TV wakes before its network: the list saved is on the screen at once, and the new one comes as soon as the network does
  await p.evaluate(() => new Promise(r => setTimeout(r, 3200)));
  rules.length = 0; rules.push({ on: 'account', do: 'cut', times: -1 }, { on: 'get_vod_streams', do: 'cut', times: -1 }, { on: 'get_series', do: 'cut', times: -1 }, { on: 'get_short_epg', do: 'cut', times: -1 });
  await p.goto('http://localhost:' + PORT + '/?url=' + encodeURIComponent(list));
  await until(() => typeof data === 'object' && data.live.items.length > 100 && data.movies.loaded && data.series.loaded && !!ui.refreshFailed, 'the saved lists, with no network');
  if (await p.evaluate(() => refreshDue())) fail('no network: asked again at once');
  await p.evaluate(() => { const c = getIndex(data.live.items).visible.find(i => i.id % 5); c && focusEl(ensureLiveRendered(c)); }); await sleep(1500);
  const blank = await text('info-now-title');
  rules.length = 0; seen.clear();
  await p.evaluate(() => { window.dispatchEvent(new Event('online')); });
  await until(() => !ui.refreshing && !ui.refreshFailed && Date.now() - ui.lastRefresh < 9000, 'the network is back: the lists were not asked for');
  if (!seen.get('get_live_streams') || !seen.get('get_vod_streams') || !seen.get('get_series')) fail('the network is back: asked only for ' + JSON.stringify([...seen]));
  if (blank || !await text('info-now-title')) fail('the programme of the channel selected: "' + blank + '" with no network, "' + await text('info-now-title') + '" with it');
  rules.push({ on: 'account', do: 'status', status: 502, times: 2 });
  const again = await p.evaluate(async () => { const due = min => { const at = ui.lastRefresh; ui.lastRefresh = Date.now() - min * 60000; const is = refreshDue(); ui.lastRefresh = at; return is; }, out = [due(30)]; await refreshCatalog(); out.push(due(4), due(5)); await refreshCatalog(); out.push(due(8), due(10)); await refreshCatalog(); return out.concat(due(30), due(60)).join(); });
  if (again !== 'false,false,true,false,true,false,true') fail('a refresh that failed: again in 5 minutes, in 10 the second time, and every hour once it works: ' + again);

  // 5. an address with no API: the same account as an M3U file, at once
  await start({ on: 'account', do: 'status', status: 404, times: -1 });
  await until(() => data.live.items.length === 2 && document.getElementById('setup').classList.contains('hidden'), 'no API: the M3U file was not used');
  if (seen.get('account') !== 1) fail('no API: asked ' + seen.get('account') + ' times before the M3U file');

  // 6. a slow line: the loading screen says how much has come, and is not taken for a stuck one
  await start({ on: 'get_live_streams', do: 'slow', pieces: 14, every: 500, times: 1 });
  await until(() => / [\d,]+ [KM]B$/.test(document.getElementById('loading-text').textContent) && !document.getElementById('loading').classList.contains('hidden'), 'a slow list does not say how much has come');
  out.slow = await text('loading-text');
  await until(() => data.live.items.length > 100, 'the slow list did not open');

  // 7. nothing at all: every try ends, and the account as an M3U file is tried at the third
  await start({ on: 'account', do: 'cut', times: -1 });
  await until(() => data.live.items.length === 2, 'the M3U file was not tried after three failures', 30000);
  if (seen.get('account') < 3) fail('the M3U file was tried after ' + seen.get('account'));

  if (errs.length) fail('page errors: ' + errs.join(' | '));
  console.log('bad-network', JSON.stringify(out));
  await b.close(); front.close(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
