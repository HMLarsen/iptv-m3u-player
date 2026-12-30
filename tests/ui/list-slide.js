// Lists that slide when they move by a step (glide): rows of "Início", covers of a category, channels, search, seasons,
// guide of the favourites (channels and hours), at the three sizes. The list is in its new place at once, only the
// picture travels; a step on top of another starts from where things are seen; jumps do not slide; nothing is left behind.
// And the way back to the first item in the guide and in the episodes.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (ok || detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  await p.evaluate(() => { stopVideo(); window.__runs = []; const real = Element.prototype.animate; Element.prototype.animate = function (frames, how) { if (this.id !== 'nudge') window.__runs.push({ el: this, from: frames[0].transform, how }); return real.call(this, frames, how); }; });
  const runs = () => p.evaluate(() => { const r = window.__runs; window.__runs = []; return { n: r.length, ms: r.length ? r[0].how.duration : 0, from: r.map(x => x.from)[0] || '' }; });
  const key = async (k, n = 1, d = 330) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  // one press, followed frame by frame: `sel` is the element looked at (what was under the cursor before the press)
  const follow = (k, code) => p.evaluate(async ([k, code]) => {
    const el = document.activeElement, box = el.closest('#rails, #vod-grid, #live-chans, #sr-grid, #g-rows'), k0 = uiScale(), at = () => el.getBoundingClientRect().top / k0, ys = [at()], y0 = box.scrollTop;
    const press = t => document.dispatchEvent(new KeyboardEvent(t, { keyCode: code, bubbles: true, cancelable: true }));
    press('keydown'); press('keyup'); const scrolled = box.scrollTop - y0, now = at();
    for (let i = 0; i < 30; i++) { await new Promise(r => requestAnimationFrame(r)); ys.push(at()); }
    await new Promise(r => setTimeout(r, 200)); ys.push(at());
    // (engines newer than the TVs' can say for one frame that it has arrived, before it sets off: there the page's clock is a little behind the compositor's)
    const end = ys[ys.length - 1], way = +(/Chrome\/(\d+)/.exec(navigator.userAgent) || [])[1] > 108 ? ys.filter((y, i) => Math.abs(y - end) > 1 || ys.slice(i).every(z => Math.abs(z - end) <= 1)) : ys;
    return { first: ys[0], start: now, end, scrolled, still: el.isConnected, back: way.slice(1).some((y, i) => i && (end < ys[0] ? y > way[i] + 12 : y < way[i] - 12)), left: !!box.__glide, own: getComputedStyle(el).transform };
  }, [k, code]);
  const smooth = (name, s, pitch) => check(name, Math.abs(s.start - s.first) < 3 && Math.abs(s.first - s.end) > pitch * 0.9 && Math.abs(s.first - s.end) < pitch * 1.1 && !s.back && !s.left && s.own === 'none', Object.assign({ pitch }, s));
  for (const size of [0, 1, 2]) {
    const t = ' (size ' + size + ')';
    await p.evaluate(s => { settings.uiScale = s; applyUiScale(); switchTab('movies', true); ui.vodState.movies.cat = CAT_HOME; renderCats('vod'); renderVod(true); focusVodContent(); }, size); await sleep(700);
    if (size === 1) await key('ArrowDown');   // two rows fit: the first step only moves the cursor
    await runs(); let s = await follow('ArrowDown', 40); let r = await runs(), pitch = await p.evaluate(() => $('rails').__pitch);
    smooth('"Início": the row goes up from where it was' + t, s, pitch); check('in its place at once, 0.22 s to be seen there' + t, s.scrolled > 0 && r.ms === 220 && r.n <= 6, [s.scrolled, r]);
    await follow('ArrowUp', 38); await runs();
    await p.evaluate(() => { ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); }); await sleep(600); r = await runs(); check('another category does not slide' + t, r.n === 0, r);
    if (size === 1) await key('ArrowDown'); await runs(); s = await follow('ArrowDown', 40); r = await runs(); pitch = await p.evaluate(() => $('vod-grid').__win.pitch); smooth('covers of a category' + t, s, pitch);
    check('only the covers seen on the way' + t, await p.evaluate(n => n <= ($('vod-grid').__win.rows + 1) * $('vod-grid').__win.cols, r.n), r);
    await p.evaluate(() => { switchTab('live', true); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }); await sleep(400);
    const n = await p.evaluate(() => $('live-chans').__win.rows); await key('ArrowDown', n - 1, 30); await sleep(300); r = await runs(); check('channels: while the cursor walks nothing slides' + t, r.n === 0, r);
    s = await follow('ArrowDown', 40); pitch = await p.evaluate(() => $('live-chans').__win.pitch); smooth('channels' + t, s, pitch);
    // held, and pressed again on the way
    await runs(); await p.keyboard.down('ArrowDown'); await p.keyboard.down('ArrowDown'); r = await p.evaluate(() => window.__runs[window.__runs.length - 1].how); check('held: 0.1 s, even' + t, r.duration === 100 && r.easing === 'linear', r); await p.keyboard.up('ArrowDown'); await sleep(400);
    s = await p.evaluate(async () => { const press = () => ['keydown', 'keyup'].forEach(x => document.dispatchEvent(new KeyboardEvent(x, { keyCode: 40, bubbles: true, cancelable: true }))), box = $('live-chans'); press();
      // (on the way for real: a machine with a lot to do starts the slide late, and one not begun is on purpose never stretched past a step and a half)
      for (let i = 0; i < 60 && box.__glide && !(box.__glide[0].run.currentTime > 60); i++) await new Promise(r => requestAnimationFrame(r));
      const el = box.children[10], a = el.getBoundingClientRect().top; press(); const b = el.getBoundingClientRect().top; await new Promise(r => setTimeout(r, 400)); return { jump: Math.abs(a - b), left: !!box.__glide }; }); check('a step on top of another starts from where things are seen' + t, s.jump < 14 && !s.left, s);   // one frame of the way at most: the older engines move their clock on between the two looks
    // the search of each section, once a row has to come in (the search of everything: search-rows.js)
    for (const kind of ['live', 'movies', 'series']) {
      await p.evaluate(k => { switchTab(k, true); openSearch(k); searchKey('e'); }, kind); await sleep(600); await p.evaluate(() => focusResults()); await key('ArrowDown', kind === 'live' ? 3 : 2, 60); await sleep(300); await p.waitForFunction(() => !$('sr-grid').__glide); await runs();   // (with a step still on its way one row more goes along)
      s = await follow('ArrowDown', 40); r = await runs(); pitch = await p.evaluate(() => $('sr-grid').__win.pitch); smooth('search of ' + kind + t, s, pitch); check('only what is on screen, 0.22 s' + t, r.ms === 220 && r.n <= (kind === 'live' ? 5 * 5 : 4 * 7), r); await p.evaluate(() => closeSearch());
    }
    // the guide: channels
    await p.evaluate(() => { const v = getIndex(data.live.items).visible.filter(x => +currentVariant(x).id % 5); favs.live = {}; for (let i = 0; i < 24; i++) favs.live[v[i * 4].key] = 1; listsChanged('live'); switchTab('live', true); openGuide(); }); await p.waitForFunction(() => !document.querySelector('.gcell.wait') && !ui.warming, null, { timeout: 20000 });
    const m = await p.evaluate(() => ui.guide.rows); await key('ArrowDown', m - 1, 30); await sleep(300); await runs();
    s = await p.evaluate(async () => { const box = $('g-rows'), first = box.querySelector('.grow'), k0 = uiScale(), a = first.getBoundingClientRect().top; guideMove('down'); const b = first.getBoundingClientRect().top, n = box.children.length; await new Promise(r => setTimeout(r, 420)); return { a, b, gone: !first.isConnected, n, end: box.children.length, rows: ui.guide.rows, pitch: ui.guide.pitch * k0, focus: document.activeElement.classList.contains('gcell') }; });
    check('guide: the channel that leaves goes out in sight, then it is gone' + t, Math.abs(s.a - s.b) < 3 && s.gone && s.n === s.rows + 1 && s.end === s.rows && s.focus, s);
    // the guide: hours
    await p.evaluate(() => { const e = epgOf(guideItem()); window.__long = e.now; e.now.stop = new Date(+e.now.stop + 6 * 3600000); e.upcoming.length = 0; guideMove('up'); }); await sleep(350);
    s = await p.evaluate(async () => { const out = { shifts: 0, jumps: [], held: [], wide: 0 }, g = ui.guide;
      for (let i = 0; i < 4; i++) { const from = g.from, seen = () => { const o = {}; g.els.forEach((el, key) => el.querySelectorAll('.gcell').forEach(c => { const t = c.querySelector('.gt').getBoundingClientRect(), box = el.lastElementChild.getBoundingClientRect(); if (!c.classList.contains('thin') && t.left >= box.left - 1 && t.left < box.right - 60) o[key + c.getAttribute('data-a')] = t.left; })); return o; };
        const a = seen(); guideMove('right'); const b = seen(), runs = $('g-ruler').__glide || []; if (g.from === from) continue; out.shifts++; Object.keys(a).forEach(k => { if (k in b && Math.abs(a[k] - b[k]) > 3) out.jumps.push([k.slice(-6), Math.round(a[k]), Math.round(b[k])]); });
        if (!g.wide) out.wide++; await new Promise(r => setTimeout(r, 420)); if (g.wide || $('g-ruler').__glide) out.held.push('left');
        for (let n = 0; n < 40 && runs.some(m => !/finished|idle/.test(m.run.playState)); n++) await new Promise(r => setTimeout(r, 60));   // a machine with a lot to do begins it late
        for (let n = 0, last = ''; n < 40; n++) { const at = JSON.stringify(seen()); if (at === last) break; last = at; await new Promise(r => setTimeout(r, 60)); } }   // at rest, however late the slide began
      // (one that begins in the last minute on screen is 8 px wide, the least there is, and the box cuts it: seen at minutes 24 and 54)
      const cells = [...document.querySelectorAll('.gcells')].map(b => { const R = b.getBoundingClientRect(); return [...b.querySelectorAll('.gcell')].every(c => { const q = c.getBoundingClientRect(); return q.left >= R.left - 1 && q.right <= R.right + 9; }); }); out.whole = cells.every(Boolean); out.focus = document.activeElement.classList.contains('gcell'); return out; });
    check('guide: the hours slide, no text jumps, and at rest every programme is cut at the edges' + t, s.shifts > 0 && !s.jumps.length && !s.wide && !s.held.length && s.whole && s.focus, s);
    // back to the first channel
    await p.evaluate(() => { for (let i = 0; i < 30; i++) guideMove('down'); }); await sleep(500); const row = () => p.evaluate(() => [ui.guide && ui.guide.row, !$('toast').classList.contains('hidden') && /Fim da lista/.test($('toast').textContent), document.activeElement.closest('.grow') ? document.activeElement.closest('.grow').classList.contains('at') : false].join());
    await p.evaluate(() => { wrap.el = null; $('toast').classList.add('hidden'); }); let q = await row(); await key('ArrowDown'); q += ' ' + await row(); await sleep(300); await runs(); await key('ArrowDown'); q += ' ' + await row(); r = await runs(); check('guide: the last channel stops and says so; another press goes to the first, at once' + t, q === '23,false,true 23,true,true 0,false,true' && r.n === 0, [q, r]);
    await p.evaluate(() => { for (let i = 0; i < 23; i++) guideMove('down'); wrap.el = null; }); await p.keyboard.down('ArrowDown'); for (let i = 0; i < 8; i++) await p.keyboard.down('ArrowDown'); await p.keyboard.up('ArrowDown'); q = await row(); check('held: it stays on the last one' + t, /^23/.test(q), q);
    await key('ArrowUp'); await key('ArrowDown'); q = await row(); check('going up and down again does not count as the second press' + t, /^23/.test(q), q); await key('ArrowUp');
    await p.evaluate(() => { closeGuide(); });
    // the episodes
    await p.evaluate(() => { switchTab('series', true); openDetail(data.series.items.find(x => x.name.indexOf('Série U') === 0)); }); await p.waitForFunction(() => ui.detail.seasons && ui.detail.seasonKeys.length); await sleep(500);
    const last = await p.evaluate(() => { const n = ui.detail.seasons[ui.detail.season].length; focusZone('sh-eps'); showEp(n - 1, true); wrap.el = null; $('toast').classList.add('hidden'); return n - 1; }); await sleep(450);
    const ep = () => p.evaluate(() => document.activeElement.getAttribute('data-ep') + (!$('toast').classList.contains('hidden') && /Fim da lista/.test($('toast').textContent) ? '!' : '')); await key('ArrowDown'); q = await ep(); await sleep(300); await key('ArrowDown'); q += ' ' + await ep() + ' ' + await p.evaluate(() => getComputedStyle(epBox()).transform);
    check('episodes: the last one stops and says so; another press goes to the first' + t, q === last + '! 0 matrix(1, 0, 0, 1, 0, 0)' || q === last + '! 0 none', q);
    await p.evaluate(() => { const d = ui.detail; d.seasons[d.season] = d.seasons[d.season].slice(0, 2); epBox().__of = null; d.at = 0; drawEps(); showEp(1, true); wrap.el = null; }); await key('ArrowDown', 3, 450); q = await ep(); check('a season that fits on the screen does not wrap' + t, q === '1', q);
    // the seasons
    await p.evaluate(() => { closeDetail(); openDetail(data.series.items.find(x => x.name.indexOf('Série T') === 0)); }); await p.waitForFunction(() => ui.detail.seasons && ui.detail.seasonKeys.length); await sleep(500);
    s = await p.evaluate(() => { focusZone('sh-seasons'); const still = getComputedStyle(pillBox()).transitionDuration, was = pillBox().__x; for (let i = 0; i < 6; i++) move('right'); return [still, getComputedStyle(pillBox()).transitionDuration, was !== pillBox().__x]; }); check('seasons: the row of pills slides' + t, s[1] === '0.22s' && s[2], s);
    await p.evaluate(() => closeDetail());
  }
  // a list left in the middle of a slide: its slide is ended, whatever happens to what was moving. In the engines of 2020 and
  // 2021 one whose elements went away as it began was drawn for ever (seen once in some 200 times: rest.js, in the soak)
  const left = await p.evaluate(async () => {
    const out = [], wait = ms => new Promise(r => setTimeout(r, ms)); let way = '';
    const LISTS = {
      'guide, hours': ['g-ruler', () => { switchTab('live', true); openGuide(); }, () => guideMove('right'), () => closeGuide()],
      'guide, channels': ['g-rows', () => { switchTab('live', true); openGuide(); way = ui.guide.row > ui.guide.list.length / 2 ? 'up' : 'down'; }, () => guideMove(way), () => closeGuide()],
      channels: ['live-chans', () => { switchTab('live', true); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }, () => move('down'), () => switchTab('movies', true)],
      covers: ['vod-grid', () => { switchTab('movies', true); ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); }, () => move('down'), () => switchTab('live', true)],
      'covers under a title': ['vod-grid', () => { switchTab('movies', true); focusVodContent(); }, () => move('down'), () => { openDetail(data.movies.items[0]); closeDetail(); }]
    };
    for (const name of Object.keys(LISTS)) for (const ms of [0, 20, 60]) {
      const [id, go, step, leave] = LISTS[name], box = $(id); go(); await wait(60);
      for (let i = 0; i < 20 && !box.__glide; i++) step();
      const runs = box.__glide; if (!runs) { out.push(name + ': did not slide'); continue; }
      await wait(ms); leave(); await wait(1000);
      const on = runs.filter(m => m.run.playState !== 'finished' && m.run.playState !== 'idle').length;
      if (on || box.__glide) out.push(name + ' after ' + ms + ' ms: ' + on + ' still going' + (box.__glide ? ', kept' : ''));
    }
    return out;
  });
  check('a list left in the middle of a slide leaves nothing going', !left.length, left);
  // a TV that cannot keep up with the arrow held: after three late frames the list no longer slides while it is held; pressed, it still does
  const heavy = await p.evaluate(async () => { glideLate = 0; glideOff = 0; switchTab('live', true); focusZone('live-chans'); for (let i = 0; i < 14; i++) move('down'); await new Promise(r => setTimeout(r, 400)); window.__runs = []; const busy = ms => { const t = performance.now(); while (performance.now() - t < ms) { /* a slow TV */ } }, press = (t, rep) => document.dispatchEvent(new KeyboardEvent(t, { keyCode: 40, bubbles: true, cancelable: true, repeat: rep })), n = [];
    press('keydown', false); for (let i = 0; i < 8; i++) { window.__runs = []; press('keydown', true); n.push(window.__runs.length > 0 ? 1 : 0); busy(80); await new Promise(r => setTimeout(r, 60)); } press('keyup'); await new Promise(r => setTimeout(r, 400)); window.__runs = []; press('keydown', false); press('keyup'); const pressed = window.__runs.length > 0;
    // later it tries again: what was slow may have been a list being read at the start
    glideOff = Date.now() - 1; await new Promise(r => setTimeout(r, 400)); press('keydown', false); window.__runs = []; press('keydown', true); const again = window.__runs.length > 0; press('keyup'); glideLate = 0; glideOff = 0; return n.join('') + ' ' + pressed + ' ' + again; });
  check('a TV that cannot keep up stops sliding while the arrow is held, only then, and tries again later', /^1{3}1?0{4,5} true true$/.test(heavy), heavy);
  check('nothing slides with the slide turned off', await p.evaluate(() => { GLIDE = 0; window.__runs = []; switchTab('live', true); focusZone('live-chans'); for (let i = 0; i < 30; i++) move('down'); return window.__runs.length === 0; }));

  check('no page error', !errs.length, errs);
  await b.close();
})().catch(e => { console.log('LASTERROR ' + e.stack); process.exit(1); });
