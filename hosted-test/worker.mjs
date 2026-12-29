import { canaryDay, fail } from './domain.mjs';
import { createStore } from './store.mjs';
import { projectApprovedPlan } from './approved-plan.mjs';
import { planHtml, planClient } from './plan-page.mjs';
import { createRealHtml, realClient } from './real-page.mjs';
import { headers, json, validToken, sameCredential, authorized, readJson, checkOrigin } from './http.mjs';

const assets = new Set(['/', '/index.html', '/app.mjs', '/queue.mjs', '/style.css', '/manifest.json', '/icon.svg', '/sw.js']);
export default {
  async fetch(request, env) {
    try {
      const url = checkOrigin(request, env.APP_ORIGIN);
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
