const { chromium } = require('playwright');
const fs = require('fs');
const API = 'http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8';
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent(API)); await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(300);
  const s = () => p.evaluate(() => { const b = document.getElementById('full-status'); return 'av=' + __av.state + ' full=' + player.full + ' failed=' + !!player.failed + ' sel=' + (ui.focusedLive && ui.focusedLive.variants ? variantLabel(ui.focusedLive) : '-') + ' | fs:' + (b.classList.contains('hidden') ? 'hidden' : document.getElementById('full-status-text').textContent + ' / ' + document.getElementById('full-status-hint').textContent) + ' | prev:' + document.getElementById('preview-cover').className + ' ' + document.getElementById('preview-hint').textContent; });
  const opened = () => p.evaluate(() => __av.log.filter(l => l.name === 'open').map(l => l.args[0].split('/').pop()).slice(-9).join(','));
  await p.evaluate(() => { RETRY_DELAY = 2000; STALL_TIMEOUT = 1500; stopVideo(); ui.live.cat = CAT_ALL; ui.live.query = 'telecine action'; renderLiveList(false); focusZone('live-chans'); }); await sleep(200);
  // 1) playing in the preview, drops, nothing opens; after RETRY_DELAY it restarts from 4K
  await p.keyboard.press('Enter'); await sleep(500); console.log('playing     :', await s());
  await p.evaluate(() => { __av.failNext = 999; __av.drop(); }); await sleep(900); console.log('dropped     :', await s()); console.log('  tried     :', await opened());
  await sleep(700); console.log('countdown   :', await s());
  await sleep(2300); console.log('cycle 2 fail:', await s());
  await p.evaluate(() => { __av.failNext = 0; }); await sleep(2600); console.log('recovered   :', await s()); console.log('  last opens:', await opened());
  // 2) in fullscreen: drops, X with countdown, comes back by itself in fullscreen
  await p.keyboard.press('Enter'); await sleep(400);
  await p.evaluate(() => { __av.failNext = 999; __av.drop(); }); await sleep(900); console.log('full dropped:', await s());
  await p.screenshot({ path: __dirname + '/out/reconnect-140-retry.jpg', type: 'jpeg', quality: 70 });
  await p.evaluate(() => { __av.failNext = 0; }); await sleep(2500); console.log('full back   :', await s());
  // 3) stuck buffering -> counts as a drop and reopens
  const before = await p.evaluate(() => __av.opens());
  await p.evaluate(() => __av.stall()); await sleep(2200); console.log('after stall :', await s(), 'new opens', (await p.evaluate(() => __av.opens())) - before);
  // 4) the user changes channel while waiting: retry is cancelled
  await p.evaluate(() => { __av.failNext = 999; __av.drop(); }); await sleep(900);
  await p.evaluate(() => { __av.failNext = 0; }); await p.keyboard.press('ArrowDown'); await sleep(600); const name = await p.evaluate(() => player.item.name); await sleep(2600); console.log('zap cancels :', name, '->', await p.evaluate(() => player.item.name + ' retryKey=' + JSON.stringify(ui.retryKey)));
  // 5) a channel that NEVER opened does not loop
  await p.keyboard.press('Escape'); await sleep(300); await p.evaluate(() => { stopVideo(); __av.failNext = 999; ui.live.query = 'sbt'; renderLiveList(false); focusZone('live-chans'); }); await p.keyboard.press('Enter'); await sleep(800); const n1 = await p.evaluate(() => __av.opens()); await sleep(2800); console.log('never played: extra opens', (await p.evaluate(() => __av.opens())) - n1, await s());
  // 5b) another app comes on screen (Home): the stream closes and nothing opens until the app is back, playing or waiting to retry
  const screen = async on => { await p.evaluate(v => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => !v }); document.dispatchEvent(new Event('visibilitychange')); }, on); };
  const st = () => p.evaluate(() => ({ av: __av.state, opens: __av.opens(), full: player.full, name: player.item ? player.item.name : '' }));
  const away = {};
  for (const mode of ['preview', 'full', 'preview dropped', 'full dropped', 'zapping']) {
    await p.evaluate(m => { stopVideo(); document.body.classList.remove('fullscreen'); hideOverlay(); __av.failNext = 0; ui.live.query = ''; ui.live.cat = CAT_ALL; renderLiveList(false); focusZone('live-chans');
      const c = ui.live.list.find(x => x.name === 'Telecine Action'); ensureLiveRendered(c).focus(); playItem(c, { full: !/preview/.test(m), list: ui.live.list }); if (!/preview/.test(m)) enterFullscreen(); }, mode); await sleep(500);
    if (/dropped/.test(mode)) { await p.evaluate(() => { __av.failNext = 999; __av.drop(); }); await sleep(900); await p.evaluate(() => { __av.failNext = 0; }); }
    if (mode === 'zapping') await p.evaluate(() => zap(1));
    const name = await p.evaluate(() => (player.item || ui.focusedLive).name);
    await screen(false); await sleep(100); const out = await st(); await sleep(3000); const later = await st();
    await screen(true); await sleep(700); const back = await st();
    away[mode] = out.av + ' +' + (later.opens - out.opens) + ' ' + back.av + ' +' + (back.opens - later.opens) + ' ' + (back.name === name) + ' full=' + back.full;
    if (out.av !== 'NONE' || later.av !== 'NONE' || later.opens !== out.opens) console.log('LASTERROR a stream is open while another app is on screen (' + mode + '): ' + JSON.stringify([out, later]));
    if (back.av !== 'PLAYING' || back.opens !== later.opens + 1 || back.name !== name || back.full !== !/preview/.test(mode)) console.log('LASTERROR coming back does not reopen the channel once (' + mode + '): ' + JSON.stringify([name, back]));
  }
  console.log('away        :', JSON.stringify(away));
  // 6) two players are never open at the same time
  console.log('max simultaneous opens:', await p.evaluate(() => { let cur = 0, max = 0; __av.log.forEach(l => { if (l.name === 'open') { cur++; max = Math.max(max, cur); } if (l.name === 'close' && cur > 0) cur--; }); return max; }));
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors)));
  await browser.close();
  if (errs.length) process.exit(1);
})();
