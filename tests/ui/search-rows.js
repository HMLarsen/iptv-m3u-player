// The results of the searches, at the three interface sizes (owner's request, 30 Dec 2026): whole rows only, covers and names,
// nothing left empty under them, moving only when what was chosen does not fit, and then sliding, in every search.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (ok || detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  await p.addInitScript(fs.readFileSync(path.join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  const key = async (k, n = 1, d = 60) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  await p.evaluate(() => {
    // every slide that starts: how many elements, how long
    window.__runs = []; const real = Element.prototype.animate; Element.prototype.animate = function (frames, how) { if (/translate/.test(JSON.stringify(frames))) window.__runs.push({ y: +/,(-?[\d.]+)px/.exec(frames[0].transform)[1], ms: how.duration }); return real.call(this, frames, how); };
    // what a search shows: each row from the top of its covers (or heading) to the end of its names, in pixels of the screen; whole, out of sight, or cut
    window.__see = () => { const one = document.getElementById('vsearch').classList.contains('one'), box = document.getElementById(one ? 'sr-grid' : 'sres'), B = box.getBoundingClientRect(), k = uiScale(), out = [];
      const add = (name, top, end) => out.push({ name, top: Math.round(top), end: Math.round(end), is: end <= B.bottom + 1 && top >= B.top - 1 ? 'whole' : top >= B.bottom - 1 || end <= B.top + 1 ? 'out' : 'cut' });
      if (one) { const w = box.__win, rows = {}; [...box.children].forEach((el, i) => { if (el.className === 'nil') return; const r = Math.floor((w.start + i) / w.cols), c = el.querySelector('.cover').getBoundingClientRect(), t = (el.querySelector('.prog') || el.querySelector('.title')).getBoundingClientRect(); rows[r] = [Math.min(c.top, rows[r] ? rows[r][0] : 1e9), Math.max(t.bottom, rows[r] ? rows[r][1] : 0)]; }); Object.keys(rows).forEach(r => add(+r, rows[r][0], rows[r][1])); }
      else [...box.children].forEach(s => add(zoneName(s.lastElementChild), s.firstElementChild.getBoundingClientRect().top, Math.max(...[...s.querySelectorAll('.title, .prog')].map(e => e.getBoundingClientRect().bottom))));
      const on = document.activeElement.getBoundingClientRect(), whole = out.filter(r => r.is === 'whole');
      return { rows: out, whole: whole.map(r => r.name).join(), cut: out.filter(r => r.is === 'cut'), left: whole.length ? Math.round((innerHeight - whole[whole.length - 1].end) / k) : -1, box: Math.round((innerHeight - B.bottom) / k), seen: on.top >= B.top - 1 && on.bottom <= B.bottom + 1, page: document.body.scrollTop + document.documentElement.scrollTop, up: !document.getElementById('sr-up').classList.contains('hidden'), down: !document.getElementById('sr-down').classList.contains('hidden'), wide: box.scrollWidth <= box.clientWidth + 1 }; }; });
  const see = () => p.evaluate(() => window.__see()), runs = () => p.evaluate(() => { const r = window.__runs; window.__runs = []; return r; });

  for (const size of [0, 1, 2]) {
    const t = ' (size ' + size + ')';
    await p.evaluate(z => { settings.uiScale = z; applyUiScale(); switchTab('live', true); }, size);

    // ---- everything at once: channels, films and series stand whole together; only the cursor moves
    await p.evaluate(() => { data.epgCache = {}; window.__get = getEpg; window.getEpg = () => {}; openSearch('all'); }); await sleep(500);
    let s = await see(); check('nothing typed: the three rows whole, the last one ends where the screen does' + t, s.rows.length === 3 && !s.cut.length && s.whole.split(',').length === 3 && s.left <= 42 && !s.up && !s.down, s);
    await p.evaluate(() => { ui.search.query = 'a'; renderSearch(); }); await sleep(300); await p.evaluate(() => focusResults('live')); await sleep(300); await runs();
    const before = await see(); const steps = [before];
    for (const k of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp']) { await key(k); await sleep(60); steps.push(await see()); }
    check('three rows found: whole at every step, none moves, nothing slides' + t, before.whole === 'sr-live,sr-movies,sr-series' && steps.every(x => JSON.stringify(x.rows) === JSON.stringify(before.rows) && x.seen && !x.page) && !(await runs()).length, steps);
    check('and nothing is left empty under them' + t, before.left <= 42, before.left);

    // ---- a fourth row: it waits out of sight, comes in whole, and one goes out at the other end
    await p.evaluate(() => { const v = getIndex(data.live.items).visible.slice(0, 30); v.forEach(it => { data.epgCache[it.key] = { at: Date.now(), now: { title: 'Zzz especial com uma linha comprida que não cabe no cartão de um canal', desc: '', start: new Date(Date.now() - 600000), stop: new Date(Date.now() + 3000000) }, upcoming: [] }; }); const w = getIndex(data.live.items).visible[50]; window.__name = w.name; w.name = 'Zzz Um Canal de Nome Bem Comprido'; w.norm = ''; [['movies', 3], ['series', 4]].forEach(x => { const m = getIndex(data[x[0]].items).visible[x[1]]; m.__n = m.name; m.name = 'Zzz ' + m.name; m.norm = ''; }); ui.search.query = 'zzz'; renderSearch(); }); await sleep(300);
    s = await see(); check('four rows: three whole, filling the screen, the fourth out of sight, with the arrow' + t, s.rows.length === 4 && s.whole === 'sr-live,sr-now,sr-movies' && !s.cut.length && s.left <= 42 && s.down && !s.up, s);
    await p.evaluate(() => focusResults('live')); await key('ArrowDown', 2, 120); await runs(); s = await see(); check('down to the third: still nothing moved' + t, s.whole === 'sr-live,sr-now,sr-movies' && !(await runs()).length, s);
    await key('ArrowDown'); let r = await runs(); await sleep(300); s = await see(); check('down to the fourth: it slides in, whole, and the first goes out' + t, r.length === 4 && r.every(x => x.y > 0 && x.ms === 220) && s.whole === 'sr-now,sr-movies,sr-series' && !s.cut.length && s.seen && s.left <= 42 && s.up && !s.down, [r, s]);
    await key('ArrowUp', 2, 120); check('back up two: nothing moves' + t, !(await runs()).length && (await see()).whole === 'sr-now,sr-movies,sr-series');
    await key('ArrowUp'); r = await runs(); await sleep(300); s = await see(); check('and to the first: it slides back' + t, r.length === 4 && r.every(x => x.y < 0) && s.whole === 'sr-live,sr-now,sr-movies' && !s.cut.length && s.seen, [r, s]);
    await p.keyboard.down('ArrowDown'); await sleep(40); for (let i = 0; i < 6; i++) { await p.keyboard.down('ArrowDown'); await sleep(40); } await p.keyboard.up('ArrowDown'); r = await runs(); await sleep(300); s = await see(); check('held: a quicker slide, the end whole' + t, r.length === 4 && r[0].ms === 100 && s.whole === 'sr-now,sr-movies,sr-series' && !s.cut.length, [r, s]);
    await p.evaluate(() => { closeSearch(); const w = getIndex(data.live.items).visible[50]; });

    // ---- channels: the ones found by their programme from a new row on, under their own heading
    await p.evaluate(() => { openSearch('live'); ui.search.query = 'zzz'; renderSearch(); }); await sleep(300); await p.evaluate(() => focusResults()); await sleep(200);
    const part = () => p.evaluate(() => { const box = $('sr-grid'), w = box.__win, mid = box.querySelector('.sr-mid'), first = mid && mid.parentNode, m = mid && mid.getBoundingClientRect(), a = box.children[0].querySelector('.title').getBoundingClientRect(), c = first && first.querySelector('.cover').getBoundingClientRect(); return { head: $('sr-head').textContent, mid: mid && mid.textContent, col: first && Array.prototype.indexOf.call(box.children, first) % w.cols, clear: m && m.top >= a.bottom - 1 && m.bottom <= c.top + 1, nil: box.querySelectorAll('.nil').length, on: Array.prototype.indexOf.call(box.children, document.activeElement) + w.start }; });
    s = await see(); let g = await part(); check('channels by name, then by programme: from a new row, its heading between the two, everything whole' + t, /^Canais1$/.test(g.head) && /^Passando agora ou em seguida30$/.test(g.mid) && g.col === 0 && g.clear && g.nil === 4 && !s.cut.length && s.whole === '0,1,2,3' && s.wide, [g, s]);
    await key('ArrowRight'); check('the empty end of a row is no place for the cursor' + t, (await part()).on === 0); await key('ArrowDown'); await key('ArrowRight', 3); await key('ArrowUp'); check('up from under it: the last channel of the row' + t, (await part()).on === 0, await part());
    await key('ArrowDown', 4, 300); g = await part(); s = await see(); check('when that part is on top, the heading over the grid is its' + t, /^Passando agora ou em seguida30$/.test(g.head) && !s.cut.length && s.whole === '1,2,3,4' && s.seen, [g, s]);
    await p.evaluate(() => closeSearch());

    // ---- the search of each section: whole rows down to the last result, sliding, a bounded number of cards
    for (const scope of ['movies', 'series', 'live']) {
      await p.evaluate(k => { switchTab(k, true); openSearch(k); ui.search.query = k === 'live' ? 'a' : 'e'; renderSearch(); }, scope); await sleep(400); await p.evaluate(() => focusResults()); await sleep(200); await runs();
      const w = await p.evaluate(() => { const w = $('sr-grid').__win; return { rows: w.rows, cols: w.cols, total: w.list.length }; }), last = Math.ceil(w.total / w.cols) - 1, bad = [], end = scope === 'live' ? 56 : 42; let slid = 0;   // a channel keeps a line for a programme, empty here
      s = await see(); check(scope + ': ' + w.rows + ' rows of ' + w.cols + ', whole to the end of the screen, the arrow only below' + t, w.rows === (scope === 'live' ? 4 : 3) && w.cols === (scope === 'live' ? 5 : 7) && !s.cut.length && s.whole.split(',').length === Math.min(w.rows, last + 1) && s.left <= end && !s.up && s.down === last >= w.rows && s.wide, [w, s]);
      const head = await p.evaluate(() => $('sr-head').textContent);
      for (let i = 1; i <= Math.min(last, 7); i++) { await key('ArrowDown'); r = await runs(); if (r.length) { slid++; if (r.some(x => x.y <= 0 || x.ms !== 220)) bad.push(['slide', i, r[0]]); } await sleep(280); s = await see(); if (s.cut.length || !s.seen || s.page) bad.push([i, s.cut, s.seen, s.page]); }
      check(scope + ': going down, whole rows at every step, the page still, a slide each time a row comes in' + t, !bad.length && slid === Math.max(0, Math.min(last, 7) - w.rows + 1), [bad, slid]);
      await key('ArrowDown', last + 3, 12); await sleep(400); s = await see(); const most = await p.evaluate(() => $('sr-grid').children.length); g = await p.evaluate(() => { const w = $('sr-grid').__win; return { at: w.start + Array.prototype.indexOf.call($('sr-grid').children, document.activeElement), n: w.list.length }; });
      check(scope + ': down to the last result (' + w.total + '), never more than three screens of cards written' + t, Math.floor(g.at / w.cols) === last && !s.cut.length && s.seen && !s.down && s.left <= end && most <= (w.rows + 1) * 4 * w.cols, [g, s, most]);
      check(scope + ': its heading stays over it' + t, await p.evaluate(() => $('sr-head').textContent) === head && await p.evaluate(() => $('sr-head').getBoundingClientRect().top > 0));
      await p.evaluate(() => closeSearch());
    }
    await p.evaluate(() => { const v = getIndex(data.live.items).visible.find(x => /^Zzz/.test(x.name)); v.name = window.__name; v.norm = ''; ['movies', 'series'].forEach(k => { getIndex(data[k].items).visible.forEach(m => { if (m.__n) { m.name = m.__n; m.norm = ''; delete m.__n; } }); }); window.getEpg = window.__get; });
  }

  // ---- a list that arrives while the results are looked at: the cursor stays where it is, in view
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); data.series.loaded = false; openSearch('all'); }); await sleep(300); await p.evaluate(() => focusResults('live')); await key('ArrowRight', 5); await key('ArrowDown'); await key('ArrowRight', 6); await sleep(300);
  const was = await p.evaluate(() => { const el = document.activeElement; window.__el = el; data.series.loaded = true; renderSearch(); const r = el.getBoundingClientRect(); return { same: document.activeElement === window.__el, seen: r.left > 0 && r.right <= innerWidth && r.bottom < innerHeight, rows: ui.search.rows.length }; }); check('another list arriving leaves the cursor on its cover, in view', was.same && was.seen && was.rows === 3, was);
  await p.evaluate(() => closeSearch());
  check('no page error', !errs.length && !(await p.evaluate(() => ui.lastError)), [errs, await p.evaluate(() => ui.lastError || '')]);
  await b.close();
  if (errs.length) process.exit(1);
})();
