// Remote control keys beyond arrows/OK/Back: asked for one by one, and each does its job
// (play/pause button and the TV's on-screen media keys, channel up/down).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const bad = m => { console.log('LASTERROR ' + m); };
  // without this privilege the TV refuses every key
  const config = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'config.xml'), 'utf8');
  if (config.indexOf('http://tizen.org/privilege/tv.inputdevice') === -1) bad('config.xml must ask for the tv.inputdevice privilege');
  await p.addInitScript(fs.readFileSync(path.join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  const press = async code => { await p.evaluate(c => ['keydown', 'keyup'].forEach(t => document.dispatchEvent(new KeyboardEvent(t, { keyCode: c, which: c, bubbles: true, cancelable: true }))), code); await sleep(350); };

  const keys = await p.evaluate(() => ({ ok: ui.keys.ok, no: ui.keys.no, asked: tizen.tvinputdevice.asked.length }));
  console.log('granted :', keys.ok.join(), '| not:', keys.no.join());
  if (['MediaPlayPause', 'MediaFastForward', 'MediaRewind', 'MediaTrackNext', 'MediaTrackPrevious', 'ChannelUp', 'ChannelDown'].some(k => keys.ok.indexOf(k) === -1)) bad('every available key must be granted');
  if (keys.no.join() !== 'MediaStop') bad('one refused key must not lose the others');
  await p.evaluate(() => openDiag()); await sleep(200);
  if (!/Teclas do controle liberadas: .*MediaPlayPause/.test(await p.evaluate(() => document.getElementById('diag-body').textContent))) bad('the provider data screen must list the granted keys');
  await p.keyboard.press('Escape'); await sleep(200);

  // ---- live in fullscreen: channel up/down and next/previous change channel
  await p.evaluate(() => { switchTab('live', true); const list = getIndex(data.live.items).visible; playItem(list[5], { full: true, list }); }); await sleep(1300);
  const ch = () => p.evaluate(() => player.list.indexOf(player.item));
  const c0 = await ch(); await press(427); await sleep(900); const c1 = await ch(); await press(428); await sleep(900); const c2 = await ch();
  await press(10233); await sleep(900); const c3 = await ch(); await press(10232); await sleep(900); const c4 = await ch();
  console.log('live    :', [c0, c1, c2, c3, c4].join(' > '), 'opens', await p.evaluate(() => __av.opens()));
  if (c1 !== c0 + 1 || c2 !== c0 || c3 !== c0 + 1 || c4 !== c0) bad('channel up/down and next/previous must change channel');
  if (await p.evaluate(() => __av.live() > 1)) bad('one stream at a time');
  await p.evaluate(() => { exitFullscreen(); stopVideo(); }); await sleep(300);
  // in the list: channel up/down move the selection
  await p.evaluate(() => focusZone('live-chans')); const l0 = await p.evaluate(() => document.activeElement.getAttribute('data-key')); await press(427); const l1 = await p.evaluate(() => document.activeElement.getAttribute('data-key'));
  if (l0 === l1) bad('channel up in the list must move the selection');

  // ---- episode in fullscreen: play/pause, forward, back, next and previous episode
  await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); switchTab('series', true); await wait(700); openDetail(data.series.items.find(i => /Dark/.test(i.name))); await wait(1000); playEpisode(ui.detail.seasonKeys[0], 1, 0); await wait(1200); __av.setPos(600000); await wait(1200); hideOverlay(); });
  await press(10252); const p1 = await p.evaluate(() => player.paused); await press(10252); const p2 = await p.evaluate(() => player.paused);
  await press(415); const p3 = await p.evaluate(() => player.paused);
  if (!p1 || p2 || !p3) bad('play/pause key must pause and continue: ' + [p1, p2, p3].join());
  await press(415); await sleep(200);
  await press(417); const ff = await p.evaluate(() => player.seekPending !== null && player.seekPending > player.pos ? Math.round((player.seekPending - player.pos) / 1000) : 0); await sleep(1800);
  await press(412); const rw = await p.evaluate(() => player.seekPending !== null && player.seekPending < player.pos ? Math.round((player.pos - player.seekPending) / 1000) : 0); await sleep(1800);
  console.log('seek    : forward', ff, 's, back', rw, 's');
  if (ff < 20 || rw < 20) bad('forward / rewind keys must move the position');
  const e0 = await p.evaluate(() => player.item.index); await press(10233); await sleep(1300); const e1 = await p.evaluate(() => player.item.index);
  await press(10232); await sleep(1300); const e2 = await p.evaluate(() => player.item.index); await press(10232); await sleep(1300); const e3 = await p.evaluate(() => player.item.index);
  await press(10232); await sleep(600); const e4 = await p.evaluate(() => ({ i: player.item.index, note: document.getElementById('toast').textContent }));
  console.log('episode :', [e0, e1, e2, e3, e4.i].join(' > '), '|', e4.note);
  if (e1 !== e0 + 1 || e2 !== e0 || e3 !== e0 - 1 || e4.i !== 0 || !/primeiro/.test(e4.note)) bad('next / previous keys must change episode and say so at the first one');
  if (await p.evaluate(() => __av.live() > 1)) bad('one stream at a time (episodes)');
  // ---- a key that is held, on a TV that marks its repeats and on one that does not: one pause, one episode, one stream
  for (const marked of [true, false]) {
    const h = await p.evaluate(async marked => { const wait = ms => new Promise(r => setTimeout(r, ms)), ev = (t, c, rep) => document.dispatchEvent(new KeyboardEvent(t, { keyCode: c, which: c, bubbles: true, cancelable: true, repeat: !!rep && marked })), out = {};
      const hold = async (c, n) => { for (let i = 0; i < n; i++) { ev('keydown', c, i > 0); await wait(i ? 90 : 450); } ev('keyup', c); await wait(120); };
      if (player.paused) { togglePause(); await wait(100); } hideOverlay();
      await hold(10252, 6); out.pausedOnce = player.paused; await hold(10252, 5); out.wentOn = !player.paused;
      const at = player.item.index, opens = __av.opens(); await hold(10233, 6); await wait(1300); out.next = player.item.index - at; out.opens = __av.opens() - opens; await hold(10232, 6); await wait(1300); out.back = player.item.index - at;
      const pos = player.pos; await hold(417, 6); out.scrubs = player.seekPending !== null && player.seekPending - pos > 60000; await wait(1800);
      return out; }, marked);
    console.log('held    :', marked ? 'marked  ' : 'unmarked', JSON.stringify(h));
    if (!h.pausedOnce || !h.wentOn || h.next !== 1 || h.opens !== 1 || h.back !== 0 || !h.scrubs) bad('a held key must count as one press (repeats ' + (marked ? 'marked' : 'not marked') + ')');
  }
  // the way back to the start of the channels: never from a held key, marked or not; from a separate press it does
  const wrapHeld = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), ev = t => document.dispatchEvent(new KeyboardEvent(t, { keyCode: 40, which: 40, bubbles: true, cancelable: true }));
    exitFullscreen(); stopVideo(); closeDetail(); switchTab('live', true); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); await wait(200); const box = $('live-chans'); winShow(box, box.__win.list.length - 1); focusEl(box.lastElementChild); await wait(300);
    const last = () => document.activeElement.getAttribute('data-key') === box.__win.list[box.__win.list.length - 1].key; const out = [last()];
    for (let i = 0; i < 14; i++) { ev('keydown'); await wait(90); } out.push(last()); ev('keyup'); await wait(500); ev('keydown'); ev('keyup'); await wait(500); out.push(last()); return out.join(); });
  console.log('wrap    :', wrapHeld); if (wrapHeld !== 'true,true,false') bad('a held key that the TV does not mark must not go back to the start: ' + wrapHeld);
  await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); switchTab('series', true); await wait(500); openDetail(data.series.items.find(i => /Dark/.test(i.name))); await wait(900); playEpisode(ui.detail.seasonKeys[0], 0, 0); await wait(900); });
  await p.evaluate(() => { exitFullscreen(); stopVideo(); closeDetail(); });
  // ---- removing a favourite asks first, everywhere; adding does not
  const fav = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); const out = {};
    const key = (c, type) => document.dispatchEvent(new KeyboardEvent(type || 'keydown', { keyCode: c, which: c, bubbles: true, cancelable: true }));
    const tap = async c => { key(c); await wait(60); key(c, 'keyup'); await wait(160); };
    const open = () => !document.getElementById('confirm').classList.contains('hidden');
    switchTab('live', true); await wait(500); const ch = getIndex(data.live.items).visible.find(c => !isFav(c));
    toggleFav(ch); out.addNoQuestion = isFav(ch) && !open();
    // hold OK on the channel: the question opens and the held key does not answer it
    const row = findRow(document.getElementById('live-chans'), ch.key) || document.querySelector('#live-chans [data-focusable]'); const target = liveByKey(row.getAttribute('data-key')); if (!isFav(target)) toggleFav(target);
    row.focus(); await wait(100); key(13); await wait(800); key(13); key(13); await wait(100); out.heldOpens = open() && isFav(target); key(13, 'keyup'); await wait(150);
    out.text = document.getElementById('confirm-text').textContent;
    const yes = document.getElementById('confirm-yes'), no = document.getElementById('confirm-no');
    out.defaultYes = yes.classList.contains('sel') && !no.classList.contains('sel'); out.noOnLeft = no.getBoundingClientRect().right <= yes.getBoundingClientRect().left;
    await tap(37); out.leftIsNo = no.classList.contains('sel'); await tap(13); out.noKeeps = !open() && isFav(target) && document.activeElement === row;
    key(13); await wait(800); key(13, 'keyup'); await wait(150); await tap(10009); out.backKeeps = !open() && isFav(target);
    key(13); await wait(800); key(13, 'keyup'); await wait(150); await tap(37); await tap(39); out.yesSel = yes.classList.contains('sel'); await tap(13); out.yesRemoves = !open() && !isFav(target);
    // title page button and fullscreen star
    switchTab('movies', true); await wait(600); const film = getIndex(data.movies.items).visible[4]; openDetail(film); await wait(700); if (!isFav(film)) toggleFav(film);
    document.getElementById('sh-fav').focus(); await tap(13); out.pageAsks = open() && isFav(film); await tap(37); await tap(13); out.pageNo = !open() && isFav(film);
    document.getElementById('sh-play').click(); await wait(1300); showOverlay('menu'); await wait(300); document.querySelector('#player-menu [data-action="fav"]').focus(); await tap(13);
    out.fullAsks = open() && isFav(film) && !player.paused; await tap(40); out.keysHeld = open() && ui.overlay === 'menu' && !!player.item; await tap(13); out.fullYes = !open() && !isFav(film) && !!player.item;
    exitFullscreen(); stopVideo(); closeDetail(); return out; });
  console.log('favourite:', JSON.stringify(fav));
  ['addNoQuestion', 'heldOpens', 'defaultYes', 'noOnLeft', 'leftIsNo', 'noKeeps', 'backKeeps', 'yesSel', 'yesRemoves', 'pageAsks', 'pageNo', 'fullAsks', 'keysHeld', 'fullYes'].forEach(k => { if (!fav[k]) bad('removing a favourite: ' + k); });
  if (!/^Remover ".+" dos favoritos\?$/.test(fav.text)) bad('question text: ' + fav.text);
  console.log('errs', errs, await p.evaluate(() => ui.lastError || ''));
  await b.close();
  if (errs.length) process.exit(1);
})();
