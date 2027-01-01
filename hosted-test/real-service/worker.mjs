import { canaryDay, fail } from '../domain.mjs';
import { createStore } from '../store.mjs';
import { createRealHtml, realClient } from '../real-page.mjs';
import { createProductionHtml, productionClient } from '../production-page.mjs';
import { headers, json, validToken, authorized, readJson, checkOrigin } from '../http.mjs';

const publicPaths = new Set(['/local-records', '/real-app.mjs', '/real-queue.mjs', '/style.css', '/icon.svg']);
const apiPaths = new Set(['/api/real/day', '/api/real/meals', '/api/real/readiness']);
export default {
  async fetch(request, env) {
    try {
      const url = checkOrigin(request, env.APP_ORIGIN);
      const page = request.method === 'GET' && publicPaths.has(url.pathname);
      if (!page && !apiPaths.has(url.pathname)) fail(404, 'Ruta no disponible.');
      // Existing activation gate: every route, including static assets, stays 404
      // unless ENABLE_REAL_RECORDS is exactly 'true' — marker or no marker.
      if (env.ENABLE_REAL_RECORDS !== 'true') fail(404, 'Ruta no disponible.');
      const marker = env.RECORDS_UI;
      if (marker !== undefined && marker !== 'production-preparation') fail(404, 'Ruta no disponible.');
      const production = marker === 'production-preparation';
      if (!env.REAL_RECORDS_DB?.prepare || !validToken(env.REAL_RECORDS_TOKEN)) {
        fail(503, 'Registro personal no configurado.');
      }
      if (page) {
        if (url.pathname === '/real-app.mjs') {
          const client = production ? productionClient : realClient;
          return new Response(client, { headers: { ...headers, 'Content-Type': 'text/javascript; charset=utf-8' } });
        }
        const html = url.pathname === '/local-records';
        const asset = html ? '/' : url.pathname === '/real-queue.mjs' ? '/queue.mjs' : url.pathname;
        const response = await env.ASSETS.fetch(new URL(asset, url).href);
        if (!response.ok) fail(503, 'Pantalla local no disponible.');
        return new Response(html ? (production ? createProductionHtml(await response.text()) : createRealHtml(await response.text())) : response.body, {
          headers: { ...headers, 'Content-Type': html ? 'text/html; charset=utf-8' : response.headers.get('Content-Type') ?? 'text/plain; charset=utf-8' }
        });
      }
      if (!await authorized(request, env.REAL_RECORDS_TOKEN)) fail(401, 'Acceso no autorizado.');
      const store = createStore(env.REAL_RECORDS_DB, undefined, 'real');
      if (request.method === 'GET' && url.pathname === '/api/real/day') {
        return json(await store.day(url.searchParams.get('date') ?? canaryDay(new Date())));
      }
      if (request.method === 'POST' && ['/api/real/meals', '/api/real/readiness'].includes(url.pathname)) {
        const result = await store.append(url.pathname.endsWith('/meals') ? 'meal' : 'readiness', await readJson(request));
        return json(result, result.replayed ? 200 : 201);
      }
      fail(404, 'Ruta no disponible.');
    } catch (error) {
      return json({ error: error.status ? error.message : 'Servicio no disponible; conserva el envío pendiente.' }, error.status ?? 500);
    }
  }
};
