const { chromium } = require('playwright');
const fs = require('fs');
const API = 'http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8';
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent(API)); await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(300);
  // memory after a real clean-up, asked of the browser itself: the same in the older engines
  const cdp = p.raw ? await p.raw.target().createCDPSession() : await p.context().newCDPSession(p);
  const stat = async () => { await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage'); const heapMB = +((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576).toFixed(1); return Object.assign({ heapMB }, await p.evaluate(() => { __av.log.length = 0; return { nodes: document.getElementsByTagName('*').length, idx: indexCache.length, epg: Object.keys(data.epgCache).length, info: Object.keys(data.infoCache).length, err: ui.lastError || '' }; })); };
  await p.evaluate(() => switchTab('movies', true)); await sleep(1500); await p.evaluate(() => switchTab('series', true)); await sleep(1500); await p.evaluate(() => switchTab('live', true)); await sleep(500);
  console.log('start      ', JSON.stringify(await stat()));
  const round = async () => {
    // 150 channel changes in fullscreen
    await p.evaluate(() => { ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }); await p.keyboard.press('Enter'); await sleep(200); await p.keyboard.press('Enter'); await sleep(200);
    for (let i = 0; i < 150; i++) { await p.keyboard.press('ArrowDown'); if (i % 10 === 9) await sleep(450); }
    await sleep(500); await p.keyboard.press('Escape'); await sleep(200);
    // scroll the whole channel list and switch category 40 times
    for (let i = 0; i < 120; i++) await p.keyboard.press('ArrowDown');
    await p.evaluate(async () => { const cats = buildCats(data.live.items, 'live').map(c => c.name); for (let i = 0; i < 40; i++) { ui.live.cat = cats[i % cats.length]; renderCats('live'); renderLiveList(false); focusZone('live-chans'); await new Promise(r => setTimeout(r, 5)); } });
    // failures and reconnects
    await p.evaluate(async () => { RETRY_DELAY = 300; __av.failNext = 40; focusZone('live-chans'); }); await p.keyboard.press('Enter'); await sleep(1500); await p.evaluate(() => { __av.failNext = 0; stopVideo(); RETRY_DELAY = 10000; });
    // movies: 25 title pages, 15 searches, long scroll
    await p.evaluate(() => switchTab('movies', true)); await sleep(300);
    await p.evaluate(async () => { const list = data.movies.items.filter(i => !i.adult); for (let i = 0; i < 25; i++) { openDetail(list[i % list.length]); await new Promise(r => setTimeout(r, 30)); closeDetail(); } for (let i = 0; i < 15; i++) { openSearch('movies'); 'amor'.split('').forEach(searchKey); await new Promise(r => setTimeout(r, 170)); closeSearch(); } ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); });
    for (let i = 0; i < 40; i++) await p.keyboard.press('ArrowDown');
    await p.evaluate(() => { ui.vodState.movies.cat = CAT_HOME; renderCats('vod'); renderVod(false); });
    // "Início": along a row to its end and back, "Assistir depois" and favourites in and out, searches with suggestions
    await p.evaluate(() => focusVodContent()); for (let i = 0; i < 45; i++) await p.keyboard.press('ArrowRight'); for (let i = 0; i < 45; i++) await p.keyboard.press('ArrowLeft');
    await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), list = getIndex(data.movies.items).visible;
      for (let i = 0; i < 20; i++) { toggleLater(list[i]); toggleFav(list[i], true); await wait(5); } for (let i = 0; i < 20; i++) { toggleLater(list[i]); toggleFav(list[i], true); await wait(5); }
      for (const text of ['a', 'am', 'amor', 'z', 'serie', 'hd']) { openSearch('all'); text.split('').forEach(c => searchKey(c)); await wait(200); focusResults('movies'); await wait(20); closeSearch(); } });
    // series: open title pages
    await p.evaluate(() => switchTab('series', true)); await sleep(300);
    await p.evaluate(async () => { const list = data.series.items.filter(i => !i.adult); for (let i = 0; i < 12; i++) { openDetail(list[i % list.length]); await new Promise(r => setTimeout(r, 120)); closeDetail(); } });
    // the guide of the favourites: in and out, every channel, hours to the right and back; a long season up and down
    await p.evaluate(async () => { switchTab('live', true); const v = getIndex(data.live.items).visible; for (let i = 0; i < 60; i++) favs.live[v[i * 4].key] = 1; for (let n = 0; n < 6; n++) { openGuide(); for (let i = 0; i < 60; i++) { guideMove(i % 6 === 5 ? 'right' : 'down'); if (i % 10 === 9) await new Promise(r => setTimeout(r, 30)); } closeGuide(); }
      switchTab('series', true); openDetail(data.series.items.find(x => x.name.indexOf('Série U') === 0)); await new Promise(r => setTimeout(r, 700)); focusZone('sh-eps'); for (let i = 0; i < 80; i++) { showEp(ui.detail.at + (i < 40 ? 1 : -1), true); if (i % 8 === 7) await new Promise(r => setTimeout(r, 40)); } closeDetail(); });
    // every list left in the middle of a slide, at every moment of it
    await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), down = n => { for (let i = 0; i < n; i++) move('down'); };
      for (let i = 0; i < 40; i++) { switchTab('live', true); openGuide(); await wait(30); for (let n = 0; n <= i % 3; n++) { guideMove(i % 2 ? 'right' : 'down'); if (!(i % 2)) down(ui.guide.rows); await wait(i * 7 % 50); } closeGuide(); }
      for (let i = 0; i < 12; i++) { switchTab('live', true); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); down(12); await wait(i * 7 % 50); switchTab('movies', true); ui.vodState.movies.cat = i % 2 ? CAT_ALL : CAT_HOME; renderCats('vod'); renderVod(false); focusVodContent(); down(3); await wait(i * 7 % 50); } });
    // catalogue revalidation
    await p.evaluate(() => { ui.lastRefresh = 0; refreshCatalog(); }); await sleep(1500);
    await p.evaluate(() => switchTab('live', true)); await sleep(300);
  };
  // ROUNDS=20 for a night of use; what the first round leaves is the measure of the others
  const ROUNDS = +process.env.ROUNDS || 4, all = [];
  for (let r = 1; r <= ROUNDS; r++) { await round(); all.push(await stat()); console.log('after round', r, JSON.stringify(all[r - 1])); }
  const one = all[0], end = all[ROUNDS - 1];
  if (end.heapMB > one.heapMB + 3 || end.nodes > one.nodes + 80) console.log('LASTERROR it grows with use: ' + JSON.stringify([one, end]));
  await sleep(1500); const rest = await require('../old/rest')(p); console.log('at rest: drawn', rest.drawn, 'times in 0.4 s', rest.moving);
  if (!rest.ok) console.log('LASTERROR it never rests: something goes on being drawn with nothing on the way');
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors)));
  await browser.close();
  if (errs.length) process.exit(1);
})();
