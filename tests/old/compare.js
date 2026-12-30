// The engine of each TV against today's: runs the screen sweep in each one (2024: Chromium 108 through Electron 22;
// 2021: Chromium 76 through Electron 6; 2020: Chromium 69 through Electron 4) and in Playwright's Chromium, then compares every screen pixel by pixel.
// It also looks for the small things drawn over the lists (marks.js), which a percentage cannot see, and puts the box of
// everything that is drawn side by side (boxes.js): place, size and who has the cursor.
// Writes, for each screen that differs, a side-by-side picture (the TV's on the left) to tests/old/out/ (pair-<year>-...),
// and a list sorted by how much it differs.
// Usage: npm run test:old [threshold %]   (default 6). All three interface sizes, SIZES=0 for one; the three TVs, TVS=2020
// for one. Exit code 1 if a screen passes the threshold.
// Text is drawn a little differently by the engines, so small numbers are normal; a layout defect
// (a missing gap, a collapsed box, a page of half height) moves whole blocks and shows up as a large one.
// First, pairing.js checks the pairing keys and the QR code in each engine.
const { spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const OUT = path.join(__dirname, 'out'), NEW = path.join(OUT, 'new');
const TVS = (process.env.TVS || '2024,2021,2020').split(',').filter(y => ['2024', '2021', '2020'].includes(y));
const limit = +process.argv[2] || 6;
const SIZES = (process.env.SIZES || '0,1,2').split(',');   // interface sizes: standard, reduced, enlarged (all three, always)
const run = (script, args, env) => spawnSync(process.execPath, [script].concat(args), { env: Object.assign({}, process.env, env), stdio: 'inherit' }).status === 0;
// Where the small things over the lists are (marks.js), per picture. One that both pages have must be in both pictures.
const notes = (dir, kind) => Object.assign({}, ...SIZES.map(size => path.join(dir, kind + '-' + size + '.json')).filter(f => fs.existsSync(f)).map(f => JSON.parse(fs.readFileSync(f, 'utf8'))));
const PAINTED = 16;   // how far the mean colour of the place may be from today's engine (0 to 255); a missing arrow gives 25 or more
// What follows the clock is somewhere else some minutes later, when the other engine has its turn, and notices come and go
// (full-status-hint: the seconds until the next try, "10 s" in one picture and "9 s" in the other)
const CLOCK = /^#(player-bar|info-now-bar|g-bar|g-line|toast|reminder|full-status-hint)\b/;
// Boxes that are not the same in both pages, one line per element. A few pixels are how each engine measures a text; one that
// ends right at the edge may even take a line more in one of them, with some fonts: LINE is what a text may differ in height
const LINE = 45;
function boxes(here, today) {
  const found = new Map();
  const note = (shot, name, text) => { const known = found.get(name); if (known) known.more++; else found.set(name, { shot, text, more: 0 }); };
  const say = b => b[2] + 'x' + b[3] + ' at ' + b[0] + ',' + b[1];
  for (const shot of Object.keys(here)) {
    const a = here[shot], b = today[shot] || {};
    for (const name of new Set(Object.keys(a).concat(Object.keys(b)))) {
      if (CLOCK.test(name)) continue;
      const kind = name.replace(/>\d+/g, '>*'), u = a[name], v = b[name];
      if (!u || !v) note(shot, kind, u ? 'only here, ' + say(u) : 'not here, ' + say(v) + ' in today\'s');
      else if (u[4] !== v[4]) note(shot, kind, u[4] ? 'has the cursor only here' : 'has the cursor only in today\'s');
      else {
        const wide = u[5] ? 12 : 8, high = u[5] ? LINE : 3;
        if (Math.abs(u[0] - v[0]) > wide || Math.abs(u[2] - v[2]) > wide || Math.abs(u[1] - v[1]) > high || Math.abs(u[3] - v[3]) > high) note(shot, kind, say(u) + ' instead of ' + say(v));
      }
    }
  }
  return [...found].map(([name, f]) => name + ': ' + f.text + ' (' + f.shot + (f.more ? ' and ' + f.more + ' more' : '') + ')');
}
// The edges of what has the cursor, 5 pixels out and 8 in: its frame (or its lighter background) must be in the picture too
const cursor = (placed, shot) => Object.values(placed[shot] || {}).filter(b => b[4] && b[2] > 30 && b[3] > 16).slice(0, 1).reduce((all, [x, y, w, h]) => all.concat(
  { kind: 'cursor (top)', x: Math.round(x + w / 4), y: Math.max(0, y - 5), w: Math.round(w / 2), h: 13 }, { kind: 'cursor (left)', x: Math.max(0, x - 5), y: Math.round(y + h / 4), w: 13, h: Math.round(h / 2) }), []);
const near = (m, n) => m.kind === n.kind && Math.abs(m.x - n.x) < 14 && Math.abs(m.y - n.y) < 14;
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
    const rows = [], lost = [], here = notes(OLD, 'marks'), today = notes(NEW, 'marks'), hereBox = notes(OLD, 'boxes'), todayBox = notes(NEW, 'boxes'), moved = boxes(hereBox, todayBox);
    let cursors = 0;
    for (const name of names) {
      if (!fs.existsSync(path.join(NEW, name))) { rows.push({ name, diff: 100 }); continue; }
      const a = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(OLD, name)).toString('base64');
      const c = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(NEW, name)).toString('base64');
      const look = (today[name] || []).concat(cursor(todayBox, name));
      const both = (here[name] || []).concat(cursor(hereBox, name)).map(m => [m, look.find(n => near(m, n))]).filter(two => two[1]);   // each in its own picture
      if (both.some(two => two[0].kind === 'cursor (top)')) cursors++;
      // an arrow or a faded end that only one of the pages has (notices and cards come and go with the clock)
      [[here[name], today[name], year], [today[name], here[name], "today's"]].forEach(([some, other, who]) => (some || []).forEach(m => { if (/arrow|faded/.test(m.kind) && !(other || []).some(n => near(m, n))) lost.push(name + ': ' + m.kind + ' at ' + m.x + ',' + m.y + ' only in the ' + who + ' engine'); }));
      const res = await p.evaluate(async ([a, c, both]) => {
        const load = src => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
        const [ia, ic] = await Promise.all([load(a), load(c)]);
        const w = ia.width, h = ia.height, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const x = cv.getContext('2d');
        x.drawImage(ia, 0, 0); const da = x.getImageData(0, 0, w, h).data;
        x.drawImage(ic, 0, 0); const dc = x.getImageData(0, 0, w, h).data;
        // the mean colour of each place, in one picture and in the other
        const mean = (d, m) => { const t = [0, 0, 0]; let n = 0; for (let yy = m.y; yy < m.y + m.h && yy < h; yy++) for (let xx = m.x; xx < m.x + m.w && xx < w; xx++) { const i = (yy * w + xx) * 4; t[0] += d[i]; t[1] += d[i + 1]; t[2] += d[i + 2]; n++; } return t.map(v => v / (n || 1)); };
        const apart = both.map(([m, n]) => { const u = mean(da, m), v = mean(dc, n); return Math.max(Math.abs(u[0] - v[0]), Math.abs(u[1] - v[1]), Math.abs(u[2] - v[2])); });
        let off = 0;
        for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - dc[i]) + Math.abs(da[i + 1] - dc[i + 1]) + Math.abs(da[i + 2] - dc[i + 2]) > 90) off++;
        const diff = off / (w * h) * 100;
        if (diff < 0.05) return { diff, apart };
        const s = document.createElement('canvas'); s.width = w; s.height = Math.round(h / 2); const y = s.getContext('2d');
        y.drawImage(ia, 0, 0, w / 2, h / 2); y.drawImage(ic, w / 2, 0, w / 2, h / 2);
        y.fillStyle = '#ff2d6f'; y.fillRect(w / 2 - 1, 0, 2, h / 2);
        return { diff, apart, pair: s.toDataURL('image/jpeg', 0.8) };
      }, [a, c, both]);
      const gone = both.map((two, i) => ({ m: two[0], by: res.apart[i] })).filter(x => x.by > PAINTED);
      gone.forEach(x => lost.push(name + ': ' + x.m.kind + ' at ' + x.m.x + ',' + x.m.y + ' is in the page but not in the picture (' + x.by.toFixed(0) + ')'));
      if (res.pair && (res.diff >= limit / 4 || gone.length)) fs.writeFileSync(path.join(OUT, 'pair-' + year + '-' + name), Buffer.from(res.pair.split(',')[1], 'base64'));
      rows.push({ name, diff: res.diff });
    }
    rows.sort((x, y) => y.diff - x.diff);
    for (const r of rows) console.log((r.diff >= limit ? 'DIFF ' : 'ok   ') + r.diff.toFixed(2).padStart(6) + '%  ' + r.name);
    lost.forEach(line => console.log('MARK   ' + line));
    moved.forEach(line => console.log('BOX    ' + line));
    if (missing.length) console.log('only in the new engine: ' + missing.join(', '));
    const wrong = rows.filter(r => r.diff >= limit).length + missing.length + lost.length + moved.length + (pairingOk ? 0 : 1);
    console.log(year + ' TV: ' + (wrong ? wrong + ' finding(s): a screen that differs by ' + limit + '% or more (side by side in tests/old/out), a mark not painted (MARK) or a box out of place (BOX)' : 'all ' + rows.length + ' screens match within ' + limit + '%, the cursor seen in ' + cursors + ' of them'));
    bad += wrong;
  }
  await b.close();
  if (!sweepOk) console.log('the sweep itself found something: see the GAP and page error lines above');
  process.exit(bad || !sweepOk ? 1 : 0);
})();
