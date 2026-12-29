// "Assistir depois": put in and taken out from a cover (hold OK) and from the title page, its place, its order, leaving by
// itself once watched, nothing on screen written again, the backup, and favourites as they were.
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
  const key = async (k, n = 1) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(80); } };
  const hold = async () => { await p.keyboard.down('Enter'); await sleep(800); await p.keyboard.up('Enter'); await sleep(200); };
  const q = () => p.evaluate(() => ({ open: !$('confirm').classList.contains('hidden') && $('confirm').classList.contains('two'), text: $('confirm-text').textContent, no: $('confirm-no').textContent, yes: $('confirm-yes').textContent, sel: $('confirm-yes').classList.contains('sel') ? 'yes' : 'no', hint: $('confirm-hint').offsetHeight > 0 }));
  const cats = () => p.evaluate(() => [...document.querySelectorAll('#vod-cats .cat')].map(c => catText(c.getAttribute('data-cat')) + ':' + ((c.querySelector('.c-count') || {}).textContent || '')));
  const list = kind => p.evaluate(k => filterItems(data[k].items, CAT_LATER, '', k).map(i => i.key), kind);
  const focused = () => p.evaluate(() => document.activeElement.getAttribute('data-key'));
  const cat = async (kind, c) => { await p.evaluate(([kind, c]) => { switchTab(kind, true); ui.vodState[kind].cat = window.eval(c); renderCats('vod'); renderVod(false); focusVodContent(); }, [kind, c]); await sleep(400); };

  // ---- from a cover
  await p.evaluate(() => { favs.movie = {}; later.movie = {}; later.series = {}; resume.movie = {}; }); await cat('movies', 'CAT_ALL'); await key('ArrowRight', 2);
  const k1 = await focused(); await hold(); let s = await q();
  check('holding OK asks which list; the favourites on the right and selected, as they always were', s.open && s.no === 'Assistir depois' && /Favoritar$/.test(s.yes) && s.sel === 'yes' && s.hint, s);
  await key('Escape'); check('Back: nothing', !(await q()).open && !(await list('movies')).length && await p.evaluate(() => !Object.keys(favs.movie).length));
  await hold(); await key('Enter'); await sleep(200); check('OK: a favourite', await p.evaluate(k => !!favs.movie[k] && !later.movie[k], k1));
  await hold(); s = await q(); check('and then it offers to take it out, without asking twice', /Tirar dos favoritos$/.test(s.yes), s); await key('Enter'); await sleep(200); check('taken out', await p.evaluate(k => !favs.movie[k] && !ui.confirm, k1));
  await p.evaluate(() => { window.__el = document.activeElement; window.__img = document.activeElement.querySelector('img'); }); await hold(); await key('ArrowLeft'); await key('Enter'); await sleep(250);
  check('Left and OK: in "Assistir depois", marked on the cover, which is the same element with its picture and the focus', await p.evaluate(k => !!later.movie[k] && document.activeElement === window.__el && !!window.__el.querySelector('.later') && window.__el.querySelector('img') === window.__img && JSON.parse(localStorage.getItem(LS_LATER)).movie[k] > 0, k1));
  check('its place: under "Continuar", over "Favoritos", with the count', (await cats()).slice(0, 3).join() === 'Início:,Assistir depois:1,★ Favoritos:0', await cats());
  await p.evaluate(() => { const v = getIndex(data.movies.items).visible; resume.movie[v[50].key] = { pos: 3e6, dur: 6e6, t: Date.now() }; listsChanged('movies'); }); await sleep(200); check('and after "Continuar" when there is one', (await cats()).slice(0, 4).map(x => x.split(':')[0]).join() === 'Início,Continuar assistindo,Assistir depois,★ Favoritos', await cats());

  // ---- the newest titles have one name everywhere
  const names = []; for (const kind of ['movies', 'series']) { await cat(kind, 'CAT_HOME'); names.push(await p.evaluate(() => ui.rails.map(r => r.title).filter(t => /recente|Novidades/i.test(t)).join() + '/' + [...document.querySelectorAll('#vod-cats .c-name')].map(e => e.textContent.trim()).filter(t => /recente|Novidades/i.test(t)).join())); await cat(kind, 'CAT_NEW'); names.push(await p.evaluate(() => $('vod-title').textContent)); }
  await p.evaluate(() => openSearch('all')); await sleep(400); names.push(await p.evaluate(() => $('sres').textContent.match(/Novidades em (filmes|séries)|recentemente/g).join())); await p.evaluate(() => closeSearch());
  check('"Novidades" in the category, in "Início", over the list and in the search', names.join('|') === 'Novidades/Novidades|Novidades|Novidades/Novidades|Novidades|Novidades em filmes,Novidades em séries', names);

  // ---- order, home, taking out inside the list
  await p.evaluate(() => { const v = getIndex(data.movies.items).visible, now = Math.floor(Date.now() / 1000); [10, 11, 12].forEach((i, n) => { later.movie[v[i].key] = now + 10 + n; }); }); await cat('movies', 'CAT_HOME');
  const rails = () => p.evaluate(() => ui.rails.map(r => r.title)); check('"Início": the row after "Continuar assistindo", before the favourites', (await rails()).slice(0, 2).join() === 'Continuar assistindo,Assistir depois', await rails());
  await cat('movies', 'CAT_LATER'); const l0 = await list('movies'); check('the newest first', await focused() === l0[0] && l0.length === 4 && l0[3] === k1, l0);
  await p.evaluate(() => { [...document.querySelectorAll('#vod-grid .poster')].forEach(e => { e.__was = true; }); }); await key('ArrowRight'); await hold(); s = await q(); check('held inside the list: taking it out is the answer at hand', s.sel === 'no' && s.no === 'Tirar de Assistir depois', s);
  await key('Enter'); await sleep(300); check('only that one leaves; the others are the same elements; the focus goes to the neighbour', await p.evaluate(() => { const e = [...document.querySelectorAll('#vod-grid .poster')]; return e.length === 3 && e.every(x => x.__was); }) && await focused() === l0[2] && (await cats()).includes('Assistir depois:3'), await focused());

  // ---- the title page
  await key('Enter'); await sleep(700); await p.evaluate(() => $('sh-play').focus()); await key('ArrowUp'); const name = () => p.evaluate(() => $('sh-mark').textContent);
  check('Up from the buttons: the star, which says what it is', await p.evaluate(() => document.activeElement.id) === 'sh-fav' && await name() === 'Favoritar', await name()); await key('ArrowRight');
  check('Right: the marker', await p.evaluate(() => document.activeElement.id === 'sh-later' && document.activeElement.classList.contains('on')) && await name() === 'Em Assistir depois', await name());
  await key('Enter'); await sleep(200); check('OK takes it out at once', await p.evaluate(k => !later.movie[k] && !$('sh-later').classList.contains('on') && !ui.confirm, l0[2]) && await name() === 'Assistir depois', await name());
  await key('Enter'); await sleep(200); check('and puts it back', await p.evaluate(k => !!later.movie[k], l0[2])); await key('ArrowDown'); check('Down: back to the buttons, the name goes', /^sh-/.test(await p.evaluate(() => document.activeElement.id)) && await name() === '');

  // ---- it leaves by itself once watched
  await p.evaluate(() => setWatched(ui.detail.item, true)); check('a film watched leaves the list', await p.evaluate(k => !later.movie[k] && !$('sh-later').classList.contains('on'), l0[2])); await p.evaluate(k => { closeDetail(); delete watched[k]; }, l0[2]); await sleep(300);
  await p.evaluate(() => { seen = {}; switchTab('series', true); openDetail(data.series.items.find(x => /^Série C/.test(x.name))); }); await p.waitForFunction(() => ui.detail && ui.detail.seasons); await sleep(300); const sk = await p.evaluate(() => { toggleLater(ui.detail.item); return ui.detail.item.key; });
  await p.evaluate(() => { const d = ui.detail; markSeason(d.seasonKeys[0]); }); check('a series with episodes left stays', (await list('series')).includes(sk)); await p.evaluate(() => { const d = ui.detail; d.seasonKeys.slice(1).forEach(k => markSeason(k)); }); check('with none left it leaves', !(await list('series')).length); await p.evaluate(() => { closeDetail(); seen = {}; });

  // ---- put there to be watched again: it leaves when it was watched again, not before
  check('a film already watched stays when put there, and leaves once watched again', await p.evaluate(() => { const it = getIndex(data.movies.items).visible[7]; watched[it.key] = 1; setLater(it, true); const there = isLater(it); setWatched(it, true); const gone = !isLater(it); delete watched[it.key]; return there && gone; }));
  await p.evaluate(() => openDetail(data.series.items.find(x => /^Série C/.test(x.name)))); await p.waitForFunction(() => ui.detail && ui.detail.seasons); await sleep(300);
  const redo = await p.evaluate(() => { const d = ui.detail, key = d.item.key, keys = d.seasonKeys.filter(k => k !== '0'), all = [].concat(...keys.map(k => d.seasons[k])).map(e => e.id); setSeen(key, all, true); setLater(d.item, true); const out = [isLater(d.item)]; setSeen(key, all[0], true); out.push(isLater(d.item)); setSeen(key, all[all.length - 1], true); out.push(isLater(d.item)); return out.join(); });
  check('a series watched whole and put there leaves with its last episode', redo === 'true,true,false', redo); await p.evaluate(() => { closeDetail(); seen = {}; }); await sleep(200);

  // ---- search and similar titles, channels, versions grouped later, limits, backup
  await p.evaluate(() => { openSearch('all'); 'ceu'.split('').forEach(c => searchKey(c)); }); await sleep(500); await p.evaluate(() => focusResults('movies')); await hold(); check('from the search too', (await q()).open); await key('ArrowLeft'); await key('Enter'); await sleep(200); check('marked there', await p.evaluate(() => !!document.activeElement.querySelector('.later'))); await key('Escape', 2); await sleep(300);
  await p.evaluate(() => { switchTab('live', true); focusZone('live-chans'); }); await sleep(300); await p.evaluate(() => { const k = document.activeElement.getAttribute('data-key'); delete favs.live[k]; }); await hold(); check('a channel: a favourite straight away, no choice', !(await q()).open && await p.evaluate(() => isFav(liveByKey(document.activeElement.getAttribute('data-key')))));
  await p.evaluate(() => { const it = liveByKey(document.activeElement.getAttribute('data-key')); toggleFav(it); }); const ask = await p.evaluate(() => ({ no: $('confirm-no').textContent, two: $('confirm').classList.contains('two') })); check('the yes / no question is as it was', ask.no === 'Não' && !ask.two, ask); await key('Escape');
  check('capped', await p.evaluate(() => { const v = getIndex(data.movies.items).visible[0]; for (let i = 0; i < 2100; i++) later.movie['x' + i] = i; delete later.movie[v.key]; setLater(v, true); const n = Object.keys(later.movie).length, ok = n === KEEP.later && !!later.movie[v.key] && !later.movie.x0; Object.keys(later.movie).forEach(k => { if (/^x/.test(k)) delete later.movie[k]; }); saveJson(LS_LATER, later); return ok; }));
  check('per list, in the backup, and a broken copy is refused', await p.evaluate(() => LIST_KEYS.includes('mugarIptv.later') && BACKUP_OWN.includes('mugarIptv.later') && !!backupValues()[LS_LATER] && backupApply(backupText({ [LS_LATER]: localStorage.getItem(LS_LATER) })) && !backupApply(backupText({ [LS_LATER]: '{"movie":[]}' }))));
  await p.evaluate(() => { later.movie = {}; later.series = {}; }); await cat('series', 'CAT_LATER'); check('empty: says how to fill it', /Segure OK em uma capa e escolha Assistir depois/.test(await p.evaluate(() => $('vod-empty').textContent)));

  for (const sc of [0, 1, 2]) { // nothing cut
    await p.evaluate(s => { settings.uiScale = s; applyUiScale(); const v = getIndex(data.movies.items).visible[3]; favs.movie[v.key] = 1; later.movie[v.key] = 5; }, sc); await cat('movies', 'CAT_LATER'); await hold();
    const fit = await p.evaluate(() => { const c = document.querySelector('.confirm-card').getBoundingClientRect(), inside = ['confirm-no', 'confirm-yes'].every(id => { const e = $(id), r = e.getBoundingClientRect(); return e.scrollWidth <= e.clientWidth + 1 && r.left >= c.left && r.right <= c.right; }), t = document.querySelector('.poster .star').getBoundingClientRect(), l = document.querySelector('.poster .later').getBoundingClientRect(); return { inside, marks: l.top >= t.bottom && Math.abs(l.left - t.left) < 1 }; }); check('the question and the two marks fit (size ' + sc + ')', fit.inside && fit.marks, fit); await key('Escape');
    const side = await p.evaluate(() => [...document.querySelectorAll('#vod-cats .cat')].filter(c => c.getAttribute('data-cat') === CAT_LATER).map(c => c.querySelector('.c-name')).every(n => n.scrollWidth <= n.clientWidth + 1)); check('its name fits in the column (size ' + sc + ')', side);
    await key('Enter'); await sleep(600); await p.evaluate(() => { $('sh-title').textContent = 'Um nome de filme realmente comprido demais para caber numa linha só'; $('sh-title').classList.add('long'); $('sh-later').focus(); }); const m = await p.evaluate(() => { const r = $('sh-mark').getBoundingClientRect(), b = $('sh-later').getBoundingClientRect(), t = $('sh-title').getBoundingClientRect(); return { on: r.width > 0 && r.right <= innerWidth && r.top >= b.bottom - 2, apart: t.right <= $('sh-fav').getBoundingClientRect().left, inside: b.right <= innerWidth }; }); check('beside the longest title (size ' + sc + ')', m.on && m.apart && m.inside, m); await p.evaluate(() => { $('sh-title').textContent = 'Dark'; $('sh-title').classList.remove('long'); $('sh-fav').focus(); }); const near = await p.evaluate(() => { const r = $('sh-mark').getBoundingClientRect(), b = $('sh-later').getBoundingClientRect(); return r.left >= b.right && r.top >= b.top && r.bottom <= b.bottom; }); check('beside a short one (size ' + sc + ')', near); await p.evaluate(() => closeDetail());
  }
  console.log('errs', errs, await p.evaluate(() => ui.lastError || '')); if (errs.length || await p.evaluate(() => ui.lastError)) console.log('LASTERROR page errors');
  await b.close();
})();
