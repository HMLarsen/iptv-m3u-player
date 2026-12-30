const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8')); await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(300);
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
  console.log('chips        :', await p.evaluate(() => document.getElementById('sh-kicker').textContent + ' || ' + document.getElementById('sh-meta').innerText.replace(/\n/g, ' | ')));
  console.log('facts        :', await p.evaluate(() => [...document.querySelectorAll('#sh-facts .row, #sh-facts .top > div')].map(x => x.querySelector('dt').textContent + '=' + x.querySelector('dd').innerText.replace(/\n/g, ',')).join(' ; ')));
  await p.screenshot({ path: __dirname + '/out/titles-and-filters-25-detail-movie.jpg', type: 'jpeg', quality: 72 });
  await key('ArrowDown', 2); console.log('down similar :', await f(), '| n', await p.evaluate(() => document.getElementById('sh-more').children.length));
  await p.screenshot({ path: __dirname + '/out/titles-and-filters-25-detail-similar.jpg', type: 'jpeg', quality: 72 });
  const simName = await p.evaluate(() => document.activeElement.querySelector('.t').textContent); await key('Enter'); await sleep(600);
  console.log('open similar :', simName, '->', await p.evaluate(() => ui.detail.item.name), await f());
  await key('Escape'); await sleep(300); console.log('back         :', await p.evaluate(() => !!ui.detail), await f());
  // title page: watched before favourite, versions listed once (beside the year, the one in use filled)
  const page = await p.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    closeDetail(); switchTab('movies', true); await wait(400);
    const it = getIndex(data.movies.items).visible.filter(i => i.variants)[0]; openDetail(it); await wait(900);
    const btns = [...document.querySelectorAll('#sh-act button')].filter(isVisible).map(b => b.id);
    const facts = [...document.querySelectorAll('#sh-facts dt')].map(d => d.textContent);
    const hero = document.getElementById('sh-vers'), facts_ = document.getElementById('sh-facts');
    return { btns, facts, versions: hero.querySelectorAll('b').length, on: hero.querySelectorAll('.on').length, fits: facts_.getBoundingClientRect().bottom <= facts_.parentNode.getBoundingClientRect().bottom + 1 };
  });
  console.log('title page   :', JSON.stringify(page));
  if (page.btns[0] !== 'sh-play' || !page.btns.includes('sh-watched') || !page.btns.includes('sh-ver') || page.btns.includes('sh-fav')) console.log('LASTERROR title page: buttons in the row (the favourite is the star beside the title)');
  // the star: beside the title, Up from the buttons, Down back to them; the poster on the left of every text, at the three sizes
  for (const sc of [0, 1, 2]) for (const kind of ['movies', 'series']) {
    const g = await p.evaluate(async a => { const wait = ms => new Promise(r => setTimeout(r, ms)), box = id => document.getElementById(id).getBoundingClientRect();
      settings.uiScale = a[0]; applyUiScale(); closeDetail(); openDetail(getIndex(data[a[1]].items).visible.filter(i => i.variants)[0]); await wait(700);
      const poster = box('sh-poster-box'), star = box('sh-fav'), title = box('sh-title'), act = box('sh-act'), bar = box('sh-tabs');
      document.getElementById('sh-play').focus(); move('up'); const up = document.activeElement.id; move('down'); const down = document.activeElement.id;
      return { up, down, star: star.left >= title.right && star.left - title.right < 60 && star.top < title.bottom && star.bottom > title.top, text: document.getElementById('sh-fav').textContent.length,
        left: ['sh-title', 'sh-meta', 'sh-plot', 'sh-act'].every(id => box(id).left > poster.right + 10), end: Math.round(Math.abs(poster.bottom - act.bottom)), over: poster.bottom < bar.top }; }, [sc, kind]);
    console.log('hero ' + kind + ' ' + sc + ':', JSON.stringify(g));
    if (g.up !== 'sh-fav' || !/^sh-(play|watched|ver|trailer)$/.test(g.down) || !g.star || g.text !== 1 || !g.left || g.end > 6 || !g.over) console.log('LASTERROR title page: star or poster out of place (' + kind + ', size ' + sc + ')');
  }
  await p.evaluate(async () => { settings.uiScale = 0; applyUiScale(); closeDetail(); switchTab('movies', true); openDetail(getIndex(data.movies.items).visible.filter(i => i.variants)[0]); await new Promise(r => setTimeout(r, 700)); });
  // genres: a list that sends them in English shows the Portuguese names of the title's categories; nothing is translated
  const gen = await p.evaluate(() => { const of = (genre, cats) => genreNames({ genre, cats: cats.reduce((o, c) => Object.assign(o, { [c]: true }), {}) }, null, 4).join('+');
    return [of('Action & Adventure, Drama', ['Séries | Ação e Aventura', 'Séries | Legendadas', 'Netflix']), of('Sci-Fi & Fantasy', ['Séries | Lançamentos 2026', 'Netflix']), of('Ação, Drama', ['Filmes | Comédia']), of('Comedy', ['Filmes de Comédia'])]; });
  console.log('genres       :', JSON.stringify(gen));
  if (gen.join(' | ') !== 'Drama+Ação e Aventura | Sci-Fi & Fantasy | Ação+Drama | Comédia') console.log('LASTERROR genres: Portuguese names of the list first, never a translation');
  if (page.facts.includes('Versões') || page.versions < 2 || page.on !== 1) console.log('LASTERROR title page: versions belong only to the line under the title');
  if (!page.fits) console.log('LASTERROR title page: the card of details does not fit');
  // fullscreen: the clock is on the right for a film, an episode and a channel, at the three sizes
  for (const sc of [0, 1, 2]) for (const kind of ['film', 'live']) {
    const c = await p.evaluate(async a => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      settings.uiScale = a[0]; applyUiScale();
      if (a[1] === 'film') document.getElementById('sh-play').click();
      else { closeDetail(); switchTab('live', true); const list = getIndex(data.live.items).visible; playItem(list[0], { full: true, list }); }
      await wait(1200); showOverlay('bar'); await wait(200);
      const r = document.getElementById('player-clock').getBoundingClientRect();
      const res = { right: Math.round(innerWidth - r.right), left: Math.round(r.left), text: document.getElementById('player-clock').textContent };
      hideOverlay(); exitFullscreen(); stopVideo(); await wait(300); return res;
    }, [sc, kind]);
    console.log('clock ' + kind + ' size ' + sc + ':', JSON.stringify(c));
    if (!(c.right >= 0 && c.right < 140 && c.left > 960 && /\d\d:\d\d/.test(c.text))) console.log('LASTERROR fullscreen clock is not on the right (' + kind + ', size ' + sc + ')');
    if (kind === 'live') await p.evaluate(async () => { switchTab('movies', true); await new Promise(r => setTimeout(r, 300)); openDetail(getIndex(data.movies.items).visible.filter(i => i.variants)[0]); await new Promise(r => setTimeout(r, 700)); });
  }
  await p.evaluate(() => { settings.uiScale = 0; applyUiScale(); closeDetail(); });
  console.log('errs', errs, await p.evaluate(() => JSON.stringify(__av.errors) + (ui.lastError || '')));
  // ---- a film with one version only still says what that version is (subtitled, FHD...), and has nothing to choose
  const only = await p.evaluate(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); switchTab('movies', true); await wait(500);
    const it = data.movies.items.find(x => !x.variants && x.v), keep = it.v; it.v = Object.assign({}, keep, { audio: 'leg', res: 3 });   // as if the provider had named it "... FHD [L]"
    openDetail(it); await wait(600); const out = { text: [...document.querySelectorAll('#sh-vers b')].map(x => x.textContent).join(' '), button: isVisible(document.getElementById('sh-ver')) };
    closeDetail(); it.v = keep; return out; });
  console.log('one version  :', JSON.stringify(only));
  if (!/LEG/.test(only.text) || !/FHD/.test(only.text) || only.button) console.log('LASTERROR single version: its label, and no button to choose');
  // ---- the main button of a film is as wide as its text ("Assistir", "Continuar · faltam ..."), at the three sizes
  for (const size of [0, 1, 2]) for (const part of [false, true]) {
    const room = await p.evaluate(async ([size, part]) => { settings.uiScale = size; applyUiScale(); const it = data.movies.items.find(x => !x.variants); delete resume.movie[it.key]; if (part) resume.movie[it.key] = { pos: 1800000, dur: 7200000, t: Date.now() };
      openDetail(it); await new Promise(r => setTimeout(r, 300)); const el = $('sh-play'), k = uiScale(), box = el.getBoundingClientRect(), t = document.createRange(); t.selectNodeContents(el); const r = t.getBoundingClientRect();
      const out = { text: el.textContent, left: Math.round((r.left - box.left) / k), right: Math.round((box.right - r.right) / k) }; closeDetail(); delete resume.movie[it.key]; return out; }, [size, part]);
    if (Math.abs(room.left - room.right) > 6 || room.right > 40) console.log('LASTERROR main button of a film wider than its text', size, JSON.stringify(room));
  }
  await b.close();
  if (errs.length) process.exit(1);
})();
