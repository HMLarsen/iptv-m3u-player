const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await sleep(2000);
  const key = async (k, n = 1, d = 90) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(d); } };
  const f = () => p.evaluate(() => { const z = zoneOf(document.activeElement); const r = document.activeElement.getBoundingClientRect(); return (z ? zoneName(z) : '-') + ' | ' + document.activeElement.textContent.trim().replace(/\s+/g, ' ').slice(0, 30) + ' | visible=' + (r.top >= 0 && r.bottom <= 1080); });
  await p.evaluate(() => { stopVideo(); seen = {}; switchTab('movies', true); }); await sleep(1400);
  // ---- filters
  await p.evaluate(() => { ui.vodState.movies.cat = CAT_ALL; renderCats('vod'); renderVod(false); document.getElementById('vod-search').focus(); });
  await key('ArrowDown'); console.log('search down  :', await f(), '| bar:', await p.evaluate(() => [...document.getElementById('vod-filter').children].map(x => x.textContent).join(' | ')));
  const n0 = await p.evaluate(() => ui.vod.list.length);
  await key('ArrowRight'); await key('Enter'); await key('Enter'); await sleep(100); console.log('year filter  :', n0, '->', await p.evaluate(() => ui.vod.list.length + ' ' + document.activeElement.textContent + ' | years ' + [...new Set(ui.vod.list.slice(0, 40).map(i => i.year))].join(',')), '|', await p.evaluate(() => document.getElementById('vod-count').textContent));
  await key('ArrowLeft'); await key('Enter', 2); await sleep(100); console.log('sort by nota :', await p.evaluate(() => document.activeElement.textContent + ' | ' + ui.vod.list.slice(0, 5).map(i => i.rating).join(',')));
  await key('ArrowDown'); console.log('down to grid :', await f()); await key('ArrowUp'); console.log('up to filter :', await f());
  await p.screenshot({ path: __dirname + '/out/titles-and-filters-25-filters.jpg', type: 'jpeg', quality: 70 });
  await key('ArrowRight', 4); await key('Enter'); await sleep(100); console.log('clear        :', await f(), await p.evaluate(() => ui.vod.list.length));
  // ---- movie page
  await p.evaluate(() => openDetail(data.movies.items.find(i => /Assobiador/.test(i.name)))); await sleep(700);
  console.log('chips        :', await p.evaluate(() => document.getElementById('detail-chips').innerText.replace(/\n/g, ' | ') + ' || ' + document.getElementById('detail-genres').innerText.replace(/\n/g, ' ')));
  console.log('facts        :', await p.evaluate(() => [...document.querySelectorAll('#detail-facts .fact')].map(x => x.querySelector('dt').textContent + '=' + x.querySelector('dd').innerText.replace(/\n/g, ',')).join(' ; ')));
  await p.screenshot({ path: __dirname + '/out/titles-and-filters-25-detail-movie.jpg', type: 'jpeg', quality: 72 });
  await key('ArrowDown'); console.log('down similar :', await f(), '| n', await p.evaluate(() => document.getElementById('detail-similar').children.length));
  await p.screenshot({ path: __dirname + '/out/titles-and-filters-25-detail-similar.jpg', type: 'jpeg', quality: 72 });
  const simName = await p.evaluate(() => document.activeElement.querySelector('.title').textContent); await key('Enter'); await sleep(600);
  console.log('open similar :', simName, '->', await p.evaluate(() => ui.detail.item.name), await f());
  await key('Escape'); await sleep(300); console.log('back         :', await p.evaluate(() => !!ui.detail), await f());
  // ---- series: watched marks, next unseen
  await p.evaluate(() => { switchTab('series', true); }); await sleep(1300);
  await p.evaluate(() => openDetail(data.series.items.find(i => /Dark/.test(i.name)))); await sleep(900);
  console.log('series btn   :', await p.evaluate(() => document.getElementById('detail-play').textContent), '| facts:', await p.evaluate(() => [...document.querySelectorAll('#detail-facts .fact dt')].map(x => x.textContent).join(',')));
  await key('ArrowDown'); console.log('seasons      :', await f()); await key('ArrowDown'); console.log('episodes     :', await f());
  await p.screenshot({ path: __dirname + '/out/titles-and-filters-25-detail-series.jpg', type: 'jpeg', quality: 72 });
  await p.keyboard.down('Enter'); await sleep(900); await p.keyboard.up('Enter'); await sleep(200);
  console.log('hold OK seen :', await p.evaluate(() => document.activeElement.className + ' num=' + document.activeElement.querySelector('.num').textContent + ' | btn ' + document.getElementById('detail-play').textContent + ' | toast ' + document.getElementById('toast').textContent));
  await p.evaluate(() => document.getElementById('detail-play').click()); await sleep(800);
  console.log('plays        :', await p.evaluate(() => player.item.name + ' E' + player.item.num));
  await p.evaluate(() => showOverlay('menu')); await sleep(200); console.log('menu         :', await p.evaluate(() => [...document.getElementById('player-menu').children].map(x => x.textContent).join(' | ')));
  // skip intro: a floating button (not a menu entry), only before INTRO_END; OK jumps there once
  await p.evaluate(() => { hideOverlay(); settings.skipIntro = false; __av.setPos(15000); }); await sleep(900); console.log('skip disabled:', await p.evaluate(() => 'shown=' + !document.getElementById('skip-intro').classList.contains('hidden'))); if (await p.evaluate(() => !document.getElementById('skip-intro').classList.contains('hidden'))) console.log('LASTERROR skip intro shown although turned off in settings'); await p.evaluate(() => { settings.skipIntro = true; });
  await p.evaluate(() => { hideOverlay(); __av.setPos(20000); }); await sleep(900);
  console.log('skip button  :', await p.evaluate(() => 'shown=' + !document.getElementById('skip-intro').classList.contains('hidden') + ' inMenu=' + menuButtons().some(b => b.id === 'skip')));
  await p.screenshot({ path: __dirname + '/out/titles-skip-intro.jpg', type: 'jpeg', quality: 70 });
  await p.keyboard.press('Enter'); await sleep(900);
  console.log('skip         :', await p.evaluate(() => JSON.stringify(__av.log.filter(l => l.name === 'seekTo').slice(-1)[0].args[0]) + ' shown=' + !document.getElementById('skip-intro').classList.contains('hidden') + ' overlay=' + ui.overlay));
  await p.evaluate(() => __av.setPos(30000)); await sleep(900); console.log('not again    :', await p.evaluate(() => 'shown=' + !document.getElementById('skip-intro').classList.contains('hidden')));
  await p.evaluate(() => showOverlay('menu')); await sleep(300);
  await p.evaluate(() => { player.pos = player.dur * 0.93; saveResume(); }); console.log('93% -> seen  :', await p.evaluate(() => JSON.stringify(Object.values(seen)[0].e)));
  await key('Escape'); await sleep(300); if (await p.evaluate(() => player.full)) { await key('Escape'); await sleep(500); } console.log('detail open  :', await p.evaluate(() => !!ui.detail + ' full=' + player.full)); console.log('after exit   :', await p.evaluate(() => document.getElementById('detail-play').textContent + ' | seen rows ' + document.querySelectorAll('#detail-episodes .ep.seen').length));
  await p.evaluate(() => { const l = document.getElementById('detail-episodes'); l.lastElementChild.focus(); }); await key('ArrowDown'); console.log('eps -> similar:', await f()); await key('ArrowUp'); console.log('similar up   :', await f());
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors) + (ui.lastError || '')));
  await b.close();
  if (errs.length) process.exit(1);
})();
