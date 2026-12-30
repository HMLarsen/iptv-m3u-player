const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(300);
  const key = async (k, n = 1, d = 0) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); if (d) await sleep(d); } };
  // ---- movie grid
  await p.evaluate(() => { stopVideo(); switchTab('movies', true); }); await sleep(1400);
  await p.evaluate(() => { const big = []; for (let i = 0; i < 12000; i++) big.push({ kind: 'movie', key: 'mx' + i, id: 900000 + i, name: 'Filme ' + String(i).padStart(5, '0'), logo: '', cat: 'Cat ' + (i % 30), order: i, added: i, ext: 'mp4', year: '2020', v: {} }); data.movies.items = big; indexCache = []; ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); });
  const g = () => p.evaluate(() => { const box = document.getElementById('vod-grid'), w = box.__win, el = document.activeElement; const idx = ui.vod.list.findIndex(i => i.key === el.getAttribute('data-key')); const r = el.getBoundingClientRect(); return JSON.stringify({ total: w.list.length, dom: box.children.length, start: w.start, end: w.end, pad: Math.round(w.pad), focusIdx: idx, onScreen: r.top >= 0 && r.bottom <= 1080, scrollTop: Math.round(box.scrollTop) }); });
  console.log('grid start   ', await g());
  let ok = true, last = 0;
  const C = await p.evaluate(() => +document.getElementById('vod-grid').getAttribute('data-cols'));   // columns follow from the three fixed rows
  for (let i = 0; i < 150; i++) { await key('ArrowDown'); const idx = await p.evaluate(() => ui.vod.list.findIndex(x => x.key === document.activeElement.getAttribute('data-key'))); if (idx !== last + C) { ok = false; console.log('  broke at row', i, 'idx', idx, 'expected', last + C); break; } last = idx; }
  await sleep(100); console.log('150 rows down', await g(), 'sequence ok:', ok);
  await p.screenshot({ path: __dirname + '/out/windowed-lists-21-grid-deep.jpg', type: 'jpeg', quality: 60 });
  ok = true;
  for (let i = 0; i < 150; i++) { await key('ArrowUp'); const idx = await p.evaluate(() => ui.vod.list.findIndex(x => x.key === document.activeElement.getAttribute('data-key'))); if (idx !== last - C) { ok = false; console.log('  broke going up at', i, 'idx', idx, 'expected', last - C); break; } last = idx; }
  await sleep(100); console.log('150 rows up  ', await g(), 'sequence ok:', ok);
  // jump: open and close a title far down the list
  console.log('jump far     ', await p.evaluate(() => { const it = ui.vod.list[5003]; const el = ensureVodRendered(it); el.focus(); el.scrollIntoView({ block: 'center' }); const w = document.getElementById('vod-grid').__win; return JSON.stringify({ found: !!el, start: w.start, end: w.end, dom: document.getElementById('vod-grid').children.length, pad: Math.round(w.pad) }); }));
  await key('ArrowDown', 3); await key('ArrowRight'); const before = await p.evaluate(() => ui.vod.list.findIndex(x => x.key === document.activeElement.getAttribute('data-key')));
  await key('Enter'); await sleep(500); await key('Escape'); await sleep(300); console.log('detail round trip idx', before, '->', await p.evaluate(() => ui.vod.list.findIndex(x => x.key === document.activeElement.getAttribute('data-key'))), await g());
  const cut = await p.evaluate(() => ['vod-grid'].map(id => { const box = document.getElementById(id), r = box.getBoundingClientRect(); const vis = [...box.children].map(k => k.getBoundingClientRect()).filter(k => k.bottom > r.top + 1 && k.top < r.bottom - 1); return id + ': rows=' + box.__win.rows + ' visible=' + vis.length + ' cut=' + vis.filter(k => k.top < r.top - 1 || k.bottom > r.bottom + 1).length; }).join(' '));
  console.log('whole rows   ', cut); if (!/cut=0/.test(cut)) console.log('LASTERROR an item is cut by the scroll');
  // the page itself must never scroll, however deep the grid goes
  await p.evaluate(() => { const it = ui.vod.list[9000]; const el = ensureVodRendered(it); el.focus(); el.scrollIntoView({ block: 'center' }); }); await key('ArrowDown', 40); await sleep(100);
  const page = await p.evaluate(() => JSON.stringify({ topbar: Math.round(document.getElementById('topbar').getBoundingClientRect().top), gridH: document.getElementById('vod-grid').clientHeight, appScroll: document.getElementById('app').scrollTop, dom: document.getElementById('vod-grid').children.length }));
  console.log('page fixed   ', page);
  if (!/"topbar":0,/.test(page) || !/"appScroll":0/.test(page)) console.log('LASTERROR the page scrolled with the grid');
  // ---- channel list
  await p.evaluate(() => { switchTab('live', true); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }); await sleep(300);
  const l = () => p.evaluate(() => { const box = document.getElementById('live-chans'), w = box.__win; const idx = ui.live.list.indexOf(ui.focusedLive); const r = document.activeElement.getBoundingClientRect(); return JSON.stringify({ total: w.list.length, dom: box.children.length, start: w.start, end: w.end, focusIdx: idx, onScreen: r.top >= 0 && r.bottom <= 1080 }); });
  const total = await p.evaluate(() => ui.live.list.length);
  await key('ArrowDown', total - 1); await sleep(200); console.log('live bottom  ', await l());
  await key('ArrowDown'); console.log('past end     ', await l());
  await key('ArrowUp', total - 1); await sleep(200); console.log('live top     ', await l(), 'pad', await p.evaluate(() => document.getElementById('live-chans').style.paddingTop));
  console.log('ensure last  ', await p.evaluate(() => { const it = ui.live.list[ui.live.list.length - 3]; const row = ensureLiveRendered(it); return !!row && row.textContent.includes(it.name); }));
  console.log('errs', errs, await p.evaluate(() => ui.lastError || ''));
  await b.close();
  if (errs.length) process.exit(1);
})();
