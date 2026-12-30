// In the engine of one of the TVs (OLD_TV, the 2021 one unless told): the app's pairing keys work end to end. The TV's identity is made and
// kept (ECDH P-256 as JWK), a portal's key is agreed with it (HKDF), a message goes both ways (AES-GCM) and the
// QR code is drawn; and a sort keeps the order of equal items (compat.js). Run by compare.js before the screens, once per TV; also on its own: OLD_TV=2020 node tests/old/pairing.js
process.env.OLD_TV = process.env.OLD_TV || '2021';
const engine = require('./engine');
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');
const UI = path.join(__dirname, '..', 'ui');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function run() {
  const server = spawn(process.execPath, [path.join(UI, 'server.js')], { stdio: 'ignore' });
  await sleep(800);
  const b = await engine.open();
  try {
    const p = b.page;
    await p.addInitScript(fs.readFileSync(path.join(UI, 'avmock.js'), 'utf8'));
    await p.addInitScript('window.MUGAR_TEST_REMOTE = "http://127.0.0.1:9999";');   // nothing listens there: keys only
    await p.goto('http://localhost:8765/');
    await p.waitForFunction(() => typeof remoteLoad === 'function' && !document.getElementById('setup').classList.contains('hidden'), null, { timeout: 30000 });
    const r = await p.evaluate(async () => {
      try {
        const ok = await remoteLoad();
        const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
        const key = await remoteKey(b64u(new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey))));
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode('lista'));
        const back = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, sealed));
        const q = window.MugarQR.encode(remoteBase() + '/#p=' + remote.id + '.' + remote.tokenHash + '.' + remote.pub);
        const many = Array.from({ length: 5000 }, (x, i) => ({ i, k: i % 7 })).sort((x, y) => x.k - y.k), kept = many.every((x, i) => !i || many[i - 1].k < x.k || many[i - 1].i < x.i);
        return { kept, ok, id: remote.id.length, pub: remote.pub.length, code: remote.code, back, qr: !!q, marks: document.documentElement.className };
      } catch (e) { return { error: e.name + ': ' + e.message }; }
    });
    const good = r.ok && r.kept && r.id === 22 && r.pub === 87 && /^[0-9A-F]{4}-[0-9A-F]{4}$/.test(r.code) && r.back === 'lista' && r.qr
      && /old-engine/.test(r.marks) === engine.chromium < 90;   // the 2024 TV needs none of old.css and must not load it
    console.log((good ? 'ok   ' : 'FAIL ') + 'pairing keys and QR code in ' + b.name + ' ' + JSON.stringify(r));
    return good;
  } finally { await b.close(); server.kill(); }
}
run().then(ok => process.exit(ok ? 0 : 1), e => { console.error(e); process.exit(1); });
