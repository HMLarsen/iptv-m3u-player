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
    for (const kind of ['movies']) { switchTab(kind, true); await wait(500);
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
