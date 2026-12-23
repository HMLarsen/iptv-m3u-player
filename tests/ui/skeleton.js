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

  // ---- title page with a slow provider
  await p.evaluate(() => { window.__realGet = apiGet; window.__delay = 1600; window.__fail = false;
    apiGet = function () { const a = arguments; return new Promise((res, rej) => setTimeout(() => (window.__fail ? rej(new Error('down')) : res(window.__realGet.apply(null, a))), window.__delay)); }; });
  for (const tab of ['movies', 'series']) {
    await p.evaluate(t => { data.infoCache = {}; switchTab(t, true); }, tab); await sleep(800);
    await p.evaluate(t => openDetail(getIndex(data[t].items).visible[7]), tab); await sleep(120);
    const early = await p.evaluate(() => { const h = id => Math.round(document.getElementById(id).getBoundingClientRect().height); const bg = (id, pseudo) => getComputedStyle(document.getElementById(id), pseudo || null).backgroundImage;
      return { loading: document.getElementById('detail').classList.contains('loading'), plot: document.getElementById('detail-plot').textContent ? 'text' : h('detail-plot'), plotBg: /gradient/.test(bg('detail-plot')),
        facts: document.querySelectorAll('#detail-facts .fact.sk').length === 8 && document.querySelectorAll('#detail-facts .fact:not(.sk)').length === 0 && document.querySelectorAll('#detail-chips .sk').length === 3 && document.querySelectorAll('#detail-chips span:not(.sk)').length === 0 && document.getElementById('detail-similar-wrap').classList.contains('sk') && getComputedStyle(document.querySelector('#detail-similar-wrap h3')).color === 'rgba(0, 0, 0, 0)', eps: document.getElementById('detail-series').classList.contains('hidden') ? 'film' : /gradient/.test(bg('detail-episodes')),
        sim: document.querySelectorAll('#detail-similar .poster.sk').length, simShown: !document.getElementById('detail-similar-wrap').classList.contains('hidden'),
        focus: document.activeElement.id, moving: (document.getAnimations ? document.getAnimations() : []).filter(a => a.effect && a.effect.target && document.getElementById('detail').contains(a.effect.target)).length }; });
    console.log(tab, 'loading :', JSON.stringify(early));
    if (!early.loading || !early.facts || early.sim !== 10 || !early.simShown || early.focus !== 'detail-play') bad(tab + ': placeholders while loading');
    if (early.plot !== 'text' && (early.plot < 100 || !early.plotBg)) bad(tab + ': synopsis placeholder');
    if (tab === 'series' && early.eps !== true) bad('series: episode placeholder');
    if (early.moving) bad(tab + ': placeholders must not be animated');
    if (tab === 'series') await p.screenshot({ path: __dirname + '/out/skeleton-series-page.jpg', type: 'jpeg', quality: 72 });
    else await p.screenshot({ path: __dirname + '/out/skeleton-film-page.jpg', type: 'jpeg', quality: 72 });
    await sleep(600);
    const mid = await p.evaluate(() => ({ sk: document.querySelectorAll('#detail-similar .poster.sk').length, real: document.querySelectorAll('#detail-similar [data-focusable]').length }));
    if (mid.sk !== 0 || mid.real < 1) bad(tab + ': similar titles must replace their placeholders: ' + JSON.stringify(mid));
    await sleep(1500);
    const late = await p.evaluate(() => ({ loading: document.getElementById('detail').classList.contains('loading'), plot: document.getElementById('detail-plot').textContent.length, eps: document.getElementById('detail-episodes').children.length, after: getComputedStyle(document.getElementById('detail-facts'), '::after').content }));
    console.log(tab, 'loaded  :', JSON.stringify(late));
    const left = await p.evaluate(() => document.querySelectorAll('#detail .sk').length + (document.getElementById('detail-facts').children.length ? 0 : 100));
    if (left) bad(tab + ': shaped placeholders must be replaced by the facts: ' + left);
    if (late.loading || late.after !== 'none' || (tab === 'series' && late.eps < 2)) bad(tab + ': placeholders must go when the details arrive');
    await p.evaluate(() => closeDetail()); await sleep(300);
  }
  // ---- the episode placeholder fills the panel, whatever height the list had before
  const fill = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); data.infoCache = {}; window.__delay = 30; switchTab('series', true); await wait(500);
    const list = getIndex(data.series.items).visible; openDetail(list[2]); await wait(700);
    // whatever left the list one row high (a list fitted while its panel was not laid out) must not survive the next opening
    const stale = document.getElementById('detail-episodes'); stale.style.flex = '0 0 auto'; stale.style.height = '64px'; const small = Math.round(stale.getBoundingClientRect().height / uiScale()); closeDetail(); window.__delay = 1600; openDetail(list[5]); await wait(200);
    const box = document.getElementById('detail-episodes'), panel = box.parentNode.getBoundingClientRect(), r = box.getBoundingClientRect();
    const out = { small, loading: document.getElementById('detail').classList.contains('loading'), empty: !box.firstChild, h: Math.round(r.height / uiScale()), gap: Math.round((panel.bottom - r.bottom) / uiScale()) }; await wait(1800); closeDetail(); return out; });
  console.log('episodes   :', JSON.stringify(fill)); if (!fill.loading || !fill.empty || fill.small > 80 || fill.h < 300 || fill.gap > 40) bad('the episode placeholder must fill its panel');
  // ---- another version of the same title: the page stays put (same work), only the episode panel reloads
  for (const tab of ['movies', 'series']) {
    await p.evaluate(t => { data.infoCache = {}; window.__delay = 50; switchTab(t, true); }, tab); await sleep(700);
    const has = await p.evaluate(t => { const it = data[t].items.find(i => i.variants && i.variants.length > 1); if (!it) return false; openDetail(it); return true; }, tab);
    if (!has) { bad(tab + ': no title with two versions in the mock'); continue; }
    await sleep(900);
    const before = await p.evaluate(() => { const sim = document.querySelector('#detail-similar [data-focusable]'); if (sim) sim.__mark = 1; window.__delay = 1200;
      const st = { plot: document.getElementById('detail-plot').textContent, title: document.getElementById('detail-title').textContent, poster: document.getElementById('detail-poster').src, sims: document.querySelectorAll('#detail-similar [data-focusable]').length, simTop: Math.round(document.getElementById('detail-similar-wrap').getBoundingClientRect().top), back: document.getElementById('detail-backdrop').__url };
      setVodVariant(ui.detail.item.sel === 0 ? 1 : 0); return st; });
    await sleep(250);
    const during = await p.evaluate(() => ({ loading: document.getElementById('detail').classList.contains('loading'), eps: document.getElementById('detail').classList.contains('loading-eps'), plot: document.getElementById('detail-plot').textContent, sims: document.querySelectorAll('#detail-similar [data-focusable]').length, same: !!(document.querySelector('#detail-similar [data-focusable]') || {}).__mark, sk: document.querySelectorAll('#detail-similar .sk').length, simTop: Math.round(document.getElementById('detail-similar-wrap').getBoundingClientRect().top), facts: getComputedStyle(document.getElementById('detail-facts'), '::after').content, focus: document.activeElement.getAttribute('data-variant') }));
    await sleep(1500);
    const after = await p.evaluate(() => ({ any: document.getElementById('detail').className, plot: document.getElementById('detail-plot').textContent, title: document.getElementById('detail-title').textContent, poster: document.getElementById('detail-poster').src, same: !!(document.querySelector('#detail-similar [data-focusable]') || {}).__mark, simTop: Math.round(document.getElementById('detail-similar-wrap').getBoundingClientRect().top), back: document.getElementById('detail-backdrop').__url, eps: document.getElementById('detail-episodes').children.length, sel: ui.detail.item.sel }));
    console.log(tab, 'version :', JSON.stringify(during), JSON.stringify({ simTop: [before.simTop, after.simTop], eps: after.eps, sel: after.sel }));
    if (during.loading || during.sk || !during.same || during.sims !== before.sims || during.plot !== before.plot || during.facts !== 'none' || during.simTop !== before.simTop || during.focus === null) bad(tab + ': choosing another version must not redraw the page or the similar titles');
    if (tab === 'series' && !during.eps) bad('series: the episode panel shows it is loading the other version');
    if (/loading/.test(after.any) || !after.same || after.title !== before.title || after.poster !== before.poster || after.back !== before.back || (before.plot && after.plot !== before.plot)) bad(tab + ': after the other version loads, title, picture, synopsis and similar titles are the same');
    if (tab === 'series' && after.eps < 2) bad('series: episodes of the other version must load');
    await p.evaluate(() => { closeDetail(); window.__delay = 1600; }); await sleep(300);
  }
  // provider fails: placeholders go away too
  await p.evaluate(() => { data.infoCache = {}; window.__fail = true; window.__delay = 400; switchTab('movies', true); }); await sleep(700);
  await p.evaluate(() => openDetail(getIndex(data.movies.items).visible[9])); await sleep(150);
  const f1 = await p.evaluate(() => document.getElementById('detail').classList.contains('loading')); await sleep(900);
  const f2 = await p.evaluate(() => document.getElementById('detail').classList.contains('loading'));
  console.log('failure    :', f1, '->', f2); if (!f1 || f2) bad('placeholders must go when the provider fails');
  const f3 = await p.evaluate(() => document.querySelectorAll('#detail-chips .sk, #detail-facts .sk').length); if (f3) bad('after a failure the page shows what it knows, not placeholders');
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
