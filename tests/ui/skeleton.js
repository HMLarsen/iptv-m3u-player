// Still placeholders: covers without a picture, and the title page while the provider answers.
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

  // ---- covers: no name inside the card, a mark behind the picture, the name under the card
  await p.evaluate(() => switchTab('movies', true)); await sleep(900);
  const cards = await p.evaluate(() => [...document.querySelectorAll('#rails .poster:not(.more)')].slice(0, 12).map(c => { const cover = c.querySelector('.cover'); const own = [...cover.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('');
    return { text: own, mark: (getComputedStyle(cover).backgroundImage.match(/gradient/g) || []).length >= 3 && !/svg/.test(getComputedStyle(cover).backgroundImage), title: c.querySelector('.nm').textContent.length > 0 && !c.querySelector('.title') }; }));
  console.log('covers     :', cards.length, JSON.stringify(cards[0]));
  if (cards.length < 6 || cards.some(c => c.text || !c.mark || !c.title)) bad('cover placeholder: mark in the card, its name ready for a card with no picture');
  // a cover that fails keeps the mark (the picture is removed)
  const failed = await p.evaluate(async () => { const img = document.querySelector('#rails .poster:not(.more) img[src]'); if (!img) return 'removed'; const c = img.closest('.poster');
    img.removeAttribute('data-full'); img.src = 'data:image/png;base64,AAAA'; await new Promise(r => setTimeout(r, 900)); return c.querySelector('img') ? 'img still there' : 'removed'; });
  // a picture is visible only after it loaded: while pending or broken nothing of it shows
  const hid = await p.evaluate(async () => { const box = document.querySelector('#rails .poster:not(.more) .cover'); const img = document.createElement('img'); img.setAttribute('data-auto', ''); box.appendChild(img);
    const before = getComputedStyle(img).visibility; img.src = '/img/slow-or-missing-' + Date.now() + '.png'; const during = getComputedStyle(img).visibility;
    const good = document.createElement('img'); good.setAttribute('data-auto', ''); box.appendChild(good);
    good.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'; await new Promise(r => setTimeout(r, 400));
    const res = { before, during, loaded: getComputedStyle(good).visibility }; img.remove(); good.remove(); return res; });
  console.log('img shown  :', JSON.stringify(hid)); if (hid.before !== 'hidden' || hid.during !== 'hidden' || hid.loaded !== 'visible') bad('pictures must stay hidden until they load');
  console.log('failed img :', failed); if (failed !== 'removed') bad('a cover that fails must leave the placeholder');
  await p.screenshot({ path: __dirname + '/out/skeleton-covers.jpg', type: 'jpeg', quality: 72 });
  const others = await p.evaluate(() => { switchTab('live', true); return true; }); await sleep(300); void others;

  // ---- film page with a slow provider (the series page: series-page.js)
  await p.evaluate(() => { window.__realGet = apiGet; window.__delay = 1600; window.__fail = false;
    apiGet = function () { const a = arguments; return new Promise((res, rej) => setTimeout(() => (window.__fail ? rej(new Error('down')) : res(window.__realGet.apply(null, a))), window.__delay)); }; });
  for (const tab of ['movies']) {
    await p.evaluate(t => { data.infoCache = {}; switchTab(t, true); }, tab); await sleep(800);
    await p.evaluate(t => openDetail(getIndex(data[t].items).visible[7]), tab); await sleep(120);
    const early = await p.evaluate(() => { const el = id => document.getElementById(id), h = id => Math.round(el(id).getBoundingClientRect().height), block = id => !el(id).textContent && h(id) >= 28 && /gradient/.test(getComputedStyle(el(id)).backgroundImage);
      return { loading: el('detail').classList.contains('loading'), waiting: ['sh-kicker', 'sh-meta', 'sh-plot', 'sh-facts'].filter(block), actTop: el('sh-act').offsetTop, facts: h('sh-facts'),
        sim: document.querySelectorAll('#sh-more .simcard.sk').length, title: el('sh-title').textContent.length > 0,
        focus: document.activeElement.id, moving: (document.getAnimations ? document.getAnimations() : []).filter(a => a.effect && a.effect.target && el('show').contains(a.effect.target) && a.effect.target.id !== 'sh-poster-box').length }; });
    console.log(tab, 'loading :', JSON.stringify(early));
    if (!early.loading || early.waiting.length !== 4 || early.facts < 200 || early.sim !== 2 || !early.title || early.focus !== 'sh-play') bad(tab + ': placeholders while loading');
    if (early.moving) bad(tab + ': placeholders must not be animated');
    await p.screenshot({ path: __dirname + '/out/skeleton-film-page.jpg', type: 'jpeg', quality: 72 });
    await sleep(600);
    const mid = await p.evaluate(() => ({ sk: document.querySelectorAll('#sh-more .sk').length, real: document.querySelectorAll('#sh-more [data-focusable]').length }));
    if (mid.sk !== 0 || mid.real < 1) bad(tab + ': similar titles must replace their placeholders: ' + JSON.stringify(mid));
    await sleep(1500);
    const late = await p.evaluate(() => ({ loading: document.getElementById('detail').classList.contains('loading'), plot: document.getElementById('sh-plot').textContent.length, facts: document.getElementById('sh-facts').children.length, sk: document.querySelectorAll('#show .sk').length, actTop: document.getElementById('sh-act').offsetTop }));
    console.log(tab, 'loaded  :', JSON.stringify(late));
    if (late.loading || late.sk || !late.facts || !late.plot) bad(tab + ': placeholders must go when the details arrive');
    if (late.actTop !== early.actTop) bad(tab + ': the buttons moved when the details arrived');
    await p.evaluate(() => closeDetail()); await sleep(300);
  }
  // ---- another version of the same title: the page stays put (same work), only the file's details change
  for (const tab of ['movies']) {
    await p.evaluate(t => { data.infoCache = {}; window.__delay = 50; switchTab(t, true); }, tab); await sleep(700);
    const has = await p.evaluate(t => { const it = data[t].items.find(i => i.variants && i.variants.length > 1); if (!it) return false; openDetail(it); return true; }, tab);
    if (!has) { bad(tab + ': no title with two versions in the mock'); continue; }
    await sleep(900);
    const state = () => p.evaluate(() => { const el = id => document.getElementById(id), sim = document.querySelector('#sh-more [data-focusable]');
      return { loading: el('detail').classList.contains('loading'), sk: document.querySelectorAll('#show .sk').length, same: !!(sim || {}).__mark, plot: el('sh-plot').textContent, title: el('sh-title').textContent, poster: el('sh-poster').src, facts: el('sh-facts').children.length,
        simTop: Math.round(el('sh-more-wrap').getBoundingClientRect().top), back: el('detail-backdrop').__url, on: el('sh-vers').querySelectorAll('.on').length, sheet: !el('sh-side').classList.contains('hidden'), focus: document.activeElement.id, sel: ui.detail.item.sel }; });
    await p.evaluate(() => { const sim = document.querySelector('#sh-more [data-focusable]'); if (sim) sim.__mark = 1; window.__delay = 1200; document.getElementById('sh-ver').focus(); });
    const before = await state();
    await p.keyboard.press('Enter'); await sleep(200); const open = await state();
    await p.keyboard.press(before.sel === 0 ? 'ArrowDown' : 'ArrowUp'); await p.keyboard.press('Enter'); await sleep(250);
    const during = await state(); await sleep(1500); const after = await state();
    console.log(tab, 'version :', JSON.stringify(during), 'sel', before.sel, '->', after.sel);
    if (!open.sheet || during.sheet || during.focus !== 'sh-ver' || after.sel === before.sel || after.on !== 1) bad(tab + ': the button opens the sheet, OK chooses, closes it and goes back to the button');
    for (const s of [during, after]) if (s.loading || s.sk || !s.same || s.plot !== before.plot || s.title !== before.title || s.poster !== before.poster || s.back !== before.back || s.facts !== before.facts || s.simTop !== before.simTop) bad(tab + ': another version must not redraw the page or the similar titles');
    await p.evaluate(() => { closeDetail(); window.__delay = 1600; }); await sleep(300);
  }
  // provider fails: placeholders go away too
  await p.evaluate(() => { data.infoCache = {}; window.__fail = true; window.__delay = 400; switchTab('movies', true); }); await sleep(700);
  await p.evaluate(() => openDetail(getIndex(data.movies.items).visible[9])); await sleep(150);
  const f1 = await p.evaluate(() => document.getElementById('detail').classList.contains('loading')); await sleep(900);
  const f2 = await p.evaluate(() => document.getElementById('detail').classList.contains('loading'));
  console.log('failure    :', f1, '->', f2); if (!f1 || f2) bad('placeholders must go when the provider fails');
  const f3 = await p.evaluate(() => document.querySelectorAll('#show .sk').length + (document.getElementById('sh-facts').children.length && document.getElementById('sh-meta').textContent ? 0 : 100)); if (f3) bad('after a failure the page shows what it knows, not placeholders');
  // leaving in the middle and opening a cached title leaves nothing behind
  await p.evaluate(() => { window.__fail = false; window.__delay = 1200; closeDetail(); openDetail(getIndex(data.movies.items).visible[3]); }); await sleep(100);
  await p.evaluate(() => { closeDetail(); apiGet = window.__realGet; }); await sleep(1500);
  await p.evaluate(() => openDetail(getIndex(data.movies.items).visible[3])); await sleep(700);
  await p.evaluate(() => { closeDetail(); openDetail(getIndex(data.movies.items).visible[3]); }); await sleep(100);
  if (await p.evaluate(() => document.getElementById('detail').classList.contains('loading'))) bad('a cached title must not show placeholders');
  await p.evaluate(() => closeDetail());
  console.log('errs', errs, await p.evaluate(() => ui.lastError || ''));
  await b.close();
  if (errs.length) process.exit(1);
})();
