import { canaryDay, fail } from './domain.mjs';
import { createStore } from './store.mjs';
import { projectApprovedPlan } from './approved-plan.mjs';
import { planHtml, planClient } from './plan-page.mjs';
import { createRealHtml, realClient } from './real-page.mjs';

const assets = new Set(['/', '/index.html', '/app.mjs', '/queue.mjs', '/style.css', '/manifest.json', '/icon.svg', '/sw.js']);
const headers = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
};
const json = (body, status = 200) => Response.json(body, { status, headers });
const validToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(value);
async function sameCredential(provided, expected) {
  const encode = value => new TextEncoder().encode(value);
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', encode(provided)),
    crypto.subtle.digest('SHA-256', encode(expected))
  ]);
  return crypto.subtle.timingSafeEqual(providedHash, expectedHash);
}
async function authorized(request, token) {
  return sameCredential(request.headers.get('Authorization') ?? '', `Bearer ${token}`);
}
async function readJson(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    fail(415, 'Se requiere JSON.');
  }
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'JSON no válido.');
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 16384) {
        await reader.cancel();
        fail(413, 'Registro demasiado grande.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { fail(400, 'JSON no válido.'); }
}
export default {
  async fetch(request, env) {
    try {
      let configured;
      try { configured = new URL(env.APP_ORIGIN); } catch { fail(503, 'Prueba no configurada.'); }
      if (configured.origin !== env.APP_ORIGIN ||
          (configured.protocol !== 'https:' && !(configured.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(configured.hostname)))) {
        fail(503, 'Prueba no configurada.');
      }
      const url = new URL(request.url);
      if (url.origin !== configured.origin) fail(403, 'Host no permitido.');
      if (request.headers.has('Origin') && request.headers.get('Origin') !== configured.origin) fail(403, 'Origen no permitido.');
      if (request.method === 'GET' && ['/local-records', '/real-app.mjs', '/real-queue.mjs'].includes(url.pathname)) {
        if (env.ENABLE_REAL_RECORDS !== 'true') fail(404, 'Ruta no disponible.');
        if (!env.REAL_DB?.prepare) fail(503, 'Registro personal no configurado.');
        if (url.pathname === '/real-app.mjs') {
          return new Response(realClient, { headers: { ...headers, 'Content-Type': 'text/javascript; charset=utf-8' } });
        }
        const page = url.pathname === '/local-records';
        const response = await env.ASSETS.fetch(new URL(page ? '/' : '/queue.mjs', url).href);
        if (!response.ok) fail(503, 'Pantalla local no disponible.');
        return new Response(page ? createRealHtml(await response.text()) : response.body, {
          headers: { ...headers, 'Content-Type': page ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8' }
        });
      }
      if (request.method === 'GET' && ['/plan', '/plan-view.mjs'].includes(url.pathname)) {
        return new Response(url.pathname === '/plan' ? planHtml : planClient, {
          headers: { ...headers, 'Content-Type': url.pathname === '/plan' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8' }
        });
      }
      if (request.method === 'GET' && assets.has(url.pathname)) {
        const response = await env.ASSETS.fetch(request);
        const merged = new Headers(response.headers);
        for (const [name, value] of Object.entries(headers)) merged.set(name, value);
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
      }
      if (!url.pathname.startsWith('/api/')) fail(404, 'Ruta no disponible.');
      const real = url.pathname.startsWith('/api/real/');
      if (real) {
        if (env.ENABLE_REAL_RECORDS !== 'true') fail(404, 'Ruta no disponible.');
        if (!env.REAL_DB?.prepare || !validToken(env.REAL_RECORDS_TOKEN) ||
            (typeof env.COACH_TOKEN === 'string' && await sameCredential(env.REAL_RECORDS_TOKEN, env.COACH_TOKEN))) {
          fail(503, 'Registro personal no configurado.');
        }
      } else if (!validToken(env.COACH_TOKEN)) fail(503, 'Prueba no configurada.');
      if (!await authorized(request, real ? env.REAL_RECORDS_TOKEN : env.COACH_TOKEN)) fail(401, 'Acceso no autorizado.');
      if (request.method === 'GET' && url.pathname === '/api/approved-plan') {
        const row = await env.DB.prepare('SELECT body, copied_at FROM approved_plan_copy WHERE id=1').first();
        if (!row) fail(503, 'No hay una copia del plan disponible.');
        return json({
          synthetic: false, source: 'local-approved-plan-copy', copiedAt: row.copied_at,
          plan: projectApprovedPlan(JSON.parse(row.body))
        });
      }
      const store = real ? createStore(env.REAL_DB, undefined, 'real') : createStore(env.DB);
      if (request.method === 'GET' && url.pathname === (real ? '/api/real/day' : '/api/day')) {
        return json(await store.day(url.searchParams.get('date') ?? canaryDay(new Date())));
      }
      if (request.method === 'GET' && url.pathname === '/api/changes') {
        const raw = url.searchParams.get('cursor') ?? '0';
        const cursor = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(cursor)) fail(400, 'Cursor no válido.');
        return json(await store.changes(cursor));
      }
      const writes = real ? ['/api/real/meals', '/api/real/readiness'] : ['/api/meals', '/api/readiness'];
      if (request.method === 'POST' && writes.includes(url.pathname)) {
        const result = await store.append(url.pathname.endsWith('/meals') ? 'meal' : 'readiness', await readJson(request));
        return json(result, result.replayed ? 200 : 201);
      }
      fail(404, 'Ruta no disponible.');
    } catch (error) {
      return json({ error: error.status ? error.message : 'Servicio no disponible; conserva el envío pendiente.' }, error.status ?? 500);
    }
  }
};
