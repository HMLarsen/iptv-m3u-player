// One page to drive, in today's Chromium (Playwright) or in the engine of one of the three TVs, named by OLD_TV:
//   OLD_TV=2024          Chromium 108: Electron 22 (the owner's TV: the newest of the three, older than today's Chromium)
//   OLD_TV=2021 (or 1)   Chromium 76: Electron 6
//   OLD_TV=2020          Chromium 69: Electron 4
// driven through puppeteer-core 1.17. Both expose the few calls the scripts use, the Playwright way.
// An engine is installed on first use into tests/old/.engine/<year> (not a dependency of the project, so the
// audit of the project is not about it). On Linux it runs under xvfb-run.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), http = require('http');
const { createRequire } = require('module');
const TVS = { 2024: { electron: '22.3.27', chromium: '108' }, 2021: { electron: '6.1.12', chromium: '76' }, 2020: { electron: '4.2.12', chromium: '69' } };
const YEAR = { '': '', 1: '2021', 2024: '2024', 2021: '2021', 2020: '2020' }[process.env.OLD_TV || ''];
if (YEAR === undefined) throw new Error('OLD_TV is a year: ' + Object.keys(TVS).join(' or '));
const TV = TVS[YEAR] || null;
const DIR = path.join(__dirname, '.engine', YEAR);
const fromEngine = createRequire(path.join(DIR, 'package.json'));   // require() as seen from that folder
const ELECTRON = TV ? TV.electron : '', PUPPETEER = '1.17.0';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function install() {
  // already there, in the right versions? (read as a module: no separate check-then-write on the disk)
  try {
    if (fromEngine('electron/package.json').version === ELECTRON
      && fromEngine('puppeteer-core/package.json').version === PUPPETEER) return;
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
  const electron = fromEngine('electron');   // the path of its binary
  const puppeteer = fromEngine('puppeteer-core');
  const port = 9300 + Math.floor(Math.random() * 500);
  const args = ['--remote-debugging-port=' + port, path.join(__dirname, 'electron-main.js')];
  if (process.platform === 'linux') args.unshift('--no-sandbox');
  // a screen larger than the window: on one of the same size Chromium makes the window one pixel smaller (1919x1079), and a
  // pixel less is enough to change how many whole rows fit
  const child = process.platform === 'linux'
    ? spawn('xvfb-run', ['-a', '-s', '-screen 0 2560x1440x24', electron].concat(args), { stdio: 'ignore', detached: true })
    : spawn(electron, args, { stdio: 'ignore' });
  let info = null;
  for (let i = 0; i < 100 && !info; i++) { await sleep(200); info = await getJson('http://127.0.0.1:' + port + '/json/version').catch(() => null); }
  if (!info) throw new Error('the old engine did not start');
  // Electron 4 answers "Not supported" to a question about browser profiles that puppeteer asks when it connects: there are none
  const { Connection } = fromEngine('puppeteer-core/lib/Connection'), send = Connection.prototype.send;
  Connection.prototype.send = function (method) { return method === 'Target.getBrowserContexts' ? Promise.resolve({ browserContextIds: [] }) : send.apply(this, arguments); };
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
  if (version !== TV.chromium) throw new Error('expected Chromium ' + TV.chromium + ', got ' + ua);
  const size = await pp.evaluate(() => innerWidth + 'x' + innerHeight);
  if (size !== '1920x1080') throw new Error('the page must have the size of the TV, 1920x1080, not ' + size);
  return { name: 'chromium-' + TV.chromium, page, close: async () => { try { browser.disconnect(); } catch (e) { /* gone */ } try { process.kill(-child.pid); } catch (e) { try { child.kill(); } catch (e2) { /* gone */ } } } };
}

module.exports = { open: () => (TV ? old() : modern()), chromium: TV ? TV.chromium : '' };
