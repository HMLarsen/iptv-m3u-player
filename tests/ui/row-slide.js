// Rows of covers ("Início" of films and series, general search) at the three sizes: the cursor keeps one place and the
// row slides under it. The start, the middle, the end, the way back, short rows, the arrow held, a row that grows, and
// coming back to a row.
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
  // where the row stands: the place of the cursor, and that whole covers are clear of the fades and cut ones under them
  const geo = () => p.evaluate(() => {
    const el = document.activeElement, s = el.parentNode, r = s.parentNode, R = r.getBoundingClientRect(), k = uiScale(), w = R.width / k;
    const rel = e => { const q = e.getBoundingClientRect(); return [(q.left - R.left) / k, (q.right - R.left) / k]; };
    const fade = (cls, v) => r.classList.contains(cls) ? parseFloat(r.style.getPropertyValue(v)) : 0, pl = fade('more-l', '--pl'), pr = fade('more-r', '--pr');
    const kids = [].slice.call(s.children), me = rel(el), all = kids.map(rel).filter(a => a[1] > 1 && a[0] < w - 1), isWhole = a => a[0] >= -1 && a[1] <= w + 1, whole = all.filter(isWhole), cut = all.filter(a => !isWhole(a));
    return { at: kids.indexOf(el), n: kids.length, x: Math.round(me[0]), right: Math.round(w - me[1]), me: isWhole(me), pl, pr, whole: whole.length, native: r.scrollLeft + s.scrollLeft,
      wrong: whole.filter(a => a[0] < pl - 1 || a[1] > w - pr + 1).length + cut.filter(a => a[0] < -1 ? !pl : !pr).length, blank: kids.filter(e => { const a = rel(e); return a[1] > 1 && a[0] < w - 1 && e.classList.contains('poster') && !e.__cov; }).length };
  });
  const good = g => g.me && !g.wrong && !g.native && !g.blank;
  const home = async kind => { await p.evaluate(k => { switchTab(k, true); ui.vodState[k].cat = CAT_HOME; renderCats('vod'); renderVod(true); focusVodContent(); }, kind); await sleep(400); };
  const row = async (name, margin, grows) => {
    let g = await geo(); check(name + ': the first cover stands under the heading, nothing faded on its left', good(g) && g.at === 0 && g.x === 0 && !g.pl && g.pr > 0, g); const n0 = g.n;
    await press('ArrowRight'); const one = await geo(); check(name + ': second cover: a piece of the first shows, faded', good(one) && one.at === 1 && one.x > 20 && one.pl > 0 && one.pr > 0, one);
    await press('ArrowRight', 2); g = await geo(); check(name + ': from there on the cursor does not move', good(g) && g.at === 3 && g.x === one.x, g);
    for (let i = 0; i < 140; i++) { await p.keyboard.down('ArrowRight'); } await p.keyboard.up('ArrowRight'); await sleep(500); g = await geo();
    check(name + ': the end: the last cover whole at the right, nothing faded there', good(g) && g.at === g.n - 1 && Math.abs(g.right - margin) <= 1 && !g.pr && g.pl > 0 && (!grows || g.n > n0), g); const end = g.at;
    await press('ArrowRight'); g = await geo(); check(name + ': nothing beyond it', g.at === end && good(g), g);
    let away = 0, x = 0; for (let i = 0; i < 12; i++) { await press('ArrowLeft', 1, 0); g = await geo(); if (!good(g)) away++; x = g.x; } check(name + ': on the way back every cover stops whole, at the cursor\'s place again', !away && x === one.x, { away, x, want: one.x });
    for (let i = 0; i < 140; i++) await p.keyboard.down('ArrowLeft'); await p.keyboard.up('ArrowLeft'); await sleep(500);
  };
  for (const size of [0, 1, 2]) {
    await p.evaluate(s => { settings.uiScale = s; applyUiScale(); }, size);
    await home('movies'); await row('size ' + size + ', films', 36, true);
    await p.evaluate(() => { openSearch('all'); searchKey('a'); }); await sleep(600); await p.evaluate(() => focusResults('movies')); await row('size ' + size + ', search', 0, true); await p.evaluate(() => closeSearch());
  }
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); });

  // ---- short rows: nothing moves and nothing fades
  await p.evaluate(() => { const v = getIndex(data.movies.items).visible, now = Date.now(); favs.movie = {}; later.movie = {}; resume.movie = {}; [3, 4, 5].forEach(i => { favs.movie[v[i].key] = now + i; }); later.movie[v[9].key] = now; [20, 21, 22, 23, 24, 25].forEach((i, n) => { resume.movie[v[i].key] = { pos: 3e6, dur: 6e6, t: now - n }; }); }); await home('movies');
  let g = await geo(); check('six covers, one more than fits: it goes on to the right', g.n === 6 && good(g) && g.pr > 0 && !g.pl, g); await press('ArrowRight'); g = await geo(); check('and one step shows its end', good(g) && g.pl > 0 && !g.pr && g.at === 1, g);
  await press('ArrowRight', 4); g = await geo(); check('there the cursor walks to the last one', good(g) && g.at === 5 && g.right === 36, g);
  await press('ArrowDown'); g = await geo(); check('one cover', g.n === 1 && good(g) && g.x === 0 && !g.pl && !g.pr, g); await press('ArrowDown'); await press('ArrowRight', 3); g = await geo(); check('three covers: still, no fade', g.n === 3 && g.at === 2 && good(g) && !g.pl && !g.pr, g);

  // ---- up and down between rows, and back from a title page: each row where it was
  await press('ArrowUp', 2); g = await geo(); check('back on the first row: where it was left', g.at === 5 && good(g) && g.right === 36, g);
  await press('ArrowLeft', 4); const was = await geo(); await p.keyboard.press('Enter'); await sleep(700); await p.keyboard.press('Escape'); await sleep(400); g = await geo(); check('and after a title page', g.at === was.at && g.x === was.x && good(g), [was, g]);
  // ---- a cover leaves the end of a row: the row closes up to the edge
  await press('ArrowRight', 9); await p.evaluate(() => { const v = getIndex(data.movies.items).visible; delete resume.movie[v[20].key]; delete resume.movie[v[21].key]; listsChanged('movies'); }); await sleep(400); g = await geo(); check('two covers leave: the row stands whole again, no fade over nothing', g.n === 4 && good(g) && !g.pl && !g.pr, g);

  // ---- the slide: only a step within the row, short, shorter with the arrow held; a row entered is already in place
  await p.evaluate(() => { focusZone('rail-0'); }); await p.evaluate(() => { const r = [].slice.call(document.querySelectorAll('#rails .rail')).find(e => e.querySelector('.strip').children.length > 9); focusZone(r.querySelector('.strip').getAttribute('data-zone')); }); await sleep(300);
  const dur = () => p.evaluate(() => getComputedStyle(document.activeElement.parentNode).transitionDuration); check('entering a row does not slide', await dur() === '0s', await dur());
  await p.keyboard.press('ArrowRight'); check('a step does, for under a quarter of a second', await dur() === '0.22s', await dur()); await p.keyboard.down('ArrowRight'); await p.keyboard.down('ArrowRight'); check('held: 0.1 s', await dur() === '0.1s', await dur()); await p.keyboard.up('ArrowRight'); await sleep(300);
  check('no page error', !errs.length, errs);
  await b.close();
})().catch(e => { console.log('LASTERROR', e.stack); process.exit(1); });
