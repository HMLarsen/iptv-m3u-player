// What the user builds on a list (favourites, progress, recent...) belongs to that list alone.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  const list = host => 'http://' + host + ':8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8';
  const A = list('localhost'), B = list('127.0.0.1');   // same mock, two identities (the server is part of it)
  const page = url => 'http://localhost:8765/' + (url ? '?url=' + encodeURIComponent(url) : '');
  const ready = async () => { await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500); };
  const fail = msg => console.log('LASTERROR ' + msg);
  const state = () => p.evaluate(() => ({ id: LIST_ID, favs: Object.keys(favs.live).length, film: Object.keys(resume.movie).length, recent: recent.length,
    keys: Object.keys(localStorage).filter(k => /favs|resume|recent/.test(k)).sort().join(' ') }));

  // list A: seeded favourites, plus a stopping point and a recent channel
  await p.goto(page(A)); await ready();
  const a1 = await p.evaluate(() => { const film = data.movies.items[0]; resume.movie[film.key] = { pos: 60, dur: 6000, t: 1 }; saveJson(LS_RESUME, resume);
    recent = [data.live.items[0].key]; saveJson(LS_RECENT, recent); favs.live[data.live.items[3].key] = 1; saveJson(LS_FAVS, favs);
    return { id: LIST_ID, favs: Object.keys(favs.live).length, key: LS_FAVS, bare: localStorage.getItem('mugarIptv.favs'), seed: localStorage.getItem(LS_SEED) }; });
  if (!/^[0-9a-f]{12}$/.test(a1.id) || a1.key !== 'mugarIptv.favs@' + a1.id || a1.bare !== null || !a1.favs) fail('list A keys: ' + JSON.stringify(a1));
  if (/teste|segredo|localhost/.test(a1.key)) fail('a storage key shows the login or the server');

  // list B: nothing of A, and the starter favourites are not given a second time
  await p.goto(page(B)); await ready();
  const b1 = await state();
  if (b1.id === a1.id || b1.favs !== 0 || b1.film !== 0 || b1.recent !== 0) fail('list B starts with data of A: ' + JSON.stringify(b1));
  await p.evaluate(() => { favs.live[data.live.items[7].key] = 1; saveJson(LS_FAVS, favs); });

  // back to A: everything is there; B kept its own
  await p.goto(page(A)); await ready();
  const a2 = await state();
  if (a2.id !== a1.id || a2.favs !== a1.favs || a2.film !== 1 || a2.recent !== 1) fail('list A lost its data: ' + JSON.stringify(a2));
  await p.goto(page(B)); await ready();
  const b2 = await state();
  if (b2.favs !== 1) fail('list B lost its favourite: ' + JSON.stringify(b2));

  // the provider's new address (same login), or another account on the same server: a list new to this TV starts with what the
  // user has in the one in use. Another provider starts from nothing, and a list that has something of its own keeps it.
  const moved = await p.evaluate(() => {
    const at = (host, user, pass) => 'http://' + host + '/get.php?username=' + user + '&password=' + pass + '&type=m3u_plus', mine = localStorage.getItem(LS_FAVS), kept = u => localStorage.getItem(listKey('mugarIptv.favs', listIdOf(u)));
    const url = localStorage.getItem(LS_URL), out = {}, tries = { address: at('novo.exemplo:8080', 'teste', 'segredo'), account: at('127.0.0.1:8080', 'outra', 'conta'), other: at('novo.exemplo', 'outra', 'conta'), half: at('novo.exemplo:81', 'teste', 'outra') };
    Object.keys(tries).forEach(k => { carryOver(tries[k]); out[k] = kept(tries[k]) === mine; });
    localStorage.setItem(listKey('mugarIptv.favs', listIdOf(tries.address)), '{"own":1}'); carryOver(tries.address); out.own = kept(tries.address) === '{"own":1}';
    Object.keys(tries).forEach(k => LIST_KEYS.forEach(base => localStorage.removeItem(listKey(base, listIdOf(tries[k])))));
    return Object.assign(out, { url: localStorage.getItem(LS_URL) === url });
  });
  if (!moved.address || !moved.account || moved.other || moved.half || !moved.own || !moved.url) fail('a new address of the same provider: ' + JSON.stringify(moved));

  // the same account with another password is the same list
  const same = await p.evaluate(u => [listIdOf(u), listIdOf(u.replace('segredo', 'outra')), listIdOf(u.replace('teste', 'outro')), listIdOf('nonsense')], B);
  if (same[0] !== same[1] || same[0] === same[2] || same[3] !== 'none') fail('identity: ' + same.join(' '));

  // the backup carries every list and never the address; a backup from before the split goes to the list in use
  const bk = await p.evaluate(() => { const text = backupText(), doc = JSON.parse(text);
    const old = JSON.stringify({ app: 'mugar-iptv', v: 1, data: { 'mugarIptv.favs': JSON.stringify({ live: { x: 1, y: 1, z: 1 }, movie: {}, series: {} }), 'mugarIptv.favs@zzzzzz': JSON.stringify({ live: { q: 1 }, movie: {}, series: {} }), 'mugarIptv.pin@abc': '"1"', 'mugarIptv.playlistUrl': '"http://evil"' } });
    const url = localStorage.getItem(LS_URL), applied = backupApply(old);
    return { lists: Object.keys(doc.data).filter(k => /^mugarIptv\.favs@/.test(k)).length, leak: /segredo|get\.php|playlistUrl/.test(text), applied,
      mine: Object.keys(JSON.parse(localStorage.getItem(LS_FAVS)).live).join(''), other: !!localStorage.getItem('mugarIptv.favs@zzzzzz'), bare: localStorage.getItem('mugarIptv.favs'),
      pin: localStorage.getItem('mugarIptv.pin@abc'), url: localStorage.getItem(LS_URL) === url }; });
  if (bk.lists !== 2 || bk.leak || !bk.applied || bk.mine !== 'xyz' || !bk.other || bk.bare !== null || bk.pin !== null || !bk.url) fail('backup: ' + JSON.stringify(bk));

  // data from before the split (bare keys) is adopted by the list in use, once
  await p.evaluate(() => { Object.keys(localStorage).filter(k => /@/.test(k)).forEach(k => localStorage.removeItem(k)); localStorage.removeItem(LS_LISTS);
    localStorage.setItem('mugarIptv.favs', JSON.stringify({ live: { old1: 1, old2: 1 }, movie: {}, series: {} })); });
  await p.goto(page(A)); await ready();
  const mig = await p.evaluate(() => ({ favs: Object.keys(favs.live).filter(k => /^old/.test(k)).length, bare: localStorage.getItem('mugarIptv.favs'), fresh: freshInstall() }));
  if (mig.favs !== 2 || mig.bare !== null || mig.fresh) fail('old data not adopted: ' + JSON.stringify(mig));

  // only the lists used most recently keep their data
  await p.evaluate(() => { const lists = JSON.parse(localStorage.getItem(LS_LISTS)); for (let i = 1; i <= 5; i++) { lists['old' + i] = i; localStorage.setItem('mugarIptv.favs@old' + i, '{}'); } localStorage.setItem(LS_LISTS, JSON.stringify(lists)); });
  await p.reload(); await ready();
  const kept = await p.evaluate(() => ({ n: Object.keys(JSON.parse(localStorage.getItem(LS_LISTS))).length, cap: LISTS_KEPT, gone: localStorage.getItem('mugarIptv.favs@old1') === null && localStorage.getItem('mugarIptv.favs@old2') === null, stays: localStorage.getItem('mugarIptv.favs@old5') !== null, mine: localStorage.getItem(LS_FAVS) !== null }));
  if (kept.n !== kept.cap || !kept.gone || !kept.stays || !kept.mine) fail('oldest lists not dropped: ' + JSON.stringify(kept));

  // opening another list from inside the app starts it again for that list
  await p.goto(page('')); await p.waitForFunction(() => typeof openSource === 'function'); await sleep(500);
  await p.evaluate(u => { localStorage.setItem(LS_URL, u); }, A);
  await p.goto(page('')); await ready();
  const before = await p.evaluate(() => LIST_ID);
  // started from a timer, so the page is free when it reloads (an evaluate still running at that moment fails on slower machines)
  await Promise.all([p.waitForNavigation({ timeout: 60000 }), p.evaluate(u => { setTimeout(() => openSource(u), 0); }, B)]);
  await ready();
  const after = await p.evaluate(() => ({ id: LIST_ID, saved: listIdOf(localStorage.getItem(LS_URL)) }));
  if (before === after.id || after.id !== after.saved || after.id !== b1.id) fail('changing list inside the app: ' + before + ' -> ' + JSON.stringify(after));

  if (errs.length) fail('page errors: ' + errs.join(' | '));
  console.log('per-list', JSON.stringify({ a: a1.id, b: b1.id, kept: kept.n }));
  await b.close();
})();
