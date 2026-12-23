// Screen sweep: opens the app against the mock provider and photographs every screen and state,
// so they can be looked at one by one for layout defects, cut text, leaked data and rough edges.
// Usage: npm run sweep [0|1|2]   (interface size: 0 standard, 1 reduced, 2 enlarged). Shots go to tests/sweep/out/.
// OLD_TV=1 runs it in the 2021 TV's engine (Chromium 76, see tests/old/engine.js); SWEEP_OUT picks the folder.
// It fails on a page error or on items closer together than their container asks (../old/gaps.js); the rest is done by eye. See REVIEW.md, step "Screen sweep".
const { spawn } = require('child_process');
const engine = require('../old/engine'), gaps = require('../old/gaps');
const fs = require('fs'), path = require('path');
const UI = path.join(__dirname, '..', 'ui');
const OUT = process.env.SWEEP_OUT || path.join(__dirname, 'out');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const scale = +process.argv[2] || 0;
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const server = spawn(process.execPath, [path.join(UI, 'server.js')], { stdio: 'ignore' });
  await sleep(800);
  const b = await engine.open(); const p = b.page;
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  // the video plugin exists only on a TV: elsewhere each engine draws its own "missing plug-in" box (light in
  // today's Chromium), which is not part of the app. Hidden, with black behind: where the video would be.
  await p.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = '#avplayer { visibility: hidden; } html { background: #000; }'; document.head.appendChild(st); }));
  await p.addInitScript(fs.readFileSync(path.join(UI, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(3500);
  let n = 0; const names = [], tight = new Map();
  const shot = async name => { await sleep(450); const file = 's' + scale + '-' + String(++n).padStart(2, '0') + '-' + name + '.jpg'; names.push(file); await p.screenshot({ path: path.join(OUT, file), type: 'jpeg', quality: 80 });
    for (const line of await p.evaluate(gaps)) if (!tight.has(line)) tight.set(line, name); };
  const key = async (k, times = 1) => { for (let i = 0; i < times; i++) { await p.keyboard.press(k); await sleep(90); } };
  const ev = (f, a) => p.evaluate(f, a);
  await ev(sc => { settings.uiScale = sc; applyUiScale(); }, scale);

  // ---- live TV
  await ev(() => { switchTab('live', true); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }); await key('ArrowDown', 3); await sleep(900); await shot('live-list');
  await key('Enter'); await sleep(1000); await shot('live-preview-playing');
  await key('ArrowRight'); await shot('live-sheet-focus'); await key('ArrowDown'); await shot('live-next-programme'); await key('Enter'); await shot('live-reminder-created');
  await ev(() => focusZone('live-cats')); await key('ArrowDown', 2); await shot('live-categories');
  await ev(() => { onPlaybackError('teste de falha', false); }); await shot('live-channel-failed');
  await ev(() => { stopVideo(); const keep = Object.assign({}, favs.live); window.__keep = keep; Object.keys(favs.live).forEach(k => delete favs.live[k]); ui.live.cat = CAT_FAV; renderCats('live'); renderLiveList(false); }); await shot('live-no-favourites');
  await ev(() => { Object.assign(favs.live, window.__keep); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); });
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
  await ev(() => { ui.vodState.movies.cat = CAT_ALL; renderCats('movies'); renderVod(false); focusVodContent(); }); await key('ArrowDown'); await shot('films-grid');
  await ev(() => { const f = vodFilter('movies'); f.sort = 1; f.year = 2; f.unseen = 1; renderVod(false); focusZone('vod-filter'); }); await shot('films-filters-on');
  await ev(() => { cycleFilter('clear'); openDetail(getIndex(data.movies.items).visible[5]); }); await sleep(700); await shot('film-page');
  await key('ArrowDown', 2); await shot('film-page-similar');
  await ev(() => document.getElementById('detail-play').click()); await sleep(1200); await ev(() => { __av.setPos(1500000); showOverlay('bar'); }); await shot('film-overlay');
  await key('ArrowRight', 4); await shot('film-seeking'); await key('Enter'); await sleep(300); await ev(() => showOverlay('menu')); await shot('film-menu');
  await ev(() => menuAction('about')); await shot('film-panel-about'); await key('Escape'); await ev(() => menuAction('subs')); await shot('film-panel-subtitles'); await key('Escape');
  await ev(() => menuAction('pause')); await shot('film-paused'); await ev(() => { menuAction('pause'); hideOverlay(); });
  await ev(() => { __av.setPos(player.dur - 15000); }); await sleep(1300); await shot('film-up-next'); await ev(() => { dismissUpNext(); exitFullscreen(); }); await sleep(400); await shot('film-page-resume');
  await ev(() => closeDetail());
  // ---- series
  await ev(() => switchTab('series', true)); await sleep(900); await shot('series-home');
  await ev(() => { openDetail(getIndex(data.series.items).visible.filter(s => /Mist/.test(s.name))[0] || getIndex(data.series.items).visible[0]); });
  for (let i = 0; i < 30 && !(await ev(() => !!(ui.detail && ui.detail.seasons && ui.detail.seasonKeys.length))); i++) await sleep(200);
  await shot('series-page'); await key('ArrowDown', 3); await shot('series-episodes');
  // the episode picture's other states: none, hidden by the setting, and a season change waiting for its cover
  await p.evaluate(() => { const d = ui.detail, eps = d.seasons[d.season]; d.__img = eps[4].image; eps[4].image = ''; focusEl(document.querySelectorAll('#detail-episodes .ep')[4]); }); await sleep(500); await shot('series-episode-no-picture');
  await p.evaluate(() => { const d = ui.detail, eps = d.seasons[d.season]; eps[4].image = d.__img; settings.hideEpImages = true; focusEl(document.querySelectorAll('#detail-episodes .ep')[6]); }); await sleep(500); await shot('series-episode-picture-hidden');
  await p.evaluate(() => { settings.hideEpImages = false; focusEl(document.querySelectorAll('#detail-episodes .ep')[2]); $('detail').classList.add('season-load'); hideEpisodeInfo(); }); await sleep(300); await shot('series-season-loading');
  await p.evaluate(() => { $('detail').classList.remove('season-load'); focusEl(document.querySelectorAll('#detail-episodes .ep')[2]); }); await sleep(600);
  await ev(() => { playEpisode(ui.detail.seasonKeys[0], 0, 0); }); await sleep(1200); await ev(() => { __av.setPos(20000); hideOverlay(); }); await sleep(900);
  await ev(() => showOverlay('menu')); await shot('episode-menu'); await ev(() => menuAction('episodes')); await shot('episode-panel-episodes'); await ev(() => openEpisodesPanel('2', true)); await shot('episode-panel-other-season'); await key('Escape'); await ev(() => menuAction('about')); await shot('episode-panel-about'); await key('Escape'); await ev(() => { hideOverlay(); __av.setPos(player.dur - 15000); }); await sleep(1300); await shot('episode-up-next');
  await ev(() => { dismissUpNext(); exitFullscreen(); }); await sleep(400); await shot('series-page-after-watching'); await ev(() => closeDetail());
  // ---- search
  await ev(() => openSearch('all')); await shot('search-empty'); await p.keyboard.press('a'); await sleep(600); await shot('search-results'); await key('ArrowRight', 6); await key('ArrowDown', 2); await shot('search-results-lower');
  await key('Escape'); await key('Escape'); await ev(() => { switchTab('live', true); openSearch('live'); }); await p.keyboard.press('a'); await sleep(600); await shot('search-channels'); await key('Escape'); await key('Escape');
  await ev(() => { switchTab('movies', true); openSearch('movies'); }); await p.keyboard.press('z'); await p.keyboard.press('q'); await sleep(500); await shot('search-nothing-found'); await key('Escape'); await key('Escape');
  // ---- settings: every option with its card
  await ev(() => switchTab('settings', true)); await sleep(300);
  for (const id of await ev(() => [...document.querySelectorAll('#settings-list .setting')].filter(isVisible).map(e => e.id))) { await ev(i => focusEl(document.getElementById(i)), id); await shot('settings-' + id); }
  await ev(() => focusEl(document.getElementById('set-remind'))); await key('ArrowRight'); await shot('settings-reminder-actions'); await key('Escape');
  await ev(() => focusEl(document.getElementById('set-pin'))); await key('Enter'); await shot('dialog-access-code'); await key('Escape');
  await ev(() => document.getElementById('set-audit').click()); await shot('dialog-error-history'); await key('Escape');
  await ev(() => openDiag()); await shot('dialog-provider-data'); await key('Escape');
  // pairing: the code on screen (one fixed identity, so the picture is the same every time), then a paired TV
  await ev(() => { window.MUGAR_TEST_REMOTE = 'http://127.0.0.1:9999'; document.getElementById('btn-setup').click(); });
  for (let i = 0; i < 40 && !(await ev(() => !!(remote.id && remote.code))); i++) await sleep(150);
  await sleep(400);
  await ev(() => { Object.assign(remote, { id: 'AAAAAAAAAAAAAAAAAAAAAA', tokenHash: 'BBBBBBBBBBBBBBBBBBBBBB', pub: 'C'.repeat(87), code: '12AB-34CD', paired: false, note: '' }); document.getElementById('pair-qr').__for = ''; remotePaint(); }); await shot('dialog-pair-code');
  await ev(() => { Object.assign(remote, { paired: true, listName: 'Principal', note: '' }); remotePaint(); }); await shot('dialog-paired');

  console.log(names.length + ' screens at size ' + scale + ' in ' + OUT + ' (' + b.name + ')');
  console.log('page errors: ' + (errs.join(' | ') || 'none') + ' · last app error: ' + ((await ev(() => ui.lastError || '')) || 'none'));
  tight.forEach((where, line) => console.log('GAP ' + where + ': ' + line));   // items closer than their container asks
  await b.close(); server.kill();
  process.exit(errs.length || tight.size ? 1 : 0);
})();
