// Settings: every option explains itself in the side card, at the three interface sizes; reminder actions.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await sleep(2500);
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (detail === undefined ? '' : ' :: ' + detail));
  const shots = (process.env.SHOTS || '').split(',');
  // three reminders to manage
  await p.evaluate(() => {
    const now = Date.now(), list = getIndex(data.live.items).visible;
    reminders = [1, 2, 3].map(i => ({ k: list[i].key, name: list[i].name, title: 'Programa de teste ' + i + ' com um nome bem comprido para caber', start: now + i * 3600000 }));
    saveReminders(); backup.at = Date.now();
  });
  for (const scale of [0, 1, 2]) {
    await p.evaluate(sc => { settings.uiScale = sc; applyUiScale(); switchTab('settings', true); }, scale); await sleep(300);
    const ids = await p.evaluate(() => [...document.querySelectorAll('#settings-list .setting')].filter(isVisible).map(e => e.id));
    const bad = [];
    for (const id of ids) {
      const r = await p.evaluate(i => {
        focusEl(document.getElementById(i));
        const card = document.getElementById('set-card'), cr = card.getBoundingClientRect();
        const row = document.getElementById(i).getBoundingClientRect(), list = document.getElementById('settings-list').getBoundingClientRect();
        let over = 0, wide = 0;
        card.querySelectorAll('*').forEach(el => { if (el.closest('#set-actions') && el.id !== 'set-actions') return; const q = el.getBoundingClientRect(); if (!q.width) return; over = Math.max(over, q.bottom - cr.bottom); wide = Math.max(wide, q.right - cr.right); });
        const t = document.getElementById(i).querySelector('.s-title');
        return { hint: /sc-how|Agora:/.test(card.innerHTML), title: card.querySelector('.sc-t').textContent, text: card.querySelectorAll('.sc-p').length, over: Math.round(over), wide: Math.round(wide), cardBottom: Math.round(cr.bottom), rowCut: row.top < list.top - 1 || row.bottom > list.bottom + 1, halfTop: [...document.getElementById('settings-list').children].some(n => { const q = n.getBoundingClientRect(); return q.top < list.top - 1 && q.bottom > list.top + 1; }), halfBottom: [...document.getElementById('settings-list').children].some(n => { const q = n.getBoundingClientRect(); return q.height > 0 && q.top < list.bottom - 1 && q.bottom > list.bottom + 1 && getComputedStyle(n).opacity !== '0'; }), clipped: t.scrollWidth > t.clientWidth + 1 };
      }, id);
      if (!r.title || r.over > 0 || r.wide > 0 || r.rowCut || r.clipped || r.cardBottom > 1080 || r.hint || r.halfTop || r.halfBottom) bad.push(id + ' ' + JSON.stringify(r));
      if (shots.includes(id) || shots.includes('all')) await p.screenshot({ path: __dirname + '/out/setcard-' + scale + '-' + id + '.jpg', type: 'jpeg', quality: 72 });
    }
    check('size ' + scale + ': ' + ids.length + ' options, each with its card inside the screen', ids.length >= 17 && bad.length === 0, bad.join(' || '));
  }
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); switchTab('settings', true); }); await sleep(300);
  // fixed entries made from what used to be static text
  await p.evaluate(() => focusEl(document.getElementById('set-account')));
  const acc = await p.evaluate(() => document.getElementById('set-card').textContent);
  check('account card', !/assinatura/.test(acc) && /Situação/.test(acc) && /Canais ao vivo/.test(acc) && !/segredo|localhost|get\.php/.test(acc), acc.replace(/\n+/g, ' | ').slice(0, 160));
  await p.evaluate(() => focusEl(document.getElementById('set-keys')));
  check('shortcuts card', (await p.evaluate(() => document.querySelectorAll('#set-card .sc-keys li').length)) >= 9);
  // the drawn example follows the value
  await p.evaluate(() => focusEl(document.getElementById('set-autoprev')));
  const before = await p.evaluate(() => document.querySelector('#set-card .d-item.on span').textContent + '/' + document.querySelector('#set-card .sc-now b').textContent + '/' + document.querySelector('#set-card .sc-opts .on dt').textContent);
  await p.keyboard.press('Enter'); await sleep(200);
  const after = await p.evaluate(() => document.querySelector('#set-card .d-item.on span').textContent + '/' + document.querySelector('#set-card .sc-now b').textContent + '/' + document.activeElement.id);
  check('example and value follow the change', before !== after && /set-autoprev$/.test(after), before + ' -> ' + after);
  await p.keyboard.press('Enter'); await sleep(150);
  // reminders: into the card, delete one, delete all (two presses), Back returns to the option
  await p.evaluate(() => focusEl(document.getElementById('set-remind'))); await sleep(150);
  check('reminder row shows the count', /3/.test(await p.evaluate(() => document.getElementById('set-remind-value').textContent)));
  await p.screenshot({ path: __dirname + '/out/setcard-reminders.jpg', type: 'jpeg', quality: 72 });
  await p.keyboard.press('ArrowRight'); await sleep(150);
  check('Right enters the card', await p.evaluate(() => document.activeElement.getAttribute('data-act') === 'rem-all'));
  await p.keyboard.press('Escape'); await sleep(150);
  check('Back returns to the option', await p.evaluate(() => document.activeElement.id === 'set-remind'));
  await p.keyboard.press('Enter'); await sleep(150);
  await p.keyboard.press('ArrowDown'); await sleep(100); await p.keyboard.press('ArrowDown'); await sleep(100);
  const target = await p.evaluate(() => document.activeElement.querySelector('.what').textContent);
  await p.keyboard.press('Enter'); await sleep(250);
  const one = await p.evaluate(() => ({ n: reminders.length, left: reminders.map(r => r.title).join('|'), focus: document.activeElement.getAttribute('data-act'), row: document.getElementById('set-remind-value').textContent }));
  check('OK on a reminder deletes only that one', one.n === 2 && !one.left.includes('teste 2') && one.focus === 'rem-one', target.slice(0, 30) + ' => ' + JSON.stringify(one));
  await p.keyboard.press('ArrowUp'); await sleep(100); await p.keyboard.press('ArrowUp'); await sleep(100);
  await p.keyboard.press('Enter'); await sleep(200);
  check('delete all asks again', await p.evaluate(() => reminders.length === 2 && /de novo/.test(document.activeElement.textContent)), await p.evaluate(() => document.activeElement.textContent));
  await p.keyboard.press('Enter'); await sleep(250);
  check('second OK deletes all and returns to the option', await p.evaluate(() => reminders.length === 0 && document.activeElement.id === 'set-remind' && /Nenhum lembrete/.test(document.getElementById('set-card').textContent)));
  await p.keyboard.press('ArrowRight'); await sleep(100);
  check('nothing to enter when there are no reminders', await p.evaluate(() => document.activeElement.id === 'set-remind'));
  // the saved list address (it carries the login) is never shown again
  await p.evaluate(() => document.getElementById('btn-setup').click()); await sleep(300);
  const setup = await p.evaluate(() => ({ field: document.getElementById('playlist-url').value, note: document.getElementById('setup-current').textContent, all: document.getElementById('setup').innerText }));
  check('set-up screen hides the saved address', setup.field === '' && /localhost/.test(setup.note) && !/segredo|username=teste|localhost:8765\//.test(setup.note + setup.all), setup.note);
  await p.evaluate(() => { window.__opened = null; const o = openSource; openSource = u => { window.__opened = u; }; document.getElementById('btn-load').click(); openSource = o; });
  check('empty field keeps the current list', await p.evaluate(() => /segredo/.test(window.__opened || '')));
  await p.evaluate(() => hideSetup());
  check('no page errors', errs.length === 0, errs.join(' / '));
  await b.close();
})();
