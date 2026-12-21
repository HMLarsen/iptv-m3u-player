// One page to drive, in today's Chromium (Playwright) or in the 2021 TV's engine (OLD_TV=1: Electron 6,
// Chromium 76, through puppeteer-core 1.17). Both expose the few calls the scripts use, the Playwright way.
// The old engine is installed on first use into tests/old/.engine (not a dependency of the project, so the
// audit of the project is not about it). On Linux it runs under xvfb-run.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), http = require('http');
const DIR = path.join(__dirname, '.engine');
const ELECTRON = '6.1.12', PUPPETEER = '1.17.0';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function install() {
  // already there, in the right versions? (read through require: no separate check-then-write on the disk)
  try {
    if (require(path.join(DIR, 'node_modules', 'electron', 'package.json')).version === ELECTRON
      && require(path.join(DIR, 'node_modules', 'puppeteer-core', 'package.json')).version === PUPPETEER) return;
  } catch (e) { /* not yet */ }
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, 'package.json'), '{"private":true}');
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund', '--no-save', 'electron@' + ELECTRON, 'puppeteer-core@' + PUPPETEER],
    { cwd: DIR, stdio: 'inherit', shell: process.platform === 'win32' });
}
function getJson(url) {
  return new Promise((resolve, reject) => http.get(url, res => { let t = ''; res.on('data', d => { t += d; }); res.on('end', () => { try { resolve(JSON.parse(t)); } catch (e) { reject(e); } }); }).on('error', reject));
}

async function modern() {
  const { chromium } = require('playwright');
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  return { name: 'chromium-' + b.version().split('.')[0], page, close: () => b.close() };
}

async function old() {
  install();
  const electron = require(path.join(DIR, 'node_modules', 'electron'));   // the path of its binary
  const puppeteer = require(path.join(DIR, 'node_modules', 'puppeteer-core'));
  const port = 9300 + Math.floor(Math.random() * 500);
  const args = ['--remote-debugging-port=' + port, path.join(__dirname, 'electron-main.js')];
  if (process.platform === 'linux') args.unshift('--no-sandbox');
  const child = process.platform === 'linux'
    ? spawn('xvfb-run', ['-a', '-s', '-screen 0 1920x1080x24', electron].concat(args), { stdio: 'ignore', detached: true })
    : spawn(electron, args, { stdio: 'ignore' });
  let info = null;
  for (let i = 0; i < 100 && !info; i++) { await sleep(200); info = await getJson('http://127.0.0.1:' + port + '/json/version').catch(() => null); }
  if (!info) throw new Error('the old engine did not start');
  const browser = await puppeteer.connect({ browserWSEndpoint: info.webSocketDebuggerUrl, defaultViewport: null });
  let pp = null;
  for (let i = 0; i < 50 && !pp; i++) { pp = (await browser.pages())[0] || null; if (!pp) await sleep(200); }
  const page = {
    goto: (url, o) => pp.goto(url, Object.assign({ waitUntil: 'load', timeout: 60000 }, o || {})),
    evaluate: (fn, arg) => pp.evaluate(fn, arg),
    waitForFunction: (fn, arg, o) => pp.waitForFunction(fn, { timeout: (o && o.timeout) || 30000, polling: 100 }, arg),
    addInitScript: script => pp.evaluateOnNewDocument(script),
    screenshot: o => pp.screenshot(Object.assign({}, o, { type: o && o.type === 'jpeg' ? 'jpeg' : 'png' })),
    keyboard: { press: k => pp.keyboard.press(k === 'Escape' ? 'Escape' : k) },
    on: (ev, fn) => pp.on(ev, fn),
    raw: pp,
  };
  const ua = await pp.evaluate(() => navigator.userAgent);
  const version = (/Chrome\/(\d+)/.exec(ua) || [])[1];
  if (version !== '76') throw new Error('expected Chromium 76, got ' + ua);
  return { name: 'chromium-76', page, close: async () => { try { browser.disconnect(); } catch (e) { /* gone */ } try { process.kill(-child.pid); } catch (e) { try { child.kill(); } catch (e2) { /* gone */ } } } };
}

module.exports = { open: () => (process.env.OLD_TV === '1' ? old() : modern()) };
