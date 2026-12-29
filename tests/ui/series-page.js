// The series page: hero, tabs, seasons, episode rows and the side sheet, with real keys, at the three sizes.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (detail === undefined ? '' : ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  await p.evaluate(() => { GLIDE = 0; });   // places are measured right after a key: the slide has its own test (list-slide)
  const key = async (k, n = 1) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(60); } };
  const hold = async () => { await p.keyboard.down('Enter'); await sleep(850); await p.keyboard.up('Enter'); await sleep(150); };
  const open = async name => { await p.evaluate(n => { if (ui.detail) closeDetail(); switchTab('series', true); openDetail(data.series.items.find(s => s.name.indexOf(n) === 0)); }, name); await p.waitForFunction(() => ui.detail.seasons || !$('sh-note').classList.contains('hidden'), null, { timeout: 8000 }); await sleep(500); };
  const at = () => p.evaluate(() => { const a = document.activeElement, z = zoneOf(a); return { zone: z ? zoneName(z) : '', id: a.id, ep: a.getAttribute('data-ep'), season: a.getAttribute('data-season'), text: a.textContent }; });
  const play = () => p.evaluate(() => $('sh-play').textContent);
  const mark = (s, list, on) => p.evaluate(([s, list, on]) => { const d = ui.detail; list.forEach(n => setSeen(d.item.key, d.seasons[s][n - 1].id, on)); refreshShow(); }, [s, list, on]);
  const forget = () => p.evaluate(() => { const k = ui.detail.item.key; delete seen[k]; delete resume.series[k]; refreshShow(); });
  // every row on screen whole, one of them tall, nothing scrolled by the browser itself
  const rows = () => p.evaluate(() => { const box = $('sh-eps').getBoundingClientRect(), k = uiScale(), all = [...document.querySelectorAll('#sh-eps .ep')], seenRows = all.map(e => ({ i: +e.getAttribute('data-ep'), r: e.getBoundingClientRect(), big: e.classList.contains('big') })).filter(x => x.r.bottom > box.top + 1 && x.r.top < box.bottom - 1);
    const cut = seenRows.filter(x => x.r.top < box.top - 1 || x.r.bottom > box.bottom + 1).length, gaps = seenRows.slice(1).map((x, n) => Math.round((x.r.top - seenRows[n].r.bottom) / k)); const text = all.filter(e => { const t = e.children[2]; return t.scrollHeight > e.clientHeight; }).length;
    return { n: seenRows.length, want: epSize().n, cut, big: seenRows.filter(x => x.big).map(x => x.i).join(), gaps: [...new Set(gaps)].join(), first: seenRows[0] && seenRows[0].i, dom: all.length, inScreen: box.bottom <= innerHeight - 20 * k, text, scrolled: $('sh-eps').scrollTop + $('show').scrollTop + $('detail').scrollTop }; });

  // ---- which episode the main button opens
  await open('Série C'); await forget();
  check('new series: first episode, focus on the button', await play() === 'Assistir T1 E1' && (await at()).id === 'sh-play', await play());
  await mark('1', [3, 4, 5], true);
  check('goes on after the last one watched, not at the first left out', await play() === 'Assistir T1 E6', await play());
  await mark('1', [1], true); check('an earlier one marked afterwards changes nothing: still after the furthest', await play() === 'Assistir T1 E6', await play());
  await mark('1', [8], true); check('last of the season: next season', await play() === 'Assistir T2 E1', await play());
  await mark('1', [1, 2, 6, 7], true); await mark('2', [1, 2, 3, 4, 5, 6, 7, 8], true); await mark('3', [1, 2, 3, 4, 5, 6, 7, 8], true);
  check('all watched: offers to watch again', await play() === 'Rever T1 E1', await play());
  await forget();
  await p.evaluate(() => { const d = ui.detail, e = d.seasons[1][2]; resume.series[d.item.key] = { ep: e.id, season: '1', num: 3, pos: 1800000, dur: 2520000, t: Date.now(), p: { [e.id]: [1800, 2520] } }; refreshShow(); });
  check('stopped halfway: goes on there and says what is left', await play() === 'Continuar T1 E3· faltam 12 min', await play());
  await sleep(20); await mark('1', [5], true); check('something further on watched after that wins over it', await play() === 'Assistir T1 E6', await play());
  await mark('1', [5], false); await mark('1', [1], true); check('an earlier one marked does not: still the one stopped halfway', /^Continuar T1 E3/.test(await play()), await play()); await mark('1', [1], false);
  await mark('1', [6], true); await p.evaluate(() => { resume.series[ui.detail.item.key].t = Date.now() + 1000; refreshShow(); }); check('going back to it on purpose counts: played after the last mark', /^Continuar T1 E3/.test(await play()), await play()); await mark('1', [6], false);

  // ---- a new visit opens on that episode; the row says how much is left
  await p.evaluate(() => { const it = ui.detail.item; closeDetail(); openDetail(it); }); await sleep(900);
  const row = await p.evaluate(() => { const r = document.querySelector('#sh-eps .big'); return { i: r.getAttribute('data-ep'), end: r.querySelector('.end').textContent, bar: r.querySelector('.mbar u').getBoundingClientRect().width / r.querySelector('.mbar').getBoundingClientRect().width, meta: r.querySelector('.m').textContent }; });
  check('opens on the episode to go on with, with bar, date and time left', row.i === '2' && /43 min/.test(row.end) && /faltam 12 min/.test(row.end) && Math.abs(row.bar - 1800 / 2520) < 0.02 && row.meta === '3 de dez. de 2017 · 43 min', row);
  await key('ArrowDown', 3); await key('Enter'); await sleep(1300);
  check('OK on that row resumes it', await p.evaluate(() => player.full && player.item.index === 2 && Math.abs(player.pos - 1800000) < 20000));
  await p.evaluate(() => { playEpisode('1', 0, 0); }); await sleep(1100); await p.evaluate(() => { showOverlay('menu'); openEpisodesPanel('1'); }); await key('ArrowDown', 2); await key('Enter'); await sleep(1300);
  check('and so does choosing it in the list over the video', await p.evaluate(() => player.item.index === 2 && Math.abs(player.pos - 1800000) < 20000), await p.evaluate(() => player.item.index + ' ' + player.pos));
  await key('Escape'); await sleep(300); if (await p.evaluate(() => player.full)) await key('Escape'); await sleep(500);
  const after = await at(); check('leaving the video lands on the episode that was playing', after.zone === 'sh-eps' && after.ep === '2', after);
  await forget();

  // ---- the way of the remote: buttons, tabs, seasons, episodes, and back
  await open('Série C'); const way = []; const step = async k => { await key(k); const a = await at(); way.push(a.zone + (a.ep ? ':' + a.ep : '')); };
  for (const k of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp']) await step(k);
  check('Down and Up go through every block', way.join(' ') === 'sh-tabs sh-seasons sh-eps:0 sh-eps:1 sh-eps:0 sh-seasons sh-tabs sh-act sh-fav', way.join(' '));
  await key('ArrowDown'); await key('ArrowDown'); await key('ArrowRight'); check('passing over a tab opens nothing', await p.evaluate(() => ui.detail.tab === 'eps')); await key('Enter');
  const info = await p.evaluate(() => { const v = s => document.querySelector(s).getBoundingClientRect(), facts = [...document.querySelectorAll('#sh-facts dt')].map(x => x.textContent); return { tab: ui.detail.tab, facts, plot: $('sh-full').textContent, in: v('.sh-info').bottom <= innerHeight && v('#sh-more').bottom <= innerHeight, cards: $('sh-more').children.length, act: v('#sh-act').height, eps: v('#sh-eps').height }; });
  check('Detalhes: facts, whole synopsis, four similar titles, all on screen', info.tab === 'info' && ['Elenco', 'Gêneros', 'Lançamento', 'Temporadas', 'Categoria'].every(f => info.facts.includes(f)) && /vinda da API/.test(info.plot) && info.in && info.cards === 4 && !info.act && !info.eps, info);
  check('date and time at the top right, as on the other screens', await p.evaluate(() => $('sh-date').textContent === $('clock-date').textContent && /^\d\d:\d\d$/.test($('sh-clock').textContent)));
  await key('ArrowRight'); await key('Enter'); await key('ArrowDown'); await key('ArrowRight', 2);
  const first = (await at()).text; await key('Enter'); await sleep(900);
  const second = await p.evaluate(() => ({ name: ui.detail.item.name, from: $('sh-from').textContent, trail: ui.detailTrail.length })); check('a similar title opens its own page and says where Back goes', first.indexOf(second.name) >= 0 && /Série C/.test(second.from) && second.trail === 1, second);
  await key('Escape'); await sleep(700); const ret = await at(); check('Back: same tab, same card', ret.zone === 'sh-rel' && ret.text === first && await p.evaluate(() => /^Série C/.test(ui.detail.item.name) && ui.detail.tab === 'rel'), ret);
  await key('Escape'); await sleep(300); check('Back again leaves the page', await p.evaluate(() => !ui.detail));

  // ---- seasons: hero follows, focus on the first episode not watched, picture swapped without an empty moment
  await open('Série C'); await mark('2', [1, 2, 3], true); await key('ArrowDown', 2); await key('ArrowRight');
  const s1 = await p.evaluate(() => ({ kicker: $('sh-kicker').textContent, plot: $('sh-plot').textContent, poster: $('sh-poster-box').classList.contains('on') })); await key('Enter'); await sleep(500);
  const s2 = await p.evaluate(() => ({ kicker: $('sh-kicker').textContent, plot: $('sh-plot').textContent, poster: $('sh-poster-box').classList.contains('on') && /poster3/.test($('sh-poster').src), prog: $('sh-prog-text').textContent, top: document.querySelector('#sh-eps').getBoundingClientRect().top }));
  check('the season signs the hero with its own text and cover', s1.kicker === 'Série · Drama' && s1.poster && /vinda da API/.test(s1.plot) && s2.kicker === 'Temporada 2 · 2019' && /segunda temporada/.test(s2.plot) && s2.poster && s2.prog === 'Temporada 2 · 3 de 8 assistidos', s2);
  const f2 = await at(); check('and the cursor is on its first episode not watched', f2.zone === 'sh-eps' && f2.ep === '3', f2);
  await key('Escape'); const pill = await at(); check('Back from an episode goes to its season', pill.zone === 'sh-seasons' && pill.season === '2', pill);
  await key('ArrowRight'); const fresh = await p.evaluate(() => [...document.querySelectorAll('#sh-seasons .season')].map(e => getComputedStyle(e, '::after').content).join()); check('only the season with new episodes says so', /none,none,.*novo/.test(fresh), fresh);
  await key('Enter'); await sleep(300); await key('ArrowDown', 7); const tags = await p.evaluate(() => [...document.querySelectorAll('#sh-eps .tag-new')].map(e => e.closest('.ep').getAttribute('data-ep')).join()); check('new episodes carry the tag', tags === '6,7', tags);
  await hold(); check('holding OK marks it: tag and season mark follow', await p.evaluate(() => { const r = document.querySelector('#sh-eps [data-ep="7"]'); return r.classList.contains('seen') && !r.querySelector('.tag-new') && !!r.querySelector('.ok-mark') && document.activeElement === r; }));
  await key('Escape'); await hold(); const done = await p.evaluate(() => ({ n: seasonSeen(ui.detail.item.key, ui.detail.seasons[3]), tick: getComputedStyle(document.querySelector('#sh-seasons .done .ico')).display, note: $('toast').textContent, prog: $('sh-prog-text').textContent, focus: document.activeElement.getAttribute('data-season') }));
  check('holding OK on a season marks it whole', done.n === 8 && done.tick === 'block' && /marcada como assistida/.test(done.note) && done.prog === 'Temporada 3 · tudo assistido' && done.focus === '3', done);
  await hold(); check('again: not watched', await p.evaluate(() => seasonSeen(ui.detail.item.key, ui.detail.seasons[3]) === 0)); await forget();

  // ---- long seasons and many of them, at the three sizes
  for (const sc of [0, 1, 2]) {
    await p.evaluate(s => { if (ui.detail) closeDetail(); settings.uiScale = s; applyUiScale(); }, sc);
    await open('Série U'); await forget(); await key('ArrowDown', 2); const one = await at();
    check('one season: from the tabs straight to the episodes (size ' + sc + ')', one.zone === 'sh-eps' && one.ep === '0', one);
    await p.evaluate(() => { const st = document.createElement('style'); st.textContent = '#sh-eps .in { transition: none !important; }'; document.head.appendChild(st); });   // where each step ends; the slide itself: episode-slide.js
    const seen0 = []; let bad = 0; for (let i = 0; i < 39; i++) { await p.keyboard.press('ArrowDown'); const r = await rows(); if (r.cut || r.n !== r.want || +r.big !== i + 1 || r.gaps !== '10' || r.scrolled || r.dom > r.want + 2 || r.text || !r.inScreen) { bad++; if (bad < 3) seen0.push(r); } }
    check('40 episodes: whole rows at every step, the cursor always on a tall one (size ' + sc + ')', !bad, seen0);
    await key('ArrowDown'); check('stops at the last one (size ' + sc + ')', (await at()).ep === '39');
    const marks = await p.evaluate(() => [$('se-up'), $('se-down')].map(e => !e.classList.contains('hidden')).join()); check('arrows say where there is more (size ' + sc + ')', marks === 'true,false', marks);
    // a row marked by hand: only that row changes, and it keeps its picture
    await key('ArrowUp', 5); await sleep(400);
    const kept = await p.evaluate(async () => { const all = [...document.querySelectorAll('#sh-eps .ep')], imgs = all.map(e => e.querySelector('img')); longPress(document.activeElement); await new Promise(r => setTimeout(r, 100)); const now = [...document.querySelectorAll('#sh-eps .ep')]; return { same: now.length === all.length && now.every((e, i) => e === all[i] && e.querySelector('img') === imgs[i]), seen: document.activeElement.classList.contains('seen'), ok: imgs.filter(i => i && i.classList.contains('ok')).length }; });
    check('no blink: marking an episode writes only its marks (size ' + sc + ')', kept.same && kept.seen && kept.ok >= 3, kept); await forget();
    const near = await p.evaluate(() => [...document.querySelectorAll('#sh-eps img')].every(i => !i.hasAttribute('data-src'))); check('pictures only for the rows drawn (size ' + sc + ')', near);

    await open('Série T'); await forget(); await key('ArrowDown', 2);
    const pills = () => p.evaluate(() => { const z = $('sh-seasons'), b = z.getBoundingClientRect(), k = uiScale(), all = [...z.querySelectorAll('.season')], f = document.activeElement.getBoundingClientRect(), l = z.classList.contains('more-l'), r = z.classList.contains('more-r'), first = all[0].getBoundingClientRect(), last = all[all.length - 1].getBoundingClientRect(), edge = b.right - parseFloat(z.style.getPropertyValue('--cut')) * k, half = all.some(e => { const c = e.getBoundingClientRect(); return Math.abs((c.left + c.right) / 2 - edge) < 3; });
      return { clear: f.left >= b.left + (l ? 112 * k : 0) && f.right <= edge - (r ? 112 * k : 0) + 1, l: l === first.left < b.left - 1, r: r === last.right > b.right + 1, mask: (l || r) === (getComputedStyle(z).webkitMaskImage !== 'none'), cut: !r || half, hint: $('sh-hint').classList.contains('hidden'), all: isVisible($('sh-all')) }; });
    let p0 = await pills(); const p00 = p0, badPills = []; for (const k of ['ArrowRight', 'ArrowLeft']) { for (let i = 0; i < 12; i++) { await key(k); p0 = await pills(); if (!p0.clear || !p0.l || !p0.r || !p0.mask || !p0.cut) badPills.push(k + i, p0); } }
    check('13 seasons: the end with more fades over a cut pill, the chosen one always whole and clear of it (size ' + sc + ')', !badPills.length && p00.r && p0.all && p0.hint, badPills.length ? badPills : p00);
    await key('ArrowRight', 12);
    await key('ArrowRight'); check('after the last pill comes the button with all of them (size ' + sc + ')', (await at()).zone === 'sh-all'); await key('Enter'); await sleep(100);
    const sheet = async () => p.evaluate(() => { const l = $('sh-side-list'), r = l.getBoundingClientRect(), k = uiScale(), kids = [...l.children].map(e => e.getBoundingClientRect()).filter(x => x.bottom > r.top + 7 * k && x.top < r.bottom - 7 * k); return { n: l.children.length, cut: kids.filter(x => x.top < r.top - 1 || x.bottom > r.bottom + 1).length, focus: document.activeElement.getAttribute('data-season'), last: l.lastElementChild.textContent }; });
    const sh = await sheet(); check('sheet: every season, on the one that is open, whole cards; specials last (size ' + sc + ')', sh.n === 13 && sh.focus === '1' && !sh.cut && /^Especiais/.test(sh.last), sh);
    await key('ArrowDown', 6); const sh2 = await sheet(); check('sheet scrolls by whole cards (size ' + sc + ')', !sh2.cut && sh2.focus === '7', sh2);
    await key('Escape'); check('Back closes it and changes nothing (size ' + sc + ')', (await at()).zone === 'sh-all' && await p.evaluate(() => ui.detail.season === '1' && !ui.detail.side));
    await key('Enter'); await key('ArrowDown', 6); await key('Enter'); await sleep(200); const chosen = await at(); check('OK on a season opens it on its episodes (size ' + sc + ')', chosen.zone === 'sh-eps' && chosen.ep === '0' && await p.evaluate(() => ui.detail.season === '7'), chosen);
    await key('ArrowUp'); await key('Enter'); check('OK on the season already open shows all of them (size ' + sc + ')', await p.evaluate(() => ui.detail.side === 'seasons')); await key('Escape');
    if (sc) await p.evaluate(() => closeDetail());
  }
  await p.evaluate(() => { if (ui.detail) closeDetail(); settings.uiScale = 0; applyUiScale(); });

  // ---- a poor list, spoilers, versions, failure, waiting
  await open('Série V');
  const poor = await p.evaluate(() => ({ t: [...document.querySelectorAll('#sh-eps .t')].map(e => e.textContent).slice(0, 3), kicker: $('sh-kicker').textContent, meta: $('sh-meta').textContent, ini: getComputedStyle(document.querySelector('#sh-eps .ini')).display, p: document.querySelectorAll('#sh-eps .p').length, page: $('show').textContent }));
  check('only names: clean titles, initials, nothing invented', poor.t.join() === 'Episódio 1,O Farol,Episódio 3' && poor.kicker === 'Série' && poor.meta === '1 temporada · 5 episódios' && poor.ini === 'block' && !poor.p && !/undefined|NaN|null|S01E|✕/.test(poor.page), poor);
  await p.evaluate(() => { settings.hideEpImages = true; epPics.clear(); }); await open('Série D'); await forget(); await mark('1', [3], true); await key('ArrowDown', 3); await sleep(400);
  const spoil = await p.evaluate(() => [0, 2].map(i => { const r = document.querySelector('#sh-eps [data-ep="' + i + '"]'); return { img: !!r.querySelector('img'), p: (r.querySelector('.p') || {}).textContent, m: r.querySelector('.m').textContent }; }));
  check('spoilers hidden: no picture nor synopsis until watched, date and length stay', !spoil[0].img && spoil[0].p === 'Sinopse oculta até assistir' && /41 min/.test(spoil[0].m) && spoil[1].img && /Sinopse do episódio 3/.test(spoil[1].p), spoil);
  await p.evaluate(() => { settings.hideEpImages = false; }); await forget();
  await open('Dark'); await p.evaluate(() => { data.infoCache = {}; const real = apiGet; window.__real = real; apiGet = function () { const a = arguments; return new Promise((ok, no) => setTimeout(() => (window.__fail ? no(new Error('down')) : ok(real.apply(null, a))), 700)); }; });
  const vers0 = await p.evaluate(() => [...$('sh-vers').children].map(x => x.textContent + (x.classList.contains('on') ? '*' : '')).join());
  await key('ArrowRight'); await key('Enter'); await key('ArrowDown'); await key('Enter'); await sleep(150);
  const swap = await p.evaluate(() => ({ dim: +getComputedStyle($('sh-eps')).opacity, rows: document.querySelectorAll('#sh-eps .ep').length, loading: $('detail').classList.contains('loading'), focus: document.activeElement.id, button: $('sh-ver').textContent, vers: [...$('sh-vers').children].map(x => x.textContent + (x.classList.contains('on') ? '*' : '')).join(), count: /3 temporadas/.test($('sh-meta').textContent) })); await sleep(1000);
  check('versions: all of them beside the count, the one in use marked at once; the list stays, dimmed, until the other arrives', swap.dim < .5 && swap.rows >= 3 && !swap.loading && swap.focus === 'sh-ver' && swap.button === 'Versões' && vers0 === 'Padrão*,LEG' && swap.vers === 'Padrão,LEG*' && swap.count && await p.evaluate(() => +getComputedStyle($('sh-eps')).opacity === 1 && ui.detail.seasonKeys.length === 3 && /LEG/.test(document.querySelector('#sh-eps .m').textContent)), swap);
  await p.evaluate(() => { data.infoCache = {}; const it = ui.detail.item; setVodVariant(0); closeDetail(); data.infoCache = {}; openDetail(data.series.items.find(s => /^Série E/.test(s.name)) || it); }); await sleep(200);
  const spots = () => p.evaluate(() => ['sh-title', 'sh-meta', 'sh-plot', 'sh-act', 'sh-tabs', 'sh-eps'].map(i => { const r = $(i).getBoundingClientRect(); return Math.round(r.top) + ':' + Math.round(r.height); }).join(' ')), rowsAt = () => p.evaluate(() => [...document.querySelectorAll('#sh-eps .ep')].slice(0, 3).map(e => { const r = e.getBoundingClientRect(); return Math.round(r.top) + ':' + Math.round(r.height); }).join(' '));
  const wait = { spots: await spots(), rows: await rowsAt(), fav: await p.evaluate(() => $('sh-fav').getBoundingClientRect().left), still: await p.evaluate(() => (document.getAnimations ? document.getAnimations() : []).filter(a => a.effect && a.effect.target && $('show').contains(a.effect.target) && a.effect.target.id !== 'sh-poster').length) }; await sleep(1100);
  check('while it waits every block has the place it will keep; nothing moves or blinks', wait.spots === await spots() && wait.rows === await rowsAt() && wait.fav === await p.evaluate(() => $('sh-fav').getBoundingClientRect().left) && !wait.still, wait);
  await p.evaluate(() => { apiGet = window.__real; }); await open('Série W'); const fail = await p.evaluate(() => ({ note: $('sh-note-text').textContent, loading: $('detail').classList.contains('loading'), title: $('sh-title').textContent })); await key('ArrowDown', 2); const retry = await at();
  check('no answer: the page says so, with a way to try again', /Não consegui/.test(fail.note) && !fail.loading && retry.id === 'sh-retry', [fail, retry]);
  await p.evaluate(() => { data.infoCache[currentVariant(ui.detail.item).key] = data.infoCache[Object.keys(data.infoCache)[0]]; }); await key('Enter'); await sleep(600); check('trying again brings the episodes', await p.evaluate(() => document.querySelectorAll('#sh-eps .ep').length >= 3 && $('sh-note').classList.contains('hidden')));
  // a whole season marked writes the history once: once per episode froze the TV for over a second with a long history
  await open('Série U');
  const once = await p.evaluate(() => { const set = Storage.prototype.setItem; let n = 0; Storage.prototype.setItem = function (k, v) { if (k === LS_SEEN) n++; return set.call(this, k, v); };
    const key = ui.detail.item.key, eps = ui.detail.seasons[ui.detail.season], out = { eps: eps.length };
    try { markSeason(ui.detail.season); out.on = n; out.seen = eps.every(e => isSeen(key, e.id)); markSeason(ui.detail.season); out.off = n - out.on; out.gone = !eps.some(e => isSeen(key, e.id)); } finally { Storage.prototype.setItem = set; }
    return out; });
  check('a whole season marked, and back, writes the history once each time', once.eps === 40 && once.on === 1 && once.off === 1 && once.seen && once.gone, once);
  // the limit of stopping points per series never drops the episode that is playing
  const kept = await p.evaluate(() => { const key = ui.detail.item.key, was = [player.item, player.pos, player.dur], p = {}; for (let i = 0; i < EP_PARTS; i++) p[500 + i] = [60, 2400];
    resume.series[key] = { ep: 500, season: '1', num: 1, pos: 60000, dur: 2400000, t: 1, p };
    player.item = { kind: 'episode', id: 7, key: 'e7', season: '1', num: 1, series: ui.detail.item }; player.pos = 90000; player.dur = 2400000; saveResume();
    const parts = resume.series[key].p, out = { n: Object.keys(parts).length, playing: !!parts[7] }; delete resume.series[key]; player.item = was[0]; player.pos = was[1]; player.dur = was[2]; return out; });
  check('the limit of stopping points keeps the episode that is playing', kept.playing && kept.n === 30, kept);
  // quick passing asks for no pictures; leaving the page lets go of everything
  await open('Série U'); await p.evaluate(() => { epPics.clear(); window.__asked = 0; const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src'); Object.defineProperty(HTMLImageElement.prototype, 'src', { configurable: true, get: d.get, set(v) { if (this.closest && this.closest('#sh-eps')) window.__asked++; d.set.call(this, v); } }); });
  await p.evaluate(() => { showEp(0, true); clearTimeout(timers.epPics); }); await p.evaluate(async () => { for (let i = 0; i < 25; i++) { move('down'); await new Promise(r => setTimeout(r, 30)); } }); const asked = await p.evaluate(() => window.__asked); check('passing by asks for no picture', asked === 0, asked);
  await p.evaluate(() => closeDetail()); check('closing lets go of rows, pictures and timers', await p.evaluate(() => !document.querySelectorAll('#sh-eps .ep, #sh-seasons .season, #sh-rel .poster, #sh-more .simcard').length && epPics.size === 0));
  console.log('errs', errs, await p.evaluate(() => ui.lastError || ''));
  if (errs.length) console.log('LASTERROR page errors');
  await b.close();
})();
