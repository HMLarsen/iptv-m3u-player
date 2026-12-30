// Disk cache: text records in parts, nothing rewritten when the provider answers the same, old records still read.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  // counts list writes and catalogue parses from the very start of each page
  await p.addInitScript(() => { window.__writes = []; window.__parses = 0; window.__applied = []; document.addEventListener('DOMContentLoaded', () => {
    const put = window.cachePutList; window.cachePutList = function (key) { window.__writes.push(key); return put.apply(this, arguments); };
    const apply = window.applyVod; window.applyVod = function (kind, items) { window.__applied.push(kind + ':' + items.length); return apply.apply(this, arguments); };
    const parse = window.parseApi; window.parseApi = function (buf) { if (buf.byteLength > 5000) window.__parses++; return parse.apply(this, arguments); };
  }, true); });
  const U = 'http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8');
  const ready = async () => { await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(4500); };
  const counts = () => p.evaluate(() => data.live.items.length + '/' + data.movies.items.length + '/' + data.series.items.length);
  const fail = msg => console.log('LASTERROR ' + msg);

  await p.goto(U); await ready();
  const cold = await counts();
  const keys = await p.evaluate(async () => { const db = await cacheOpen(); return new Promise(res => { const rq = db.transaction('kv').objectStore('kv').getAllKeys(); rq.onsuccess = () => res(rq.result.join(' ')); }); });
  const meta = await p.evaluate(async () => { const r = await cacheGet('movies'); return JSON.stringify({ n: r.n, hasItems: 'items' in r, rawSig: !!r.rawSig, part: typeof (await cacheGet('movies#0')) }); });
  console.log('cold         :', cold, '| writes', await p.evaluate(() => __writes.join(',')), '| big parses', await p.evaluate(() => __parses));
  console.log('stored       :', keys, '|', meta);
  if (!/"hasItems":false/.test(meta) || !/"part":"string"/.test(meta)) fail('lists are not stored as text parts');

  await p.goto(U); await ready();
  const warm = await counts(), writes = await p.evaluate(() => __writes.join(',')), parses = await p.evaluate(() => __parses);
  console.log('warm (same)  :', warm, '| writes', writes || 'none', '| big parses', parses);
  if (warm !== cold) fail('warm start shows a different catalogue');
  if (writes || parses) fail('an unchanged catalogue was parsed or written again');

  // hourly revalidation with nothing new: no parse, no write, no swap
  await p.evaluate(() => { stopVideo(); ui.lastRefresh = 0; return refreshCatalog(); }); await sleep(3500);
  console.log('refresh      :', await counts(), '| writes', (await p.evaluate(() => __writes.join(','))) || 'none', '| big parses', await p.evaluate(() => __parses));
  if (await p.evaluate(() => __writes.length + __parses)) fail('the refresh parsed or wrote an unchanged catalogue');

  // a record written by an older version (objects, no parts) is still read, then replaced
  await p.evaluate(async () => { const old = data.movies.raw.slice(0, 5).map(it => ({ kind: it.kind, key: it.key, id: it.id, name: it.name, logo: it.logo, cat: it.cat, added: it.added, order: it.order, ext: it.ext })); await cacheTx('readwrite', st => st.put({ sid: sourceId(), sig: 'old', items: old, at: 1 }, 'movies')); });
  await p.goto(U); await p.waitForFunction(() => data.movies.loaded, null, { timeout: 60000 });
  await sleep(6000); const first = await p.evaluate(() => +(__applied.find(x => x.indexOf('movies:') === 0) || '').split(':')[1]);
  const after = await p.evaluate(async () => { const r = await cacheGet('movies'); return data.movies.raw.length + ' record n=' + r.n + ' items=' + ('items' in r); });
  console.log('old record   :', 'shown first', first, '| then', after);
  if (first !== 5 || !/items=false/.test(after)) fail('old cache record not handled');

  // damaged record (a part missing): ignored, the list comes from the provider
  await p.evaluate(async () => { const db = await cacheOpen(); await new Promise(res => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').delete('series#0'); tx.oncomplete = res; }); });
  await p.goto(U); await ready();
  console.log('missing part :', await counts(), '| expected', cold);
  if (await counts() !== cold) fail('a damaged record broke the catalogue');

  // a store that never answers: the app opens all the same, with the lists from the provider
  await p.addInitScript(() => { IDBFactory.prototype.open = () => ({}); });
  const since = Date.now(); await p.goto(U); await p.waitForFunction(() => data.live.items.length > 0, null, { timeout: 30000 }).catch(() => {});
  const took = Date.now() - since; await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }).catch(() => {});
  console.log('no store     :', await counts(), '| expected', cold, '| channels after', Math.round(took / 1000), 's');
  if (await counts() !== cold || took > 15000) fail('a store that never answers keeps the app from opening');
  console.log('errs', errs, await p.evaluate(() => ui.lastError || ''));
  if (errs.length) fail(errs.join(' | '));
  await b.close();
})();
