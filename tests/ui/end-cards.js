// The card over the last seconds: next episode, next season, end of a series, end of a film. One stream at a time.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (detail === undefined ? '' : ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  const key = async (k, n = 1) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(80); } };
  const card = () => p.evaluate(() => ({ on: !$('up-next').classList.contains('hidden'), k: $('un-k').textContent, title: $('un-title').textContent, meta: $('un-meta').textContent, plot: $('un-plot').textContent, now: $('un-now-t').textContent, focus: document.activeElement.getAttribute('data-act') || document.activeElement.getAttribute('data-i'), btns: [...$('un-act').children].map(x => x.textContent), sims: $('un-sim').children.length, bar: !$('un-bar').classList.contains('hidden') }));
  const state = () => p.evaluate(() => ({ full: player.full, item: player.item && player.item.name, ep: player.item && player.item.kind === 'episode' ? player.item.season + '/' + player.item.index : '', ended: !!player.ended, av: __av.state, page: ui.detail && ui.detail.item.name, panel: ui.panel, menu: ui.overlay }));
  const nearEnd = async (left = 20000) => { await p.evaluate(l => __av.setPos(player.dur - l), left); await sleep(900); };
  const series = async () => { await p.evaluate(() => { if (player.item) exitFullscreen(); if (ui.detail) closeDetail(); switchTab('series', true); openDetail(data.series.items.find(s => /^Série C/.test(s.name))); }); await p.waitForFunction(() => ui.detail.seasons); await sleep(400); };
  const play = async (s, i) => { await p.evaluate(([s, i]) => playEpisode(s, i, 0), [s, i]); await sleep(1000); };

  await series(); await play('1', 0); check('no card in the middle', !(await card()).on);
  await nearEnd(); const a = await card();
  check('next episode: what comes, whose, how long, and the countdown', a.on && /^Próximo episódio em (19|20) s$/.test(a.k) && a.title === 'T1 E2 · Capítulo 2' && /^Série C — O Mistério · 42 min$/.test(a.meta) && a.bar && a.focus === 'play' && a.btns.join() === 'Episódios,Assistir agora' && /T1 E1 · Capítulo 1$/.test(a.now), a);
  check('the bar of the player is not under it', (await state()).menu === 'none'); await sleep(1500); check('it counts down', (await card()).k !== a.k);
  const halves = await p.evaluate(() => { const b = [...$('un-act').children].map(x => x.getBoundingClientRect()), pic = $('un-pic').getBoundingClientRect(); return { order: [...$('un-act').children].map(x => x.getAttribute('data-act')).join(), equal: Math.abs(b[0].width - b[1].width) < 2, full: Math.abs(b[0].left - pic.left) < 2 && Math.abs(b[1].right - pic.right) < 2 }; });
  check('episodes at the left, watch now at the right, the two across the whole card', halves.order === 'episodes,play' && halves.equal && halves.full, halves);
  await key('ArrowLeft'); const held = await card(); check('an arrow stops the countdown and moves', /contagem parada/.test(held.k) && !held.bar && held.focus === 'episodes', held);
  await key('Enter'); await sleep(300); const pan = await state(); check('Episódios opens the list; the card steps aside', pan.panel === 'episodes' && !(await card()).on && pan.ep === '1/0', pan);
  await key('Escape', 2); await sleep(1200); check('and comes back, still stopped', /contagem parada/.test((await card()).k));
  await p.evaluate(() => __av.end()); await sleep(400); const end = await state(); check('stopped: at the end nothing starts by itself, no connection is open', end.full && end.ended && end.ep === '1/0' && /NONE|IDLE/.test(end.av) && (await card()).on, end);
  await sleep(1500); check('it waits', (await card()).on && (await state()).ep === '1/0');
  await key('Enter'); await sleep(1200); const st2 = await state(); check('OK starts it', st2.ep === '1/1' && st2.full && !st2.ended && !(await card()).on, st2);
  check('the one before is watched', await p.evaluate(() => isSeen(ui.detail.item.key, ui.detail.seasons[1][0].id)));
  await nearEnd(); await key('Escape'); await sleep(300); const gone = await state(); check('Back sends the card away, the video goes on', !(await card()).on && gone.full && gone.ep === '1/1'); await sleep(1100); check('it stays away', !(await card()).on);
  await p.evaluate(() => __av.end()); await sleep(1200); check('with no answer the next one starts by itself', (await state()).ep === '1/2', await state());
  await nearEnd(); await p.evaluate(() => togglePause()); await sleep(200); check('paused: the card says so', /vídeo pausado/.test((await card()).k)); await p.evaluate(() => togglePause());
  await play('1', 7); await nearEnd(); const c2 = await card(); check('last of the season: next season', /^Próxima temporada em/.test(c2.k) && /^T2 E1/.test(c2.title), c2);
  await p.evaluate(() => { settings.hideEpImages = true; hideUpNext(); }); await sleep(1100); const sp = await card(); check('spoilers hidden here too', sp.plot === 'Sinopse oculta até assistir' && await p.evaluate(() => !$('un-pic').querySelector('img')), sp); await p.evaluate(() => { settings.hideEpImages = false; });

  await play('3', 7); await nearEnd(); const e1 = await card(); check('last of the series: no countdown', e1.on && e1.k === 'Fim da série' && !e1.bar && e1.sims === 3 && e1.focus === 'again' && e1.btns.length === 3, e1);
  await p.evaluate(() => __av.end()); await sleep(500); const over = await state(); check('and it waits over a closed connection', over.ended && /NONE|IDLE/.test(over.av) && (await card()).on, over);
  await key('Enter'); await sleep(1200); check('watch again: from the first episode', (await state()).ep === '1/0', await state());
  await play('3', 7); await p.evaluate(() => __av.end()); await sleep(500); await key('Escape'); await sleep(400); const out = await state(); check('Back after the end: the page of the series', !out.full && !out.item && /^Série C/.test(out.page), out);
  await play('3', 7); await p.evaluate(() => __av.end()); await sleep(500); await key('ArrowRight', 2); await key('Enter'); await sleep(500); const cl = await state(); check('Fechar after the end: out of the page too', !cl.full && !cl.page, cl);

  const film = async () => { await p.evaluate(() => { if (player.item) exitFullscreen(); if (ui.detail) closeDetail(); switchTab('movies', true); const it = getIndex(data.movies.items).visible.filter(i => similarTo(i).length > 3)[0]; openDetail(it); delete watched[it.key]; }); await sleep(900); await p.evaluate(() => $('sh-play').click()); await sleep(1000); };
  await film(); await nearEnd(15000); const f = await card(); check('film: poster card, similar titles, nothing counts', f.on && f.k === 'Fim do filme' && !f.bar && f.sims === 3 && f.focus === 'again' && f.btns.join() === 'Assistir de novo,Detalhes,Fechar' && /2019 · ★ 7,4 · 1h 52min/.test(f.meta), f);
  await key('ArrowDown'); check('Down reaches the similar titles', (await card()).focus === '0'); await key('ArrowUp'); check('Up goes back', (await card()).focus === 'again');
  const from = (await state()).page; await key('ArrowDown'); await key('Enter'); await sleep(900); const sim = await state(); check('a similar title opens its page, nothing plays', !sim.full && !sim.item && sim.page !== from, sim);
  await film(); await p.evaluate(() => __av.end()); await sleep(500); const fe = await state(); check('at the end the card stays, the connection is closed, the film is watched', fe.ended && (await card()).on && /NONE|IDLE/.test(fe.av) && await p.evaluate(() => isWatched(player.item) && !resume.movie[player.item.key]), fe);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(700); check('leaving the app and coming back opens nothing', /NONE|IDLE/.test((await state()).av));
  await key('Enter'); await sleep(1100); const again = await state(); check('watch again: from the start', again.full && !again.ended && await p.evaluate(() => player.pos < 20000), again);
  await nearEnd(15000); await key('ArrowRight', 2); await key('Enter'); await sleep(300); check('Fechar during the credits: only the card goes', !(await card()).on && (await state()).full);
  await p.evaluate(() => __av.end()); await sleep(500); check('then the end leads to the film page', !(await state()).full && !!(await state()).page);

  for (const sc of [0, 1, 2]) { // the card is whole and inside the screen, its buttons inside the card
    await p.evaluate(s => { settings.uiScale = s; applyUiScale(); }, sc);
    const fit = () => p.evaluate(() => { const c = $('un-card').getBoundingClientRect(), k = uiScale(), inn = [...$('un-card').querySelectorAll('button, #un-title, #un-meta, #un-plot, .pic')].map(e => e.getBoundingClientRect()).filter(r => r.width); return { in: c.right <= innerWidth - 40 * k && c.bottom <= innerHeight - 30 * k && c.top >= 100 * k, kids: inn.every(r => r.left >= c.left && r.right <= c.right - 20 * k && r.bottom <= c.bottom), apart: $('un-now').getBoundingClientRect().right < c.left }; });
    await series(); await play('1', 0); await nearEnd(); const f1 = await fit(); await play('3', 7); await nearEnd(); const f3 = await fit(); await film(); await nearEnd(); const f4 = await fit();
    check('cards whole and in place (size ' + sc + ')', [f1, f3, f4].every(x => x.in && x.kids && x.apart), [f1, f3, f4]);
  }
  check('never two connections', await p.evaluate(() => __av.errors.length === 0), await p.evaluate(() => __av.errors.join(' / ')));
  console.log('errs', errs, await p.evaluate(() => ui.lastError || ''));
  if (errs.length) console.log('LASTERROR page errors');
  await b.close();
})();
