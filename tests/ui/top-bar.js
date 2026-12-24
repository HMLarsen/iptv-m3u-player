// The top bar: passing over it opens nothing, only OK does; Down goes back to the open section, Up comes in on its tab.
const { chromium } = require('playwright'); const fs = require('fs'); const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => { const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } }); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(__dirname + '/avmock.js', 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(3500);
  const key = async (k, n) => { for (let i = 0; i < (n || 1); i++) { await p.keyboard.press(k); await sleep(80); } };
  const at = () => p.evaluate(() => { const el = document.activeElement, zone = zoneOf(el); return ui.tab + ' | ' + (el.getAttribute('data-tab') || el.id || (zone && zoneName(zone)) || '?') + ' | ' + (player.item ? 'playing' : 'quiet'); });
  const expect = async (what, want) => { const got = await at(); console.log(what.padEnd(34) + ': ' + got); if (got !== want) console.log('LASTERROR ' + what + ': ' + got + ', not ' + want); };
  // a channel in the preview: looking along the bar must not stop it either
  await p.evaluate(() => { stopVideo(); switchTab('live', true); const c = ui.live.list[0]; ensureLiveRendered(c).focus(); playItem(c, { full: false, list: ui.live.list }); }); await sleep(700);
  await p.evaluate(() => focusZone('tabs')); await expect('in on the open section', 'live | live | playing');
  await key('ArrowRight', 2); await sleep(1200); await expect('resting on Series', 'live | series | playing');
  await key('ArrowDown'); await expect('Down: back to the open section', 'live | live-chans | playing');
  await p.evaluate(() => focusZone('tabs')); await expect('in again, on the open one', 'live | live | playing');
  await key('ArrowRight', 2); await key('Enter'); await sleep(900); await expect('OK opens it', 'series | rail-0 | quiet');
  await p.evaluate(() => focusZone('tabs')); await key('ArrowLeft'); await sleep(900); await expect('resting on Films', 'series | movies | quiet');
  await key('Enter'); await sleep(900); await expect('OK opens Films', 'movies | rail-0 | quiet');
  if (errs.length) console.log('LASTERROR', errs); await b.close(); })();
