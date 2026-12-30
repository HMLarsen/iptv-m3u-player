// Preloaded by `OLD_TV=2021 npm run test:ui` (or 2020, 2024) (node -r): the UI scripts ask Playwright for a browser and get the
// engine of that year's TV (see engine.js) with the few calls they use. What runs in the page is written
// for today's engine, so its syntax is brought down first; the app itself is served as it is.
const Module = require('module');
const { transformSync } = require('esbuild');
const engine = require('./engine');

const down = text => transformSync(text, { target: 'chrome' + engine.chromium, loader: 'js' }).code.replace(/;\s*$/, '');
const lower = fn => typeof fn === 'function' ? down('(' + fn.toString() + ')') : fn;
// the functions cross over as text: called there with the argument, their result awaited
const call = (fn, arg) => typeof fn === 'function' ? '(' + lower(fn) + ')(' + (arg === undefined ? '' : JSON.stringify(arg)) + ')' : fn;

async function newPage() {
  const { page, close } = await engine.open();
  const raw = page.raw;
  return Object.assign({}, page, {
    __close: close,
    evaluate: (fn, arg) => raw.evaluate(call(fn, arg)),
    waitForFunction: (fn, arg, o) => raw.waitForFunction(call(fn, arg), { timeout: (o && o.timeout) || 30000, polling: 100 }),
    waitForNavigation: o => raw.waitForNavigation(o),
    waitForTimeout: ms => new Promise(r => setTimeout(r, ms)),
    reload: o => raw.reload(Object.assign({ waitUntil: 'load', timeout: 60000 }, o || {})),
    // (puppeteer's own waits in a separate world of the page, which Electron 4 does not have)
    waitForSelector: (selector, o) => raw.waitForFunction('(function () { var e = document.querySelector(' + JSON.stringify(selector) + '); return !!e && (' + !!(o && o.state === 'attached')
      + ' || (e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden")); }())', { timeout: (o && o.timeout) || 30000, polling: 100 }),
    addInitScript: (script, arg) => raw.evaluateOnNewDocument(typeof script === 'function' ? call(script, arg) : down(script)),
    keyboard: { press: k => raw.keyboard.press(k), down: k => raw.keyboard.down(k), up: k => raw.keyboard.up(k) },
    url: () => raw.url(),
    close,
  });
}
const chromium = { launch: async () => {
  const pages = [];
  const open = async () => { const p = await newPage(); pages.push(p); return p; };
  return { newPage: open, newContext: async () => ({ newPage: open, newCDPSession: page => page.raw.target().createCDPSession(), close: async () => {} }), version: () => engine.chromium + '.0', close: async () => { for (const p of pages) await p.__close(); } };
} };
// `today`: the real Playwright, for a script that also needs the owner's phone (remote-tv.js)
const load = Module._load, today = () => load('playwright', module, false);
Module._load = function (name) {
  return name === 'playwright' ? { chromium, devices: {}, today } : load.apply(this, arguments);
};
