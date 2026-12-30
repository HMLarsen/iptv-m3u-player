// Random keys through the whole app, held and not, mixed with what happens on a real TV: the lists change, a reminder comes,
// a stream falls or does not open, the app goes behind another one, a film nears its end. After each burst of keys the app must
// still obey its rules (see `check`): the cursor is somewhere, on the screen, whole and in the layer on top; no row is cut;
// the page never scrolls; no stream is open with nothing playing or with the app hidden; nothing grows; left alone, it rests.
//   npm run test:keys                    seed 1, 300 bursts (about 3 minutes)
//   SEED=7 BURSTS=1000 npm run test:keys
//   OLD_TV=2020 npm run test:keys        in the engine of a TV
//   BAD_NET=1 npm run test:keys          the provider's answers also stop, are cut, come late or are refused
// The same seed gives the same keys, though not always the same moments. It is for the full review (REVIEW.md), not for GitHub.
const { spawn } = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path');
const engine = require('../old/engine'), atRest = require('../old/rest');
const UI = path.join(__dirname, '..', 'ui'), PORT = 8777, FRONT = PORT + 1;
const SEED = +process.env.SEED || 1, BURSTS = +process.env.BURSTS || 300, BATCH = 25, BAD = !!process.env.BAD_NET;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// the mock provider seen through a bad line: `rules` say which answers go wrong, and how
const rules = [];
const front = http.createServer((req, res) => {
  const action = (/action=(\w+)/.exec(req.url) || [])[1] || 'account', rule = rules.find(r => r.on.test(action) && r.times > 0);
  if (rule) rule.times--;
  if (rule && rule.how === 'refused') { req.socket.destroy(); return; }
  const go = () => http.get({ host: '127.0.0.1', port: PORT, path: req.url }, up => {
    const parts = [];
    up.on('data', d => parts.push(d));
    up.on('end', () => {
      const body = Buffer.concat(parts), bad = rule && rule.how === 'status';
      res.writeHead(bad ? 502 : up.statusCode, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json', 'Content-Length': bad ? 0 : body.length });
      if (bad) res.end(); else if (!rule || rule.how === 'late') res.end(body);
      else { res.write(body.slice(0, body.length >> 1)); if (rule.how === 'cut') setTimeout(() => res.destroy(), 150); }   // 'stops': the line stays open
    });
  }).on('error', () => res.destroy());
  if (rule && rule.how === 'late') setTimeout(go, 1800); else go();
});

// ---- in the page of the app
async function burst([from, count, bad]) {
  const rnd = n => { window.__seed = (window.__seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor(window.__seed / 0x7fffffff * n) % n; };
  const wait = ms => new Promise(r => setTimeout(r, ms)), wrong = [], trail = window.__trail || (window.__trail = []);
  const NAMES = { 38: 'up', 40: 'down', 37: 'left', 39: 'right', 13: 'OK', 10009: 'back', 10252: 'play/pause', 427: 'ch+', 428: 'ch-', 10233: 'next', 10232: 'previous', 417: 'ff', 412: 'rw', 415: 'play', 19: 'pause' };
  const key = (type, code) => { const e = new KeyboardEvent(type, { bubbles: true, cancelable: true }); Object.defineProperty(e, 'keyCode', { value: code }); (document.activeElement || document.body).dispatchEvent(e); };
  const press = async (code, times, hold) => {
    trail.push(NAMES[code] + (times > 1 ? ' x' + times : '') + (hold ? ' held' : ''));
    for (let i = 0; i < times; i++) { key('keydown', code); if (!hold) key('keyup', code); await wait(hold ? 14 : 4 + rnd(45)); }
    if (hold) key('keyup', code);
  };
  const open = id => !$(id).classList.contains('hidden');
  const shown = el => { if (!el) return false; const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const st = getComputedStyle(e); if (st.display === 'none' || st.visibility === 'hidden') return false; } return true; };
  const where = () => [ui.tab, ui.guide && 'guide', ui.search && 'search of ' + ui.search.scope, ui.detail && 'page of a ' + ui.detail.item.kind, player.full ? 'full screen (' + (player.item && player.item.kind) + ')' : player.item && 'preview', ui.panel, ui.confirm && 'question', ui.reminder && 'reminder', open('setup') && 'pairing', open('pin') && 'code', open('diag') && 'diagnostics', 'size ' + settings.uiScale].filter(Boolean).join(', ');

  function check(what) {
    const say = text => wrong.push(text + '  [' + what + '; ' + where() + '; ' + trail.slice(-9).join(', ') + ']');
    if (ui.lastError && ui.lastError !== window.__said) { window.__said = ui.lastError; say('error: ' + ui.lastError); }
    if (__av.errors.length > (window.__avSaid || 0)) { window.__avSaid = __av.errors.length; say('player: ' + __av.errors[__av.errors.length - 1]); }
    [document.body, document.documentElement].concat(['app', 'screen-live', 'screen-vod', 'screen-settings', 'detail', 'show', 'vsearch', 'player-ui', 'setup', 'diag', 'live-info', 'hero', 'preview'].map($)).forEach(el => {
      if (el.scrollTop || el.scrollLeft) { say('scrolled: ' + (el.id || el.tagName) + ' ' + el.scrollLeft + ',' + el.scrollTop); el.scrollTop = 0; el.scrollLeft = 0; }
    });
    if (!player.item && !['NONE', 'IDLE'].includes(__av.state)) say('a stream open with nothing playing');
    if (!bad && open('loading')) say('still loading: ' + $('loading-text').textContent);
    if (player.full !== document.body.classList.contains('fullscreen')) say('full screen and its class disagree');
    const nodes = document.getElementsByTagName('*').length;
    if (nodes > 2600) say(nodes + ' elements');
    if (window.__intervals() > 14) say(window.__intervals() + ' intervals');
    // the cursor: over a video with nothing on it, over a question and in the diagnostics there is none
    const el = document.activeElement;
    if (!(player.full && ui.overlay !== 'menu' && !ui.next) && !ui.confirm && !ui.saver && !open('diag')) {
      const top = open('pin') ? 'pin' : open('setup') ? 'setup' : player.full ? 'player-ui' : ui.detail ? 'detail' : ui.search ? 'vsearch' : 'app';
      if (!el || el === document.body) say('no cursor');
      else if (!shown(el)) say('the cursor is on something hidden: ' + (el.id || el.className));
      else {
        const r = el.getBoundingClientRect();
        if (r.top < -1 || r.bottom > innerHeight + 1 || r.left < -1 || r.right > innerWidth + 1) say('the cursor is off the screen: ' + (el.id || el.className));
        if (!$(top).contains(el) && !(player.full && $('up-next').contains(el))) say('the cursor is under ' + top + ': ' + (el.id || el.className));
        ['live-chans', 'live-cats', 'vod-grid', 'vod-cats', 'settings-list', 'g-rows', 'panel-body', 'sh-side-list', 'rails', 'sr-grid', 'sres', 'sh-eps'].forEach(id => {
          const box = $(id);
          if (!box || !box.contains(el) || box === el) return;
          const q = box.getBoundingClientRect();
          if (r.top < q.top - 1.5 || r.bottom > q.bottom + 1.5) say('the chosen one is cut in ' + id);
        });
      }
    }
    [['live-chans', '.chan'], ['live-cats', '.cat'], ['vod-cats', '.cat'], ['vod-grid', '.poster'], ['settings-list', '.setting'], ['panel-body', '.panel-item'], ['sh-side-list', 'button']].forEach(([id, rows]) => {
      const box = $(id);
      if (!shown(box) || (player.full && id !== 'panel-body') || ((ui.detail || ui.search) && id !== 'sh-side-list')) return;
      const q = box.getBoundingClientRect();
      const cut = Array.from(box.querySelectorAll(rows)).filter(e => { const r = e.getBoundingClientRect(); return r.height && ((r.top < q.top - 2 && r.bottom > q.top + 2) || (r.top < q.bottom - 2 && r.bottom > q.bottom + 2)); }).length;
      if (cut) say(cut + ' rows cut in ' + id);
    });
  }

  // what happens by itself, and jumps to places that keys alone seldom reach
  const free = () => !open('setup') && !open('pin') && !open('diag') && !ui.confirm && !ui.reminder && !ui.saver && !player.full && !ui.detail && !ui.search;
  const page = async (kind, pick) => { if (!free()) return; switchTab(kind, true); await wait(150); const list = getIndex(data[kind].items).visible, item = pick ? list.find(pick) : list[rnd(list.length)]; if (item) openDetail(item); await wait(400); };
  const hide = on => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => on }); document.dispatchEvent(new Event('visibilitychange')); };
  const EVENTS = {
    'channels change': () => { const raw = data.live.raw, drop = rnd(41); queueLiveSwap(raw.filter((x, i) => i % 41 !== drop)); },
    'films change': () => { const raw = data.movies.raw, drop = rnd(29); queueVodSwap('movies', { items: raw.filter((x, i) => raw.length < 12 || i % 29 !== drop) }); },
    'series change': () => { const raw = data.series.raw, drop = rnd(29); queueVodSwap('series', { items: raw.filter((x, i) => raw.length < 12 || i % 29 !== drop) }); },
    'a reminder': () => { const list = getIndex(data.live.items).visible, c = list[rnd(list.length)]; reminders.push({ k: c.key, name: c.name, title: 'Jogo de teste', start: Date.now() + 30000 }); saveReminders(); checkReminders(Date.now()); },
    'the stream falls': () => { if (player.item && __av.state === 'PLAYING') __av.drop(); },
    'streams do not open': () => { __av.failNext = 1 + rnd(3); },
    'hidden for a moment': async () => { hide(true); await wait(60); if (__av.state !== 'NONE') wrong.push('a stream open with the app hidden  [' + where() + ']'); hide(false); },
    'a channel from the search': () => { const c = getIndex(data.live.items).visible[rnd(200)]; if (c && !open('setup') && !open('pin') && !ui.confirm) gotoChannel(c, player.full || !!rnd(2)); },
    'the end is near': () => { if (player.item && player.item.kind !== 'live' && player.started) __av.setPos(player.dur - 20000); },
    'another section': () => { if (free()) switchTab(['live', 'movies', 'series', 'settings'][rnd(4)], true); },
    'another size': () => { if (free()) { switchTab('settings', true); settings.uiScale = rnd(3); saveSettings(); applyUiScale(); renderSettings(); } },
    'page of a series': () => page('series'),
    'page of a film': () => page('movies'),
    'page of a long series': () => page('series', i => i.name.indexOf('Série ' + 'TUV'[rnd(3)]) === 0),
    'a search': () => { if (free()) openSearch(['all', 'live', 'movies', 'series'][rnd(4)]); },
    'the guide': () => { if (free()) { switchTab('live', true); openGuide(); } },
    'the hourly refresh': () => { refreshCatalog(); },
  };
  for (let n = from; n < from + count; n++) {
    const dice = rnd(100);
    let what = 'burst ' + n;
    if (dice < 62) await press([38, 40, 40, 37, 39, 39, 38, 40][rnd(8)], 1 + rnd(8), rnd(3) === 0);
    else if (dice < 79) await press(13, 1, false);
    else if (dice < 82) { trail.push('OK held'); key('keydown', 13); await wait(700); key('keyup', 13); }
    else if (dice < 90) await press(10009, 1 + (rnd(6) === 0), false);
    else if (dice < 93) await press([10252, 427, 428, 10233, 10232, 417, 412, 415, 19][rnd(9)], 1 + rnd(3), false);
    else { const name = Object.keys(EVENTS)[rnd(Object.keys(EVENTS).length)]; what += ', ' + name; trail.push('(' + name + ')'); await EVENTS[name](); await wait(120); }
    await wait(420);
    check(what);
  }
  return { wrong, nodes: document.getElementsByTagName('*').length, streams: __av.opens() };
}

