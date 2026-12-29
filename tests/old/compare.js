// The older TVs against today's engine: runs the screen sweep in each one (2021: Chromium 76 through Electron 6;
// 2020: Chromium 69 through Electron 4) and in Playwright's Chromium, then compares every screen pixel by pixel.
// Writes, for each screen that differs, a side-by-side picture (old on the left) to tests/old/out/ (pair-<year>-...),
// and a list sorted by how much it differs.
// Usage: npm run test:old [threshold %]   (default 6). All three interface sizes, SIZES=0 for one; both TVs, TVS=2020
// for one. Exit code 1 if a screen passes the threshold.
// Text is drawn a little differently by the engines, so small numbers are normal; a layout defect
// (a missing gap, a collapsed box, a page of half height) moves whole blocks and shows up as a large one.
// First, pairing.js checks the pairing keys and the QR code in each old engine.
const { spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const OUT = path.join(__dirname, 'out'), NEW = path.join(OUT, 'new');
const TVS = (process.env.TVS || '2021,2020').split(',').filter(y => y === '2021' || y === '2020');
const limit = +process.argv[2] || 6;
const SIZES = (process.env.SIZES || '0,1,2').split(',');   // interface sizes: standard, reduced, enlarged (all three, always)
const run = (script, args, env) => spawnSync(process.execPath, [script].concat(args), { env: Object.assign({}, process.env, env), stdio: 'inherit' }).status === 0;
const sweep = (year, dir) => SIZES.map(size => run(path.join(__dirname, '..', 'sweep', 'screens.js'), [size], { OLD_TV: year, SWEEP_OUT: dir })).every(Boolean);

(async () => {
  if (!process.env.COMPARE_ONLY) fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(NEW, { recursive: true });
  let sweepOk = process.env.COMPARE_ONLY ? true : sweep('', NEW), bad = 0;   // false: a page error, or items without the space between them (gaps.js)
  const b = await chromium.launch(); const p = await b.newPage();
  for (const year of TVS) {
    const OLD = path.join(OUT, year); fs.mkdirSync(OLD, { recursive: true });
    let pairingOk = true;
    if (!process.env.COMPARE_ONLY) { pairingOk = run(path.join(__dirname, 'pairing.js'), [], { OLD_TV: year }); sweepOk = sweep(year, OLD) && sweepOk; }
    const names = fs.readdirSync(OLD).filter(f => f.endsWith('.jpg')).sort();
    const missing = fs.readdirSync(NEW).filter(f => f.endsWith('.jpg') && !names.includes(f));
    const rows = [];
    for (const name of names) {
      if (!fs.existsSync(path.join(NEW, name))) { rows.push({ name, diff: 100 }); continue; }
      const a = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(OLD, name)).toString('base64');
      const c = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(NEW, name)).toString('base64');
      const res = await p.evaluate(async ([a, c]) => {
        const load = src => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
        const [ia, ic] = await Promise.all([load(a), load(c)]);
        const w = ia.width, h = ia.height, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const x = cv.getContext('2d');
        x.drawImage(ia, 0, 0); const da = x.getImageData(0, 0, w, h).data;
        x.drawImage(ic, 0, 0); const dc = x.getImageData(0, 0, w, h).data;
        let off = 0;
        for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - dc[i]) + Math.abs(da[i + 1] - dc[i + 1]) + Math.abs(da[i + 2] - dc[i + 2]) > 90) off++;
        const diff = off / (w * h) * 100;
        if (diff < 0.05) return { diff };
        const s = document.createElement('canvas'); s.width = w; s.height = Math.round(h / 2); const y = s.getContext('2d');
        y.drawImage(ia, 0, 0, w / 2, h / 2); y.drawImage(ic, w / 2, 0, w / 2, h / 2);
        y.fillStyle = '#ff2d6f'; y.fillRect(w / 2 - 1, 0, 2, h / 2);
        return { diff, pair: s.toDataURL('image/jpeg', 0.8) };
      }, [a, c]);
      if (res.pair && res.diff >= limit / 4) fs.writeFileSync(path.join(OUT, 'pair-' + year + '-' + name), Buffer.from(res.pair.split(',')[1], 'base64'));
      rows.push({ name, diff: res.diff });
    }
    rows.sort((x, y) => y.diff - x.diff);
    for (const r of rows) console.log((r.diff >= limit ? 'DIFF ' : 'ok   ') + r.diff.toFixed(2).padStart(6) + '%  ' + r.name);
    if (missing.length) console.log('only in the new engine: ' + missing.join(', '));
    const wrong = rows.filter(r => r.diff >= limit).length + missing.length + (pairingOk ? 0 : 1);
    console.log(year + ' TV: ' + (wrong ? wrong + ' screen(s) differ by ' + limit + '% or more (side by side in tests/old/out)' : 'all ' + rows.length + ' screens match within ' + limit + '%'));
    bad += wrong;
  }
  await b.close();
  if (!sweepOk) console.log('the sweep itself found something: see the GAP and page error lines above');
  process.exit(bad || !sweepOk ? 1 : 0);
})();
