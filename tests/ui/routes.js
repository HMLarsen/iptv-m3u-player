// Back retraces the way: title pages opened from "Relacionados" return to the title they came from.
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
  const key = async (k, n = 1) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(110); } };
  const st = () => p.evaluate(() => ({ title: ui.detail ? ui.detail.item.name : null, trail: ui.detailTrail.length, zone: zoneName(zoneOf(document.activeElement)) || '', key: document.activeElement.getAttribute('data-key') || document.activeElement.id || '', search: !!ui.search }));
  const openSimilar = async n => { // focus the n-th card of "Relacionados" with the remote and press OK
    await p.waitForFunction(() => document.querySelectorAll('#sh-rel [data-focusable]').length > 2, null, { timeout: 8000 });
    await p.evaluate(() => { showTab('rel'); focusZone('sh-rel'); }); await key('ArrowRight', n); const k = (await st()).key; await key('Enter'); await sleep(700); return k;
  };

  for (const tab of ['movies']) {
    await p.evaluate(t => switchTab(t, true), tab); await sleep(800);
    await p.evaluate(() => focusVodContent()); await key('ArrowRight', 2); const gridKey = (await st()).key; await key('Enter'); await sleep(700);
    const a = await st(); const k1 = await openSimilar(1); const b1 = await st(); const k2 = await openSimilar(2); const c = await st();
    console.log(tab, 'chain:', a.title, '>', b1.title, '>', c.title, 'trail', c.trail);
    if (!a.title || a.title === b1.title || b1.title === c.title || c.trail !== 2) bad(tab + ': opening similar titles must stack two pages');
    await key('Escape'); await sleep(900); const r1 = await st();
    console.log(tab, 'back 1:', JSON.stringify(r1));
    if (r1.title !== b1.title || r1.zone !== 'sh-rel' || r1.key !== k2) bad(tab + ': first Back must return to the second title, on the card that was opened');
    await key('Escape'); await sleep(900); const r2 = await st();
    console.log(tab, 'back 2:', JSON.stringify(r2));
    if (r2.title !== a.title || r2.key !== k1) bad(tab + ': second Back must return to the first title');
    await key('Escape'); await sleep(500); const r3 = await st();
    console.log(tab, 'back 3:', JSON.stringify(r3));
    if (r3.title !== null || r3.key !== gridKey || r3.trail !== 0) bad(tab + ': third Back must close the page and return to the grid card');
    // a fresh page from the grid starts a fresh trail
    await key('Enter'); await sleep(600); await openSimilar(0); await p.evaluate(() => closeDetail()); await sleep(300);
    await p.evaluate(() => focusVodContent()); await key('Enter'); await sleep(600); const fresh = await st();
    if (fresh.trail !== 0) bad(tab + ': a page opened from the grid must not inherit an old trail');
    await key('Escape'); await sleep(400); if ((await st()).title !== null) bad(tab + ': Back on a fresh page closes it');
  }

  // playing in between: title > similar > play > Back (leaves fullscreen) > Back (first title)
  await p.evaluate(() => switchTab('movies', true)); await sleep(700); await p.evaluate(() => focusVodContent()); await key('Enter'); await sleep(700);
  const first = (await st()).title; await openSimilar(1); const second = (await st()).title;
  await p.evaluate(() => { showTab('info'); document.getElementById('sh-play').focus(); }); await key('Enter'); await sleep(1500);
  const playing = await p.evaluate(() => !!player.item && ui.full !== false);
  await key('Escape'); await sleep(300); await key('Escape'); await sleep(700);
  let s1 = await st(); if (s1.title === null || !playing) bad('after playing, Back must leave the video and stay on the title page: ' + JSON.stringify(s1));
  for (let i = 0; i < 3 && (await st()).title === second; i++) { await key('Escape'); await sleep(900); }
  s1 = await st(); console.log('after play :', second, '>', JSON.stringify(s1));
  if (s1.title !== first) bad('Back after watching a similar title must return to the first title');
  await p.evaluate(() => { stopVideo(); closeDetail(); }); await sleep(300);

  // from the search: title > similar > Back > Back lands on the search again
  await p.evaluate(() => openSearch()); await sleep(1500);
  for (const ch of 'amor') await p.keyboard.press(ch); await sleep(900);
  const row = await p.evaluate(() => { const r = ui.search.rows.filter(x => /mov|film|vod/i.test(x.id) && x.list.length)[0]; return r ? r.id : null; });
  if (row) {
    await p.evaluate(id => focusZone('sr-' + id), row); await key('Enter'); await sleep(700);
    const sa = await st();
    if (sa.title) {
      await openSimilar(1); const sb = await st(); await key('Escape'); await sleep(900); const back = await st(); await key('Escape'); await sleep(500); const end = await st();
      console.log('search     :', sa.title, '>', sb.title, '| back', back.title, '| end', JSON.stringify(end));
      if (back.title !== sa.title || end.title !== null || !end.search) bad('search: Back must go similar > title > search results');
    } else bad('search: the film result did not open a title page');
  } else bad('search: no film row for the query');
  console.log('errs', errs, await p.evaluate(() => ui.lastError || ''));
  await b.close();
  if (errs.length) process.exit(1);
})();
