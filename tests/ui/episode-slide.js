// The list of episodes slides under the cursor (3.17.0): one place for the cursor, the start, the end, the way back, the
// arrow held, short seasons, and what must not slide, at the three sizes.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (ok || detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  const press = async (k, n = 1, gap = 40) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(gap); } await sleep(320); };
  const geo = () => p.evaluate(() => { const Z = $('sh-eps').getBoundingClientRect(), k = uiScale(), f = document.activeElement, all = [...document.querySelectorAll('#sh-eps .ep')].map(e => ({ i: +e.getAttribute('data-ep'), r: e.getBoundingClientRect() })).filter(x => x.r.bottom > Z.top + 1 && x.r.top < Z.bottom - 1);
    return { at: +f.getAttribute('data-ep'), n: ui.detail.seasons[ui.detail.season].length, y: Math.round((f.getBoundingClientRect().top - Z.top) / k), first: all[0] && all[0].i, last: all.length && all[all.length - 1].i, rows: all.length, want: epSize().n, cut: all.filter(x => x.r.top < Z.top - 1 || x.r.bottom > Z.bottom + 1).length, foot: Math.round((Z.bottom - all[all.length - 1].r.bottom) / k), up: !$('se-up').classList.contains('hidden'), down: !$('se-down').classList.contains('hidden'), dur: getComputedStyle(epBox()).transitionDuration, native: $('sh-eps').scrollTop }; });
  const good = g => g.rows === Math.min(g.want, g.n) && !g.cut && !g.native;
  await p.evaluate(() => { switchTab('series', true); openDetail(data.series.items.find(x => x.name.indexOf('Série C') === 0)); }); await p.waitForFunction(() => ui.detail.seasons && ui.detail.seasonKeys.length); await sleep(500);
  for (const size of [0, 1, 2]) {
    const t = ' (size ' + size + ')'; await p.evaluate(s => { settings.uiScale = s; applyUiScale(); const it = ui.detail.item; closeDetail(); openDetail(it); }, size); await p.waitForFunction(() => ui.detail.seasons && ui.detail.seasonKeys.length); await sleep(500);
    await p.evaluate(() => { const d = ui.detail, one = d.seasons['1'][0]; d.seasons['1'] = Array.from({ length: 30 }, (x, i) => Object.assign({}, one, { id: 'e' + i, num: i + 1, title: 'Capítulo ' + (i + 1) })); setSeason('1'); epBox().__of = null; d.at = 0; drawEps(); focusZone('sh-eps'); }); await sleep(200);
    let g = await geo(); check('the start: first episode at the top, nothing above it' + t, good(g) && g.at === 0 && g.y === 0 && !g.up && g.down && g.dur === '0s', g);
    await press('ArrowDown'); const two = await geo(); check('second episode: the list stands still, the cursor takes its place' + t, good(two) && two.first === 0 && two.y > 50 && !two.up, two);
    await press('ArrowDown', 3); g = await geo(); check('from there on the cursor keeps its place, the episode before it in view' + t, good(g) && g.at === 4 && g.y === two.y && g.first === 3 && g.up && g.down && g.dur === '0.22s', g);
    // in the middle of a step nothing jumps: each row goes one way only, to its new place
    const path = await p.evaluate(async () => { const row = document.querySelector('#sh-eps [data-ep="6"]') , ys = [row.getBoundingClientRect().top]; showEp(5, true); for (let i = 0; i < 22; i++) { await new Promise(r => requestAnimationFrame(r)); ys.push(row.getBoundingClientRect().top); } await new Promise(r => setTimeout(r, 200)); ys.push(row.getBoundingClientRect().top); return ys; });
    check('a step slides: the next row moves up without a jump' + t, path.every((y, i) => !i || y <= path[i - 1] + 0.6) && path[0] - path[path.length - 1] > 80 && path[0] - path[1] < 40, path.map(Math.round));
    await p.keyboard.down('ArrowDown'); await p.keyboard.down('ArrowDown'); check('held: 0.1 s' + t, (await geo()).dur === '0.1s'); for (let i = 0; i < 40; i++) await p.keyboard.down('ArrowDown'); await p.keyboard.up('ArrowDown'); await sleep(500);
    g = await geo(); check('the end: last episode at the foot, nothing under it' + t, good(g) && g.at === g.n - 1 && g.last === g.n - 1 && g.foot === 0 && g.up && !g.down, g);
    let away = 0; for (let i = 0; i < 12; i++) { await press('ArrowUp', 1, 0); g = await geo(); if (!good(g) || (i >= g.want && g.y !== two.y)) away++; } check('on the way back: rows whole, the same place' + t, !away, g);
    const keep = await p.evaluate(async () => { const all = [...document.querySelectorAll('#sh-eps .ep')], was = epBox().style.transform; longPress(document.activeElement); await new Promise(r => setTimeout(r, 60)); return all.every(e => e.isConnected) && epBox().style.transform === was; }); check('marking an episode moves nothing' + t, keep);
    await p.evaluate(() => setSeason('2')); const still = await p.evaluate(() => getComputedStyle(epBox()).transitionDuration); check('another season: in its place at once' + t, still === '0s', still);
    await p.evaluate(() => { const d = ui.detail; d.seasons['2'] = d.seasons['2'].slice(0, 2); epBox().__of = null; d.at = 0; drawEps(); focusZone('sh-eps'); }); await press('ArrowDown'); g = await geo(); check('two episodes: still, no arrows' + t, g.first === 0 && g.at === 1 && good(g) && !g.up && !g.down, g);
  }
  check('no page error', !errs.length, errs);
  await b.close();
})().catch(e => { console.log('LASTERROR ' + e.stack); process.exit(1); });
