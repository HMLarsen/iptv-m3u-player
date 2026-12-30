// UI test runner: starts the mock provider, then runs each script against the app in headless
// Chromium (with a fake AVPlay). Usage: npm run test:ui [name ...]
// OLD_TV=2024, 2021 (or 1) and 2020 run them in that TV's engine (Chromium 108, 76 and 69).
// CLOCK=2026-12-31T23:59:45 makes every script begin at that moment, for the app and for the mock provider alike: the turn of a
// day or of the year, or the minute when a programme begins at the very edge of the guide (24 and 54).
const { spawn, spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
const clock = process.env.CLOCK ? new Date(process.env.CLOCK).getTime() : 0;
const serve = () => spawn(process.execPath, [path.join(__dirname, 'server.js')], { stdio: 'ignore', env: Object.assign({}, process.env, clock ? { CLOCK_SHIFT: String(clock - Date.now()), CLOCK_PAGE: '1' } : {}) });
let server = serve();
const only = process.argv.slice(2), old = !!process.env.OLD_TV;
const node = old ? ['-r', path.join(__dirname, '..', 'old', 'as-playwright.js')] : [];
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.js') && !['run.js', 'server.js', 'avmock.js'].includes(f))
  .filter(f => !only.length || only.some(o => f.includes(o)));
let failed = 0;
setTimeout(() => {
  for (const f of files) {
    if (clock) { server.kill(); server = serve(); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900); }   // the same moment again
    const r = spawnSync(process.execPath, node.concat(path.join(__dirname, f)), { encoding: 'utf8', timeout: 10 * 60 * 1000 });
    const out = (r.stdout || '') + (r.stderr || '');
    const bad = r.status !== 0 || /LASTERROR|TypeError|ReferenceError/.test(out);
    console.log((bad ? 'FAILED  ' : 'ok      ') + f);
    if (bad) {   // every failed check, wherever it was printed, the last things the script said, and the error that stopped it
      failed++;
      const lines = (r.stdout || '').trim().split('\n');
      console.log(lines.slice(0, -25).filter(l => /LASTERROR|TypeError|ReferenceError/.test(l)).concat(lines.slice(-25), (r.stderr || '').trim().split('\n').slice(0, 14)).join('\n'));
    }
    else if (process.env.VERBOSE) console.log(out);
  }
  server.kill();
  console.log(failed ? failed + ' script(s) failed' : 'all good (' + files.length + ' scripts)');
  process.exit(failed ? 1 : 0);
}, 800);
