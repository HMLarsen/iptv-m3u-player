// Lists that are not quite right, and channels that never settle: an odd entry or an odd name costs that entry, not the
// list; clean names; the login of an M3U list in no copy and on no screen; a channel that keeps falling and a film that
// never opens stop trying.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (ok || detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  const PAGE = 'http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8');
  await p.goto(PAGE);
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  // the same list, with some answers changed on the way to the app (its fetch is wrapped before it starts)
  const change = edits => p.addInitScript('window.__edits = {' + Object.keys(edits).map(a => a + ': ' + edits[a].toString()).join(',') + `};
    if (!window.__real) { window.__real = window.fetch; window.fetch = async (u, o) => { const r = await window.__real(u, o), f = window.__edits[(/action=([a-z_]+)/.exec(u) || [])[1]]; return f ? new Response(JSON.stringify(f(await r.json())), { status: 200 }) : r; }; }`);
  const reopen = async edits => {
    await change(edits);
    await p.evaluate(() => new Promise(done => { const r = indexedDB.deleteDatabase('mugar-iptv'); r.onsuccess = r.onerror = r.onblocked = () => done(); })); await p.reload();
    await p.waitForFunction(() => typeof data !== 'undefined' && data.live.items.length && data.movies.loaded && data.series.loaded, null, { timeout: 30000 }).catch(() => {}); await sleep(600);
    return p.evaluate(() => ({ live: data.live.items.length, films: data.movies.items.length, series: data.series.items.length, type: data.source && data.source.type, err: ui.lastError || '' }));
  };
  const n0 = await p.evaluate(() => ({ live: data.live.items.length, films: data.movies.items.length, series: data.series.items.length }));
  const odd = list => { list.splice(1, 0, null, 7, 'x', {}); list[0].name = 'constructor'; const at = i => list[i]; if (at(6)) at(6).name = 123; if (at(7)) at(7).name = '__proto__'; if (at(8)) at(8).name = null; return list; };
  const cats = list => { list.push(null, { category_id: 'constructor', category_name: 'constructor' }, { category_id: '__proto__', category_name: '__proto__' }); list[0].category_name = 'constructor'; return list; };
  let s = await reopen({ get_live_streams: odd, get_vod_streams: odd, get_series: odd, get_live_categories: cats, get_vod_categories: cats, get_series_categories: cats });
  check('odd entries and names: the rest of the list is there', s.type === 'xtream' && s.live > n0.live - 6 && s.films > n0.films - 6 && s.series > n0.series - 6 && !s.err, [n0, s]);
  s = await p.evaluate(() => { const bad = []; for (const k of ['live', 'movies', 'series']) { switchTab(k, true); const st = k === 'live' ? ui.live : ui.vodState[k]; buildCats(data[k].items, k).filter(c => c.name !== CAT_GUIDE).forEach(c => { try { const n = filterItems(data[k].items, c.name, '', k).length; if (c.count && c.count !== n) bad.push(k + ' ' + c.name + ' ' + c.count + ' ' + n); } catch (e) { bad.push(k + ' ' + c.name + ' ' + e.message); } }); st.query = 'constructor'; if (k === 'live') renderLiveList(false); else renderVod(false); st.query = ''; } return bad; });
  check('every category opens and holds what it says', !s.length, s);
  s = await reopen({ get_live_streams: a => Object.assign({}, a), get_vod_streams: a => Object.assign({}, a) }); check('a list sent as a numbered object', s.live === n0.live && s.films === n0.films, s);

  // ---- names
  await reopen({ get_vod_streams: a => { const m = (n, id, y) => Object.assign({}, a[a.length - 1], { name: n, stream_id: id, year: y, stream_icon: '/img/x' + id + '.svg', tmdb: '' }); return a.concat([m('Sessão Única (2021) [L]', 990001, '2021'), m('1917 (2019)', 990002, '2019'), m('Blade Runner 2049 (2017)', 990003, ''), m('Homônimo Qualquer (1990)', 990004, '1990'), m('Homônimo Qualquer (2015)', 990005, '2015')]); } });
  s = await p.evaluate(() => { const by = id => data.movies.items.find(i => currentVariant(i).id == id) || {}; const o = {}; for (let i = 990001; i < 990006; i++) { const x = by(i); o[i] = [x.name, String(x.year || ''), !!x.twin]; } return o; });
  check('year and marks out of the name, numbers that belong to it stay', s[990001][0] === 'Sessão Única' && s[990002][0] === '1917' && s[990003][0] === 'Blade Runner 2049' && s[990003][1] === '2017', s);
  check('two titles with one name: told apart by the year', s[990004][0] === 'Homônimo Qualquer' && s[990004][2] && s[990005][2], s);
  s = await p.evaluate(() => { const l = q => filterItems(data.movies.items, CAT_ALL, q, 'movies').length, it = data.movies.items.find(i => i.name === 'Homônimo Qualquer'); return [l('homonimo 2015'), l('homonimo'), it.year, it.adult, it.norm, it.cat]; }); check('the year still finds it', s[0] === 1 && s[1] === 2, s);

  // ---- an M3U list: its login is in no key, copy or screen, and what was saved by the address is still there
  const text = '#EXTM3U\n#EXTINF:-1 group-title="A",Canal Um\nhttp://prov.example:80/usuario1/senhasecreta/10.ts\n#EXTINF:-1 group-title="Filmes",Filme Um\nhttp://prov.example:80/movie/usuario1/senhasecreta/11.mp4\n#EXTINF:-1 group-title="Series",Serie Um S01E01\nhttp://prov.example:80/series/usuario1/senhasecreta/12.mp4';
  await p.evaluate(text => { loadM3uText(text, 'x'); }, text); await sleep(800);
  s = await p.evaluate(() => { const l = data.live.items[0], m = data.movies.items[0]; favs.live = {}; favs.movie = {}; toggleFav(l, true); toggleFav(m, true); toggleLater(m); resume.movie[m.key] = { pos: 60000, dur: 600000, t: 1 }; saveJson(LS_RESUME, resume); reminders.length = 0; const hit = t => /senhasecreta|usuario1/.test(t);
    openDiag(); const diag = hit($('diag-body').textContent), url = hit(JSON.stringify([l.url, m.url])); const store = Object.keys(localStorage).filter(k => k.indexOf('mugarIptv.') === 0 && hit(localStorage.getItem(k))); return { backup: hit(JSON.stringify(backupValues())), diag, url, store, keys: [l.key, m.key], old: plainKeys('{"live":{"http://prov.example:80/usuario1/senhasecreta/10.ts":1},"movie":{"m:http://prov.example:80/movie/usuario1/senhasecreta/11.mp4":1}}') }; });
  check('the login is not in the backup nor in the diagnostics; the app still knows how to open the channel', !s.backup && !s.diag && s.url && !s.store.length, s);
  check('favourites saved by the address are found by the new key', s.old.includes('"' + s.keys[0].replace(/^live:/, '') + '"') && !/senhasecreta/.test(s.old), s);
  await p.keyboard.press('Escape');

  // ---- a channel that falls again and again, and a film that never opens
  await change({}); await p.goto(PAGE); await p.waitForFunction(() => typeof data !== 'undefined' && data.live.items.length && data.movies.loaded, null, { timeout: 30000 }); await sleep(1200);
  s = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); stopVideo(); QUICK_END = 50; STEADY = 5000; FALLS_MAX = 4; RETRY_DELAY = 150; RETRY_GIVE_UP = 1500; const it = data.live.items.find(i => !i.adult && !i.variants); playItem(it, { full: true, list: [it] }); await wait(200); const n0 = __av.opens(); const t = Date.now(); while (Date.now() - t < 9000) { await wait(110); if (__av.state === 'PLAYING') __av.end(); } const n1 = __av.opens(); await wait(1500); return { opens: n1 - n0, after: __av.opens() - n1, state: __av.state, failed: !!player.failed, errors: __av.errors.length }; });
  check('it is tried again for a while, more and more apart, and then left', s.opens > 4 && s.opens < 40 && s.after === 0 && s.failed && !s.errors, s);
  s = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), it = data.live.items.find(i => !i.adult && !i.variants); if (player.full) exitFullscreen(); stopVideo(); playItem(it, { full: false, list: [it] }); await wait(250); __av.end(); await wait(400); return { state: __av.state, item: player.item === it, falls: ui.falls.at.length, count: ui.retryCount }; });
  check('opened again by hand it starts over: the next fall is just reopened', s.state === 'PLAYING' && s.item && s.falls === 1 && !s.count, s);
  await p.evaluate(() => { if (player.full) exitFullscreen(); stopVideo(); });
  s = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); VOD_TIMEOUT = 700; __av.prepDelay = 60000; const it = getIndex(data.movies.items).visible.find(i => !i.variants); switchTab('movies', true); openDetail(it); await wait(300); playItem(it, { full: true }); await wait(4000); __av.prepDelay = 0; return { failed: !!player.failed, loading: !$('loading').classList.contains('hidden'), notice: $('toast').textContent, full: player.full, page: !!ui.detail, opens: __av.opens(), state: __av.state, errors: __av.errors }; });
  check('a film that never opens says so, with nothing left open', /não/i.test(s.notice) && !s.full && s.page && !s.loading && s.state === 'NONE' && !s.errors.length, s);
  check('one connection only, all along', await p.evaluate(() => !__av.errors.length), await p.evaluate(() => __av.errors));
  check('no page error', !errs.length, errs);
  await b.close();
})().catch(e => { console.log('LASTERROR ' + e.stack); process.exit(1); });
