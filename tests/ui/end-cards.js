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
  const halves = await p.evaluate(() => { const b = [...$('un-act').children].map(x => x.getBoundingClientRect()), pic = $('un-act').getBoundingClientRect(); return { order: [...$('un-act').children].map(x => x.getAttribute('data-act')).join(), equal: Math.abs(b[0].width - b[1].width) < 2, full: Math.abs(b[0].left - pic.left) < 2 && Math.abs(b[1].right - pic.right) < 2 }; });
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
  await p.evaluate(() => { settings.hideEpImages = true; hideUpNext(); }); await sleep(1100); const sp = await card(); check('spoilers hidden here too', sp.plot === 'Sinopse oculta até assistir' && await p.evaluate(() => !$('un-pic').querySelector('img') && !$('un-pic').offsetHeight), sp); await p.evaluate(() => { settings.hideEpImages = false; });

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

  // ---- the app learns when the credits start: whoever asks for the next episode near the end shows it, per season
  const learned = () => p.evaluate(() => { const k = ui.detail.item.key, c = credits[k]; return { s: c ? c.s : null, no: !!(c && c.no), saved: JSON.stringify(JSON.parse(localStorage.getItem(LS_CREDITS) || '{}')[k] || null) === JSON.stringify(c || null) }; });
  const at = async left => { await p.evaluate(l => __av.setPos(player.dur - l), left); await sleep(900); };
  const ask = async how => { // the three ways of asking by hand
    if (how === 'button') { await key('ArrowUp'); await sleep(200); await p.evaluate(() => focusMenu('next')); await key('Enter'); }
    else if (how === 'key') await p.evaluate(() => stepEpisode(1));
    else { await p.evaluate(() => { showOverlay('menu'); openEpisodesPanel(player.item.season); }); await sleep(300); await p.evaluate(() => { document.querySelector('#panel-body [data-pep="' + (player.item.index + 1) + '"]').focus(); }); await key('Enter'); }
    await sleep(1100);
  };
  const near = (n, want) => Math.abs(n - want) <= 3;
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); credits = {}; saveJson(LS_CREDITS, credits); seen = {}; saveJson(LS_SEEN, seen); }); await series();
  await play('1', 0); await at(20 * 60000); await ask('key'); let c = await learned();
  check('next in the middle of an episode teaches nothing and does not count as watched', c.s === null && (await state()).ep === '1/1' && await p.evaluate(() => !isSeen(ui.detail.item.key, ui.detail.seasons[1][0].id)), c);
  await play('1', 1); await at(6 * 60000 + 20000); await ask('key'); c = await learned(); check('nor just before the last stretch (6 minutes at most)', c.s === null, c);
  await play('1', 0); await at(90000); check('90 s before the end: no card yet', !(await card()).on); await ask('button'); c = await learned();
  check('the button in the credits: learned as time left, saved, the next one plays', c.s && near(c.s[1], 89) && c.saved && (await state()).ep === '1/1', c);
  check('and the one left behind is watched, with no stopping point', await p.evaluate(() => { const k = ui.detail.item.key, id = ui.detail.seasons[1][0].id; return isSeen(k, id) && !epPart(k, id); }));
  await at(99000); check('next episode, other length: not before its time', !(await card()).on);
  await at(c.s[1] * 1000 + 4500); check('it comes 5 s before the point where it was asked', (await card()).on && await p.evaluate(s => ui.nextLead === (s + 5) * 1000, c.s[1]), [c.s, await p.evaluate(() => [ui.nextLead, player.dur - player.pos])]);
  await at(80000); const early = await card();
  check('the card comes at the learned time, counting to the real end', early.on && /^Próximo episódio em 1 min \d+ s$/.test(early.k) && early.bar, early);
  await sleep(1500); check('nothing changes by itself before the end', (await state()).ep === '1/1' && (await card()).on);
  await key('Enter'); await sleep(1100); const s90 = (await learned()).s[1]; check('OK on the card goes on and teaches nothing', (await state()).ep === '1/2' && s90 === c.s[1] && await p.evaluate(() => { const k = ui.detail.item.key, id = ui.detail.seasons[1][1].id; return isSeen(k, id) && !epPart(k, id); }), s90);
  await at(150000); await ask('list'); c = await learned(); check('asked earlier, from the list of episodes: the last answer wins', near(c.s[1], 149) && (await state()).ep === '1/3', c);
  await play('2', 0); await at(140000); check('a season with nothing of its own follows the last one learned', (await card()).on);
  await key('Escape'); await sleep(300); await at(60000); check('sent away: it stays away', !(await card()).on && (await learned()).no); await ask('key'); c = await learned();
  check('asked later after sending it away: this season has its own time, the other keeps its own', near(c.s[2], 59) && near(c.s[1], 149) && !c.no, c);
  await at(55000); await key('Escape'); await sleep(200); check('refused once: still known', near((await learned()).s[2], 59)); await p.evaluate(() => __av.end()); await sleep(1200); check('the next one still starts by itself', (await state()).ep === '2/2', await state());
  await at(55000); await key('Escape'); await sleep(200); c = await learned(); check('refused in two episodes in a row: back to the usual 25 s, only in that season', c.s[2] === 25 && near(c.s[1], 149) && !c.no && c.saved, c);
  await play('2', 3); await at(55000); check('no early card there any more', !(await card()).on); await at(20000); check('the usual one comes', (await card()).on);
  await play('1', 4); await at(140000); await key('Escape'); await sleep(200); await play('1', 5); await at(140000); await p.evaluate(() => __av.end()); await sleep(1200); c = await learned(); check('refused once, then left to run: not in a row', !c.no && near(c.s[1], 149), c);
  await play('3', 7); await at(140000); check('last of the series: its card at the usual time', !(await card()).on);
  check('in the backup, and per list', await p.evaluate(() => { const v = backupValues(); return !!v[LS_CREDITS] && LIST_KEYS.includes('mugarIptv.credits') && BACKUP_KEYS.includes(LS_CREDITS); }));
  await p.evaluate(() => { for (let i = 0; i < 700; i++) credits['x' + i] = { t: i, s: { 1: 60 }, l: '1' }; }); await play('1', 0); await at(100000); await p.evaluate(() => { ui.nextOff = true; }); await ask('key');
  check('capped, the oldest first', await p.evaluate(() => Object.keys(credits).length <= KEEP.seen && !!credits[ui.detail.item.key] && !credits.x0)); await p.evaluate(() => { credits = {}; saveJson(LS_CREDITS, credits); });

  // ---- the place for the picture exists only when there is a picture
  const pic = () => p.evaluate(() => { const b = $('un-pic').getBoundingClientRect(), c = $('un-card').getBoundingClientRect(), i = $('un-pic').querySelector('img'); return { on: !$('up-next').classList.contains('hidden'), box: b.height > 0, img: !!i && i.naturalWidth > 0, tall: Math.round(c.height), bottom: Math.round(c.bottom), k: $('un-k').textContent, title: $('un-title').textContent, btns: $('un-act').children.length }; });
  const withPic = async (s, i, image) => { await p.evaluate(([s, i, image]) => { const n = nextEpisodeOf(episodeItem(ui.detail.item, s, i)); ui.detail.seasons[n.season][n.index].image = image; }, [s, i, image]); await play(s, i); };
  await series(); await withPic('1', 1, '/img/backdrop.svg'); await at(40000); check('the picture is asked for before the card', await p.evaluate(() => !!ui.nextPic && ui.nextPic.ok && !ui.next)); await at(20000); const yes = await pic();
  check('with a picture: shown with the card', yes.on && yes.box && yes.img, yes);
  await withPic('1', 2, ''); await at(20000); const none = await pic(); check('none sent: no place for it, all the rest is there', none.on && !none.box && /^Próximo episódio em/.test(none.k) && /^T1 E4/.test(none.title) && none.btns === 2 && none.tall < yes.tall - 200 && none.bottom === yes.bottom, none);
  await withPic('1', 3, 'http://localhost:1/none.jpg'); await at(20000); const dead = await pic(); check('one that does not open: the same', dead.on && !dead.box && dead.tall < yes.tall - 200, dead);
  await p.evaluate(() => { const o = data.series.items.find(s => /^Série C/.test(s.name)); o.logoWas = o.logo; o.logo = ''; }); await play('3', 7); await at(20000); const endNo = await pic(); check('end of a series with no cover: the same', endNo.on && !endNo.box && endNo.btns === 3, endNo); await p.evaluate(() => { const o = data.series.items.find(s => /^Série C/.test(s.name)); o.logo = o.logoWas; });

  for (const sc of [0, 1, 2]) { // the card is whole and inside the screen, its buttons inside the card
    await p.evaluate(s => { settings.uiScale = s; applyUiScale(); }, sc);
    const fit = () => p.evaluate(() => { const c = $('un-card').getBoundingClientRect(), k = uiScale(), inn = [...$('un-card').querySelectorAll('button, #un-title, #un-meta, #un-plot, .pic')].map(e => e.getBoundingClientRect()).filter(r => r.width); return { in: c.right <= innerWidth - 40 * k && c.bottom <= innerHeight - 30 * k && c.top >= 100 * k, kids: inn.every(r => r.left >= c.left && r.right <= c.right - 20 * k && r.bottom <= c.bottom), apart: $('un-now').getBoundingClientRect().right < c.left }; });
    await series(); await play('1', 0); await nearEnd(); const f1 = await fit(); await p.evaluate(() => { credits[ui.detail.item.key] = { t: 1, s: { 1: 359 }, l: '1' }; }); await play('1', 7); await at(350000); const f2 = await fit(), long = await p.evaluate(() => { const k = $('un-k').getBoundingClientRect(), b = $('un-bar').getBoundingClientRect(), t = $('un-title').parentNode.getBoundingClientRect(); return { text: $('un-k').textContent, line: k.height < 40 * uiScale(), bar: b.width > 40 * uiScale() && b.left >= k.right, inside: b.right <= t.right + 1 }; }); await p.evaluate(() => { credits = {}; });
    check('the longest countdown fits on its line, with its bar (size ' + sc + ')', /^Próxima temporada em 5 min/.test(long.text) && long.line && long.bar && long.inside, long);
    await play('3', 7); await nearEnd(); const f3 = await fit(); await film(); await nearEnd(); const f4 = await fit();
    check('cards whole and in place (size ' + sc + ')', [f1, f2, f3, f4].every(x => x.in && x.kids && x.apart), [f1, f2, f3, f4]);
  }
  check('never two connections', await p.evaluate(() => __av.errors.length === 0), await p.evaluate(() => __av.errors.join(' / ')));
  console.log('errs', errs, await p.evaluate(() => ui.lastError || ''));
  if (errs.length) console.log('LASTERROR page errors');
  await b.close();
})();
