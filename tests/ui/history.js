// A live stream closed by the provider reconnects in the same quality; other failures still move to the next one.
// The error history shows every occurrence in columns.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  // the history is told day by day, and rows some minutes old are put in it: always noon here, or it fails around midnight
  await p.addInitScript('(function () { var Real = Date, by = new Real().setHours(12, 0, 0, 0) - Real.now(), now = function () { return Real.now() + by; }; window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } }; }());');
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(300);
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (detail === undefined ? '' : ' :: ' + detail));
  // what is drawn in the middle of the screen: never two indicators, never two texts on top of each other
  const centre = () => p.evaluate(() => { const vis = el => { if (!el) return false; const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
    const spinners = [...document.querySelectorAll('.fs-spin, #loading .spinner, #preview .spinner, .fs-x')].filter(vis).filter(el => !el.closest('#preview') || !document.body.classList.contains('fullscreen'));
    const texts = [document.getElementById('full-status-text'), document.getElementById('loading-text'), document.getElementById('toast')].filter(vis).filter(el => el.textContent.trim());
    let overlap = 0; for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) { const a = texts[i].getBoundingClientRect(), b = texts[j].getBoundingClientRect(); if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) overlap++; }
    return { spinners: spinners.length, overlap, status: vis(document.getElementById('full-status')) ? document.getElementById('full-status-text').textContent : '', loading: vis(document.getElementById('loading')), bar: ui.overlay || '' }; });
  const single = (name, c, re) => check(name, c.spinners <= 1 && c.overlap === 0 && !c.loading && (!re || re.test(c.status)), JSON.stringify(c));
  const st = () => p.evaluate(() => ({ q: player.item ? variantLabel(player.item) : '-', av: __av.state, started: player.started, failed: !!player.failed, full: player.full, opens: __av.opens(), last: __av.log.filter(l => l.name === 'open').map(l => l.args[0].split('/').pop()).slice(-1)[0] }));
  await p.evaluate(() => { auditLog.length = 0; RETRY_DELAY = 2000; QUICK_END = 600; const list = getIndex(data.live.items).visible; const it = list.filter(i => i.variants && i.variants.length > 1)[0]; it.sel = 0; playItem(it, { full: true, list }); }); await sleep(1500);
  const a = await st();
  check('playing the best quality', a.started && a.av === 'PLAYING', JSON.stringify(a));
  single('playing: nothing in the middle of the screen', await centre());
  // the signal panel says how long the channel took to open
  await p.evaluate(() => { __av.prepDelay = 900; const it = player.item; playItem(it, { full: true, list: player.list }); }); await sleep(1700);
  const sig = await p.evaluate(() => { __av.prepDelay = 0; showOverlay('menu'); menuAction('signal'); const rows = [...document.querySelectorAll('#panel-body .panel-item')].map(r => r.textContent); closePanel && closePanel(); hideOverlay(); return { open: rows.filter(r => /^Abriu em/.test(r))[0] || '', avg: rows.filter(r => /^Média desta sessão/.test(r))[0] || '', ms: player.openMs }; });
  check('signal panel shows the opening time', /Abriu em\s*\d,\d s/.test(sig.open) && sig.ms >= 850 && sig.ms < 1600 && /2 aberturas/.test(sig.avg), JSON.stringify(sig));
  const base = (await st()).opens;
  // 1) the provider ends the stream: same quality again, one connection, no notice about another quality
  await p.evaluate(() => { hideOverlay(); __av.prepDelay = 700; __av.end(); }); await sleep(250);
  const mid = await centre();
  single('while reconnecting: one indicator, one text', mid, /^Reconectando /);
  check('reconnecting does not bring the programme bar up', mid.bar === 'none', JSON.stringify(mid.bar));
  await p.screenshot({ path: __dirname + '/out/history-reconnecting.jpg', type: 'jpeg', quality: 80 });
  await sleep(1300); await p.evaluate(() => { __av.prepDelay = 0; });
  single('after reconnecting: clean screen', await centre());
  check('no leftover loading timer', await p.evaluate(() => document.getElementById('loading').classList.contains('hidden')));
  const b1 = await st();
  check('stream ended: reconnected in the same quality', b1.q === a.q && b1.last === a.last && b1.started && b1.av === 'PLAYING' && b1.opens === base + 1 && !b1.failed && b1.full, JSON.stringify(b1));
  check('one connection only', await p.evaluate(() => __av.errors.length === 0), await p.evaluate(() => __av.errors.join(' / ')));
  const log1 = await p.evaluate(() => auditLog.map(e => e.k + ':' + (e.q || '') + ':' + (e.act || '')).join(' | '));
  check('history says what happened, in one line', /^queda:[^|]*:Reconectou na mesma qualidade$/.test(log1), log1);
  // again and again, as when another screen keeps taking the connection: always the same quality
  for (let i = 0; i < 3; i++) { await sleep(900); await p.evaluate(() => __av.end()); await sleep(1300); }
  const b2 = await st();
  check('repeated ends keep the quality', b2.q === a.q && b2.started && b2.opens === base + 4, JSON.stringify(b2));
  // 2) the reconnection itself fails: then, and only then, the next quality is tried
  await sleep(800); await p.evaluate(() => { __av.failNext = 2; __av.end(); }); await sleep(2200);   // same format, then the other format: both fail
  single('after a failed reconnection: one indicator at most', await centre());
  const c = await st();
  check('failed reconnection moves to the next quality', c.q !== a.q && c.started && c.av === 'PLAYING', a.q + ' -> ' + c.q);
  // 3) an ordinary connection error still moves on at once
  await p.evaluate(() => { const it = player.item; it.sel = 0; playItem(it, { full: true, list: player.list }); }); await sleep(1300);
  await p.evaluate(() => { __av.prepDelay = 600; __av.failNext = 1; __av.drop(); }); await sleep(900);
  single('while changing quality: one indicator, one text', await centre(), /^Abrindo /);
  await sleep(1500); await p.evaluate(() => { __av.prepDelay = 0; });
  const d = await st();
  check('connection error: next quality, as before', d.q !== a.q && d.started, a.q + ' -> ' + d.q);
  // 4) a stream that ends the moment it starts, three times in a row, is a failure, not a reconnection loop
  await p.evaluate(() => { QUICK_END = 60000; const it = player.item; it.sel = 0; playItem(it, { full: true, list: player.list }); }); await sleep(1200);
  const before = (await st()).opens;
  for (let i = 0; i < 3; i++) { await p.evaluate(() => __av.end()); await sleep(1100); }
  const e = await st();
  check('ends right after starting: gives up on that quality', e.q !== a.q && e.opens <= before + 4, JSON.stringify(e));
  // 5) nothing opens at all: the X with its countdown, alone
  await p.evaluate(() => { const it = player.item; it.sel = 0; playItem(it, { full: true, list: player.list }); }); await sleep(1300);
  await p.evaluate(() => { __av.failNext = 999; __av.drop(); }); await sleep(1500);
  const dead = await centre();
  check('nothing opens: one mark, one text', dead.spinners === 1 && dead.overlap === 0 && !dead.loading && / caiu$/.test(dead.status), JSON.stringify(dead));
  await p.evaluate(() => { __av.failNext = 0; });
  // 6) the channel changes while a reconnection is under way: the new one says "Abrindo", once
  await sleep(2600); await p.evaluate(() => { __av.prepDelay = 700; __av.end(); }); await sleep(200);
  await p.keyboard.press('ArrowDown'); await sleep(450);
  single('zapping during a reconnection', await centre(), /^Abrindo /);
  await sleep(1200); await p.evaluate(() => { __av.prepDelay = 0; });
  check('one connection only, all along', await p.evaluate(() => __av.errors.length === 0), await p.evaluate(() => __av.errors.join(' / ')));
  await p.evaluate(() => { exitFullscreen(); stopVideo(); });
  // 7) in the preview box (not fullscreen) a closed stream also comes back in the same quality
  await p.evaluate(() => { switchTab('live', true); const list = getIndex(data.live.items).visible; const it = list.filter(i => i.variants && i.variants.length > 1)[0]; it.sel = 0; QUICK_END = 600; ui.falls = null; playItem(it, { full: false, list }); }); await sleep(1500);
  const pv = await st(); await p.evaluate(() => __av.end()); await sleep(1300); const pv2 = await st();
  check('preview: same quality again', pv2.q === pv.q && pv2.started && !pv2.full && pv2.opens === pv.opens + 1, JSON.stringify(pv2));
  check('preview: no fullscreen status, no loading', await p.evaluate(() => document.getElementById('full-status').classList.contains('hidden') && document.getElementById('loading').classList.contains('hidden')));
  // 8) a film still uses the general loading indicator, alone
  await p.evaluate(() => { stopVideo(); __av.prepDelay = 700; switchTab('movies', true); openDetail(getIndex(data.movies.items).visible[5]); }); await sleep(600);
  await p.evaluate(() => document.getElementById('sh-play').click()); await sleep(300);
  const film = await centre();
  check('film opening: the loading indicator alone', film.spinners === 1 && film.overlap === 0 && !film.status, JSON.stringify(film));
  await sleep(1300); await p.evaluate(() => { __av.prepDelay = 0; exitFullscreen(); closeDetail(); stopVideo(); });

  // ---- the history screen
  await p.evaluate(() => {
    const now = Date.now(); window.__ran = auditLog.length; auditLog.length = 0;
    auditLog.push({ t: now - 86400000 - 5000, k: 'falha', m: 'Megapix 4K · ts · CONNECTION_FAILED' }, { t: now - 86400000, k: 'rede', m: 'sem resposta em 20 s (get_live_streams)' });
    [186, 124, 62].forEach(s => auditLog.push({ t: now - s * 1000, k: 'queda', m: 'x', ch: 'HBO <b class="xss">x</b>', q: '4K', x: 'ts', why: 'transmissão encerrada', ran: 61, full: 1, act: 'Reconectou na mesma qualidade' }));
    switchTab('settings', true); openAudit();
  }); await sleep(400);
  await p.screenshot({ path: __dirname + '/out/history.jpg', type: 'jpeg', quality: 80 });
  const view = await p.evaluate(() => { const box = document.getElementById('audit-body'), r = box.getBoundingClientRect(); let wide = 0; box.querySelectorAll('.au-row').forEach(x => { wide = Math.max(wide, x.getBoundingClientRect().right - r.right); });
    return { rows: box.querySelectorAll('.au-row:not(.au-head)').length, days: [...box.querySelectorAll('.au-day')].map(x => x.textContent).join(' | '), cards: [...box.querySelectorAll('.au-sum dd')].map(x => x.textContent).join(' | '), hint: (box.querySelector('.au-hint') || {}).textContent || '', injected: box.querySelectorAll('.xss').length, legacy: [...box.querySelectorAll('.au-row')].filter(x => /Megapix/.test(x.textContent))[0].textContent, wide: Math.round(wide), pre: document.getElementById('diag-body').classList.contains('hidden') }; });
  check('table with one row per occurrence, grouped by day', view.rows === 5 && /Hoje/.test(view.days) && /Ontem/.test(view.days) && view.pre, view.rows + ' rows · ' + view.days);
  check('summary cards count reconnections as coming back', /^3 \| 0 \| 3 \|/.test(view.cards), view.cards);
  check('history is capped', await p.evaluate(() => { const keep = auditLog.slice(); for (let i = 0; i < 400; i++) audit('rede', 'enchimento ' + i); const n = auditLog.length; auditLog.length = 0; keep.forEach(e => auditLog.push(e)); return n === 300; }));
  check('steady drops are explained', /a cada 1 min 02 s/.test(view.hint), view.hint);
  check('old plain-text entries still fill the columns', /Megapix 4K/.test(view.legacy) && /CONNECTION_FAILED/.test(view.legacy), view.legacy);
  check('names shown as text, table inside the panel', view.injected === 0 && view.wide <= 0, JSON.stringify({ injected: view.injected, wide: view.wide }));
  for (const sc of [1, 2]) { const fit = await p.evaluate(async s => { settings.uiScale = s; applyUiScale(); openAudit(); await new Promise(r => setTimeout(r, 200)); const box = document.getElementById('audit-body').getBoundingClientRect(); let wide = 0; document.querySelectorAll('#audit-body .au-row, #audit-body .au-sum').forEach(x => { wide = Math.max(wide, x.getBoundingClientRect().right - box.right); }); return Math.round(wide); }, sc); check('fits at interface size ' + sc, fit <= 0, fit); if (sc === 2) await p.screenshot({ path: __dirname + '/out/history-large.jpg', type: 'jpeg', quality: 80 }); }
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('Escape'); await sleep(200);
  const cut = await p.evaluate(() => [...document.querySelectorAll('#audit-body .au-row:not(.au-head) span:nth-child(7)')].filter(x => x.scrollWidth > x.clientWidth + 1).length);
  check('what the app did is never cut, even enlarged', cut === 0, cut);
  check('Back closes it', await p.evaluate(() => document.getElementById('diag').classList.contains('hidden')));
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); openDiag(); }); await sleep(300);
  check('provider data still shown as text', await p.evaluate(() => !document.getElementById('diag-body').classList.contains('hidden') && document.getElementById('audit-body').classList.contains('hidden') && document.getElementById('diag-body').textContent.length > 50));
  // fullscreen at the three sizes: menu buttons on one line each, inside the screen; a notice never under the reminder card
  for (const sc of [0, 1, 2]) {
    const m = await p.evaluate(async s => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      closeDiag(); settings.uiScale = s; applyUiScale(); switchTab('series', true); await wait(300);
      openDetail(getIndex(data.series.items).visible.filter(x => /Mist/.test(x.name))[0] || getIndex(data.series.items).visible[0]);
      for (let i = 0; i < 30 && !(ui.detail && ui.detail.seasons && ui.detail.seasonKeys.length); i++) await wait(200);
      playEpisode(ui.detail.seasonKeys[0], 0, 0); await wait(1200); showOverlay('menu'); await wait(300);
      const box = document.getElementById('player-menu'), kids = [...box.querySelectorAll('button')];
      const hs = kids.map(k => Math.round(k.getBoundingClientRect().height)), right = Math.max(...kids.map(k => k.getBoundingClientRect().right));
      const res = { buttons: kids.length, heights: [...new Set(hs)].length, inside: right <= innerWidth + 1, noOverlap: kids.every((k, i) => !i || k.getBoundingClientRect().left >= kids[i - 1].getBoundingClientRect().right - 1) };
      hideOverlay(); exitFullscreen(); closeDetail(); return res;
    }, sc);
    check('episode menu on one line at size ' + sc, m.buttons >= 6 && m.heights === 1 && m.inside && m.noOverlap, JSON.stringify(m));
  }
  const clash = await p.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    settings.uiScale = 2; applyUiScale(); switchTab('live', true); const list = getIndex(data.live.items).visible; playItem(list[0], { full: true, list }); await wait(1200);
    reminders = [{ k: list[1].key, name: list[1].name, title: 'Programa com um nome bem comprido para o aviso', start: Date.now() + 60000 }]; saveReminders(); tick(); await wait(300);
    toast('Não consegui tocar "' + list[0].name + '" (CONNECTION_FAILED). Pode estar fora do ar ou em formato que a TV não suporta.', 4000); await wait(200);
    const a = document.getElementById('toast').getBoundingClientRect(), b = document.querySelector('#reminder .rem-card').getBoundingClientRect();
    const res = { ar: [a.left, a.right, a.top, a.bottom].map(Math.round), br: [b.left, b.right, b.top, b.bottom].map(Math.round), both: a.width > 0 && b.width > 0, apart: a.right <= b.left || a.top >= b.bottom || b.right <= a.left, toastIn: a.left >= 0 && a.right <= innerWidth && a.bottom <= innerHeight,
      area: Math.abs(a.right - b.right) < 2 && a.top >= b.bottom && a.left > innerWidth / 2, clock: b.top >= document.getElementById('player-clock').getBoundingClientRect().bottom - 1 && Math.abs(b.right - document.getElementById('player-clock').getBoundingClientRect().right) < 2 };
    dismissReminder(); exitFullscreen(); stopVideo(); settings.uiScale = 0; applyUiScale(); return res;
  });
  check('fullscreen notice and reminder card do not overlap', clash.both && clash.apart && clash.toastIn, JSON.stringify(clash));
  check('notices stack at the top right, under the clock', clash.area && clash.clock, JSON.stringify(clash));
  const out = await p.evaluate(async () => { const res = [];
    for (const sc of [0, 1, 2]) { settings.uiScale = sc; applyUiScale(); const ch = getIndex(data.live.items).visible[1]; switchTab('movies', true); reminders = [{ k: ch.key, name: ch.name, title: 'Programa', start: Date.now() + 60000 }]; saveReminders(); tick(); await new Promise(r => setTimeout(r, 300));
      toast('Aviso de teste fora da tela cheia, com um texto um pouco mais comprido para ver a largura'); await new Promise(r => setTimeout(r, 250));
      const a = document.getElementById('toast').getBoundingClientRect(), b = document.querySelector('#reminder .rem-card').getBoundingClientRect();
      res.push({ centred: Math.abs((a.left + a.right) / 2 - innerWidth / 2) < 3, lower: a.top > innerHeight * 0.7 && a.bottom < innerHeight, inside: a.left >= 0 && a.right <= innerWidth, reminderTopRight: b.width > 0 && b.top < innerHeight / 3 && b.right > innerWidth * 0.9 && b.right <= innerWidth });
      dismissReminder(); }
    reminders = []; saveReminders(); settings.uiScale = 0; applyUiScale(); return res; });
  check('outside fullscreen the notice is at the bottom centre; the reminder stays at the top right', out.every(o => o.centred && o.lower && o.inside && o.reminderTopRight), JSON.stringify(out));
  check('no page errors', errs.length === 0, errs.join(' / '));
  await b.close();
})();
