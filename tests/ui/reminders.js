const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await sleep(2000);
  const key = async (k, n = 1, d = 90) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  const f = () => p.evaluate(() => { const z = zoneOf(document.activeElement); return (z ? zoneName(z) : '-') + ' | ' + document.activeElement.textContent.trim().replace(/\s+/g, ' ').slice(0, 40); });
  await p.evaluate(() => { stopVideo(); reminders = []; saveReminders(); ui.live.cat = CAT_ALL; ui.live.query = 'telecine action'; renderLiveList(false); focusZone('live-chans'); }); await sleep(700);
  await key('ArrowRight'); console.log('right        :', await f()); await key('ArrowDown'); console.log('down (next)  :', await f());
  await key('Enter'); await sleep(200); console.log('reminder set :', await p.evaluate(() => JSON.stringify(reminders.map(r => r.name + '|' + r.title + '|' + new Date(r.start).toTimeString().slice(0, 5)))), '| on:', await p.evaluate(() => document.activeElement.classList.contains('on') + ' label=' + getComputedStyle(document.activeElement.querySelector('.rem-act'), '::after').content + ' shown=' + (getComputedStyle(document.activeElement.querySelector('.rem-act')).display !== 'none')), '| toast:', await p.evaluate(() => document.getElementById('toast').textContent));
  await p.screenshot({ path: __dirname + '/out/reminders-23-next.jpg', type: 'jpeg', quality: 70 });
  await key('ArrowDown'); await key('Enter'); await key('Enter'); await sleep(100); console.log('2nd on/off   :', await p.evaluate(() => reminders.length));
  await key('ArrowUp', 2); console.log('up to quals  :', await f()); await key('ArrowUp'); console.log('up to preview:', await f()); await key('Escape'); console.log('back         :', await f());
  // channel without quality chips: preview box <-> up-next list
  await p.evaluate(() => { ui.live.query = 'sbt'; renderLiveList(false); focusZone('live-chans'); }); await sleep(600); await key('ArrowRight'); console.log('single right :', await f()); await key('ArrowDown'); console.log('single down  :', await f()); await key('ArrowUp'); console.log('single up    :', await f());
  // fire: move the reminder to "now" while on the Movies tab
  await p.evaluate(() => { switchTab('movies', true); }); await sleep(1300);
  await p.evaluate(() => { reminders[0].start = Date.now() + 20000; saveReminders(); tick(); }); await sleep(500);
  console.log('banner       :', await p.evaluate(() => !document.getElementById('reminder').classList.contains('hidden') + ' | ' + document.getElementById('rem-list').innerText.replace(/\n/g, ' | ') + ' || ' + document.getElementById('rem-keys').textContent));
  await p.screenshot({ path: __dirname + '/out/reminders-23-banner.jpg', type: 'jpeg', quality: 70 });
  await key('ArrowDown'); console.log('arrows pass  :', await f(), '| still shown', await p.evaluate(() => !!ui.reminder)); await sleep(26000); console.log('stays        :', await p.evaluate(() => !!ui.reminder && !document.getElementById('reminder').classList.contains('hidden')));
  await key('Enter'); await sleep(900); console.log('accepted     :', await p.evaluate(() => 'tab=' + ui.tab + ' full=' + player.full + ' playing=' + (player.item && player.item.name) + ' av=' + __av.state + ' cat=' + ui.live.cat + ' reminders=' + reminders.length + ' detail=' + !!ui.detail));
  // dismiss in fullscreen without changing channel
  await p.evaluate(() => { const it = data.live.items.find(i => /SBT/.test(i.name)); reminders.push({ k: it.key, name: it.name, title: 'Programa X', start: Date.now() + 20000 }); saveReminders(); tick(); }); await sleep(500);
  await key('Escape'); await sleep(300); console.log('dismissed    :', await p.evaluate(() => 'shown=' + !!ui.reminder + ' full=' + player.full + ' playing=' + (player.item && player.item.name)));
  // several at once: both are listed, ▲▼ picks one, OK opens it and clears them all; a late one joins the open list
  await p.evaluate(() => { const a = data.live.items.find(i => /SBT/.test(i.name)), b = data.live.items.find(i => /AXN/.test(i.name)), c = data.live.items.find(i => /HBO/.test(i.name) && !i.adult); window.__b = b.name;
    reminders.push({ k: a.key, name: a.name, title: 'Programa A', start: Date.now() + 100000 }, { k: b.key, name: b.name, title: 'Programa B', start: Date.now() + 110000 }, { k: c.key, name: c.name, title: 'Programa C', start: Date.now() + 500000 }); saveReminders(); tick(); }); await sleep(400);
  console.log('two due      :', await p.evaluate(() => ui.reminder.length + ' sel=' + ui.remSel + ' | ' + document.getElementById('rem-list').innerText.replace(/\n/g, ' | ') + ' || ' + document.getElementById('rem-keys').textContent + ' | waiting=' + reminders.length));
  await p.evaluate(() => { reminders[0].start = Date.now() + 90000; saveReminders(); tick(); }); await sleep(300);
  await key('ArrowDown'); console.log('third joins  :', await p.evaluate(() => ui.reminder.length + ' sel=' + ui.remSel + ' selected=' + document.querySelector('.rem-item.sel h3').textContent));
  await p.screenshot({ path: __dirname + '/out/reminders-23-many.jpg', type: 'jpeg', quality: 70 });
  await key('Enter'); await sleep(900); console.log('picked       :', await p.evaluate(() => 'playing=' + (player.item && player.item.name) + ' expected=' + __b + ' shown=' + !!ui.reminder + ' waiting=' + reminders.length));
  // guide panel in fullscreen
  await key('Enter'); await sleep(300); await p.evaluate(() => menuAction('guide')); await sleep(1500); console.log('guide panel  :', await f()); await key('Enter'); await sleep(200); console.log('panel remind :', await p.evaluate(() => reminders.length + ' on=' + document.activeElement.classList.contains('on') + ' label=' + getComputedStyle(document.activeElement.querySelector('.rem-act'), '::after').content));
  await p.evaluate(() => { renderSettings(); }); console.log('settings row :', await p.evaluate(() => document.getElementById('set-remind-value').textContent));
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors) + (ui.lastError || '')));
  await b.close();
  if (errs.length) process.exit(1);
})();
