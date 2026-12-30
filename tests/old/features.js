// Does the app use anything the oldest TV's engine (Chromium 69) does not have? Every property, value, selector and
// at-rule of style.css, and every name in the app's scripts, is looked up in MDN's compatibility data. What is newer must
// be in the lists below, each with the reason it is safe there; anything else fails.
// Lint blocks the usual names; this finds the ones nobody thought of. Part of `npm run check`; on its own:
// npm run check:features. The data is fetched on first use into tests/old/.engine/data, like the engines.
// It cannot tell a new method from an older one of the same name (Blob.text() and Response.text()): those are for the eye.
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const { createRequire } = require('module');
const OLDEST = 69;
const DIR = path.join(__dirname, '.engine', 'data'), APP = path.join(__dirname, '..', '..', 'app');
const NEEDS = { '@mdn/browser-compat-data': '8.1.14', 'css-tree': '3.2.1', acorn: '8.19.2' };
const from = createRequire(path.join(DIR, 'package.json'));   // require() as seen from that folder

const CSS_KNOWN = {
  'gap in flex_context': 'old.css: margins', inset: 'old.css: four sides', 'inset: auto': 'old.css', 'overflow: clip': 'old.css: hidden',
  'aspect-ratio': 'old.css', 'aspect-ratio: auto': 'old.css',
  'mask-image': 'written with -webkit- too', 'scrollbar-width': '::-webkit-scrollbar beside it', 'scrollbar-width: none': '::-webkit-scrollbar beside it',
  'content-visibility': 'only speed', 'content-visibility: auto': 'only speed', 'content-visibility: visible': 'only speed', 'contain-intrinsic-size': 'only speed',
  'align-content: start': 'new in flex; used in a grid', outline: 'new: follows round corners; only outline: none is used',
};
const JS_KNOWN = {
  DecompressionStream: 'a .gz guide: without it the list has no guide (README, known limitations)', postTask: 'asked for first; setTimeout otherwise',
  indexedDB: 'window.indexedDB, old', transition: 'style.transition, old', maxHeight: 'style.maxHeight, old',
  playState: 'of what animate() gives back: old, the data counts from the day the interface had a name of its own; read in the 2020 engine by list-slide',
};
// names of the app's own that a newer interface also has
'at last variants added cast run local h first side token tracks l destroy'.split(' ').forEach(name => { JS_KNOWN[name] = 'a name of the app'; });

function install() {
  const version = name => JSON.parse(fs.readFileSync(path.join(DIR, 'node_modules', name, 'package.json'), 'utf8')).version;
  try { if (Object.keys(NEEDS).every(name => version(name) === NEEDS[name])) return; } catch (e) { /* not yet */ }
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, 'package.json'), '{"private":true}');
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund', '--no-save'].concat(Object.keys(NEEDS).map(name => name + '@' + NEEDS[name])),
    { cwd: DIR, stdio: 'inherit', shell: process.platform === 'win32' });
}
// the first Chromium that has it, without a flag and under this name; Infinity: none
function since(entry, prefix) {
  const list = [].concat((entry.support || {}).chrome || []);
  if (!list.length) return 0;   // the data does not say
  return Math.min(...list.filter(s => !s.flags && !s.alternative_name && (s.prefix || '') === (prefix || '')).map(s => s.version_added === false || s.version_added === null ? Infinity : +String(s.version_added).replace('≤', '') || 0), Infinity);
}
const newer = version => version > OLDEST;

