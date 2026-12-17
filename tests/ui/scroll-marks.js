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
      setHtml(box, html); box.__above = null; box.__below = null; fitRows(box, CAT_PITCH, CAT_MARKS['live-cats']); await wait(80);
      const k = uiScale(), view = () => { const b = box.getBoundingClientRect(), top = b.top + 6 * k, bottom = b.bottom - 6 * k, r = [...box.children].map(e => e.getBoundingClientRect()); return r.filter(x => x.top >= top - 1 && x.bottom <= bottom + 1).length + '/' + r.filter(x => x.bottom > b.top + 1 && x.top < b.bottom - 1 && !(x.top >= top - 1 && x.bottom <= bottom + 1)).length; };
      const m = () => (document.getElementById('lc-up').getBoundingClientRect().width ? 'U' : '-') + (document.getElementById('lc-down').getBoundingClientRect().width ? 'D' : '-');
      const out = { rows: box.__rows, h: [...new Set([...box.children].map(e => Math.round(e.getBoundingClientRect().height / k)))].join(), steps: [view() + m()] };
      focusEl(box.children[0]); for (let i = 0; i < box.__rows + 2; i++) { document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 40, which: 40, bubbles: true })); await wait(50); } out.steps.push(view() + m());
      focusEl(box.children[39]); await wait(60); out.steps.push(view() + m()); out.inScreen = box.getBoundingClientRect().bottom <= innerHeight;
      setHtml(box, keep); renderCats('live'); await wait(60); out.afterReal = view(); return out; });
    console.log('size ' + sc + ' categories:', JSON.stringify(cats));
    if (cats.h !== '54' || cats.rows < 4 || cats.steps[0] !== cats.rows + '/0-D' || cats.steps[1] !== cats.rows + '/0UD' || cats.steps[2] !== cats.rows + '/0U-' || !cats.inScreen || cats.afterReal.slice(-2) !== "/0") bad('category list: whole rows and arrows (size ' + sc + ')');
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
  console.log('errs', errs, await p.evaluate(() => ui.lastError || ''));
  await b.close();
  if (errs.length) process.exit(1);
})();
