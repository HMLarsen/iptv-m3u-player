// Guide of the favourites: the programmes are there before it opens and are not asked for twice, the arrows, OK on what is
// on and on what comes, reminders, the way in and out, favourites that leave, time going by, and one connection only.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (ok || detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  const asked = []; p.on('request', r => { const m = /action=get_short_epg.*stream_id=(\d+)/.exec(r.url()); if (m) asked.push(m[1]); });
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  const key = async (k, n = 1, d = 60) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  const hold = async () => { await p.keyboard.down('Enter'); await sleep(800); await p.keyboard.up('Enter'); await sleep(200); };
  const at = () => p.evaluate(() => { const g = ui.guide, f = document.activeElement, a = f.getBoundingClientRect(), row = f.closest('.grow'), R = $('g-rows').getBoundingClientRect(); return { open: !!g, row: g && g.row, chan: g && guideItem() && guideItem().name, cell: f.classList.contains('gcell') ? f.querySelector('.gt').textContent : '', now: f.classList.contains('now'), inRow: !!row && row.classList.contains('at'), inside: a.left >= R.left - 1 && a.right <= R.right + 1 && a.top >= R.top - 1 && a.bottom <= R.bottom + 1, title: $('g-title').textContent, dom: $('g-rows').children.length, rows: g && g.rows, from: g && g.from, playing: player.item && player.item.name, full: player.full }; });
  // ---- loaded in the background, a few at a time, before anyone looks
  await p.evaluate(() => { stopVideo(); const v = getIndex(data.live.items).visible.filter(x => +currentVariant(x).id % 5); favs.live = {}; for (let i = 0; i < 24; i++) favs.live[v[i * 4].key] = 1; saveJson(LS_FAVS, favs); listsChanged('live'); });
  await p.waitForFunction(() => guideChannels().every(c => epgFresh(epgOf(c))), null, { timeout: 15000 }); check('the programmes of every favourite are there before the guide opens', true);
  check('one question per channel', new Set(asked).size === asked.length, asked.length + ' / ' + new Set(asked).size); const before = asked.length, opens = await p.evaluate(() => __av.opens());
  check('and no stream is opened for it', opens <= 1, opens);
  await p.evaluate(() => { focusEl($('live-cats').firstElementChild); }); let g = await p.evaluate(() => ({ cat: document.activeElement.getAttribute('data-cat') === CAT_GUIDE, text: document.activeElement.textContent.trim() })); check('first entry of the categories', g.cat && /Guia dos favoritos/.test(g.text), g);
  await key('Enter'); await sleep(300); g = await at(); check('opens on what is on now, whole rows, nothing to load', g.open && g.now && g.inRow && g.inside && /Jornal/.test(g.cell) && g.dom === g.rows && !(await p.evaluate(() => document.querySelectorAll('.gcell.wait').length)), g);
  for (const size of [0, 1, 2]) {
    await p.evaluate(s => { closeGuide(); settings.uiScale = s; applyUiScale(); openGuide(); }, size); await sleep(200);
    const l = await p.evaluate(() => { const R = e => e.getBoundingClientRect(), box = R($('g-rows')), rows = [...document.querySelectorAll('.grow')].map(R), pic = R($('preview')), info = R($('g-info')), cells = [...document.querySelectorAll('.gcell')].filter(c => !c.classList.contains('thin'));
      const texts = ['g-chan', 'g-title', 'g-when', 'g-desc'].map(i => R($(i))); return { cut: rows.filter(r => r.top < box.top - 1 || r.bottom > box.bottom + 1).length, foot: innerHeight - box.bottom, pic: pic.right <= innerWidth - 20 && pic.bottom <= R($('g-ruler')).top + 1 && Math.abs(pic.width / pic.height - 16 / 9) < .03, apart: texts.every(t => t.right <= pic.left || t.width === 0), info: texts.every(t => t.bottom <= info.bottom + 1), tall: cells.filter(c => c.lastElementChild.getBoundingClientRect().bottom > R(c).bottom - 2).length, page: document.documentElement.scrollHeight <= innerHeight }; });
    check('layout: whole rows, the preview clear of the text (size ' + size + ')', !l.cut && l.foot > 4 && l.foot < 40 && l.pic && l.apart && l.info && !l.tall && l.page, l);
  }
  for (const size of [0, 1, 2]) {
    await p.evaluate(s => { closeGuide(); settings.uiScale = s; applyUiScale(); openGuide(); window.__was = epgOf(guideItem()).now; epgOf(guideItem()).now = Object.assign({}, window.__was, { title: 'Um programa de nome bem comprido, com subtítulo, temporada e episódio, que não cabe em uma linha só', desc: 'Uma sinopse longa. '.repeat(30) }); drawGuide(); }, size); await sleep(150);
    const l = await p.evaluate(() => { const R = e => e.getBoundingClientRect(), info = R($('g-info')), c = R($('preview-cover')), t = $('g-title'), r = { title: t.scrollHeight <= t.clientHeight + 2, desc: R($('g-desc')).bottom <= info.bottom + 1, cover: [...$('preview-cover').children].filter(e => e.offsetHeight).every(e => R(e).top >= c.top + 4 && R(e).bottom <= c.bottom - 4) }; epgOf(guideItem()).now = window.__was; return r; });
    check('a long title whole, in two lines, and the synopsis inside its place; the preview with nothing cut (size ' + size + ')', l.title && l.desc && l.cover, l);
  }
  await p.evaluate(() => { closeGuide(); settings.uiScale = 0; applyUiScale(); openGuide(); }); await sleep(200);
  {   // the holes of a guide: one before what is on is not drawn, a short one is closed, a long one says so
    const c = await p.evaluate(() => { const it = guideItem(), k = currentVariant(it).key, was = data.epgCache[k], base = halfHour(Date.now()), at = m => new Date(Date.now() + m * 60000), P = (t, a, b) => ({ title: t, desc: '', start: at(a), stop: at(b) });
      data.epgCache[k] = { at: Date.now(), now: P('A', -0.1, 30), upcoming: [P('B', 32, 60), P('C', 90, 120)] }; const r = guideCells(it).map(x => (x.p ? x.p.title : '-')).join(' '), first = guideCells(it)[0].a >= base; data.epgCache[k] = was; return { r, first }; });
    check('holes of the guide', c.r === 'A B - C -' && c.first, c);
  }
  // ---- arrows
  await key('ArrowRight'); g = await at(); check('Right: the next programme', /Sessão/.test(g.cell) && !g.now && g.title === g.cell, g);
  await key('ArrowDown', 2); g = await at(); check('Down keeps the time', g.row === 2 && /Sessão/.test(g.cell), g);
  await key('ArrowRight', 3); g = await at(); check('further to the right the hours move, the programme whole in view', /Auditório/.test(g.cell) && g.inside && g.from > Date.now(), g);
  await key('ArrowRight', 9); g = await at(); check('it stops at the last programme known', /Documentário/.test(g.cell) && g.inside, g);
  await key('ArrowLeft', 12); g = await at(); check('and back to now', g.now && /Jornal/.test(g.cell), g);
  const same = await p.evaluate(async () => { const g = ui.guide; for (let i = 0; i < 8; i++) guideMove('down'); const els = new Map(g.els); guideMove('down'); await new Promise(r => setTimeout(r, 50)); const stay = [...g.els].filter(([k]) => els.has(k)); return { stay: stay.length, same: stay.every(([k, e]) => els.get(k) === e), rows: g.rows }; }); check('one row further: every row that stays is the same element', same.same && same.stay === same.rows - 1, same);
  await key('ArrowDown', 30, 15); g = await at(); check('the last favourite, at the foot', g.row === 23 && g.inside && g.dom === g.rows, g);
  await key('ArrowUp', 30, 15); await sleep(100); g = await p.evaluate(() => ({ tab: document.activeElement.getAttribute('data-tab'), open: !!ui.guide })); check('Up from the first row: the tabs', g.tab === 'live' && g.open, g);
  await key('ArrowDown'); g = await at(); check('Down: back in the guide', !!g.cell && g.row === 0, g);
  // ---- OK
  const n0 = await p.evaluate(() => __av.opens()); await key('ArrowDown'); await key('Enter'); await sleep(500); g = await at(); check('OK on what is on: in the preview, the focus stays', g.playing === g.chan && !g.full && g.now && await p.evaluate(n => __av.opens() === n + 1 && !!document.querySelector('.grow.playing.at'), n0), g);
  const rect = await p.evaluate(() => { const l = __av.log.filter(x => x.name === 'setDisplayRect').pop(), r = $('preview').getBoundingClientRect(); return { a: l && l.args, r: [r.left, r.top, r.width, r.height].map(Math.round) }; }); check('the picture is where the box is', rect.a && Math.abs(rect.a[0] - rect.r[0]) < 8 && Math.abs(rect.a[2] - rect.r[2]) < 12, rect);
  await key('Enter'); await sleep(400); g = await at(); check('OK again: full screen, the same connection', g.full && await p.evaluate(n => __av.opens() === n + 1, n0), g);
  await key('ArrowDown'); await sleep(900); const zapped = await p.evaluate(() => player.item.name); await key('Escape'); await sleep(200); if (await p.evaluate(() => player.full)) await key('Escape'); await sleep(400); g = await at(); check('changing channel goes through the favourites, and leaving lands on that row', g.open && !g.full && g.chan === zapped && g.now, [g, zapped]);
  await key('ArrowRight'); await key('Enter'); await sleep(150); let r = await p.evaluate(() => ({ n: reminders.length, bell: !!document.activeElement.querySelector('.ico'), on: $('g-when').classList.contains('on'), text: getComputedStyle($('g-rem'), '::after').content })); check('OK on what comes: a reminder, seen on the programme and above', r.n === 1 && r.bell && r.on && /Remover/.test(r.text), r);
  await key('Enter'); await sleep(150); r = await p.evaluate(() => ({ n: reminders.length, bell: !!document.activeElement.querySelector('.ico'), on: $('g-when').classList.contains('on') })); check('OK again takes it out', !r.n && !r.bell && !r.on, r);
  // ---- a favourite leaves: only its row goes
  const gone = (await at()).chan; await p.evaluate(() => { window.__els = new Map(ui.guide.els); }); await hold(); check('holding OK asks before taking a favourite out', await p.evaluate(() => !!ui.confirm)); await key('Enter'); await sleep(300); g = await at();
  check('its row goes, the others are the same elements, the focus on the next', g.chan !== gone && !!g.cell && await p.evaluate(n => ui.guide.list.length === 23 && !ui.guide.list.some(i => i.name === n) && [...ui.guide.els].filter(([k]) => window.__els.has(k)).every(([k, e]) => window.__els.get(k) === e), gone), g);
  check('all this asked the provider for nothing', asked.length === before, [before, asked.length]);
  // ---- time goes by: the programme that ends leaves, the next one is on, without asking again
  await key('ArrowLeft'); await p.evaluate(() => { const real = Date.now(), O = Date; window.__D = O; window.__jump = 40 * 60000; const now = () => O.prototype.getTime.call(new O()) + window.__jump; window.Date = class extends O { constructor(...a) { if (a.length) super(...a); else super(O.now() + window.__jump); } static now() { return O.now() + window.__jump; } }; tick(); }); await sleep(300); g = await at();
  check('the next programme is on', /Sessão/.test(g.cell) && g.now, g); await p.evaluate(() => { window.Date = window.__D; });
  // ---- the hourly list, a reminder that takes to a channel, another section
  await p.evaluate(() => refreshGuide()); g = await at(); check('a new list of channels keeps the place', !!g.cell && g.open, g);
  await p.evaluate(() => switchTab('movies', true)); await sleep(200); g = await p.evaluate(() => ({ open: !!ui.guide, hid: $('guide').classList.contains('hidden') })); check('another section closes it', !g.open && g.hid, g);
  await p.evaluate(() => { switchTab('live', true); }); await sleep(200); g = await p.evaluate(() => ({ cols: $('live-chans').offsetWidth > 0 && $('live-chans').children.length > 5, w: $('preview').offsetWidth })); check('the channels as they were', g.cols && g.w > 700, g);
  await p.evaluate(() => { focusZone('live-cats'); focusEl($('live-cats').firstElementChild); }); await key('Enter'); await sleep(200); await key('Escape'); await sleep(200); g = await p.evaluate(() => ({ cat: document.activeElement.getAttribute('data-cat') === CAT_GUIDE, open: !!ui.guide, rows: $('live-chans').children.length })); check('Back: the categories, on its entry', g.cat && !g.open && g.rows > 5, g);
  // ---- nothing to show, and a channel that does not answer
  await p.evaluate(() => { window.__f = favs.live; favs.live = {}; openGuide(); }); await sleep(150); g = await p.evaluate(() => ({ empty: !$('g-empty').classList.contains('hidden'), text: $('g-empty').textContent, seen: $('g-empty').getBoundingClientRect().bottom < innerHeight && document.elementFromPoint(960, $('g-empty').getBoundingClientRect().top + 40) !== null, bg: getComputedStyle($('preview')).visibility, focus: document.activeElement.getAttribute('data-tab') })); check('no favourites: it says how to add one, the focus on the tabs', g.empty && g.seen && g.bg === 'visible' && /Segure OK/.test(g.text) && g.focus === 'live', g);
  await key('ArrowDown'); await key('Escape'); await sleep(150); check('and Back leaves', await p.evaluate(() => !ui.guide));
  await p.evaluate(() => { favs.live = window.__f; }); await p.evaluate(() => { window.__fetch = window.fetch; window.fetch = (u, o) => /get_short_epg/.test(u) ? Promise.reject(new TypeError('down')) : window.__fetch(u, o); data.epgCache = {}; focusEl($('live-cats').firstElementChild); }); await key('Enter'); await sleep(100); const sk = await p.evaluate(() => document.querySelectorAll('.gcell.wait').length); await sleep(3000); g = await p.evaluate(() => ({ wait: document.querySelectorAll('.gcell.wait').length, none: document.querySelectorAll('.gcell.none').length })); check('provider down: still placeholders, then "Sem programação"', sk > 0 && !g.wait && g.none > 0, [sk, g]);
  await p.evaluate(() => { window.fetch = window.__fetch; warmGuide(0); }); await sleep(2500); check('and it comes when the provider is back', await p.evaluate(() => /Jornal/.test($('g-title').textContent)), await p.evaluate(() => $('g-title').textContent));
  // ---- away from the screen nothing is asked for
  await p.evaluate(() => { data.epgCache = {}; Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); }); const h0 = asked.length; await p.evaluate(() => warmGuide(0)); await sleep(500); check('with another app on screen nothing is asked for', asked.length === h0, asked.length - h0);
  check('one connection only, all along', await p.evaluate(() => !__av.errors.length), await p.evaluate(() => __av.errors));
  check('no page error', !errs.length, errs);
  await b.close();
})().catch(e => { console.log('LASTERROR ' + e.stack); process.exit(1); });