function scanCss(mdn, found) {
  const tree = from('css-tree'), css = mdn.css, text = fs.readFileSync(path.join(APP, 'css', 'style.css'), 'utf8');
  const bare = name => name.replace(/^-webkit-/, ''), pre = name => name === bare(name) ? '' : '-webkit-';
  const note = (name, version, node) => { if (newer(version) && !CSS_KNOWN[name]) found.push('style.css:' + node.loc.start.line + '  ' + name + '  (Chromium ' + version + ')'); };
  tree.walk(tree.parse(text, { positions: true }), node => {
    if (node.type === 'Atrule' && css['at-rules'][bare(node.name)]) { const at = css['at-rules'][bare(node.name)]; if (at.__compat) note('@' + node.name, since(at.__compat, pre(node.name)), node); }
    if (node.type === 'PseudoClassSelector' || node.type === 'PseudoElementSelector') { const sel = css.selectors[bare(node.name)]; if (sel && sel.__compat) note(':' + node.name, since(sel.__compat, pre(node.name)), node); }
    if (node.type !== 'Declaration' || node.property.startsWith('--')) return;
    const prop = css.properties[node.property] || css.properties[bare(node.property)];
    if (!prop) { found.push('style.css:' + node.loc.start.line + '  ' + node.property + ' is not a property'); return; }
    if (prop.__compat) note(node.property, since(prop.__compat, css.properties[node.property] ? '' : pre(node.property)), node);
    Object.keys(prop).filter(k => k === 'flex_context').forEach(k => { if (prop[k].__compat && prop[k].__compat.support && node.property === 'gap') note(node.property + ' in ' + k, since(prop[k].__compat), node); });
    tree.walk(node.value, part => { const word = part.type === 'Identifier' || part.type === 'Function' ? bare(part.name) : ''; if (word && prop[word] && prop[word].__compat) note(node.property + ': ' + word, since(prop[word].__compat, pre(part.name)), node); });
  });
}

function scanJs(mdn, found) {
  const acorn = from('acorn'), members = new Map(), globals = new Map();
  const add = (map, name, version) => map.set(name, Math.min(version, map.has(name) ? map.get(name) : Infinity));   // the oldest thing of that name
  const read = (group, name) => { if (group.__compat) add(globals, name, since(group.__compat)); Object.keys(group).forEach(k => { if (k !== '__compat' && group[k].__compat) add(members, k.replace(/_(static|event)$/, ''), since(group[k].__compat)); }); };
  Object.keys(mdn.api).forEach(name => read(mdn.api[name], name));
  Object.keys(mdn.javascript.builtins).forEach(name => read(mdn.javascript.builtins[name], name));
  Object.keys(mdn.api.Window).forEach(k => { if (k !== '__compat' && mdn.api.Window[k].__compat) add(globals, k, since(mdn.api.Window[k].__compat)); });
  for (const file of ['compat.js', 'parser.js', 'qr.js', 'app.js']) {
    const seen = new Set();
    const note = (name, version, node) => { if (newer(version) && !JS_KNOWN[name] && !seen.has(name)) { seen.add(name); found.push(file + ':' + node.loc.start.line + '  ' + name + '  (Chromium ' + version + ')'); } };
    const walk = (node, parent, key) => {
      if (node.type === 'MemberExpression' && !node.computed && members.has(node.property.name)) note(node.property.name, members.get(node.property.name), node);
      if (node.type === 'Identifier' && globals.has(node.name) && !(parent.type === 'MemberExpression' && key === 'property' && !parent.computed) && !(parent.type === 'Property' && key === 'key')) note(node.name, globals.get(node.name), node);
      Object.keys(node).forEach(k => { if (k === 'loc') return; [].concat(node[k]).forEach(child => { if (child && typeof child.type === 'string') walk(child, node, k); }); });
    };
    walk(acorn.parse(fs.readFileSync(path.join(APP, 'js', file), 'utf8'), { ecmaVersion: 2019, locations: true }), {}, '');
  }
}

install();
const mdn = from('@mdn/browser-compat-data'), found = [];
scanCss(mdn, found); scanJs(mdn, found);
found.forEach(line => console.log('NEWER  ' + line));
console.log(found.length ? found.length + ' thing(s) newer than Chromium ' + OLDEST + ' with no fallback written down' : 'ok    nothing newer than Chromium ' + OLDEST + ' without its fallback');
process.exit(found.length ? 1 : 0);
