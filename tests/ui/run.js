// UI test runner: starts the mock provider, then runs each script against the app in headless
// Chromium (with a fake AVPlay). Usage: npm run test:ui [name ...]
// OLD_TV=2021 (or 1) and OLD_TV=2020 run them in that TV's engine (Chromium 76, Chromium 69), all but the ones that need a phone browser or a layout
// only today's engine draws (PHONE).
const { spawn, spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
const server = spawn(process.execPath, [path.join(__dirname, 'server.js')], { stdio: 'ignore' });
const only = process.argv.slice(2), old = !!process.env.OLD_TV;
const PHONE = ['remote-tv.js'];
const node = old ? ['-r', path.join(__dirname, '..', 'old', 'as-playwright.js')] : [];
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.js') && !['run.js', 'server.js', 'avmock.js'].includes(f))
  .filter(f => (!only.length || only.some(o => f.includes(o))) && !(old && PHONE.includes(f)));
let failed = 0;
setTimeout(() => {
  for (const f of files) {
    const r = spawnSync(process.execPath, node.concat(path.join(__dirname, f)), { encoding: 'utf8', timeout: 10 * 60 * 1000 });
    const out = (r.stdout || '') + (r.stderr || '');
    const bad = r.status !== 0 || /LASTERROR|TypeError|ReferenceError/.test(out);
    console.log((bad ? 'FAILED  ' : 'ok      ') + f);
    if (bad) {   // every failed check, wherever it was printed, then the end of the output
      failed++;
      const lines = out.split('\n'), tail = lines.slice(-25);
      console.log(lines.slice(0, -25).filter(l => /LASTERROR|TypeError|ReferenceError/.test(l)).concat(tail).join('\n'));
    }
    else if (process.env.VERBOSE) console.log(out);
  }
  server.kill();
  console.log(failed ? failed + ' script(s) failed' : 'all good (' + files.length + ' scripts)');
  process.exit(failed ? 1 : 0);
}, 800);
