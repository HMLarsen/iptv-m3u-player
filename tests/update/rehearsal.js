// An update on the TV, rehearsed: the tool uninstalls the app before it installs the new one, so everything the app kept
// is gone but its copies in "documents". For each older version: that version runs and gets its data (favourites,
// stopping points, watched marks, "Assistir depois", reminders, settings), it is "uninstalled", today's app starts with
// the same list, and what came back is compared. Nothing may be lost (the owner's rule).
//   npm run test:update                 from a few versions of the past
//   npm run test:update 3.12.3 3.16.2   from these
// The old versions come out of git, so it needs the whole history (not run on GitHub).
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.join(__dirname, '..', '..'), PORT = 8774;
const VERSIONS = process.argv.slice(2).length ? process.argv.slice(2) : ['3.9.6', '3.12.3', '3.14.1', '3.15.1', '3.16.2', '3.17.1'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const git = (...args) => execFileSync('git', args, { cwd: ROOT, maxBuffer: 1 << 28 });
const versionAt = commit => (/<widget[^>]* version="([^"]+)"/.exec(git('show', commit + ':app/config.xml').toString()) || [])[1];

// the last commit of each version, newest first
function history() {
  const found = new Map();
  for (const commit of git('log', '--format=%h', '--', 'app').toString().trim().split('\n')) { const v = versionAt(commit); if (!found.has(v)) found.set(v, commit); }
  return found;
}
function checkout(commit, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const tar = path.join(dir, 'app.tar');
  fs.writeFileSync(tar, git('archive', commit, 'app', 'tests'));
  execFileSync('tar', ['xf', tar, '-C', dir]); fs.rmSync(tar);
}
const servers = [];
process.setMaxListeners(60);   // each browser opened adds one
process.on('exit', () => servers.forEach(child => child.kill()));   // one left behind, after an error, would answer for the next version
async function serve(root) {
  const child = spawn(process.execPath, [path.join(root, 'tests', 'ui', 'server.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(PORT) }) });
  servers.push(child);
  await sleep(900);
  return child;
}
const SITE = 'http://localhost:' + PORT, APP = SITE + '/?url=' + encodeURIComponent(SITE + '/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8');
const ready = page => page.waitForFunction(() => typeof data === 'object' && data.movies.loaded && data.series.loaded, null, { timeout: 60000 });   // (the app starts again when the copy comes back)

// in the page of the old version: a user's data, written by the app's own functions
async function use() {
  const wait = ms => new Promise(r => setTimeout(r, ms)), now = Date.now();
  const films = getIndex(data.movies.items).visible, tv = getIndex(data.live.items).visible, series = getIndex(data.series.items).visible;
  tv.slice(5, 45).forEach((x, i) => { if (i % 3 === 0) favs.live[x.key] = 1; });
  films.slice(0, 60).forEach((x, i) => {
    if (i % 5 === 0) favs.movie[x.key] = 1;
    if (i % 4 === 0) resume.movie[x.key] = { pos: 6e5 + i, dur: 6e6, t: now - i * 1000 };
    if (i % 7 === 0) setWatched(x, true);
  });
  series.slice(0, 20).forEach((x, i) => {
    if (i % 3 === 0) favs.series[x.key] = 1;
    if (i % 4 === 1) resume.series[x.key] = { ep: '1', season: '1', num: 1, pos: 3e5, dur: 2.4e6, t: now - i * 1000, p: { 1: [300, 2400] } };
  });
  saveJson(LS_FAVS, favs); saveJson(LS_RESUME, resume);
  const twin = films.find(x => x.variants), many = tv.find(x => x.variants);
  versionPref[twin.key] = twin.variants[1].item.key; saveJson(LS_VERSION, versionPref); qualityPref[many.key] = many.variants[1].item.key; saveJson(LS_QUALITY, qualityPref);
  setSeen(series[2].key, ['11', '12', '13'], true);
  if (typeof toggleLater === 'function') { toggleLater(films[21]); toggleLater(films[33]); toggleLater(series[4]); }
  recent = tv.slice(0, 5).map(x => x.key); saveJson(LS_RECENT, recent);
  reminders = [{ key: tv[7].key, name: tv[7].name, title: 'Jogo', start: now + 864e5, stop: now + 9e7 }]; saveJson(LS_REMIND, reminders);
  settings.uiScale = 2; settings.aspect = 1; saveSettings();
  await wait(300); backupWrite(); await wait(600);
}
// in the page: every record as stored, and how many titles of each list the screens show
function look() {
  const record = name => { const key = Object.keys(localStorage).find(k => k.split('@')[0] === 'mugarIptv.' + name); return key ? JSON.parse(localStorage.getItem(key)) : null; };
  const count = (kind, map) => pickByKeys(getIndex(data[kind].items), map || {}).length;
  const out = { version: VERSION, shown: { channels: count('live', favs.live), films: count('movies', favs.movie), series: count('series', favs.series), goOnFilms: count('movies', resume.movie), goOnSeries: count('series', resume.series) } };
  ['favs', 'resume', 'watched', 'seen', 'later', 'recent', 'reminders', 'credits', 'searches', 'settings', 'quality'].forEach(name => { out[name] = record(name); });
  if (LIST_KEYS.includes('mugarIptv.version')) out.chosen = record('version');   // the version chosen of a title: in the copy since 3.19.2
  return out;
}
// everything `was` had is in `is`, unchanged (the new version may have more)
function lost(was, is, at) {
  if (was === null || typeof was !== 'object') return was === is ? [] : [at + ': ' + JSON.stringify(was) + ' is now ' + JSON.stringify(is)];
  if (!is || typeof is !== 'object') return [at + ' is gone'];
  return [].concat(...Object.keys(was).map(k => lost(was[k], is[k], at + '.' + k)));
}

(async () => {
  const commits = history(), mock = fs.readFileSync(path.join(ROOT, 'tests', 'ui', 'avmock.js'), 'utf8'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mugar-update-'));
  let bad = 0;
  for (const version of VERSIONS) {
    if (!commits.has(version)) { console.log('FAIL   ' + version + ' is not in the history'); bad++; continue; }
    const dir = path.join(tmp, version); checkout(commits.get(version), dir);
    let server = await serve(dir);
    const tv = await chromium.launchPersistentContext(path.join(dir, 'profile'), { viewport: { width: 1920, height: 1080 } }), page = tv.pages()[0], errors = [];
    await tv.addInitScript(mock);
    await page.goto(APP); await ready(page); await sleep(1500);
    await page.evaluate(use);
    const was = await page.evaluate(look);
    await page.goto(SITE + '/img/x.svg');   // uninstalled: only "documents" stays (the mock keeps it under __fs)
    await page.evaluate(async () => { const keep = localStorage.getItem('__fs'); localStorage.clear(); localStorage.setItem('__fs', keep); await new Promise(done => { const q = indexedDB.deleteDatabase('mugar-iptv'); q.onsuccess = q.onerror = q.onblocked = done; }); });
    server.kill(); await sleep(400); server = await serve(ROOT);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(APP); await ready(page); await sleep(5000); await ready(page);
    const is = await page.evaluate(look), wrong = lost(Object.assign({}, was, { version: is.version }), is, '').concat(errors);
    console.log((wrong.length ? 'FAIL   ' : 'ok     ') + was.version + ' -> ' + is.version + '  ' + JSON.stringify(is.shown) + (wrong.length ? '\n  ' + wrong.slice(0, 12).join('\n  ') : ''));
    if (wrong.length) bad++;
    await tv.close(); server.kill(); await sleep(300);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(bad ? bad + ' update(s) lost something' : 'nothing lost');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
