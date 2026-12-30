// What the user did follows the title: the provider adds a version of it, takes one away, or brings in another title of the
// same name, and the favourites, stopping points, watched marks, chosen versions, recent channels and reminders stay with it.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const fail = msg => console.log('LASTERROR ' + msg);
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  const r = await p.evaluate(async () => {
    const out = {}; stopVideo();
    const entry = (kind, id, name, year, added) => plainName({ kind, key: kind[0] + id, id, name, logo: '', cat: 'Ação', cats: null, adult: false, added: added || id, year: year || '2020', ext: 'mp4', rating: '7', order: id, tmdb: '' });
    const film = (id, name, year, added) => entry('movie', id, name, year, added), show = (id, name) => entry('series', id, name);
    const chan = (id, name) => ({ kind: 'live', key: 'l' + id, id, name, logo: '', cat: 'Abertos', cats: null, epgId: '', order: id, adult: false });
    const put = async (kind, list) => { await applyVod(kind, list); return name => data[kind].items.find(i => i.name === name); };
    const other = film(90, 'Outro'), wipe = map => Object.keys(map).forEach(k => delete map[k]);
    const clean = () => { [favs.live, favs.movie, favs.series, later.movie, later.series, resume.movie, resume.series, watched, seen, credits, versionPref, qualityPref].forEach(wipe); recent = []; reminders = []; };
    // everything a film can have
    const mark = it => { favs.movie[it.key] = 1; watched[it.key] = 5; later.movie[it.key] = 6; resume.movie[it.key] = { pos: 60000, dur: 600000, t: 7 }; };
    const has = it => [isFav(it) ? 'fav' : '-', isWatched(it) ? 'watched' : '-', isLater(it) ? 'later' : '-', resumeOf(it) ? 'stop' : '-'].join(' ');
    const all = 'fav watched later stop', left = () => [favs.movie, later.movie, resume.movie, watched].map(m => Object.keys(m).length).join('');
    const say = (name, got, want) => { out[name] = got === want ? 'ok' : 'WRONG: ' + got + ' (expected ' + want + ')'; };

    clean();
    let at = await put('movies', [film(1, 'Alfa'), other]); mark(at('Alfa'));
    at = await put('movies', [film(1, 'Alfa'), film(2, 'Alfa [L]'), other]);
    say('a version came in', has(at('Alfa')) + ' ' + left() + ' ' + currentVariant(at('Alfa')).key, all + ' 1111 m1');
    toggleFav(at('Alfa'), true);
    at = await put('movies', [film(1, 'Alfa'), film(2, 'Alfa [L]'), other]);
    say('a favourite taken out stays out', has(at('Alfa')), '- watched later stop');
    at = await put('movies', [film(2, 'Alfa [L]'), other]);
    say('a version went away', has(at('Alfa')) + ' ' + at('Alfa').key, '- watched later stop m2');
    at = await put('movies', [film(1, 'Alfa'), film(2, 'Alfa [L]'), other]);
    say('and came back', has(at('Alfa')), '- watched later stop');

    // the provider takes the entry out and puts another in its place, with another number: the name says it is the same title
    clean(); await put('movies', [film(1, 'Teta', '2019'), film(8, 'Teta', '2001'), other]); mark(data.movies.items.find(i => i.name === 'Teta' && i.year === '2019'));
    await put('movies', [film(70, 'Teta', '2019'), film(8, 'Teta', '2001'), other]);
    say('an entry put in again', has(data.movies.items.find(i => i.key === 'm70')) + ' | ' + has(data.movies.items.find(i => i.key === 'm8')) + ' ' + left(), all + ' | - - - - 1111');

    // two versions, one marked in each (from an older app): both go to the title, the newest stopping point wins
    clean(); favs.movie.m1 = 1; resume.movie.m1 = { pos: 1, dur: 9, t: 1 }; resume.movie.m2 = { pos: 2, dur: 9, t: 2 }; watched.m2 = 3;
    at = await put('movies', [film(1, 'Beta'), film(2, 'Beta [L]')]);
    say('marks on both versions', has(at('Beta')) + ' ' + resumeOf(at('Beta')).pos + ' ' + currentVariant(at('Beta')).key + ' ' + left(), 'fav watched - stop 2 m2 1011');

    // another title of the same name, from another year: the key of the first gets its year, and back
    clean(); mark((await put('movies', [film(1, 'Gama', '2010', 100), film(2, 'Gama [L]', '2010', 200)]))('Gama'));
    const year = y => data.movies.items.find(i => i.name === 'Gama' && i.year === y);
    await put('movies', [film(3, 'Gama', '2024', 300), film(1, 'Gama', '2010', 100), film(2, 'Gama [L]', '2010', 200)]);
    say('another film of that name came in', has(year('2010')) + ' | ' + has(year('2024')), all + ' | - - - -');
    await put('movies', [film(1, 'Gama', '2010', 100), film(2, 'Gama [L]', '2010', 200)]);
    say('and went away', has(year('2010')), all);
    await put('movies', [film(3, 'Gama', '2024', 300), film(1, 'Gama', '2010', 100), film(2, 'Gama [L]', '2010', 200)]);
    await put('movies', [film(3, 'Gama', '2024', 300), film(4, 'Gama [L]', '2024', 300)]);
    say('only the other one stayed', has(year('2024')), '- - - -');
    await put('movies', [film(1, 'Gama', '2010', 100), film(3, 'Gama', '2024', 300)]);
    say('nothing was lost meanwhile', has(year('2010')) + ' | ' + has(year('2024')), all + ' | - - - -');

    // a version chosen by hand stays chosen when the key changes
    clean(); at = await put('movies', [film(1, 'Zeta', '2010'), film(2, 'Zeta [L]', '2010')]); versionPref[at('Zeta').key] = 'm2';
    await put('movies', [film(1, 'Zeta', '2010'), film(2, 'Zeta [L]', '2010'), film(3, 'Zeta', '2024', 900)]);
    say('the version chosen', currentVariant(data.movies.items.find(i => i.name === 'Zeta' && i.variants)).key, 'm2');

    // two films of one name and one year, each with versions of its own: two titles, two keys, and each keeps what it has
    clean(); const eco = (id, name, tmdb) => Object.assign(film(id, name), { tmdb: String(tmdb) }), ecos = () => data.movies.items.filter(i => i.name === 'Eco' && i.variants);
    await put('movies', [eco(3, 'Eco', 222), eco(4, 'Eco [L]', 222), eco(1, 'Eco', 111), eco(2, 'Eco [L]', 111)]);
    const own = () => ecos().map(i => i.variants.map(v => v.item.id).sort().join('+') + (getIndex(data.movies.items).byKey[i.key] === i ? '' : ' OPENS THE OTHER') + (isFav(i) ? ' fav' : '')).sort().join(' | ');
    favs.movie[ecos().find(i => i.id === 3 || i.id === 4).key] = 1;
    say('two films of one name and year', own(), '1+2 | 3+4 fav');
    await put('movies', [eco(1, 'Eco', 111), eco(2, 'Eco [L]', 111), eco(3, 'Eco', 222), eco(4, 'Eco [L]', 222)]);
    say('in another order', own(), '1+2 | 3+4 fav');
    await put('movies', [eco(3, 'Eco', 222), eco(4, 'Eco [L]', 222)]);
    say('one of the two went away', own(), '3+4 fav');

    // series: episodes watched, the stopping points of each one, the credits learned
    clean(); at = await put('series', [show(1, 'Delta')]); let s = at('Delta');
    favs.series[s.key] = 1; seen[s.key] = { t: 5, e: { 11: 1, 12: 1 } }; credits[s.key] = { t: 5, s: { 1: 60 }, l: '1' }; resume.series[s.key] = { ep: 13, season: '1', num: 3, pos: 60000, dur: 600000, t: 5, p: { 13: [60, 600] } };
    const ser = it => [isFav(it) ? 'fav' : '-', isSeen(it.key, 11) && isSeen(it.key, 12) ? 'seen' : '-', resumeOf(it) && epPart(it.key, 13) ? 'stop' : '-', credits[it.key] ? 'credits' : '-', currentVariant(it).key].join(' ');
    at = await put('series', [show(1, 'Delta'), show(2, 'Delta 4K')]);
    say('a series got a version', ser(at('Delta')), 'fav seen stop credits s1');
    at = await put('series', [show(1, 'Delta')]);
    say('and lost it', ser(at('Delta')), 'fav seen stop credits s1');

    // another version of a series has episodes with other ids: the button goes on from the season and the number
    clean(); const eps = (from, n) => Array.from({ length: n }, (x, i) => ({ id: from + i, num: i + 1 })), page = { item: at('Delta'), seasonKeys: ['1', '2'], seasons: { 1: eps(500, 4), 2: eps(600, 6) } };
    const goes = stop => { resume.series[page.item.key] = Object.assign({ ep: 13, season: '2', num: 3, pos: 60000, dur: 600000, t: 5, p: {} }, stop); const n = nextToWatch(page); return [n.season, n.num, n.pos].join(); };
    say('a version with other episodes: stopped halfway', goes({}), '2,3,60000');
    say('...with that one finished', goes({ pos: 0 }), '2,4,0');
    say('...finished with the season', goes({ season: '1', num: 4, pos: 0 }), '2,1,0');
    say('...and with a place that it does not have', goes({ season: '7', num: 1 }), '1,1,0');

    // channels: a quality more, one less, and the option that does not group them
    clean(); const chans = list => { data.live.raw = list; rebuildLive(); return name => data.live.items.find(i => i.name === name); };
    const soon = Date.now() + 3600000, dress = c => { favs.live[c.key] = 1; recent = [c.key]; reminders = [{ k: c.key, name: c.name, title: 'x', start: soon }]; saveJson(LS_LAST, { cat: CAT_ALL, key: c.key }); };
    const live = c => [isFav(c) ? 'fav' : '-', recent[0] === c.key ? 'recent' : '-', hasReminder(c.key, soon) ? 'reminder' : '-', loadJson(LS_LAST, {}).key === c.key ? 'last' : '-', Object.keys(favs.live).length].join(' ');
    const every = 'fav recent reminder last 1';
    let ch = chans([chan(1, 'Canal X FHD'), chan(9, 'Nove')]); dress(ch('Canal X FHD'));
    ch = chans([chan(1, 'Canal X FHD'), chan(2, 'Canal X HD'), chan(9, 'Nove')]);
    say('a channel got a quality', live(ch('Canal X')), every);
    toggleFav(ch('Canal X'), true); ch = chans([chan(1, 'Canal X FHD'), chan(2, 'Canal X HD'), chan(9, 'Nove')]);
    say('a channel taken out of the favourites stays out', isFav(ch('Canal X')) + '', 'false');
    toggleFav(ch('Canal X')); ch = chans([chan(2, 'Canal X HD'), chan(9, 'Nove')]);
    say('a channel lost a quality', live(ch('Canal X HD')), every);
    chans([chan(1, 'Canal X FHD'), chan(2, 'Canal X HD'), chan(9, 'Nove')]); qualityPref['g:canal x'] = 'l2';
    settings.group = false; ch = chans(data.live.raw);
    say('qualities apart: the one in use has them', live(ch('Canal X HD')), every);
    settings.group = true; ch = chans(data.live.raw);
    say('and together again', live(ch('Canal X')) + ' ' + currentVariant(ch('Canal X')).key, every + ' l2');

    clean(); ch = chans([chan(1, 'Canal X FHD'), chan(9, 'Nove')]); dress(ch('Canal X FHD'));
    const before = data.live.raw; data.live.raw = [chan(50, 'Canal X HD'), chan(9, 'Nove')]; rebuildLive(before);
    say('a channel put in again', live(data.live.items[0]) + ' ' + data.live.items[0].key, every + ' l50');
    chans([chan(50, 'Canal X HD'), chan(51, 'Canal X FHD'), chan(9, 'Nove')]);

    // the account opened as an M3U file for lack of the API: other names, for a while; nothing moves to them
    data.source = { type: 'm3u', standIn: true };
    chans([Object.assign(chan(1, 'Canal X FHD'), { key: 'uabc' })]);
    const kept = Object.keys(favs.live).join();
    data.source = { type: 'xtream' }; ch = chans([chan(1, 'Canal X FHD'), chan(2, 'Canal X HD')]);
    say('a stand-in list', kept + ' ' + live(ch('Canal X')), 'g:canal x ' + every);
    return out;
  });
  Object.keys(r).forEach(k => { if (r[k] !== 'ok') fail(k + ': ' + r[k]); });

  // Random catalogues, refreshed again and again: versions come and go (an entry replaced by another at once, too), new titles
  // come in, some of the same name, and the user marks and unmarks. What is marked stays on its title, and on no other.
  for (const seed of [1, 2]) {
    const wrong = await p.evaluate(async seed => {
      let s = seed * 7919 + 13; const rnd = n => { s = (s * 1103515245 + 12345) & 0x7fffffff; return Math.floor(s / 0x7fffffff * n) % n; };
      const WORDS = ['Noite', 'Sombra', 'Rio', 'Fogo', 'Vento', 'Lua', 'Sol', 'Mar', 'Casa', 'Tempo', 'Duna', 'Ponte'], TAGS = ['', ' [L]', ' 4K', ' [L] 4K', ' Dublado'];
      const maps = [favs.movie, watched, resume.movie, later.movie, versionPref], titles = [], want = new Map(), wrong = [];
      maps.forEach(m => Object.keys(m).forEach(k => delete m[k]));
      let id = 100, clock = 1000;
      const version = t => { const free = TAGS.filter(g => !t.v.some(v => v.tag === g)); if (free.length) t.v.push({ id: ++id, tag: free[rnd(free.length)], added: ++clock }); };
      const title = () => {
        const name = WORDS[rnd(12)] + ' ' + WORDS[rnd(12)] + (rnd(3) ? ' ' + rnd(40) : ''), year = String(2000 + rnd(24));
        if (titles.some(t => t.name === name && t.year === year)) return;
        titles.push({ name, year, tmdb: rnd(2) ? String(5000 + id) : '', v: [], n: titles.length }); version(titles[titles.length - 1]);
      };
      const list = () => {
        const out = [];
        titles.forEach(t => t.v.forEach(v => out.push(Object.assign(plainName({ kind: 'movie', key: 'm' + v.id, id: v.id, name: t.name + v.tag, logo: '', cat: 'Ação', cats: null, adult: false, added: v.added, year: t.year, ext: 'mp4', rating: '7', order: out.length, tmdb: t.tmdb }), { of: t.n }))));
        for (let i = out.length - 1; i > 0; i--) { const j = rnd(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
        return out;
      };
      const titleOf = it => (it.variants ? it.variants[0].item : it).of;
      for (let i = 0; i < 160; i++) title();
      for (let round = 0; round < 25; round++) {
        await applyVod('movies', list());
        const items = data.movies.items, keys = new Set(items.map(i => i.key));
        if (keys.size !== items.length) wrong.push('two titles with one key');
        items.forEach(it => {
          const w = want.get(titleOf(it)) || [false, false, false, false], got = maps.slice(0, 4).map(m => !!m[it.key]);
          if (got.join() !== w.join()) wrong.push('round ' + round + ', ' + it.name + ' ' + it.year + ' (' + it.key + '): ' + got + ', expected ' + w);
        });
        maps.slice(0, 4).forEach(m => Object.keys(m).forEach(k => { if (!keys.has(k)) wrong.push('left behind: ' + k); }));
        for (let i = 0; i < 6; i++) {
          const it = items[rnd(items.length)], what = rnd(4), w = (want.get(titleOf(it)) || [false, false, false, false]).slice();
          w[what] = !w[what]; want.set(titleOf(it), w);
          if (w[what]) maps[what][it.key] = what === 2 ? { pos: 60000, dur: 9e6, t: ++clock } : ++clock; else delete maps[what][it.key];
        }
        for (let i = 0; i < 25; i++) { const t = titles[rnd(titles.length)]; if (rnd(2)) version(t); else if (t.v.length > 1) t.v.splice(rnd(t.v.length), 1); }
        for (let i = 0; i < 4; i++) title();
      }
      return wrong;
    }, seed);
    if (wrong.length) fail('random catalogues, seed ' + seed + ': ' + wrong.length + ' wrong, the first: ' + wrong.slice(0, 3).join(' | '));
  }
  if (errs.length) fail('page errors: ' + errs.join(' | '));
  console.log('regroup', Object.keys(r).filter(k => r[k] === 'ok').length + ' of ' + Object.keys(r).length);
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
