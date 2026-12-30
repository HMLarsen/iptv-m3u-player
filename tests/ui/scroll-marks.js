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

  // ---- over the video: the list of channels and the programmes show whole rows only, with their arrows
  for (const sc of [0, 1, 2]) {
    const look = () => p.evaluate(() => { const b = document.getElementById('panel-body'), B = b.getBoundingClientRect(), on = id => !document.getElementById(id).classList.contains('hidden'), f = document.activeElement.getBoundingClientRect();
      const r = [...b.children].map(e => e.getBoundingClientRect());
      return { cut: r.filter(x => (x.top < B.top - 1 && x.bottom > B.top + 2) || (x.bottom > B.bottom + 1 && x.top < B.bottom - 2)).length, one: new Set(r.map(x => Math.round(x.height / uiScale()))).size, seen: b.contains(document.activeElement) && f.top >= B.top && f.bottom <= B.bottom, marks: (on('pep-up') ? 'U' : '-') + (on('pep-down') ? 'D' : '-') }; });
    const good = (v, marks) => !v.cut && v.one === 1 && v.seen && v.marks === marks;
    await p.evaluate(s => { settings.uiScale = s; applyUiScale(); switchTab('live', true); ui.live.cat = CAT_ALL; renderLiveList(false); playItem(ui.live.list[40], { full: true, list: ui.live.list }); }, sc); await sleep(700);
    await p.evaluate(() => { hideOverlay(); openChannelPanel(); }); await sleep(120); const open = await look(); await key('ArrowDown', 9); const down = await look(); await key('ArrowUp', 14); const up = await look();
    console.log('size ' + sc + ' channel panel:', JSON.stringify([open, down, up])); if (![open, down, up].every(v => good(v, 'UD'))) bad('channel list over the video: a row is cut or an arrow is missing (size ' + sc + ')');
    await p.evaluate(() => { closePanel(); const t = Date.now(), mk = i => ({ title: 'Programa ' + i + (i % 3 ? '' : ' com um nome bem comprido que não cabe na linha'), start: new Date(t - 600000 + i * 3600000), stop: new Date(t + 3000000 + i * 3600000), desc: '' });
      window.__epg = getEpg; getEpg = (item, cb) => cb({ now: mk(0), upcoming: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(mk) }); menuAction('guide'); }); await sleep(120);
    const g0 = await look(); await key('ArrowDown', 11); const g1 = await look(); await key('ArrowUp', 11); const g2 = await look();
    console.log('size ' + sc + ' programmes   :', JSON.stringify([g0, g1, g2])); if (!good(g0, '-D') || !good(g1, 'U-') || !good(g2, '-D')) bad('programmes over the video: a row is cut or an arrow is missing (size ' + sc + ')');
    await p.evaluate(() => { getEpg = window.__epg; closePanel(); exitFullscreen(); stopVideo(); }); await sleep(200);
  }
  // ---- a reminder answered over the video (a channel, a film) draws the channel list where nobody sees it: on the
  // way out it must stand as if it had been opened by hand: same rows, arrows at the middle of the list, same preview
  for (const sc of [0, 1, 2]) {
    const place = () => p.evaluate(() => { const r = id => { const q = document.getElementById(id).getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map(Math.round).join(); }, box = document.getElementById('live-chans');
      return { box: r('live-chans'), pitch: box.__win.pitch, rows: box.__win.rows, up: r('ch-up'), down: r('ch-down'), cats: r('live-cats'), preview: r('preview'), focus: document.activeElement.getAttribute('data-key') === player.item.key, video: r('avplayer') }; });
    await p.evaluate(s => { settings.uiScale = s; applyUiScale(); switchTab('live', true); const f = getIndex(data.live.items).visible.filter(isFav); gotoChannel(f[20], false); }, sc); await sleep(500);
    await p.evaluate(() => { const box = document.getElementById('live-chans'); winScroll(box, 14); }); const byHand = await place();
    for (const from of ['channel', 'film']) {
      await p.evaluate(from => { const f = getIndex(data.live.items).visible.filter(isFav);
        if (from === 'film') { switchTab('movies', true); const m = getIndex(data.movies.items).visible[3]; openDetail(m); playItem(m, { full: true }); } else playItem(f[0], { full: true, list: f }); }, from); await sleep(500);
      await p.evaluate(() => { gotoChannel(getIndex(data.live.items).visible.filter(isFav)[20], true); }); await sleep(500); await p.evaluate(() => exitFullscreen()); await sleep(200);
      await p.evaluate(() => { const box = document.getElementById('live-chans'); winScroll(box, 14); }); const after = await place();
      console.log('size ' + sc + ' reminder from a ' + from + ':', JSON.stringify(after)); if (JSON.stringify(after) !== JSON.stringify(byHand)) bad('channel list out of place after a reminder over a ' + from + ' (size ' + sc + '), by hand: ' + JSON.stringify(byHand));
    }
  }
  await p.evaluate(() => { stopVideo(); });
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
      const down = rep => { if (!rep) document.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 40, which: 40, bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 40, which: 40, bubbles: true, repeat: !!rep })); }, at = () => Array.prototype.indexOf.call(box.children, document.activeElement), note = () => document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent;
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
    const press = (code, rep) => { if (!rep) document.dispatchEvent(new KeyboardEvent('keyup', { keyCode: code, which: code, bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: code, which: code, bubbles: true, repeat: !!rep })); }, open = () => ui.overlay === 'menu';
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
  // ---- the series sampler of the settings
  const survey = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); switchTab('settings', true); await wait(300); document.getElementById('set-survey').click(); for (let i = 0; i < 80 && ui.surveyBusy; i++) await wait(250); await wait(200);
    const body = document.getElementById('diag-body').textContent, out = { text: /Amostra: \d+ séries/.test(body) && /Episódio com sinopse: \d+ de \d+/.test(body) && /Episódio com legendas: 0 de/.test(body) && /Temporada com capa própria: \d+ de \d+/.test(body), open: !document.getElementById('diag').classList.contains('hidden') }; closeDiag(); return out; });
  console.log('survey   :', JSON.stringify(survey)); if (!survey.text || !survey.open) bad('the series sampler');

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
