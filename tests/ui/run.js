// UI test runner: starts the mock provider, then runs each script against the app in headless
// Chromium (with a fake AVPlay). Usage: npm run test:ui [name ...]
const { spawn, spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
const server = spawn(process.execPath, [path.join(__dirname, 'server.js')], { stdio: 'ignore' });
const only = process.argv.slice(2);
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.js') && !['run.js', 'server.js', 'avmock.js'].includes(f))
  .filter(f => !only.length || only.some(o => f.includes(o)));
let failed = 0;
setTimeout(() => {
  for (const f of files) {
    const r = spawnSync(process.execPath, [path.join(__dirname, f)], { encoding: 'utf8', timeout: 10 * 60 * 1000 });
    const out = (r.stdout || '') + (r.stderr || '');
    const bad = r.status !== 0 || /LASTERROR|TypeError|ReferenceError/.test(out);
    console.log((bad ? 'FAILED  ' : 'ok      ') + f);
    if (bad) { failed++; console.log(out.split('\n').slice(-25).join('\n')); }
    else if (process.env.VERBOSE) console.log(out);
  }
  server.kill();
  console.log(failed ? failed + ' script(s) failed' : 'all good (' + files.length + ' scripts)');
  process.exit(failed ? 1 : 0);
}, 800);
