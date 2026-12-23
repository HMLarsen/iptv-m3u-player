// Films and Series: the banner of the selected title always on top and one whole row of titles under it
// (two at the reduced size), in "Início" and in every category, at the three interface sizes; and the lists
// built from what the user did (favourites, watched, "Continuar assistindo") follow every change at once.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const URL = 'http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (detail === undefined || ok ? '' : ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))));
  const key = async (k, n = 1, d = 110) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  await p.goto(URL);
  await p.waitForFunction(() => typeof data !== 'undefined' && data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(800);

  /* ---------- layout: banner + whole rows, at the three sizes ---------- */
  // what is on screen, in screen pixels: the banner, the rows box, every cover inside it and the two arrows
  const look = () => p.evaluate(() => {
    const rect = el => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    const vis = el => !!el && el.offsetParent !== null;
    const home = vodHomeActive(), box = document.getElementById(home ? 'rails' : 'vod-grid'), br = rect(box), hero = document.getElementById('hero');
    const posters = [...box.querySelectorAll('.poster')].map(rect).filter(r => r.b > br.t + 1 && r.t < br.b - 1 && r.l < innerWidth);
    const rowTops = [...new Set(posters.map(r => Math.round(r.t)))];
    const marks = ['vg-up', 'vg-down'].map(id => document.getElementById(id)).filter(m => !m.classList.contains('hidden')).map(rect);
    const head = home ? { t: br.t, b: br.t + 46 * uiScale() } : rect(document.getElementById('vod-title'));   // the heading line of the first row in view
    const cover = box.querySelector('.poster .cover'), cr = cover ? rect(cover) : { w: 1, h: 1 };
    return { home, hero: vis(hero) ? rect(hero) : null, box: br, rows: rowTops.length, cut: posters.filter(r => r.t < br.t - 1 || r.b > br.b + 1).length, n: posters.length,
      colBottom: rect(box.parentNode).b, marks, head, title: home ? '' : document.getElementById('vod-title').textContent, ratio: cr.h / cr.w,
      heroTitle: document.getElementById('hero-title').textContent, focus: (document.activeElement.querySelector('.nm') || {}).textContent || '',
      marksOverCovers: marks.filter(m => posters.some(r => m.l < r.r && m.r > r.l && m.t < r.b && m.b > r.t)).length, marksOnHead: marks.every(m => m.t >= head.t - 4 && m.b <= head.b + 6) };
  });
  for (const sc of [0, 1, 2]) {
    const want = sc === 1 ? 2 : 1, tag = ' (size ' + sc + ')';
    for (const kind of ['movies', 'series']) {
      await p.evaluate(([sc, kind]) => { settings.uiScale = sc; applyUiScale(); ui.vodState[kind].cat = CAT_HOME; ui.vodState[kind].query = ''; switchTab(kind, true); }, [sc, kind]); await sleep(600);
      const h = await look();
      check(kind + ' home: banner on top, ' + want + ' whole row(s) under it' + tag, !!h.hero && h.rows === want && h.cut === 0 && h.hero.b <= h.box.t + 1 && h.box.b <= h.colBottom + 1 && h.box.b <= 1080 && h.heroTitle === h.focus && h.heroTitle !== '', h);
      check(kind + ' home: the banner takes its share and the covers stay close to 2:3' + tag, h.hero.h > 250 && h.hero.h > (sc === 1 ? 0.45 : 0.7) * h.box.h && h.ratio > 1.4 && h.ratio < 1.6, { hero: h.hero.h, box: h.box.h, ratio: h.ratio });
      check(kind + ' home: arrows on the heading line, never over the covers' + tag, h.marks.length === 1 && h.marksOverCovers === 0 && h.marksOnHead, h.marks);
      // down: the next row takes the place, still whole; the banner follows the selected title
      await key('ArrowDown', want); const h2 = await look();
      check(kind + ' home: Down moves one whole row, the banner follows' + tag, h2.rows === want && h2.cut === 0 && h2.heroTitle === h2.focus && Math.abs(h2.box.t - h.box.t) < 1 && h2.marks.length >= 1 && h2.marksOverCovers === 0 && h2.marksOnHead, h2);
      await p.evaluate(kind => { const last = ui.rails.length - 1; for (let i = 0; i < 40 && +zoneName(zoneOf(document.activeElement)).slice(5) < last; i++) document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 40, which: 40, bubbles: true })); }, kind); await sleep(300);
      const h3 = await look();
      check(kind + ' home: the last row ends whole, only the up arrow left' + tag, h3.rows === want && h3.cut === 0 && h3.marks.length === 1 && h3.heroTitle === h3.focus, h3);
      // a category page: the same banner, a heading, the same number of whole rows
      await p.evaluate(kind => { ui.vodState[kind].cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); }, kind); await sleep(400);
      const g = await look();
      check(kind + ' category: banner on top, heading, ' + want + ' whole row(s)' + tag, !!g.hero && g.rows === want && g.cut === 0 && Math.abs(g.hero.h - h.hero.h) < 1 && Math.abs(g.hero.t - h.hero.t) < 1 && g.box.b <= 1080 && g.box.b <= g.colBottom + 1 &&
        g.title === (kind === 'movies' ? 'Todos os filmes' : 'Todas as séries') && g.heroTitle === g.focus && g.ratio > 1.3 && g.ratio < 1.65, g);
      check(kind + ' category: same place and close to the same size as the rows of "Início"' + tag, Math.abs(g.head.t - h.head.t) < 6 && Math.abs(g.box.b - h.box.b) < 16, { grid: g.box, rails: h.box, gh: g.head, hh: h.head });
      await key('ArrowRight', 2); await key('ArrowDown', 2); const g2 = await look();
      check(kind + ' category: moving keeps whole rows and fills the banner with the selected title' + tag, g2.rows === want && g2.cut === 0 && g2.heroTitle === g2.focus && g2.focus !== g.focus && g2.marksOverCovers === 0 && g2.marksOnHead && g2.marks.length === 2, g2);
    }
    // nothing in a category: no banner, the message in its place
    const empty = await p.evaluate(() => { favs.movie = {}; switchTab('movies', true); ui.vodState.movies.cat = CAT_FAV; renderCats('vod'); renderVod(false);
      return { hero: document.getElementById('hero').offsetParent !== null, title: document.getElementById('vod-title').offsetParent !== null, msg: document.getElementById('vod-empty').textContent, top: document.getElementById('vod-empty').getBoundingClientRect().top, marks: document.querySelectorAll('#vg-up:not(.hidden), #vg-down:not(.hidden)').length }; });
    check('empty category: no banner, no arrows, the message under the search field' + tag, !empty.hero && !empty.title && /Nenhum favorito/.test(empty.msg) && empty.top < 260 && empty.marks === 0, empty);
  }
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); });

  /* ---------- the lists follow what the user does ---------- */
  const state = () => p.evaluate(() => ({ cat: ui.vodState[ui.vod.kind].cat, list: vodHomeActive() ? null : ui.vod.list.map(i => i.key), rails: ui.rails.map(r => r.cat),
    count: (([...document.querySelectorAll('#vod-cats .cat')].filter(c => c.getAttribute('data-cat') === CAT_FAV)[0] || {}).querySelector('.c-count') || {}).textContent,
    focus: document.activeElement.getAttribute('data-key') || document.activeElement.id || document.activeElement.className, zone: zoneOf(document.activeElement) ? zoneName(zoneOf(document.activeElement)) : '',
    dom: [...document.querySelectorAll(vodHomeActive() ? '#rails .rail:first-child .poster' : '#vod-grid .poster')].map(e => e.getAttribute('data-key')) }));
  const keys = await p.evaluate(() => { favs.movie = {}; resume.movie = {}; watched = {}; const v = getIndex(data.movies.items).visible.filter(i => !i.variants); return v.slice(20, 26).map(i => i.key); });

  // 1. the reported case: favourites page open, a title favourited from the search → it is there when the search closes
  await p.evaluate(k => { favs.movie[k] = 1; ui.vodState.movies.cat = CAT_FAV; switchTab('movies', true); }, keys[0]); await sleep(400);
  await p.evaluate(k => { openSearch('movies'); ui.vod.kind = 'movies'; openDetail(vodByKey(k)); }, keys[1]); await sleep(500);
  await p.evaluate(() => document.getElementById('detail-fav').focus()); await key('Enter'); await sleep(200);
  await key('Escape'); await sleep(300); await key('Escape', 2); await sleep(400);
  let s = await state();
  check('favourite added from the search: in the favourites page when the search closes', s.cat && s.list && s.list.includes(keys[1]) && s.list.includes(keys[0]) && s.dom.includes(keys[1]) && s.count === '2', s);

  // 2. favourite added on a title page opened from another category: the favourites row of "Início" shows it, the selection stays
  await p.evaluate(() => { ui.vodState.movies.cat = CAT_HOME; renderCats('vod'); renderVod(false); focusVodContent(); }); await sleep(300);
  await key('ArrowDown'); await key('ArrowRight', 3); const before = await state();
  await key('Enter'); await sleep(500); await p.evaluate(() => document.getElementById('detail-fav').focus()); await key('Enter'); await sleep(150); await key('Escape'); await sleep(500);
  s = await state();
  check('favourite added on a title page: the "Meus favoritos" row has it, the selection is back on the same title', s.dom.includes(before.focus) && s.dom.length === 3 && s.focus === before.focus && s.zone === before.zone && s.count === '3', { before, s });

  // 3. hold OK on a cover in "Início": the row is rebuilt under the remote without losing the place
  await key('ArrowRight'); const at = await state();
  await p.evaluate(() => toggleFav(vodByKey(document.activeElement.getAttribute('data-key')))); await sleep(300);
  s = await state();
  check('favourite by holding OK in "Início": row updated, selection kept', s.dom.includes(at.focus) && s.dom.length === 4 && s.focus === at.focus && s.zone === at.zone, { at, s });

  // 4. removing favourites on the favourites page: the title leaves at once, the neighbour is selected; the last one empties the page
  await p.evaluate(() => { ui.vodState.movies.cat = CAT_FAV; renderCats('vod'); renderVod(false); focusVodContent(); }); await sleep(300);
  await key('ArrowRight'); const sel = await state();
  await p.evaluate(() => toggleFav(vodByKey(document.activeElement.getAttribute('data-key')), true)); await sleep(300);
  s = await state();
  check('favourite removed on the favourites page: gone at once, the next title selected', !s.list.includes(sel.focus) && s.list.length === 3 && s.focus === sel.list[2] && s.zone === 'vod-grid' && !s.dom.includes(sel.focus), { sel, s });
  await p.evaluate(() => { for (let i = 0; i < 3; i++) toggleFav(vodByKey(document.activeElement.getAttribute('data-key')), true); }); await sleep(300);
  s = await state();
  check('last favourite removed: empty page, selection on the categories', s.list.length === 0 && s.zone === 'vod-cats' && s.count === '0' && await p.evaluate(() => /Nenhum favorito/.test(document.getElementById('vod-empty').textContent) && document.getElementById('hero').offsetParent === null), s);

  // 5. "Vistos" filter on, a film marked as watched on its page: it leaves the list when the page closes
  await p.evaluate(() => { ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); cycleFilter('unseen'); focusVodContent(); }); await sleep(300);
  await key('ArrowRight', 2); const un = await state();
  await key('Enter'); await sleep(500); await p.evaluate(() => setWatched(ui.detail.item, true)); await key('Escape'); await sleep(400);
  s = await state();
  check('film marked as watched with "Sem vistos" on: gone when its page closes, the next title selected', !s.list.includes(un.focus) && s.focus === un.list[un.list.indexOf(un.focus) + 1] && s.zone === 'vod-grid', { un: un.focus, s: s.focus });
  await p.evaluate(() => { cycleFilter('clear'); });

  // 6. a film stopped half-way: "Continuar assistindo" is there when the title page closes, without visiting another section
  await p.evaluate(() => { ui.vodState.movies.cat = CAT_HOME; renderCats('vod'); renderVod(false); focusVodContent(); }); await sleep(300);
  const hadCont = (await state()).rails.includes(await p.evaluate(() => CAT_CONT));
  await key('Enter'); await sleep(500);
  const film = await p.evaluate(() => { const it = ui.detail.item; player.item = it; player.dur = 6000000; player.pos = 1800000; player.started = true; saveResume(); player.item = null; player.started = false; return it.key; });
  await key('Escape'); await sleep(400);
  s = await state();
  check('film stopped half-way: "Continuar assistindo" is the first row when its page closes', !hadCont && s.rails[0] === await p.evaluate(() => CAT_CONT) && s.dom[0] === film && s.zone.indexOf('rail-') === 0, { hadCont, s });

  // 7. channels: on the favourites list, a favourite marked during full-screen video is in the list on the way out
  const live = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms));
    switchTab('live', true); ui.live.cat = CAT_FAV; ui.live.query = ''; renderCats('live'); renderLiveList(false); focusZone('live-chans');
    const other = getIndex(data.live.items).visible.filter(i => !favs.live[i.key])[0], n0 = ui.live.list.length;
    playItem(other, { full: true, list: [other] }); await wait(900); toggleFav(other); const during = ui.live.list.length; exitFullscreen(); await wait(400);
    const out = { n0, during, after: ui.live.list.length, inList: ui.live.list.indexOf(other) !== -1, row: !!findRow(document.getElementById('live-chans'), other.key), focus: document.activeElement.getAttribute('data-key') === other.key };
    stopVideo(); toggleFav(other, true); await wait(300); out.removed = ui.live.list.length === n0 && !findRow(document.getElementById('live-chans'), other.key) && zoneName(zoneOf(document.activeElement)) === 'live-chans';
    return out; });
  check('channel favourited in full screen: in the favourites list on the way out, and gone again when removed', live.during === live.n0 && live.after === live.n0 + 1 && live.inList && live.row && live.focus && live.removed, live);

  /* ---------- nothing blinks: only what enters or leaves is touched ---------- */
  // every element of the screen is marked; whatever is written again loses its mark. `gone` / `born` count the covers and
  // category rows removed and created, `heroImg` how often the banner's picture was asked for again.
  const watchDom = fn => p.evaluate(async src => { const wait = ms => new Promise(r => setTimeout(r, ms));
    const all = () => [...document.querySelectorAll('#rails .poster, #vod-grid .poster, #vod-cats .cat, #live-chans .chan, #live-cats .cat')], key = e => e.getAttribute('data-key') || e.getAttribute('data-cat') || 'more';
    const before = all(), imgs = before.map(e => e.querySelector('img')), hero = document.getElementById('hero-img'), hsrc = [], mo = new MutationObserver(m => m.forEach(x => hsrc.push(x.attributeName))); mo.observe(hero, { attributes: true });
    before.forEach(e => { e.__mark = 1; }); let focusEvents = 0; const onF = () => { focusEvents++; }; document.addEventListener('focusin', onF);
    await (0, eval)('(' + src + ')')(wait); await wait(60);
    mo.disconnect(); document.removeEventListener('focusin', onF); const after = all(), set = new Set(after);
    return { gone: before.filter(e => !set.has(e)).map(key), born: after.filter(e => !e.__mark).map(key), imgsKept: before.every((e, i) => !set.has(e) || e.querySelector('img') === imgs[i] || !!e.querySelector('.noimg')), heroImg: hsrc.length, focusEvents, focus: document.activeElement.getAttribute('data-key') }; }, fn.toString());
  await p.evaluate(ks => { stopVideo(); favs.movie = {}; resume.movie = {}; watched = {}; ks.slice(0, 3).forEach(k => { favs.movie[k] = 1; }); switchTab('movies', true); ui.vodState.movies.cat = CAT_HOME; renderCats('vod'); renderVod(false); focusVodContent(); }, keys); await sleep(500);
  await key('ArrowDown'); await key('ArrowRight', 2); await sleep(700);
  const sees = () => p.evaluate(() => { const r = document.activeElement.getBoundingClientRect(), b = document.getElementById(vodHomeActive() ? 'rails' : 'vod-grid').getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && r.left >= b.left - 1 && r.right <= innerWidth + 1; });
  let d = await watchDom(async () => { toggleFav(vodByKey(document.activeElement.getAttribute('data-key'))); });
  check('no blink: a favourite in "Início" adds one cover to its row and touches nothing else', d.gone.length === 0 && d.born.length === 1 && d.born[0] === d.focus && d.imgsKept && d.heroImg === 0 && d.focusEvents === 0 && await sees(), d);
  d = await watchDom(async () => { toggleFav(vodByKey(document.activeElement.getAttribute('data-key')), true); });
  check('no blink: taking it back removes that one cover', d.gone.length === 1 && d.gone[0] === d.focus && d.born.length === 0 && d.imgsKept && d.heroImg === 0 && d.focusEvents === 0 && await sees(), d);
  // the whole row leaves and comes back: the other rows and the one under the remote stay
  const place = () => p.evaluate(() => ({ zone: zoneName(zoneOf(document.activeElement)), cat: ui.rails[+zoneName(zoneOf(document.activeElement)).slice(5)].cat, up: zoneOf(document.activeElement).getAttribute('data-up'), hero: document.getElementById('hero-title').textContent, name: document.activeElement.querySelector('.nm').textContent,
    order: [...document.querySelectorAll('#rails .strip')].every((s, i) => s.getAttribute('data-zone') === 'rail-' + i && s.getAttribute('data-down') === 'rail-' + (i + 1)), heads: [...document.querySelectorAll('#rails h3')].map((h, i) => h.firstChild.textContent === ui.rails[i].title).every(Boolean) }));
  const pl0 = await place();
  d = await watchDom(async () => { Object.keys(favs.movie).forEach(k => toggleFav(vodByKey(k), true)); });
  const pl1 = await place(), seen1 = await sees();
  check('no blink: the last favourite takes its row away, the row under the remote stays in view', d.gone.length === 3 && d.born.length === 0 && d.imgsKept && d.heroImg === 0 && pl0.zone === 'rail-1' && pl1.zone === 'rail-0' && pl1.up === 'vod-search' && pl1.cat === pl0.cat && pl1.order && pl1.heads && seen1, { d, pl0, pl1, seen1 });
  d = await watchDom(async () => { toggleFav(vodByKey(document.activeElement.getAttribute('data-key'))); });
  const pl2 = await place();
  check('no blink: the first favourite brings the row back above, the row under the remote stays in view', d.gone.length === 0 && d.born.length === 1 && d.imgsKept && d.heroImg === 0 && d.focusEvents === 0 && pl2.zone === 'rail-1' && pl2.cat === pl0.cat && pl2.order && pl2.heads && await sees(), { d, pl2 });
  await key('ArrowUp'); const pl3 = await place(); await key('ArrowDown'); const pl4 = await place();
  check('Up and Down still go row by row afterwards', pl3.zone === 'rail-0' && pl3.name === pl3.hero && pl4.zone === 'rail-1' && pl4.name === pl4.hero && await sees(), { pl3, pl4 });
  // a title page opened and closed: nothing changed, nothing is written; a film half watched only gains its bar and its row
  d = await watchDom(async wait => { openDetail(vodByKey(document.activeElement.getAttribute('data-key'))); await wait(500); closeDetail(); });
  check('no blink: a title page opened and closed leaves the lists alone', d.gone.length === 0 && d.born.length === 0 && d.imgsKept && d.heroImg === 0, d);
  d = await watchDom(async wait => { openDetail(vodByKey(document.activeElement.getAttribute('data-key'))); await wait(500); const it = ui.detail.item; player.item = it; player.dur = 6000000; player.pos = 1800000; player.started = true; saveResume(); player.item = null; player.started = false; closeDetail(); });
  check('no blink: a film half watched adds its row and the category, and a bar on the cover already there', d.gone.length === 0 && d.born.length === 2 && d.imgsKept && d.heroImg === 0 && await sees() && await p.evaluate(() => document.activeElement.querySelector('.resume i').style.width === '30%'), d);
  // a category page: closing a title page and marking a favourite rewrite nothing; the favourites page loses one cover
  await p.evaluate(() => { ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); }); await key('ArrowDown', 6); await key('ArrowRight', 1); await sleep(600);
  d = await watchDom(async wait => { toggleFav(vodByKey(document.activeElement.getAttribute('data-key'))); await wait(50); openDetail(vodByKey(document.activeElement.getAttribute('data-key'))); await wait(500); closeDetail(); });
  check('no blink: favourite and title page in a category leave the covers alone', d.gone.length === 0 && d.born.length === 0 && d.imgsKept && d.heroImg === 0 && await sees(), d);
  const big = await p.evaluate(() => { const v = getIndex(data.movies.items).visible; favs.movie = {}; v.slice(0, 60).forEach(i => { favs.movie[i.key] = 1; }); ui.vodState.movies.cat = CAT_FAV; renderCats('vod'); renderVod(false); focusVodContent(); return v.length; });
  await key('ArrowDown', 5); await key('ArrowRight', 2); await sleep(600); const g0 = await p.evaluate(() => ({ list: ui.vod.list.map(i => i.key), focus: document.activeElement.getAttribute('data-key'), top: document.getElementById('vod-grid').__win.top }));
  d = await watchDom(async () => { toggleFav(vodByKey(document.activeElement.getAttribute('data-key')), true); });
  const g1 = await p.evaluate(() => { const w = document.getElementById('vod-grid').__win; return { focus: document.activeElement.getAttribute('data-key'), top: w.top, dom: [...document.querySelectorAll('#vod-grid .poster')].map(e => e.getAttribute('data-key')).join() === ui.vod.list.slice(w.start, w.end).map(i => i.key).join() }; });
  check('no blink: on a long favourites page only the removed cover goes, the next one is selected in its place', big > 60 && d.gone.length === 1 && d.gone[0] === g0.focus && d.born.length <= 1 && d.imgsKept && g1.focus === g0.list[g0.list.indexOf(g0.focus) + 1] && g1.top === g0.top && g1.dom && await sees(), { d, g0: g0.focus, g1 });
  // the same for films and series, in "Início" and in a category, at the three sizes
  for (const sc of [0, 1, 2]) for (const kind of ['movies', 'series']) for (const home of [true, false]) {
    await p.evaluate(([sc, kind, home]) => { settings.uiScale = sc; applyUiScale(); const lib = kind === 'movies' ? 'movie' : 'series'; favs[lib] = {}; resume.movie = {}; resume.series = {}; getIndex(data[kind].items).visible.slice(0, 3).forEach(i => { favs[lib][i.key] = 1; }); ui.vodState[kind].cat = home ? CAT_HOME : CAT_ALL; switchTab(kind, true); }, [sc, kind, home]); await sleep(500);
    await key('ArrowDown'); await key('ArrowRight', 4); await sleep(500);
    const add = await watchDom(async () => { toggleFav(vodByKey(document.activeElement.getAttribute('data-key')), true); }), off = await watchDom(async () => { toggleFav(vodByKey(document.activeElement.getAttribute('data-key')), true); });
    const n = home ? 1 : 0, gap = await p.evaluate(() => (document.getElementById('hero-plot').getBoundingClientRect().top - document.getElementById('hero-meta').getBoundingClientRect().bottom) / uiScale());
    check('no blink: ' + kind + (home ? ' home' : ' category') + ', favourite on and off (size ' + sc + ')', add.gone.length === 0 && add.born.length === n && off.gone.length === n && off.born.length === 0 && add.imgsKept && off.imgsKept && add.heroImg + off.heroImg === 0 && add.focus === off.focus && await sees(), { add, off });
    check('synopsis: clear of the line of chips (' + kind + (home ? ' home' : ' category') + ', size ' + sc + ')', gap >= 20 && gap <= 32, gap);
  }
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); favs.series = {}; switchTab('movies', true); }); await sleep(400);
  // fuzz: any run of additions and removals ends exactly as a page drawn from nothing
  const fuzz = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), v = getIndex(data.movies.items).visible; let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; }; const bad = [];
    const snap = () => vodHomeActive() ? [...document.querySelectorAll('#rails .rail')].slice(0, 3).map(r => r.querySelector('h3').textContent + '|' + [...r.querySelectorAll('.poster')].slice(0, 14).map(e => (e.getAttribute('data-key') || e.textContent) + (e.querySelector('.star') ? '*' : '') + (e.querySelector('.resume') ? '~' : '')).join()).join('\n')
      : [...document.querySelectorAll('#vod-grid .poster')].slice(0, 10).map(e => e.getAttribute('data-key') + (e.querySelector('.star') ? '*' : '')).join();
    const cats = () => [...document.querySelectorAll('#vod-cats .cat')].map(c => c.getAttribute('data-cat') + c.lastElementChild.textContent + c.classList.contains('active')).join();
    for (const cat of [CAT_HOME, CAT_FAV, CAT_CONT]) {
      favs.movie = {}; resume.movie = {}; ui.vodState.movies.cat = cat; renderCats('vod'); renderVod(false); focusZone('vod-cats');
      for (let n = 0; n < 60; n++) {
        const it = v[rnd(25)];
        if (rnd(3)) { if (favs.movie[it.key]) delete favs.movie[it.key]; else favs.movie[it.key] = 1; refreshFavMarks(it); }
        else { if (resume.movie[it.key] && rnd(2)) delete resume.movie[it.key]; else resume.movie[it.key] = { pos: 10 + rnd(80), dur: 100, t: 1000 + n }; listsChanged('movies'); }
        const a = snap(), ca = cats(); renderCats('vod'); renderVod(false); const b = snap(), cb = cats();
        if (a !== b || ca !== cb) { bad.push(cat + ' step ' + n + '\n' + a + '\n--\n' + b + '\n' + ca + '\n' + cb); break; }
      }
      await wait(20);
    }
    favs.movie = {}; resume.movie = {}; ui.vodState.movies.cat = CAT_HOME; renderCats('vod'); renderVod(false); return bad; });
  check('any run of changes ends like a page drawn from nothing', fuzz.length === 0, fuzz.join('\n').slice(0, 1500));
  // channels: a favourite leaves the favourites list; the hourly list with one channel gone, one new and one renamed
  const chan = await p.evaluate(() => { switchTab('live', true); ui.live.cat = CAT_FAV; ui.live.query = ''; getIndex(data.live.items).visible.slice(0, 30).forEach(i => { favs.live[i.key] = 1; }); renderCats('live'); renderLiveList(false); focusZone('live-chans'); return ui.live.list.map(i => i.key); });
  await key('ArrowDown', 3); d = await watchDom(async () => { toggleFav(liveByKey(document.activeElement.getAttribute('data-key')), true); });
  check('no blink: a channel taken off the favourites is the only row that goes', d.gone.length === 1 && d.gone[0] === chan[3] && d.born.length <= 1 && d.imgsKept && d.focus === chan[4], d);
  await p.evaluate(() => { stopVideo(); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }); await key('ArrowDown', 4); await sleep(300);
  d = await watchDom(async () => { stopVideo(); const vis = getIndex(data.live.items).visible, out = vis[2].key, ren = vis[6].key; window.__swap = { out, ren };
    const items = (data.live.raw || data.live.items).filter(i => i.key !== out).map(i => Object.assign({}, i, i.key === ren ? { logo: '/img/other.svg' } : {})); queueLiveSwap(items); });
  const sw = await p.evaluate(() => ({ s: window.__swap, dom: [...document.querySelectorAll('#live-chans .chan')].map(e => e.getAttribute('data-key')).join() === ui.live.list.slice(document.getElementById('live-chans').__win.start, document.getElementById('live-chans').__win.end).map(i => i.key).join(), fresh: ui.focusedLive === liveByKey(document.activeElement.getAttribute('data-key')) }));
  check('no blink: the hourly channel list touches only the channels that differ', d.gone.includes(sw.s.out) && d.gone.length <= 2 && d.born.length <= 2 && d.imgsKept && sw.dom && sw.fresh, { d, sw });

  // search: letter by letter, the cards that are still results stay; every query ends like one searched from nothing
  const typed = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), out = { bad: [], kept: 0, imgs: true };
    const snap = () => [...document.querySelectorAll('#sres .srow')].map(s => s.querySelector('h3').textContent + '|' + ['data-zone', 'data-up', 'data-down', 'data-left', 'data-cols', 'data-dir'].map(a => s.lastElementChild.getAttribute(a)).join() + '|' + [...s.lastElementChild.children].map(e => e.getAttribute('data-key') + ':' + e.textContent).join()).join('\n');
    for (const scope of ['all', 'live', 'movies']) { openSearch(scope); await wait(200);
      for (const k of ['a', 'm', 'o', 'r', 'del', 'del', 'clear', 't', 'n', 't', 'clear', 'z', 'z', 'z', 'clear', 's', 'e', 's']) {
        const cards = [...document.querySelectorAll('#sres .poster')]; cards.forEach(c => { c.__was = c.getAttribute('data-key'); c.__img = c.querySelector('img'); });
        searchKey(k); clearTimeout(timers.search); renderSearch();
        const now = [...document.querySelectorAll('#sres .poster')]; out.kept += now.filter(c => c.__was).length; if (now.some(c => c.__was && (c.__was !== c.getAttribute('data-key') || (c.querySelector('img') && c.querySelector('img') !== c.__img)))) out.imgs = false;
        const a = snap(), again = new Set(cards.map(c => c.__was)); if (now.some(c => !c.__was && again.has(c.getAttribute('data-key')) && !c.querySelector('.prog') && scope !== 'live' && c.getAttribute('data-kind') !== 'live')) out.bad.push('written again: ' + scope + ' ' + k);
        setHtml(document.getElementById('sres'), ''); renderSearch(); const b = snap(); if (a !== b) { out.bad.push(scope + ' ' + ui.search.query + '\n' + a.slice(0, 400) + '\n--\n' + b.slice(0, 400)); break; } }
      closeSearch(); }
    return out; });
  check('no blink: search results that stay keep their cards while typing', typed.bad.length === 0 && typed.kept > 30 && typed.imgs, typed);
  // an episode marked by holding OK: one row written, the list does not move
  const eps = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); settings.uiScale = 0; applyUiScale(); switchTab('series', true); await wait(300); openDetail(getIndex(data.series.items).visible.filter(i => !i.variants)[3]); for (let i = 0; i < 60 && !(ui.detail.seasons && document.querySelector('#detail-episodes .ep')); i++) await wait(150);
    const d = ui.detail, one = d.seasons[d.season]; d.seasons[d.season] = one.concat(one, one).map((e, i) => Object.assign({}, e, { id: 'x' + i, num: i + 1 })); renderEpisodes(); await wait(50);
    const box = document.getElementById('detail-episodes'); [0, 14, 8].forEach(i => box.children[i].focus()); await wait(100);
    const rows = [...box.children], top = box.scrollTop, first = box.__first; longPress(document.activeElement); await wait(100);
    const out = { n: rows.length, changed: rows.map((e, i) => box.children[i] === e ? -1 : i).filter(i => i >= 0), top, same: box.scrollTop === top && box.__first === first, focus: document.activeElement.getAttribute('data-ep'), seen: box.children[8].classList.contains('seen') };
    longPress(document.activeElement); out.back = !box.children[8].classList.contains('seen') && document.activeElement === box.children[8]; closeDetail(); return out; });
  check('no blink: an episode marked by hand rewrites its own row only, the list stays in place', eps.n >= 20 && eps.changed.join() === '8' && eps.top > 0 && eps.same && eps.focus === '8' && eps.seen && eps.back, eps);

  /* ---------- covers without a name, synopsis to the end ---------- */
  for (const sc of [0, 1, 2]) {
    const out = await p.evaluate(async sc => { const wait = ms => new Promise(r => setTimeout(r, ms)); settings.uiScale = sc; applyUiScale(); switchTab('movies', true); ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); await wait(700);
      const cards = [...document.querySelectorAll('#vod-grid .poster')], c0 = cards[0], res = { titles: document.querySelectorAll('#vod-grid .title, #rails .title').length, shown: getComputedStyle(c0.querySelector('.nm')).display, fill: c0.querySelector('.cover').offsetHeight / c0.offsetHeight };
      const c1 = cards.filter(c => c.querySelector('img'))[1]; dropPicture(c1.querySelector('img')); const nm = c1.querySelector('.nm').getBoundingClientRect(), cv = c1.querySelector('.cover').getBoundingClientRect(); res.missing = nm.height > 10 && nm.top > cv.top + cv.height * .55 && nm.bottom < cv.bottom - 4 && nm.left >= cv.left;
      // the mark and the name keep their places whatever the name: a clear space between them, room for three lines
      const label = c1.querySelector('.nm'), old = label.textContent, face = c1.querySelector('.cover'), tops = ['1917', 'Curso de violão', 'Um nome de curso bem comprido, com professor, módulo e material extra, que passa de três linhas'].map(t => { label.textContent = t; const r = label.getBoundingClientRect(); return { top: (r.top - cv.top) / cv.height, bottom: (r.bottom - cv.top) / cv.height }; }); label.textContent = old;
      const mark = getComputedStyle(face).backgroundPosition.split(',').map(x => parseFloat(x.trim().split(' ')[1])), foot = mark[1] / 100 * (1 - 0.17) + 0.17;   // the board is 17% tall: where it ends
      res.slot = tops.every(t => Math.abs(t.top - tops[0].top) < 0.005) && tops[0].top - foot > 0.05 && tops[0].top - foot < 0.1 && tops[2].bottom < 0.93; res.slotAt = { tops, foot };
      const it = ui.vod.list[0], word = 'palavra comum ', plot = document.getElementById('hero-plot'), box = plot.parentNode, hero = document.getElementById('hero').getBoundingClientRect(); res.plots = [];
      for (const [title, n] of [['Curto', 80], ['Curto', 560], ['Um título de filme comprido que passa para a segunda linha do destaque, sem dúvida nenhuma', 540], ['Curto', 1500]]) {
        document.getElementById('hero-title').textContent = title; fillHero(it, { plot: word.repeat(200).slice(0, n - 1) + '.' }); const r = plot.getBoundingClientRect(), lh = parseFloat(getComputedStyle(plot).lineHeight);
        res.plots.push({ n, cut: plot.scrollHeight > plot.clientHeight + 1, inside: r.bottom <= hero.bottom - 10 && plot.offsetHeight <= box.clientHeight, whole: plot.offsetHeight % lh === 0, left: box.clientHeight - plot.offsetHeight, lh, long: plot.classList.contains('long') }); }
      return res; }, sc);
    const [short, mid, two, huge] = out.plots, tag = ' (size ' + sc + ')';
    check('covers: no name under them, the cover takes the row; one with no picture says its name' + tag, out.titles === 0 && out.shown === 'none' && out.fill > 0.99 && out.missing && out.slot, out);
    check('synopsis: goes to its end, under a title of one or two lines; only one longer than the banner is cut, on a whole last line' + tag,
      !short.cut && !short.long && !mid.cut && !two.cut && huge.cut && huge.long && huge.left < huge.lh && out.plots.every(x => x.inside && x.whole), out.plots);
  }
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); });

  await p.screenshot({ path: __dirname + '/out/vod-rows.jpg', type: 'jpeg', quality: 70 });
  if (errs.length) console.log('LASTERROR page errors: ' + errs.join(' | '));
  await b.close();
  process.exit(errs.length ? 1 : 0);
})();
