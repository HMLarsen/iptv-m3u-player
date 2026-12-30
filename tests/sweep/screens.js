// Screen sweep: opens the app against the mock provider and photographs every screen and state,
// so they can be looked at one by one for layout defects, cut text, leaked data and rough edges.
// Usage: npm run sweep [0|1|2]   (interface size: 0 standard, 1 reduced, 2 enlarged). Shots go to tests/sweep/out/.
// OLD_TV=2024, 2021 or 2020 runs it in that TV's engine (see tests/old/engine.js); SWEEP_OUT picks the folder.
// It fails on a page error or on items closer together than their container asks (../old/gaps.js); the rest is done by eye. See REVIEW.md, step "Screen sweep".
const { spawn } = require('child_process');
const engine = require('../old/engine'), gaps = require('../old/gaps'), marks = require('../old/marks'), boxes = require('../old/boxes');
const fs = require('fs'), path = require('path');
const UI = path.join(__dirname, '..', 'ui');
const OUT = process.env.SWEEP_OUT || path.join(__dirname, 'out');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const scale = +process.argv[2] || 0;
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  // every sweep starts at ten past eight in the evening of the same day, by the page's clock and by the server's: the guide, the
  // progress of a programme and "começa em 5 min" are then the same in every engine, whenever each one has its turn
  const shift = new Date(2026, 11, 29, 20, 10).getTime() - Date.now();
  const server = spawn(process.execPath, [path.join(UI, 'server.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { CLOCK_SHIFT: String(shift) }) });
  await sleep(800);
  const b = await engine.open(); const p = b.page;
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  // the video plugin exists only on a TV: elsewhere each engine draws its own "missing plug-in" box (light in
  // today's Chromium), which is not part of the app. Hidden, with black behind: where the video would be.
  await p.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = '#avplayer { visibility: hidden; } html { background: #000; }'; document.head.appendChild(st); }));
  await p.addInitScript('(function () { var Real = Date, real = Real.now, now = function () { return real() + ' + shift + '; }; window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } }; }());');
  await p.addInitScript(fs.readFileSync(path.join(UI, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(3500);
  let n = 0; const names = [], tight = new Map(), drawn = {}, placed = {};
  const shot = async name => { await sleep(450); const file = 's' + scale + '-' + String(++n).padStart(2, '0') + '-' + name + '.jpg'; names.push(file); await p.screenshot({ path: path.join(OUT, file), type: 'jpeg', quality: 80 });
    drawn[file] = await p.evaluate(marks); placed[file] = await p.evaluate(boxes);   // for ../old/compare.js
    for (const line of await p.evaluate(gaps)) if (!tight.has(line)) tight.set(line, name); };
  const key = async (k, times = 1) => { for (let i = 0; i < times; i++) { await p.keyboard.press(k); await sleep(90); } };
  const ev = (f, a) => p.evaluate(f, a);
  // the other sizes are used first, in every section: what a size leaves behind must not show in the next one (on the
  // 2020 TV a row squeezed at one size stayed squeezed at another, and pictures taken from the start did not show it)
  for (const sc of [0, 1, 2].filter(x => x !== scale).concat(scale)) {
    await ev(s => { settings.uiScale = s; applyUiScale(); }, sc);
    for (const kind of ['movies', 'series']) { await ev(k => { ui.vodState[k].cat = CAT_ALL; switchTab(k, true); }, kind); await sleep(250); await ev(k => { ui.vodState[k].cat = CAT_HOME; renderCats('vod'); renderVod(false); focusVodContent(); }, kind); await sleep(250); }
    await ev(() => switchTab('live', true)); await sleep(250);
  }

  // ---- live TV
  await ev(() => { switchTab('live', true); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }); await key('ArrowDown', 3); await sleep(900); await shot('live-list');
  await key('Enter'); await sleep(1000); await shot('live-preview-playing');
  await key('ArrowRight'); await shot('live-sheet-focus'); await key('ArrowDown'); await shot('live-next-programme'); await key('Enter'); await shot('live-reminder-created');
  await ev(() => focusZone('live-cats')); await key('ArrowDown', 2); await shot('live-categories');
  await ev(() => { for (let i = 0; i < 4 && player.item && !player.failed; i++) onPlaybackError('teste de falha', false); }); await shot('live-channel-failed');
  await ev(() => { stopVideo(); const keep = Object.assign({}, favs.live); window.__keep = keep; Object.keys(favs.live).forEach(k => delete favs.live[k]); ui.live.cat = CAT_FAV; renderCats('live'); renderLiveList(false); }); await shot('live-no-favourites');
  await ev(() => { Object.assign(favs.live, window.__keep); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); });
  // the end of a list that is drawn on a layer of its own, with the notice over it ("Fim da lista"; the episodes have theirs too)
  await ev(() => { window.__fv = Object.assign({}, favs.live); getIndex(data.live.items).visible.slice(0, 24).forEach(i => { favs.live[i.key] = 1; }); ui.live.cat = CAT_FAV; renderCats('live'); renderLiveList(false); focusEl(document.getElementById('live-chans').firstElementChild); });
  await key('ArrowDown', await ev(() => ui.live.list.length)); await shot('live-list-end');
  await ev(() => { Object.keys(favs.live).forEach(k => delete favs.live[k]); Object.assign(favs.live, window.__fv); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); });
  // ---- guide of the favourites: a long title, a channel with no guide, a later programme with its reminder, playing, loading, empty
  await ev(() => { stopVideo(); window.__favs = Object.assign({}, favs.live); const v = getIndex(data.live.items).visible; Object.keys(favs.live).forEach(k => delete favs.live[k]); for (let i = 0; i < 24; i++) favs.live[v[i * 3 + 1].key] = 1; listsChanged('live'); }); await p.waitForFunction(() => guideChannels().every(c => epgFresh(epgOf(c))), null, { timeout: 20000 });
  // programmes that start 10 minutes before the half hour in course: the two engines are photographed some minutes apart and must draw the same boxes
  await ev(() => { Object.values(data.epgCache).forEach(e => { if (!e.now) return; const by = halfHour(Date.now()) - 10 * 60000 - e.now.start; [e.now].concat(e.upcoming).forEach(x => { x.start = new Date(+x.start + by); x.stop = new Date(+x.stop + by); }); }); });
  await ev(() => { const e = epgOf(guideChannels()[2]); if (e && e.upcoming[0]) e.upcoming[0].title = 'Um programa de nome bem comprido, com subtítulo, temporada e episódio, que não cabe em uma linha só'; openGuide(); }); await shot('guide');
  await key('ArrowDown', 2); await key('ArrowRight'); await key('Enter'); await sleep(3500); await shot('guide-later-reminder'); await key('Enter'); await key('ArrowLeft'); await key('Enter'); await sleep(5000); await shot('guide-playing');
  await key('ArrowRight', 4); await key('ArrowDown', 9); await shot('guide-further'); await key('ArrowDown', 20); await shot('guide-end');
  await ev(() => { closeGuide(); stopVideo(); window.__epg = data.epgCache; data.epgCache = {}; window.__get = getEpg; window.getEpg = () => {}; openGuide(); }); await shot('guide-loading'); await ev(() => { closeGuide(); window.getEpg = window.__get; data.epgCache = window.__epg; Object.keys(favs.live).forEach(k => delete favs.live[k]); openGuide(); }); await shot('guide-empty');
  await ev(() => { closeGuide(); Object.assign(favs.live, window.__favs); listsChanged('live'); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); });
  // ---- live TV, fullscreen
  await ev(() => { const it = ui.live.list.filter(i => i.variants)[0] || ui.live.list[0]; playItem(it, { full: true, list: ui.live.list }); }); await sleep(1300);
  await ev(() => showOverlay('bar')); await shot('full-overlay'); await ev(() => showOverlay('menu')); await shot('full-menu');
  for (const id of ['quality', 'guide', 'signal', 'audio']) { await ev(a => menuAction(a), id); await sleep(500); await shot('full-panel-' + id); await key('Escape'); }
  await ev(() => hideOverlay()); await key('ArrowRight'); await sleep(500); await shot('full-channel-strip'); await key('Escape');
  await ev(() => { hideOverlay(); __av.prepDelay = 1500; __av.end(); }); await sleep(200); await shot('full-reconnecting'); await sleep(1500); await ev(() => { __av.prepDelay = 0; });
  await ev(() => { __av.failNext = 999; __av.drop(); }); await sleep(1200); await shot('full-dropped-countdown'); await ev(() => { __av.failNext = 0; }); await sleep(2600);
  await ev(() => { reminders.forEach(r => { r.start = Date.now() + 60000; }); saveReminders(); tick(); }); await shot('full-reminder-notice'); await key('Escape');
  // several reminders at once (one already started, one with a long title): cards in a column, the second one selected
  await ev(() => { const list = getIndex(data.live.items).visible.slice(30, 36), t = Date.now();
    list.forEach((it, i) => reminders.push({ k: it.key, name: it.name, title: i === 1 ? 'Um programa de nome bem comprido, com subtítulo, temporada e episódio, que não cabe em uma linha só' : 'Programa ' + (i + 1), start: t + (i ? 60000 + i * 1000 : -40000) }));
    saveReminders(); tick(); }); await key('ArrowDown'); await shot('full-reminders-many'); await key('Escape', 6); await ev(() => { while (ui.reminder) dismissReminder(); });
  await ev(() => { exitFullscreen(); stopVideo(); });
  // ---- films
  await ev(() => switchTab('movies', true)); await sleep(900); await shot('films-home');
  await key('ArrowDown'); await ev(() => focusVodContent()); for (let i = 0; i < 4; i++) await key('ArrowRight'); await sleep(500); await shot('films-row-middle');
  await ev(() => { const s = document.activeElement.parentNode; for (let n = 0; n < 9; n++) focusEl(s.lastElementChild); }); await sleep(600); await shot('films-row-end'); await ev(() => switchTab('movies', true)); await sleep(300);
  await ev(() => { ui.vodState.movies.cat = CAT_ALL; renderCats('movies'); renderVod(false); focusVodContent(); }); await key('ArrowDown'); await shot('films-grid');
  await ev(() => { const f = vodFilter('movies'); f.sort = 1; f.year = 2; f.unseen = 1; renderVod(false); focusZone('vod-filter'); }); await shot('films-filters-on');
  await ev(() => { cycleFilter('clear'); openDetail(getIndex(data.movies.items).visible[5]); }); await sleep(700); await shot('film-page'); await ev(() => $('sh-more-wrap').classList.add('hidden')); await sleep(100); await shot('film-page-nothing-similar'); await ev(() => $('sh-more-wrap').classList.remove('hidden')); await key('ArrowUp'); await shot('film-star'); await key('ArrowDown');
  await key('ArrowDown', 2); await shot('film-page-similar');
  await ev(() => document.getElementById('sh-play').click()); await sleep(1200); await ev(() => { __av.setPos(1500000); showOverlay('bar'); }); await shot('film-overlay');
  // (0.8 s after the last press the film goes there by itself: held back, or on a busy machine the OK below would find it done and pause)
  await key('ArrowRight', 4); await ev(() => clearTimeout(player.seekTimer)); await shot('film-seeking'); await key('Enter'); await sleep(300); await ev(() => showOverlay('menu')); await shot('film-menu');
  await ev(() => menuAction('about')); await shot('film-panel-about'); await key('Escape'); await ev(() => menuAction('subs')); await shot('film-panel-subtitles'); await key('Escape');
  await ev(() => menuAction('pause')); await shot('film-paused'); await ev(() => { menuAction('pause'); hideOverlay(); });
  await ev(() => { __av.setPos(player.dur - 15000); }); await sleep(1300); await shot('film-end'); await ev(() => { dismissUpNext(); exitFullscreen(); }); await sleep(400); await shot('film-page-resume');
  // a film stopped halfway, with versions: every button of the row, and a synopsis that needs the small text
  await ev(() => { closeDetail(); const m = getIndex(data.movies.items).visible.find(x => x.variants); resume.movie[m.key] = { pos: 1800000, dur: 7200000, t: Date.now() }; openDetail(m); }); await sleep(900);
  await ev(() => { ui.detail.plot = 'Um grupo de cientistas parte numa viagem sem volta para salvar o que restou da humanidade. '.repeat(7); renderFilm(); }); await shot('film-page-continue'); await ev(() => { delete resume.movie[ui.detail.item.key]; });
  await ev(() => closeDetail());
  // ---- series
  await ev(() => switchTab('series', true)); await sleep(900); await shot('series-home');
  await ev(() => { window.__fs2 = Object.assign({}, favs.series); getIndex(data.series.items).visible.slice(3, 7).forEach((it, i) => { favs.series[it.key] = 1; it.__was = it.added; it.added = Date.now() / 1000 - i / 10; newEps[it.key] = { a: it.added, e: ['n1'] }; }); listsChanged('series'); }); await sleep(500); await shot('series-new-episodes'); await ev(() => { ui.vodState.series.cat = CAT_EPS; renderCats('vod'); renderVod(false); focusVodContent(); }); await shot('series-new-episodes-category');
  await ev(() => { Object.keys(newEps).forEach(k => delete newEps[k]); data.series.items.forEach(it => { if (it.__was) it.added = it.__was; }); favs.series = window.__fs2; ui.vodState.series.cat = CAT_HOME; switchTab('series', true); });
  // the page of a series: in progress, episodes, another season (its own cover and text), the two other tabs
  const series = async name => { await ev(n => { if (ui.detail) closeDetail(); switchTab('series', true); openDetail(data.series.items.find(x => x.name.indexOf(n) === 0)); }, name); await p.waitForFunction(() => (ui.detail.seasons && ui.detail.seasonKeys.length) || !$('sh-note').classList.contains('hidden')); await sleep(700); };
  await ev(() => { closeDetail(); const v = getIndex(data.movies.items).visible; window.__later = Object.assign({}, later.movie); [3, 9, 14, 20, 31].forEach((n, i) => { later.movie[v[n].key] = 100 + i; }); switchTab('movies', true); ui.vodState.movies.cat = CAT_LATER; renderCats('vod'); renderVod(false); focusVodContent(); }); await sleep(700); await shot('films-watch-later');
  await ev(() => { askList(getIndex(data.movies.items).visible[5]); }); await shot('films-which-list'); await ev(() => { answerConfirm(-1); askList(getIndex(data.movies.items).visible[5], CAT_CONT); }); await shot('films-which-list-continue'); await ev(() => { answerConfirm(-1); openDetail(getIndex(data.movies.items).visible[3]); }); await sleep(900); await ev(() => { $('sh-later').focus(); }); await shot('film-page-watch-later'); await ev(() => { closeDetail(); later.movie = window.__later; ui.vodState.movies.cat = CAT_HOME; });
  await series('Série C'); await ev(() => { const d = ui.detail, k = d.item.key, e = d.seasons[1]; setSeen(k, e[0].id, true); setSeen(k, e[1].id, true); resume.series[k] = { ep: e[2].id, season: '1', num: 3, pos: 1800000, dur: 2520000, t: Date.now() + 5000, p: { [e[2].id]: [1800, 2520] } }; setSeason('1'); updateDetailButtons(); }); await shot('series-page');
  await key('ArrowDown', 2); await shot('series-seasons'); await key('ArrowDown', 3); await shot('series-episodes');
  await key('Escape'); await key('ArrowRight'); await key('Enter'); await shot('series-season-2');
  await key('Escape'); await key('ArrowUp'); await key('ArrowRight'); await key('Enter'); await key('ArrowDown'); await shot('series-details'); await key('ArrowUp'); await key('ArrowRight'); await key('Enter'); await key('ArrowDown'); await shot('series-related');
  // many seasons and their sheet; a season of 40 episodes; a poor list; spoilers hidden; versions; no answer; waiting
  await series('Série T'); await ev(() => { const d = ui.detail, k = d.item.key; d.seasons[1].concat(d.seasons[2].slice(0, 3)).forEach(e => setSeen(k, e.id, true)); setSeason('2'); updateDetailButtons(); }); await shot('series-many-seasons');
  await key('ArrowDown', 2); await key('Enter'); await shot('series-sheet'); await key('ArrowDown', 7); await shot('series-sheet-lower'); await key('Escape', 2);
  await series('Série U'); await key('ArrowDown', 22); await shot('series-forty-episodes'); await key('ArrowDown', 24); await shot('series-episodes-end'); await key('Escape'); await key('ArrowRight'); await key('Enter'); await shot('series-details-long');
  await series('Série V'); await key('ArrowDown', 3); await shot('series-only-names');
  await ev(() => { settings.hideEpImages = true; }); await series('Série D'); await key('ArrowDown', 3); await shot('series-spoilers-hidden'); await ev(() => { settings.hideEpImages = false; });
  await series('Dark'); await key('ArrowRight'); await key('Enter'); await shot('series-versions'); await key('Escape'); await series('Série W'); await key('ArrowDown', 2); await shot('series-no-answer');
  await ev(() => { closeDetail(); const real = apiGet; window.__real = real; apiGet = () => new Promise(() => {}); openDetail(data.series.items[5]); }); await shot('series-waiting'); await ev(() => { apiGet = window.__real; });
  // ---- episodes over the video, and the cards over the last seconds
  await series('Série C'); await ev(() => { playEpisode('1', 0, 0); }); await sleep(1200); await ev(() => { __av.setPos(20000); hideOverlay(); }); await sleep(900);
  await ev(() => showOverlay('menu')); await shot('episode-menu'); await ev(() => menuAction('episodes')); await shot('episode-panel-episodes'); await key('ArrowUp'); await key('Enter'); await shot('episode-panel-seasons'); await key('ArrowDown'); await key('Enter'); await shot('episode-panel-other-season'); await key('Escape'); await ev(() => menuAction('about')); await shot('episode-panel-about'); await key('Escape');
  const last = async (season, index) => { await ev(a => { hideOverlay(); playEpisode(a[0], a[1], 0); }, [season, index]); await sleep(1300); await ev(() => { __av.setPos(player.dur - 15000); }); await sleep(1000); };
  await last('1', 2); await shot('episode-next'); await key('ArrowLeft'); await shot('episode-next-stopped'); await last('1', 7); await shot('episode-next-season'); await ev(() => { credits[ui.detail.item.key] = { t: 1, s: { 1: 90 }, l: '1' }; }); await last('1', 4); await ev(() => { hideUpNext(); __av.setPos(player.dur - 84000); }); await sleep(1000); await shot('episode-next-early'); await ev(() => { credits = {}; }); await last('3', 7); await key('ArrowDown'); await shot('episode-end-of-series');
  await ev(() => { exitFullscreen(); }); await sleep(400); await shot('series-page-after-watching'); await ev(() => closeDetail());
  // ---- search
  await ev(() => openSearch('all')); await shot('search-empty'); await p.keyboard.press('a'); await sleep(600); await shot('search-results'); await key('ArrowRight', 7); await key('ArrowDown', 2); await shot('search-results-lower'); await key('ArrowDown'); await shot('search-results-fourth-row'); await key('Escape'); await ev(() => focusZone('ssug')); await shot('search-suggestion'); await key('Enter'); await shot('search-suggestion-chosen'); await ev(() => { searchKey('clear'); }); await sleep(400); await shot('search-last-searches'); await ev(() => { $('sact').children[1].focus(); }); await shot('search-action-key'); await ev(() => { searches = []; $('skeys').children[0].focus(); });
  await key('Escape'); await key('Escape'); await ev(() => { switchTab('live', true); openSearch('live'); }); await p.keyboard.press('a'); await sleep(600); await shot('search-channels'); await ev(() => focusResults()); await key('ArrowDown', 6); await shot('search-channels-lower');
  await ev(() => { ui.search.query = 'cinema'; renderSearch(); focusResults(); }); await shot('search-channels-two-kinds'); await key('Escape'); await key('Escape');
  await ev(() => { switchTab('series', true); openSearch('series'); focusResults(); }); await key('ArrowDown', 3); await shot('search-series-lower'); await key('Escape'); await key('Escape');
  await ev(() => { switchTab('movies', true); openSearch('movies'); }); await p.keyboard.press('z'); await p.keyboard.press('q'); await sleep(500); await shot('search-nothing-found'); await key('Escape'); await key('Escape');
  // ---- settings: every option with its card
  await ev(() => switchTab('settings', true)); await sleep(300);
  for (const id of await ev(() => [...document.querySelectorAll('#settings-list .setting')].filter(isVisible).map(e => e.id))) { await ev(i => focusEl(document.getElementById(i)), id); await shot('settings-' + id); }
  await ev(() => { data.live.items.filter(i => !i.adult).slice(0, 3).forEach((it, i) => reminders.push({ k: it.key, name: it.name, title: 'Programa ' + (i + 1), start: Date.now() + (i + 2) * 3600000 })); renderSettings(); focusEl(document.getElementById('btn-setup')); focusEl(document.getElementById('set-remind')); });
  await key('ArrowRight'); await key('ArrowDown'); await shot('settings-reminder-actions'); await key('Escape'); await ev(() => { reminders.length = 0; renderSettings(); });
  await ev(() => focusEl(document.getElementById('set-pin'))); await key('Enter'); await shot('dialog-access-code'); await key('Escape');
  await ev(() => document.getElementById('set-audit').click()); await shot('dialog-error-history'); await key('Escape');
  await ev(() => openDiag()); await shot('dialog-provider-data'); await key('Escape');
  // pairing: the code on screen (one fixed identity, so the picture is the same every time), then a paired TV
  await ev(() => { window.MUGAR_TEST_REMOTE = 'http://127.0.0.1:9999'; document.getElementById('btn-setup').click(); });
  for (let i = 0; i < 40 && !(await ev(() => !!(remote.id && remote.code))); i++) await sleep(150);
  await sleep(400);
  await ev(() => { Object.assign(remote, { id: 'AAAAAAAAAAAAAAAAAAAAAA', tokenHash: 'BBBBBBBBBBBBBBBBBBBBBB', pub: 'C'.repeat(87), code: '12AB-34CD', paired: false, note: '' }); document.getElementById('pair-qr').__for = ''; remotePaint(); }); await shot('dialog-pair-code');
  await ev(() => { Object.assign(remote, { paired: true, listName: 'Principal', note: '' }); remotePaint(); renderSettings(); }); await shot('dialog-paired');

  // a first start on a bad line: a list that is coming slowly, one that has not opened yet, and films that have not come
  await ev(() => { hideSetup(); stopVideo(); switchTab('live', true); window.__lists = [data.live.items, data.movies, data.series]; data.live.items = []; data.movies = { items: [], cats: [], loaded: false, loading: false }; data.series = { items: [], cats: [], loaded: false, loading: false }; ui.focusedLive = null; switchTab('live', true); });
  await ev(() => { setLoading(true, 'Conectando ao provedor…', true); ui.download.from -= 5000; loadingBytes(8808038); }); await shot('start-slow-list');
  await ev(() => { setLoading(false); showSetupError('A lista ainda não abriu: a TV está sem internet. Vou continuar tentando sozinho.'); }); await shot('start-list-not-open');
  await ev(() => { $('setup').classList.add('hidden'); clearInterval(timers.pairPoll); data.live.items = window.__lists[0]; window.__load = loadVod; loadVod = () => Promise.resolve(); switchTab('movies', true); }); await shot('films-not-here-yet');
  await ev(() => { ui.vodState.series.cat = CAT_FAV; switchTab('series', true); }); await shot('series-not-here-yet');
  await ev(() => { loadVod = window.__load; data.movies = window.__lists[1]; data.series = window.__lists[2]; ui.vodState.series.cat = CAT_HOME; switchTab('live', true); });

  fs.writeFileSync(path.join(OUT, 'marks-' + scale + '.json'), JSON.stringify(drawn));
  fs.writeFileSync(path.join(OUT, 'boxes-' + scale + '.json'), JSON.stringify(placed));
  console.log(names.length + ' screens at size ' + scale + ' in ' + OUT + ' (' + b.name + ')');
  console.log('page errors: ' + (errs.join(' | ') || 'none') + ' · last app error: ' + ((await ev(() => ui.lastError || '')) || 'none'));
  tight.forEach((where, line) => console.log('GAP ' + where + ': ' + line));   // items closer than their container asks
  await b.close(); server.kill();
  process.exit(errs.length || tight.size ? 1 : 0);
})();
