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
  const key = async (k, n = 1, d = 70) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  const f = () => p.evaluate(() => { const z = zoneOf(document.activeElement); return (z ? zoneName(z) : '-') + ' | ' + document.activeElement.textContent.trim().replace(/\s+/g, ' ').slice(0, 30); });
  const fs_ = () => p.evaluate(() => { const b = document.getElementById('full-status'); return (b.classList.contains('hidden') ? 'hidden' : (b.classList.contains('failed') ? 'X' : 'spin')) + ' "' + document.getElementById('full-status-text').textContent + '" full=' + player.full + ' failed=' + !!player.failed; });
  await p.evaluate(() => { OPEN_TIMEOUT = 1500; stopVideo(); });
  // --- subtitled is a per-channel choice
  const info = await p.evaluate(() => { const a = data.live.items.find(i => i.name === 'Telecine Action'), b = data.live.items.find(i => i.name === 'Telecine Premium'); window.A = a; window.B = b; toggleLiveAudio(a); return 'A=' + variantLabel(a) + ' B=' + variantLabel(b) + ' global=' + settings.liveAudio; });
  console.log('leg per channel:', info);
  // --- failover stays on subtitled variants
  console.log('leg fail:', await p.evaluate(async () => { __av.failNext = 99; ui.focusedLive = A; playItem(A, { full: false }); await new Promise(r => setTimeout(r, 2500)); __av.failNext = 0; const urls = __av.log.filter(l => l.name === 'open').slice(-8).map(l => l.args[0].split('/').pop()); return 'sel=' + variantLabel(A) + ' failedKey=' + (ui.liveFailed === A.key) + ' tried=' + urls.join(','); }));
  console.log('leg ids:', await p.evaluate(() => A.variants.map(v => v.item.id + ':' + (v.audio || 'dub') + ':' + v.label).join(' ')));
  await p.evaluate(() => toggleLiveAudio(A));
  // --- open timeout (1.5 s here): AVPlay that never finishes preparing
  await p.evaluate(() => { window.__realPrep = webapis.avplay.prepareAsync; let n = 0; webapis.avplay.prepareAsync = function (ok, fail) { n++; if (n <= 1) return; return __realPrep.apply(this, arguments); }; });
  await p.evaluate(() => { ui.focusedLive = A; playItem(A, { full: false }); });
  await sleep(700); console.log('hang 0.7s :', await p.evaluate(() => variantLabel(A) + ' started=' + player.started));
  await sleep(1400); console.log('after t/o :', await p.evaluate(() => variantLabel(A) + ' started=' + player.started + ' av=' + __av.state));
  await p.evaluate(() => { webapis.avplay.prepareAsync = __realPrep; stopVideo(); });
  // --- fullscreen: opening and failure
  await p.evaluate(() => { ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }); await sleep(100);
  await p.evaluate(() => { const real = webapis.avplay.prepareAsync; webapis.avplay.prepareAsync = function (ok, fail) { const self = this, a = arguments; setTimeout(() => real.apply(self, a), 700); }; window.__slow = real; });
  await p.keyboard.press('Enter'); await sleep(150); await p.keyboard.press('Enter'); await sleep(150);
  console.log('full while opening:', await fs_()); await p.screenshot({ path: __dirname + '/out/failures-and-fullscreen-110-fullopen.jpg', type: 'jpeg', quality: 70 });
  await sleep(1200); console.log('full playing:', await fs_());
  await p.evaluate(() => { webapis.avplay.prepareAsync = __slow; __av.failNext = 99; }); await key('ArrowDown'); await sleep(1500);
  console.log('zap to dead:', await fs_()); await p.screenshot({ path: __dirname + '/out/failures-and-fullscreen-111-fullfail.jpg', type: 'jpeg', quality: 70 });
  await p.evaluate(() => { __av.failNext = 0; }); await key('Enter'); await sleep(600); console.log('OK retry:', await fs_(), await p.evaluate(() => __av.state));
  await p.evaluate(() => { __av.failNext = 99; }); await key('ArrowDown'); await sleep(1500); await key('Escape'); await sleep(300);
  console.log('back from X:', await fs_(), '|', await f(), '| cover', await p.evaluate(() => document.getElementById('preview-cover').className + ' item=' + !!player.item));
  await p.evaluate(() => { __av.failNext = 0; });
  // --- categories: "continue watching" right below home
  await p.evaluate(() => switchTab('movies', true)); await sleep(1200);
  await p.evaluate(() => { const it = data.movies.items[3]; resume.movie[it.key] = { pos: 60000, dur: 600000, t: Date.now() }; renderCats('vod'); });
  console.log('cats:', await p.evaluate(() => [...document.querySelectorAll('#vod-cats .c-name, #vod-cats button')].slice(0, 5).map(e => e.textContent.replace(/\s+/g, ' ').trim()).join(' | ')));
  // --- search
  await p.evaluate(() => document.getElementById('vod-search').focus()); await key('Enter'); await sleep(300);
  console.log('search open:', await p.evaluate(() => !document.getElementById('vsearch').classList.contains('hidden')), await f(), '| info:', await p.evaluate(() => document.getElementById('vsearch-info').textContent + ' n=' + document.getElementById('sres').children.length), '| typing?', await p.evaluate(() => isTyping()));
  await key('ArrowRight', 3); await key('Enter'); console.log('typed via pad:', await p.evaluate(() => ui.search.query), await f());
  await key('ArrowUp'); console.log('up:', await f()); await key('ArrowRight'); await key('Enter'); console.log('after del:', JSON.stringify(await p.evaluate(() => ui.search.query)));
  await key('ArrowDown'); for (const ch of 'duna') await p.keyboard.press(ch); await sleep(400);
  console.log('query:', await p.evaluate(() => ui.search.query + ' | ' + document.getElementById('vsearch-info').textContent + ' | ' + [...document.querySelectorAll('#sres .title')].slice(0, 4).map(e => e.textContent).join(', ')));
  await p.screenshot({ path: __dirname + '/out/failures-and-fullscreen-112-search.jpg', type: 'jpeg', quality: 70 });
  await key('ArrowRight', 7); console.log('to results:', await f()); await key('ArrowLeft'); console.log('left back to keys:', await f());
  await key('ArrowRight', 6); await key('Enter'); await sleep(600); console.log('detail:', await p.evaluate(() => !!ui.detail && ui.detail.item.name));
  await key('Escape'); await sleep(300); console.log('back to result:', await f(), 'search still', await p.evaluate(() => !!ui.search));
  await key('Escape'); console.log('back1:', await f()); await key('Escape'); await sleep(200); console.log('back2:', await f(), 'search', await p.evaluate(() => !!ui.search));
  await p.evaluate(() => { openSearch(); searchKey('z'); searchKey('q'); searchKey('x'); }); await sleep(300); console.log('no results:', await p.evaluate(() => document.getElementById('vsearch-info').textContent)); await key('ArrowRight', 6); console.log('right w/o results:', await f());
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors)));
  await browser.close();
  if (errs.length) process.exit(1);
})();