(async () => {
  const server = spawn(process.execPath, [path.join(UI, 'server.js')], { stdio: 'ignore', env: Object.assign({}, process.env, { PORT: String(PORT) }) });
  await new Promise(done => front.listen(FRONT, '127.0.0.1', done)); await sleep(900);
  const b = await engine.open(), p = b.page, errs = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
  await p.addInitScript(fs.readFileSync(path.join(UI, 'avmock.js'), 'utf8'));
  await p.addInitScript('(() => { const on = new Set(), set = window.setInterval, clear = window.clearInterval; window.setInterval = (f, ms) => { const id = set(f, ms); on.add(id); return id; }; window.clearInterval = id => { on.delete(id); clear(id); }; window.__intervals = () => on.size; })()');
  if (BAD) await p.addInitScript("document.addEventListener('DOMContentLoaded', () => { BODY_WAIT = 1500; VOD_RETRY = 1200; REOPEN_WAIT = 1200; });");
  await p.goto('http://localhost:' + PORT + '/?url=' + encodeURIComponent((BAD ? 'http://127.0.0.1:' + FRONT : 'http://localhost:' + PORT) + '/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 90000 }); await sleep(3500);
  await p.evaluate(seed => { window.__seed = seed * 7919 + 13; settings.uiScale = seed % 3; saveSettings(); applyUiScale(); switchTab('live', true); }, SEED); await sleep(500);
  let dice = SEED * 31 + 7;
  const roll = n => { dice = (dice * 1103515245 + 12345) & 0x7fffffff; return dice % n; };
  const found = new Map();
  let last = null;
  for (let from = 0; from < BURSTS; from += BATCH) {
    if (BAD) { rules.length = 0; for (let i = 0; i < 4; i++) rules.push({ on: [/epg/, /vod_info/, /series_info/, /live_streams/, /vod_streams/, /get_series$/, /account/, /categories/, /./][roll(9)], how: ['stops', 'cut', 'late', 'status', 'refused'][roll(5)], times: 1 + roll(12) }); }
    last = await p.evaluate(burst, [from, Math.min(BATCH, BURSTS - from), BAD]);
    last.wrong.forEach(text => { const kind = text.split('  [')[0].replace(/\d+/g, '#'); if (!found.has(kind)) found.set(kind, text); });
    if (!found.has('rest')) {   // the remote left alone: nothing goes on being drawn
      await sleep(900); const rest = await atRest(p);
      if (!rest.ok) found.set('rest', 'it never rests: drawn ' + rest.drawn + ' times in 0.4 s  [after burst ' + (from + BATCH) + '; ' + await p.evaluate(() => ui.tab + '; ' + window.__trail.slice(-40).join(', ')) + ']');
    }
  }
  if (BAD) {   // the line is good again: everything comes by itself, and nothing is stuck
    rules.length = 0; await sleep(16000);
    const end = await p.evaluate(() => ({ channels: data.live.items.length, films: data.movies.loaded && data.movies.items.length, series: data.series.loaded && data.series.items.length, loading: !document.getElementById('loading').classList.contains('hidden'), refreshing: !!ui.refreshing }));
    if (!end.channels || !end.films || !end.series || end.loading || end.refreshing) found.set('stuck', 'stuck after the bad line: ' + JSON.stringify(end));
  }
  errs.forEach(e => found.set(e, 'page error: ' + e));
  console.log(b.name + (BAD ? ', bad line' : '') + ', seed ' + SEED + ': ' + BURSTS + ' bursts, ' + last.streams + ' streams opened, ' + last.nodes + ' elements at the end');
  found.forEach(text => console.log('WRONG  ' + text));
  console.log(found.size ? found.size + ' kinds of trouble' : 'every rule held');
  await b.close(); front.close(); server.kill();
  process.exit(found.size ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
