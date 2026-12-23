// Recent channels, watched films, "new" marks, the up-next card and the backup.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const URL = 'http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (detail === undefined ? '' : ' :: ' + detail));
  const shown = id => p.evaluate(i => !document.getElementById(i).classList.contains('hidden'), id);
  await p.goto(URL); await sleep(2500);

  // ---- recent channels: only after a channel has really played for a while; adult channels never
  const tunable = await p.evaluate(() => { try { RECENT_AFTER = 400; return true; } catch (e) { return false; } });
  const names = await p.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const list = getIndex(data.live.items).visible.slice(0, 3);
    for (const it of list) { playItem(it, { full: false, list }); await wait(RECENT_AFTER + 900); }
    playItem(list[0], { full: false, list }); await wait(120); stopVideo();   // too short to count again
    await wait(RECENT_AFTER + 300);
    return { played: list.map(i => i.name), recent: filterItems(data.live.items, CAT_RECENT, '', 'live').map(i => i.name), cat: buildCats(data.live.items, 'live').filter(c => c.name === CAT_RECENT)[0] };
  });
  check('recent tunable in tests', tunable);
  check('recent order (newest first)', names.recent.join('|') === names.played.slice().reverse().join('|'), names.recent.join(' | '));
  check('recent category with count', !!names.cat && names.cat.count === 3);
  const adult = await p.evaluate(() => { const a = getIndex(data.live.items).adult[0]; if (!a) return 'none'; noteRecent(a); return recent.includes(a.key); });
  check('adult channel kept out of recents', adult === false || adult === 'none', String(adult));
  await p.evaluate(() => { switchTab('live', true); ui.live.cat = CAT_RECENT; renderCats('live'); renderLiveList(false); }); await sleep(300);
  await p.screenshot({ path: __dirname + '/out/extras-recent.jpg', type: 'jpeg', quality: 70 });
  check('recent list rendered', (await p.evaluate(() => document.querySelectorAll('#live-chans .chan').length)) === 3);

  // ---- fullscreen live menu: favourite is a lone star on the right, and never the first thing under OK
  const menu = await p.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const list = getIndex(data.live.items).visible; const it = list.filter(i => i.variants)[0] || list[0];
    playItem(it, { full: true, list }); await wait(1200); showOverlay('menu'); await wait(300);
    const box = document.getElementById('player-menu'), kids = [...box.children], star = box.querySelector('[data-action="fav"]');
    const br = box.getBoundingClientRect(), icons = [...box.querySelectorAll('.side')], lastRight = icons[icons.length - 1].getBoundingClientRect().right, lastIsIcon = box.lastElementChild === icons[icons.length - 1], sides = icons.map(x => x.getAttribute('data-action')).join(), groupGap = Math.round(icons[0].getBoundingClientRect().left - icons[0].previousElementSibling.getBoundingClientRect().right);
    const was = isFav(it); star.focus(); activate(star); await wait(150); if (ui.confirm) answerConfirm(true);   // removing asks first
    await wait(250);
    const now = document.getElementById('player-menu').querySelector('[data-action="fav"]');
    const res = { last: lastIsIcon, text: star.textContent, label: star.getAttribute('aria-label'), rightGap: Math.round(br.right - lastRight), gapBefore: groupGap, sides, first: document.getElementById('player-menu').querySelector('button').getAttribute('data-action'), toggled: isFav(it) !== was, redrawn: now.classList.contains('on') === isFav(it), focusKept: document.activeElement === now };
    activate(now); await wait(150); if (ui.confirm) answerConfirm(true); await wait(200);
    return res;
  });
  check('icon buttons (format, star, signal) anchored right, apart from the rest', menu.last && menu.text.length === 1 && !!menu.label && menu.rightGap <= 12 && menu.gapBefore > 60 && menu.sides === 'aspect,fav,signal', JSON.stringify(menu));
  check('star toggles the favourite and keeps the cursor', menu.toggled && menu.redrawn && menu.focusKept && menu.first !== 'fav', JSON.stringify(menu));
  await p.screenshot({ path: __dirname + '/out/extras-live-menu.jpg', type: 'jpeg', quality: 72 });
  await p.evaluate(() => { hideOverlay(); exitFullscreen(); stopVideo(); });
  // ---- watched films: by hand, by reaching 90 %, mark on the cover, filter
  await p.evaluate(() => { stopVideo(); switchTab('movies', true); }); await sleep(500);
  const film = await p.evaluate(() => { const it = getIndex(data.movies.items).visible[3]; openDetail(it); return it.key; }); await sleep(500);
  check('watched button on a film page', await shown('detail-watched'), await p.evaluate(() => document.getElementById('detail-watched').textContent));
  await p.evaluate(() => document.getElementById('detail-watched').click()); await sleep(150);
  check('marked by hand', await p.evaluate(k => !!watched[k] && document.getElementById('detail-watched').textContent === 'Assistido', film));
  await p.screenshot({ path: __dirname + '/out/extras-watched-detail.jpg', type: 'jpeg', quality: 70 });
  await p.evaluate(() => document.getElementById('detail-watched').click()); await sleep(150);
  check('unmarked by hand', await p.evaluate(k => !watched[k], film));
  await p.evaluate(() => document.getElementById('detail-play').click()); await sleep(900);
  await p.evaluate(() => { __av.setPos(5500000); }); await sleep(900);
  await p.evaluate(() => { saveResume(); exitFullscreen(); closeDetail && closeDetail(); }); await sleep(400);
  check('marked at 90 %', await p.evaluate(k => !!watched[k], film));
  const grid = await p.evaluate(k => {
    ui.vodState.movies.cat = CAT_ALL; renderCats('movies'); renderVod(false);
    const before = ui.vod.list.length;
    const tag = !!document.querySelector('#vod-grid .poster[data-key="' + cssEscape(k) + '"] .seen-tag');
    cycleFilter('unseen');
    return { tag, before, after: ui.vod.list.length, still: ui.vod.list.some(i => i.key === k), label: document.querySelector('#vod-filter [data-f="unseen"]').textContent };
  }, film); await sleep(300);
  check('check mark on the cover', grid.tag);
  check('filter hides watched films', grid.after === grid.before - 1 && !grid.still, grid.label + ' ' + grid.before + ' -> ' + grid.after);
  for (const k of [0, 2]) {
    const cut = await p.evaluate(async scale => {
      settings.uiScale = scale; applyUiScale(); const f = vodFilter('movies'); f.sort = 3; f.year = 1; f.rate = 1; f.unseen = 1; renderVod(false);
      await new Promise(r => setTimeout(r, 300));
      const box = document.getElementById('vod-grid').getBoundingClientRect();
      const cutRows = [...document.querySelectorAll('#vod-grid .poster')].filter(el => { const r = el.getBoundingClientRect(); return r.top < box.bottom - 2 && r.bottom > box.bottom + 2; }).length;
      const chips = [...document.getElementById('vod-filter').children].map(c => c.getBoundingClientRect()), count = document.getElementById('vod-count').getBoundingClientRect(), head = document.querySelector('.grid-head').getBoundingClientRect();
      return { cutRows, inScreen: box.bottom <= innerHeight + 1, oneLine: new Set(chips.map(c => Math.round(c.top))).size === 1 && count.right <= head.right + 1, apart: chips[chips.length - 1].right <= count.left + 1 };
    }, k);
    check('grid rows whole and toolbar on one line with filters on (size ' + k + ')', cut.cutRows === 0 && cut.inScreen && cut.oneLine && cut.apart, JSON.stringify(cut));
  }
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale && applyUiScale(); renderVod(false); });
  await p.screenshot({ path: __dirname + '/out/extras-watched-grid.jpg', type: 'jpeg', quality: 70 });
  await p.evaluate(() => cycleFilter('clear'));
  check('series page has no watched button', await p.evaluate(async () => { switchTab('series', true); await new Promise(r => setTimeout(r, 400)); openDetail(getIndex(data.series.items).visible[0]); await new Promise(r => setTimeout(r, 500)); const h = document.getElementById('detail-watched').classList.contains('hidden'); closeDetail(); return h; }));

  // ---- new marks: nothing on the very first visit; everything added after the last visit afterwards
  check('first visit: nothing is new', await p.evaluate(() => newCount('movies') === 0 && !document.querySelector('.new-tag')));
  await p.evaluate(() => { localStorage.setItem(LS_VISIT, JSON.stringify({ movies: 1700000000, series: 1700000000 })); });
  await p.goto(URL); await sleep(3000);
  const dots = await p.evaluate(async () => { for (let i = 0; i < 40 && !(data.movies.loaded && data.series.loaded); i++) await new Promise(r => setTimeout(r, 250)); updateNewDots(); return { m: newCount('movies'), s: newCount('series'), dotM: document.querySelector('.tab[data-tab="movies"]').classList.contains('has-new'), all: data.movies.items.length }; });
  check('new titles counted', dots.m > 0 && dots.m < dots.all, dots.m + ' of ' + dots.all + ' films, ' + dots.s + ' series');
  check('dot on the tab before the visit', dots.dotM);
  await p.evaluate(() => switchTab('movies', true)); await sleep(700);
  const marks = await p.evaluate(() => ({ dot: document.querySelector('.tab[data-tab="movies"]').classList.contains('has-new'), tags: document.querySelectorAll('#rails .new-tag').length, pill: (document.querySelector('.rail h3 em') || {}).textContent || '', stored: JSON.parse(localStorage.getItem(LS_VISIT)).movies > 1700000000, still: newCount('movies') }));
  check('dot gone after the visit, marks stay', !marks.dot && marks.tags > 0 && marks.still === dots.m, marks.tags + ' tags, pill "' + marks.pill + '"');
  check('visit stored for next time', marks.stored);
  await p.screenshot({ path: __dirname + '/out/extras-new.jpg', type: 'jpeg', quality: 70 });
  const tagBox = await p.evaluate(() => { const t = document.querySelector('#rails .new-tag'), c = t.parentNode.getBoundingClientRect(), r = t.getBoundingClientRect(); return r.left >= c.left && r.right <= c.right && r.top >= c.top; });
  check('new tag inside the cover', tagBox);
  const tagTops = await p.evaluate(() => { const tops = {}; let versions = 0, hidden = 0; document.querySelectorAll('#rails .poster').forEach(el => { const t = el.querySelector('.new-tag'), v = el.querySelector('.vers'), c = el.querySelector('.cover').getBoundingClientRect(); if (t) tops[Math.round(t.getBoundingClientRect().top - c.top)] = 1; if (v) { versions++; const r = v.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const strip = el.parentNode.getBoundingClientRect(); if (r.bottom <= innerHeight && r.right <= Math.min(innerWidth, strip.right) && r.left >= strip.left && top !== v) hidden++; if (t && r.top < t.getBoundingClientRect().bottom) hidden++; } }); return { tops: Object.keys(tops), versions, hidden }; });
  check('new tag at the same height on every cover; versions badge visible and apart', tagTops.tops.length === 1 && tagTops.versions > 0 && tagTops.hidden === 0, JSON.stringify(tagTops));

  // ---- up next: episode
  await p.evaluate(() => { switchTab('series', true); }); await sleep(500);
  await p.evaluate(() => { openDetail(getIndex(data.series.items).visible.filter(s => /Mist/.test(s.name))[0]); });
  for (let i = 0; i < 30 && !(await p.evaluate(() => !!(ui.detail && ui.detail.seasons && ui.detail.seasonKeys.length))); i++) await sleep(200);
  await p.evaluate(() => { const d = ui.detail; playEpisode(d.seasonKeys[0], 0, 0); }); await sleep(1200);
  const first = await p.evaluate(() => player.item.season + '/' + player.item.index);
  check('no card in the middle', !(await shown('up-next')));
  await p.evaluate(() => { __av.setPos(player.dur - 20000); }); await sleep(1200);
  check('card near the end', await shown('up-next'), await p.evaluate(() => document.getElementById('un-k').textContent + ' / ' + document.getElementById('un-title').textContent));
  await p.screenshot({ path: __dirname + '/out/extras-upnext-episode.jpg', type: 'jpeg', quality: 70 });
  const box = await p.evaluate(() => { const r = document.getElementById('up-next').getBoundingClientRect(); return r.right <= innerWidth && r.bottom <= innerHeight && r.width > 300; });
  check('card inside the screen', box);
  const k1 = await p.evaluate(() => document.getElementById('un-k').textContent); await sleep(1600);
  check('countdown moves', k1 !== await p.evaluate(() => document.getElementById('un-k').textContent));
  await p.keyboard.press('Escape'); await sleep(300);
  check('Back dismisses, playback goes on', !(await shown('up-next')) && await p.evaluate(() => player.full && !!player.item));
  await sleep(1200); check('stays dismissed', !(await shown('up-next')));
  await p.evaluate(() => { ui.nextOff = false; }); await sleep(1200);
  await p.keyboard.press('Enter'); await sleep(1500);
  const second = await p.evaluate(() => player.item.season + '/' + player.item.index + ' full=' + player.full + ' menu=' + ui.overlay);
  check('OK starts the next episode', second.split(' ')[0] !== first && /full=true/.test(second) && !(await shown('up-next')), first + ' -> ' + second);
  check('previous episode marked as watched', await p.evaluate(() => Object.keys(seen[ui.detail.item.key].e).length >= 1));
  check('one connection only', await p.evaluate(() => __av.errors.length === 0), await p.evaluate(() => __av.errors.join(' / ')));
  // card hidden while the menu is open
  await p.evaluate(() => { __av.setPos(player.dur - 20000); }); await sleep(1200);
  await p.evaluate(() => showOverlay('menu')); await sleep(700);
  check('card steps aside for the menu', !(await shown('up-next')));
  await p.evaluate(() => { hideOverlay(); exitFullscreen(); closeDetail(); }); await sleep(400);

  // ---- up next: film (an offer, never an automatic start)
  await p.evaluate(() => { switchTab('movies', true); }); await sleep(400);
  const filmName = await p.evaluate(() => { const it = getIndex(data.movies.items).visible.filter(i => similarTo(i).length)[0]; openDetail(it); return it.name; }); await sleep(500);
  await p.evaluate(() => document.getElementById('detail-play').click()); await sleep(900);
  await p.evaluate(() => { __av.setPos(player.dur - 15000); }); await sleep(1200);
  const offer = await p.evaluate(() => document.getElementById('un-k').textContent + ' / ' + document.getElementById('un-title').textContent + ' / ' + document.getElementById('un-ok').textContent);
  check('film: offer of a similar title', await shown('up-next') && /seguida/.test(offer), offer);
  await p.screenshot({ path: __dirname + '/out/extras-upnext-film.jpg', type: 'jpeg', quality: 70 });
  await p.keyboard.press('Enter'); await sleep(900);
  const opened = await p.evaluate(() => ({ full: player.full, playing: !!player.item, page: ui.detail && ui.detail.item.name }));
  check('film: OK opens that title, nothing plays', !opened.full && !opened.playing && !!opened.page && opened.page !== filmName, filmName + ' -> ' + opened.page);
  await p.evaluate(() => { closeDetail(); });

  // ---- backup
  check('filesystem available in the harness', await p.evaluate(() => fsOk()));
  const auto = await p.evaluate(async () => {
    const it = getIndex(data.live.items).visible[5]; if (!isFav(it)) toggleFav(it);
    const ok = await backupWrite();
    const text = __fs.files()['documents/mugar-iptv-backup.json'] || '';
    return { ok, size: text.length, hasUrl: /segredo|get\.php|localhost/.test(text), hasPin: /mugarIptv\.pin/.test(text), keys: Object.keys(JSON.parse(text).data), fav: it.key };
  });
  check('automatic copy written', auto.ok && auto.size > 50, auto.size + ' bytes, ' + auto.keys.length + ' keys');
  check('no address, login or access code in the copy', !auto.hasUrl && !auto.hasPin);
  check('nothing written when nothing changed', await p.evaluate(async () => (await backupWrite()) === false));
  // a new install: app data gone, the copy in the TV's storage is still there
  await p.evaluate(() => { Object.keys(localStorage).filter(k => k.indexOf('mugarIptv.') === 0).forEach(k => localStorage.removeItem(k)); });
  await p.goto(URL); await sleep(3500);
  const back = await p.evaluate(k => ({ fav: !!favs.live[k], watched: Object.keys(watched).length, recent: recent.length, toast: document.getElementById('toast').textContent }), auto.fav);
  check('fresh install restores by itself', back.fav && back.watched >= 1 && back.recent >= 3, JSON.stringify(back));
  // the copy: at most every 3 minutes, two files in turns, never lost
  check('a change is copied within 3 minutes', await p.evaluate(() => BACKUP_EVERY === 180000 && !!backup.timer));
  const A = 'documents/mugar-iptv-backup.json', B = 'documents/mugar-iptv-backup-2.json';
  const reinstall = async (url, wait) => { await p.evaluate(() => { backup.dirty = false; clearTimeout(backup.timer); backup.timer = null; sessionStorage.clear(); Object.keys(localStorage).filter(k => k.indexOf('mugarIptv.') === 0).forEach(k => localStorage.removeItem(k)); }); await p.goto(url || URL); await sleep(wait || 3500); };
  const has = k => p.evaluate(k => !!favs.live[k], k);
  const turns = await p.evaluate(async ([A, B]) => { const n = f => { try { return JSON.parse(__fs.files()[f]).n || 0; } catch (e) { return -1; } }, out = []; for (let i = 0; i < 4; i++) { backup.dirty = true; const ok = await backupWrite(); out.push([ok, n(A), n(B)]); } return out; }, [A, B]);
  check('two copies, written in turns', turns.every((t, i) => t[0] && Math.abs(t[1] - t[2]) === 1 && (i === 0 || (turns[i - 1][1] === t[1]) !== (turns[i - 1][2] === t[2]))), turns);
  const extra = await p.evaluate(() => { const it = getIndex(data.live.items).visible.filter(i => !isFav(i))[2]; favs.live[it.key] = 1; saveJson(LS_FAVS, favs); return it.key; });
  const cut = await p.evaluate(async ([A, B]) => { const before = __fs.files(); __fs.cut = 1; const ok = await backupWrite(); const now = __fs.files(); renderSettings(); return { ok, spoiled: [A, B].filter(f => now[f] !== before[f]).length, failed: backup.failed, dirty: backup.dirty, again: !!backup.timer, says: document.getElementById('set-backup-value').textContent }; }, [A, B]);
  check('a write cut short: noticed, tried again, the other copy intact', !cut.ok && cut.spoiled === 1 && cut.failed && cut.dirty && cut.again && /Falhou/.test(cut.says), cut);
  await reinstall(); check('reinstall after a write cut short: the other copy comes back', await has(auto.fav) && !(await has(extra)));
  await p.evaluate(async k => { favs.live[k] = 1; saveJson(LS_FAVS, favs); await backupWrite(); }, extra);
  await reinstall(); check('the newest copy is the one that comes back', await has(auto.fav) && await has(extra));
  // the TV as it is after a reinstall: no list yet, it comes later with the pairing
  await reinstall(URL.split('?')[0]); const bare = await p.evaluate(() => LIST_ID); await p.goto(URL); await sleep(3500);
  check('reinstalled with no list: everything is there once the list arrives', bare === 'none' && await has(auto.fav) && await has(extra) && await p.evaluate(() => Object.keys(watched).length >= 1 && recent.length >= 3), bare);
  // an empty app never writes over a copy that has something
  const empty = await p.evaluate(async ([A, B]) => { const before = __fs.files(), keep = {}; Object.keys(localStorage).filter(k => /@/.test(k)).forEach(k => { keep[k] = localStorage.getItem(k); localStorage.removeItem(k); }); backup.dirty = true; const ok = await backupWrite(); const now = __fs.files(); Object.keys(keep).forEach(k => localStorage.setItem(k, keep[k])); return { ok, same: now[A] === before[A] && now[B] === before[B] }; }, [A, B]);
  check('an empty app never replaces a good copy', !empty.ok && empty.same, empty);
  // the copies cannot be read when it starts: nothing is written over them, and they come back when they can be read
  await p.evaluate(() => localStorage.setItem('__noread', '1')); const kept = await p.evaluate(() => JSON.stringify(__fs.files())); await reinstall();
  const held = await p.evaluate(async () => { const it = getIndex(data.live.items).visible[9]; toggleFav(it); const ok = await backupWrite(); return { ok, hold: backup.hold, files: JSON.stringify(__fs.files()) }; });
  check('unreadable copies on a fresh install: left alone', !held.ok && held.hold && held.files === kept, { ok: held.ok, hold: held.hold });
  await p.evaluate(() => { localStorage.removeItem('__noread'); stopVideo(); clearTimeout(timers.rescue); RESCUE_EVERY = 50; backupRescue(3); }); await sleep(4000);
  check('...and brought back as soon as they can be read', await has(auto.fav) && await has(extra) && !(await p.evaluate(() => backup.hold)));
  // nothing in the app erases what is saved any more (the clean start of 3.7.1 did its job and is gone)
  await p.evaluate(() => { const d = __fs.files(); delete d['documents/mugar-iptv-fresh.txt']; localStorage.setItem('__fs', JSON.stringify(d)); }); await p.goto(URL); await sleep(3000);
  check('no clean start any more', await has(auto.fav) && await p.evaluate(A => !!__fs.files()[A], A));
  // USB stick
  await p.evaluate(() => { switchTab('settings', true); renderSettings(); document.getElementById('set-backup').focus(); }); await sleep(200);
  await p.screenshot({ path: __dirname + '/out/extras-backup-settings.jpg', type: 'jpeg', quality: 70 });
  await p.keyboard.press('Enter'); await sleep(400);
  check('no stick: asks for one', /pendrive/i.test(await p.evaluate(() => document.getElementById('toast').textContent)) && !(await p.evaluate(() => 'removable_sda1/mugar-iptv-backup.json' in __fs.files())));
  await p.evaluate(() => __fs.usb(true)); await p.keyboard.press('Enter'); await sleep(500);
  check('saved to the stick', await p.evaluate(() => 'removable_sda1/mugar-iptv-backup.json' in __fs.files()), await p.evaluate(() => document.getElementById('toast').textContent));
  // change something, then restore from the stick: needs a second OK
  await p.evaluate(k => { toggleFav(liveByKey(k), true); document.getElementById('set-restore').focus(); }, auto.fav); await sleep(200);
  check('favourite removed before restoring', await p.evaluate(k => !favs.live[k], auto.fav));
  await p.keyboard.press('Enter'); await sleep(300);
  check('first OK only asks to confirm', /confirma/.test(await p.evaluate(() => document.getElementById('set-restore-value').textContent)) && await p.evaluate(k => !favs.live[k], auto.fav));
  await Promise.all([p.waitForNavigation({ timeout: 8000 }).catch(() => null), p.keyboard.press('Enter')]); await sleep(3500);
  check('restored from the stick', await p.evaluate(k => !!favs.live[k], auto.fav), await p.evaluate(() => document.getElementById('toast').textContent));
  // a damaged or foreign file changes nothing
  const bad = await p.evaluate(() => {
    const before = localStorage.getItem(LS_FAVS); const urlBefore = localStorage.getItem('mugarIptv.playlistUrl');
    const tries = ['', 'not json', '{"app":"other","v":1,"data":{}}', JSON.stringify({ app: 'mugar-iptv', v: 1, data: { 'mugarIptv.favs': '[1,2]', 'mugarIptv.playlistUrl': '"http://evil"', 'mugarIptv.pin': '"0000"', 'mugarIptv.resume': '{"movie":1}' } })];
    const res = tries.map(t => backupApply(t));
    return { res, same: localStorage.getItem(LS_FAVS) === before, url: localStorage.getItem('mugarIptv.playlistUrl') === urlBefore ? null : 'changed', pin: localStorage.getItem('mugarIptv.pin') };
  });
  check('invalid copies rejected', bad.res.every(r => r === false) && bad.same && bad.url === null && bad.pin === null, JSON.stringify(bad.res));
  check('no page errors', errs.length === 0, errs.join(' / '));
  await b.close();
})();
