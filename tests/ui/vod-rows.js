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
      heroTitle: document.getElementById('hero-title').textContent, focus: (document.activeElement.querySelector('.title') || {}).textContent || '',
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

  await p.screenshot({ path: __dirname + '/out/vod-rows.jpg', type: 'jpeg', quality: 70 });
  if (errs.length) console.log('LASTERROR page errors: ' + errs.join(' | '));
  await b.close();
  process.exit(errs.length ? 1 : 0);
})();
