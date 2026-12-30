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
  await p.evaluate(() => { stopVideo(); reminders = []; saveReminders(); ui.live.cat = CAT_ALL; ui.live.query = 'telecine action'; renderLiveList(false); focusZone('live-chans'); }); await sleep(700);
  await key('ArrowRight'); console.log('right        :', await f()); await key('ArrowDown'); console.log('down (next)  :', await f());
  await key('Enter'); await sleep(200); console.log('reminder set :', await p.evaluate(() => JSON.stringify(reminders.map(r => r.name + '|' + r.title + '|' + new Date(r.start).toTimeString().slice(0, 5)))), '| on:', await p.evaluate(() => document.activeElement.classList.contains('on') + ' label=' + getComputedStyle(document.activeElement.querySelector('.rem-act'), '::after').content + ' shown=' + (getComputedStyle(document.activeElement.querySelector('.rem-act')).display !== 'none')), '| toast:', await p.evaluate(() => document.getElementById('toast').textContent));
  await p.screenshot({ path: __dirname + '/out/reminders-23-next.jpg', type: 'jpeg', quality: 70 });
  await key('ArrowDown'); await key('Enter'); await key('Enter'); await sleep(100); console.log('2nd on/off   :', await p.evaluate(() => reminders.length));
  await key('ArrowUp', 2); console.log('up to quals  :', await f()); await key('ArrowUp'); console.log('up to preview:', await f()); await key('Escape'); console.log('back         :', await f());
  // channel without quality chips: preview box <-> up-next list
  await p.evaluate(() => { ui.live.query = 'sbt'; renderLiveList(false); focusZone('live-chans'); }); await sleep(600); await key('ArrowRight'); console.log('single right :', await f()); await key('ArrowDown'); console.log('single down  :', await f()); await key('ArrowUp'); console.log('single up    :', await f());
  await p.evaluate(() => { window.__sounds = []; const Real = window.AudioContext; window.AudioContext = function () { const c = new Real(); window.__sounds.push(c); return c; }; });
  // fire: move the reminder to "now" while on the Movies tab
  await p.evaluate(() => { switchTab('movies', true); }); await sleep(1300);
  await p.evaluate(() => { reminders[0].start = Date.now() + 20000; saveReminders(); tick(); }); await sleep(500);
  console.log('banner       :', await p.evaluate(() => !document.getElementById('reminder').classList.contains('hidden') + ' | ' + document.getElementById('reminder').innerText.replace(/\n+/g, ' | ') + ' || ' + [...document.querySelectorAll('.rem-btns span')].map(x => x.textContent + (x.classList.contains('sel') ? '*' : '')).join(' ')));
  await p.screenshot({ path: __dirname + '/out/reminders-23-banner.jpg', type: 'jpeg', quality: 70 });
  // two buttons: "Cancelar" on the left, "Assistir" on the right and selected at first; Left/Right choose without moving the selection of the screen under the notice
  const bad = []; const btn = () => p.evaluate(() => [...document.querySelectorAll('.rem-btns span')].map(x => x.textContent + (x.classList.contains('sel') ? '*' : '')).join('|'));
  const under = await f(), b0 = await btn(); await key('ArrowLeft'); const b1 = await btn(), u1 = await f(); await key('ArrowLeft'); const b2 = await btn(); await key('ArrowRight'); const b3 = await btn(), u3 = await f();
  console.log('buttons      :', b0, '>', b1, '>', b2, '>', b3, '| under:', under === u1 && under === u3);
  if (b0 !== 'Cancelar|Assistir*' || b1 !== 'Cancelar*|Assistir' || b2 !== b1 || b3 !== b0 || under !== u1 || under !== u3) bad.push('reminder buttons');
  const place = await p.evaluate(() => { const no = document.getElementById('rem-no').getBoundingClientRect(), yes = document.getElementById('rem-yes').getBoundingClientRect(), card = document.querySelector('.rem-card.sel').getBoundingClientRect();
    return no.right <= yes.left && Math.abs(no.top - yes.top) < 2 && yes.right <= card.right && no.left >= card.left && yes.bottom <= card.bottom && card.right <= innerWidth && card.bottom <= innerHeight; });
  if (!place) bad.push('reminder buttons placed side by side inside the notice');
  await key('ArrowDown'); console.log('arrows pass  :', await f(), '| still shown', await p.evaluate(() => !!ui.reminder)); await sleep(26000); console.log('stays        :', await p.evaluate(() => !!ui.reminder && !document.getElementById('reminder').classList.contains('hidden')));
  await key('Enter'); await sleep(900); console.log('accepted     :', await p.evaluate(() => 'tab=' + ui.tab + ' full=' + player.full + ' playing=' + (player.item && player.item.name) + ' av=' + __av.state + ' cat=' + ui.live.cat + ' reminders=' + reminders.length + ' detail=' + !!ui.detail));
  // dismiss in fullscreen without changing channel
  await p.evaluate(() => { const it = data.live.items.find(i => /SBT/.test(i.name)); reminders.push({ k: it.key, name: it.name, title: 'Programa X', start: Date.now() + 20000 }); saveReminders(); tick(); }); await sleep(500);
  await key('Escape'); await sleep(300); console.log('dismissed    :', await p.evaluate(() => 'shown=' + !!ui.reminder + ' full=' + player.full + ' playing=' + (player.item && player.item.name)));
  await p.evaluate(() => { const it = data.live.items.find(i => /SBT/.test(i.name)); reminders.push({ k: it.key, name: it.name, title: 'Programa Y', start: Date.now() + 20000 }); saveReminders(); tick(); }); await sleep(500);
  const before = await p.evaluate(() => player.item && player.item.name); await key('ArrowLeft'); await key('Enter'); await sleep(400);
  const after = await p.evaluate(() => ({ shown: !!ui.reminder, name: player.item && player.item.name, full: player.full, yes: ui.remYes }));
  console.log('cancel + OK  :', JSON.stringify(after)); if (after.shown || after.name !== before || !after.full) bad.push('"Cancelar" only dismisses the notice');
  await p.evaluate(() => { const it = data.live.items.find(i => /SBT/.test(i.name)); reminders.push({ k: it.key, name: it.name, title: 'Programa Z', start: Date.now() + 20000 }); saveReminders(); tick(); }); await sleep(400);
  if (await btn() !== 'Cancelar|Assistir*') bad.push('a new notice starts on "Assistir"'); await key('Escape'); await sleep(300);
  // several at once: both are listed, ▲▼ picks one, OK opens it and clears them all; a late one joins the open list
  await p.evaluate(() => { const a = data.live.items.find(i => /SBT/.test(i.name)), b = data.live.items.find(i => /AXN/.test(i.name)), c = data.live.items.find(i => /HBO/.test(i.name) && !i.adult); window.__b = b.name;
    reminders.push({ k: a.key, name: a.name, title: 'Programa A', start: Date.now() + 100000 }, { k: b.key, name: b.name, title: 'Programa B', start: Date.now() + 110000 }, { k: c.key, name: c.name, title: 'Programa C', start: Date.now() + 500000 }); saveReminders(); tick(); }); await sleep(400);
  console.log('two due      :', await p.evaluate(() => ui.reminder.length + ' sel=' + ui.remSel + ' | ' + document.getElementById('reminder').innerText.replace(/\n+/g, ' | ') + ' || ' + [...document.querySelectorAll('.rem-btns span')].map(x => x.textContent + (x.classList.contains('sel') ? '*' : '')).join(' ') + ' | waiting=' + reminders.length));
  await p.evaluate(() => { reminders[0].start = Date.now() + 90000; saveReminders(); tick(); }); await sleep(300);
  await key('ArrowDown'); console.log('third joins  :', await p.evaluate(() => ui.reminder.length + ' sel=' + ui.remSel + ' selected=' + document.querySelector('.rem-card.sel h3').textContent));
  await p.screenshot({ path: __dirname + '/out/reminders-23-many.jpg', type: 'jpeg', quality: 70 });
  // each answer takes only its own card: OK on "Programa B" opens its channel and leaves the other two up
  await key('Enter'); await sleep(900); const picked = await p.evaluate(() => ({ playing: player.item && player.item.name, expected: __b, left: ui.reminder ? ui.reminder.map(r => r.title).join(',') : '', cards: document.querySelectorAll('.rem-card').length, sel: (document.querySelector('.rem-card.sel h3') || {}).textContent, btn: document.querySelectorAll('.rem-card.sel #rem-yes.sel').length }));
  console.log('picked       :', JSON.stringify(picked)); if (picked.playing !== picked.expected || picked.cards !== 2 || /Programa B/.test(picked.left) || picked.btn !== 1) bad.push('accepting one reminder leaves the others');
  await key('Escape'); await sleep(200); const one = await p.evaluate(() => document.querySelectorAll('.rem-card').length + '|' + !!ui.reminder); await key('ArrowLeft'); await key('Enter'); await sleep(400);
  const none = await p.evaluate(() => ({ shown: !!ui.reminder, hidden: document.getElementById('reminder').classList.contains('hidden'), playing: player.item && player.item.name }));
  console.log('one by one   :', one, JSON.stringify(none)); if (one !== '1|true' || none.shown || !none.hidden || none.playing !== picked.expected) bad.push('dismissing the cards one by one');
  // the chip: minutes left going down to 1, then red once the programme has started; long titles wrap inside a card of limited width
  const chip = await p.evaluate(() => { const it = data.live.items.find(i => /SBT/.test(i.name)), t = Date.now(), text = () => [...document.querySelectorAll('.rem-chip')].map(c => c.textContent + (c.classList.contains('late') ? '!' : '')).join('|');
    reminders.push({ k: it.key, name: it.name, title: 'Um programa de nome bem comprido que não cabe em uma linha só, com subtítulo, temporada, episódio e mais alguma coisa escrita pelo canal para testar a quebra', start: t + 115000 }); saveReminders(); tick();
    const out = { first: text() }, r = ui.reminder[0];
    r.start = t + 50000; updateReminderChips(Date.now()); out.oneMin = text();
    r.start = t + 5000; updateReminderChips(Date.now()); out.last = text();
    r.start = t - 20000; updateReminderChips(Date.now()); out.started = text();
    r.start = t - 200000; checkReminders(Date.now()); out.ago = text();
    const card = document.querySelector('.rem-card').getBoundingClientRect(), k = uiScale(), h3 = document.querySelector('.rem-card h3');
    out.width = Math.round(card.width / k); out.lines = Math.round(h3.getBoundingClientRect().height / k / 36); out.inScreen = card.left >= 0 && card.right <= innerWidth && card.bottom <= innerHeight;
    out.bell = !!document.querySelector('.rem-k .rem-bell svg') && document.querySelector('.rem-k .rem-bell').getBoundingClientRect().right <= document.querySelector('.rem-k .rem-l').getBoundingClientRect().left + 1;
    return out; });
  console.log('chip         :', JSON.stringify(chip));
  if (chip.first !== 'começa em 2 min' || chip.oneMin !== 'começa em 1 min' || chip.last !== 'começa em 1 min' || chip.started !== 'já começou!' || chip.ago !== 'começou há 3 min!' || chip.width > 900 || chip.width < 560 || chip.lines < 2 || !chip.inScreen || !chip.bell) bad.push('reminder chip and card');
  await p.screenshot({ path: __dirname + '/out/reminders-23-long.jpg', type: 'jpeg', quality: 70 });
  await key('Escape'); await sleep(300);
  // many at once: up to 12 cards, the column scrolls with the selection, nothing behind the cards, all inside the screen
  const many = await p.evaluate(async () => { const list = getIndex(data.live.items).visible.slice(40, 55), t = Date.now(), wait = ms => new Promise(r => setTimeout(r, ms));
    list.forEach((it, i) => reminders.push({ k: it.key, name: it.name, title: 'Programa ' + (i + 1), start: t + 60000 + i * 1000 })); saveReminders(); tick(); await wait(350);
    const col = document.getElementById('reminder'), rect = e => e.getBoundingClientRect();
    // every card is either whole inside the column or fully out of it (never cut), and several fit
    const seen = () => { const b = rect(col); return [...col.children].filter(c => rect(c).top >= b.top - 1 && rect(c).bottom <= b.bottom - 20); };
    const whole = () => { const in0 = seen(); return [...col.children].every(c => (in0.indexOf(c) !== -1) === (getComputedStyle(c).visibility === 'visible')); };
    const out = { cards: col.children.length, kept: ui.reminder.length, scrolls: col.scrollHeight > col.clientHeight + 10, bg: getComputedStyle(col).backgroundColor, bottom: rect(col).bottom <= innerHeight,
      label: document.querySelector('.rem-card.sel .rem-n').textContent, whole0: whole(), shown0: seen().length };
    for (let i = 0; i < 11; i++) document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 40, which: 40, bubbles: true })); await wait(200);
    const sel = document.querySelector('.rem-card.sel'); out.whole = whole(); out.lastSeen = seen().indexOf(sel) !== -1 && rect(sel).bottom <= innerHeight; out.sel = ui.remSel; out.scrolled = col.scrollTop > 0; out.shown = seen().length;
    // a short notice over video takes room under the cards: fewer whole cards while it is up, all back afterwards
    document.body.classList.add('fullscreen'); toast('Aviso de teste', 400); await wait(120); const tr = rect(document.getElementById('toast')); out.noticeAt = [Math.round(tr.top), Math.round(tr.bottom), Math.round(rect(col).bottom), seen().length]; out.withNotice = seen().length <= out.shown && seen().length > 0 && whole() && tr.height > 20 && tr.top >= rect(col).bottom - 30 && tr.bottom <= innerHeight - 30;
    await wait(500); out.afterNotice = seen().length === out.shown && whole(); document.body.classList.remove('fullscreen');
    document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 38, which: 38, bubbles: true })); await wait(100); out.upStays = col.__first > 0 && seen().indexOf(document.querySelector('.rem-card.sel')) !== -1 && whole();
    return out; });
  console.log('many         :', JSON.stringify(many)); if (many.cards !== 12 || many.kept !== 12 || !many.scrolls || many.bg !== 'rgba(0, 0, 0, 0)' || !many.bottom || !many.lastSeen || !many.whole0 || !many.whole || many.shown0 < 4 || many.shown < 4 || !many.upStays || !many.withNotice || !many.afterNotice || many.sel !== 11 || !many.scrolled || !/1 de 12/.test(many.label)) bad.push('many reminders scroll');
  await p.screenshot({ path: __dirname + '/out/reminders-23-scroll.jpg', type: 'jpeg', quality: 70 });
  await key('Escape', 12, 60); await sleep(300); if (await p.evaluate(() => !!ui.reminder)) bad.push('all cards dismissed');
  // the sound: one short-lived audio context per arrival, none left open; "Desligado" makes none
  const snd = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)), it = data.live.items.find(i => /SBT/.test(i.name)), made = window.__sounds.length;
    await wait(2600); const closed = window.__sounds.every(c => c.state === 'closed');
    settings.remSound = 0; reminders.push({ k: it.key, name: it.name, title: 'Sem som', start: Date.now() + 30000 }); saveReminders(); tick(); await wait(200); const silent = window.__sounds.length === made; dismissReminder();
    const all = []; for (let i = 1; i < REM_SOUNDS.length; i++) all.push(playRemSound(i)); await wait(100); const open = window.__sounds.filter(c => c.state !== 'closed').length; settings.remSound = 1;
    return { made, closed, silent, all: all.join(), open, options: REM_SOUNDS.map(s => s.label).join(',') }; });
  console.log('sound        :', JSON.stringify(snd)); if (snd.made < 4 || !snd.closed || !snd.silent || /false/.test(snd.all) || snd.open !== 1) bad.push('reminder sound');
  // guide panel in fullscreen
  await key('Enter'); await sleep(300); await p.evaluate(() => menuAction('guide')); await sleep(1500); console.log('guide panel  :', await f()); await key('Enter'); await sleep(200); console.log('panel remind :', await p.evaluate(() => reminders.length + ' on=' + document.activeElement.classList.contains('on') + ' label=' + getComputedStyle(document.activeElement.querySelector('.rem-act'), '::after').content));
  await p.evaluate(() => { renderSettings(); }); console.log('settings row :', await p.evaluate(() => document.getElementById('set-remind-value').textContent));
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors) + (ui.lastError || '')));
  await b.close();
  if (bad.length) console.log('LASTERROR ' + bad.join('; '));
  if (errs.length || bad.length) process.exit(1);
})();
