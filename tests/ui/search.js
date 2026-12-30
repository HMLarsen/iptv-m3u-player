const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(300);
  const key = async (k, n = 1, d = 90) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  const f = () => p.evaluate(() => { const z = zoneOf(document.activeElement); return (z ? zoneName(z) : '-') + ' | ' + document.activeElement.textContent.trim().replace(/\s+/g, ' ').slice(0, 34); });
  const rows = () => p.evaluate(() => ui.search.rows.map(r => r.id + ':' + r.list.length + '(' + (document.querySelector('[data-zone="sr-' + r.id + '"]') || document.getElementById('sr-grid')).children.length + ' shown)').join(' ') + ' | ' + document.getElementById('vsearch-info').textContent);
  const shape = () => p.evaluate(() => [...document.querySelectorAll('#sres [data-zone], .one #sr-grid')].map(z => zoneName(z) + (z.classList.contains('sgrid') ? ':grid' + z.getAttribute('data-cols') : ':row')).join(' '));
  // ---- general search: only from the top bar, one row per content type
  await p.evaluate(() => { stopVideo(); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); document.getElementById('top-search').focus(); });
  await key('Enter'); await sleep(2500);
  console.log('open (all)   :', await f(), '|', await rows(), '|', await shape());
  await p.screenshot({ path: __dirname + '/out/search-24-search-empty.jpg', type: 'jpeg', quality: 70 });
  for (const ch of 'amor') await p.keyboard.press(ch); await sleep(500);
  console.log('"amor"       :', await rows());
  await key('ArrowRight', 7); console.log('to results   :', await f()); await key('ArrowDown'); console.log('down         :', await f()); await key('ArrowDown'); console.log('down         :', await f()); await key('ArrowUp'); console.log('up           :', await f());
  await p.screenshot({ path: __dirname + '/out/search-24-search.jpg', type: 'jpeg', quality: 70 });
  await key('Enter'); await sleep(600); console.log('open title   :', await p.evaluate(() => ui.detail && (ui.detail.item.kind + ' ' + ui.detail.item.name)), '| tab', await p.evaluate(() => ui.tab));
  await key('Escape'); await sleep(300); console.log('back         :', await f());
  await key('ArrowRight', 20, 40); await sleep(200); console.log('lazy row     :', await rows());
  await key('Escape'); console.log('esc -> keys  :', await f());
  await p.evaluate(() => { searchKey('clear'); 'sessao de cinema'.split('').forEach(c => searchKey(c === ' ' ? 'space' : c)); }); await sleep(500);
  console.log('by programme :', await rows(), '|', await p.evaluate(() => [...document.querySelectorAll('[data-zone="sr-now"] .chan-card')].slice(0, 3).map(c => c.querySelector('.title').textContent + ' -> ' + (c.querySelector('.prog') || {}).textContent).join(' ; ')));
  // channels found by name and channels found by programme never share a section
  const split = await p.evaluate(async () => {
    const hit = getIndex(data.live.items).visible.filter(it => { const e = data.epgCache[currentVariant(it).key]; return e && e.now; })[0];
    const word = normalize(data.epgCache[currentVariant(hit).key].now.title).split(' ').filter(w => w.length > 3)[0];
    const other = getIndex(data.live.items).visible.filter(it => it !== hit)[0];
    data.epgCache[currentVariant(other).key] = { now: { title: 'Especial ' + hit.name, start: Date.now() - 60000, stop: Date.now() + 3600000 }, upcoming: [], at: Date.now() };
    searchKey('clear'); normalize(hit.name).split('').forEach(c => searchKey(c === ' ' ? 'space' : c));
    await new Promise(r => setTimeout(r, 500));
    const rows = ui.search.rows.filter(r => r.kind === 'live');
    return { word, ids: rows.map(r => r.id + ':' + r.list.length).join(','), named: (rows.filter(r => r.id === 'live')[0] || { list: [] }).list.every(e => !e.prog), showing: (rows.filter(r => r.id === 'now')[0] || { list: [{}] }).list.every(e => !!e.prog),
      headings: [...document.querySelectorAll('#sres .srow h3')].map(h => h.firstChild.textContent).join(' | '), dom: [...document.querySelectorAll('[data-zone="sr-live"] .prog')].filter(e => e.textContent).length + '/' + [...document.querySelectorAll('[data-zone="sr-now"] .chan-card')].length };
  });
  console.log('split        :', JSON.stringify(split));
  // every card on screen in a result grid has its picture (or its initial), not an empty frame
  await key('Escape'); await key('Escape'); await p.evaluate(() => { switchTab('live', true); openSearch('live'); searchKey('a'); }); await sleep(900);
  const blank = await p.evaluate(() => [...document.querySelectorAll('#sr-grid .chan-card')].filter(c => { const r = c.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }).filter(c => { const img = c.querySelector('img'); return img && img.hasAttribute('data-src') && !img.getAttribute('src'); }).length);
  console.log('grid covers  : cards on screen without a picture =', blank); if (blank) console.log('LASTERROR result grid shows cards whose picture was never asked for');
  await key('Escape'); await key('Escape'); await p.evaluate(() => { openSearch('all'); });
  if (!/live:\d+,now:\d+/.test(split.ids) || !split.named || !split.showing || split.dom.split('/')[0] !== '0' || split.dom.split('/')[1] === '0') console.log('LASTERROR channel search mixes name and programme matches');
  await key('ArrowRight', 7); await key('ArrowDown'); console.log('into 2nd sec :', await p.evaluate(() => zoneName(zoneOf(document.activeElement))));
  await p.screenshot({ path: __dirname + '/out/search-split.jpg', type: 'jpeg', quality: 70 });
  await p.screenshot({ path: __dirname + '/out/search-24-search-prog.jpg', type: 'jpeg', quality: 70 });
  await key('Escape'); await key('Escape'); await sleep(200); console.log('closed (all) :', await p.evaluate(() => document.activeElement.id + ' search=' + !!ui.search));
  // ---- search inside Live TV: channels only, as a grid
  await p.evaluate(() => document.getElementById('live-search').focus()); await key('Enter'); await sleep(600);
  console.log('open (live)  :', await rows(), '|', await shape());
  for (const ch of 'hbo') await p.keyboard.press(ch); await sleep(500); console.log('"hbo"        :', await rows(), '|', await shape());
  await p.screenshot({ path: __dirname + '/out/search-24-scoped-live.jpg', type: 'jpeg', quality: 70 });
  await key('ArrowRight', 7); console.log('first card   :', await f()); await key('Enter'); await sleep(800);
  console.log('pick channel :', await p.evaluate(() => 'search=' + !!ui.search + ' tab=' + ui.tab + ' cat=' + ui.live.cat + ' playing=' + (player.item && player.item.name)), '|', await f());
  // ---- search inside Movies: movies only, as a grid that moves a whole row down
  await p.evaluate(() => { stopVideo(); switchTab('movies', true); }); await sleep(1300);
  await p.evaluate(() => document.getElementById('vod-search').focus()); await key('Enter'); await sleep(400);
  console.log('open (movies):', await rows(), '|', await shape());
  for (const ch of 'a') await p.keyboard.press(ch); await sleep(500); console.log('"a"          :', await rows());
  await key('ArrowRight', 7); const i0 = await p.evaluate(() => [...document.activeElement.parentNode.children].indexOf(document.activeElement));
  await key('ArrowDown'); const i1 = await p.evaluate(() => [...document.activeElement.parentNode.children].indexOf(document.activeElement));
  console.log('grid down    :', i0, '->', i1, '| covers loaded', await p.evaluate(() => document.querySelectorAll('#sr-grid img[src]').length + ' of ' + document.querySelectorAll('#sr-grid img').length));
  await p.screenshot({ path: __dirname + '/out/search-24-scoped-movies.jpg', type: 'jpeg', quality: 70 });
  await key('Enter'); await sleep(600); console.log('open title   :', await p.evaluate(() => ui.detail && ui.detail.item.kind)); await key('Escape'); await sleep(300); console.log('back         :', await f());
  await key('Escape'); await key('Escape'); await sleep(200); console.log('closed       :', await p.evaluate(() => document.activeElement.id));
  await p.evaluate(() => { stopVideo(); switchTab('series', true); }); await sleep(1200); await p.evaluate(() => { openSearch('series'); 'zzqx'.split('').forEach(searchKey); }); await sleep(400);
  console.log('nothing      :', await rows()); await key('ArrowRight', 8); console.log('right stays  :', await f()); await key('Escape'); await sleep(200); console.log('closed       :', await f(), await p.evaluate(() => ui.vod.kind));
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors) + (ui.lastError || '')));
  await b.close();
  if (errs.length) process.exit(1);
})();
