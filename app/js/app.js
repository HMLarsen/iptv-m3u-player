'use strict';
/*
 * Mugar IPTV: IPTV player for Samsung Smart TVs (Tizen).
 *
 * Plain script, no build step, no runtime dependencies. Syntax up to ES2019
 * (the oldest TV it runs on has Chromium 69, Tizen 5.5: see compat.js).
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

const VERSION = '3.19.3';
// Timings below are `let`, not `const`, only so the UI tests can shorten them.
const ZAP_DELAY = 350;   // wait after the last channel change before opening the stream
let REFRESH_EVERY = 60 * 60 * 1000;   // while the app stays open, re-fetch the catalogue this often
let REFRESH_AGAIN = 5 * 60 * 1000;   // it did not come (the TV woke before its network, the provider was down): again after this long, then twice this...
let RETRY_SLOW = 30000;   // retry interval after 3 failed rounds
let RETRY_DELAY = 10000;   // dropped channel: wait this long, then retry from the best quality down
let STALL_TIMEOUT = 20000;   // a live channel stuck buffering this long counts as dropped
let OPEN_TIMEOUT = 10000;   // a live channel must start within this time or it counts as failed
const ADULT_PIN = '1235';   // initial code; can be changed in settings (stored on the TV only)
const LS_PIN = 'mugarIptv.pin';
function adultPin() { let p = null; try { p = localStorage.getItem(LS_PIN); } catch (e) {} return /^\d{4}$/.test(p || '') ? p : ADULT_PIN; }
const P = window.M3UParser;

const LS_URL = 'mugarIptv.playlistUrl';
const LS_TEXT = 'mugarIptv.playlistText';
const LS_FAVORITES = 'mugarIptv.favorites';   // legacy (v0.2): list of URLs
const LS_SETTINGS = 'mugarIptv.settings';
const LS_LISTS = 'mugarIptv.lists';   // list identity -> last time it was the list in use (s)

/*
 * Everything the user builds on top of a list belongs to that list alone: favourites, stopping points, watched
 * marks, recent channels, reminders, chosen qualities, last channel, last visit. Another provider numbers its
 * channels and titles differently, so sharing them would point at the wrong things.
 * A list's identity is its server plus the account name (never the password, so a changed password keeps the
 * data), hashed so that no login sits in a storage key. It is fixed when the app starts: the keys below carry
 * it, and opening another list restarts the app (listSettled) so that all of this is read again for that list.
 */
function hash12(text) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')).slice(0, 12);
}
function listIdOf(url) {
  let text;
  try {
    const u = new URL(String(url || '').trim());
    text = u.host.toLowerCase() + '|' + (u.searchParams.get('username') || u.username || u.pathname);   // the account in the query, the account of an xc address, or the file's path
  } catch (e) { return 'none'; }
  return hash12(text);
}
// The list this start of the app is for, in the same order init() picks what to open.
const LIST_ID = (() => {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('demo') === '1') return 'demo';
    const url = params.get('url') || localStorage.getItem(LS_URL);
    if (url) return listIdOf(url);
    return localStorage.getItem(LS_TEXT) ? 'text' : 'none';
  } catch (e) { return 'none'; }
})();
const LIST_KEYS = ['mugarIptv.favs', 'mugarIptv.resume', 'mugarIptv.quality', 'mugarIptv.seen', 'mugarIptv.reminders',
  'mugarIptv.last', 'mugarIptv.recent', 'mugarIptv.watched', 'mugarIptv.visit', 'mugarIptv.credits', 'mugarIptv.searches', 'mugarIptv.later', 'mugarIptv.version'];
const LISTS_KEPT = 4;   // lists whose data stays on the TV; the one unused for longest goes first (storage is about 5 MB)
function listKey(base, id) { return base + '@' + (id || LIST_ID); }
// Runs before anything is read. Data from before lists were kept apart belongs to the list in use; then the
// lists unused for longest are dropped.
let firstList = true;   // no list has ever been used on this TV (a new list on a used TV is not a fresh install)
// Until 3.16.2 a channel, film or episode of an M3U list was known by its address, which can hold the login: what was
// saved then (favourites, stopping points...) changes to the key in use now, a hash of that address.
function urlId(url) { return 'u' + hash12(String(url)); }
function plainKeys(text) { return text.includes('://') ? text.replace(/"(e|m:)?((?:https?|rtmps?|rtsp|udp|rtp|mms):\/\/(?:[^"\\]|\\.)*)"/g, (all, kind, url) => '"' + (kind || '') + urlId(url) + '"') : text; }
(function prepareListData() {
  try { firstList = !localStorage.getItem(LS_LISTS); } catch (e) { /* treated as first */ }
  if (LIST_ID === 'none') return;
  try {
    LIST_KEYS.forEach(base => {
      const old = localStorage.getItem(base);
      if (old === null) return;
      if (localStorage.getItem(listKey(base)) === null) localStorage.setItem(listKey(base), old);
      localStorage.removeItem(base);
    });
    LIST_KEYS.forEach(base => { const raw = localStorage.getItem(listKey(base)), text = raw && plainKeys(raw); if (raw && text !== raw) localStorage.setItem(listKey(base), text); });
    let lists = {};
    try { lists = JSON.parse(localStorage.getItem(LS_LISTS)) || {}; } catch (e) { lists = {}; }
    if (typeof lists !== 'object' || Array.isArray(lists)) lists = {};
    lists[LIST_ID] = Math.floor(Date.now() / 1000);
    Object.keys(lists).sort((a, b) => lists[b] - lists[a]).slice(LISTS_KEPT).forEach(id => {
      delete lists[id];
      LIST_KEYS.forEach(base => localStorage.removeItem(listKey(base, id)));
    });
    localStorage.setItem(LS_LISTS, JSON.stringify(lists));
  } catch (e) { /* storage unavailable: the app still runs, with nothing kept */ }
})();
// Called when a list has opened and been remembered. Another list than the one this start is for: start again.
function listSettled(id) {
  if (id === LIST_ID) return false;
  try { stopVideo(); } catch (e) { /* nothing playing */ }
  window.location.reload();
  return true;
}
const LS_FAVS = listKey('mugarIptv.favs');
const LS_LATER = listKey('mugarIptv.later');   // "Assistir depois": { movie, series }, key -> when it was added (s)
const LS_RESUME = listKey('mugarIptv.resume');
const LS_QUALITY = listKey('mugarIptv.quality');
const LS_VERSION = listKey('mugarIptv.version');   // the version chosen of a film or series: { key: key of the entry }

let RETRY_GIVE_UP = 5 * 60 * 1000;   // stop auto-retrying a dropped channel after this long

const CAT_ALL = 'Todos';
const CAT_FAV = '★ Favoritos';
/*
 * Line icons drawn in the text colour. Emoji are not used: the TV draws them
 * as coloured blocks. Category constants keep their old first character because
 * they are stored as identifiers; catHtml/catText replace it when displaying.
 */
const ICONS = {
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2.2h-15z"/><path d="M10 20.6a2.1 2.1 0 0 0 4 0"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/>',
  home: '<path d="M4 11.5 12 4l8 7.5"/><path d="M6.5 10v9.5h11V10"/>',
  recent: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  eyeoff: '<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/><path d="M4.5 4.5l15 15"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  play: '<path class="fill" d="M8 5.5v13l11-6.5z"/>',
  signal: '<path d="M12 20.5V11"/><circle cx="12" cy="9" r="1.7"/><path d="M8.3 12.7a5.3 5.3 0 0 1 0-7.4M15.7 5.3a5.3 5.3 0 0 1 0 7.4M5.5 15.4a9.1 9.1 0 0 1 0-12.8M18.5 2.6a9.1 9.1 0 0 1 0 12.8"/>',
  aspect: '<rect x="3" y="5.5" width="18" height="13" rx="2.2"/><path d="M7 12.5V9.5h3M17 11.5v3h-3"/>',
  pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
  next: '<path class="fill" d="M6 5.5v13l9.5-6.5z"/><path d="M18.5 5.5v13"/>',
  restart: '<path d="M5 12a7 7 0 1 0 2.2-5.1"/><path d="M5 4.5V8h3.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  later: '<path d="M7 4.5h10V20l-5-4-5 4z"/>',
  guide: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M3.5 9.7h17M3.5 14.3h17M9 9.7V19M14.5 9.7v4.6"/>',
  fresh: '<rect x="3.5" y="8.5" width="17" height="11" rx="2"/><path d="M12 11.2v5.6M9.2 14h5.6M7 5.5h10"/>',
  laterOn: '<path class="fill" d="M7 4.5h10V20l-5-4-5 4z"/>',
  space: '<path d="M4 10v5.5h16V10"/>',
  del: '<path d="M9 5.5h11.5v13H9L3.5 12z"/><path d="m12.2 9.5 5 5M17.2 9.5l-5 5"/>',
  trash: '<path d="M5 7h14M9.5 7V4.5h5V7M7 7l.9 12.5h8.2L17 7M10.6 10.8v5.4M13.4 10.8v5.4"/>',
  live: '<rect x="3.5" y="7" width="17" height="11.5" rx="2"/><path d="M8.5 3.5 12 7l3.5-3.5"/>',
  movies: '<rect x="4" y="4.5" width="16" height="15" rx="2"/><path d="M8.3 4.5v15M15.7 4.5v15M4 9.5h4.3M4 14.5h4.3M15.7 9.5H20M15.7 14.5H20"/>',
  series: '<rect x="3.5" y="9" width="17" height="10.5" rx="2"/><path d="M5.5 6.2h13M8 3.5h8"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'
};
function ic(name, lead) {
  return '<svg class="ico' + (lead ? ' lead' : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + ICONS[name] + '</svg>';
}
const CAT_CONT = '▶ Continuar assistindo';
const CAT_LATER = '🔖 Assistir depois';
const CAT_EPS = '🆕 Episódios novos';   // of the user's own series
const CAT_GUIDE = '🗓 Guia dos favoritos';   // not a list of channels: opens the guide (openGuide)
const CAT_NEW = '🆕 Novidades';   // the one name of what the provider added last, everywhere
const CAT_ADULT = '🔒 Adultos';
const CAT_HOME = '🏠 Início';
const CAT_RECENT = '🕘 Recentes';
const CAT_ICONS = {};
CAT_ICONS[CAT_CONT] = 'play';CAT_ICONS[CAT_LATER] = 'later';CAT_ICONS[CAT_NEW] = 'recent';CAT_ICONS[CAT_EPS] = 'fresh';CAT_ICONS[CAT_GUIDE] = 'guide';CAT_ICONS[CAT_ADULT] = 'lock';CAT_ICONS[CAT_HOME] = 'home';CAT_ICONS[CAT_RECENT] = 'clock';
// The provider starts every category with its section ("Canais |", "Filmes |", "Séries |"); on screen that prefix says nothing.
function catPlain(name) { return String(name || '').replace(/^\s*(?:canais|filmes|s[eé]ries)\s*[|:–-]\s*/i, ''); }
/*
 * Genres of a title, in Portuguese when the list allows it (nothing is translated): a provider that sends them in
 * English has the title in a category named after its genre ("Séries | Ação"). Those names stand in for the English
 * ones; categories that are not a genre (Legendados, Lançamentos, a studio) do not count.
 */
const GENRE_EN = /\b(action|adventure|animation|comedy|documentary|family|fantasy|history|horror|kids|music|mystery|news|sci-?fi|science|soap|sport|sports|talk|thriller|movie|war|western)\b/i;
const GENRE_PT = new Set(('acao animacao animacoes anime animes aventura aventuras biografia comedia comedias crime crimes desenho desenhos ' +
  'documentario documentarios dorama doramas drama dramas familia fantasia faroeste ficcao guerra historia infantil infantis misterio ' +
  'musical musicais nacional nacionais novela novelas policial policiais religioso religiosos romance romances suspense terror').split(' '));
function genreNames(item, info, max) {
  const all = String((info || {}).genre || item.genre || '').split(/[,/|]/).map(g => g.trim()).filter(Boolean), pt = all.filter(g => !GENRE_EN.test(g));
  if (pt.length < all.length) Object.keys(item.cats || {}).concat(item.cat || []).forEach(c => {
    const name = catPlain(c).replace(/^(?:filmes|s[eé]ries) /i, '').replace(/^de /i, ''), plain = normalize(name);
    if (plain.split(/[^a-z]+/).some(x => GENRE_PT.has(x)) && !/legendad|dublad|lancament/.test(plain) && !pt.some(g => normalize(g) === plain)) pt.push(name);
  });
  return (pt.length ? pt : all).slice(0, max);
}
function catText(name) { return CAT_ICONS[name] ? name.replace(/^\S+\s+/, '') : catPlain(name); }
function catHtml(name) { return CAT_ICONS[name] ? ic(CAT_ICONS[name], true) + escapeHtml(catText(name)) : escapeHtml(catPlain(name)); }
// In the side column the longest name would be cut: a shorter one there, the full one as heading of the list.
function catMenu(name) { return name === CAT_CONT ? ic('play', true) + 'Continuar' : catHtml(name); }
const LS_SEED = 'mugarIptv.seedFavs';     // once per TV, whatever the list: the starter favourites are found by name
const LS_SEEN = listKey('mugarIptv.seen');
const LS_REMIND = listKey('mugarIptv.reminders');
const LS_LAST = listKey('mugarIptv.last');
const LS_CREDITS = listKey('mugarIptv.credits');   // when the credits start, learned per series and season
const LS_SEARCHES = listKey('mugarIptv.searches');   // last searches: [{ q: text, k: 'live,movies,series' }]
const LS_RECENT = listKey('mugarIptv.recent');     // keys of the last channels watched, newest first
const LS_WATCHED = listKey('mugarIptv.watched');   // films watched: key -> time (s)
const LS_VISIT = listKey('mugarIptv.visit');       // last visit to Films and Series (s)
const SS_RESTORED = 'mugarIptv.restored';
const RECENT_MAX = 12;
let RECENT_AFTER = 20000;     // a channel counts as watched after playing this long
/*
 * How many titles the app remembers before the oldest go (worst case about 0.9 MB of the ~5 MB the TV gives).
 * EP_PARTS (stopping points per series) stays small on purpose: the progress file is written whole every 5 s
 * while something plays, so its size is what must not grow.
 */
const KEEP = { resume: 800, seen: 600, films: 2800, later: 2000 };   // titles with a stopping point (films and series each), series with watched episodes, watched films, "Assistir depois" (each)
const NEW_KEEP = 12 * 3600;   // "new" marks survive this long after a visit in the same session (s)
let STEADY = 60000;            // playing this long, a channel that had fallen counts as back: the retries start over
let FALLS_MAX = 8, FALLS_IN = 5 * 60 * 1000;   // closed by the provider this often in this time: no longer reopened at once, but as a failure
let VOD_TIMEOUT = 45000;       // a film or an episode must start, or come back from buffering, within this time
let QUICK_END = 8000;          // a live stream that ends sooner than this after starting did not really play
const NEXT_LEAD = 25000;      // the "up next" card appears this long before the end, until the app learns better (see creditsLead)
// Asking for the next episode this near the end means "the credits are running"; any earlier it teaches nothing.
const CREDITS_PART = 0.15, CREDITS_MAX = 6 * 60 * 1000;
const CREDITS_EARLY = 5000;   // the card comes this long before the point learned, ahead of the hand that would ask again
// What a backup carries. Never the list address (it holds the provider login) nor the access code.
const BACKUP_KEYS = [LS_FAVS, LS_RESUME, LS_SEEN, LS_WATCHED, LS_RECENT, LS_SETTINGS,
  LS_REMIND, LS_QUALITY, LS_VERSION, LS_LAST, LS_VISIT, LS_CREDITS, LS_SEARCHES, LS_LATER, LS_SEED];   // what marks the backup as stale when written
const BACKUP_GLOBAL = [LS_SETTINGS, LS_SEED];   // one per TV; the rest (LIST_KEYS) is kept once per list
const BACKUP_FILE = 'mugar-iptv-backup.json';
// Two copies kept by the app in the TV's own storage, written in turns: a write cut short (the app closed or
// uninstalled meanwhile) can only spoil one of them.
const BACKUP_HOMES = ['documents/' + BACKUP_FILE, 'documents/mugar-iptv-backup-2.json'];
let BACKUP_EVERY = 3 * 60 * 1000;
let RESCUE_EVERY = 20000;
// turn: the copy to write next; full: a copy on the TV has something of the user's; hold: the copies could not be
// read on a fresh install, so nothing may be written over them
const backup = { dirty: false, timer: null, at: 0, confirm: 0, look: null, busy: null, turn: 0, n: 0, full: false, hold: false, failed: false };
const RAIL_BATCH = 14;   // posters per batch in a rail
const RAIL_MAX = 42;   // after this many, the rail ends with "see all"
const NEW_LIMIT = 80;   // size of "recently added"

// Adult content is detected by category and name; it is hidden everywhere except the PIN-protected category.
const ADULT_CAT_RE = /(adult|xxx|(?:^|[^0-9])\+\s?18(?![0-9])|(?:^|[^0-9])18\s?\+|porn|er[oó]tic|\bsexo?\b|sexy|playboy|\bhot\b|brazzers|sextreme)/i;
const ADULT_NAME_RE = /(\bxxx\b|(?:^|[^0-9])\+\s?18(?![0-9])|(?:^|[^0-9])18\s?\+|porn|playboy|sexy\s?hot|brazzers|sextreme|\badult)/i;
function looksAdult(flag, catName, name) {
  return String(flag) === '1' || ADULT_CAT_RE.test(catName || '') || ADULT_NAME_RE.test(name || '');
}

const RELEASE_CAT_RE = /(lan[çc]amento|novidade|rec[eé]m|adicionad|estreia)/i;

const ASPECTS = [
  { label: 'Ajustar (original)', short: 'Ajustar', av: 'PLAYER_DISPLAY_MODE_LETTER_BOX', fit: 'contain' },
  { label: 'Preencher a tela', short: 'Preencher', av: 'PLAYER_DISPLAY_MODE_FULL_SCREEN', fit: 'fill' },
  { label: 'Automático', short: 'Automático', av: 'PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO', fit: 'cover' }
];

const DEMO_PLAYLIST = [
  '#EXTM3U',
  '#EXTINF:-1 tvg-logo="" group-title="Demonstração",Mux — stream de teste',
  'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
  '#EXTINF:-1 group-title="Demonstração",Apple — BipBop (exemplo HLS)',
  'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
  '#EXTINF:-1 group-title="Demonstração",Sintel (filme aberto)',
  'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8'
].join('\n');

/* ---------- state ---------- */

const settings = loadJson(LS_SETTINGS, {}) || {};
if (settings.sort !== 'list') settings.sort = 'az';
if (typeof settings.aspect !== 'number' || !ASPECTS[settings.aspect]) settings.aspect = 0;
if (settings.liveExt !== 'ts' && settings.liveExt !== 'm3u8') settings.liveExt = '';
delete settings.autoPreview;   // an option until 3.16.2
if (typeof settings.remSound !== 'number' || !(settings.remSound >= 0 && settings.remSound < 7)) settings.remSound = 1;   // the reminder's sound (REM_SOUNDS); 0 = none
settings.group = settings.group !== false;
settings.hideEpImages = settings.hideEpImages === true;   // off unless turned on in settings

const qualityPref = loadJson(LS_QUALITY, {}) || {};
const versionPref = loadJson(LS_VERSION, {}) || {};
if (!/^(leg|dub|dual)$/.test(settings.vodAudio || '')) settings.vodAudio = '';
settings.liveAudio = '';
if (!(settings.trailerMode >= 0 && settings.trailerMode <= 2)) settings.trailerMode = 0;

const favs = loadJson(LS_FAVS, null) || { live: {}, movie: {}, series: {} };
['live', 'movie', 'series'].forEach(k => { if (!favs[k]) favs[k] = {}; });
const resume = loadJson(LS_RESUME, null) || { movie: {}, series: {} };
let recent = loadJson(LS_RECENT, []);
if (!Array.isArray(recent)) recent = [];
const later = loadJson(LS_LATER, null) || {};
['movie', 'series'].forEach(k => { if (!later[k] || typeof later[k] !== 'object') later[k] = {}; });
let watched = loadJson(LS_WATCHED, {});
if (!watched || typeof watched !== 'object' || Array.isArray(watched)) watched = {};
let visit = loadJson(LS_VISIT, {});
if (!visit || typeof visit !== 'object') visit = {};
// Titles added after this moment are "new". Fixed when the app starts, so the marks last the whole visit.
const newSince = { movies: +visit.movies || 0, series: +visit.series || 0 };
const visitedAt = {};
if (!resume.movie) resume.movie = {};
if (!resume.series) resume.series = {};

const data = {
  source: null,
  account: null,
  live: { items: [], cats: [], raw: [] },
  movies: { items: [], cats: [], loaded: false, loading: false },
  series: { items: [], cats: [], loaded: false, loading: false },
  epgXml: Object.create(null),
  epgCache: Object.create(null),
  infoCache: {},
  sample: {}
};

const ui = {
  tab: 'live',
  live: { cat: CAT_ALL, query: '', list: [] },
  vod: { kind: 'movies', list: [] },
  vodState: { movies: { cat: CAT_HOME, query: '' }, series: { cat: CAT_HOME, query: '' } },
  rails: [], railsRendered: 0, heroItem: null,
  focusedLive: null,
  detail: null,
  detailTrail: [],   // title pages opened one from another (similar titles): Back walks them in reverse
  adultUnlocked: false,
  pin: '',
  overlay: 'none',
  panel: '',
  lastBack: 0
};

const player = {
  item: null, list: null, full: false, paused: false, started: false,
  usingAv: false, hls: null, dur: 0, pos: 0, retried: false, url: '',
  lastSave: 0, seekPending: null, seekTimer: null, subTimer: null,
  seekStreak: 0, seekDir: 0, seekAt: 0, tracks: null
};

const timers = { hero: null, toast: null, overlay: null, epg: null, tab: null, search: null, seekFlash: null };

const collator = (window.Intl && Intl.Collator)
  ? new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' }) : null;

function $(id) { return document.getElementById(id); }

/* ---------- utilities ---------- */

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) { return fallback; }
}
function saveJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  if (BACKUP_KEYS.includes(key)) backupTouch();
}
function saveSettings() { saveJson(LS_SETTINGS, settings); }

/*
 * The only two places that write markup. Callers build it from literals, numbers
 * and text passed through escapeHtml; provider data is never concatenated raw.
 * tests/ui/hostile.js sends markup through every provider field to check that.
 */
function setHtml(el, html) { el.innerHTML = html; }   // eslint-disable-line no-unsanitized/property
function addHtml(el, where, html) { el.insertAdjacentHTML(where, html); }   // eslint-disable-line no-unsanitized/method
function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[c]);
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
  // eslint-disable-next-line security/detect-unsafe-regex -- runs on a number's own digits
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
function formatClock(date) { return pad2(date.getHours()) + ':' + pad2(date.getMinutes()); }
function formatDuration(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return (h ? h + ':' + pad2(m) : m) + ':' + pad2(s);
}
// First letter or digit of the name, past tags such as "[24H]" (so the placeholder is not a bracket).
function initialOf(name) {
  let text = String(name || '').trim();
  while (text.charAt(0) === '[' && text.indexOf(']') !== -1) text = text.slice(text.indexOf(']') + 1).trim();
  const hit = /[0-9A-Za-zÀ-ÿ]/.exec(text) || /[0-9A-Za-zÀ-ÿ]/.exec(String(name || ''));
  return hit ? hit[0].toUpperCase() : '?';
}

function toast(message, ms) {
  const el = $('toast');
  message = String(message);
  // a notice is a short line, not a sentence: no full stop at the end ("…" stays, for something in progress)
  if (/[^.]\.$/.test(message)) message = message.slice(0, -1);
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(timers.toast);
  timers.toast = setTimeout(() => { el.classList.add('hidden'); refitReminders(); }, ms || 3200);
  refitReminders();   // over video the notice sits under the reminder cards and takes room from them
}
function refitReminders() { if (ui.reminder && ui.reminder.length > 1) fitReminders($('reminder')); }
// `download`: a list on its way. After a few seconds the screen also says how much has arrived, so that a slow connection does
// not look like a stuck one, and the safety net below counts from the last piece.
function setLoading(on, text, download) {
  if (text) $('loading-text').textContent = text;
  $('loading').classList.toggle('hidden', !on);
  ui.download = on && download ? { text, from: Date.now(), at: Date.now(), drawn: 0, size: 0 } : null;
  clearTimeout(timers.loadingGuard);
  if (on) timers.loadingGuard = setTimeout(loadingLate, LOADING_LAST);
}
const LOADING_LAST = 100000;
function loadingLate() {
  const quiet = ui.download ? Date.now() - ui.download.at : LOADING_LAST;
  if (quiet < LOADING_LAST) { timers.loadingGuard = setTimeout(loadingLate, LOADING_LAST - quiet); return; }
  $('loading').classList.add('hidden');
  toast('Isso está demorando demais. Tente de novo em instantes.', 5000);
}
function loadingBytes(n) {
  const d = ui.download;
  if (!d) return;
  d.at = Date.now(); d.size += n;
  if (d.at - d.from < 4000 || d.at - d.drawn < 500) return;
  d.drawn = d.at;
  $('loading-text').textContent = d.text + ' ' + (d.size < 1048576 ? Math.round(d.size / 1024) + ' KB' : (d.size / 1048576).toFixed(1).replace('.', ',') + ' MB');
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
// Removing a favourite always asks first (sure = the answer was yes); adding does not.
function toggleFav(item, sure) {
  if (!item || item.kind === 'episode') return;
  const bucket = favBucket(item);
  if (bucket[item.key] && !sure) { askConfirm('Remover "' + item.name + '" dos favoritos?', 'Sim, remover', () => toggleFav(item, true)); return; }
  if (bucket[item.key]) { delete bucket[item.key]; toast('"' + item.name + '" saiu dos favoritos'); }
  else { bucket[item.key] = 1; toast('★ "' + item.name + '" entrou nos favoritos'); }
  saveJson(LS_FAVS, favs);
  refreshFavMarks(item);
}
/*
 * "Assistir depois": films and series to watch one day, the newest first. A title leaves it by itself when it has been
 * watched (a film; a series when no episode is left), so the list never fills up with what is already done.
 */
const laterBucket = item => item.kind === 'movie' ? later.movie : later.series;
function isLater(item) { return !!item && item.kind !== 'live' && !!laterBucket(item)[item.key]; }
function setLater(item, on) {
  const map = laterBucket(item);
  if (on === !!map[item.key]) return;
  if (on) {
    map[item.key] = Math.floor(Date.now() / 1000);
    const keys = Object.keys(map);
    if (keys.length > KEEP.later) keys.sort((a, b) => map[a] - map[b]).slice(0, keys.length - KEEP.later).forEach(k => { delete map[k]; });
  } else delete map[item.key];
  saveJson(LS_LATER, later);
  refreshFavMarks(item);
}
function toggleLater(item) {
  if (!item || item.kind === 'live' || item.kind === 'episode') return;
  const on = !isLater(item);
  setLater(item, on);
  toast('"' + item.name + '" ' + (on ? 'entrou em Assistir depois' : 'saiu de Assistir depois'));
}
// Holding OK on a film or a series: which of the two lists. The favourites stay on the right, selected, as before.
function askList(item, here) {   // here: the list it is held in (inside "Assistir depois" the answer at hand is to take it out)
  if (!item) return;
  if (item.kind === 'live') { toggleFav(item); return; }
  const cont = here === CAT_CONT;   // inside "Continuar" the answer at hand is to take it out of there
  askConfirm(item.name, '', () => toggleFav(item, true), () => toggleLater(item), cont ? () => dropContinue(item) : null);
  setHtml($('confirm-no'), ic(isLater(item) ? 'laterOn' : 'later', true) + (isLater(item) ? 'Tirar de Assistir depois' : 'Assistir depois'));
  setHtml($('confirm-yes'), '<b>' + (isFav(item) ? '★' : '☆') + '</b>' + (isFav(item) ? 'Tirar dos favoritos' : 'Favoritar'));
  if (cont) setHtml($('confirm-last'), ic('close', true) + 'Tirar de Continuar');
  if (here === CAT_LATER) { ui.confirm.at = 0; drawConfirm(); }
}
/*
 * Yes / no question over any screen, video included. It does not take the focus: while it is open the
 * keys go only to it (Left/Right choose, OK answers, Back means no), and afterwards the focus is where it was.
 * "Não" is on the left; the answer that does what was asked is on the right and selected at first.
 */
function askConfirm(text, yesLabel, onYes, onNo, onLast) {   // onNo: the left button does something too (askList); onLast: a third one, at the right; Back never does
  ui.confirm = { at: onLast ? 2 : 1, onYes, onNo, onLast, armed: !ok.down };   // opened by holding OK: wait for the release before taking an answer
  $('confirm-text').textContent = text;
  $('confirm-yes').textContent = yesLabel; $('confirm-no').textContent = 'Não';
  $('confirm').classList.toggle('two', !!onNo); $('confirm').classList.toggle('three', !!onLast);
  drawConfirm();
  $('confirm').classList.remove('hidden');
}
function drawConfirm() {
  ['confirm-no', 'confirm-yes', 'confirm-last'].forEach((id, i) => { $(id).classList.toggle('sel', ui.confirm.at === i); });
}
function answerConfirm(at) {   // which button; -1: Back
  const c = ui.confirm;
  ui.confirm = null;
  $('confirm').classList.add('hidden');
  if (at === 1) c.onYes(); else if (at === 0 && c.onNo) c.onNo(); else if (at === 2) c.onLast();
}
function refreshFavMarks(item) {
  const fav = isFav(item);
  const nodes = document.querySelectorAll('[data-key="' + cssEscape(item.key) + '"]');
  for (let i = 0; i < nodes.length; i++) {
    let mark = nodes[i].querySelector('.star');
    if (fav && !mark) {
      mark = document.createElement('span');
      mark.className = 'star'; mark.textContent = '★';
      (nodes[i].querySelector('.cover') || nodes[i]).appendChild(mark);
    } else if (!fav && mark) mark.parentNode.removeChild(mark);
    const flag = nodes[i].querySelector('.later'), cover = nodes[i].querySelector('.cover');
    if (cover && isLater(item) && !flag) addHtml(cover, 'beforeend', LATER_TAG); else if (flag && !isLater(item)) flag.remove();
  }
  if (item.kind === 'live') { if (ui.focusedLive === item) $('info-fav').classList.toggle('hidden', !fav); }
  else if (ui.detail && ui.detail.item === item) updateDetailButtons();
  if (player.item === item) updateOverlay();
  listsChanged(item.kind === 'live' ? 'live' : (item.kind === 'movie' ? 'movies' : 'series'));
}
/*
 * Lists built from what the user did: favourites, "Continuar assistindo", the rows of "Início", the "Vistos"
 * filter and the numbers beside the categories. Whatever changes one of them (a favourite, a film watched,
 * the place where a title stopped) calls listsChanged(section). The lists of that section are updated at once
 * when they are on screen (only the items that entered or left: patchList, patchRails, winPatch, patchCats), and otherwise as soon as what covers them closes (title page, search, full-screen
 * video) or the section is opened. The selected title stays selected; one that left the list hands the
 * selection to its neighbour.
 */
const stale = { live: false, movies: false, series: false };
function listsChanged(section) {
  stale[section] = true; refreshLists();
  if (section === 'series') findNewEps(); else if (section === 'live') warmGuide(1500);
}
function refreshLists() {
  const tab = ui.tab;
  if (!stale[tab] || ui.detail || ui.search || player.full || !data[tab] || !(tab === 'live' ? data.live.items.length : data[tab].loaded)) return false;
  stale[tab] = false;
  if (tab === 'live') refreshLive();
  else { ui.vod.kind = tab; refreshVod(document.activeElement); }
  return true;
}
// Channels: only the favourites list is built from them (the "recent" list waits for the next visit, so it
// does not move under the remote while zapping).
function refreshLive() {
  if (ui.guide) { refreshGuide(); return; }
  patchCats('live');
  if (ui.live.cat !== CAT_FAV || ui.live.query.trim()) return;
  const box = $('live-chans'), el = document.activeElement, had = !!el && el.parentNode === box;
  const was = had ? liveByKey(el.getAttribute('data-key')) : ui.focusedLive;
  const at = ui.live.list.indexOf(was), top = box.__win ? box.__win.top : 0;
  updateLiveList();
  const near = ui.live.list.indexOf(was) !== -1 ? was : (at === -1 ? null : (ui.live.list[at] || ui.live.list[at - 1] || null));
  const row = near && ensureLiveRendered(near, Math.min(top, box.__win.top));
  if (row && had) { if (row !== document.activeElement) row.focus(); } else if (row) box.__last = row; else if (had) focusZone('live-cats');
}
// The channel list with what it should hold now: only the rows that differ are touched when that is possible.
function updateLiveList(same) {
  const list = filterItems(data.live.items, ui.live.cat, ui.live.query, 'live');
  if (!winPatch($('live-chans'), list, same)) { renderLiveList(false); return; }
  ui.live.list = list;
  liveCount();
}
// Where a poster of Films / Series is: its row of "Início" (by category) or the category page, the title, and its place in the row.
function vodAnchor(el) {
  const zone = el && document.body.contains(el) ? zoneOf(el) : null, name = zone ? zoneName(zone) : '';
  if (name === 'vod-grid') return { grid: true, key: el.getAttribute('data-key'), at: Array.prototype.indexOf.call(zone.children, el) + (zone.__win ? zone.__win.start : 0), top: zone.__win ? zone.__win.top : 0 };
  const rail = name.indexOf('rail-') === 0 ? ui.rails[+name.slice(5)] : null;
  return rail ? { cat: rail.cat, row: +name.slice(5), key: el.getAttribute('data-key') || '', at: Array.prototype.indexOf.call(zone.children, el) } : null;
}
// The poster for that place after the lists were rebuilt (the same title, or the one now in its place); null if there is none.
function vodRestore(anchor) {
  if (!anchor) return null;
  if (!vodHomeActive()) {
    const list = ui.vod.list;
    let item = anchor.key ? vodByKey(anchor.key) : null;
    if (list.indexOf(item) === -1) item = anchor.grid ? list[Math.min(anchor.at, list.length - 1)] : null;
    return item ? ensureVodRendered(item, anchor.grid ? anchor.top : null) : null;
  }
  if (anchor.grid || !ui.rails.length) return null;
  let row = -1;
  for (let i = 0; i < ui.rails.length; i++) if (ui.rails[i].cat === anchor.cat) { row = i; break; }
  const same = row !== -1;
  if (!same) row = Math.min(anchor.row, ui.rails.length - 1);
  const box = $('rails');
  if (ui.railsRendered < row + box.__rows + 2) appendRails(row + box.__rows + 2 - ui.railsRendered);
  const strip = zoneEl('rail-' + row), rail = ui.rails[row];
  if (!strip) return null;
  let at = same ? rail.list.indexOf(vodByKey(anchor.key)) : 0;
  if (at === -1) at = anchor.at;
  while (rail.shown <= at && railGrow(strip, rail)) { /* until the row holds it */ }
  return strip.children[Math.min(at, strip.children.length - 1)] || null;
}
function refreshVod(el) {
  const anchor = vodAnchor(el), st = ui.vodState[ui.vod.kind], home = vodHomeActive();
  patchCats('vod');
  if (home ? patchRails(!!anchor) : patchVodGrid()) {
    const box = $(home ? 'rails' : 'vod-grid');
    syncResumeBars(box);
    if (anchor) {
      const back = vodRestore(anchor);
      if (!back) focusVodContent();
      else if (back !== document.activeElement) focusEl(back);
      else if (home) { stripSnap(back.parentNode, back); railSnap(box, +zoneName(zoneOf(back)).slice(5)); }
    } else if (!ui.heroItem || !findRow(box, ui.heroItem.key)) setHero(home ? ui.rails[0].list[0] : ui.vod.list[0]);   // the banner's title left the lists
    return;
  }
  renderVod(false);
  // with the selection elsewhere (categories, search field), the category page still remembers its last title
  const back = vodRestore(anchor || (st.last && !vodHomeActive() ? { key: st.last } : null));
  if (anchor) { if (back) focusEl(back); else focusVodContent(); }
  else if (back) { $('vod-grid').__last = back; setHero(vodByKey(st.last)); }
}
function patchVodGrid() {
  const list = vodListNow();
  if (!winPatch($('vod-grid'), list)) return false;
  ui.vod.list = list;
  vodCount();
  return true;
}
/*
 * Brings a list on screen up to date without writing it again: what left is removed, what entered is inserted
 * in its place, what moved is moved, and every other element stays the same one, with its picture and the
 * selection. So nothing blinks. `next` holds what the box must show, `keyOf` what tells the items apart
 * (the `attr` of their elements); other children (a "Ver todos" card at the end) are left alone.
 * True when anything was touched.
 */
function patchList(box, next, html, attr, keyOf) {
  attr = attr || 'data-key'; keyOf = keyOf || (it => it.key);
  const want = new Set(next.map(keyOf)), have = new Map();
  let touched = false;
  for (let el = box.firstElementChild; el;) {
    const after = el.nextElementSibling, key = el.getAttribute(attr);
    if (key !== null) { if (want.has(key) && !have.has(key)) have.set(key, el); else { box.removeChild(el); touched = true; } }
    el = after;
  }
  let at = box.firstElementChild;
  next.forEach(it => {
    const el = have.get(keyOf(it));
    if (el && el === at) { at = at.nextElementSibling; return; }
    if (el) box.insertBefore(el, at); else if (at) addHtml(at, 'beforebegin', html(it)); else addHtml(box, 'beforeend', html(it));
    touched = true;
  });
  return touched;
}
function cssEscape(value) { return String(value).replace(/["\\]/g, '\\$&'); }

function saveLast() {
  const item = (player.item && player.item.kind === 'live') ? player.item : ui.focusedLive;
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
  const s = data.source;
  return s.base + '/player_api.php?username=' + encodeURIComponent(s.username) +
    '&password=' + encodeURIComponent(s.password) +
    (action ? '&action=' + action : '') + (extra || '');
}

const LS_AUDIT = 'mugarIptv.audit';
let auditLog = loadJson(LS_AUDIT, []);
if (!Array.isArray(auditLog)) auditLog = [];
// Error history: a small in-memory ring buffer, persisted lazily. Never log stream URLs or credentials.
// One line of history. `more` carries the parts shown in their own columns (channel, quality, format,
// reason, how long it had played, what the app did next); `m` keeps a plain-text form of the same line.
function audit(kind, text, more) {
  const entry = Object.assign({ t: Date.now(), k: kind, m: String(text || '').slice(0, 160) }, more || {});
  auditLog.push(entry);
  if (auditLog.length > 300) auditLog.splice(0, auditLog.length - 300);
  if (!timers.audit) timers.audit = setTimeout(() => { timers.audit = null; saveJson(LS_AUDIT, auditLog); }, 10000);
  return entry;
}
function auditPlayback(kind, item, detail) {
  const quality = item.variants ? variantLabel(item) : '';
  const ext = player.forceExt || (item.kind === 'live' ? liveExt() : item.ext || '');
  return audit(kind, item.name + (quality ? ' ' + quality : '') + ' · ' + ext + (detail ? ' · ' + detail : ''), {
    ch: String(item.name || '').slice(0, 80), q: quality, x: ext, why: String(detail || '').slice(0, 80),
    ran: player.started && player.startedAt ? Math.round((Date.now() - player.startedAt) / 1000) : 0, full: player.full ? 1 : 0
  });
}
const AUDIT_KINDS = { queda: 'Queda', falha: 'Não abriu', demora: 'Demorou', voltou: 'Voltou', desistiu: 'Desistiu', rede: 'Rede', interno: 'Interno' };
// Entries written before the columns existed only have the text: "name · format · reason".
function auditParts(e) {
  if (e.ch !== undefined) return e;
  const bits = String(e.m || '').split(' · ');
  if (!/^(queda|falha|demora)$/.test(e.k) || bits.length < 2) return { t: e.t, k: e.k, ch: e.m, q: '', x: '', why: '', ran: 0, act: '', plain: true };
  return { t: e.t, k: e.k, ch: bits[0], q: '', x: bits[1], why: bits.slice(2).join(' · '), ran: 0, act: '' };
}
function spanText(secs) {
  if (!secs) return '';
  if (secs < 60) return secs + ' s';
  if (secs < 3600) return Math.floor(secs / 60) + ' min ' + pad2(secs % 60) + ' s';
  return Math.floor(secs / 3600) + ' h ' + pad2(Math.floor(secs % 3600 / 60)) + ' min';
}
// Drops that come at a steady pace usually have one cause outside the TV.
function auditPattern(today) {
  const ended = today.filter(e => e.k === 'queda' && /encerrada/.test(e.why)).slice(0, 6);
  if (ended.length < 3) return '';
  const gaps = [];
  for (let i = 0; i < ended.length - 1; i++) gaps.push((ended[i].t - ended[i + 1].t) / 1000);
  const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  if (avg > 600 || Math.max.apply(null, gaps) - Math.min.apply(null, gaps) > Math.max(10, avg * 0.25)) return '';
  return 'As últimas quedas vieram a cada ' + spanText(Math.round(avg)) + ', sempre com a transmissão encerrada pelo provedor. ' +
    'Isso costuma acontecer quando outra tela usa a mesma assinatura ao mesmo tempo.';
}
function openAudit() {
  const list = auditLog.map(auditParts).reverse();   // newest first
  const dayOf = t => { const d = new Date(t); return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1); };
  const todayKey = dayOf(Date.now()), yesterdayKey = dayOf(Date.now() - 86400000);
  const today = list.filter(e => dayOf(e.t) === todayKey);
  const count = re => today.filter(e => re.test(e.k)).length;
  const perChannel = {};
  today.forEach(e => { if (/^(queda|falha|demora)$/.test(e.k) && e.ch) perChannel[e.ch] = (perChannel[e.ch] || 0) + 1; });
  const worst = Object.keys(perChannel).sort((a, b) => perChannel[b] - perChannel[a])[0];
  const card = (label, value) => '<div><dt>' + label + '</dt><dd>' + escapeHtml(String(value)) + '</dd></div>';
  let html = '<dl class="au-sum">' + card('Quedas hoje', fmt(count(/^queda$/))) + card('Não abriu hoje', fmt(count(/^(falha|demora)$/))) +
    card('Voltou sozinho', fmt(count(/^voltou$/) + today.filter(e => /^Reconectou/.test(e.act || '')).length)) + card('Canal com mais ocorrências', worst ? worst + ' (' + fmt(perChannel[worst]) + ')' : '—') + '</dl>';
  const pattern = auditPattern(today);
  if (pattern) html += '<p class="au-hint">' + escapeHtml(pattern) + '</p>';
  if (!list.length) html += '<p class="au-empty">Nenhuma ocorrência registrada.</p>';
  else {
    html += '<div class="au-row au-head"><span>Hora</span><span>Ocorrência</span><span>Canal ou título</span><span>Qualidade</span><span>Tocou por</span><span>Motivo</span><span>O que o app fez</span></div>';
    let last = '';
    list.forEach(e => {
      const day = dayOf(e.t), d = new Date(e.t);
      if (day !== last) { last = day; html += '<div class="au-day">' + (day === todayKey ? 'Hoje · ' : day === yesterdayKey ? 'Ontem · ' : '') + day + '</div>'; }
      const cell = text => '<span>' + escapeHtml(text || '') + '</span>';
      html += '<div class="au-row' + (e.plain ? ' plain' : '') + '"><span class="au-time">' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) + '</span>' +
        '<span><b class="au-kind k-' + escapeHtml(e.k) + '">' + escapeHtml(AUDIT_KINDS[e.k] || e.k) + '</b></span>' + cell(e.ch) +
        (e.plain ? '' : cell([e.q, e.x].filter(Boolean).join(' · ')) + cell(spanText(e.ran)) + cell(e.why) + cell(e.act)) + '</div>';
    });
  }
  $('diag-title').textContent = 'Histórico de erros';
  $('diag-hint').textContent = '▲ ▼ rolam · Voltar fecha';
  $('diag-body').classList.add('hidden');
  const box = $('audit-body');
  setHtml(box, html);
  box.classList.remove('hidden');
  box.scrollTop = 0;
  $('diag').classList.remove('hidden');
}

/*
 * Every request of the app goes through here, and none can wait for ever. `ms` is how long the answer may take to begin;
 * once it has begun, something new must arrive every BODY_WAIT. A connection can stop half way and never close: until 3.19.1
 * only the beginning had a limit, and such an answer left the app on its loading screen for good, or a section empty for the
 * whole session. The silence is counted in steps, not by the clock: the TV freezes an app that is not on screen, and the
 * time it was frozen is no silence of the server.
 * Resolves with the whole answer already in memory: { ok, status, buffer, text(), json() }. `head`: that many bytes are
 * enough, the rest is not downloaded.
 */
let BODY_WAIT = 45000;
const BODY_LAST = 15 * 60 * 1000, BODY_MAX = 160 * 1024 * 1024;   // an answer that never ends (the address of a channel) is no list
function fetchT(url, ms, options, head) {
  const ctl = new AbortController(), step = Math.min(500, ms / 4), what = /action=(\w+)/.test(url) ? ' (' + RegExp.$1 + ')' : '';
  let quiet = 0, total = 0, limit = ms, size = 0, begun = false, timer = 0;
  const silent = new Promise((resolve, reject) => {
    timer = setInterval(() => {
      quiet += step; total += step;
      if (quiet < limit && total < BODY_LAST) return;
      clearInterval(timer);
      audit('rede', (begun ? 'parou no meio da resposta' : 'sem resposta em ' + Math.round(ms / 1000) + ' s') + what);
      reject(new Error(begun ? 'a resposta do servidor parou no meio' : 'o servidor demorou demais para responder'));
      ctl.abort();
    }, step);
  });
  const work = (async () => {
    let res;
    try { res = await fetch(url, Object.assign({}, options, { signal: ctl.signal })); }
    catch (e) { throw new Error(navigator.onLine === false ? 'a TV está sem internet' : 'sem conexão com o servidor', { cause: e }); }
    const parts = [], reader = res.body && res.body.getReader ? res.body.getReader() : null;
    try {
      if (!reader) { quiet = 0; parts.push(new Uint8Array(await res.arrayBuffer())); size = parts[0].length; }   // nothing to read in pieces: one limit for the whole of it
      while (reader) {
        const part = await reader.read();
        if (part.done) break;
        begun = true; quiet = 0; limit = Math.min(ms, BODY_WAIT);
        parts.push(part.value); size += part.value.length;
        loadingBytes(part.value.length);
        if (size > BODY_MAX) throw new Error('too big');
        if (head && size >= head) { ctl.abort(); break; }
      }
    } catch (e) { ctl.abort(); throw new Error(size > BODY_MAX ? 'a resposta do servidor é grande demais' : 'a conexão com o servidor caiu no meio', { cause: e }); }
    const bytes = new Uint8Array(size);
    for (let i = 0, at = 0; i < parts.length; at += parts[i].length, i++) bytes.set(parts[i], at);
    const text = () => new TextDecoder('utf-8').decode(bytes);
    return { ok: res.ok, status: res.status, buffer: bytes.buffer, text, json: () => JSON.parse(text()) };
  })();
  const stop = () => { clearInterval(timer); };
  work.then(stop, stop);
  return Promise.race([work, silent]);
}
const BIG_ACTIONS = { get_live_streams: 1, get_vod_streams: 1, get_series: 1 };
async function apiBytes(action, extra) {
  const res = await fetchT(apiUrl(action, extra), BIG_ACTIONS[action] ? 90000 : 20000);
  if (!res.ok) throw Object.assign(new Error('o servidor respondeu ' + res.status), { noApi: res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429 });
  return res.buffer;
}
function parseApi(buffer) {
  try { return JSON.parse(new TextDecoder('utf-8').decode(buffer)); }
  catch (e) { throw Object.assign(new Error('resposta inesperada do servidor', { cause: e }), { noApi: true }); }
}
async function apiGet(action, extra) { return parseApi(await apiBytes(action, extra)); }
// The entries of a list as the provider sent it: an array, or an object numbered like one. Empty ones are left out,
// so that a single bad entry never costs the whole list.
function entriesOf(value) {
  return (Array.isArray(value) ? value : (value && typeof value === 'object' ? Object.values(value) : [])).filter(e => e && typeof e === 'object');
}
// An index whose keys come from the provider: a plain {} already has a "constructor" and a "__proto__".
const bare = () => Object.create(null);
const NO_CAT = 'Sem categoria';
function catMap(list) {
  const map = bare();
  entriesOf(list).forEach(c => { map[String(c.category_id)] = c.category_name || NO_CAT; });
  return map;
}
// A provider in trouble now and then answers with nothing, or with no categories. Such an answer never takes the place of a
// list that has them: the next refresh asks again.
function worse(items, inUse) {
  const sorted = list => list.some(it => it.cat !== NO_CAT);
  return !!inUse && inUse.length > 0 && (!items.length || (sorted(inUse) && !sorted(items)));
}
function liveExt() {

  return settings.liveExt || 'ts';
}
// Stream URLs are built at play time and never stored.
function streamUrl(item) {
  const s = data.source;
  item = currentVariant(item);
  if (item.url) return item.url;
  const auth = '/' + encodeURIComponent(s.username) + '/' + encodeURIComponent(s.password) + '/';
  if (item.kind === 'live') return s.base + '/live' + auth + item.id + '.' + (player.forceExt || liveExt());
  if (item.kind === 'movie') return s.base + '/movie' + auth + item.id + '.' + (item.ext || 'mp4');
  return s.base + '/series' + auth + item.id + '.' + (item.ext || 'mp4');
}

let cacheDb = null;
/*
 * Disk cache (IndexedDB). The last catalogue is shown immediately and a fresh
 * copy is fetched in the background and swapped in at a safe moment.
 * Only names, artwork, categories and ids are stored; no credentials.
 */
function cacheOpen() {
  return new Promise(resolve => {
    if (cacheDb) { resolve(cacheDb); return; }
    if (!window.indexedDB) { resolve(null); return; }
    try {
      const rq = indexedDB.open('mugar-iptv', 1);
      rq.onupgradeneeded = () => { try { rq.result.createObjectStore('kv'); } catch (e) {} };
      rq.onsuccess = () => { cacheDb = rq.result; resolve(cacheDb); };
      rq.onerror = rq.onblocked = () => { resolve(null); };
    } catch (e) { resolve(null); }
  });
}
function cacheTx(mode, work) {
  return cacheOpen().then(db => {
    if (!db) return null;
    return new Promise(resolve => {
      try {
        const rq = work(db.transaction('kv', mode).objectStore('kv'));
        rq.onsuccess = () => { resolve(rq.result === undefined ? null : rq.result); };
        rq.onerror = () => { resolve(null); };
      } catch (e) { resolve(null); }
    });
  });
}
// A record of the disk cache, or null. The start of the app waits for this one: a store that never answers counts as empty,
// and the list comes from the provider (30 Dec 2026: until then the app would have stayed on its opening screen for good).
let STORE_WAIT = 8000;
function cacheGet(key) {
  return new Promise(resolve => {
    const late = setTimeout(() => resolve(null), STORE_WAIT);
    cacheTx('readonly', st => st.get(key)).then(value => { clearTimeout(late); resolve(value); });
  });
}
function cacheClear() { return cacheTx('readwrite', st => st.clear()); }

// Identifies the source without storing the username in clear text.
function sourceId() {
  const s = data.source || {};
  const text = (s.base || '') + '|' + (s.username || '');
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return 'h' + h;
}
function signature(items) {
  let sum = 0;
  for (let i = 0; i < items.length; i++) sum = (sum + (+items[i].id || 0) * 31 + (items[i].added || 0) + items[i].name.length) % 2147483647;
  return items.length + ':' + sum;
}

/* ---------- catalogue pipeline ----------
 *
 * A provider list has tens of thousands of entries, so nothing here may hold
 * the main thread: every pass over a list runs in slices of SLICE_MS and
 * yields in between (sliced / mapSliced), whatever the speed of the TV.
 *
 *   start-up     cached list from disk -> shown at once -> revalidated
 *   revalidation the raw answer is hashed (bytesSig); when it is the same as
 *                last time nothing is decoded, parsed, rebuilt or written
 *   disk         a list is stored as JSON text in parts of PART_SIZE items,
 *                one key per part (packItems / cachePutList / cacheGetList):
 *                text parses several times faster than stored objects load,
 *                and no single read or write is large
 */
const SLICE_MS = 10;
function pause() {
  return new Promise(resolve => {
    if (window.scheduler && window.scheduler.postTask) window.scheduler.postTask(resolve, { priority: 'background' });
    else setTimeout(resolve, 0);
  });
}
async function sliced(list, fn) {
  let since = performance.now();
  for (let i = 0; i < list.length; i++) {
    fn(list[i], i);
    if ((i & 31) === 31 && performance.now() - since > SLICE_MS) { await pause(); since = performance.now(); }
  }
}
async function mapSliced(list, fn) {
  const out = new Array(list.length);
  await sliced(list, (value, i) => { out[i] = fn(value, i); });
  return out;
}
/*
 * Signature of a raw answer: tells whether the provider sent the same bytes as
 * last time. SHA-256 by the browser (off the main thread); FNV-1a in slices
 * where that is not available.
 */
async function bytesSig(buffer) {
  if (window.crypto && window.crypto.subtle) {
    try {
      const digest = new Uint8Array(await window.crypto.subtle.digest('SHA-256', buffer));
      let hex = '';
      for (let i = 0; i < 12; i++) hex += (digest[i] < 16 ? '0' : '') + digest[i].toString(16);
      return buffer.byteLength + ':' + hex;
    } catch (e) {}
  }
  const bytes = new Uint8Array(buffer);
  let hash = 0x811c9dc5, since = performance.now();
  for (let i = 0; i < bytes.length; i++) {
    hash = Math.imul(hash ^ bytes[i], 0x01000193);
    if ((i & 16383) === 16383 && performance.now() - since > SLICE_MS) { await pause(); since = performance.now(); }
  }
  return bytes.length + ':f' + (hash >>> 0).toString(36);
}

// Fields kept on disk for each kind of item; everything else is rebuilt at load.
const ITEM_FIELDS = {
  live: ['kind', 'key', 'id', 'name', 'logo', 'cat', 'cats', 'epgId', 'order', 'adult'],
  movie: ['kind', 'key', 'id', 'name', 'logo', 'cat', 'cats', 'adult', 'added', 'year', 'ext', 'rating', 'order', 'tmdb', 'v'],
  series: ['kind', 'key', 'id', 'name', 'logo', 'cat', 'cats', 'adult', 'added', 'backdrop', 'trailer', 'plot', 'genre', 'rating', 'year', 'cast', 'order', 'tmdb', 'v']
};
const PART_SIZE = 1000;
async function packItems(items) {
  const parts = [];
  for (let i = 0; i < items.length; i += PART_SIZE) {
    parts.push(JSON.stringify(items.slice(i, i + PART_SIZE).map(it => {
      const fields = ITEM_FIELDS[it.kind] || ITEM_FIELDS.live, copy = {};
      for (let f = 0; f < fields.length; f++) if (it[fields[f]] !== undefined) copy[fields[f]] = it[fields[f]];
      return copy;
    })));
    await pause();
  }
  return parts;
}
// Stores `meta` under `key` and each part under `key#n`, one request at a time in a single transaction.
function cachePutList(key, meta, parts) {
  return cacheOpen().then(db => {
    if (!db) return false;
    return new Promise(resolve => {
      try {
        const tx = db.transaction('kv', 'readwrite'), store = tx.objectStore('kv');
        tx.oncomplete = () => { resolve(true); };
        tx.onerror = tx.onabort = () => { resolve(false); };
        let n = -1;
        const next = () => {
          n++;
          if (n < parts.length) store.put(parts[n], key + '#' + n).onsuccess = next;
          else store.put(Object.assign({ n: parts.length }, meta), key);
        };
        store.delete(IDBKeyRange.bound(key + '#', key + '#￿')).onsuccess = next;
      } catch (e) { resolve(false); }
    });
  });
}
// The items of a stored record, or null when it is missing or incomplete.
async function cacheGetList(key, rec) {
  if (!rec) return null;
  if (Array.isArray(rec.items)) return rec.items;   // record written before the text format
  const out = [];
  for (let p = 0; p < (rec.n || 0); p++) {
    const part = await cacheGet(key + '#' + p);
    if (typeof part !== 'string') return null;
    let list;
    try { list = JSON.parse(part); } catch (e) { return null; }
    for (let i = 0; i < list.length; i++) out.push(list[i]);
    await pause();
  }
  return out;
}
// Writes a list to disk a moment later, off the path of whatever is on screen.
function saveCache(kind, fresh) {
  const sid = sourceId(), source = data.source;
  setTimeout(async () => {
    if (data.source !== source) return;
    try {
      const parts = await packItems(fresh.items);
      await cachePutList(kind, { sid, sig: fresh.sig, rawSig: fresh.rawSig || '', account: fresh.account || null, sample: fresh.sample || null, at: Date.now() }, parts);
    } catch (e) {}
  }, 2500);
}

// Favourites saved by the first versions of the app (stream URLs) become keys once.
function migrateOldFavorites(items) {
  const old = loadJson(LS_FAVORITES, []);
  if (!old || !old.length) return;
  const ids = {};
  // eslint-disable-next-line security/detect-unsafe-regex -- anchored, on addresses the app itself saved
  old.forEach(u => { const m = String(u).match(/\/(\d+)(?:\.\w+)?(?:\?.*)?$/); if (m) ids[m[1]] = 1; });
  items.forEach(it => { if (ids[it.id]) favs.live[it.key] = 1; });
  saveJson(LS_FAVS, favs);
  try { localStorage.removeItem(LS_FAVORITES); } catch (e) {}
}

// `known` is the signature of the answer already in use: when it matches, { same: true } comes back and nothing is parsed.
// An error with `noApi` means that the address answered, but not as this API does: the list may still come as M3U.
async function fetchLive(known) {
  const info = await apiGet('');
  const account = info && info.user_info;
  if (!account || String(account.auth) === '0') throw Object.assign(new Error('usuário ou senha recusados pelo provedor'), { noApi: !account });
  const texts = await Promise.all([apiBytes('get_live_categories'), apiBytes('get_live_streams')]);
  const rawSig = (await bytesSig(texts[0])) + '/' + (await bytesSig(texts[1]));
  if (known && rawSig === known) return { same: true, account, rawSig };

  const catList = parseApi(texts[0]), cats = catMap(catList);
  const streams = entriesOf(parseApi(texts[1])).filter(st => st.stream_id != null);   // some answer with the account itself, which is no channel
  if (!streams.length) throw Object.assign(new Error('o provedor não devolveu nenhum canal'), { noApi: true });
  const sample = {
    live: streams.find(st => st.stream_icon) || streams[0],
    liveCategory: entriesOf(catList)[0] || null
  };
  Object.assign(data.sample, sample);
  const items = await mapSliced(streams, (st, i) => ({
    kind: 'live',
    key: 'l' + st.stream_id,
    id: st.stream_id,
    name: cleanName(st.name, 'Canal ' + (i + 1)),
    logo: fixLogo(st.stream_icon),
    cat: cats[String(st.category_id)] || NO_CAT,
    cats: catsOfEntry(st, cats),
    epgId: st.epg_channel_id || '',
    order: i,
    adult: looksAdult(st.is_adult, catNamesOf(st, cats), st.name)
  }));
  migrateOldFavorites(items);
  return { items, account, sig: signature(items), rawSig, sample };
}

function setLive(items, rawSig) {
  const before = data.live.raw;
  data.live.raw = items;
  data.live.rawSig = rawSig || '';
  const moves = rebuildLive(before);
  seedFavorites();
  dropStaleIndexes();
  return moves;
}

async function loadXtream(source, originalUrl, forceFresh) {
  ui.lastRefresh = Date.now();
  const src = data.source = { type: 'xtream', base: source.base, username: source.username, password: source.password, output: source.output };
  const sid = sourceId();
  const rememberUrl = () => { try { localStorage.setItem(LS_URL, originalUrl); localStorage.removeItem(LS_TEXT); } catch (e) {} listSettled(listIdOf(originalUrl)); };

  const rec = forceFresh ? null : await cacheGet('live');
  const cached = rec && rec.sid === sid ? await cacheGetList('live', rec) : null;
  if (data.source !== src) return;
  if (cached && cached.length) {
    // last list first; the provider is asked in the background
    data.account = rec.account || null;
    resetLibrary();
    if (rec.sample) Object.assign(data.sample, rec.sample);
    setLive(cached, rec.rawSig);
    rememberUrl();
    afterLoad(fmt(data.live.items.length) + ' canais');
    fetchLive(rec.rawSig).then(fresh => {
      if (data.source !== src) return;
      data.account = fresh.account; renderAccount();
      if (fresh.same || worse(fresh.items, cached)) return;
      data.live.rawSig = fresh.rawSig;
      saveCache('live', fresh);
      if (fresh.sig !== rec.sig) queueLiveSwap(fresh.items);
    }).catch(err => {
      if (data.source !== src) return;
      ui.refreshFailed = ui.refreshFailed || 1;
      toast('Não consegui atualizar a lista agora (' + err.message + '). Mostrando a última salva.', 6000);
    });
    schedulePreload();
    return;
  }
  if (!ui.quietOpen) setLoading(true, hasContent() ? 'Recarregando a lista…' : 'Conectando ao provedor…', true);
  const fresh = await fetchLive();
  if (data.source !== src) return;
  if (forceFresh) cacheClear();   // only now: a reload that fails leaves everything as it was (what is read next waits for this)
  data.account = fresh.account;
  const films = data.movies.raw, shows = data.series.raw;
  resetLibrary();
  data.movies.raw = films; data.series.raw = shows;   // the lists these take the place of (groupVod finds by them where a title went)
  Object.assign(data.sample, fresh.sample);
  setLive(fresh.items, fresh.rawSig);
  rememberUrl();
  afterLoad(fmt(data.live.items.length) + ' canais carregados');
  saveCache('live', fresh);
  schedulePreload();
}

let pendingLive = null;
// A fresh live list replaces the current one only when nothing is playing and no layer is open.
function queueLiveSwap(items) {
  pendingLive = items;
  applyPendingLive();
}
function applyPendingLive() {
  if (!pendingLive || player.item || ui.detail || isTyping() || !$('setup').classList.contains('hidden')) return;
  const items = pendingLive; pendingLive = null;
  const zone = zoneOf(document.activeElement);
  const where = zone ? zoneName(zone) : '';
  let key = ui.focusedLive && ui.focusedLive.key;
  setLive(items).forEach(([from, to]) => { if (from === key) key = to; });
  ui.focusedLive = null;
  renderAccount();
  if (ui.tab !== 'live') return;
  if (ui.guide) { refreshGuide(); return; }
  if (!getIndex(data.live.items).cats[ui.live.cat] && ![CAT_ALL, CAT_FAV, CAT_RECENT, CAT_ADULT].includes(ui.live.cat)) ui.live.cat = CAT_ALL;
  patchCats('live');
  updateLiveList((a, b) => a.name === b.name && a.logo === b.logo && !a.variants === !b.variants && (!a.variants || variantLabel(a) === variantLabel(b)));
  if (where.indexOf('live-') === 0) {
    const it = key && liveByKey(key);
    const row = it && ensureLiveRendered(it);
    if (row && where !== 'live-cats') { if (row === document.activeElement) showLiveInfo(it); else row.focus(); }
    else if (where === 'live-cats') { if (!focusZone('live-cats')) focusZone('live-chans'); }
    else if (!focusZone('live-chans')) focusZone('live-cats');
  }
}

// Hourly revalidation (and on resume). Catalogue API calls only; no stream is opened.
const refreshDue = () => Date.now() - (ui.lastRefresh || 0) >= (ui.refreshFailed ? Math.min(REFRESH_AGAIN * ui.refreshFailed, REFRESH_EVERY) : REFRESH_EVERY) - 5000;   // refreshFailed: how many times in a row
async function refreshCatalog() {
  const source = data.source;
  if (!source || source.type !== 'xtream' || ui.refreshing) return;
  const failed = (ui.refreshFailed || 0) + 1;
  ui.refreshing = true; ui.refreshFailed = 0;
  ui.lastRefresh = Date.now();
  try {
    const fresh = await fetchLive(data.live.rawSig);
    if (data.source !== source) return;
    data.account = fresh.account; renderAccount();
    if (!fresh.same && !worse(fresh.items, data.live.raw)) {
      data.live.rawSig = fresh.rawSig;
      saveCache('live', fresh);
      if (fresh.sig !== signature(data.live.raw || [])) queueLiveSwap(fresh.items);
    }
    for (const kind of ['movies', 'series']) {
      const lib = data[kind];
      if (lib.loading) continue;
      if (!lib.loaded) { await loadVod(kind, true); continue; }
      try {
        const vod = await fetchVod(kind, lib.rawSig);
        if (data.source !== source) return;
        if (data[kind] !== lib || vod.same || worse(vod.items, lib.raw)) continue;
        lib.rawSig = vod.rawSig;
        saveCache(kind, vod);
        if (vod.sig !== signature(lib.raw || [])) queueVodSwap(kind, vod);
      } catch (e) { ui.refreshFailed = failed; }
    }
  } catch (e) { ui.refreshFailed = failed; } finally { ui.refreshing = false; }
}

// Movies and series are fetched in the background once the remote has been idle for a moment.
function schedulePreload() {
  const tryNow = () => {
    if (!data.source || data.source.type !== 'xtream') return;
    if (Date.now() - (ui.lastKey || 0) < 2500 || player.full) { setTimeout(tryNow, 1200); return; }
    loadVod('movies', true).then(() => {
      setTimeout(() => { loadVod('series', true); }, 1500);
    });
  };
  setTimeout(tryNow, 1800);
}

function resetLibrary() {
  data.movies = { items: [], cats: [], loaded: false, loading: false };
  data.series = { items: [], cats: [], loaded: false, loading: false };
  data.epgXml = bare(); data.epgCache = bare(); data.infoCache = {};
  ui.live.cat = CAT_ALL; ui.live.query = '';
  ui.vodState = { movies: { cat: CAT_HOME, query: '' }, series: { cat: CAT_HOME, query: '' } };
  $('live-search').value = ''; $('vod-search').value = '';
}

const NAME_MAX = 200;
// A provider name, trimmed and bounded: nothing downstream (regular expressions, layout) sees an arbitrarily long string.
function cleanName(value, fallback) { return String(value || fallback).trim().slice(0, NAME_MAX) || fallback; }
const PLOT_MAX = 900, CAST_MAX = 360;   // what a list entry keeps of a series' synopsis (all the banner can show) and cast; the title page fetches the full ones
const VOD_FORMAT = 'n1/';   // starts the signature of a saved list of films or series: one saved in an older form (names with year and tags) counts as changed, once
function clip(text, max) {
  text = String(text || '');
  return text.length > max ? text.slice(0, max).replace(/\s+\S*$/, '') + '…' : text;
}
async function fetchVod(kind, known) {
  const movies = kind === 'movies';
  const texts = await Promise.all(movies
    ? [apiBytes('get_vod_categories'), apiBytes('get_vod_streams')]
    : [apiBytes('get_series_categories'), apiBytes('get_series')]);
  const rawSig = VOD_FORMAT + (await bytesSig(texts[0])) + '/' + (await bytesSig(texts[1]));
  if (known && rawSig === known) return { same: true, rawSig };

  const cats = catMap(parseApi(texts[0]));
  const list = entriesOf(parseApi(texts[1])).filter(v => (movies ? v.stream_id : v.series_id) != null);
  const sample = {};
  sample[movies ? 'movie' : 'series'] = list[0] || null;
  Object.assign(data.sample, sample);
  const items = await mapSliced(list, (v, i) => {
    const catName = cats[String(v.category_id)] || NO_CAT;
    const isAdult = looksAdult(v.is_adult, catNamesOf(v, cats), v.name);
    const multi = catsOfEntry(v, cats);
    let item;
    if (movies) {
      item = {
        kind: 'movie', key: 'm' + v.stream_id, id: v.stream_id,
        name: cleanName(v.name, 'Filme'), logo: fixLogo(v.stream_icon),
        cat: catName, cats: multi, adult: isAdult, added: +v.added || 0, year: String(v.year || '').slice(0, 4),
        ext: v.container_extension || 'mp4', rating: v.rating || '', order: i,
        tmdb: tmdbOf(v)
      };
    } else {
      item = {
        kind: 'series', key: 's' + v.series_id, id: v.series_id,
        name: cleanName(v.name, 'Série'), logo: fixLogo(v.cover),
        cat: catName, cats: multi, adult: isAdult, added: +v.last_modified || +v.added || 0,
        backdrop: fixLogo(Array.isArray(v.backdrop_path) ? v.backdrop_path[0] : v.backdrop_path),
        trailer: youtubeId(v.youtube_trailer),
        plot: clip(v.plot, PLOT_MAX), genre: v.genre || '', rating: v.rating || '',
        year: String(v.year || v.releaseDate || v.release_date || '').slice(0, 4), cast: clip(v.cast, CAST_MAX), order: i,
        tmdb: tmdbOf(v)
      };
    }
    return plainName(item);
  });
  return { items, sig: signature(items), rawSig, sample };
}
// On screen a title has its name alone: the year, the audio and the quality the provider writes into it are shown in
// their own places (item.v keeps them).
function plainName(item) {
  item.v = P.parseVodName(item.name);
  item.name = item.v.base || item.name; item.year = item.year || item.v.year || '';
  return item;
}
// Groups and installs a list. A newer call for the same library supersedes an older one still running.
async function applyVod(kind, rawItems) {
  const lib = data[kind];
  const run = lib.run = (lib.run || 0) + 1;
  const { items, moves, picks } = await groupVod(rawItems, kind);
  if (data[kind] !== lib || lib.run !== run) return false;
  moveMarks(vodStores(kind), moves);
  if (picks.length) { picks.forEach(([key, version]) => { versionPref[key] = version; }); saveJson(LS_VERSION, versionPref); }
  lib.raw = rawItems;
  lib.items = items;
  lib.loaded = true;
  if (kind === 'series') findNewEps();
  dropStaleIndexes();
  warmIndex(items);
  updateNewDots();
  return true;
}

function queueVodSwap(kind, fresh) {
  const lib = data[kind];
  if (ui.tab === kind || ui.detail || player.item) { lib.pending = fresh.items; return; }
  applyVod(kind, fresh.items);
}

function loadVod(kind, silent) {
  const lib = data[kind];
  if (lib.loaded) return Promise.resolve();
  const label = kind === 'movies' ? 'Carregando filmes…' : 'Carregando séries…';
  if (lib.loading) {
    if (!silent) { lib.waiting = true; setLoading(true, label, true); }
    return lib.loading;
  }
  if (!data.source || data.source.type !== 'xtream') { lib.loaded = true; return Promise.resolve(); }
  if (!silent) { lib.waiting = true; setLoading(true, label, true); }
  const sid = sourceId(), source = data.source;
  lib.loading = (async () => {
    try {
      const rec = await cacheGet(kind);
      const cached = rec && rec.sid === sid ? await cacheGetList(kind, rec) : null;
      if (data.source !== source || data[kind] !== lib) return;
      if (cached && cached.length) {
        if (rec.sample) Object.assign(data.sample, rec.sample);
        lib.rawSig = rec.rawSig || '';
        await applyVod(kind, cached);
        fetchVod(kind, lib.rawSig).then(fresh => {
          if (data.source !== source || data[kind] !== lib || fresh.same || worse(fresh.items, cached)) return;
          lib.rawSig = fresh.rawSig;
          saveCache(kind, fresh);
          if (fresh.sig !== rec.sig || (kind === 'series' && (rec.rawSig || '').indexOf(VOD_FORMAT) !== 0)) queueVodSwap(kind, fresh);
        }).catch(() => { ui.refreshFailed = ui.refreshFailed || 1; });
        return;
      }
      const fresh = await fetchVod(kind);
      if (data.source !== source || data[kind] !== lib) return;
      lib.rawSig = fresh.rawSig;
      await applyVod(kind, fresh.items);
      saveCache(kind, fresh);
    } catch (err) {
      if (!silent || lib.waiting) toast('Não consegui carregar ' + (kind === 'movies' ? 'os filmes' : 'as séries') + ': ' + err.message, 5000);
    } finally {
      if (lib.waiting) setLoading(false);
      lib.loading = null; lib.waiting = false;
      if (data[kind] === lib) { if (!lib.loaded) vodAgain(kind, lib); else if (lib.fails) { lib.fails = 0; vodArrived(kind); } }
    }
  })();
  return lib.loading;
}
// Films or series that did not come are asked for again by themselves, less and less often, until they do; the section, if it
// is the one on screen, is drawn when they arrive.
let VOD_RETRY = 15000;
function vodAgain(kind, lib) {
  lib.fails = (lib.fails || 0) + 1;
  clearTimeout(timers['again-' + kind]);
  const wait = Math.min(VOD_RETRY * lib.fails, VOD_RETRY * 12);
  const again = () => {
    if (data[kind] !== lib || lib.loaded || lib.loading) return;
    if (document.hidden || player.full) { timers['again-' + kind] = setTimeout(again, wait); return; }   // not now, but soon after
    loadVod(kind, true);
  };
  timers['again-' + kind] = setTimeout(again, wait);
}
function vodArrived(kind) {   // after a failure: the section was drawn empty
  if (ui.tab !== kind) return;
  if (ui.detail || ui.search || player.full) { stale[kind] = true; return; }
  switchTab(kind, $('screen-vod').contains(document.activeElement));
}
// What an empty section says: the list has none, or they have not come yet.
function vodNone(kind) {
  const films = kind === 'movies';
  if (data[kind].loaded) return films ? 'Esta lista não tem filmes.' : 'Esta lista não tem séries.';
  return (films ? 'Os filmes' : 'As séries') + ' ainda não chegaram do provedor. Vou continuar tentando.';
}

/* ---------- source: M3U list ---------- */

function applyM3u(parsed, label, standsIn) {
  data.source = { type: 'm3u', standIn: !!standsIn };
  data.account = null;
  data.sample = { m3u: parsed.channels[0] || null };
  resetLibrary();
  const live = [], movies = [], seriesMap = bare(), seriesList = [];
  parsed.channels.forEach((ch, i) => {
    const url = ch.url || '', id = urlId(url);   // never the address itself: it can hold the login, and keys are saved and go into the backup
    const isSeries = /\/series\//i.test(url);
    const isMovie = !isSeries && (/\/movie\//i.test(url) || /\.(mp4|mkv|avi|mov)(\?|$)/i.test(url));
    if (isSeries) {
      const ep = P.parseEpisodeName(ch.name) || { series: ch.name, season: 1, episode: 1, title: '' };
      let s = seriesMap[ep.series];
      if (!s) {
        s = seriesMap[ep.series] = {
          kind: 'series', key: 's:' + ep.series, id: ep.series, name: ep.series,
          logo: ch.logo, cat: ch.group, order: seriesList.length, local: {}, adult: looksAdult(0, ch.group, ep.series)
        };
        seriesList.push(s);
      }
      (s.local[ep.season] || (s.local[ep.season] = [])).push({ id, num: ep.episode, title: ep.title, url });
    } else if (isMovie) {
      movies.push(plainName({ kind: 'movie', key: 'm:' + id, id, url, name: ch.name, logo: ch.logo, cat: ch.group, order: i, adult: looksAdult(0, ch.group, ch.name) }));
    } else {
      live.push({ kind: 'live', key: id, id, url, name: ch.name, logo: ch.logo, cat: ch.group, epgId: ch.tvgId, order: i, adult: looksAdult(0, ch.group, ch.name) });
    }
  });

  const oldFavs = loadJson(LS_FAVORITES, []);
  if (oldFavs && oldFavs.length) {
    oldFavs.forEach(u => { favs.live[urlId(u)] = 1; });
    saveJson(LS_FAVS, favs);
    try { localStorage.removeItem(LS_FAVORITES); } catch (e) {}
  }
  data.live.raw = live;
  rebuildLive();
  seedFavorites();
  ['movies', 'series'].forEach(kind => {
    const lib = data[kind];
    lib.loading = applyVod(kind, kind === 'movies' ? movies : seriesList).then(() => { lib.loading = null; });
  });
  if (parsed.epgUrl) loadXmltv(parsed.epgUrl);
  afterLoad(fmt(data.live.items.length) + ' canais' + (movies.length ? ', ' + fmt(movies.length) + ' filmes' : '') +
    (seriesList.length ? ', ' + fmt(seriesList.length) + ' séries' : '') + ' · ' + label);
}

function loadM3uText(text, label, standsIn) {
  const parsed = P.parseM3U(text);
  if (!parsed.channels.length) throw new Error('Não encontrei nenhum canal nessa lista. Confira se ela está no formato M3U.');
  applyM3u(parsed, label, standsIn);
}

function loadM3uUrl(url, over, standsIn) {
  if (!ui.quietOpen) setLoading(true, 'Baixando a lista…', true);
  return fetchT(url, 90000).then(res => {
    if (!res.ok) throw new Error('o servidor da lista respondeu ' + res.status);
    return res.text();
  }).then(text => {
    if (over()) return;
    if (/^\s*</.test(text) && !text.includes('#EXTINF')) throw new Error('o endereço respondeu uma página, não uma lista');
    loadM3uText(text, 'lista atualizada agora', standsIn);
    try { localStorage.setItem(LS_URL, url); localStorage.removeItem(LS_TEXT); } catch (e) {}
    listSettled(listIdOf(url));
  });
}

function loadXmltv(url) {
  fetchT(url, 60000).then(res => {
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const bytes = new Uint8Array(res.buffer);
    const isGzip = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    // a .gz guide is inflated by the browser itself (DecompressionStream), no library involved
    return isGzip ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
      : new TextDecoder('utf-8').decode(bytes);
  }).then(text => {
    data.epgXml = P.parseEPG(text, new Date());
    if (ui.guide) drawGuide(); else if (ui.focusedLive) showLiveInfo(ui.focusedLive);
  }).catch(() => {});
}

/*
 * Opens a list. With nothing on the screen it goes on trying by itself until the list opens: the TV often wakes before its
 * network does, and a provider can be down for a while. With a list on the screen ("Recarregar lista") a failure changes
 * nothing, and only says so.
 * The same account as an M3U file is the way out for an address without the API (or one that failed three times). Never at
 * once for a failure of the network: that file is huge, and its channels and titles go by other keys and have no guide.
 */
let REOPEN_WAIT = 10000;
function openSource(url, forceFresh, quiet) {   // quiet: the screen stays as it is while it is tried (openAgain)
  url = String(url || '').trim();
  clearTimeout(timers.reopen);
  const run = ui.openRun = (ui.openRun || 0) + 1, over = () => run !== ui.openRun;   // over: opened again meanwhile; only the last one counts
  ui.quietOpen = !!quiet;
  const xt = P.parseXtreamUrl(url), before = data.source;
  let task;
  if (xt) {
    const m3uUrl = /^xc:/i.test(url)
      ? xt.base + '/get.php?username=' + encodeURIComponent(xt.username) + '&password=' + encodeURIComponent(xt.password) + '&type=m3u_plus&output=' + xt.output
      : url;
    task = loadXtream(xt, url, forceFresh).catch(apiError => {
      if (over() || hasContent() || !(apiError.noApi || ui.openFails >= 2)) throw apiError;
      return loadM3uUrl(m3uUrl, over, true).catch(() => { throw apiError; });
    });
  } else task = loadM3uUrl(url, over);
  return task.then(() => { if (over()) return; ui.openFails = 0; setLoading(false); hideSetup(); })
    .catch(err => {
      if (over()) return;
      setLoading(false);
      if (hasContent()) { data.source = before; toast('Não consegui recarregar a lista: ' + err.message + '. A que está na tela continua valendo', 7000); return; }
      ui.openFails = (ui.openFails || 0) + 1;
      showSetupError('A lista ainda não abriu: ' + err.message + '. Vou continuar tentando sozinho.');
      openAgain(url, Math.min(REOPEN_WAIT * ui.openFails, REOPEN_WAIT * 6));
    });
}
function openAgain(url, wait) {
  clearTimeout(timers.reopen);
  ui.unopened = url;
  timers.reopen = setTimeout(() => {
    if (hasContent()) return;
    if (document.hidden) openAgain(url, wait); else openSource(url, false, true);
  }, wait);
}
// The network is back, or the app is on the screen again: no need to wait for the next try.
function openSoon() { if (ui.openFails && !hasContent() && ui.unopened) openAgain(ui.unopened, 1500); }

function afterLoad(message) {
  hideSplash();
  stopVideo();
  ui.focusedLive = null;
  renderAccount();

  const last = loadJson(LS_LAST, null);
  const lastItem = last && last.key ? liveByKey(last.key) : null;
  if (last && last.cat && last.cat !== CAT_ADULT &&
      (last.cat === CAT_ALL || last.cat === CAT_FAV || getIndex(data.live.items).cats[last.cat])) ui.live.cat = last.cat;
  switchTab('live', true);
  if (lastItem && !lastItem.adult) {
    if (!ui.live.list.includes(lastItem)) { ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); }
    const lastRow = ensureLiveRendered(lastItem);
    if (lastRow) {
      lastRow.focus();

      setTimeout(() => {
        if (ui.tab === 'live' && !document.hidden && !player.item && ui.focusedLive === lastItem && $('setup').classList.contains('hidden')) {
          playItem(lastItem, { full: false, list: ui.live.list });
        }
      }, 500);
    }
  }
  warmGuide(1200);
  toast(message + (ui.seeded ? ' · ' + fmt(ui.seeded) + ' favoritos adicionados' : ''), ui.seeded ? 5000 : 0);
  ui.seeded = 0;
}

/* ---------- what the user did follows the title ----------
 *
 * Favourites, stopping points, watched marks and the rest are kept under the key of a channel or a title. One version of it goes
 * by the key of its entry in the list ("m123"); several versions share a key made of the name ("Mnduna", or "Mnduna|2021" when
 * there is a Duna of another year). So the key changes whenever the provider adds or takes away a version. Each time a list is
 * put together, what is kept under a key that is not there any more moves to the entry that holds that title now.
 * It moves, it is not copied: until 3.19.1 favourites were copied, and the one left behind brought back a favourite that had
 * been removed; watched films and episodes stayed behind.
 */
// `stores`: [the map, the key it is saved under, the whole object saved, how to join two values]; `moves`: [from, to].
function moveMarks(stores, moves) {
  if (!moves.length) return;
  stores.forEach(([map, saved, whole, join]) => {
    let touched = false;
    moves.forEach(([from, to]) => {
      if (map[from] === undefined) return;
      map[to] = map[to] === undefined ? map[from] : join(map[to], map[from]);
      delete map[from]; touched = true;
    });
    if (touched) saveJson(saved, whole);
  });
}
const keptIn = stores => { const kept = new Set(); stores.forEach(st => Object.keys(st[0]).forEach(k => kept.add(k))); return kept; };
const either = a => a, newest = (a, b) => ((a.t || 0) >= (b.t || 0) ? a : b);
function vodStores(kind) {
  const chosen = [versionPref, LS_VERSION, versionPref, either];
  if (kind === 'movies') return [[favs.movie, LS_FAVS, favs, either], [later.movie, LS_LATER, later, Math.max], [resume.movie, LS_RESUME, resume, newest], [watched, LS_WATCHED, watched, Math.max], chosen];
  return [[favs.series, LS_FAVS, favs, either], [later.series, LS_LATER, later, Math.max],
    [resume.series, LS_RESUME, resume, (a, b) => Object.assign({}, newest(a, b), { p: Object.assign({}, a.p, b.p) })],
    [seen, LS_SEEN, seen, (a, b) => ({ t: Math.max(a.t || 0, b.t || 0), e: Object.assign({}, a.e, b.e) })], [credits, LS_CREDITS, credits, newest], chosen];
}
function liveStores() { return [[favs.live, LS_FAVS, favs, either], [qualityPref, LS_QUALITY, qualityPref, either]]; }
// The same for channels, whose recent ones, reminders and last one are lists of keys.
function moveChannels(moves) {
  if (!moves.length) return;
  moveMarks(liveStores(), moves);
  const to = new Map(moves), now = key => to.get(key) || key, last = loadJson(LS_LAST, null);
  if (recent.some(k => to.has(k))) { recent = recent.map(now).filter((k, i, all) => all.indexOf(k) === i); saveJson(LS_RECENT, recent); }
  if (reminders.some(r => to.has(r.k))) { reminders.forEach(r => { r.k = now(r.k); }); saveJson(LS_REMIND, reminders); }
  if (last && to.has(last.key)) saveJson(LS_LAST, { cat: last.cat, key: now(last.key) });
}
// An account opened as an M3U file because its API did not answer (openSource) names its items in another way, and only until
// the next start: nothing moves to those names.
const standIn = () => !!data.source && !!data.source.standIn;

/* ---------- movies and series: versions of the same title ---------- */

function tmdbOf(v) {
  let id = v.tmdb || v.tmdb_id || '';
  id = String(id == null ? '' : id).trim();
  if (/^[1-9]\d*$/.test(id)) return id;
  const m = String(v.stream_icon || v.cover || '').match(/image\.tmdb\.org\/t\/p\/[^/]+\/([A-Za-z0-9]{12,})\.(?:jpg|jpeg|png|webp)/i);
  return m ? 'p' + m[1] : '';
}

function catsOfEntry(entry, catNames) {
  const ids = Array.isArray(entry.category_ids) ? entry.category_ids : [];
  if (ids.length < 2) return null;
  const out = bare();
  let n = 0;
  ids.forEach(id => { const name = catNames[String(id)]; if (name && !out[name]) { out[name] = 1; n++; } });
  return n > 1 ? out : null;
}
function catNamesOf(entry, catNames) {
  const ids = Array.isArray(entry.category_ids) && entry.category_ids.length ? entry.category_ids : [entry.category_id];
  return ids.map(id => catNames[String(id)] || '').join(' | ');
}
function catListOf(item) { return item.cats ? Object.keys(item.cats) : [item.cat]; }

/*
 * Groups versions of the same title (dubbed, subtitled, 4K, extended...).
 * Union-find on cleaned title + year. A shared poster only merges two entries
 * when the names or the years also match (posters are reused across titles).
 */
async function groupVod(raw, kind) {
  const byName = bare(), groups = [];
  const tmdbNames = bare();
  await sliced(raw, it => {
    it.v = it.v || P.parseVodName(it.name);
    it.nameKey = it.nameKey || normalize(it.v.base);
    (byName[it.nameKey] || (byName[it.nameKey] = [])).push(it);
    if (it.tmdb) (tmdbNames[it.tmdb] || (tmdbNames[it.tmdb] = bare()))[it.nameKey] = 1;
  });

  await sliced(raw, it => {
    if (it.tmdb && Object.keys(tmdbNames[it.tmdb]).length > 3) it.tmdbBad = true;
  });
  await sliced(raw, it => { if (it.tmdbBad) it.tmdb = ''; });

  const yearSplit = bare();
  await sliced(Object.keys(byName), k => {
    const years = {};
    byName[k].forEach(it => { const y = it.v.year || it.year; if (y) years[y] = 1; });
    yearSplit[k] = Object.keys(years).length > 1;
  });
  const keyOf = it => it.nameKey + (yearSplit[it.nameKey] ? '|' + (it.v.year || it.year || '') : '');

  const parent = raw.map((_, i) => i);
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  const firstByTmdb = bare(), slots = bare();
  await sliced(raw, (it, i) => {
    it.idx = i;

    if (it.tmdb) {
      const reps = firstByTmdb[it.tmdb] || (firstByTmdb[it.tmdb] = []);
      const year = it.v.year || it.year || '';
      let joined = false;
      for (let r = 0; r < reps.length && !joined; r++) {
        const other = raw[reps[r]];
        const otherYear = other.v.year || other.year || '';

        if (/^\d+$/.test(it.tmdb) || other.nameKey === it.nameKey || (year && year === otherYear)) { union(reps[r], i); joined = true; }
      }
      if (!joined) reps.push(i);
    }
    const nk = keyOf(it);
    (slots[nk] || (slots[nk] = [])).push(it);
  });

  await sliced(Object.keys(slots), nk => {
    const list = slots[nk];
    if (list.length < 2) return;
    const numeric = {};
    list.forEach(it => { if (/^\d+$/.test(it.tmdb)) numeric[it.tmdb] = 1; });
    const strict = Object.keys(numeric).length > 1;
    let anchor = -1;
    list.forEach(it => {
      if (strict && /^\d+$/.test(it.tmdb)) return;
      if (anchor === -1) anchor = it.idx; else union(anchor, it.idx);
    });
  });
  const buckets = {};
  await sliced(raw, (it, i) => {
    const root = find(i);
    let g = buckets[root];
    if (!g) { g = buckets[root] = { list: [] }; groups.push(g); }
    g.list.push(it);
  });

  const head = kind === 'movies' ? 'M' : 'S';
  await sliced(groups, g => {
    const keys = g.list.map(keyOf).sort();
    g.key = g.list.length === 1 ? g.list[0].key : head + 'n' + keys[0];
  });
  // two titles of one name and one year, each with versions of its own (only their TMDB ids tell them apart): so do their
  // keys. Until 3.19.1 they shared one, and OK on the first opened the second.
  const byKey = bare(), idOf = g => g.list.reduce((id, it) => (/^\d+$/.test(it.tmdb) ? Math.min(id, +it.tmdb) : id), Infinity);
  groups.forEach(g => { (byKey[g.key] || (byKey[g.key] = [])).push(g); });
  await sliced(Object.keys(byKey), k => { if (byKey[k].length > 1) byKey[k].sort((a, b) => idOf(a) - idOf(b)).forEach((g, n) => { if (n) g.key = k + '#' + idOf(g); }); });

  // What is kept under keys that this list no longer has (see moveMarks): an entry that is now one of several versions goes to
  // their key; a key made of a name goes to the title of that name (and year), the oldest one when there is a choice; and an
  // entry that is gone (the provider put another in its place) goes the same way, by the name it has in the list in use.
  const kept = keptIn(vodStores(kind)), named = bare(), alive = new Set(), heirs = new Map(), there = new Set();
  const goesBy = (k, name, year, tmdb) => { (named[name] || (named[name] = [])).push({ k, year, tmdb }); };
  if (kept.size) {
    await sliced(raw, it => { if (kept.has(it.key)) there.add(it.key); });
    await sliced(data[kind].raw || [], it => { if (it.nameKey && kept.has(it.key) && !there.has(it.key)) goesBy(it.key, it.nameKey, it.v.year || it.year || '', it.tmdb || ''); });
  }
  kept.forEach(k => {
    if (k.slice(0, 2) !== head + 'n') return;
    const [whole, tmdb] = /#\d+$/.test(k) ? [k.slice(0, k.lastIndexOf('#')), k.slice(k.lastIndexOf('#') + 1)] : [k, ''];
    const cut = whole.lastIndexOf('|'), year = cut > 1 ? whole.slice(cut + 1) : 'none', dated = year === '' || /^\d{4}$/.test(year), name = dated ? whole.slice(2, cut) : whole.slice(2);
    goesBy(k, name, dated ? year : '', tmdb);
  });
  await sliced(kept.size ? groups : [], g => {
    if (kept.has(g.key)) alive.add(g.key);
    g.list.forEach(it => {
      if (it.key !== g.key && kept.has(it.key)) heirs.set(it.key, { to: g.key, since: 0 });
      const year = it.v.year || it.year || '';
      (named[it.nameKey] || []).forEach(n => {
        const was = heirs.get(n.k), since = n.tmdb && n.tmdb === it.tmdb ? -1 : +it.added || Infinity;
        if (!(n.year && year && n.year !== year) && (!was || since < was.since)) heirs.set(n.k, { to: g.key, since });
      });
    });
  });
  const moves = [];
  if (!standIn()) heirs.forEach((h, k) => { if (!alive.has(k)) moves.push([k, h.to]); });

  const stopped = kind === 'movies' ? resume.movie : resume.series, episodes = kind === 'movies' ? {} : seen;
  const usedAt = key => Math.max((stopped[key] || {}).t || 0, (episodes[key] || {}).t || 0);   // when it was last watched
  const chosen = new Set(Object.keys(versionPref).map(k => versionPref[k])), picks = [];
  const audioRank = a => {
    if (settings.vodAudio && a === settings.vodAudio) return 0;
    return a === '' ? 1 : (a === 'dub' ? 2 : (a === 'dual' ? 3 : 4));
  };
  const out = await mapSliced(groups, g => {
    if (g.list.length === 1) { g.list[0].twin = yearSplit[g.list[0].nameKey]; return g.list[0]; }
    const list = g.list.map(it => {
      const v = it.v;
      return { item: it, label: versionText(v), audio: v.audio, res: v.res, cam: v.cam, ext: v.ext };
    });

    list.sort((a, b) => ((a.cam ? 1 : 0) - (b.cam ? 1 : 0)) || ((a.ext ? 1 : 0) - (b.ext ? 1 : 0)) || (audioRank(a.audio) - audioRank(b.audio)) || (b.res - a.res) || (a.item.order - b.item.order));
    const seen = {};
    list.forEach(v => {
      const label = v.label || 'Padrão';
      seen[label] = (seen[label] || 0) + 1;
      v.label = seen[label] > 1 ? label + ' (' + seen[label] + ')' : label;
    });
    const best = list[0].item, key = g.key;
    const cats = bare();
    let logo = '';
    let added = 0;
    let anyAdult = false;
    let backdrop = '';
    let plot = '';
    list.forEach(v => {
      const it = v.item;
      catListOf(it).forEach(c => { cats[c] = 1; });
      if (!logo && it.logo) logo = it.logo;
      if (!backdrop && it.backdrop) backdrop = it.backdrop;
      if (!plot && it.plot) plot = it.plot;
      if (it.added > added) added = it.added;
      if (it.adult) anyAdult = true;
    });
    const group = {
      kind: best.kind, key, id: best.id, name: best.v.base, logo, backdrop,
      cat: best.cat, cats, adult: anyAdult, added, order: best.order,
      rating: best.rating, year: best.year || best.v.year, genre: best.genre, plot, cast: best.cast,
      variants: list, sel: 0, twin: yearSplit[best.nameKey]   // twin: another title has the same name, from another year
    };
    // the version chosen by hand; without one, the version being watched (a stopping point and episodes belong to a version)
    const wanted = versionPref[key] || (list.find(v => chosen.has(v.item.key)) || { item: {} }).item.key;
    let used = usedAt(key), own = -1;
    list.forEach((v, n) => {
      if (wanted ? v.item.key === wanted : usedAt(v.item.key) > used) { own = n; used = usedAt(v.item.key); }
    });
    if (own !== -1) { group.sel = own; if (!wanted) picks.push([key, list[own].item.key]); }
    return group;
  });
  return { items: out, moves, picks };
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
  const back = ui.pinMode === 'unlock' ? 'set-pin' : 'set-pin-change';
  $('pin').classList.add('hidden');
  ui.pin = '';
  $(back).focus();
}
function renderPin() {
  const dots = $('pin-dots').children;
  for (let i = 0; i < dots.length; i++) dots[i].classList.toggle('on', i < ui.pin.length);
}
function pinDigit(digit) {
  if (ui.pin.length >= 4) return;
  ui.pin += digit;
  renderPin();
  if (ui.pin.length < 4) return;
  const typed = ui.pin;
  const again = msg => { $('pin-msg').textContent = msg; setTimeout(() => { ui.pin = ''; renderPin(); }, 350); };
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
  ['movies', 'series'].forEach(k => { if (ui.vodState[k].cat === CAT_ADULT) ui.vodState[k].cat = CAT_HOME; });
}

/* ---------- diagnostics: what the provider sends ---------- */

function redact(value) {

  const s = data.source || {};
  let text = JSON.stringify(value, (key, v) => {
    if (/^(username|password)$/i.test(key)) return '•••';
    return v;
  }, 2) || 'null';
  if (s.type !== 'xtream') text = text.replace(/(\w+:\/\/)[^/"\s]+[^"\s]*/g, '$1•••');   // an M3U list: its addresses can hold the login
  [s.username, s.password].forEach(secret => {
    if (secret) text = text.split(secret).join('•••').split(encodeURIComponent(secret)).join('•••');
  });
  return text;
}
/*
 * What the provider sends for a series (get_series_info), kept as field names with a short sample each, for
 * "Dados do provedor". Addresses are never copied: they can carry the user and password of the list.
 */
function fieldSample(value) {
  if (value === null || value === undefined || value === '') return '(vazio)';
  if (Array.isArray(value)) return '[' + value.length + (value.length === 1 ? ' item]' : ' itens]');
  if (typeof value === 'object') return '{ ' + Object.keys(value).slice(0, 12).join(', ') + ' }';
  const text = String(value);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^\/\//.test(text)) return '(endereço, oculto)';
  return text.length > 60 ? text.slice(0, 60) + '…' : text;
}
function fieldLines(obj, indent) {
  return Object.keys(obj || {}).slice(0, 40).map(k => indent + k + ': ' + fieldSample(obj[k]));
}
function seriesFields(name, res) {
  const eps = res.episodes || {}, seasons = Object.keys(eps), first = seasons.length && Array.isArray(eps[seasons[0]]) ? eps[seasons[0]][0] : null;
  let lines = ['Série: ' + name, '  campos da resposta: ' + Object.keys(res).join(', '),
    '  temporadas em "episodes": ' + seasons.length + ' · episódios: ' + seasons.reduce((n, k) => n + (Array.isArray(eps[k]) ? eps[k].length : 0), 0)];
  lines.push('  "info" (dados da série):'); lines = lines.concat(fieldLines(res.info, '    '));
  if (Array.isArray(res.seasons) && res.seasons[0]) { lines.push('  "seasons" (' + res.seasons.length + '), a primeira:'); lines = lines.concat(fieldLines(res.seasons[0], '    ')); }
  if (first) {
    lines.push('  primeiro episódio da temporada ' + seasons[0] + ':'); lines = lines.concat(fieldLines(first, '    '));
    if (first.info && typeof first.info === 'object') { lines.push('    "info" do episódio:'); lines = lines.concat(fieldLines(first.info, '      ')); }
  }
  return lines;
}
/*
 * "Analisar dados das séries": asks the provider for the details of a sample of series, one at a time, and counts
 * how often each optional field comes filled, so the owner can decide what is worth showing. Runs only when
 * asked; nothing is kept but the counts.
 */
const SURVEY_SIZE = 30;
function filled(v) { return !(v === null || v === undefined || v === '' || v === 0 || v === '0' || (Array.isArray(v) && !v.length)); }
function surveySeries() {
  if (ui.surveyBusy) return;
  const all = data.series.items.filter(i => !i.adult);
  if (!all.length || !data.source || data.source.type !== 'xtream') { toast('Só funciona com lista Xtream e séries carregadas'); return; }
  const step = Math.max(1, Math.floor(all.length / SURVEY_SIZE)), sample = [];
  for (let i = 0; i < all.length && sample.length < SURVEY_SIZE; i += step) sample.push(all[i]);
  const c = { series: 0, failed: 0, seasons: 0, eps: 0, trailer: 0, backdrop: 0, sOverview: 0, sCover: 0, sAir: 0, sVote: 0,
    plot: 0, image: 0, rating: 0, date: 0, subs: 0, dur: 0, added: 0 };
  ui.surveyBusy = true;
  const done = () => {
    ui.surveyBusy = false;
    const pct = (n, of) => fmt(n) + ' de ' + fmt(of) + (of ? ' (' + Math.round(n * 100 / of) + '%)' : '');
    ui.seriesSurvey = ['Amostra: ' + c.series + ' séries (' + c.failed + ' sem resposta), ' + fmt(c.seasons) + ' temporadas, ' + fmt(c.eps) + ' episódios',
      '  Série com trailer: ' + pct(c.trailer, c.series), '  Série com imagem de fundo: ' + pct(c.backdrop, c.series),
      '  Temporada com descrição: ' + pct(c.sOverview, c.seasons), '  Temporada com capa própria: ' + pct(c.sCover, c.seasons),
      '  Temporada com data de estreia: ' + pct(c.sAir, c.seasons), '  Temporada com nota: ' + pct(c.sVote, c.seasons),
      '  Episódio com sinopse: ' + pct(c.plot, c.eps), '  Episódio com imagem: ' + pct(c.image, c.eps),
      '  Episódio com nota: ' + pct(c.rating, c.eps), '  Episódio com data de estreia: ' + pct(c.date, c.eps),
      '  Episódio com legendas: ' + pct(c.subs, c.eps), '  Episódio com duração: ' + pct(c.dur, c.eps),
      '  Episódio com data em que entrou na lista: ' + pct(c.added, c.eps)];
    openDiag();
  };
  const next = index => {
    if (index >= sample.length) { done(); return; }
    if (index % 5 === 0) toast('Analisando séries… ' + index + ' de ' + sample.length, 4000);
    apiGet('get_series_info', '&series_id=' + encodeURIComponent(currentVariant(sample[index]).id)).then(res => {
      res = res || {}; const info = res.info || {};
      c.series++;
      if (filled(info.youtube_trailer)) c.trailer++;
      if (filled(info.backdrop_path)) c.backdrop++;
      (Array.isArray(res.seasons) ? res.seasons : []).forEach(sn => {
        c.seasons++;
        if (filled(sn.overview)) c.sOverview++;
        if (filled(sn.cover) || filled(sn.cover_big)) c.sCover++;
        if (filled(sn.air_date)) c.sAir++;
        if (filled(sn.vote_average)) c.sVote++;
      });
      const eps = res.episodes || {};
      Object.keys(eps).forEach(k => (Array.isArray(eps[k]) ? eps[k] : []).forEach(e => {
        const i = (e && e.info) || {};
        c.eps++;
        if (filled(i.plot)) c.plot++;
        if (filled(i.movie_image) || filled(i.cover_big)) c.image++;
        if (filled(i.rating)) c.rating++;
        if (filled(i.release_date) || filled(i.releasedate) || filled(i.air_date)) c.date++;
        if (filled(e.subtitles)) c.subs++;
        if (filled(i.duration_secs) || filled(i.duration)) c.dur++;
        if (filled(e.added)) c.added++;
      }));
    }).catch(() => { c.failed++; }).then(() => { timers.survey = setTimeout(() => next(index + 1), 250); });
  };
  next(0);
}
function openDiag() {
  const lines = [];
  const src = data.source || {};
  lines.push('Fonte: ' + (src.type === 'xtream' ? 'API do provedor (Xtream Codes)' : 'lista M3U'));
  if (ui.keys) lines.push('Teclas do controle liberadas: ' + (ui.keys.ok.length ? ui.keys.ok.join(', ') : 'nenhuma') + (ui.keys.no.length ? ' · recusadas ou ausentes: ' + ui.keys.no.join(', ') : '') + (ui.keys.error ? ' (' + ui.keys.error + ')' : ''));
  lines.push('Ao vivo: ' + (data.live.raw || []).length + ' canais do provedor, ' + data.live.items.length + ' na lista (agrupados)');
  lines.push('Com ícone: ' + (data.live.raw || []).filter(i => i.logo).length +
    ' · marcados como adulto: ' + (data.live.raw || []).filter(i => i.adult).length);
  ['movies', 'series'].forEach(k => {
    const lib = data[k];
    lines.push((k === 'movies' ? 'Filmes: ' : 'Séries: ') + (lib.loaded ? lib.items.length + ' (com capa: ' +
      lib.items.filter(i => i.logo).length + ', adulto: ' +
      lib.items.filter(i => i.adult).length + ', com data: ' +
      lib.items.filter(i => i.added).length + ') · do provedor: ' + (lib.raw || []).length +
      ', identificados pelo TMDB (id ou capa): ' + (lib.raw || []).filter(i => i.tmdb).length +
      ', títulos com mais de uma versão: ' + lib.items.filter(i => i.variants).length
      : 'ainda não carregado (abra a aba uma vez)'));
  });

  [['live', 'Ao vivo'], ['movies', 'Filmes'], ['series', 'Séries']].forEach(pair => {
    const lib = data[pair[0]];
    const rawList = lib.raw || [];
    if (!rawList.length) return;
    const byCat = bare();
    let byName = 0;
    let shown = 0;
    rawList.forEach(i => {
      if (!i.adult) return;
      let hit = false;
      catListOf(i).forEach(c => { if (ADULT_CAT_RE.test(c)) { byCat[c] = (byCat[c] || 0) + 1; hit = true; } });
      if (!hit) byName++;
    });
    lines.push('');
    lines.push('── ' + pair[1] + ': categorias tratadas como adultas ──');
    Object.keys(byCat).sort((a, b) => byCat[b] - byCat[a]).slice(0, 25).forEach(c => {
      lines.push('  ' + byCat[c] + '  ' + c); shown++;
    });
    if (byName) lines.push('  ' + byName + '  (pelo nome do item ou marca do provedor)');
    if (!shown && !byName) lines.push('  nenhuma');
    const groups = lib.items.filter(i => i.variants)
      .sort((a, b) => b.variants.length - a.variants.length).slice(0, 8);
    if (groups.length) {
      lines.push('── ' + pair[1] + ': maiores agrupamentos ──');
      groups.forEach(g => {
        lines.push('  ' + g.name + ' (' + g.variants.length + '): ' + g.variants.slice(0, 6).map(v => v.item.name + (g.kind === 'live' ? '' : ' · ' + v.label)).join(' | '));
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
   ['movie', 'filme (get_vod_streams)'], ['series', 'série (get_series)'], ['m3u', 'item da lista M3U']].forEach(pair => {
    if (data.sample[pair[0]]) { lines.push('── exemplo: ' + pair[1] + ' ──'); lines.push(redact(data.sample[pair[0]])); lines.push(''); }
  });
  $('diag-title').textContent = 'Dados do provedor';
  $('diag-hint').textContent = '▲ ▼ rolam · Voltar fecha · usuário e senha ficam ocultos';
  $('audit-body').classList.add('hidden');
  $('diag-body').classList.remove('hidden');
  if (ui.seriesSurvey) { lines.push(''); lines.push('—— Análise das séries (Ajustes → Analisar dados das séries) ——'); ui.seriesSurvey.forEach(l => { lines.push(l); }); }
  lines.push('');
  lines.push('—— Episódios: o que o provedor manda para uma série ——');
  if (ui.seriesFields) ui.seriesFields.forEach(l => { lines.push(l); });
  else lines.push('  Os episódios não vêm com o catálogo: o app pede série por série, quando a página dela abre.', '  Abra uma série e volte aqui para ver os campos que chegaram.');
  $('diag-body').textContent = lines.join('\n');
  $('diag-body').scrollTop = 0;
  $('diag').classList.remove('hidden');
}
function closeDiag() {
  const audit = $('diag-title').textContent === 'Histórico de erros';
  $('diag').classList.add('hidden');
  $(audit ? 'set-audit' : 'set-diag').focus();
}

/* ---------- channels grouped by quality ---------- */

// Groups quality/audio variants of a channel (4K, FHD, HD, SD, H265, subtitled) into one entry.
// Returns the keys that changed: [from, to] (see moveMarks). `before`: the list this one takes the place of.
function rebuildLive(before) {
  const raw = data.live.raw || [], moves = [];
  const kept = keptIn(liveStores());
  recent.forEach(k => kept.add(k)); reminders.forEach(r => kept.add(r.k)); kept.add((loadJson(LS_LAST, null) || {}).key);
  let named = false;
  kept.forEach(k => { if (String(k).slice(0, 2) === 'g:') named = true; });
  // a channel that is gone goes by its name to the one that took its place
  const there = new Set(), gone = bare();
  if (before) {
    raw.forEach(it => { if (kept.has(it.key)) there.add(it.key); });
    before.forEach(it => { if (kept.has(it.key) && !there.has(it.key)) { gone['g:' + normalize(P.parseQuality(it.name).base)] = it.key; named = true; } });
  }
  const done = items => { data.live.items = items; if (standIn()) moves.length = 0; moveChannels(moves); return moves; };
  if (!settings.group && !named) return done(raw);
  const groups = bare(), out = [];
  raw.forEach(it => {
    const q = P.parseQuality(it.name);
    const id = normalize(q.base);
    let g = groups[id];
    if (!g) {
      g = groups[id] = { base: q.base, key: 'g:' + id, list: [] };
      out.push(g);
    }
    g.list.push({ item: it, label: q.label, rank: q.rank, alt: q.alt, audio: q.audio === 'leg' ? 'leg' : '' });
  });
  const items = out.map(g => {
    g.list.sort((a, b) => {

      const pa = a.audio ? 1 : 0, pb = b.audio ? 1 : 0;
      return (pa - pb) || (b.rank - a.rank) || ((a.alt ? 1 : 0) - (b.alt ? 1 : 0)) || (a.label.length - b.label.length) || (a.item.order - b.item.order);
    });
    const best = g.list[0].item, key = g.key, wanted = qualityPref[key] || g.list.map(v => qualityPref[v.item.key]).find(Boolean);
    if (!settings.group || g.list.length === 1) {   // each entry on its own: what was the group's goes to the quality in use
      const one = g.list.some(v => v.item.key === wanted) ? wanted : best.key;
      if (kept.has(key)) moves.push([key, one]);
      if (gone[key]) moves.push([gone[key], one]);
      return best;
    }
    if (gone[key]) moves.push([gone[key], key]);
    const seen = {};
    g.list.forEach(v => {
      const label = v.label || 'Padrão';
      const id = v.audio + '|' + label;
      seen[id] = (seen[id] || 0) + 1;
      v.label = seen[id] > 1 ? label + ' (' + seen[id] + ')' : label;
    });
    let logo = '';
    const cats = bare();
    let anyAdult = false;
    g.list.forEach(v => { if (!logo && v.item.logo) logo = v.item.logo; catListOf(v.item).forEach(c => { cats[c] = 1; }); if (v.item.adult) anyAdult = true; });
    const group = {
      kind: 'live', key, id: best.id, name: g.base, logo,
      cat: best.cat, cats, epgId: best.epgId, order: best.order, adult: anyAdult,
      variants: g.list, sel: 0
    };
    g.list.forEach((v, n) => {
      if (wanted && v.item.key === wanted) group.sel = n;
      if (kept.has(v.item.key)) moves.push([v.item.key, key]);
    });
    return group;
  });
  return done(settings.group ? items : raw);
}
// What the provider's name says about a version: audio, resolution, extras ("Legendado · FHD · HDR").
function versionText(v) {
  const parts = [];
  if (!v) return '';
  if (v.audio === 'leg') parts.push('Legendado');
  else if (v.audio === 'dub') parts.push('Dublado');
  else if (v.audio === 'dual') parts.push('Dual áudio');
  if (v.res === 4) parts.push('4K'); else if (v.res === 3) parts.push('FHD'); else if (v.res === 2) parts.push('HD'); else if (v.res === 0) parts.push('SD');
  if (v.dv) parts.push('Dolby Vision');
  if (v.hdr) parts.push('HDR');
  if (v.ext) parts.push('Estendida');
  if (v.cam) parts.push('Cinema');
  return parts.join(' · ');
}
function currentVariant(item) { return item && item.variants ? item.variants[item.sel].item : item; }
function variantLabel(item) {
  if (!item || !item.variants) return '';
  const v = item.variants[item.sel];
  return v.label + (v.audio === 'leg' ? ' LEG' : '');
}
function hasBothAudios(item) {
  let plain = false, leg = false;
  item.variants.forEach(v => { if (v.audio === 'leg') leg = true; else plain = true; });
  return plain && leg;
}

// Dubbed/subtitled is a per-channel choice.
function toggleLiveAudio(item) {
  if (!item || !item.variants) return;
  const cur = item.variants[item.sel];
  const want = cur.audio === 'leg' ? '' : 'leg';
  let best = -1, bestScore = Infinity;
  item.variants.forEach((v, n) => {
    if (v.audio !== want) return;
    const score = (v.label === cur.label ? 0 : 10) + Math.abs(v.rank - cur.rank) + (v.alt ? 0.5 : 0);
    if (score < bestScore) { bestScore = score; best = n; }
  });
  if (best === -1) return;

  setVariant(item, best);
  toast(want === 'leg' ? 'Legendado · ' + item.variants[best].label : 'Dublado · ' + item.variants[best].label);
}
function qualityChipsHtml(item, cls) {
  const audio = item.variants[item.sel].audio;
  let html = item.variants.map((v, n) => {
    if (v.audio !== audio) return '';
    return '<button class="' + cls + (n === item.sel ? ' active' : '') + '" data-focusable data-variant="' + n + '">' +
      escapeHtml(v.label) + '</button>';
  }).join('');
  if (hasBothAudios(item)) {
    html += '<button class="' + cls + ' audio' + (audio === 'leg' ? ' on' : '') + '" data-focusable data-audio="1">' +
      (audio === 'leg' ? ic('check', true) + 'Legendado' : 'Legendado') + '</button>';
  }
  return html;
}

function setVariant(item, index) {
  if (!item || !item.variants || !item.variants[index]) return;
  const changed = item.sel !== index;
  item.sel = index;
  qualityPref[item.key] = item.variants[index].item.key;
  saveJson(LS_QUALITY, qualityPref);
  refreshQualityUi(item);
  if (changed && player.item === item) playItem(item, { full: player.full, list: player.list });
}
function refreshQualityUi(item) {
  const row = findRow($('live-chans'), item.key);
  const badge = row && row.querySelector('.q');
  if (badge) badge.textContent = variantLabel(item);
  if (ui.focusedLive === item) renderQualityChips(item);
}
function renderQualityChips(item) {
  const box = $('info-quals');
  box.__last = null;
  if (!item || !item.variants) { setHtml(box, ''); box.classList.add('hidden'); return; }
  const hadAudioFocus = document.activeElement && document.activeElement.parentNode === box && document.activeElement.hasAttribute('data-audio');
  const hadFocus = document.activeElement && document.activeElement.parentNode === box;
  setHtml(box, qualityChipsHtml(item, 'qchip'));
  box.classList.remove('hidden');
  if (hadFocus) {
    const again = hadAudioFocus ? box.querySelector('[data-audio]') : box.querySelector('.active');
    if (again) again.focus();
  }
}

/* ---------- categories ---------- */

let indexCache = [];
function sortKey(it) {

  return it.sk || (it.sk = (it.norm || (it.norm = normalize(it.name))).replace(/\d+/g, d => ('000000' + d).slice(-7)));
}

// After a list swap, release indexes (and with them the old catalogues).
function dropStaleIndexes() {
  indexCache = indexCache.filter(e => e.src === data.live.items || e.src === data.movies.items || e.src === data.series.items);
}
/*
 * Catalogue index, built once per list and sort mode: sorted items, visible and
 * adult items, items per category and a key map. Nothing else should scan the
 * whole catalogue.
 */
function indexOrder() {
  return settings.sort === 'az'
    ? (a, b) => a.sk < b.sk ? -1 : (a.sk > b.sk ? 1 : a.order - b.order)
    : (a, b) => a.order - b.order;
}
function indexStart(items, sorted) {
  return { src: items, mode: settings.sort, sorted, visible: [], adult: [], cats: bare(), catOrder: [], byKey: bare(), hasAdded: false, newest: null, seen: bare() };
}
// Indexes positions [from, to) of the list (category order) and of its sorted copy (everything else).
function indexRange(idx, from, to) {
  const items = idx.src, sorted = idx.sorted, seen = idx.seen;
  for (let j = from; j < to; j++) {
    const it = items[j];
    idx.byKey[it.key] = it;
    if (it.adult) continue;
    const names = it.cats ? Object.keys(it.cats) : [it.cat];
    for (let n = 0; n < names.length; n++) if (!seen[names[n]]) { seen[names[n]] = 1; idx.catOrder.push(names[n]); }
  }
  for (let k = from; k < to; k++) {
    const item = sorted[k];
    if (item.adult) { idx.adult.push(item); continue; }
    idx.visible.push(item);
    if (item.added) idx.hasAdded = true;
    const cats = item.cats ? Object.keys(item.cats) : [item.cat];
    for (let q = 0; q < cats.length; q++) (idx.cats[cats[q]] || (idx.cats[cats[q]] = [])).push(item);
  }
}
function indexFinish(idx) {
  idx.seen = null;
  idx.catSorted = settings.sort === 'az' ? idx.catOrder.slice().sort(compareNames) : idx.catOrder;
  indexCache = indexCache.filter(e => e.src !== idx.src).slice(-4);
  indexCache.push(idx);
  return idx;
}
function indexOf(items) {
  for (let c = 0; c < indexCache.length; c++) {
    if (indexCache[c].src === items && indexCache[c].mode === settings.sort) return indexCache[c];
  }
  return null;
}
function getIndex(items) {
  const ready = indexOf(items);
  if (ready) return ready;
  const sorted = items.slice();
  if (settings.sort === 'az') for (let i = 0; i < sorted.length; i++) sortKey(sorted[i]);
  sorted.sort(indexOrder());
  const idx = indexStart(items, sorted);
  indexRange(idx, 0, items.length);
  return indexFinish(idx);
}
// Merge sort that never blocks: short runs sorted natively, then merged in slices.
async function sortSliced(list, order) {
  const RUN = 1024;
  let runs = [];
  for (let i = 0; i < list.length; i += RUN) { runs.push(list.slice(i, i + RUN).sort(order)); await pause(); }
  while (runs.length > 1) {
    const merged = [];
    for (let r = 0; r < runs.length; r += 2) {
      const a = runs[r], b = runs[r + 1];
      if (!b) { merged.push(a); continue; }
      const out = new Array(a.length + b.length);
      let x = 0, y = 0, o = 0, since = performance.now();
      while (x < a.length && y < b.length) {
        out[o++] = order(a[x], b[y]) <= 0 ? a[x++] : b[y++];
        if ((o & 255) === 255 && performance.now() - since > SLICE_MS) { await pause(); since = performance.now(); }
      }
      while (x < a.length) out[o++] = a[x++];
      while (y < b.length) out[o++] = b[y++];
      merged.push(out);
    }
    runs = merged;
  }
  return runs[0] || [];
}
function bucketOf(map, kind) { return kind === 'live' ? map.live : (kind === 'movies' ? map.movie : map.series); }

// "Continuar": what was started, but for the titles taken out of there by hand (`h`). Their stopping point stays, so the
// title page still offers to go on, and watching the title again (saveResume writes a new record) brings it back.
function continuing(idx, kind) { const map = bucketOf(resume, kind) || {}; return pickByKeys(idx, map).filter(it => !map[it.key].h); }
function dropContinue(item) {
  const rec = (item.kind === 'movie' ? resume.movie : resume.series)[item.key];
  if (!rec) return;
  rec.h = 1;
  saveJson(LS_RESUME, resume);
  toast('"' + item.name + '" saiu de Continuar');
  listsChanged(item.kind === 'movie' ? 'movies' : 'series');
}

/*
 * "Episódios novos das suas séries": the user's series (see mySeries) with an episode that came in the last EP_NEW and was
 * not watched. The list says only when a series changed; which
 * episodes are new comes with get_series_info, asked for in the background, one series at a time, only for those that
 * changed lately and again only when they change (it opens no stream).
 */
const newEps = Object.create(null);   // series key -> { a: the change it was asked for, e: ids of its new episodes }
// A favourite or one in "Assistir depois"; and one begun or with a watched episode, unless it was taken out of "Continuar" by
// hand: what is not to be continued is not to be suggested again (the owner's rule, 30 Dec 2026). Watching it brings it back.
function mySeries(idx) {
  const mine = Object.assign({}, later.series, favs.series), left = key => !!resume.series[key] && !!resume.series[key].h;
  Object.keys(resume.series).forEach(key => { if (!left(key)) mine[key] = 1; });
  Object.keys(seen).forEach(key => { if (!left(key) && !isEmpty(seen[key].e)) mine[key] = 1; });
  return pickByKeys(idx, mine);
}
function isEmpty(o) { for (const k in o) return false; return true; }
function withNewEps(idx) {
  const since = Date.now() / 1000 - EP_NEW;   // the app may stay open for days
  return mySeries(idx).filter(it => it.added > since && newEps[it.key] && newEps[it.key].e.some(id => !isSeen(it.key, id))).sort((a, b) => b.added - a.added);
}
function findNewEps() { clearTimeout(timers.newEps); timers.newEps = setTimeout(askNewEps, 4000); }
async function askNewEps() {
  const lib = data.series, run = ui.newEpsRun = (ui.newEpsRun || 0) + 1;
  if (!lib.loaded || !data.source || data.source.type !== 'xtream') return;
  const since = Date.now() / 1000 - EP_NEW, due = mySeries(getIndex(lib.items)).filter(it => it.added > since && (newEps[it.key] || {}).a !== it.added)
    .sort((a, b) => b.added - a.added).slice(0, 40);
  let found = false;
  for (const it of due) {
    while (document.hidden || Date.now() - (ui.lastKey || 0) < 1500) await new Promise(done => setTimeout(done, 1500));   // never in the way of the remote
    if (ui.newEpsRun !== run || data.series !== lib) return;
    try {
      const eps = [].concat(...Object.values(episodesOf(await apiGet('get_series_info', '&series_id=' + encodeURIComponent(currentVariant(it).id)))));
      newEps[it.key] = { a: it.added, e: eps.filter(e => e.added > since).map(e => e.id) };
      if (newEps[it.key].e.length) found = true;
    } catch (e) { /* asked again the next time */ }
  }
  if (found && data.series === lib) listsChanged('series');
}

function pickByKeys(idx, map) {
  const out = [];
  if (!map) return out;
  Object.keys(map).forEach(key => { const it = idx.byKey[key]; if (it && !it.adult) out.push(it); });
  return out;
}

// Last channels watched, newest first. Adult channels never enter this list.
function recentChannels(idx) {
  const out = [];
  for (let i = 0; i < recent.length; i++) { const it = idx.byKey[recent[i]]; if (it && !it.adult) out.push(it); }
  return out;
}
function noteRecent(item) {
  if (!item || item.adult || recent[0] === item.key) return;
  recent = [item.key].concat(recent.filter(k => k !== item.key)).slice(0, RECENT_MAX);
  saveJson(LS_RECENT, recent);
  if (ui.tab === 'live' && !player.full && ui.live.cat !== CAT_RECENT) patchCats('live');
}

function buildCats(items, kind) {
  const idx = getIndex(items);
  let order = idx.catSorted;
  const favCount = pickByKeys(idx, bucketOf(favs, kind)).length;
  const contCount = kind !== 'live' ? continuing(idx, kind).length : 0, epsCount = kind === 'series' ? withNewEps(idx).length : 0;
  const cats = kind !== 'live' ? [{ name: CAT_HOME, count: '' }] : [];
  if (kind !== 'live' && contCount) cats.push({ name: CAT_CONT, count: contCount });
  if (epsCount) cats.push({ name: CAT_EPS, count: epsCount });
  if (kind !== 'live') cats.push({ name: CAT_LATER, count: pickByKeys(idx, bucketOf(later, kind)).length });
  cats.push({ name: CAT_FAV, count: favCount });
  if (kind === 'live') {
    cats.unshift({ name: CAT_GUIDE, count: '' });
    const seenLately = recentChannels(idx).length;
    if (seenLately) cats.push({ name: CAT_RECENT, count: seenLately });
  }
  if (kind !== 'live') {

    if (idx.hasAdded) cats.push({ name: CAT_NEW, count: Math.min(NEW_LIMIT, idx.visible.length) });
    order.filter(name => RELEASE_CAT_RE.test(name))
      .forEach(name => { cats.push({ name, count: idx.cats[name].length }); });
    order = order.filter(name => !RELEASE_CAT_RE.test(name));
  }
  cats.push({ name: CAT_ALL, count: idx.visible.length });
  order.forEach(name => { cats.push({ name, count: idx.cats[name].length }); });
  if (ui.adultUnlocked && idx.adult.length) cats.push({ name: CAT_ADULT, count: idx.adult.length });
  if (kind !== 'live' && !data[kind].loaded) cats.forEach(c => { c.count = ''; });   // not here yet: no number to give
  return cats;
}

const catCount = cat => cat.count === '' ? '' : fmt(cat.count);
function catRowHtml(cat, active) {
  return '<button class="cat' + (cat.name === active ? ' active' : '') + '" data-focusable data-cat="' + escapeHtml(cat.name) + '"><span class="c-name">' + catMenu(cat.name) +
    '</span><span class="c-count">' + catCount(cat) + '</span></button>';
}
// The categories already on screen with today's numbers: the text of the counts that changed, and a category that
// appears or goes ("Continuar assistindo", "Canais recentes"). The column stays where it is scrolled.
function patchCats(which) {
  const isLive = which === 'live', box = $(isLive ? 'live-cats' : 'vod-cats');
  if (!box.firstElementChild || !isVisible(box) || !box.__pitch) { renderCats(which); return; }
  const kind = isLive ? 'live' : ui.vod.kind, active = isLive ? ui.live.cat : ui.vodState[kind].cat;
  const cats = buildCats(data[kind].items, kind), first = box.__first || 0, topRow = box.children[first];
  const had = document.activeElement && document.activeElement.parentNode === box;
  const touched = patchList(box, cats, cat => catRowHtml(cat, active), 'data-cat', cat => cat.name);
  cats.forEach((cat, i) => {
    const row = box.children[i], n = row.lastElementChild, text = catCount(cat);
    if (n.textContent !== text) n.textContent = text;
    row.classList.toggle('active', cat.name === active);
  });
  if (!touched) return;
  const at = first ? Math.max(0, Array.prototype.indexOf.call(box.children, topRow)) : 0;
  fitRows(box, CAT_PITCH, CAT_MARKS[box.id], false, true);   // a list shorter than the column grows and shrinks with its rows
  box.__first = Math.max(0, Math.min(at, cats.length - (box.__rows || 1))); box.scrollTop = box.__first * box.__pitch;
  rowMarks(box);
  if (had && document.activeElement.parentNode !== box) focusZone(zoneName(box));
}
function renderCats(which) {
  const isLive = which === 'live';
  const box = $(isLive ? 'live-cats' : 'vod-cats');
  const items = isLive ? data.live.items : data[ui.vod.kind].items;
  const active = isLive ? ui.live.cat : ui.vodState[ui.vod.kind].cat;
  const focusedCat = (document.activeElement && document.activeElement.parentNode === box)
    ? document.activeElement.getAttribute('data-cat') : null;
  setHtml(box, buildCats(items, isLive ? 'live' : ui.vod.kind).map(cat => catRowHtml(cat, active)).join(''));
  box.__last = null;
  // whole rows only, with the arrows; the list opens on the chosen category (or on the focused one)
  if (isVisible(box)) {
    box.__above = null; box.__below = null;
    fitRows(box, CAT_PITCH, CAT_MARKS[box.id], false, true);
    const chosen = box.querySelector('.active');
    if (chosen) snapRows(box, Array.prototype.indexOf.call(box.children, chosen), box.__pitch);
  } else drawnUnseen();
  if (focusedCat !== null) {
    const again = box.querySelector('[data-cat="' + cssEscape(focusedCat) + '"]') || box.querySelector('.cat');
    if (again) again.focus();
  }
}

// The n most recently added items, newest first, in one pass (no sort of the whole list).
function newestOf(list, n) {
  const top = [];
  let min = 0;
  for (let i = 0; i < list.length; i++) {
    const added = list[i].added;
    if (!added || (top.length === n && added <= min)) continue;
    let k = top.length;
    while (k > 0 && top[k - 1].added < added) k--;
    top.splice(k, 0, list[i]);
    if (top.length > n) top.pop();
    min = top[top.length - 1].added;
  }
  return top;
}
/*
 * Builds the index of a freshly loaded list in the background, so the first
 * visit to its tab finds it ready: sort keys in slices, then the index itself.
 */
async function warmIndex(items) {
  const current = () => (items === data.movies.items || items === data.series.items) && !indexOf(items);
  const mode = settings.sort;
  await sliced(items, sortKey);
  const sorted = await sortSliced(items, indexOrder());
  if (!current() || settings.sort !== mode) return;
  const idx = indexStart(items, sorted);
  for (let from = 0; from < items.length; from += 1500) {
    indexRange(idx, from, Math.min(from + 1500, items.length));
    await pause();
    if (!current() || settings.sort !== mode) return;
  }
  idx.newest = newestOf(idx.visible, NEW_LIMIT);
  indexFinish(idx);
}

function filterItems(items, cat, query, kind) {
  const idx = getIndex(items);
  const q = normalize(query).replace(/\s+/g, ' ').trim();
  if (cat === CAT_ADULT && !ui.adultUnlocked) cat = CAT_ALL;
  if (cat === CAT_HOME) cat = CAT_ALL;

  if (q) return searchItems(cat === CAT_ADULT ? idx.adult : idx.visible, q);
  if (cat === CAT_ADULT) return idx.adult;
  if (cat === CAT_ALL) return idx.visible;
  if (cat === CAT_NEW) {
    return idx.newest || (idx.newest = newestOf(idx.visible, NEW_LIMIT));
  }
  if (cat === CAT_RECENT) return recentChannels(idx);
  if (cat === CAT_FAV) {
    return pickByKeys(idx, bucketOf(favs, kind)).sort(settings.sort === 'az'
      ? (a, b) => sortKey(a) < sortKey(b) ? -1 : (sortKey(a) > sortKey(b) ? 1 : 0)
      : (a, b) => a.order - b.order);
  }
  if (cat === CAT_LATER) {
    const map = bucketOf(later, kind);
    return pickByKeys(idx, map).sort((a, b) => map[b.key] - map[a.key]);
  }
  if (cat === CAT_CONT) {
    const map = bucketOf(resume, kind) || {};
    return continuing(idx, kind).sort((a, b) => ((map[b.key] || {}).t || 0) - ((map[a.key] || {}).t || 0));
  }
  if (cat === CAT_EPS) return withNewEps(idx);
  return idx.cats[cat] || [];
}

// Only letters and digits, one space between words: "Homem-Aranha:" and "homem aranha" are the same search.
const NOT_WORD = /[^\p{L}\p{N}]+/gu;
function words(text) { return normalize(text).replace(NOT_WORD, ' ').trim(); }
// Accent-, case- and punctuation-insensitive, any word order; prefix matches first, then word-start, then the rest.
function searchItems(pool, q) {
  const plain = words(q), tokens = plain.split(' ');
  const first = [], word = [], rest = [];
  if (!plain) return first;
  for (let i = 0; i < pool.length; i++) {
    const it = pool[i];
    const n = it.norm || (it.norm = normalize(it.name));
    let ok = true;
    for (let t = 0; t < tokens.length; t++) if (!n.includes(tokens[t]) && it.year !== tokens[t]) { ok = false; break; }   // "duna 2021": the year is not in the name
    if (!ok) continue;
    if (n.startsWith(tokens[0]) && (tokens.length === 1 || words(n).startsWith(plain))) first.push(it);
    else if (n.includes(' ' + tokens[0])) word.push(it);
    else rest.push(it);
  }
  return first.concat(word, rest);
}

/* ---------- live TV: channel list ---------- */

// imgur answers a deleted logo with a 161x81 "removed" picture instead of an error
function logoGone(img) { return img.naturalWidth === 161 && img.naturalHeight === 81; }
function logoImg(url, attr) {
  return '<img decoding="async" data-auto' + (isImgurHost(url) ? '="gone"' : '') + ' ' + attr + '="' + escapeHtml(url) + '" alt="">';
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
  const box = $('live-chans');
  const hadFocus = keepFocus && document.activeElement && document.activeElement.parentNode === box;
  const focusedKey = hadFocus ? document.activeElement.getAttribute('data-key') : null;
  ui.live.list = filterItems(data.live.items, ui.live.cat, ui.live.query, 'live');
  const oldTop = box.__win ? box.__win.top : 0;
  winSetup(box, ui.live.list, chanHtml, { rowH: 86 });
 
  liveCount();
  $('live-empty').classList.toggle('hidden', ui.live.list.length > 0);
  $('live-empty').textContent = ui.live.cat === CAT_FAV && !ui.live.query
    ? 'Nenhum favorito ainda. Segure OK em um canal para favoritar.' : 'Nenhum canal aqui.';
  if (hadFocus) {
    let again = focusedKey && ensureLiveRendered(liveByKey(focusedKey), oldTop);
    if (!again) again = box.querySelector('.chan');
    if (again) again.focus(); else focusZone('live-cats');
  }
}
// Over the channels: the category on the left, how many on the right.
function liveCount() {
  const n = ui.live.list.length;
  const searching = !!ui.live.query.trim();
  setHtml($('live-count'), '<span class="cl-cat">' + (searching ? 'Busca em todos os canais' : (ui.live.cat === CAT_ALL ? 'Todos os canais' : catHtml(ui.live.cat))) +
    '</span><span class="cl-n">' + fmt(n) + (searching ? (n === 1 ? ' resultado' : ' resultados') : (n === 1 ? ' canal' : ' canais')) + '</span>');
}

/*
 * Windowed ("virtual") list with fixed rows. The box always shows a whole number
 * of rows: its height is split into `rows` equal rows (--row-h) and it only
 * ever scrolls by whole rows (w.top), so no item is cut in half. Only about
 * three screens of items stay in the DOM; the rows removed above are replaced
 * by a ::before spacer (--win-h). Padding on the scroll box must not be used
 * for that: a flex item never shrinks below its own padding, so the box would
 * outgrow the screen.
 *   want.rows  fixed number of rows (poster grid; the columns follow from it, unless `want.cols` says how many)
 *   want.rowH  approximate row height (lists; the number of rows follows)
 *   want.extra what a poster needs besides its cover, want.gap the space between the columns, want.fill how many
 *              screens of items are written at first (the search is written again with every letter: one)
 */
const WIN_BOTTOM = 14;     // space kept between the last row and the bottom of the screen
const POSTER_EXTRA = 16;   // height a poster needs besides its cover: its margins
function winSetup(box, list, html, want) {
  let cols = +box.getAttribute('data-cols') || 1;
  let room = Math.floor((box.parentNode.getBoundingClientRect().bottom - box.getBoundingClientRect().top) / uiScale()) - WIN_BOTTOM;
  if (!(room > 100)) { room = 900; drawnUnseen(); }
  const rows = want.rows || Math.max(1, Math.round(room / want.rowH));
  const pitch = Math.floor(room / rows);
  if (want.rows && box.clientWidth > 300) {
    // as many columns as keep the covers close to 2:3
    const gap = want.gap || 18, coverW = (pitch - (want.extra || POSTER_EXTRA)) * 2 / 3;
    cols = want.cols || Math.max(3, Math.round((box.clientWidth - 16 + gap) / (coverW + gap)));
    box.setAttribute('data-cols', cols);
    box.style.gridTemplateColumns = 'repeat(' + cols + ', 1fr)';
  }
  box.style.setProperty('--row-h', pitch + 'px');
  box.style.height = list.length ? (pitch * rows) + 'px' : '0px';
  // rows added or removed per step: one for the poster grid (a row is a lot of markup), half a screen for lists
  const step = want.rows ? 1 : Math.ceil((rows + 1) / 2);
  const keep = Math.ceil((rows + 1) * 3 / step) * step;   // about three screens stay in the DOM
  const first = (rows + 1) * (want.fill || 2) * cols;
  const w = box.__win = { list, html, cols, rows, pitch, chunk: step * cols, max: keep * cols, first, start: 0, end: 0, top: 0 };
  setHtml(box, '');
  box.__last = null;
  winPad(box);
  box.scrollTop = 0;
  if (!box.__snap) { box.__snap = true; box.addEventListener('scroll', () => { winSnap(box); }); }
  while (w.end - w.start < first && winAppend(box)) { /* fill two screens */ }
  loadCovers(box, 0, (rows + 1) * cols);
  const marks = WIN_MARKS[box.id];
  if (marks) {
    if (!list.length) clearRowMarks(box, marks);
    else {
      if (box.id === 'vod-grid') placeVodMarks(box, $('vod-title').offsetTop);
      else if (box.id === 'sr-grid') box.__marks = marks;   // their place is in the CSS
      else placeMarks(box, marks, pitch * rows + 2 * ROW_PAD - ROW_GAP, 22);
      box.__above = null; box.__below = null; winMarks(box);
    }
  }
}
// The same windowed list with other items (see patchList): the part in the DOM is patched in place, the scroll
// row stays. False when it cannot be (nothing before or after, or the rows on screen are gone): draw it whole.
// `same(old, new)`: whether two items with one key look alike (a list loaded again brings new objects).
function winPatch(box, list, same) {
  const w = box.__win;
  if (!w || !w.list.length || !list.length || !box.firstElementChild) return false;
  if (list === w.list) return true;
  const top = Math.min(w.top, Math.max(0, Math.ceil(list.length / w.cols) - w.rows));
  if (top * w.cols < w.start) return false;
  const end = Math.min(list.length, Math.max(w.end === w.list.length ? w.end + w.cols : w.end, w.start + w.first));
  const part = list.slice(w.start, end);
  if (same) {
    const old = new Map(w.list.slice(w.start, w.end).map(it => [it.key, it]));
    part.forEach(it => { const o = old.get(it.key), el = o && !same(o, it) && findRow(box, it.key); if (el) el.remove(); });
  }
  patchList(box, part, w.html);
  w.list = list; w.end = end; w.top = top;
  box.scrollTop = top * w.pitch;
  winMarks(box);
  const at = top * w.cols - w.start;
  loadCovers(box, at - w.cols, at + (w.rows + 1) * w.cols);
  return true;
}
function winPad(box) {
  const w = box.__win;
  if (w && w.start > 0) { box.style.setProperty('--win-h', (w.start / w.cols * w.pitch) + 'px'); box.classList.add('win-on'); }
  else box.classList.remove('win-on');
}
// Keeps the box on a whole row, whatever else tried to scroll it.
function winSnap(box) {
  const w = box.__win;
  if (!w) return;
  const y = w.top * w.pitch;
  if (box.scrollTop !== y) box.scrollTop = y;
}
// Scrolls by whole rows so the item at `index` is visible; a far jump centres it.
function winScroll(box, index) {
  const w = box.__win;
  const row = Math.floor(index / w.cols);
  let top = w.top;
  if (row < top - 1 || row > top + w.rows) top = row - Math.floor((w.rows - 1) / 2);
  else if (row < top) top = row;
  else if (row > top + w.rows - 1) top = row - w.rows + 1;
  const last = Math.max(0, Math.ceil(w.list.length / w.cols) - w.rows);
  w.top = Math.max(0, Math.min(last, top));
  box.scrollTop = w.top * w.pitch;
  winMarks(box);
}
function winAppend(box) {
  const w = box.__win;
  if (!w || w.end >= w.list.length) return false;
  const slice = w.list.slice(w.end, w.end + w.chunk);
  addHtml(box, 'beforeend', slice.map(w.html).join(''));
  w.end += slice.length;
  if (w.end - w.start > w.max) {
    for (let i = 0; i < w.chunk; i++) box.removeChild(box.firstChild);
    w.start += w.chunk; winPad(box);
  }
  return true;
}
function winPrepend(box) {
  const w = box.__win;
  if (!w || !w.start) return false;
  const n = Math.min(w.chunk, w.start);
  addHtml(box, 'afterbegin', w.list.slice(w.start - n, w.start).map(w.html).join(''));
  w.start -= n;
  winPad(box);
  if (w.end - w.start > w.max) {
    let drop = Math.min(w.chunk, w.end - w.start - w.chunk);
    drop -= drop % w.cols;
    for (let i = 0; i < drop; i++) box.removeChild(box.lastChild);
    w.end -= drop;
  }
  return true;
}

// Makes sure the item at `index` is in the DOM, jumping the window if it is far away.
function winEnsure(box, index) {
  const w = box.__win;
  if (!w || index < 0 || index >= w.list.length) return;
  if (index >= w.start && index < w.end) return;
  if (index >= w.end && index < w.end + w.chunk * 2) { while (w.end <= index && winAppend(box)) { /* extend down to it */ } return; }
  if (index < w.start && index >= w.start - w.chunk) { winPrepend(box); return; }

  const edge = (w.rows + 1) * w.cols;
  const start = Math.max(0, Math.floor((index - edge) / w.chunk) * w.chunk);
  setHtml(box, '');
  box.__last = null;
  w.start = w.end = start;
  winPad(box);
  const until = Math.min(w.list.length, index + edge + 1);
  while (w.end < until && winAppend(box)) { /* fill around it */ }
}
// Brings an item into the DOM and into view. `top` keeps the previous scroll row when the item is still visible from it.
function winShow(box, index, top) {
  const w = box.__win;
  if (!w || index < 0) return;
  winEnsure(box, index);
  if (top != null) w.top = top;
  winScroll(box, index);
  const pos = index - w.start, edge = (w.rows + 1) * w.cols;
  if (w.end < w.list.length && pos >= (w.end - w.start) - edge) winAppend(box);
  loadCovers(box, index - w.start - edge, index - w.start + edge + w.cols);
}

function winOnFocus(box, el) {
  const w = box.__win;
  if (!w) return;
  const was = w.top;
  let pos = Array.prototype.indexOf.call(box.children, el);
  if (pos === -1) return;
  const edge = (w.rows + 1) * w.cols;
  if (w.end < w.list.length && pos >= (w.end - w.start) - edge) { winAppend(box); pos = Array.prototype.indexOf.call(box.children, el); }
  else if (w.start > 0 && pos < edge) { winPrepend(box); pos = Array.prototype.indexOf.call(box.children, el); }
  loadCovers(box, pos - edge, pos + edge + w.cols);
  winScroll(box, w.start + pos);
  const step = w.top - was;
  if (Math.abs(step) !== 1) return;
  const more = box.__glide ? 1 : 0, first = Math.min(was, w.top) - more, last = Math.max(was, w.top) + w.rows + more;   // one row more while a step is still on its way
  glideRows(box, first * w.cols - w.start, last * w.cols - w.start, step * w.pitch);
}
/*
 * A list that moves by a step slides (the owner's request, 29 Dec 2026, after the rows of covers and the episodes): the
 * rows of "Início", the covers of a category, the channels, the search, the guide of the favourites. The list itself is
 * put in its new place at once, as always: scrolling, focus and measures know nothing of this. Only what is on screen
 * is then drawn from where it was to where it is, by a transform the compositor runs alone. A step that comes while the
 * last one is still on its way starts from where things are seen. Anything but a step (another category, going back to
 * the top, coming back from the video) does not slide.
 * With the arrow held there is a step every tenth of a second. A TV that cannot keep up (three steps in a row whose next
 * frame came more than GLIDE_LATE after them) stops sliding while the arrow is held, for GLIDE_REST: speed first. It then
 * tries again, because what was slow may have been a list being read at the start.
 *   moves: [element, dx, dy, apart]: how far from its place it was seen; `apart`: a piece with a way of its own
 */
const GLIDE_LATE = 60, GLIDE_REST = 10 * 60 * 1000;
let glideLate = 0, glideOff = 0;   // late frames in a row; until when a held list does not slide
let GLIDE = 220;   // ms; 0: nothing slides (the tests that measure places)
const glides = () => GLIDE > 0 && !(keyRepeat && Date.now() < glideOff);
const GLIDE_CURVE = 'cubic-bezier(.25, .6, .3, 1)';   // the one of the rows of covers (CSS: .strip)
function glide(box, moves, done) {
  const was = box.__glide, far = (d, left) => Math.max(-1.5 * Math.abs(d), Math.min(1.5 * Math.abs(d), d + left));
  let x = 0, y = 0;
  clearTimeout(box.__glideEnd); box.__glide = null;
  if (was) {
    const one = was.find(m => m.el.isConnected && !m.apart);
    if (one) { const at = new DOMMatrixReadOnly(getComputedStyle(one.el).transform); x = at.m41; y = at.m42; }
    was.forEach(m => m.run.cancel());
  }
  if (!glides()) { if (done) done(); return; }
  if (keyRepeat) {
    const t = performance.now();
    requestAnimationFrame(() => {
      glideLate = performance.now() - t > GLIDE_LATE ? glideLate + 1 : 0;
      if (glideLate >= 3) { glideLate = 0; glideOff = Date.now() + GLIDE_REST; }
    });
  }
  const how = keyRepeat ? { duration: 100, easing: 'linear' } : { duration: GLIDE, easing: GLIDE_CURVE };   // with the arrow held the list keeps up with the cursor
  const now = box.__glide = moves.map(([el, dx, dy, apart]) => ({ el, apart, run: el.animate([
    { transform: 'translate(' + (apart ? dx : far(dx, x)) + 'px,' + (apart ? dy : far(dy, y)) + 'px)' }, { transform: 'translate(0,0)' }], how) }));
  box.__glideEnd = setTimeout(() => { if (box.__glide === now) box.__glide = null; if (done) done(); setTimeout(endGlide, 600, now); }, how.duration + 40);
}
function endGlide(moves) { moves.forEach(m => { if (m.run.playState !== 'finished') m.run.cancel(); }); }   // see nudge
/*
 * The engines of 2020 and 2021 wait for ever for the first picture of an animation whose element went away just as it began (a
 * list left at once in the middle of a slide, a title page opened and closed), and draw the page 60 times a second meanwhile,
 * for nothing, until the app is closed. Another animation that begins makes them forget it, as long as it was cancelled: they
 * do that by themselves to the ones of the CSS, and `glide` to its own. So the clock (tick, every 20 s) begins one that
 * nobody sees. Newer engines do not need it.
 */
const OLD_ENGINE = document.documentElement.classList.contains('old-engine');   // Chromium 76 and 69 (compat.js)
function nudge() { if (OLD_ENGINE) $('nudge').animate([{ opacity: 0 }, { opacity: 0.01 }], 60); }
// The children `from` to `to` of a box that went down (or up, negative) by `dist`.
function glideRows(box, from, to, dist) {
  const moves = [];
  for (let i = Math.max(0, from); i < Math.min(to, box.children.length); i++) moves.push([box.children[i], 0, dist]);
  if (moves.length) glide(box, moves);
}

/*
 * Lists that go back to the top (channels, categories, guide of the favourites, episodes of a season): Down on the last
 * item first stops there and says so; only another, separate press goes to the top. A held key or a fast run of presses
 * never wraps. A list that fits on the screen does not wrap: its start is in view. (Over the video, Down on the last
 * episode goes on to the buttons under the list, as it always did.)
 */
const wrap = { el: null, at: 0 };
let keyRepeat = false;
const WRAP_PAUSE = 400;
// How the list of a zone goes to its first item; null: it does not.
function wrapOf(zone) {
  const name = zoneName(zone), w = zone.__win, first = () => focusEl(zone.firstElementChild), long = zone.children.length > (zone.__rows || 1);
  if (name === 'guide') return ui.guide.list.length > ui.guide.rows ? () => { ui.guide.row = 0; drawGuide(); return true; } : null;
  if (name === 'sh-eps') return ui.detail.seasons[ui.detail.season].length > epSize().n ? () => showEp(0, true) : null;
  if (CAT_MARKS[name]) return long ? first : null;
  return name === 'live-chans' && w && w.end >= w.list.length && w.list.length > w.rows * w.cols ? () => winWrap(zone) : null;
}
function listWrap(zone) {
  const top = wrapOf(zone);
  if (!top) return false;
  // the guide and the episodes draw their rows again as time goes by: there the list itself is what was stopped at
  const own = zone.id === 'g-rows' || zone.id === 'sh-eps', now = Date.now(), el = own ? zone : document.activeElement;
  const armed = wrap.el === el, quick = keyRepeat || now - wrap.at < WRAP_PAUSE;
  wrap.at = now;
  if (!armed || quick) {
    if (!armed) toast('Fim da lista · aperte ▼ de novo para voltar ao início', 2600);
    wrap.el = el;
    return true;
  }
  wrap.el = null;
  clearTimeout(timers.toast); $('toast').classList.add('hidden');
  return top();
}
function winWrap(box) {
  const w = box.__win;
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
// True when the address is on imgur.com itself (the host is compared as a host, not found anywhere in the text).
function isImgurHost(url) {
  const m = /^https?:\/\/([^/?#:]+)/i.exec(String(url || ''));
  const host = m ? m[1].toLowerCase() : '';
  return host === 'imgur.com' || host.slice(-10) === '.imgur.com';
}
// An address taken back from the page is used as a picture only if it is a web address, a path or an inline
// image: never a script or any other scheme.
function webUrl(value) {
  const text = String(value || '').trim();
  return /^(?:https?:\/\/|\/|data:image\/)/i.test(text) ? text : '';
}
// The one place where a picture written with data-src is asked for: only an address webUrl accepts gets there.
function showPicture(img) {
  const src = webUrl(img.getAttribute('data-src'));
  img.removeAttribute('data-src');
  if (src) img.src = src; else dropPicture(img);
}
function showPictures(box) { const imgs = box.querySelectorAll('img[data-src]'); for (let i = 0; i < imgs.length; i++) showPicture(imgs[i]); }
function loadCovers(box, from, to) {
  const kids = box.children;
  if (from < 0) from = 0;
  if (to > kids.length) to = kids.length;
  for (let i = from; i < to; i++) {
    const el = kids[i];
    if (el.__cov) continue;
    el.__cov = 1;
    const img = el.querySelector('img[data-src]');
    if (img) showPicture(img);
  }
}
const STRIP_AHEAD = 13;   // covers loaded in a strip: the ones on screen plus a few ahead
function loadStripCovers(strip, pos) { loadCovers(strip, pos - 3, pos + STRIP_AHEAD); }
/*
 * A row of covers slides under the cursor, which keeps the first place (the owner's choice, 28 Dec 2026, from a video of
 * Stremio's; Netflix's TV app does the same). Before the cursor a piece of the previous cover shows, after the last
 * whole cover a piece of the next one; an end with more to show fades out over that piece only (.more-l / .more-r),
 * never over a whole cover. At the start the row stands against the left edge, under its heading; at the end its last
 * cover does against the right one, and only there does the cursor walk. Where the row stands depends on nothing but
 * the cover chosen, so it can be asked for at any time.
 * The strip is moved by a transform inside its section, which cuts it: the slide (`slide`: a step within the row) is
 * the compositor's work alone, nothing is laid out or painted for it. It is the one move of the cursor that is animated.
 */
const STRIP_END = 36;   // the page's right margin (--edge), after the last cover of a row that runs to the edge of the screen
function stripSnap(strip, el, slide) {
  const row = strip.parentNode, kids = strip.children, n = kids.length, room = row.clientWidth;
  if (!n || !room) return;
  if (row.scrollLeft) row.scrollLeft = 0;   // a plain focus() makes the browser scroll the section
  const at = el ? Math.max(0, Array.prototype.indexOf.call(kids, el)) : 0, wide = kids[0].offsetWidth;
  const pitch = n > 1 ? kids[1].offsetLeft - kids[0].offsetLeft : wide, gap = pitch - wide;
  // the piece before the cursor: a quarter of a cover, a little more or less so that the one at the other end is not a slice
  let before = Math.round(wide / 4) + gap;
  const after = (room - before) % pitch;
  if (after > wide * 0.8) before += Math.round(after - wide * 0.8); else if (after < wide * 0.2) before -= Math.min(Math.round(wide * 0.2 - after), Math.round(wide * 0.12));
  const end = Math.max(0, n * pitch - gap + (row.classList.contains('rail') ? STRIP_END : 0) - room), x = at ? Math.max(0, Math.min(at * pitch - before, end)) : 0;
  strip.__whole = Math.floor((room - before) / pitch);
  strip.style.transition = !slide ? 'none' : keyRepeat ? 'transform .1s linear' : '';   // with the arrow held the row keeps up with the cursor
  strip.style.transform = x ? 'translateX(' + (-x) + 'px)' : '';
  const most = wide * 0.7, left = wide - x % pitch, right = (x + room) % pitch;   // the pieces of a cover at both ends
  row.style.setProperty('--pl', Math.round(Math.max(gap, Math.min(left, most))) + 'px');
  row.style.setProperty('--pr', Math.round(Math.max(gap, Math.min(right, most))) + 'px');
  row.classList.toggle('more-l', x > 0); row.classList.toggle('more-r', x < end);
}
// How near the end of the covers written the next ones are added: before the row could come to rest on that end.
// A step within the row the cursor is already in slides; coming into a row does not.
function stepIn(strip) { const same = ui.strip === strip; ui.strip = strip; return same; }
const stripMargin = strip => (strip.__whole || 5) + 3;

function findRow(box, key) { return box.querySelector('[data-key="' + cssEscape(key) + '"]'); }
function liveByKey(key) { return getIndex(data.live.items).byKey[key] || null; }
function ensureLiveRendered(item, top) {
  const index = ui.live.list.indexOf(item);
  if (index === -1) return null;
  winShow($('live-chans'), index, top);
 
  return findRow($('live-chans'), item.key);
}
// The channel that is on, in the list and in the guide of the favourites: the row's colour and a red dot after its name.
function markOnAir(row, on, box, before) {
  if (row.classList.contains('playing') === on) return;
  row.classList.toggle('playing', on);
  if (!on) { row.querySelector('.live-dot').remove(); return; }
  const dot = document.createElement('span');
  dot.className = 'live-dot';
  box.insertBefore(dot, before || null);
}
function markPlayingRow() {
  const key = player.item && player.item.kind === 'live' ? player.item.key : '';
  $('live-chans').querySelectorAll('.chan.playing').forEach(row => { if (row.getAttribute('data-key') !== key) markOnAir(row, false); });
  const row = key && findRow($('live-chans'), key);
  if (row) markOnAir(row, true, row, row.querySelector('.q, .star'));
  if (ui.guide) ui.guide.els.forEach((el, k) => { markOnAir(el, k === key, el.firstElementChild); });
}

/* ---------- live TV: info panel and guide ---------- */

function epgCandidates(item) {
  const cur = currentVariant(item);
  if (!item.variants) return [cur];
  const out = [cur], seen = {};
  seen[cur.epgId || ''] = 1;
  item.variants.forEach(v => {
    const id = v.item.epgId || '';
    if (v.item === cur || !id || seen[id]) return;
    seen[id] = 1; out.push(v.item);
  });
  return out.slice(0, 3);
}
const EPG_LIMIT = 16;   // programmes asked for per channel: enough for an evening in the guide of the favourites
function fetchShortEpg(src) {
  return apiGet('get_short_epg', '&stream_id=' + encodeURIComponent(src.id) + '&limit=' + EPG_LIMIT).then(res => {
    const now = Date.now();
    const list = entriesOf(res && res.epg_listings).map(e => ({
      title: b64utf8(e.title) || 'Sem título',
      desc: clip(b64utf8(e.description), 420),
      start: new Date((+e.start_timestamp) * 1000),
      stop: new Date((+e.stop_timestamp) * 1000)
    })).filter(p => !isNaN(p.start) && !isNaN(p.stop) && p.stop.getTime() > now)
      .sort((a, b) => a.start - b.start);
    const entry = { at: now, now: null, upcoming: [] };
    list.forEach(p => {
      if (p.start.getTime() <= now) entry.now = p; else entry.upcoming.push(p);
    });
    return entry;
  });
}

function capInfoCache() {
  const keys = Object.keys(data.infoCache);
  if (keys.length <= 60) return;
  keys.slice(0, keys.length - 40).forEach(k => { delete data.infoCache[k]; });
}
// Programme guide: in memory only, never written to disk.
// What a guide says now: programmes that ended leave and the next one takes the place of "now".
function rollEpg(e) {
  const now = Date.now();
  if (e.now && e.now.stop <= now) e.now = null;
  while (e.upcoming.length && e.upcoming[0].start <= now) { const p = e.upcoming.shift(); if (p.stop > now) e.now = p; }
  return e;
}
function epgOf(item) { const e = data.epgCache[currentVariant(item).key]; return e ? rollEpg(e) : null; }
// An answer is good for five minutes, for an hour while it still says what is on and what comes next, and for half an
// hour when the channel has no guide at all: going through the channels asks for nothing twice.
function epgFresh(e) {
  const age = e ? Date.now() - e.at : 1e9;
  return age < 5 * 60 * 1000 || (age < 60 * 60 * 1000 && (!!e.now && e.upcoming.length >= 3)) || (age < 30 * 60 * 1000 && !!e.none);
}
const epgAsked = Object.create(null);   // channel -> who waits for the answer already on its way
function getEpg(item, callback) {
  if (!item) return;
  const candidates = epgCandidates(item);
  const cur = candidates[0];
  if (!data.source || data.source.type !== 'xtream') {
    let guide = null;
    candidates.forEach(c => { if (!guide && c.epgId && data.epgXml[c.epgId]) guide = data.epgXml[c.epgId]; });
    callback(guide ? rollEpg(guide) : null);
    return;
  }
  const cached = epgOf(item);
  if (epgFresh(cached)) { callback(cached); return; }
  if (epgAsked[cur.key]) { epgAsked[cur.key].push(callback); return; }
  const waiting = epgAsked[cur.key] = [callback], cache = data.epgCache;
  const done = entry => {
    delete epgAsked[cur.key];
    if (entry && data.epgCache === cache) { cache[cur.key] = entry; capEpgCache(); }
    waiting.forEach(tell => tell(entry));
  };
  const tryNext = n => {
    fetchShortEpg(candidates[n]).then(entry => {
      entry.none = !entry.now && !entry.upcoming.length;
      if (entry.none && n + 1 < candidates.length) tryNext(n + 1); else done(entry);
    }, () => { if (n + 1 < candidates.length) tryNext(n + 1); else done(null); });
  };
  tryNext(0);
}
function capEpgCache() {
  const keys = Object.keys(data.epgCache);
  if (keys.length > 300) keys.sort((a, b) => data.epgCache[a].at - data.epgCache[b].at).slice(0, 60).forEach(k => { delete data.epgCache[k]; });   // the oldest go
}

function showLiveInfo(item) {
  ui.focusedLive = item;
  $('info-name').textContent = item.name;
  $('info-group').textContent = catPlain(item.cat);
  $('info-fav').classList.toggle('hidden', !isFav(item));
  fitMarquee('info-name'); fitMarquee('info-group');
  renderQualityChips(item);
  // many quality chips leave no room for the category on the same line: it gives way
  const sub = $('info-group').parentNode;
  sub.classList.remove('tight');
  if (item.cat && $('info-group').clientWidth < 130) sub.classList.add('tight');
  showPreviewCover(item);
  updatePreviewBadge();

  clearTimeout(timers.epg);
  const cached = epgFresh(epgOf(item));
  if (cached || !data.source || data.source.type !== 'xtream') {
    getEpg(item, guide => { if (ui.focusedLive === item) renderLiveEpg(guide); });
  } else {
    renderLiveEpg(undefined);
    timers.epg = setTimeout(() => {
      getEpg(item, guide => { if (ui.focusedLive === item) renderLiveEpg(guide); });
    }, 280);
  }
}

function renderLiveEpg(guide) {
  const hasNow = !!(guide && guide.now);
  // the sheet has room for exactly three rows under the current programme (six when there is none)
  const upcoming = guide && guide.upcoming ? guide.upcoming.slice(0, hasNow ? 3 : 6) : [];
  $('info-load').classList.toggle('hidden', guide !== undefined);
  $('info-now').classList.toggle('hidden', !hasNow);
  $('info-next').classList.toggle('hidden', !upcoming.length);
  $('info-noepg').classList.toggle('hidden', guide === undefined || hasNow || upcoming.length > 0);
  if (hasNow) {
    const p = guide.now;
    $('info-now-time').textContent = formatClock(p.start) + ' – ' + formatClock(p.stop);
    $('info-now-title').textContent = p.title;
    $('info-now-desc').textContent = p.desc || '';
    fitMarquee('info-now-title');
    $('info-now-bar').style.width = progressOf(p) + '%';
  }

  const box = $('info-next-list');
  const inside = document.activeElement && document.activeElement.parentNode && document.activeElement.parentNode.parentNode === box;
  const keepIdx = inside ? +document.activeElement.getAttribute('data-i') : -1;
  const item = ui.focusedLive;
  ui.liveUpcoming = upcoming;
  setHtml(box, upcoming.map((p, i) => {
    const on = item && hasReminder(item.key, +p.start);
    return '<li><button class="next-item' + (on ? ' on' : '') + '" data-focusable data-i="' + i + '">' +
      '<span class="t">' + formatClock(p.start) + '</span><span class="n">' + escapeHtml(p.title) + '</span>' +
      REM_TAIL + '</button></li>';
  }).join(''));
  box.__last = null;
  if (inside) { const again = box.querySelector('[data-i="' + keepIdx + '"]') || box.querySelector('button'); if (again) again.focus(); else focusZone('live-chans'); }
}

const ICON_BELL = ic('bell');
// Tail of a programme row: bell when a reminder exists; the action label shows on the focused row (CSS).
var REM_TAIL = '<span class="bell">' + ICON_BELL + '</span><span class="rem-act"></span>';
const REMIND_AHEAD = 2 * 60 * 1000;   // the alert shows this long before the programme starts
let reminders = loadJson(LS_REMIND, []);
if (!Array.isArray(reminders)) reminders = [];
let nextRemindAt = 0;
// Programme reminders. Checked from the clock tick with a single numeric comparison.
function saveReminders() {
  const now = Date.now();
  reminders = reminders.filter(r => r && r.start > now - 60000)
    .sort((a, b) => a.start - b.start).slice(0, 30);
  nextRemindAt = reminders.length ? reminders[0].start - REMIND_AHEAD : 0;
  saveJson(LS_REMIND, reminders);
}
function hasReminder(key, start) {
  for (let i = 0; i < reminders.length; i++) if (reminders[i].k === key && reminders[i].start === +start) return true;
  return false;
}
function toggleReminder(item, prog) {
  if (!item || !prog) return false;
  const start = +prog.start;
  if (start <= Date.now()) { toast('Esse programa já começou.'); return false; }
  const on = !hasReminder(item.key, start);
  if (on) reminders.push({ k: item.key, name: item.name, title: prog.title, start });
  else reminders = reminders.filter(r => !(r.k === item.key && r.start === start));
  saveReminders();
  toast(on ? 'Lembrete criado: ' + prog.title + ' às ' + formatClock(prog.start) + ' · ' + item.name : 'Lembrete removido.');
  renderSettings();
  return on;
}
/*
 * Due reminders pop up REMIND_AHEAD before the programme starts, each as its own card in the notification
 * area (top right), and stay until answered, even after the programme has started: nobody is asked to be
 * looking at the screen at the right moment. The selected card has two buttons: "Cancelar" on the left only
 * dismisses it, "Assistir" on the right (chosen at first) opens the channel. The cards never take the focus:
 * while one is up, Left/Right choose the button, OK presses it, Back dismisses the selected card and, with
 * several, Up/Down move between them (the column scrolls); the other keys go on to the screen under them.
 * Each answer removes that card only. A chip says how long is left, minute by minute, and turns red once the
 * programme has started. A sound plays when one arrives (playRemSound).
 */
const REM_ON_SCREEN = 12;
function checkReminders(now) {
  if (ui.reminder) updateReminderChips(now);
  if (!nextRemindAt || now < nextRemindAt) return;
  const due = ui.reminder || [];
  let added = false;
  while (reminders.length && reminders[0].start - REMIND_AHEAD <= now) {
    const r = reminders.shift();
    if (now - r.start > 10 * 60 * 1000) continue;
    if (player.item && player.item.kind === 'live' && player.item.key === r.k && player.started) continue;
    due.push(r); added = true;
  }
  saveReminders();
  if (!added) return;
  if (!ui.reminder) { ui.remSel = 0; ui.remYes = true; }
  if (ui.saver) hideSaver();
  ui.reminder = due.slice(-REM_ON_SCREEN);
  if (ui.remSel >= ui.reminder.length) ui.remSel = 0;
  renderReminder();
  playRemSound(settings.remSound);
}
// The chip of a card: minutes left (never less than "1 min"), then how long ago it started.
function remChip(r, now) {
  const left = r.start - now;
  if (left > 0) return { text: 'começa em ' + Math.max(1, Math.ceil(left / 60000)) + ' min', late: false };
  const ago = Math.floor(-left / 60000);
  return { text: ago < 1 ? 'já começou' : 'começou há ' + ago + ' min', late: true };
}
function renderReminder() {
  const list = ui.reminder;
  if (!list) return;
  const many = list.length > 1, now = Date.now();
  setHtml($('reminder'), list.map((r, i) => {
    const sel = i === ui.remSel, chip = remChip(r, now);
    return '<div class="rem-card' + (sel ? ' sel' : '') + '"><p class="rem-k"><span class="rem-bell">' + ICON_BELL + '</span><span class="rem-l">Lembrete</span>' +
      (many ? '<i class="rem-n">' + (sel ? '▲▼  ' : '') + fmt(i + 1) + ' de ' + fmt(list.length) + '</i>' : '') +
      '<b class="rem-chip' + (chip.late ? ' late' : '') + '">' + chip.text + '</b></p>' +
      '<h3>' + escapeHtml(r.title) + '</h3><p class="rem-sub">' + escapeHtml(r.name) + '  ·  ' + formatClock(new Date(r.start)) + '</p>' +
      (sel ? '<div class="rem-btns"><span id="rem-no"' + (ui.remYes === false ? ' class="sel"' : '') + '>Cancelar</span><span id="rem-yes"' + (ui.remYes === false ? '' : ' class="sel"') + '>Assistir</span></div>' : '') +
      '</div>';
  }).join(''));
  const el = $('reminder');
  el.classList.remove('hidden', 'out');
  fitReminders(el);
}
// More cards than fit: only whole cards show. The column starts on a card and ends right after the last one
// that fits under it; the selection pulls that window along (Up/Down). Read once per change, never per frame.
const REM_PAD = 26;   // the column's own padding, top + bottom (CSS)
function fitReminders(el) {
  el.style.maxHeight = '';
  const cards = el.children, n = cards.length, room = el.clientHeight - REM_PAD;
  const show = (from, to) => { for (let i = 0; i < n; i++) cards[i].style.visibility = i < from || i > to ? 'hidden' : ''; };   // the room kept for shadows must not show a strip of the next card
  if (n < 2 || el.scrollHeight <= el.clientHeight + 1) { el.__first = 0; el.scrollTop = 0; show(0, n); return; }
  const span = (a, b) => cards[b].offsetTop + cards[b].offsetHeight - cards[a].offsetTop;
  let first = Math.min(el.__first || 0, ui.remSel);
  while (first < ui.remSel && span(first, ui.remSel) > room) first++;
  let last = Math.max(first, ui.remSel);
  while (last + 1 < n && span(first, last + 1) <= room) last++;
  while (first > 0 && span(first - 1, last) <= room) first--;   // at the end of the list: no empty room left under it
  el.__first = first;
  el.style.maxHeight = (span(first, last) + REM_PAD) + 'px';
  el.scrollTop = cards[first].offsetTop - 2;
  show(first, last);
}
// From the clock tick: only the chips whose text changed are touched.
function updateReminderChips(now) {
  const list = ui.reminder, chips = $('reminder').querySelectorAll('.rem-chip');
  for (let i = 0; i < chips.length && i < list.length; i++) {
    const chip = remChip(list[i], now);
    if (chips[i].textContent !== chip.text) { chips[i].textContent = chip.text; chips[i].classList.toggle('late', chip.late); }
  }
}
function moveReminder(step) {
  const list = ui.reminder;
  if (!list || list.length < 2) return false;
  ui.remSel = (ui.remSel + step + list.length) % list.length;
  ui.remYes = true;
  renderReminder();
  return true;
}
function pickReminderButton(yes) {
  if (!ui.reminder) return;
  ui.remYes = yes;
  $('rem-yes').classList.toggle('sel', yes);
  $('rem-no').classList.toggle('sel', !yes);
}
// Takes the selected card off the screen and returns its reminder; the other cards stay.
function takeReminder() {
  const list = ui.reminder;
  if (!list) return null;
  const r = list.splice(ui.remSel, 1)[0] || null;
  ui.remYes = true;
  if (list.length) { if (ui.remSel >= list.length) ui.remSel = list.length - 1; renderReminder(); return r; }
  ui.reminder = null;
  const el = $('reminder');
  el.classList.add('out');
  setTimeout(() => { if (!ui.reminder) { el.classList.add('hidden'); setHtml(el, ''); } }, 220);
  return r;
}
function dismissReminder() { takeReminder(); }
function acceptReminder() {
  const r = takeReminder();
  const item = r && liveByKey(r.k);
  if (!item) { toast('Esse canal não está mais na lista.'); return; }
  gotoChannel(item, true);
}

/*
 * The sound of a reminder: a few soft notes made with the Web Audio API. No audio file and no media element
 * (a second media element takes the TV's decoder from the video); the audio context exists only while the
 * notes play. Each note: [frequency in Hz, start in s, length in s, level 0..1, wave].
 */
var REM_SOUNDS = [
  { label: 'Desligado' },
  { label: 'Sino', notes: [[880, 0, 1.5, 0.5], [1760, 0, 0.9, 0.16], [2640, 0, 0.45, 0.07]] },
  { label: 'Dois toques', notes: [[659.25, 0, 1.0, 0.5], [1318.5, 0, 0.5, 0.12], [523.25, 0.42, 1.4, 0.5], [1046.5, 0.42, 0.7, 0.12]] },
  { label: 'Carrilhão', notes: [[523.25, 0, 0.9, 0.4, 'triangle'], [659.25, 0.14, 0.9, 0.4, 'triangle'], [783.99, 0.28, 0.9, 0.4, 'triangle'], [1046.5, 0.42, 1.4, 0.45, 'triangle']] },
  { label: 'Marimba', notes: [[783.99, 0, 0.4, 0.55], [3135.96, 0, 0.07, 0.12], [1046.5, 0.17, 0.6, 0.55], [4186, 0.17, 0.07, 0.1]] },
  { label: 'Suave', notes: [[587.33, 0, 1.2, 0.42], [880, 0.24, 1.4, 0.42], [1174.66, 0.24, 0.8, 0.08]] },
  { label: 'Três bipes', notes: [[1318.5, 0, 0.16, 0.4, 'triangle'], [1318.5, 0.24, 0.16, 0.4, 'triangle'], [1318.5, 0.48, 0.3, 0.4, 'triangle']] }
];
const REM_VOLUME = 0.4;   // the owner found 0.9 loud next to the TV's own sound (23 Dec 2026); the sample in the settings and the reminder share it
const sound = { ctx: null };
// Schedules the notes on an audio context (the live one, or an offline one when the samples are rendered); returns their length in seconds.
function chime(ctx, notes, t0) {
  const master = ctx.createGain();
  master.gain.value = REM_VOLUME; master.connect(ctx.destination);
  let end = 0;
  notes.forEach(n => {
    const osc = ctx.createOscillator(), gain = ctx.createGain(), at = t0 + n[1];
    osc.type = n[4] || 'sine'; osc.frequency.value = n[0];
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(n[3], at + 0.012);   // a soft start: no click
    gain.gain.exponentialRampToValueAtTime(0.0001, at + n[2]);
    osc.connect(gain); gain.connect(master);
    osc.start(at); osc.stop(at + n[2] + 0.05);
    end = Math.max(end, n[1] + n[2]);
  });
  return end;
}
function closeSound() {
  const ctx = sound.ctx;
  sound.ctx = null; clearTimeout(timers.sound);
  if (ctx) { try { const done = ctx.close(); if (done && done.catch) done.catch(() => {}); } catch (e) { /* already closed */ } }
}
function playRemSound(id) {
  const kind = REM_SOUNDS[id], Ctx = window.AudioContext || window.webkitAudioContext;
  closeSound();
  if (!kind || !kind.notes || !Ctx) return false;
  try {
    const ctx = sound.ctx = new Ctx();
    const length = chime(ctx, kind.notes, ctx.currentTime + 0.06);
    if (ctx.state === 'suspended' && ctx.resume) { const on = ctx.resume(); if (on && on.catch) on.catch(() => {}); }
    timers.sound = setTimeout(closeSound, Math.round((length + 0.4) * 1000));
    return true;
  } catch (e) { closeSound(); return false; }
}

// Jumps to a channel from anywhere: closes layers, selects its category, focuses it and starts playing.
function gotoChannel(item, full) {
  if (player.item && player.item.kind !== 'live') { stopVideo(); }
  if (ui.search) { clearTimeout(timers.search); ui.search = null; $('vsearch').classList.add('hidden'); clearResults(); }
  if (ui.detail) { clearTimeout(timers.similar); closeShow(); ui.detail = null; $('detail').classList.add('hidden'); }
  if (!player.full) leaveFullscreenUi();
  if (ui.tab !== 'live') switchTab('live', false); else hideGuide();
  ui.live.query = '';
  ui.live.cat = isFav(item) ? CAT_FAV : item.cat;
  renderCats('live'); renderLiveList(false);
  let row = ensureLiveRendered(item);
  if (!row) { ui.live.cat = CAT_ALL; renderCats('live'); renderLiveList(false); row = ensureLiveRendered(item); }
  if (row && !player.full) focusEl(row);
  else if (row) { $('live-chans').__last = row; ui.focusedLive = item; }
  saveLast();
  if (player.item !== item) playItem(item, { full: !!full, list: ui.live.list });
  else if (full && !player.full) enterFullscreen();
}

function progressOf(p) {
  const total = p.stop - p.start;
  if (!(total > 0)) return 0;
  return Math.max(0, Math.min(100, ((Date.now() - p.start) / total) * 100));
}

// Preview box state: opening (spinner), failed (X) or idle (logo of the focused channel).
function showPreviewCover(item) {
  const cover = $('preview-cover'), logo = $('preview-logo'), initial = $('preview-initial');
  const opening = player.item && player.item.kind === 'live' && !player.started && !player.failed ? player.item : null;
  const failed = !opening && item && ui.liveFailed === item.key;
  cover.classList.toggle('opening', !!opening);
  cover.classList.toggle('failed', !!failed);
  if (opening) {
    $('preview-hint').textContent = 'Abrindo ' + opening.name + '…';
    return;
  }
  if (failed) {
    const wait = retryCountdown(item);
    $('preview-hint').textContent = wait ? 'O canal caiu · ' + wait : 'Não foi possível abrir este canal · OK tenta de novo';
    return;
  }

  const url = item && item.logo ? item.logo : '';
  if (logo.getAttribute('data-for') !== url) {
    logo.setAttribute('data-for', url);
    logo.style.display = 'none';
    logo.onload = logo.onerror = null;
    logo.removeAttribute('src');
    initial.style.display = url ? 'none' : '';
    if (url) {
      logo.onload = () => {
        if (logo.getAttribute('data-for') !== url) return;
        if (logoGone(logo)) initial.style.display = ''; else logo.style.display = '';
      };
      logo.onerror = () => { if (logo.getAttribute('data-for') === url) { logo.style.display = 'none'; initial.style.display = ''; } };
      logo.src = url;
    }
  }
  initial.textContent = item ? initialOf(item.name) : '';
  $('preview-hint').textContent = item ? 'OK para pré-visualizar' : 'Escolha um canal';
}
function updatePreviewBadge() {
  const badge = $('preview-badge');
  const playing = player.item && player.item.kind === 'live';
  if (!playing) { badge.classList.add('hidden'); return; }

  if (!player.started) { badge.classList.add('hidden'); return; }
  badge.textContent = '● ' + player.item.name;
  badge.classList.remove('hidden');
}

/* ---------- movies and series: grid ---------- */

// Grids ask TMDB for the small poster size; falls back to the original if it fails.
function thumbUrl(url) {
  return url.replace(/(image\.tmdb\.org\/t\/p\/)w600_and_h900_bestv2\//, '$1w300_and_h450_bestv2/')
    .replace(/(image\.tmdb\.org\/t\/p\/)(?:w500|w780|original)\//, '$1w342/');
}
function isWatched(item) { return !!(item && item.kind === 'movie' && watched[item.key]); }
// Films watched: set when one ends or passes 90%, or by hand on the title page.
function setWatched(item, on) {
  if (!item || item.kind !== 'movie') return;
  if (on) setLater(item, false);   // done: it leaves "Assistir depois", also when it was there to be watched again
  if (on === !!watched[item.key]) return;
  if (on) watched[item.key] = Math.floor(Date.now() / 1000); else delete watched[item.key];
  const keys = Object.keys(watched);
  if (keys.length > KEEP.films + 100) keys.sort((a, b) => watched[a] - watched[b]).slice(0, keys.length - KEEP.films).forEach(k => { delete watched[k]; });
  saveJson(LS_WATCHED, watched);
  const nodes = document.querySelectorAll('.poster[data-key="' + cssEscape(item.key) + '"] .cover');
  for (let i = 0; i < nodes.length; i++) {
    const mark = nodes[i].querySelector('.seen-tag');
    if (on && !mark) addHtml(nodes[i], 'beforeend', SEEN_TAG);
    else if (!on && mark) nodes[i].removeChild(mark);
  }
  listsChanged('movies');
}
const LATER_TAG = '<span class="later">' + ic('laterOn') + '</span>';
const SEEN_TAG = '<span class="seen-tag">' + ic('check') + '</span>';

/*
 * "New" marks: a title is new when the provider added it after the last visit
 * to its section. One number per section is all that is stored.
 */
function isNew(item) {
  const since = newSince[item.kind === 'movie' ? 'movies' : 'series'];
  return !!since && item.added > since;
}
function newCount(kind) {
  const lib = data[kind], since = newSince[kind];
  if (!since || !lib.loaded) return 0;
  if (lib.newOf !== lib.items || lib.newFor !== since) {
    let n = 0;
    for (let i = 0; i < lib.items.length; i++) { const it = lib.items[i]; if (!it.adult && it.added > since) n++; }
    lib.newOf = lib.items; lib.newFor = since; lib.newN = n;
  }
  return lib.newN;
}
function updateNewDots() {
  ['movies', 'series'].forEach(kind => {
    const tab = document.querySelector('.tab[data-tab="' + kind + '"]');
    if (tab) tab.classList.toggle('has-new', !visitedAt[kind] && newCount(kind) > 0);
  });
}
function markVisit(kind) {
  const now = Math.floor(Date.now() / 1000);
  if (visitedAt[kind] && now - visitedAt[kind] > NEW_KEEP) newSince[kind] = visitedAt[kind];
  if (!newSince[kind]) newSince[kind] = now;   // first time in this section: nothing is new yet
  visitedAt[kind] = now;
  visit[kind] = now;
  saveJson(LS_VISIT, visit);
  updateNewDots();
}

// How far a title was watched, in percent (0 = no bar on its cover).
function resumePct(item) {
  const r = resumeOf(item);
  return r && r.dur ? Math.min(100, Math.round((r.pos / r.dur) * 100)) : 0;
}
// Films and series pages: the cover alone, since the banner names the selected title; a cover with no picture
// writes the name on itself (.nm, shown only by .noimg). Search and similar titles have no banner: posterHtml.
function coverHtml(item) { return posterMarkup(item, false); }
function posterHtml(item) { return posterMarkup(item, true); }
function posterMarkup(item, named) {
  const pct = resumePct(item);
  let img = '';
  if (item.logo) {
    const small = thumbUrl(item.logo);
    img = '<img decoding="async" data-auto data-src="' + escapeHtml(small) + '" alt=""' +
      (small !== item.logo ? ' data-full="' + escapeHtml(item.logo) + '"' : '') + '>';
  }
  return '<button class="poster" data-focusable data-key="' + escapeHtml(item.key) + '">' +
    '<span class="cover' + (item.logo ? '' : ' noimg') + '">' +   // empty cover = placeholder drawn in CSS
    (item.variants ? '<span class="vers">' + item.variants.length + ' versões</span>' : '') + img +
    (isNew(item) ? '<span class="new-tag">Novo</span>' : '') +
    (isFav(item) ? '<span class="star">★</span>' : '') + (isLater(item) ? LATER_TAG : '') +
    (watched[item.key] && item.kind === 'movie' ? SEEN_TAG : '') +
    (pct ? '<span class="resume"><i style="width:' + pct + '%"></i></span>' : '') +
    (named ? '</span><span class="title">' : '<span class="nm">') + escapeHtml(item.name) + (item.twin && item.year ? ' (' + escapeHtml(item.year) + ')' : '') + '</span>' + (named ? '' : '</span>') + '</button>';
}
// The bar on the covers already on screen, after something was watched.
function syncResumeBars(box) {
  const nodes = box.querySelectorAll('.poster[data-key]');
  for (let i = 0; i < nodes.length; i++) {
    const item = vodByKey(nodes[i].getAttribute('data-key')), pct = item ? resumePct(item) : 0;
    const cover = nodes[i].firstElementChild, bar = cover.querySelector('.resume');
    if (!pct) { if (bar) bar.remove(); }
    else if (bar) bar.firstElementChild.style.width = pct + '%';
    else addHtml(cover, 'beforeend', '<span class="resume"><i style="width:' + pct + '%"></i></span>');
  }
}
// Takes a picture that cannot be shown off its place; a cover then shows its placeholder and name.
function dropPicture(img) {
  const box = img.parentNode;
  img.remove();
  if (box && (box.classList.contains('cover') || box.classList.contains('pic'))) box.classList.add('noimg');
}
function vodListNow() {
  const kind = ui.vod.kind, st = ui.vodState[kind];
  return applyVodFilter(filterItems(data[kind].items, st.cat, st.query, kind), kind);
}
function vodCount() {
  const n = ui.vod.list.length, one = n === 1, films = ui.vod.kind === 'movies';
  $('vod-count').textContent = !data[ui.vod.kind].loaded ? '' : fmt(n) + (ui.vodState[ui.vod.kind].query.trim() ? (one ? ' resultado' : ' resultados')
    : films ? (one ? ' filme' : ' filmes') : (one ? ' série' : ' séries'));
}
function renderVodGrid(keepFocus) {
  const kind = ui.vod.kind, st = ui.vodState[kind];
  const box = $('vod-grid');
  const hadFocus = keepFocus && document.activeElement && document.activeElement.parentNode === box;
  const focusedKey = hadFocus ? document.activeElement.getAttribute('data-key') : null;
  ui.vod.list = vodListNow();
  const oldTop = box.__win ? box.__win.top : 0;
  const n = ui.vod.list.length;
  // the banner and the heading first: the row of posters takes the room that is left under them
  $('vod-title').textContent = st.query.trim() ? 'Resultados da busca' : vodCatTitle(st.cat, kind);
  $('vod-title').classList.toggle('hidden', !n);
  if (n) $('hero').classList.remove('empty'); else setHero(null);
  winSetup(box, ui.vod.list, coverHtml, { rows: vodRows() });
 
  if (n) setHero(ui.vod.list[0]);
  vodCount();
  $('vod-empty').classList.toggle('hidden', n > 0);
  $('vod-empty').textContent = !data[kind].items.length ? vodNone(kind)
    : (filterActive(vodFilter(kind)) ? 'Nenhum título com esses filtros. Use Limpar acima.' : (st.cat === CAT_FAV && !st.query ? 'Nenhum favorito ainda. Segure OK em uma capa para favoritar.' : (st.cat === CAT_LATER && !st.query ? 'Nada para assistir depois ainda. Segure OK em uma capa e escolha Assistir depois.' : 'Nada por aqui.')));
  if (hadFocus) {
    const again = (focusedKey && ensureVodRendered(vodByKey(focusedKey), oldTop)) || box.querySelector('.poster');
    if (again) again.focus(); else focusZone('vod-cats');
  }
}
/* ---------- movies and series: home (hero + rails) ---------- */

// One row of titles under the banner, so each title gets the attention; two rows at the reduced size.
function vodRows() { return uiScale() < 1 ? 2 : 1; }
// The name a category goes by over its row of titles ("Início" and the category pages use the same).
function vodCatTitle(cat, kind) {
  if (cat === CAT_FAV) return 'Meus favoritos';
  if (cat === CAT_NEW) return 'Novidades';
  if (cat === CAT_CONT) return 'Continuar assistindo';
  if (cat === CAT_EPS) return 'Episódios novos das suas séries';
  if (cat === CAT_LATER) return 'Assistir depois';
  if (cat === CAT_ALL) return kind === 'series' ? 'Todas as séries' : 'Todos os filmes';
  return catText(cat);
}
function vodHomeActive() {
  const isVod = ui.tab === 'movies' || ui.tab === 'series';
  if (!isVod) return false;
  const st = ui.vodState[ui.vod.kind];
  return st.cat === CAT_HOME && !st.query;
}

const VF_SORT = ['Ordem', 'Mais recentes', 'Melhor nota', 'Por lançamento'];
const VF_YEAR = [{ label: 'Ano' }, { label: 'De 2020 em diante', min: 2020 }, { label: '2010 a 2019', min: 2010, max: 2019 },
  { label: '2000 a 2009', min: 2000, max: 2009 }, { label: 'Antes de 2000', max: 1999 }];
const VF_RATE = [{ label: 'Nota', min: 0 }, { label: 'Nota 6+', min: 6 }, { label: 'Nota 7+', min: 7 }, { label: 'Nota 8+', min: 8 }];
function vodFilter(kind) {
  const st = ui.vodState[kind];
  return st.filter || (st.filter = { sort: 0, year: 0, rate: 0, genre: 0, unseen: 0 });
}
function ratingOf(it) { const r = parseFloat(it.rating); return r > 0 ? (r > 10 ? r / 10 : r) : 0; }

function genresOf(kind) {
  const idx = getIndex(data[kind].items);
  if (idx.genres) return idx.genres;
  const count = {};
  for (let i = 0; i < idx.visible.length; i++) {
    const g = idx.visible[i].genre;
    if (!g) continue;
    String(g).split(/[,/|]/).forEach(name => { name = name.trim(); if (name && name.length < 30) count[name] = (count[name] || 0) + 1; });
  }
  idx.genres = Object.keys(count).sort((a, b) => count[b] - count[a]).slice(0, 14);
  return idx.genres;
}
function filterActive(f) { return !!(f.sort || f.year || f.rate || f.genre || f.unseen); }
// Grid filters: sort, year, rating and (series only) genre. Session-scoped, per section.
function applyVodFilter(list, kind) {
  const f = vodFilter(kind);
  if (!filterActive(f)) return list;
  const y = VF_YEAR[f.year], rmin = VF_RATE[f.rate].min, genre = f.genre ? normalize(genresOf(kind)[f.genre - 1] || '') : '';
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (f.year) { const yr = +it.year || 0; if (!yr || (y.min && yr < y.min) || (y.max && yr > y.max)) continue; }
    if (rmin && ratingOf(it) < rmin) continue;
    if (genre && !normalize(it.genre || '').includes(genre)) continue;
    if (f.unseen && (kind === 'movies' ? watched[it.key] : (seen[it.key] && Object.keys(seen[it.key].e).length))) continue;
    out.push(it);
  }
  if (f.sort === 1) out.sort((a, b) => (b.added || 0) - (a.added || 0));
  else if (f.sort === 2) out.sort((a, b) => ratingOf(b) - ratingOf(a));
  else if (f.sort === 3) out.sort((a, b) => (+b.year || 0) - (+a.year || 0));
  return out;
}
function renderFilterBar() {
  const kind = ui.vod.kind, f = vodFilter(kind), bar = $('vod-filter');
  const genres = genresOf(kind);
  const keep = document.activeElement && document.activeElement.parentNode === bar ? document.activeElement.getAttribute('data-f') : '';
  // a chip names what it filters while it is off, and shows the chosen value (lit) while it is on
  const chip = (id, on, off, value) => '<button data-focusable data-f="' + id + '"' + (on ? ' class="on"' : '') + '>' + escapeHtml(on ? value : off) + '</button>';
  setHtml(bar, chip('sort', f.sort, 'Ordem', VF_SORT[f.sort]) + chip('year', f.year, 'Ano', VF_YEAR[f.year].label) +
    chip('rate', f.rate, 'Nota', VF_RATE[f.rate].label) +
    (genres.length ? chip('genre', f.genre, 'Gênero', genres[f.genre - 1] || '') : '') +
    chip('unseen', f.unseen, 'Vistos', kind === 'movies' ? 'Sem vistos' : 'Sem iniciadas') +
    (filterActive(f) ? '<button data-focusable data-f="clear" class="clear" aria-label="Limpar filtros">' + ic('close') + '</button>' : ''));
  bar.__last = null;
  if (keep) { const again = bar.querySelector('[data-f="' + keep + '"]') || bar.firstElementChild; if (again) again.focus(); }
}
function cycleFilter(which) {
  const kind = ui.vod.kind, f = vodFilter(kind);
  if (which === 'clear') { f.sort = f.year = f.rate = f.genre = f.unseen = 0; }
  else if (which === 'unseen') f.unseen = f.unseen ? 0 : 1;
  else if (which === 'sort') f.sort = (f.sort + 1) % VF_SORT.length;
  else if (which === 'year') f.year = (f.year + 1) % VF_YEAR.length;
  else if (which === 'rate') f.rate = (f.rate + 1) % VF_RATE.length;
  else if (which === 'genre') f.genre = (f.genre + 1) % (genresOf(kind).length + 1);
  // the bar first: it can grow to a second line, and the grid sizes its rows from the room that is left
  renderFilterBar();
  renderVodGrid(false);
  if (which === 'clear') focusZone('vod-filter');
}

function renderVod(keepFocus) {
  const home = vodHomeActive();
  $('rails').classList.toggle('hidden', !home);
  $('vod-grid').classList.toggle('hidden', home);
  $('vod-filter').classList.toggle('hidden', home);
  if (!home) renderFilterBar();
  if (home) { $('vod-title').classList.add('hidden'); $('vod-empty').classList.add('hidden'); renderRails(); }
  else renderVodGrid(keepFocus);
}
function focusVodContent() {
  if (vodHomeActive()) { if (!focusZone('rail-0')) focusZone('vod-cats'); }
  else if (!focusZone('vod-grid')) focusZone('vod-cats');
}

// The rows of "Início", in order (their titles are only looked up when a row is built).
function vodRails(kind) {
  let rails = [];
  buildCats(data[kind].items, kind).forEach(cat => {
    if (cat.name === CAT_HOME || cat.name === CAT_ALL || cat.name === CAT_ADULT || !cat.count) return;
    rails.push({ title: vodCatTitle(cat.name, kind), cat: cat.name, count: cat.count });
  });

  // what was started, what is waiting, what is loved, then the catalogue
  const rank = r => { const n = [CAT_CONT, CAT_EPS, CAT_LATER, CAT_FAV].indexOf(r.cat); return n < 0 ? 4 : n; };
  return rails.map((r, i) => { r.i = i; return r; })
    .sort((a, b) => (rank(a) - rank(b)) || (a.i - b.i));
}
function renderRails() {
  const kind = ui.vod.kind, items = data[kind].items, rails = vodRails(kind);
  ui.rails = rails; ui.railsOf = items;
  ui.railsRendered = 0;
  const box = $('rails'), marks = WIN_MARKS['vod-grid'];
  setHtml(box, '');
  $('vod-count').textContent = data[kind].loaded ? fmt(getIndex(items).visible.length) + (kind === 'movies' ? ' filmes' : ' séries') : '';
  if (!rails.length) {
    box.classList.add('hidden');   // what it says goes where the rows would start (renderVod shows the box again)
    $('vod-empty').classList.remove('hidden');
    $('vod-empty').textContent = vodNone(kind);
    setHero(null); clearRowMarks(box, marks);
    return;
  }
  // Whole rows only, as in the category pages: the rows share the room under the banner (one row, or two at
  // the reduced size), each exactly one row high, and the box moves one row at a time. The covers take their
  // size from that height. The arrows on its edges say there are more rows.
  $('hero').classList.remove('empty');
  const rows = vodRows();
  let room = Math.floor((box.parentNode.getBoundingClientRect().bottom - box.getBoundingClientRect().top) / uiScale()) - WIN_BOTTOM;
  if (!(room > 100)) room = 440 * rows;
  const pitch = Math.floor(room / rows);
  box.style.height = (pitch * rows) + 'px';
  box.style.setProperty('--rail-h', pitch + 'px');
  box.style.setProperty('--rail-w', Math.floor((pitch - RAIL_EXTRA) * 2 / 3) + 'px');
  box.__rows = rows; box.__pitch = pitch; box.__first = 0; box.scrollTop = 0;
  placeVodMarks(box, box.offsetTop + 4);   // before the rows are written: the layout is read once, while the box is empty
  appendRails(rows + 2);
  box.__above = null; box.__below = null; railMarks(box);
  setHero(ui.rails[0].list && ui.rails[0].list[0]);
}
// Films and series show one row at a time, so the two arrows do not sit over the covers: they stay side by
// side at the right end of the heading line (`top`), lit while there are rows above / below.
function placeVodMarks(box, top) {
  const marks = WIN_MARKS['vod-grid'], up = $(marks[0]), down = $(marks[1]), hero = $('hero');
  const right = hero.offsetLeft + hero.offsetWidth;
  up.style.top = down.style.top = top + 'px';
  down.style.left = (right - 19) + 'px'; up.style.left = (right - 19 - 48) + 'px';   // 38 px marks, centred on `left` (CSS)
  box.__marks = marks;
}
const RAIL_EXTRA = 64;   // height a row of "Início" needs besides its covers: its heading and the spacing
// The row at `index` in view, moving whole rows (the rows not built yet still count as "more below").
function railSnap(box, index) {
  const rows = box.__rows || 1;
  let first = box.__first || 0;
  if (index < first) first = index; else if (index > first + rows - 1) first = index - rows + 1;
  const step = first - (box.__first || 0);
  box.__first = first; box.scrollTop = first * box.__pitch;
  railMarks(box);
  if (Math.abs(step) === 1) glideRows(box, first - 2, first + rows + 2, step * box.__pitch);
}
function railMarks(box) { const first = box.__first || 0; setMarks(box, first > 0, first + (box.__rows || 1) < ui.rails.length); }
const railUp = i => i === 0 ? 'vod-search' : 'rail-' + (i - 1);
function railHtml(i) {
  const kind = ui.vod.kind, rail = ui.rails[i];
  rail.list = filterItems(data[kind].items, rail.cat, '', kind);
  rail.shown = Math.min(RAIL_BATCH, rail.list.length);
  const fresh = rail.cat === CAT_NEW ? newCount(kind) : 0;
  return '<section class="rail"><h3>' + escapeHtml(rail.title) + '<span>' + fmt(rail.list.length) + '</span>' +
    (fresh ? '<em>' + fmt(fresh) + (fresh === 1 ? ' novo' : ' novos') + ' desde a última visita</em>' : '') + '</h3>' +
    '<div class="strip" data-zone="rail-' + i + '" data-dir="row" data-left="vod-cats" data-up="' + railUp(i) + '" data-down="rail-' + (i + 1) + '">' +
    rail.list.slice(0, rail.shown).map(coverHtml).join('') + railMoreHtml(rail) + '</div></section>';
}
function appendRails(count) {
  let html = '';
  for (let n = 0; n < count && ui.railsRendered < ui.rails.length; n++) html += railHtml(ui.railsRendered++);
  if (!html) return;
  const box = $('rails'), had = box.children.length;
  addHtml(box, 'beforeend', html);
  for (let k = had; k < box.children.length; k++) { const strip = box.children[k].lastElementChild; loadStripCovers(strip, 0); stripSnap(strip); }
}
/*
 * "Início" after a change of the user's own lists: only "Continuar assistindo" and "Meus favoritos" can differ.
 * A row that appears is inserted, one that emptied is removed, and in the two rows only the covers that entered
 * or left are touched; every other row keeps its elements (and its pictures). False: it has to be drawn whole.
 */
function patchRails(anchored) {
  const kind = ui.vod.kind, box = $('rails'), old = ui.rails, next = vodRails(kind), rows = box.__rows || 1;
  if (!box.children.length || !next.length || ui.railsOf !== data[kind].items) return false;
  const was = new Map(), stay = new Set(next.map(r => r.cat));
  for (let i = 0; i < box.children.length; i++) was.set(old[i].cat, { rail: old[i], el: box.children[i] });
  const topCat = (old[box.__first || 0] || old[0]).cat;
  let built = rows + 2;
  next.forEach((r, i) => { if (was.has(r.cat)) built = Math.max(built, i + 1); });
  was.forEach((o, cat) => { if (!stay.has(cat)) box.removeChild(o.el); });
  ui.rails = next; ui.railsRendered = Math.min(built, next.length);
  let at = box.firstElementChild;
  for (let i = 0; i < ui.railsRendered; i++) {
    const rail = next[i], o = was.get(rail.cat);
    if (!o) {
      if (at) addHtml(at, 'beforebegin', railHtml(i)); else addHtml(box, 'beforeend', railHtml(i));
      const strip = (at ? at.previousElementSibling : box.lastElementChild).lastElementChild;
      loadStripCovers(strip, 0); stripSnap(strip);
      continue;
    }
    if (o.el === at) at = at.nextElementSibling; else box.insertBefore(o.el, at);
    rail.list = o.rail.list; rail.shown = o.rail.shown;
    const strip = o.el.lastElementChild;
    if (zoneName(strip) !== 'rail-' + i) {
      strip.setAttribute('data-zone', 'rail-' + i); strip.setAttribute('data-up', railUp(i)); strip.setAttribute('data-down', 'rail-' + (i + 1));
    }
    if (rail.cat === CAT_FAV || rail.cat === CAT_CONT || rail.cat === CAT_LATER || rail.cat === CAT_EPS) patchStrip(o.el, strip, rail);
  }
  // the same row stays in view (with the selection elsewhere, a page at its top stays at its top)
  let first = 0;
  if (anchored || box.__first) for (let i = 0; i < next.length; i++) if (next[i].cat === topCat) { first = i; break; }
  box.__first = Math.max(0, Math.min(first, next.length - rows)); box.scrollTop = box.__first * box.__pitch;
  railMarks(box);
  return true;
}
function patchStrip(section, strip, rail) {
  rail.list = filterItems(data[ui.vod.kind].items, rail.cat, '', ui.vod.kind);
  rail.shown = Math.min(rail.list.length, Math.max(rail.shown, RAIL_BATCH));
  patchList(strip, rail.list.slice(0, rail.shown), coverHtml);
  const n = fmt(rail.list.length), more = strip.querySelector('.more'), html = railMoreHtml(rail);
  section.firstElementChild.querySelector('span').textContent = n;
  if (more && !html) more.remove(); else if (html && !more) addHtml(strip, 'beforeend', html); else if (more) more.firstElementChild.lastChild.nodeValue = n;
  const last = strip.__last && strip.__last.parentNode === strip ? Array.prototype.indexOf.call(strip.children, strip.__last) : 0;
  loadStripCovers(strip, last); stripSnap(strip, strip.children[last]);
}
function railMoreHtml(rail) {
  if (rail.shown < Math.min(rail.list.length, RAIL_MAX)) return '';
  if (rail.list.length <= rail.shown) return '';
  return '<button class="poster more" data-focusable data-more="' + escapeHtml(rail.cat) + '">' +
    '<span class="cover">Ver todos<br>' + fmt(rail.list.length) + '</span></button>';
}
// Adds the next covers to a row of "Início" (up to RAIL_MAX, then "Ver todos"); false when it is complete.
function railGrow(strip, rail) {
  const most = Math.min(rail.list.length, RAIL_MAX);
  if (rail.shown >= most) return false;
  const next = Math.min(rail.shown + RAIL_BATCH, most);
  addHtml(strip, 'beforeend', rail.list.slice(rail.shown, next).map(coverHtml).join(''));
  rail.shown = next;
  if (next >= most) addHtml(strip, 'beforeend', railMoreHtml(rail));
  return true;
}
function onRailFocus(strip, el) {
  const i = +zoneName(strip).slice(5);
  const rail = ui.rails[i];
  if (!rail) return;

  const box = $('rails');
  if (ui.railsRendered < i + box.__rows + 2) appendRails(i + box.__rows + 2 - ui.railsRendered);

  const index = Array.prototype.indexOf.call(strip.children, el);
  if (index >= rail.shown - stripMargin(strip)) railGrow(strip, rail);
  loadStripCovers(strip, index); stripSnap(strip, el, stepIn(strip));
  railSnap(box, i);
  if (!el.hasAttribute('data-more')) setHero(vodByKey(el.getAttribute('data-key')));
}

function setHero(item) {
  ui.heroItem = item || null;
  clearTimeout(timers.hero);
  $('hero').classList.remove('loading');
  if (!item) { $('hero').classList.add('empty'); return; }
  $('hero').classList.remove('empty');
  $('hero-title').textContent = item.name;
  const src = currentVariant(item);
  fillHero(item, (data.infoCache[src.key] || {}).info || null);
  if (item.kind !== 'movie' || data.infoCache[src.key] || !data.source || data.source.type !== 'xtream') return;
  // details on their way: line and synopsis wait as still placeholders (CSS only)
  $('hero').classList.add('loading');
  setHtml($('hero-meta'), HERO_SKELETON);
  timers.hero = setTimeout(() => {
    apiGet('get_vod_info', '&vod_id=' + encodeURIComponent(src.id)).then(res => {
      data.infoCache[src.key] = res || {}; capInfoCache();
      if (ui.heroItem === item) { $('hero').classList.remove('loading'); fillHero(item, (res || {}).info || null); }
    }).catch(() => { if (ui.heroItem === item) { $('hero').classList.remove('loading'); fillHero(item, null); } });
  }, 300);
}
// The synopsis takes all the room the title leaves in the banner. One that does not fit goes to the smaller text
// (.long), and only what is still too long ends in "…" (on the last whole line). Read once, then written.
const HERO_LONG_LINE = 27;   // line height of the smaller text (CSS)
function fitPlot() {
  const plot = $('hero-plot'), box = plot.parentNode;
  plot.classList.remove('long'); plot.style.webkitLineClamp = '';   // '' and not 'none', which Chromium 76 ignores: the last title's cut would stay
  const room = box.clientHeight;
  if (!room || plot.offsetHeight <= room) return;
  plot.classList.add('long'); plot.style.webkitLineClamp = String(Math.max(1, Math.floor(room / HERO_LONG_LINE)));
}
// the line under the title while it waits: the three chips most films end up with, then the genres
const HERO_SKELETON = '<span class="hm-chip">0000</span><span class="hm-chip">0h 00min</span><span class="hm-chip">★ 0,0</span><span class="hm-text"></span>';
function fillHero(item, info) {
  info = info || {};
  const year = String(info.releasedate || info.releaseDate || item.year || '').slice(0, 4);
  const rating = info.rating || item.rating;
  const duration = fmtDuration(info.duration);
  // year, length and rating as small chips (the look of the title page), then genres and category as plain text
  const chip = (text, cls) => text ? '<span class="hm-chip' + (cls || '') + '">' + escapeHtml(text) + '</span>' : '';
  const genres = genreNames(item, info, 3);
  const at = item.kind === 'series' ? resume.series[item.key] : null;
  const going = at && at.pos > 15000 && !isSeen(item.key, at.ep) ? 'Continuar T' + at.season + ' E' + at.num + (at.dur > at.pos ? ' · ' + minutesLeft(at.dur - at.pos) : '') : '';
  setHtml($('hero-meta'), chip(going, ' go') + chip(year) + chip(duration) + chip(rating && +rating ? '★ ' + String(Math.round(+rating * 10) / 10).replace('.', ',') : '', ' star') +
    '<span class="hm-text">' + escapeHtml(genres.concat(catPlain(item.cat) || []).filter((g, i, all) => all.findIndex(x => normalize(x) === normalize(g)) === i).join('  ·  ')) + '</span>');
  $('hero-plot').textContent = info.plot || info.description || item.plot || '';
  fitPlot();
  // The wide picture of a film comes only with its details (one request per film), so it is remembered on the
  // item once seen. Until the right picture has loaded the banner is plain: never the previous film's picture,
  // never the cover stretched, never an image without a picture in it.
  const backdrop = fixLogo(Array.isArray(info.backdrop_path) ? info.backdrop_path[0] : info.backdrop_path) || item.backdrop || '';
  if (backdrop && !item.backdrop) item.backdrop = backdrop;
  const img = $('hero-img');
  if (ui.heroSrc === backdrop) return;
  ui.heroSrc = backdrop;
  img.classList.remove('on');
  if (!backdrop) return;
  img.onload = () => { if (ui.heroSrc === backdrop && img.naturalWidth > 0) img.classList.add('on'); };
  img.onerror = () => { img.classList.remove('on'); };
  img.src = backdrop;
}

/* ---------- seeded favourites (once per TV) ---------- */

const SEED_VERSION = '2';
// Adds a starter set of favourite channels once per TV. Version 2 dropped Paramount from the set.
function seedFavorites() {
  let done;
  try { done = localStorage.getItem(LS_SEED); } catch (e) { return; }
  if (done === SEED_VERSION || !data.live.items.length) return;
  if (done === '1') {
    data.live.items.forEach(it => { if (favs.live[it.key] && /\bparamount\b/.test(normalize(it.name))) delete favs.live[it.key]; });
    saveJson(LS_FAVS, favs);
    try { localStorage.setItem(LS_SEED, SEED_VERSION); } catch (e) {}
    return;
  }
  const wanted = name => {
    const n = normalize(name);
    if (/\btelecine\b/.test(n)) return !/\bcult\b/.test(n);
    if (/\bhbo\b/.test(n)) return true;
    if (/\bglobo\b/.test(n) && /blumenau/.test(n)) return true;
    if (/\bnsc\b/.test(n) && /blumenau/.test(n)) return true;
    if (/sport|kids|novelas/.test(n)) return false;
    return /\b(tnt|cinemax|megapix|space|axn|amc|tcm|studio universal|sony channel|warner|universal tv|star channel)\b/.test(n) || /\bfx\b/.test(n);
  };
  let added = 0;
  data.live.items.forEach(it => {
    if (it.adult || favs.live[it.key] || !wanted(it.name)) return;
    favs.live[it.key] = 1; added++;
  });
  saveJson(LS_FAVS, favs);
  try { localStorage.setItem(LS_SEED, SEED_VERSION); } catch (e) {}
  ui.seeded = added;
}

function ensureVodRendered(item, top) {
  const index = ui.vod.list.indexOf(item);
  if (index === -1) return null;
  winShow($('vod-grid'), index, top);
 
  return findRow($('vod-grid'), item.key);
}
function vodByKey(key) { return getIndex(data[ui.vod.kind].items).byKey[key] || null; }

/* ---------- tabs ---------- */

function switchTab(tab, focusContent) {
  const previous = ui.tab;
  hideGuide();
  ui.tab = tab; ui.strip = null;
  const tabs = document.querySelectorAll('.tab');
  for (let i = 0; i < tabs.length; i++) tabs[i].classList.toggle('active', tabs[i].getAttribute('data-tab') === tab);
  const isVod = tab === 'movies' || tab === 'series';
  $('screen-live').classList.toggle('hidden', tab !== 'live');
  $('screen-vod').classList.toggle('hidden', !isVod);
  $('screen-settings').classList.toggle('hidden', tab !== 'settings');
  $('app').classList.toggle('live', tab === 'live');
  if (tab !== 'live' && previous === 'live' && player.item && !player.full) stopVideo();

  if (tab === 'live') {
    layoutLive();
    renderCats('live');
    renderLiveList(false); stale.live = false;
    // back on the channel that was selected (the list is rebuilt, only its position is kept)
    const liveRow = ui.focusedLive && ensureLiveRendered(ui.focusedLive);
    if (liveRow) $('live-chans').__last = liveRow;
    if (!ui.focusedLive) showPreviewCover(null);
    if (focusContent) { if (!focusZone('live-chans')) focusZone('live-cats'); }
  } else if (isVod) {
    ui.vod.kind = tab;
    markVisit(tab);
    $('vod-search').value = ui.vodState[tab].query;
    $('vod-search').placeholder = tab === 'movies' ? 'Buscar filme…' : 'Buscar série…';
    setHtml($('vod-cats'), ''); setHtml($('vod-grid'), ''); setHtml($('rails'), ''); $('vod-count').textContent = '';
    setHero(null); $('vod-title').classList.add('hidden');   // nothing of the other section stays while this one loads
    const showVod = async () => {
      if (ui.tab !== tab) return;
      if (data[tab].pending && !ui.detail && !player.item) {
        const pending = data[tab].pending;
        data[tab].pending = null;
        await applyVod(tab, pending);
        if (ui.tab !== tab) return;
      }
      renderCats('vod');
      renderVod(false); stale[tab] = false;
      // back on the title that was selected in this section
      const st = ui.vodState[tab], lastItem = !vodHomeActive() && st.last && vodByKey(st.last);
      const lastEl = lastItem && ensureVodRendered(lastItem);
      if (lastEl) { $('vod-grid').__last = lastEl; setHero(lastItem); }
      if (focusContent) focusVodContent();
    };
    if (data[tab].loaded) showVod(); else loadVod(tab).then(showVod);
  } else if (tab === 'settings') {
    renderSettings();
    if (focusContent) focusZone('settings');
  }
}

/* ---------- settings ---------- */

function renderSettings() {
  $('btn-setup-value').textContent = remote.paired ? 'Pareada' : 'Não pareada';
  $('set-sort-value').textContent = settings.sort === 'az' ? 'Alfabética (A–Z)' : 'Ordem do provedor';
  $('set-aspect-value').textContent = ASPECTS[settings.aspect].label;
  $('set-scale-value').textContent = (UI_SCALES[settings.uiScale] || UI_SCALES[0]).label;
  $('set-audit-value').textContent = auditLog.length ? fmt(auditLog.length) + ' registros' : 'Vazio';
  $('set-remind-value').textContent = reminders.length ? fmt(reminders.length) + (reminders.length === 1 ? ' criado' : ' criados') : 'Nenhum';
  $('set-ext-value').textContent = settings.liveExt ? (settings.liveExt === 'm3u8' ? 'HLS (m3u8)' : 'MPEG-TS (ts)')
    : 'Padrão (MPEG-TS)';
  $('set-remsound-value').textContent = REM_SOUNDS[settings.remSound].label;
  $('set-backup-value').textContent = !fsOk() ? 'Indisponível'
    : backup.failed ? 'Falhou, vai tentar de novo' : 'Automática ligada';
  $('set-restore-value').textContent = backup.confirm > Date.now() ? 'OK de novo confirma' : '';
  $('set-group-value').textContent = settings.group ? 'Ligado' : 'Desligado';
  $('set-epimg-value').textContent = settings.hideEpImages ? 'Ligado' : 'Desligado';
  $('set-trailer-value').textContent = 'Modo ' + (settings.trailerMode + 1) + ' de 3';
  $('set-pin-value').textContent = ui.adultUnlocked ? 'Liberado · OK bloqueia de novo' : '••••';
  $('set-ext').classList.toggle('hidden', !data.source || data.source.type !== 'xtream');
  refreshSetCard();
}
function accountFacts() {
  const a = data.account, facts = [];
  if (a) {
    facts.push(['Situação', a.status === 'Active' ? 'Ativa' : (a.status || 'Desconhecida')]);
    if (a.exp_date && +a.exp_date > 0) {
      const d = new Date(+a.exp_date * 1000);
      facts.push(['Válida até', pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear()]);
    } else facts.push(['Validade', 'Sem data de vencimento']);
    if (a.max_connections) facts.push(['Telas ao mesmo tempo', String(a.max_connections)]);
  } else facts.push(['Tipo de lista', data.live.items.length ? 'M3U' : '—']);
  facts.push(['Canais ao vivo', fmt(data.live.items.length)]);
  if (data.movies.loaded) facts.push(['Filmes', fmt(data.movies.items.length)]);
  if (data.series.loaded) facts.push(['Séries', fmt(data.series.items.length)]);
  facts.push(['Versão do app', VERSION]);
  return facts;
}
function renderAccount() {
  const a = data.account;
  remoteExpiryCheck();
  $('set-account-value').textContent = a ? (a.status === 'Active' ? 'Ativa' : (a.status || '')) : (data.live.items.length ? 'M3U' : '');
  if (ui.setId === 'set-account') refreshSetCard();
}

/* ---------- settings: the card beside the list ----------
 * The card explains the option under the cursor: what it does, each value,
 * a small drawn example where it helps, and its own actions when it has any
 * (zone "set-card", reached with OK or Right). All text here is fixed; only
 * values that come from the list or the user go through escapeHtml.
 */
const dItem = (inner, label, on) => '<div class="d-item' + (on ? ' on' : '') + '"><div class="d-screen">' + inner + '</div><span>' + label + '</span></div>';
const dRows = rows => rows.map(r => '<i class="d-row">' + r + '</i>').join('');
const dGrid = (cols, n) => '<div class="d-grid" style="--c:' + cols + '">' + new Array(n + 1).join('<i></i>') + '</div>';
// films and series as they are laid out: the banner, then the row(s) of covers
const dVod = (cols, n) => '<div class="d-vod"><u></u>' + dGrid(cols, n) + '</div>';
const KEY_HELP = [
  ['Nas listas', [
    ['OK', 'No canal abre a prévia; de novo, a tela cheia'],
    ['Segurar OK', 'Escolhe em que lista fica; episódio: assistido'],
    ['▶', 'No canal: qualidades, prévia e "A seguir"'],
    ['Voltar', 'Volta um passo; numa lista, vai para a caixa de busca']
  ]],
  ['TV ao vivo em tela cheia', [
    ['▲ ▼', 'Trocam de canal (CH + e CH − também)'],
    ['◀', 'Volta ao canal anterior'],
    ['▶', 'Abre a lista de canais'],
    ['OK', 'Opções: qualidade, programação, sinal, áudio e formato']
  ]],
  ['Filmes e séries', [
    ['◀ ▶', 'Movem o marcador na barra; repetir acelera'],
    ['OK', 'Pausa; depois de mover o marcador, confirma']
  ]]
];
const SET_INFO = {
  'set-account': {
    sec: 'Conta',
    demo: () => '<dl class="sc-facts">' + accountFacts().map(f => '<div><dt>' + escapeHtml(f[0]) + '</dt><dd>' + escapeHtml(f[1]) + '</dd></div>').join('') + '</dl>'
  },
  'set-keys': {
    sec: 'Conta',
    demo: () => KEY_HELP.map(g => '<h4 class="sc-h">' + g[0] + '</h4><ul class="sc-keys">' +
      g[1].map(k => '<li><b>' + k[0] + '</b><span>' + k[1] + '</span></li>').join('') + '</ul>').join('')
  },
  'set-scale': {
    sec: 'Imagem e reprodução',
    text: ['Muda o tamanho de textos, capas e listas em todo o app.'],
    demo: () => dItem(dVod(10, 20), 'Reduzido', settings.uiScale === 1) + dItem(dVod(6, 6), 'Padrão', !settings.uiScale) + dItem(dVod(5, 5), 'Ampliado', settings.uiScale === 2),
    opts: () => [['Reduzido', 'Mostra mais itens por tela: duas fileiras de filmes e séries.', settings.uiScale === 1],
      ['Padrão', 'Um título em destaque e uma fileira de capas por vez.', !settings.uiScale],
      ['Ampliado', 'Mais fácil de ler de longe, também com uma fileira por vez.', settings.uiScale === 2]]
  },
  'set-aspect': {
    sec: 'Imagem e reprodução',
    text: ['Define como a imagem ocupa a tela quando o vídeo tem um formato diferente do da TV. Na tela cheia, o ícone ao lado da estrela troca o formato; a escolha vale para tudo.'],
    demo: () => dItem('<div class="d-pic fit"><i></i></div>', 'Ajustar', settings.aspect === 0) + dItem('<div class="d-pic fill"><i></i></div>', 'Preencher', settings.aspect === 1) +
      dItem('<div class="d-pic auto"><i></i><em>auto</em></div>', 'Automático', settings.aspect === 2),
    opts: () => [['Ajustar (original)', 'Mostra a imagem inteira, com faixas pretas se for preciso.', settings.aspect === 0],
      ['Preencher a tela', 'Estica a imagem até ocupar tudo. Pode deformar.', settings.aspect === 1],
      ['Automático', 'A TV escolhe o formato de acordo com o sinal.', settings.aspect === 2]]
  },
  'set-ext': {
    sec: 'Imagem e reprodução',
    text: ['Formato em que os canais ao vivo são pedidos ao provedor. A mudança vale a partir do próximo canal aberto.'],
    opts: () => [['MPEG-TS', 'Fluxo contínuo de vídeo, com menos atraso em relação à transmissão.', settings.liveExt !== 'm3u8'],
      ['HLS (m3u8)', 'Vídeo entregue em pequenos trechos. Tolera melhor uma rede instável, com um pouco mais de atraso.', settings.liveExt === 'm3u8']]
  },
  'set-trailer': {
    sec: 'Imagem e reprodução',
    text: ['O trailer abre no aplicativo do YouTube da TV. Cada modelo de TV aceita um jeito diferente de receber o vídeo: se o trailer não abrir, troque de modo e tente de novo.'],
    opts: () => [['Modo 1', 'Abre o app do YouTube e envia o vídeo dentro de um comando estruturado.', settings.trailerMode === 0],
      ['Modo 2', 'Abre o app do YouTube e envia só o código do vídeo, em texto simples.', settings.trailerMode === 1],
      ['Modo 3', 'Pede à TV para abrir o endereço do vídeo. A TV escolhe o aplicativo, que pode ser o navegador.', settings.trailerMode === 2]]
  },
  'set-sort': {
    sec: 'Listas',
    text: ['Ordem em que canais, filmes e séries aparecem nas listas.'],
    demo: () => dItem(dRows(['AXN', 'Band', 'Cinemax', 'Globo']), 'Alfabética', settings.sort === 'az') + dItem(dRows(['Globo', 'Band', 'AXN', 'Cinemax']), 'Do provedor', settings.sort !== 'az'),
    opts: () => [['Alfabética (A–Z)', 'Por nome, de A a Z.', settings.sort === 'az'],
      ['Ordem do provedor', 'Na sequência em que o provedor montou a lista.', settings.sort !== 'az']]
  },
  'set-epimg': {
    sec: 'Listas',
    text: ['Cada episódio mostra sua imagem e sua sinopse, quando o provedor manda.',
      'Ligado, as duas ficam escondidas nos episódios que você ainda não viu, e a imagem nem é baixada: evita spoiler.'],
    opts: () => [['Desligado', 'Mostra imagem e sinopse de qualquer episódio.', !settings.hideEpImages],
      ['Ligado', 'Só mostra imagem e sinopse de episódio já assistido. Nos outros aparece um olho cortado.', !!settings.hideEpImages]]
  },
  'set-group': {
    sec: 'Listas',
    text: ['Junta as versões do mesmo canal (4K, FHD, HD, SD) em uma linha só.'],
    demo: () => dItem(dRows(['Telecine 4K', 'Telecine FHD', 'Telecine HD']), 'Desligado', !settings.group) + dItem(dRows(['Telecine <u>4K</u><u>FHD</u><u>HD</u>', 'TNT <u>FHD</u><u>HD</u>']), 'Ligado', settings.group),
    opts: () => [['Ligado', 'Cada canal aparece uma vez e abre na melhor qualidade. A troca de qualidade fica nas opções do canal.', settings.group],
      ['Desligado', 'Cada qualidade aparece como um canal separado na lista.', !settings.group]]
  },
  'set-remsound': {
    sec: 'Lembretes',
    text: ['O som toca quando um lembrete aparece, para avisar mesmo se ninguém estiver olhando para a tela.',
      'OK passa para o próximo som e toca uma amostra.'],
    opts: () => REM_SOUNDS.map((kind, i) => [kind.label, i ? '' : 'O lembrete aparece em silêncio.', settings.remSound === i])
  },
  'set-remind': {
    sec: 'Lembretes',
    text: ['O lembrete avisa 2 minutos antes de o programa começar, em qualquer tela do app.',
      'Para criar um, escolha um programa que ainda vai começar: no Guia dos favoritos ou em "A seguir", ao lado do canal.'],
    actions: () => {
      if (!reminders.length) return '<p class="sc-empty">Nenhum lembrete criado.</p>';
      const today = new Date().toDateString();
      return '<button class="sc-act all" data-focusable data-act="rem-all">' + ic('close', true) +
        (ui.remAll > Date.now() ? 'OK de novo para apagar todos' : 'Apagar todos (' + fmt(reminders.length) + ')') + '</button>' +
        reminders.map(r => {
          const d = new Date(r.start);
          const day = d.toDateString() === today ? 'Hoje' : pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1);
          return '<button class="sc-act" data-focusable data-act="rem-one" data-k="' + escapeHtml(r.k) + '" data-s="' + (+r.start) + '">' +
            '<span class="when">' + day + ' ' + formatClock(d) + '</span><span class="what">' + escapeHtml(r.title || '') +
            '<small>' + escapeHtml(r.name || '') + '</small></span><span class="x">Apagar</span></button>';
        }).join('');
    }
  },
  'set-pin': {
    sec: 'Conteúdo adulto',
    text: ['Canais, filmes e séries adultos ficam fora das listas e da busca.',
      'Com o código de 4 dígitos, a categoria Adultos aparece até você bloquear de novo ou fechar o app.']
  },
  'set-pin-change': {
    sec: 'Conteúdo adulto',
    text: ['Troca o código de 4 dígitos. O app pede o código atual e depois o novo, duas vezes.',
      'O código fica guardado só nesta TV.']
  },
  'set-backup': {
    sec: 'Cópia de segurança',
    text: ['Favoritos, Assistir depois, progresso, assistidos, canais e buscas recentes, lembretes e ajustes são copiados sozinhos para a memória da TV, até 3 minutos depois de uma mudança e ao sair do app. Voltam sozinhos numa reinstalação.',
      'Esta opção grava a mesma cópia num pendrive, para levar a outra TV. O endereço da lista, o login do provedor e o código de acesso não entram na cópia.'],
    demo: () => '<ol class="sc-steps"><li>Conecte um pendrive na TV</li><li>Use esta opção para gravar a cópia</li><li>Na outra TV, use Restaurar cópia</li></ol>' +
      (backup.at ? '<p class="sc-note">Última cópia automática: ' + formatClock(new Date(backup.at)) + '</p>' : '')
  },
  'set-restore': {
    sec: 'Cópia de segurança',
    text: ['Traz de volta favoritos, Assistir depois, progresso e ajustes de uma cópia. O app procura primeiro no pendrive e, sem pendrive, usa a cópia guardada na TV.',
      'O conteúdo atual do app é substituído pelo da cópia e o app reinicia. Por isso a opção pede confirmação.']
  },
  'set-audit': {
    sec: 'Diagnóstico',
    text: ['Lista as falhas de reprodução mais recentes: canal que caiu, troca automática de qualidade e reconexões.',
      'Ajuda a ver se o problema está em um canal ou no provedor.']
  },
  'set-diag': {
    sec: 'Diagnóstico',
    text: ['Mostra o que o provedor informa: tipo de lista, quantidades e campos disponíveis.', 'Usuário e senha aparecem ocultos.']
  },
  'set-survey': {
    sec: 'Diagnóstico',
    text: ['Pede ao provedor os detalhes de 30 séries, uma por vez, e conta quantas trazem sinopse, imagem, nota e legendas nos episódios.',
      'Leva menos de um minuto. O resultado abre em Dados do provedor.']
  },
  'btn-reload': {
    sec: 'Lista',
    text: ['Confere no portal qual é a lista desta TV e busca de novo canais, filmes e séries.', 'O app já faz isso sozinho ao abrir e a cada hora.']
  },
  'btn-setup': {
    sec: 'Lista',
    text: ['A lista desta TV é escolhida no portal, pelo celular ou computador. Aqui você pareia a TV com o portal.',
      'O endereço da lista nunca é digitado nem mostrado na TV.']
  }
};
function showSetCard(id) {
  const info = SET_INFO[id], row = $(id);
  if (!info || !row) return;
  ui.setId = id;
  const value = row.querySelector('.s-value');
  const now = value && !value.firstElementChild ? value.textContent.trim() : '';
  const demo = info.demo ? info.demo() : '';
  const opts = info.opts ? info.opts() : [];
  setHtml($('set-card'),
    '<p class="sc-k">' + info.sec + '</p><h2 class="sc-t">' + escapeHtml(row.querySelector('.s-title').textContent) + '</h2>' +
    (now && now !== '••••' && now !== '{ }' ? '<p class="sc-now"><b>' + escapeHtml(now) + '</b></p>' : '') +
    (info.text || []).map(t => '<p class="sc-p">' + t + '</p>').join('') +
    (demo ? '<div class="sc-demo' + (demo.indexOf('d-item') !== -1 ? ' row' : '') + '">' + demo + '</div>' : '') +
    (opts.length ? '<dl class="sc-opts">' + opts.map(o => '<div' + (o[2] ? ' class="on"' : '') + '><dt>' + o[0] + '</dt><dd>' + o[1] + '</dd></div>').join('') + '</dl>' : '') +
    (info.actions ? '<div id="set-actions" class="list" data-zone="set-card" data-left="settings">' + info.actions() + '</div>' : ''));
}

/*
 * The settings list: headings and options are rows of one height, a whole number of them on screen, and the list
 * moves by whole rows, so none is ever cut. A heading comes into view with the first option under it.
 */
const SET_PITCH = 76;   // at least a 68 px row + the 8 px gap; rows grow to fill the column (--row-h)
function fitSettings() {
  const list = $('settings-list');
  if (!list.offsetHeight) return;
  list.__k = uiScale();
  fitRows(list, SET_PITCH, ['st-up', 'st-down'], false, true);
  settingsSnap(list, list.contains(document.activeElement) ? document.activeElement : null);
}
function settingsSnap(list, focused) {
  if (list.__k !== uiScale()) { fitSettings(); return; }
  const rows = Array.prototype.filter.call(list.children, n => n.offsetParent !== null), at = rows.indexOf(focused), n = list.__rows;
  let first = list.__first || 0;
  if (at >= 0) {
    const from = at && rows[at - 1].classList.contains('s-sec') ? at - 1 : at;
    if (from < first) first = from; else if (at > first + n - 1) first = at - n + 1;
  }
  list.__first = first = Math.max(0, Math.min(first, rows.length - n));
  list.scrollTop = first * list.__pitch;
  setMarks(list, first > 0, first + n < rows.length);
}
// Redraws the card for the option it is showing, unless the cursor is inside it.
function refreshSetCard() {
  const card = $('set-card');
  if (ui.tab !== 'settings' || card.contains(document.activeElement)) return;
  showSetCard(ui.setId || 'set-account');
}
function setCardAct(btn) {
  const act = btn.getAttribute('data-act');
  let at = Array.prototype.indexOf.call(btn.parentNode.children, btn);
  if (act === 'rem-all') {
    if (!(ui.remAll > Date.now())) ui.remAll = Date.now() + 6000;   // a second OK confirms
    else {
      const n = reminders.length;
      ui.remAll = 0; reminders = []; saveReminders();
      toast(fmt(n) + (n === 1 ? ' lembrete apagado.' : ' lembretes apagados.'));
    }
  } else if (act === 'rem-one') {
    const k = btn.getAttribute('data-k'), s = +btn.getAttribute('data-s');
    reminders = reminders.filter(r => !(r.k === k && +r.start === s));
    saveReminders();
    ui.remAll = 0;
    toast('Lembrete apagado.');
  } else return;
  renderSettings();
  showSetCard('set-remind');
  const items = $('set-card').querySelectorAll('[data-focusable]');
  if (items.length) focusEl(items[Math.min(at, items.length - 1)]);
  else $('set-remind').focus();
}

/* ---------- title page (movie / series) ---------- */

/*
 * One page for films and series (`#show`; `film` marks the first). A film has no episodes: its page opens on
 * "Detalhes", with the whole hero (synopsis and buttons) above it.
 */
const isSeries = () => !!ui.detail && ui.detail.item.kind === 'series';
function openDetail(item, keepFrom) {
  if (!keepFrom) ui.detailTrail = [];
  const from = keepFrom && ui.detail ? ui.detail.from : document.activeElement;
  clearTimeout(timers.similar);
  ui.detail = { item, info: null, seasons: null, seasonKeys: [], season: null, from, plot: item.plot || '' };
  $('detail').classList.toggle('no-pic', !item.backdrop);
  setBackdrop(item.backdrop);
  $('detail').classList.remove('hidden');
  openShow(item);
  updateDetailButtons();
  $('sh-play').focus({ preventScroll: true });
  timers.similar = setTimeout(() => { if (ui.detail && ui.detail.item === item && !ui.detail.similar) renderShowSimilar(item); }, 350);
  loadDetailInfo();
}

/*
 * Title page backdrop: a screen-sized version is decoded off the main thread
 * first and only then shown, so opening a title never waits for a large image.
 */
function setBackdrop(url) {
  const box = $('detail-backdrop');
  url = url ? String(url).replace(/(image\.tmdb\.org\/t\/p\/)original\//, '$1w1280/') : '';
  if (box.__url === url) return;
  box.__url = url;
  box.classList.remove('on');
  if (!url) { box.style.backgroundImage = ''; return; }
  const pre = new Image();
  pre.decoding = 'async';
  pre.onload = () => {
    if (box.__url !== url) return;
    box.style.backgroundImage = 'url("' + url.replace(/"/g, '%22') + '")';
    box.classList.add('on');
  };
  pre.src = url;
}
// "01:42:33" -> "1h 42min"; "00:24:10" -> "24 min". Anything else is returned as is.
function fmtDuration(value) {
  const m = String(value || '').match(/^(\d+):(\d{2}):(\d{2})$/);
  if (!m) return String(value || '');
  const h = +m[1], min = +m[2];
  if (!h && !min) return '';
  return h ? h + 'h' + (min ? ' ' + min + 'min' : '') : min + ' min';
}
// Similar titles: same category, ranked by shared genre, close year and rating.
function similarTo(item, max) {
  const kind = item.kind === 'movie' ? 'movies' : 'series';
  const pool = getIndex(data[kind].items).cats[item.cat] || [];
  const mine = normalize(item.genre || '').split(/[,/|]/).map(g => g.trim()).filter(Boolean);
  const year = +item.year || 0, scored = [];
  const step = pool.length > 3000 ? Math.ceil(pool.length / 3000) : 1;
  for (let i = 0; i < pool.length; i += step) {
    const it = pool[i];
    if (it === item || it.adult) continue;
    let score = ratingOf(it) / 4;
    if (mine.length && it.genre) { const g = normalize(it.genre); for (let m = 0; m < mine.length; m++) if (g.includes(mine[m])) score += 3; }
    if (year && +it.year) { const diff = Math.abs(year - +it.year); score += diff <= 2 ? 2 : (diff <= 6 ? 1 : 0); }
    scored.push({ it, s: score });
  }
  scored.sort((x, y) => y.s - x.s);
  return scored.slice(0, max || 14).map(x => x.it);
}

/*
 * Loads what the provider knows about the title. `switching` = another version of the same title was
 * chosen (dubbed, subtitled, 4K): it is the same work, so the page stays as it is - title, picture,
 * synopsis, facts, similar titles - and only what belongs to the file is replaced when the answer
 * arrives: the file details, the trailer, and for a series its episodes (their ids differ per version).
 */
function loadDetailInfo(switching) {
  const d = ui.detail;
  if (!d) return;
  const item = d.item, src = currentVariant(item), show = item.kind === 'series';
  d.seasons = null; d.seasonKeys = [];
  // .loading draws still placeholders (CSS only) where what the provider sends will appear
  $('detail').classList.remove('loading');
  if (show && src.local) { setSeasons(item, src.local); return; }
  if (!data.source || data.source.type !== 'xtream') { if (show) showFailed('Esta lista não traz os episódios.'); else renderFilm(); return; }
  const cached = data.infoCache[src.key];
  const settle = () => { if (ui.detail && ui.detail.item === item && currentVariant(item) === src) $('detail').classList.remove('loading'); };
  if (!cached && show) showWaiting(switching);
  else if (!cached && !switching) $('detail').classList.add('loading');
  const task = cached ? Promise.resolve(cached)
    : apiGet(item.kind === 'movie' ? 'get_vod_info' : 'get_series_info',
        (item.kind === 'movie' ? '&vod_id=' : '&series_id=') + encodeURIComponent(src.id));
  task.then(res => {
    data.infoCache[src.key] = res; capInfoCache();
    if (!ui.detail || ui.detail.item !== item || currentVariant(item) !== src) return;
    settle();
    fillDetail(item, res || {}, switching);
  }).catch(() => {
    settle();
    // no answer: show what the list already knew about the title instead of the placeholders
    if (!ui.detail || ui.detail.item !== item || currentVariant(item) !== src) return;
    if (show) showFailed('Não consegui carregar os episódios desta série.');
    else if (!switching) renderFilm();
  });
}

function setVodVariant(index) {
  const d = ui.detail;
  if (!d || !d.item.variants || !d.item.variants[index]) return;
  const item = d.item;
  if (item.sel !== index) {
    item.sel = index;
    versionPref[item.key] = item.variants[index].item.key;
    saveJson(LS_VERSION, versionPref);

    const audio = item.variants[index].audio;
    if (audio !== settings.vodAudio) { settings.vodAudio = audio; saveSettings(); }
    loadDetailInfo(true);
  }
  closeSide(true); renderShowVersions(); updateDetailButtons();
}

// The episodes of a get_series_info answer, per season. When the provider does not say when it added one, its date counts.
function episodesOf(res) {
  const seasons = bare(), episodes = (res && res.episodes) || {};
  Object.keys(episodes).forEach(season => {
    seasons[season] = entriesOf(episodes[season]).map(e => {
      const info = e.info || {}, date = String(info.release_date || info.releasedate || info.air_date || '');
      return {
        id: e.id,
        num: +e.episode_num || 0,
        title: e.title || '',
        ext: e.container_extension || 'mp4',
        duration: info.duration || '',
        added: +e.added || (Date.parse(date) || 0) / 1000,
        plot: String(info.plot || ''),
        image: fixLogo(info.movie_image || info.cover_big || ''),
        date,
        rating: +info.rating || 0
      };
    });
  });
  return seasons;
}
function fillDetail(item, res, switching) {
  let info = res.info || {};
  if (switching && ui.detail.info) {   // same work: keep what is already shown wherever this version says nothing
    const merged = Object.assign({}, ui.detail.info);
    Object.keys(info).forEach(k => { const v = info[k]; if (v !== '' && v !== null && v !== undefined && !(Array.isArray(v) && !v.length)) merged[k] = v; });
    ['video', 'audio', 'bitrate', 'duration', 'duration_secs', 'youtube_trailer'].forEach(k => { merged[k] = info[k]; });   // these describe the file
    info = merged;
  }
  ui.detail.info = info;
  ui.detail.trailer = youtubeId(info.youtube_trailer) || currentVariant(item).trailer || '';
  ui.detail.plot = info.plot || info.description || item.plot || '';
  if (!switching) {   // pictures belong to the work, not to the version
    const backdrop = Array.isArray(info.backdrop_path) ? info.backdrop_path[0] : info.backdrop_path;
    if (backdrop) { setBackdrop(backdrop); $('detail').classList.remove('no-pic'); }
    const cover = info.movie_image || info.cover_big || info.cover;
    ui.detail.cover = cover || '';
    if (cover && !item.logo) setShowPoster(cover);
  }
  if (item.kind === 'movie') renderFilm();
  else {
    ui.seriesFields = seriesFields(item.name, res);
    const seasons = episodesOf(res);
    const about = {};
    (Array.isArray(res.seasons) ? res.seasons : []).forEach(sn => {
      if (sn && sn.season_number !== undefined) about[String(sn.season_number)] = { air: String(sn.air_date || ''), cover: fixLogo(sn.cover_big || sn.cover || ''), overview: String(sn.overview || '').trim() };
    });
    ui.detail.seasonAbout = about;
    setSeasons(item, seasons);
  }
}

/*
 * Whole-row lists (categories, the episodes and seasons over the video, the side sheet of a series) show a
 * whole number of rows of one fixed height and scroll one whole row at a time, like the channel list: never
 * half a row at the top or the bottom. `pitch` = row height + gap, mirrored in CSS; the 6 px padding leaves
 * room for the focus ring.
 */
const ROW_GAP = 8, ROW_PAD = 6, PEP_PITCH = [96, 96, 84], PSEASON_PITCH = 142, PCHAN_PITCH = 78, PGUIDE_PITCH = 68;   // over the video: episodes by interface size, seasons, channels, programmes
const CAT_PITCH = 62;   // category lists: at least a 54 px row + 8 px gap; rows grow to fill the column (--row-h)
const WIN_MARKS = { 'live-chans': ['ch-up', 'ch-down'], 'vod-grid': ['vg-up', 'vg-down'], 'sr-grid': ['sr-up', 'sr-down'] };
const CAT_MARKS = { 'live-cats': ['lc-up', 'lc-down'], 'vod-cats': ['vc-up', 'vc-down'] };
/*
 * Floating arrows: two small marks, one on the top edge and one on the bottom edge of a list, shown only
 * while there is something beyond that edge. `marks` = their two ids. They are placed once (placeMarks,
 * the only layout read) and afterwards only switched on and off when the answer changes (setMarks).
 */
function placeMarks(box, marks, height, inset) {
  const up = $(marks[0]), down = $(marks[1]), top = box.offsetTop, mid = box.offsetLeft + box.offsetWidth / 2;
  up.style.left = mid + 'px'; down.style.left = mid + 'px';
  // each arrow sits half over the edge of the first / last row, so it reads as floating above the list (38 = its size in CSS)
  up.style.top = (top + ROW_PAD - 19) + 'px'; const room = down.offsetParent ? down.offsetParent.clientHeight : 0;   // never past the bottom of its column (the screen edge)
  down.style.top = Math.min(top + height - ROW_PAD - 19 - (inset || 0), room > 60 ? room - 38 - 10 : 1e6) + 'px';   // inset: lists that end at the screen edge keep the arrow inside
  box.__marks = marks;
}
function setMarks(box, above, below) {
  const marks = box.__marks;
  if (!marks) return;
  if (box.__above !== above) { box.__above = above; $(marks[0]).classList.toggle('hidden', !above); }
  if (box.__below !== below) { box.__below = below; $(marks[1]).classList.toggle('hidden', !below); }
}
// Fixed height for a whole number of rows.
function fitRows(box, pitch, marks, keep, fill) {
  box.style.flex = ''; box.style.height = '';          // let it fill its panel, measure once, then fix the height
  const room = box.clientHeight - 2 * ROW_PAD + ROW_GAP;
  const rows = Math.max(1, Math.floor(room / pitch));
  // fill: the rows grow a little so the last one ends where the panel ends (as the channel list does)
  if (fill) { pitch = Math.max(pitch, Math.floor(room / rows)); box.style.setProperty('--row-h', (pitch - ROW_GAP) + 'px'); }
  const height = rows * pitch - ROW_GAP + 2 * ROW_PAD;
  box.style.flex = '0 0 auto'; box.style.height = height + 'px';
  box.__rows = rows; box.__pitch = pitch;
  placeMarks(box, marks, height);
  const at = keep && box.contains(document.activeElement) ? Array.prototype.indexOf.call(box.children, document.activeElement) : -1;
  box.__first = 0; box.scrollTop = 0;
  if (at > 0) snapRows(box, at, pitch); else rowMarks(box);
}
function snapRows(box, index, pitch) {
  const rows = box.__rows || 1;
  let first = box.__first || 0;
  if (index < first) first = index; else if (index > first + rows - 1) first = index - rows + 1;
  box.__first = first; box.scrollTop = first * pitch;
  rowMarks(box);
}
function rowMarks(box) {
  const first = box.__first || 0;
  setMarks(box, first > 0, first + (box.__rows || 1) < box.children.length);
}
function clearRowMarks(box, marks) {
  box.__marks = null; box.__above = false; box.__below = false;
  $(marks[0]).classList.add('hidden'); $(marks[1]).classList.add('hidden');
}
// Windowed lists (channels, film and series grid) already scroll by whole rows: the arrows follow their position.
function winMarks(box) {
  const w = box.__win;
  if (w) setMarks(box, w.top > 0, (w.top + w.rows) * w.cols < w.list.length);
}

/* ---------- trailer (YouTube) ---------- */

function youtubeId(value) {
  value = String(value || '').trim();
  if (!value) return '';
  const m = value.match(/(?:v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{11})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{11}$/.test(value) ? value : '';
}

const YOUTUBE_APP_ID = '111299001912';
// YouTube embeds are refused in packaged Tizen apps (error 153), so the trailer opens in the TV YouTube app.
function openTrailer() {
  const d = ui.detail;
  const id = d && (d.trailer || currentVariant(d.item).trailer);
  if (!id) return;
  if (!(window.tizen && tizen.application && tizen.ApplicationControl)) {
    try { window.open('https://www.youtube.com/watch?v=' + id, '_blank'); } catch (e) {}
    return;
  }
  const fail = () => { toast('Não consegui abrir o app do YouTube nesta TV.', 4500); };
  try {
    let control, target = YOUTUBE_APP_ID;
    if (settings.trailerMode === 2) {
      control = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', 'https://www.youtube.com/watch?v=' + id);
      target = null;
    } else {
      const payload = settings.trailerMode === 1 ? 'v=' + id : JSON.stringify({ values: 'v=' + id });
      control = new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/default', null, null, null,
        [new tizen.ApplicationControlData('PAYLOAD', [payload])]);
    }
    tizen.application.launchAppControl(control, target, () => {}, fail, null);
  } catch (e) { fail(); }
}

// Opens a title from the page of another one and remembers the way back.
function openDetailFrom(item) {
  if (ui.detail && ui.detail.item !== item) {
    ui.detailTrail.push({ item: ui.detail.item, to: item.key, tab: ui.detail.tab });
    if (ui.detailTrail.length > 20) ui.detailTrail.shift();
  }
  openDetail(item, true);
}
// Back on a title page reached from another title: reopen that one, with the focus on the card that led here.
function backDetail() {
  const prev = ui.detailTrail.pop();
  if (!prev) return false;
  openDetail(prev.item, true);
  // back on the tab and the card that led there
  renderShowSimilar(prev.item);
  if (prev.tab && prev.tab !== 'eps') {
    showTab(prev.tab);
    const card = $(prev.tab === 'info' ? 'sh-more' : 'sh-rel').querySelector('[data-key="' + cssEscape(prev.to) + '"]');
    focusEl(card || (prev.tab === 'info' && !isSeries() ? $('sh-play') : $('sh-tabs').querySelector('.active')));
  }
  return true;
}
function closeDetail() {
  ui.detailTrail = [];
  const item = ui.detail && ui.detail.item;
  const from = ui.detail && ui.detail.from;
  ui.detail = null;
  $('detail').classList.add('hidden');
  clearTimeout(timers.similar); closeShow();   // nothing of the page keeps running or holding memory once it is closed
  if (ui.search) {

    if (from && document.body.contains(from) && isVisible(from)) focusEl(from);
    else if (!focusResults()) focusZone('skeys');
    return;
  }
  const kept = from && document.body.contains(from) && isVisible(from);
  // something the lists are built from changed while the page was open: updated, back on the title that opened it
  if (stale[ui.vod.kind] && ui.tab === ui.vod.kind) {
    stale[ui.vod.kind] = false;
    refreshVod(from);
    if (!vodAnchor(document.activeElement)) focusVodContent();
    return;
  }
  if (kept) { focusEl(from); return; }   // nothing changed: the page under it is still right, and stays as it is
  if (vodHomeActive()) { renderCats('vod'); focusVodContent(); return; }

  renderCats('vod');
  renderVodGrid(false);
  const at = item ? ui.vod.list.indexOf(item) : -1;
  if (at !== -1) ensureVodRendered(item);
  const row = item && findRow($('vod-grid'), item.key);
  if (row) focusEl(row); else if (!focusZone('vod-grid')) focusZone('vod-cats');
}

function episodeItem(series, season, index) {
  const list = ui.detail && ui.detail.seasons && ui.detail.seasons[season];
  const e = list && list[index];
  if (!e) return null;
  return {
    kind: 'episode', key: 'e' + e.id, id: e.id, url: e.url || '', ext: e.ext,
    name: series.name + ' · T' + season + ' E' + (e.num || index + 1) + (e.title ? ' · ' + e.title : ''),
    logo: series.logo, series, season: String(season), index, num: e.num || index + 1, epTitle: e.title || ''
  };
}

/*
 * Episode opened by the main button of a series (owner's rule): it goes on after the furthest episode watched,
 * in the order of the seasons and whatever was marked last (10 watched, then 1 marked by hand: still 11).
 * - an episode stopped halfway comes first when it is beyond that one, or was played after the last mark;
 * - past the end, the first not watched anywhere; all watched, the first again. Specials do not count as "furthest".
 * Another version of the series (or the series put in again by the provider) has episodes with other ids: with nothing
 * watched in this one, it goes on from the season and the number where the other stopped.
 */
function nextToWatch(d) {
  const key = d.item.key, r = resume.series[key], rec = seen[key], all = [];
  d.seasonKeys.forEach(k => { d.seasons[k].forEach((e, i) => { all.push({ season: k, index: i, num: e.num || i + 1, id: String(e.id), pos: 0 }); }); });
  let last = -1;
  all.forEach((x, i) => { if (+x.season !== 0 && isSeen(key, x.id)) last = i; });
  if (r && r.pos > 15000 && !isSeen(key, r.ep)) {
    const at = all.findIndex(x => x.id === String(r.ep));
    if (at > last || (at >= 0 && (r.t || 0) > (rec ? rec.t : 0))) return Object.assign(all[at], { pos: r.pos, dur: r.dur || 0, resume: true });
  }
  if (r && last === -1 && !all.some(x => x.id === String(r.ep))) {
    const at = all.findIndex(x => x.season === String(r.season) && x.num === +r.num);
    if (at !== -1 && r.pos > 15000) return Object.assign(all[at], { pos: r.pos, dur: r.dur || 0, resume: true });
    last = at;   // that one was finished: the next
  }
  const next = all.slice(last + 1).concat(all).filter(x => !isSeen(key, x.id))[0];
  if (!next) return Object.assign(all[0], { again: true });
  const part = epPart(key, next.id);
  return part ? Object.assign(next, { pos: part.pos, dur: part.dur, resume: true }) : next;
}
function playEpisode(season, index, startMs) {
  const ep = episodeItem(ui.detail.item, season, index);
  if (ep) ui.detail.played = { season: ep.season, index };
  if (ep) playItem(ep, { full: true, startMs: startMs || 0 });
}
function playFromDetail(fromStart) {
  const d = ui.detail, item = d.item, r = resumeOf(item);
  if (item.kind === 'movie') {
    playItem(item, { full: true, startMs: (!fromStart && r && r.pos > 15000) ? r.pos : 0 });
    return;
  }
  if (!d.seasons || !d.seasonKeys.length) { toast(!$('sh-note').classList.contains('hidden') ? 'Sem episódios para tocar' : 'Os episódios ainda estão carregando…'); return; }
  const t = nextToWatch(d);
  playEpisode(t.season, t.index, fromStart ? 0 : t.pos);
}
function nextEpisodeOf(ep) {
  const d = ui.detail;
  if (!d || !d.seasons || !ep) return null;
  const list = d.seasons[ep.season] || [];
  if (ep.index + 1 < list.length) return { season: ep.season, index: ep.index + 1 };
  const pos = d.seasonKeys.indexOf(ep.season);
  if (pos !== -1 && pos + 1 < d.seasonKeys.length) return { season: d.seasonKeys[pos + 1], index: 0 };
  return null;
}

/* ---------- page of a film or a series ----------
 * Hero (title, season or film, main button), tabs and one pane at a time: Episódios (series), Detalhes,
 * Relacionados. The page never scrolls; the only thing that moves is the list with the focus. Tabs open with
 * OK, like the top bar. Heights are fixed (style.css), so a season with other texts moves nothing.
 */
const SHOW_SIMILAR = 18;   // Relacionados: two rows of nine, all on screen
function seasonName(k) { return +k === 0 ? 'Especiais' : 'Temporada ' + k; }
const plural = (n, one, many) => fmt(n) + ' ' + (n === 1 ? one : many);
// "Maré Alta" -> "MA": what stands on a picture that does not exist
function initials(name) {
  const words = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 2 || /^\d+$/.test(w));
  return ((words[0] || String(name || '').trim()).charAt(0) + (words[1] || '').charAt(0)).toUpperCase();
}
// DUB / LEG / DUAL and 4K / FHD / HD / SD of one version of a title
function versionTags(v) {
  if (!v) return [];
  const audio = { dub: 'DUB', leg: 'LEG', dual: 'DUAL' }[v.audio], res = { 4: '4K', 3: 'FHD', 2: 'HD', 0: 'SD' }[v.res];
  return [audio, res].filter(Boolean);
}
// "2021-03-01" -> "1 de mar. de 2021"; only a year stays a year; anything else is left out
const MONTHS = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];
function fmtDay(value) {
  const text = String(value || ''), m = text.match(/^(\d{4})-(\d{2})-(\d{2})/), year = text.slice(0, 4);
  if (!(+year >= 1900 && +year < 2200)) return '';
  return m && MONTHS[+m[2] - 1] ? +m[3] + ' de ' + MONTHS[+m[2] - 1] + ' de ' + year : year;
}
// An episode's own name: without the series' name and the S01E02 some lists put in front of it.
function cleanEpisodeTitle(title) {
  const text = String(title || '').trim(), m = /\bS\d{1,2}\s*[.x-]?\s*E\d{1,4}\b[\s\-–:.|]*/i.exec(text);
  return m ? text.slice(m.index + m[0].length).trim() : text;
}
const episodeName = (e, index) => e.title || 'Episódio ' + (e.num || index + 1);

function openShow(item) {
  const film = item.kind === 'movie';
  $('show').classList.toggle('film', film);
  const trail = ui.detailTrail[ui.detailTrail.length - 1];
  $('sh-from').textContent = '‹ ' + (trail ? trail.item.name : (ui.search ? 'Busca' : (film ? 'Filmes' : 'Séries')));
  $('sh-date').textContent = $('clock-date').textContent; $('sh-clock').textContent = formatClock(new Date());
  const title = $('sh-title');
  title.textContent = item.name; title.classList.remove('long');
  if (title.scrollWidth > title.clientWidth) title.classList.add('long');
  $('sh-seasons').__last = $('sh-act').__last = null;
  // nothing of the title that was here before
  ['sh-kicker', 'sh-meta', 'sh-plot', 'sh-full', 'sh-facts'].forEach(id => { $(id).textContent = ''; });
  $('sh-plot').classList.remove('long'); $('sh-note').classList.add('hidden');
  setHtml(epBox(), ''); epBox().__of = null; clearPills(); setHtml($('sh-rel'), '');
  setHtml($('sh-more'), new Array(film ? 3 : 5).join('<span class="simcard sk"></span>')); $('sh-more-wrap').classList.remove('hidden');   // still blocks until the similar titles are worked out
  $('sh-ini').textContent = initials(item.name);
  setShowPoster('');   // never the picture of the title that was here before
  setShowPoster(item.logo);
  $('sh-tabs').querySelector('[data-tab="rel"]').classList.remove('hidden');
  $('sh-tabs').querySelector('[data-tab="eps"]').classList.toggle('hidden', film);
  closeSide(); showTab(film ? 'info' : 'eps');
}
function closeShow() {
  clearTimeout(timers.epPics);
  closeSide();
  $('detail').classList.remove('loading', 'calm');
  setHtml(epBox(), ''); setHtml(pillBox(), ''); setHtml($('sh-more'), ''); setHtml($('sh-rel'), '');
  epPics.clear();
  setShowPoster('');
}
const epBox = () => $('sh-eps').firstElementChild;
const pillBox = () => $('sh-seasons').firstElementChild;

function showTab(name) {
  const d = ui.detail, page = $('show'), tabs = $('sh-tabs').children;
  d.tab = name;
  // Detalhes and Relacionados need the room: the hero keeps only the title and its line, and the picture behind
  // steps back. The details of a film fit under the whole hero.
  const slim = name === 'rel' || (name === 'info' && isSeries());
  page.classList.toggle('slim', slim); $('detail').classList.toggle('calm', slim);
  ['eps', 'info', 'rel'].forEach(t => { page.classList.toggle('tab-' + t, t === name); });
  for (let i = 0; i < tabs.length; i++) tabs[i].classList.toggle('active', tabs[i].getAttribute('data-tab') === name);
  if (name === 'info' && (d.ready || isSeries())) renderShowFacts();   // a film's card waits whole for the provider
  if (name !== 'eps') loadShowCards(name);
  if (d.seasons && d.seasonKeys.length) renderShowSeasonText();   // the other tabs speak of the whole series
  showExits();
}
// Where Down goes from the tabs: into what is on screen under them.
function showExits() {
  const d = ui.detail, many = d.seasonKeys && d.seasonKeys.length > 1;
  $('sh-tabs').setAttribute('data-down', d.tab === 'info' ? 'sh-more' : (d.tab === 'rel' ? 'sh-rel' : ($('sh-note').classList.contains('hidden') ? (many ? 'sh-seasons' : 'sh-eps') : 'sh-retry')));
  // without the buttons the star beside the title comes right above the tabs
  const slim = $('show').classList.contains('slim');
  $('sh-tabs').setAttribute('data-up', slim ? 'sh-fav' : 'sh-act'); ['sh-fav', 'sh-later'].forEach(id => { $(id).setAttribute('data-down', slim ? 'sh-tabs' : 'sh-act'); });
}

/* Hero: line under the title, buttons, and what follows the season (picture, synopsis, line above the title). */
function showYear(item, info) {
  const year = String(info.releasedate || info.releaseDate || info.release_date || item.year || '').slice(0, 4);
  return +year > 1800 ? year : '';
}
function showCount(d) {
  const keys = d.seasonKeys || [], n = keys.filter(k => +k !== 0).length || keys.length;   // specials are not a season
  return n ? plural(n, 'temporada', 'temporadas') + ' · ' + plural(d.seasonKeys.reduce((sum, k) => sum + d.seasons[k].length, 0), 'episódio', 'episódios') : '';
}
function renderShowMeta() {
  const d = ui.detail, item = d.item, info = d.info || {}, bits = [];
  const year = showYear(item, info), rating = ratingOf({ rating: info.rating || item.rating }), count = showCount(d);
  if (year) bits.push('<span>' + year + '</span>');
  if (rating) bits.push('<span class="star">★ ' + rating.toFixed(1).replace('.', ',') + '</span>');
  if (count) bits.push('<span>' + count + '</span>');
  if (item.kind === 'movie') {
    const age = info.age || info.mpaa_rating || info.mpaa || '';
    if (fmtDuration(info.duration)) bits.push('<span>' + escapeHtml(fmtDuration(info.duration)) + '</span>');
    if (age) bits.push('<span class="age">' + escapeHtml(/^\d+$/.test(age) ? age + ' anos' : age) + '</span>');
  }
  setHtml($('sh-meta'), bits.join('') + '<span id="sh-vers"></span>');
  renderShowVersions();
}
// Every version of the title, the one in use filled; with a single version, just what it is (DUB, FHD...).
const VERSIONS_SHOWN = 5;
function renderShowVersions() {
  const item = ui.detail.item, box = $('sh-vers');
  if (!box) return;   // still waiting for the provider
  if (!item.variants) { setHtml(box, versionTags(item.v).map(t => '<b>' + t + '</b>').join('')); return; }
  const short = label => label.replace('Legendado', 'LEG').replace('Dublado', 'DUB').replace('Dual áudio', 'DUAL').replace(/ · /g, ' ');
  // more than fit: the first ones and always the one in use
  const all = item.variants.map((v, n) => n), show = all.length > VERSIONS_SHOWN ? all.filter(n => n < VERSIONS_SHOWN - 1 || n === (item.sel < VERSIONS_SHOWN ? VERSIONS_SHOWN - 1 : item.sel)) : all;
  setHtml(box, show.map(n => '<b' + (n === item.sel ? ' class="on"' : '') + '>' + escapeHtml(short(item.variants[n].label)) + '</b>').join('') + (all.length > show.length ? '<i>+' + (all.length - show.length) + '</i>' : ''));
}
const showGenres = (d, max) => genreNames(d.item, d.info, max);
function renderShowSeasonText() {
  const d = ui.detail, about = (d.seasonAbout || {})[String(d.season)] || {}, many = d.seasonKeys.length > 1;
  const cover = many ? about.cover : '', plot = many ? about.overview : '';
  // the season signs the hero only when the picture or the text shown is its own
  const own = !!(cover || plot) && d.tab === 'eps', year = fmtDay(about.air).slice(-4);
  $('sh-kicker').textContent = (own ? [seasonName(d.season), year] : ['Série'].concat(showGenres(d, 2))).filter(Boolean).join(' · ');
  $('sh-plot').textContent = plot || d.plot || '';
  setShowPoster(cover || d.item.logo || d.cover);
  // the covers of the seasons beside this one, so changing season shows them at once
  const at = d.seasonKeys.indexOf(d.season);
  d.near = [d.seasonKeys[at - 1], d.seasonKeys[at + 1]].map(k => webUrl(((d.seasonAbout || {})[k] || {}).cover)).filter(Boolean).map(src => { const img = new Image(); img.src = thumbUrl(src); return img; });
}
// Everything the hero and the card say about a film. A field nobody sent is not there.
function renderFilm() {
  const d = ui.detail, plot = $('sh-plot');
  $('detail').classList.remove('loading');
  $('sh-kicker').textContent = ['Filme'].concat(showGenres(d, 3)).join(' · ');
  renderShowMeta();
  plot.textContent = d.plot; plot.classList.remove('long');
  if (plot.scrollHeight > plot.clientHeight + 2) plot.classList.add('long');   // smaller text before cutting it
  updateDetailButtons();
  d.ready = true;
  if (d.tab === 'info') renderShowFacts();
}
// The picture on the left: the poster of the title, or the cover of the season. The one on screen stays until the
// next is ready, so it never blinks; a title without any shows its initials.
function setShowPoster(url) {
  const box = $('sh-poster-box'), img = $('sh-poster');
  const full = webUrl(url); url = full ? thumbUrl(full) : '';
  if (box.__url === url) return;
  box.__url = url;
  const none = () => { box.classList.remove('on'); box.classList.add('noimg'); };
  if (!url) { none(); return; }
  if (!box.classList.contains('on')) box.classList.remove('noimg');   // a still block while it comes
  const pre = new Image();
  pre.onload = () => { if (box.__url === url) { if (logoGone(pre) && isImgurHost(url)) none(); else { img.src = url; box.classList.add('on'); } } };
  pre.onerror = () => {
    if (box.__url !== url) return;
    if (url !== full) box.__url = url = pre.src = full;   // no smaller size of it: the original
    else none();
  };
  pre.src = url;
}
function updateDetailButtons() {
  const d = ui.detail;
  if (!d) return;
  const item = d.item, film = item.kind === 'movie', r = resumeOf(item), t = d.seasons && d.seasonKeys.length ? nextToWatch(d) : null;
  let label = 'Assistir', where = t ? ' T' + t.season + ' E' + t.num : '', more = '';
  if (film && r && r.pos > 15000) { label = 'Continuar'; more = r.dur > r.pos ? minutesLeft(r.dur - r.pos) : ''; }
  else if (t && t.resume) { label = 'Continuar'; more = t.dur > t.pos ? minutesLeft(t.dur - t.pos) : ''; }
  else if (t && t.again) label = 'Rever';
  else if (!film && !t && r && r.pos > 15000 && !isSeen(item.key, r.ep)) { label = 'Continuar'; where = ' T' + r.season + ' E' + r.num; }   // known before the provider answers
  setHtml($('sh-play'), ic('play', true) + label + escapeHtml(where) + (more ? '<small>· ' + more + '</small>' : ''));
  $('sh-restart').classList.toggle('hidden', !(film && label === 'Continuar'));
  // the state when it is on, the action when it is off
  $('sh-fav').textContent = isFav(item) ? '★' : '☆';
  $('sh-fav').classList.toggle('on', isFav(item));
  if ($('sh-later').classList.contains('on') !== isLater(item) || !$('sh-later').firstChild) setHtml($('sh-later'), ic(isLater(item) ? 'laterOn' : 'later'));
  $('sh-later').classList.toggle('on', isLater(item));
  showMarkName(document.activeElement);
  const mark = $('sh-watched'), done = film && isWatched(item);
  mark.classList.toggle('hidden', !film); mark.classList.toggle('done', done);
  setHtml(mark, ic('check', true) + (done ? 'Assistido' : 'Marcar assistido'));
  $('sh-ver').classList.toggle('hidden', !item.variants);
  $('sh-trailer').classList.toggle('hidden', !(d.trailer || currentVariant(item).trailer));
}
// The two round buttons are drawings: the one with the focus says what it is.
function showMarkName(el) {
  const item = ui.detail && ui.detail.item, id = item && el ? el.id : '', name = $('sh-mark');
  name.textContent = id === 'sh-fav' ? (isFav(item) ? 'Nos favoritos' : 'Favoritar') : (id === 'sh-later' ? (isLater(item) ? 'Em Assistir depois' : 'Assistir depois') : '');
  if (!name.textContent) return;
  name.classList.remove('under');
  name.classList.toggle('under', name.getBoundingClientRect().right > window.innerWidth - 30);
}
const minutesLeft = ms => { const n = Math.max(1, Math.ceil(ms / 60000)); return n === 1 ? 'falta 1 min' : 'faltam ' + (n < 60 ? n + ' min' : Math.floor(n / 60) + 'h' + (n % 60 ? ' ' + n % 60 + 'min' : '')); };

/* Seasons: pills, and from SEASON_PILLS + 1 on also a button that opens all of them in the side sheet. */
const SEASON_PILLS = 4;
function setSeasons(item, seasons) {
  const d = ui.detail, order = k => +k === 0 ? 1e6 : +k;   // specials come last: a new series starts at its first season
  const keys = Object.keys(seasons).filter(k => seasons[k] && seasons[k].length).sort((a, b) => order(a) - order(b));
  keys.forEach(k => { seasons[k].sort((a, b) => a.num - b.num); seasons[k].forEach(e => { e.title = cleanEpisodeTitle(e.title); }); });
  d.seasons = seasons; d.seasonKeys = keys;
  $('detail').classList.remove('loading'); $('show').classList.remove('swap');
  if (!keys.length) { showFailed('O provedor não mandou nenhum episódio desta série.'); renderShowMeta(); return; }
  $('sh-note').classList.add('hidden');
  renderShowMeta();
  const many = keys.length > 1, wide = keys.length <= SEASON_PILLS;
  setHtml(pillBox(), keys.map(k => '<button class="season"' + (many ? ' data-focusable' : '') + ' data-season="' + escapeHtml(k) + '">' + ic('check', true) + escapeHtml(seasonName(k)) +
    (wide ? '<small>' + plural(seasons[k].length, 'ep', 'eps') + '</small>' : '') + '</button>').join(''));
  pillBox().__x = 0;
  $('sh-all').classList.toggle('hidden', wide);
  $('sh-hint').classList.toggle('hidden', !wide);
  const next = nextToWatch(d);
  setSeason(next.season, next.index);
  const last = pillBox().lastElementChild;
  if (wide && last.offsetLeft + last.offsetWidth > $('sh-seasons').clientWidth) { $('sh-hint').classList.add('hidden'); pillSnap(pillBox().querySelector('.active')); }   // the pills need its room
  updateDetailButtons(); showExits();
  if (d.tab === 'info') renderShowFacts();
}
// A season whose episodes were all watched (and that has episodes) gets a tick on its pill.
function seasonDone(seriesKey, eps) { return !!eps && eps.length > 0 && eps.every(e => isSeen(seriesKey, e.id)); }
function seasonSeen(seriesKey, eps) { return eps.filter(e => isSeen(seriesKey, e.id)).length; }
// An episode the provider added in the last few days and that was not watched yet.
const EP_NEW = 7 * 24 * 3600;
function epNew(seriesKey, e) { return e.added > Date.now() / 1000 - EP_NEW && !isSeen(seriesKey, e.id); }
// Everything that says how much was watched: pills, "2 de 8 assistidos", main button.
function renderShowMarks() {
  const d = ui.detail, key = d.item.key, pills = pillBox().children, eps = d.seasons[d.season], n = seasonSeen(key, eps);
  for (let i = 0; i < pills.length; i++) {
    const k = pills[i].getAttribute('data-season');
    pills[i].classList.toggle('active', k === d.season);
    pills[i].classList.toggle('done', seasonDone(key, d.seasons[k]));
    pills[i].classList.toggle('fresh', d.seasons[k].some(e => epNew(key, e)));
  }
  $('sh-prog-text').textContent = seasonName(d.season) + ' · ' + (n === eps.length ? 'tudo assistido' : n + ' de ' + eps.length + (eps.length === 1 ? ' assistido' : ' assistidos'));
  setBar($('sh-prog-bar'), n / eps.length);
  pillSnap(pillBox().querySelector('.active'));
}
function setBar(el, part) { el.style.transform = 'scaleX(' + Math.min(1, Math.max(0, part)) + ')'; el.parentNode.classList.toggle('full', part >= 1); }
/*
 * The row of pills. While there are more to a side, that end fades out over a pill cut in half (`more-l`,
 * `more-r`: a mask in CSS, `--cut` moves its end so that it always falls on the middle of a pill). The chosen
 * pill always stands whole, clear of the fade.
 */
function pillSnap(pill, slide) {   // slide: a step along the row
  const zone = $('sh-seasons'), box = pillBox(), all = box.children, n = all.length, at = Array.prototype.indexOf.call(all, pill), room = zone.clientWidth;
  if (at < 0 || !room) return;
  zone.scrollLeft = 0;
  const mid = i => all[i].offsetLeft + all[i].offsetWidth / 2, end = Math.max(0, all[n - 1].offsetLeft + all[n - 1].offsetWidth - room);
  let x = box.__x || 0, cut = 0;
  // the last two show the end of the row, the first two its start: no fade over a pill that is almost whole
  if (at < n - 2) x = Math.max(x, mid(at + 1) - room); else x = end;
  x = Math.round(Math.max(0, Math.min(x, at > 1 ? mid(at - 1) : 0, end)));
  if (x < end) { let i = n - 1; while (i > at + 1 && mid(i) > x + room) i--; cut = Math.max(0, x + room - mid(i)); }
  box.__x = x;
  box.style.transition = !slide || !GLIDE ? 'none' : keyRepeat ? 'transform .1s linear' : '';
  box.style.transform = x ? 'translateX(' + (-x) + 'px)' : '';
  zone.style.setProperty('--cut', Math.round(cut) + 'px');
  zone.classList.toggle('more-l', x > 0); zone.classList.toggle('more-r', x < end);
}
// Chooses a season; `at` = the episode the list opens on (else the first one not watched).
function setSeason(k, at) {
  const d = ui.detail, eps = d.seasons[k];
  d.season = String(k);
  if (at === undefined) {
    const next = nextToWatch(d);
    at = next.season === d.season ? next.index : Math.max(0, eps.findIndex(e => !isSeen(d.item.key, e.id)));
  }
  renderShowSeasonText(); renderShowMarks();
  epBox().__of = null;
  d.at = at;
  drawEps();
}

/*
 * Episode rows. A row is either normal or, for one of them (`d.at`), taller, with a bigger picture and two lines
 * of synopsis. All sizes are fixed, so the box always holds a whole number of rows and moving the cursor
 * changes two rows; scrolling moves only the inner box, by whole rows. Only the rows on screen and one beyond
 * each edge exist, whatever the length of the season.
 * The list slides under the cursor like the rows of covers (3.17.0; the owner's request, 29 Dec 2026): the cursor keeps the
 * second place, with the episode before it and what comes next in view, and only at the start and at the end of the
 * season does it walk. The place of the list depends on nothing but the episode chosen (epFirst). A step first gives the
 * tall row's extra height from one row to its neighbour, which moves no other, and then the box slides by one row: a
 * transform, the compositor's work alone. Anything but a step (another season, coming back from the video) does not slide.
 */
const EP_ROWS = [{ n: 3, h: 124, big: 168 }, { n: 4, h: 128, big: 178 }, { n: 3, h: 124, big: 168 }], EP_GAP = 10;   // by interface size: rows on screen, height of a row and of the tall one
const epSize = () => EP_ROWS[settings.uiScale] || EP_ROWS[0];
const epFirst = (at, count) => Math.max(0, Math.min(at - 1, count - epSize().n));   // the first row on screen
// The parts of a row, each written on its own, so a row that changes keeps its picture and the focus.
function epParts(d, e, index, season, short) {
  const key = d.item.key, done = isSeen(key, e.id), part = done ? null : epPart(key, e.id);
  const secret = settings.hideEpImages && !done, src = secret ? '' : webUrl(e.image);
  const left = part ? minutesLeft(part.dur - part.pos) : '', length = fmtDuration(e.duration), v = currentVariant(d.item).v || d.item.v;
  const meta = [short ? '' : fmtDay(e.date), length, e.rating && !short ? '★ ' + (Math.round(e.rating * 10) / 10).toFixed(1).replace('.', ',') : ''].concat(versionTags(v)).filter(Boolean).join(' · ');
  const plot = secret ? (e.plot ? 'Sinopse oculta até assistir' : '') : e.plot;
  return {
    cls: (done ? ' seen' : '') + (part ? ' part' : '') + (secret ? ' secret' : ''),
    pic: '<b class="ini">' + escapeHtml(initials(d.item.name)) + '</b>' + (secret ? ic('eyeoff') : (src ? '<img data-auto data-src="' + escapeHtml(epImageUrl(src, 'w300')) + '" alt="">' : '')) + ic('play') +
      (part ? '<i class="mbar"><u style="transform:scaleX(' + Math.max(.03, part.pos / part.dur).toFixed(3) + ')"></u></i>' : ''),
    noimg: !src,
    tx: '<span class="t">' + escapeHtml(episodeName(e, index)) + '</span><span class="m">' + (epNew(key, e) ? '<em class="tag-new">novo</em>' : '') + escapeHtml(meta) + '</span>' +
      (plot ? '<span class="p' + (secret ? ' hid' : '') + '">' + escapeHtml(plot) + '</span>' : ''),
    end: (done ? '<i class="ok-mark">' + ic('check') + '</i>' : '<span class="len">' + escapeHtml(length) + '</span>' + (left ? '<span class="left">' + left + '</span>' : '')) +
      '<span class="chip">OK · ' + (part ? 'continuar' : (done ? 'rever' : 'assistir')) + '</span>',
    num: escapeHtml(e.num || index + 1), here: !!player.item && player.item.kind === 'episode' && player.item.season === String(season) && player.item.index === index
  };
}
function epRowHtml(p, attrs) {
  return '<button class="ep' + p.cls + '" data-focusable ' + attrs + '><span class="num' + (p.num.length > 2 ? ' long' : '') + '">' + p.num + '</span><span class="pic' + (p.noimg ? ' noimg' : '') + '">' + p.pic + '</span><span class="tx">' + p.tx + '</span><span class="end">' + p.end + '</span></button>';
}
function epRowPatch(el, p) {
  const was = el.__p;
  el.__p = p;
  if (!was || was === p) return;
  if (was.cls !== p.cls) el.className = 'ep' + p.cls + (el.classList.contains('big') ? ' big' : '');
  if (was.pic !== p.pic) { el.children[1].className = 'pic' + (p.noimg ? ' noimg' : ''); setHtml(el.children[1], p.pic); showKept(el); }
  if (was.tx !== p.tx) setHtml(el.children[2], p.tx);
  if (was.end !== p.end) setHtml(el.children[3], p.end);
}
function drawEps() {
  const d = ui.detail, zone = $('sh-eps'), box = epBox(), list = d.seasons[d.season], s = epSize(), of = d.item.key + '|' + d.season;
  d.first = epFirst(d.at, list.length);
  const other = box.__of !== of, slide = !other && Math.abs(d.first - box.__first) === 1 && zone.contains(document.activeElement);
  const from = Math.max(0, d.first - 1), to = Math.min(list.length, d.first + s.n + 1), have = {};
  if (other) {   // another season (or series): the list is another one
    box.__of = of; setHtml(box, '');
    const pic = h => 'height:' + (h - 28) + 'px;width:' + Math.round((h - 28) * 16 / 9) + 'px';
    zone.style.height = (s.n - 1) * (s.h + EP_GAP) + s.big + 'px';
    box.__pic = [pic(s.h), pic(s.big)];
    placeMarks(zone, ['se-up', 'se-down'], zone.offsetHeight);
    $('se-down').style.top = zone.offsetTop + zone.offsetHeight - 11 + 'px';   // lower than elsewhere: these rows have text down to their foot
    zone.__above = zone.__below = undefined;
  }
  zone.scrollTop = 0;
  Array.prototype.slice.call(box.children).forEach(el => { const i = +el.getAttribute('data-ep'); if (i < from || i >= to) el.remove(); else have[i] = el; });
  for (let i = from, before = box.firstElementChild; i < to; i++) {
    let el = have[i];
    const p = epParts(d, list[i], i, d.season);
    if (!el) {
      if (before) addHtml(before, 'beforebegin', epRowHtml(p, 'data-ep="' + i + '"')); else addHtml(box, 'beforeend', epRowHtml(p, 'data-ep="' + i + '"'));
      el = before ? before.previousElementSibling : box.lastElementChild;
      el.__p = p; showKept(el);
    } else { epRowPatch(el, p); before = el.nextElementSibling; }
    const big = i === d.at;
    el.classList.toggle('big', big);
    el.style.top = i * (s.h + EP_GAP) + (i > d.at ? s.big - s.h : 0) + 'px'; el.style.height = (big ? s.big : s.h) + 'px';
    if (el.__big !== big) { el.__big = big; el.children[1].style.cssText = box.__pic[big ? 1 : 0]; }
  }
  if (other || box.__first !== d.first) {
    box.style.transition = !slide ? 'none' : keyRepeat ? 'transform .1s linear' : '';   // with the arrow held the list keeps up with the cursor
    box.style.transform = 'translateY(' + (-d.first * (s.h + EP_GAP)) + 'px)';
    box.__first = d.first;
  }
  setMarks(zone, d.first > 0, d.first + s.n < list.length);
  epPicturesSoon(box);
}
// Puts the cursor (or, without focus, the tall row) on an episode of the season on screen.
function showEp(index, focus) {
  const d = ui.detail, list = d && d.seasons && d.seasons[d.season];
  if (!list || !list.length) return false;
  index = Math.max(0, Math.min(list.length - 1, index));
  if (index !== d.at || !epBox().firstChild) { d.at = index; drawEps(); }
  const row = epBox().querySelector('[data-ep="' + index + '"]');
  if (focus && row !== document.activeElement) row.focus({ preventScroll: true });
  $('sh-eps').scrollTop = 0;
  return true;
}
/*
 * Episode pictures: asked for a moment after the cursor rests, only for the rows drawn (what is on screen and
 * one row beyond). Those already shown are kept decoded, a few of them, and come back with the row at once.
 */
const EP_PICS = 40, epPics = new Map();
function epImageUrl(url, size) { return url.replace(/(image\.tmdb\.org\/t\/p\/)(?:w\d+|original)\//, '$1' + size + '/'); }
function showKept(row) {
  const img = row.querySelector('img[data-src]'), src = img && img.getAttribute('data-src'), kept = src && epPics.get(src);
  if (!kept) return;
  epPics.delete(src); epPics.set(src, kept);
  showPicture(img); img.classList.add('ok');
}
function epPicturesSoon(box, inView) {
  clearTimeout(timers.epPics);
  timers.epPics = setTimeout(() => {
    const imgs = box.querySelectorAll('img[data-src]');
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i], src = img.getAttribute('data-src');
      if (inView && !inView(img)) continue;
      img.addEventListener('load', () => { if (!ui.detail) return; epPics.set(src, img); if (epPics.size > EP_PICS) epPics.delete(epPics.keys().next().value); }, { once: true });
      showPicture(img);
    }
  }, 140);
}
// After watching or marking: everything that shows it, without drawing the list again.
function refreshShow() {
  if (!ui.detail.seasons || !ui.detail.seasonKeys.length) return;
  renderShowMarks(); drawEps(); updateDetailButtons();
}
function markEpisode(index) {
  const d = ui.detail, e = d.seasons[d.season][index], on = !isSeen(d.item.key, e.id);
  setSeen(d.item.key, e.id, on); refreshShow();
  toast(on ? 'Marcado como assistido' : 'Marcado como não assistido');
}
// The whole season at once: watched, or back to not watched when every episode already was.
function markSeason(k) {
  const d = ui.detail, eps = d.seasons[k] || [], all = seasonDone(d.item.key, eps);
  setSeen(d.item.key, eps.map(e => e.id), !all); refreshShow();
  toast(seasonName(k) + (all ? ': marcada como não assistida' : ': marcada como assistida'));
}

/* The provider is answering, or did not. */
function clearPills() { setHtml(pillBox(), ''); pillBox().style.transform = ''; $('sh-seasons').classList.remove('more-l', 'more-r'); }
function showWaiting(switching) {
  $('sh-note').classList.add('hidden');
  $('show').classList.toggle('swap', !!switching);
  if (switching) return;   // another version of the same series: the list stays, dimmed, until its own arrives
  $('detail').classList.add('loading');
  epBox().__of = null; clearPills();
  const s = epSize(), rows = [];   // the rows in the places the real ones will have
  $('sh-eps').style.height = (s.n - 1) * (s.h + EP_GAP) + s.big + 'px';
  for (let i = 0; i < s.n; i++) rows.push('<i class="ep sk" style="top:' + (i * (s.h + EP_GAP) + (i ? s.big - s.h : 0)) + 'px;height:' + (i ? s.h : s.big) + 'px"></i>');
  setHtml(epBox(), rows.join('')); epBox().style.transform = '';
  clearRowMarks($('sh-eps'), ['se-up', 'se-down']);
  ['sh-kicker', 'sh-plot', 'sh-prog-text', 'sh-meta'].forEach(id => { $(id).textContent = ''; });
  setBar($('sh-prog-bar'), 0);
  $('sh-all').classList.add('hidden'); $('sh-hint').classList.add('hidden');
}
function showFailed(text) {
  const d = ui.detail;
  $('detail').classList.remove('loading'); $('show').classList.remove('swap');
  setHtml(epBox(), ''); epBox().__of = null; clearPills(); clearRowMarks($('sh-eps'), ['se-up', 'se-down']);
  $('sh-all').classList.add('hidden'); $('sh-hint').classList.add('hidden'); $('sh-prog-text').textContent = '';
  $('sh-note-text').textContent = text; $('sh-note').classList.remove('hidden');
  d.plot = d.plot || d.item.plot || '';
  $('sh-kicker').textContent = ['Série'].concat(showGenres(d, 2)).join(' · '); $('sh-plot').textContent = d.plot;
  renderShowMeta(); updateDetailButtons(); showExits();
}

// Picture size, codecs and bit rate of the file, as the provider describes it.
function fileFacts(info) {
  const v = info.video && typeof info.video === 'object' ? info.video : {}, a = info.audio && typeof info.audio === 'object' ? info.audio : {}, out = [];
  if (+v.width && +v.height) out.push(v.width + ' × ' + v.height);
  if (v.codec_name) out.push(String(v.codec_name).toUpperCase());
  if (a.codec_name) out.push(String(a.codec_name).toUpperCase() + (+a.channels ? ' ' + (+a.channels === 6 ? '5.1' : (+a.channels === 8 ? '7.1' : (+a.channels === 2 ? 'estéreo' : a.channels + ' canais'))) : ''));
  if (+info.bitrate) out.push(fmt(+info.bitrate) + ' kbps');
  return out;
}
/* Detalhes: the whole synopsis and what the list and the provider know. A field nobody filled is not there. */
function renderShowFacts() {
  const d = ui.detail, item = d.item, info = d.info || {}, top = [], rows = [];
  // three short facts side by side, then one line per group of names, each name a pill
  const fact = (label, value) => { if (value) top.push('<div><dt>' + label + '</dt><dd>' + escapeHtml(value) + '</dd></div>'); };
  const row = (label, list, on) => { if (list.length) rows.push('<div class="row"><dt>' + label + '</dt><dd>' + list.map((n, i) => '<span' + (i === on ? ' class="on"' : '') + '>' + escapeHtml(n) + '</span>').join('') + '</dd></div>'); };
  const names = (value, max) => String(value || '').split(',').map(n => n.trim()).filter(Boolean).slice(0, max);
  const film = item.kind === 'movie';
  fact('Lançamento', fmtDay(info.releasedate || info.releaseDate || info.release_date || item.year));
  if (film) fact('País', info.country); else fact('Temporadas', showCount(d));
  if (item.added) { const at = new Date(item.added * 1000); if (at.getFullYear() > 2000) fact(film ? 'Adicionado em' : 'Atualizada em', at.getDate() + ' de ' + MONTHS[at.getMonth()] + ' de ' + at.getFullYear()); }
  row('Elenco', names(info.cast || info.actors || item.cast, 10));
  row('Gêneros', showGenres(d, 6));
  row('Direção', names(info.director, 4));
  if (!film) row('Versões', (item.variants ? item.variants.map(v => v.label) : [versionText(item.v)]).filter(Boolean), item.variants ? item.sel : -1);
  const cats = item.cats ? Object.keys(item.cats) : (item.cat ? [item.cat] : []);
  row(cats.length > 1 ? 'Categorias' : 'Categoria', cats.slice(0, 6).map(catPlain));
  if (film) row('Arquivo', fileFacts(info));
  setHtml($('sh-facts'), (top.length ? '<div class="top">' + top.join('') + '</div>' : '') + rows.join(''));
  if (film) {   // its synopsis is in the hero; what the screen cannot hold goes, from the last group
    const card = $('sh-facts');
    while (card.lastElementChild && card.offsetHeight > card.parentNode.clientHeight) card.removeChild(card.lastElementChild);
    return;
  }
  // the synopsis takes the room the facts leave: smaller text when long, cut on a whole line only as a last resort
  const plot = $('sh-full'), room = plot.parentNode.clientHeight - $('sh-facts').offsetHeight - 26;   // 26: the space between them, in CSS
  plot.textContent = d.plot || ''; plot.classList.remove('long'); plot.style.webkitLineClamp = '';
  if (plot.offsetHeight > room) { plot.classList.add('long'); plot.style.webkitLineClamp = String(Math.max(2, Math.floor(room / (parseFloat(getComputedStyle(plot).lineHeight) || 34)))); }
}
// Card of a similar title: wide picture (or the cover cut to that shape, or its initials), name, year and rating.
function simCard(item) {
  const pic = webUrl(item.backdrop) || webUrl(item.logo), rating = ratingOf(item);
  return '<button class="simcard" data-focusable data-key="' + escapeHtml(item.key) + '"><span class="pic' + (pic ? '' : ' noimg') + '"><b class="ini">' + escapeHtml(initials(item.name)) + '</b>' +
    (pic ? '<img data-auto data-src="' + escapeHtml(item.backdrop ? epImageUrl(pic, 'w300') : thumbUrl(pic)) + '" alt="">' : '') + '</span><span class="t">' + escapeHtml(item.name) + '</span>' +
    '<span class="m">' + escapeHtml([+item.year > 1800 ? item.year : '', rating ? '★ ' + rating.toFixed(1).replace('.', ',') : ''].filter(Boolean).join(' · ')) + '</span></button>';
}
function renderShowSimilar(item) {
  const d = ui.detail, list = similarTo(item, SHOW_SIMILAR);
  d.similar = list;
  setHtml($('sh-more'), list.slice(0, item.kind === 'movie' ? 2 : 4).map(simCard).join(''));   // under a film's hero one row fits
  setHtml($('sh-rel'), list.map(posterHtml).join(''));
  $('sh-more').__last = $('sh-rel').__last = null;
  $('sh-more-wrap').classList.toggle('hidden', !list.length);
  $('sh-tabs').querySelector('[data-tab="rel"]').classList.toggle('hidden', !list.length);
  if (!list.length && d.tab === 'rel') showTab(isSeries() ? 'eps' : 'info');
  if (d.tab !== 'eps') loadShowCards(d.tab);
}
function loadShowCards(tab) {   // pictures only once the tab is on screen
  showPictures($(tab === 'info' ? 'sh-more' : 'sh-rel'));
}

/* Side sheet: every season with how much of it was watched, or the versions of the series. */
function seasonCard(d, k, current, attr) {
  const key = d.item.key, eps = d.seasons[k], n = seasonSeen(key, eps), all = n === eps.length, year = fmtDay(((d.seasonAbout || {})[k] || {}).air).slice(-4);
  return '<button class="sh-card' + (k === current ? ' active' : '') + '" data-focusable ' + attr + '="' + escapeHtml(k) + '"><span class="tx"><b>' + escapeHtml(seasonName(k)) + '</b><small>' +
    [year, plural(eps.length, 'episódio', 'episódios'), all ? 'tudo assistido' : (n ? plural(n, 'assistido', 'assistidos') : '')].filter(Boolean).join(' · ') + '</small>' +
    '<i class="mbar' + (all ? ' full' : '') + '"><u style="transform:scaleX(' + (n / eps.length).toFixed(3) + ')"></u></i></span>' +
    (all ? '<i class="ok-mark">' + ic('check') + '</i>' : (eps.some(e => epNew(key, e)) ? '<em class="tag-new">novo</em>' : '')) + '</button>';
}
const seasonCards = (d, current, attr) => d.seasonKeys.map(k => seasonCard(d, k, current, attr)).join('');
// A season marked from the sheet: only its card is written again.
function patchSide(el) {
  const d = ui.detail, box = el.parentNode;
  addHtml(el, 'beforebegin', seasonCard(d, el.getAttribute('data-season'), d.season, 'data-season'));
  const fresh = el.previousElementSibling;
  el.remove(); box.__last = fresh; focusEl(fresh);
}
const SIDE_PITCH = { seasons: 142, versions: 96 };   // row + the 8 px gap of a list, as in CSS
function openSide(what) {
  const d = ui.detail, item = d.item, box = $('sh-side-list');
  if (what === 'seasons' && !(d.seasons && d.seasonKeys.length)) return;
  d.side = what; d.sideFrom = document.activeElement;
  $('sh-side-title').textContent = what === 'seasons' ? 'Temporadas' : 'Versões';
  $('sh-side-sub').textContent = what === 'seasons' ? showCount(d) : item.name;
  setHtml($('sh-side-hint'), 'OK escolhe · Voltar fecha sem trocar' + (what === 'seasons' ? '<br>Segure OK para marcar a temporada inteira' : ''));
  setHtml(box, what === 'seasons' ? seasonCards(d, d.season, 'data-season')
    : item.variants.map((v, n) => '<button class="sh-card ver' + (n === item.sel ? ' active' : '') + '" data-focusable data-variant="' + n + '"><span class="tx"><b>' + escapeHtml(v.label) + '</b></span>' + (n === item.sel ? '<small>em uso</small>' : '') + '</button>').join(''));
  $('sh-side').classList.remove('hidden');
  box.__last = null;
  fitRows(box, SIDE_PITCH[what], ['ss-up', 'ss-down'], false, what === 'seasons');
  focusEl(box.querySelector('.active') || box.firstElementChild);
}
function closeSide(refocus) {
  const d = ui.detail, from = d && d.sideFrom;
  $('sh-side').classList.add('hidden'); setHtml($('sh-side-list'), ''); clearRowMarks($('sh-side-list'), ['ss-up', 'ss-down']);
  if (d) d.side = d.sideFrom = null;
  if (refocus && from) focusEl(document.body.contains(from) ? from : $('sh-play'));
}
// OK on a pill or on a season of the sheet: that season, with the cursor on the first episode not watched.
function pickSeason(k) { closeSide(); setSeason(k); showEp(ui.detail.at, true); }

// Up / Down on the episodes; everything else follows the zones.
function moveShow(dir, zone) {
  if (!zone || zoneName(zone) !== 'sh-eps') return false;
  const d = ui.detail;
  if (dir === 'down' && d.at >= d.seasons[d.season].length - 1) { listWrap(zone); return true; }
  wrap.el = null;
  if (dir === 'down') showEp(d.at + 1, true);
  else if (dir === 'up') { if (d.at > 0) showEp(d.at - 1, true); else if (!focusZone('sh-seasons')) focusZone('sh-tabs'); }
  return true;
}
function activateShow(name, el) {
  const d = ui.detail;
  if (name === 'sh-tabs') showTab(el.getAttribute('data-tab'));
  else if (name === 'sh-seasons') {
    const k = el.getAttribute('data-season');
    // the season already open: with many of them, OK shows them all; with few, it goes on to the episodes
    if (k === d.season && d.seasonKeys.length > SEASON_PILLS) openSide('seasons'); else if (k === d.season) showEp(d.at, true); else pickSeason(k);
  } else if (name === 'sh-all') openSide('seasons');
  else if (name === 'sh-retry') { $('sh-play').focus(); loadDetailInfo(); }
  else if (name === 'sh-side') { if (el.hasAttribute('data-season')) pickSeason(el.getAttribute('data-season')); else setVodVariant(+el.getAttribute('data-variant')); }
  else if (name === 'sh-more' || name === 'sh-rel') { const sim = similarByKey(el); if (sim) openDetailFrom(sim); }
  else if (name === 'sh-eps') {
    if (!d.seasons) return;   // another version is on its way
    const e = d.seasons[d.season][+el.getAttribute('data-ep')], part = isSeen(d.item.key, e.id) ? null : epPart(d.item.key, e.id);
    playEpisode(d.season, +el.getAttribute('data-ep'), part ? part.pos : 0);
  }
}
const similarByKey = el => (ui.detail.similar || []).filter(x => x.key === el.getAttribute('data-key'))[0];
// Back: closes the sheet; from the episodes goes up to the seasons (a long list is a long way from them).
function backShow() {
  if (ui.detail.side) { closeSide(true); return true; }
  const at = zoneOf(document.activeElement);
  return !!at && zoneName(at) === 'sh-eps' && (focusZone('sh-seasons') || focusZone('sh-tabs'));
}
// Back from the player: on the episode that was playing, in its season.
function showAfterPlayer() {
  const d = ui.detail, p = d.played;
  if (!d.seasons || !d.seasonKeys.length) { $('sh-play').focus(); return; }
  refreshShow();
  if (!p || !resume.series[d.item.key]) { $('sh-play').focus(); return; }   // nothing played, or the series came to its end
  if (d.tab !== 'eps') showTab('eps');
  if (p.season !== d.season) setSeason(p.season, p.index);
  showEp(p.index, true);
}

/* ---------- guide of the favourites ----------
 * The owner's favourite channels one under the other, with what is on now and what comes next side by side (3.17.0; his
 * request, 29 Dec 2026: he likes to go through the channels to see what is on). It is a state of the live screen (class
 * `guiding`), not a layer: the preview, the full screen and everything about playback stay the same, and the one
 * connection too. Nothing is opened to draw it.
 * - Entered from the first category of the live screen. OK on what is on now previews the channel, OK again opens the
 *   full screen, as in the channel list; OK on a later programme creates or removes its reminder.
 * - What is selected is a row and a moment (`t`): going up and down keeps the moment. `from` is the time at the left edge.
 * - Only the rows on screen exist; one that stays is the same element, and its programmes are written only when they
 *   change (`__cells`).
 * - The programmes of the favourites are asked for in the background when the app opens (warmGuide), so the guide and the
 *   channel sheets are ready before they are looked at.
 */
const HALF_HOUR = 30 * 60 * 1000, GUIDE_DAY = 24 * 60 * 60 * 1000;
const GUIDE_SPAN = [150, 180, 120];   // minutes on screen, per interface size
const GUIDE_COL = 320;                // width of the channels' column (CSS: .grow .gch)
const GUIDE_PIC = [292, 340, 236];    // height of the preview, per interface size
const GUIDE_MAX = 120;                // favourites whose guide is kept ready; the others when their row comes on screen
const halfHour = t => Math.floor(t / HALF_HOUR) * HALF_HOUR;
const guideChannels = () => filterItems(data.live.items, CAT_FAV, '', 'live');

// Asks for the programmes of the favourites, two channels at a time, the rows on screen first. Those already known cost
// nothing, so it is called whenever something may be missing: by the clock, and by the guide when a row has nothing yet.
// In the background an answer that says what is on is left alone for half an hour, however little comes after it.
ui.warmFailed = new Set();
function warmGuide(wait) {
  clearTimeout(timers.warm);
  ui.warming = true;
  timers.warm = setTimeout(() => {
    const run = ui.warmRun = (ui.warmRun || 0) + 1;
    ui.warmedAt = Date.now(); ui.warmFailed = new Set(); ui.warming = false;
    if (!data.source || data.source.type !== 'xtream' || document.hidden) return;
    const left = new Set(guideChannels().slice(0, GUIDE_MAX));
    const asking = new Set();
    let lines = 2;
    ui.warming = true;
    const missing = item => { const e = epgOf(item); return !ui.warmFailed.has(item.key) && !(epgFresh(e) || (e && e.now && Date.now() - e.at < 30 * 60 * 1000)); };
    const next = () => {
      if (ui.warmRun !== run) return;
      const g = ui.guide;
      let item = document.hidden ? null : g && !player.full && g.list.slice(g.top, g.top + g.rows).find(it => !asking.has(it.key) && missing(it));
      while (!item && !document.hidden && left.size) { const it = left.values().next().value; left.delete(it); if (missing(it)) item = it; }
      if (!item) { if (!--lines) ui.warming = false; return; }
      left.delete(item); asking.add(item.key);
      getEpg(item, entry => {
        asking.delete(item.key);
        if (!entry) ui.warmFailed.add(item.key);
        if (ui.guide && !player.full) drawGuide();
        setTimeout(next, 60);
      });
    };
    next(); next();
  }, wait);
}

function openGuide() {
  const list = guideChannels(), on = list.indexOf(player.item) !== -1 ? player.item : ui.focusedLive;
  ui.guide = { list, row: Math.max(0, list.indexOf(on)), top: 0, rows: 1, t: Date.now(), from: 0, els: new Map(), leaving: new Map() };
  $('screen-live').classList.add('guiding'); $('guide').classList.remove('hidden');
  layoutLive(); layoutGuide();
  warmGuide(0);
  if (!guideFocus()) focusZone('tabs');
}
// Out of the guide, without drawing the lists that come back (closeGuide does).
function hideGuide() {
  if (!ui.guide) return false;
  ui.guide = null;
  $('screen-live').classList.remove('guiding', 'bare'); $('guide').classList.add('hidden');
  setHtml($('g-rows'), '');
  layoutLive();
  return true;
}
function closeGuide() {
  if (!hideGuide()) return;
  renderCats('live'); renderLiveList(false); stale.live = false;
  const item = ui.focusedLive, row = item && ensureLiveRendered(item);
  if (row) $('live-chans').__last = row;
  if (item) showLiveInfo(item);
  if (!focusEl($('live-cats').querySelector('[data-cat="' + cssEscape(CAT_GUIDE) + '"]'))) focusZone('live-cats');
}
function layoutGuide() {
  const g = ui.guide, box = $('g-rows');
  const width = box.clientWidth - GUIDE_COL, room = $('guide').clientHeight - box.offsetTop - 12;
  g.rows = Math.max(1, Math.floor(room / 84)); g.pitch = Math.floor(room / g.rows);
  g.span = (GUIDE_SPAN[settings.uiScale] || GUIDE_SPAN[0]) * 60000; g.px = width / g.span;   // pixels per millisecond
  box.style.height = (g.rows * g.pitch) + 'px'; box.style.setProperty('--g-row', (g.pitch - 8) + 'px');
  $('g-line').style.height = (g.rows * g.pitch) + 'px';
  $('screen-live').classList.toggle('bare', !g.list.length && !player.item);
  $('g-empty').classList.toggle('hidden', g.list.length > 0); $('g-info').classList.toggle('hidden', !g.list.length); $('g-ruler').classList.toggle('hidden', !g.list.length);
  box.__above = null; box.__below = null;
  placeMarks(box, ['g-up', 'g-down'], g.rows * g.pitch);
  drawGuide();
}

// The day of a channel from the half hour in course on, with no holes: programmes (`p`), and stretches without one.
function guideCells(item) {
  const base = halfHour(Date.now()), end = base + GUIDE_DAY, out = [];
  let e;
  if (data.source && data.source.type === 'xtream') e = epgOf(item); else getEpg(item, entry => { e = entry; });
  if (!e && data.source && data.source.type === 'xtream' && !ui.warmFailed.has(item.key)) return [{ a: base, b: end, wait: true }];
  let at = base;
  (e ? (e.now ? [e.now] : []).concat(e.upcoming) : []).forEach(p => {
    const b = +p.stop;
    let a = Math.max(+p.start, at);
    if (b <= a || a >= end) return;
    if (a > Date.now() || a - at <= 3 * 60000) {   // before what is on now nothing is drawn; a few minutes without a programme are not worth a box
      if (a - at > 3 * 60000) out.push({ a: at, b: a }); else a = at;
    }
    out.push({ a, b, p }); at = b;
  });
  if (at < end) out.push({ a: at, b: end });
  return out;
}
function guideCell(item, t) { const cells = guideCells(item); return cells.find(c => c.a <= t && c.b > t) || cells[0]; }
const guideItem = () => ui.guide.list[ui.guide.row];
const guideOnNow = c => c.a <= Date.now() && c.b > Date.now();

/*
 * The programmes of a row. While the hours slide (g.wide: the times drawn, before and after together) a programme that began
 * before the left edge is drawn from its real place, its text pushed to the edge: that text does not go with the
 * others, it goes from where it stood to the edge (data-c: the difference, see glideHours). At rest each one is cut at the
 * edges, so that its frame is whole.
 */
function guideCellsHtml(item) {
  const g = ui.guide, to = g.from + g.span, lo = g.wide ? g.wide.lo : g.from, hi = g.wide ? g.wide.hi : to, edge = Math.round(g.span * g.px);
  const at = (t, from) => Math.round((t - from) * g.px);
  return guideCells(item).filter(c => c.b > lo && c.a < hi).map(c => {
    const x = at(Math.max(c.a, lo), g.from), end = at(Math.min(c.b, hi), g.from) - 6, seen = Math.min(end, edge) - Math.max(x, 0), w = seen > 0 ? seen : end - x;
    const on = !!c.p && hasReminder(item.key, +c.p.start);
    const cut = x < 0 && end > 0, pad = cut ? Math.min(14 - x, end - x - 6) : 0;   // it crosses the left edge: the text stands at the edge
    const before = g.wide && c.b > g.wide.was && c.a < g.wide.was + g.span;   // it was on screen
    const apart = before ? Math.max(0, at(c.a, g.wide.was)) - (cut ? 0 : x) - at(g.from, g.wide.was) : 0;
    return '<button class="gcell' + (c.p ? '' : ' none') + (c.wait ? ' wait' : '') + (guideOnNow(c) ? ' now' : '') + (on ? ' on' : '') + (w < 64 ? ' thin' : '') +
      '" data-focusable data-a="' + c.a + '"' + (Math.abs(apart) > 1 ? ' data-c="' + apart + '"' : '') + ' style="left:' + x + 'px;width:' + Math.max(end - x, 8) + 'px' + (cut ? ';padding-left:' + pad + 'px' : '') + '">' +
      '<span class="gw"><span class="gt">' + (c.wait ? '' : (c.p ? (on ? ic('bell', true) : '') + escapeHtml(c.p.title) : 'Sem programação')) + '</span>' +
      (c.p ? '<span class="gh">' + formatClock(c.p.start) + (w > 190 ? ' – ' + formatClock(c.p.stop) : '') + '</span>' : '') + '</span></button>';
  }).join('');
}
// The hours moved from `was` to g.from: programmes, ruler and the line of now go with them.
function glideHours(was) {
  const g = ui.guide, dist = Math.round((g.from - was) * g.px), moves = [[$('g-ruler').firstElementChild, dist, 0]];
  g.els.forEach(el => {
    moves.push([el.lastElementChild.firstElementChild, dist, 0]);
    el.querySelectorAll('[data-c]').forEach(c => { moves.push([c.firstElementChild, +c.getAttribute('data-c'), 0, true]); });
  });
  if (!$('g-line').classList.contains('hidden')) moves.push([$('g-line'), dist, 0]);
  glide($('g-ruler'), moves, () => { if (ui.guide === g && g.wide) { g.wide = null; if (!player.full) drawGuide(); } });
}
function drawGuide() {
  const g = ui.guide, box = $('g-rows'), base = halfHour(Date.now()), wasTop = g.top;
  const had = box.contains(document.activeElement);
  if (g.from < base) g.from = base;
  if (g.t < Date.now()) g.t = Date.now();
  g.row = Math.max(0, Math.min(g.row, g.list.length - 1));
  g.top = Math.max(0, Math.min(Math.max(g.row - g.rows + 1, Math.min(g.top, g.row)), g.list.length - g.rows));
  const shown = g.list.slice(g.top, g.top + g.rows), keep = new Set(shown.map(it => it.key)), step = g.step && glides() ? g.top - wasTop : 0, slides = Math.abs(step) === 1;
  g.step = false;
  g.leaving.forEach((el, key) => { if (keep.has(key) && !g.els.has(key)) g.els.set(key, el); else el.remove(); });   // the row that was on its way out
  g.leaving.clear();
  g.els.forEach((el, key) => {
    if (keep.has(key)) return;
    g.els.delete(key);
    if (slides) { el.style.top = (step > 0 ? -1 : g.rows) * g.pitch + 'px'; el.classList.remove('at'); g.leaving.set(key, el); } else el.remove();
  });
  shown.forEach((item, i) => {
    let el = g.els.get(item.key);
    const head = item.name + '|' + item.logo;
    if (el && el.__head !== head) { el.remove(); el = null; }   // the provider renamed the channel, or changed its logo
    if (!el) {
      addHtml(box, 'beforeend', '<div class="grow"><div class="gch"><span class="logo">' + escapeHtml(initialOf(item.name)) + (item.logo ? logoImg(item.logo, 'src') : '') +
        '</span><span class="gn">' + escapeHtml(item.name) + '</span></div><div class="gcells"><div class="gin"></div></div></div>');
      g.els.set(item.key, el = box.lastElementChild); el.__head = head;
    }
    el.style.top = (i * g.pitch) + 'px';
    el.classList.toggle('at', g.top + i === g.row);
    markOnAir(el, player.item === item, el.firstElementChild);
    const html = guideCellsHtml(item);
    if (el.__cells !== html) { el.__cells = html; setHtml(el.lastElementChild.firstElementChild, html); }
  });
  setMarks(box, g.top > 0, g.top + g.rows < g.list.length);
  if (!ui.warming && !document.hidden && box.querySelector('.wait')) warmGuide(150);   // a row nobody has asked about yet
  const lo = g.wide ? g.wide.lo : g.from, hi = g.wide ? g.wide.hi : g.from + g.span, ruled = [g.from, lo, hi].join();
  if (g.ruled !== ruled) {   // the hours over the programmes
    g.ruled = ruled;
    let html = '';
    for (let t = lo; t < hi; t += HALF_HOUR) html += '<span style="left:' + Math.round((t - g.from) * g.px) + 'px">' + formatClock(new Date(t)) + '</span>';
    setHtml($('g-ruler').firstElementChild, html);
  }
  const line = Date.now() - g.from;
  $('g-line').classList.toggle('hidden', !g.list.length || line < 0 || line > g.span);
  $('g-line').style.left = Math.round($('g-rows').offsetLeft + GUIDE_COL + line * g.px) + 'px';
  if (had) guideFocus(); else guideInfo();
  if (!slides) return;
  const moves = [];
  g.els.forEach(el => { moves.push([el, 0, step * g.pitch]); }); g.leaving.forEach(el => { moves.push([el, 0, step * g.pitch]); });
  glide(box, moves, () => { if (ui.guide === g) { g.leaving.forEach(el => el.remove()); g.leaving.clear(); } });
}
function guideFocus() {
  const g = ui.guide, item = guideItem(), row = item && g.els.get(item.key);
  if (!row) return false;
  const el = row.querySelector('[data-a="' + guideCell(item, g.t).a + '"]') || row.querySelector('.gcell');
  if (!el) return false;
  el.focus({ preventScroll: true });
  guideInfo();
  return true;
}
// Over the programmes: what is selected, whole.
function guideInfo() {
  const g = ui.guide, item = guideItem();
  if (!item) return;
  const c = guideCell(item, g.t), p = c.p, now = guideOnNow(c), mins = p ? Math.round((+p.start - Date.now()) / 60000) : 0;
  if (ui.focusedLive !== item) { ui.focusedLive = item; showPreviewCover(item); }
  const put = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
  put('g-chan', item.name + (item.variants ? '  ·  ' + variantLabel(item) : ''));
  put('g-title', p ? p.title : (c.wait ? 'Carregando a programação…' : 'Sem programação neste horário'));
  put('g-time', p ? formatClock(p.start) + ' – ' + formatClock(p.stop) : '');
  put('g-left', !p ? '' : (now ? minutesLeft(p.stop - Date.now()) : 'começa em ' + (mins < 60 ? Math.max(1, mins) + ' min' : Math.floor(mins / 60) + 'h' + (mins % 60 ? ' ' + mins % 60 + 'min' : ''))));
  put('g-desc', p ? p.desc || '' : '');
  $('g-info').classList.toggle('long', $('g-title').offsetHeight > 60);   // two lines of title: the synopsis gives one
  $('g-pill').classList.toggle('hidden', !p || !now);
  $('g-prog').classList.toggle('hidden', !p || !now);
  if (p && now) $('g-bar').style.width = progressOf(p) + '%';
  $('g-rem').className = !p || now ? 'hidden' : 'rem-act';
  $('g-when').classList.toggle('on', !!p && !now && hasReminder(item.key, +p.start));
}
function guideMove(dir) {
  const g = ui.guide, item = guideItem();
  if (!item) { if (dir === 'up') focusZone('tabs'); return; }
  if (dir === 'down' && g.row === g.list.length - 1) { listWrap($('g-rows')); return; }
  wrap.el = null;
  if (dir === 'up' || dir === 'down') {
    if (dir === 'up' && g.row === 0) { focusZone('tabs'); return; }
    g.row += dir === 'up' ? -1 : 1; g.step = true;
    drawGuide();
    return;
  }
  const cells = guideCells(item), at = cells.findIndex(c => c.a <= g.t && c.b > g.t), c = cells[at + (dir === 'right' ? 1 : -1)], was = g.from;
  if (!c || (dir === 'right' && !c.p && at + 2 >= cells.length)) return;   // beyond the last programme there is nothing
  g.t = guideOnNow(c) ? Date.now() : c.a + Math.min(5 * 60000, (c.b - c.a) / 2);   // a little into it: the other channels start theirs a few minutes apart
  if (c.a < g.from) g.from = Math.max(halfHour(Date.now()), halfHour(c.a));
  else if (c.a > g.from + g.span - 45 * 60000) g.from = halfHour(c.a) - HALF_HOUR;   // it comes into view with room for its name
  const slides = glides() && g.from !== was && Math.abs(g.from - was) <= g.span;
  if (g.from !== was) g.wide = slides ? { was, lo: Math.min(was, g.from), hi: Math.max(was, g.from) + g.span } : null;
  drawGuide();
  if (slides) glideHours(was);
}
function guideOk() {
  const item = guideItem();
  if (!item) return;
  const c = guideCell(item, ui.guide.t);
  if (guideOnNow(c)) {
    if (player.item === item) enterFullscreen(); else { playItem(item, { full: false, list: ui.guide.list }); drawGuide(); }
  } else if (c.p) { toggleReminder(item, c.p); drawGuide(); }
}
// The favourites changed, or the list of channels did: the same rows, but for those that came or went.
function refreshGuide() {
  const g = ui.guide, at = guideItem(), key = at && at.key;
  g.list = guideChannels();
  const i = g.list.findIndex(it => it.key === key);
  if (i !== -1) g.row = i;
  const had = $('g-rows').contains(document.activeElement) || document.activeElement === document.body;
  layoutGuide();
  if (had && !guideFocus()) focusZone('tabs');
}
function guideTick() { const g = ui.guide; if (g.t <= Date.now() + 60000) g.t = Date.now(); drawGuide(); }

/* ---------- backup ----------
 * Favourites, progress, watched marks, recent channels, reminders and settings
 * are copied to a file in the TV's own storage whenever they change (at most
 * once every BACKUP_EVERY, and when the app goes to the background). A fresh
 * install with no data picks that file up by itself. The same file can be
 * written to, and read from, a USB stick to take everything to another TV.
 * The list address and the access code are never part of it.
 * Nothing may lose what the user built up:
 * - two copies in turns, each read back after it is written; one that failed is written again, the other is intact;
 * - a copy with nothing of the user's in it never takes the place of one that has something;
 * - a fresh install that could not read the copies writes nothing until it can (backupRescue).
 */
function fsOk() {
  try { return !!(window.tizen && tizen.filesystem && tizen.filesystem.openFile); } catch (e) { return false; }
}
const FS_WAIT = 15000;   // a store that never answers counts as one that failed: the next copy must not wait for it
function fsWrite(path, text) {
  return new Promise((resolve, reject) => {
    let file;
    try { file = tizen.filesystem.openFile(path, 'w'); } catch (e) { reject(e); return; }
    const done = err => { clearTimeout(late); try { file.close(); } catch (e) {} if (err) reject(err); else resolve(); };
    const late = setTimeout(() => done(new Error('no answer')), FS_WAIT);
    try { file.writeStringNonBlocking(text, () => done(), e => done(e || new Error('write'))); } catch (e) { done(e); }
  });
}
function fsRead(path) {
  return new Promise((resolve, reject) => {
    let file;
    try {
      if (!tizen.filesystem.pathExists(path)) { resolve(null); return; }
      file = tizen.filesystem.openFile(path, 'r');
    } catch (e) { reject(e); return; }
    const done = (err, text) => { clearTimeout(late); try { file.close(); } catch (e) {} if (err) reject(err); else resolve(text); };
    const late = setTimeout(() => done(new Error('no answer')), FS_WAIT);
    try { file.readStringNonBlocking(text => done(null, text), e => done(e || new Error('read'))); } catch (e) { done(e); }
  });
}
function usbBackupPath() {
  return new Promise(resolve => {
    try {
      tizen.filesystem.listStorages(list => {
        const usb = (list || []).filter(s => s.type === 'EXTERNAL' && s.state === 'MOUNTED')[0];
        resolve(usb ? usb.label + '/' + BACKUP_FILE : '');
      }, () => resolve(''));
    } catch (e) { resolve(''); }
  });
}
const BACKUP_OWN = ['mugarIptv.favs', 'mugarIptv.resume', 'mugarIptv.seen', 'mugarIptv.watched', 'mugarIptv.recent', 'mugarIptv.reminders',
  'mugarIptv.credits', 'mugarIptv.searches', 'mugarIptv.later'];
// Whether a set of saved values (key: text) has anything the user built up; settings alone do not count.
function backupHolds(values) {
  const some = v => !!v && typeof v === 'object' && Object.keys(v).some(k => !v[k] || typeof v[k] !== 'object' || Object.keys(v[k]).length > 0);
  return Object.keys(values).some(key => {
    if (!BACKUP_OWN.includes(key.split('@')[0]) || typeof values[key] !== 'string') return false;
    if (values[key].length > 60) return true;
    try { return some(JSON.parse(values[key])); } catch (e) { return false; }
  });
}
// The copies on the TV, the best one first: { slot, text, n, at, holds }, or { slot, bad } when it could not be read.
function backupCopies() {
  return Promise.all(BACKUP_HOMES.map((path, slot) => fsRead(path).then(text => {
    if (!text) return null;
    let doc = null;
    try { doc = JSON.parse(text); } catch (e) { /* cut short */ }
    if (!doc || doc.app !== 'mugar-iptv' || !doc.data || typeof doc.data !== 'object') return null;
    return { slot, text, n: +doc.n || 0, at: +doc.at || 0, holds: backupHolds(doc.data) };
  }, () => ({ slot, bad: true })))).then(list => list.filter(Boolean).sort((a, b) =>
    (a.bad ? 1 : 0) - (b.bad ? 1 : 0) || (b.holds ? 1 : 0) - (a.holds ? 1 : 0) || b.n - a.n || b.at - a.at));
}
// Once per start, before the first write: which copy to write over (never the best one) and whether there is something to protect.
function backupLook() {
  if (!backup.look) {
    backup.look = backupCopies().then(list => {
      const best = list.filter(c => !c.bad)[0];
      if (!best) return;
      backup.turn = 1 - best.slot; backup.full = best.holds;
      backup.n = list.reduce((n, c) => Math.max(n, c.n || 0), 0);
    });
  }
  return backup.look;
}
function backupText(values) {
  return JSON.stringify({ app: 'mugar-iptv', v: 1, n: backup.n + 1, at: Date.now(), data: values || backupValues() });
}
function backupValues() {
  // every list's data goes in, under its own key (base@identity)
  const out = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i), cut = key.indexOf('@');
      if (cut < 0 ? !BACKUP_GLOBAL.includes(key) : !LIST_KEYS.includes(key.slice(0, cut))) continue;
      const raw = localStorage.getItem(key);
      if (raw !== null) out[key] = cut < 0 ? raw : plainKeys(raw);   // no list address, not even in what an old version saved
    }
  } catch (e) { /* storage unavailable */ }
  return out;
}
function backupTouch() {
  backup.dirty = true;
  if (!backup.timer && fsOk()) backup.timer = setTimeout(backupWrite, BACKUP_EVERY);
}
// Resolves true when a copy was written and read back whole.
function backupWrite() {
  clearTimeout(backup.timer); backup.timer = null;
  if (!backup.dirty || !fsOk() || backup.hold) return Promise.resolve(false);
  if (backup.busy) return backup.busy.then(() => backupWrite());   // what changed meanwhile goes in the next one
  backup.dirty = false;
  backup.busy = backupLook().then(() => {
    const values = backupValues(), holds = backupHolds(values);
    if (!holds && backup.full) return false;
    const text = backupText(values), path = BACKUP_HOMES[backup.turn];
    return fsWrite(path, text).then(() => fsRead(path)).then(back => {
      if (back !== text) throw new Error('the copy did not come out whole');
      backup.at = Date.now(); backup.n++; backup.turn = 1 - backup.turn; backup.full = backup.full || holds; backup.failed = false;
      return true;
    });
  }).catch(() => { backup.failed = true; backupTouch(); return false; }).then(ok => { backup.busy = null; return ok; });
  return backup.busy;
}
// Only known keys, only values that are valid JSON of the expected shape; anything else is ignored.
function backupApply(text) {
  if (typeof text !== 'string' || text.length > 4000000) return false;
  let doc = null;
  try { doc = JSON.parse(text); } catch (e) {}
  if (!doc || doc.app !== 'mugar-iptv' || doc.v !== 1 || !doc.data || typeof doc.data !== 'object') return false;
  const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const good = [], names = Object.keys(doc.data).slice(0, 200);
  for (let i = 0; i < names.length; i++) {
    // "base@identity" for what belongs to a list; a backup from before lists were kept apart has the bare
    // base, which goes to the list in use
    const cut = names[i].indexOf('@'), base = cut < 0 ? names[i] : names[i].slice(0, cut), id = cut < 0 ? '' : names[i].slice(cut + 1);
    const perList = LIST_KEYS.includes(base);
    if (id && !/^[a-z0-9]{1,16}$/.test(id)) continue;
    if (perList ? (!id && LIST_ID === 'none') : (id || !BACKUP_GLOBAL.includes(base))) continue;
    const key = perList ? listKey(base, id) : base;
    const raw = doc.data[names[i]];
    if (typeof raw !== 'string') continue;
    let value;
    try { value = JSON.parse(raw); } catch (e) { continue; }
    if (base === 'mugarIptv.recent' || base === 'mugarIptv.reminders' || base === 'mugarIptv.searches') { if (!Array.isArray(value)) continue; }
    else if (base === LS_SEED) { /* a version tag */ }
    else if (!plain(value)) continue;
    if (base === 'mugarIptv.favs' && !(plain(value.live) && plain(value.movie) && plain(value.series))) continue;
    if ((base === 'mugarIptv.resume' || base === 'mugarIptv.later') && !(plain(value.movie) && plain(value.series))) continue;
    good.push([key, perList ? plainKeys(raw) : raw]);
  }
  if (!good.length) return false;
  try { good.forEach(pair => { localStorage.setItem(pair[0], pair[1]); }); } catch (e) { return false; }
  return true;
}
// The restored values are read when the app starts, so it starts again.
function backupReload() {
  try { sessionStorage.setItem(SS_RESTORED, '1'); } catch (e) {}
  backup.dirty = false;
  clearTimeout(backup.timer);
  try { stopVideo(); } catch (e) {}
  window.location.reload();
}
function freshInstall() {
  try {
    return firstList && localStorage.getItem(LS_FAVS) === null && localStorage.getItem(LS_RESUME) === null && !sessionStorage.getItem(SS_RESTORED);
  } catch (e) { return false; }
}
// Applies the best copy that is valid. Resolves 'done', 'none' (there is no copy) or 'unread' (there may be one).
function backupBring() {
  return backupCopies().then(list => {
    if (list.some(c => !c.bad && backupApply(c.text))) return 'done';
    return list.some(c => c.bad) ? 'unread' : 'none';
  });
}
function autoRestore() {
  return new Promise(resolve => {
    let open = true;
    const end = result => { if (open) { open = false; clearTimeout(late); resolve(result); } };
    const late = setTimeout(() => end('unread'), 4000);
    backupCopies().then(list => {   // too late: the app is already running, backupRescue reads them again
      if (!open) return;
      end(list.some(c => !c.bad && backupApply(c.text)) ? 'done' : list.some(c => c.bad) ? 'unread' : 'none');
    }, () => end('unread'));
  });
}
// The copies could not be read when a fresh install started: they stay untouched and are tried again a few times.
function backupRescue(left) {
  backup.hold = true;
  timers.rescue = setTimeout(() => {
    if (player.item) { backupRescue(left); return; }   // bringing them back restarts the app: not over something playing
    backupBring().then(result => {
      if (result === 'done') { backupReload(); return; }
      if (result === 'none') { backup.hold = false; backupTouch(); return; }
      if (left > 1) backupRescue(left - 1); else { backup.failed = true; audit('interno', 'cópia de segurança da TV não pôde ser lida'); }
    });
  }, RESCUE_EVERY);
}
function backupToUsb() {
  if (!fsOk()) { toast('Cópia em pendrive indisponível neste aparelho.', 5000); return; }
  usbBackupPath().then(path => {
    if (!path) { toast('Conecte um pendrive na TV e tente de novo.', 5000); return null; }
    return fsWrite(path, backupText()).then(() => {
      toast('Cópia salva no pendrive: ' + BACKUP_FILE, 6000);
      backup.dirty = true; backupWrite().then(renderSettings);
    }, () => { toast('Não foi possível gravar no pendrive.', 5000); });
  });
}
function backupRestore() {
  if (!fsOk()) { toast('Restauração indisponível neste aparelho.', 5000); return; }
  if (!(backup.confirm > Date.now())) {   // a second OK within a few seconds confirms
    backup.confirm = Date.now() + 6000;
    renderSettings();
    setTimeout(() => { if (ui.tab === 'settings') renderSettings(); }, 6100);
    return;
  }
  backup.confirm = 0;
  usbBackupPath()
    .then(path => (path ? fsRead(path).catch(() => null) : null))
    .then(text => (text ? [{ text }] : backupCopies().then(list => list.filter(c => !c.bad))))
    .then(list => {
      if (!list.length) { toast('Nenhuma cópia encontrada no pendrive nem na TV.', 5000); renderSettings(); }
      else if (!list.some(c => backupApply(c.text))) { toast('Esta cópia não é válida.', 5000); renderSettings(); }
      else backupReload();
    });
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
  const k = uiScale(), st = document.body.style;
  document.body.classList.toggle('ui-small', k < 1); document.body.classList.toggle('ui-big', k > 1);   // sizes the stylesheet sets per interface size
  if (k === 1) { st.width = st.height = st.transform = st.transformOrigin = ''; }
  else {
    const w = window.innerWidth || 1920, h = window.innerHeight || 1080;
    st.width = (w / k) + 'px'; st.height = (h / k) + 'px';
    st.transformOrigin = '0 0'; st.transform = 'scale(' + k + ')';
  }
  if ($('settings-list').__k) fitSettings();
}
/*
 * Live screen: the channel sheet under the preview has a fixed height, and the
 * preview takes what is left of the column while staying 16:9. That keeps the
 * sheet whole (title, programme and three "next" rows) at every interface size.
 */
function layoutLive() {
  const box = $('preview'), col = box.parentNode;
  if (ui.guide) {
    const h = GUIDE_PIC[settings.uiScale] || GUIDE_PIC[0];
    box.style.width = Math.round(h * 16 / 9) + 'px'; box.style.height = h + 'px';
    $('guide').style.setProperty('--g-pic', Math.round(h * 16 / 9) + 'px'); $('guide').style.setProperty('--g-top', (h + 6) + 'px');
    if (player.item && !player.full) applyRect(previewRect());
    return;
  }
  const top = (box.getBoundingClientRect().top - col.getBoundingClientRect().top) / uiScale();
  const room = col.clientHeight - $('live-info').offsetHeight - top;
  if (!(room > 120) || !col.clientWidth) return;
  const w = Math.floor(Math.min(col.clientWidth, room * 16 / 9));
  box.style.width = w + 'px';
  box.style.height = Math.round(w * 9 / 16) + 'px';
  $('live-info').style.width = w + 'px';   // the sheet keeps the preview's width, so their edges line up
  if (player.item && !player.full) applyRect(previewRect());
}
function fullRect() { return { x: 0, y: 0, w: 1920, h: 1080 }; }
function previewRect() {
  const r = $('preview').getBoundingClientRect();
  const k = 1920 / (window.innerWidth || 1920);
  return { x: Math.round(r.left * k), y: Math.round(r.top * k), w: Math.round(r.width * k), h: Math.round(r.height * k) };
}
function applyRect(rect) {
  const k = (window.innerWidth || 1920) / 1920 / uiScale();
  const el = player.usingAv ? $('avplayer') : $('htmlplayer');
  el.style.left = (rect.x * k) + 'px'; el.style.top = (rect.y * k) + 'px';
  el.style.width = (rect.w * k) + 'px'; el.style.height = (rect.h * k) + 'px';
  if (!player.usingAv) return;
  if (FILL_SMALL) applyAspect();   // the method goes with the size: the preview and the whole screen use different ones
  try { if (av().getState() !== 'NONE') av().setDisplayRect(rect.x, rect.y, rect.w, rect.h); } catch (e) {}
}
// 2021 and older TVs play the sound but draw no picture when a window smaller than the screen uses the "letterbox"
// method: there the preview always fills its 16:9 box, and the chosen format applies to the whole screen only.
const FILL_SMALL = OLD_ENGINE;
function applyAspect() {
  const mode = ASPECTS[settings.aspect];
  if (player.usingAv) { try { av().setDisplayMethod(FILL_SMALL && !player.full ? 'PLAYER_DISPLAY_MODE_FULL_SCREEN' : mode.av); } catch (e) {} }
  else $('htmlplayer').style.objectFit = mode.fit;
}

/*
 * Single entry point for playback. Always stops and closes the previous stream
 * first, bumps player.token (late callbacks of an older open are ignored) and,
 * for live channels, arms the open timeout.
 */
function playItem(item, opts) {
  opts = opts || {};
  const keepExt = opts.retryExt || '';
  const tried = opts.tried || {};
  if (!player.item || player.item.key !== item.key || player.ended) { ui.nextOff = false; ui.nextHeld = false; ui.endedFast = 0; ui.nextLead = 0; ui.nextPic = null; }
  player.ended = false;
  stopVideo(true);
  player.done = '';
  player.tried = tried;
  player.failed = false;
  player.token = (player.token || 0) + 1;
  clearTimeout(timers.autoRetry); clearInterval(timers.retryTick); clearTimeout(timers.zap);
  if (player.everStarted !== item.key) { player.everStarted = ''; ui.retryCount = 0; ui.falls = null; }   // another channel, or this one opened again by hand
  player.autoCycle = !!opts.auto;
  player.rejoin = !!opts.rejoin;   // reopening the same quality after the provider closed the stream
  player.firstSel = opts.firstSel != null ? opts.firstSel : (item.variants ? item.sel : 0);
  player.extTried = !!opts.extTried || !!keepExt;
  if (item.variants) tried[currentVariant(item).key] = 1;
  player.item = item;
  player.list = opts.list || (item.kind === 'live' ? ui.live.list : null);
  player.full = !!opts.full;
  player.paused = false; player.started = false;
  player.dur = 0; player.pos = opts.startMs || 0;
  player.tracks = null; player.audioNow = null; player.seekStreak = 0;
  player.retried = !!keepExt;
  player.forceExt = keepExt;
  player.startMs = opts.startMs || 0;
  player.url = streamUrl(item);
  player.openAt = Date.now(); player.openMs = 0;   // how long this stream takes to show its first picture
  player.usingAv = hasAvPlay();

  document.body.classList.toggle('fullscreen', player.full);
  $('preview').classList.remove('playing');
  if (item.kind === 'live') { ui.liveFailed = ''; markPlayingRow(); updatePreviewBadge(); saveLast(); showPreviewCover(ui.focusedLive); }
  // a live channel in fullscreen reports through #full-status alone; #loading is for films and episodes
  if (player.full) { if (!player.rejoin) showOverlay('brief'); if (item.kind !== 'live') setLoading(true, 'Abrindo…'); else setLoading(false); }
  updateFullStatus();

  clearTimeout(player.openTimer);
  if (item.kind === 'live') {
    player.openTimer = setTimeout(() => {
      if (player.item === item && !player.started) onPlaybackError('não abriu em ' + (OPEN_TIMEOUT / 1000) + ' s', true);
    }, OPEN_TIMEOUT);
  } else player.openTimer = setTimeout(() => { if (player.item === item && !player.started) onPlaybackError('não abriu em ' + (VOD_TIMEOUT / 1000) + ' s', true); }, VOD_TIMEOUT);

  if (player.usingAv) startAvPlay(); else startHtml5();
}

function onPlaybackStarted() {
  if (!player.item) return;
  player.started = true;
  player.startedAt = Date.now();
  if (player.openAt) {
    player.openMs = player.startedAt - player.openAt;
    const stat = ui.openStat || (ui.openStat = { n: 0, sum: 0 });   // two numbers for the whole session
    stat.n++; stat.sum += player.openMs;
  }
  // a reconnection in place is already one line in the history ("Reconectou na mesma qualidade")
  if (player.autoCycle && !player.rejoin) { const back = auditPlayback('voltou', player.item, ''); back.ran = 0; }
  player.rejoin = false;
  player.everStarted = player.item.key;
  if (player.item.kind === 'live') {
    const good = { key: player.item.key, v: currentVariant(player.item).key };
    if (ui.goodLive && ui.goodLive.key !== good.key) ui.prevLive = ui.goodLive;
    ui.goodLive = good;
    const playing = player.item;
    clearTimeout(timers.recent);
    timers.recent = setTimeout(() => { if (player.item === playing && player.started) noteRecent(playing); }, RECENT_AFTER);
  }
  // the count of retries starts over only once it has played for a while: one that keeps falling is given up in the end
  const back = player.item;
  clearTimeout(timers.steady);
  timers.steady = setTimeout(() => { if (player.item === back && player.started) ui.retryCount = 0; }, STEADY);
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
  const item = player.item;
  if (!item || player.failed) return;
  const entry = auditPlayback(player.started ? 'queda' : (timedOut ? 'demora' : 'falha'), item, detail);
  clearTimeout(player.openTimer);

  if (item.kind === 'live' && !timedOut && !currentVariant(item).url && !player.extTried) {
    const other = liveExt() === 'm3u8' ? 'ts' : 'm3u8';
    entry.act = 'Tentou o formato ' + other;
    playItem(item, { full: player.full, list: player.list, retryExt: other, tried: player.tried, firstSel: player.firstSel, auto: player.autoCycle });
    return;
  }

  if (item.variants) {
    const audio = item.variants[item.sel].audio;
    for (let v = 0; v < item.variants.length; v++) {
      if (item.variants[v].audio === audio && !player.tried[item.variants[v].item.key]) {
        const failed = variantLabel(item);
        item.sel = v;
        if (!player.autoCycle) toast(item.name + ' ' + failed + ' não abriu; tentando ' + variantLabel(item) + '…');
        refreshQualityUi(item);
        entry.act = 'Tentou ' + variantLabel(item);
        playItem(item, { full: player.full, list: player.list, tried: player.tried, extTried: true, firstSel: player.firstSel, auto: player.autoCycle });
        return;
      }
    }

    if (item.variants[player.firstSel] && item.variants[player.firstSel].audio === audio) { item.sel = player.firstSel; refreshQualityUi(item); }
  }
  setLoading(false);
  const wasFull = player.full;
  const isLeg = item.variants && item.variants[item.sel].audio === 'leg';
  const insist = item.kind === 'live' && player.everStarted === item.key;
  const quiet = player.autoCycle;
  entry.act = insist ? 'Nova tentativa automática' : (item.kind === 'live' ? 'Parou e avisou na tela' : 'Fechou o vídeo');
  if (!quiet) toast('Não consegui tocar "' + item.name + (isLeg ? ' (legendado)' : '') + '"' + (detail ? ' (' + detail + ')' : '') +
    (isLeg ? '. As versões legendadas deste canal não abriram; a dublada não foi tentada.' : '. Pode estar fora do ar ou em formato que a TV não suporta.'), 5000);
  if (item.kind === 'live') {
    const list = player.list;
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

/*
 * The provider closed a live stream that was playing. Nothing was wrong with
 * that quality, so the same one is opened again at once; the quality only
 * changes if the reconnection itself fails (onPlaybackError then takes over).
 * A stream that keeps ending right after it starts is treated as a failure.
 */
function onLiveEnded() {
  const item = player.item;
  if (!item || player.failed) return;
  const ran = player.started && player.startedAt ? Date.now() - player.startedAt : 0;
  if (ran < QUICK_END) ui.endedFast = (ui.endedFast || 0) + 1; else ui.endedFast = 0;
  const now = Date.now(), falls = ((ui.falls || {}).key === item.key ? ui.falls.at : []).concat(now).filter(t => now - t < FALLS_IN);
  ui.falls = { key: item.key, at: falls };
  if (!player.started || ui.endedFast >= 3 || falls.length > FALLS_MAX) { ui.endedFast = 0; onPlaybackError('transmissão encerrada', true); return; }
  const entry = auditPlayback('queda', item, 'transmissão encerrada');
  entry.act = 'Reconectou na mesma qualidade';
  clearTimeout(player.openTimer);
  playItem(item, { full: player.full, list: player.list, firstSel: player.firstSel, auto: true, rejoin: true, retryExt: player.forceExt || '' });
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
  const delay = ui.retryCount > 3 ? RETRY_SLOW : RETRY_DELAY;
  ui.retryAt = Date.now() + delay;
  ui.retryKey = item.key;
  const stillThere = () => {
    if (ui.tab !== 'live' || ui.search || !$('setup').classList.contains('hidden')) return false;
    if (player.failed) return player.item === item;
    return !player.item && ui.liveFailed === item.key && ui.focusedLive === item;
  };
  const paint = () => { updateFullStatus(); if (ui.focusedLive) showPreviewCover(ui.focusedLive); };
  timers.retryTick = setInterval(() => { if (stillThere()) paint(); else { clearInterval(timers.retryTick); ui.retryKey = ''; } }, 1000);
  paint();
  const go = ui.retryNow = () => {
    clearTimeout(timers.autoRetry);
    if (document.hidden) return;   // another app is on screen: no stream may open; tried again on coming back
    ui.retryNow = null;
    clearInterval(timers.retryTick);
    ui.retryKey = '';
    if (!stillThere()) { player.everStarted = ''; paint(); return; }
    const full = !!player.failed;
    if (item.variants) {
      const audio = item.variants[item.sel].audio;
      for (let v = 0; v < item.variants.length; v++) if (item.variants[v].audio === audio) { item.sel = v; break; }
      refreshQualityUi(item);
    }
    player.everStarted = item.key;
    playItem(item, { full, list: list || ui.live.list, auto: true });
  };
  timers.autoRetry = setTimeout(go, delay);
}
function retryCountdown(item) {
  if (!item || ui.retryKey !== item.key) return '';
  const left = Math.max(1, Math.ceil((ui.retryAt - Date.now()) / 1000));
  return 'Tentando de novo em ' + left + ' s…';
}

// Centre-of-screen status in fullscreen for live channels: spinner while opening, X on failure.
function updateFullStatus() {
  const box = $('full-status');
  const item = player.item;
  const on = player.full && item && item.kind === 'live' && (player.failed || !player.started);
  box.classList.toggle('hidden', !on);
  if (!on) return;
  box.classList.toggle('failed', !!player.failed);
  const label = item.variants ? ' · ' + variantLabel(item) : '';
  const wait = player.failed ? retryCountdown(item) : '';
  $('full-status-text').textContent = player.failed ? (wait ? item.name + ' caiu' : 'Não foi possível abrir ' + item.name) : (player.rejoin ? 'Reconectando ' : 'Abrindo ') + item.name + label + '…';
  $('full-status-hint').textContent = player.failed ? (wait ? wait + '  ·  ' : '') + 'OK tenta agora  ·  ▲▼ outro canal  ·  Voltar sai' : '';
}

function onPlaybackEnded() {
  const item = player.item;
  if (!item) return;
  if (item.kind === 'live') { playItem(item, { full: player.full, list: player.list }); return; }
  const next = item.kind === 'episode' ? nextEpisodeOf(item) : null;
  if (item.kind === 'movie') {
    setWatched(item, true);
    delete resume.movie[item.key]; saveJson(LS_RESUME, resume); stale.movies = true;
  } else {
    setSeen(item.series.key, item.id, true);
    if (!next) { delete resume.series[item.series.key]; saveJson(LS_RESUME, resume); stale.series = true; }
  }
  // the next episode starts by itself, unless the countdown was stopped: then the card waits for an answer
  if (next && !ui.nextOff) creditsKept(item);
  if (next && !ui.nextHeld) { toast('Próximo episódio…'); playEpisode(next.season, next.index, 0); return; }
  if (!next && ui.nextOff) { exitFullscreen(); return; }   // the card was sent away: nothing left to ask
  restOnCard(item, next);
}
// The video is over and its connection closed; the card stays over a black screen until it is answered.
function restOnCard(item, next) {
  player.ended = true;
  stopVideo(true);
  if (!next) { if (item.kind === 'movie') delete resume.movie[item.key]; else delete resume.series[item.series.key]; saveJson(LS_RESUME, resume); }   // stopVideo wrote it again
  player.item = item; player.full = true;
  setLoading(false);
  updateUpNext();
}

/*
 * The card over the last seconds. An episode: the next one, with a countdown, and it starts by itself (any
 * arrow stops the countdown: whoever took the remote decides). The last episode of a series, or a film: watch
 * again, details, similar titles; nothing ever starts alone. Back sends the card away.
 */
function upNextOf(item) {
  if (item.kind === 'movie') return { kind: 'film' };
  if (item.kind !== 'episode' || !ui.detail || !ui.detail.seasons) return null;
  const n = nextEpisodeOf(item);
  return n ? { kind: 'ep', ep: n } : { kind: 'end' };
}
/*
 * When the credits start, learned from the user: whoever asks for the next episode near the end, before the card
 * came, shows where they are. What is kept is how much was LEFT (episodes differ in length, credits hardly do), per
 * season; a season with nothing of its own follows the last one learned in the series. The last answer always wins.
 * It only brings the card earlier: the episode still changes at its real end, or when asked.
 * Record: { t: used (ms), s: { season: seconds left }, l: season learned last, no: episode whose early card was refused }.
 */
let credits = loadJson(LS_CREDITS, {});
if (!credits || typeof credits !== 'object' || Array.isArray(credits)) credits = {};
// The point learned (seconds left), exactly as it was asked; the usual one when there is none.
function creditsLearned(item) {
  const rec = credits[item.series.key], s = rec && rec.s;
  return (s && (s[item.season] || s[rec.l])) || NEXT_LEAD / 1000;
}
function creditsLead(item) {
  const left = creditsLearned(item) * 1000;
  return left > NEXT_LEAD ? Math.max(NEXT_LEAD, Math.min(left + CREDITS_EARLY, CREDITS_MAX, player.dur * CREDITS_PART)) : NEXT_LEAD;
}
function saveCredits(seriesKey, rec) {
  rec.t = Date.now(); credits[seriesKey] = rec;
  const keys = Object.keys(credits);
  if (keys.length > KEEP.seen + 10) keys.sort((a, b) => credits[a].t - credits[b].t).slice(0, keys.length - KEEP.seen).forEach(k => { delete credits[k]; });
  saveJson(LS_CREDITS, credits);
}
// The next episode was asked for by hand (button, remote key, list of episodes). In the last stretch that ends this
// one: it counts as watched and, unless the card had already come at its time, teaches where the credits start.
function askedNext(item) {
  const left = player.dur - player.pos, lead = ui.nextLead || creditsLead(item);
  if (!player.started || player.failed || !(player.dur > 5 * 60 * 1000) || left > Math.min(player.dur * CREDITS_PART, CREDITS_MAX)) return;
  if (left > lead || ui.nextOff) {
    const secs = Math.round(Math.max(NEXT_LEAD, left) / 1000), rec = credits[item.series.key] || { s: {} };
    if (rec.no || secs !== creditsLearned(item)) { rec.s[item.season] = secs; rec.l = item.season; delete rec.no; saveCredits(item.series.key, rec); }
  }
  episodeDone(item);
}
// Left before its end, but over for the user: watched, with no stopping point (stopVideo saves after this).
function episodeDone(item) { player.done = item.id; setSeen(item.series.key, item.id, true); }
// The early card was sent away. In two episodes in a row it is a wrong time: that season goes back to the usual one.
function creditsRefused(item) {
  const rec = credits[item.series.key];
  if (!rec || !(ui.nextLead > NEXT_LEAD) || rec.no === item.id) return;
  if (rec.no) { rec.s[item.season] = NEXT_LEAD / 1000; delete rec.no; } else rec.no = item.id;
  saveCredits(item.series.key, rec);
}
function creditsKept(item) {
  const rec = credits[item.series.key];
  if (rec && rec.no && rec.no !== item.id) { delete rec.no; saveCredits(item.series.key, rec); }
}
function updateUpNext() {
  const it = player.item;
  if (!ui.nextLead && it && player.dur > 0) ui.nextLead = it.kind === 'episode' && nextEpisodeOf(it) ? creditsLead(it) : NEXT_LEAD;
  const lead = ui.nextLead || NEXT_LEAD;
  const due = !!it && it.kind !== 'live' && player.full && ui.overlay !== 'menu' && (player.ended ||
    (player.started && !player.failed && !ui.nextOff && player.dur > 5 * 60 * 1000 && player.pos >= player.dur - lead));
  if (it && !ui.nextPic && !ui.nextOff && player.full && player.started && it.kind !== 'live' && player.dur > 5 * 60 * 1000 && player.pos >= player.dur - lead - PIC_AHEAD) {
    const soon = upNextOf(it);
    if (soon) prepareEndPicture(endPictureOf(it, soon));
  }
  if (!due) { if (ui.next) hideUpNext(); return; }
  if (!ui.next) {
    const offer = upNextOf(it);
    if (!offer) { ui.nextOff = true; return; }
    showEndCard(it, offer);
  }
  if (ui.next.kind !== 'ep') return;
  const secs = ui.nextHeld ? -2 : (player.paused ? -3 : 0) || Math.max(0, Math.ceil((player.dur - player.pos) / 1000));
  if (secs === ui.nextSecs) return;
  ui.nextSecs = secs;
  const other = ui.next.ep.season !== it.season ? 'Próxima temporada' : 'Próximo episódio';
  $('un-k').textContent = other + (secs < 0 ? (secs === -3 ? ' · vídeo pausado' : ' · contagem parada') : ' em ' + (secs < 60 ? '' : Math.floor(secs / 60) + ' min ') + secs % 60 + ' s');
  $('un-bar').classList.toggle('hidden', secs < 0);
  if (secs >= 0) setBar($('un-bar').firstElementChild, 1 - secs * 1000 / lead);
}
// The picture of the card is asked for a little before the card, so it comes with it. Without one (none sent, none
// that opens, or one hidden as a spoiler) the card has no place for it at all (owner's rule, 28 Dec 2026).
const PIC_AHEAD = 20000;
function endPictureOf(item, offer) {
  if (offer.kind !== 'ep') { const logo = webUrl((item.kind === 'episode' ? item.series : item).logo); return logo && thumbUrl(logo); }
  const e = ui.detail.seasons[offer.ep.season][offer.ep.index];
  const src = settings.hideEpImages && !isSeen(item.series.key, e.id) ? '' : webUrl(e.image);
  return src && epImageUrl(src, 'w780');
}
function prepareEndPicture(src) {
  const pic = { src, img: null, ok: false };
  ui.nextPic = pic;
  if (!src) return;
  pic.img = new Image(); pic.img.decoding = 'async';
  pic.img.onload = () => { pic.ok = !logoGone(pic.img); if (pic.ok && ui.nextPic === pic && ui.next) placeEndPicture(); };
  pic.img.src = src;
}
function placeEndPicture() {
  const pic = ui.nextPic, box = $('un-pic');
  if (box.firstElementChild) setHtml(box, '');
  if (pic.ok) { pic.img.className = 'ok'; box.appendChild(pic.img); }
  $('up-next').classList.toggle('nopic', !pic.ok);
}
function showEndCard(item, offer) {
  if (ui.overlay !== 'none') hideOverlay();   // the card says what is ending: the bar would say it twice
  const card = $('up-next'), base = item.kind === 'episode' ? item.series : item, info = (ui.detail && ui.detail.info) || {};
  const btn = (act, label, icon, main) => '<button' + (main ? ' class="primary"' : '') + ' data-focusable data-act="' + act + '">' + (icon ? ic(icon, true) : '') + label + '</button>';
  const tags = versionTags(currentVariant(base).v || base.v);
  ui.next = offer; ui.nextSecs = -1;
  card.classList.toggle('next', offer.kind === 'ep');
  const src = endPictureOf(item, offer);
  if (!ui.nextPic || ui.nextPic.src !== src) prepareEndPicture(src);
  placeEndPicture();
  $('un-now-k').textContent = offer.kind === 'ep' ? 'Terminando' : 'Você assistiu';
  $('un-now-t').textContent = item.kind === 'episode' ? item.series.name + ' · T' + item.season + ' E' + item.num + (item.epTitle ? ' · ' + item.epTitle : '') : item.name;
  if (offer.kind === 'ep') {
    const e = ui.detail.seasons[offer.ep.season][offer.ep.index], secret = settings.hideEpImages && !isSeen(base.key, e.id);
    const label = 'T' + offer.ep.season + ' E' + (e.num || offer.ep.index + 1);
    $('un-title').textContent = label + (e.title && e.title !== label ? ' · ' + e.title : '');
    $('un-meta').textContent = [base.name, fmtDuration(e.duration)].concat(tags).filter(Boolean).join(' · ');
    $('un-plot').textContent = secret ? (e.plot ? 'Sinopse oculta até assistir' : '') : e.plot;
    setHtml($('un-act'), btn('episodes', 'Episódios') + btn('play', 'Assistir agora', 'play', true));
    offer.list = [];
  } else {
    const film = offer.kind === 'film', rating = ratingOf({ rating: info.rating || base.rating });
    const fresh = similarTo(base, 14).filter(x => !(film ? watched[x.key] : seen[x.key])), drawn = fresh.filter(x => webUrl(x.logo));
    offer.list = (drawn.length >= 3 ? drawn : fresh).slice(0, 3);   // three small pictures side by side: titles that have one
    $('un-k').textContent = film ? 'Fim do filme' : 'Fim da série'; $('un-bar').classList.add('hidden');
    $('un-title').textContent = base.name;
    $('un-meta').textContent = [showYear(base, info), rating ? '★ ' + rating.toFixed(1).replace('.', ',') : '', film ? fmtDuration(info.duration) : showCount(ui.detail)].concat(tags).filter(Boolean).join(' · ');
    $('un-plot').textContent = film ? '' : 'Você chegou ao último episódio que a lista tem.';
    setHtml($('un-act'), btn('again', film ? 'Assistir de novo' : 'Rever do começo', 'restart', true) + btn('details', 'Detalhes') + btn('close', 'Fechar'));
  }
  setHtml($('un-sim'), offer.list.map((x, i) => simCard(x).replace('data-key=', 'data-i="' + i + '" data-key=')).join(''));
  $('un-more').classList.toggle('hidden', !offer.list.length);
  $('un-sim').__last = $('un-act').__last = null;
  showPictures($('un-sim'));
  card.classList.remove('hidden');
  $('un-act').querySelector('.primary').focus();
}
function hideUpNext() {
  if ($('up-next').contains(document.activeElement)) document.activeElement.blur();
  ui.next = null; $('up-next').classList.add('hidden');
  setHtml($('un-pic'), ''); setHtml($('un-sim'), '');
}
// Back, or "Fechar": during the credits only the card goes; after the end there is nothing under it.
function dismissUpNext() {
  if (player.ended) { exitFullscreen(); return; }
  if (ui.next && ui.next.kind === 'ep') creditsRefused(player.item);
  ui.nextOff = true; hideUpNext();
}
function endCardAction(act) {
  const offer = ui.next, item = player.item;
  if (!offer || !item) return;
  if (act === 'play') {
    hideUpNext(); creditsKept(item); episodeDone(item);
    playEpisode(offer.ep.season, offer.ep.index, 0);
  } else if (act === 'episodes') {
    ui.nextHeld = true;
    showOverlay('menu'); updateUpNext(); openEpisodesPanel(offer.ep.season); showOverlayKeepAlive();
  } else if (act === 'again') {
    hideUpNext();
    if (item.kind === 'movie') { setWatched(item, true); playItem(item, { full: true, startMs: 0 }); }
    else { setSeen(item.series.key, item.id, true); playEpisode(ui.detail.seasonKeys[0], 0, 0); }
  } else if (act === 'details') leaveEndCard(null);
  else if (player.ended) { leaveEndCard(null); if (ui.detail) closeDetail(); }
  else dismissUpNext();
}
// To the page of the title just watched, or on to a similar one.
function leaveEndCard(to) {
  const item = player.item;
  if (item.kind === 'movie') setWatched(item, true); else setSeen(item.series.key, item.id, true);
  hideUpNext(); exitFullscreen();
  if (to) openDetailFrom(to);
}
function onTime(ms) {
  player.pos = ms;
  updateUpNext();
  if (ui.overlay !== 'none') updateProgress();
  const item = player.item;
  if (!item || item.kind === 'live' || !player.started) return;
  if (Date.now() - player.lastSave > 5000) saveResume();
}
const EP_PARTS = 30;   // unfinished episodes remembered per series (about 25 bytes each)
// Where an unfinished episode stopped: { pos, dur } in ms, or null. Falls back to the series' last point.
function epPart(seriesKey, epId) {
  const r = resume.series[seriesKey];
  if (!r) return null;
  const part = r.p && r.p[epId];
  if (part) return { pos: part[0] * 1000, dur: part[1] * 1000 };
  return String(r.ep) === String(epId) && r.pos > 15000 && r.dur ? { pos: r.pos, dur: r.dur } : null;
}
function saveResume() {
  const item = player.item;
  if (!item || item.kind === 'live' || !player.dur) return;
  player.lastSave = Date.now();
  const nearEnd = player.pos > player.dur * 0.95 || (!!player.done && player.done === item.id);
  if (item.kind === 'movie') {
    if (player.pos > player.dur * 0.9) setWatched(item, true);
    if (nearEnd || player.pos < 15000) delete resume.movie[item.key];
    else resume.movie[item.key] = { pos: player.pos, dur: player.dur, t: Date.now() };
  } else {
    // the series keeps where it was last watched, and where each unfinished episode stopped (`p`), so two
    // people at different points of the same series both come back to their own episode
    const parts = (resume.series[item.series.key] || {}).p || {};
    if (nearEnd || player.pos < 15000) delete parts[item.id];
    else parts[item.id] = [Math.round(player.pos / 1000), Math.round(player.dur / 1000)];
    const ids = Object.keys(parts);
    if (ids.length > EP_PARTS) delete parts[ids.filter(id => id !== String(item.id))[0]];   // never the one playing (numeric keys come in number order, not by age)
    resume.series[item.series.key] = {
      ep: item.id, season: item.season, num: item.num,
      pos: nearEnd ? 0 : player.pos, dur: player.dur, t: Date.now(), p: parts
    };
    if (player.pos > player.dur * 0.9) setSeen(item.series.key, item.id, true);
  }
  capResume();
  saveJson(LS_RESUME, resume);
  stale[item.kind === 'movie' ? 'movies' : 'series'] = true;   // "Continuar assistindo": rebuilt when the video and the title page close
}

let seen = loadJson(LS_SEEN, {});
if (!seen || typeof seen !== 'object') seen = {};
function isSeen(seriesKey, epId) { return !!(seen[seriesKey] && seen[seriesKey].e[epId]); }
// Watched episodes, per series. An episode counts as watched when it ends or passes 90%.
// `epIds` is one id or a list of them: the file is written once, however many change.
function setSeen(seriesKey, epIds, on) {
  const rec = seen[seriesKey] || { t: 0, e: {} }, parts = (resume.series[seriesKey] || {}).p;
  const changed = [].concat(epIds).filter(id => on !== !!rec.e[id]);
  if (!changed.length) { if (on) laterSeries(seriesKey, epIds); return; }
  changed.forEach(id => {
    if (on) rec.e[id] = 1; else delete rec.e[id];
    if (on && parts) delete parts[id];   // watched: no stopping point left
  });
  rec.t = Date.now();
  if (isEmpty(rec.e)) delete seen[seriesKey]; else seen[seriesKey] = rec;   // the last mark taken back: as if never marked
  const keys = Object.keys(seen);
  if (keys.length > KEEP.seen + 10) keys.sort((a, b) => seen[a].t - seen[b].t).slice(0, keys.length - KEEP.seen).forEach(k => { delete seen[k]; });
  saveJson(LS_SEEN, seen);
  stale.series = true;
  if (on) laterSeries(seriesKey);
}
// With no episode left to watch (specials do not count) a series leaves "Assistir depois". One that was already whole
// when it was put there is there to be watched again: it leaves with its last episode (`again`: watched once more).
function laterSeries(seriesKey, again) {
  const d = ui.detail;
  if (!d || d.item.key !== seriesKey || !isLater(d.item) || !d.seasons) return;
  const keys = d.seasonKeys.filter(k => k !== '0'), eps = d.seasons[keys[keys.length - 1]] || [], last = eps[eps.length - 1];
  if (again && !(last && [].concat(again).includes(last.id))) return;
  if (keys.every(k => seasonDone(seriesKey, d.seasons[k]))) setLater(d.item, false);
}

function capResume() {
  ['movie', 'series'].forEach(kind => {
    const map = resume[kind], keys = Object.keys(map);
    if (keys.length <= KEEP.resume + 20) return;
    keys.sort((a, b) => (map[b].t || 0) - (map[a].t || 0)).slice(KEEP.resume).forEach(k => { delete map[k]; });
  });
}

// SET_MODE_4K must be set before prepare or the TV will not treat the stream as UHD.
function startAvPlay() {
  const a = av();
  const item = player.item;
  const token = player.token;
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

        if (item.kind !== 'live' && player.started) {
          clearTimeout(player.stallTimer);
          player.stallTimer = setTimeout(() => { if (player.token === token && !player.paused) onPlaybackError('sinal parou', true); }, VOD_TIMEOUT);
        }
        if (item.kind === 'live' && player.started) {
          clearTimeout(player.stallTimer);
          player.stallTimer = setTimeout(() => { if (player.token === token) onPlaybackError('sinal parou', true); }, STALL_TIMEOUT);
        }
      },
      onbufferingcomplete: function () { if (player.token === token) { clearTimeout(player.stallTimer); setLoading(false); } },
      oncurrentplaytime: function (ms) { if (player.token === token) onTime(ms); },
      onstreamcompleted: function () {
        if (player.token !== token) return;
        if (item.kind === 'live') onLiveEnded(); else onPlaybackEnded();
      },
      onsubtitlechange: function (duration, text) { if (player.token === token) showSubtitle(text, +duration); },
      onerror: function (type) { if (player.token === token) onPlaybackError(String(type || '').replace('PLAYER_ERROR_', '')); }
    });
    a.prepareAsync(() => {
      if (player.token !== token) return;
      try { player.dur = a.getDuration() || 0; } catch (e) { player.dur = 0; }
      try {
        if (player.startMs > 0 && item.kind !== 'live') {
          a.seekTo(player.startMs, () => { safePlay(token); }, () => { safePlay(token); });
        } else safePlay(token);
      } catch (e) { safePlay(token); }
    }, err => {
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
  const video = $('htmlplayer');
  const item = player.item;
  $('htmlplayer').classList.add('on');
  $('avplayer').classList.remove('on');
  applyRect(player.full ? fullRect() : previewRect());
  applyAspect();
  let started = false;
  function begin() {
    if (started || player.item !== item) return;
    started = true;
    if (player.startMs > 0 && item.kind !== 'live') { try { video.currentTime = player.startMs / 1000; } catch (e) {} }
    const p = video.play();
    if (p && p.catch) p.catch(() => {});
    onPlaybackStarted();
  }
  video.ontimeupdate = () => {
    if (player.item !== item) return;
    if (isFinite(video.duration)) player.dur = video.duration * 1000;
    onTime(video.currentTime * 1000);
  };
  video.onended = () => { if (player.item === item) onPlaybackEnded(); };
  video.onerror = () => { if (player.item === item && video.getAttribute('src')) onPlaybackError('no PC'); };
  const direct = () => { video.oncanplay = begin; video.src = player.url; };
  if (!/\.m3u8($|\?)/i.test(player.url)) { direct(); return; }
  const token = player.token;
  loadHls().then(Hls => {
    if (player.token !== token || player.item !== item) return;
    if (!Hls || !Hls.isSupported()) { direct(); return; }
    player.hls = new Hls();
    player.hls.loadSource(player.url);
    player.hls.attachMedia(video);
    player.hls.on(Hls.Events.MANIFEST_PARSED, begin);
    player.hls.on(Hls.Events.ERROR, (_, info) => {
      if (info && info.fatal && player.item === item) onPlaybackError('no PC');
    });
  });
}
/*
 * hls.js is only needed by the desktop fallback (the TV plays through AVPlay),
 * so it is fetched on first use instead of at start-up: a pinned version,
 * verified with Subresource Integrity. Resolves null when it cannot be loaded.
 */
const HLS_SRC = 'https://cdn.jsdelivr.net/npm/hls.js@1.7.5/dist/hls.light.min.js';
const HLS_SRI = 'sha384-/BeMujhYypqhHfF/9NoUd/mu4azOqthJxhAorPzxz/v+J/NBslwnsuXAKDjKNGMv';
let hlsLoading = null;
function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (!hlsLoading) {
    hlsLoading = new Promise(resolve => {
      const s = document.createElement('script');
      s.src = HLS_SRC; s.integrity = HLS_SRI; s.crossOrigin = 'anonymous';
      s.onload = () => { resolve(window.Hls || null); };
      s.onerror = () => { hlsLoading = null; resolve(null); };
      document.head.appendChild(s);
    });
  }
  return hlsLoading;
}

// keepUi = true when another stream is about to open (failover, zap); the UI state is kept.
function stopVideo(keepUi) {
  if (player.item && player.item.kind !== 'live' && player.started) saveResume();
  clearTimeout(player.seekTimer); player.seekPending = null;
  hideSubtitle();
  if (ui.next && !player.ended) hideUpNext();   // after the end of the video its card stays
  clearTimeout(player.openTimer); clearTimeout(player.stallTimer); player.failed = false;
  player.token = (player.token || 0) + 1;
  if (!keepUi) { ui.nextPic = null; clearTimeout(timers.zap); clearTimeout(timers.autoRetry); clearInterval(timers.retryTick); ui.retryKey = ''; player.everStarted = ''; }
  if (hasAvPlay()) {
    try { const st = av().getState(); if (st !== 'NONE' && st !== 'IDLE') av().stop(); } catch (e) {}
    try { av().close(); } catch (e2) {}
  }
  if (player.hls) { try { player.hls.destroy(); } catch (e3) {} player.hls = null; }
  const video = $('htmlplayer');
  video.oncanplay = video.ontimeupdate = video.onended = video.onerror = null;
  try { video.pause(); } catch (e4) {}
  if (video.getAttribute('src')) { video.removeAttribute('src'); try { video.load(); } catch (e5) {} }
  $('avplayer').classList.remove('on');
  video.classList.remove('on');
  $('preview').classList.remove('playing');
  const had = player.item;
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
  updateOverlay(); updateUpNext();
}

// Seek bar: accelerating steps, applied when the user stops pressing or confirms with OK; Back cancels.
function scrub(direction, fixedStepMs) {
  const item = player.item;
  if (!item || item.kind === 'live' || !player.started) return;
  const now = Date.now();
  if (direction === player.seekDir && now - player.seekAt < 900) player.seekStreak++;
  else player.seekStreak = 1;
  player.seekDir = direction; player.seekAt = now;
  const n = player.seekStreak;
  const step = fixedStepMs || (n <= 4 ? 10000 : (n <= 10 ? 30000 : (n <= 20 ? 60000 : 300000)));
  const base = player.seekPending === null ? player.pos : player.seekPending;
  let target = Math.max(0, base + direction * step);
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
  const item = player.item, to = player.seekPending;
  player.seekPending = null; player.seekStreak = 0;
  if (to === null || !item) { updateProgress(); return; }
  try {
    if (player.usingAv) av().seekTo(Math.floor(to), () => {}, () => {});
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
  const item = player.item;
  const list = player.list;
  if (!item || item.kind !== 'live' || !list || !list.length) return;
  let i = list.indexOf(item);
  if (i === -1) i = 0;
  const next = list[(i + direction + list.length) % list.length];
  stopVideo(true);
  clearTimeout(timers.autoRetry); clearInterval(timers.retryTick); ui.retryKey = ''; player.everStarted = '';
  player.item = next; player.list = list; player.full = true; player.started = false; player.failed = false;
  ui.focusedLive = next; ui.liveFailed = '';
  document.body.classList.add('fullscreen');
  showOverlay('brief');
  updateFullStatus();
  clearTimeout(timers.zap);
  timers.zap = setTimeout(() => {
    if (player.item !== next || player.started) return;
    playItem(next, { full: player.full, list });
  }, ZAP_DELAY);
}

function showSubtitle(text, duration) {
  const el = $('subtitle');
  text = String(text || '').replace(/<br\s*\/?>/gi, '\n');
  // removing a tag can join the pieces around it into a new one ("<scr<b>ipt>"): repeat until nothing changes,
  // then drop any angle bracket left, so no markup can survive whatever the provider sent
  for (let before = ''; before !== text;) { before = text; text = text.replace(/<[^>]*>/g, ''); }
  text = text.replace(/[<>]/g, '').trim();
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

// A list drawn while the video covers the whole screen (a reminder answered there goes to another channel and its
// category) cannot be measured: its rows and its arrows would keep a wrong place. It is drawn again on the way out,
// before anything of it is seen.
function drawnUnseen() { if (document.body.classList.contains('fullscreen')) ui.unseen = true; }
function drawUnseen() {
  if (!ui.unseen || ui.guide) return;
  ui.unseen = false;
  if (ui.tab === 'live') { layoutLive(); renderCats('live'); renderLiveList(false); }
  else if (ui.tab !== 'settings') { renderCats('vod'); renderVod(false); }
}
function leaveFullscreenUi() {
  player.full = false;
  $('full-status').classList.add('hidden');
  hideOverlay();
  setLoading(false);
  document.body.classList.remove('fullscreen');
  drawUnseen();
  if (ui.detail) {
    if (isSeries()) { showAfterPlayer(); return; }
    updateDetailButtons();
    if (ui.detail.tab === 'rel') showTab('info');
    $('sh-play').focus({ preventScroll: true });
    return;
  }
  if (ui.tab === 'live') {
    refreshLists();   // a favourite marked during the video: the favourites list shows it
    if (ui.guide) {   // back on the channel that was playing
      const at = ui.guide.list.indexOf(player.item);
      if (at !== -1) ui.guide.row = at;
      ui.guide.t = Date.now(); ui.guide.from = 0;
      drawGuide();
      if (!guideFocus()) focusZone('tabs');
      return;
    }
    const item = player.item || ui.focusedLive;
    const row = item && ensureLiveRendered(item);
    if (row) row.focus();
    else if (!focusZone('live-chans')) focusZone('live-cats');
  } else if (!document.activeElement || document.activeElement === document.body) focusDefault();
}

function exitFullscreen() {
  const item = player.item;
  player.ended = false;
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
  stopVideo();
  leaveFullscreenUi();
}

// Audio and subtitles become buttons only when there is a choice; otherwise they are shown as plain info.
function menuButtons() {
  const item = player.item;
  if (!item) return [];
  const list = [], live = item.kind === 'live';
  const audio = trackList('AUDIO'), subs = trackList('TEXT');
  // order: what is used most comes first - next episode, then the audio choice, then the panels
  if (item.kind === 'episode' && nextEpisodeOf(item)) list.push({ id: 'next', icon: 'next', label: 'Próximo episódio', next: true });
  if (audio.length > 1) list.push({ id: 'audio', label: 'Áudio (' + audio.length + ')' });
  if (item.kind === 'episode' && ui.detail && ui.detail.seasons && (ui.detail.seasons[item.season] || []).length > 1) list.push({ id: 'episodes', label: 'Episódios' });
  // every button is as wide as its own text
  if (live && item.variants) list.push({ id: 'quality', label: 'Qualidade: ' + variantLabel(item) });
  if (live) list.push({ id: 'guide', label: 'Programação' });
  else list.push({ id: 'about', label: 'Sobre' });
  if (!live && subs.length) list.push({ id: 'subs', label: 'Legendas (' + subs.length + ')' });
  // films and series only: after the buttons, plain text apart from them - the year and the audio playing
  // (channels describe their audio too poorly to be worth showing)
  const facts = live ? '' : vodFacts(item);
  if (facts) list.push({ info: facts });
  // anchored to the right edge, icons only: picture format (a notice names the new one), the favourite star, the signal
  list.push({ id: 'aspect', icon: 'aspect', only: true, side: true, label: 'Formato da imagem: ' + ASPECTS[settings.aspect].label });
  // the star is for the channel or the film; during an episode, for its series
  const starred = item.kind === 'episode' ? item.series : item;
  if (starred) list.push({ id: 'fav', star: isFav(starred), side: true, label: isFav(starred) ? 'Remover dos favoritos' : 'Favoritar' });
  // last of all: the signal panel, as an antenna
  if (player.usingAv && player.started) list.push({ id: 'signal', icon: 'signal', only: true, side: true, label: 'Sinal' });
  return list;
}
// "Áudio: Japonês": the track that is playing (the one chosen in the audio panel, else the first).
function audioFact(audio, unknown) {
  if (!audio.length) return '';
  let now = audio[0];
  for (let i = 0; i < audio.length; i++) if (audio[i].index === player.audioNow) now = audio[i];
  const lang = now.lang || (audio.length === 1 ? unknown : 'faixa ' + (audio.indexOf(now) + 1));
  return lang ? 'Áudio: ' + lang : '';
}
function isSubtitledVersion(item) {
  const base = item.kind === 'episode' ? item.series : item;
  const cur = currentVariant(base);
  return !!(cur && cur.v && cur.v.audio === 'leg');
}

function showOverlay(mode) {
  if (mode !== 'menu' && ui.next) return;   // the card over the last seconds is already there
  ui.overlay = mode;
  const root = $('player-ui');
  root.classList.remove('hidden');
  $('player-menu').classList.toggle('hidden', mode !== 'menu');
  if (mode !== 'menu') closePanel();
  updateOverlay();
  if (mode === 'menu') {
    const focused = document.activeElement;
    if (!focused || !root.contains(focused)) {
      const vodItem = player.item && player.item.kind !== 'live';
      const first = vodItem ? $('pbar') : $('player-menu').querySelector('button');
      if (first) first.focus();
    }
  }
  clearTimeout(timers.overlay);
  timers.overlay = setTimeout(() => {
    if ((player.paused || player.seekPending !== null) && ui.overlay === 'menu') return;
    hideOverlay();
  }, mode === 'menu' ? 9000 : 4200);
}
function hideOverlay() {
  ui.overlay = 'none';
  if (player.ended) setTimeout(updateUpNext, 0);   // no video running to bring the card back
  clearTimeout(timers.overlay);
  closePanel();
  $('player-ui').classList.add('hidden');
  if (document.activeElement && $('player-ui').contains(document.activeElement)) document.activeElement.blur();
}

function updateOverlay() {
  const item = player.item;
  if (!item || ui.overlay === 'none') return;
  const live = item.kind === 'live';
  const fav = isFav(item.kind === 'episode' ? item.series : item);

  const logo = $('player-logo');
  if (item.logo && live) {
    // shown only once it has loaded and is a real picture (imgur answers a deleted logo with a "removed" picture)
    const show = () => { logo.style.display = logo.getAttribute('src') === item.logo && logo.naturalWidth > 0 && !logoGone(logo) ? '' : 'none'; };
    logo.onerror = () => { logo.style.display = 'none'; };
    logo.onload = show;
    if (logo.getAttribute('src') !== item.logo) { logo.style.display = 'none'; logo.src = item.logo; } else show();
  } else logo.style.display = 'none';
  // top-left always says what is playing (channel, film or series); the clock stays top-right
  // top-left: the channel, or what kind of title this is; the title itself is the big line at the bottom
  $('player-chan-name').textContent = live ? item.name + (item.variants ? '  ·  ' + variantLabel(item) : '') : '';
  $('player-fav').classList.toggle('hidden', !fav);
  $('player-chan').classList.toggle('hidden', !live);   // the top-left chip is the channel; a film or series has its title at the bottom
  $('player-chan').classList.toggle('plain', !live);
  $('player-ep').textContent = item.kind === 'episode' ? episodeLabel(item) : '';
  setTimeout(() => { fitMarquee('player-name'); }, 0);
  $('player-clock').textContent = formatClock(new Date());
  $('player-kicker').classList.toggle('hidden', !live);
  $('ppause').classList.toggle('hidden', !!live);
  if (!live) $('player-next').classList.add('hidden');
  if (live) {

    if (ui.overlayFor !== item.key) {
      ui.overlayFor = item.key;
      $('player-name').textContent = item.name;
      $('player-sub').textContent = catPlain(item.cat);
      $('player-when').textContent = '';
      $('player-next').classList.add('hidden');
      $('player-progress').classList.add('hidden');
    }
    $('player-pos').textContent = ''; $('player-dur').textContent = '';
    getEpg(item, guide => {
      if (player.item !== item || ui.overlay === 'none') return;
      const upcoming = guide && guide.upcoming ? guide.upcoming.slice(0, 2) : [];
      if (guide && guide.now) {
        const now = guide.now;
        const left = Math.max(0, Math.round((now.stop - Date.now()) / 60000));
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
      setHtml($('player-next-list'), upcoming.map(p => '<li><span class="t">' + formatClock(p.start) + '</span><span class="n">' + escapeHtml(p.title) + '</span></li>').join(''));
    });
  } else {
    ui.overlayFor = '';
    // the same two lines for a film and an episode: what it is, then where in it and when it ends
    $('player-name').textContent = item.kind === 'episode' ? item.series.name : item.name;
    ui.vodSub = null;
    $('player-progress').classList.remove('hidden');
    updateProgress();
  }

  if (ui.overlay === 'menu') {
    const menu = $('player-menu');
    const focusedId = document.activeElement && document.activeElement.parentNode === menu
      ? document.activeElement.getAttribute('data-action') : null;
    const buttons = menuButtons();
    setHtml(menu, buttons.map(b => {
      if (b.info) return '<span class="pinfo">' + escapeHtml(b.info) + '</span>';
      if (b.star !== undefined) {   // the star alone says it: filled when the title is a favourite
        return '<button data-focusable data-action="fav" class="side star' + (b.star ? ' on' : '') + '" aria-label="' + escapeHtml(b.label) + '">' + (b.star ? '★' : '☆') + '</button>';
      }
      if (b.only) return '<button data-focusable data-action="' + b.id + '" class="side iconbtn" aria-label="' + escapeHtml(b.label) + '">' + ic(b.icon) + '</button>';
      return '<button data-focusable data-action="' + b.id + '"' + (b.next ? ' class="nextep"' : '') + '>' + (b.icon ? ic(b.icon, true) : '') +
        escapeHtml(b.label) + '</button>';
    }).join(''));
    // a long row (episode menu at the enlarged size) gets tighter buttons instead of running off the screen;
    // measured only when the set of buttons changes, so the usual redraw costs no layout read
    const sig = buttons.map(b => b.id || 'info').join('|') + '@' + settings.uiScale;   // never the changing text: the row must not rescale on pause
    if (sig !== ui.menuSig) {
      ui.menuSig = sig;
      menu.classList.remove('tight');
      if (menu.scrollWidth > menu.clientWidth + 1) menu.classList.add('tight');
    }
    const vod = item.kind !== 'live';
    menu.setAttribute('data-up', vod ? 'pbar' : 'panel');
    $('pbar').classList.toggle('static', !vod);
    if (vod) menu.setAttribute('data-left', 'ppause'); else menu.removeAttribute('data-left');
    menu.__last = null;
    if (focusedId) {
      const again = menu.querySelector('[data-action="' + focusedId + '"]') || menu.querySelector('button');
      if (again) again.focus();
    }
  }
}
function episodeLabel(item) {
  const tag = 'T' + item.season + ' E' + item.num;
  return item.epTitle && item.epTitle !== tag ? tag + '  ·  ' + item.epTitle : tag;
}
// Second line of the fullscreen bar for a film or an episode. The clock time it ends at only changes once a minute.
function vodSubline(item) {
  if (player.paused) return 'Pausado';
  return player.dur > 0 && player.started ? 'termina às ' + formatClock(new Date(Date.now() + Math.max(0, player.dur - player.pos))) : '';
}
// Text shown in the fullscreen row of a film or an episode, after the buttons: year and audio language.
function vodFacts(item) {
  const base = item.kind === 'episode' ? item.series : item, bits = [];
  // the list does not always carry the year; the title's details (already in memory after its page) do
  const known = base && data.infoCache[currentVariant(base).key], info = (known && known.info) || {};
  const year = base && +base.year > 1800 ? String(base.year) : String(info.releasedate || info.releaseDate || info.release_date || '').slice(0, 4);
  if (+year > 1800) bits.push(year);
  const audio = audioFact(trackList('AUDIO'), '');
  if (audio) bits.push(audio);
  if (!trackList('TEXT').length && isSubtitledVersion(item)) bits.push('Legenda embutida');
  return bits.join('  ·  ');
}
function updateProgress() {
  const item = player.item;
  if (!item || item.kind === 'live') return;
  if (player.paused !== ui.pauseShown) {   // play/pause button left of the time: redrawn only when the state changes
    ui.pauseShown = player.paused;
    setHtml($('ppause'), ic(player.paused ? 'play' : 'pause'));
    $('ppause').setAttribute('aria-label', player.paused ? 'Continuar' : 'Pausar');
  }
  const sub = vodSubline(item);
  if (sub !== ui.vodSub) { ui.vodSub = sub; $('player-sub').textContent = sub; }
  const pending = player.seekPending !== null;
  const pos = pending ? player.seekPending : player.pos;
  const pct = player.dur ? Math.min(100, (pos / player.dur) * 100) : 0;
  $('player-pos').textContent = formatDuration(pos);
  $('player-dur').textContent = player.dur ? formatDuration(player.dur) : '';
  $('player-bar').style.width = pct + '%';
  $('pbar-knob').style.left = pct + '%';
  const tip = $('pbar-tip');
  if (pending) {
    const delta = pos - player.pos;
    tip.textContent = formatDuration(pos) + '  ' + (delta < 0 ? '−' : '+') + formatDuration(Math.abs(delta));
    tip.style.left = Math.max(6, Math.min(94, pct)) + '%';
    tip.classList.remove('hidden');
  } else tip.classList.add('hidden');
}

function closePanel() {
  ui.panel = '';
  $('player-panel').classList.add('hidden');
}
function openPanel(id, title, html, head) {
  ui.panel = id;
  $('panel-title').textContent = title;
  setHtml($('panel-head'), head || '');   // fixed lines above the list: what is playing
  const body = $('panel-body'); body.style.flex = ''; body.style.height = ''; body.__rows = 0; body.__first = 0;   // only the episode list fixes its rows
  clearRowMarks(body, ['pep-up', 'pep-down']);
  if (head && head.indexOf('data-focusable') > 0) $('panel-body').setAttribute('data-up', 'phead'); else $('panel-body').removeAttribute('data-up');
  setHtml($('panel-body'), html);
  $('panel-body').__last = null;
  // long lists fill the panel; short ones (signal, about, audio, quality) take the height of what they hold
  $('player-panel').classList.toggle('fit', id !== 'guide' && id !== 'chans' && id !== 'episodes' && id !== 'seasons');
  $('player-panel').classList.toggle('about', id === 'about');
  $('player-panel').classList.toggle('signal', id === 'signal');
  $('player-panel').classList.toggle('quality', id === 'quality');
  $('player-panel').classList.toggle('episodes', id === 'episodes' || id === 'seasons');
  $('player-panel').classList.toggle('rows', id === 'chans' || id === 'guide');
  $('player-panel').classList.remove('hidden');
  if (id === 'episodes' || id === 'seasons') return;   // they choose their own row
  const first = $('panel-body').querySelector('[data-focusable]');
  if (first) first.focus();
}

const LANG_NAMES = { por: 'Português', pt: 'Português', pob: 'Português', eng: 'Inglês', en: 'Inglês', spa: 'Espanhol', es: 'Espanhol', jpn: 'Japonês', ja: 'Japonês', fra: 'Francês', fre: 'Francês', ita: 'Italiano', ger: 'Alemão', deu: 'Alemão', kor: 'Coreano' };

// What the TV is actually receiving (resolution, codecs, bitrate) and what the set supports.
// Episode list over the video: the same rows as the page of the series, in their small form. Shows one season;
// with more than one, the button in the heading opens the list of seasons in the same panel. Nothing is opened
// until an episode is chosen.
function openEpisodesPanel(season) {
  const item = player.item, d = ui.detail;
  if (!item || item.kind !== 'episode' || !d || !d.seasons) return;
  if (!d.seasons[season]) season = item.season;
  ui.panelSeason = String(season);
  const eps = d.seasons[season] || [], many = d.seasonKeys.length > 1;
  const label = escapeHtml(seasonName(season)) + ' · ' + plural(eps.length, 'episódio', 'episódios');
  openPanel('episodes', 'Episódios', eps.map((e, index) => {
    const p = epParts(d, e, index, season, true);
    if (p.here) p.end = '<span class="left">tocando</span>';
    p.cls += ' mini' + (p.here ? ' active' : '');
    return epRowHtml(p, 'data-pep="' + index + '"');
  }).join(''), panelHead(item, ' ').replace('<p class="pn-sub"> </p>', many ? '<button class="season pick" data-focusable data-pick="1">' + label + '<i></i></button>' : '<p class="pn-sub">' + label + '</p>'));
  const box = $('panel-body');
  fitRows(box, PEP_PITCH[settings.uiScale] || PEP_PITCH[0], ['pep-up', 'pep-down'], false, true);
  focusEl(box.querySelector('.active') || box.children[Math.max(0, eps.findIndex(e => !isSeen(d.item.key, e.id)))]);
  epPicturesSoon(box, panelInView);
}
function panelInView(img) {
  const box = $('panel-body'), i = Array.prototype.indexOf.call(box.children, img.closest('.ep')), first = box.__first || 0;
  return i >= first - 1 && i <= first + (box.__rows || 1);
}
function openSeasonsPanel() {
  openPanel('seasons', 'Temporadas', seasonCards(ui.detail, ui.panelSeason, 'data-pseason'), panelHead(player.item, showCount(ui.detail)));
  const box = $('panel-body');
  fitRows(box, PSEASON_PITCH, ['pep-up', 'pep-down'], false, true);
  focusEl(box.querySelector('.active') || box.firstElementChild);
}
// Heading of a fullscreen panel: the title of what is playing and, for an episode, a second line under it
// (the episode itself, or the season when the panel lists episodes).
function panelHead(item, second) {
  const episode = item.kind === 'episode';
  const sub = second || (episode ? episodeLabel(item) : '');
  return '<p class="ab-title">' + escapeHtml(episode ? item.series.name : item.name) + '</p>' + (sub ? '<p class="pn-sub">' + escapeHtml(sub) + '</p>' : '');
}
function signalHtml() {
  const rows = [];
  const add = (label, value) => { if (value) rows.push('<div class="panel-item"><span class="t">' + escapeHtml(label) + '</span><span>' + escapeHtml(value) + '</span></div>'); };
  const pick = (o, names) => { for (let i = 0; i < names.length; i++) if (o[names[i]] != null && o[names[i]] !== '') return String(o[names[i]]); return ''; };
  const kbps = v => { v = +v; return v > 0 ? (v >= 1000000 ? (v / 1000000).toFixed(1).replace('.', ',') + ' Mbps' : fmt(v / 1000) + ' kbps') : ''; };
  try {
    av().getCurrentStreamInfo().forEach(t => {
      let x = {};
      try { x = JSON.parse(t.extra_info); } catch (e) {}
      if (t.type === 'VIDEO') {
        const w = +pick(x, ['Width', 'width']), h = +pick(x, ['Height', 'height']);
        add('Vídeo', [w && h ? w + ' × ' + h + (h >= 2000 ? ' (4K)' : (h >= 1000 ? ' (Full HD)' : (h >= 700 ? ' (HD)' : ' (SD)'))) : '', pick(x, ['fourCC', 'codec'])].filter(Boolean).join('  ·  '));
        add('Taxa de vídeo', kbps(pick(x, ['Bit_rate', 'bit_rate', 'bitrate'])));
      } else if (t.type === 'AUDIO') {
        const ch = +pick(x, ['channels', 'Channels']);
        add('Áudio', [pick(x, ['fourCC', 'codec']), ch ? (ch === 1 ? 'mono' : (ch === 2 ? 'estéreo' : (ch === 6 ? '5.1' : (ch === 8 ? '7.1' : ch + ' canais')))) : '',
          pick(x, ['sample_rate']) ? fmt(+pick(x, ['sample_rate'])) + ' Hz' : ''].filter(Boolean).join('  ·  '));
        add('Taxa de áudio', kbps(pick(x, ['bit_rate', 'Bit_rate', 'bitrate'])));
      }
    });
  } catch (e) {}
  if (!rows.length) rows.push('<p class="panel-text">A TV não informou os dados deste sinal.</p>');
  const secs = ms => (ms / 1000).toFixed(1).replace('.', ',') + ' s';
  if (player.openMs) add('Abriu em', secs(player.openMs));
  if (ui.openStat && ui.openStat.n > 1) add('Média desta sessão', secs(ui.openStat.sum / ui.openStat.n) + '  ·  ' + fmt(ui.openStat.n) + ' aberturas');
  try { add('TV com painel 4K', webapis.productinfo.isUdPanelSupported() ? 'sim' : 'não'); } catch (e2) {}
  try { add('TV com HDR', webapis.avinfo.isHdrTvSupport() ? 'sim' : 'não'); } catch (e3) {}
  return rows.join('');
}

function trackList(type) {
  if (!player.usingAv || !player.started) return [];
  if (!player.tracks) {

    const all = { AUDIO: [], TEXT: [] };
    try {
      av().getTotalTrackInfo().forEach(t => {
        if (!all[t.type]) return;
        let extra = {};
        try { extra = JSON.parse(t.extra_info); } catch (e) {}
        const code = String(extra.language || extra.track_lang || '').toLowerCase();
        const lang = LANG_NAMES[code] || (code && code !== 'und' ? code.toUpperCase() : '');
        const n = all[t.type].length + 1;
        all[t.type].push({ index: t.index, lang, label: (t.type === 'AUDIO' ? 'Áudio ' : 'Legenda ') + n + (lang ? ' · ' + lang : '') });
      });
    } catch (e) { return []; }
    player.tracks = all;
  }
  return player.tracks[type] || [];
}

function menuAction(id) {
  const item = player.item;
  if (!item) return;
  if (ui.panel === id) { closePanel(); focusMenu(id); return; }
  switch (id) {
    case 'pause': togglePause(); break;
    case 'fav': toggleFav(item.kind === 'episode' ? item.series : item); break;
    case 'next': {
      const next = nextEpisodeOf(item);
      if (next) { askedNext(item); playEpisode(next.season, next.index, 0); }
      break;
    }
    case 'aspect':
      settings.aspect = (settings.aspect + 1) % ASPECTS.length;
      saveSettings(); applyAspect(); updateOverlay();
      toast('Formato: ' + ASPECTS[settings.aspect].label, 1800);
      break;
    case 'quality':
      openQualityPanel();
      break;
    case 'guide':
      openPanel('guide', 'Programação', '<div class="sk-rows"></div>');
      getEpg(item, guide => {
        if (ui.panel !== 'guide' || player.item !== item) return;
        let rows = [];
        if (guide && guide.now) rows.push(guide.now);
        if (guide && guide.upcoming) rows = rows.concat(guide.upcoming);
        ui.panelGuide = rows;
        setHtml($('panel-body'), rows.length ? rows.map((p, n) => {
          const isNow = n === 0 && guide.now;
          const on = !isNow && hasReminder(item.key, +p.start);
          return isNow
            ? '<div class="panel-item active"><span class="t">' + formatClock(p.start) + '</span><span>' + escapeHtml(p.title) + '</span></div>'
            : '<button class="panel-item' + (on ? ' on' : '') + '" data-focusable data-rem="' + n + '"><span class="t">' + formatClock(p.start) +
              '</span><span class="n">' + escapeHtml(p.title) + '</span>' + REM_TAIL + '</button>';
        }).join('') : '<p class="panel-text">Sem programação disponível para este canal.</p>');
        if (rows.length) panelRows(PGUIDE_PITCH);
        const firstBtn = $('panel-body').querySelector('[data-focusable]');
        if (firstBtn && ui.panel === 'guide') firstBtn.focus();
      });
      break;
    case 'signal':
      openPanel('signal', 'Sinal', signalHtml());
      break;
    case 'episodes': openEpisodesPanel(item.season); break;
    case 'about': {
      const about = item.kind === 'movie' ? item : item.series;
      let info = data.infoCache[currentVariant(about).key] || {};
      info = info.info || {};
      const list = (text, max) => String(text || '').split(/[,/|]/).map(n => n.trim()).filter(Boolean).slice(0, max);
      const row = (label, names) => (names.length ? '<div class="ab-row"><h4 class="ab-h">' + label + '</h4><p class="ab-pills">' + names.map(n => '<span>' + escapeHtml(n) + '</span>').join('') + '</p></div>' : '');
      const year = String(info.releasedate || info.releaseDate || info.release_date || about.year || '').slice(0, 4);
      const rating = ratingOf({ rating: info.rating || about.rating });
      const meta = [+year > 1800 ? year : '', item.kind === 'movie' ? fmtDuration(info.duration) : '', rating ? '★ ' + rating.toFixed(1).replace('.', ',') : ''].filter(Boolean);
      openPanel('about', 'Sobre', '<p class="ab-title">' + escapeHtml(about.name) + '</p>' +
        (meta.length ? '<p class="ab-meta">' + meta.map(m => '<span>' + escapeHtml(m) + '</span>').join('') + '</p>' : '') +
        '<p class="panel-text ab-plot">' + escapeHtml(info.plot || info.description || about.plot || 'Sem sinopse disponível.') + '</p>' +
        row('Gêneros', genreNames(about, info, 4)) + row('Direção', list(info.director, 2)) + row('Elenco', list(info.cast || info.actors || about.cast, 4)));
      break;
    }
    case 'audio':
    case 'subs': {
      const type = id === 'audio' ? 'AUDIO' : 'TEXT';
      const tracks = trackList(type);
      let html = '';
      if (id === 'subs') html += '<button class="panel-item" data-focusable data-track="off">Desligadas</button>';
      html += tracks.map(t => '<button class="panel-item" data-focusable data-track="' + t.index + '">' + escapeHtml(t.label) + '</button>').join('');
      if (!tracks.length) {
        html = '<p class="panel-text">' + (id === 'audio'
          ? 'Este conteúdo tem só uma faixa de áudio.' : 'Este conteúdo não tem legendas embutidas.') + '</p>';
      }
      openPanel(id, id === 'audio' ? 'Áudio' : 'Legendas', html);
      break;
    }
  }
}
function focusMenu(id) {
  const btn = $('player-menu').querySelector('[data-action="' + id + '"]') || $('player-menu').querySelector('button');
  if (btn) btn.focus();
}
function openQualityPanel() {
  const item = player.item;
  if (!item || !item.variants) return;
  openPanel('quality', 'Qualidade', qualityChipsHtml(item, 'panel-item'));
  const current = $('panel-body').querySelector('.active');
  if (current) current.focus();
}

function selectTrack(value) {
  try {
    if (ui.panel === 'subs') {
      if (value === 'off') { av().setSilentSubtitle(true); hideSubtitle(); toast('Legendas desligadas'); }
      else { av().setSilentSubtitle(false); av().setSelectTrack('TEXT', +value); toast('Legenda selecionada'); }
    } else { av().setSelectTrack('AUDIO', +value); player.audioNow = +value; toast('Faixa de áudio trocada'); }
  } catch (e) { toast('A TV não deixou trocar essa faixa agora.'); }
  const id = ui.panel;
  closePanel(); focusMenu(id);
}

/* ---------- focus / zone navigation ---------- */

/*
 * Focus model: the UI is split into zones (data-zone). Arrow keys move inside a
 * zone; at its edge, focus exits to the zone named by data-up/down/left/right
 * or by this table.
 */
const ZONE_EXITS = {
  'live-search': { down: 'live-chans', left: 'live-cats', up: 'tabs' },
  'vod-search': { down: '@main', left: 'vod-cats', up: 'tabs', right: 'vod-filter' },
  'live-preview': { down: 'live-quals', left: 'live-chans' },
  'live-next': { up: 'live-quals', left: 'live-chans' },
  'pbar': { down: 'pmenu', up: 'panel' },
  'ppause': { down: 'pmenu', up: 'panel', right: 'pbar' }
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
    name = ui.tab === 'live' ? (ui.guide ? 'guide' : 'live-chans') : (ui.tab === 'settings' ? 'settings' : (vodHomeActive() ? 'rail-0' : 'vod-grid'));
    const el = zoneEl(name);
    if (el && zoneItems(el).length) return el;
    name = ui.tab === 'live' ? 'live-cats' : 'vod-cats';
  }
  return document.querySelector('[data-zone="' + name + '"], [data-zone-item="' + name + '"]');
}
const FLAT_ZONES = { 'live-chans': 1, 'vod-grid': 1, 'live-cats': 1, 'vod-cats': 1 };
function zoneItems(zone) {
  if (zone.hasAttribute('data-zone-item')) return [zone];
  if (FLAT_ZONES[zoneName(zone)] || zone.classList.contains('strip') || zone.classList.contains('sgrid')) return zone.children;
  const nodes = zone.querySelectorAll('[data-focusable]');
  const out = [];
  for (let i = 0; i < nodes.length; i++) if (isVisible(nodes[i])) out.push(nodes[i]);
  return out;
}
function focusEl(el) {
  if (!el) return false;
  if ($('show').contains(el)) { el.focus({ preventScroll: true }); return true; }   // the series page moves its own lists, never the page
  el.focus({ preventScroll: true });
  if (el.parentNode && el.parentNode.__win) winSnap(el.parentNode);   // windowed lists scroll by whole rows (winOnFocus)
  else if (el.parentNode && el.parentNode.classList.contains('strip')) return true;   // rows of covers place themselves (stripSnap, from onFocusIn)
  else if (el.scrollIntoView) {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (document.body.scrollTop) document.body.scrollTop = 0;   // enlarged, the browser would scroll the page itself for an item near its end
  }
  return true;
}
const ON_ACTIVE = { tabs: 1, 'sh-tabs': 1, 'sh-seasons': 1 };   // entered on what is open, not on what was passed over
function focusZone(name) {
  const zone = zoneEl(name);
  if (!zone || !isVisible(zone)) return false;
  if (name === 'sh-eps') return showEp(ui.detail.at, true);
  if (zone.id === 'g-rows') return guideFocus();
  const items = zoneItems(zone);
  if (!items.length) return false;
  const has = el => !!el && Array.prototype.indexOf.call(items, el) !== -1;
  // the top bar is entered on the open section, whatever was passed over there before
  let target = has(zone.__last) && !ON_ACTIVE[name] ? zone.__last
    : (zone.querySelector('.playing[data-focusable]') || zone.querySelector('.active[data-focusable]') || items[0]);
  if (!has(target)) target = items[0];
  return focusEl(target);
}
function exitZone(zone, dir) {
  const name = zone.getAttribute('data-' + dir) || (ZONE_EXITS[zoneName(zone)] || {})[dir];
  if (!name) return false;
  const from = zoneName(zone);
  if (ui.search) {
    // the results lead back to the part of the side they were reached from; between the keys, to the nearest one
    if (from.indexOf('sr-') === 0 && name === 'skeys' && focusZone(ui.search.side)) return true;
    if (SEARCH_SIDE.includes(from) && dir === 'right') ui.search.side = from;
    if (SEARCH_PADS.includes(from) && SEARCH_PADS.includes(name)) return focusEl(nearestIn($(name), document.activeElement));
    if (name === 'ssug') $('ssug').__last = null;
  }

  if (from === 'vod-search' && dir === 'down' && !vodHomeActive() && focusZone('vod-filter')) return true;
  if (focusZone(name)) return true;
  if (name === 'vod-filter') return focusZone(from === 'vod-grid' ? 'vod-search' : 'vod-grid');

  if (name === 'sh-seasons' && from === 'sh-tabs') return focusZone('sh-eps');   // one season: nothing to choose
  if (name === 'live-quals' && from === 'live-chans') return focusZone('live-preview');

  if (name === 'live-quals' && from === 'live-preview') return focusZone('live-next');
  if (name === 'live-quals' && from === 'live-next') return focusZone('live-preview');
  return false;
}

function nearestIn(zone, el) {
  const a = el.getBoundingClientRect();
  let best = null, least = Infinity;
  zoneItems(zone).forEach(item => {
    const b = item.getBoundingClientRect(), far = Math.abs(b.left + b.width / 2 - a.left - a.width / 2) + 3 * Math.abs(b.top - a.top);
    if (far < least) { least = far; best = item; }
  });
  return best;
}

function move(dir) {
  const current = document.activeElement;
  const zone = zoneOf(current);
  if (!zone) { focusDefault(); return; }
  if (zone.id === 'g-rows') { guideMove(dir); return; }
  if (isSeries() && !player.full && moveShow(dir, zone)) return;
  const items = zoneItems(zone);
  const i = Array.prototype.indexOf.call(items, current);
  if (i === -1) { focusEl(items[0]); return; }
  const isRow = zone.getAttribute('data-dir') === 'row';
  const cols = isRow ? items.length : (+zone.getAttribute('data-cols') || 1);
  const n = items.length;
  let target = null;
  if (dir === 'left') { if (i % cols > 0) target = items[i - 1]; }
  else if (dir === 'right') { if (i % cols < cols - 1 && i + 1 < n) target = items[i + 1]; }
  else if (dir === 'up') { if (!isRow && i - cols >= 0) target = items[i - cols]; }
  else if (dir === 'down') {
    if (!isRow) {
      if (i + cols < n) target = items[i + cols];
      else if (Math.floor(i / cols) < Math.floor((n - 1) / cols)) target = items[n - 1];
    }
  }
  while (target && target.className === 'nil') target = target.previousElementSibling;   // the empty end of a row (search of channels)
  if (target === current) target = null;
  if (wrap.el && (target || dir !== 'down')) wrap.el = null;
  if (target) focusEl(target);
  else if (dir === 'down' && i === n - 1 && listWrap(zone)) return;
  else exitZone(zone, dir);
}

function focusDefault() {
  if (!$('setup').classList.contains('hidden')) { $('btn-pair-check').focus(); return; }
  if (player.full) { if (ui.overlay === 'menu') focusMenu(''); return; }
  if (ui.detail) { $('sh-play').focus(); return; }
  if (!focusZone('@main')) focusZone('tabs');
}

function moveSpatial(root, direction) {
  const items = Array.prototype.slice.call(root.querySelectorAll('[data-focusable]')).filter(isVisible);
  if (!items.length) return;
  const current = document.activeElement;
  if (!items.includes(current)) { items[0].focus(); return; }
  const from = current.getBoundingClientRect();
  const fx = from.left + from.width / 2, fy = from.top + from.height / 2;
  let best = null, bestScore = Infinity;
  items.forEach(el => {
    if (el === current) return;
    const r = el.getBoundingClientRect();
    const dx = r.left + r.width / 2 - fx, dy = r.top + r.height / 2 - fy;
    let primary, secondary;
    if (direction === 'right' && dx > 4) { primary = dx; secondary = Math.abs(dy); }
    else if (direction === 'left' && dx < -4) { primary = -dx; secondary = Math.abs(dy); }
    else if (direction === 'down' && dy > 4) { primary = dy; secondary = Math.abs(dx); }
    else if (direction === 'up' && dy < -4) { primary = -dy; secondary = Math.abs(dx); }
    else return;
    const score = primary + secondary * 2.2;
    if (score < bestScore) { bestScore = score; best = el; }
  });
  if (best) best.focus();
}

const MQ_SEL = '.c-name, .name, .title, .s-title, .ep-name, .n, .prog, .t';
let mqActive = [];
// Marquee for single-line text cut with an ellipsis. Multi-line text is left alone.
function mqWrap(el) {
  if (!el || el.children.length > (el.firstElementChild && el.firstElementChild.className === 'mq-in' ? 1 : 0)) return false;
  const text = el.textContent;
  el.textContent = text;
  el.classList.remove('mq');
  const over = el.scrollWidth - el.clientWidth;
  if (over <= 6) return false;
  const span = document.createElement('span');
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
  const cs = getComputedStyle(el);
  return cs.whiteSpace === 'nowrap' && (!cs.webkitLineClamp || cs.webkitLineClamp === 'none');
}
function mqUnwrap(el) {
  if (!el || !el.classList.contains('mq')) return;
  const text = el.textContent;
  el.textContent = text;
  el.classList.remove('mq');
}
function stopMarquee() {
  clearTimeout(timers.marquee);
  mqActive.forEach(el => { mqUnwrap(el); el.classList.remove('mq-one'); el.style.width = ''; });
  mqActive = [];
}
function startMarquee(root) {
  stopMarquee();
  if (!root || !root.querySelectorAll) return;
  timers.marquee = setTimeout(() => {
    if (document.activeElement !== root) return;
    const list = root.querySelectorAll(MQ_SEL);
    for (let i = 0; i < list.length && i < 3; i++) {
      const el = list[i];

      if (!isOneLine(el)) continue;
      if (mqWrap(el)) mqActive.push(el);
    }
  }, 420);
}

function fitMarquee(id) { const el = $(id); if (el && el.offsetParent !== null && isOneLine(el)) mqWrap(el); }

function onFocusIn(event) {
  const el = event.target;
  startMarquee(el);
  const zone = zoneOf(el);
  if (!zone) return;
  zone.__last = el;
  const name = zoneName(zone);
  if (name === 'settings') {
    if (el.id !== ui.setId || !$('set-card').firstChild) showSetCard(el.id);
    settingsSnap(zone, el);
  }
  if (ui.detail) showMarkName(el);
  if (SEARCH_SIDE.includes(name)) $('skey-name').textContent = KEY_NAMES[el.getAttribute('data-k')] || '';
  if (name === 'sh-eps') showEp(+el.getAttribute('data-ep'), false);
  else if (name === 'sh-seasons') pillSnap(el, true);
  else if (name === 'sh-side') snapRows(zone, Array.prototype.indexOf.call(zone.children, el), zone.__pitch);
  else if (name === 'panel' && (ui.panel === 'chans' || ui.panel === 'guide')) {
    const at = Array.prototype.indexOf.call(zone.children, el);
    if (zone.__rows) snapRows(zone, at === 1 && !zone.children[0].hasAttribute('data-focusable') ? 0 : at, zone.__pitch);   // what is on now has no focus: it comes into view with the row under it
  }
  else if (name === 'panel' && (ui.panel === 'episodes' || ui.panel === 'seasons')) { snapRows(zone, Array.prototype.indexOf.call(zone.children, el), zone.__pitch); epPicturesSoon(zone, panelInView); }
  else if (CAT_MARKS[name] && zone.__rows) snapRows(zone, Array.prototype.indexOf.call(zone.children, el), zone.__pitch);
  if (name === 'live-chans') {
    const item = liveByKey(el.getAttribute('data-key'));
    if (item) showLiveInfo(item);
    winOnFocus(zone, el);
  } else if (name.indexOf('rail-') === 0) {
    onRailFocus(zone, el);
  } else if (name === 'vod-grid') {
    ui.vodState[ui.vod.kind].last = el.getAttribute('data-key');
    winOnFocus(zone, el);
    setHero(vodByKey(el.getAttribute('data-key')));
  } else if (name.indexOf('sr-') === 0) {
    onSearchRowFocus(zone, el);
  }
}

/* ---------- short OK / long OK ---------- */

function activate(el, fromMouse) {
  if (!el || !el.getAttribute) return;
  const zone = zoneOf(el);
  const name = zone ? zoneName(zone) : '';

  if (name === 'tabs') {
    if (el.id === 'top-search') openSearch('all'); else switchTab(el.getAttribute('data-tab'), true);
    return;
  }
  if (name === 'live-cats' || name === 'vod-cats') {
    const cat = el.getAttribute('data-cat');
    if (name === 'live-cats') {
      if (cat === CAT_GUIDE) { openGuide(); return; }
      ui.live.cat = cat; saveLast(); renderCats('live'); renderLiveList(false);
      if (!focusZone('live-chans')) focusZone('live-cats');
    } else {
      ui.vodState[ui.vod.kind].cat = cat; ui.vodFromHome = false; renderCats('vod'); renderVod(false);
      focusVodContent();
    }
    return;
  }
  if (name === 'guide') { guideOk(); return; }
  if (name === 'live-chans') {
    const item = liveByKey(el.getAttribute('data-key'));
    if (!item) return;

    if (player.item === item) enterFullscreen();
    else playItem(item, { full: false, list: ui.live.list });
    return;
  }
  if (name === 'vod-filter') { cycleFilter(el.getAttribute('data-f')); return; }
  if (name === 'live-next') {
    const prog = (ui.liveUpcoming || [])[+el.getAttribute('data-i')];
    const on = toggleReminder(ui.focusedLive, prog);
    el.classList.toggle('on', on);
    return;
  }
  if (name === 'live-preview') {

    const shown = ui.focusedLive;
    if (!shown) return;
    if (player.item === shown) enterFullscreen();
    else playItem(shown, { full: false, list: ui.live.list });
    return;
  }
  if (name === 'vod-search') { openSearch(ui.vod.kind); return; }
  if (name === 'live-search') { openSearch('live'); return; }
  if (SEARCH_PADS.includes(name)) { searchKey(el.getAttribute('data-k')); return; }
  if (name === 'ssug') { pickSuggestion(el.getAttribute('data-s')); return; }
  if (name.indexOf('sr-') === 0) {
    const hit = searchItemOf(el);
    if (!hit) return;
    if (words(ui.search.query)) noteSearch(hit.name, el.getAttribute('data-kind'));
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
    const vod = vodByKey(el.getAttribute('data-key'));
    if (vod) openDetail(vod);
    return;
  }
  // the buttons and the star of the title page answer to their own click
  if (name.indexOf('sh-') === 0 && name !== 'sh-act' && name !== 'sh-fav' && name !== 'sh-later') { activateShow(name, el); return; }
  if (name === 'un-act') { endCardAction(el.getAttribute('data-act')); return; }
  if (name === 'un-sim') { const sim = (ui.next.list || [])[+el.getAttribute('data-i')]; if (sim) leaveEndCard(sim); return; }
  if (name === 'ppause') { togglePause(); return; }
  if (name === 'pbar') {

    if (player.seekPending !== null) commitSeek(); else togglePause();
    return;
  }
  if (name === 'pmenu') { menuAction(el.getAttribute('data-action')); showOverlayKeepAlive(); return; }
  if (name === 'phead') { openSeasonsPanel(); showOverlayKeepAlive(); return; }
  if (name === 'panel') {
    if (el.hasAttribute('data-pseason')) { openEpisodesPanel(el.getAttribute('data-pseason')); showOverlayKeepAlive(); return; }
    if (el.hasAttribute('data-rem')) {
      const on2 = toggleReminder(player.item, (ui.panelGuide || [])[+el.getAttribute('data-rem')]);
      el.classList.toggle('on', on2);
    } else if (el.hasAttribute('data-chan')) {
      const picked = liveByKey(el.getAttribute('data-chan'));
      closePanel(); hideOverlay();
      if (picked && picked !== player.item) playItem(picked, { full: true, list: player.list });
    } else if (el.hasAttribute('data-pep')) {
      const playing = player.item, index = +el.getAttribute('data-pep'), season = ui.panelSeason || (playing && playing.season);
      closePanel(); hideOverlay();
      if (playing && playing.kind === 'episode' && (index !== playing.index || season !== playing.season)) {   // from where it stopped, as its row says
        const e = ui.detail.seasons[season][index], part = isSeen(ui.detail.item.key, e.id) ? null : epPart(ui.detail.item.key, e.id), next = nextEpisodeOf(playing);
        if (next && String(next.season) === String(season) && next.index === index) askedNext(playing);
        playEpisode(season, index, part ? part.pos : 0);
      }
    } else if (el.hasAttribute('data-audio')) {
      toggleLiveAudio(player.item);
      showOverlay('menu'); openQualityPanel();
      const audioBtn = $('panel-body').querySelector('[data-audio]');
      if (audioBtn) audioBtn.focus();
    } else if (el.hasAttribute('data-variant')) {
      setVariant(player.item, +el.getAttribute('data-variant'));
      closePanel(); showOverlay('menu'); focusMenu('quality');
    } else selectTrack(el.getAttribute('data-track'));
    return;
  }
  if (name === 'pinpad') {
    const digit = el.getAttribute('data-digit');
    if (digit === 'del') { ui.pin = ui.pin.slice(0, -1); renderPin(); }
    else pinDigit(digit);
    return;
  }
  if (name === 'live-quals') {
    const target = ui.focusedLive;
    if (target && target.variants && el.hasAttribute('data-audio')) {
      toggleLiveAudio(target);
      if (player.item !== target) playItem(target, { full: false, list: ui.live.list });
    } else if (target && target.variants) {
      const chosen = +el.getAttribute('data-variant');
      if (player.item === target && target.sel === chosen) enterFullscreen();
      else { setVariant(target, chosen); if (player.item !== target) playItem(target, { full: false, list: ui.live.list }); }
      const again = $('info-quals').querySelector('[data-variant="' + chosen + '"]');
      if (again) again.focus();
    }
    return;
  }
  if (!fromMouse) el.click();
}

function longPress(el) {
  if (!el || !el.getAttribute) return;
  const zone = zoneOf(el);
  const name = zone ? zoneName(zone) : '';
  if (name === 'live-chans') toggleFav(liveByKey(el.getAttribute('data-key')));
  else if (name === 'guide') toggleFav(guideItem());
  else if (isSeries() && !player.full && ui.detail.seasons && (name === 'sh-seasons' || (name === 'sh-side' && el.hasAttribute('data-season')))) {
    markSeason(el.getAttribute('data-season'));
    if (name === 'sh-side') patchSide(el);
  }
  else if (name === 'sh-eps' && ui.detail.seasons) markEpisode(+el.getAttribute('data-ep'));
  else if (name === 'sh-more' || name === 'sh-rel') askList(similarByKey(el));
  else if (name === 'sact' && el.getAttribute('data-k') === 'del') searchKey('clear');
  else if (name === 'ssug') forgetSearch(el.getAttribute('data-s'));
  else if (name.indexOf('sr-') === 0) askList(searchItemOf(el));
  else if (name === 'vod-grid') askList(vodByKey(el.getAttribute('data-key')), ui.vodState[ui.vod.kind].cat);
  else if (name.indexOf('rail-') === 0) askList(vodByKey(el.getAttribute('data-key')), (ui.rails[+name.slice(5)] || {}).cat);
}

function showOverlayKeepAlive() { if (ui.overlay === 'menu') showOverlay('menu'); }

/* ---------- unified search: channels, movies and series ---------- */

const SEARCH_PADS = ['sact', 'skeys', 'snums'], SEARCH_SIDE = SEARCH_PADS.concat('ssug');
// The keys with a drawing say their name beside the heading while they have the focus.
const KEY_NAMES = { space: 'Espaço', del: 'Apagar letra', clear: 'Limpar tudo' };
const KEY_ICONS = { space: 'space', del: 'del', clear: 'trash' };
const SUG_PITCH = 60, SEARCHES_KEPT = 20;
const SEARCH_KINDS = { live: 'Canais', movies: 'Filmes', series: 'Séries' };
const SR_BATCH = 16, SR_MAX = 120;   // general search: cards written at a time in a row, and at most
const SR_TITLES = { rows: 3, extra: 70, gap: 16, fill: 1 };   // 70: the name and the spaces (CSS: .sgrid)
const SR_GRID = { live: { rows: 4, cols: 5, gap: 16, fill: 1 }, movies: SR_TITLES, series: SR_TITLES };   // search of one section (winSetup)
const SEARCH_TITLES = { all: 'Buscar', live: 'Buscar canais', movies: 'Buscar filmes', series: 'Buscar séries' };
/*
 * Fullscreen search with an on-screen keyboard drawn by the app (the TV keyboard
 * is not used). Opened from the top bar it searches everything, one row per
 * content type; opened from a section it searches only that section and shows
 * the results as a grid. Channels are also matched by programme title, for
 * channels whose guide is already in memory (favourites and visited channels).
 */
function openSearch(scope) {
  if (!SEARCH_TITLES[scope]) scope = 'all';
  const order = scope === 'all' ? ['live', 'movies', 'series'] : [scope];
  if (player.item && !player.full) stopVideo();
  ui.search = { scope, order, query: '', rows: [], side: 'skeys', sugs: [], run: 0, first: 0, split: 0 };
  $('vsearch').classList.toggle('one', scope !== 'all');
  $('sr-grid').setAttribute('data-zone', scope === 'all' ? '' : 'sr-' + scope);
  $('vsearch-title').textContent = SEARCH_TITLES[scope];
  const keys = $('skeys');
  if (!keys.children.length) {
    const pad = text => text.split('').map(c => '<button data-focusable data-k="' + c + '">' + c.toUpperCase() + '</button>').join('');
    setHtml(keys, pad('abcdefghijklmnopqrstuvwxyz'));
    setHtml($('snums'), pad('1234567890'));
    setHtml($('sact'), Object.keys(KEY_ICONS).map(k => '<button data-focusable data-k="' + k + '" aria-label="' + KEY_NAMES[k] + '">' + ic(KEY_ICONS[k]) + '</button>').join(''));
  }
  SEARCH_SIDE.forEach(id => { $(id).__last = null; });
  $('vsearch').classList.remove('hidden');
  // as many suggestions as fit under the keyboard, always whole
  ui.search.room = Math.max(2, Math.floor((window.innerHeight - $('ssug').getBoundingClientRect().top) / uiScale() / SUG_PITCH - 0.25));
  if (scope === 'all') fitSearch();
  renderSearch();
  keys.children[0].focus();

  order.forEach(kind => {
    if (kind !== 'live' && !data[kind].loaded) loadVod(kind, true).then(() => { if (ui.search) renderSearch(); });
  });
  if (order.includes('live')) warmGuide(300);   // the search looks into the guide of the favourites too
}

function closeSearch() {
  clearTimeout(timers.search);
  const scope = ui.search ? ui.search.scope : '';
  ui.search = null; ui.strip = null;
  $('vsearch').classList.add('hidden');
  clearResults(); setHtml($('ssug'), '');
  if (ui.tab === 'movies' || ui.tab === 'series') ui.vod.kind = ui.tab;
  refreshLists();   // a favourite marked from the results: the lists under the search show it
  if (scope === 'all') $('top-search').focus();
  else if (ui.tab === 'live') { patchCats('live'); $('live-search').focus(); }
  else if (ui.tab === 'movies' || ui.tab === 'series') { ui.vod.kind = ui.tab; patchCats('vod'); $('vod-search').focus(); }
  else focusDefault();
}
function clearResults() {
  const box = $('sr-grid');
  setHtml($('sres'), ''); setHtml(box, '');
  box.__win = null; box.__last = null; box.classList.remove('win-on');
  clearRowMarks(box, WIN_MARKS['sr-grid']);
}
function pickLiveFromSearch(item) {
  if (!item) return;
  gotoChannel(item, false);
}
function searchBack() {
  const zone = zoneOf(document.activeElement);

  if (zone && zoneName(zone).indexOf('sr-') === 0 && (focusZone(ui.search.side) || focusZone('skeys'))) return;
  closeSearch();
}
function searchKey(k) {
  const st = ui.search;
  if (!st || !k) return;
  if (k === 'del') st.query = st.query.slice(0, -1);
  else if (k === 'clear') st.query = '';
  else if (k === 'space') { if (st.query && st.query.slice(-1) !== ' ') st.query += ' '; }
  else if (st.query.length < 40) st.query += k;
  searchSoon();
}
function searchSoon() {
  $('vsearch-query').textContent = ui.search.query;
  $('vsearch-query').classList.toggle('empty', !ui.search.query);
  clearTimeout(timers.search);
  timers.search = setTimeout(renderSearch, 140);
}
// To the first result, of one kind when there is any of it.
function focusResults(kind) {
  const rows = ui.search.rows;
  if (ui.search.scope !== 'all') return !!rows[0] && focusZone('sr-' + ui.search.scope);
  return (!!kind && rows.some(r => r.id === kind) && focusZone('sr-' + kind)) || (!!rows[0] && focusZone('sr-' + rows[0].id));
}

/*
 * Under the keyboard: with nothing typed, the last searches; while typing, how the text may go on. The suggestions
 * come from the titles already found, so they never lead nowhere and cost no other pass over the catalogue: each
 * title gives the words from where the text matches up to a ":" or a "(" ("Homem-Aranha: Sem Volta..." gives
 * "Homem-Aranha"), titles that differ only by a number are one suggestion with a count, and what starts the name,
 * favourites, titles under way and well rated ones come first. The general search always keeps a place for the best
 * channel, film and series. Choosing one writes it, goes to the results and offers the next step.
 */
let searches = loadJson(LS_SEARCHES, []);
searches = (Array.isArray(searches) ? searches : []).filter(x => x && typeof x.q === 'string' && typeof x.k === 'string');
function noteSearch(text, kinds) {
  const key = words(text);
  if (!key) return;
  searches = [{ q: text, k: kinds }].concat(searches.filter(x => words(x.q) !== key)).slice(0, SEARCHES_KEPT);
  saveJson(LS_SEARCHES, searches);
}
function forgetSearch(key) {
  const s = sugOf(key);
  if (!s || !s.old) return;
  searches = searches.filter(x => x.q !== s.text);
  saveJson(LS_SEARCHES, searches);
  updateSuggestions('');
  toast('Busca removida');
}
const sugOf = key => ui.search.sugs.filter(s => s.key === key)[0];
const KIND_ONE = { live: 'Canal', movies: 'Filme', series: 'Série' }, KIND_MANY = { live: ' canais', movies: ' filmes', series: ' séries' };
// Where a word of the name starts with the text typed, or -1. `n` is the plain name, `q` the plain text.
function wordAt(n, q) {
  if (q.includes(' ')) n = n.replace(NOT_WORD, m => ' '.repeat(m.length));
  for (let at = n.indexOf(q); at !== -1; at = n.indexOf(q, at + 1)) if (at === 0 || words(n.charAt(at - 1)) === '') return at;
  return -1;
}
function suggestFrom(groups, item, kind, q) {
  const n = item.norm || (item.norm = normalize(item.name)), at = wordAt(n, q);
  if (at < 0 || (n.length !== item.name.length && at > 0)) return;
  const head = text => { const t = text.split(/\s*[:([|]|\s[-–—]\s/)[0].trim(); return kind === 'live' ? t.replace(/\s+(?:4K|UHD|FHD|HD|SD)$/i, '') : t; };
  const whole = item.name.slice(at).trim(), cut = head(whole), base = cut.replace(/\s+(?:\d{1,3}|[IVX]{1,4})$/, '');
  if (kind === 'live' && /^(?:4K|UHD|FHD|HD|SD)\b/i.test(whole)) return;   // a quality at the end of the name is not a name
  // the shortest of the three that says more than what is already typed
  const text = [base, cut, whole].filter(t => words(t).length > q.length)[0];
  if (!text) return;
  const key = words(text), g = groups.get(key) || { key, text, one: '', n: 0, kinds: {}, score: 0 };
  if (!g.n) { groups.set(key, g); g.one = at ? head(item.name) : (text === base ? cut : text); }   // a single title: its own name, whole
  g.n++; g.kinds[kind] = 1;
  g.score = Math.max(g.score, (at === 0 ? 40 : 0) + (isFav(item) || isLater(item) ? 25 : 0) + (kind !== 'live' && resumeOf(item) ? 25 : 0) + ratingOf(item) * 2 - text.length * 0.15);
}
async function updateSuggestions(q) {
  const st = ui.search, run = ++st.run, stale = () => ui.search !== st || st.run !== run;
  if (!q) {
    const mine = searches.filter(x => st.scope === 'all' || x.k.split(',').includes(st.scope)).slice(0, st.room);
    drawSuggestions(mine.map(x => ({ text: x.q, kinds: x.k, icon: 'recent', note: '', old: true })), 'Buscas recentes', mine.length ? 'Segure OK para remover' : '');
    return;
  }
  const groups = new Map(), rows = st.rows.filter(r => r.id !== 'now');
  for (let i = 0; i < rows.length; i++) {
    const kind = rows[i].kind;
    await sliced(rows[i].list, entry => { if (st.run === run) suggestFrom(groups, kind === 'live' ? entry.item : entry, kind, q); });
    if (stale()) return;
  }
  const names = new Set();
  const all = Array.from(groups.values()).filter(g => {
    if (g.n === 1) g.text = g.one;
    const key = words(g.text);
    return key !== q && !names.has(key) && !!names.add(key);
  });
  all.forEach(g => { g.score += Math.min(20, Math.log2(g.n) * 6); });
  all.sort((a, b) => b.score - a.score);
  const picked = new Set(st.order.map(kind => all.filter(g => g.kinds[kind])[0]).filter(Boolean));
  all.forEach(g => { if (picked.size < st.room) picked.add(g); });
  drawSuggestions(all.filter(g => picked.has(g)).slice(0, st.room).map(g => {
    const kinds = Object.keys(g.kinds), one = kinds.length === 1 ? kinds[0] : '';
    return { text: g.text, kinds: kinds.join(), icon: one || 'search', old: false,
      note: g.n > 1 ? fmt(g.n) + (one ? KIND_MANY[one] : ' títulos') : (st.scope === 'all' ? KIND_ONE[one] : '') };
  }), 'Sugestões', '');
}
function drawSuggestions(list, title, hint) {
  const st = ui.search, box = $('ssug'), head = $('ssug-head'), had = box.contains(document.activeElement);
  list.forEach(s => { s.key = [s.text, s.icon, s.note].join('|'); });
  st.sugs = list;
  head.children[0].textContent = title; head.children[2].textContent = hint;
  head.classList.toggle('off', !list.length && title === 'Sugestões');
  $('ssug-none').textContent = list.length || title === 'Sugestões' ? '' : 'O que você abrir pela busca aparece aqui.';
  patchList(box, list, s => '<button class="sug" data-focusable data-s="' + escapeHtml(s.key) + '">' + ic(s.icon) + '<span class="t">' + escapeHtml(s.text) + '</span>' + (s.note ? '<small>' + escapeHtml(s.note) + '</small>' : '') + '</button>', 'data-s');
  if (had && !box.contains(document.activeElement) && !focusZone('ssug')) focusZone('snums');
}
function pickSuggestion(key) {
  const st = ui.search, s = sugOf(key);
  if (!s) return;
  st.query = s.text; st.side = 'ssug';
  noteSearch(s.text, s.kinds);
  clearTimeout(timers.search); renderSearch();
  if (!focusResults(s.kinds)) focusZone('skeys');
}

function searchLive(q) {
  const idx = getIndex(data.live.items);
  const byName = searchItems(idx.visible, q);
  const seen = {}, out = byName.map(it => { seen[it.key] = 1; return { key: it.key, item: it, prog: '' }; });
  const tokens = words(q).split(' '), now = Date.now();
  for (let i = 0; i < idx.visible.length; i++) {
    const it = idx.visible[i];
    if (seen[it.key]) continue;
    const e = epgOf(it);
    if (!e) continue;
    const progs = [];
    if (e.now && e.now.stop > now) progs.push({ p: e.now, label: 'agora: ' });
    if (e.upcoming && e.upcoming[0]) progs.push({ p: e.upcoming[0], label: formatClock(e.upcoming[0].start) + ': ' });
    for (let j = 0; j < progs.length; j++) {
      const t = normalize(progs[j].p.title);
      let ok = true;
      for (let k = 0; k < tokens.length; k++) if (!t.includes(tokens[k])) { ok = false; break; }
      if (ok) { out.push({ key: it.key, item: it, prog: progs[j].label + progs[j].p.title }); break; }
    }
  }
  return out;
}
function chanCardHtml(entry) {
  if (entry.nil) return '<i class="nil" data-key="' + entry.key + '"></i>';
  const item = entry.item;
  return '<button class="poster chan-card" data-focusable data-kind="live" data-key="' + escapeHtml(item.key) + '">' +
    (entry.mid ? '<span class="sr-mid">' + escapeHtml(entry.mid.label) + '<span>' + fmt(entry.mid.list.length) + '</span></span>' : '') +
    '<span class="cover">' + escapeHtml(initialOf(item.name)) +
    (item.logo ? logoImg(item.logo, 'data-src') : '') +
    (isFav(item) ? '<span class="star">★</span>' : '') + '</span>' +
    '<span class="title">' + escapeHtml(item.name) + '</span>' +
    (entry.prog ? '<span class="prog">' + escapeHtml(entry.prog) + '</span>' : '') + '</button>';
}
function searchCardHtml(kind) {
  return kind === 'live' ? chanCardHtml
    : item => posterHtml(item).replace('<button class="poster"', '<button data-kind="' + kind + '" class="poster"');
}
function searchRowHtml(row, cards) {
  return '<section class="srow"><h3>' + escapeHtml(row.label) + '<span>' + fmt(row.list.length) + '</span></h3>' +
    '<div class="strip" data-dir="row" data-zone="sr-' + row.id + '" data-left="skeys">' + cards.map(searchCardHtml(row.kind)).join('') + '</div></section>';
}
function patchSearchRow(strip, row, cards) {
  strip.__last = null;
  if (row.kind === 'live') {   // the programme written on a channel's card can be another one by now
    const prog = new Map(cards.map(entry => [entry.key, entry.prog || '']));
    Array.prototype.slice.call(strip.children).forEach(el => {
      const line = el.querySelector('.prog');
      if (prog.get(el.getAttribute('data-key')) !== (line ? line.textContent : '')) el.remove();
    });
  }
  patchList(strip, cards, searchCardHtml(row.kind));
}
// What the search finds (or offers, with nothing typed): one row per kind, channels in two.
function searchRows(st, q) {
  const rows = [], add = (kind, id, label, list) => { if (list.length) rows.push({ kind, id, label, list, shown: Math.min(SR_BATCH, list.length) }); };
  st.order.forEach(kind => {
    if (kind === 'live') {
      if (!q) { add(kind, kind, 'Canais favoritos', filterItems(data.live.items, CAT_FAV, '', 'live').map(it => ({ key: it.key, item: it, prog: '' }))); return; }
      // channels found by their name, then channels found by what they are showing: two sections, never mixed
      const list = searchLive(q);
      add(kind, kind, SEARCH_KINDS.live, list.filter(entry => !entry.prog));
      add(kind, 'now', 'Passando agora ou em seguida', list.filter(entry => entry.prog));
    } else if (data[kind].loaded) {
      add(kind, kind, q ? SEARCH_KINDS[kind] : (kind === 'movies' ? 'Novidades em filmes' : 'Novidades em séries'), filterItems(data[kind].items, q ? CAT_ALL : CAT_NEW, q, kind));
    }
  });
  return rows;
}
function renderSearch() {
  const st = ui.search;
  if (!st) return;
  const q = words(st.query);
  st.rows = searchRows(st, q);
  if (st.scope === 'all') drawSearchRows(); else drawSearchGrid();
  const first = st.rows.length ? 'sr-' + (st.scope === 'all' ? st.rows[0].id : st.scope) : '';
  SEARCH_SIDE.forEach(id => { $(id).setAttribute('data-right', first); });
  const total = st.rows.reduce((sum, r) => sum + r.list.length, 0);
  $('vsearch-query').textContent = st.query;
  $('vsearch-query').classList.toggle('empty', !st.query);
  $('vsearch-info').textContent = !q ? { all: 'Digite para buscar em canais, filmes e séries', live: 'Digite o nome do canal ou do programa', movies: 'Digite o nome do filme', series: 'Digite o nome da série' }[st.scope]
    : (total ? fmt(total) + (total === 1 ? ' resultado' : ' resultados') : 'Nada encontrado para "' + st.query.trim() + '"');
  updateSuggestions(q);
}

/*
 * The search of everything (owner's request, 30 Dec 2026: going from one row to the next moved the whole column up and left
 * the end of the screen empty). A section per kind, each a heading, a row of covers and their names. The covers get the
 * size that lets three sections stand whole on the screen at every interface size: with channels, films and series the
 * column never moves, only the cursor does. With a fourth one (channels found by what they are showing) it moves by
 * whole sections, and only when the chosen one is not whole on the screen: one goes out at one end, one comes in at the
 * other, and what stays closes up. A section that does not fit waits outside the box, so there is never a piece of one.
 */
const SR_GAP = 14, SR_TEXT = 98, SR_PROG = 22;   // between two sections; what one needs besides its covers: heading, names in two lines, spaces; the line of the programme (CSS: #sres)
function fitSearch() {
  const box = $('sres'), room = Math.floor((box.parentNode.getBoundingClientRect().bottom - box.getBoundingClientRect().top) / uiScale()) - WIN_BOTTOM;
  const cover = Math.floor((room - 2 * SR_GAP - 3 * SR_TEXT - SR_PROG) / 2.6), card = Math.floor(cover * 0.6);   // one row of channels and two of covers
  ui.search.fit = { room, live: card + SR_TEXT, now: card + SR_TEXT + SR_PROG, movies: cover + SR_TEXT, series: cover + SR_TEXT };
  box.style.height = room + 'px';
  [['--sr-h', cover], ['--sr-w', Math.round(cover * 2 / 3)], ['--sr-ch', card], ['--sr-cw', Math.round(card * 1.6)]].forEach(v => box.style.setProperty(v[0], v[1] + 'px'));
}
function drawSearchRows() {
  const st = ui.search, box = $('sres');
  // letter by letter most results are the same titles: a section, and in it each card, that stays is not written again
  const old = new Map();
  for (let i = 0; i < box.children.length; i++) old.set(zoneName(box.children[i].lastElementChild), box.children[i]);
  st.rows.forEach(row => { old.delete('sr-' + row.id); });
  old.forEach(el => el.remove());
  let at = box.firstElementChild;
  st.rows.forEach((row, n) => {
    const cards = row.list.slice(0, row.shown), keep = at && zoneName(at.lastElementChild) === 'sr-' + row.id ? at : null;
    if (keep) at = at.nextElementSibling;
    else if (at) addHtml(at, 'beforebegin', searchRowHtml(row, cards));
    else addHtml(box, 'beforeend', searchRowHtml(row, cards));
    const strip = box.children[n].lastElementChild;
    if (keep) {
      const head = keep.firstElementChild;
      head.firstChild.nodeValue = row.label; head.lastElementChild.textContent = fmt(row.list.length);
      patchSearchRow(strip, row, cards);
    }
    const link = (name, other) => { if (other) strip.setAttribute(name, 'sr-' + other.id); else strip.removeAttribute(name); };
    link('data-up', st.rows[n - 1]); link('data-down', st.rows[n + 1]);
  });
  // the cursor may be among them (films that finished loading while the channels were looked at): it stays in view
  const on = document.activeElement, inside = i => box.children[i].contains(on);
  let first = 0;
  for (let i = 0; i < box.children.length; i++) {
    const strip = box.children[i].lastElementChild;
    loadCovers(strip, 0, STRIP_AHEAD); stripSnap(strip, inside(i) ? on : null);
    if (inside(i)) first = i;
  }
  searchSnap(first);
}
// Every section in its place, with the one at `at` whole on the screen. `step`: the cursor got there, so what moves slides.
function searchSnap(at, step) {
  const st = ui.search, box = $('sres'), kids = Array.prototype.slice.call(box.children), n = kids.length, room = st.fit.room, high = i => st.fit[st.rows[i].id];
  const tall = (a, b) => { let sum = -SR_GAP; for (let i = a; i <= b; i++) sum += high(i) + SR_GAP; return sum; };   // from the top of one to the end of another
  let first = step ? Math.min(st.first, at) : 0;
  while (first < at && tall(first, at) > room) first++;
  while (first > 0 && tall(first - 1, n - 1) <= room) first--;
  if (step && first === st.first) return;
  let last = Math.min(at, n - 1);
  while (last + 1 < n && tall(first, last + 1) <= room) last++;
  const top = box.getBoundingClientRect().top, k = uiScale(), seen = step ? kids.map(el => (el.getBoundingClientRect().top - top) / k) : null;
  const gap = SR_GAP + (last - first === 2 ? Math.floor((room - tall(first, last)) / 2) : 0);   // three on screen fill it to the end, whichever they are
  let y = first ? -SR_GAP - tall(0, first - 1) : 0;
  const to = kids.map((el, i) => { const mine = i === last + 1 ? Math.max(y, room) : y; el.style.top = mine + 'px'; y = mine + high(i) + (i >= first && i < last ? gap : SR_GAP); return mine; });
  st.first = first;
  box.__marks = WIN_MARKS['sr-grid']; setMarks(box, first > 0, last < n - 1);
  if (seen) glide(box, kids.map((el, i) => [el, 0, seen[i] - to[i], true]));
}

/*
 * The search of one section of the app: a grid of whole rows, windowed like every long list (winSetup), so it goes to
 * the last result, slides when it moves by a row, and never shows a piece of a cover or of a name. Its heading stays over it.
 * Channels found by their name come first and, from a new row on, the ones found by what they are showing: that row
 * carries the heading of its part in the space above it, and the heading over the grid names the part of the first
 * row on screen.
 */
function drawSearchGrid() {
  const st = ui.search, box = $('sr-grid'), want = SR_GRID[st.scope], w = box.__win, one = st.rows[0], two = st.rows[1];
  let list = one ? one.list : [];
  st.split = 0;
  if (two) {
    const empty = (want.cols - list.length % want.cols) % want.cols;
    st.split = list.length + empty;
    list = list.concat(Array.from({ length: empty }, (x, i) => ({ key: 'nil' + i, nil: true })), Object.assign({ mid: two }, two.list[0]), two.list.slice(1));
  }
  const mid = e => (e.mid ? e.mid.list.length : 0), alike = (a, b) => a.prog === b.prog && mid(a) === mid(b);
  const on = box.contains(document.activeElement);   // only when a list arrived meanwhile: the letters are typed from outside
  box.__last = null;
  if (w && !on) w.top = 0;
  if (!w || (w.start && !on) || !winPatch(box, list, st.scope === 'live' ? alike : null)) winSetup(box, list, searchCardHtml(st.scope), want);
  if (on && !box.contains(document.activeElement)) { if (!focusResults()) focusZone('skeys'); }
  searchHead();
}
function searchHead() {
  const st = ui.search, w = $('sr-grid').__win, row = st.rows[st.split && w.top * w.cols >= st.split ? 1 : 0], head = $('sr-head');
  const text = row ? escapeHtml(row.label) + '<span>' + fmt(row.list.length) + '</span>' : '';
  if (head.__is !== text) { head.__is = text; setHtml(head, text); }
}
function searchRowOf(strip) {
  const id = zoneName(strip).slice(3);
  const rows = ui.search ? ui.search.rows : [];
  for (let i = 0; i < rows.length; i++) if (rows[i].id === id) return rows[i];
  return null;
}
function onSearchRowFocus(strip, el) {
  if (strip.id === 'sr-grid') { winOnFocus(strip, el); searchHead(); return; }
  const row = searchRowOf(strip);
  if (!row) return;
  const index = Array.prototype.indexOf.call(strip.children, el);
  const cap = Math.min(row.list.length, SR_MAX);
  if (row.shown < cap && index >= row.shown - stripMargin(strip)) {
    const next = Math.min(row.shown + SR_BATCH, cap);
    addHtml(strip, 'beforeend', row.list.slice(row.shown, next).map(searchCardHtml(row.kind)).join(''));
    row.shown = next;
  }
  loadStripCovers(strip, index); stripSnap(strip, el, stepIn(strip));
  searchSnap(ui.search.rows.indexOf(row), true);
}
function searchItemOf(el) {
  const kind = el.getAttribute('data-kind'), key = el.getAttribute('data-key');
  return kind === 'live' ? liveByKey(key) : getIndex(data[kind].items).byKey[key] || null;
}

/* ---------- text field using the TV keyboard (source setup only) ---------- */

function isTyping() {
  const el = document.activeElement;
  return !!(el && /INPUT|TEXTAREA/.test(el.tagName) && !el.readOnly);
}
function stopTyping(input, goToResults) {
  input.readOnly = true;
  if (goToResults) {
    const name = input.id === 'live-search' ? 'live-chans' : '@main';
    setTimeout(() => { if (!focusZone(name)) input.focus(); }, 60);
  }
}
function applySearch(input) {
  if (input.id === 'live-search') { ui.live.query = input.value; renderLiveList(false); }
  else { ui.vodState[ui.vod.kind].query = input.value; renderVod(false); }
}

/* ---------- source setup ---------- */

var splashAt = Date.now();

let splashGone = false;
// Splash screen: at least 1 s (no flicker), at most 3 s, while the catalogue loads behind it.
function hideSplash(now) {
  if (splashGone) return;
  const el = $('splash');
  if (!el) { splashGone = true; return; }
  const wait = now ? 0 : Math.max(0, 1000 - (Date.now() - splashAt));
  splashGone = true;
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => { el.classList.add('hidden'); }, 280);
  }, wait);
}

/* ---------- the list comes from the owner's portal (remote/) ----------
 * This TV has an identity of its own, made here: an id, a token and an ECDH key pair (P-256). The QR code shows
 * the id, a hash of the token and the public key: nothing in it is secret. When the owner pairs the TV, the
 * portal registers the token hash and answers with a public key of its own; from the two key pairs the TV and
 * the portal reach the same key, which only they know. Everything the portal sends to this TV is sealed with it.
 * The TV asks for its list when the app starts, comes back to the screen, once an hour, on "Recarregar lista",
 * and the moment the server rings (a WebSocket that carries no data, only "ask again").
 * A new list is tried before it is adopted. If something is playing in full screen, it waits for the video to
 * stop. If it does not open, the TV keeps the one it has and the portal is told why.
 * Only an answer that is certainly the server's (status and "mugar": 1) can mark this TV as not paired: a wrong
 * address, an outage or any other page never does, and the list on screen is kept in every case.
 */
const REMOTE_URL = 'https://mugar-remote.mugar-iptv.workers.dev';
const LS_REMOTE = 'mugarIptv.remote';   // per TV, never in a backup: it holds this TV's token and private key
let PAIR_POLL = 4000;     // while the code is on screen and the live connection is down, ask this often
let LIVE_PING = 25000;    // keep-alive on the live connection
let LIVE_RETRY = 1000;    // first wait before reconnecting; doubles up to a minute
let REMOTE_AGAIN = 60000;   // a new list whose server did not answer: tried again after this long, then less and less often (up to 15 times this)
const remote = { id: '', token: '', tokenHash: '', priv: null, pub: '', code: '', paired: false, listName: '', reported: 0, failed: 0, unauth: 0,
  busy: false, lastCheck: 0, note: '', ready: null, keys: {}, pending: null, live: null, liveTries: 0 };
// On the TV the app is not served from a web address and talks to REMOTE_URL. Opened from a development server
// (the tests), it talks only to a local test server the test names before the app starts, never to the real one.
function remoteBase() {
  let dev = false;
  try { dev = /^https?:$/.test(window.location.protocol); } catch (e) { /* no location */ }
  if (!dev) return REMOTE_URL;
  const local = String(window.MUGAR_TEST_REMOTE || '');
  return /^http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5}$/.test(local) ? local : '';
}
// The tests open a list by naming it in the page address; their server hands it to the page as
// window.MUGAR_TEST_LIST. Only on a development server: on the TV no list ever comes from the page address.
function testList() {
  let dev = false;
  try { dev = /^https?:$/.test(window.location.protocol); } catch (e) { /* no location */ }
  return dev && typeof window.MUGAR_TEST_LIST === 'string' ? window.MUGAR_TEST_LIST : '';
}
function remoteOk() { return !!(remoteBase() && window.crypto && crypto.subtle && crypto.getRandomValues && window.TextEncoder); }
function b64u(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64u(text) {
  const raw = atob(String(text).replace(/-/g, '+').replace(/_/g, '/')), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
const sha256Bytes = text => crypto.subtle.digest('SHA-256', typeof text === 'string' ? new TextEncoder().encode(text) : text).then(b => new Uint8Array(b));
function remoteSave() {
  saveJson(LS_REMOTE, { v: 2, id: remote.id, token: remote.token, priv: remote.priv, pub: remote.pub, paired: remote.paired, listName: remote.listName, reported: remote.reported, sentExp: remote.sentExp });
}
async function remoteNew() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  remote.id = b64u(crypto.getRandomValues(new Uint8Array(16)));
  remote.token = b64u(crypto.getRandomValues(new Uint8Array(32)));
  remote.priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
  remote.pub = b64u(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  remote.paired = false; remote.listName = ''; remote.reported = 0; remote.failed = 0; remote.unauth = 0; remote.keys = {};
  await remoteDerived();
  remoteSave();
  audit('lista', 'nova identidade para parear');
}
async function remoteDerived() {
  remote.tokenHash = b64u((await sha256Bytes(remote.token)).slice(0, 16));
  const h = Array.from(await sha256Bytes(unb64u(remote.pub))).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  remote.code = h.slice(0, 4) + '-' + h.slice(4, 8);
}
// Resolves once this TV has its identity (made on first use, kept for good).
function remoteLoad() {
  if (!remoteOk()) return Promise.resolve(false);
  if (!remote.ready) {
    remote.ready = (async () => {
      const saved = loadJson(LS_REMOTE, null);
      if (saved && saved.v === 2 && /^[A-Za-z0-9_-]{22}$/.test(saved.id || '') && /^[A-Za-z0-9_-]{43}$/.test(saved.token || '') && saved.priv && /^[A-Za-z0-9_-]{87}$/.test(saved.pub || '')) {
        remote.id = saved.id; remote.token = saved.token; remote.priv = saved.priv; remote.pub = saved.pub; remote.paired = !!saved.paired;
        remote.listName = String(saved.listName || ''); remote.reported = +saved.reported || 0;   // a list refused before is tried once more at each start
        remote.sentExp = typeof saved.sentExp === 'number' ? saved.sentExp : undefined;
        await remoteDerived();
      } else await remoteNew();
      return true;
    })().catch(error => { remote.ready = null; audit('lista', 'sem identidade para parear: ' + error.message); return false; });
  }
  return remote.ready;
}
// The key shared with the portal, from our private key and the public key the portal left for us.
function remoteKey(pairPub) {
  if (!remote.keys[pairPub]) {
    remote.keys = {};
    remote.keys[pairPub] = (async () => {
      const mine = await crypto.subtle.importKey('jwk', remote.priv, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
      const theirs = await crypto.subtle.importKey('raw', unb64u(pairPub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, mine, 256);
      const hkdf = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('mugar-pair-v2'), info: new TextEncoder().encode('tv|' + remote.id) }, hkdf, 256);
      return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']);
    })();
    remote.keys[pairPub].catch(() => { remote.keys = {}; });
  }
  return remote.keys[pairPub];
}
async function remoteOpen(text, pairPub) {
  const all = unb64u(text), key = await remoteKey(pairPub);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12))));
}
function remoteCall(action, body) {
  return fetchT(remoteBase() + '/api/device/' + action, 10000, { method: 'POST', cache: 'no-store',
    headers: { Authorization: 'Bearer ' + remote.token, 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ id: remote.id }, body)) });
}
async function remoteReport(status) {
  try {
    if (!remote.pairPub) return false;
    const key = await remoteKey(remote.pairPub), iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(Object.assign({ app: VERSION }, status)))));
    const all = new Uint8Array(12 + data.length); all.set(iv); all.set(data, 12);
    const res = await remoteCall('status', { status: b64u(all) });
    return res.ok;
  } catch (e) { return false; }
}
// Tells the portal, once per version of the list, that this TV is showing it (with what it found in it).
function remoteReportLoaded(at) {
  if (remote.reported === at) return;
  clearInterval(timers.remoteReport);
  let waited = 0, told = false;
  timers.remoteReport = setInterval(() => {
    waited += 2000;
    const loaded = hasContent() && (data.source && data.source.type === 'xtream' ? data.movies.loaded && data.series.loaded : true);
    if (!loaded && (told || waited < 90000)) return;
    // late: what there is so far goes now, and the whole of it when it comes
    if (loaded) { clearInterval(timers.remoteReport); timers.remoteReport = null; } else told = true;
    const status = hasContent() ? remoteLoadedStatus(at) : { for: at, ok: false, error: 'a lista não carregou na TV' };
    remoteReport(status).then(sent => { if (sent && loaded) { remote.reported = at; remote.sentExp = status.exp; remoteSave(); } });
  }, 2000);
}
function remoteLoadedStatus(at) {
  return { for: at, ok: true, live: data.live.items.length, movies: data.movies.items.length, series: data.series.items.length, exp: accountExp() };
}
// When the provider's account ends, in seconds (0: no end date); undefined for a list without an account (M3U).
function accountExp() {
  const a = data.account;
  if (!a) return undefined;
  const at = +a.exp_date;
  return at > 0 ? at : 0;
}
// The account is read again every hour: a renewal (or a new end date) reaches the portal without a new list.
function remoteExpiryCheck() {
  if (!remote.paired || !remote.reported || !hasContent() || timers.remoteReport) return;   // (a report on its way carries it)
  const exp = accountExp();
  if (exp === undefined || exp === remote.sentExp) return;
  remoteReport(remoteLoadedStatus(remote.reported)).then(sent => { if (sent) { remote.sentExp = exp; remoteSave(); } });
}
// Does this address answer like a list? Resolves to what went wrong (never the address itself), '' when it does; `passing`
// when it may be gone in a minute (no answer, an error of the server): such a list is tried again by itself.
async function remoteProbe(url) {
  const xt = P.parseXtreamUrl(url), said = (problem, passing) => ({ problem, passing: !!passing });
  const refused = res => said('o servidor da lista respondeu ' + res.status, res.status >= 500 || res.status === 408 || res.status === 429);
  try {
    if (xt) {
      const res = await fetchT(xt.base + '/player_api.php?username=' + encodeURIComponent(xt.username) + '&password=' + encodeURIComponent(xt.password), 20000);
      if (!res.ok) return refused(res);
      const info = res.json();
      const auth = info && info.user_info ? info.user_info.auth : 0;
      return said(String(auth) === '1' ? '' : 'usuário ou senha não aceitos pelo provedor');
    }
    const res = await fetchT(url, 60000, null, 65536);   // its first lines tell; the whole file comes when it is opened
    if (!res.ok) return refused(res);
    return said(res.text().includes('#EXTINF') ? '' : 'o endereço não respondeu uma lista');
  } catch (e) { return said('o servidor da lista não respondeu', true); }
}
/*
 * What the user built belongs to a list, and a list is its server and account (LIST_ID). When the provider changes its address,
 * or the owner gets another account on the same server, the numbers of the channels and titles are the same ones: a list that is
 * new to this TV then starts with what the user has in the one in use. Another provider starts from nothing.
 */
function carryOver(url) {
  try {
    const now = P.parseXtreamUrl(localStorage.getItem(LS_URL) || ''), next = P.parseXtreamUrl(url), id = listIdOf(url);
    if (!now || !next || id === LIST_ID || LIST_KEYS.some(base => localStorage.getItem(listKey(base, id)) !== null)) return;
    if (new URL(now.base).hostname !== new URL(next.base).hostname && !(now.username === next.username && now.password === next.password)) return;
    LIST_KEYS.forEach(base => { const kept = localStorage.getItem(listKey(base)); if (kept !== null) localStorage.setItem(listKey(base, id), kept); });
  } catch (e) { /* storage full or unavailable: the list starts from nothing */ }
}
// A list ready to be adopted: now, or when the video in full screen stops.
function remoteAdopt(url, at) {
  if (player.item && player.full) {
    if (!remote.pending || remote.pending.at !== at) {
      remote.pending = { url, at };
      toast('Lista nova recebida · troca quando o vídeo parar', 6000);
      remoteReport({ for: at, ok: true, pending: true });
    }
    clearInterval(timers.remotePending);
    timers.remotePending = setInterval(() => {
      if (!remote.pending) { clearInterval(timers.remotePending); return; }
      if (!(player.item && player.full)) { const p = remote.pending; remote.pending = null; clearInterval(timers.remotePending); remoteAdopt(p.url, p.at); }
    }, 2000);
    return 'pending';
  }
  remote.pending = null;
  carryOver(url);
  try { localStorage.setItem(LS_URL, url); localStorage.removeItem(LS_TEXT); } catch (e) { return 'failed'; }
  remote.failed = 0; remote.note = ''; remoteSave();
  // the list in use changes: everything is read again for it
  toast('Lista nova recebida · abrindo…');
  try { stopVideo(); } catch (e) { /* nothing playing */ }
  liveClose();
  setTimeout(() => { window.location.reload(); }, 800);
  return 'reload';
}
/*
 * Asks the portal which list this TV is to use. Resolves to what happened: 'unpaired', 'nolist', 'same',
 * 'failed' (a new list that does not open), 'pending' (waits for the video to stop), 'reload' (a new list
 * adopted: the app starts again), 'offline', 'busy' or 'unsupported'.
 */
async function remoteCheck(manual) {
  if (!(await remoteLoad())) return 'unsupported';
  if (remote.busy) return 'busy';
  remote.busy = true;
  const wasPaired = remote.paired;
  let result;
  try {
    const res = await remoteCall('check', {});
    let body = null;
    try { body = res.json(); } catch (e) { body = null; }
    const ours = !!body && body.mugar === 1;
    if (ours && res.status === 404 && body.paired === false) {
      remote.unauth = 0; remote.paired = false; remote.listName = ''; remote.pairPub = ''; remoteSave(); result = 'unpaired';
    } else if (ours && res.status === 401) {
      // the server holds this id for another token: this identity is unusable. Twice in a row, start a new one.
      if (++remote.unauth >= 2) { await remoteNew(); result = 'unpaired'; } else result = 'offline';
    } else if (!ours || !res.ok || body.paired !== true) result = 'offline';
    else {
      remote.unauth = 0; remote.paired = true; remote.pairPub = body.pub || '';
      if (!body.payload || !body.pub) { remote.listName = ''; remoteSave(); result = 'nolist'; }
      else {
        const list = await remoteOpen(body.payload, body.pub), url = String(list.url || '').trim();
        remote.listName = String(list.name || '').slice(0, 60);
        let current;
        try { current = localStorage.getItem(LS_URL) || ''; } catch (e) { current = ''; }
        if (url === current) { remote.pending = null; remoteSave(); remoteReportLoaded(body.at); result = 'same'; }
        else if (remote.pending && remote.pending.at === body.at) result = 'pending';
        else if (remote.failed === body.at && !manual && !(remote.next && Date.now() >= remote.next)) { remoteSave(); result = 'failed'; }
        else {
          remote.note = 'Lista nova recebida: testando…'; remotePaint();
          const { problem, passing } = await remoteProbe(url);
          if (problem) {
            remote.tries = remote.failed === body.at ? remote.tries + 1 : 1;
            const wait = Math.min(REMOTE_AGAIN * remote.tries, REMOTE_AGAIN * 15);
            remote.failed = body.at; remote.next = passing ? Date.now() + wait - 500 : 0; remoteSave();
            remote.note = 'A lista nova não abriu: ' + problem + '.' + (passing ? ' Vou tentar de novo sozinho.' : '');
            clearTimeout(timers.remoteAgain);
            if (passing) timers.remoteAgain = setTimeout(() => remoteCheck(false), wait);
            audit('lista', 'lista nova recusada: ' + problem);
            await remoteReport({ for: body.at, ok: false, error: problem + (passing ? '; ela vai tentar de novo sozinha' : '') });
            result = 'failed';
          } else result = remoteAdopt(url, body.at);
        }
      }
    }
  } catch (e) { result = 'offline'; }
  remote.busy = false; remote.lastCheck = Date.now();
  if (result !== 'failed') remote.note = result === 'offline' ? 'Sem resposta do servidor de controle.' : '';
  remotePaint(); renderSettings();
  if (wasPaired !== remote.paired && result !== 'reload') liveConnect();   // paired or unpaired: the live connection changes role
  return result;
}
function remoteDue() { if (Date.now() - remote.lastCheck > 30000) remoteCheck(false); }

/* the live connection: a doorbell from the server. It carries no data; on "check", the TV asks over HTTPS. */
function liveClose() {
  clearTimeout(timers.liveRetry);
  const me = remote.live;
  remote.live = null;
  if (me) { clearInterval(me.ping); try { me.ws.close(); } catch (e) { /* gone */ } }
}
function liveConnect() {
  liveClose();
  if (!remoteOk() || !remote.id || document.hidden || !window.WebSocket) return;
  let ws;
  try { ws = new WebSocket(remoteBase().replace(/^http/, 'ws') + '/api/live', ['mugar.v1', remote.paired ? 'tv.' + remote.id + '.' + remote.token : 'wait.' + remote.id]); } catch (e) { liveRetry(); return; }
  const me = { ws, ping: 0, open: false, alive: Date.now() };
  remote.live = me;
  ws.onopen = () => {
    me.open = true; remote.liveTries = 0;
    me.ping = setInterval(() => {
      if (Date.now() - me.alive > LIVE_PING * 3) { try { ws.close(); } catch (e) { /* gone */ } return; }
      try { ws.send('ping'); } catch (e) { /* closing */ }
    }, LIVE_PING);
    remoteDue();   // a ring may have been missed while it was closed
  };
  ws.onmessage = event => {
    me.alive = Date.now();
    if (event.data === 'pong') return;
    let msg;
    try { msg = JSON.parse(event.data); } catch (e) { return; }
    if (msg && msg.t === 'check') remoteCheck(false);
    if (msg && msg.t === 'reload') remoteRestart();
  };
  ws.onclose = () => {
    clearInterval(me.ping);
    if (remote.live !== me) return;
    remote.live = null;
    liveRetry();
  };
}
// The owner asked, from the portal, for the app to start again (a stuck TV, or to read the list again now).
function remoteRestart() {
  audit('lista', 'recarregado pelo portal');
  try { stopVideo(); } catch (e) { /* nothing playing */ }
  try { backupWrite(); } catch (e) { /* the copy is written again later */ }
  liveClose();
  setTimeout(() => window.location.reload(), 300);
}
function liveRetry() {
  clearTimeout(timers.liveRetry);
  if (document.hidden || !remoteOk()) return;
  remote.liveTries = Math.min(remote.liveTries + 1, 6);
  timers.liveRetry = setTimeout(liveConnect, Math.min(60000, LIVE_RETRY * Math.pow(2, remote.liveTries)));
}
const liveOpen = () => !!(remote.live && remote.live.open);

// The pairing screen. The code holds nothing secret; it is shown only while the TV is not paired.
function remotePaint() {
  if ($('setup').classList.contains('hidden')) return;
  const ok = remoteOk(), showCode = ok && !!remote.id && !remote.paired, has = hasContent();
  $('pair-code').classList.toggle('hidden', !showCode);
  $('pair-steps').classList.toggle('hidden', !showCode);
  $('pair-short').textContent = remote.code ? 'Código desta TV: ' + remote.code : '';
  $('pair-title').textContent = !ok ? 'Esta TV não consegue parear' : showCode ? 'Conecte esta TV' : has ? 'Controle pelo celular' : 'TV pareada';
  $('pair-state').textContent = !remoteBase() ? 'Este app foi montado sem o endereço do portal.'
    : !ok ? 'Falta nesta TV um recurso de cifra que o pareamento exige.'
    : !remote.id ? 'Preparando…'
    : remote.note ? remote.note
    : showCode ? 'Aguardando o pareamento…'
    : remote.listName ? 'Esta TV está pareada. Lista: ' + remote.listName + '.'
    : 'Esta TV está pareada. Agora escolha a lista dela no portal.';
  $('btn-cancel-setup').classList.toggle('hidden', !has);
  $('setup').classList.toggle('solo', !has);   // with no list there is nothing behind it worth showing
  if (showCode && $('pair-qr').__for !== remote.id) {
    const qr = window.MugarQR.encode(remoteBase() + '/#p=' + remote.id + '.' + remote.tokenHash + '.' + remote.pub), canvas = $('pair-qr');
    canvas.__for = remote.id;
    if (qr) {
      const cell = Math.floor(canvas.width / (qr.size + 8)), pad = Math.floor((canvas.width - cell * qr.size) / 2), pen = canvas.getContext('2d');
      pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.fillStyle = '#000';
      for (let r = 0; r < qr.size; r++) for (let c = 0; c < qr.size; c++) if (qr.dark(r, c)) pen.fillRect(pad + c * cell, pad + r * cell, cell, cell);
    }
  }
}
function showSetup() {
  hideSplash();
  $('setup').classList.remove('hidden');
  $('setup-error').classList.add('hidden');
  remotePaint();
  remoteLoad().then(() => { remotePaint(); if (!remote.live) liveConnect(); });
  // while it waits for the owner (to pair, or to choose a list): the live connection, or asking every few seconds
  clearInterval(timers.pairPoll);
  let last = 0;
  timers.pairPoll = setInterval(() => {
    if ($('setup').classList.contains('hidden')) { clearInterval(timers.pairPoll); return; }
    if (hasContent() && remote.paired) return;
    if (Date.now() - last < (liveOpen() ? 30000 : PAIR_POLL)) return;
    last = Date.now();
    remoteCheck(false);   // (a list that did not open is tried again by openAgain)
  }, 1000);
  setTimeout(() => { if (!$('setup').classList.contains('hidden')) $('btn-pair-check').focus(); }, 50);
}
function hideSetup() {
  if ($('setup').classList.contains('hidden')) return;
  $('setup').classList.add('hidden');
  clearInterval(timers.pairPoll);
  focusDefault();
}
function showSetupError(message) {
  if ($('setup').classList.contains('hidden')) showSetup();
  $('setup-error').textContent = message;
  $('setup-error').classList.remove('hidden');
}
function hasContent() { return data.live.items.length || data.movies.items.length || data.series.items.length; }

function reloadPlaylist() {
  const url = localStorage.getItem(LS_URL);
  const text = localStorage.getItem(LS_TEXT);
  if (url) openSource(url, true);
  else if (text) {
    try { loadM3uText(text, 'lista salva nesta TV'); } catch (e) { showSetupError(e.message); }
  } else showSetup();
}
// "Recarregar lista" and the pairing screen's button: first what the portal says, then the list itself.
function remoteReload() {
  remote.note = 'Verificando…'; remotePaint();
  return remoteCheck(true).then(result => {
    if (result === 'reload') return;
    const saved = !!localStorage.getItem(LS_URL) || !!localStorage.getItem(LS_TEXT);
    if (saved && (result !== 'failed' || !hasContent())) reloadPlaylist();
    else remotePaint();
  });
}

/* ---------- remote control ---------- */

const KEY = {
  LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13,
  BACK: 10009, ESC: 27,
  CH_UP: 427, CH_DOWN: 428,
  PLAY: 415, PAUSE: 19, PLAY_PAUSE: 10252, STOP: 413, FF: 417, RW: 412, TRACK_PREV: 10232, TRACK_NEXT: 10233,
  IME_DONE: 65376, IME_CANCEL: 65385
};
const DIRS = {};DIRS[KEY.LEFT] = 'left';DIRS[KEY.RIGHT] = 'right';DIRS[KEY.UP] = 'up';DIRS[KEY.DOWN] = 'down';

const ok = { down: false, long: false, timer: null, target: null };

// OK is handled on keyup so that a long press (650 ms) can mean "favourite" instead.
// Is this key being held? Some TVs send a held key as a run of key-downs that nothing marks as repeats (event.repeat stays
// false): the same key down again, with no key-up in between and soon after the last one, is the same press.
const HELD_PAUSE = 1000;
const held = { code: 0, at: 0 };
function isHeld(event) {
  const now = Date.now(), again = held.code === event.keyCode && now - held.at < HELD_PAUSE;
  held.code = event.keyCode; held.at = now;
  return !!event.repeat || again;
}
function onKeyDown(event) {
  const code = event.keyCode;
  keyRepeat = isHeld(event);
  ui.lastKey = Date.now();
  if (ui.saver) {
    event.preventDefault(); hideSaver(); ok.down = false; ok.long = true; ui.lastKey = Date.now();
    return;
  }
  if (ui.confirm) {
    event.preventDefault();
    if (code === KEY.LEFT || code === KEY.RIGHT) { ui.confirm.at = Math.max(0, Math.min(ui.confirm.onLast ? 2 : 1, ui.confirm.at + (code === KEY.RIGHT ? 1 : -1))); drawConfirm(); }
    else if (code === KEY.ENTER) { if (!keyRepeat && ui.confirm.armed) { ok.down = false; ok.long = true; answerConfirm(ui.confirm.at); } }
    else if (code === KEY.BACK || code === KEY.ESC) answerConfirm(-1);
    return;
  }
  if (ui.reminder && (code === KEY.UP || code === KEY.DOWN) && ui.reminder.length > 1) {
    event.preventDefault();
    moveReminder(code === KEY.UP ? -1 : 1);
    return;
  }
  if (ui.reminder && (code === KEY.LEFT || code === KEY.RIGHT)) {
    event.preventDefault();
    pickReminderButton(code === KEY.RIGHT);
    return;
  }
  if (ui.reminder && (code === KEY.ENTER || code === KEY.BACK || code === KEY.ESC)) {
    event.preventDefault();
    ok.down = false; ok.long = true;
    if (code === KEY.ENTER && ui.remYes !== false) acceptReminder(); else dismissReminder();
    return;
  }
  const setupOpen = !$('setup').classList.contains('hidden');

  if (isTyping()) {
    const input = document.activeElement;
    const inSetup = setupOpen;
    if (code === KEY.IME_DONE || code === KEY.ENTER) {
      if (input.tagName === 'TEXTAREA' && code === KEY.ENTER) return;
      event.preventDefault();
      if (inSetup) { input.blur(); $('btn-pair-check').focus(); }
      else { applySearch(input); stopTyping(input, true); }
    } else if (code === KEY.IME_CANCEL || code === KEY.BACK || code === KEY.ESC) {
      event.preventDefault();
      if (inSetup) { input.blur(); $('btn-pair-check').focus(); }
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
    if (ok.down || keyRepeat) return;
    if (player.full && player.failed) {
      ok.down = true; ok.long = true;
      playItem(player.item, { full: true, list: player.list });
      return;
    }
    if (player.full && ui.next && ui.overlay !== 'menu' && !$('up-next').contains(document.activeElement)) $('un-act').firstElementChild.focus();
    if (player.full && ui.overlay !== 'menu' && !ui.next) {
      ok.down = true; ok.long = true; showOverlay('menu');
      // film or episode: OK over the video pauses and shows the bar (OK again continues); Down shows the bar without pausing
      if (player.item && player.item.kind !== 'live' && !player.paused) togglePause();
      return;
    }
    ok.down = true; ok.long = false; ok.target = document.activeElement;
    ok.timer = setTimeout(() => { ok.long = true; longPress(ok.target); }, 650);
    return;
  }

  if (!$('diag').classList.contains('hidden')) {
    event.preventDefault();
    const box = $('diag-body').classList.contains('hidden') ? $('audit-body') : $('diag-body');
    if (code === KEY.UP) box.scrollTop -= 240;
    else if (code === KEY.DOWN) box.scrollTop += 240;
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
    const typed = (code >= 48 && code <= 57) ? String(code - 48) : ((code >= 96 && code <= 105) ? String(code - 96)
      : ((code >= 65 && code <= 90) ? String.fromCharCode(code + 32) : (code === 32 ? 'space' : (code === 8 ? 'del' : ''))));
    if (typed) { event.preventDefault(); searchKey(typed); return; }
  }

  if (DIRS[code]) { event.preventDefault(); move(DIRS[code]); return; }

  switch (code) {
    case KEY.BACK: case KEY.ESC:
      event.preventDefault(); goBack(); break;
    case KEY.PLAY: case KEY.PAUSE: case KEY.PLAY_PAUSE:
      event.preventDefault(); if (!keyRepeat) togglePause(); break;
    case KEY.STOP:
      event.preventDefault(); if (player.item) stopVideo(); break;
    case KEY.CH_UP: case KEY.CH_DOWN:
      event.preventDefault(); move(code === KEY.CH_UP ? 'down' : 'up'); break;
  }
}

function onKeyUp(event) {
  held.code = 0;
  if (ui.confirm && event.keyCode === KEY.ENTER) ui.confirm.armed = true;
  if (event.keyCode !== KEY.ENTER || !ok.down) return;
  event.preventDefault();
  clearTimeout(ok.timer);
  const wasLong = ok.long, target = ok.target;
  ok.down = false; ok.long = false; ok.target = null;
  if (!wasLong && target && target === document.activeElement) activate(target);
}

function onFullscreenKey(event, code) {
  const live = player.item && player.item.kind === 'live';
  if (ui.overlay === 'menu') {
    showOverlayKeepAlive();
    const onBar = document.activeElement === $('pbar');
    if (onBar && !live && (code === KEY.LEFT || code === KEY.RIGHT)) {
      event.preventDefault(); scrub(code === KEY.LEFT ? -1 : 1); return;
    }
    if (DIRS[code]) {
      event.preventDefault();
      if (player.seekPending !== null) commitSeek();
      // Up on the top row or Down on the bottom row, with nowhere left to go: the bar goes away (as Back does).
      // Never with a panel open, and never from a held key (the next repeat would change channel).
      const before = document.activeElement, vertical = code === KEY.UP || code === KEY.DOWN;
      move(DIRS[code]);
      if (vertical && !ui.panel && !keyRepeat && document.activeElement === before && ui.overlay === 'menu') hideOverlay();
      return;
    }
    if (code === KEY.BACK || code === KEY.ESC) {
      event.preventDefault();
      if (player.seekPending !== null) cancelSeek();
      else if (ui.panel === 'seasons') openEpisodesPanel(ui.panelSeason);
      else if (ui.panel) { const id = ui.panel; closePanel(); focusMenu(id); }
      else hideOverlay();
      return;
    }
  } else if (ui.next && DIRS[code]) {
    event.preventDefault();
    if (ui.next.kind === 'ep' && !ui.nextHeld) { ui.nextHeld = true; updateUpNext(); }
    if ($('up-next').contains(document.activeElement)) move(DIRS[code]); else $('un-act').firstElementChild.focus();
    return;
  } else {
    switch (code) {
      case KEY.BACK: case KEY.ESC: case KEY.STOP:
        event.preventDefault();
        if (ui.next && code !== KEY.STOP) dismissUpNext(); else exitFullscreen();
        return;
      case KEY.UP: event.preventDefault(); if (live) zap(-1); else showOverlay('menu'); return;
      case KEY.DOWN: event.preventDefault(); if (live) zap(1); else showOverlay('menu'); return;
      case KEY.LEFT: event.preventDefault(); if (live) lastChannel(); else scrub(-1); return;
      case KEY.RIGHT: event.preventDefault(); if (live) openChannelPanel(); else scrub(1); return;
    }
  }
  switch (code) {
    case KEY.CH_UP: event.preventDefault(); if (live) zap(1); break;
    case KEY.CH_DOWN: event.preventDefault(); if (live) zap(-1); break;
    case KEY.PLAY: case KEY.PAUSE: case KEY.PLAY_PAUSE: event.preventDefault(); if (!keyRepeat) togglePause(); break;
    case KEY.FF: event.preventDefault(); scrub(1, 30000); break;
    case KEY.RW: event.preventDefault(); scrub(-1, 30000); break;
    case KEY.STOP: event.preventDefault(); exitFullscreen(); break;
    // "next / previous" of the on-screen media keys: channel when live, episode in a series (one for each press: an episode
    // opens at once, so a held key would open one stream after another)
    case KEY.TRACK_NEXT: event.preventDefault(); if (live) zap(1); else if (!keyRepeat) stepEpisode(1); break;
    case KEY.TRACK_PREV: event.preventDefault(); if (live) zap(-1); else if (!keyRepeat) stepEpisode(-1); break;
  }
}
function stepEpisode(direction) {
  const item = player.item;
  if (!item || item.kind !== 'episode') return;
  if (direction > 0) { const next = nextEpisodeOf(item); if (next) { askedNext(item); playEpisode(next.season, next.index, 0); } else toast('Este é o último episódio.'); return; }
  if (item.index > 0) playEpisode(item.season, item.index - 1, 0); else toast('Este é o primeiro episódio da temporada.');
}

/*
 * Left in fullscreen: back to the previous channel, in the quality it was playing
 * (pressing again toggles between the two). Only channels that actually started
 * count, so a channel that never opened is never the target.
 */
function lastChannel() {
  const cur = player.item, good = ui.goodLive;
  const target = good && cur && good.key === cur.key ? ui.prevLive : good;
  const prev = target && liveByKey(target.key);
  if (!prev || prev === cur || prev.adult && !ui.adultUnlocked) { toast('Ainda não há canal anterior.'); return; }
  if (prev.variants) {
    for (let n = 0; n < prev.variants.length; n++) if (prev.variants[n].item.key === target.v) { prev.sel = n; break; }
  }
  playItem(prev, { full: true, list: player.list && player.list.includes(prev) ? player.list : ui.live.list });
}

// Right in fullscreen: side strip with the channels of the current list, over the video.
function openChannelPanel() {
  const item = player.item, list = player.list || [];
  if (!item || !list.length) return;
  const at = Math.max(0, list.indexOf(item));
  const from = Math.max(0, Math.min(at - 30, list.length - 80)), to = Math.min(list.length, from + 80);
  showOverlay('menu');
  const now = Date.now();
  openPanel('chans', 'Canais · ' + fmt(list.length), list.slice(from, to).map(c => {
    const e = epgOf(c);
    const prog = e && e.now && e.now.stop > now ? e.now.title : '';
    return '<button class="panel-item chan-pick' + (c === item ? ' active' : '') + '" data-focusable data-chan="' + escapeHtml(c.key) + '">' +
      '<span class="n">' + escapeHtml(c.name) + '</span>' + (prog ? '<span class="p">' + escapeHtml(prog) + '</span>' : '') + '</button>';
  }).join(''));
  const cur = $('panel-body').querySelector('.active');
  panelRows(PCHAN_PITCH);
  if (cur) { panelCentre(cur); cur.focus({ preventScroll: true }); }
}
// A list over the video shows whole rows only, with the arrows that say there is more.
function panelRows(pitch) { fitRows($('panel-body'), pitch, ['pep-up', 'pep-down'], false, true); }
function panelCentre(row) {
  const box = $('panel-body'), n = box.children.length, at = Array.prototype.indexOf.call(box.children, row);
  box.__first = Math.max(0, Math.min(at - Math.floor(box.__rows / 2), n - box.__rows));
  snapRows(box, at, box.__pitch);
}
function goBack() {
  if (ui.detail) {
    if (backShow()) return;
    if (!backDetail()) closeDetail();
    return;
  }
  if (ui.search) { searchBack(); return; }
  const zone = zoneOf(document.activeElement);
  const name = zone ? zoneName(zone) : '';
  if (name === 'guide' || (ui.guide && !ui.guide.list.length)) { closeGuide(); return; }
  if (name === 'set-card' && $(ui.setId)) { ui.remAll = 0; focusEl($(ui.setId)); showSetCard(ui.setId); return; }
  if ((name === 'live-quals' || name === 'live-preview' || name === 'live-next') && focusZone('live-chans')) return;
  if (name === 'live-chans' || name === 'live-search') {
    if (ui.live.query) { ui.live.query = ''; $('live-search').value = ''; renderLiveList(false); focusZone('live-chans'); return; }
    if (name === 'live-chans') { $('live-search').focus(); return; }
    if (focusZone('live-cats')) return;
  }
  if (name === 'vod-grid' || name === 'vod-search' || name === 'vod-filter' || name.indexOf('rail-') === 0) {
    const st = ui.vodState[ui.vod.kind];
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
    const tab = document.querySelector('.tab.active');
    if (tab) { tab.focus(); return; }
  }
  const now = Date.now();
  if (now - ui.lastBack < 2500) { exitApp(); return; }
  ui.lastBack = now;
  toast('Pressione Voltar de novo para sair');
}

// What changed since the last copy goes into it before the app closes (the copy is what comes back after an update); a store
// that does not answer holds nothing up.
function exitApp() {
  try { stopVideo(); } catch (e) { /* nothing playing */ }
  let gone = false;
  const go = () => {
    if (gone) return;
    gone = true;
    try { window.tizen.application.getCurrentApplication().exit(); } catch (e) { /* not on a TV */ }
  };
  if (!backup.dirty) { go(); return; }
  setTimeout(go, 1500);
  backupWrite().then(go, go);
}

/*
 * Keys beyond arrows, OK and Back reach the app only if it asks for them, and asking needs the
 * tv.inputdevice privilege in config.xml (without it every request is refused and, for example, the
 * play/pause button only opens the TV's own on-screen media keys, which then do nothing here).
 * Each key is asked for on its own, and only if this TV has it: one refusal must not lose the others.
 * ui.keys keeps what was granted, shown in "Dados do provedor".
 */
const REMOTE_KEYS = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
  'MediaTrackNext', 'MediaTrackPrevious', 'ChannelUp', 'ChannelDown'];
function registerRemoteKeys() {
  ui.keys = { ok: [], no: [], error: '' };
  try {
    const dev = window.tizen && window.tizen.tvinputdevice;
    if (!dev) { ui.keys.error = 'fora da TV'; return; }
    const has = {};
    dev.getSupportedKeys().forEach(k => { has[k.name] = true; });
    REMOTE_KEYS.forEach(name => {
      if (!has[name]) { ui.keys.no.push(name); return; }
      try { dev.registerKey(name); ui.keys.ok.push(name); } catch (e) { ui.keys.no.push(name); ui.keys.error = String(e && e.name || e); }
    });
  } catch (e) { ui.keys.error = String(e && e.name || e); }
}

/* ---------- UI wiring ---------- */

/*
 * Images written with data-auto look after themselves through these two
 * listeners (error and load do not bubble, so they are captured): a broken
 * image retries its full-size address once and is then removed, showing the
 * text under it. Markup therefore carries no inline handlers.
 */
function bindImages() {
  document.addEventListener('error', event => {
    const img = event.target;
    if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-auto')) return;
    const full = webUrl(img.getAttribute('data-full'));
    if (full) { img.removeAttribute('data-full'); img.src = full; } else dropPicture(img);
  }, true);
  document.addEventListener('load', event => {
    const img = event.target;
    if (!img || img.tagName !== 'IMG') return;
    // imgur's "removed" picture is never shown, wherever the image is (lists, title page, fullscreen)
    if (logoGone(img) && (img.getAttribute('data-auto') === 'gone' || isImgurHost(img.currentSrc || img.src))) { if (img.hasAttribute('data-auto')) dropPicture(img); else img.style.display = 'none'; }
    else if (img.hasAttribute('data-auto')) img.classList.add('ok');   // shown only once it has really loaded: no broken-picture flash
  }, true);
}
function bindUi() {
  bindImages();

  const guard = fn => event => {
    try { fn(event); }
    catch (e) { clearTimeout(ok.timer); ok.down = false; ok.long = false; ok.target = null; ui.lastError = String(e && e.message || e); audit('interno', ui.lastError); }
  };
  document.addEventListener('keydown', guard(onKeyDown));
  document.addEventListener('keyup', guard(onKeyUp));
  window.addEventListener('error', e => { ui.lastError = String(e && e.message || 'erro'); audit('interno', ui.lastError); });
  window.addEventListener('unhandledrejection', e => { ui.lastError = String(e && e.reason && e.reason.message || e.reason || 'erro'); if (e.preventDefault) e.preventDefault(); });

  window.addEventListener('online', () => {
    if (ui.retryNow && ui.retryKey) setTimeout(() => { if (ui.retryNow) ui.retryNow(); }, 1500);
    openSoon();
    if (refreshDue() || ui.refreshFailed) setTimeout(refreshCatalog, 5000);
    warmGuide(2500);
    setTimeout(() => { const it = ui.focusedLive; if (it && ui.tab === 'live' && !ui.guide && !player.full && !epgOf(it)) showLiveInfo(it); }, 2500);   // its programme did not come either
  });

  setInterval(() => {
    if (document.hidden || player.full || ui.search || ui.detail) return;
    const el = document.activeElement;
    if ((!el || el === document.body) && $('setup').classList.contains('hidden') && $('splash').classList.contains('hidden')) focusDefault();
  }, 4000);
  document.addEventListener('focusin', onFocusIn);

  document.addEventListener('click', event => {
    if (event.detail === 0) return;
    let el = event.target;
    while (el && el !== document.body && !(el.hasAttribute && el.hasAttribute('data-focusable'))) el = el.parentNode;
    if (el && el !== document.body && zoneOf(el)) { el.focus(); activate(el, true); }
  });

  ['live-search', 'vod-search'].forEach(id => {
    const input = $(id);
    input.readOnly = true;
    input.addEventListener('input', () => {
      clearTimeout(timers.search);
      timers.search = setTimeout(() => { applySearch(input); }, 260);
    });
    input.addEventListener('blur', () => { input.readOnly = true; });
  });

  $('set-sort').addEventListener('click', () => {
    settings.sort = settings.sort === 'az' ? 'list' : 'az';
    saveSettings(); renderSettings();
  });
  applyUiScale();
  saveReminders();
  $('set-remind').addEventListener('click', () => {
    if (!reminders.length) { toast('Nenhum lembrete. Crie um com OK num programa de "A seguir".'); return; }
    showSetCard('set-remind');
    focusZone('set-card');
  });
  $('set-card').addEventListener('click', event => {
    let el = event.target;
    while (el && el !== event.currentTarget && !(el.getAttribute && el.getAttribute('data-act'))) el = el.parentNode;
    if (el && el !== event.currentTarget) setCardAct(el);
  });
  $('set-account').addEventListener('click', () => { showSetCard('set-account'); });
  $('set-keys').addEventListener('click', () => { showSetCard('set-keys'); });
  setTimeout(() => { hideSplash(true); }, Math.max(0, 3000 - 280 - (Date.now() - splashAt)));
  $('set-scale').addEventListener('click', () => {
    settings.uiScale = ((settings.uiScale | 0) + 1) % UI_SCALES.length;
    saveSettings(); applyUiScale(); renderSettings();
  });
  $('set-aspect').addEventListener('click', () => {
    settings.aspect = (settings.aspect + 1) % ASPECTS.length;
    saveSettings(); renderSettings();
  });
  $('set-ext').addEventListener('click', () => {
    settings.liveExt = settings.liveExt === '' ? 'm3u8' : (settings.liveExt === 'm3u8' ? 'ts' : '');
    saveSettings(); renderSettings();
  });
  $('set-backup').addEventListener('click', backupToUsb);
  $('set-restore').addEventListener('click', backupRestore);
  $('set-remsound').addEventListener('click', () => {
    settings.remSound = (settings.remSound + 1) % REM_SOUNDS.length;
    saveSettings(); renderSettings(); showSetCard('set-remsound');
    playRemSound(settings.remSound);
  });
  $('set-epimg').addEventListener('click', () => {
    settings.hideEpImages = !settings.hideEpImages;
    saveSettings(); renderSettings();
  });
  $('set-group').addEventListener('click', () => {
    settings.group = !settings.group;
    saveSettings(); stopVideo(); ui.focusedLive = null; rebuildLive(); renderSettings(); renderAccount();
  });
  $('set-pin').addEventListener('click', () => {
    if (ui.adultUnlocked) { lockAdult(); toast('Bloqueado de novo'); renderSettings(); }
    else openPin('unlock');
  });
  $('set-pin-change').addEventListener('click', () => { openPin('change'); });
  $('set-audit').addEventListener('click', openAudit);
  $('set-diag').addEventListener('click', openDiag);
  $('set-survey').addEventListener('click', surveySeries);
  $('btn-reload').addEventListener('click', remoteReload);
  $('btn-setup').addEventListener('click', showSetup);

  $('sh-play').addEventListener('click', () => { playFromDetail(false); });
  $('sh-fav').addEventListener('click', () => { if (ui.detail) toggleFav(ui.detail.item); });
  $('sh-later').addEventListener('click', () => { if (ui.detail) toggleLater(ui.detail.item); });
  $('sh-restart').addEventListener('click', () => { playFromDetail(true); });
  $('sh-watched').addEventListener('click', () => {
    if (!ui.detail) return;
    const item = ui.detail.item, on = !isWatched(item);
    setWatched(item, on);
    updateDetailButtons();
    toast(on ? 'Marcado como assistido' : 'Marcado como não assistido');
  });
  $('sh-ver').addEventListener('click', () => { openSide('versions'); });
  $('sh-trailer').addEventListener('click', openTrailer);
  $('set-trailer').addEventListener('click', () => {
    settings.trailerMode = (settings.trailerMode + 1) % 3;
    saveSettings(); renderSettings();
  });

  $('btn-cancel-setup').addEventListener('click', () => { if (hasContent()) hideSetup(); });
  $('btn-pair-check').addEventListener('click', remoteReload);

  let suspended = null;
  document.addEventListener('visibilitychange', () => {
    held.code = 0;   // the key-up went to the other app
    if (document.hidden) {
      if (backup.dirty) backupWrite();
      liveClose();
      if (player.item && !player.ended) {
        suspended = { item: player.item, full: player.full, list: player.list, pos: player.pos };
        stopVideo(true);
      }
    } else {
      if (suspended) {
        const s = suspended; suspended = null;
        playItem(s.item, { full: s.full, list: s.list, startMs: s.item.kind === 'live' ? 0 : s.pos });
      } else if (ui.retryKey && ui.retryNow) ui.retryNow();   // a dropped channel was waiting for its next attempt

      if (refreshDue()) setTimeout(refreshCatalog, 3000);
      openSoon();
      remoteDue();   // back on screen: the owner may have changed this TV's list meanwhile
      liveConnect();
      warmGuide(2500);
    }
  });
  setInterval(() => {
    if (document.hidden) return;
    if (refreshDue()) refreshCatalog();
    if (Date.now() - remote.lastCheck >= REFRESH_EVERY) remoteCheck(false);
  }, 60000);
}

const SAVER_AFTER = 10 * 60 * 1000;
// Screen saver: shown after 10 idle minutes on a menu with no video; any key only wakes the screen.
function showSaver(date, time, day) {
  const el = $('saver');
  ui.saver = true;
  $('saver-time').textContent = time; $('saver-date').textContent = day;

  const seed = Math.floor(date.getTime() / 20000);
  $('saver-box').style.transform = 'translate(' + ((seed * 37) % 1100) + 'px, ' + ((seed * 53) % 620) + 'px)';
  el.classList.remove('hidden');
}
function hideSaver() { ui.saver = false; $('saver').classList.add('hidden'); }
function tick() {
  nudge();
  const date = new Date();
  const now = formatClock(date);

  const day = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][date.getDay()] + ', ' + date.getDate() + ' ' +
    ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][date.getMonth()];
  if ($('clock-date').textContent !== day) $('clock-date').textContent = day;
  if ($('clock-time').textContent !== now) $('clock-time').textContent = now;
  if (ui.overlay !== 'none') $('player-clock').textContent = now;
  if (ui.detail && $('sh-clock').textContent !== now) { $('sh-clock').textContent = now; $('sh-date').textContent = day; }
  checkReminders(date.getTime());

  if ((!player.item || player.ended) && !ui.reminder && $('setup').classList.contains('hidden') && date.getTime() - (ui.lastKey || splashAt) > SAVER_AFTER) showSaver(date, now, day);
  if (Date.now() - (ui.warmedAt || 0) > 10 * 60 * 1000) warmGuide(0);
  if (ui.guide) { if (!player.full && ui.tab === 'live') guideTick(); return; }
  if (ui.tab === 'live' && ui.focusedLive && !player.full) {
    const e = data.epgCache[currentVariant(ui.focusedLive).key], was = e && e.now;
    if (was && epgOf(ui.focusedLive).now === was) $('info-now-bar').style.width = progressOf(was) + '%';
    else if (was) showLiveInfo(ui.focusedLive);   // it ended: the next one is on
  }
}

/* ---------- startup ---------- */

let restoreChecked = false;
function init() {
  // a new install with nothing saved: bring back the copy kept in the TV's storage, if there is one
  if (!restoreChecked && freshInstall() && fsOk()) {
    restoreChecked = true;
    autoRestore().then(result => {
      if (result === 'done') { backupReload(); return; }
      if (result === 'unread') backupRescue(6);
      init();
    });
    return;
  }
  restoreChecked = true;
  let restored = false;
  try { restored = !!sessionStorage.getItem(SS_RESTORED); sessionStorage.removeItem(SS_RESTORED); } catch (e) {}
  if (restored) setTimeout(() => toast('Favoritos e progresso restaurados.', 5000), 2500);
  backupTouch();
  if (fsOk()) setTimeout(backupLook, 8000);   // known beforehand: the write on the way out has no time to look
  registerRemoteKeys();
  bindUi();
  $('version').textContent = 'Mugar IPTV v' + VERSION;
  renderAccount();
  showPreviewCover(null);
  tick();
  setInterval(tick, 20000);

  const params = new URLSearchParams(window.location.search);
  if (params.get('demo') === '1') { loadM3uText(DEMO_PLAYLIST, 'demonstração'); return; }
  const testUrl = testList();
  if (testUrl) { openSource(testUrl); return; }

  const savedUrl = localStorage.getItem(LS_URL);
  const savedText = localStorage.getItem(LS_TEXT);
  remoteLoad().then(ok => { if (ok) { remoteCheck(false); if (!remote.live) liveConnect(); } });
  if (savedUrl) openSource(savedUrl);
  else if (savedText) {
    try { loadM3uText(savedText, 'lista salva nesta TV'); } catch (e) { showSetup(); }
  } else showSetup();
}

document.addEventListener('DOMContentLoaded', init);
