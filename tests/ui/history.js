// A live stream closed by the provider reconnects in the same quality; other failures still move to the next one.
// The error history shows every occurrence in columns.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await sleep(2500);
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (detail === undefined ? '' : ' :: ' + detail));
  const st = () => p.evaluate(() => ({ q: player.item ? variantLabel(player.item) : '-', av: __av.state, started: player.started, failed: !!player.failed, full: player.full, opens: __av.opens(), last: __av.log.filter(l => l.name === 'open').map(l => l.args[0].split('/').pop()).slice(-1)[0] }));
  await p.evaluate(() => { auditLog.length = 0; RETRY_DELAY = 2000; QUICK_END = 600; const list = getIndex(data.live.items).visible; const it = list.filter(i => i.variants && i.variants.length > 1)[0]; it.sel = 0; playItem(it, { full: true, list }); }); await sleep(1500);
  const a = await st();
  check('playing the best quality', a.started && a.av === 'PLAYING', JSON.stringify(a));
  // 1) the provider ends the stream: same quality again, one connection, no notice about another quality
  await p.evaluate(() => __av.end()); await sleep(1500);
  const b1 = await st();
  check('stream ended: reconnected in the same quality', b1.q === a.q && b1.last === a.last && b1.started && b1.av === 'PLAYING' && b1.opens === a.opens + 1 && !b1.failed && b1.full, JSON.stringify(b1));
  check('one connection only', await p.evaluate(() => __av.errors.length === 0), await p.evaluate(() => __av.errors.join(' / ')));
  const log1 = await p.evaluate(() => auditLog.map(e => e.k + ':' + (e.q || '') + ':' + (e.act || '')).join(' | '));
  check('history says what happened', /queda:[^|]*:Reconectou na mesma qualidade \| voltou/.test(log1), log1);
  // again and again, as when another screen keeps taking the connection: always the same quality
  for (let i = 0; i < 3; i++) { await sleep(900); await p.evaluate(() => __av.end()); await sleep(1300); }
  const b2 = await st();
  check('repeated ends keep the quality', b2.q === a.q && b2.started && b2.opens === a.opens + 4, JSON.stringify(b2));
  // 2) the reconnection itself fails: then, and only then, the next quality is tried
  await sleep(800); await p.evaluate(() => { __av.failNext = 2; __av.end(); }); await sleep(2200);   // same format, then the other format: both fail
  const c = await st();
  check('failed reconnection moves to the next quality', c.q !== a.q && c.started && c.av === 'PLAYING', a.q + ' -> ' + c.q);
  // 3) an ordinary connection error still moves on at once
  await p.evaluate(() => { const it = player.item; it.sel = 0; playItem(it, { full: true, list: player.list }); }); await sleep(1300);
  await p.evaluate(() => { __av.failNext = 1; __av.drop(); }); await sleep(1800);
  const d = await st();
  check('connection error: next quality, as before', d.q !== a.q && d.started, a.q + ' -> ' + d.q);
  // 4) a stream that ends the moment it starts, three times in a row, is a failure, not a reconnection loop
  await p.evaluate(() => { QUICK_END = 60000; const it = player.item; it.sel = 0; playItem(it, { full: true, list: player.list }); }); await sleep(1200);
  const before = (await st()).opens;
  for (let i = 0; i < 3; i++) { await p.evaluate(() => __av.end()); await sleep(1100); }
  const e = await st();
  check('ends right after starting: gives up on that quality', e.q !== a.q && e.opens <= before + 4, JSON.stringify(e));
  await p.evaluate(() => { exitFullscreen(); stopVideo(); });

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
  check('summary cards', /\d/.test(view.cards), view.cards);
  check('steady drops are explained', /a cada 1 min 02 s/.test(view.hint), view.hint);
  check('old plain-text entries still fill the columns', /Megapix 4K/.test(view.legacy) && /CONNECTION_FAILED/.test(view.legacy), view.legacy);
  check('names shown as text, table inside the panel', view.injected === 0 && view.wide <= 0, JSON.stringify({ injected: view.injected, wide: view.wide }));
  for (const sc of [1, 2]) { const fit = await p.evaluate(async s => { settings.uiScale = s; applyUiScale(); openAudit(); await new Promise(r => setTimeout(r, 200)); const box = document.getElementById('audit-body').getBoundingClientRect(); let wide = 0; document.querySelectorAll('#audit-body .au-row, #audit-body .au-sum').forEach(x => { wide = Math.max(wide, x.getBoundingClientRect().right - box.right); }); return Math.round(wide); }, sc); check('fits at interface size ' + sc, fit <= 0, fit); if (sc === 2) await p.screenshot({ path: __dirname + '/out/history-large.jpg', type: 'jpeg', quality: 80 }); }
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('Escape'); await sleep(200);
  check('Back closes it', await p.evaluate(() => document.getElementById('diag').classList.contains('hidden')));
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); openDiag(); }); await sleep(300);
  check('provider data still shown as text', await p.evaluate(() => !document.getElementById('diag-body').classList.contains('hidden') && document.getElementById('audit-body').classList.contains('hidden') && document.getElementById('diag-body').textContent.length > 50));
  check('no page errors', errs.length === 0, errs.join(' / '));
  await b.close();
})();
