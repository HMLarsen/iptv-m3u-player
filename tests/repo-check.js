// Repository guard, run on every push: nothing private is tracked, and the version is the same everywhere.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const problems = [];

function trackedFiles() {
  const git = spawnSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' });
  if (git.status === 0 && git.stdout.trim()) return git.stdout.split('\n').filter(Boolean);
  const out = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (['.git', 'node_modules', 'out', 'Debug', 'Release', '.tizen-rds', '.vscode'].includes(entry.name)) continue;
      const rel = dir ? dir + '/' + entry.name : entry.name;
      if (entry.isDirectory()) walk(rel); else out.push(rel);
    }
  };
  walk('');
  return out.filter(f => f !== 'app/js/config.js');   // untracked by .gitignore when git is not around to say so
}

// 1. files that must never be in the repository (they hold, or may hold, the list address with its login)
const FORBIDDEN = [/^app\/js\/config\.js$/, /^app\/(Debug|Release|Test|\.tizen-rds)\//, /\.wgt$/i, /\.(p12|cer|crt|pem|key)$/i];
const files = trackedFiles();
files.forEach(file => { if (FORBIDDEN.some(re => re.test(file))) problems.push('private file tracked: ' + file); });

// 2. list addresses with a real login. Only the mock provider and documentation placeholders are allowed.
const SAFE_HOST = /^(localhost|127\.0\.0\.1|host|tv\.exemplo\.net|provedor\.exemplo|example\.(com|org|net))$/i;
const isLoginUrl = token => /^https?:\/\//i.test(token) && token.includes('username=') && token.includes('&password=');
const XC_URL = /xc:\/\/([^\s:@/'"`<>]+):([^\s@/'"`<>]+)@([^\s/:'"`<>]+)/gi;
files.forEach(file => {
  const full = path.join(root, file);
  let text;
  try { text = fs.readFileSync(full, 'utf8'); } catch (e) { return; }
  if (text.length > 2000000) return;
  let m;
  text.split(/[\s'"`<>]+/).filter(isLoginUrl).forEach(token => {
    const host = (token.match(/^https?:\/\/([^/:?#]+)/i) || [])[1] || '';
    if (!SAFE_HOST.test(host)) problems.push('list address with a login in ' + file + ' (host hidden)');
  });
  XC_URL.lastIndex = 0;
  while ((m = XC_URL.exec(text))) if (!SAFE_HOST.test(m[3])) problems.push('xc:// address with a login in ' + file + ' (host hidden)');
});

// 3. every file the app loads is in the list of packaged files (compat.js loads old.css by itself, on older TVs)
const listed = (fs.readFileSync(path.join(root, 'app/tizen_web_project.yaml'), 'utf8').split(/^files:$/m)[1] || '').split(/^\S/m)[0].split('\n').map(l => l.replace(/^\s*-\s*/, '').trim()).filter(Boolean);
['app/index.html', 'app/js/compat.js'].forEach(file => {
  for (const m of fs.readFileSync(path.join(root, file), 'utf8').matchAll(/(?:src|href)="([^"$:#]+\.\w+)"/g)) if (!listed.includes(m[1])) problems.push(m[1] + ' (loaded by ' + file + ') is not in tizen_web_project.yaml');
});

// 4. one version everywhere
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const versions = {
  'app/js/app.js': (read('app/js/app.js').match(/const VERSION = '([^']+)'/) || [])[1],
  'app/config.xml': (read('app/config.xml').match(/<widget[^>]*\sversion="([^"]+)"/) || [])[1],
  'package.json': JSON.parse(read('package.json')).version,
  'package-lock.json': JSON.parse(read('package-lock.json')).version
};
if (new Set(Object.values(versions)).size !== 1) problems.push('versions differ: ' + JSON.stringify(versions));

if (problems.length) {
  console.error('repo-check: FAILED\n - ' + Array.from(new Set(problems)).join('\n - '));
  process.exit(1);
}
console.log('repo-check: OK (' + files.length + ' files, version ' + versions['package.json'] + ', nothing private)');
