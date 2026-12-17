const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await sleep(2000);
  const key = async (k, n = 1, d = 90) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  const f = () => p.evaluate(() => { const z = zoneOf(document.activeElement); const r = document.activeElement.getBoundingClientRect(); return (z ? zoneName(z) : '-') + ' | ' + document.activeElement.textContent.trim().replace(/\s+/g, ' ').slice(0, 30) + ' | visible=' + (r.top >= 0 && r.bottom <= 1080); });
  await p.evaluate(() => { stopVideo(); seen = {}; switchTab('movies', true); }); await sleep(1400);
  // ---- filters
  await p.evaluate(() => { ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); document.getElementById('vod-search').focus(); });
  await key('ArrowDown'); console.log('search down  :', await f(), '| bar:', await p.evaluate(() => [...document.getElementById('vod-filter').children].map(x => x.textContent).join(' | ')));
  const n0 = await p.evaluate(() => ui.vod.list.length);
  await key('ArrowRight'); await key('Enter'); await key('Enter'); await sleep(100); console.log('year filter  :', n0, '->', await p.evaluate(() => ui.vod.list.length + ' ' + document.activeElement.textContent + ' | years ' + [...new Set(ui.vod.list.slice(0, 40).map(i => i.year))].join(',')), '|', await p.evaluate(() => document.getElementById('vod-count').textContent));
  await key('ArrowLeft'); await key('Enter', 2); await sleep(100); console.log('sort by nota :', await p.evaluate(() => document.activeElement.textContent + ' | ' + ui.vod.list.slice(0, 5).map(i => i.rating).join(',')));
  await key('ArrowDown'); console.log('down to grid :', await f()); await key('ArrowUp'); console.log('up to filter :', await f());
  await p.screenshot({ path: __dirname + '/out/titles-and-filters-25-filters.jpg', type: 'jpeg', quality: 70 });
  await key('ArrowRight', 4); await key('Enter'); await sleep(100); console.log('clear        :', await f(), await p.evaluate(() => ui.vod.list.length));
  // ---- movie page
  await p.evaluate(() => openDetail(data.movies.items.find(i => /Assobiador/.test(i.name)))); await sleep(700);
  console.log('chips        :', await p.evaluate(() => document.getElementById('detail-chips').innerText.replace(/\n/g, ' | ') + ' || ' + document.getElementById('detail-genres').innerText.replace(/\n/g, ' ')));
  console.log('facts        :', await p.evaluate(() => [...document.querySelectorAll('#detail-facts .fact')].map(x => x.querySelector('dt').textContent + '=' + x.querySelector('dd').innerText.replace(/\n/g, ',')).join(' ; ')));
  await p.screenshot({ path: __dirname + '/out/titles-and-filters-25-detail-movie.jpg', type: 'jpeg', quality: 72 });
  await key('ArrowDown'); console.log('down similar :', await f(), '| n', await p.evaluate(() => document.getElementById('detail-similar').children.length));
  await p.screenshot({ path: __dirname + '/out/titles-and-filters-25-detail-similar.jpg', type: 'jpeg', quality: 72 });
  const simName = await p.evaluate(() => document.activeElement.querySelector('.title').textContent); await key('Enter'); await sleep(600);
  console.log('open similar :', simName, '->', await p.evaluate(() => ui.detail.item.name), await f());
  await key('Escape'); await sleep(300); console.log('back         :', await p.evaluate(() => !!ui.detail), await f());
  // ---- series: watched marks, next unseen
  await p.evaluate(() => { switchTab('series', true); }); await sleep(1300);
  await p.evaluate(() => openDetail(data.series.items.find(i => /Dark/.test(i.name)))); await sleep(900);
  console.log('series btn   :', await p.evaluate(() => document.getElementById('detail-play').textContent), '| facts:', await p.evaluate(() => [...document.querySelectorAll('#detail-facts .fact dt')].map(x => x.textContent).join(',')));
  // episodes sit in a panel beside the title: Right enters it, Up reaches the seasons, Left goes back to the buttons
  await key('ArrowDown'); console.log('episodes     :', await f());
  await key('ArrowUp'); console.log('seasons      :', await f()); await key('ArrowLeft'); console.log('left = btns  :', await f());
  for (let n = 0; n < 5 && !/detail-episodes/.test(await f()); n++) await key('ArrowRight');
  console.log('right = eps  :', await f()); if (!/detail-episodes/.test(await f())) console.log('TypeError: Right from the buttons does not reach the episodes');
  await sleep(150);
  const side = await p.evaluate(() => { const r = x => document.getElementById(x).getBoundingClientRect(); const s = r('detail-series'), m = r('detail-title'), e = r('detail-episodes'), last = document.querySelector('#detail-episodes .ep').getBoundingClientRect();
    return { beside: s.left > m.left + 200 && s.top < 200 * uiScale(), inView: s.bottom <= innerHeight && s.right <= innerWidth, scrollTop: document.getElementById('detail-scroll').scrollTop, listH: Math.round(e.height), rowInside: last.top >= e.top - 1 }; });
  console.log('series panel :', JSON.stringify(side));
  // ---- episode list: rows of one height, a whole number on screen, scrolled a whole row at a time, at the three sizes
  const epl = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); const out = [];
    const d = ui.detail, keep = d.seasons[d.season];
    d.seasons[d.season] = Array.from({ length: 40 }, (x, i) => ({ id: 'x' + i, num: i + 1, title: 'S01E' + (i + 1), ext: 'mp4', duration: '00:23:00' }));
    for (const sc of [0, 1, 2]) { settings.uiScale = sc; applyUiScale(); renderEpisodes(); await wait(120);
      const box = document.getElementById('detail-episodes'), k = uiScale(), inner = () => { const b = box.getBoundingClientRect(); return { top: b.top + 6 * k, bottom: b.bottom - 6 * k }; };
      const view = () => { const v = inner(), rows = [...box.children].map(e => e.getBoundingClientRect()); const full = rows.filter(r => r.top >= v.top - 1 && r.bottom <= v.bottom + 1).length, part = rows.filter(r => (r.bottom > box.getBoundingClientRect().top + 1 && r.top < box.getBoundingClientRect().bottom - 1) && !(r.top >= v.top - 1 && r.bottom <= v.bottom + 1)).length; return { full, part }; };
      const heights = new Set([...box.children].map(e => Math.round(e.getBoundingClientRect().height / k)));
      const first = () => { const v = inner(); return [...box.children].findIndex(e => e.getBoundingClientRect().top >= v.top - 1); };
      const mk = () => { const u = document.getElementById('ep-up'), dn = document.getElementById('ep-down'), b = box.getBoundingClientRect(), vis = e => e.getBoundingClientRect().width > 0; const k2 = uiScale(), mid = e => { const r = e.getBoundingClientRect(); return (r.top + r.bottom) / 2; }, across = e => { const r = e.getBoundingClientRect(); return r.left > b.left && r.right < b.right; }; const offU = vis(u) && (Math.abs(mid(u) - (b.top + 6 * k2)) > 2 || !across(u)), offD = vis(dn) && (Math.abs(mid(dn) - (b.bottom - 6 * k2)) > 2 || !across(dn)); return (vis(u) ? 'U' : '-') + (vis(dn) ? 'D' : '-') + (offU || offD ? '!' : ''); };
      const res = { sc, marks: [mk()], rows: box.__rows, heights: [...heights].join(), start: view(), steps: [], panelIn: box.getBoundingClientRect().bottom <= document.getElementById('detail-series').getBoundingClientRect().bottom + 1 };
      focusEl(box.children[0]); await wait(60);
      const press = async key => { document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: key, which: key, bubbles: true })); await wait(70); };
      for (let i = 0; i < box.__rows + 3; i++) { await press(40); const v = view(); res.steps.push(first() + ':' + v.full + '/' + v.part); }
      res.marks.push(mk());
      for (let i = 0; i < 4; i++) { await press(38); const v = view(); res.steps.push('u' + first() + ':' + v.full + '/' + v.part); }
      focusEl(box.children[39]); await wait(80); res.marks.push(mk()); res.end = view(); res.endFocusIn = box.children[39].getBoundingClientRect().bottom <= inner().bottom + 1;
      out.push(res); }
    d.seasons[d.season] = keep; settings.uiScale = 0; applyUiScale(); renderEpisodes(); await wait(120); focusEl(document.getElementById('detail-episodes').children[0]); return out; });
  for (const e of epl) { console.log('episode list :', JSON.stringify(e));
    const parts = e.steps.map(x => x.split('/')[1]).some(x => x !== '0'), fulls = e.steps.map(x => +x.split(':')[1].split('/')[0]).some(x => x !== e.rows);
    const firsts = e.steps.filter(x => x[0] !== 'u').map(x => +x.split(':')[0]);
    if (e.rows < 3 || e.heights !== '52' || e.start.full !== e.rows || e.start.part || parts || fulls || e.end.part || e.end.full !== e.rows || !e.endFocusIn || !e.panelIn) console.log('TypeError: episode list must show whole rows only (size ' + e.sc + ')');
    if (e.marks.join() !== '-D,UD,U-') console.log('TypeError: arrows must show where there are more episodes (size ' + e.sc + '): ' + e.marks.join());
    if (firsts[e.rows - 2] !== 0 || firsts[e.rows - 1] !== 1 || firsts[e.rows] !== 2) console.log('TypeError: episode list must scroll one row at a time (size ' + e.sc + '): ' + firsts.join());
  }
  // the title uses the whole width beside the poster and the panel starts under it, ending level with the facts card
  const wide = await p.evaluate(() => { const r = x => document.getElementById(x).getBoundingClientRect(); const t = r('detail-title'), s = r('detail-series'), po = r('detail-poster-wrap'), fa = r('detail-facts'), ch = r('detail-chips');
    return { toEdge: Math.round(s.right - t.right), afterPoster: t.left > po.right, above: Math.round(s.top - t.bottom), chipsBelow: ch.top >= t.bottom - 1, bottoms: Math.round(Math.abs(s.bottom - fa.bottom)), tops: Math.round(Math.abs(t.top - po.top)) }; });
  console.log('wide title   :', JSON.stringify(wide));
  const lefts = await p.evaluate(() => { const l = q => { const e = document.querySelector(q); return e ? Math.round(e.getBoundingClientRect().left) : null; }; return [l('#detail-title'), l('#detail-chips > *'), l('#detail-actions button:not(.hidden)'), l('#detail-plot')]; });
  console.log('left edges   :', JSON.stringify(lefts)); if (lefts.some(x => x === null || Math.abs(x - lefts[0]) > 1)) console.log('TypeError: title, chips, buttons and synopsis must share the left edge');
  if (Math.abs(wide.toEdge) > 2 || !wide.afterPoster || wide.above < 4 || !wide.chipsBelow || wide.bottoms > 2 || wide.tops > 2) console.log('TypeError: title must span to the right edge, above the episode panel');
  if (!side.beside || !side.inView || side.scrollTop !== 0 || !side.rowInside) { console.log('TypeError: episode panel is not beside the title or is cut'); }
  await p.screenshot({ path: __dirname + '/out/titles-and-filters-25-detail-series.jpg', type: 'jpeg', quality: 72 });
  await p.keyboard.down('Enter'); await sleep(900); await p.keyboard.up('Enter'); await sleep(200);
  console.log('hold OK seen :', await p.evaluate(() => document.activeElement.className + ' num=' + document.activeElement.querySelector('.num').textContent + ' | btn ' + document.getElementById('detail-play').textContent + ' | toast ' + document.getElementById('toast').textContent));
  await p.evaluate(() => document.getElementById('detail-play').click()); await sleep(800);
  console.log('plays        :', await p.evaluate(() => player.item.name + ' E' + player.item.num));
  await p.evaluate(() => showOverlay('menu')); await sleep(200); console.log('menu         :', await p.evaluate(() => [...document.getElementById('player-menu').children].map(x => x.textContent).join(' | ')));
  // skip intro: a floating button (not a menu entry), only before INTRO_END; OK jumps there once
  await p.evaluate(() => { hideOverlay(); settings.skipIntro = false; __av.setPos(15000); }); await sleep(900); console.log('skip disabled:', await p.evaluate(() => 'shown=' + !document.getElementById('skip-intro').classList.contains('hidden'))); if (await p.evaluate(() => !document.getElementById('skip-intro').classList.contains('hidden'))) console.log('LASTERROR skip intro shown although turned off in settings'); await p.evaluate(() => { settings.skipIntro = true; });
  await p.evaluate(() => { hideOverlay(); __av.setPos(20000); }); await sleep(900);
  console.log('skip button  :', await p.evaluate(() => 'shown=' + !document.getElementById('skip-intro').classList.contains('hidden') + ' inMenu=' + menuButtons().some(b => b.id === 'skip')));
  await p.screenshot({ path: __dirname + '/out/titles-skip-intro.jpg', type: 'jpeg', quality: 70 });
  await p.keyboard.press('Enter'); await sleep(900);
  console.log('skip         :', await p.evaluate(() => JSON.stringify(__av.log.filter(l => l.name === 'seekTo').slice(-1)[0].args[0]) + ' shown=' + !document.getElementById('skip-intro').classList.contains('hidden') + ' overlay=' + ui.overlay));
  await p.evaluate(() => __av.setPos(30000)); await sleep(900); console.log('not again    :', await p.evaluate(() => 'shown=' + !document.getElementById('skip-intro').classList.contains('hidden')));
  await p.evaluate(() => showOverlay('menu')); await sleep(300);
  await p.evaluate(() => { player.pos = player.dur * 0.93; saveResume(); }); console.log('93% -> seen  :', await p.evaluate(() => JSON.stringify(Object.values(seen)[0].e)));
  await key('Escape'); await sleep(300); if (await p.evaluate(() => player.full)) { await key('Escape'); await sleep(500); } console.log('detail open  :', await p.evaluate(() => !!ui.detail + ' full=' + player.full)); console.log('after exit   :', await p.evaluate(() => document.getElementById('detail-play').textContent + ' | seen rows ' + document.querySelectorAll('#detail-episodes .ep.seen').length));
  await p.evaluate(() => { const l = document.getElementById('detail-episodes'); l.lastElementChild.focus(); }); await key('ArrowDown'); console.log('eps -> similar:', await f()); await key('ArrowUp'); console.log('similar up   :', await f());
  // title page: watched before favourite, cast closes the facts card, versions are not listed twice
  const page = await p.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    closeDetail(); switchTab('movies', true); await wait(400);
    const it = getIndex(data.movies.items).visible.filter(i => i.variants)[0]; openDetail(it); await wait(900);
    const btns = [...document.querySelectorAll('#detail-actions button')].filter(isVisible).map(b => b.id);
    const facts = [...document.querySelectorAll('#detail-facts .fact dt')].map(d => d.textContent);
    return { btns, facts, versionsRow: document.querySelectorAll('#detail-versions [data-focusable]').length };
  });
  console.log('title page   :', JSON.stringify(page));
  if (page.btns.indexOf('detail-watched') === -1 || page.btns.indexOf('detail-fav') !== page.btns.indexOf('detail-watched') + 1 || page.btns[0] !== 'detail-play') console.log('LASTERROR title page: favourite must come right after watched');
  if (page.facts.includes('Versões') || page.versionsRow < 2) console.log('LASTERROR title page: versions belong only to the row above the buttons');
  if (page.facts.includes('Elenco') && page.facts[page.facts.length - 1] !== 'Elenco') console.log('LASTERROR title page: cast must close the facts card');
  // fullscreen: the clock is on the right for a film, an episode and a channel, at the three sizes
  for (const sc of [0, 1, 2]) for (const kind of ['film', 'live']) {
    const c = await p.evaluate(async a => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      settings.uiScale = a[0]; applyUiScale();
      if (a[1] === 'film') document.getElementById('detail-play').click();
      else { closeDetail(); switchTab('live', true); const list = getIndex(data.live.items).visible; playItem(list[0], { full: true, list }); }
      await wait(1200); showOverlay('bar'); await wait(200);
      const r = document.getElementById('player-clock').getBoundingClientRect();
      const res = { right: Math.round(innerWidth - r.right), left: Math.round(r.left), text: document.getElementById('player-clock').textContent };
      hideOverlay(); exitFullscreen(); stopVideo(); await wait(300); return res;
    }, [sc, kind]);
    console.log('clock ' + kind + ' size ' + sc + ':', JSON.stringify(c));
    if (!(c.right >= 0 && c.right < 140 && c.left > 960 && /\d\d:\d\d/.test(c.text))) console.log('LASTERROR fullscreen clock is not on the right (' + kind + ', size ' + sc + ')');
    if (kind === 'live') await p.evaluate(async () => { switchTab('movies', true); await new Promise(r => setTimeout(r, 300)); openDetail(getIndex(data.movies.items).visible.filter(i => i.variants)[0]); await new Promise(r => setTimeout(r, 700)); });
  }
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); closeDetail(); });
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors) + (ui.lastError || '')));
  // ---- a title with one version only still says what that version is (subtitled, 4K...), as a label that takes no focus
  const only = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); const out = [];
    for (const kind of ['movies', 'series']) { switchTab(kind, true); await wait(500);
      const it = data[kind].items.find(x => !x.variants && x.v); if (!it) { out.push({ kind, missing: true }); continue; } const keep = it.v; it.v = Object.assign({}, keep, { audio: 'leg', res: 3 });   // as if the provider had named it "... FHD [L]"
      openDetail(it); await wait(600); const box = document.getElementById('detail-versions');
      document.getElementById('detail-play').focus(); document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 38, which: 38, bubbles: true })); await wait(120);
      out.push({ kind, shown: !box.classList.contains('hidden') && box.getBoundingClientRect().height > 0, text: box.textContent, focusables: box.querySelectorAll('[data-focusable]').length, focusStays: document.activeElement.id === 'detail-play',
        left: Math.round(box.firstElementChild.getBoundingClientRect().left - document.getElementById('detail-play').getBoundingClientRect().left) });
      closeDetail(); it.v = keep; await wait(200);
      const plain = data[kind].items.find(x => !x.variants && x.v && !x.v.audio && x.v.res === undefined); if (plain) { openDetail(plain); await wait(400); out.push({ kind, plainHidden: document.getElementById('detail-versions').classList.contains('hidden') || !!document.getElementById('detail-versions').textContent }); closeDetail(); await wait(200); } }
    return out; });
  console.log('one version  :', JSON.stringify(only));
  for (const o of only) { if (o.missing) continue; if ('shown' in o && (!o.shown || o.text !== 'Legendado · FHD' || o.focusables || !o.focusStays || Math.abs(o.left) > 6)) console.log('TypeError: single version label (' + o.kind + ')'); }
  if (!only.some(o => o.shown)) console.log('TypeError: no single-version subtitled title found in the mock');
  await b.close();
  if (errs.length) process.exit(1);
})();
