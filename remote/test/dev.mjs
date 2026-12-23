// Runs the server in Cloudflare's own runtime (workerd, through `wrangler dev`) on this machine, with a fresh
// local D1 database and Durable Object, exactly as deployed except for the data. Used by every test.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..');
function wranglerBin() {
  for (const dir of [path.join(root, '..', 'node_modules', '.bin'), path.join(root, 'node_modules', '.bin'), process.env.WRANGLER_DIR || '']) {
    const bin = path.join(dir, 'wrangler');
    if (dir && fs.existsSync(bin)) return bin;
  }
  throw new Error('wrangler not found: run npm ci in the project');
}
// dir: a folder from an earlier start, to restart the same server with the same data
export async function startServer(port, setupCode, dir) {
  dir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'mugar-remote-'));
  const config = path.join(dir, 'wrangler.toml');
  // the deployed configuration, with the local database instead of the real one
  const real = fs.readFileSync(path.join(root, 'wrangler.toml'), 'utf8')
    .replace(/^main = .*$/m, 'main = ' + JSON.stringify(path.join(root, 'src', 'worker.js')))
    .replace(/^directory = .*$/m, 'directory = ' + JSON.stringify(path.join(root, 'public')))
    .replace(/^database_id = .*$/m, 'database_id = "00000000-0000-0000-0000-000000000000"');
  fs.writeFileSync(config, real);
  if (await fetch('http://127.0.0.1:' + port + '/api/state').then(() => true, () => false)) throw new Error('port ' + port + ' is in use: a server from an earlier run is still up');
  const args = ['dev', '--config', config, '--port', String(port), '--ip', '127.0.0.1', '--persist-to', path.join(dir, 'state'),
    '--var', 'SETUP_CODE:' + setupCode, '--log-level', 'error', '--show-interactive-dev-session=false'];
  const child = spawn(wranglerBin(), args, { cwd: dir, env: Object.assign({}, process.env, { WRANGLER_SEND_METRICS: 'false', CI: '1' }), stdio: ['ignore', 'pipe', 'pipe'] });
  // a test that crashes must not leave its server on the port: the next run would talk to that one
  process.once('exit', () => child.kill('SIGTERM'));
  let log = '';
  child.stdout.on('data', d => { log += d; }); child.stderr.on('data', d => { log += d; });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 120; i++) {
    await new Promise(r => setTimeout(r, 500));
    if (child.exitCode !== null) throw new Error('wrangler dev stopped:\n' + log.slice(-2000));
    try { const res = await fetch(base + '/api/state'); if (res.ok) break; } catch (e) { /* not up yet */ }
    if (i === 119) throw new Error('wrangler dev did not start:\n' + log.slice(-2000));
  }
  return {
    base, dir, log: () => log,
    // the local D1 file, read directly to check what is really stored
    dbFile: () => {
      const found = [];
      const walk = d => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.sqlite$/.test(f) && f !== 'metadata.sqlite' && /D1Database/.test(p)) found.push(p); } };
      walk(path.join(dir, 'state'));
      return found[0];
    },
    stop: () => new Promise(resolve => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 4000); }),
  };
}
