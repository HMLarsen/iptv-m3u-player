// Security: a provider that sends markup in every text field. Nothing may be rendered as HTML or run as script.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=hostil&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  const key = async (k, n = 1, d = 70) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  let bad = 0;
  const check = async where => {
    await sleep(350);
    const r = await p.evaluate(() => ({ injected: document.querySelectorAll('.xss, img[src="x"], [onerror], [data-x]').length, ran: !!window.__xss,
      literal: [...document.querySelectorAll('#app *, #detail *, #vsearch *, #player-ui *, #reminder *, #up-next *')].some(e => e.children.length === 0 && e.textContent.includes('<img src=x')) }));
    if (r.injected || r.ran) { bad++; console.log('LASTERROR markup from the provider was rendered at: ' + where + ' ' + JSON.stringify(r)); }
    console.log(where.padEnd(22), 'injected', r.injected, 'ran', r.ran, 'shown as text', r.literal);
  };
  console.log('catalogue             ', await p.evaluate(() => data.live.items.length + '/' + data.movies.items.length + '/' + data.series.items.length + ' first: ' + data.live.items[0].name.slice(0, 40)));
  await p.evaluate(() => { stopVideo(); ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }); await key('ArrowDown', 3); await sleep(900); await check('live list + guide');
  await key('ArrowRight'); await key('ArrowDown'); await key('Enter'); await check('reminder created');
  await p.evaluate(() => focusZone('live-cats')); await key('ArrowDown', 2); await check('live categories');
  await p.evaluate(() => switchTab('movies', true)); await sleep(1300); await check('movies home');
  await p.evaluate(() => { ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); }); await key('ArrowDown'); await check('movies grid');
  await key('Enter'); await sleep(1300); await check('movie page'); await key('ArrowDown', 2); await check('movie similar'); await key('Escape'); await sleep(300);
  await p.evaluate(() => switchTab('series', true)); await sleep(1300); await p.evaluate(() => { ui.vodState.series.cat = CAT_ALL; renderCats('vod'); renderVod(false); focusVodContent(); });
  await key('Enter'); await sleep(1300); await check('series page'); await key('ArrowDown'); await key('ArrowRight', 2); await key('Enter'); await sleep(400); await check('hostile season'); await key('ArrowDown'); await check('episodes');
  await key('Enter'); await sleep(1500); await check('episode playing'); await p.evaluate(() => showOverlay('menu')); await sleep(400); await check('episode menu');
  await p.evaluate(() => menuAction('episodes')); await sleep(400); await check('episode list panel'); await p.evaluate(() => closePanel());
  await p.evaluate(() => menuAction('about')); await sleep(400); await check('about panel'); await p.evaluate(() => { exitFullscreen(); stopVideo(); }); await sleep(400); await key('Escape'); await sleep(300);
  await p.evaluate(() => document.getElementById('top-search').focus()); await key('Enter'); await sleep(600); await p.keyboard.press('a'); await sleep(600); await key('ArrowRight', 7); await check('search'); await key('Escape'); await key('Escape');
  await p.evaluate(() => { switchTab('live', true); }); await sleep(500); await key('Enter'); await sleep(900); await key('Enter'); await sleep(1200); await check('fullscreen overlay');
  await key('Enter'); await sleep(300); await p.evaluate(() => menuAction('guide')); await sleep(900); await check('guide panel'); await key('Escape'); await key('Escape'); await key('ArrowRight'); await sleep(600); await check('channel strip'); await key('Escape');
  await p.evaluate(() => { reminders.forEach(r => { r.start = Date.now() + 60000; }); saveReminders(); tick(); }); await sleep(400); await check('reminder notice'); await key('Escape'); await sleep(200);
  await p.evaluate(() => { exitFullscreen(); switchTab('settings', true); }); await sleep(400); await check('settings');
  await p.evaluate(() => openDiag()); await sleep(500); await check('provider data panel'); await key('Escape');
  // screens added since the last review: settings card (account, reminder list), recent channels, up-next card
  await p.evaluate(() => { const it = getIndex(data.live.items).visible[0]; reminders = [{ k: it.key, name: it.name, title: '<img src=x onerror="window.__xss=1"><b class="xss">t</b>', start: Date.now() + 7200000 }]; saveReminders(); noteRecent(it); switchTab('settings', true); focusEl(document.getElementById('set-account')); }); await check('settings account card');
  await p.evaluate(() => { focusEl(document.getElementById('set-remind')); }); await key('ArrowRight'); await check('settings reminder card'); await key('Escape');
  await p.evaluate(() => { switchTab('live', true); ui.live.cat = CAT_RECENT; renderCats('live'); renderLiveList(false); focusZone('live-chans'); }); await sleep(500); await check('recent channels');
  await p.evaluate(() => { stopVideo(); switchTab('series', true); }); await sleep(600); await p.evaluate(() => { openDetail(getIndex(data.series.items).visible[0]); });
  for (let i = 0; i < 30 && !(await p.evaluate(() => !!(ui.detail && ui.detail.seasons && ui.detail.seasonKeys.length))); i++) await sleep(200);
  await p.evaluate(() => { const d = ui.detail; playEpisode(d.seasonKeys[0], 0, 0); }); await sleep(1200); await p.evaluate(() => { __av.setPos(player.dur - 15000); }); await sleep(1200);
  console.log('up-next shown         ', await p.evaluate(() => !document.getElementById('up-next').classList.contains('hidden') + ' ' + document.getElementById('un-title').textContent.slice(0, 40))); await check('up-next card');
  await p.evaluate(() => { exitFullscreen(); stopVideo(); closeDetail(); });
  // the guide of the favourites (channel, programmes, synopsis, a reminder in a cell), the question with three answers, the new episodes
  await p.evaluate(() => { switchTab('live', true); getIndex(data.live.items).visible.slice(0, 12).forEach(i => { favs.live[i.key] = 1; }); openGuide(); }); await p.waitForFunction(() => !document.querySelector('.gcell.wait'), null, { timeout: 15000 }); await key('ArrowRight'); await key('Enter');
  console.log('guide rows            ', await p.evaluate(() => document.querySelectorAll('.grow').length + ' ' + $('g-title').textContent.slice(0, 40))); await check('guide of the favourites'); await key('ArrowDown', 9); await check('guide, further down'); await key('Escape');
  await p.evaluate(() => { switchTab('movies', true); const it = getIndex(data.movies.items).visible[0]; resume.movie[it.key] = { pos: 600000, dur: 6000000, t: Date.now() }; askList(it, CAT_CONT); }); await check('question, three answers'); await key('Enter'); await check('its notice');
  await p.evaluate(() => { const it = getIndex(data.series.items).visible[0]; it.added = Date.now() / 1000; favs.series[it.key] = 1; newEps[it.key] = { a: it.added, e: ['n1'] }; switchTab('series', true); listsChanged('series'); }); await check('new episodes row');
  // error history table: channel names and reasons come from the list
  await p.evaluate(() => { const it = getIndex(data.live.items).visible[0]; playItem(it, { full: false, list: [it] }); }); await sleep(900);
  await p.evaluate(() => { __av.failNext = 999; __av.drop('<img src=x onerror="window.__xss=1">'); }); await sleep(1200);
  await p.evaluate(() => { __av.failNext = 0; stopVideo(); openAudit(); }); await sleep(400);
  console.log('history rows          ', await p.evaluate(() => document.querySelectorAll('#audit-body .au-row').length)); await check('error history table'); await key('Escape');
  console.log('errs', errs, await p.evaluate(() => ui.lastError || ''));
  if (errs.length) console.log('LASTERROR ' + errs.join(' | '));
  if (!bad) console.log('no provider markup rendered');
  await b.close();
})();
