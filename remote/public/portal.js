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
  const state = { session: '', key: null, kdf: null, lists: [], tvs: [], online: new Set(), now: 0, loadedAt: 0, editing: '', pair: null, badLink: false, live: null, dirty: false };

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
  function signedOut() { forget(); liveStop(); state.lists = []; state.tvs = []; menu(false); closeForm(); show('login'); }
  // the settings menu under the gear: closes on a choice, a tap outside or Escape
  function menu(open) {
    $('menu').classList.toggle('hidden', !open);
    $('menu-btn').setAttribute('aria-expanded', open ? 'true' : 'false');
  }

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

  /* ---------- screen ---------- */
  function show(view) {
    ['loading', 'setup', 'login', 'main'].forEach(name => $('view-' + name).classList.toggle('hidden', name !== view));
    $('menu-btn').classList.toggle('hidden', view !== 'main');
    if (view !== 'main') menu(false);
    $('pair-later').classList.toggle('hidden', !(view === 'login' && state.pair));
    if (view === 'login') setTimeout(() => $('login-pass').focus(), 50);
  }
  let noticeTimer = 0;
  function notice(text, bad) {
    const box = $('notice');
    clearTimeout(noticeTimer);
    box.textContent = text; box.classList.toggle('bad', !!bad); box.classList.toggle('hidden', !text);
    if (text) noticeTimer = setTimeout(() => box.classList.add('hidden'), bad ? 9000 : 4500);
  }
  async function guard(button, work) {
    if (button) { if (button.disabled) return; button.disabled = true; button.classList.add('busy'); }
    try { await work(); } catch (error) { notice(error.message || 'Não deu certo', true); } finally { if (button) { button.disabled = false; button.classList.remove('busy'); } }
  }
  // One dialog for every question. fields: [{ id, label, type, value }]. Resolves to { id: value } or true, or null.
  function ask(options) {
    const box = $('ask'), fields = $('ask-fields');
    $('ask-title').textContent = options.title;
    $('ask-text').textContent = options.text || ''; $('ask-text').classList.toggle('hidden', !options.text);
    fields.textContent = '';
    (options.fields || []).forEach(f => {
      const label = el('label', '', f.label), input = el('input');
      input.type = f.type || 'text'; input.value = f.value || ''; input.name = f.id;
      if (f.type === 'password') input.autocomplete = f.id === 'old' ? 'current-password' : 'new-password';
      else { input.maxLength = 40; input.autocomplete = 'off'; }
      label.appendChild(input); fields.appendChild(label);
    });
    $('ask-ok').textContent = options.ok || 'Confirmar'; $('ask-ok').className = options.danger ? 'danger' : '';
    return new Promise(resolve => {
      const done = value => { $('ask-form').onsubmit = $('ask-no').onclick = box.oncancel = null; box.close(); resolve(value); };
      $('ask-form').onsubmit = event => {
        event.preventDefault();
        const inputs = Array.from(fields.querySelectorAll('input'));
        if (!inputs.length) { done(true); return; }
        const empty = inputs.find(i => !i.value.trim());
        if (empty) { empty.focus(); return; }
        const out = {};
        inputs.forEach(i => { out[i.name] = i.type === 'password' ? i.value : i.value.trim().slice(0, 40); });
        done(out);
      };
      $('ask-no').onclick = () => done(null);
      box.oncancel = event => { event.preventDefault(); done(null); };
      box.showModal();
      const first = fields.querySelector('input');
      if (first) { first.focus(); first.select(); }
    });
  }
  function el(tag, cls, text) { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; }
  function placeholders() { ['tvs', 'lists'].forEach(id => { const box = $(id); box.textContent = ''; box.appendChild(el('div', 'sk')); }); }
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
  function hostOf(url) { try { return new URL(url).host; } catch (e) { return ''; } }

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

  function tvState(tv) {
    if (!tv.paired) return ['Sem o app: só anotação', ''];
    if (!tv.key) return ['Chave desta TV ilegível: remova e pareie de novo', 'bad'];
    if (!tv.listId) return ['Sem lista escolhida', 'warn'];
    const s = tv.status;
    if (!s || s.for !== tv.payloadAt) return [state.online.has(tv.id) ? 'Enviando para a TV…' : 'Aguardando a TV ligar para receber', 'warn'];
    if (!s.ok) return ['A TV não conseguiu abrir esta lista' + (s.error ? ': ' + String(s.error).slice(0, 140) : ''), 'bad'];
    if (s.pending) return ['Recebida: a TV troca quando o vídeo parar', 'warn'];
    return ['Aplicada · ' + count(s.live) + ' canais · ' + count(s.movies) + ' filmes · ' + count(s.series) + ' séries', 'ok'];
  }
  // When the provider says the list's account ends (Xtream lists only), as the TV last read it.
  function expiry(s) {
    if (!s || !s.ok || typeof s.exp !== 'number') return null;
    if (s.exp <= 0) return { text: 'Sem vencimento', tone: 'dim' };
    const d = new Date(s.exp * 1000), date = String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
    const days = Math.floor((s.exp - nowSec()) / 86400);
    if (s.exp <= nowSec()) return { text: 'Venceu em ' + date, tone: 'bad' };
    return { text: 'Vence em ' + date + (days <= 7 ? (days < 1 ? ' (hoje)' : ' (' + days + (days === 1 ? ' dia)' : ' dias)')) : ''), tone: days <= 7 ? 'warn' : 'dim' };
  }
  function tvChip(tv) {
    const chip = el('span', 'chip'), dot = el('span', 'dot' + (state.online.has(tv.id) ? ' on' : ''));
    chip.appendChild(dot); chip.appendChild(document.createTextNode(tv.name));
    return chip;
  }
  // Cards are kept when nothing in them changed, so a live update never resets what the owner is doing.
  function place(box, nodes) {
    const keep = new Map(Array.from(box.children).filter(n => n.dataset.sig).map(n => [n.dataset.sig, n]));
    const focused = box.contains(document.activeElement) ? document.activeElement.closest('[data-id]') : null;
    const next = nodes.map(n => {
      const old = keep.get(n.dataset.sig);
      if (old) return old;
      // the card being used (an open list picker) stays as it is until the owner leaves it
      if (focused && focused.dataset.id === n.dataset.id) { state.dirty = true; return focused; }
      return n;
    });
    box.textContent = '';
    next.forEach(n => box.appendChild(n));
  }
  function render() {
    if ($('view-main').classList.contains('hidden')) return;
    const listName = id => { const l = state.lists.find(x => x.id === id); return l ? l.name : ''; };
    $('tv-count').textContent = state.tvs.length ? state.tvs.length + (state.tvs.length === 1 ? ' TV' : ' TVs') : '';
    $('list-count').textContent = state.lists.length ? state.lists.length + (state.lists.length === 1 ? ' lista' : ' listas') : '';

    const tvCards = state.tvs.map(tv => {
      const online = state.online.has(tv.id), st = tvState(tv), s = tv.status;
      const card = el('div', 'card');
      card.dataset.id = tv.id;
      card.dataset.sig = JSON.stringify([tv.id, tv.name, tv.code, tv.listId, tv.payloadAt, tv.statusAt, tv.status, tv.paired, online, st, state.lists.map(l => l.id + l.name), Math.floor(nowSec() / 60) === Math.floor(tv.seenAt / 60) ? 0 : ago(tv.seenAt)]);
      const head = el('h3');
      head.appendChild(el('span', 'name', tv.name));
      card.appendChild(head);
      const chips = el('div', 'chips');
      if (tv.paired) {
        const on = el('span', 'chip' + (online ? '' : ' dim'));
        on.appendChild(el('span', 'dot' + (online ? ' on' : '')));
        on.appendChild(document.createTextNode(online ? 'Ligada agora' : 'Desligada · vista ' + ago(tv.seenAt)));
        chips.appendChild(on);
        if (tv.code) chips.appendChild(el('span', 'chip dim', tv.code));
        if (s && s.app) chips.appendChild(el('span', 'chip dim', 'app ' + s.app));
        const ends = s && s.for === tv.payloadAt ? expiry(s) : null;
        if (ends) chips.appendChild(el('span', 'chip ' + ends.tone, ends.text));
      } else chips.appendChild(el('span', 'chip dim', 'Anotação'));
      card.appendChild(chips);
      const pick = el('select');
      pick.appendChild(new Option('Nenhuma lista', ''));
      state.lists.forEach(list => pick.appendChild(new Option(list.name, list.id)));
      pick.value = tv.listId && listName(tv.listId) ? tv.listId : '';
      pick.setAttribute('aria-label', 'Lista de ' + tv.name);
      pick.disabled = tv.paired && !tv.key;
      pick.addEventListener('change', () => guard(null, async () => {
        pick.disabled = true;
        try {
          const list = state.lists.find(l => l.id === pick.value);
          await api('tv/assign', list ? { id: tv.id, listId: list.id, payload: tv.key ? await payloadFor(tv, list) : await seal(state.key, { note: true }) } : { id: tv.id, listId: null });
          await load();
          notice(list ? (tv.paired ? 'Lista enviada para ' + tv.name : 'Anotado: ' + tv.name + ' usa ' + list.name) : tv.name + ' ficou sem lista');
        } finally { pick.disabled = false; }
      }));
      card.appendChild(pick);
      card.appendChild(el('p', 'state ' + st[1], st[0]));
      if (tv.paired && tv.key && online) {
        // restarts the app on the TV from here (when it is stuck, or to fetch the list again)
        const again = el('button', 'ghost wide reload', 'Recarregar o app na TV');
        again.type = 'button';
        again.addEventListener('click', () => guard(again, async () => {
          if (!(await ask({ title: 'Recarregar "' + tv.name + '"?', text: 'O Mugar reinicia na TV e carrega a lista de novo. Se estiver passando algo, a imagem para por alguns segundos.', ok: 'Recarregar' }))) return;
          await api('tv/reload', { id: tv.id });
          notice(tv.name + ': recarregando');
        }));
        card.appendChild(again);
      }
      const row = el('div', 'row'), rename = el('button', 'ghost', 'Renomear'), remove = el('button', 'danger', 'Remover');
      rename.type = remove.type = 'button';
      rename.addEventListener('click', () => guard(rename, async () => {
        const got = await ask({ title: 'Renomear TV', fields: [{ id: 'name', label: 'Nome da TV', value: tv.name }], ok: 'Salvar' });
        if (!got || got.name === tv.name) return;
        await api('tv/rename', { id: tv.id, name: await seal(state.key, { name: got.name, code: tv.code }) }); await load();
      }));
      remove.addEventListener('click', () => guard(remove, async () => {
        const text = tv.paired ? 'A TV continua com a lista que já tem e volta a mostrar o código para parear.' : 'Some só a anotação.';
        if (!(await ask({ title: 'Remover "' + tv.name + '"?', text, ok: 'Remover', danger: true }))) return;
        await api('tv/remove', { id: tv.id }); await load();
      }));
      row.appendChild(remove); row.appendChild(rename); card.appendChild(row);
      return card;
    });
    if (!tvCards.length) {
      const empty = el('p', 'muted', 'Nenhuma TV ainda. Abra o app na TV: sem lista, ele mostra um código. Leia o código com a câmera do celular.');
      empty.dataset.sig = 'empty';
      tvCards.push(empty);
    }
    place($('tvs'), tvCards);
    $('tv-how').classList.toggle('hidden', !state.tvs.length);   // with no TV, the empty text already says how

    const listCards = state.lists.map(list => {
      const users = state.tvs.filter(tv => tv.listId === list.id);
      const card = el('div', 'card');
      card.dataset.id = list.id;
      const ends = users.map(tv => (tv.status && tv.status.for === tv.payloadAt ? tv.status : null)).filter(st => st && st.ok && typeof st.exp === 'number')
        .sort((a, b) => b.exp - a.exp).map(expiry)[0] || null;   // the latest date any of its TVs read
      card.dataset.sig = JSON.stringify([list.id, list.name, hostOf(list.url), users.map(tv => tv.id + tv.name + state.online.has(tv.id)), ends]);
      const head = el('h3');
      head.appendChild(el('span', 'name', list.name));
      card.appendChild(head);
      const chips = el('div', 'chips');
      chips.appendChild(el('span', 'chip dim', hostOf(list.url) || 'endereço'));   // the server only: the rest holds the login
      if (ends) chips.appendChild(el('span', 'chip ' + ends.tone, ends.text));
      card.appendChild(chips);
      const used = el('div', 'chips');
      if (users.length) users.forEach(tv => used.appendChild(tvChip(tv)));
      else used.appendChild(el('span', 'chip dim', 'Nenhuma TV usa esta lista'));
      card.appendChild(used);
      const row = el('div', 'row'), edit = el('button', 'ghost', 'Editar'), remove = el('button', 'danger', 'Apagar');
      edit.type = remove.type = 'button';
      edit.addEventListener('click', () => openForm(list));
      remove.addEventListener('click', () => guard(remove, async () => {
        const text = users.length ? users.map(tv => tv.name).join(', ') + ' continua(m) com a lista que já tem, mas fica(m) sem lista escolhida.' : 'Nenhuma TV usa esta lista.';
        if (!(await ask({ title: 'Apagar "' + list.name + '"?', text, ok: 'Apagar', danger: true }))) return;
        await api('list/remove', { id: list.id }); await load();
      }));
      row.appendChild(remove); row.appendChild(edit); card.appendChild(row);
      return card;
    });
    if (!listCards.length) { const empty = el('p', 'muted', 'Nenhuma lista ainda.'); empty.dataset.sig = 'empty'; listCards.push(empty); }
    place($('lists'), listCards);
    paintPairing();
  }

  /* ---------- lists ---------- */
  function openForm(list) {
    state.editing = list ? list.id : '';
    $('list-form-title').textContent = list ? 'Editar lista' : 'Nova lista';
    $('list-name').value = list ? list.name : '';
    $('list-url').value = '';   // the saved address is never put back on screen
    $('list-form-hint').classList.toggle('hidden', !list);
    $('list-form').classList.remove('hidden'); $('list-add').classList.add('hidden');
    $('list-form').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    $('list-name').focus();
  }
  function closeForm() { $('list-form').classList.add('hidden'); $('list-add').classList.remove('hidden'); $('list-url').value = ''; $('list-name').value = ''; state.editing = ''; }
  async function saveList() {
    const old = state.lists.find(l => l.id === state.editing);
    const name = $('list-name').value.trim().slice(0, 40), typed = $('list-url').value.trim();
    // both are required, also when editing: to keep the saved address, cancel instead
    if (!name) { $('list-name').focus(); throw new Error('O nome é obrigatório'); }
    if (!typed) { $('list-url').focus(); throw new Error('O endereço é obrigatório'); }
    let ok;
    try { ok = /^https?:$/.test(new URL(typed).protocol); } catch (e) { ok = false; }
    if (!ok || /\s/.test(typed) || typed.length > 2000) { $('list-url').focus(); throw new Error('Isso não parece um endereço de lista (deve começar com http:// ou https://)'); }
    const list = { id: old ? old.id : hex(random(16)), name, url: typed };
    // the list and its copy for every TV on it go in one request: the server stores all or nothing
    const users = state.tvs.filter(tv => tv.listId === list.id && tv.paired && tv.key);
    const send = [];
    for (const tv of users) send.push({ tv: tv.id, payload: await payloadFor(tv, list) });
    await api('list/save', { id: list.id, enc: await seal(state.key, { name: list.name, url: list.url }), send });
    closeForm(); await load();
    notice(users.length ? 'Lista salva e enviada para ' + users.map(tv => tv.name).join(', ') : 'Lista salva');
  }
  async function paste() {
    try { const text = (await navigator.clipboard.readText()).trim(); if (text) $('list-url').value = text; else notice('A área de transferência está vazia', true); }
    catch (e) { notice('O navegador não deixou colar: toque no campo e cole', true); }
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
  function dropPairing() { state.pair = null; try { sessionStorage.removeItem('mugar.pair'); } catch (e) { /* nothing kept */ } $('pair').classList.add('hidden'); }
  function offerPairing() {
    if (state.badLink) { state.badLink = false; notice('Não deu para ler este QR. Atualize o app da TV para a versão nova e leia o código de novo.', true); }
    if (!state.pair) return;
    const known = state.tvs.find(tv => tv.id === state.pair.id);
    if (known) { dropPairing(); notice('Esta TV já está pareada como "' + known.name + '". Nada mudou.'); }
  }
  function paintPairing() {
    const p = state.pair;
    $('pair').classList.toggle('hidden', !p);
    if (!p) return;
    $('pair-code').textContent = p.code || '…';
    const pick = $('pair-replace'), old = pick.value, choices = state.tvs.filter(tv => tv.paired);
    pick.textContent = '';
    pick.appendChild(new Option('Não, é uma TV nova', ''));
    choices.forEach(tv => pick.appendChild(new Option('Sim, substitui "' + tv.name + '"', tv.id)));
    pick.value = choices.some(tv => tv.id === old) ? old : '';
    $('pair-replace-field').classList.toggle('hidden', !choices.length);
    $('pair-hint').classList.toggle('hidden', !pick.value);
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
    dropPairing(); $('pair-name').value = '';
    await load();
    notice(list ? 'TV pareada e com a lista "' + list.name + '"' : 'TV pareada. Agora escolha a lista dela.');
  }

  /* ---------- account ---------- */
  async function changePassword() {
    const got = await ask({ title: 'Trocar senha', text: 'Os outros aparelhos saem e precisam entrar com a senha nova.', ok: 'Trocar',
      fields: [{ id: 'old', label: 'Senha atual', type: 'password' }, { id: 'next', label: 'Senha nova (12 ou mais)', type: 'password' }, { id: 'again', label: 'Repita a senha nova', type: 'password' }] });
    if (!got) return;
    if (got.next.length < 12) throw new Error('A senha nova precisa de 12 caracteres ou mais');
    if (got.next !== got.again) throw new Error('As senhas novas não são iguais');
    const info = await api('state'), oldKeys = await passwordKeys(got.old, info.salt, info.iter);
    const salt = toB64(random(16)), keys = await passwordKeys(got.next, salt, ITER);
    await api('password', { old: oldKeys.auth, salt, iter: ITER, auth: keys.auth, vault: await seal(keys.wrap, state.key) });
    state.kdf = null;
    notice('Senha trocada');
    liveStart();
  }

  /* ---------- start ---------- */
  async function enter() { show('main'); placeholders(); await load(); liveStart(); }
  async function start() {
    takePairing();
    try { state.session = localStorage.getItem('mugar.session') || ''; const key = localStorage.getItem('mugar.key'); state.key = key ? fromB64(key) : null; } catch (e) { state.session = ''; state.key = null; }
    if (state.session && state.key) {
      try { await enter(); return; } catch (e) { if (state.session) { show('main'); notice(e.message, true); return; } }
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
  $('logout').addEventListener('click', () => guard($('logout'), async () => { try { await api('logout', {}); } finally { signedOut(); state.kdf = null; } }));
  $('logout-all').addEventListener('click', () => guard($('logout-all'), async () => {
    if (!(await ask({ title: 'Sair de todos os aparelhos?', text: 'Este e todos os outros aparelhos precisam entrar de novo. As TVs não são afetadas.', ok: 'Sair de todos', danger: true }))) return;
    try { await api('logout-all', {}); } finally { signedOut(); state.kdf = null; }
  }));
  $('password').addEventListener('click', () => guard($('password'), changePassword));
  $('menu-btn').addEventListener('click', event => { event.stopPropagation(); menu($('menu').classList.contains('hidden')); });
  document.addEventListener('click', event => { if (!$('menu').classList.contains('hidden') && !$('menu').contains(event.target)) menu(false); });
  $('menu').addEventListener('click', event => { if (event.target.closest('button.item')) menu(false); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('menu').classList.contains('hidden')) { menu(false); $('menu-btn').focus(); } });
  $('list-add').addEventListener('click', () => openForm(null));
  $('list-cancel').addEventListener('click', closeForm);
  $('list-form').addEventListener('submit', event => { event.preventDefault(); guard($('list-save'), saveList); });
  if (navigator.clipboard && navigator.clipboard.readText) { $('list-paste').classList.remove('hidden'); $('list-paste').addEventListener('click', paste); }
  $('pair-go').addEventListener('click', () => guard($('pair-go'), pairTv));
  $('pair-no').addEventListener('click', dropPairing);
  $('pair-replace').addEventListener('change', () => { $('pair-hint').classList.toggle('hidden', !$('pair-replace').value); });
  document.addEventListener('focusout', () => { if (state.dirty) setTimeout(() => { if (state.dirty && !$('view-main').contains(document.activeElement)) { state.dirty = false; render(); } }, 0); });
  window.addEventListener('hashchange', () => { takePairing(); if (state.session && state.key) { paintPairing(); offerPairing(); } });
  setInterval(() => { if (state.session && state.key && !document.hidden && !state.live) load().catch(() => null); }, 30000);   // without the live connection
  start().catch(error => { show('login'); notice(error.message || 'Sem conexão com o servidor', true); });
})();
