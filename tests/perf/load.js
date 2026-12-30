// Load, navigation and memory measurements with a provider-sized catalogue (about 20,000 films,
// 6,000 series, 1,800 channels) and a slowed-down CPU, to approximate the TV.
//   npm run perf            CPU slowed 6x
//   RATE=4 npm run perf     another slow-down factor
//   OLD_TV=2020 npm run perf     in the engine of an older TV (2021, 2020): the oldest is the one to watch
// It reports; it does not pass or fail. "long tasks" are stretches over 50 ms in which the
// interface could not react: the fewer and the shorter, the better.
if (process.env.OLD_TV) require('../old/as-playwright');
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const UI = path.join(__dirname, '..', 'ui');
const PORT = 8770, RATE = +process.env.RATE || 6;
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const server = spawn(process.execPath, [path.join(UI, 'server.js')], { stdio: 'ignore', env: { ...process.env, BULK: '1', PORT: String(PORT) } });
  await sleep(900);
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } }); const p = await ctx.newPage();
  try {
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
    await p.addInitScript(fs.readFileSync(path.join(UI, 'avmock.js'), 'utf8'));
    await p.addInitScript(() => { window.__long = []; try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] }); } catch (e) {} });
    const U = 'http://localhost:' + PORT + '/?url=' + encodeURIComponent('http://localhost:' + PORT + '/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8');
    const row = (label, text) => console.log(label.padEnd(30), text);
    const long = async () => { const l = await p.evaluate(() => { const a = window.__long.slice(); window.__long.length = 0; return a; }); return 'long tasks ' + String(l.length).padStart(2) + '  longest ' + String(Math.max(0, ...l)).padStart(4) + ' ms  total ' + String(l.reduce((a, c) => a + c, 0)).padStart(5) + ' ms'; };
    const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); const m = await cdp.send('Runtime.getHeapUsage'); return (m.usedSize / 1048576).toFixed(1) + ' MB heap, ' + await p.evaluate(() => document.getElementsByTagName('*').length) + ' DOM nodes'; };
    const timed = async (label, fn, settle = 700) => { const t = Date.now(); await fn(); const dt = Date.now() - t; await sleep(settle); row(label, String(dt).padStart(5) + ' ms   ' + await long()); };
    console.log('CPU slowed ' + RATE + 'x\n');
    for (const run of ['first start (no cache)', 'next start (from cache)']) {
      const t = Date.now(); await p.goto(U, { waitUntil: 'domcontentloaded' });
      await p.waitForFunction(() => getComputedStyle(document.getElementById('splash')).display === 'none', null, { timeout: 120000 });
      const shown = Date.now() - t;
      await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 180000 });
      const all = Date.now() - t; await sleep(5000);
      row(run, 'channels on screen ' + shown + ' ms, films and series ready ' + all + ' ms');
      row('', await long()); row('', await heap());
    }
    console.log('catalogue:', await p.evaluate(() => data.live.items.length + ' channels, ' + data.movies.items.length + ' films, ' + data.series.items.length + ' series') + '\n');
    await timed('open Films', () => p.evaluate(() => switchTab('movies', true)), 1500);
    await timed('category with every film', () => p.evaluate(() => { ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); }));
    await timed('40 rows down the grid', async () => { for (let i = 0; i < 40; i++) { await p.keyboard.press('ArrowDown'); await sleep(40); } });
    await p.evaluate(() => { ui.vodState.movies.cat = CAT_HOME; renderCats('vod'); renderVod(false); focusVodContent(); });
    await timed('40 covers along a row', async () => { for (let i = 0; i < 40; i++) { await p.keyboard.press('ArrowRight'); await sleep(40); } });
    await timed('open general search', () => p.evaluate(() => openSearch('all')), 1200);
    await timed('type 4 letters', async () => { for (const ch of 'noit') { await p.keyboard.press(ch); await sleep(250); } });
    await p.evaluate(() => closeSearch());
    await timed('open Series', () => p.evaluate(() => switchTab('series', true)), 1500);
    const page = n => p.evaluate(n => { if (ui.detail) closeDetail(); openDetail(data.series.items.find(x => x.name.indexOf(n) === 0)); }, n);
    await timed('open a series page', () => page('Série T'), 1200);
    await timed('change season', () => p.evaluate(() => pickSeason('2')), 600);
    await timed('39 episodes down', async () => { await page('Série U'); await sleep(800); await p.evaluate(() => showEp(0, true)); for (let i = 0; i < 39; i++) { await p.keyboard.press('ArrowDown'); await sleep(40); } });
    await p.evaluate(() => closeDetail());
    await timed('open Live TV', () => p.evaluate(() => switchTab('live', true)), 1000);
    await timed('60 channels down', async () => { await p.evaluate(() => { ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }); for (let i = 0; i < 60; i++) { await p.keyboard.press('ArrowDown'); await sleep(40); } });
    await timed('hourly refresh, nothing new', async () => { await p.evaluate(() => { stopVideo(); ui.lastRefresh = 0; return refreshCatalog(); }); }, 3000);
    row('at the end', await heap());
    console.log('\npage errors:', errs.length ? errs : 'none', await p.evaluate(() => ui.lastError || ''));
  } finally { await b.close(); server.kill(); }
})();
