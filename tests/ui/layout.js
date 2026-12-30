// Layout audit: emulates the TV browser's old <button> default (align-items: flex-start) and
// looks, on every screen and interface size, for text that leaves its box or overlaps a sibling.
const { chromium } = require('playwright');
const fs = require('fs');
const T = __dirname + '/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const OLD = process.argv[2] !== 'new';   // pass "new" to audit without the old <button> default
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(T + 'avmock.js', 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(300);
  if (OLD) await p.evaluate(() => { const st = document.createElement('style'); st.textContent = 'button, input { align-items: flex-start; }'; document.head.insertBefore(st, document.head.firstChild); });
  const key = async (k, n = 1, d = 70) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  const LONG = ['#SeAcabó: Diário das Campeãs do Mundo', '#Sem_Filtro: Noite Sangrenta', '+ Velozes + Furiosos [L]', '2 - Harry Potter e a Câmara Secreta 4K', 'Um Título Extremamente Longo Que Não Cabe De Jeito Nenhum Parte 2'];
  await p.evaluate(LONG => {
    data.live.items.forEach((it, i) => { if (i % 3 === 0) it.name = 'Canal ' + LONG[i % 5] + ' FHD'; if (i % 4 === 0) it.cat = 'Canais | Filmes e Séries Especiais 24 horas'; });
    indexCache = [];
  }, LONG);
  const check = (label) => p.evaluate(label => {
    const out = [];
    const vw = innerWidth, vh = innerHeight;
    const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw && getComputedStyle(el).visibility !== 'hidden'; };
    const name = el => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''));
    const path = el => { const a = []; let e = el; for (let i = 0; e && i < 3; i++, e = e.parentElement) a.unshift(name(e)); return a.join(' > '); };
    const clips = el => { for (let e = el; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.overflowX !== 'visible' || cs.overflow !== 'visible') return e; } return null; };
    const all = document.querySelectorAll('#app *, #detail *, #vsearch *, #player-ui *, #reminder *, #full-status *, #up-next *');
    const seen = {};
    for (const el of all) {
      if (!el.firstChild || !vis(el)) continue;
      const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
      if (!hasText) continue;
      const cs = getComputedStyle(el);
      if (el.closest('.mq')) continue;
      // 1) text wider than its box and not clipped by the box itself
      const range = document.createRange(); range.selectNodeContents(el); const tr = range.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      let why = '';
      if (cs.overflowX === 'visible' && tr.width > r.width + 2) why = 'text wider than box (' + Math.round(tr.width) + '>' + Math.round(r.width) + ')';
      // 2) box wider than its parent's content box while nothing between clips it
      const par = el.parentElement, pr = par.getBoundingClientRect();
      if (!why && (r.right > pr.right + 8 || r.left < pr.left - 8) && getComputedStyle(par).overflowX === 'visible' && cs.position !== 'absolute' && cs.position !== 'fixed') why = 'box leaves parent (' + Math.round(r.right - pr.right) + 'px)';
      // 3) text taller than a fixed-height box that does not clip
      if (!why && cs.overflowY === 'visible' && tr.height > r.height + 6 && r.height > 0 && !/inline/.test(cs.display)) why = 'text taller than box (' + Math.round(tr.height) + '>' + Math.round(r.height) + ')';
      if (why) { const k = path(el) + '|' + why.replace(/\d+/g, 'N'); if (!seen[k]) { seen[k] = 1; out.push(path(el) + '  "' + el.textContent.trim().slice(0, 30) + '"  ' + why); } }
    }
    // 4) siblings with text overlapping horizontally on the same line
    const groups = document.querySelectorAll('.grid, .strip, .sgrid, .list, #tabs, #vod-filter, .chan, .next-item, .panel-item, .setting, .grid-head, #topbar, .ep');
    for (const g of groups) {
      if (!vis(g)) continue;
      const kids = [...g.children].filter(vis);
      for (let i = 0; i + 1 < kids.length; i++) {
        const a = kids[i], c = kids[i + 1];
        const ta = [...a.querySelectorAll('*'), a].filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && !e.closest('.mq'));
        for (const e of ta) { const range = document.createRange(); range.selectNodeContents(e); const tr = range.getBoundingClientRect(); const clip = e.getBoundingClientRect(); const right = getComputedStyle(e).overflowX === 'visible' ? tr.right : Math.min(tr.right, clip.right); const cr = c.getBoundingClientRect();
          if (tr.width && right > cr.left + 2 && tr.bottom > cr.top + 2 && tr.top < cr.bottom - 2 && tr.left < cr.left) { const k = path(e) + '|overlap'; if (!seen[k]) { seen[k] = 1; out.push(path(e) + '  "' + e.textContent.trim().slice(0, 30) + '"  overlaps next sibling by ' + Math.round(right - cr.left) + 'px'); } } }
      }
    }
    return out.map(o => label + ': ' + o);
  }, label);
  const report = [];
  const shot = async (label) => { await sleep(350); const r = await check(label); report.push(...r); await p.screenshot({ path: T + 'out/layout-' + label.replace(/[^a-z0-9]+/gi, '-') + '.jpg', type: 'jpeg', quality: 60 }); };
  for (const sc of [0, 1, 2]) {
    const S = ['std', 'small', 'big'][sc] + ' ';
    await p.evaluate(sc => { dismissReminder(); if (player.full) exitFullscreen(); if (player.item) stopVideo(); settings.uiScale = sc; applyUiScale(); ui.live.cat = CAT_ALL; ui.live.query = ''; switchTab('live', true); }, sc); await sleep(700);
    await key('ArrowDown', 3); await sleep(900); await shot(S + 'live');
    await key('ArrowRight'); await key('ArrowDown'); await shot(S + 'live-next');
    await p.evaluate(() => focusZone('live-cats')); await key('ArrowDown', 2); await shot(S + 'live-cats');
    await p.evaluate(() => switchTab('movies', true)); await sleep(1300); await shot(S + 'movies-home');
    await p.evaluate(LONG => { data.movies.items.forEach((it, i) => { if (i % 2 === 0 && it.name.indexOf('Parte 2') === -1) it.name = LONG[i % 5]; }); indexCache = []; ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); }, LONG); await key('ArrowDown'); await key('ArrowRight', 2); await shot(S + 'movies-grid');
    await key('ArrowUp', 3); await shot(S + 'movies-filter');
    await p.evaluate(() => focusZone('vod-grid')); await key('Enter'); await sleep(1300); await shot(S + 'detail-movie'); await key('ArrowDown', 2); await shot(S + 'detail-movie-similar'); await key('ArrowUp'); await key('ArrowRight'); await key('Enter'); await key('ArrowDown'); await shot(S + 'detail-movie-related'); await key('Escape'); await sleep(300);
    await p.evaluate(() => { switchTab('series', true); }); await sleep(1300); await p.evaluate(() => { ui.vodState.series.cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); }); await shot(S + 'series-grid');
    await key('Enter'); await sleep(1300); await shot(S + 'detail-series'); await key('ArrowDown', 2); await shot(S + 'detail-episodes'); await key('Escape'); await sleep(300);
    await p.evaluate(() => { document.getElementById('top-search').focus(); }); await key('Enter'); await sleep(600); await shot(S + 'search-empty'); for (const ch of 'a') await p.keyboard.press(ch); await sleep(500); await key('ArrowRight', 7); await shot(S + 'search-all'); await key('ArrowDown'); await shot(S + 'search-all-2'); await key('Escape'); await key('Escape'); await sleep(200);
    await p.evaluate(() => { switchTab('movies', true); }); await sleep(900); await p.evaluate(() => openSearch('movies')); await sleep(300); await p.keyboard.press('a'); await sleep(500); await key('ArrowRight', 7); await shot(S + 'search-movies'); await key('Escape'); await key('Escape');
    await p.evaluate(() => { switchTab('live', true); openSearch('live'); }); await sleep(300); await p.keyboard.press('a'); await sleep(500); await key('ArrowRight', 7); await shot(S + 'search-live'); await key('Escape'); await key('Escape');
    await p.evaluate(() => switchTab('settings', true)); await sleep(400); await shot(S + 'settings'); await key('ArrowDown', 8); await shot(S + 'settings-2');
    await p.evaluate(() => { switchTab('live', true); }); await sleep(500); await key('Enter'); await sleep(900); await key('Enter'); await sleep(1200); await shot(S + 'full-overlay');
    await key('Enter'); await sleep(400); await shot(S + 'full-menu'); await p.evaluate(() => menuAction('guide')); await sleep(900); await shot(S + 'full-guide'); await key('Escape'); await key('Escape'); await key('ArrowRight'); await sleep(600); await shot(S + 'full-channels'); await key('Escape');
    await p.evaluate(() => { const a = data.live.items[5], b2 = data.live.items[9]; reminders = [{ k: a.key, name: a.name, title: 'Um programa com um nome realmente muito comprido para caber', start: Date.now() + 100000 }, { k: b2.key, name: b2.name, title: 'Sessão de Cinema', start: Date.now() + 110000 }]; saveReminders(); tick(); }); await sleep(400); await shot(S + 'reminder'); await key('Escape'); await sleep(300); await key('Escape'); await sleep(500);
  }
  console.log(report.length ? 'LASTERROR layout findings:\n' + report.join('\n') : 'no layout findings (3 sizes, ' + (OLD ? 'old' : 'current') + ' button default)'); console.log('errs', errs);
  await b.close();
})();
