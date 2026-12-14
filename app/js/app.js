'use strict';
/*
 * Mugar IPTV: IPTV player for Samsung Smart TVs (Tizen).
 *
 * Plain ES5-style script, no build step, no dependencies.
 *
 * - Xtream Codes sources use the provider API (live TV, movies and series with
 *   artwork, details and programme guide). Plain M3U lists also work.
 * - On the TV, video is rendered by AVPlay on a hardware plane BEHIND the page.
 *   The page leaves a transparent hole for the preview box, or hides itself
 *   entirely in fullscreen. On a desktop browser it falls back to <video> +
 *   hls.js, for UI work only.
 * - Only one stream may be open at a time (the account usually allows a single
 *   connection): every open is preceded by stop + close.
 * - UI text is Brazilian Portuguese; code and comments are English.
 */

var VERSION = '2.2.0';
var ZAP_DELAY = 350;   // wait after the last channel change before opening the stream
var REFRESH_EVERY = 60 * 60 * 1000;   // while the app stays open, re-fetch the catalogue this often
var RETRY_SLOW = 30000;   // retry interval after 3 failed rounds
var RETRY_DELAY = 10000;   // dropped channel: wait this long, then retry from the best quality down
var STALL_TIMEOUT = 20000;   // a live channel stuck buffering this long counts as dropped
var OPEN_TIMEOUT = 10000;   // a live channel must start within this time or it counts as failed
var ADULT_PIN = '1235';   // initial code; can be changed in settings (stored on the TV only)
var LS_PIN = 'mugarIptv.pin';
function adultPin() { var p = null; try { p = localStorage.getItem(LS_PIN); } catch (e) {} return /^\d{4}$/.test(p || '') ? p : ADULT_PIN; }
var P = window.M3UParser;

var LS_URL = 'mugarIptv.playlistUrl';
var LS_TEXT = 'mugarIptv.playlistText';
var LS_FAVORITES = 'mugarIptv.favorites';   // legacy (v0.2): list of URLs
var LS_FAVS = 'mugarIptv.favs';
var LS_RESUME = 'mugarIptv.resume';
var LS_SETTINGS = 'mugarIptv.settings';
var LS_VERSION = 'mugarIptv.version';
var LS_QUALITY = 'mugarIptv.quality';

var RETRY_GIVE_UP = 5 * 60 * 1000;   // stop auto-retrying a dropped channel after this long

var CAT_ALL = 'Todos';
var CAT_FAV = '★ Favoritos';
var CAT_CONT = '▶ Continuar assistindo';
var CAT_NEW = '🆕 Adicionados recentemente';
var CAT_ADULT = '🔒 Adultos';
var CAT_HOME = '🏠 Início';
var LS_SEED = 'mugarIptv.seedFavs';
var LS_SEEN = 'mugarIptv.seen';
var LS_REMIND = 'mugarIptv.reminders';
var LS_LAST = 'mugarIptv.last';
var RAIL_BATCH = 14;   // posters per batch in a rail
var RAIL_MAX = 42;   // after this many, the rail ends with "see all"
var NEW_LIMIT = 80;   // size of "recently added"

// Adult content is detected by category and name; it is hidden everywhere except the PIN-protected category.
var ADULT_CAT_RE = /(adult|xxx|(?:^|[^0-9])\+\s?18(?![0-9])|(?:^|[^0-9])18\s?\+|porn|er[oó]tic|\bsexo?\b|sexy|playboy|\bhot\b|brazzers|sextreme)/i;
var ADULT_NAME_RE = /(\bxxx\b|(?:^|[^0-9])\+\s?18(?![0-9])|(?:^|[^0-9])18\s?\+|porn|playboy|sexy\s?hot|brazzers|sextreme|\badult)/i;
function looksAdult(flag, catName, name) {
  return String(flag) === '1' || ADULT_CAT_RE.test(catName || '') || ADULT_NAME_RE.test(name || '');
}

var RELEASE_CAT_RE = /(lan[çc]amento|novidade|rec[eé]m|adicionad|estreia)/i;

var ASPECTS = [
  { label: 'Ajustar (original)', av: 'PLAYER_DISPLAY_MODE_LETTER_BOX', fit: 'contain' },
  { label: 'Preencher a tela', av: 'PLAYER_DISPLAY_MODE_FULL_SCREEN', fit: 'fill' },
  { label: 'Automático', av: 'PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO', fit: 'cover' }
];

var DEMO_PLAYLIST = [
  '#EXTM3U',
  '#EXTINF:-1 tvg-logo="" group-title="Demonstração",Mux — stream de teste',
  'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
  '#EXTINF:-1 group-title="Demonstração",Apple — BipBop (exemplo HLS)',
  'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
  '#EXTINF:-1 group-title="Demonstração",Sintel (filme aberto)',
  'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8'
].join('\n');

/* ---------- state ---------- */

var settings = loadJson(LS_SETTINGS, {});
if (settings.sort !== 'list') settings.sort = 'az';
if (typeof settings.aspect !== 'number' || !ASPECTS[settings.aspect]) settings.aspect = 0;
if (settings.liveExt !== 'ts' && settings.liveExt !== 'm3u8') settings.liveExt = '';
settings.autoPreview = !!settings.autoPreview;
settings.group = settings.group !== false;

var qualityPref = loadJson(LS_QUALITY, {}) || {};
var versionPref = loadJson(LS_VERSION, {}) || {};
if (!/^(leg|dub|dual)$/.test(settings.vodAudio || '')) settings.vodAudio = '';
settings.liveAudio = '';
if (!(settings.trailerMode >= 0 && settings.trailerMode <= 2)) settings.trailerMode = 0;

var favs = loadJson(LS_FAVS, null) || { live: {}, movie: {}, series: {} };
['live', 'movie', 'series'].forEach(function (k) { if (!favs[k]) favs[k] = {}; });
var resume = loadJson(LS_RESUME, null) || { movie: {}, series: {} };
if (!resume.movie) resume.movie = {};
if (!resume.series) resume.series = {};

var data = {
  source: null,
  account: null,
  live: { items: [], cats: [], raw: [] },
  movies: { items: [], cats: [], loaded: false, loading: false },
  series: { items: [], cats: [], loaded: false, loading: false },
  epgXml: {},
  epgCache: {},
  infoCache: {},
  sample: {}
};

var ui = {
  tab: 'live',
  live: { cat: CAT_ALL, query: '', list: [], rendered: 0 },
  vod: { kind: 'movies', list: [], rendered: 0 },
  vodState: { movies: { cat: CAT_HOME, query: '' }, series: { cat: CAT_HOME, query: '' } },
  rails: [], railsRendered: 0, heroItem: null,
  focusedLive: null,
  detail: null,
  adultUnlocked: false,
  pin: '',
  overlay: 'none',
  panel: '',
  lastBack: 0
};

var player = {
  item: null, list: null, full: false, paused: false, started: false,
  usingAv: false, hls: null, dur: 0, pos: 0, retried: false, url: '',
  lastSave: 0, seekPending: null, seekTimer: null, subTimer: null,
  seekStreak: 0, seekDir: 0, seekAt: 0, tracks: null
};

var timers = { hero: null, toast: null, overlay: null, epg: null, tab: null, search: null, autoPrev: null, seekFlash: null };

var collator = (window.Intl && Intl.Collator)
  ? new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' }) : null;

function $(id) { return document.getElementById(id); }

/* ---------- utilities ---------- */

function loadJson(key, fallback) {
  try {
    var raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) { return fallback; }
}
function saveJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
}
function saveSettings() { saveJson(LS_SETTINGS, settings); }

