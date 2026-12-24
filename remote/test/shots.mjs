// The portal, photographed: every screen, window and menu at the widths it is used at, with real data behind it
// (the server in Cloudflare's runtime and TVs speaking the app's protocol). It fails when something is cut, needs
// sideways scrolling or is too small to tap; the rest is done by eye. Pictures go to remote/test/out/.
// Run: npm run shots:portal
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './dev.mjs';
import { makeTv } from './tv.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out'); fs.mkdirSync(OUT, { recursive: true });
const WIDTHS = [[1440, 900], [1024, 800], [390, 844], [320, 640]], PASS = 'uma senha comprida', DAY = 86400, now = () => Math.floor(Date.now() / 1000);
const LIST = 'http://provedor.exemplo:8080/get.php?username=fulano&password=s3gredo&type=m3u_plus', LIST2 = LIST.replace('provedor', 'outro-provedor');
let bad = 0;
const fail = text => { bad++; console.log('FAIL ' + text); };
const server = await startServer(8793, 'codigo'), browser = await chromium.launch(), tvs = [];
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.base });
  const page = await context.newPage(); page.on('pageerror', e => fail('page error: ' + e.message));
  // one picture per width, with the measures that a picture does not tell
  const shot = async name => {
    for (const [width, height] of WIDTHS) {
      await page.setViewportSize({ width, height }); await page.waitForTimeout(120);
      const wrong = await page.evaluate(() => {
        const out = [], W = innerWidth, H = innerHeight, box = document.querySelector('dialog[open]'), seen = n => n.offsetParent !== null || getComputedStyle(n).position === 'fixed';
        if (document.documentElement.scrollWidth > W) out.push('sideways scroll ' + document.documentElement.scrollWidth);
        const least = box ? 48 : W < 900 ? 40 : 36;
        (box || document).querySelectorAll('button, input, select, textarea').forEach(n => { if (!seen(n) || n.type === 'hidden' || !n.getClientRects().length) return; const r = n.getBoundingClientRect(); if (r.height < least - .5) out.push('small ' + Math.round(r.height) + ' ' + (n.id || n.textContent || n.className)); if (r.right > W + .5 || r.left < -.5) out.push('cut ' + (n.id || n.textContent)); });
        document.querySelectorAll('.menu:not(.hidden), dialog[open]').forEach(n => { const r = n.getBoundingClientRect(); if (r.left < 0 || r.top < 0 || r.right > W + .5 || r.bottom > H + .5) out.push('off the screen ' + n.id); });
        // text wider than its box, except names, which end in "…"
        (box || document.querySelector('main')).querySelectorAll('h1, h2, h3, p, b, span, dd, small, button, label').forEach(n => { if (n.getClientRects().length && n.scrollWidth > n.clientWidth + 1 && n.clientWidth && getComputedStyle(n).textOverflow !== 'ellipsis' && getComputedStyle(n).display !== 'inline') out.push('text overflows ' + n.textContent.slice(0, 30)); });
        document.querySelectorAll('input:not([hidden]), textarea, select').forEach(n => { if (parseFloat(getComputedStyle(n).fontSize) < 16) out.push('field under 16px ' + n.id); });
        return out;
      });
      if (wrong.length) fail(name + ' at ' + width + ': ' + [...new Set(wrong)].join('; '));
      await page.screenshot({ path: path.join(OUT, name + '-' + width + '.png'), fullPage: !(await page.locator('dialog[open], .menu:not(.hidden)').count()) });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const pair = async (tv, name) => {
    await page.goto(tv.link); await page.waitForSelector('#pair[open]'); await page.fill('#pair-name', name); await page.click('#pair-go');
    await page.waitForFunction(n => [...document.querySelectorAll('#tvs .card h3')].some(h => h.textContent === n), name);
    await tv.listen(true); await page.waitForFunction(n => [...document.querySelectorAll('#tvs .card')].some(c => c.textContent.includes(n) && c.querySelector('.pill.on')), name);
  };
  const addList = async (name, url) => { await page.click('#list-add'); await page.fill('#list-name', name); await page.fill('#list-url', url); await page.click('#list-save'); await page.waitForFunction(n => [...document.querySelectorAll('#lists h3')].some(h => h.textContent === n), name); };
  const card = name => page.locator('#tvs .card', { hasText: name });
  const apply = async (tv, tvName, list, report) => {
    await card(tvName).locator('[data-act=pick]').click(); await page.locator('#pick-list button', { hasText: list }).click(); await page.waitForSelector('#pick:not([open])', { state: 'attached' });
    const got = (await tv.check()).body; tv.pub = got.pub; tv.at = got.at;
    if (report) { await tv.report(got.pub, Object.assign({ for: got.at, ok: true, app: '3.9.6' }, report)); await page.waitForTimeout(700); }
  };
  const close = () => page.keyboard.press('Escape');

  for (let i = 0; i < 4; i++) tvs.push(await makeTv(server));
  await page.goto(tvs[0].link); await page.waitForSelector('#view-setup:not(.hidden)'); await shot('p01-criar-conta');
  await page.fill('#setup-code', 'codigo'); await page.fill('#setup-pass', PASS); await page.fill('#setup-pass2', PASS); await page.click('#setup-go');
  await page.waitForSelector('#pair[open]', { timeout: 30000 }); await page.waitForFunction(c => document.getElementById('pair-code').textContent === c, tvs[0].code); await shot('p02-parear-primeira');
  await close(); await page.waitForSelector('#pair-wait:not(.hidden)'); await shot('p03-parear-depois');
  await page.click('#pair-open'); await page.click('#pair-no'); await shot('p04-vazio');
  await page.click('#tv-add'); await shot('p05-como-adicionar'); await close();

  await pair(tvs[0], 'TV da sala'); await page.waitForTimeout(300); await shot('p06-tv-sem-lista');
  await card('TV da sala').locator('[data-act=pick]').click(); await shot('p07-aplicar-sem-listas'); await close();
  await addList('Principal', LIST);
  await apply(tvs[0], 'TV da sala', 'Principal', null); await page.waitForTimeout(400); await shot('p08-enviando');
  await tvs[0].report(tvs[0].pub, { for: tvs[0].at, ok: true, live: 1847, movies: 20312, series: 6204, app: '3.9.6', exp: now() + 199 * DAY });
  await pair(tvs[1], 'TV da mãe'); await apply(tvs[1], 'TV da mãe', 'Principal', { live: 1847, movies: 20312, series: 6204, exp: now() + 199 * DAY });
  tvs[1].ws.close(); await page.waitForFunction(() => document.querySelectorAll('#tvs .pill.on').length === 1); await page.waitForTimeout(400);
  await shot('p09-painel');

  await page.click('#menu-btn'); await shot('p10-menu-conta'); await close();
  for (const [name, act] of [['p11-menu-tv', () => card('TV da sala').locator('[data-act=more]')], ['p12-menu-lista', () => page.locator('#lists [data-act=more]').first()]]) {
    for (const [width, height] of WIDTHS) {   // the menu is opened at each width: it is placed beside its button
      await page.setViewportSize({ width, height }); await act().scrollIntoViewIfNeeded(); await act().click(); await page.waitForTimeout(80);
      const r = await page.locator('#more').boundingBox(); if (r.x < 0 || r.y < 0 || r.x + r.width > width || r.y + r.height > height) fail(name + ' cut at ' + width);
      await page.screenshot({ path: path.join(OUT, name + '-' + width + '.png') }); await close();
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await card('TV da sala').locator('[data-act=rename]').click(); await shot('p13-renomear'); await page.fill('#ask-name', ''); await shot('p14-renomear-vazio'); await close();
  const more = async (where, text) => { await where.locator('[data-act=more]').click(); await page.locator('#more button', { hasText: text }).click(); await page.waitForSelector('#ask[open]'); };
  await more(card('TV da sala'), 'Remover'); await shot('p15-remover'); await close();
  await more(card('TV da sala'), 'Recarregar'); await shot('p16-recarregar'); await close();
  await more(page.locator('#lists .card'), 'Apagar'); await shot('p17-apagar-lista'); await close();
  await page.click('#list-add'); await shot('p18-nova-lista'); await page.fill('#list-name', 'Reserva'); await page.evaluate(u => navigator.clipboard.writeText(u), LIST2); await page.click('#list-paste'); await page.waitForSelector('#list-paste.done'); await shot('p19-nova-lista-colada');
  await page.fill('#list-url', 'não é endereço'); await page.click('#list-save'); await shot('p20-nova-lista-erro'); await close();
  await page.locator('#lists [data-act=edit]').click(); await shot('p21-editar-lista'); await page.click('#list-change'); await shot('p31-editar-endereco'); await close();
  await page.click('#menu-btn'); await page.click('#password'); await shot('p22-trocar-senha'); await close();

  // more of everything, and everything that can be wrong at once
  await addList('Reserva', LIST2);
  await pair(tvs[2], 'TV do quarto de hóspedes lá de cima'); await apply(tvs[2], 'TV do quarto', 'Reserva', { live: 912, movies: 4100, series: 803, exp: now() + 12 * DAY + 3600 });
  await page.goto(tvs[3].link); await page.waitForSelector('#pair[open]'); await page.selectOption('#pair-replace', { index: 1 }); await shot('p23-parear-substituir'); await page.click('#pair-no');
  await card('TV da sala').locator('[data-act=pick]').click(); await shot('p24-trocar-lista'); await close();
  await shot('p25-vencendo');
  await tvs[2].report(tvs[2].pub, { for: tvs[2].at, ok: true, live: 912, movies: 4100, series: 803, app: '3.9.6', exp: now() - 2 * DAY });
  await tvs[0].report(tvs[0].pub, { for: tvs[0].at, ok: false, error: 'usuário ou senha não aceitos pelo provedor', app: '3.9.6' });
  await page.waitForFunction(() => /não conseguiu abrir/.test(document.getElementById('tvs').textContent) && /Venceu/.test(document.getElementById('lists').textContent)); await shot('p26-vencida-e-erro');
  await page.route('**/api/data', r => r.abort()); await page.reload(); await page.waitForFunction(() => /Tentar de novo/.test(document.getElementById('tvs').textContent)); await shot('p27-sem-conexao'); await page.unroute('**/api/data');
  let hold; await page.route('**/api/data', r => { hold = r; }); await page.reload(); await page.waitForSelector('#tvs .sk'); await shot('p28-carregando'); await hold.continue(); await page.unroute('**/api/data');
  await page.waitForSelector('#tvs .card');
  await page.click('#menu-btn'); await page.click('#logout'); await page.waitForSelector('#view-login:not(.hidden)'); await shot('p29-entrar');
  await page.goto(tvs[3].link); await page.waitForSelector('#pair-later:not(.hidden)'); await page.waitForTimeout(200); await shot('p30-entrar-para-parear');
} finally { tvs.forEach(tv => { clearInterval(tv.ping); try { tv.ws.close(); } catch (e) { /* gone */ } }); await browser.close(); await server.stop(); }
console.log(bad ? bad + ' problem(s)' : 'all good');
process.exit(bad ? 1 : 0);
