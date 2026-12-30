const { chromium } = require('playwright');
const fs = require('fs');
const API = 'http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8';
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const api = []; p.on('request', r => { const m = r.url().match(/action=(\w+)/); if (/player_api/.test(r.url())) api.push(m ? m[1] : 'auth'); });
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent(API)); await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(300);
  await p.evaluate(() => { stopVideo(); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }); await sleep(200);
  await p.keyboard.press('Enter'); await sleep(400); await p.keyboard.press('Enter'); await sleep(400);
  const o0 = await p.evaluate(() => __av.opens());
  for (let i = 0; i < 10; i++) { await p.keyboard.press('ArrowDown'); await sleep(90); }
  console.log('during zaps:', await p.evaluate(() => 'av=' + __av.state + ' status=' + document.getElementById('full-status-text').textContent));
  await sleep(900);
  console.log('10 fast zaps -> new opens:', (await p.evaluate(() => __av.opens())) - o0, '| playing', await p.evaluate(() => player.item.name + ' ' + __av.state + ' started=' + player.started));
  await p.keyboard.press('ArrowDown'); await sleep(100); await p.keyboard.press('Escape'); await sleep(900);
  console.log('zap then back:', await p.evaluate(() => 'full=' + player.full + ' item=' + (player.item && player.item.name) + ' av=' + __av.state + ' focus=' + document.activeElement.textContent.trim().slice(0, 20) + ' playingClass=' + document.getElementById('preview').classList.contains('playing')));
  console.log('max simultaneous:', await p.evaluate(() => { let cur = 0, max = 0; __av.log.forEach(l => { if (l.name === 'open') { cur++; max = Math.max(max, cur); } if (l.name === 'close' && cur > 0) cur--; }); return max; }));
  // catalogue revalidation
  await p.evaluate(() => switchTab('movies', true)); await sleep(1500); await p.evaluate(() => switchTab('live', true)); await sleep(6000);
  api.length = 0;
  await p.evaluate(() => { REFRESH_EVERY = 1000; ui.lastRefresh = 0; refreshCatalog(); refreshCatalog(); }); await sleep(2500);
  console.log('refresh calls:', api.join(','), '| lastRefresh recent', await p.evaluate(() => Date.now() - ui.lastRefresh < 5000), 'refreshing', await p.evaluate(() => ui.refreshing));
  // retry spacing
  console.log('retry delays:', await p.evaluate(() => { const out = []; ui.retryCount = 0; const it = data.live.items[0]; for (let i = 0; i < 5; i++) { ui.liveFailed = it.key; ui.focusedLive = it; scheduleAutoRetry(it, []); out.push(Math.round((ui.retryAt - Date.now()) / 1000)); } clearTimeout(timers.autoRetry); clearInterval(timers.retryTick); ui.retryKey = ''; return out.join(','); }));
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors)));
  await browser.close();
  if (errs.length) process.exit(1);
})();