function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function normalize(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function compareNames(a, b) {
  return collator ? collator.compare(a, b) : String(a).localeCompare(String(b));
}
function pad2(n) { return (n < 10 ? '0' : '') + n; }

function fmt(n) {
  n = +n;
  if (!isFinite(n)) return '';
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
function formatClock(date) { return pad2(date.getHours()) + ':' + pad2(date.getMinutes()); }
function formatDuration(ms) {
  var total = Math.max(0, Math.floor((ms || 0) / 1000));
  var h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return (h ? h + ':' + pad2(m) : m) + ':' + pad2(s);
}
function initialOf(name) { return (String(name || '?').trim().charAt(0) || '?').toUpperCase(); }

function toast(message, ms) {
  var el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(timers.toast);
  timers.toast = setTimeout(function () { el.classList.add('hidden'); }, ms || 3200);
}
function setLoading(on, text) {
  if (text) $('loading-text').textContent = text;
  $('loading').classList.toggle('hidden', !on);

  clearTimeout(timers.loadingGuard);
  if (on) timers.loadingGuard = setTimeout(function () {
    $('loading').classList.add('hidden');
    toast('Isso está demorando demais. Tente de novo em instantes.', 5000);
  }, 100000);
}

function fixLogo(url) {
  url = String(url || '').trim();
  if (!url || /^(null|none|n\/a)$/i.test(url)) return '';
  if (/^\/\//.test(url)) return 'http:' + url;
  if (/^https?:\/\//i.test(url) || /^data:/i.test(url)) return url;
  if (url.charAt(0) === '/' && data.source && data.source.base) return data.source.base + url;
  return /^[\w.-]+\.[a-z]{2,}\//i.test(url) ? 'http://' + url : '';
}

function b64utf8(value) {
  if (!value) return '';
  try { return decodeURIComponent(escape(atob(value))); }
  catch (e) { try { return atob(value); } catch (e2) { return String(value); } }
}

/* ---------- favourites and resume ---------- */

function favBucket(item) { return item.kind === 'live' ? favs.live : (item.kind === 'movie' ? favs.movie : favs.series); }
function isFav(item) { return !!(item && favBucket(item)[item.key]); }
function toggleFav(item) {
  if (!item || item.kind === 'episode') return;
  var bucket = favBucket(item);
  if (bucket[item.key]) { delete bucket[item.key]; toast('"' + item.name + '" saiu dos favoritos'); }
  else { bucket[item.key] = 1; toast('★ "' + item.name + '" entrou nos favoritos'); }
  saveJson(LS_FAVS, favs);
  refreshFavMarks(item);
}
function refreshFavMarks(item) {
  var fav = isFav(item);
  var nodes = document.querySelectorAll('[data-key="' + cssEscape(item.key) + '"]');
  for (var i = 0; i < nodes.length; i++) {
    var mark = nodes[i].querySelector('.star');
    if (fav && !mark) {
      mark = document.createElement('span');
      mark.className = 'star'; mark.textContent = '★';
      (nodes[i].querySelector('.cover') || nodes[i]).appendChild(mark);
    } else if (!fav && mark) mark.parentNode.removeChild(mark);
  }
  if (item.kind === 'live') {
    renderCats('live');
    if (ui.focusedLive === item) $('info-fav').classList.toggle('hidden', !fav);
    if (ui.live.cat === CAT_FAV && !fav && !ui.live.query.trim()) {

      var at = ui.live.list.indexOf(item);
      var hadFocus = zoneOf(document.activeElement) && zoneName(zoneOf(document.activeElement)) === 'live-chans';
      var top = $('live-chans').__win ? $('live-chans').__win.top : 0;
      renderLiveList(true);
      var near = at === -1 ? null : (ui.live.list[at] || ui.live.list[at - 1] || null);
      var row = near && ensureLiveRendered(near, top);
      if (row && hadFocus) row.focus();
      else if (!row && hadFocus) focusZone('live-cats');
    }
  } else {
    renderCats('vod');
    if (ui.detail && ui.detail.item === item) updateDetailButtons();
  }
  if (player.item === item) updateOverlay();
}
function cssEscape(value) { return String(value).replace(/["\\]/g, '\\$&'); }

function saveLast() {
  var item = (player.item && player.item.kind === 'live') ? player.item : ui.focusedLive;
  if (item && item.adult) return;
  saveJson(LS_LAST, { cat: ui.live.cat === CAT_ADULT ? CAT_ALL : ui.live.cat, key: item ? item.key : '' });
}

function resumeOf(item) {
  if (!item) return null;
  if (item.kind === 'movie') return resume.movie[item.key] || null;
  if (item.kind === 'series') return resume.series[item.key] || null;
  return null;
}

/* ---------- source: Xtream API ---------- */

function apiUrl(action, extra) {
  var s = data.source;
  return s.base + '/player_api.php?username=' + encodeURIComponent(s.username) +
    '&password=' + encodeURIComponent(s.password) +
    (action ? '&action=' + action : '') + (extra || '');
}

var LS_AUDIT = 'mugarIptv.audit';
var auditLog = loadJson(LS_AUDIT, []);
if (!Array.isArray(auditLog)) auditLog = [];
// Error history: a small in-memory ring buffer, persisted lazily. Never log stream URLs or credentials.
function audit(kind, text) {
  auditLog.push({ t: Date.now(), k: kind, m: String(text || '').slice(0, 160) });
  if (auditLog.length > 150) auditLog.splice(0, auditLog.length - 150);
  if (!timers.audit) timers.audit = setTimeout(function () { timers.audit = null; saveJson(LS_AUDIT, auditLog); }, 10000);
}
function openAudit() {
  var lines = [];
  if (!auditLog.length) lines.push('Nenhum erro registrado.');
  var last = '';
  for (var i = auditLog.length - 1; i >= 0; i--) {
    var e = auditLog[i], d = new Date(e.t);
    var day = pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1);
    if (day !== last) { lines.push('', '── ' + day + ' ──'); last = day; }
    lines.push(pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) + '  ' + (e.k + '          ').slice(0, 10) + ' ' + e.m);
  }
  $('diag-title').textContent = 'Histórico de erros';
  $('diag-body').textContent = lines.join('\n').replace(/^\n/, '');
  $('diag-body').scrollTop = 0;
  $('diag').classList.remove('hidden');
}

// fetch with a timeout, so a request that never answers cannot leave the UI waiting forever.
function fetchT(url, ms) {
  var ctl = window.AbortController ? new AbortController() : null;
  var timer;
  var timeout = new Promise(function (resolve, reject) {
    timer = setTimeout(function () {
      if (ctl) { try { ctl.abort(); } catch (e) {} }
      audit('rede', 'sem resposta em ' + Math.round(ms / 1000) + ' s' + (/action=(\w+)/.test(url) ? ' (' + RegExp.$1 + ')' : ''));
      reject(new Error('o servidor demorou demais para responder'));
    }, ms);
  });
  var req = fetch(url, ctl ? { signal: ctl.signal } : undefined);
  var clear = function () { clearTimeout(timer); };
  req.then(clear, clear);
  return Promise.race([req, timeout]);
}
var BIG_ACTIONS = { get_live_streams: 1, get_vod_streams: 1, get_series: 1 };
function apiGet(action, extra) {

  return fetchT(apiUrl(action, extra), BIG_ACTIONS[action] ? 90000 : 20000).then(function (res) {
    if (!res.ok) throw new Error('o servidor respondeu ' + res.status);
    return res.text();
  }).then(function (text) {
    try { return JSON.parse(text); }
    catch (e) { throw new Error('resposta inesperada do servidor'); }
  });
}
function catMap(list) {
  var map = {};
  (Array.isArray(list) ? list : []).forEach(function (c) { map[String(c.category_id)] = c.category_name || 'Sem categoria'; });
  return map;
}
function liveExt() {

  return settings.liveExt || 'ts';
}
// Stream URLs are built at play time and never stored.
function streamUrl(item) {
  var s = data.source;
  item = currentVariant(item);
  if (item.url) return item.url;
  var auth = '/' + encodeURIComponent(s.username) + '/' + encodeURIComponent(s.password) + '/';
  if (item.kind === 'live') return s.base + '/live' + auth + item.id + '.' + (player.forceExt || liveExt());
  if (item.kind === 'movie') return s.base + '/movie' + auth + item.id + '.' + (item.ext || 'mp4');
  return s.base + '/series' + auth + item.id + '.' + (item.ext || 'mp4');
}

var cacheDb = null;
/*
 * Disk cache (IndexedDB). The last catalogue is shown immediately and a fresh
 * copy is fetched in the background and swapped in at a safe moment.
 * Only names, artwork, categories and ids are stored; no credentials.
 */
function cacheOpen() {
  return new Promise(function (resolve) {
    if (cacheDb) { resolve(cacheDb); return; }
    if (!window.indexedDB) { resolve(null); return; }
    try {
      var rq = indexedDB.open('mugar-iptv', 1);
      rq.onupgradeneeded = function () { try { rq.result.createObjectStore('kv'); } catch (e) {} };
      rq.onsuccess = function () { cacheDb = rq.result; resolve(cacheDb); };
      rq.onerror = rq.onblocked = function () { resolve(null); };
    } catch (e) { resolve(null); }
  });
}
function cacheTx(mode, work) {
  return cacheOpen().then(function (db) {
    if (!db) return null;
    return new Promise(function (resolve) {
      try {
        var rq = work(db.transaction('kv', mode).objectStore('kv'));
        rq.onsuccess = function () { resolve(rq.result === undefined ? null : rq.result); };
        rq.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  });
}
function cacheGet(key) { return cacheTx('readonly', function (st) { return st.get(key); }); }
function cachePut(key, value) { return cacheTx('readwrite', function (st) { return st.put(value, key); }); }
function cacheClear() { return cacheTx('readwrite', function (st) { return st.clear(); }); }

// Identifies the source without storing the username in clear text.
function sourceId() {
  var s = data.source || {};
  var text = (s.base || '') + '|' + (s.username || ''), h = 5381;
  for (var i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return 'h' + h;
}
function signature(items) {
  var sum = 0;
  for (var i = 0; i < items.length; i++) sum = (sum + (+items[i].id || 0) * 31 + (items[i].added || 0) + items[i].name.length) % 2147483647;
  return items.length + ':' + sum;
}

// Maps a large list in slices, yielding to the UI between them.
function chunked(list, size, fn) {
  return new Promise(function (resolve) {
    var out = new Array(list.length), i = 0;
    (function step() {
      var end = Math.min(i + size, list.length);
      for (; i < end; i++) out[i] = fn(list[i], i);
      if (i < list.length) setTimeout(step, 0); else resolve(out);
    })();
  });
}

function fetchLive() {
  var account = null;
  return apiGet('').then(function (info) {
    var user = info && info.user_info;
    if (!user || String(user.auth) === '0') throw new Error('usuário ou senha recusados pelo provedor');
    account = user;
    return Promise.all([apiGet('get_live_categories'), apiGet('get_live_streams')]);
  }).then(function (res) {
    var cats = catMap(res[0]);
    var streams = Array.isArray(res[1]) ? res[1] : [];
    if (!streams.length) throw new Error('o provedor não devolveu nenhum canal');
    data.sample.live = streams.filter(function (st) { return st.stream_icon; })[0] || streams[0];
    data.sample.liveCategory = Array.isArray(res[0]) ? res[0][0] : null;
    var items = streams.map(function (st, i) {
      return {
        kind: 'live', key: 'l' + st.stream_id, id: st.stream_id,
        name: String(st.name || 'Canal ' + (i + 1)).trim(),
        logo: fixLogo(st.stream_icon), cat: cats[String(st.category_id)] || 'Sem categoria',
        cats: catsOfEntry(st, cats),
        epgId: st.epg_channel_id || '', order: i,
        adult: looksAdult(st.is_adult, catNamesOf(st, cats), st.name)
      };
    });

    var oldFavs = loadJson(LS_FAVORITES, []);
    if (oldFavs && oldFavs.length) {
      var ids = {};
      oldFavs.forEach(function (u) { var m = String(u).match(/\/(\d+)(?:\.\w+)?(?:\?.*)?$/); if (m) ids[m[1]] = 1; });
      items.forEach(function (it) { if (ids[it.id]) favs.live[it.key] = 1; });
      saveJson(LS_FAVS, favs);
      try { localStorage.removeItem(LS_FAVORITES); } catch (e) {}
    }
    return { items: items, account: account, sig: signature(items) };
  });
}
function setLive(items) {
  data.live.raw = items;
  rebuildLive();
  seedFavorites();
  dropStaleIndexes();
}
function saveLiveCache(fresh) {
  setTimeout(function () {
    cachePut('live', { sid: sourceId(), sig: fresh.sig, account: fresh.account, items: fresh.items, at: Date.now() });
  }, 2500);
}

function loadXtream(source, originalUrl, forceFresh) {
  ui.lastRefresh = Date.now();
  data.source = { type: 'xtream', base: source.base, username: source.username, password: source.password, output: source.output };
  var sid = sourceId();
  var rememberUrl = function () { try { localStorage.setItem(LS_URL, originalUrl); localStorage.removeItem(LS_TEXT); } catch (e) {} };
  return (forceFresh ? Promise.resolve(null) : cacheGet('live')).then(function (rec) {
    if (rec && rec.sid === sid && rec.items && rec.items.length) {

      data.account = rec.account || null;
      resetLibrary();
      setLive(rec.items);
      rememberUrl();
      afterLoad(fmt(data.live.items.length) + ' canais');
      fetchLive().then(function (fresh) {
        data.account = fresh.account; renderAccount();
        saveLiveCache(fresh);
        if (fresh.sig !== rec.sig) queueLiveSwap(fresh.items);
      }).catch(function (err) {
        toast('Não consegui atualizar a lista agora (' + err.message + '). Mostrando a última salva.', 6000);
      });
      schedulePreload();
      return;
    }
    setLoading(true, 'Conectando ao provedor…');
    return fetchLive().then(function (fresh) {
      data.account = fresh.account;
      resetLibrary();
      setLive(fresh.items);
      rememberUrl();
      afterLoad(fmt(data.live.items.length) + ' canais carregados');
      saveLiveCache(fresh);
      schedulePreload();
    });
  });
}

var pendingLive = null;
// A fresh live list replaces the current one only when nothing is playing and no layer is open.
function queueLiveSwap(items) {
  pendingLive = items;
  applyPendingLive();
}
function applyPendingLive() {
  if (!pendingLive || player.item || ui.detail || isTyping() || !$('setup').classList.contains('hidden')) return;
  var items = pendingLive; pendingLive = null;
  var zone = zoneOf(document.activeElement);
  var where = zone ? zoneName(zone) : '';
  var key = ui.focusedLive && ui.focusedLive.key;
  setLive(items);
  ui.focusedLive = null;
  renderAccount();
  if (ui.tab !== 'live') return;
  if (!getIndex(data.live.items).cats[ui.live.cat] && [CAT_ALL, CAT_FAV, CAT_ADULT].indexOf(ui.live.cat) === -1) ui.live.cat = CAT_ALL;
  renderCats('live');
  renderLiveList(false);
  if (where.indexOf('live-') === 0) {
    var it = key && liveByKey(key);
    var row = it && ensureLiveRendered(it);
    if (row && where !== 'live-cats') row.focus();
    else if (where === 'live-cats') { if (!focusZone('live-cats')) focusZone('live-chans'); }
    else if (!focusZone('live-chans')) focusZone('live-cats');
  }
}

// Hourly revalidation (and on resume). Catalogue API calls only; no stream is opened.
function refreshCatalog() {
  var source = data.source;
  if (!source || source.type !== 'xtream' || ui.refreshing) return;
  ui.refreshing = true;
  ui.lastRefresh = Date.now();
  var done = function () { ui.refreshing = false; };
  fetchLive().then(function (fresh) {
    if (data.source !== source) return;
    data.account = fresh.account; renderAccount();
    saveLiveCache(fresh);
    if (fresh.sig !== signature(data.live.raw || [])) queueLiveSwap(fresh.items);

    var kinds = ['movies', 'series'].filter(function (k) { return data[k].loaded && !data[k].loading; });
    var next = function () {
      var kind = kinds.shift();
      if (!kind || data.source !== source) return;
      return fetchVod(kind).then(function (vod) {
        if (data.source !== source) return;
        saveVodCache(kind, vod);
        if (vod.sig !== signature(data[kind].raw || [])) queueVodSwap(kind, vod);
      }).catch(function () {}).then(next);
    };
    return next();
  }).catch(function () {}).then(done);
}

// Movies and series are fetched in the background once the remote has been idle for a moment.
function schedulePreload() {
  var tryNow = function () {
    if (!data.source || data.source.type !== 'xtream') return;
    if (Date.now() - (ui.lastKey || 0) < 2500 || player.full) { setTimeout(tryNow, 1200); return; }
    loadVod('movies', true).then(function () {
      setTimeout(function () { loadVod('series', true); }, 1500);
    });
  };
  setTimeout(tryNow, 1800);
}

function resetLibrary() {
  data.movies = { items: [], cats: [], loaded: false, loading: false };
  data.series = { items: [], cats: [], loaded: false, loading: false };
  data.epgXml = {}; data.epgCache = {}; data.infoCache = {};
  ui.live.cat = CAT_ALL; ui.live.query = '';
  ui.vodState = { movies: { cat: CAT_HOME, query: '' }, series: { cat: CAT_HOME, query: '' } };
  $('live-search').value = ''; $('vod-search').value = '';
}

function fetchVod(kind) {
  var calls = kind === 'movies'
    ? [apiGet('get_vod_categories'), apiGet('get_vod_streams')]
    : [apiGet('get_series_categories'), apiGet('get_series')];
  return Promise.all(calls).then(function (res) {
    var cats = catMap(res[0]);
    var list = Array.isArray(res[1]) ? res[1] : [];
    data.sample[kind === 'movies' ? 'movie' : 'series'] = list[0] || null;

    return chunked(list, 3000, function (v, i) {
      var catName = cats[String(v.category_id)] || 'Sem categoria';
      var isAdult = looksAdult(v.is_adult, catNamesOf(v, cats), v.name);
      var multi = catsOfEntry(v, cats);
      var item;
      if (kind === 'movies') {
        item = {
          kind: 'movie', key: 'm' + v.stream_id, id: v.stream_id,
          name: String(v.name || 'Filme').trim(), logo: fixLogo(v.stream_icon),
          cat: catName, cats: multi, adult: isAdult, added: +v.added || 0, year: String(v.year || '').slice(0, 4),
          ext: v.container_extension || 'mp4', rating: v.rating || '', order: i,
          tmdb: tmdbOf(v)
        };
      } else {
        item = {
          kind: 'series', key: 's' + v.series_id, id: v.series_id,
          name: String(v.name || 'Série').trim(), logo: fixLogo(v.cover),
          cat: catName, cats: multi, adult: isAdult, added: +v.last_modified || +v.added || 0,
          backdrop: fixLogo(Array.isArray(v.backdrop_path) ? v.backdrop_path[0] : v.backdrop_path),
          trailer: youtubeId(v.youtube_trailer),
          plot: v.plot || '', genre: v.genre || '', rating: v.rating || '',
          year: String(v.year || v.releaseDate || v.release_date || '').slice(0, 4), cast: v.cast || '', order: i,
          tmdb: tmdbOf(v)
        };
      }
      item.v = P.parseVodName(item.name);
      return item;
    }).then(function (items) { return { items: items, sig: signature(items) }; });
  });
}
function applyVod(kind, rawItems) {
  var lib = data[kind];
  lib.raw = rawItems;
  lib.items = groupVod(rawItems, kind);
  lib.loaded = true;
  dropStaleIndexes();
}
function saveVodCache(kind, fresh) {
  setTimeout(function () {
    cachePut(kind, { sid: sourceId(), sig: fresh.sig, items: fresh.items, at: Date.now() });
  }, 3000);
}

function queueVodSwap(kind, fresh) {
  var lib = data[kind];
  if (ui.tab === kind || ui.detail || player.item) { lib.pending = fresh.items; return; }
  applyVod(kind, fresh.items);
}

function loadVod(kind, silent) {
  var lib = data[kind];
  if (lib.loaded) return Promise.resolve();
  var label = kind === 'movies' ? 'Carregando filmes…' : 'Carregando séries…';
  if (lib.loading) {
    if (!silent) { lib.waiting = true; setLoading(true, label); }
    return lib.loading;
  }
  if (!data.source || data.source.type !== 'xtream') { lib.loaded = true; return Promise.resolve(); }
  if (!silent) { lib.waiting = true; setLoading(true, label); }
  var sid = sourceId();
  var source = data.source;
  lib.loading = cacheGet(kind).then(function (rec) {
    if (data.source !== source) return;
    if (rec && rec.sid === sid && rec.items && rec.items.length) {
      applyVod(kind, rec.items);
      fetchVod(kind).then(function (fresh) {
        if (data.source !== source) return;
        saveVodCache(kind, fresh);
        if (fresh.sig !== rec.sig) queueVodSwap(kind, fresh);
      }).catch(function () {});
      return;
    }
    return fetchVod(kind).then(function (fresh) {
      if (data.source !== source) return;
      applyVod(kind, fresh.items);
      saveVodCache(kind, fresh);
    });
  }).catch(function (err) {
    if (!silent || lib.waiting) toast('Não consegui carregar ' + (kind === 'movies' ? 'os filmes' : 'as séries') + ': ' + err.message, 5000);
  }).then(function () {
    if (lib.waiting) setLoading(false);
    lib.loading = null; lib.waiting = false;
  });
  return lib.loading;
}

/* ---------- source: M3U list ---------- */

function applyM3u(parsed, label) {
  data.source = { type: 'm3u' };
  data.account = null;
  data.sample = { m3u: parsed.channels[0] || null };
  resetLibrary();
  var live = [], movies = [], seriesMap = {}, seriesList = [];
  parsed.channels.forEach(function (ch, i) {
    var url = ch.url || '';
    var isSeries = /\/series\//i.test(url);
    var isMovie = !isSeries && (/\/movie\//i.test(url) || /\.(mp4|mkv|avi|mov)(\?|$)/i.test(url));
    if (isSeries) {
      var ep = P.parseEpisodeName(ch.name) || { series: ch.name, season: 1, episode: 1, title: '' };
      var s = seriesMap[ep.series];
      if (!s) {
        s = seriesMap[ep.series] = {
          kind: 'series', key: 's:' + ep.series, id: ep.series, name: ep.series,
          logo: ch.logo, cat: ch.group, order: seriesList.length, local: {}, adult: looksAdult(0, ch.group, ep.series)
        };
        seriesList.push(s);
      }
      (s.local[ep.season] || (s.local[ep.season] = [])).push({ id: url, num: ep.episode, title: ep.title, url: url });
    } else if (isMovie) {
      movies.push({ kind: 'movie', key: 'm:' + url, id: url, url: url, name: ch.name, logo: ch.logo, cat: ch.group, order: i, adult: looksAdult(0, ch.group, ch.name) });
    } else {
      live.push({ kind: 'live', key: url, id: url, url: url, name: ch.name, logo: ch.logo, cat: ch.group, epgId: ch.tvgId, order: i, adult: looksAdult(0, ch.group, ch.name) });
    }
  });

  var oldFavs = loadJson(LS_FAVORITES, []);
  if (oldFavs && oldFavs.length) {
    oldFavs.forEach(function (u) { favs.live[u] = 1; });
    saveJson(LS_FAVS, favs);
    try { localStorage.removeItem(LS_FAVORITES); } catch (e) {}
  }
  data.live.raw = live;
  rebuildLive();
  seedFavorites();
  data.movies.raw = movies; data.movies.items = groupVod(movies, 'movies'); data.movies.loaded = true;
  data.series.raw = seriesList; data.series.items = groupVod(seriesList, 'series'); data.series.loaded = true;
  if (parsed.epgUrl) loadXmltv(parsed.epgUrl);
  afterLoad(fmt(data.live.items.length) + ' canais' + (movies.length ? ', ' + fmt(movies.length) + ' filmes' : '') +
    (seriesList.length ? ', ' + fmt(seriesList.length) + ' séries' : '') + ' · ' + label);
}

function loadM3uText(text, label) {
  var parsed = P.parseM3U(text);
  if (!parsed.channels.length) throw new Error('Não encontrei nenhum canal nessa lista. Confira se ela está no formato M3U.');
  applyM3u(parsed, label);
}

function loadM3uUrl(url) {
  setLoading(true, 'Baixando a lista…');
  return fetchT(url, 90000).then(function (res) {
    if (!res.ok) throw new Error('o servidor da lista respondeu ' + res.status + '.');
    return res.text();
  }).then(function (text) {
    if (/^\s*</.test(text) && text.indexOf('#EXTINF') === -1) {
      throw new Error('o endereço respondeu uma página web, não uma lista. Confira a URL e se usuário/senha estão certos.');
    }
    loadM3uText(text, 'lista atualizada agora');
    try { localStorage.setItem(LS_URL, url); localStorage.removeItem(LS_TEXT); } catch (e) {}
  });
}

function loadXmltv(url) {
  fetchT(url, 60000).then(function (res) {
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.arrayBuffer();
  }).then(function (buffer) {
    var bytes = new Uint8Array(buffer);
    var isGzip = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    var text = (isGzip && window.pako) ? window.pako.ungzip(bytes, { to: 'string' }) : new TextDecoder('utf-8').decode(bytes);
    data.epgXml = P.parseEPG(text, new Date());
    if (ui.focusedLive) showLiveInfo(ui.focusedLive);
  }).catch(function () {});
}

function openSource(url, forceFresh) {
  url = String(url || '').trim();
  var xt = P.parseXtreamUrl(url);
  var task;
  if (xt) {
    var m3uUrl = /^xc:/i.test(url)
      ? xt.base + '/get.php?username=' + encodeURIComponent(xt.username) + '&password=' + encodeURIComponent(xt.password) + '&type=m3u_plus&output=' + xt.output
      : url;
    task = loadXtream(xt, url, forceFresh).catch(function (apiError) {

      return loadM3uUrl(m3uUrl).catch(function (m3uError) {
        throw new Error(apiError.message + '; e pela lista M3U: ' + m3uError.message);
      });
    });
  } else task = loadM3uUrl(url);
  return task.then(function () { setLoading(false); hideSetup(); })
    .catch(function (err) {
      setLoading(false);
      showSetupError('Não consegui carregar a lista: ' + err.message +
        ' Confira a URL e se a TV está na internet.');
    });
}

function afterLoad(message) {
  hideSplash();
  stopVideo();
  ui.focusedLive = null;
  renderAccount();

  var last = loadJson(LS_LAST, null);
  var lastItem = last && last.key ? liveByKey(last.key) : null;
  if (last && last.cat && last.cat !== CAT_ADULT &&
      (last.cat === CAT_ALL || last.cat === CAT_FAV || getIndex(data.live.items).cats[last.cat])) ui.live.cat = last.cat;
  switchTab('live', true);
  if (lastItem && !lastItem.adult) {
    if (ui.live.list.indexOf(lastItem) === -1) { ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); }
    var lastRow = ensureLiveRendered(lastItem);
    if (lastRow) {
      lastRow.focus();

      setTimeout(function () {
        if (ui.tab === 'live' && !player.item && ui.focusedLive === lastItem && $('setup').classList.contains('hidden')) {
          playItem(lastItem, { full: false, list: ui.live.list });
        }
      }, 500);
    }
  }
  toast(message + (ui.seeded ? ' · ' + fmt(ui.seeded) + ' favoritos adicionados' : ''), ui.seeded ? 5000 : 0);
  ui.seeded = 0;
}

/* ---------- movies and series: versions of the same title ---------- */

function tmdbOf(v) {
  var id = v.tmdb || v.tmdb_id || '';
  id = String(id == null ? '' : id).trim();
  if (/^[1-9]\d*$/.test(id)) return id;
  var m = String(v.stream_icon || v.cover || '').match(/image\.tmdb\.org\/t\/p\/[^\/]+\/([A-Za-z0-9]{12,})\.(?:jpg|jpeg|png|webp)/i);
  return m ? 'p' + m[1] : '';
}

function catsOfEntry(entry, catNames) {
  var ids = Array.isArray(entry.category_ids) ? entry.category_ids : [];
  if (ids.length < 2) return null;
  var out = {}, n = 0;
  ids.forEach(function (id) { var name = catNames[String(id)]; if (name && !out[name]) { out[name] = 1; n++; } });
  return n > 1 ? out : null;
}
function catNamesOf(entry, catNames) {
  var ids = Array.isArray(entry.category_ids) && entry.category_ids.length ? entry.category_ids : [entry.category_id];
  return ids.map(function (id) { return catNames[String(id)] || ''; }).join(' | ');
}
function catListOf(item) { return item.cats ? Object.keys(item.cats) : [item.cat]; }

/*
 * Groups versions of the same title (dubbed, subtitled, 4K, extended...).
 * Union-find on cleaned title + year. A shared poster only merges two entries
 * when the names or the years also match (posters are reused across titles).
 */
function groupVod(raw, kind) {
  var byTmdb = {}, byName = {}, groups = [];
  var tmdbNames = {};
  raw.forEach(function (it) {
    it.v = it.v || P.parseVodName(it.name);
    it.nameKey = it.nameKey || normalize(it.v.base);
    (byName[it.nameKey] || (byName[it.nameKey] = [])).push(it);
    if (it.tmdb) (tmdbNames[it.tmdb] || (tmdbNames[it.tmdb] = {}))[it.nameKey] = 1;
  });

  raw.forEach(function (it) {
    if (it.tmdb && Object.keys(tmdbNames[it.tmdb]).length > 3) it.tmdbBad = true;
  });
  raw.forEach(function (it) { if (it.tmdbBad) it.tmdb = ''; });

  var yearSplit = {};
  Object.keys(byName).forEach(function (k) {
    var years = {};
    byName[k].forEach(function (it) { var y = it.v.year || it.year; if (y) years[y] = 1; });
    yearSplit[k] = Object.keys(years).length > 1;
  });
  var keyOf = function (it) { return it.nameKey + (yearSplit[it.nameKey] ? '|' + (it.v.year || it.year || '') : ''); };

  var parent = raw.map(function (_, i) { return i; });
  var find = function (i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  var union = function (a, b) { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  var firstByTmdb = {}, slots = {};
  raw.forEach(function (it, i) {
    it.idx = i;

    if (it.tmdb) {
      var reps = firstByTmdb[it.tmdb] || (firstByTmdb[it.tmdb] = []);
      var year = it.v.year || it.year || '';
      var joined = false;
      for (var r = 0; r < reps.length && !joined; r++) {
        var other = raw[reps[r]];
        var otherYear = other.v.year || other.year || '';

        if (/^\d+$/.test(it.tmdb) || other.nameKey === it.nameKey || (year && year === otherYear)) { union(reps[r], i); joined = true; }
      }
      if (!joined) reps.push(i);
    }
    var nk = keyOf(it);
    (slots[nk] || (slots[nk] = [])).push(it);
  });

  Object.keys(slots).forEach(function (nk) {
    var list = slots[nk];
    if (list.length < 2) return;
    var numeric = {};
    list.forEach(function (it) { if (/^\d+$/.test(it.tmdb)) numeric[it.tmdb] = 1; });
    var strict = Object.keys(numeric).length > 1;
    var anchor = -1;
    list.forEach(function (it) {
      if (strict && /^\d+$/.test(it.tmdb)) return;
      if (anchor === -1) anchor = it.idx; else union(anchor, it.idx);
    });
  });
  var buckets = {};
  raw.forEach(function (it, i) {
    var root = find(i);
    var g = buckets[root];
    if (!g) { g = buckets[root] = { list: [] }; groups.push(g); }
    g.list.push(it);
  });

  groups.forEach(function (g) {
    var keys = g.list.map(keyOf).sort();
    g.id = 'n' + keys[0];
  });

  var favBucketRef = kind === 'movies' ? favs.movie : favs.series;
  var resumeRef = kind === 'movies' ? resume.movie : resume.series;
  var favChanged = false, resumeChanged = false, versionChanged = false;
  var audioRank = function (a) {
    if (settings.vodAudio && a === settings.vodAudio) return 0;
    return a === '' ? 1 : (a === 'dub' ? 2 : (a === 'dual' ? 3 : 4));
  };
  var out = groups.map(function (g) {
    if (g.list.length === 1) return g.list[0];
    var list = g.list.map(function (it) {
      var v = it.v;
      var parts = [];
      if (v.audio === 'leg') parts.push('Legendado');
      else if (v.audio === 'dub') parts.push('Dublado');
      else if (v.audio === 'dual') parts.push('Dual áudio');
      if (v.res === 4) parts.push('4K'); else if (v.res === 3) parts.push('FHD'); else if (v.res === 2) parts.push('HD'); else if (v.res === 0) parts.push('SD');
      if (v.dv) parts.push('Dolby Vision');
      if (v.hdr) parts.push('HDR');
      if (v.ext) parts.push('Estendida');
      if (v.cam) parts.push('Cinema');
      return { item: it, label: parts.join(' · '), audio: v.audio, res: v.res, cam: v.cam, ext: v.ext };
    });

    list.sort(function (a, b) {
      return ((a.cam ? 1 : 0) - (b.cam ? 1 : 0)) || ((a.ext ? 1 : 0) - (b.ext ? 1 : 0)) || (audioRank(a.audio) - audioRank(b.audio)) || (b.res - a.res) || (a.item.order - b.item.order);
    });
    var seen = {};
    list.forEach(function (v) {
      var label = v.label || 'Padrão';
      seen[label] = (seen[label] || 0) + 1;
      v.label = seen[label] > 1 ? label + ' (' + seen[label] + ')' : label;
    });
    var best = list[0].item;
    var key = (kind === 'movies' ? 'M' : 'S') + g.id;
    var cats = {}, logo = '', added = 0, anyAdult = false, backdrop = '', plot = '';
    list.forEach(function (v) {
      var it = v.item;
      catListOf(it).forEach(function (c) { cats[c] = 1; });
      if (!logo && it.logo) logo = it.logo;
      if (!backdrop && it.backdrop) backdrop = it.backdrop;
      if (!plot && it.plot) plot = it.plot;
      if (it.added > added) added = it.added;
      if (it.adult) anyAdult = true;
    });
    var group = {
      kind: best.kind, key: key, id: best.id, name: best.v.base, logo: logo, backdrop: backdrop,
      cat: best.cat, cats: cats, adult: anyAdult, added: added, order: best.order,
      rating: best.rating, year: best.year || best.v.year, genre: best.genre, plot: plot, cast: best.cast,
      variants: list, sel: 0
    };
    var wanted = versionPref[key];
    list.forEach(function (v, n) {
      var it = v.item;
      if (wanted && it.key === wanted) group.sel = n;

      if (favBucketRef[it.key] && !favBucketRef[key]) { favBucketRef[key] = 1; favChanged = true; }
      if (resumeRef[it.key] && (!resumeRef[key] || (resumeRef[it.key].t || 0) > (resumeRef[key].t || 0))) {
        resumeRef[key] = resumeRef[it.key]; delete resumeRef[it.key]; resumeChanged = true;

        if (!wanted) { group.sel = n; versionPref[key] = it.key; versionChanged = true; }
      }
    });
    return group;
  });
  if (favChanged) saveJson(LS_FAVS, favs);
  if (resumeChanged) saveJson(LS_RESUME, resume);
  if (versionChanged) saveJson(LS_VERSION, versionPref);
  return out;
}

/* ---------- protected category (PIN) ---------- */

function openPin(mode) {
  ui.pin = '';
  ui.pinMode = mode === 'change' ? 'change-old' : 'unlock';
  ui.pinNew = '';
  renderPin();
  $('pin-msg').textContent = ui.pinMode === 'unlock' ? 'Digite o código' : 'Código atual';
  $('pin').classList.remove('hidden');
  $('pinpad').__last = null;
  $('pinpad').querySelector('[data-digit="1"]').focus();
}
function closePin() {
  var back = ui.pinMode === 'unlock' ? 'set-pin' : 'set-pin-change';
  $('pin').classList.add('hidden');
  ui.pin = '';
  $(back).focus();
}
function renderPin() {
  var dots = $('pin-dots').children;
  for (var i = 0; i < dots.length; i++) dots[i].classList.toggle('on', i < ui.pin.length);
}
function pinDigit(digit) {
  if (ui.pin.length >= 4) return;
  ui.pin += digit;
  renderPin();
  if (ui.pin.length < 4) return;
  var typed = ui.pin;
  var again = function (msg) { $('pin-msg').textContent = msg; setTimeout(function () { ui.pin = ''; renderPin(); }, 350); };
  if (ui.pinMode === 'unlock') {
    if (typed === adultPin()) {
      ui.adultUnlocked = true;
      closePin();
      renderSettings();
      toast('Liberado. A categoria aparece no fim da lista de categorias.');
    } else again('Código incorreto');
  } else if (ui.pinMode === 'change-old') {
    if (typed === adultPin()) { ui.pinMode = 'change-new'; again('Novo código (4 números)'); }
    else again('Código incorreto');
  } else if (ui.pinMode === 'change-new') {
    ui.pinNew = typed; ui.pinMode = 'change-repeat'; again('Repita o novo código');
  } else {
    if (typed === ui.pinNew) {
      try { localStorage.setItem(LS_PIN, typed); } catch (e) {}
      closePin();
      toast('Código de acesso trocado.');
    } else { ui.pinMode = 'change-new'; again('Não conferiu. Novo código'); }
  }
}
function lockAdult() {
  ui.adultUnlocked = false;
  if (player.item && player.item.adult) stopVideo();
  if (ui.focusedLive && ui.focusedLive.adult) ui.focusedLive = null;
  if (ui.live.cat === CAT_ADULT) ui.live.cat = CAT_ALL;
  ['movies', 'series'].forEach(function (k) { if (ui.vodState[k].cat === CAT_ADULT) ui.vodState[k].cat = CAT_HOME; });
}

/* ---------- diagnostics: what the provider sends ---------- */

function redact(value) {

  var s = data.source || {};
  var text = JSON.stringify(value, function (key, v) {
    if (/^(username|password)$/i.test(key)) return '•••';
    return v;
  }, 2) || 'null';
  [s.username, s.password].forEach(function (secret) {
    if (secret) text = text.split(secret).join('•••').split(encodeURIComponent(secret)).join('•••');
  });
  return text;
}
function openDiag() {
  var lines = [];
  var src = data.source || {};
  lines.push('Fonte: ' + (src.type === 'xtream' ? 'API do provedor (Xtream Codes)' : 'lista M3U'));
  lines.push('Ao vivo: ' + (data.live.raw || []).length + ' canais do provedor, ' + data.live.items.length + ' na lista (agrupados)');
  lines.push('Com ícone: ' + (data.live.raw || []).filter(function (i) { return i.logo; }).length +
    ' · marcados como adulto: ' + (data.live.raw || []).filter(function (i) { return i.adult; }).length);
  ['movies', 'series'].forEach(function (k) {
    var lib = data[k];
    lines.push((k === 'movies' ? 'Filmes: ' : 'Séries: ') + (lib.loaded ? lib.items.length + ' (com capa: ' +
      lib.items.filter(function (i) { return i.logo; }).length + ', adulto: ' +
      lib.items.filter(function (i) { return i.adult; }).length + ', com data: ' +
      lib.items.filter(function (i) { return i.added; }).length + ') · do provedor: ' + (lib.raw || []).length +
      ', identificados pelo TMDB (id ou capa): ' + (lib.raw || []).filter(function (i) { return i.tmdb; }).length +
      ', títulos com mais de uma versão: ' + lib.items.filter(function (i) { return i.variants; }).length
      : 'ainda não carregado (abra a aba uma vez)'));
  });

  [['live', 'Ao vivo'], ['movies', 'Filmes'], ['series', 'Séries']].forEach(function (pair) {
    var lib = data[pair[0]];
    var rawList = lib.raw || [];
    if (!rawList.length) return;
    var byCat = {}, byName = 0, shown = 0;
    rawList.forEach(function (i) {
      if (!i.adult) return;
      var hit = false;
      catListOf(i).forEach(function (c) { if (ADULT_CAT_RE.test(c)) { byCat[c] = (byCat[c] || 0) + 1; hit = true; } });
      if (!hit) byName++;
    });
    lines.push('');
    lines.push('── ' + pair[1] + ': categorias tratadas como adultas ──');
    Object.keys(byCat).sort(function (a, b) { return byCat[b] - byCat[a]; }).slice(0, 25).forEach(function (c) {
      lines.push('  ' + byCat[c] + '  ' + c); shown++;
    });
    if (byName) lines.push('  ' + byName + '  (pelo nome do item ou marca do provedor)');
    if (!shown && !byName) lines.push('  nenhuma');
    var groups = lib.items.filter(function (i) { return i.variants; })
      .sort(function (a, b) { return b.variants.length - a.variants.length; }).slice(0, 8);
    if (groups.length) {
      lines.push('── ' + pair[1] + ': maiores agrupamentos ──');
      groups.forEach(function (g) {
        lines.push('  ' + g.name + ' (' + g.variants.length + '): ' + g.variants.slice(0, 6).map(function (v) { return v.item.name; }).join(' | '));
      });
    }
  });
  lines.push('');
  lines.push('── saúde do app ──');
  lines.push('aberto há ' + Math.round((Date.now() - splashAt) / 60000) + ' min · última atualização da lista há ' + Math.round((Date.now() - (ui.lastRefresh || Date.now())) / 60000) + ' min');
  lines.push('último erro interno: ' + (ui.lastError || 'nenhum'));
  lines.push('');
  if (data.account) { lines.push('── conta (user_info) ──'); lines.push(redact(data.account)); lines.push(''); }
  [['live', 'canal ao vivo (get_live_streams)'], ['liveCategory', 'categoria (get_live_categories)'],
   ['movie', 'filme (get_vod_streams)'], ['series', 'série (get_series)'], ['m3u', 'item da lista M3U']].forEach(function (pair) {
    if (data.sample[pair[0]]) { lines.push('── exemplo: ' + pair[1] + ' ──'); lines.push(redact(data.sample[pair[0]])); lines.push(''); }
  });
  $('diag-title').textContent = 'Dados do provedor';
  $('diag-body').textContent = lines.join('\n');
  $('diag-body').scrollTop = 0;
  $('diag').classList.remove('hidden');
}
function closeDiag() {
  var audit = $('diag-title').textContent === 'Histórico de erros';
  $('diag').classList.add('hidden');
  $(audit ? 'set-audit' : 'set-diag').focus();
}

/* ---------- channels grouped by quality ---------- */

// Groups quality/audio variants of a channel (4K, FHD, HD, SD, H265, subtitled) into one entry.
function rebuildLive() {
  var raw = data.live.raw || [];
  if (!settings.group) { data.live.items = raw; return; }
  var groups = {}, out = [];
  raw.forEach(function (it) {
    var q = P.parseQuality(it.name);
    var id = normalize(q.base);
    var g = groups[id];
    if (!g) {
      g = groups[id] = { base: q.base, list: [] };
      out.push(g);
    }
    g.list.push({ item: it, label: q.label, rank: q.rank, alt: q.alt, audio: q.audio === 'leg' ? 'leg' : '' });
  });
  var favChanged = false;
  data.live.items = out.map(function (g) {
    if (g.list.length === 1) return g.list[0].item;
    g.list.sort(function (a, b) {

      var pa = a.audio ? 1 : 0, pb = b.audio ? 1 : 0;
      return (pa - pb) || (b.rank - a.rank) || ((a.alt ? 1 : 0) - (b.alt ? 1 : 0)) || (a.label.length - b.label.length) || (a.item.order - b.item.order);
    });
    var seen = {};
    g.list.forEach(function (v) {
      var label = v.label || 'Padrão';
      var id = v.audio + '|' + label;
      seen[id] = (seen[id] || 0) + 1;
      v.label = seen[id] > 1 ? label + ' (' + seen[id] + ')' : label;
    });
    var best = g.list[0].item;
    var logo = '';
    var cats = {};
    var anyAdult = false;
    g.list.forEach(function (v) { if (!logo && v.item.logo) logo = v.item.logo; catListOf(v.item).forEach(function (c) { cats[c] = 1; }); if (v.item.adult) anyAdult = true; });
    var key = 'g:' + normalize(g.base);
    var group = {
      kind: 'live', key: key, id: best.id, name: g.base, logo: logo,
      cat: best.cat, cats: cats, epgId: best.epgId, order: best.order, adult: anyAdult,
      variants: g.list, sel: 0
    };
    var wanted = qualityPref[key];
    g.list.forEach(function (v, n) {
      if (wanted && v.item.key === wanted) group.sel = n;

      if (favs.live[v.item.key] && !favs.live[key]) { favs.live[key] = 1; favChanged = true; }
    });
    return group;
  });
  if (favChanged) saveJson(LS_FAVS, favs);
}
function currentVariant(item) { return item && item.variants ? item.variants[item.sel].item : item; }
function variantLabel(item) {
  if (!item || !item.variants) return '';
  var v = item.variants[item.sel];
  return v.label + (v.audio === 'leg' ? ' LEG' : '');
}
function hasBothAudios(item) {
  var plain = false, leg = false;
  item.variants.forEach(function (v) { if (v.audio === 'leg') leg = true; else plain = true; });
  return plain && leg;
}

// Dubbed/subtitled is a per-channel choice.
function toggleLiveAudio(item) {
  if (!item || !item.variants) return;
  var cur = item.variants[item.sel];
  var want = cur.audio === 'leg' ? '' : 'leg';
  var best = -1, bestScore = Infinity;
  item.variants.forEach(function (v, n) {
    if (v.audio !== want) return;
    var score = (v.label === cur.label ? 0 : 10) + Math.abs(v.rank - cur.rank) + (v.alt ? 0.5 : 0);
    if (score < bestScore) { bestScore = score; best = n; }
  });
  if (best === -1) return;

  setVariant(item, best);
  toast(want === 'leg' ? 'Legendado · ' + item.variants[best].label : 'Dublado · ' + item.variants[best].label);
}
function qualityChipsHtml(item, cls) {
  var audio = item.variants[item.sel].audio;
  var html = item.variants.map(function (v, n) {
    if (v.audio !== audio) return '';
    return '<button class="' + cls + (n === item.sel ? ' active' : '') + '" data-focusable data-variant="' + n + '">' +
      escapeHtml(v.label) + '</button>';
  }).join('');
  if (hasBothAudios(item)) {
    html += '<button class="' + cls + ' audio' + (audio === 'leg' ? ' on' : '') + '" data-focusable data-audio="1">' +
      (audio === 'leg' ? '✓ Legendado' : 'Legendado') + '</button>';
  }
  return html;
}

function setVariant(item, index) {
  if (!item || !item.variants || !item.variants[index]) return;
  var changed = item.sel !== index;
  item.sel = index;
  qualityPref[item.key] = item.variants[index].item.key;
  saveJson(LS_QUALITY, qualityPref);
  refreshQualityUi(item);
  if (changed && player.item === item) playItem(item, { full: player.full, list: player.list });
}
function refreshQualityUi(item) {
  var row = findRow($('live-chans'), item.key);
  var badge = row && row.querySelector('.q');
  if (badge) badge.textContent = variantLabel(item);
  if (ui.focusedLive === item) renderQualityChips(item);
}
function renderQualityChips(item) {
  var box = $('info-quals');
  box.__last = null;
  if (!item || !item.variants) { box.innerHTML = ''; box.classList.add('hidden'); return; }
  var hadAudioFocus = document.activeElement && document.activeElement.parentNode === box && document.activeElement.hasAttribute('data-audio');
  var hadFocus = document.activeElement && document.activeElement.parentNode === box;
  box.innerHTML = qualityChipsHtml(item, 'qchip');
  box.classList.remove('hidden');
  if (hadFocus) {
    var again = hadAudioFocus ? box.querySelector('[data-audio]') : box.querySelector('.active');
    if (again) again.focus();
  }
}

/* ---------- categories ---------- */

var indexCache = [];
function sortKey(it) {

  return it.sk || (it.sk = (it.norm || (it.norm = normalize(it.name))).replace(/\d+/g, function (d) { return ('000000' + d).slice(-7); }));
}

// After a list swap, release indexes (and with them the old catalogues).
function dropStaleIndexes() {
  indexCache = indexCache.filter(function (e) {
    return e.src === data.live.items || e.src === data.movies.items || e.src === data.series.items;
  });
}
/*
 * Catalogue index, built once per list and sort mode: sorted items, visible and
 * adult items, items per category and a key map. Nothing else should scan the
 * whole catalogue.
 */
function getIndex(items) {
  for (var c = 0; c < indexCache.length; c++) {
    if (indexCache[c].src === items && indexCache[c].mode === settings.sort) return indexCache[c];
  }
  var sorted = items.slice();
  if (settings.sort === 'az') {
    for (var i = 0; i < sorted.length; i++) sortKey(sorted[i]);
    sorted.sort(function (a, b) { return a.sk < b.sk ? -1 : (a.sk > b.sk ? 1 : a.order - b.order); });
  } else sorted.sort(function (a, b) { return a.order - b.order; });
  var idx = { src: items, mode: settings.sort, sorted: sorted, visible: [], adult: [], cats: {}, catOrder: [], byKey: {}, hasAdded: false, newest: null };
  var seen = {};
  for (var j = 0; j < items.length; j++) {
    var it = items[j];
    idx.byKey[it.key] = it;
    if (it.adult) continue;
    var names = it.cats ? Object.keys(it.cats) : [it.cat];
    for (var n = 0; n < names.length; n++) if (!seen[names[n]]) { seen[names[n]] = 1; idx.catOrder.push(names[n]); }
  }
  for (var k = 0; k < sorted.length; k++) {
    var item = sorted[k];
    if (item.adult) { idx.adult.push(item); continue; }
    idx.visible.push(item);
    if (item.added) idx.hasAdded = true;
    var cats = item.cats ? Object.keys(item.cats) : [item.cat];
    for (var q = 0; q < cats.length; q++) (idx.cats[cats[q]] || (idx.cats[cats[q]] = [])).push(item);
  }
  idx.catSorted = settings.sort === 'az' ? idx.catOrder.slice().sort(compareNames) : idx.catOrder;
  indexCache = indexCache.filter(function (e) { return e.src !== items; }).slice(-4);
  indexCache.push(idx);
  return idx;
}
function bucketOf(map, kind) { return kind === 'live' ? map.live : (kind === 'movies' ? map.movie : map.series); }

function pickByKeys(idx, map) {
  var out = [];
  if (!map) return out;
  Object.keys(map).forEach(function (key) { var it = idx.byKey[key]; if (it && !it.adult) out.push(it); });
  return out;
}

function buildCats(items, kind) {
  var idx = getIndex(items);
  var order = idx.catSorted;
  var favCount = pickByKeys(idx, bucketOf(favs, kind)).length;
  var contCount = kind !== 'live' ? pickByKeys(idx, bucketOf(resume, kind)).length : 0;
  var cats = kind !== 'live' ? [{ name: CAT_HOME, count: '' }] : [];
  if (kind !== 'live' && contCount) cats.push({ name: CAT_CONT, count: contCount });
  cats.push({ name: CAT_FAV, count: favCount });
  if (kind !== 'live') {

    if (idx.hasAdded) cats.push({ name: CAT_NEW, count: Math.min(NEW_LIMIT, idx.visible.length) });
    order.filter(function (name) { return RELEASE_CAT_RE.test(name); })
      .forEach(function (name) { cats.push({ name: name, count: idx.cats[name].length }); });
    order = order.filter(function (name) { return !RELEASE_CAT_RE.test(name); });
  }
  cats.push({ name: CAT_ALL, count: idx.visible.length });
  order.forEach(function (name) { cats.push({ name: name, count: idx.cats[name].length }); });
  if (ui.adultUnlocked && idx.adult.length) cats.push({ name: CAT_ADULT, count: idx.adult.length });
  return cats;
}

function renderCats(which) {
  var isLive = which === 'live';
  var box = $(isLive ? 'live-cats' : 'vod-cats');
  var items = isLive ? data.live.items : data[ui.vod.kind].items;
  var active = isLive ? ui.live.cat : ui.vodState[ui.vod.kind].cat;
  var focusedCat = (document.activeElement && document.activeElement.parentNode === box)
    ? document.activeElement.getAttribute('data-cat') : null;
  var html = buildCats(items, isLive ? 'live' : ui.vod.kind).map(function (cat) {
    return '<button class="cat' + (cat.name === active ? ' active' : '') + '" data-focusable data-cat="' +
      escapeHtml(cat.name) + '"><span class="c-name">' + escapeHtml(cat.name) +
      '</span><span class="c-count">' + (cat.count === '' ? '' : fmt(cat.count)) + '</span></button>';
  }).join('');
  box.innerHTML = html;
  box.__last = null;
  if (focusedCat !== null) {
    var again = box.querySelector('[data-cat="' + cssEscape(focusedCat) + '"]') || box.querySelector('.cat');
    if (again) again.focus();
  }
}

function filterItems(items, cat, query, kind) {
  var idx = getIndex(items);
  var q = normalize(query).replace(/\s+/g, ' ').trim();
  if (cat === CAT_ADULT && !ui.adultUnlocked) cat = CAT_ALL;
  if (cat === CAT_HOME) cat = CAT_ALL;

  if (q) return searchItems(cat === CAT_ADULT ? idx.adult : idx.visible, q);
  if (cat === CAT_ADULT) return idx.adult;
  if (cat === CAT_ALL) return idx.visible;
  if (cat === CAT_NEW) {
    return idx.newest || (idx.newest = idx.visible.filter(function (it) { return it.added; })
      .sort(function (a, b) { return b.added - a.added; }).slice(0, NEW_LIMIT));
  }
  if (cat === CAT_FAV) {
    return pickByKeys(idx, bucketOf(favs, kind)).sort(settings.sort === 'az'
      ? function (a, b) { return sortKey(a) < sortKey(b) ? -1 : (sortKey(a) > sortKey(b) ? 1 : 0); }
      : function (a, b) { return a.order - b.order; });
  }
  if (cat === CAT_CONT) {
    var map = bucketOf(resume, kind) || {};
    return pickByKeys(idx, map).sort(function (a, b) { return ((map[b.key] || {}).t || 0) - ((map[a.key] || {}).t || 0); });
  }
  return idx.cats[cat] || [];
}

// Accent- and case-insensitive, any word order; prefix matches first, then word-start, then the rest.
function searchItems(pool, q) {
  var tokens = q.split(' ');
  var first = [], word = [], rest = [];
  for (var i = 0; i < pool.length; i++) {
    var it = pool[i];
    var n = it.norm || (it.norm = normalize(it.name));
    var ok = true;
    for (var t = 0; t < tokens.length; t++) if (n.indexOf(tokens[t]) === -1) { ok = false; break; }
    if (!ok) continue;
    if (n.indexOf(q) === 0) first.push(it);
    else if (n.indexOf(' ' + tokens[0]) !== -1) word.push(it);
    else rest.push(it);
  }
  return first.concat(word, rest);
}

/* ---------- live TV: channel list ---------- */

// imgur answers a deleted logo with a 161x81 "removed" picture instead of an error
function logoGone(img) { return img.naturalWidth === 161 && img.naturalHeight === 81; }
function logoImg(url, attr) {
  return '<img decoding="async" ' + attr + '="' + escapeHtml(url) + '" alt="" onerror="this.remove()"' +
    (/imgur\.com/i.test(url) ? ' onload="if(logoGone(this))this.remove()"' : '') + '>';
}
function chanHtml(item) {
  return '<button class="chan' + (player.item === item ? ' playing' : '') + '" data-focusable data-key="' + escapeHtml(item.key) + '">' +
    '<span class="logo">' + escapeHtml(initialOf(item.name)) +
    (item.logo ? logoImg(item.logo, 'src') : '') + '</span>' +
    '<span class="name">' + escapeHtml(item.name) + '</span>' +
    (player.item === item ? '<span class="live-dot"></span>' : '') +
    (item.variants ? '<span class="q">' + escapeHtml(variantLabel(item)) + '</span>' : '') +
    (isFav(item) ? '<span class="star">★</span>' : '') + '</button>';
}

function renderLiveList(keepFocus) {
  var box = $('live-chans');
  var hadFocus = keepFocus && document.activeElement && document.activeElement.parentNode === box;
  var focusedKey = hadFocus ? document.activeElement.getAttribute('data-key') : null;
  ui.live.list = filterItems(data.live.items, ui.live.cat, ui.live.query, 'live');
  var oldTop = box.__win ? box.__win.top : 0;
  winSetup(box, ui.live.list, chanHtml, { rowH: 86 });
  ui.live.rendered = box.__win.end;
  var n = ui.live.list.length;
  // category on the left, how many on the right
  var searching = !!ui.live.query.trim();
  $('live-count').innerHTML = '<span class="cl-cat">' + escapeHtml(searching ? 'Busca em todos os canais' : (ui.live.cat === CAT_ALL ? 'Todos os canais' : ui.live.cat)) +
    '</span><span class="cl-n">' + fmt(n) + (searching ? (n === 1 ? ' resultado' : ' resultados') : (n === 1 ? ' canal' : ' canais')) + '</span>';
  $('live-empty').classList.toggle('hidden', n > 0);
  $('live-empty').textContent = ui.live.cat === CAT_FAV && !ui.live.query
    ? 'Nenhum favorito ainda. Segure OK em um canal para favoritar.' : 'Nenhum canal aqui.';
  if (hadFocus) {
    var again = focusedKey && ensureLiveRendered(liveByKey(focusedKey), oldTop);
    if (!again) again = box.querySelector('.chan');
    if (again) again.focus(); else focusZone('live-cats');
  }
}

/*
 * Windowed ("virtual") list with fixed rows. The box always shows a whole number
 * of rows: its height is split into `rows` equal rows (--row-h) and it only
 * ever scrolls by whole rows (w.top), so no item is cut in half. Only about
 * three screens of items stay in the DOM; the rows removed above are replaced
 * by a ::before spacer (--win-h). Padding on the scroll box must not be used
 * for that: a flex item never shrinks below its own padding, so the box would
 * outgrow the screen.
 *   want.rows  fixed number of rows (poster grid; the columns follow from it)
 *   want.rowH  approximate row height (lists; the number of rows follows)
 */
var INTRO_END = 90 * 1000;   // "Skip intro" is offered before this point of an episode and jumps to it
var WIN_BOTTOM = 14;     // space kept between the last row and the bottom of the screen
var POSTER_EXTRA = 58;   // height a poster needs besides its cover: margins and the title line
function winSetup(box, list, html, want) {
  var cols = +box.getAttribute('data-cols') || 1;
  var room = Math.floor((box.parentNode.getBoundingClientRect().bottom - box.getBoundingClientRect().top) / uiScale()) - WIN_BOTTOM;
  if (!(room > 100)) room = 900;
  var rows = want.rows || Math.max(1, Math.round(room / want.rowH));
  var pitch = Math.floor(room / rows);
  if (want.rows && box.clientWidth > 300) {
    // as many columns as keep the covers close to 2:3
    var gap = 18, coverW = (pitch - POSTER_EXTRA) * 2 / 3;
    cols = Math.max(3, Math.round((box.clientWidth - 16 + gap) / (coverW + gap)));
    box.setAttribute('data-cols', cols);
    box.style.gridTemplateColumns = 'repeat(' + cols + ', 1fr)';
  }
  box.style.setProperty('--row-h', pitch + 'px');
  box.style.height = list.length ? (pitch * rows) + 'px' : '0px';
  var half = Math.ceil((rows + 1) / 2) * cols;
  var w = box.__win = { list: list, html: html, cols: cols, rows: rows, pitch: pitch, chunk: half, max: half * 6, start: 0, end: 0, top: 0 };
  box.innerHTML = '';
  box.__last = null;
  winPad(box);
  box.scrollTop = 0;
  if (!box.__snap) { box.__snap = true; box.addEventListener('scroll', function () { winSnap(box); }); }
  while (w.end - w.start < w.chunk * 4 && winAppend(box)) {}
  loadCovers(box, 0, (rows + 1) * cols);
}
function winPad(box) {
  var w = box.__win;
  if (w && w.start > 0) { box.style.setProperty('--win-h', (w.start / w.cols * w.pitch) + 'px'); box.classList.add('win-on'); }
  else box.classList.remove('win-on');
}
// Keeps the box on a whole row, whatever else tried to scroll it.
function winSnap(box) {
  var w = box.__win;
  if (!w) return;
  var y = w.top * w.pitch;
  if (box.scrollTop !== y) box.scrollTop = y;
}
// Scrolls by whole rows so the item at `index` is visible; a far jump centres it.
function winScroll(box, index) {
  var w = box.__win;
  var row = Math.floor(index / w.cols), top = w.top;
  if (row < top - 1 || row > top + w.rows) top = row - Math.floor((w.rows - 1) / 2);
  else if (row < top) top = row;
  else if (row > top + w.rows - 1) top = row - w.rows + 1;
  var last = Math.max(0, Math.ceil(w.list.length / w.cols) - w.rows);
  w.top = Math.max(0, Math.min(last, top));
  box.scrollTop = w.top * w.pitch;
}
function winAppend(box) {
  var w = box.__win;
  if (!w || w.end >= w.list.length) return false;
  var slice = w.list.slice(w.end, w.end + w.chunk);
  box.insertAdjacentHTML('beforeend', slice.map(w.html).join(''));
  w.end += slice.length;
  if (w.end - w.start > w.max) {
    for (var i = 0; i < w.chunk; i++) box.removeChild(box.firstChild);
    w.start += w.chunk; winPad(box);
  }
  return true;
}
function winPrepend(box) {
  var w = box.__win;
  if (!w || !w.start) return false;
  var n = Math.min(w.chunk, w.start);
  box.insertAdjacentHTML('afterbegin', w.list.slice(w.start - n, w.start).map(w.html).join(''));
  w.start -= n;
  winPad(box);
  if (w.end - w.start > w.max) {
    var drop = Math.min(w.chunk, w.end - w.start - w.chunk);
    drop -= drop % w.cols;
    for (var i = 0; i < drop; i++) box.removeChild(box.lastChild);
    w.end -= drop;
  }
  return true;
}

// Makes sure the item at `index` is in the DOM, jumping the window if it is far away.
function winEnsure(box, index) {
  var w = box.__win;
  if (!w || index < 0 || index >= w.list.length) return;
  if (index >= w.start && index < w.end) return;
  if (index >= w.end && index < w.end + w.chunk * 2) { while (w.end <= index && winAppend(box)) {} return; }
  if (index < w.start && index >= w.start - w.chunk) { winPrepend(box); return; }

  var edge = (w.rows + 1) * w.cols;
  var start = Math.max(0, Math.floor((index - edge) / w.chunk) * w.chunk);
  box.innerHTML = '';
  box.__last = null;
  w.start = w.end = start;
  winPad(box);
  var until = Math.min(w.list.length, index + edge + 1);
  while (w.end < until && winAppend(box)) {}
}
// Brings an item into the DOM and into view. `top` keeps the previous scroll row when the item is still visible from it.
function winShow(box, index, top) {
  var w = box.__win;
  if (!w || index < 0) return;
  winEnsure(box, index);
  if (top != null) w.top = top;
  winScroll(box, index);
  var pos = index - w.start, edge = (w.rows + 1) * w.cols;
  if (w.end < w.list.length && pos >= (w.end - w.start) - edge) winAppend(box);
  loadCovers(box, index - w.start - edge, index - w.start + edge + w.cols);
}

function winOnFocus(box, el) {
  var w = box.__win;
  if (!w) return;
  var pos = Array.prototype.indexOf.call(box.children, el);
  if (pos === -1) return;
  var edge = (w.rows + 1) * w.cols;
  if (w.end < w.list.length && pos >= (w.end - w.start) - edge) { winAppend(box); pos = Array.prototype.indexOf.call(box.children, el); }
  else if (w.start > 0 && pos < edge) { winPrepend(box); pos = Array.prototype.indexOf.call(box.children, el); }
  loadCovers(box, pos - edge, pos + edge + w.cols);
  winScroll(box, w.start + pos);
}
// Down on the last item of a list goes back to its first one.
function winWrap(box) {
  var w = box.__win;
  if (!w || w.list.length <= w.rows * w.cols) return false;
  winEnsure(box, 0);
  w.top = 0;
  return focusEl(box.firstElementChild);
}

/*
 * Covers are written with data-src and only get a src here. Callers ask for the
 * visible items plus the next row (or the next few in a strip), so a cover is
 * already decoded when it scrolls into view.
 */
function loadCovers(box, from, to) {
  var kids = box.children;
  if (from < 0) from = 0;
  if (to > kids.length) to = kids.length;
  for (var i = from; i < to; i++) {
    var el = kids[i];
    if (el.__cov) continue;
    el.__cov = 1;
    var img = el.querySelector('img[data-src]');
    if (img) { img.src = img.getAttribute('data-src'); img.removeAttribute('data-src'); }
  }
}
var STRIP_AHEAD = 11;   // covers loaded in a strip: the ones on screen plus a few ahead
function loadStripCovers(strip, pos) { loadCovers(strip, pos - 3, pos + STRIP_AHEAD); }

function appendLive() {
  winAppend($('live-chans'));
  ui.live.rendered = $('live-chans').__win ? $('live-chans').__win.end : 0;
}
function findRow(box, key) { return box.querySelector('[data-key="' + cssEscape(key) + '"]'); }
function liveByKey(key) { return getIndex(data.live.items).byKey[key] || null; }
function ensureLiveRendered(item, top) {
  var index = ui.live.list.indexOf(item);
  if (index === -1) return null;
  winShow($('live-chans'), index, top);
  ui.live.rendered = $('live-chans').__win.end;
  return findRow($('live-chans'), item.key);
}
function markPlayingRow() {
  var rows = $('live-chans').querySelectorAll('.chan.playing');
  for (var i = 0; i < rows.length; i++) {
    rows[i].classList.remove('playing');
    var dot = rows[i].querySelector('.live-dot');
    if (dot) dot.parentNode.removeChild(dot);
  }
  if (player.item && player.item.kind === 'live') {
    var row = findRow($('live-chans'), player.item.key);
    if (row) {
      row.classList.add('playing');
      var dotEl = document.createElement('span');
      dotEl.className = 'live-dot';
      row.insertBefore(dotEl, row.querySelector('.q, .star'));
    }
  }
}

/* ---------- live TV: info panel and guide ---------- */

function epgCandidates(item) {
  var cur = currentVariant(item);
  if (!item.variants) return [cur];
  var out = [cur], seen = {};
  seen[cur.epgId || ''] = 1;
  item.variants.forEach(function (v) {
    var id = v.item.epgId || '';
    if (v.item === cur || !id || seen[id]) return;
    seen[id] = 1; out.push(v.item);
  });
  return out.slice(0, 3);
}
function fetchShortEpg(src) {
  return apiGet('get_short_epg', '&stream_id=' + encodeURIComponent(src.id) + '&limit=8').then(function (res) {
    var now = Date.now();
    var list = (res && Array.isArray(res.epg_listings) ? res.epg_listings : []).map(function (e) {
      return {
        title: b64utf8(e.title) || 'Sem título',
        desc: b64utf8(e.description),
        start: new Date((+e.start_timestamp) * 1000),
        stop: new Date((+e.stop_timestamp) * 1000)
      };
    }).filter(function (p) { return !isNaN(p.start) && !isNaN(p.stop) && p.stop.getTime() > now; })
      .sort(function (a, b) { return a.start - b.start; });
    var entry = { at: now, now: null, upcoming: [] };
    list.forEach(function (p) {
      if (p.start.getTime() <= now) entry.now = p; else entry.upcoming.push(p);
    });
    return entry;
  });
}

function capInfoCache() {
  var keys = Object.keys(data.infoCache);
  if (keys.length <= 60) return;
  keys.slice(0, keys.length - 40).forEach(function (k) { delete data.infoCache[k]; });
}
function capEpgCache() {
  var keys = Object.keys(data.epgCache);
  if (keys.length <= 300) return;
  var now = Date.now();
  keys.forEach(function (k) { if (now - data.epgCache[k].at > 5 * 60 * 1000) delete data.epgCache[k]; });
}
// Programme guide: memory only, 5 minutes per channel, never written to disk.
function getEpg(item, callback) {
  if (!item) return;
  var candidates = epgCandidates(item);
  var cur = candidates[0];
  if (!data.source || data.source.type !== 'xtream') {
    var guide = null;
    candidates.forEach(function (c) { if (!guide && c.epgId && data.epgXml[c.epgId]) guide = data.epgXml[c.epgId]; });
    callback(guide ? { now: guide.now, upcoming: guide.upcoming || (guide.next ? [guide.next] : []) } : null);
    return;
  }
  var cached = data.epgCache[cur.key];
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) { callback(cached); return; }
  var tryNext = function (n) {
    fetchShortEpg(candidates[n]).then(function (entry) {
      var empty = !entry.now && !entry.upcoming.length;
      if (empty && n + 1 < candidates.length) { tryNext(n + 1); return; }
      data.epgCache[cur.key] = entry;
      capEpgCache();
      callback(entry);
    }).catch(function () {
      if (n + 1 < candidates.length) tryNext(n + 1); else callback(null);
    });
  };
  tryNext(0);
}

function showLiveInfo(item) {
  ui.focusedLive = item;
  $('info-name').textContent = item.name;
  $('info-group').textContent = item.cat || '';
  $('info-fav').classList.toggle('hidden', !isFav(item));
  fitMarquee('info-name'); fitMarquee('info-group');
  renderQualityChips(item);
  showPreviewCover(item);
  updatePreviewBadge();

  clearTimeout(timers.epg);
  var cached = data.epgCache[currentVariant(item).key];
  if (cached || !data.source || data.source.type !== 'xtream') {
    getEpg(item, function (guide) { if (ui.focusedLive === item) renderLiveEpg(guide); });
  } else {
    renderLiveEpg(undefined);
    timers.epg = setTimeout(function () {
      getEpg(item, function (guide) { if (ui.focusedLive === item) renderLiveEpg(guide); });
    }, 280);
  }
  clearTimeout(timers.autoPrev);
  if (settings.autoPreview && player.item !== item) {
    timers.autoPrev = setTimeout(function () {
      if (ui.focusedLive === item && ui.tab === 'live' && !player.full) playItem(item, { full: false });
    }, 1200);
  }
}

function renderLiveEpg(guide) {
  var hasNow = !!(guide && guide.now);
  var upcoming = guide && guide.upcoming ? guide.upcoming.slice(0, hasNow ? 4 : 6) : [];
  $('info-now').classList.toggle('hidden', !hasNow);
  $('info-next').classList.toggle('hidden', !upcoming.length);
  $('info-noepg').classList.toggle('hidden', guide === undefined || hasNow || upcoming.length > 0);
  if (hasNow) {
    var p = guide.now;
    $('info-now-time').textContent = formatClock(p.start) + ' – ' + formatClock(p.stop);
    $('info-now-title').textContent = p.title;
    $('info-now-desc').textContent = p.desc || '';
    fitMarquee('info-now-title');
    $('info-now-bar').style.width = progressOf(p) + '%';
  }

  var box = $('info-next-list');
  var inside = document.activeElement && document.activeElement.parentNode && document.activeElement.parentNode.parentNode === box;
  var keepIdx = inside ? +document.activeElement.getAttribute('data-i') : -1;
  var item = ui.focusedLive;
  ui.liveUpcoming = upcoming;
  box.innerHTML = upcoming.map(function (p, i) {
    var on = item && hasReminder(item.key, +p.start);
    return '<li><button class="next-item' + (on ? ' on' : '') + '" data-focusable data-i="' + i + '">' +
      '<span class="t">' + formatClock(p.start) + '</span><span class="n">' + escapeHtml(p.title) + '</span>' +
      REM_TAIL + '</button></li>';
  }).join('');
  box.__last = null;
  if (inside) { var again = box.querySelector('[data-i="' + keepIdx + '"]') || box.querySelector('button'); if (again) again.focus(); else focusZone('live-chans'); }
}

var ICON_BELL = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2.2h-15z"/><path d="M10 20.6a2.1 2.1 0 0 0 4 0"/></svg>';
// Tail of a programme row: bell when a reminder exists; the action label shows on the focused row (CSS).
var REM_TAIL = '<span class="bell">' + ICON_BELL + '</span><span class="rem-act"></span>';
var REMIND_AHEAD = 2 * 60 * 1000;   // the alert shows this long before the programme starts
var reminders = loadJson(LS_REMIND, []);
if (!Array.isArray(reminders)) reminders = [];
var nextRemindAt = 0;
// Programme reminders. Checked from the clock tick with a single numeric comparison.
function saveReminders() {
  var now = Date.now();
  reminders = reminders.filter(function (r) { return r && r.start > now - 60000; })
    .sort(function (a, b) { return a.start - b.start; }).slice(0, 30);
  nextRemindAt = reminders.length ? reminders[0].start - REMIND_AHEAD : 0;
  saveJson(LS_REMIND, reminders);
}
function hasReminder(key, start) {
  for (var i = 0; i < reminders.length; i++) if (reminders[i].k === key && reminders[i].start === +start) return true;
  return false;
}
function toggleReminder(item, prog) {
  if (!item || !prog) return false;
  var start = +prog.start;
  if (start <= Date.now()) { toast('Esse programa já começou.'); return false; }
  var on = !hasReminder(item.key, start);
  if (on) reminders.push({ k: item.key, name: item.name, title: prog.title, start: start });
  else reminders = reminders.filter(function (r) { return !(r.k === item.key && r.start === start); });
  saveReminders();
  toast(on ? 'Lembrete criado: ' + prog.title + ' às ' + formatClock(prog.start) + ' · ' + item.name : 'Lembrete removido.');
  renderSettings();
  return on;
}
/*
 * Due reminders pop up REMIND_AHEAD before the programme starts and stay until
 * the user answers: OK opens the selected channel, Back dismisses. Several due
 * at once are listed together (▲▼ picks one); either answer clears them all.
 */
function checkReminders(now) {
  if (!nextRemindAt || now < nextRemindAt) return;
  var due = ui.reminder || [], added = false;
  while (reminders.length && reminders[0].start - REMIND_AHEAD <= now) {
    var r = reminders.shift();
    if (now - r.start > 10 * 60 * 1000) continue;
    if (player.item && player.item.kind === 'live' && player.item.key === r.k && player.started) continue;
    due.push(r); added = true;
  }
  saveReminders();
  if (!added) return;
  if (!ui.reminder) ui.remSel = 0;
  if (ui.saver) hideSaver();
  ui.reminder = due.slice(-4);
  if (ui.remSel >= ui.reminder.length) ui.remSel = 0;
  renderReminder();
}
function renderReminder() {
  var list = ui.reminder;
  if (!list) return;
  var many = list.length > 1;
  $('rem-k').textContent = many ? fmt(list.length) + ' lembretes' : 'Lembrete';
  $('rem-list').innerHTML = list.map(function (r, i) {
    return '<div class="rem-item' + (many && i === ui.remSel ? ' sel' : '') + '"><h3>' + escapeHtml(r.title) + '</h3><p>' +
      escapeHtml(r.name) + '  ·  ' + (r.start > Date.now() ? 'começa às ' : 'começou às ') + formatClock(new Date(r.start)) + '</p></div>';
  }).join('');
  $('rem-keys').innerHTML = (many ? '<b>▲▼</b> escolher ' : '') + '<b>OK</b> assistir <b>Voltar</b> dispensar';
  var el = $('reminder');
  el.classList.toggle('many', many);
  el.classList.remove('hidden', 'out');
}
function moveReminder(step) {
  var list = ui.reminder;
  if (!list || list.length < 2) return false;
  ui.remSel = (ui.remSel + step + list.length) % list.length;
  renderReminder();
  return true;
}
function dismissReminder() {
  if (!ui.reminder) return;
  ui.reminder = null;
  var el = $('reminder');
  el.classList.add('out');
  setTimeout(function () { if (!ui.reminder) el.classList.add('hidden'); }, 220);
}
function acceptReminder() {
  var r = ui.reminder && ui.reminder[ui.remSel];
  dismissReminder();
  var item = r && liveByKey(r.k);
  if (!item) { toast('Esse canal não está mais na lista.'); return; }
  gotoChannel(item, true);
}

// Jumps to a channel from anywhere: closes layers, selects its category, focuses it and starts playing.
function gotoChannel(item, full) {
  if (player.item && player.item.kind !== 'live') { stopVideo(); }
  if (ui.search) { clearTimeout(timers.search); ui.search = null; $('vsearch').classList.add('hidden'); $('sres').innerHTML = ''; }
  if (ui.detail) { ui.detail = null; $('detail').classList.add('hidden'); }
  if (!player.full) leaveFullscreenUi();
  if (ui.tab !== 'live') switchTab('live', false);
  ui.live.query = '';
  ui.live.cat = isFav(item) ? CAT_FAV : item.cat;
  renderCats('live'); renderLiveList(false);
  var row = ensureLiveRendered(item);
  if (!row) { ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); row = ensureLiveRendered(item); }
  var catBtn = $('live-cats').querySelector('.cat.active');
  if (catBtn) catBtn.scrollIntoView({ block: 'nearest' });
  if (row && !player.full) row.focus();
  else if (row) { $('live-chans').__last = row; ui.focusedLive = item; }
  saveLast();
  if (player.item !== item) playItem(item, { full: !!full, list: ui.live.list });
  else if (full && !player.full) enterFullscreen();
}

function progressOf(p) {
  var total = p.stop - p.start;
  if (!(total > 0)) return 0;
  return Math.max(0, Math.min(100, ((Date.now() - p.start) / total) * 100));
}

// Preview box state: opening (spinner), failed (X) or idle (logo of the focused channel).
function showPreviewCover(item) {
  var cover = $('preview-cover'), logo = $('preview-logo'), initial = $('preview-initial');
  var opening = player.item && player.item.kind === 'live' && !player.started && !player.failed ? player.item : null;
  var failed = !opening && item && ui.liveFailed === item.key;
  cover.classList.toggle('opening', !!opening);
  cover.classList.toggle('failed', !!failed);
  if (opening) {
    $('preview-hint').textContent = 'Abrindo ' + opening.name + '…';
    return;
  }
  if (failed) {
    var wait = retryCountdown(item);
    $('preview-hint').textContent = wait ? 'O canal caiu · ' + wait : 'Não foi possível abrir este canal · OK tenta de novo';
    return;
  }

  var url = item && item.logo ? item.logo : '';
  if (logo.getAttribute('data-for') !== url) {
    logo.setAttribute('data-for', url);
    logo.style.display = 'none';
    logo.onload = logo.onerror = null;
    logo.removeAttribute('src');
    initial.style.display = url ? 'none' : '';
    if (url) {
      logo.onload = function () {
        if (logo.getAttribute('data-for') !== url) return;
        if (logoGone(logo)) initial.style.display = ''; else logo.style.display = '';
      };
      logo.onerror = function () { if (logo.getAttribute('data-for') === url) { logo.style.display = 'none'; initial.style.display = ''; } };
      logo.src = url;
    }
  }
  initial.textContent = item ? initialOf(item.name) : '▶';
  $('preview-hint').textContent = item ? 'OK para pré-visualizar' : 'Escolha um canal';
}
function updatePreviewBadge() {
  var badge = $('preview-badge');
  var playing = player.item && player.item.kind === 'live';
  if (!playing) { badge.classList.add('hidden'); return; }

  if (!player.started) { badge.classList.add('hidden'); return; }
  badge.textContent = '● ' + player.item.name + (ui.focusedLive === player.item ? ' · OK para tela cheia' : '');
  badge.classList.remove('hidden');
}

/* ---------- movies and series: grid ---------- */

// Grids ask TMDB for the small poster size; falls back to the original if it fails.
function thumbUrl(url) {
  return url.replace(/(image\.tmdb\.org\/t\/p\/)w600_and_h900_bestv2\//, '$1w300_and_h450_bestv2/')
    .replace(/(image\.tmdb\.org\/t\/p\/)(?:w500|w780|original)\//, '$1w342/');
}
function posterHtml(item) {
  var r = resumeOf(item);
  var pct = (r && r.dur) ? Math.min(100, Math.round((r.pos / r.dur) * 100)) : 0;
  var img = '';
  if (item.logo) {
    var small = thumbUrl(item.logo);
    img = '<img decoding="async" data-src="' + escapeHtml(small) + '" alt=""' +
      (small !== item.logo ? ' data-full="' + escapeHtml(item.logo) + '" onerror="if(this.dataset.full){this.src=this.dataset.full;delete this.dataset.full}else{this.remove()}"'
        : ' onerror="this.remove()"') + '>';
  }
  return '<button class="poster" data-focusable data-key="' + escapeHtml(item.key) + '">' +
    '<span class="cover">' + escapeHtml(item.name) +
    (item.variants ? '<span class="vers">' + item.variants.length + ' versões</span>' : '') + img +
    (isFav(item) ? '<span class="star">★</span>' : '') +
    (pct ? '<span class="resume"><i style="width:' + pct + '%"></i></span>' : '') +
    '</span><span class="title">' + escapeHtml(item.name) + '</span></button>';
}
function renderVodGrid(keepFocus) {
  var kind = ui.vod.kind, st = ui.vodState[kind];
  var box = $('vod-grid');
  var hadFocus = keepFocus && document.activeElement && document.activeElement.parentNode === box;
  var focusedKey = hadFocus ? document.activeElement.getAttribute('data-key') : null;
  ui.vod.list = applyVodFilter(filterItems(data[kind].items, st.cat, st.query, kind), kind);
  var oldTop = box.__win ? box.__win.top : 0;
  winSetup(box, ui.vod.list, posterHtml, { rows: 3 });
  ui.vod.rendered = box.__win.end;
  var n = ui.vod.list.length;
  var noun = kind === 'movies' ? (n === 1 ? ' filme' : ' filmes') : (n === 1 ? ' série' : ' séries');
  $('vod-count').textContent = st.query.trim() ? fmt(n) + (n === 1 ? ' resultado' : ' resultados')
    : fmt(n) + noun + (st.cat !== CAT_ALL ? ' · ' + st.cat : '') + (filterActive(vodFilter(kind)) ? ' · com filtros' : '');
  $('vod-empty').classList.toggle('hidden', n > 0);
  $('vod-empty').textContent = !data[kind].items.length
    ? (kind === 'movies' ? 'Esta lista não tem filmes.' : 'Esta lista não tem séries.')
    : (filterActive(vodFilter(kind)) ? 'Nenhum título com esses filtros. Use ✕ Limpar acima.' : (st.cat === CAT_FAV && !st.query ? 'Nenhum favorito ainda. Segure OK em uma capa para favoritar.' : 'Nada por aqui.'));
  if (hadFocus) {
    var again = (focusedKey && ensureVodRendered(vodByKey(focusedKey), oldTop)) || box.querySelector('.poster');
    if (again) again.focus(); else focusZone('vod-cats');
  }
}
/* ---------- movies and series: home (hero + rails) ---------- */

function vodHomeActive() {
  var isVod = ui.tab === 'movies' || ui.tab === 'series';
  if (!isVod) return false;
  var st = ui.vodState[ui.vod.kind];
  return st.cat === CAT_HOME && !st.query;
}

var VF_SORT = ['Ordem: padrão', 'Ordem: mais recentes', 'Ordem: melhor nota', 'Ordem: ano'];
var VF_YEAR = [{ label: 'Ano: todos' }, { label: 'Ano: 2020+', min: 2020 }, { label: 'Ano: 2010–2019', min: 2010, max: 2019 },
  { label: 'Ano: 2000–2009', min: 2000, max: 2009 }, { label: 'Ano: antes de 2000', max: 1999 }];
var VF_RATE = [{ label: 'Nota: todas', min: 0 }, { label: 'Nota: 6+', min: 6 }, { label: 'Nota: 7+', min: 7 }, { label: 'Nota: 8+', min: 8 }];
function vodFilter(kind) {
  var st = ui.vodState[kind];
  return st.filter || (st.filter = { sort: 0, year: 0, rate: 0, genre: 0 });
}
function ratingOf(it) { var r = parseFloat(it.rating); return r > 0 ? (r > 10 ? r / 10 : r) : 0; }

function genresOf(kind) {
  var idx = getIndex(data[kind].items);
  if (idx.genres) return idx.genres;
  var count = {};
  for (var i = 0; i < idx.visible.length; i++) {
    var g = idx.visible[i].genre;
    if (!g) continue;
    String(g).split(/[,\/|]/).forEach(function (name) { name = name.trim(); if (name && name.length < 30) count[name] = (count[name] || 0) + 1; });
  }
  idx.genres = Object.keys(count).sort(function (a, b) { return count[b] - count[a]; }).slice(0, 14);
  return idx.genres;
}
function filterActive(f) { return !!(f.sort || f.year || f.rate || f.genre); }
// Grid filters: sort, year, rating and (series only) genre. Session-scoped, per section.
function applyVodFilter(list, kind) {
  var f = vodFilter(kind);
  if (!filterActive(f)) return list;
  var y = VF_YEAR[f.year], rmin = VF_RATE[f.rate].min, genre = f.genre ? normalize(genresOf(kind)[f.genre - 1] || '') : '';
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var it = list[i];
    if (f.year) { var yr = +it.year || 0; if (!yr || (y.min && yr < y.min) || (y.max && yr > y.max)) continue; }
    if (rmin && ratingOf(it) < rmin) continue;
    if (genre && normalize(it.genre || '').indexOf(genre) === -1) continue;
    out.push(it);
  }
  if (f.sort === 1) out.sort(function (a, b) { return (b.added || 0) - (a.added || 0); });
  else if (f.sort === 2) out.sort(function (a, b) { return ratingOf(b) - ratingOf(a); });
  else if (f.sort === 3) out.sort(function (a, b) { return (+b.year || 0) - (+a.year || 0); });
  return out;
}
function renderFilterBar() {
  var kind = ui.vod.kind, f = vodFilter(kind), bar = $('vod-filter');
  var genres = genresOf(kind);
  var keep = document.activeElement && document.activeElement.parentNode === bar ? document.activeElement.getAttribute('data-f') : '';
  bar.innerHTML = '<button data-focusable data-f="sort" class="' + (f.sort ? 'on' : '') + '">' + VF_SORT[f.sort] + '</button>' +
    '<button data-focusable data-f="year" class="' + (f.year ? 'on' : '') + '">' + VF_YEAR[f.year].label + '</button>' +
    '<button data-focusable data-f="rate" class="' + (f.rate ? 'on' : '') + '">' + VF_RATE[f.rate].label + '</button>' +
    (genres.length ? '<button data-focusable data-f="genre" class="' + (f.genre ? 'on' : '') + '">Gênero: ' + escapeHtml(f.genre ? genres[f.genre - 1] : 'todos') + '</button>' : '') +
    (filterActive(f) ? '<button data-focusable data-f="clear">✕ Limpar</button>' : '');
  bar.__last = null;
  if (keep) { var again = bar.querySelector('[data-f="' + keep + '"]') || bar.firstElementChild; if (again) again.focus(); }
}
function cycleFilter(which) {
  var kind = ui.vod.kind, f = vodFilter(kind);
  if (which === 'clear') { f.sort = f.year = f.rate = f.genre = 0; }
  else if (which === 'sort') f.sort = (f.sort + 1) % VF_SORT.length;
  else if (which === 'year') f.year = (f.year + 1) % VF_YEAR.length;
  else if (which === 'rate') f.rate = (f.rate + 1) % VF_RATE.length;
  else if (which === 'genre') f.genre = (f.genre + 1) % (genresOf(kind).length + 1);
  renderVodGrid(false);
  renderFilterBar();
  if (which === 'clear') focusZone('vod-filter');
}

function renderVod(keepFocus) {
  var home = vodHomeActive();
  $('vod-home').classList.toggle('hidden', !home);
  $('vod-grid').classList.toggle('hidden', home);
  $('vod-filter').classList.toggle('hidden', home);
  if (!home) renderFilterBar();
  if (home) { $('vod-empty').classList.add('hidden'); renderRails(); }
  else renderVodGrid(keepFocus);
}
function focusVodContent() {
  if (vodHomeActive()) { if (!focusZone('rail-0')) focusZone('vod-cats'); }
  else if (!focusZone('vod-grid')) focusZone('vod-cats');
}

function renderRails() {
  var kind = ui.vod.kind, items = data[kind].items;
  var rails = [];
  buildCats(items, kind).forEach(function (cat) {
    if (cat.name === CAT_HOME || cat.name === CAT_ALL || cat.name === CAT_ADULT || !cat.count) return;
    var title = cat.name === CAT_FAV ? 'Meus favoritos' : (cat.name === CAT_NEW ? 'Adicionados recentemente' : (cat.name === CAT_CONT ? 'Continuar assistindo' : cat.name));
    rails.push({ title: title, cat: cat.name, count: cat.count });
  });

  var rank = function (r) { return r.cat === CAT_CONT ? 0 : (r.cat === CAT_FAV ? 1 : 2); };
  rails = rails.map(function (r, i) { r.i = i; return r; })
    .sort(function (a, b) { return (rank(a) - rank(b)) || (a.i - b.i); });
  ui.rails = rails;
  ui.railsRendered = 0;
  var box = $('rails');
  box.innerHTML = '';
  box.scrollTop = 0;
  $('vod-count').textContent = fmt(getIndex(items).visible.length) + (kind === 'movies' ? ' filmes' : ' séries');
  appendRails(3);
  if (!rails.length) {
    $('vod-empty').classList.remove('hidden');
    $('vod-empty').textContent = kind === 'movies' ? 'Esta lista não tem filmes.' : 'Esta lista não tem séries.';
    setHero(null);
  } else setHero(ui.rails[0].list && ui.rails[0].list[0]);
}
function appendRails(count) {
  var kind = ui.vod.kind, items = data[kind].items;
  var html = '';
  for (var n = 0; n < count && ui.railsRendered < ui.rails.length; n++) {
    var i = ui.railsRendered++;
    var rail = ui.rails[i];
    rail.list = filterItems(items, rail.cat, '', kind);
    rail.shown = Math.min(RAIL_BATCH, rail.list.length);
    html += '<section class="rail"><h3>' + escapeHtml(rail.title) + '<span>' + fmt(rail.list.length) + '</span></h3>' +
      '<div class="strip" data-zone="rail-' + i + '" data-dir="row" data-left="vod-cats" data-up="' +
      (i === 0 ? 'vod-search' : 'rail-' + (i - 1)) + '" data-down="rail-' + (i + 1) + '">' +
      rail.list.slice(0, rail.shown).map(posterHtml).join('') + railMoreHtml(rail) + '</div></section>';
  }
  if (!html) return;
  var box = $('rails'), had = box.children.length;
  box.insertAdjacentHTML('beforeend', html);
  for (var k = had; k < box.children.length; k++) loadStripCovers(box.children[k].lastElementChild, 0);
}
function railMoreHtml(rail) {
  if (rail.shown < Math.min(rail.list.length, RAIL_MAX)) return '';
  if (rail.list.length <= rail.shown) return '';
  return '<button class="poster more" data-focusable data-more="' + escapeHtml(rail.cat) + '">' +
    '<span class="cover">Ver todos<br>' + fmt(rail.list.length) + '</span><span class="title"></span></button>';
}
function onRailFocus(strip, el) {
  var i = +zoneName(strip).slice(5);
  var rail = ui.rails[i];
  if (!rail) return;

  if (ui.railsRendered < i + 3) appendRails(i + 3 - ui.railsRendered);

  var index = Array.prototype.indexOf.call(strip.children, el);
  if (rail.shown < Math.min(rail.list.length, RAIL_MAX) && index >= rail.shown - 5) {
    var next = Math.min(rail.shown + RAIL_BATCH, rail.list.length, RAIL_MAX);
    strip.insertAdjacentHTML('beforeend', rail.list.slice(rail.shown, next).map(posterHtml).join(''));
    rail.shown = next;
    if (next >= Math.min(rail.list.length, RAIL_MAX)) strip.insertAdjacentHTML('beforeend', railMoreHtml(rail));
  }
  loadStripCovers(strip, index);
  var section = strip.parentNode;

  $('rails').scrollTop = section.offsetTop - $('rails').offsetTop;
  if (!el.hasAttribute('data-more')) setHero(vodByKey(el.getAttribute('data-key')));
}

function setHero(item) {
  ui.heroItem = item || null;
  clearTimeout(timers.hero);
  var img = $('hero-img');
  if (!item) { $('hero').classList.add('empty'); return; }
  $('hero').classList.remove('empty');
  $('hero-title').textContent = item.name;
  var src = currentVariant(item);
  fillHero(item, (data.infoCache[src.key] || {}).info || null);
  if (item.kind !== 'movie' || data.infoCache[src.key] || !data.source || data.source.type !== 'xtream') return;
  timers.hero = setTimeout(function () {
    apiGet('get_vod_info', '&vod_id=' + encodeURIComponent(src.id)).then(function (res) {
      data.infoCache[src.key] = res || {}; capInfoCache();
      if (ui.heroItem === item) fillHero(item, (res || {}).info || null);
    }).catch(function () {});
  }, 420);
}
function fillHero(item, info) {
  info = info || {};
  var year = String(info.releasedate || info.releaseDate || item.year || '').slice(0, 4);
  var rating = info.rating || item.rating;
  var duration = fmtDuration(info.duration);
  $('hero-meta').textContent = [year, duration, info.genre || item.genre, rating && +rating ? '★ ' + rating : '', item.cat]
    .filter(Boolean).join('  ·  ');
  $('hero-plot').textContent = info.plot || info.description || item.plot || '';
  var backdrop = fixLogo(Array.isArray(info.backdrop_path) ? info.backdrop_path[0] : info.backdrop_path) || item.backdrop || item.logo || '';
  var img = $('hero-img');
  if (img.getAttribute('data-src') === backdrop) return;
  img.setAttribute('data-src', backdrop);
  img.classList.remove('on');
  if (!backdrop) { img.removeAttribute('src'); return; }
  img.onload = function () { if (img.getAttribute('data-src') === backdrop) img.classList.add('on'); };
  img.onerror = function () { img.classList.remove('on'); };
  img.src = backdrop;
}

/* ---------- seeded favourites (once per TV) ---------- */

var SEED_VERSION = '2';
// Adds a starter set of favourite channels once per TV. Version 2 dropped Paramount from the set.
function seedFavorites() {
  var done;
  try { done = localStorage.getItem(LS_SEED); } catch (e) { return; }
  if (done === SEED_VERSION || !data.live.items.length) return;
  if (done === '1') {
    data.live.items.forEach(function (it) { if (favs.live[it.key] && /\bparamount\b/.test(normalize(it.name))) delete favs.live[it.key]; });
    saveJson(LS_FAVS, favs);
    try { localStorage.setItem(LS_SEED, SEED_VERSION); } catch (e) {}
    return;
  }
  var wanted = function (name) {
    var n = normalize(name);
    if (/\btelecine\b/.test(n)) return !/\bcult\b/.test(n);
    if (/\bhbo\b/.test(n)) return true;
    if (/\bglobo\b/.test(n) && /blumenau/.test(n)) return true;
    if (/\bnsc\b/.test(n) && /blumenau/.test(n)) return true;
    if (/sport|kids|novelas/.test(n)) return false;
    return /\b(tnt|cinemax|megapix|space|axn|amc|tcm|studio universal|sony channel|warner|universal tv|star channel)\b/.test(n) || /\bfx\b/.test(n);
  };
  var added = 0;
  data.live.items.forEach(function (it) {
    if (it.adult || favs.live[it.key] || !wanted(it.name)) return;
    favs.live[it.key] = 1; added++;
  });
  saveJson(LS_FAVS, favs);
  try { localStorage.setItem(LS_SEED, SEED_VERSION); } catch (e) {}
  ui.seeded = added;
}

function appendVod() {
  winAppend($('vod-grid'));
  ui.vod.rendered = $('vod-grid').__win ? $('vod-grid').__win.end : 0;
}
function ensureVodRendered(item, top) {
  var index = ui.vod.list.indexOf(item);
  if (index === -1) return null;
  winShow($('vod-grid'), index, top);
  ui.vod.rendered = $('vod-grid').__win.end;
  return findRow($('vod-grid'), item.key);
}
function vodByKey(key) { return getIndex(data[ui.vod.kind].items).byKey[key] || null; }

/* ---------- tabs ---------- */

function switchTab(tab, focusContent) {
  clearTimeout(timers.tab);
  var previous = ui.tab;
  ui.tab = tab;
  var tabs = document.querySelectorAll('.tab');
  for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('active', tabs[i].getAttribute('data-tab') === tab);
  var isVod = tab === 'movies' || tab === 'series';
  $('screen-live').classList.toggle('hidden', tab !== 'live');
  $('screen-vod').classList.toggle('hidden', !isVod);
  $('screen-settings').classList.toggle('hidden', tab !== 'settings');
  $('app').classList.toggle('live', tab === 'live');
  if (tab !== 'live' && previous === 'live' && player.item && !player.full) stopVideo();
  renderHints();

  if (tab === 'live') {
    renderCats('live');
    renderLiveList(false);
    // back on the channel that was selected (the list is rebuilt, only its position is kept)
    var liveRow = ui.focusedLive && ensureLiveRendered(ui.focusedLive);
    if (liveRow) $('live-chans').__last = liveRow;
    if (!ui.focusedLive) showPreviewCover(null);
    if (focusContent) { if (!focusZone('live-chans')) focusZone('live-cats'); }
  } else if (isVod) {
    ui.vod.kind = tab;
    $('vod-search').value = ui.vodState[tab].query;
    $('vod-search').placeholder = tab === 'movies' ? '🔍  Buscar filme…' : '🔍  Buscar série…';
    $('vod-cats').innerHTML = ''; $('vod-grid').innerHTML = ''; $('rails').innerHTML = ''; $('vod-count').textContent = '';
    var showVod = function () {
      if (ui.tab !== tab) return;
      if (data[tab].pending && !ui.detail && !player.item) { applyVod(tab, data[tab].pending); data[tab].pending = null; }
      renderCats('vod');
      renderVod(false);
      // back on the title that was selected in this section
      var st = ui.vodState[tab], lastItem = !vodHomeActive() && st.last && vodByKey(st.last);
      var lastEl = lastItem && ensureVodRendered(lastItem);
      if (lastEl) $('vod-grid').__last = lastEl;
      if (focusContent) focusVodContent();
    };
    if (data[tab].loaded) showVod(); else loadVod(tab).then(showVod);
  } else if (tab === 'settings') {
    renderSettings();
    if (focusContent) focusZone('settings');
  }
}

function renderHints() {
  var text = {
    live: '<span><b>OK</b> pré-visualiza</span><span><b>OK de novo</b> tela cheia</span><span><b>Segurar OK</b> favorita</span><span><b>▶</b> qualidade</span><span><b>Voltar</b> volta</span>',
    movies: '<span><b>OK</b> abre o filme</span><span><b>Segurar OK</b> favorita</span><span><b>Voltar</b> volta</span>',
    series: '<span><b>OK</b> abre a série</span><span><b>Segurar OK</b> favorita</span><span><b>Voltar</b> volta</span>',
    settings: '<span><b>OK</b> altera</span><span><b>Voltar</b> volta</span>'
  };
  var bar = $('hints');
  if (bar) bar.innerHTML = text[ui.tab] || '';
}

/* ---------- settings ---------- */

function renderSettings() {
  $('set-sort-value').textContent = settings.sort === 'az' ? 'Alfabética (A–Z)' : 'Ordem do provedor';
  $('set-aspect-value').textContent = ASPECTS[settings.aspect].label;
  $('set-scale-value').textContent = (UI_SCALES[settings.uiScale] || UI_SCALES[0]).label;
  $('set-audit-value').textContent = auditLog.length ? fmt(auditLog.length) + ' registros' : 'vazio';
  $('set-remind-value').textContent = reminders.length ? fmt(reminders.length) + ' · próximo ' + formatClock(new Date(reminders[0].start)) + ' ' + reminders[0].name : 'nenhum';
  $('set-ext-value').textContent = settings.liveExt ? (settings.liveExt === 'm3u8' ? 'HLS (m3u8)' : 'MPEG-TS (ts)')
    : 'Padrão (MPEG-TS)';
  $('set-autoprev-value').textContent = settings.autoPreview ? 'Ligado' : 'Desligado';
  $('set-group-value').textContent = settings.group ? 'Ligado' : 'Desligado';
  $('set-trailer-value').textContent = 'Modo ' + (settings.trailerMode + 1) + ' de 3';
  $('set-pin-value').textContent = ui.adultUnlocked ? 'Liberado · OK bloqueia de novo' : '••••';
  $('set-ext').classList.toggle('hidden', !data.source || data.source.type !== 'xtream');
}
function renderAccount() {
  var el = $('account-info');
  var a = data.account;
  if (!a) {
    el.textContent = data.live.items.length ? 'Lista M3U · ' + fmt(data.live.items.length) + ' canais' : '—';
    return;
  }
  var parts = ['Situação: ' + (a.status === 'Active' ? 'ativa' : (a.status || 'desconhecida'))];
  if (a.exp_date && +a.exp_date > 0) {
    var d = new Date(+a.exp_date * 1000);
    parts.push('Válida até ' + pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear());
  } else parts.push('Sem data de vencimento');
  if (a.max_connections) parts.push('Telas simultâneas: ' + a.max_connections);
  parts.push(fmt(data.live.items.length) + ' canais ao vivo');
  el.innerHTML = parts.map(escapeHtml).join('<br>');
}

/* ---------- title page (movie / series) ---------- */

function openDetail(item, keepFrom) {
  var from = keepFrom && ui.detail ? ui.detail.from : document.activeElement;
  ui.detail = { item: item, info: null, seasons: null, season: null, from: from };
  $('detail-title').textContent = item.name;
  renderDetailInfo(item, {});
  setBackdrop(item.backdrop);
  var poster = $('detail-poster');
  poster.style.display = item.logo ? '' : 'none';
  // the grid already downloaded this size, so the poster shows at once
  poster.onerror = function () { if (item.logo && poster.src !== item.logo) poster.src = item.logo; else poster.style.display = 'none'; };
  if (item.logo) poster.src = thumbUrl(item.logo);
  $('detail-series').classList.toggle('hidden', item.kind !== 'series');
  $('detail-seasons').innerHTML = ''; $('detail-episodes').innerHTML = '';
  $('detail-seasons').__last = null; $('detail-episodes').__last = null; $('detail-actions').__last = null;
  $('detail').classList.remove('hidden');
  $('detail-scroll').scrollTop = 0;
  renderVersionChips();
  updateDetailButtons();
  $('detail-similar').innerHTML = ''; $('detail-similar').__last = null;
  $('detail-similar-wrap').classList.add('hidden');
  clearTimeout(timers.similar);
  timers.similar = setTimeout(function () { if (ui.detail && ui.detail.item === item) renderSimilar(item); }, 350);
  $('detail-play').focus();
  fitMarquee('detail-title');
  loadDetailInfo();
}

// "01:42:33" -> "1h 42min"; "00:24:10" -> "24 min". Anything else is returned as is.
/*
 * Title page backdrop: a screen-sized version is decoded off the main thread
 * first and only then shown, so opening a title never waits for a large image.
 */
function setBackdrop(url) {
  var box = $('detail-backdrop');
  url = url ? String(url).replace(/(image\.tmdb\.org\/t\/p\/)original\//, '$1w1280/') : '';
  if (box.__url === url) return;
  box.__url = url;
  box.classList.remove('on');
  if (!url) { box.style.backgroundImage = ''; return; }
  var pre = new Image();
  pre.decoding = 'async';
  pre.onload = function () {
    if (box.__url !== url) return;
    box.style.backgroundImage = 'url("' + url.replace(/"/g, '%22') + '")';
    box.classList.add('on');
  };
  pre.src = url;
}
function fmtDuration(value) {
  var m = String(value || '').match(/^(\d+):(\d{2}):(\d{2})$/);
  if (!m) return String(value || '');
  var h = +m[1], min = +m[2];
  if (!h && !min) return '';
  return h ? h + 'h' + (min ? ' ' + min + 'min' : '') : min + ' min';
}
function fmtDate(value) {
  var m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
}
// Title sheet: every field is shown only when the provider sends it.
function renderDetailInfo(item, info) {
  var esc = escapeHtml;
  var year = String(info.releasedate || info.releaseDate || info.release_date || item.year || '').slice(0, 4);
  var duration = fmtDuration(info.duration);
  if (!duration && +info.episode_run_time) duration = info.episode_run_time + ' min por episódio';
  var rating = ratingOf({ rating: info.rating || item.rating });
  var age = info.age || info.mpaa_rating || info.mpaa || '';
  var chips = [];
  if (year && +year > 1800) chips.push('<span>' + esc(year) + '</span>');
  if (duration) chips.push('<span>' + esc(duration) + '</span>');
  if (rating) chips.push('<span class="star">★ ' + rating.toFixed(1).replace('.', ',') + '</span>');
  if (age) chips.push('<span class="age">' + esc(age) + '</span>');
  $('detail-chips').innerHTML = chips.join('');
  var genres = String(info.genre || item.genre || '').split(/[,\/|]/).map(function (g) { return g.trim(); }).filter(Boolean).slice(0, 6);
  $('detail-genres').innerHTML = genres.map(function (g) { return '<span>' + esc(g) + '</span>'; }).join('');
  $('detail-plot').textContent = info.plot || info.description || item.plot || '';

  var facts = [];
  var fact = function (label, value) { if (value) facts.push('<div class="fact"><dt>' + label + '</dt><dd>' + esc(value) + '</dd></div>'); };
  var cast = String(info.cast || info.actors || item.cast || '').split(',').map(function (n) { return n.trim(); }).filter(Boolean).slice(0, 10);
  if (cast.length) facts.push('<div class="fact wide"><dt>Elenco</dt><dd class="people">' + cast.map(function (n) { return '<span>' + esc(n) + '</span>'; }).join('') + '</dd></div>');
  fact('Direção', info.director);
  fact('Lançamento', fmtDate(info.releasedate || info.releaseDate || info.release_date));
  fact('País', info.country);
  if (item.kind === 'series' && ui.detail && ui.detail.seasonKeys && ui.detail.seasonKeys.length) {
    var eps = ui.detail.seasonKeys.reduce(function (n, k) { return n + ui.detail.seasons[k].length; }, 0);
    fact('Temporadas', fmt(ui.detail.seasonKeys.length) + (eps ? '  ·  ' + fmt(eps) + ' episódios' : ''));
  }

  var v = info.video && typeof info.video === 'object' ? info.video : {}, a = info.audio && typeof info.audio === 'object' ? info.audio : {};
  var file = [];
  if (+v.width && +v.height) file.push(v.width + ' × ' + v.height);
  if (v.codec_name) file.push(String(v.codec_name).toUpperCase());
  if (a.codec_name) file.push(String(a.codec_name).toUpperCase() + (+a.channels ? ' ' + (+a.channels === 6 ? '5.1' : (+a.channels === 8 ? '7.1' : (+a.channels === 2 ? 'estéreo' : a.channels + ' canais'))) : ''));
  if (+info.bitrate) file.push(fmt(+info.bitrate) + ' kbps');
  fact('Arquivo', file.join('  ·  '));
  if (item.variants) fact('Versões', item.variants.map(function (x) { return x.label; }).join('  ·  '));
  var cats = item.cats ? Object.keys(item.cats) : (item.cat ? [item.cat] : []);
  fact(cats.length > 1 ? 'Categorias' : 'Categoria', cats.slice(0, 4).join('  ·  '));
  if (item.added) { var d = new Date(item.added * 1000); if (d.getFullYear() > 2000) fact('Adicionado em', pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear()); }
  $('detail-facts').innerHTML = facts.join('');
}

// Similar titles: same category, ranked by shared genre, close year and rating.
function similarTo(item) {
  var kind = item.kind === 'movie' ? 'movies' : 'series';
  var pool = getIndex(data[kind].items).cats[item.cat] || [];
  var mine = normalize(item.genre || '').split(/[,\/|]/).map(function (g) { return g.trim(); }).filter(Boolean);
  var year = +item.year || 0, scored = [];
  var step = pool.length > 3000 ? Math.ceil(pool.length / 3000) : 1;
  for (var i = 0; i < pool.length; i += step) {
    var it = pool[i];
    if (it === item || it.adult) continue;
    var score = ratingOf(it) / 4;
    if (mine.length && it.genre) { var g = normalize(it.genre); for (var m = 0; m < mine.length; m++) if (g.indexOf(mine[m]) !== -1) score += 3; }
    if (year && +it.year) { var diff = Math.abs(year - +it.year); score += diff <= 2 ? 2 : (diff <= 6 ? 1 : 0); }
    scored.push({ it: it, s: score });
  }
  scored.sort(function (x, y) { return y.s - x.s; });
  return scored.slice(0, 14).map(function (x) { return x.it; });
}
function renderSimilar(item) {
  var list = similarTo(item);
  ui.detail.similar = list;
  var box = $('detail-similar');
  box.__last = null;
  box.innerHTML = list.map(posterHtml).join('');
  loadStripCovers(box, 0);
  $('detail-similar-wrap').classList.toggle('hidden', !list.length);
}

function detailScrollFor(name) {
  var sc = $('detail-scroll');
  if (name === 'detail-actions' || name === 'detail-versions') sc.scrollTop = 0;
  else if (name === 'detail-seasons' || name === 'detail-episodes') sc.scrollTop = $('detail-series').offsetTop - 24;
  else if (name === 'detail-similar') { var w = $('detail-similar-wrap'); sc.scrollTop = Math.max(0, w.offsetTop + w.offsetHeight + 30 - sc.clientHeight); }
}

function loadDetailInfo() {
  var d = ui.detail;
  if (!d) return;
  var item = d.item, src = currentVariant(item);
  d.seasons = null; d.seasonKeys = []; d.season = null;
  $('detail-seasons').innerHTML = ''; $('detail-episodes').innerHTML = '';
  if (item.kind === 'series' && src.local) { setSeasons(item, src.local); return; }
  if (!data.source || data.source.type !== 'xtream') return;
  var cached = data.infoCache[src.key];
  var task = cached ? Promise.resolve(cached)
    : apiGet(item.kind === 'movie' ? 'get_vod_info' : 'get_series_info',
        (item.kind === 'movie' ? '&vod_id=' : '&series_id=') + encodeURIComponent(src.id));
  task.then(function (res) {
    data.infoCache[src.key] = res; capInfoCache();
    if (!ui.detail || ui.detail.item !== item || currentVariant(item) !== src) return;
    fillDetail(item, res || {});
  }).catch(function () {
    if (ui.detail && ui.detail.item === item && item.kind === 'series') toast('Não consegui carregar os episódios desta série.');
  });
}

function renderVersionChips() {
  var box = $('detail-versions');
  var item = ui.detail && ui.detail.item;
  box.__last = null;
  if (!item || !item.variants) { box.innerHTML = ''; box.classList.add('hidden'); return; }
  box.innerHTML = '<span class="vlabel">Versão</span>' + item.variants.map(function (v, n) {
    return '<button class="qchip' + (n === item.sel ? ' active' : '') + '" data-focusable data-variant="' + n + '">' +
      escapeHtml(v.label) + '</button>';
  }).join('');
  box.classList.remove('hidden');
}
function setVodVariant(index) {
  var d = ui.detail;
  if (!d || !d.item.variants || !d.item.variants[index]) return;
  var item = d.item;
  if (item.sel !== index) {
    item.sel = index;
    versionPref[item.key] = item.variants[index].item.key;
    saveJson(LS_VERSION, versionPref);

    var audio = item.variants[index].audio;
    if (audio !== settings.vodAudio) { settings.vodAudio = audio; saveSettings(); }
    loadDetailInfo();
  }
  renderVersionChips();
  updateDetailButtons();
  var again = $('detail-versions').querySelector('[data-variant="' + index + '"]');
  if (again) again.focus();
}

function fillDetail(item, res) {
  var info = res.info || {};
  ui.detail.info = info;
  ui.detail.trailer = youtubeId(info.youtube_trailer) || currentVariant(item).trailer || '';
  updateDetailButtons();
  renderDetailInfo(item, info);
  var backdrop = Array.isArray(info.backdrop_path) ? info.backdrop_path[0] : info.backdrop_path;
  if (backdrop) setBackdrop(backdrop);
  var cover = info.movie_image || info.cover_big || info.cover;
  if (cover && !item.logo) { $('detail-poster').style.display = ''; $('detail-poster').src = cover; }

  if (item.kind === 'series') {
    var seasons = {};
    var episodes = res.episodes || {};
    Object.keys(episodes).forEach(function (season) {
      var list = Array.isArray(episodes[season]) ? episodes[season] : [];
      seasons[season] = list.map(function (e) {
        return {
          id: e.id, num: +e.episode_num || 0, title: e.title || '',
          ext: e.container_extension || 'mp4',
          duration: e.info && e.info.duration ? e.info.duration : ''
        };
      });
    });
    setSeasons(item, seasons);
    renderDetailInfo(item, info);
  }
}

function setSeasons(item, seasons) {
  var keys = Object.keys(seasons).filter(function (k) { return seasons[k] && seasons[k].length; })
    .sort(function (a, b) { return (+a) - (+b); });
  keys.forEach(function (k) { seasons[k].sort(function (a, b) { return a.num - b.num; }); });
  ui.detail.seasons = seasons;
  ui.detail.seasonKeys = keys;
  var r = resume.series[item.key];
  ui.detail.season = (r && seasons[r.season]) ? String(r.season) : (keys[0] || null);
  $('detail-seasons').innerHTML = keys.map(function (k) {
    return '<button class="season" data-focusable data-season="' + escapeHtml(k) + '">Temporada ' + escapeHtml(k) + '</button>';
  }).join('');
  renderEpisodes();
  updateDetailButtons();
}

function renderEpisodes() {
  var d = ui.detail;
  var chips = $('detail-seasons').querySelectorAll('.season');
  for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('active', chips[i].getAttribute('data-season') === d.season);
  var r = resume.series[d.item.key];
  var list = (d.seasons && d.seasons[d.season]) || [];
  $('detail-episodes').innerHTML = list.map(function (e, index) {
    var current = r && String(r.season) === String(d.season) && String(r.ep) === String(e.id);
    var done = isSeen(d.item.key, e.id);
    return '<button class="ep' + (current ? ' current' : '') + (done ? ' seen' : '') + '" data-focusable data-ep="' + index + '">' +
      '<span class="num">' + (done ? '✓' : (e.num || index + 1)) + '</span>' +
      '<span class="t">' + escapeHtml(e.title || ('Episódio ' + (e.num || index + 1))) + '</span>' +
      '<span class="d">' + escapeHtml(fmtDuration(e.duration)) + '</span></button>';
  }).join('');
  $('detail-episodes').__last = null;
  $('detail-episodes').scrollTop = 0;
}

function updateDetailButtons() {
  var d = ui.detail;
  if (!d) return;
  var item = d.item, r = resumeOf(item);
  var play = $('detail-play'), restart = $('detail-restart');
  if (item.kind === 'movie') {
    var has = r && r.pos > 15000;
    play.textContent = has ? '▶ Continuar de ' + formatDuration(r.pos) : '▶ Assistir';
    restart.classList.toggle('hidden', !has);
  } else {
    restart.classList.add('hidden');
    var target = d.seasons && d.seasonKeys.length ? nextToWatch(d) : null;
    if (target && target.resume) play.textContent = '▶ Continuar T' + target.season + ' E' + target.num;
    else play.textContent = target ? '▶ Assistir T' + target.season + ' E' + target.num : '▶ Assistir';
  }
  $('detail-fav').textContent = isFav(item) ? '★ Remover dos favoritos' : '☆ Favoritar';
  var trailer = d.trailer || currentVariant(item).trailer || '';
  $('detail-trailer').classList.toggle('hidden', !trailer);
}

/* ---------- trailer (YouTube) ---------- */

function youtubeId(value) {
  value = String(value || '').trim();
  if (!value) return '';
  var m = value.match(/(?:v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{11})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{11}$/.test(value) ? value : '';
}

var YOUTUBE_APP_ID = '111299001912';
// YouTube embeds are refused in packaged Tizen apps (error 153), so the trailer opens in the TV YouTube app.
function openTrailer() {
  var d = ui.detail;
  var id = d && (d.trailer || currentVariant(d.item).trailer);
  if (!id) return;
  if (!(window.tizen && tizen.application && tizen.ApplicationControl)) {
    try { window.open('https://www.youtube.com/watch?v=' + id, '_blank'); } catch (e) {}
    return;
  }
  var fail = function () { toast('Não consegui abrir o app do YouTube nesta TV.', 4500); };
  try {
    var control, target = YOUTUBE_APP_ID;
    if (settings.trailerMode === 2) {
      control = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', 'https://www.youtube.com/watch?v=' + id);
      target = null;
    } else {
      var payload = settings.trailerMode === 1 ? 'v=' + id : JSON.stringify({ values: 'v=' + id });
      control = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/default', null, null, null,
        [new tizen.ApplicationControlData('PAYLOAD', [payload])]);
    }
    tizen.application.launchAppControl(control, target, function () {}, fail, null);
  } catch (e) { fail(); }
}

function closeDetail() {
  var item = ui.detail && ui.detail.item;
  var from = ui.detail && ui.detail.from;
  ui.detail = null;
  $('detail').classList.add('hidden');
  if (ui.search) {

    if (from && document.body.contains(from) && isVisible(from)) from.focus();
    else if (!(ui.search.rows[0] && focusZone('sr-' + ui.search.rows[0].kind))) focusZone('skeys');
    return;
  }
  if (vodHomeActive()) {

    renderCats('vod');
    if (from && document.body.contains(from) && isVisible(from)) from.focus(); else focusVodContent();
    return;
  }

  renderCats('vod');
  renderVodGrid(false);
  var at = item ? ui.vod.list.indexOf(item) : -1;
  if (at !== -1) ensureVodRendered(item);
  var row = item && findRow($('vod-grid'), item.key);
  if (row) row.focus(); else if (!focusZone('vod-grid')) focusZone('vod-cats');
}

function episodeItem(series, season, index) {
  var list = ui.detail && ui.detail.seasons && ui.detail.seasons[season];
  var e = list && list[index];
  if (!e) return null;
  return {
    kind: 'episode', key: 'e' + e.id, id: e.id, url: e.url || '', ext: e.ext,
    name: series.name + ' · T' + season + ' E' + (e.num || index + 1) + (e.title ? ' · ' + e.title : ''),
    logo: series.logo, series: series, season: String(season), index: index, num: e.num || index + 1
  };
}

// Episode opened by the main button: the one in progress, else the first unseen, else the first.
function nextToWatch(d) {
  var r = resume.series[d.item.key];
  var s, i, list;
  if (r && d.seasons[r.season] && r.pos > 15000 && !isSeen(d.item.key, r.ep)) {
    list = d.seasons[r.season];
    for (i = 0; i < list.length; i++) if (String(list[i].id) === String(r.ep)) return { season: String(r.season), index: i, num: list[i].num || i + 1, pos: r.pos, resume: true };
  }
  for (s = 0; s < d.seasonKeys.length; s++) {
    list = d.seasons[d.seasonKeys[s]];
    for (i = 0; i < list.length; i++) if (!isSeen(d.item.key, list[i].id)) return { season: d.seasonKeys[s], index: i, num: list[i].num || i + 1, pos: 0 };
  }
  list = d.seasons[d.seasonKeys[0]];
  return { season: d.seasonKeys[0], index: 0, num: list[0].num || 1, pos: 0 };
}
function playEpisode(season, index, startMs) {
  var ep = episodeItem(ui.detail.item, season, index);
  if (ep) playItem(ep, { full: true, startMs: startMs || 0 });
}
function playFromDetail(fromStart) {
  var d = ui.detail, item = d.item, r = resumeOf(item);
  if (item.kind === 'movie') {
    playItem(item, { full: true, startMs: (!fromStart && r && r.pos > 15000) ? r.pos : 0 });
    return;
  }
  if (!d.seasons || !d.seasonKeys.length) { toast('Os episódios ainda estão carregando…'); return; }
  var t = nextToWatch(d);
  playEpisode(t.season, t.index, fromStart ? 0 : t.pos);
}
function nextEpisodeOf(ep) {
  var d = ui.detail;
  if (!d || !d.seasons || !ep) return null;
  var list = d.seasons[ep.season] || [];
  if (ep.index + 1 < list.length) return { season: ep.season, index: ep.index + 1 };
  var pos = d.seasonKeys.indexOf(ep.season);
  if (pos !== -1 && pos + 1 < d.seasonKeys.length) return { season: d.seasonKeys[pos + 1], index: 0 };
  return null;
}

/* ---------- playback ---------- */

function hasAvPlay() { return !!(window.webapis && window.webapis.avplay); }
function av() { return window.webapis.avplay; }

var UI_SCALES = [
  { label: 'Padrão', k: 1 },
  { label: 'Reduzido (88%)', k: 0.88 },
  { label: 'Ampliado (115%)', k: 1.15 }
];
function uiScale() { return (UI_SCALES[settings.uiScale] || UI_SCALES[0]).k; }
// UI size setting: the page is laid out larger or smaller and scaled back to the screen. No-op at the default size.
function applyUiScale() {
  var k = uiScale(), st = document.body.style;
  if (k === 1) { st.width = st.height = st.transform = st.transformOrigin = ''; }
  else {
    var w = window.innerWidth || 1920, h = window.innerHeight || 1080;
    st.width = (w / k) + 'px'; st.height = (h / k) + 'px';
    st.transformOrigin = '0 0'; st.transform = 'scale(' + k + ')';
  }
}
function fullRect() { return { x: 0, y: 0, w: 1920, h: 1080 }; }
function previewRect() {
  var r = $('preview').getBoundingClientRect();
  var k = 1920 / (window.innerWidth || 1920);
  return { x: Math.round(r.left * k), y: Math.round(r.top * k), w: Math.round(r.width * k), h: Math.round(r.height * k) };
}
function applyRect(rect) {
  var k = (window.innerWidth || 1920) / 1920 / uiScale();
  var el = player.usingAv ? $('avplayer') : $('htmlplayer');
  el.style.left = (rect.x * k) + 'px'; el.style.top = (rect.y * k) + 'px';
  el.style.width = (rect.w * k) + 'px'; el.style.height = (rect.h * k) + 'px';
  if (player.usingAv) { try { if (av().getState() !== 'NONE') av().setDisplayRect(rect.x, rect.y, rect.w, rect.h); } catch (e) {} }
}
function applyAspect() {
  var mode = ASPECTS[settings.aspect];
  if (player.usingAv) { try { av().setDisplayMethod(mode.av); } catch (e) {} }
  else $('htmlplayer').style.objectFit = mode.fit;
}

/*
 * Single entry point for playback. Always stops and closes the previous stream
 * first, bumps player.token (late callbacks of an older open are ignored) and,
 * for live channels, arms the open timeout.
 */
function playItem(item, opts) {
  opts = opts || {};
  var keepExt = opts.retryExt || '';
  var tried = opts.tried || {};
  stopVideo(true);
  player.tried = tried;
  player.failed = false;
  player.token = (player.token || 0) + 1;
  clearTimeout(timers.autoRetry); clearInterval(timers.retryTick); clearTimeout(timers.zap);
  if (player.everStarted !== item.key) { player.everStarted = ''; ui.retryCount = 0; }
  player.autoCycle = !!opts.auto;
  player.firstSel = opts.firstSel != null ? opts.firstSel : (item.variants ? item.sel : 0);
  player.extTried = !!opts.extTried || !!keepExt;
  if (item.variants) tried[currentVariant(item).key] = 1;
  player.item = item;
  player.list = opts.list || (item.kind === 'live' ? ui.live.list : null);
  player.full = !!opts.full;
  player.paused = false; player.started = false;
  player.dur = 0; player.pos = opts.startMs || 0;
  player.tracks = null; player.seekStreak = 0;
  player.retried = !!keepExt;
  player.forceExt = keepExt;
  player.startMs = opts.startMs || 0;
  player.url = streamUrl(item);
  player.usingAv = hasAvPlay();

  document.body.classList.toggle('fullscreen', player.full);
  $('preview').classList.remove('playing');
  if (item.kind === 'live') { ui.liveFailed = ''; markPlayingRow(); updatePreviewBadge(); saveLast(); showPreviewCover(ui.focusedLive); }
  if (player.full) { showOverlay('brief'); if (item.kind !== 'live') setLoading(true, 'Abrindo…'); }
  updateFullStatus();

  clearTimeout(player.openTimer);
  if (item.kind === 'live') {
    player.openTimer = setTimeout(function () {
      if (player.item === item && !player.started) onPlaybackError('não abriu em ' + (OPEN_TIMEOUT / 1000) + ' s', true);
    }, OPEN_TIMEOUT);
  }

  if (player.usingAv) startAvPlay(); else startHtml5();
}

function onPlaybackStarted() {
  if (!player.item) return;
  player.started = true;
  if (player.autoCycle) audit('voltou', player.item.name + (player.item.variants ? ' ' + variantLabel(player.item) : ''));
  player.everStarted = player.item.key;
  if (player.item.kind === 'live') {
    var good = { key: player.item.key, v: currentVariant(player.item).key };
    if (ui.goodLive && ui.goodLive.key !== good.key) ui.prevLive = ui.goodLive;
    ui.goodLive = good;
  }
  ui.retryCount = 0;
  player.autoCycle = false;
  clearTimeout(player.openTimer);
  setLoading(false);

  if (!player.full) $('preview').classList.add('playing');
  if (player.item.kind === 'live') showPreviewCover(ui.focusedLive);
  updatePreviewBadge();
  updateFullStatus();
  updateOverlay();
}

/*
 * Failure handling for live channels: try the other container format once, then
 * the next quality WITH THE SAME AUDIO. If nothing opens, show the failure and,
 * if the channel had been playing, schedule automatic retries.
 */
function onPlaybackError(detail, timedOut) {
  var item = player.item;
  if (!item || player.failed) return;
  audit(player.started ? 'queda' : (timedOut ? 'demora' : 'falha'), item.name + (item.variants ? ' ' + variantLabel(item) : '') + ' · ' + (player.forceExt || (item.kind === 'live' ? liveExt() : item.ext || '')) + (detail ? ' · ' + detail : ''));
  clearTimeout(player.openTimer);

  if (item.kind === 'live' && !timedOut && !currentVariant(item).url && !player.extTried) {
    var other = liveExt() === 'm3u8' ? 'ts' : 'm3u8';
    playItem(item, { full: player.full, list: player.list, retryExt: other, tried: player.tried, firstSel: player.firstSel, auto: player.autoCycle });
    return;
  }

  if (item.variants) {
    var audio = item.variants[item.sel].audio;
    for (var v = 0; v < item.variants.length; v++) {
      if (item.variants[v].audio === audio && !player.tried[item.variants[v].item.key]) {
        var failed = variantLabel(item);
        item.sel = v;
        if (!player.autoCycle) toast(item.name + ' ' + failed + ' não abriu; tentando ' + variantLabel(item) + '…');
        refreshQualityUi(item);
        playItem(item, { full: player.full, list: player.list, tried: player.tried, extTried: true, firstSel: player.firstSel, auto: player.autoCycle });
        return;
      }
    }

    if (item.variants[player.firstSel] && item.variants[player.firstSel].audio === audio) { item.sel = player.firstSel; refreshQualityUi(item); }
  }
  setLoading(false);
  var wasFull = player.full;
  var isLeg = item.variants && item.variants[item.sel].audio === 'leg';
  var insist = item.kind === 'live' && player.everStarted === item.key;
  var quiet = player.autoCycle;
  if (!quiet) toast('Não consegui tocar "' + item.name + (isLeg ? ' (legendado)' : '') + '"' + (detail ? ' (' + detail + ')' : '') +
    (isLeg ? '. As versões legendadas deste canal não abriram; a dublada não foi tentada.' : '. Pode estar fora do ar ou em formato que a TV não suporta.'), 5000);
  if (item.kind === 'live') {
    var list = player.list;
    stopVideo(true);
    ui.liveFailed = item.key;
    if (wasFull) {

      player.item = item; player.list = list; player.failed = true;
      hideOverlay();
    } else {
      player.item = null;
    }
    player.everStarted = insist ? item.key : '';
    markPlayingRow(); updatePreviewBadge();
    updateFullStatus();
    if (ui.focusedLive) showPreviewCover(ui.focusedLive);
    if (insist) scheduleAutoRetry(item, list);
  } else {
    stopVideo();
    leaveFullscreenUi();
  }
}

// Dropped channel: retry from the best quality down, every 10 s (then 30 s), for up to RETRY_GIVE_UP.
function scheduleAutoRetry(item, list) {
  clearTimeout(timers.autoRetry); clearInterval(timers.retryTick);

  ui.retryCount = (ui.retryCount || 0) + 1;
  if (ui.retryCount === 1) ui.retrySince = Date.now();
  if (Date.now() - (ui.retrySince || Date.now()) > RETRY_GIVE_UP) audit('desistiu', item.name + ' · sem sinal por ' + Math.round(RETRY_GIVE_UP / 60000) + ' min');

  if (Date.now() - (ui.retrySince || Date.now()) > RETRY_GIVE_UP) {
    ui.retryKey = ''; ui.retryNow = null; player.everStarted = ''; ui.retryCount = 0;
    updateFullStatus(); if (ui.focusedLive) showPreviewCover(ui.focusedLive);
    return;
  }
  var delay = ui.retryCount > 3 ? RETRY_SLOW : RETRY_DELAY;
  ui.retryAt = Date.now() + delay;
  ui.retryKey = item.key;
  var stillThere = function () {
    if (ui.tab !== 'live' || ui.search || !$('setup').classList.contains('hidden')) return false;
    if (player.failed) return player.item === item;
    return !player.item && ui.liveFailed === item.key && ui.focusedLive === item;
  };
  var paint = function () { updateFullStatus(); if (ui.focusedLive) showPreviewCover(ui.focusedLive); };
  timers.retryTick = setInterval(function () { if (stillThere()) paint(); else { clearInterval(timers.retryTick); ui.retryKey = ''; } }, 1000);
  paint();
  var go = ui.retryNow = function () {
    clearTimeout(timers.autoRetry);
    ui.retryNow = null;
    clearInterval(timers.retryTick);
    ui.retryKey = '';
    if (!stillThere()) { player.everStarted = ''; paint(); return; }
    var full = !!player.failed;
    if (item.variants) {
      var audio = item.variants[item.sel].audio;
      for (var v = 0; v < item.variants.length; v++) if (item.variants[v].audio === audio) { item.sel = v; break; }
      refreshQualityUi(item);
    }
    player.everStarted = item.key;
    playItem(item, { full: full, list: list || ui.live.list, auto: true });
  };
  timers.autoRetry = setTimeout(go, delay);
}
function retryCountdown(item) {
  if (!item || ui.retryKey !== item.key) return '';
  var left = Math.max(1, Math.ceil((ui.retryAt - Date.now()) / 1000));
  return 'Tentando de novo em ' + left + ' s…';
}

// Centre-of-screen status in fullscreen for live channels: spinner while opening, X on failure.
function updateFullStatus() {
  var box = $('full-status');
  var item = player.item;
  var on = player.full && item && item.kind === 'live' && (player.failed || !player.started);
  box.classList.toggle('hidden', !on);
  if (!on) return;
  box.classList.toggle('failed', !!player.failed);
  var label = item.variants ? ' · ' + variantLabel(item) : '';
  var wait = player.failed ? retryCountdown(item) : '';
  $('full-status-text').textContent = player.failed ? (wait ? item.name + ' caiu' : 'Não foi possível abrir ' + item.name) : 'Abrindo ' + item.name + label + '…';
  $('full-status-hint').textContent = player.failed ? (wait ? wait + '  ·  ' : '') + 'OK tenta agora  ·  ▲▼ outro canal  ·  Voltar sai' : '';
}

function onPlaybackEnded() {
  var item = player.item;
  if (!item) return;
  if (item.kind === 'movie') {
    delete resume.movie[item.key]; saveJson(LS_RESUME, resume);
    exitFullscreen();
  } else if (item.kind === 'episode') {
    setSeen(item.series.key, item.id, true);
    var next = nextEpisodeOf(item);
    if (next) {
      toast('Próximo episódio…');
      playEpisode(next.season, next.index, 0);
    } else {
      delete resume.series[item.series.key]; saveJson(LS_RESUME, resume);
      exitFullscreen();
    }
  } else {

    playItem(item, { full: player.full, list: player.list });
  }
}

function onTime(ms) {
  player.pos = ms;
  if (ui.overlay !== 'none') updateProgress();
  var item = player.item;
  if (!item || item.kind === 'live' || !player.started) return;
  if (Date.now() - player.lastSave > 5000) saveResume();
}
function saveResume() {
  var item = player.item;
  if (!item || item.kind === 'live' || !player.dur) return;
  player.lastSave = Date.now();
  var nearEnd = player.pos > player.dur * 0.95;
  if (item.kind === 'movie') {
    if (nearEnd || player.pos < 15000) delete resume.movie[item.key];
    else resume.movie[item.key] = { pos: player.pos, dur: player.dur, t: Date.now() };
  } else {
    resume.series[item.series.key] = {
      ep: item.id, season: item.season, num: item.num,
      pos: nearEnd ? 0 : player.pos, dur: player.dur, t: Date.now()
    };
    if (player.pos > player.dur * 0.9) setSeen(item.series.key, item.id, true);
  }
  capResume();
  saveJson(LS_RESUME, resume);
}

var seen = loadJson(LS_SEEN, {});
if (!seen || typeof seen !== 'object') seen = {};
function isSeen(seriesKey, epId) { return !!(seen[seriesKey] && seen[seriesKey].e[epId]); }
// Watched episodes, per series. An episode counts as watched when it ends or passes 90%.
function setSeen(seriesKey, epId, on) {
  var rec = seen[seriesKey] || (seen[seriesKey] = { t: 0, e: {} });
  if (on === !!rec.e[epId]) return;
  if (on) rec.e[epId] = 1; else delete rec.e[epId];
  rec.t = Date.now();
  var keys = Object.keys(seen);
  if (keys.length > 160) keys.sort(function (a, b) { return seen[a].t - seen[b].t; }).slice(0, keys.length - 150).forEach(function (k) { delete seen[k]; });
  saveJson(LS_SEEN, seen);
}

function capResume() {
  ['movie', 'series'].forEach(function (kind) {
    var map = resume[kind], keys = Object.keys(map);
    if (keys.length <= 220) return;
    keys.sort(function (a, b) { return (map[b].t || 0) - (map[a].t || 0); }).slice(200).forEach(function (k) { delete map[k]; });
  });
}

// SET_MODE_4K must be set before prepare or the TV will not treat the stream as UHD.
function startAvPlay() {
  var a = av();
  var item = player.item;
  var token = player.token;
  $('avplayer').classList.add('on');
  $('htmlplayer').classList.remove('on');
  try {
    a.open(player.url);

    try { a.setStreamingProperty('SET_MODE_4K', 'TRUE'); } catch (e4k) {}
    applyRect(player.full ? fullRect() : previewRect());
    applyAspect();
    a.setListener({
      onbufferingstart: function () {
        if (player.token !== token) return;
        if (player.full && !player.started && item.kind !== 'live') setLoading(true, 'Carregando…');

        if (item.kind === 'live' && player.started) {
          clearTimeout(player.stallTimer);
          player.stallTimer = setTimeout(function () { if (player.token === token) onPlaybackError('sinal parou', true); }, STALL_TIMEOUT);
        }
      },
      onbufferingcomplete: function () { if (player.token === token) { clearTimeout(player.stallTimer); setLoading(false); } },
      oncurrentplaytime: function (ms) { if (player.token === token) onTime(ms); },
      onstreamcompleted: function () {
        if (player.token !== token) return;
        if (item.kind === 'live') onPlaybackError('transmissão encerrada', true); else onPlaybackEnded();
      },
      onsubtitlechange: function (duration, text) { if (player.token === token) showSubtitle(text, +duration); },
      onerror: function (type) { if (player.token === token) onPlaybackError(String(type || '').replace('PLAYER_ERROR_', '')); }
    });
    a.prepareAsync(function () {
      if (player.token !== token) return;
      try { player.dur = a.getDuration() || 0; } catch (e) { player.dur = 0; }
      try {
        if (player.startMs > 0 && item.kind !== 'live') {
          a.seekTo(player.startMs, function () { safePlay(token); }, function () { safePlay(token); });
        } else safePlay(token);
      } catch (e) { safePlay(token); }
    }, function (err) {
      if (player.token === token) onPlaybackError(err && err.name ? err.name : '');
    });
  } catch (e) {
    onPlaybackError(e && e.message ? e.message : '');
  }
}
function safePlay(token) {
  if (player.token !== token) return;
  try { av().play(); onPlaybackStarted(); }
  catch (e) { onPlaybackError(e && e.message ? e.message : ''); }
}

function startHtml5() {
  var video = $('htmlplayer');
  var item = player.item;
  $('htmlplayer').classList.add('on');
  $('avplayer').classList.remove('on');
  applyRect(player.full ? fullRect() : previewRect());
  applyAspect();
  var started = false;
  function begin() {
    if (started || player.item !== item) return;
    started = true;
    if (player.startMs > 0 && item.kind !== 'live') { try { video.currentTime = player.startMs / 1000; } catch (e) {} }
    var p = video.play();
    if (p && p.catch) p.catch(function () {});
    onPlaybackStarted();
  }
  video.ontimeupdate = function () {
    if (player.item !== item) return;
    if (isFinite(video.duration)) player.dur = video.duration * 1000;
    onTime(video.currentTime * 1000);
  };
  video.onended = function () { if (player.item === item) onPlaybackEnded(); };
  video.onerror = function () { if (player.item === item && video.getAttribute('src')) onPlaybackError('no PC'); };
  var isHls = /\.m3u8($|\?)/i.test(player.url);
  if (isHls && window.Hls && window.Hls.isSupported()) {
    player.hls = new window.Hls();
    player.hls.loadSource(player.url);
    player.hls.attachMedia(video);
    player.hls.on(window.Hls.Events.MANIFEST_PARSED, begin);
    player.hls.on(window.Hls.Events.ERROR, function (_, info) {
      if (info && info.fatal && player.item === item) onPlaybackError('no PC');
    });
  } else {
    video.oncanplay = begin;
    video.src = player.url;
  }
}

// keepUi = true when another stream is about to open (failover, zap); the UI state is kept.
function stopVideo(keepUi) {
  if (player.item && player.item.kind !== 'live' && player.started) saveResume();
  clearTimeout(player.seekTimer); player.seekPending = null;
  hideSubtitle();
  clearTimeout(player.openTimer); clearTimeout(player.stallTimer); player.failed = false;
  player.token = (player.token || 0) + 1;
  if (!keepUi) { clearTimeout(timers.zap); clearTimeout(timers.autoRetry); clearInterval(timers.retryTick); ui.retryKey = ''; player.everStarted = ''; }
  if (hasAvPlay()) {
    try { var st = av().getState(); if (st !== 'NONE' && st !== 'IDLE') av().stop(); } catch (e) {}
    try { av().close(); } catch (e2) {}
  }
  if (player.hls) { try { player.hls.destroy(); } catch (e3) {} player.hls = null; }
  var video = $('htmlplayer');
  video.oncanplay = video.ontimeupdate = video.onended = video.onerror = null;
  try { video.pause(); } catch (e4) {}
  if (video.getAttribute('src')) { video.removeAttribute('src'); try { video.load(); } catch (e5) {} }
  $('avplayer').classList.remove('on');
  video.classList.remove('on');
  $('preview').classList.remove('playing');
  var had = player.item;
  player.item = null; player.started = false; player.paused = false; player.forceExt = '';
  if (!keepUi) {
    player.full = false;
    setLoading(false);
    if (had && had.kind === 'live') { markPlayingRow(); updatePreviewBadge(); }
    updateFullStatus();
    if (ui.focusedLive) showPreviewCover(ui.focusedLive);
    if (pendingLive) setTimeout(applyPendingLive, 0);
  }
}

function togglePause() {
  if (player.failed) return;
  if (!player.item || !player.started) return;
  try {
    if (player.usingAv) { if (player.paused) av().play(); else av().pause(); }
    else if (player.paused) $('htmlplayer').play(); else $('htmlplayer').pause();
  } catch (e) { return; }
  player.paused = !player.paused;
  showOverlay(ui.overlay === 'menu' ? 'menu' : 'brief');
  updateOverlay();
}

// Seek bar: accelerating steps, applied when the user stops pressing or confirms with OK; Back cancels.
function scrub(direction, fixedStepMs) {
  var item = player.item;
  if (!item || item.kind === 'live' || !player.started) return;
  var now = Date.now();
  if (direction === player.seekDir && now - player.seekAt < 900) player.seekStreak++;
  else player.seekStreak = 1;
  player.seekDir = direction; player.seekAt = now;
  var n = player.seekStreak;
  var step = fixedStepMs || (n <= 4 ? 10000 : (n <= 10 ? 30000 : (n <= 20 ? 60000 : 300000)));
  var base = player.seekPending === null ? player.pos : player.seekPending;
  var target = Math.max(0, base + direction * step);
  if (player.dur) target = Math.min(target, Math.max(0, player.dur - 3000));
  player.seekPending = target;
  if (ui.overlay !== 'menu') showOverlay('menu');
  if (document.activeElement !== $('pbar')) $('pbar').focus();
  updateProgress();
  clearTimeout(player.seekTimer);
  player.seekTimer = setTimeout(commitSeek, 800);
}
function commitSeek() {
  clearTimeout(player.seekTimer);
  var item = player.item, to = player.seekPending;
  player.seekPending = null; player.seekStreak = 0;
  if (to === null || !item) { updateProgress(); return; }
  try {
    if (player.usingAv) av().seekTo(Math.floor(to), function () {}, function () {});
    else $('htmlplayer').currentTime = to / 1000;
    player.pos = to;
  } catch (e) {}
  updateProgress();
}
function cancelSeek() {
  clearTimeout(player.seekTimer);
  player.seekPending = null; player.seekStreak = 0;
  updateProgress();
}

/*
 * Channel change in fullscreen. The current stream is closed at once and the new
 * one opens only after ZAP_DELAY without another press, so stepping through ten
 * channels opens a single connection.
 */
function zap(direction) {
  var item = player.item;
  var list = player.list;
  if (!item || item.kind !== 'live' || !list || !list.length) return;
  var i = list.indexOf(item);
  if (i === -1) i = 0;
  var next = list[(i + direction + list.length) % list.length];
  stopVideo(true);
  clearTimeout(timers.autoRetry); clearInterval(timers.retryTick); ui.retryKey = ''; player.everStarted = '';
  player.item = next; player.list = list; player.full = true; player.started = false; player.failed = false;
  ui.focusedLive = next; ui.liveFailed = '';
  document.body.classList.add('fullscreen');
  showOverlay('brief');
  updateFullStatus();
  clearTimeout(timers.zap);
  timers.zap = setTimeout(function () {
    if (player.item !== next || player.started) return;
    playItem(next, { full: player.full, list: list });
  }, ZAP_DELAY);
}

function showSubtitle(text, duration) {
  var el = $('subtitle');
  text = String(text || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim();
  clearTimeout(player.subTimer);
  if (!text) { el.classList.add('hidden'); return; }
  el.textContent = text; el.style.whiteSpace = 'pre-line';
  el.classList.remove('hidden');
  player.subTimer = setTimeout(hideSubtitle, duration > 0 ? duration : 4000);
}
function hideSubtitle() { clearTimeout(player.subTimer); $('subtitle').classList.add('hidden'); }

/* ---------- fullscreen ---------- */

function enterFullscreen() {
  if (!player.item) return;
  player.full = true;
  document.body.classList.add('fullscreen');
  applyRect(fullRect());
  showOverlay('brief');
  updateFullStatus();
}

function leaveFullscreenUi() {
  player.full = false;
  $('full-status').classList.add('hidden');
  hideOverlay();
  setLoading(false);
  document.body.classList.remove('fullscreen');
  if (ui.detail) {
    updateDetailButtons();
    if (ui.detail.item.kind === 'series' && ui.detail.seasons) renderEpisodes();
    var d = ui.detail;
    var r = resume.series[d.item.key];
    var target = $('detail-play');
    if (d.item.kind === 'series' && r) {
      var rows = $('detail-episodes').querySelectorAll('.ep.current');
      if (rows.length) target = rows[0];
    }
    target.focus();
    return;
  }
  if (ui.tab === 'live') {
    var item = player.item || ui.focusedLive;
    var row = item && ensureLiveRendered(item);
    if (row) row.focus();
    else if (!focusZone('live-chans')) focusZone('live-cats');
  }
}

function exitFullscreen() {
  var item = player.item;
  if (item && item.kind === 'live' && player.failed) {

    player.item = null; player.failed = false;
    leaveFullscreenUi();
    markPlayingRow();
    showLiveInfo(item);
    return;
  }
  if (item && item.kind === 'live') {

    leaveFullscreenUi();
    applyRect(previewRect());
    if (player.started) $('preview').classList.add('playing');
    markPlayingRow();
    if (item) showLiveInfo(item);
    return;
  }
  if (item && item.kind === 'episode' && ui.detail && ui.detail.seasons && ui.detail.season !== item.season) {
    ui.detail.season = item.season;
  }
  stopVideo();
  leaveFullscreenUi();
}

// Audio and subtitles become buttons only when there is a choice; otherwise they are shown as plain info.
function menuButtons() {
  var item = player.item;
  if (!item) return [];
  var list = [];
  if (item.kind !== 'live') list.push({ id: 'pause', label: player.paused ? '▶ Continuar' : '⏸ Pausar' });
  if (item.kind === 'episode' && player.started && player.pos < INTRO_END - 5000 && (!player.dur || player.dur > 8 * 60 * 1000)) list.push({ id: 'skip', label: '⏩ Pular abertura' });
  if (item.kind === 'episode' && nextEpisodeOf(item)) list.push({ id: 'next', label: '⏭ Próximo episódio' });
  if (item.kind !== 'episode') list.push({ id: 'fav', label: isFav(item) ? '★ Remover favorito' : '☆ Favoritar' });
  if (item.kind === 'live' && item.variants) list.push({ id: 'quality', label: 'Qualidade: ' + variantLabel(item) });
  list.push({ id: 'aspect', label: 'Formato: ' + ASPECTS[settings.aspect].label });
  if (item.kind === 'live') list.push({ id: 'guide', label: 'Programação' });
  else list.push({ id: 'about', label: 'Sobre' });
  if (player.usingAv && player.started) list.push({ id: 'signal', label: 'Sinal' });
  var audio = trackList('AUDIO'), subs = trackList('TEXT');

  if (audio.length > 1) list.push({ id: 'audio', label: 'Áudio (' + audio.length + ')' });
  else if (audio.length === 1) list.push({ info: 'Áudio: ' + (audio[0].lang || 'faixa única') });
  if (item.kind !== 'live') {
    if (subs.length) list.push({ id: 'subs', label: 'Legendas (' + subs.length + ')' });
    else if (isSubtitledVersion(item)) list.push({ info: 'Legenda embutida na imagem' });
  }
  return list;
}
function isSubtitledVersion(item) {
  var base = item.kind === 'episode' ? item.series : item;
  var cur = currentVariant(base);
  return !!(cur && cur.v && cur.v.audio === 'leg');
}

function showOverlay(mode) {
  ui.overlay = mode;
  var root = $('player-ui');
  root.classList.remove('hidden');
  $('player-menu').classList.toggle('hidden', mode !== 'menu');
  if (mode !== 'menu') closePanel();
  updateOverlay();
  if (mode === 'menu') {
    var focused = document.activeElement;
    if (!focused || !root.contains(focused)) {
      var vodItem = player.item && player.item.kind !== 'live';
      var first = vodItem ? $('pbar') : $('player-menu').querySelector('button');
      if (first) first.focus();
    }
  }
  clearTimeout(timers.overlay);
  timers.overlay = setTimeout(function () {
    if ((player.paused || player.seekPending !== null) && ui.overlay === 'menu') return;
    hideOverlay();
  }, mode === 'menu' ? 9000 : 4200);
}
function hideOverlay() {
  ui.overlay = 'none';
  clearTimeout(timers.overlay);
  closePanel();
  $('player-ui').classList.add('hidden');
  if (document.activeElement && $('player-ui').contains(document.activeElement)) document.activeElement.blur();
}

function updateOverlay() {
  var item = player.item;
  if (!item || ui.overlay === 'none') return;
  var live = item.kind === 'live';
  var fav = item.kind !== 'episode' && isFav(item);

  var logo = $('player-logo');
  if (item.logo && live) {
    logo.style.display = ''; logo.onerror = function () { logo.style.display = 'none'; };
    if (logo.getAttribute('src') !== item.logo) logo.src = item.logo;
  } else logo.style.display = 'none';
  $('player-chan-name').textContent = live ? item.name + (item.variants ? '  ·  ' + variantLabel(item) : '') : '';
  $('player-fav').classList.toggle('hidden', !fav);
  $('player-chan').classList.toggle('hidden', !live && !fav);
  setTimeout(function () { fitMarquee('player-name'); }, 0);
  $('player-clock').textContent = formatClock(new Date());
  $('player-kicker').classList.toggle('hidden', !live);
  if (!live) $('player-next').classList.add('hidden');
  if (live) {

    if (ui.overlayFor !== item.key) {
      ui.overlayFor = item.key;
      $('player-name').textContent = item.name;
      $('player-sub').textContent = item.cat || '';
      $('player-when').textContent = '';
      $('player-next').classList.add('hidden');
      $('player-progress').classList.add('hidden');
    }
    $('player-pos').textContent = ''; $('player-dur').textContent = '';
    getEpg(item, function (guide) {
      if (player.item !== item || ui.overlay === 'none') return;
      var upcoming = guide && guide.upcoming ? guide.upcoming.slice(0, 2) : [];
      if (guide && guide.now) {
        var now = guide.now;
        var left = Math.max(0, Math.round((now.stop - Date.now()) / 60000));
        $('player-name').textContent = now.title;
        $('player-when').textContent = formatClock(now.start) + ' – ' + formatClock(now.stop) +
          (left ? '  ·  ' + (left >= 60 ? 'falta ' + Math.floor(left / 60) + ' h' + (left % 60 ? ' ' + (left % 60) + ' min' : '') : (left === 1 ? 'falta 1 min' : 'faltam ' + left + ' min')) : '');
        $('player-sub').textContent = now.desc || '';
        $('player-progress').classList.remove('hidden');
        $('player-pos').textContent = formatClock(now.start);
        $('player-dur').textContent = formatClock(now.stop);
        $('player-bar').style.width = progressOf(now) + '%';
      }
      $('player-next').classList.toggle('hidden', !upcoming.length);
      fitMarquee('player-name');
      $('player-next-list').innerHTML = upcoming.map(function (p) {
        return '<li><span class="t">' + formatClock(p.start) + '</span><span class="n">' + escapeHtml(p.title) + '</span></li>';
      }).join('');
    });
  } else {
    ui.overlayFor = '';
    $('player-name').textContent = item.name;
    $('player-sub').textContent = player.paused ? 'Pausado' : (item.kind === 'movie' ? (item.cat || '') : item.series.name);
    $('player-progress').classList.remove('hidden');
    updateProgress();
  }

  if (ui.overlay === 'menu') {
    var menu = $('player-menu');
    var focusedId = document.activeElement && document.activeElement.parentNode === menu
      ? document.activeElement.getAttribute('data-action') : null;
    menu.innerHTML = menuButtons().map(function (b) {
      if (b.info) return '<span class="pinfo">' + escapeHtml(b.info) + '</span>';
      return '<button data-focusable data-action="' + b.id + '">' + escapeHtml(b.label) + '</button>';
    }).join('');
    var vod = item.kind !== 'live';
    menu.setAttribute('data-up', vod ? 'pbar' : 'panel');
    $('pbar').classList.toggle('static', !vod);
    menu.__last = null;
    if (focusedId) {
      var again = menu.querySelector('[data-action="' + focusedId + '"]') || menu.querySelector('button');
      if (again) again.focus();
    }
  }
}
function updateProgress() {
  var item = player.item;
  if (!item || item.kind === 'live') return;
  var pending = player.seekPending !== null;
  var pos = pending ? player.seekPending : player.pos;
  var pct = player.dur ? Math.min(100, (pos / player.dur) * 100) : 0;
  $('player-pos').textContent = formatDuration(pos);
  $('player-dur').textContent = player.dur ? formatDuration(player.dur) : '';
  $('player-bar').style.width = pct + '%';
  $('pbar-knob').style.left = pct + '%';
  var tip = $('pbar-tip');
  if (pending) {
    var delta = pos - player.pos;
    tip.textContent = formatDuration(pos) + '  ' + (delta < 0 ? '−' : '+') + formatDuration(Math.abs(delta));
    tip.style.left = Math.max(6, Math.min(94, pct)) + '%';
    tip.classList.remove('hidden');
  } else tip.classList.add('hidden');
}

function closePanel() {
  ui.panel = '';
  $('player-panel').classList.add('hidden');
}
function openPanel(id, title, html) {
  ui.panel = id;
  $('panel-title').textContent = title;
  $('panel-body').innerHTML = html;
  $('panel-body').__last = null;
  $('player-panel').classList.remove('hidden');
  var first = $('panel-body').querySelector('[data-focusable]');
  if (first) first.focus();
}

var LANG_NAMES = { por: 'Português', pt: 'Português', pob: 'Português', eng: 'Inglês', en: 'Inglês', spa: 'Espanhol', es: 'Espanhol', jpn: 'Japonês', ja: 'Japonês', fra: 'Francês', fre: 'Francês', ita: 'Italiano', ger: 'Alemão', deu: 'Alemão', kor: 'Coreano' };

// What the TV is actually receiving (resolution, codecs, bitrate) and what the set supports.
function signalHtml() {
  var rows = [];
  var add = function (label, value) { if (value) rows.push('<div class="panel-item"><span class="t">' + escapeHtml(label) + '</span><span>' + escapeHtml(value) + '</span></div>'); };
  var pick = function (o, names) { for (var i = 0; i < names.length; i++) if (o[names[i]] != null && o[names[i]] !== '') return String(o[names[i]]); return ''; };
  var kbps = function (v) { v = +v; return v > 0 ? (v >= 1000000 ? (v / 1000000).toFixed(1).replace('.', ',') + ' Mbps' : fmt(v / 1000) + ' kbps') : ''; };
  try {
    av().getCurrentStreamInfo().forEach(function (t) {
      var x = {};
      try { x = JSON.parse(t.extra_info); } catch (e) {}
      if (t.type === 'VIDEO') {
        var w = +pick(x, ['Width', 'width']), h = +pick(x, ['Height', 'height']);
        add('Vídeo', [w && h ? w + ' × ' + h + (h >= 2000 ? ' (4K)' : (h >= 1000 ? ' (Full HD)' : (h >= 700 ? ' (HD)' : ' (SD)'))) : '', pick(x, ['fourCC', 'codec'])].filter(Boolean).join('  ·  '));
        add('Taxa de vídeo', kbps(pick(x, ['Bit_rate', 'bit_rate', 'bitrate'])));
      } else if (t.type === 'AUDIO') {
        var ch = +pick(x, ['channels', 'Channels']);
        add('Áudio', [pick(x, ['fourCC', 'codec']), ch ? (ch === 1 ? 'mono' : (ch === 2 ? 'estéreo' : (ch === 6 ? '5.1' : (ch === 8 ? '7.1' : ch + ' canais')))) : '',
          pick(x, ['sample_rate']) ? fmt(+pick(x, ['sample_rate'])) + ' Hz' : ''].filter(Boolean).join('  ·  '));
        add('Taxa de áudio', kbps(pick(x, ['bit_rate', 'Bit_rate', 'bitrate'])));
      }
    });
  } catch (e) {}
  if (!rows.length) rows.push('<p class="panel-text">A TV não informou os dados deste sinal.</p>');
  try { add('TV com painel 4K', webapis.productinfo.isUdPanelSupported() ? 'sim' : 'não'); } catch (e2) {}
  try { add('TV com HDR', webapis.avinfo.isHdrTvSupport() ? 'sim' : 'não'); } catch (e3) {}
  return rows.join('');
}

function trackList(type) {
  if (!player.usingAv || !player.started) return [];
  if (!player.tracks) {

    var all = { AUDIO: [], TEXT: [] };
    try {
      av().getTotalTrackInfo().forEach(function (t) {
        if (!all[t.type]) return;
        var extra = {};
        try { extra = JSON.parse(t.extra_info); } catch (e) {}
        var code = String(extra.language || extra.track_lang || '').toLowerCase();
        var lang = LANG_NAMES[code] || (code && code !== 'und' ? code.toUpperCase() : '');
        var n = all[t.type].length + 1;
        all[t.type].push({ index: t.index, lang: lang, label: (t.type === 'AUDIO' ? 'Áudio ' : 'Legenda ') + n + (lang ? ' · ' + lang : '') });
      });
    } catch (e) { return []; }
    player.tracks = all;
  }
  return player.tracks[type] || [];
}

function menuAction(id) {
  var item = player.item;
  if (!item) return;
  if (ui.panel === id) { closePanel(); focusMenu(id); return; }
  switch (id) {
    case 'pause': togglePause(); break;
    case 'fav': toggleFav(item); break;
    case 'next':
      var next = nextEpisodeOf(item);
      if (next) playEpisode(next.season, next.index, 0);
      break;
    case 'aspect':
      settings.aspect = (settings.aspect + 1) % ASPECTS.length;
      saveSettings(); applyAspect(); updateOverlay();
      break;
    case 'quality':
      openQualityPanel();
      break;
    case 'guide':
      openPanel('guide', 'Programação · ' + item.name, '<p class="panel-text">Carregando…</p>');
      getEpg(item, function (guide) {
        if (ui.panel !== 'guide' || player.item !== item) return;
        var rows = [];
        if (guide && guide.now) rows.push(guide.now);
        if (guide && guide.upcoming) rows = rows.concat(guide.upcoming);
        ui.panelGuide = rows;
        $('panel-body').innerHTML = rows.length ? rows.map(function (p, n) {
          var isNow = n === 0 && guide.now;
          var on = !isNow && hasReminder(item.key, +p.start);
          return isNow
            ? '<div class="panel-item active"><span class="t">' + formatClock(p.start) + '</span><span>' + escapeHtml(p.title) + '</span></div>'
            : '<button class="panel-item' + (on ? ' on' : '') + '" data-focusable data-rem="' + n + '"><span class="t">' + formatClock(p.start) +
              '</span><span class="n">' + escapeHtml(p.title) + '</span>' + REM_TAIL + '</button>';
        }).join('') : '<p class="panel-text">Sem programação disponível para este canal.</p>';
        var firstBtn = $('panel-body').querySelector('[data-focusable]');
        if (firstBtn && ui.panel === 'guide') firstBtn.focus();
      });
      break;
    case 'skip':

      if (player.pos >= INTRO_END - 5000) { hideOverlay(); break; }
      player.seekPending = INTRO_END;
      commitSeek();
      toast('Abertura pulada. ◀ volta.');
      hideOverlay();
      break;
    case 'signal':
      openPanel('signal', 'Sinal · ' + item.name, signalHtml());
      break;
    case 'about':
      var info = data.infoCache[currentVariant(item.kind === 'movie' ? item : item.series).key] || {};
      info = info.info || {};
      openPanel('about', 'Sobre', '<p class="panel-text"><b>' + escapeHtml(item.name) + '</b><br><br>' +
        escapeHtml(info.plot || info.description || (item.series && item.series.plot) || 'Sem sinopse disponível.') + '</p>');
      break;
    case 'audio':
    case 'subs':
      var type = id === 'audio' ? 'AUDIO' : 'TEXT';
      var tracks = trackList(type);
      var html = '';
      if (id === 'subs') html += '<button class="panel-item" data-focusable data-track="off">Desligadas</button>';
      html += tracks.map(function (t) {
        return '<button class="panel-item" data-focusable data-track="' + t.index + '">' + escapeHtml(t.label) + '</button>';
      }).join('');
      if (!tracks.length) {
        html = '<p class="panel-text">' + (id === 'audio'
          ? 'Este conteúdo tem só uma faixa de áudio.' : 'Este conteúdo não tem legendas embutidas.') + '</p>';
      }
      openPanel(id, id === 'audio' ? 'Áudio' : 'Legendas', html);
      break;
  }
}
function focusMenu(id) {
  var btn = $('player-menu').querySelector('[data-action="' + id + '"]') || $('player-menu').querySelector('button');
  if (btn) btn.focus();
}
function openQualityPanel() {
  var item = player.item;
  if (!item || !item.variants) return;
  openPanel('quality', 'Qualidade · ' + item.name, qualityChipsHtml(item, 'panel-item'));
  var current = $('panel-body').querySelector('.active');
  if (current) current.focus();
}

function selectTrack(value) {
  try {
    if (ui.panel === 'subs') {
      if (value === 'off') { av().setSilentSubtitle(true); hideSubtitle(); toast('Legendas desligadas'); }
      else { av().setSilentSubtitle(false); av().setSelectTrack('TEXT', +value); toast('Legenda selecionada'); }
    } else { av().setSelectTrack('AUDIO', +value); toast('Faixa de áudio trocada'); }
  } catch (e) { toast('A TV não deixou trocar essa faixa agora.'); }
  var id = ui.panel;
  closePanel(); focusMenu(id);
}

/* ---------- focus / zone navigation ---------- */

/*
 * Focus model: the UI is split into zones (data-zone). Arrow keys move inside a
 * zone; at its edge, focus exits to the zone named by data-up/down/left/right
 * or by this table.
 */
var ZONE_EXITS = {
  'live-search': { down: 'live-chans', left: 'live-cats', up: 'tabs' },
  'vod-search': { down: '@main', left: 'vod-cats', up: 'tabs' },
  'live-preview': { down: 'live-quals', left: 'live-chans' },
  'live-next': { up: 'live-quals', left: 'live-chans' },
  'pbar': { down: 'pmenu', up: 'panel' }
};

function isVisible(el) { return !!(el && el.offsetParent !== null); }
function zoneOf(el) {
  while (el && el !== document.body) {
    if (el.getAttribute && (el.hasAttribute('data-zone') || el.hasAttribute('data-zone-item'))) return el;
    el = el.parentNode;
  }
  return null;
}
function zoneName(zone) { return zone.getAttribute('data-zone') || zone.getAttribute('data-zone-item'); }
function zoneEl(name) {
  if (name === '@main') {
    name = ui.tab === 'live' ? 'live-chans' : (ui.tab === 'settings' ? 'settings' : (vodHomeActive() ? 'rail-0' : 'vod-grid'));
    var el = zoneEl(name);
    if (el && zoneItems(el).length) return el;
    name = ui.tab === 'live' ? 'live-cats' : 'vod-cats';
  }
  return document.querySelector('[data-zone="' + name + '"], [data-zone-item="' + name + '"]');
}
var FLAT_ZONES = { 'live-chans': 1, 'vod-grid': 1, 'live-cats': 1, 'vod-cats': 1, 'detail-episodes': 1 };
function zoneItems(zone) {
  if (zone.hasAttribute('data-zone-item')) return [zone];
  if (FLAT_ZONES[zoneName(zone)] || zone.classList.contains('strip') || zone.classList.contains('sgrid')) return zone.children;
  var nodes = zone.querySelectorAll('[data-focusable]');
  var out = [];
  for (var i = 0; i < nodes.length; i++) if (isVisible(nodes[i])) out.push(nodes[i]);
  return out;
}
function focusEl(el) {
  if (!el) return false;
  el.focus();
  if (el.parentNode && el.parentNode.__win) winSnap(el.parentNode);   // windowed lists scroll by whole rows (winOnFocus)
  else if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}
function focusZone(name) {
  var zone = zoneEl(name);
  if (!zone || !isVisible(zone)) return false;
  var items = zoneItems(zone);
  if (!items.length) return false;
  var has = function (el) { return !!el && Array.prototype.indexOf.call(items, el) !== -1; };
  var target = has(zone.__last) ? zone.__last
    : (zone.querySelector('.playing[data-focusable]') || zone.querySelector('.active[data-focusable]') || items[0]);
  if (!has(target)) target = items[0];
  return focusEl(target);
}
function exitZone(zone, dir) {
  var name = zone.getAttribute('data-' + dir) || (ZONE_EXITS[zoneName(zone)] || {})[dir];
  if (!name) return false;
  if (zoneName(zone) === 'tabs' && dir === 'down' && commitTabFocus()) return true;

  var from = zoneName(zone);

  if (from === 'vod-search' && dir === 'down' && !vodHomeActive() && focusZone('vod-filter')) return true;
  if (focusZone(name)) return true;
  if (name === 'vod-filter') return focusZone(from === 'vod-grid' ? 'vod-search' : 'vod-grid');

  if (name === 'detail-seasons' && from === 'detail-actions') return focusZone('detail-similar');
  if (name === 'detail-episodes' && from === 'detail-similar') return focusZone('detail-seasons') || focusZone('detail-actions');
  if (name === 'live-quals' && from === 'live-chans') return focusZone('live-preview');

  if (name === 'live-quals' && from === 'live-preview') return focusZone('live-next');
  if (name === 'live-quals' && from === 'live-next') return focusZone('live-preview');
  return false;
}

function move(dir) {
  var current = document.activeElement;
  var zone = zoneOf(current);
  if (!zone) { focusDefault(); return; }
  var items = zoneItems(zone);
  var i = Array.prototype.indexOf.call(items, current);
  if (i === -1) { focusEl(items[0]); return; }
  var isRow = zone.getAttribute('data-dir') === 'row';
  var cols = isRow ? items.length : (+zone.getAttribute('data-cols') || 1);
  var n = items.length;
  var target = null;
  if (dir === 'left') { if (i % cols > 0) target = items[i - 1]; }
  else if (dir === 'right') { if (i % cols < cols - 1 && i + 1 < n) target = items[i + 1]; }
  else if (dir === 'up') { if (!isRow && i - cols >= 0) target = items[i - cols]; }
  else if (dir === 'down') {
    if (!isRow) {
      if (i + cols < n) target = items[i + cols];
      else if (Math.floor(i / cols) < Math.floor((n - 1) / cols)) target = items[n - 1];
    }
  }
  if (target) focusEl(target);
  else if (dir === 'down' && zoneName(zone) === 'live-chans' && i === n - 1 && zone.__win && zone.__win.end >= zone.__win.list.length && winWrap(zone)) return;
  else exitZone(zone, dir);
}

function focusDefault() {
  if (!$('setup').classList.contains('hidden')) { $('playlist-url').focus(); return; }
  if (player.full) { if (ui.overlay === 'menu') focusMenu(''); return; }
  if (ui.detail) { $('detail-play').focus(); return; }
  if (!focusZone('@main')) focusZone('tabs');
}

function moveSpatial(root, direction) {
  var items = Array.prototype.slice.call(root.querySelectorAll('[data-focusable]')).filter(isVisible);
  if (!items.length) return;
  var current = document.activeElement;
  if (items.indexOf(current) === -1) { items[0].focus(); return; }
  var from = current.getBoundingClientRect();
  var fx = from.left + from.width / 2, fy = from.top + from.height / 2;
  var best = null, bestScore = Infinity;
  items.forEach(function (el) {
    if (el === current) return;
    var r = el.getBoundingClientRect();
    var dx = r.left + r.width / 2 - fx, dy = r.top + r.height / 2 - fy;
    var primary, secondary;
    if (direction === 'right' && dx > 4) { primary = dx; secondary = Math.abs(dy); }
    else if (direction === 'left' && dx < -4) { primary = -dx; secondary = Math.abs(dy); }
    else if (direction === 'down' && dy > 4) { primary = dy; secondary = Math.abs(dx); }
    else if (direction === 'up' && dy < -4) { primary = -dy; secondary = Math.abs(dx); }
    else return;
    var score = primary + secondary * 2.2;
    if (score < bestScore) { bestScore = score; best = el; }
  });
  if (best) best.focus();
}

var MQ_SEL = '.c-name, .name, .title, .s-title, .ep-name, .n, .prog, .t';
var mqActive = [];
// Marquee for single-line text cut with an ellipsis. Multi-line text is left alone.
function mqWrap(el) {
  if (!el || el.children.length > (el.firstElementChild && el.firstElementChild.className === 'mq-in' ? 1 : 0)) return false;
  var text = el.textContent;
  el.textContent = text;
  el.classList.remove('mq');
  var over = el.scrollWidth - el.clientWidth;
  if (over <= 6) return false;
  var span = document.createElement('span');
  span.className = 'mq-in';
  span.textContent = text;
  span.style.setProperty('--mq', (-(over + 14)) + 'px');
  span.style.animationDuration = Math.max(2.6, (over + 14) / 55 + 1.8) + 's';
  el.textContent = '';
  el.appendChild(span);
  el.classList.add('mq');
  return true;
}
function isOneLine(el) {
  var cs = getComputedStyle(el);
  return cs.whiteSpace === 'nowrap' && (!cs.webkitLineClamp || cs.webkitLineClamp === 'none');
}
function mqUnwrap(el) {
  if (!el || !el.classList.contains('mq')) return;
  el.textContent = el.textContent;
  el.classList.remove('mq');
}
function stopMarquee() {
  clearTimeout(timers.marquee);
  mqActive.forEach(function (el) { mqUnwrap(el); el.classList.remove('mq-one'); el.style.width = ''; });
  mqActive = [];
}
function startMarquee(root) {
  stopMarquee();
  if (!root || !root.querySelectorAll) return;
  timers.marquee = setTimeout(function () {
    if (document.activeElement !== root) return;
    var list = root.querySelectorAll(MQ_SEL);
    for (var i = 0; i < list.length && i < 3; i++) {
      var el = list[i];

      if (!isOneLine(el)) continue;
      if (mqWrap(el)) mqActive.push(el);
    }
  }, 420);
}

function fitMarquee(id) { var el = $(id); if (el && el.offsetParent !== null && isOneLine(el)) mqWrap(el); }

function onFocusIn(event) {
  var el = event.target;
  startMarquee(el);
  if (ui.detail && !player.full) { var dz = zoneOf(el); if (dz) detailScrollFor(zoneName(dz)); }
  var zone = zoneOf(el);
  if (!zone) return;
  zone.__last = el;
  var name = zoneName(zone);
  if (name === 'live-chans') {
    var item = liveByKey(el.getAttribute('data-key'));
    if (item) showLiveInfo(item);
    winOnFocus(zone, el); ui.live.rendered = zone.__win ? zone.__win.end : 0;
  } else if (name.indexOf('rail-') === 0) {
    onRailFocus(zone, el);
  } else if (name === 'vod-grid') {
    ui.vodState[ui.vod.kind].last = el.getAttribute('data-key');
    winOnFocus(zone, el); ui.vod.rendered = zone.__win ? zone.__win.end : 0;
  } else if (name.indexOf('sr-') === 0) {
    onSearchRowFocus(zone, el);
  } else if (name === 'tabs') {

    var tab = el.getAttribute('data-tab');
    clearTimeout(timers.tab);
    if (tab && tab !== ui.tab) timers.tab = setTimeout(function () { if (document.activeElement === el) switchTab(tab, false); }, 420);
  }
}

function commitTabFocus() {
  var el = document.activeElement;
  var tab = el && el.getAttribute && el.getAttribute('data-tab');
  if (!tab || tab === ui.tab) return false;
  switchTab(tab, true);
  return true;
}

/* ---------- short OK / long OK ---------- */

function activate(el, fromMouse) {
  if (!el || !el.getAttribute) return;
  var zone = zoneOf(el);
  var name = zone ? zoneName(zone) : '';

  if (name === 'tabs') {
    if (el.id === 'top-search') openSearch('all'); else switchTab(el.getAttribute('data-tab'), true);
    return;
  }
  if (name === 'live-cats' || name === 'vod-cats') {
    var cat = el.getAttribute('data-cat');
    if (name === 'live-cats') {
      ui.live.cat = cat; saveLast(); renderCats('live'); renderLiveList(false);
      if (!focusZone('live-chans')) focusZone('live-cats');
    } else {
      ui.vodState[ui.vod.kind].cat = cat; ui.vodFromHome = false; renderCats('vod'); renderVod(false);
      focusVodContent();
    }
    return;
  }
  if (name === 'live-chans') {
    var item = liveByKey(el.getAttribute('data-key'));
    if (!item) return;

    if (player.item === item) enterFullscreen();
    else playItem(item, { full: false, list: ui.live.list });
    return;
  }
  if (name === 'detail-similar') {
    var sim = (ui.detail.similar || []).filter(function (x) { return x.key === el.getAttribute('data-key'); })[0];
    if (sim) openDetail(sim, true);
    return;
  }
  if (name === 'vod-filter') { cycleFilter(el.getAttribute('data-f')); return; }
  if (name === 'live-next') {
    var prog = (ui.liveUpcoming || [])[+el.getAttribute('data-i')];
    var on = toggleReminder(ui.focusedLive, prog);
    el.classList.toggle('on', on);
    return;
  }
  if (name === 'live-preview') {

    var shown = ui.focusedLive;
    if (!shown) return;
    if (player.item === shown) enterFullscreen();
    else playItem(shown, { full: false, list: ui.live.list });
    return;
  }
  if (name === 'vod-search') { openSearch(ui.vod.kind); return; }
  if (name === 'live-search') { openSearch('live'); return; }
  if (name === 'skeys' || name === 'sact') { searchKey(el.getAttribute('data-k')); return; }
  if (name.indexOf('sr-') === 0) {
    var hit = searchItemOf(el);
    if (!hit) return;
    if (hit.kind === 'live') { pickLiveFromSearch(hit); return; }
    ui.vod.kind = hit.kind === 'movie' ? 'movies' : 'series';
    openDetail(hit);
    return;
  }
  if (name === 'vod-grid' || name.indexOf('rail-') === 0) {
    if (el.hasAttribute('data-more')) {
      ui.vodState[ui.vod.kind].cat = el.getAttribute('data-more');
      ui.vodFromHome = true;
      renderCats('vod'); renderVod(false); focusVodContent();
      return;
    }
    var vod = vodByKey(el.getAttribute('data-key'));
    if (vod) openDetail(vod);
    return;
  }
  if (name === 'detail-versions') { setVodVariant(+el.getAttribute('data-variant')); return; }
  if (name === 'detail-seasons') { ui.detail.season = el.getAttribute('data-season'); renderEpisodes(); return; }
  if (name === 'detail-episodes') {
    var index = +el.getAttribute('data-ep');
    var d = ui.detail, r = resume.series[d.item.key];
    var e = d.seasons[d.season][index];
    var start = (r && String(r.ep) === String(e.id) && String(r.season) === String(d.season)) ? r.pos : 0;
    playEpisode(d.season, index, start);
    return;
  }
  if (name === 'pbar') {

    if (player.seekPending !== null) commitSeek(); else togglePause();
    return;
  }
  if (name === 'pmenu') { menuAction(el.getAttribute('data-action')); showOverlayKeepAlive(); return; }
  if (name === 'panel') {
    if (el.hasAttribute('data-rem')) {
      var on2 = toggleReminder(player.item, (ui.panelGuide || [])[+el.getAttribute('data-rem')]);
      el.classList.toggle('on', on2);
    } else if (el.hasAttribute('data-chan')) {
      var picked = liveByKey(el.getAttribute('data-chan'));
      closePanel(); hideOverlay();
      if (picked && picked !== player.item) playItem(picked, { full: true, list: player.list });
    } else if (el.hasAttribute('data-audio')) {
      toggleLiveAudio(player.item);
      showOverlay('menu'); openQualityPanel();
      var audioBtn = $('panel-body').querySelector('[data-audio]');
      if (audioBtn) audioBtn.focus();
    } else if (el.hasAttribute('data-variant')) {
      setVariant(player.item, +el.getAttribute('data-variant'));
      closePanel(); showOverlay('menu'); focusMenu('quality');
    } else selectTrack(el.getAttribute('data-track'));
    return;
  }
  if (name === 'pinpad') {
    var digit = el.getAttribute('data-digit');
    if (digit === 'del') { ui.pin = ui.pin.slice(0, -1); renderPin(); }
    else pinDigit(digit);
    return;
  }
  if (name === 'live-quals') {
    var target = ui.focusedLive;
    if (target && target.variants && el.hasAttribute('data-audio')) {
      toggleLiveAudio(target);
      if (player.item !== target) playItem(target, { full: false, list: ui.live.list });
    } else if (target && target.variants) {
      var chosen = +el.getAttribute('data-variant');
      if (player.item === target && target.sel === chosen) enterFullscreen();
      else { setVariant(target, chosen); if (player.item !== target) playItem(target, { full: false, list: ui.live.list }); }
      var again = $('info-quals').querySelector('[data-variant="' + chosen + '"]');
      if (again) again.focus();
    }
    return;
  }
  if (!fromMouse) el.click();
}

function longPress(el) {
  if (!el || !el.getAttribute) return;
  var zone = zoneOf(el);
  var name = zone ? zoneName(zone) : '';
  if (name === 'live-chans') toggleFav(liveByKey(el.getAttribute('data-key')));
  else if (name === 'detail-episodes' && ui.detail) {
    var eps = ui.detail.seasons[ui.detail.season] || [], ep = eps[+el.getAttribute('data-ep')];
    if (ep) {
      var nowSeen = !isSeen(ui.detail.item.key, ep.id);
      setSeen(ui.detail.item.key, ep.id, nowSeen);
      var at = +el.getAttribute('data-ep');
      renderEpisodes(); updateDetailButtons();
      var again = $('detail-episodes').querySelector('[data-ep="' + at + '"]'); if (again) again.focus();
      toast(nowSeen ? 'Marcado como assistido.' : 'Marcado como não assistido.');
    }
  }
  else if (name === 'detail-similar') toggleFav((ui.detail.similar || []).filter(function (x) { return x.key === el.getAttribute('data-key'); })[0]);
  else if (name.indexOf('sr-') === 0) toggleFav(searchItemOf(el));
  else if (name === 'vod-grid' || name.indexOf('rail-') === 0) toggleFav(vodByKey(el.getAttribute('data-key')));
}

function showOverlayKeepAlive() { if (ui.overlay === 'menu') showOverlay('menu'); }

/* ---------- unified search: channels, movies and series ---------- */

var SEARCH_KEYS = 'abcdefghijklmnopqrstuvwxyz0123456789';
var SEARCH_KINDS = { live: 'Canais', movies: 'Filmes', series: 'Séries' };
var SR_BATCH = 16, SR_MAX = 120;
var SR_COLS = { live: 5, movies: 7, series: 7 };   // columns of the result grid of a scoped search
var SEARCH_TITLES = { all: 'Buscar', live: 'Buscar canais', movies: 'Buscar filmes', series: 'Buscar séries' };
/*
 * Fullscreen search with an on-screen keyboard drawn by the app (the TV keyboard
 * is not used). Opened from the top bar it searches everything, one row per
 * content type; opened from a section it searches only that section and shows
 * the results as a grid. Channels are also matched by programme title, for
 * channels whose guide is already in memory (favourites and visited channels).
 */
function openSearch(scope) {
  if (!SEARCH_TITLES[scope]) scope = 'all';
  var order = scope === 'all' ? ['live', 'movies', 'series'] : [scope];
  if (player.item && !player.full) stopVideo();
  ui.search = { scope: scope, order: order, query: '', rows: [] };
  $('vsearch-title').textContent = SEARCH_TITLES[scope];
  var keys = $('skeys');
  if (!keys.children.length) {
    keys.innerHTML = SEARCH_KEYS.split('').map(function (c) {
      return '<button data-focusable data-k="' + c + '">' + c.toUpperCase() + '</button>';
    }).join('');
  }
  keys.__last = null;
  $('vsearch').classList.remove('hidden');
  renderSearch();
  keys.children[0].focus();

  order.forEach(function (kind) {
    if (kind !== 'live' && !data[kind].loaded) loadVod(kind, true).then(function () { if (ui.search) renderSearch(); });
  });
  if (order.indexOf('live') !== -1) prefetchFavEpg();
}

function prefetchFavEpg() {
  var queue = pickByKeys(getIndex(data.live.items), favs.live).slice(0, 40);
  var step = function () {
    var item = queue.shift();
    if (!item || !ui.search) return;
    var cached = data.epgCache[currentVariant(item).key];
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) { step(); return; }
    getEpg(item, function () { setTimeout(step, 120); });
  };
  step();
}
function closeSearch() {
  clearTimeout(timers.search);
  var scope = ui.search ? ui.search.scope : '';
  ui.search = null;
  $('vsearch').classList.add('hidden');
  $('sres').innerHTML = '';
  if (scope === 'all') $('top-search').focus();
  else if (ui.tab === 'live') { renderCats('live'); $('live-search').focus(); }
  else if (ui.tab === 'movies' || ui.tab === 'series') { ui.vod.kind = ui.tab; renderCats('vod'); $('vod-search').focus(); }
  else focusDefault();
}
function pickLiveFromSearch(item) {
  if (!item) return;
  gotoChannel(item, false);
}
function searchBack() {
  var zone = zoneOf(document.activeElement);

  if (zone && zoneName(zone).indexOf('sr-') === 0 && focusZone('skeys')) return;
  closeSearch();
}
function searchKey(k) {
  var st = ui.search;
  if (!st || !k) return;
  if (k === 'del') st.query = st.query.slice(0, -1);
  else if (k === 'clear') st.query = '';
  else if (k === 'space') { if (st.query && st.query.slice(-1) !== ' ') st.query += ' '; }
  else if (st.query.length < 40) st.query += k;
  $('vsearch-query').textContent = st.query;
  $('vsearch-query').classList.toggle('empty', !st.query);

  clearTimeout(timers.search);
  timers.search = setTimeout(renderSearch, 140);
}

function searchLive(q) {
  var idx = getIndex(data.live.items);
  var byName = searchItems(idx.visible, q);
  var seen = {}, out = byName.map(function (it) { seen[it.key] = 1; return { item: it, prog: '' }; });
  var tokens = q.split(' '), now = Date.now();
  for (var i = 0; i < idx.visible.length; i++) {
    var it = idx.visible[i];
    if (seen[it.key]) continue;
    var e = data.epgCache[currentVariant(it).key];
    if (!e) continue;
    var progs = [];
    if (e.now && e.now.stop > now) progs.push({ p: e.now, label: 'agora: ' });
    if (e.upcoming && e.upcoming[0]) progs.push({ p: e.upcoming[0], label: formatClock(e.upcoming[0].start) + ': ' });
    for (var j = 0; j < progs.length; j++) {
      var t = normalize(progs[j].p.title), ok = true;
      for (var k = 0; k < tokens.length; k++) if (t.indexOf(tokens[k]) === -1) { ok = false; break; }
      if (ok) { out.push({ item: it, prog: progs[j].label + progs[j].p.title }); break; }
    }
  }
  return out;
}
function chanCardHtml(entry) {
  var item = entry.item;
  return '<button class="poster chan-card" data-focusable data-kind="live" data-key="' + escapeHtml(item.key) + '">' +
    '<span class="cover">' + escapeHtml(initialOf(item.name)) +
    (item.logo ? logoImg(item.logo, 'data-src') : '') +
    (isFav(item) ? '<span class="star">★</span>' : '') + '</span>' +
    '<span class="title">' + escapeHtml(item.name) + '</span>' +
    (entry.prog ? '<span class="prog">' + escapeHtml(entry.prog) + '</span>' : '') + '</button>';
}
function searchCardHtml(kind) {
  return kind === 'live' ? chanCardHtml
    : function (item) { return posterHtml(item).replace('<button class="poster"', '<button data-kind="' + kind + '" class="poster"'); };
}
function renderSearch() {
  var st = ui.search;
  if (!st) return;
  var q = normalize(st.query).replace(/\s+/g, ' ').trim();
  st.rows = [];
  st.order.forEach(function (kind) {
    var list, label = SEARCH_KINDS[kind];
    if (kind === 'live') {
      if (q) list = searchLive(q);
      else {
        list = filterItems(data.live.items, CAT_FAV, '', 'live').map(function (it) { return { item: it, prog: '' }; });
        label = 'Canais favoritos';
      }
    } else {
      if (!data[kind].loaded) return;
      list = filterItems(data[kind].items, q ? CAT_ALL : CAT_NEW, q, kind);
      if (!q) label = kind === 'movies' ? 'Filmes adicionados recentemente' : 'Séries adicionadas recentemente';
    }
    if (list.length) st.rows.push({ kind: kind, label: label, list: list, shown: Math.min(SR_BATCH, list.length) });
  });
  var box = $('sres');
  var grid = st.scope !== 'all';
  box.scrollTop = 0;
  box.innerHTML = st.rows.map(function (row, n) {
    if (grid) row.shown = Math.min(SR_COLS[row.kind] * 4, row.list.length);
    return '<section class="srow"><h3>' + escapeHtml(row.label) + '<span>' + fmt(row.list.length) + '</span></h3>' +
      '<div class="' + (grid ? 'sgrid" data-cols="' + SR_COLS[row.kind] + '"' : 'strip" data-dir="row"') + ' data-zone="sr-' + row.kind + '" data-left="skeys"' +
      (n > 0 ? ' data-up="sr-' + st.rows[n - 1].kind + '"' : '') +
      (n < st.rows.length - 1 ? ' data-down="sr-' + st.rows[n + 1].kind + '"' : '') + '>' +
      row.list.slice(0, row.shown).map(searchCardHtml(row.kind)).join('') + '</div></section>';
  }).join('');
  var strips = box.querySelectorAll('.strip, .sgrid');
  for (var i = 0; i < strips.length; i++) loadCovers(strips[i], 0, grid ? SR_COLS[st.rows[i].kind] * 3 : STRIP_AHEAD);
  var first = st.rows.length ? 'sr-' + st.rows[0].kind : '';
  $('skeys').setAttribute('data-right', first); $('sact').setAttribute('data-right', first);
  var total = st.rows.reduce(function (sum, r) { return sum + r.list.length; }, 0);
  $('vsearch-query').textContent = st.query;
  $('vsearch-query').classList.toggle('empty', !st.query);
  $('vsearch-info').textContent = !q ? { all: 'Digite para buscar em canais, filmes e séries', live: 'Digite o nome do canal ou do programa', movies: 'Digite o nome do filme', series: 'Digite o nome da série' }[st.scope]
    : (total ? fmt(total) + (total === 1 ? ' resultado' : ' resultados') : 'Nada encontrado para "' + st.query.trim() + '"');
}
function searchRowOf(strip) {
  var kind = zoneName(strip).slice(3);
  var rows = ui.search ? ui.search.rows : [];
  for (var i = 0; i < rows.length; i++) if (rows[i].kind === kind) return rows[i];
  return null;
}
function onSearchRowFocus(strip, el) {
  var row = searchRowOf(strip);
  if (!row) return;
  var index = Array.prototype.indexOf.call(strip.children, el);
  var cap = Math.min(row.list.length, SR_MAX);
  var cols = strip.classList.contains('sgrid') ? +strip.getAttribute('data-cols') : 0;
  if (row.shown < cap && index >= row.shown - (cols ? cols * 2 : 5)) {
    var next = Math.min(row.shown + (cols ? cols * 4 : SR_BATCH), cap);
    strip.insertAdjacentHTML('beforeend', row.list.slice(row.shown, next).map(searchCardHtml(row.kind)).join(''));
    row.shown = next;
  }
  if (cols) { loadCovers(strip, index - cols * 3, index + cols * 4); return; }
  loadStripCovers(strip, index);
  var section = strip.parentNode;
  $('sres').scrollTop = section.offsetTop - $('sres').offsetTop;
}
function searchItemOf(el) {
  var kind = el.getAttribute('data-kind'), key = el.getAttribute('data-key');
  return kind === 'live' ? liveByKey(key) : getIndex(data[kind].items).byKey[key] || null;
}

/* ---------- text field using the TV keyboard (source setup only) ---------- */

function isTyping() {
  var el = document.activeElement;
  return !!(el && /INPUT|TEXTAREA/.test(el.tagName) && !el.readOnly);
}
function startTyping(input) {

  input.blur();
  setTimeout(function () { input.readOnly = false; input.focus(); }, 30);
}
function stopTyping(input, goToResults) {
  input.readOnly = true;
  if (goToResults) {
    var name = input.id === 'live-search' ? 'live-chans' : '@main';
    setTimeout(function () { if (!focusZone(name)) input.focus(); }, 60);
  }
}
function applySearch(input) {
  if (input.id === 'live-search') { ui.live.query = input.value; renderLiveList(false); }
  else { ui.vodState[ui.vod.kind].query = input.value; renderVod(false); }
}

/* ---------- source setup ---------- */

var splashAt = Date.now(), splashGone = false;
// Splash screen: at least 1 s (no flicker), at most 3 s, while the catalogue loads behind it.
function hideSplash(now) {
  if (splashGone) return;
  var el = $('splash');
  if (!el) { splashGone = true; return; }
  var wait = now ? 0 : Math.max(0, 1000 - (Date.now() - splashAt));
  splashGone = true;
  setTimeout(function () {
    el.classList.add('out');
    setTimeout(function () { el.classList.add('hidden'); }, 280);
  }, wait);
}

function showSetup() {
  hideSplash();
  $('setup').classList.remove('hidden');
  $('setup-error').classList.add('hidden');
  $('playlist-url').value = localStorage.getItem(LS_URL) || '';
  setTimeout(function () { $('btn-load').focus(); }, 50);
}
function hideSetup() {
  if ($('setup').classList.contains('hidden')) return;
  $('setup').classList.add('hidden');
  focusDefault();
}
function showSetupError(message) {
  if ($('setup').classList.contains('hidden')) showSetup();
  $('setup-error').textContent = message;
  $('setup-error').classList.remove('hidden');
}
function hasContent() { return data.live.items.length || data.movies.items.length || data.series.items.length; }

function reloadPlaylist() {
  var url = localStorage.getItem(LS_URL) || configuredUrl();
  var text = localStorage.getItem(LS_TEXT);
  if (url) cacheClear().then(function () { openSource(url, true); });
  else if (text) {
    try { loadM3uText(text, 'lista salva nesta TV'); } catch (e) { showSetupError(e.message); }
  } else showSetup();
}
function configuredUrl() { return ((window.MUGAR_CONFIG && window.MUGAR_CONFIG.playlistUrl) || '').trim(); }

/* ---------- remote control ---------- */

var KEY = {
  LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13,
  BACK: 10009, ESC: 27,
  CH_UP: 427, CH_DOWN: 428,
  PLAY: 415, PAUSE: 19, PLAY_PAUSE: 10252, STOP: 413, FF: 417, RW: 412,
  IME_DONE: 65376, IME_CANCEL: 65385
};
var DIRS = {}; DIRS[KEY.LEFT] = 'left'; DIRS[KEY.RIGHT] = 'right'; DIRS[KEY.UP] = 'up'; DIRS[KEY.DOWN] = 'down';

var ok = { down: false, long: false, timer: null, target: null };

// OK is handled on keyup so that a long press (650 ms) can mean "favourite" instead.
function onKeyDown(event) {
  var code = event.keyCode;
  ui.lastKey = Date.now();
  if (ui.saver) {
    event.preventDefault(); hideSaver(); ok.down = false; ok.long = true; ui.lastKey = Date.now();
    return;
  }
  if (ui.reminder && (code === KEY.UP || code === KEY.DOWN) && ui.reminder.length > 1) {
    event.preventDefault();
    moveReminder(code === KEY.UP ? -1 : 1);
    return;
  }
  if (ui.reminder && (code === KEY.ENTER || code === KEY.BACK || code === KEY.ESC)) {
    event.preventDefault();
    ok.down = false; ok.long = true;
    if (code === KEY.ENTER) acceptReminder(); else dismissReminder();
    return;
  }
  var setupOpen = !$('setup').classList.contains('hidden');

  if (isTyping()) {
    var input = document.activeElement;
    var inSetup = setupOpen;
    if (code === KEY.IME_DONE || code === KEY.ENTER) {
      if (input.tagName === 'TEXTAREA' && code === KEY.ENTER) return;
      event.preventDefault();
      if (inSetup) { input.blur(); $('btn-load').focus(); }
      else { applySearch(input); stopTyping(input, true); }
    } else if (code === KEY.IME_CANCEL || code === KEY.BACK || code === KEY.ESC) {
      event.preventDefault();
      if (inSetup) { input.blur(); $('btn-load').focus(); }
      else stopTyping(input, false);
    } else if (inSetup && (code === KEY.UP || code === KEY.DOWN)) {
      event.preventDefault();
      moveSpatial($('setup'), DIRS[code]);
    } else if (!inSetup && code === KEY.DOWN) {
      event.preventDefault();
      applySearch(input); stopTyping(input, true);
    }
    return;
  }

  if (code === KEY.ENTER) {
    event.preventDefault();
    if (ok.down || event.repeat) return;
    if (player.full && player.failed) {
      ok.down = true; ok.long = true;
      playItem(player.item, { full: true, list: player.list });
      return;
    }
    if (player.full && ui.overlay !== 'menu') { ok.down = true; ok.long = true; showOverlay('menu'); return; }
    ok.down = true; ok.long = false; ok.target = document.activeElement;
    ok.timer = setTimeout(function () { ok.long = true; longPress(ok.target); }, 650);
    return;
  }

  if (!$('diag').classList.contains('hidden')) {
    event.preventDefault();
    if (code === KEY.UP) $('diag-body').scrollTop -= 240;
    else if (code === KEY.DOWN) $('diag-body').scrollTop += 240;
    else if (code === KEY.BACK || code === KEY.ESC) closeDiag();
    return;
  }
  if (!$('pin').classList.contains('hidden')) {
    if (DIRS[code]) { event.preventDefault(); move(DIRS[code]); }
    else if (code === KEY.BACK || code === KEY.ESC) { event.preventDefault(); closePin(); }
    else if ((code >= 48 && code <= 57) || (code >= 96 && code <= 105)) { event.preventDefault(); pinDigit(String(code % 48)); }
    return;
  }

  if (setupOpen) {
    if (DIRS[code]) { event.preventDefault(); moveSpatial($('setup'), DIRS[code]); }
    else if (code === KEY.BACK || code === KEY.ESC) {
      event.preventDefault();
      if (hasContent()) hideSetup(); else exitApp();
    }
    return;
  }

  if (player.full) { onFullscreenKey(event, code); return; }

  if (ui.search && !ui.detail) {
    var typed = (code >= 48 && code <= 57) ? String(code - 48) : ((code >= 96 && code <= 105) ? String(code - 96)
      : ((code >= 65 && code <= 90) ? String.fromCharCode(code + 32) : (code === 32 ? 'space' : (code === 8 ? 'del' : ''))));
    if (typed) { event.preventDefault(); searchKey(typed); return; }
  }

  if (DIRS[code]) { event.preventDefault(); move(DIRS[code]); return; }

  switch (code) {
    case KEY.BACK: case KEY.ESC:
      event.preventDefault(); goBack(); break;
    case KEY.PLAY: case KEY.PAUSE: case KEY.PLAY_PAUSE:
      event.preventDefault(); togglePause(); break;
    case KEY.STOP:
      event.preventDefault(); if (player.item) stopVideo(); break;
    case KEY.CH_UP: case KEY.CH_DOWN:
      event.preventDefault(); move(code === KEY.CH_UP ? 'down' : 'up'); break;
  }
}

function onKeyUp(event) {
  if (event.keyCode !== KEY.ENTER || !ok.down) return;
  event.preventDefault();
  clearTimeout(ok.timer);
  var wasLong = ok.long, target = ok.target;
  ok.down = false; ok.long = false; ok.target = null;
  if (!wasLong && target && target === document.activeElement) activate(target);
}

function onFullscreenKey(event, code) {
  var live = player.item && player.item.kind === 'live';
  if (ui.overlay === 'menu') {
    showOverlayKeepAlive();
    var onBar = document.activeElement === $('pbar');
    if (onBar && !live && (code === KEY.LEFT || code === KEY.RIGHT)) {
      event.preventDefault(); scrub(code === KEY.LEFT ? -1 : 1); return;
    }
    if (DIRS[code]) {
      event.preventDefault();
      if (player.seekPending !== null) commitSeek();
      move(DIRS[code]); return;
    }
    if (code === KEY.BACK || code === KEY.ESC) {
      event.preventDefault();
      if (player.seekPending !== null) cancelSeek();
      else if (ui.panel) { var id = ui.panel; closePanel(); focusMenu(id); }
      else hideOverlay();
      return;
    }
  } else {
    switch (code) {
      case KEY.BACK: case KEY.ESC: case KEY.STOP:
        event.preventDefault(); exitFullscreen(); return;
      case KEY.UP: event.preventDefault(); if (live) zap(-1); else showOverlay('menu'); return;
      case KEY.DOWN: event.preventDefault(); if (live) zap(1); else showOverlay('menu'); return;
      case KEY.LEFT: event.preventDefault(); if (live) lastChannel(); else scrub(-1); return;
      case KEY.RIGHT: event.preventDefault(); if (live) openChannelPanel(); else scrub(1); return;
    }
  }
  switch (code) {
    case KEY.CH_UP: event.preventDefault(); if (live) zap(1); break;
    case KEY.CH_DOWN: event.preventDefault(); if (live) zap(-1); break;
    case KEY.PLAY: case KEY.PAUSE: case KEY.PLAY_PAUSE: event.preventDefault(); togglePause(); break;
    case KEY.FF: event.preventDefault(); scrub(1, 30000); break;
    case KEY.RW: event.preventDefault(); scrub(-1, 30000); break;
    case KEY.STOP: event.preventDefault(); exitFullscreen(); break;
  }
}

/*
 * Left in fullscreen: back to the previous channel, in the quality it was playing
 * (pressing again toggles between the two). Only channels that actually started
 * count, so a channel that never opened is never the target.
 */
function lastChannel() {
  var cur = player.item, good = ui.goodLive;
  var target = good && cur && good.key === cur.key ? ui.prevLive : good;
  var prev = target && liveByKey(target.key);
  if (!prev || prev === cur || prev.adult && !ui.adultUnlocked) { toast('Ainda não há canal anterior.'); return; }
  if (prev.variants) {
    for (var n = 0; n < prev.variants.length; n++) if (prev.variants[n].item.key === target.v) { prev.sel = n; break; }
  }
  playItem(prev, { full: true, list: player.list && player.list.indexOf(prev) !== -1 ? player.list : ui.live.list });
}

// Right in fullscreen: side strip with the channels of the current list, over the video.
function openChannelPanel() {
  var item = player.item, list = player.list || [];
  if (!item || !list.length) return;
  var at = Math.max(0, list.indexOf(item));
  var from = Math.max(0, Math.min(at - 30, list.length - 80)), to = Math.min(list.length, from + 80);
  showOverlay('menu');
  var now = Date.now();
  openPanel('chans', 'Canais · ' + fmt(list.length), list.slice(from, to).map(function (c) {
    var e = data.epgCache[currentVariant(c).key];
    var prog = e && e.now && e.now.stop > now ? e.now.title : '';
    return '<button class="panel-item chan-pick' + (c === item ? ' active' : '') + '" data-focusable data-chan="' + escapeHtml(c.key) + '">' +
      '<span class="n">' + escapeHtml(c.name) + '</span>' + (prog ? '<span class="p">' + escapeHtml(prog) + '</span>' : '') + '</button>';
  }).join(''));
  var cur = $('panel-body').querySelector('.active');
  if (cur) { cur.focus(); cur.scrollIntoView({ block: 'center' }); }
}
function quickQuality() {
  showOverlay('menu');
  if (player.item && player.item.variants) { openQualityPanel(); }
}

function goBack() {
  if (ui.detail) { closeDetail(); return; }
  if (ui.search) { searchBack(); return; }
  var zone = zoneOf(document.activeElement);
  var name = zone ? zoneName(zone) : '';
  if ((name === 'live-quals' || name === 'live-preview' || name === 'live-next') && focusZone('live-chans')) return;
  if (name === 'live-chans' || name === 'live-search') {
    if (ui.live.query) { ui.live.query = ''; $('live-search').value = ''; renderLiveList(false); focusZone('live-chans'); return; }
    if (name === 'live-chans') { $('live-search').focus(); return; }
    if (focusZone('live-cats')) return;
  }
  if (name === 'vod-grid' || name === 'vod-search' || name === 'vod-filter' || name.indexOf('rail-') === 0) {
    var st = ui.vodState[ui.vod.kind];
    if (st.query) { st.query = ''; $('vod-search').value = ''; renderVod(false); focusVodContent(); return; }
    if (name === 'vod-grid' || name.indexOf('rail-') === 0) { $('vod-search').focus(); return; }
    if (ui.vodFromHome && st.cat !== CAT_HOME) {
      ui.vodFromHome = false;
      st.cat = CAT_HOME; renderCats('vod'); renderVod(false); focusVodContent();
      return;
    }
    if (focusZone('vod-cats')) return;
  }
  if (name !== 'tabs') {
    var tab = document.querySelector('.tab.active');
    if (tab) { tab.focus(); return; }
  }
  var now = Date.now();
  if (now - ui.lastBack < 2500) { exitApp(); return; }
  ui.lastBack = now;
  toast('Pressione Voltar de novo para sair');
}

function exitApp() {
  try {
    stopVideo();
    if (window.tizen && window.tizen.application) window.tizen.application.getCurrentApplication().exit();
  } catch (e) {}
}

function registerRemoteKeys() {
  try {
    if (window.tizen && window.tizen.tvinputdevice) {
      window.tizen.tvinputdevice.registerKeyBatch([
        'MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
        'ChannelUp', 'ChannelDown'
      ]);
    }
  } catch (e) {}
}

/* ---------- UI wiring ---------- */

function bindUi() {

  var guard = function (fn) {
    return function (event) {
      try { fn(event); }
      catch (e) { clearTimeout(ok.timer); ok.down = false; ok.long = false; ok.target = null; ui.lastError = String(e && e.message || e); audit('interno', ui.lastError); }
    };
  };
  document.addEventListener('keydown', guard(onKeyDown));
  document.addEventListener('keyup', guard(onKeyUp));
  window.addEventListener('error', function (e) { ui.lastError = String(e && e.message || 'erro'); audit('interno', ui.lastError); });
  window.addEventListener('unhandledrejection', function (e) { ui.lastError = String(e && e.reason && e.reason.message || e.reason || 'erro'); if (e.preventDefault) e.preventDefault(); });

  window.addEventListener('online', function () {
    if (ui.retryNow && ui.retryKey) setTimeout(function () { if (ui.retryNow) ui.retryNow(); }, 1500);
    if (Date.now() - (ui.lastRefresh || 0) > REFRESH_EVERY) setTimeout(refreshCatalog, 5000);
  });

  setInterval(function () {
    if (document.hidden || player.full || ui.search || ui.detail) return;
    var el = document.activeElement;
    if ((!el || el === document.body) && $('setup').classList.contains('hidden') && $('splash').classList.contains('hidden')) focusDefault();
  }, 4000);
  document.addEventListener('focusin', onFocusIn);

  document.addEventListener('click', function (event) {
    if (event.detail === 0) return;
    var el = event.target;
    while (el && el !== document.body && !(el.hasAttribute && el.hasAttribute('data-focusable'))) el = el.parentNode;
    if (el && el !== document.body && zoneOf(el)) { el.focus(); activate(el, true); }
  });

  ['live-search', 'vod-search'].forEach(function (id) {
    var input = $(id);
    input.readOnly = true;
    input.addEventListener('input', function () {
      clearTimeout(timers.search);
      timers.search = setTimeout(function () { applySearch(input); }, 260);
    });
    input.addEventListener('blur', function () { input.readOnly = true; });
  });

  $('set-sort').addEventListener('click', function () {
    settings.sort = settings.sort === 'az' ? 'list' : 'az';
    saveSettings(); renderSettings();
  });
  applyUiScale();
  saveReminders();
  $('set-remind').addEventListener('click', function () {
    if (!reminders.length) { toast('Nenhum lembrete. Crie um com OK num programa de "A seguir".'); return; }
    var n = reminders.length; reminders = []; saveReminders(); renderSettings();
    toast(fmt(n) + (n === 1 ? ' lembrete apagado.' : ' lembretes apagados.'));
  });
  setTimeout(function () { hideSplash(true); }, Math.max(0, 3000 - 280 - (Date.now() - splashAt)));
  $('set-scale').addEventListener('click', function () {
    settings.uiScale = ((settings.uiScale | 0) + 1) % UI_SCALES.length;
    saveSettings(); applyUiScale(); renderSettings();
    $('set-scale').scrollIntoView({ block: 'nearest' });
  });
  $('set-aspect').addEventListener('click', function () {
    settings.aspect = (settings.aspect + 1) % ASPECTS.length;
    saveSettings(); renderSettings();
  });
  $('set-ext').addEventListener('click', function () {
    settings.liveExt = settings.liveExt === '' ? 'm3u8' : (settings.liveExt === 'm3u8' ? 'ts' : '');
    saveSettings(); renderSettings();
  });
  $('set-autoprev').addEventListener('click', function () {
    settings.autoPreview = !settings.autoPreview;
    saveSettings(); renderSettings();
  });
  $('set-group').addEventListener('click', function () {
    settings.group = !settings.group;
    saveSettings(); stopVideo(); ui.focusedLive = null; rebuildLive(); renderSettings(); renderAccount();
  });
  $('set-pin').addEventListener('click', function () {
    if (ui.adultUnlocked) { lockAdult(); toast('Bloqueado de novo'); renderSettings(); }
    else openPin('unlock');
  });
  $('set-pin-change').addEventListener('click', function () { openPin('change'); });
  $('set-audit').addEventListener('click', openAudit);
  $('set-diag').addEventListener('click', openDiag);
  $('btn-reload').addEventListener('click', reloadPlaylist);
  $('btn-setup').addEventListener('click', showSetup);

  $('detail-play').addEventListener('click', function () { playFromDetail(false); });
  $('detail-restart').addEventListener('click', function () { playFromDetail(true); });
  $('detail-fav').addEventListener('click', function () { if (ui.detail) toggleFav(ui.detail.item); });
  $('detail-trailer').addEventListener('click', openTrailer);
  $('set-trailer').addEventListener('click', function () {
    settings.trailerMode = (settings.trailerMode + 1) % 3;
    saveSettings(); renderSettings();
  });

  $('btn-cancel-setup').addEventListener('click', function () {
    if (hasContent()) hideSetup();
    else toast('Carregue uma lista ou teste a demonstração para começar.');
  });
  $('btn-load').addEventListener('click', function () {
    var url = $('playlist-url').value.trim();
    var text = $('playlist-text').value.trim();
    $('setup-error').classList.add('hidden');
    if (text) {
      try {
        loadM3uText(text, 'lista colada manualmente');
        try {
          if (text.length < 1500000) localStorage.setItem(LS_TEXT, text);
          localStorage.removeItem(LS_URL);
        } catch (e) {}
        hideSetup();
      } catch (err) { showSetupError(err.message); }
    } else if (url) openSource(url);
    else showSetupError('Cole a URL da lista ou o conteúdo dela para continuar.');
  });
  $('btn-demo').addEventListener('click', function () {
    loadM3uText(DEMO_PLAYLIST, 'demonstração');
    hideSetup();
  });

  var suspended = null;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (player.item) {
        suspended = { item: player.item, full: player.full, list: player.list, pos: player.pos };
        stopVideo(true);
      }
    } else {
      if (suspended) {
        var s = suspended; suspended = null;
        playItem(s.item, { full: s.full, list: s.list, startMs: s.item.kind === 'live' ? 0 : s.pos });
      }

      if (Date.now() - (ui.lastRefresh || 0) > REFRESH_EVERY) setTimeout(refreshCatalog, 3000);
    }
  });
  setInterval(function () { if (!document.hidden && Date.now() - (ui.lastRefresh || 0) >= REFRESH_EVERY - 5000) refreshCatalog(); }, 60000);
}

var SAVER_AFTER = 10 * 60 * 1000;
// Screen saver: shown after 10 idle minutes on a menu with no video; any key only wakes the screen.
function showSaver(date, time, day) {
  var el = $('saver');
  ui.saver = true;
  $('saver-time').textContent = time; $('saver-date').textContent = day;

  var seed = Math.floor(date.getTime() / 20000);
  $('saver-box').style.transform = 'translate(' + ((seed * 37) % 1100) + 'px, ' + ((seed * 53) % 620) + 'px)';
  el.classList.remove('hidden');
}
function hideSaver() { ui.saver = false; $('saver').classList.add('hidden'); }
function tick() {
  var date = new Date();
  var now = formatClock(date);

  var day = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][date.getDay()] + ', ' + date.getDate() + ' ' +
    ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][date.getMonth()];
  if ($('clock-date').textContent !== day) $('clock-date').textContent = day;
  if ($('clock-time').textContent !== now) $('clock-time').textContent = now;
  if (ui.overlay !== 'none') $('player-clock').textContent = now;
  checkReminders(date.getTime());

  if (!player.item && !ui.reminder && $('setup').classList.contains('hidden') && date.getTime() - (ui.lastKey || splashAt) > SAVER_AFTER) showSaver(date, now, day);
  if (ui.tab === 'live' && ui.focusedLive && !player.full) {
    var epgKey = currentVariant(ui.focusedLive).key;
    var cached = data.epgCache[epgKey];
    if (cached && cached.now) {
      if (cached.now.stop.getTime() <= Date.now()) { delete data.epgCache[epgKey]; showLiveInfo(ui.focusedLive); }
      else $('info-now-bar').style.width = progressOf(cached.now) + '%';
    }
  }
}

/* ---------- startup ---------- */

function init() {
  registerRemoteKeys();
  bindUi();
  $('version').textContent = 'Mugar IPTV v' + VERSION;
  renderHints();
  showPreviewCover(null);
  tick();
  setInterval(tick, 20000);

  var params = new URLSearchParams(window.location.search);
  if (params.get('demo') === '1') { loadM3uText(DEMO_PLAYLIST, 'demonstração'); return; }
  if (params.get('url')) { openSource(params.get('url')); return; }

  var savedUrl = localStorage.getItem(LS_URL);
  var savedText = localStorage.getItem(LS_TEXT);
  if (savedUrl) openSource(savedUrl);
  else if (configuredUrl()) openSource(configuredUrl());
  else if (savedText) {
    try { loadM3uText(savedText, 'lista salva nesta TV'); } catch (e) { showSetup(); }
  } else showSetup();
}

document.addEventListener('DOMContentLoaded', init);
