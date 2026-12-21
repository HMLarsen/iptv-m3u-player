// Runs the Worker on this machine for the tests: a stand-in for D1 (Node's own SQLite) and for the assets.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css' };

export function d1() {
  const db = new DatabaseSync(':memory:');
  const statement = (sql, args) => ({
    bind: (...next) => statement(sql, next),
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => {
      const s = db.prepare(sql);
      if (/^\s*select/i.test(sql)) return { results: s.all(...args), meta: { changes: 0 } };
      const out = s.run(...args);
      return { results: [], meta: { changes: Number(out.changes) } };
    },
  });
  return { prepare: sql => statement(sql, []), batch: async list => { const out = []; for (const s of list) out.push(await s.run()); return out; }, raw: db };
}
export function start(port, code) {
  const env = {
    DB: d1(), SETUP_CODE: code,
    ASSETS: { fetch: async request => {
      const name = new URL(request.url).pathname.replace(/^\/$/, '/index.html');
      const file = path.join(here, '..', 'public', path.normalize(name));
      if (!file.startsWith(path.join(here, '..', 'public')) || !fs.existsSync(file)) return new Response('not found', { status: 404 });
      return new Response(fs.readFileSync(file), { headers: { 'Content-Type': TYPES[path.extname(file)] || 'text/plain' } });
    } },
  };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = new Request('http://localhost:' + port + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const response = await worker.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({ server, env })));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) start(Number(process.env.PORT || 8790), process.env.SETUP_CODE || 'instalar').then(() => console.log('http://localhost:' + (process.env.PORT || 8790)));
