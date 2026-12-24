/*
 * Mugar IPTV remote, the owner's side. Everything secret is handled here, in the browser:
 *   - the password becomes two keys (one unwraps the vault key, the other proves who you are to the server);
 *   - list addresses and TV names are encrypted with the vault key before they are stored;
 *   - each TV's key is agreed with that TV (ECDH P-256 + HKDF): the TV's public key comes in the pairing link,
 *     ours goes to the TV through the server. The link holds nothing secret.
 * A live connection to the server says when something changed; the page then asks for the data again.
 * Every request goes to a fixed address: ids travel in the body, never in the URL.
 */
(() => {
  'use strict';
  const ITER = 600000;
  const TV_ID = /^[A-Za-z0-9_-]{22}$/;
  const $ = id => document.getElementById(id);
  const enc = new TextEncoder(), dec = new TextDecoder();
  const state = { session: '', key: null, kdf: null, lists: [], tvs: [], online: new Set(), now: 0, loadedAt: 0, editing: '', pair: null, badLink: false, live: null };

  /* ---------- bytes and crypto ---------- */
  function toB64(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
    return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fromB64(text) {
    const raw = atob(String(text).replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }
  const random = n => crypto.getRandomValues(new Uint8Array(n));
  function hex(bytes) { let out = ''; for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0'); return out; }
  const aesKey = bytes => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
  async function seal(keyBytes, value) {
    const iv = random(12);
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(keyBytes), value instanceof Uint8Array ? value : enc.encode(JSON.stringify(value))));
    const out = new Uint8Array(12 + data.length);
    out.set(iv); out.set(data, 12);
    return toB64(out);
  }
  async function openBytes(keyBytes, text) {
    const all = fromB64(text);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, await aesKey(keyBytes), all.slice(12)));
  }
  async function open(keyBytes, text) { return JSON.parse(dec.decode(await openBytes(keyBytes, text))); }
  // One slow derivation, two independent keys: "wrap" stays here, "auth" is what the server gets to check.
  async function passwordKeys(password, salt, iter) {
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(salt), iterations: iter }, base, 512));
    return { wrap: bits.slice(0, 32), auth: toB64(bits.slice(32)) };
  }
  // The short code the TV shows next to its QR code: the first bytes of its public key's hash.
  async function shortCode(pubText) {
    const h = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', fromB64(pubText)))).toUpperCase();
    return h.slice(0, 4) + '-' + h.slice(4, 8);
  }
  // Our half of the key agreement with a TV: a fresh key pair, the shared secret, and the TV's key from it.
  async function agree(tvId, tvPubText) {
    const tvPub = await crypto.subtle.importKey('raw', fromB64(tvPubText), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: tvPub }, mine.privateKey, 256);
    const hkdf = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
    const key = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('mugar-pair-v2'), info: enc.encode('tv|' + tvId) }, hkdf, 256));
    return { key, pub: toB64(new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey))) };
  }

  /* ---------- server ---------- */
  const ROUTES = ['state', 'setup', 'login', 'logout', 'logout-all', 'password', 'data', 'list/save', 'list/remove', 'tv/pair', 'tv/rename', 'tv/assign', 'tv/reload', 'tv/remove'];
  async function api(route, body) {
    if (!ROUTES.includes(route)) throw new Error('rota desconhecida');
    const headers = {};
    if (state.session) headers.Authorization = 'Bearer ' + state.session;
    if (body) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch('/api/' + route, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'omit' });
    } catch (e) { throw new Error('Sem conexão com o servidor', { cause: e }); }
    let data = null;
    try { data = await res.json(); } catch (e) { /* no body */ }
    if (res.status === 401 && state.session && route !== 'password') { signedOut(); throw new Error('Sua sessão terminou. Entre de novo.'); }
    if (!res.ok) throw new Error((data && data.error) || 'O servidor respondeu ' + res.status);
    return data || {};
  }
  function remember() { try { localStorage.setItem('mugar.session', state.session); localStorage.setItem('mugar.key', toB64(state.key)); } catch (e) { /* private mode: stays for this visit */ } }
  function forget() { state.session = ''; state.key = null; try { localStorage.removeItem('mugar.session'); localStorage.removeItem('mugar.key'); } catch (e) { /* nothing kept */ } }
  function signedOut() { forget(); liveStop(); state.lists = []; state.tvs = []; document.querySelectorAll('dialog[open]').forEach(closeBox); show('login'); }

  /* ---------- the live connection: a doorbell, nothing more ---------- */
  function liveStart() {
    liveStop();
    if (!state.session || document.hidden) return;
    const url = location.origin.replace(/^http/, 'ws') + '/api/live';
    let ws;
    try { ws = new WebSocket(url, ['mugar.v1', 'owner.' + state.session]); } catch (e) { liveRetry(); return; }
    const me = { ws, ping: 0, retry: 0, alive: Date.now() };
    state.live = me;
    ws.onopen = () => {
      liveTries = 0; $('live-dot').classList.remove('hidden');
      me.ping = setInterval(() => { if (Date.now() - me.alive > 70000) { try { ws.close(); } catch (e) { /* gone */ } return; } try { ws.send('ping'); } catch (e) { /* closing */ } }, 25000);
      load().catch(() => null);   // anything missed while it was closed
    };
    ws.onmessage = event => {
      me.alive = Date.now();
      if (event.data === 'pong') return;
      let msg;
      try { msg = JSON.parse(event.data); } catch (e) { return; }
      if (msg.t === 'presence' && Array.isArray(msg.online)) {
        // a TV that has just gone off was seen now (the server writes the same); no need to ask for everything again
        const online = new Set(msg.online);
        state.tvs.forEach(tv => { if (state.online.has(tv.id) && !online.has(tv.id)) tv.seenAt = Math.max(tv.seenAt, nowSec()); });
        state.online = online; render();
      }
      else if (msg.t === 'refresh') soon();
    };
    ws.onclose = event => {
      clearInterval(me.ping); $('live-dot').classList.add('hidden');
      if (state.live !== me) return;
      state.live = null;
      if (event.code === 4003) { signedOut(); notice('Você saiu em todos os aparelhos. Entre de novo.'); return; }
      liveRetry();
    };
  }
  let liveTries = 0, liveTimer = 0, soonTimer = 0;
  function liveRetry() {
    clearTimeout(liveTimer);
    if (!state.session || document.hidden) return;
    liveTries = Math.min(liveTries + 1, 6);
    liveTimer = setTimeout(liveStart, Math.min(30000, 1000 * Math.pow(2, liveTries)));
  }
  function liveStop() { clearTimeout(liveTimer); const me = state.live; state.live = null; if (me) { clearInterval(me.ping); try { me.ws.close(); } catch (e) { /* gone */ } } $('live-dot').classList.add('hidden'); }
  function soon() { clearTimeout(soonTimer); soonTimer = setTimeout(() => { load().catch(() => null); }, 250); }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) liveStop();
    else if (state.session && state.key) { liveTries = 0; liveStart(); }
  });

  /* ---------- small pieces ---------- */
  function el(tag, cls, text) { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; }
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-' + name); svg.setAttribute('aria-hidden', 'true'); svg.appendChild(use);
    return svg;
  }
  function add(parent, ...nodes) { nodes.forEach(n => { if (n) parent.appendChild(typeof n === 'string' ? document.createTextNode(n) : n); }); return parent; }
  // act names the button, so that the focus finds it again when its card is drawn anew
  function button(cls, act, text, ico, onClick) {
    const node = el('button', cls); node.type = 'button';
    if (act) node.dataset.act = act;
    add(node, ico && icon(ico), text);
    if (onClick) node.addEventListener('click', () => onClick(node));
    return node;
  }

  /* ---------- screen ---------- */
  function show(view) {
    document.body.dataset.view = view;   // the side column / top bar is only there on "main"
    ['loading', 'setup', 'login', 'main'].forEach(name => $('view-' + name).classList.toggle('hidden', name !== view));
    if (view !== 'main') closeMenu();
    paintPairing();
    if (view === 'login') setTimeout(() => $('login-pass').focus(), 50);
  }
  let noticeTimer = 0;
  function notice(text, bad) {
    const box = $('notice');
    clearTimeout(noticeTimer);
    (document.querySelector('dialog[open]') || document.body).appendChild(box);   // over an open window, not under it
    box.textContent = text; box.classList.toggle('bad', !!bad); box.classList.toggle('hidden', !text);
    if (text) noticeTimer = setTimeout(() => box.classList.add('hidden'), bad ? 9000 : 4500);
  }
  // Runs what a button does: one press at a time, a ring on it meanwhile. An error is said in the window it came from.
  async function guard(node, work, box) {
    if (node) { if (node.disabled) return; node.disabled = true; node.classList.add('busy'); }
    if (box) problem(box, '');
    try { await work(); } catch (error) { if (box && box.open) problem(box, error.message || 'Não deu certo'); else notice(error.message || 'Não deu certo', true); } finally { if (node) { node.disabled = false; node.classList.remove('busy'); } }
  }
  function problem(box, text) { const line = box.querySelector('.err.all') || box.querySelector('.err'); line.textContent = text; line.classList.toggle('hidden', !text); }

  /* ---------- windows (dialogs): the browser keeps the focus inside; every one closes with Cancel, X, Escape or a tap outside ---------- */
  function openBox(box, first, onClose) {
    const from = document.activeElement, card = from && from.closest && from.closest('[data-id]');
    box.from = { node: from, id: card ? card.dataset.id : '', act: from && from.dataset ? from.dataset.act : '' };
    box.onDone = onClose || null;
    closeMenu();
    if (box.querySelector('.err')) problem(box, '');
    if (!box.open) box.showModal();
    if (first) { first.focus(); if (first.select && first.value) first.select(); }
  }
  function closeBox(box) {
    if (!box.open) return;
    const back = box.from || {}, done = box.onDone;
    if (box.contains($('notice'))) document.body.appendChild($('notice'));
    box.onDone = null; box.close();
    if (done) done();
    const node = back.node && back.node.isConnected ? back.node : back.act ? findAct(back.id, back.act) : null;
    if (node && node.offsetParent) node.focus();
  }
  const findAct = (id, act) => Array.from(document.querySelectorAll('[data-act="' + act + '"]')).find(n => { const card = n.closest('[data-id]'); return (card ? card.dataset.id : '') === id; }) || null;
  document.querySelectorAll('dialog').forEach(box => {
    let outside = false;
    box.addEventListener('pointerdown', event => { outside = event.target === box; });   // the box itself is only its backdrop: what is inside has the padding
    box.addEventListener('click', event => { if ((event.target === box && outside) || event.target.closest('[data-close]')) closeBox(box); });
    box.addEventListener('cancel', event => { event.preventDefault(); closeBox(box); });
  });
  // on a phone the windows sit on the keyboard, not under it
  if (window.visualViewport) {
    const lift = () => document.documentElement.style.setProperty('--kb', Math.max(0, Math.round(window.innerHeight - window.visualViewport.height - window.visualViewport.offsetTop)) + 'px');
    window.visualViewport.addEventListener('resize', lift); window.visualViewport.addEventListener('scroll', lift);
  }

  // One window for every question. fields: [{ id, label, type, value, help, empty }]. run(values) does the work while
  // the window is still there, so an error is read where it happened; ready(values) says when the button may be pressed.
  function ask(options) {
    const box = $('ask'), fields = $('ask-fields'), go = $('ask-ok');
    $('ask-title').textContent = options.title;
    $('ask-icon').textContent = ''; $('ask-icon').appendChild(icon(options.icon || 'tv'));
    $('ask-text').textContent = options.text || ''; $('ask-text').classList.toggle('hidden', !options.text);
    fields.textContent = '';
    const inputs = (options.fields || []).map(f => {
      const label = el('label', '', f.label), input = el('input');
      input.id = 'ask-' + f.id; label.htmlFor = input.id; input.type = f.type || 'text'; input.value = f.value || ''; input.name = f.id; input.enterKeyHint = 'done';
      if (f.type === 'password') input.autocomplete = f.id === 'old' ? 'current-password' : 'new-password';
      else { input.maxLength = 40; input.autocomplete = 'off'; }
      add(fields, label, input);
      if (f.help) { const help = el('p', 'help', f.help); help.id = input.id + '-help'; input.setAttribute('aria-describedby', help.id); fields.appendChild(help); }
      if (f.empty) input.addEventListener('input', () => { const none = !input.value.trim(); problem(box, none ? f.empty : ''); input.setAttribute('aria-invalid', none ? 'true' : 'false'); });
      return input;
    });
    const values = () => { const out = {}; inputs.forEach(i => { out[i.name] = i.type === 'password' ? i.value : i.value.trim().slice(0, 40); }); return out; };
    const ready = () => { go.disabled = !(options.ready ? options.ready(values()) : inputs.every(i => i.value.trim())); };
    inputs.forEach(i => i.addEventListener('input', ready));
    go.textContent = options.ok || 'Confirmar'; go.className = options.danger ? 'danger' : 'main';
    ready();
    $('ask-form').onsubmit = event => { event.preventDefault(); guard(go, async () => { await options.run(values()); closeBox(box); }, box); };
    openBox(box, inputs[0] || $('ask-no'), () => { fields.textContent = ''; });   // nothing typed (a password) stays behind
  }

  /* ---------- menus: placed by script beside their button, always whole on the screen ---------- */
  const float = { menu: null, by: null };
  function placeMenu() {
    if (!float.menu || !float.by) return;
    const at = float.by.getBoundingClientRect(), w = float.menu.offsetWidth, h = float.menu.offsetHeight, side = float.by.id === 'menu-btn' && at.left < 100;
    const left = side ? at.left : at.right - w, up = at.top - h - 8, down = at.bottom + 8;
    const top = up >= 8 && (float.by.id !== 'menu-btn' || side) ? up : down + h <= window.innerHeight - 8 ? down : Math.max(8, up);
    float.menu.style.left = Math.max(8, Math.min(left, window.innerWidth - w - 8)) + 'px';
    float.menu.style.top = Math.max(8, Math.min(top, window.innerHeight - h - 8)) + 'px';
  }
  function openMenu(menu, by) {
    closeMenu();
    float.menu = menu; float.by = by;
    menu.classList.remove('hidden'); by.setAttribute('aria-expanded', 'true');
    placeMenu();
    menu.querySelector('button').focus({ preventScroll: true });
  }
  function closeMenu(back) {
    const by = float.by;
    if (!float.menu) return;
    float.menu.classList.add('hidden'); by.setAttribute('aria-expanded', 'false');
    float.menu = float.by = null;
    if (back && by.isConnected) by.focus();
  }
  function toggleMenu(menu, by) { if (float.by === by) closeMenu(true); else openMenu(menu, by); }
  // items: [text, icon, class, what it does]
  function dots(label, items) {
    const by = button('dots', 'more', '', 'dots', () => {
      const menu = $('more');
      menu.textContent = '';
      items.forEach(([text, ico, cls, run]) => { const item = button(cls, '', text, ico, () => { closeMenu(true); run(); }); item.setAttribute('role', 'menuitem'); item.tabIndex = -1; menu.appendChild(item); });
      toggleMenu(menu, by);
    });
    by.setAttribute('aria-label', label); by.setAttribute('aria-haspopup', 'menu'); by.setAttribute('aria-expanded', 'false');
    return by;
  }
  document.addEventListener('pointerdown', event => { if (float.menu && !float.menu.contains(event.target) && !float.by.contains(event.target)) closeMenu(); });
  document.addEventListener('keydown', event => {
    if (!float.menu) return;
    const items = Array.from(float.menu.querySelectorAll('button')), i = items.indexOf(document.activeElement);
    const to = { ArrowDown: (i + 1) % items.length, ArrowUp: (i + items.length - 1) % items.length, Home: 0, End: items.length - 1 }[event.key];
    if (to !== undefined) { event.preventDefault(); items[to].focus(); }
    else if (event.key === 'Escape') { event.preventDefault(); closeMenu(true); }
    else if (event.key === 'Tab') closeMenu(true);
  });
  window.addEventListener('resize', placeMenu); window.addEventListener('scroll', placeMenu, { passive: true });

  function placeholders() {
    const kpis = $('kpis'); kpis.textContent = '';
    ['TVs', 'Vencimento', 'Canais ao vivo', 'Filmes e séries'].forEach(name => kpis.appendChild(kpi(name, '…', '\u00a0')));
    $('summary').textContent = 'Carregando…';
    ['tvs', 'lists'].forEach(id => { const box = $(id); box.textContent = ''; box.appendChild(el('div', id === 'tvs' ? 'sk' : 'sk low')); });
  }
  // the first load failed: said where the cards would be, with a way to try again
  function failedLoad(message) {
    $('summary').textContent = 'Não deu para carregar agora.'; $('kpis').textContent = ''; $('sec-lists').classList.add('hidden');
    const box = el('div', 'card empty'), text = el('p'), again = button('main', '', 'Tentar de novo', 'reload', node => guard(node, async () => { await load(); liveStart(); }));
    box.dataset.sig = 'failed'; text.appendChild(el('b', '', message)); add(text, 'Suas TVs continuam com a lista que já têm.');
    add(box, add(el('span', 'ic'), icon('warn')), text, again);
    $('tvs').textContent = ''; $('tvs').appendChild(box);
  }
  function nowSec() { return state.now + Math.floor((Date.now() - state.loadedAt) / 1000); }
  function ago(seconds) {
    if (!seconds) return 'nunca';
    const d = Math.max(0, nowSec() - seconds);
    if (d < 90) return 'há pouco';
    if (d < 5400) return 'há ' + Math.round(d / 60) + ' min';
    if (d < 129600) return 'há ' + Math.round(d / 3600) + ' h';
    return 'há ' + Math.round(d / 86400) + ' dias';
  }
  const count = n => Number(n || 0).toLocaleString('pt-BR');
  const many = (n, one, more) => count(n) + ' ' + (n === 1 ? one : more);
  function hostOf(url) { try { return new URL(url).host; } catch (e) { return ''; } }
  // the server only: everything after it holds the login, and is never drawn
  function masked(url) { try { const u = new URL(url); return u.protocol + '//' + u.host + '/••••••'; } catch (e) { return '••••••••'; } }

  /* ---------- data ---------- */
  async function load() {
    const data = await api('data', {});
    const lists = [], tvs = [];
    for (const row of data.lists) {
      try { lists.push(Object.assign({ id: row.id }, await open(state.key, row.enc))); } catch (e) { lists.push({ id: row.id, name: '(ilegível)', url: '' }); }
    }
    for (const row of data.tvs) {
      const tv = { id: row.id, name: '(ilegível)', code: '', key: null, listId: row.list_id, payloadAt: row.payload_at, statusAt: row.status_at, seenAt: row.seen_at, paired: !!row.paired, status: null };
      try { const n = await open(state.key, row.name); tv.name = n.name; tv.code = n.code || ''; } catch (e) { /* keeps the placeholder */ }
      if (row.key) { try { tv.key = await openBytes(state.key, row.key); } catch (e) { tv.key = null; } }
      if (row.status && tv.key) { try { tv.status = await open(tv.key, row.status); } catch (e) { tv.status = null; } }
      tvs.push(tv);
    }
    state.lists = lists; state.tvs = tvs; state.online = new Set(data.online || []); state.now = data.now; state.loadedAt = Date.now();
    render();
    offerPairing();
  }
  // The list a TV is to use, encrypted so that only that TV can read it.
  const payloadFor = (tv, list) => seal(tv.key, { url: list.url, name: list.name });

  // What a TV is doing with its list: text, tone and a short name for the summary.
  function tvState(tv) {
    if (!tv.paired) return { text: 'Sem o app: só anotação', tone: '', kind: 'note' };
    if (!tv.key) return { text: 'Chave desta TV ilegível: remova e pareie de novo', tone: 'warn', kind: 'bad' };
    if (!tv.listId) return { text: '', tone: '', kind: 'none' };
    const s = tv.status;
    if (!s || s.for !== tv.payloadAt) return { text: state.online.has(tv.id) ? 'Enviando para a TV…' : 'Aguardando a TV ligar para receber', tone: 'warn', kind: 'wait' };
    if (!s.ok) return { text: 'A TV não conseguiu abrir esta lista' + (s.error ? ': ' + String(s.error).slice(0, 140) : ''), tone: 'warn', kind: 'bad' };
    if (s.pending) return { text: 'Recebida: a TV troca quando o vídeo parar', tone: 'warn', kind: 'wait' };
    return { text: 'Aplicada e sincronizada', tone: 'ok', kind: 'ok' };
  }
  // the TV's own report about the list it has now, when it opened it
  const reportOf = tv => (tv.status && tv.status.ok && !tv.status.pending && tv.status.for === tv.payloadAt ? tv.status : null);
  const EXP_SOON = 45, EXP_BAR = 90;   // days: amber under the first; the bar is full from the second on
  // When the provider says the list's account ends (Xtream lists only), as a TV last read it.
  function expiry(exp) {
    if (typeof exp !== 'number') return null;
    if (exp <= 0) return { never: true, tone: '', days: Infinity };
    const d = new Date(exp * 1000), date = String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
    const over = exp <= nowSec(), days = over ? -1 : Math.floor((exp - nowSec()) / 86400);
    return { date, days, over, tone: over ? 'bad' : days < EXP_SOON ? 'warn' : '', left: over ? 'Vencida' : days < 1 ? 'Hoje' : many(days, 'dia', 'dias') };
  }
  // A list as its TVs see it: who uses it, the newest counts and the latest end date any of them read.
  function listFacts(list) {
    const users = state.tvs.filter(tv => tv.listId === list.id), told = users.filter(reportOf).sort((a, b) => b.statusAt - a.statusAt);
    const ends = told.map(tv => tv.status.exp).filter(x => typeof x === 'number').sort((a, b) => b - a);
    return { users, counts: told.length ? told[0].status : null, ends: ends.length ? expiry(ends[0]) : null };
  }

  // Cards are kept when nothing in them changed, and nothing on screen is moved for it: a live update never
  // resets what the owner is doing. A card that did change is drawn anew, with the focus on the same button.
  function place(box, nodes) {
    const keep = new Map(Array.from(box.children).filter(n => n.dataset.sig).map(n => [n.dataset.sig, n]));
    const at = document.activeElement, act = box.contains(at) ? at.dataset.act : '', id = act && at.closest('[data-id]') ? at.closest('[data-id]').dataset.id : '';
    const next = nodes.map(n => keep.get(n.dataset.sig) || n);
    Array.from(box.children).forEach(n => { if (!next.includes(n)) n.remove(); });
    next.forEach((n, i) => { if (box.children[i] !== n) box.insertBefore(n, box.children[i] || null); });
    if (act && !box.contains(document.activeElement)) { const same = findAct(id, act); if (same) same.focus({ preventScroll: true }); }
  }
  function kpi(name, value, note, tone, noteTone) { const box = el('div', 'kpi'); return add(box, el('span', '', name), el('b', tone || '', value), el('small', noteTone || '', note)); }
  function nums(s) {
    const box = el('div', 'nums');
    [['canais', 'live'], ['filmes', 'movies'], ['séries', 'series']].forEach(([name, k]) => { box.appendChild(add(el('div'), el('b', '', s ? count(s[k]) : '–'), el('span', '', name))); });
    return box;
  }
  function render() {
    if ($('view-main').classList.contains('hidden')) return;
    const tvs = state.tvs, lists = state.lists, facts = new Map(lists.map(l => [l.id, listFacts(l)]));
    $('tv-count').textContent = tvs.length ? String(tvs.length) : ''; $('list-count').textContent = lists.length ? String(lists.length) : '';
    $('nav-tvs').textContent = String(tvs.length); $('nav-lists').textContent = String(lists.length);
    $('sec-lists').classList.remove('hidden');
    renderSummary(facts);
    const cards = tvs.map(tvCard), how = button('add' + (tvs.length ? '' : ' wide'), 'add', '', '', () => openBox($('how')));
    add(how, add(el('span', 'ic'), icon('qr')), el('b', '', tvs.length ? 'Adicionar uma TV' : 'Adicionar a primeira TV'), el('span', '', 'Abra o Mugar na TV e leia o QR code com a câmera do celular.'));
    how.dataset.sig = 'add' + (tvs.length ? '' : '0');
    place($('tvs'), cards.concat(how));
    if (lists.length) place($('lists'), lists.map(l => listCard(l, facts.get(l.id))));
    else {
      const none = el('div', 'card empty'); none.dataset.sig = 'empty';
      add(none, add(el('span', 'ic'), icon('list')), add(el('p'), el('b', '', 'Nenhuma lista ainda'), 'Guarde aqui o endereço da sua lista e escolha em quais TVs ela aparece.'), button('soft', 'new', 'Nova lista', 'plus', () => openForm(null)));
      place($('lists'), [none]);
    }
    if (float.by && !float.by.isConnected) closeMenu();   // the card of an open menu changed under it
    paintPairing();
  }
  function renderSummary(facts) {
    const tvs = state.tvs.filter(tv => tv.paired), on = tvs.filter(tv => state.online.has(tv.id)).length, kinds = tvs.map(tv => tvState(tv).kind), n = k => kinds.filter(x => x === k).length;
    const says = !state.tvs.length ? (state.lists.length ? 'Falta parear uma TV.' : 'Pareie uma TV e adicione uma lista para começar.')
      : n('bad') ? many(n('bad'), 'TV precisa', 'TVs precisam') + ' de atenção.' : n('wait') ? many(n('wait'), 'TV ainda não recebeu', 'TVs ainda não receberam') + ' a lista.'
        : n('none') ? many(n('none'), 'TV está', 'TVs estão') + ' sem lista.' : 'Tudo aplicado e sincronizado.';
    $('summary').textContent = says + (state.tvs.length ? ' ' + (on ? many(on, 'TV ligada', 'TVs ligadas') + ' agora.' : 'Nenhuma TV ligada agora.') : '');

    const known = state.lists.map(l => ({ name: l.name, ends: facts.get(l.id).ends, counts: facts.get(l.id).counts }));
    const dated = known.filter(l => l.ends).sort((a, b) => (a.ends.days < b.ends.days ? -1 : a.ends.days > b.ends.days ? 1 : 0))[0], told = known.filter(l => l.counts), sum = k => told.reduce((t, l) => t + (Number(l.counts[k]) || 0), 0);
    const from = !told.length ? 'sem dados ainda' : told.length === 1 ? 'na lista ' + told[0].name : 'em ' + told.length + ' listas';
    const box = $('kpis'); box.textContent = '';
    add(box, kpi('TVs', count(state.tvs.length), on ? many(on, 'ligada', 'ligadas') + ' agora' : 'nenhuma ligada agora'),
      !dated ? kpi('Vencimento da lista', '–', 'sem dados ainda')
        : dated.ends.never ? kpi('Vencimento da lista', 'Sem data', dated.name)
          : kpi(state.lists.length > 1 ? 'Próximo vencimento' : 'Vencimento da lista', dated.ends.left, dated.ends.date + (state.lists.length > 1 ? ' · ' + dated.name : ''), dated.ends.over ? 'bad' : '', dated.ends.tone),
      kpi('Canais ao vivo', told.length ? count(sum('live')) : '–', from), kpi('Filmes e séries', told.length ? count(sum('movies') + sum('series')) : '–', told.length ? count(sum('movies')) + ' filmes, ' + count(sum('series')) + ' séries' : from));
  }
  function tvCard(tv) {
    const online = state.online.has(tv.id), st = tvState(tv), s = tv.status, list = state.lists.find(l => l.id === tv.listId) || null;
    const card = el('div', 'card tv'); card.dataset.id = tv.id;
    card.dataset.sig = JSON.stringify([tv.id, tv.name, tv.code, tv.listId, tv.payloadAt, tv.statusAt, tv.status, tv.paired, !!tv.key, online, st, list && list.name, online ? 0 : ago(tv.seenAt)]);
    const name = el('h3', 'name', tv.name); name.title = tv.name;
    card.appendChild(add(el('div', 'c-head'), add(el('span', 'ic'), icon('tv')), add(el('div'), name, el('p', '', !tv.paired ? 'Anotação' : online ? 'vista agora' : 'vista ' + ago(tv.seenAt))), tv.paired ? el('span', 'pill' + (online ? ' on' : ''), online ? 'Ligada' : 'Desligada') : null));
    if (tv.paired) card.appendChild(add(el('dl', 'meta'), add(el('div'), el('dt', '', 'Código'), el('dd', 'mono', tv.code || '–')), add(el('div'), el('dt', '', 'App'), el('dd', '', s && s.app ? String(s.app) : '–'))));
    const box = el('div', 'inset'), row = el('div', 'in-row'), pick = button((list ? 'soft' : 'main') + ' mini', 'pick', list ? 'Trocar' : 'Aplicar lista', '', () => openPick(tv));
    pick.disabled = tv.paired && !tv.key;
    pick.setAttribute('aria-label', (list ? 'Trocar a lista de ' : 'Aplicar uma lista em ') + tv.name);
    add(box, el('span', 'lbl', 'Lista aplicada'), add(row, el('b', 'name' + (list ? '' : ' none'), list ? list.name : 'Nenhuma lista aplicada'), pick));
    if (st.text) box.appendChild(add(el('p', 'state ' + st.tone), st.tone ? icon(st.kind === 'ok' ? 'check' : st.kind === 'bad' ? 'warn' : 'clock') : null, el('span', '', st.text)));
    add(card, box, nums(reportOf(tv)));
    const items = [['Remover', 'trash', 'bad', () => askRemoveTv(tv)]];
    if (tv.paired && tv.key && online) items.unshift(['Recarregar o app na TV', 'reload', 'reload', () => askReload(tv)]);   // a stuck TV, or to fetch the list again
    card.appendChild(add(el('div', 'c-foot'), button('link', 'rename', 'Renomear', 'edit', () => askRename(tv)), dots('Mais opções de ' + tv.name, items)));
    return card;
  }
  function askRename(tv) {
    ask({ title: 'Renomear TV', icon: 'edit', ok: 'Salvar', fields: [{ id: 'name', label: 'Nome da TV', value: tv.name, help: 'Esse nome aparece só no seu painel.', empty: 'Dê um nome à TV' }],
      ready: v => !!v.name && v.name !== tv.name,
      run: async v => { await api('tv/rename', { id: tv.id, name: await seal(state.key, { name: v.name, code: tv.code }) }); await load(); } });
  }
  function askRemoveTv(tv) {
    ask({ title: 'Remover "' + tv.name + '"?', icon: 'trash', ok: 'Remover', danger: true,
      text: tv.paired ? 'A TV continua com a lista que já tem e volta a mostrar o código para parear. Você pode parear de novo quando quiser.' : 'Some só a anotação.',
      run: async () => { await api('tv/remove', { id: tv.id }); await load(); } });
  }
  function askReload(tv) {
    ask({ title: 'Recarregar "' + tv.name + '"?', icon: 'reload', ok: 'Recarregar', text: 'O Mugar reinicia na TV e carrega a lista de novo. Se estiver passando algo, a imagem para por alguns segundos.',
      run: async () => { await api('tv/reload', { id: tv.id }); setTimeout(() => notice(tv.name + ': recarregando'), 0); } });
  }
  // The list a TV uses: a tap on one sends it at once.
  function openPick(tv) {
    const box = $('pick'), opts = $('pick-list'), now = state.lists.some(l => l.id === tv.listId) ? tv.listId : '';
    $('pick-title').textContent = now ? 'Trocar a lista' : 'Aplicar uma lista';
    $('pick-text').textContent = state.lists.length ? 'Escolha a lista de "' + tv.name + '". Ela vai para a TV na hora.' : 'Você ainda não tem nenhuma lista. Crie uma e depois aplique nesta TV.';
    $('pick-new').classList.toggle('hidden', !!state.lists.length);
    opts.textContent = '';
    const option = (list, name, note) => {
      const same = (list ? list.id : '') === now, node = button('', '', '', '', () => { if (same) { closeBox(box); return; } guard(node, async () => {
        await api('tv/assign', list ? { id: tv.id, listId: list.id, payload: tv.key ? await payloadFor(tv, list) : await seal(state.key, { note: true }) } : { id: tv.id, listId: null });
        await load();
        closeBox(box);
        notice(list ? (tv.paired ? 'Lista enviada para ' + tv.name : 'Anotado: ' + tv.name + ' usa ' + list.name) : tv.name + ' ficou sem lista');
      }, box); });
      add(node, add(el('span'), el('b', '', name), note ? el('small', '', note) : null), same ? icon('check') : null);
      if (same) node.setAttribute('aria-current', 'true');
      opts.appendChild(node);
    };
    state.lists.forEach(l => option(l, l.name, hostOf(l.url)));
    if (now) option(null, 'Nenhuma lista', '');
    openBox(box, opts.querySelector('[aria-current]') || opts.querySelector('button'));
  }
  function listCard(list, f) {
    const card = el('div', 'card list'); card.dataset.id = list.id;
    card.dataset.sig = JSON.stringify([list.id, list.name, hostOf(list.url), f.users.map(tv => tv.id + tv.name + state.online.has(tv.id)), f.ends, f.counts]);
    const name = el('h3', 'name', list.name); name.title = list.name;
    card.appendChild(add(el('div', 'c-head'), add(el('span', 'ic'), icon('list')), add(el('div'), name, el('p', '', hostOf(list.url) || 'endereço'))));   // the server only: the rest holds the login
    const exp = el('div', 'exp'), line = el('p'), e = f.ends;
    if (!e) line.appendChild(el('span', '', f.users.length ? 'Vencimento: aparece quando uma TV abrir a lista' : 'Vencimento: aparece quando uma TV usar a lista'));
    else if (e.never) line.appendChild(el('span', '', 'Sem vencimento'));
    else if (e.over) line.appendChild(el('b', 'bad', 'Venceu em ' + e.date));
    else add(line, e.days < 1 ? el('b', 'warn', 'Vence hoje') : add(el('b'), 'Vence em ', el('b', e.tone, e.left)), el('span', '', '· ' + e.date));
    exp.appendChild(line);
    if (e && !e.never) { const bar = el('div', 'bar'), fill = el('i', e.tone); fill.style.width = Math.max(e.over ? 0 : 2, Math.min(100, Math.round(Math.max(0, e.days) * 100 / EXP_BAR))) + '%'; exp.appendChild(add(bar, fill)); }
    const chips = el('div', 'chips');
    if (f.users.length) f.users.forEach(tv => chips.appendChild(el('span', 'chip' + (state.online.has(tv.id) ? ' on' : ''), tv.name)));
    else chips.appendChild(el('span', 'chip', 'Nenhuma TV usa esta lista'));
    const acts = add(el('div', 'acts'), button('main', 'edit', 'Editar lista', '', () => openForm(list)), dots('Mais opções da lista ' + list.name, [['Apagar', 'trash', 'bad', () => askRemoveList(list, f.users)]]));
    return add(card, exp, chips, nums(f.counts), acts);
  }
  function askRemoveList(list, users) {
    ask({ title: 'Apagar "' + list.name + '"?', icon: 'trash', ok: 'Apagar', danger: true,
      text: users.length ? users.map(tv => tv.name).join(', ') + ' continua(m) com a lista que já tem, mas fica(m) sem lista escolhida.' : 'Nenhuma TV usa esta lista.',
      run: async () => { await api('list/remove', { id: list.id }); await load(); } });
  }

  /* ---------- lists ---------- */
  function openForm(list) {
    state.editing = list ? list.id : '';
    $('list-form-title').textContent = list ? 'Editar lista' : 'Nova lista';
    $('list-name').value = list ? list.name : '';
    $('list-url').value = '';   // the saved address is never put back on screen
    $('list-now').classList.toggle('hidden', !list || !list.url); $('list-masked').textContent = list ? masked(list.url) : '';
    $('list-url-label').textContent = list ? 'Endereço novo' : 'Endereço da lista';
    fieldError('list-name', '');
    showUrl(!list || !list.url);   // a list that could not be read has no address to keep
    openBox($('list-box'), $('list-name'), () => { $('list-url').value = ''; $('list-name').value = ''; $('list-masked').textContent = ''; state.editing = ''; });
  }
  function fieldError(id, text) { const line = $(id + '-err'); line.textContent = text; line.classList.toggle('hidden', !text); $(id).setAttribute('aria-invalid', text ? 'true' : 'false'); }
  // Editing starts with the name alone; the address field is there only after "Trocar", and "Manter" puts it away again.
  const urlShown = () => !$('list-url-box').classList.contains('hidden');
  function showUrl(on) {
    $('list-url-box').classList.toggle('hidden', !on);
    $('list-form-hint').classList.toggle('hidden', on);
    $('list-change').textContent = on ? 'Manter' : 'Trocar'; $('list-change').setAttribute('aria-label', on ? 'Manter o endereço guardado' : 'Trocar o endereço');
    if (!on) $('list-url').value = '';
    fieldError('list-url', ''); pasteLabel(false); formReady();
  }
  // a name always; an address when its field is there; and, with the saved address kept, a name that changed
  function formReady() {
    const old = state.lists.find(l => l.id === state.editing), name = $('list-name').value.trim();
    $('list-save').disabled = !name || (urlShown() ? !$('list-url').value.trim() : !!old && name === old.name);
  }
  function urlProblem(typed) {
    let ok;
    try { ok = /^https?:$/.test(new URL(typed).protocol); } catch (e) { ok = false; }
    return !ok || /\s/.test(typed) || typed.length > 2000 ? 'Isso não parece um endereço de lista (deve começar com http:// ou https://)' : '';
  }
  async function saveList() {
    const old = state.lists.find(l => l.id === state.editing);
    const name = $('list-name').value.trim().slice(0, 40), keep = !urlShown() && !!old, typed = keep ? old.url : $('list-url').value.trim(), wrong = keep ? '' : urlProblem(typed);
    if (!name || !typed) return;   // the button is off
    fieldError('list-url', wrong);
    if (wrong) { $('list-url').focus(); return; }
    const list = { id: old ? old.id : hex(random(16)), name, url: typed };
    // the list and its copy for every TV on it go in one request: the server stores all or nothing. With the same
    // address a TV only takes the new name: it does not start again and the video goes on.
    const users = state.tvs.filter(tv => tv.listId === list.id && tv.paired && tv.key);
    const send = [];
    for (const tv of users) send.push({ tv: tv.id, payload: await payloadFor(tv, list) });
    await api('list/save', { id: list.id, enc: await seal(state.key, { name: list.name, url: list.url }), send });
    await load(); closeBox($('list-box'));
    notice(keep ? 'Nome da lista salvo' : users.length ? 'Lista salva e enviada para ' + users.map(tv => tv.name).join(', ') : 'Lista salva');
  }
  let pasteTimer = 0;
  function pasteLabel(done) {
    const node = $('list-paste');
    clearTimeout(pasteTimer);
    node.textContent = ''; node.classList.toggle('done', done); add(node, icon(done ? 'check' : 'paste'), done ? 'Colado' : 'Colar');
    if (done) pasteTimer = setTimeout(() => pasteLabel(false), 2500);
  }
  async function paste() {
    let text;
    try { text = (await navigator.clipboard.readText()).trim(); } catch (e) { text = null; }   // refused, or a browser without it
    if (text) { $('list-url').value = text; fieldError('list-url', urlProblem(text)); pasteLabel(true); formReady(); return; }
    $('list-url').focus();
    fieldError('list-url', text === '' ? 'A área de transferência está vazia. Copie o endereço primeiro.' : 'O navegador não deixou colar. Toque e segure no campo para colar, ou use Ctrl+V.');
  }

  /* ---------- pairing ---------- */
  // The link in the TV's QR code ends in #p=<id>.<token hash>.<public key>. None of it is secret, but it is
  // still taken out of the address bar at once (a bookmark or a shared screen would carry it for nothing).
  function takePairing() {
    const found = /^#p=([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{87})$/.exec(window.location.hash);
    if (found) {
      try { sessionStorage.setItem('mugar.pair', found[1] + '.' + found[2] + '.' + found[3]); } catch (e) { /* kept in memory below */ }
      history.replaceState(null, '', window.location.pathname);
    } else if (window.location.hash) {
      // a QR code from an older app on the TV (or a link cut short by the camera app): say so, never just open the page
      if (/^#p=/.test(window.location.hash)) state.badLink = true;
      history.replaceState(null, '', window.location.pathname);
    }
    let kept;
    try { kept = sessionStorage.getItem('mugar.pair') || ''; } catch (e) { kept = found ? found.slice(1).join('.') : ''; }
    const parts = (kept || '').split('.');
    state.pair = parts.length === 3 && TV_ID.test(parts[0]) ? { id: parts[0], tokenHash: parts[1], pub: parts[2], code: '' } : null;
    if (state.pair) shortCode(state.pair.pub).then(code => { if (state.pair) { state.pair.code = code; paintPairing(); } }).catch(() => { dropPairing(); notice('Este QR não é de uma TV com o Mugar. Leia o código de novo.', true); });
  }
  function dropPairing() { state.pair = null; try { sessionStorage.removeItem('mugar.pair'); } catch (e) { /* nothing kept */ } closeBox($('pair')); paintPairing(); }
  function offerPairing() {
    if (state.badLink) { state.badLink = false; notice('Não deu para ler este QR. Atualize o app da TV para a versão nova e leia o código de novo.', true); }
    if (!state.pair) return;
    const known = state.tvs.find(tv => tv.id === state.pair.id);
    if (known) { dropPairing(); notice('Esta TV já está pareada como "' + known.name + '". Nada mudou.'); return; }
    if (!state.pair.offered) openPair();
  }
  // Asked once by itself. Closed without an answer (X, Escape, a tap outside), the TV stays in a line on the page;
  // "Agora não" is the answer that forgets it.
  function openPair() { state.pair.offered = true; paintPairing(); openBox($('pair'), $('pair-name')); }
  function paintPairing() {
    const p = state.pair, view = document.body.dataset.view;
    $('pair-later').classList.toggle('hidden', !(p && view === 'login')); $('pair-wait').classList.toggle('hidden', !(p && view === 'main'));
    ['pair-code', 'pair-wait-code', 'pair-later-code'].forEach(id => { $(id).textContent = p ? p.code || '…' : ''; });
    if (!p) return;
    const pick = $('pair-replace'), old = pick.value, choices = state.tvs.filter(tv => tv.paired);
    pick.textContent = '';
    pick.appendChild(new Option('Não, é uma TV nova', ''));
    choices.forEach(tv => pick.appendChild(new Option('Sim, substitui "' + tv.name + '"', tv.id)));
    pick.value = choices.some(tv => tv.id === old) ? old : '';
    $('pair-replace-field').classList.toggle('hidden', !choices.length);
    pairReady();
  }
  function pairReady() {
    const old = state.tvs.find(tv => tv.id === $('pair-replace').value);
    $('pair-hint').classList.toggle('hidden', !old);
    $('pair-name').placeholder = old ? old.name : 'TV da sala';   // left empty, it keeps the old one's name
    $('pair-go').disabled = !old && !$('pair-name').value.trim();
  }
  async function pairTv() {
    const p = state.pair;
    if (!p) return;
    const replace = state.tvs.find(tv => tv.id === $('pair-replace').value) || null;
    const name = ($('pair-name').value.trim() || (replace ? replace.name : '')).slice(0, 40);
    if (!name) { $('pair-name').focus(); throw new Error('Dê um nome à TV'); }
    const agreed = await agree(p.id, p.pub);
    const body = { id: p.id, name: await seal(state.key, { name, code: p.code }), tokenHash: p.tokenHash, pub: agreed.pub, key: await seal(state.key, agreed.key) };
    const list = replace && state.lists.find(l => l.id === replace.listId);
    if (replace) body.replace = replace.id;
    if (list) { body.listId = list.id; body.payload = await seal(agreed.key, { url: list.url, name: list.name }); }
    await api('tv/pair', body);
    await load();   // before the window closes: its card is already there
    dropPairing(); $('pair-name').value = '';
    notice(list ? 'TV pareada e com a lista "' + list.name + '"' : 'TV pareada. Agora escolha a lista dela.');
  }

  /* ---------- account ---------- */
  function changePassword() {
    ask({ title: 'Trocar senha', icon: 'lock', text: 'Os outros aparelhos saem e precisam entrar com a senha nova.', ok: 'Trocar',
      fields: [{ id: 'old', label: 'Senha atual', type: 'password' }, { id: 'next', label: 'Senha nova (12 ou mais)', type: 'password' }, { id: 'again', label: 'Repita a senha nova', type: 'password' }],
      run: async got => {
        if (got.next.length < 12) throw new Error('A senha nova precisa de 12 caracteres ou mais');
        if (got.next !== got.again) throw new Error('As senhas novas não são iguais');
        const info = await api('state'), oldKeys = await passwordKeys(got.old, info.salt, info.iter);
        const salt = toB64(random(16)), keys = await passwordKeys(got.next, salt, ITER);
        await api('password', { old: oldKeys.auth, salt, iter: ITER, auth: keys.auth, vault: await seal(keys.wrap, state.key) });
        state.kdf = null;
        setTimeout(() => notice('Senha trocada'), 0);
        liveStart();
      } });
  }

  /* ---------- start ---------- */
  async function enter() { show('main'); placeholders(); await load(); liveStart(); }
  async function start() {
    takePairing();
    try { state.session = localStorage.getItem('mugar.session') || ''; const key = localStorage.getItem('mugar.key'); state.key = key ? fromB64(key) : null; } catch (e) { state.session = ''; state.key = null; }
    if (state.session && state.key) {
      try { await enter(); return; } catch (e) { if (state.session) { show('main'); failedLoad(e.message); return; } }
    }
    const info = await api('state');
    state.kdf = info;
    show(info.setup ? 'login' : 'setup');
    if (state.badLink) { state.badLink = false; notice('Não deu para ler este QR. Atualize o app da TV para a versão nova e leia o código de novo.', true); }
  }
  $('setup-form').addEventListener('submit', event => { event.preventDefault(); guard($('setup-go'), async () => {
    const pass = $('setup-pass').value;
    if (!$('setup-code').value.trim()) { $('setup-code').focus(); throw new Error('Digite o código de instalação'); }
    if (pass.length < 12) { $('setup-pass').focus(); throw new Error('A senha precisa de 12 caracteres ou mais'); }
    if (pass !== $('setup-pass2').value) { $('setup-pass2').focus(); throw new Error('As duas senhas não são iguais'); }
    const salt = toB64(random(16)), keys = await passwordKeys(pass, salt, ITER), vaultKey = random(32);
    const res = await api('setup', { code: $('setup-code').value.trim(), salt, iter: ITER, auth: keys.auth, vault: await seal(keys.wrap, vaultKey) });
    state.session = res.session; state.key = vaultKey; remember();
    $('setup-pass').value = $('setup-pass2').value = $('setup-code').value = '';
    await enter();
  }); });
  $('login-form').addEventListener('submit', event => { event.preventDefault(); guard($('login-go'), async () => {
    if (!$('login-pass').value) { $('login-pass').focus(); throw new Error('Digite a senha'); }
    const info = state.kdf || await api('state');
    const keys = await passwordKeys($('login-pass').value, info.salt, info.iter);
    const res = await api('login', { auth: keys.auth });
    state.key = await openBytes(keys.wrap, res.vault); state.session = res.session; remember();
    $('login-pass').value = '';
    notice('');
    await enter();
  }); });
  $('notice').addEventListener('click', () => $('notice').classList.add('hidden'));
  $('menu-btn').addEventListener('click', () => toggleMenu($('menu'), $('menu-btn')));
  $('menu').addEventListener('click', event => { if (event.target.closest('button')) closeMenu(true); });
  $('password').addEventListener('click', changePassword);
  $('logout').addEventListener('click', () => guard($('logout'), async () => { try { await api('logout', {}); } finally { signedOut(); state.kdf = null; } }));
  $('logout-all').addEventListener('click', () => ask({ title: 'Sair de todos os aparelhos?', icon: 'out', text: 'Este e todos os outros aparelhos precisam entrar de novo. As TVs não são afetadas.', ok: 'Sair de todos', danger: true,
    run: async () => { try { await api('logout-all', {}); } finally { signedOut(); state.kdf = null; } } }));
  $('tv-add').addEventListener('click', () => openBox($('how')));
  $('list-add').addEventListener('click', () => openForm(null));
  $('pick-new').addEventListener('click', () => { closeBox($('pick')); openForm(null); });
  $('list-form').addEventListener('submit', event => { event.preventDefault(); guard($('list-save'), saveList, $('list-box')).then(formReady); });
  $('list-name').addEventListener('input', () => { fieldError('list-name', $('list-name').value.trim() ? '' : 'Dê um nome à lista'); formReady(); });
  $('list-url').addEventListener('input', () => { fieldError('list-url', ''); pasteLabel(false); formReady(); });
  $('list-url').addEventListener('change', () => { const typed = $('list-url').value.trim(); fieldError('list-url', typed ? urlProblem(typed) : 'Cole o endereço da lista'); });
  $('list-paste').addEventListener('click', paste);
  $('list-change').addEventListener('click', () => { showUrl(!urlShown()); $(urlShown() ? 'list-url' : 'list-name').focus(); });
  $('pair-form').addEventListener('submit', event => { event.preventDefault(); guard($('pair-go'), pairTv, $('pair')).then(pairReady); });
  $('pair-no').addEventListener('click', dropPairing);
  $('pair-open').addEventListener('click', openPair);
  $('pair-name').addEventListener('input', pairReady);
  $('pair-replace').addEventListener('change', pairReady);
  // the side column's links: go to the part of the page; the one marked follows the reading
  const parts = ['top', 'sec-tvs', 'sec-lists'];
  let markedUntil = 0;
  const markPart = id => $('nav').querySelectorAll('button').forEach(b => { if (b.dataset.go === id) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
  $('nav').addEventListener('click', event => {
    const link = event.target.closest('button');
    if (!link) return;
    markPart(link.dataset.go); markedUntil = Date.now() + 900;
    if (link.dataset.go === 'top') window.scrollTo({ top: 0, behavior: 'smooth' }); else $(link.dataset.go).scrollIntoView({ behavior: 'smooth', block: 'start' });
    $(link.dataset.go).querySelector('h1, h2').focus({ preventScroll: true });
  });
  window.addEventListener('scroll', () => {
    if (Date.now() < markedUntil) return;
    const end = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4, seen = parts.filter(id => $(id).getBoundingClientRect().top < window.innerHeight * .35);
    markPart(window.scrollY < 8 ? 'top' : end ? 'sec-lists' : seen[seen.length - 1] || 'top');
  }, { passive: true });
  window.addEventListener('hashchange', () => { takePairing(); if (state.session && state.key) { paintPairing(); offerPairing(); } });
  setInterval(() => { if (state.session && state.key && !document.hidden && !state.live) load().catch(() => null); }, 30000);   // without the live connection
  start().catch(error => { show('login'); notice(error.message || 'Sem conexão com o servidor', true); });
})();
