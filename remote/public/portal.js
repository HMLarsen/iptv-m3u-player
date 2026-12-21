/*
 * Mugar IPTV remote, the owner's side. Everything secret is handled here, in the browser:
 * the password becomes two keys (one unwraps the vault key, the other proves who you are to the server),
 * list addresses are encrypted with the vault key before they are stored, and each TV's copy of its list is
 * encrypted with that TV's own key, which arrives in the fragment of the pairing link (never sent anywhere).
 */
(() => {
  'use strict';
  const ITER = 600000;
  const $ = id => document.getElementById(id);
  const enc = new TextEncoder(), dec = new TextDecoder();
  const state = { session: '', key: null, lists: [], tvs: [], now: 0, editing: '', pair: null };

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
  async function sha256(text) { return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text))); }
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
  // What a TV shows in its QR code is one secret; its server token and its encryption key both come from it.
  async function tvKeys(secret) {
    return { token: toB64(await sha256('mugar-tv-token|' + secret)), key: await sha256('mugar-tv-key|' + secret) };
  }

  /* ---------- server ---------- */
  async function api(method, path, body) {
    const headers = {};
    if (state.session) headers.Authorization = 'Bearer ' + state.session;
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch('/api/' + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    let data = null;
    try { data = await res.json(); } catch (e) { /* no body */ }
    if (res.status === 401 && state.session) { forget(); show('login'); throw new Error('Entre de novo'); }
    if (!res.ok) throw new Error((data && data.error) || 'O servidor respondeu ' + res.status);
    return data;
  }
  function remember() { try { localStorage.setItem('mugar.session', state.session); localStorage.setItem('mugar.key', toB64(state.key)); } catch (e) { /* private mode: stays for this visit */ } }
  function forget() { state.session = ''; state.key = null; try { localStorage.removeItem('mugar.session'); localStorage.removeItem('mugar.key'); } catch (e) { /* nothing kept */ } }

  /* ---------- screen ---------- */
  function show(view) {
    ['loading', 'setup', 'login', 'main'].forEach(name => $('view-' + name).classList.toggle('hidden', name !== view));
    $('logout').classList.toggle('hidden', view !== 'main');
  }
  let noticeTimer = 0;
  function notice(text, bad) {
    const box = $('notice');
    clearTimeout(noticeTimer);
    box.textContent = text; box.classList.toggle('bad', !!bad); box.classList.toggle('hidden', !text);
    if (text && !bad) noticeTimer = setTimeout(() => box.classList.add('hidden'), 5000);
  }
  async function guard(button, work) {
    if (button) button.disabled = true;
    try { await work(); } catch (error) { notice(error.message || 'Não deu certo', true); } finally { if (button) button.disabled = false; }
  }
  function el(tag, cls, text) { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; }
  function ago(seconds) {
    if (!seconds) return 'nunca';
    const d = Math.max(0, state.now - seconds);
    if (d < 90) return 'agora há pouco';
    if (d < 5400) return 'há ' + Math.round(d / 60) + ' min';
    if (d < 129600) return 'há ' + Math.round(d / 3600) + ' h';
    return 'há ' + Math.round(d / 86400) + ' dias';
  }
  const count = n => Number(n || 0).toLocaleString('pt-BR');

  /* ---------- data ---------- */
  async function load() {
    const data = await api('GET', 'data');
    state.now = data.now;
    state.lists = [];
    for (const row of data.lists) {
      try { state.lists.push(Object.assign({ id: row.id }, await open(state.key, row.enc))); } catch (e) { state.lists.push({ id: row.id, name: '(ilegível)', url: '' }); }
    }
    state.tvs = [];
    for (const row of data.tvs) {
      const tv = { id: row.id, name: '(ilegível)', key: null, listId: row.list_id, payloadAt: row.payload_at, statusAt: row.status_at, seenAt: row.seen_at, paired: !!row.paired, status: null };
      try { tv.name = (await open(state.key, row.name)).name; } catch (e) { /* keeps the placeholder */ }
      if (row.key) { try { tv.key = await openBytes(state.key, row.key); } catch (e) { tv.key = null; } }
      if (row.status && tv.key) { try { tv.status = await open(tv.key, row.status); } catch (e) { tv.status = null; } }
      state.tvs.push(tv);
    }
    render();
  }
  // The list a TV is to use, encrypted so that only that TV can read it.
  function payloadFor(tv, list) {
    return tv.key ? seal(tv.key, { url: list.url, name: list.name }) : seal(state.key, { note: true });
  }
  async function assign(tv, listId) {
    const list = state.lists.find(l => l.id === listId);
    await api('PUT', 'tvs/' + tv.id, list ? { listId: list.id, payload: await payloadFor(tv, list) } : { listId: null });
  }
  function hostOf(url) { try { return new URL(url).host; } catch (e) { return ''; } }

  function tvState(tv) {
    if (!tv.paired) return ['Sem o app: só anotação', ''];
    if (!tv.listId) return ['Sem lista escolhida · vista ' + ago(tv.seenAt), ''];
    const s = tv.status;
    if (!s || s.for !== tv.payloadAt) return ['Aguardando a TV buscar · vista ' + ago(tv.seenAt), ''];
    if (!s.ok) return ['A TV não conseguiu abrir esta lista' + (s.error ? ': ' + String(s.error).slice(0, 120) : '') + ' · ' + ago(tv.statusAt), 'bad'];
    return ['Aplicada · ' + count(s.live) + ' canais, ' + count(s.movies) + ' filmes, ' + count(s.series) + ' séries · ' + ago(tv.statusAt), 'ok'];
  }
  function render() {
    const tvs = $('tvs'), lists = $('lists');
    tvs.textContent = ''; lists.textContent = '';
    if (!state.tvs.length) tvs.appendChild(el('p', 'muted', 'Nenhuma TV ainda. No app da TV: Ajustes → Controle pelo celular, e leia o código com este aparelho.'));
    state.tvs.forEach(tv => {
      const card = el('div', 'card'), head = el('h3');
      head.appendChild(el('span', '', tv.name));
      card.appendChild(head);
      const pick = el('select');
      pick.appendChild(new Option('Nenhuma lista', ''));
      state.lists.forEach(list => pick.appendChild(new Option(list.name, list.id)));
      pick.value = tv.listId || '';
      pick.setAttribute('aria-label', 'Lista de ' + tv.name);
      pick.addEventListener('change', () => guard(pick, async () => { await assign(tv, pick.value); await load(); notice(pick.value ? 'Lista enviada para ' + tv.name : tv.name + ' ficou sem lista'); }));
      card.appendChild(pick);
      const st = tvState(tv);
      card.appendChild(el('p', 'state ' + st[1], st[0]));
      const row = el('div', 'row'), rename = el('button', 'ghost', 'Renomear'), remove = el('button', 'danger', 'Remover');
      rename.type = remove.type = 'button';
      rename.addEventListener('click', () => guard(rename, async () => {
        const name = (window.prompt('Nome da TV', tv.name) || '').trim().slice(0, 40);
        if (!name || name === tv.name) return;
        await api('PUT', 'tvs/' + tv.id, { name: await seal(state.key, { name }) }); await load();
      }));
      remove.addEventListener('click', () => guard(remove, async () => {
        if (!window.confirm('Remover "' + tv.name + '"? A TV continua com a lista que já tem, mas deixa de receber trocas.')) return;
        await api('DELETE', 'tvs/' + tv.id); await load();
      }));
      row.appendChild(rename); row.appendChild(remove); card.appendChild(row);
      tvs.appendChild(card);
    });
    if (!state.lists.length) lists.appendChild(el('p', 'muted', 'Nenhuma lista ainda.'));
    state.lists.forEach(list => {
      const card = el('div', 'card'), head = el('h3'), used = state.tvs.filter(tv => tv.listId === list.id).map(tv => tv.name);
      head.appendChild(el('span', '', list.name));
      head.appendChild(el('small', '', hostOf(list.url)));   // the server only: the rest of the address holds the login
      card.appendChild(head);
      card.appendChild(el('p', 'state', used.length ? 'Em uso: ' + used.join(', ') : 'Nenhuma TV usa esta lista'));
      const row = el('div', 'row'), edit = el('button', 'ghost', 'Editar'), remove = el('button', 'danger', 'Apagar');
      edit.type = remove.type = 'button';
      edit.addEventListener('click', () => openForm(list));
      remove.addEventListener('click', () => guard(remove, async () => {
        if (!window.confirm('Apagar "' + list.name + '"?' + (used.length ? ' ' + used.join(', ') + ' fica(m) sem lista escolhida.' : ''))) return;
        await api('DELETE', 'lists/' + list.id); await load();
      }));
      row.appendChild(edit); row.appendChild(remove); card.appendChild(row);
      lists.appendChild(card);
    });
    $('pair').classList.toggle('hidden', !state.pair);
  }
  function openForm(list) {
    state.editing = list ? list.id : '';
    $('list-form-title').textContent = list ? 'Editar lista' : 'Nova lista';
    $('list-name').value = list ? list.name : '';
    $('list-url').value = '';   // the saved address is never put back on screen
    $('list-form-hint').classList.toggle('hidden', !list);
    $('list-form').classList.remove('hidden'); $('list-add').classList.add('hidden');
    $('list-name').focus();
  }
  function closeForm() { $('list-form').classList.add('hidden'); $('list-add').classList.remove('hidden'); $('list-url').value = ''; }
  async function saveList() {
    const old = state.lists.find(l => l.id === state.editing);
    const name = $('list-name').value.trim().slice(0, 40), typed = $('list-url').value.trim();
    if (!name) throw new Error('Dê um nome à lista');
    if (!typed && !old) throw new Error('Cole o endereço da lista');
    if (typed) {
      let ok;
      try { ok = /^https?:$/.test(new URL(typed).protocol); } catch (e) { ok = false; }
      if (!ok || /\s/.test(typed)) throw new Error('Isso não parece um endereço de lista (deve começar com http:// ou https://)');
    }
    const list = { id: old ? old.id : hex(random(16)), name, url: typed || old.url };
    await api('PUT', 'lists/' + list.id, { enc: await seal(state.key, { name: list.name, url: list.url }) });
    // every TV on this list gets the new version
    const users = state.tvs.filter(tv => tv.listId === list.id);
    for (const tv of users) await api('PUT', 'tvs/' + tv.id, { listId: list.id, payload: await payloadFor(tv, list) });
    closeForm(); await load();
    notice(users.length ? 'Lista salva e enviada para ' + users.map(tv => tv.name).join(', ') : 'Lista salva');
  }

  /* ---------- pairing ---------- */
  // The link in the TV's QR code ends in #p=<id>.<secret>. The fragment is not sent to any server; it is taken
  // out of the address bar at once and kept only until the pairing is done.
  function takePairing() {
    const found = /^#p=([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/.exec(window.location.hash);
    if (found) {
      try { sessionStorage.setItem('mugar.pair', found[1] + '.' + found[2]); } catch (e) { /* kept in memory below */ }
      state.pair = { id: found[1], secret: found[2] };
      history.replaceState(null, '', window.location.pathname);
      return;
    }
    let kept;
    try { kept = sessionStorage.getItem('mugar.pair') || ''; } catch (e) { kept = ''; }
    const parts = kept.split('.');
    if (parts.length === 2) state.pair = { id: parts[0], secret: parts[1] };
  }
  function dropPairing() { state.pair = null; try { sessionStorage.removeItem('mugar.pair'); } catch (e) { /* nothing kept */ } $('pair').classList.add('hidden'); }
  async function pairTv() {
    const name = $('pair-name').value.trim().slice(0, 40);
    if (!name) throw new Error('Dê um nome à TV');
    if (state.tvs.some(tv => tv.id === state.pair.id)) { dropPairing(); throw new Error('Esta TV já está pareada'); }
    const keys = await tvKeys(state.pair.secret);
    await api('PUT', 'tvs/' + state.pair.id, { name: await seal(state.key, { name }), tokenHash: hex(await sha256(keys.token)), key: await seal(state.key, keys.key) });
    dropPairing(); $('pair-name').value = '';
    await load();
    notice('TV pareada. Agora escolha a lista dela.');
  }

  /* ---------- start ---------- */
  async function enter() { show('main'); await load(); }
  async function start() {
    takePairing();
    try { state.session = localStorage.getItem('mugar.session') || ''; const key = localStorage.getItem('mugar.key'); state.key = key ? fromB64(key) : null; } catch (e) { state.session = ''; state.key = null; }
    if (state.session && state.key) { try { await enter(); return; } catch (e) { if (state.session) { notice(e.message, true); return; } } }
    const info = await api('GET', 'state');
    state.kdf = info;
    show(info.setup ? 'login' : 'setup');
  }
  $('setup-go').addEventListener('click', () => guard($('setup-go'), async () => {
    const pass = $('setup-pass').value;
    if (pass.length < 12) throw new Error('A senha precisa de 12 caracteres ou mais');
    if (pass !== $('setup-pass2').value) throw new Error('As duas senhas não são iguais');
    const salt = toB64(random(16)), keys = await passwordKeys(pass, salt, ITER), vaultKey = random(32);
    const res = await api('POST', 'setup', { code: $('setup-code').value.trim(), salt, iter: ITER, auth: keys.auth, vault: await seal(keys.wrap, vaultKey) });
    state.session = res.session; state.key = vaultKey; remember();
    $('setup-pass').value = $('setup-pass2').value = $('setup-code').value = '';
    await enter();
  }));
  $('login-go').addEventListener('click', () => guard($('login-go'), async () => {
    const info = state.kdf || await api('GET', 'state');
    const keys = await passwordKeys($('login-pass').value, info.salt, info.iter);
    const res = await api('POST', 'login', { auth: keys.auth });
    state.key = await openBytes(keys.wrap, res.vault); state.session = res.session; remember();
    $('login-pass').value = '';
    notice('');
    await enter();
  }));
  $('login-pass').addEventListener('keydown', event => { if (event.key === 'Enter') $('login-go').click(); });
  $('logout').addEventListener('click', () => guard($('logout'), async () => { try { await api('POST', 'logout'); } finally { forget(); state.kdf = null; show('login'); } }));
  $('list-add').addEventListener('click', () => openForm(null));
  $('list-cancel').addEventListener('click', closeForm);
  $('list-save').addEventListener('click', () => guard($('list-save'), saveList));
  $('pair-go').addEventListener('click', () => guard($('pair-go'), pairTv));
  $('pair-no').addEventListener('click', dropPairing);
  $('tv-add').addEventListener('click', () => guard($('tv-add'), async () => {
    const name = (window.prompt('Nome da TV') || '').trim().slice(0, 40);
    if (!name) return;
    await api('PUT', 'tvs/' + hex(random(16)), { name: await seal(state.key, { name }) }); await load();
  }));
  start().catch(error => { show('login'); notice(error.message || 'Sem conexão com o servidor', true); });
})();
