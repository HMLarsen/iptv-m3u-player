// Arrows that say a list goes on (channels, film grid, categories, settings), whole-row category lists,
// notices without a full stop, and holding OK on a season.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const bad = m => { console.log('LASTERROR ' + m); };
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  const key = async (k, n = 1) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(60); } };
  const marks = (up, down, box) => p.evaluate(([u, d, bx]) => { const U = document.getElementById(u).getBoundingClientRect(), D = document.getElementById(d).getBoundingClientRect(), B = document.getElementById(bx).getBoundingClientRect();
    const near = (r, y) => r.width === 0 || Math.abs((r.top + r.bottom) / 2 - y) < 40 * uiScale(), inX = r => r.width === 0 || (r.left > B.left && r.right < B.right), onScreen = r => r.width === 0 || (r.top >= 0 && r.bottom <= innerHeight);
    // films and series show one row at a time: their two arrows sit on the heading line over the row, not over the covers
    if (bx === 'vod-grid') { const H = document.getElementById('vod-title').getBoundingClientRect(), on = r => r.width === 0 || (r.top >= H.top - 4 && r.bottom <= B.top + 8 && r.right <= B.right + 1 && r.left > B.left);
      return (U.width ? 'U' : '-') + (D.width ? 'D' : '-') + (on(U) && on(D) && (!U.width || !D.width || U.right <= D.left) ? '' : '!'); }
    return (U.width ? 'U' : '-') + (D.width ? 'D' : '-') + (near(U, B.top) && near(D, B.bottom) && inX(U) && inX(D) && onScreen(U) && onScreen(D) ? '' : '!'); }, [up, down, box]);

  for (const sc of [0, 2]) {
    await p.evaluate(s => { settings.uiScale = s; applyUiScale(); ui.focusedLive = null; switchTab('live', true); }, sc); await sleep(700);
    // ---- channels
    await p.evaluate(() => { const box = document.getElementById('live-chans'); winScroll(box, 0); focusEl(box.children[0]); }); await sleep(120); const c0 = await marks('ch-up', 'ch-down', 'live-chans'); await key('ArrowDown', 25); const c1 = await marks('ch-up', 'ch-down', 'live-chans');
    await p.evaluate(() => { const box = document.getElementById('live-chans'), w = box.__win; winScroll(box, w.list.length - 1); }); await sleep(150); const c2 = await marks('ch-up', 'ch-down', 'live-chans');
    console.log('size ' + sc + ' channels  :', c0, c1, c2); if (c0 !== '-D' || c1 !== 'UD' || c2 !== 'U-') bad('channel list arrows (size ' + sc + ')');
    // ---- categories: whole rows and arrows (a long list of categories is made up for the test)
    const cats = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); const box = document.getElementById('live-cats');
      const keep = box.innerHTML; let html = ''; for (let i = 0; i < 40; i++) html += '<button class="cat" data-focusable data-cat="c' + i + '"><span class="c-name">Categoria ' + i + '</span><span class="c-count">9</span></button>';
      setHtml(box, html); box.__above = null; box.__below = null; fitRows(box, CAT_PITCH, CAT_MARKS['live-cats'], false, true); await wait(80);
      const k = uiScale(), view = () => { const b = box.getBoundingClientRect(), top = b.top + 6 * k, bottom = b.bottom - 6 * k, r = [...box.children].map(e => e.getBoundingClientRect()); return r.filter(x => x.top >= top - 1 && x.bottom <= bottom + 1).length + '/' + r.filter(x => x.bottom > b.top + 1 && x.top < b.bottom - 1 && !(x.top >= top - 1 && x.bottom <= bottom + 1)).length; };
      const m = () => (document.getElementById('lc-up').getBoundingClientRect().width ? 'U' : '-') + (document.getElementById('lc-down').getBoundingClientRect().width ? 'D' : '-');
      const out = { rows: box.__rows, h: [...new Set([...box.children].map(e => Math.round(e.getBoundingClientRect().height / k)))].join(), steps: [view() + m()] };
      focusEl(box.children[0]); for (let i = 0; i < box.__rows + 2; i++) { document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 40, which: 40, bubbles: true })); await wait(50); } out.steps.push(view() + m());
      focusEl(box.children[39]); await wait(60); out.steps.push(view() + m()); out.inScreen = box.getBoundingClientRect().bottom <= innerHeight; out.gap = Math.round((box.parentNode.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom) / k); out.vsChans = Math.round((document.getElementById('live-chans').getBoundingClientRect().bottom - box.getBoundingClientRect().bottom) / k);
      // down on the last category: stops and says so; held key and quick presses never wrap; a separate press does
      const down = rep => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 40, which: 40, bubbles: true, repeat: !!rep })), at = () => Array.prototype.indexOf.call(box.children, document.activeElement), note = () => document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent;
      document.getElementById('toast').classList.add('hidden'); down(); const w1 = at() + '|' + (/aperte/.test(note()) ? 'note' : ''); for (let i = 0; i < 5; i++) down(true); down(); const w2 = at(); await wait(450); down(true); const w3 = at(); await wait(450); down(); await wait(60); out.wrap = [w1, w2, w3, at(), note() === '' ? 'gone' : 'shown', box.__first].join(' ');
      setHtml(box, keep); renderCats('live'); await wait(60); out.afterReal = view(); return out; });
    console.log('size ' + sc + ' categories:', JSON.stringify(cats));
    if (!(+cats.h >= 54 && +cats.h < 62) || cats.gap < 0 || cats.gap > cats.rows || Math.abs(cats.vsChans) > 16 || cats.wrap !== '39|note 39 39 0 gone 0' || cats.rows < 4 || cats.steps[0] !== cats.rows + '/0-D' || cats.steps[1] !== cats.rows + '/0UD' || cats.steps[2] !== cats.rows + '/0U-' || !cats.inScreen || cats.afterReal.slice(-2) !== "/0") bad('category list: whole rows and arrows (size ' + sc + ')');
    // ---- film grid
    await p.evaluate(() => { switchTab('movies', true); }); await sleep(800);
    await p.evaluate(() => { const all = document.querySelector('#vod-cats [data-cat="Todos"]') || document.querySelectorAll('#vod-cats .cat')[4]; all.focus(); }); await key('Enter'); await sleep(900);
    await p.evaluate(() => focusZone('vod-grid')); const g0 = await marks('vg-up', 'vg-down', 'vod-grid'); await key('ArrowDown', 4); const g1 = await marks('vg-up', 'vg-down', 'vod-grid');
    await p.evaluate(() => { const box = document.getElementById('vod-grid'); winScroll(box, box.__win.list.length - 1); }); await sleep(150); const g2 = await marks('vg-up', 'vg-down', 'vod-grid');
    console.log('size ' + sc + ' film grid :', g0, g1, g2); if (g0 !== '-D' || g1 !== 'UD' || g2 !== 'U-') bad('film grid arrows (size ' + sc + ')');
    // a short list shows no arrow
    await p.evaluate(() => { const fav = document.querySelector('#vod-cats .cat:nth-child(2)'); fav.focus(); }); await key('Enter'); await sleep(700); const gs = await marks('vg-up', 'vg-down', 'vod-grid');
    if (gs !== '--') bad('a list that fits shows no arrow (size ' + sc + '): ' + gs);
    // ---- settings
    await p.evaluate(() => { switchTab('settings', true); }); await sleep(500); await p.evaluate(() => { const box = document.getElementById('settings-list'); box.scrollTop = 0; focusEl(box.querySelector('[data-focusable]')); }); await sleep(150); const s0 = await marks('st-up', 'st-down', 'settings-list');
    await key('ArrowDown', 30); await sleep(150); const s1 = await marks('st-up', 'st-down', 'settings-list');
    console.log('size ' + sc + ' settings  :', s0, s1); if (s0 !== '-D' || s1 !== 'U-') bad('settings list arrows (size ' + sc + ')');
  }
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); });

  // ---- notices: no full stop at the end; "…" stays
  const notes = await p.evaluate(() => { const out = []; ['Marcado como assistido.', 'Trocando de qualidade…', 'Não consegui tocar "X" (ERRO). Pode estar fora do ar.', 'Aguarde...'].forEach(t => { toast(t); out.push(document.getElementById('toast').textContent); }); return out; });
  console.log('notices  :', JSON.stringify(notes));
  if (notes[0] !== 'Marcado como assistido' || notes[1] !== 'Trocando de qualidade…' || !/fora do ar$/.test(notes[2]) || notes[3] !== 'Aguarde...') bad('notices must not end with a full stop');

  // ---- hold OK on a season: the whole season watched, again: not watched
  const season = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); switchTab('series', true); await wait(700); openDetail(data.series.items.find(i => /Dark/.test(i.name))); await wait(1100);
    const d = ui.detail, key = d.item.key, s = d.seasonKeys[0], eps = d.seasons[s], chip = document.querySelector('#detail-seasons [data-season="' + s + '"]'); chip.focus();
    const count = () => eps.filter(e => isSeen(key, e.id)).length, hold = async () => { document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 13, which: 13, bubbles: true })); await wait(800); document.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 13, which: 13, bubbles: true })); await wait(200); };
    const out = { n: eps.length, before: count() }; await hold(); out.all = count(); out.ticks = document.querySelectorAll('#detail-episodes .ep.seen').length; out.note = document.getElementById('toast').textContent; out.focus = document.activeElement.getAttribute('data-season') === s; const tick = c => { const i = c.querySelector('.ico'); return !!i && i.getBoundingClientRect().width > 0; }, chips = () => [...document.querySelectorAll('#detail-seasons .season')].map(tick).join(); out.chipAll = chips();
    const other = d.seasons[d.seasonKeys[1]].filter(e => isSeen(key, e.id)).length; await hold(); out.none = count(); out.chipNone = chips(); eps.slice(1).forEach(e => setSeen(key, e.id, true)); renderEpisodes(); out.chipPart = chips(); eps.forEach(e => setSeen(key, e.id, false)); renderEpisodes(); out.note2 = document.getElementById('toast').textContent; out.other = other; closeDetail(); return out; });
  console.log('season   :', JSON.stringify(season));
  if (season.chipAll.indexOf('true') !== 0 || season.chipAll.indexOf('true', 1) > 0 || /true/.test(season.chipNone) || /true/.test(season.chipPart)) bad('season chip shows a tick only when every episode was watched');
  if (season.all !== season.n || season.ticks < 1 || season.none !== 0 || season.other !== 0 || !season.focus || !/marcada como assistida$/.test(season.note) || !/não assistida$/.test(season.note2)) bad('holding OK on a season marks all its episodes');
  // ---- a gradient under a transparent border must start at the border edge (else a strip of another colour shows at the edges)
  const strips = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), out = [];
    const scan = () => document.querySelectorAll('*').forEach(e => { const cs = getComputedStyle(e); if (/gradient/.test(cs.backgroundImage) && parseFloat(cs.borderLeftWidth) > 0 && cs.backgroundOrigin.split(', ').some(o => o !== 'border-box') && /rgba\(0, 0, 0, 0\)|transparent/.test(cs.borderLeftColor)) out.push(e.tagName + '#' + e.id + '.' + e.className); });
    switchTab('live', true); await wait(300); scan(); switchTab('movies', true); await wait(400); scan(); openDetail(data.movies.items[0]); await wait(600); scan(); closeDetail(); switchTab('settings', true); await wait(300); scan(); return out; });
  console.log('strips   :', JSON.stringify(strips)); if (strips.length) bad('gradient strip at the edge of: ' + strips.join(' '));
  // ---- a logo that is imgur's "removed" picture (161x81) is never shown over the video; a real logo is
  const gone = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); const pic = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').fillRect(0, 0, w, h); return c.toDataURL(); };
    switchTab('live', true); await wait(300); const list = getIndex(data.live.items).visible, a = list[0], b = list[1], keepA = a.logo, keepB = b.logo; a.logo = pic(161, 81); b.logo = pic(120, 80);
    const shown = () => { const l = document.getElementById('player-logo'); return l.getBoundingClientRect().width > 0; };
    playItem(a, { full: true, list }); await wait(900); showOverlay('menu'); await wait(300); const removed = shown();
    playItem(b, { full: true, list }); await wait(900); showOverlay('menu'); await wait(300); const real = shown();
    exitFullscreen(); await wait(300); a.logo = keepA; b.logo = keepB; return { removed, real }; });
  console.log('logo     :', JSON.stringify(gone)); if (gone.removed || !gone.real) bad('removed imgur picture shown in fullscreen, or a real logo hidden');
  // ---- fullscreen bar: Up on its top row or Down on its bottom row closes it; in between they only move; a panel stays
  const bar = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), out = {};
    const press = (code, rep) => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: code, which: code, bubbles: true, repeat: !!rep })), open = () => ui.overlay === 'menu';
    switchTab('movies', true); await wait(400); playItem(data.movies.items[0], { full: true }); await wait(1200);
    showOverlay('menu'); await wait(200); focusMenu(''); await wait(60); press(40, true); out.heldStays = open(); press(40); await wait(60); out.downCloses = !open();
    showOverlay('menu'); await wait(200); focusMenu(''); await wait(60); let ups = 0; while (open() && ups < 5) { press(38); await wait(60); ups++; } out.upCloses = !open(); out.ups = ups;
    exitFullscreen(); await wait(300); switchTab('live', true); await wait(300); const list = getIndex(data.live.items).visible; playItem(list[2], { full: true, list }); await wait(1000);
    showOverlay('menu'); await wait(200); focusMenu(''); await wait(60); const ch = player.item.key; ups = 0; while (open() && ups < 5) { press(38); await wait(60); ups++; } out.liveUpCloses = !open(); out.sameChannel = player.item.key === ch;
    showOverlay('menu'); await wait(200); focusMenu(''); await wait(60); const b = document.querySelector('#player-menu [data-focusable]'); b.click(); await wait(250); out.panel = !!ui.panel; if (ui.panel) { for (let i = 0; i < 12; i++) { press(38); await wait(30); } for (let i = 0; i < 12; i++) { press(40); await wait(30); } out.panelKeeps = open(); }
    exitFullscreen(); await wait(300); return out; });
  console.log('bar      :', JSON.stringify(bar));
  if (!bar.heldStays || !bar.downCloses || !bar.upCloses || bar.ups < 2 || !bar.liveUpCloses || !bar.sameChannel || (bar.panel && !bar.panelKeeps)) bad('fullscreen bar: Up at the top / Down at the bottom close it');
  // ---- "Dados do provedor": says how episodes arrive; after a series was opened, lists the fields received, never an address
  const diag = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), body = () => document.getElementById('diag-body').textContent;
    ui.seriesFields = null; openDiag(); await wait(150); const before = body(); closeDiag(); data.infoCache = {};
    switchTab('series', true); await wait(400); const it = data.series.items.find(i => /Dark/.test(i.name)); const real = apiGet;
    apiGet = function () { return real.apply(null, arguments).then(res => { if (res && res.episodes) { const k = Object.keys(res.episodes)[0]; res.episodes[k][0].direct_source = 'http://host.example/series/USER/PASSWORD/1.mkv'; res.episodes[k][0].info = Object.assign({ movie_image: 'https://img.example/a.jpg', plot: 'x'.repeat(200) }, res.episodes[k][0].info); } return res; }); };
    openDetail(it); await wait(1300); apiGet = real; closeDetail(); openDiag(); await wait(150); const after = body(); closeDiag();
    return { before: /Abra uma série/.test(before), fields: /primeiro episódio/.test(after) && /episode_num/.test(after) && /container_extension/.test(after) && /direct_source: \(endereço, oculto\)/.test(after), noAddress: !/PASSWORD|host\.example|img\.example|segredo/.test(after), short: !/x{70}/.test(after) }; });
  console.log('diag     :', JSON.stringify(diag)); if (!diag.before || !diag.fields || !diag.noAddress || !diag.short) bad('provider data: episode fields listed without addresses');
  // ---- home banner: plain until the film's own wide picture has loaded (never the cover, never the previous film's, never an empty image)
  const hero = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), img = document.getElementById('hero-img'), shown = () => getComputedStyle(img).visibility === 'visible' && img.classList.contains('on');
    data.infoCache = {}; const list = getIndex(data.movies.items).visible, a = list[3], b = list[4], c = list[5]; [a, b, c].forEach(i => { i.backdrop = ''; });
    const real = apiGet; apiGet = function (action) { const args = arguments; return real.apply(null, args).then(res => { if (action === 'get_vod_info' && ui.heroItem === c && res && res.info) res.info.backdrop_path = []; return res; }); };
    switchTab('movies', true); await wait(500); setHero(a); await wait(1200); const first = shown() && !!a.backdrop;
    setHero(b); await wait(40); const during = shown(), cover = img.getAttribute('src') === b.logo, sk = document.getElementById('hero').classList.contains('loading') && /gradient/.test(getComputedStyle(document.getElementById('hero-plot')).backgroundImage) && getComputedStyle(document.getElementById('hero'), '::before').content === 'none'; await wait(1200); const second = shown(), skGone = !document.getElementById('hero').classList.contains('loading');
    setHero(c); await wait(1200); const none = shown(), box = getComputedStyle(img).visibility; setHero(a); await wait(250); const again = shown(); apiGet = real; return { first, during, cover, second, none, box, again, sk, skGone }; });
  console.log('banner   :', JSON.stringify(hero)); if (!hero.first || hero.during || hero.cover || !hero.second || hero.none || hero.box !== 'hidden' || !hero.again || !hero.sk || !hero.skGone) bad('home banner picture');
  // ---- channel sheet: the line before "Legendado" sits midway between the two buttons
  const sep = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); switchTab('live', true); await wait(300);
    const ch = getIndex(data.live.items).visible.find(c => c.variants && hasBothAudios(c)); if (!ch) return null; const row = ensureLiveRendered(ch); focusEl(row); await wait(500);
    const b = document.querySelector('#info-quals .qchip.audio'), prev = b.previousElementSibling.getBoundingClientRect(), r = b.getBoundingClientRect(), k = uiScale();
    const left = parseFloat(getComputedStyle(b, '::before').left), w = parseFloat(getComputedStyle(b, '::before').width), line = r.left / k + parseFloat(getComputedStyle(b).borderLeftWidth) + left;
    return { before: Math.round((line - prev.right / k) * 10) / 10, after: Math.round((r.left / k - line - w) * 10) / 10 }; });
  console.log('separator:', JSON.stringify(sep)); if (!sep || Math.abs(sep.before - sep.after) > 0.6 || sep.before < 8) bad('line before "Legendado" must be centred between the buttons');
  // ---- seasons: the line under the chips, the season's own cover, new episodes marked until watched; the series sampler
  const fresh = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), q = s => document.querySelector(s), line = () => [q('.si-air').textContent, q('.si-new') ? q('.si-new').textContent : '', q('.si-count').textContent].join('|');
    data.infoCache = {}; switchTab('series', true); await wait(400); const it = data.series.items.find(i => /Dark/.test(i.name)); openDetail(it); await wait(1300);
    const d = ui.detail, out = { line1: line(), chips: [...document.querySelectorAll('#detail-seasons .season')].map(c => c.classList.contains('fresh')).join(), tagsS1: document.querySelectorAll('#detail-episodes .ep-new').length, poster1: q('#detail-poster').getAttribute('src') };
    out.plot1 = q('#detail-plot').textContent;
    d.season = d.seasonKeys[1]; renderEpisodes(); await wait(100); out.line2 = line(); out.poster2 = q('#detail-poster').getAttribute('src'); out.plot2 = q('#detail-plot').textContent;
    d.season = d.seasonKeys[2]; renderEpisodes(); await wait(100); out.line3 = line(); out.tagsS3 = document.querySelectorAll('#detail-episodes .ep-new').length; out.poster3 = q('#detail-poster').getAttribute('src');
    const rows = Math.round(q('#detail-episodes').getBoundingClientRect().height); d.seasons[d.season].forEach(e => setSeen(it.key, e.id, true)); renderEpisodes(); await wait(80);
    out.afterSeen = document.querySelectorAll('#detail-episodes .ep-new').length + '|' + line() + '|' + q('#detail-seasons .season:nth-child(3)').classList.contains('fresh'); out.sameHeight = rows === Math.round(q('#detail-episodes').getBoundingClientRect().height);
    d.seasons[d.season].forEach(e => setSeen(it.key, e.id, false));
    // the fullscreen episodes panel marks the same new episodes and their season
    playEpisode(d.seasonKeys[2], 0, 0); await wait(1200); showOverlay('menu'); await wait(200); openEpisodesPanel(d.seasonKeys[2]); await wait(300);
    out.panel = document.querySelectorAll('#panel-body .ep-new').length + '|' + [...document.querySelectorAll('#panel-head .season')].map(c => c.classList.contains('fresh')).join(); exitFullscreen(); await wait(400); renderEpisodes(); await wait(80);
    // Back on an episode goes to the season chips; Back there leaves the page
    focusEl(document.querySelectorAll('#detail-episodes .ep')[5]); goBack(); out.backToChip = document.activeElement.classList.contains('season') && document.activeElement.classList.contains('active') && !!ui.detail; goBack(); out.backLeaves = !ui.detail;
    switchTab('settings', true); await wait(300); q('#set-survey').click(); for (let i = 0; i < 80 && ui.surveyBusy; i++) await wait(250); await wait(200);
    const body = document.getElementById('diag-body').textContent; out.survey = /Amostra: \d+ séries/.test(body) && /Episódio com sinopse: \d+ de \d+ \(50%\)/.test(body) && /Episódio com legendas: 0 de/.test(body) && /Temporada com capa própria: \d+ de \d+ \(50%\)/.test(body); out.open = !document.getElementById('diag').classList.contains('hidden'); closeDiag(); return out; });
  console.log('seasons  :', JSON.stringify(fresh));
  if (fresh.line1 !== "estreou em 01/12/2017||8 episódios" || fresh.chips !== 'false,false,true' || fresh.tagsS1 !== 0 || !/21\/06\/2019/.test(fresh.line2) || !/poster3/.test(fresh.poster2) || fresh.poster1 === fresh.poster2 || fresh.poster3 !== fresh.poster1
    || fresh.line3 !== '|2 novos|8 episódios' || fresh.tagsS3 !== 2 || fresh.afterSeen !== '0|||8 episódios|false' || !fresh.sameHeight || !fresh.survey || !fresh.open || !/vinda da API/.test(fresh.plot1) || fresh.plot2 !== 'A segunda temporada, contada pelo provedor.' || !fresh.backToChip || !fresh.backLeaves || fresh.panel !== '2|false,false,true') bad('season line, season cover, new episodes or the series sampler');
  // ---- every unfinished episode keeps its own stopping point: bar + time left on its row, and it resumes from there
  const parts = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), out = {};
    switchTab('series', true); await wait(400); const it = data.series.items.find(i => /Dark/.test(i.name)); delete resume.series[it.key]; openDetail(it); await wait(1300);
    const d = ui.detail, s1 = d.seasonKeys[0], s2 = d.seasonKeys[1], a = d.seasons[s1][2], b = d.seasons[s2][4];
    const watch = async (season, index, ms) => { playEpisode(season, index, 0); await wait(1200); __av.setPos(ms); await wait(400); saveResume(); exitFullscreen(); await wait(500); };
    await watch(s1, 2, 600000); await watch(s2, 4, 900000);
    const r = resume.series[it.key]; out.kept = !!(r.p && r.p[a.id] && r.p[b.id]) && Math.abs(r.p[a.id][0] - 600) <= 3 && String(r.ep) === String(b.id);
    d.season = s1; renderEpisodes(); await wait(100); const rowA = document.querySelectorAll('#detail-episodes .ep')[2];
    out.rowA = rowA.classList.contains('part') && !!rowA.querySelector('.ep-bar') && /^faltam \d+ min$/.test(rowA.querySelector('.d').textContent) && document.querySelectorAll('#detail-episodes .ep.part').length === 1;
    out.bar = Math.round(rowA.querySelector('.ep-bar').getBoundingClientRect().width / rowA.getBoundingClientRect().width * 100) === Math.round(600 / r.p[a.id][1] * 100);
    d.season = s2; renderEpisodes(); await wait(100); out.rowB = document.querySelectorAll('#detail-episodes .ep')[4].classList.contains('part');
    d.season = s1; renderEpisodes(); await wait(100); focusEl(document.querySelectorAll('#detail-episodes .ep')[2]); document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 13, which: 13, bubbles: true })); document.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 13, which: 13, bubbles: true })); await wait(1300); out.resumes = Math.abs(player.pos - 600000) < 20000 && String(player.item.id) === String(a.id); exitFullscreen(); await wait(400);
    setSeen(it.key, a.id, true); out.seenClears = !resume.series[it.key].p[a.id]; setSeen(it.key, a.id, false);
    const big = resume.series[it.key].p; for (let i = 0; i < 40; i++) big['x' + i] = [100, 1000]; playEpisode(s1, 0, 0); await wait(1200); __av.setPos(300000); await wait(400); saveResume(); out.capped = Object.keys(resume.series[it.key].p).length <= 41; exitFullscreen(); await wait(400);
    delete resume.series[it.key]; saveJson(LS_RESUME, resume); closeDetail(); return out; });
  console.log('parts    :', JSON.stringify(parts)); if (!parts.kept || !parts.rowA || !parts.bar || !parts.rowB || !parts.resumes || !parts.seenClears || !parts.capped) bad('per-episode stopping points');
  // ---- the episode under the cursor takes the synopsis' place (heading, picture, synopsis); the spoiler setting keeps pictures of unwatched episodes away
  const epi = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), q = s => document.querySelector(s), on = () => q('#detail').classList.contains('ep-info'), out = {};
    data.infoCache = {}; out.offAtFirst = settings.hideEpImages === false; switchTab('series', true); await wait(400); const it = data.series.items.find(i => /Dark/.test(i.name)); openDetail(it); await wait(1300);
    const rows = () => document.querySelectorAll('#detail-episodes .ep'), img = q('#de-img'), d = ui.detail, eps = d.seasons[d.season]; eps.forEach(e => setSeen(it.key, e.id, false)); renderEpisodes(); await wait(80);
    out.before = !on() && getComputedStyle(q('#detail-plot')).display !== 'none';
    // nothing on the page may move when an episode takes the synopsis' place, whatever the lengths
    const spots = () => ['#detail-facts', '#detail-series', '#detail-similar-wrap', '#detail-actions', '#detail-poster-wrap'].map(s => { const r = q(s).getBoundingClientRect(); return Math.round(r.top) + ':' + Math.round(r.height); }).join(' ');
    const long = 'Texto bem comprido para ocupar muitas linhas da sinopse. '.repeat(14); d.plot = long; seasonPlot(); eps[0].plot = long; const s0 = spots();
    const cut = el => el.scrollHeight - el.clientHeight; out.plotFits = q('#detail-syn').scrollHeight <= q('#detail-syn').clientHeight + 1 && cut(q('#detail-plot')) > 0;
    out.sameHeights = Math.round(q('#detail-poster-wrap').getBoundingClientRect().height) === Math.round(q('.detail-main').getBoundingClientRect().height);
    focusEl(q('#detail-seasons .season')); img.__src = ''; img.removeAttribute('src'); await wait(40);
    epPics.clear(); eps[0].image += '?first=' + Date.now(); focusEl(rows()[0]); await wait(60); out.head = q('#de-head').textContent + ' | ' + q('#de-sub').textContent; out.plot = q('#de-plot').textContent; out.shown = on() && getComputedStyle(q('#detail-plot')).display === 'none'; out.notYet = !img.getAttribute('src');
    out.still = spots() === s0; out.epFits = q('#detail-syn').scrollHeight <= q('#detail-syn').clientHeight + 1 && q('#detail-ep').getBoundingClientRect().bottom <= q('#detail-syn').getBoundingClientRect().bottom + 1;
    await wait(700); out.picture = img.classList.contains('ok') && /backdrop/.test(img.getAttribute('src')) && !q('#detail-ep').classList.contains('secret') && getComputedStyle(q('.de-secret')).display === 'none';
    focusEl(rows()[1]); await wait(60); out.plain = !on(); out.stillAfter = spots() === s0;                                   // this episode has nothing to show
    focusEl(rows()[2]); await wait(60); out.third = on() && /^T1 E3/.test(q('#de-head').textContent) && !/★/.test(q('#de-sub').textContent);
    focusEl(q('#detail-seasons .season')); await wait(60); out.left = !on();
    // picture box: always 16:9 and filled by the picture, whatever its shape; a placeholder while it comes; a mark when there is none or it fails
    const box = q('#detail-ep'), pic = q('.de-pic'), cls = n => box.classList.contains(n), shape = () => { const r = pic.getBoundingClientRect(); return Math.abs(r.width / r.height - 16 / 9) < 0.02; };
    focusEl(rows()[2]); await wait(700); out.shape = shape() && getComputedStyle(img).objectFit === 'cover' && Math.abs(img.getBoundingClientRect().width - pic.getBoundingClientRect().width) < 1 && Math.abs(img.getBoundingClientRect().height - pic.getBoundingClientRect().height) < 1;
    const keepHead = Math.round(q('#de-head').getBoundingClientRect().left);
    eps[6].image = '/nope/none-such.jpg?x=' + Date.now(); focusEl(rows()[6]); await wait(60); out.waiting = cls('loading') && !cls('noimg') && !img.classList.contains('ok') && /rgba/.test(getComputedStyle(pic).backgroundColor);
    await wait(900); out.failed = cls('noimg') && !cls('loading') && getComputedStyle(q('.de-none')).display !== 'none' && getComputedStyle(pic).display !== 'none' && Math.round(q('#de-head').getBoundingClientRect().left) === keepHead && shape();
    eps[4].image = ''; focusEl(rows()[4]); await wait(60); out.none = cls('noimg') && getComputedStyle(q('.de-none')).display !== 'none' && q('.de-none small').textContent === 'sem imagem'; eps[4].image = eps[2].image;
    // a picture already shown comes back at once (no wait, no placeholder), and the one below was fetched ahead
    focusEl(rows()[2]); await wait(900); focusEl(rows()[0]); await wait(900); focusEl(rows()[2]); out.instant = img.classList.contains('ok') && !cls('loading') && /backdrop/.test(img.getAttribute('src')) && epPics.size >= 1 && epPics.size <= EP_PICS;
    // another season with another cover: cover and synopsis are placeholders until the new cover is in, never the old cover
    const pg = q('#detail'), poster = q('#detail-poster'), s3 = d.seasonKeys[2]; d.seasonAbout[s3] = Object.assign({}, d.seasonAbout[s3], { cover: '/img/poster5.svg?n=' + Date.now() });
    const s1 = d.season; focusEl(q('#detail-play')); await wait(60); d.season = s3; renderEpisodes(); out.coverWaits = pg.classList.contains('season-load') && getComputedStyle(poster).visibility === 'hidden' && getComputedStyle(q('#detail-plot')).visibility === 'hidden' && /gradient/.test(getComputedStyle(q('#detail-syn')).backgroundImage);
    await wait(900); out.coverIn = !pg.classList.contains('season-load') && /poster5/.test(poster.getAttribute('src')) && getComputedStyle(poster).visibility === 'visible' && getComputedStyle(q('#detail-plot')).visibility === 'visible';
    d.season = s1; renderEpisodes(); await wait(500);
    settings.hideEpImages = true; img.__src = ''; img.removeAttribute('src'); focusEl(rows()[4]); await wait(700); out.secret = q('#detail-ep').classList.contains('secret') && !img.getAttribute('src') && getComputedStyle(q('.de-secret')).display !== 'none' && /escondida/.test(q('.de-secret').textContent);
    setSeen(it.key, eps[4].id, true); focusEl(rows()[2]); await wait(60); focusEl(rows()[4]); await wait(700); out.seenShows = !q('#detail-ep').classList.contains('secret') && img.classList.contains('ok');
    setSeen(it.key, eps[4].id, false); settings.hideEpImages = false; closeDetail();
    switchTab('settings', true); await wait(300); const b = q('#set-epimg'), v = () => q('#set-epimg-value').textContent; const v0 = v(); b.click(); await wait(80); const v1 = v(), saved = settings.hideEpImages; b.click(); await wait(80); out.setting = v0 === 'Desligado' && v1 === 'Ligado' && saved === true && settings.hideEpImages === false; return out; });
  console.log('episode  :', JSON.stringify(epi));
  if (!epi.before || !epi.offAtFirst || !epi.shape || !epi.waiting || !epi.failed || !epi.none || !epi.instant || !epi.coverWaits || !epi.coverIn || !epi.plotFits || !epi.sameHeights || !epi.still || !epi.epFits || !epi.stillAfter || epi.head !== 'T1 E1  ·  Capítulo 1 | 01/12/2017  ·  ★ 8,4' || !/^Texto bem comprido/.test(epi.plot) || !epi.shown || !epi.notYet || !epi.picture || !epi.plain || !epi.third || !epi.left || !epi.secret || !epi.seenShows || !epi.setting) bad('episode under the cursor: synopsis, picture, spoiler setting');
  // ---- what the app remembers is capped: the oldest titles go, and the progress file stays small enough to write every 5 s
  const caps = await p.evaluate(() => { const keepR = JSON.stringify(resume), keepS = JSON.stringify(seen), keepW = JSON.stringify(watched), out = {};
    for (let i = 0; i < KEEP.resume + 60; i++) { const parts = {}; for (let e = 0; e < EP_PARTS; e++) parts['90000' + e] = [1234, 3370]; resume.series['s' + i] = { ep: '1', season: '1', num: 1, pos: 1, dur: 2, t: i, p: parts }; resume.movie['m' + i] = { pos: 1, dur: 2, t: i }; }
    capResume(); out.series = Object.keys(resume.series).length; out.movie = Object.keys(resume.movie).length; out.oldestGone = !resume.series.s0 && !!resume.series['s' + (KEEP.resume + 59)]; out.kb = Math.round(JSON.stringify(resume).length / 1024);
    const t0 = performance.now(); JSON.stringify(resume); out.ms = Math.round(performance.now() - t0);
    for (let i = 0; i < KEEP.seen + 30; i++) seen['x' + i] = { t: i, e: { a: 1 } }; setSeen('x-last', 'a', true); out.seen = Object.keys(seen).length;
    Object.keys(resume.series).forEach(k => { delete resume.series[k]; }); Object.keys(resume.movie).forEach(k => { delete resume.movie[k]; }); Object.assign(resume, JSON.parse(keepR));
    Object.keys(seen).forEach(k => { delete seen[k]; }); Object.assign(seen, JSON.parse(keepS)); Object.keys(watched).forEach(k => { delete watched[k]; }); Object.assign(watched, JSON.parse(keepW));
    saveJson(LS_RESUME, resume); saveJson(LS_SEEN, seen); return out; });
  console.log('caps     :', JSON.stringify(caps)); if (caps.series !== 800 || caps.movie !== 800 || !caps.oldestGone || caps.kb > 1000 || caps.ms > 60 || caps.seen > 611) bad('limits of what the app remembers');
  console.log('errs', errs, await p.evaluate(() => ui.lastError || ''));
  await b.close();
  if (errs.length) process.exit(1);
})();
