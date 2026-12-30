const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(300);
  const key = async (k, n = 1, d = 90) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  const cur = () => p.evaluate(() => (player.item ? player.item.name : '-') + ' [' + __av.state + '] prev=' + ((liveByKey((ui.prevLive || {}).key) || {}).name || '-'));
  await p.evaluate(() => { stopVideo(); ui.prevLive = null; ui.goodLive = null; ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); });
  await key('Enter'); await sleep(400); await key('Enter'); await sleep(500); console.log('A        :', await cur());
  await key('ArrowLeft'); await sleep(300); console.log('◀ no prev:', await cur(), '| toast:', await p.evaluate(() => document.getElementById('toast').textContent));
  await key('ArrowDown', 4, 80); await sleep(900); console.log('zap x4   :', await cur());
  await key('ArrowLeft'); await sleep(600); console.log('◀        :', await cur());
  await key('ArrowLeft'); await sleep(600); console.log('◀ again  :', await cur());
  await key('ArrowRight'); await sleep(400);
  console.log('▶ panel  :', await p.evaluate(() => document.getElementById('panel-title').textContent + ' | items ' + document.querySelectorAll('#panel-body .chan-pick').length + ' | focus ' + document.activeElement.textContent.slice(0, 30) + ' | active=' + document.activeElement.classList.contains('active')));
  await p.screenshot({ path: __dirname + '/out/fullscreen-22-chanpanel.jpg', type: 'jpeg', quality: 70 });
  await key('ArrowDown', 2); const want = await p.evaluate(() => document.activeElement.querySelector('.n').textContent); await key('Enter'); await sleep(700);
  console.log('pick     :', want, '->', await cur(), '| panel closed', await p.evaluate(() => document.getElementById('player-panel').classList.contains('hidden')));
  await key('ArrowRight'); await sleep(300); await key('Escape'); await sleep(200); console.log('panel esc:', await p.evaluate(() => 'full=' + player.full + ' panelHidden=' + document.getElementById('player-panel').classList.contains('hidden')));
  // a channel that never opened is not a "previous channel": ◀ returns to the last one that played, in the same quality
  const good = await p.evaluate(() => player.item.name + ' ' + (player.item.variants ? variantLabel(player.item) : ''));
  await p.evaluate(() => { hideOverlay(); __av.failNext = 9999; }); await sleep(200); await key('ArrowDown'); await sleep(4000);
  const failed = await p.evaluate(() => player.item.name + ' started=' + player.started);
  await p.evaluate(() => { __av.failNext = 0; }); await key('ArrowLeft'); await sleep(800);
  const back = await p.evaluate(() => player.item.name + ' ' + (player.item.variants ? variantLabel(player.item) : ''));
  console.log('◀ after a channel that failed (' + failed + '):', back, '| expected', good);
  if (back !== good) { console.log('LASTERROR previous channel went to a channel that never played'); }
  await key('ArrowDown'); await sleep(900); const other = await p.evaluate(() => player.item.name);
  await key('ArrowLeft'); await sleep(800); console.log('◀ from', other, '->', await cur());
  // give up after the limit
  await p.evaluate(() => { RETRY_DELAY = 300; RETRY_SLOW = 300; RETRY_GIVE_UP = 1500; __av.failNext = 9999; __av.drop(); }); await sleep(800);
  console.log('dropped  :', await p.evaluate(() => document.getElementById('full-status-text').textContent + ' / ' + document.getElementById('full-status-hint').textContent));
  await sleep(3500); const o1 = await p.evaluate(() => __av.opens()); await sleep(1500);
  console.log('gave up  :', await p.evaluate(() => document.getElementById('full-status-text').textContent + ' / ' + document.getElementById('full-status-hint').textContent), '| still opening?', (await p.evaluate(() => __av.opens())) - o1);
  await p.evaluate(() => { __av.failNext = 0; }); await key('Enter'); await sleep(700); console.log('OK retry :', await cur());
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors) + (ui.lastError || '')));
  // live row: no play/pause button, format is an icon beside the star, the quality panel is narrow and inside the screen
  const liveRow = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms));
    switchTab('live', true); const list = getIndex(data.live.items).visible; const ch = list.find(c => c.variants) || list[0]; playItem(ch, { full: true, list }); await wait(1200); showOverlay('menu'); await wait(300);
    const acts = [...document.getElementById('player-menu').children].map(x => x.getAttribute('data-action') || 'info');
    const before = settings.aspect; menuAction('aspect'); await wait(250); const note = document.getElementById('toast').textContent; settings.aspect = before; saveSettings(); applyAspect();
    let panel = null; showOverlay('menu'); await wait(150);
    if (ch.variants) { menuAction('quality'); await wait(300); const r = document.getElementById('player-panel').getBoundingClientRect(); panel = { w: Math.round(r.width / uiScale()), right: Math.round(innerWidth - r.right), title: document.getElementById('panel-title').textContent, items: document.querySelectorAll('#panel-body [data-focusable]').length }; closePanel(); }
    const q = document.querySelector('#player-menu [data-action="quality"]'); const fit = q ? (() => { const r = document.createRange(); r.selectNodeContents(q); return Math.round((q.getBoundingClientRect().width - r.getBoundingClientRect().width) / uiScale()); })() : 0;
    const res = { acts, note, infos: document.querySelectorAll('#player-menu .pinfo').length, fit, pauseShown: document.getElementById('ppause').getBoundingClientRect().width > 0, panel }; hideOverlay(); exitFullscreen(); stopVideo(); return res; });
  console.log('live row :', JSON.stringify(liveRow));
  if (liveRow.infos || liveRow.fit > 50) console.log('LASTERROR live row: no audio text, quality button as wide as its text: ' + JSON.stringify(liveRow));
  if (liveRow.pauseShown || liveRow.acts.slice(-3).join() !== 'aspect,fav,signal' || !/^Formato: /.test(liveRow.note)) console.log('LASTERROR live row: no pause button; format, star and signal icons at the right');
  if (liveRow.panel && (liveRow.panel.w > 360 || liveRow.panel.right !== 40 || liveRow.panel.title !== 'Qualidade' || liveRow.panel.items < 2)) console.log('LASTERROR quality panel must be narrow, at the right margin');
  // the picture in the preview: 2021 TVs draw nothing in a small window with the letterbox method, so there it is filled;
  // the whole screen always uses the chosen format, however it was reached
  const shape = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms));
    const last = name => (__av.log.filter(l => l.name === name).pop() || { args: [] }).args;
    const now = () => last('setDisplayMethod')[0].replace('PLAYER_DISPLAY_MODE_', '') + ' ' + (last('setDisplayRect')[2] === 1920 ? 'whole' : 'small');
    const list = getIndex(data.live.items).visible, out = [];
    playItem(list[0], { full: false, list }); await wait(700); out.push(now());
    enterFullscreen(); await wait(200); out.push(now());
    exitFullscreen(); await wait(200); out.push(now());
    playItem(list[1], { full: true, list }); await wait(700); out.push(now());
    exitFullscreen(); await wait(200); out.push(now()); layoutLive(); out.push(now()); stopVideo();
    return { old: document.documentElement.classList.contains('old-engine'), out: out.join(', ') }; });
  const small = shape.old ? 'FULL_SCREEN small' : 'LETTER_BOX small', whole = 'LETTER_BOX whole';
  console.log('shape    :', JSON.stringify(shape));
  if (shape.out !== [small, whole, small, whole, small, small].join(', ')) console.log('LASTERROR the display method does not go with the size of the picture');
  await b.close();
  if (errs.length) process.exit(1);
})();
