// The left side of the search: actions as drawings, letters, numbers apart, last searches and suggestions, and speaking
// through the TV's own keyboard. General search and the three scoped ones, at the three interface sizes.
const { chromium } = require('playwright');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const check = (name, ok, detail) => console.log((ok ? 'ok   ' : 'LASTERROR ') + name + (detail === undefined ? '' : ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))));
  await p.addInitScript(fs.readFileSync(require('path').join(__dirname, 'avmock.js'), 'utf8'));
  await p.goto('http://localhost:8765/?url=' + encodeURIComponent('http://localhost:8765/get.php?username=teste&password=segredo&type=m3u_plus&output=m3u8'));
  await p.waitForFunction(() => data.movies.loaded && data.series.loaded, null, { timeout: 60000 }); await sleep(1500);
  const key = async (k, n = 1) => { for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(70); } };
  const at = () => p.evaluate(() => { const e = document.activeElement, z = zoneOf(e); return (z ? zoneName(z) : '-') + ':' + (e.getAttribute('data-k') || e.getAttribute('data-s') || e.getAttribute('data-key') || ''); });
  const side = () => p.evaluate(() => ({ q: ui.search.query, title: document.querySelector('#ssug-head b').textContent, off: $('ssug-head').classList.contains('off'), hint: document.querySelector('#ssug-head span').textContent, list: ui.search.sugs.map(s => s.text), icons: ui.search.sugs.map(s => s.icon), notes: ui.search.sugs.map(s => s.note), dom: [...$('ssug').children].map(x => x.querySelector('.t').textContent), none: $('ssug-none').textContent, info: $('vsearch-info').textContent }));
  const type = async text => { await p.evaluate(t => { searchKey('clear'); t.split('').forEach(c => searchKey(c === ' ' ? 'space' : c)); }, text); await sleep(450); };
  const open = async scope => { await p.evaluate(s => { if (ui.search) closeSearch(); openSearch(s); }, scope); await sleep(400); };

  // names a real catalogue has, so the suggestions can be told apart
  await p.evaluate(() => {
    const add = (kind, name, more) => { const it = Object.assign({}, data[kind].items[5], { key: 'T' + kind + name, id: 'T' + name, name, norm: '', sk: '', logo: '', adult: false, variants: null, v: data[kind].items[5].v, rating: '' }, more); it.norm = normalize(name); data[kind].items.push(it); return it; };
    ['Homem-Aranha: Sem Volta para Casa', 'Homem-Aranha: Longe de Casa', 'Homem-Aranha 2', 'Velozes e Furiosos 5', 'Velozes e Furiosos 8', 'Velozes e Furiosos', 'Zumbilândia', 'Um Zumbi Camarada'].forEach(n => add('movies', n));
    ['Homem de Ferro (Animação)', 'Zumbis na Neblina'].forEach(n => add('series', n));
    ['Homem TV FHD', 'Zumbi News'].forEach(n => add('live', n));
    ['movies', 'series', 'live'].forEach(k => { data[k].items = data[k].items.slice(); });
  });

  // ---- the keys
  await open('all');
  const keys = await p.evaluate(() => { const q = s => [...document.querySelectorAll(s)], box = e => e.getBoundingClientRect(); const a = q('#sact button'), l = q('#skeys button'), n = q('#snums button');
    return { acts: a.map(x => x.getAttribute('data-k') + '/' + x.getAttribute('aria-label')).join(), drawn: a.every(x => x.textContent.trim() === '' && x.querySelector('svg').getBoundingClientRect().width >= 38), letters: l.map(x => x.textContent).join(''), nums: n.map(x => x.textContent).join(''),
      apart: box(n[0]).top - box(l[25]).bottom > 2 * (box(l[7]).top - box(l[0]).bottom), edges: [a, l.slice(0, 7), n].map(r => [Math.round(box(r[0]).left), Math.round(box(r[r.length - 1]).right)].join('-')) }; });
  check('actions are drawings only, with a name for each', keys.acts === 'mic/Falar,space/Espaço,del/Apagar letra,clear/Limpar tudo' && keys.drawn, keys);
  check('letters, and the numbers apart under them, on the same edges', keys.letters === 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' && keys.nums === '1234567890' && keys.apart && new Set(keys.edges).size === 1, keys);
  check('opens on the first letter', await at() === 'skeys:a');
  await key('ArrowUp'); check('Up from a letter: the action over it, and its name is written', await at() === 'sact:mic' && await p.evaluate(() => $('skey-name').textContent) === 'Falar', await at());
  await key('ArrowRight', 3); check('to the last action', await at() === 'sact:clear'); await key('ArrowDown'); check('Down: the letter under it', ['skeys:f', 'skeys:g'].includes(await at()), await at()); check('the name goes away', await p.evaluate(() => $('skey-name').textContent) === '');
  await p.evaluate(() => $('skeys').children[25].focus()); await key('ArrowDown'); check('from Z down: the number under it', ['snums:6', 'snums:7', 'snums:8'].includes(await at()), await at()); await key('ArrowUp'); check('and back up to the last row', /skeys:[vwxyz]/.test(await at()), await at());
  await type('abc'); await p.evaluate(() => $('sact').children[2].focus()); await key('Enter'); check('erase takes one letter', (await side()).q === 'ab');
  await p.keyboard.down('Enter'); await sleep(800); await p.keyboard.up('Enter'); await sleep(200); check('held: takes everything', (await side()).q === '');

  // ---- suggestions
  let s = await side(); check('nothing searched yet: says what comes here', s.title === 'Buscas recentes' && !s.dom.length && /aparece aqui/.test(s.none) && !s.hint, s);
  await type('homem'); s = await side();
  check('suggestions: the name up to the colon, once, with how many; numbers and quality left out', s.title === 'Sugestões' && s.dom.join() === s.list.join() && s.list.filter(x => x === 'Homem-Aranha').length === 1 && s.notes[s.list.indexOf('Homem-Aranha')] === '3 filmes' && s.list.includes('Homem TV') && s.list.includes('Homem de Ferro') && s.notes[s.list.indexOf('Homem TV')] === 'Canal' && s.notes[s.list.indexOf('Homem de Ferro')] === 'Série', s);
  await open('live'); await type('h'); s = await side(); check('a quality is never a suggestion', s.list.includes('HBO') && !s.list.some(x => /^(?:F?HD|4K|SD)$/i.test(x)), s); await open('all');
  await type('z'); s = await side(); check('general search: one of each kind among them', ['live', 'movies', 'series'].every(k => s.icons.includes(k)), s);
  await type('zumbi'); s = await side(); check('a match inside a name gives the whole name', s.list.includes('Um Zumbi Camarada') && s.list.indexOf('Zumbilândia') >= 0 && s.list.indexOf('Zumbilândia') < s.list.indexOf('Um Zumbi Camarada'), s);
  await type('velozes'); s = await side(); check('titles that differ by a number are one', s.list[0] === 'Velozes e Furiosos' && s.notes[0] === '3 filmes', s);
  const kept = await p.evaluate(async () => { searchKey('clear'); 'homem'.split('').forEach(searchKey); await new Promise(r => setTimeout(r, 400)); const a = [...$('ssug').children]; a.forEach(x => { x.__was = true; }); searchKey('space'); await new Promise(r => setTimeout(r, 400)); return [...$('ssug').children].filter(x => x.__was).length + '/' + $('ssug').children.length; }); check('typing on: what stays is not written again', /^(\d+)\/\1$/.test(kept) && !/^0/.test(kept), kept);
  await type('homem'); await p.evaluate(() => $('snums').children[0].focus()); await key('ArrowDown'); check('Down from the numbers: the first suggestion', (await at()).indexOf('ssug:' + (await side()).list[0]) === 0, await at());
  await p.evaluate(() => { [...$('ssug').children].filter(x => /^Homem-Aranha/.test(x.getAttribute('data-s')))[0].focus(); }); await key('Enter'); await sleep(400); s = await side();
  check('OK writes it and goes to the results of its kind', s.q === 'Homem-Aranha' && /^sr-movies:/.test(await at()) && /^3 resultados/.test(s.info), [s, await at()]);
  check('and offers the next step', s.list.some(x => /^Homem-Aranha: Longe/.test(x)) && !s.list.includes('Homem-Aranha'), s);
  await key('ArrowLeft'); check('Left goes back to where the results were reached from', /^ssug:/.test(await at()), await at());
  await p.evaluate(() => $('skeys').children[3].focus()); await key('ArrowRight', 4); await key('ArrowLeft'); check('and from the letters, to the letter', await at() === 'skeys:g', await at());
  await type('homem aranha'); s = await side(); check('written without the hyphen it finds the same', /^3 resultados/.test(s.info), s.info);

  await p.evaluate(() => { const it = Object.assign({}, data.movies.items[5], { key: 'Tacc', name: 'CORAÇÃO de Pássaro: Órfã', norm: '', sk: '', adult: false }); it.norm = normalize(it.name); data.movies.items = data.movies.items.concat(it); });
  await type('coracao de passaro orfa'); s = await side(); check('capitals, accents and the cedilla make no difference', /^1 resultado$/.test(s.info), s.info);
  await type('homem aranha');

  // ---- last searches
  await type(''); s = await side(); check('nothing typed: the last searches, the newest first', s.title === 'Buscas recentes' && s.dom[0] === 'Homem-Aranha' && /remover/.test(s.hint) && s.icons[0] === 'recent', s);
  await type('zumbilandia'); await p.evaluate(() => focusResults('movies')); await key('Enter'); await sleep(500); check('a result opens its page', await p.evaluate(() => ui.detail && ui.detail.item.name) === 'Zumbilândia'); await key('Escape'); await sleep(300); await type(''); s = await side(); check('a title opened from the search is remembered by its name', s.dom.join() === 'Zumbilândia,Homem-Aranha', s);
  await open('series'); s = await side(); check('a scoped search shows only its own', !s.dom.length, s); await open('movies'); s = await side(); check('films: theirs', s.dom.length === 2, s);
  await type('homem'); s = await side(); check('scoped: suggestions of that kind only, no kind written', s.icons.every(i => i === 'movies') && s.notes.every(n => !n || /filmes$/.test(n)), s);
  await open('all'); await p.evaluate(() => { $('ssug').children[0].focus(); }); await p.keyboard.down('Enter'); await sleep(800); await p.keyboard.up('Enter'); await sleep(300); s = await side(); check('holding OK removes one, the focus stays in the list', s.dom.join() === 'Homem-Aranha' && /^ssug:/.test(await at()) && await p.evaluate(() => searches.length === 1 && JSON.parse(localStorage.getItem(LS_SEARCHES)).length === 1), [s, await at()]);
  await key('Enter'); await sleep(400); check('OK on one searches it again', (await side()).q === 'Homem-Aranha' && /^sr-/.test(await at()), await at());
  await p.evaluate(() => { for (let i = 0; i < 40; i++) noteSearch('Busca ' + i, 'live'); }); check('capped, per list, in the backup', await p.evaluate(() => searches.length === SEARCHES_KEPT && LIST_KEYS.includes('mugarIptv.searches') && !!backupValues()[LS_SEARCHES] && backupApply(backupText({ [LS_SEARCHES]: '[]' })) && !backupApply(backupText({ [LS_SEARCHES]: '{}' })))); await p.evaluate(() => { searches = []; saveJson(LS_SEARCHES, searches); });

  // ---- speaking: a real field, the TV's keyboard writes in it
  const say = text => p.evaluate(t => { const i = $('svoice'); i.value = t; i.dispatchEvent(new Event('input', { bubbles: true })); }, text);
  const voice = () => p.evaluate(() => ({ on: $('vsearch').classList.contains('voice'), field: document.activeElement.id === 'svoice' && !document.activeElement.readOnly, tip: $('voice-tip').offsetHeight > 0 && $('voice-tip').textContent.trim().replace(/\s+/g, ' ') }));
  await open('all'); await key('ArrowUp'); await key('Enter'); await sleep(200); let v = await voice(); check('the microphone key opens a real field and says what to do', v.on && v.field && /Segure o botão do microfone/.test(v.tip), v);
  await say('Homem Aranha.'); await sleep(500); s = await side(); check('what is said is searched as it comes', s.q === 'Homem Aranha' && /^3 resultados/.test(s.info), s); check('the field waits a moment', (await voice()).on);
  await sleep(1500); v = await voice(); check('then closes by itself, on the results', !v.on && /^sr-movies:/.test(await at()) && await p.evaluate(() => $('svoice').readOnly && $('vsearch-query').textContent === 'Homem Aranha'), [v, await at()]);
  await p.evaluate(() => { $('sact').children[0].focus(); }); await key('Enter'); await sleep(200); for (const t of ['z', 'zu', 'zum']) { await say(t); await sleep(60); } await sleep(1900); check('typed there letter by letter: it stays open', (await voice()).on && (await side()).q === 'zum');
  await p.evaluate(() => { const e = new Event('keydown', { bubbles: true, cancelable: true }); e.keyCode = KEY.IME_DONE; document.dispatchEvent(e); }); await sleep(300); check('"Done" of the TV keyboard closes it', !(await voice()).on && /^sr-/.test(await at()), await at());
  await p.evaluate(() => { $('sact').children[0].focus(); }); await key('Enter'); await sleep(200); await key('Escape'); await sleep(300); s = await side(); check('Back with nothing said: what was typed is still there, on the microphone key', !(await voice()).on && s.q === 'zum' && await at() === 'sact:mic' && await p.evaluate(() => !!ui.search), [s.q, await at()]);
  await key('Enter'); await sleep(200); await p.evaluate(() => closeSearch()); await sleep(200); check('closing the search closes the field', !(await voice()).on && await p.evaluate(() => $('svoice').readOnly && !ui.search && !timers.voice || !ui.search));

  // ---- everything whole at the three sizes, in the four searches
  for (const sc of [0, 1, 2]) { await p.evaluate(x => { settings.uiScale = x; applyUiScale(); }, sc);
    for (const scope of ['all', 'live', 'movies', 'series']) { await open(scope); await type('a');
      const fit = await p.evaluate(() => { const r = e => e.getBoundingClientRect(), col = r(document.querySelector('.vs-side')), all = [...document.querySelectorAll('.vs-side button, .vs-field, #ssug-head')].map(r); return { n: $('ssug').children.length, inside: all.every(b => b.left >= col.left - 1 && b.right <= col.right + 1 && b.bottom <= innerHeight - 8), scroll: document.querySelector('.vs-side').scrollHeight <= document.querySelector('.vs-side').clientHeight + 1 }; });
      check('column whole (size ' + sc + ', ' + scope + ')', fit.inside && fit.scroll && fit.n > 0, fit); } }
  console.log('errs', errs, await p.evaluate(() => ui.lastError || '')); if (errs.length || await p.evaluate(() => ui.lastError)) console.log('LASTERROR page errors');
  await b.close();
})();
