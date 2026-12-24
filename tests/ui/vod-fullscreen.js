// Film and episode in fullscreen: the same lines for both, the episode list, the About panel,
// and a menu that fits at the three interface sizes.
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
  const key = async (k, n = 1) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(90); } };
  const lines = () => p.evaluate(() => {
    const vis = id => { const e = document.getElementById(id); return !!e && !e.classList.contains('hidden') && e.getBoundingClientRect().width > 0; };
    const chip = document.getElementById('player-chan').getBoundingClientRect(), clock = document.getElementById('player-clock').getBoundingClientRect();
    return { chip: vis('player-chan') ? document.getElementById('player-chan-name').textContent : null, chipLeft: Math.round(chip.left), clockRight: Math.round(innerWidth - clock.right),
      name: vis('player-name') ? document.getElementById('player-name').textContent : null, nameLeft: Math.round(document.getElementById('player-name').getBoundingClientRect().left), facts: (document.querySelector('#player-menu .pinfo') || {}).textContent || '', year: (() => { const b = player.item.series || player.item, c = data.infoCache[currentVariant(b).key], i = (c && c.info) || {}; return +b.year > 1800 ? String(b.year) : String(i.releasedate || i.releaseDate || i.release_date || '').slice(0, 4); })(), ep: vis('player-ep') ? document.getElementById('player-ep').textContent : null, sub: document.getElementById('player-sub').textContent, logo: vis('player-logo') };
  });
  const fits = () => p.evaluate(() => {
    const m = document.getElementById('player-menu'), rows = new Set([...m.children].map(x => { const r = x.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 20); }));
    return { over: m.scrollWidth - m.clientWidth, last: Math.round(innerWidth - m.lastElementChild.getBoundingClientRect().right), rows: rows.size, tight: m.classList.contains('tight'), n: m.children.length };
  });
  const about = () => p.evaluate(() => {
    const body = document.getElementById('panel-body'), panel = document.getElementById('player-panel').getBoundingClientRect(), bar = document.getElementById('pbar').getBoundingClientRect(), clock = document.getElementById('player-clock').getBoundingClientRect();
    return { cut: body.scrollHeight - body.clientHeight, overBar: Math.round(panel.bottom - bar.top), underClock: Math.round(panel.top - clock.bottom), right: Math.round(innerWidth - panel.right),
      plotLines: Math.round(body.querySelector('.ab-plot').getBoundingClientRect().height / parseFloat(getComputedStyle(body.querySelector('.ab-plot')).lineHeight) / uiScale()),
      title: body.querySelector('.ab-title').textContent, rows: [...body.querySelectorAll('.ab-h')].map(x => x.textContent), pillsCut: [...body.querySelectorAll('.ab-pills')].some(x => x.getBoundingClientRect().right > panel.right) };
  });

  for (const sc of [0, 1, 2]) {
    // ---- film
    await p.evaluate(async s => { const wait = ms => new Promise(r => setTimeout(r, ms));
      settings.uiScale = s; applyUiScale(); switchTab('movies', true); await wait(500);
      const film = getIndex(data.movies.items).visible[5]; openDetail(film); await wait(800);
      // a long synopsis and many names: the panel must still fit
      const info = data.infoCache[currentVariant(film).key]; if (info && info.info) { info.info.plot = 'Uma sinopse comprida para ocupar várias linhas do painel. '.repeat(12); info.info.cast = 'Ana Maria Silva Santos, João Pedro Souza Lima, Carla Dias Prado, Pedro Lima, Marta Rocha, Luís Prado'; }
      document.getElementById('detail-play').click(); await wait(1200); __av.setPos(1500000); showOverlay('menu'); await wait(900); }, sc);
    const fl = await lines(), fm = await fits();
    console.log('size ' + sc + ' film   :', JSON.stringify(fl), JSON.stringify(fm));
    const filmName = await p.evaluate(() => player.item.name);
    if (fl.chip !== null || fl.name !== filmName || fl.ep !== null || fl.logo) bad('film fullscreen: no chip at the top left, title as the big line (size ' + sc + ')');
    if (!(+fl.year > 1800) || fl.facts.indexOf(fl.year) !== 0) bad('film fullscreen: the year is text in the bottom row (size ' + sc + '): ' + fl.facts);
    if (!/^termina às \d\d:\d\d$/.test(fl.sub)) bad('film fullscreen: no end time under the name (size ' + sc + ')');
    if (fl.nameLeft > 50 * (sc === 2 ? 1.15 : 1) || fl.clockRight < 0 || Math.abs(fl.clockRight - fl.nameLeft) > 1 || Math.abs(fm.last - fl.nameLeft) > 6) bad('film fullscreen: name left / clock right (size ' + sc + ')');
    if (fm.over > 1 || fm.last < 0 || fm.rows !== 1) bad('film menu does not fit (size ' + sc + ')');
    await p.evaluate(() => menuAction('about')); await sleep(300);
    const fa = await about(); console.log('size ' + sc + ' about  :', JSON.stringify(fa));
    if (fa.cut > 1 || fa.overBar > 0 || fa.underClock < 0 || fa.right < 0 || fa.pillsCut) bad('About panel is cut or covers the bar (film, size ' + sc + ')');
    if (fa.plotLines < 2 || fa.plotLines > 4 || fa.rows.join() !== 'Gêneros,Direção,Elenco') bad('About panel content (film, size ' + sc + '): ' + JSON.stringify(fa));
    if (sc === 0) await p.screenshot({ path: __dirname + '/out/vod-fullscreen-film-about.jpg', type: 'jpeg', quality: 72 });
    await key('Escape'); await sleep(200);
    if (await p.evaluate(() => ui.panel || !player.item)) bad('Back must close only the About panel');
    await p.evaluate(() => menuAction('pause')); await sleep(300);
    if ((await lines()).sub !== 'Pausado') bad('paused film must say so under the name');
    await p.evaluate(() => { menuAction('pause'); hideOverlay(); exitFullscreen(); stopVideo(); closeDetail(); }); await sleep(400);

    // ---- episode
    await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms));
      switchTab('series', true); await wait(700); openDetail(data.series.items.find(i => /Dark/.test(i.name)) || data.series.items[0]); await wait(1000);
      playEpisode(ui.detail.seasonKeys[0], 0, 0); await wait(1200); showOverlay('menu'); await wait(900); });
    const el = await lines(), em = await fits();
    console.log('size ' + sc + ' episode:', JSON.stringify(el), JSON.stringify(em));
    const serie = await p.evaluate(() => ui.detail.item.name);
    if (el.chip !== null || (+el.year > 1800 && el.facts.indexOf(el.year) !== 0) || el.name !== serie || !/^T\d+ E\d+/.test(el.ep || '') || !/^termina às/.test(el.sub)) bad('episode fullscreen: series as the big line, episode under it, end time below (size ' + sc + ')');
    if (em.over > 1 || em.last < 0 || em.rows !== 1) bad('episode menu does not fit (size ' + sc + '): ' + JSON.stringify(em));
    // ---- the row holds text buttons for panels and icon buttons at the right; pausing or changing the format moves nothing
    const still = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms));
      const snap = () => { const m = document.getElementById('player-menu'); return JSON.stringify([m.classList.contains('tight')].concat([...m.children].map(x => { const r = x.getBoundingClientRect(); return [x.getAttribute('data-action'), Math.round(r.left), Math.round(r.width), Math.round(r.height)]; }))); };
      const first = snap(), moved = [], notes = [], icons = [];
      const pp = document.getElementById('ppause'), pr = pp.getBoundingClientRect(), pos = document.getElementById('player-pos').getBoundingClientRect(), bar = document.getElementById('pbar').getBoundingClientRect();
      const step = async (what, fn) => { fn(); await wait(350); showOverlay('menu'); await wait(150); if (snap() !== first) moved.push(what + ' ' + snap()); icons.push(pp.getAttribute('aria-label')); notes.push(document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent); };
      await step('pause', () => menuAction('pause')); await step('continue', () => menuAction('pause'));
      for (let i = 0; i < 3; i++) await step('format ' + i, () => menuAction('aspect'));
      const asp = document.querySelector('#player-menu [data-action="aspect"]');
      return { first, moved, icons, notes, pauseLeft: pr.right <= pos.left && pos.right <= bar.left && pr.width > 30, barMoved: Math.round(document.getElementById('pbar').getBoundingClientRect().left - bar.left),
        aspectIcon: !!asp.querySelector('svg') && !asp.textContent.trim() && /Formato/.test(asp.getAttribute('aria-label')), texts: [...document.getElementById('player-menu').children].map(x => x.textContent.trim()).join('|') }; });
    console.log('size ' + sc + ' still  :', still.moved.length, 'moves', JSON.stringify(still.icons), JSON.stringify(still.notes.slice(2)), still.texts);
    if (still.moved.length || still.barMoved) bad('fullscreen row moved when pausing or changing the format (size ' + sc + '): ' + still.first + ' -> ' + still.moved[0]);
    if (still.icons[0] !== 'Continuar' || still.icons[1] !== 'Pausar' || !still.pauseLeft) bad('play/pause icon button left of the time (size ' + sc + ')');
    if (!still.aspectIcon || new Set(still.notes.slice(2)).size !== 3 || !/^Formato: /.test(still.notes[2])) bad('format is an icon button and a notice names the new format (size ' + sc + ')');
    if (/Pausar|Continuar|Formato/.test(still.texts)) bad('pause and format must not be text buttons in the row (size ' + sc + ')');
    const labels = await p.evaluate(() => [...document.getElementById('player-menu').children].map(x => x.getAttribute('data-action')));
    if (labels.slice(0, 3).join() !== 'next,audio,episodes' || labels.slice(-3).join() !== 'aspect,fav,signal' || labels.indexOf('signal') !== labels.length - 1 || labels.filter(x => !x).length > 1 || !/Áudio: /.test(el.facts)) bad('episode menu order: ' + labels.join());
    // remote: Left from the first button reaches play/pause, OK toggles it, Right goes to the bar, Down back to the row
    await p.evaluate(() => document.querySelector('#player-menu button').focus()); await key('ArrowLeft'); const z1 = await p.evaluate(() => document.activeElement.id);
    await key('Enter'); await sleep(300); const pz = await p.evaluate(() => player.paused); await key('Enter'); await sleep(300); const pz2 = await p.evaluate(() => player.paused + '/' + document.activeElement.id);
    await key('ArrowRight'); const z2 = await p.evaluate(() => document.activeElement.id); await key('ArrowDown'); const z3 = await p.evaluate(() => zoneName(zoneOf(document.activeElement)));
    if (z1 !== 'ppause' || pz !== true || pz2 !== 'false/ppause' || z2 !== 'pbar' || z3 !== 'pmenu') bad('remote path to play/pause (size ' + sc + '): ' + [z1, pz, pz2, z2, z3].join());
    // ---- remote over the video with the bar hidden: Down shows the bar and keeps playing; OK shows it and pauses; OK again continues
    await p.evaluate(() => { if (player.paused) togglePause(); __av.setPos(900000); hideOverlay(); }); await sleep(1300);
    await key('ArrowDown'); await sleep(250); const d1 = await p.evaluate(() => ({ menu: ui.overlay, paused: player.paused }));
    await p.evaluate(() => hideOverlay()); await sleep(250);
    await key('Enter'); await sleep(350); const o1 = await p.evaluate(() => ({ menu: ui.overlay, paused: player.paused, focus: document.activeElement.id, sub: document.getElementById('player-sub').textContent }));
    await key('Enter'); await sleep(350); const o2 = await p.evaluate(() => ({ menu: ui.overlay, paused: player.paused }));
    console.log('size ' + sc + ' ok/down:', JSON.stringify([d1, o1, o2]));
    if (d1.menu !== 'menu' || d1.paused) bad('Down over the video must show the bar without pausing (size ' + sc + ')');
    if (o1.menu !== 'menu' || !o1.paused || o1.sub !== 'Pausado' || o2.paused) bad('OK over the video must pause and show the bar; OK again continues (size ' + sc + ')');
    // ---- episode list: opens on the one playing, OK on another plays it, still one stream
    await p.evaluate(() => { const btn = document.querySelector('#player-menu [data-action="episodes"]'); btn.focus(); }); await key('Enter'); await sleep(300);
    const ep = await p.evaluate(() => { const body = document.getElementById('panel-body'), panel = document.getElementById('player-panel').getBoundingClientRect(), bar = document.getElementById('pbar').getBoundingClientRect();
      return { open: ui.panel, n: body.children.length, heading: document.getElementById('panel-title').textContent, head: [...document.querySelectorAll('#panel-head p')].map(x => x.textContent), pills: [...document.querySelectorAll('#panel-head .season')].map(x => x.textContent + (x.classList.contains('active') ? '*' : '')), focus: document.activeElement.getAttribute('data-pep'), mark: document.activeElement.querySelector('.end').textContent, overBar: Math.round(panel.bottom - bar.top),
        cutText: [...body.querySelectorAll('.t')].filter(x => x.scrollWidth > x.clientWidth + 1).length,
        marks: (document.getElementById('pep-up').getBoundingClientRect().width > 0 ? 'U' : '-') + (document.getElementById('pep-down').getBoundingClientRect().width > 0 ? 'D' : '-'), downIn: (() => { const d = document.getElementById('pep-down').getBoundingClientRect(), b = body.getBoundingClientRect(); return d.width === 0 || Math.abs((d.top + d.bottom) / 2 - (b.bottom - 6 * uiScale())) <= 2; })(),
        rows: body.__rows, whole: (() => { const k = uiScale(), b = body.getBoundingClientRect(), top = b.top + 6 * k, bottom = b.bottom - 6 * k; const r = [...body.children].map(e => e.getBoundingClientRect()); return { full: r.filter(x => x.top >= top - 1 && x.bottom <= bottom + 1).length, part: r.filter(x => x.bottom > b.top + 1 && x.top < b.bottom - 1 && !(x.top >= top - 1 && x.bottom <= bottom + 1)).length, h: [...new Set(r.map(x => Math.round(x.height / k)))].join() }; })() }; });
    console.log('size ' + sc + ' ep list:', JSON.stringify(ep));
    if (ep.heading !== 'Episódios' || ep.head[0] !== serie || ep.pills.length !== 1 || ep.pills[0] !== 'Temporada 1 · 8 episódios') bad('episode list heading: series on top, one button with the season under it (size ' + sc + ')');
    if (ep.whole.part || +ep.whole.h < 76 || +ep.whole.h > 112 || ep.whole.full !== Math.min(ep.rows, ep.n)) bad('episode list over the video must show whole rows only (size ' + sc + '): ' + JSON.stringify(ep.whole));
    if (ep.marks !== (ep.n > ep.rows ? '-D' : '--') || !ep.downIn) bad('episode list over the video: arrow for more episodes (size ' + sc + '): ' + ep.marks + ' rows ' + ep.rows + ' of ' + ep.n);
    if (ep.open !== 'episodes' || ep.n < 2 || ep.focus !== '0' || ep.mark !== 'tocando' || ep.overBar > 0) bad('episode list panel (size ' + sc + ')');
    if (sc === 0) await p.screenshot({ path: __dirname + '/out/vod-fullscreen-episodes.jpg', type: 'jpeg', quality: 72 });
    const endRows = await p.evaluate(async () => { const body = document.getElementById('panel-body'), start = document.activeElement; focusEl(body.lastElementChild); await new Promise(r => setTimeout(r, 80));
      const k = uiScale(), b = body.getBoundingClientRect(), top = b.top + 6 * k, bottom = b.bottom - 6 * k, r = [...body.children].map(e => e.getBoundingClientRect());
      const res = { marks: (document.getElementById('pep-up').getBoundingClientRect().width > 0 ? 'U' : '-') + (document.getElementById('pep-down').getBoundingClientRect().width > 0 ? 'D' : '-'), over: body.children.length > body.__rows, part: r.filter(x => x.bottom > b.top + 1 && x.top < b.bottom - 1 && !(x.top >= top - 1 && x.bottom <= bottom + 1)).length, lastIn: r[r.length - 1].bottom <= bottom + 1, scrolled: body.scrollTop }; focusEl(start); await new Promise(r2 => setTimeout(r2, 80)); return res; });
    if (endRows.marks !== (endRows.over ? 'U-' : '--')) bad('episode list over the video: arrows at the end (size ' + sc + '): ' + endRows.marks);
    const aboutMarks = await p.evaluate(() => { closePanel(); menuAction('signal'); const v = document.getElementById('pep-up').getBoundingClientRect().width + document.getElementById('pep-down').getBoundingClientRect().width; closePanel(); menuAction('episodes'); return v; }); await sleep(250);
    if (aboutMarks) bad('other panels must not show the episode arrows (size ' + sc + ')');
    if (endRows.part || !endRows.lastIn) bad('episode list over the video: half rows after scrolling to the end (size ' + sc + '): ' + JSON.stringify(endRows));
    const before = await p.evaluate(() => __av.opens());
    await key('ArrowDown', 2); await key('Enter'); await sleep(1500);
    const after = await p.evaluate(() => ({ num: player.item.index, kind: player.item.kind, opens: __av.opens(), panel: ui.panel, state: __av.state, full: ui.full !== false }));
    console.log('size ' + sc + ' jump   :', JSON.stringify(after), 'new opens', after.opens - before);
    if (after.num !== 2 || after.kind !== 'episode' || after.opens - before !== 1 || after.panel) bad('choosing an episode in the list must play it with one new stream (size ' + sc + ')');
    // ---- another season: the button above the list opens the seasons in the same panel; choosing one changes only the list
    await p.evaluate(() => { showOverlay('menu'); }); await sleep(300); await p.evaluate(() => menuAction('episodes')); await sleep(300);
    await key('ArrowUp', 3); await key('Enter'); await sleep(300);
    const cards = await p.evaluate(() => ({ panel: ui.panel, focus: document.activeElement.getAttribute('data-pseason'), n: document.querySelectorAll('#panel-body .sh-card').length, cut: document.getElementById('panel-body').__rows * document.getElementById('panel-body').__pitch - 8 > document.getElementById('panel-body').clientHeight }));
    await key('Escape'); await sleep(200); const backTo = await p.evaluate(() => ui.panel); await key('ArrowUp', 3); await key('Enter'); await sleep(200);
    if (cards.panel !== 'seasons' || cards.focus !== '1' || cards.n !== 3 || cards.cut || backTo !== 'episodes') bad('list of seasons over the video; Back returns to the episodes (size ' + sc + '): ' + JSON.stringify([cards, backTo]));
    await key('ArrowDown'); await key('Enter'); await sleep(300);
    const s2 = await p.evaluate(() => ({ focus: document.activeElement.getAttribute('data-pep'), pick: document.querySelector('#panel-head .season').textContent, playingMarks: document.querySelectorAll('#panel-body .active').length, n: document.getElementById('panel-body').children.length, opens: __av.opens(), panel: ui.panel }));
    console.log('size ' + sc + ' season :', JSON.stringify(s2));
    if (s2.focus !== '0' || !/^Temporada 2/.test(s2.pick) || s2.playingMarks !== 0 || s2.n < 2 || s2.opens !== after.opens || s2.panel !== 'episodes') bad('choosing a season must swap the list without opening anything (size ' + sc + ')');
    if (sc === 0) await p.screenshot({ path: __dirname + '/out/vod-fullscreen-season.jpg', type: 'jpeg', quality: 72 });
    await key('Enter'); await sleep(1500);
    const j2 = await p.evaluate(() => ({ season: player.item.season, index: player.item.index, opens: __av.opens(), panel: ui.panel, state: __av.state }));
    console.log('size ' + sc + ' jump s2:', JSON.stringify(j2));
    if (j2.season !== '2' || j2.index !== 0 || j2.opens - after.opens !== 1 || j2.panel) bad('episode of another season must play with one new stream (size ' + sc + ')');
    await p.evaluate(() => { showOverlay('menu'); }); await sleep(300); await p.evaluate(() => menuAction('about')); await sleep(300);
    // left edges: heading, title and every line of the About panel start together
    const edges = () => p.evaluate(() => { const l = e => Math.round(e.getBoundingClientRect().left); const body = document.getElementById('panel-body');
      return { head: l(document.getElementById('panel-title')), kids: [...body.children].filter(c => c.getBoundingClientRect().height > 0 && !c.classList.contains('pn-gap')).map(c => l(c.firstElementChild && c.classList.contains('panel-item') ? c.firstElementChild : c)), heading: document.getElementById('panel-title').textContent, lines: [...document.querySelectorAll('#panel-head p')].map(x => x.textContent), headLeft: [...document.querySelectorAll('#panel-head p')].map(l) }; });
    const ae = await edges(); if (ae.kids.some(x => Math.abs(x - ae.head) > 1)) bad('About panel lines are not aligned on the left (size ' + sc + '): ' + JSON.stringify(ae));
    await p.evaluate(() => { closePanel(); menuAction('signal'); }); await sleep(300);
    const se = await edges(); console.log('size ' + sc + ' signal :', JSON.stringify(se));
    if (se.heading !== 'Sinal' || se.lines.length) bad('Signal panel: only the signal lines, no title or episode (size ' + sc + ')');
    if (se.kids.length < 3 || se.kids.concat(se.headLeft).some(x => Math.abs(x - se.head) > 1)) bad('Signal panel lines are not aligned on the left (size ' + sc + ')');
    const sg = await p.evaluate(() => { const b = document.getElementById('panel-body'), pr = document.getElementById('player-panel').getBoundingClientRect(); return { cut: b.scrollHeight - b.clientHeight, overBar: Math.round(pr.bottom - document.getElementById('pbar').getBoundingClientRect().top), underClock: Math.round(pr.top - document.getElementById('player-clock').getBoundingClientRect().bottom) }; });
    if (sg.cut > 1 || sg.overBar > 0 || sg.underClock < 0) bad('Signal panel is cut (size ' + sc + '): ' + JSON.stringify(sg));
    if (sc === 0) await p.screenshot({ path: __dirname + '/out/vod-fullscreen-signal.jpg', type: 'jpeg', quality: 72 });
    await p.evaluate(() => { closePanel(); menuAction('about'); }); await sleep(300);
    const ea = await about(); console.log('size ' + sc + ' about ep:', JSON.stringify(ea));
    if (ea.title !== serie || ea.cut > 1 || ea.overBar > 0) bad('About panel for an episode shows the series and fits (size ' + sc + ')');
    await p.evaluate(() => { closePanel(); hideOverlay(); exitFullscreen(); stopVideo(); closeDetail(); }); await sleep(400);
  }
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); });
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors) + (ui.lastError || '')));
  await b.close();
  if (errs.length) process.exit(1);
})();
