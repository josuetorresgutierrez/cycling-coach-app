import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { canaryDay, createStore, fail } from './store.mjs';

const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.mjs': ['app.mjs', 'text/javascript; charset=utf-8'],
  '/queue.mjs': ['queue.mjs', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/manifest.json': ['manifest.json', 'application/manifest+json'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml']
};
const json = (response, status, data) => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
};

export function createCoach({ token, database = ':memory:', now = () => new Date() } = {}) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) throw new Error('Set a random COACH_TOKEN (32–128 URL-safe characters).');
  const expected = Buffer.from(`Bearer ${token}`);
  const store = createStore(database, now);
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    try {
      const host = `127.0.0.1:${server.address().port}`;
      if (request.headers.host !== host) fail(403, 'Host no permitido.');
      if (request.headers.origin && request.headers.origin !== `http://${host}`) fail(403, 'Origen no permitido.');
      const url = new URL(request.url, `http://${host}`);
      if (request.method === 'GET' && assets[url.pathname]) {
        const [name, type] = assets[url.pathname];
        const content = readFileSync(new URL(`public/${name}`, import.meta.url));
        response.writeHead(200, { 'Content-Type': type });
        response.end(content);
        return;
      }
      const supplied = Buffer.from(request.headers.authorization ?? '');
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) fail(401, 'Acceso no autorizado.');
      if (request.method === 'GET' && url.pathname === '/api/day') {
        return json(response, 200, store.day(url.searchParams.get('date') ?? canaryDay(now())));
      }
      if (request.method === 'GET' && url.pathname === '/api/changes') {
        const cursor = url.searchParams.get('cursor') ?? '0';
        if (!/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor))) fail(400, 'Cursor no válido.');
        return json(response, 200, store.changes(Number(cursor)));
      }
      if (request.method === 'POST' && ['/api/meals', '/api/readiness'].includes(url.pathname)) {
        if (request.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Se requiere JSON.');
        const chunks = [];
        let length = 0;
        for await (const chunk of request) {
          length += chunk.length;
          if (length > 16_384) fail(413, 'Registro demasiado grande.');
          chunks.push(chunk);
        }
        let input;
        try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'JSON no válido.'); }
        const result = store.append(url.pathname === '/api/meals' ? 'meal' : 'readiness', input);
        return json(response, result.replayed ? 200 : 201, result.record);
      }
      fail(404, 'Operación no disponible.');
    } catch (error) {
      if (!response.destroyed) json(response, error.status ?? 500, {
        error: error.status ? error.message : 'Error del simulador; no se ha confirmado el guardado.'
      });
    }
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  return { server, close: () => store.close() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const directory = new URL('.local/', import.meta.url);
    mkdirSync(directory, { recursive: true });
    const port = Number(process.env.COACH_PORT ?? 8788);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid COACH_PORT.');
    const app = createCoach({
      token: process.env.COACH_TOKEN,
      database: fileURLToPath(new URL('synthetic.sqlite', directory))
    });
    app.server.on('error', () => { console.error('Local service could not start.'); app.close(); process.exitCode = 1; });
    app.server.listen(port, '127.0.0.1', () => console.log(`Synthetic local prototype: http://127.0.0.1:${port}`));
    const stop = () => app.server.close(() => { app.close(); process.exitCode = 0; });
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
