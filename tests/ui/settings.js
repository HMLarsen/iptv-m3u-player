const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(300);
  const key = async (k, n = 1, d = 90) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  const f = () => p.evaluate(() => { const z = zoneOf(document.activeElement); return (z ? zoneName(z) : '-') + ' | ' + document.activeElement.textContent.trim().replace(/\s+/g, ' ').slice(0, 40); });
  // channel row: quality badge and live dot only
  await p.evaluate(() => { stopVideo(); auditLog = []; ui.live.cat = CAT_ALL; ui.live.query = 'telecine action'; renderLiveList(false); focusZone('live-chans'); }); await sleep(300);
  await key('Enter'); await sleep(3600);
  console.log('row          :', await p.evaluate(() => document.activeElement.innerText.replace(/\n/g, ' ') + ' | dot=' + !!document.activeElement.querySelector('.live-dot') + ' real=' + !!document.querySelector('#live-chans .real')));
  // error history
  await p.evaluate(() => { __av.failNext = 3; __av.drop('PLAYER_ERROR_CONNECTION_FAILED'); }); await sleep(1500);
  console.log('audit        :', await p.evaluate(() => auditLog.map(e => e.k + ': ' + e.m).join(' || ')));
  await p.evaluate(() => { stopVideo(); __av.failNext = 0; switchTab('settings', true); renderSettings(); document.getElementById('set-audit').focus(); }); await sleep(200);
  console.log('row          :', await f()); await key('Enter'); await sleep(200);
  console.log('audit screen :', await p.evaluate(() => document.getElementById('diag-title').textContent + ' => ' + document.getElementById('diag-body').textContent.split('\n').slice(0, 3).join(' / ')), '| has secret', await p.evaluate(() => /segredo|teste/.test(JSON.stringify(auditLog))));
  await p.screenshot({ path: __dirname + '/out/settings-26-audit.jpg', type: 'jpeg', quality: 70 });
  await key('Escape'); console.log('closed       :', await f());
  // change the access code
  await p.evaluate(() => { localStorage.removeItem('mugarIptv.pin'); document.getElementById('set-pin-change').focus(); }); await key('Enter'); await sleep(200);
  const type = async d => { for (const ch of d) { await p.keyboard.press(ch); await sleep(60); } await sleep(450); };
  console.log('step1        :', await p.evaluate(() => document.getElementById('pin-msg').textContent)); await type('0000'); console.log('wrong        :', await p.evaluate(() => document.getElementById('pin-msg').textContent));
  await type('1235'); console.log('step2        :', await p.evaluate(() => document.getElementById('pin-msg').textContent)); await type('4321'); console.log('step3        :', await p.evaluate(() => document.getElementById('pin-msg').textContent));
  await type('4322'); console.log('mismatch     :', await p.evaluate(() => document.getElementById('pin-msg').textContent)); await type('4321'); await type('4321');
  console.log('changed      :', await p.evaluate(() => localStorage.getItem('mugarIptv.pin') + ' | pin closed ' + document.getElementById('pin').classList.contains('hidden')), await f());
  await p.evaluate(() => document.getElementById('set-pin').focus()); await key('Enter'); await type('1235'); console.log('old code     :', await p.evaluate(() => ui.adultUnlocked + ' ' + document.getElementById('pin-msg').textContent)); await type('4321'); console.log('new code     :', await p.evaluate(() => ui.adultUnlocked));
  // screen saver
  await p.evaluate(() => { ui.lastKey = Date.now() - 11 * 60 * 1000; tick(); }); await sleep(200);
  console.log('saver        :', await p.evaluate(() => !document.getElementById('saver').classList.contains('hidden') + ' ' + document.getElementById('saver-time').textContent)); const before = await f();
  await p.screenshot({ path: __dirname + '/out/settings-26-saver.jpg', type: 'jpeg', quality: 60 });
  await key('ArrowDown'); console.log('key wakes    :', await p.evaluate(() => document.getElementById('saver').classList.contains('hidden')), 'focus unchanged:', before === await f());
  await p.evaluate(() => { switchTab('live', true); ui.live.query = ''; renderLiveList(false); focusZone('live-chans'); }); await key('Enter'); await sleep(500); await p.evaluate(() => { ui.lastKey = Date.now() - 11 * 60 * 1000; tick(); }); console.log('not while playing:', await p.evaluate(() => document.getElementById('saver').classList.contains('hidden')));
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors) + (ui.lastError || '')));
  await b.close();
  if (errs.length) process.exit(1);
})();
