// Lists that follow the user: a title taken out of "Continuar" by hand, and the row "Episódios novos das suas séries".
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (ok || detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  const asked = []; p.on('request', r => { const m = /action=get_series_info.*series_id=(\d+)/.exec(r.url()); if (m) asked.push(m[1]); });
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  const key = async (k, n = 1) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(80); } };
  const hold = async () => { await p.keyboard.down('Enter'); await sleep(800); await p.keyboard.up('Enter'); await sleep(200); };
  const q = () => p.evaluate(() => ({ open: !!ui.confirm, three: $('confirm').classList.contains('three'), all: ['confirm-no', 'confirm-yes', 'confirm-last'].map(i => $(i).textContent), sel: [...document.querySelectorAll('.confirm-btns .sel')].map(e => e.id).join() }));
  const names = (kind, cat) => p.evaluate(([k, c]) => filterItems(data[k].items, window.eval(c), '', k).map(i => i.key), [kind, cat]);

  // ---- "Continuar"
  for (const [kind, map] of [['movies', 'movie'], ['series', 'series']]) {
    await p.evaluate(([kind, map]) => { const v = getIndex(data[kind].items).visible, now = Date.now(); resume[map] = {}; favs[map] = {}; later[map] = {}; [2, 5, 8].forEach((n, i) => { resume[map][v[n].key] = map === 'movie' ? { pos: 1800000, dur: 7200000, t: now - i } : { ep: 'x' + i, season: '1', num: 1, pos: 600000, dur: 2400000, t: now - i, p: { ['x' + i]: [600, 2400] } }; }); switchTab(kind, true); ui.vodState[kind].cat = CAT_HOME; renderCats('vod'); renderVod(true); focusVodContent(); }, [kind, map]); await sleep(400);
    const list = await names(kind, 'CAT_CONT'); check(kind + ': three titles started', list.length === 3, list);
    await hold(); let s = await q(); check(kind + ': holding OK there offers to take it out, on the right and selected', s.open && s.three && /Tirar de Continuar/.test(s.all[2]) && /Assistir depois/.test(s.all[0]) && s.sel === 'confirm-last', s);
    const fit = await p.evaluate(() => { const bad = []; for (const z of [0, 1, 2]) { settings.uiScale = z; applyUiScale(); const c = document.querySelector('.confirm-card').getBoundingClientRect(); ['confirm-no', 'confirm-yes', 'confirm-last'].forEach(i => { const e = $(i), r = e.getBoundingClientRect(); if (r.left < c.left || r.right > c.right || r.height > 90 * uiScale() || e.scrollWidth > e.clientWidth + 1) bad.push(z + i); }); } settings.uiScale = 0; applyUiScale(); return bad; }); check(kind + ': the three answers fit at the three sizes', !fit.length, fit);
    await key('Escape'); check(kind + ': Back does nothing', !(await q()).open && (await names(kind, 'CAT_CONT')).length === 3);
    await hold(); await key('ArrowLeft'); s = await q(); check(kind + ': Left goes to the favourites', s.sel === 'confirm-yes', s); await key('ArrowLeft', 3); s = await q(); check(kind + ': and to "Assistir depois", no further', s.sel === 'confirm-no', s); await key('Escape');
    await p.evaluate(() => { window.__c = [...document.querySelectorAll('#rails .poster')]; window.__f = document.activeElement; }); await hold(); await key('Enter'); await sleep(300);
    const r = await p.evaluate(([map, k]) => ({ gone: !window.__f.isConnected, stay: window.__c.filter(e => e !== window.__f && !e.isConnected).length, focus: document.activeElement.getAttribute('data-key'), kept: !!resume[map][k] && resume[map][k].pos > 0, saved: !!JSON.parse(localStorage.getItem(LS_RESUME))[map][k].h, count: buildCats(data[map === 'movie' ? 'movies' : 'series'].items, map === 'movie' ? 'movies' : 'series').find(c => c.name === CAT_CONT).count }), [map, list[0]]);
    check(kind + ': OK takes it out: only its cover goes, the focus on the next one, the stopping point kept', r.gone && !r.stay && r.focus === list[1] && r.kept && r.saved && r.count === 2, r);
    await p.evaluate(([map, k]) => { const it = getIndex(data[map === 'movie' ? 'movies' : 'series'].items).byKey[k]; openDetail(it); }, [map, list[0]]); await sleep(900); check(kind + ': its page still offers to go on', /Continuar/.test(await p.evaluate(() => $('sh-play').textContent)) || kind === 'series', await p.evaluate(() => $('sh-play').textContent));
    await key('Enter'); await sleep(900); await p.evaluate(() => { __av.setPos(1900000); }); await sleep(6500); await p.evaluate(() => { exitFullscreen(); stopVideo(); closeDetail(); }); await sleep(300); const back = await names(kind, 'CAT_CONT'); check(kind + ': watched again, it is back, first', back[0] === list[0], back);
  }

  // ---- new episodes: only of the user's series, asked for once, gone once watched
  await p.evaluate(() => { stopVideo(); clearTimeout(timers.newEps); ui.newEpsRun++; Object.keys(newEps).forEach(k => { delete newEps[k]; }); const v = getIndex(data.series.items).visible, now = Math.floor(Date.now() / 1000); favs.series = {}; later.series = {}; resume.series = {}; Object.keys(seen).forEach(k => { delete seen[k]; });
    v.forEach(it => { it.added = now - 40 * 86400; }); window.__mine = [v[6], v[9], v[12]]; window.__mine.forEach((it, i) => { it.added = now - 3600 * (i + 1); favs.series[it.key] = 1; }); v[15].added = now; later.series[v[18].key] = 1; ui.lastKey = 0; }); asked.length = 0;
  await p.evaluate(() => { switchTab('series', true); ui.vodState.series.cat = CAT_HOME; renderCats('vod'); renderVod(true); focusVodContent(); findNewEps(); }); await sleep(300);
  await p.evaluate(() => { window.__before = [...document.querySelectorAll('#rails .poster')].slice(0, 6); window.__focus = document.activeElement; }); await p.waitForFunction(() => window.__mine.every(i => newEps[i.key]), null, { timeout: 20000 }); await sleep(500);
  let s = await p.evaluate(() => ({ cats: [...document.querySelectorAll('#vod-cats .cat')].slice(0, 4).map(e => e.textContent.trim()), rails: $('rails').textContent, list: withNewEps(getIndex(data.series.items)).map(i => i.key).join() === window.__mine.map(i => i.key).join(), same: window.__before.every(e => e.isConnected), focus: document.activeElement === window.__focus }));
  check('asked for the three that changed and are the user\'s, once each', asked.length === 3 && new Set(asked).size === 3, asked);
  check('a row with its whole name, a category with the short one and the count, newest first; what was on screen is the same', /Episódios novos das suas séries/.test(s.rails) && s.cats.some(c => /^Episódios novos\s*3$/.test(c)) && s.list && s.same && s.focus, s);
  s = await p.evaluate(() => { const box = $('vod-cats'), n = box.children.length; return { n, rows: box.__rows, down: !$(CAT_MARKS[box.id][1]).classList.contains('hidden'), last: box.lastElementChild.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom + 1 }; }); check('the column of categories grew with the new one: no arrow while there is room', s.rows >= s.n && !s.down && s.last, s);
  await p.evaluate(() => { findNewEps(); }); await sleep(6000); check('nothing is asked twice', asked.length === 3, asked);
  await p.evaluate(() => { const it = window.__mine[0]; setSeen(it.key, newEps[it.key].e, true); refreshLists(); }); await sleep(300); s = await p.evaluate(() => ({ in: withNewEps(getIndex(data.series.items)).includes(window.__mine[0]), rail: ui.rails.find(r => r.cat === CAT_EPS).list.length })); check('its new episodes watched: it leaves', !s.in && s.rail === 2, s);
  await p.evaluate(() => { const it = window.__mine[1]; toggleFav(it, true); }); await sleep(300); s = await p.evaluate(() => ui.rails.find(r => r.cat === CAT_EPS).list.length); check('no longer one of the user\'s series: it leaves', s === 1, s);
  s = await p.evaluate(() => { const it = window.__mine[2], was = it.added, count = () => withNewEps(getIndex(data.series.items)).length, a = count(); it.added = was - 8 * 86400; const b = count(); it.added = was; return [a, b]; }); check('a week later it is no longer new, even with the app open all along', s[0] === 1 && s[1] === 0, s);
  await p.evaluate(() => { const it = window.__mine[2]; setSeen(it.key, newEps[it.key].e, true); refreshLists(); }); await sleep(300); check('none left: neither row nor category', await p.evaluate(() => !ui.rails.some(r => r.cat === CAT_EPS) && !buildCats(data.series.items, 'series').some(c => c.name === CAT_EPS)));
  check('one connection only, all along', await p.evaluate(() => !__av.errors.length), await p.evaluate(() => __av.errors));
  check('no page error', !errs.length, errs);
  await b.close();
})().catch(e => { console.log('LASTERROR ' + e.stack); process.exit(1); });
