import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { readServiceRecords } from '../read-service-records.mjs';

const origin = 'http://127.0.0.1:8790', day = '2026-12-26';
const token = randomBytes(32).toString('hex'), unrelated = randomBytes(32).toString('hex');
let scratch, mf, db;
const options = ({ flag = 'true', binding = true, key = token, serviceOrigin = origin, marker = undefined } = {}) => convertV4MiniflareOptions({
  modules: ['real-service/worker.mjs', 'http.mjs', 'domain.mjs', 'store.mjs', 'real-page.mjs', 'production-page.mjs'].map(path => ({
    type: 'ESModule', path, contents: readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  })),
  rootPath: fileURLToPath(new URL('../', import.meta.url)),
  modulesRoot: fileURLToPath(new URL('../', import.meta.url)),
  compatibilityDate: '2026-12-26',
  bindings: { APP_ORIGIN: serviceOrigin, COACH_TOKEN: unrelated,
    ...(flag === null ? {} : { ENABLE_REAL_RECORDS: flag }),
    ...(key === null ? {} : { REAL_RECORDS_TOKEN: key }),
    ...(marker === undefined ? {} : { RECORDS_UI: marker }) },
  d1Databases: { DB: 'unrelated-fictional-db', REAL_DB: 'unrelated-old-real-db',
    ...(binding ? { REAL_RECORDS_DB: 'independent-test-db' } : {}) },
  resourcePersistencePath: join(scratch, 'state'),
  assets: { directory: fileURLToPath(new URL('../../mobile-prototype/public/', import.meta.url)),
    binding: 'ASSETS', run_worker_first: true, routerConfig: { has_user_worker: true } }
});
const call = (path, { body, raw, headers = {}, ...rest } = {}) => mf.dispatchFetch(origin + path, {
  headers: { Authorization: `Bearer ${token}`, ...(body || raw !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
  ...(raw !== undefined ? { method: 'POST', body: raw } : body ? { method: 'POST', body: JSON.stringify(body) } : {}), ...rest
});
const meal = (requestId = 'independent-id') => ({ requestId, date: day, time: '12:00', description: 'Fictional independent-service entry' });
const configure = async value => {
  await mf.setOptions(options(value));
  if (value?.binding !== false) db = await mf.getD1Database('REAL_RECORDS_DB');
};
before(async () => {
  scratch = await mkdtemp(join(process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Temp', 'opencode') : tmpdir(), 'coach-independent-'));
  mf = new Miniflare(options());
  db = await mf.getD1Database('REAL_RECORDS_DB');
  await db.prepare(readFileSync(new URL('../real-records.sql', import.meta.url), 'utf8')).run();
});
beforeEach(async () => { await configure(); await db.prepare('DELETE FROM real_records').run(); });
after(async () => { try { await mf?.dispose(); } finally { if (scratch) await rm(scratch, { recursive: true, force: true }); } });

test('independent service: exact opt-in and dedicated bindings fail closed without fallback', async () => {
  for (const [settings, status] of [
    [{ flag: null }, 404], [{ flag: 'TRUE' }, 404], [{ flag: 'false' }, 404],
    [{ binding: false }, 503], [{ key: null }, 503], [{ key: '' }, 503], [{ key: 'short' }, 503]
  ]) {
    await configure(settings);
    for (const path of ['/api/real/day', '/api/real/meals', '/local-records']) {
      const response = await call(path, { ...(path.endsWith('/meals') ? { raw: '{' } : {}),
        headers: { Authorization: `Bearer ${unrelated}` } });
      assert.equal(response.status, status);
      assert.match(response.headers.get('cache-control'), /no-store/);
    }
  }
  await configure();
  assert.equal((await db.prepare('SELECT count(*) AS n FROM real_records').first()).n, 0);
  for (const name of ['DB', 'REAL_DB']) {
    const other = await mf.getD1Database(name);
    assert.deepEqual((await other.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).results, []);
  }
});
test('independent service: fictional HTTPS reader bridge returns records without modifying storage', async () => {
  const hostedOrigin = 'https://records.example';
  await configure({ serviceOrigin: hostedOrigin });
  const created = await mf.dispatchFetch(`${hostedOrigin}/api/real/meals`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(meal('reader-fixture'))
  });
  assert.equal(created.status, 201);
  const saved = await db.prepare('SELECT * FROM real_records ORDER BY seq').all();
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls++;
    assert.equal(url.origin, hostedOrigin);
    assert.equal(options.method, 'GET');
    return mf.dispatchFetch(url.href, options);
  };
  const result = await readServiceRecords({ origin: hostedOrigin, date: day, token, fetchImpl });
  assert.equal(result.source, hostedOrigin);
  assert.equal(result.readOnly, true); assert.equal(result.imported, false);
  assert.equal(result.preparationOnly, true);
  assert.equal(result.snapshot.records.length, 1);
  assert.equal(result.snapshot.records[0].origin, 'athlete-input');
  assert.equal(result.snapshot.records[0].payload.description, meal().description);
  assert.deepEqual(result.snapshot.missing, ['readiness']);
  const empty = await readServiceRecords({ origin: hostedOrigin, date: '2000-01-01', token, fetchImpl });
  assert.deepEqual(empty.snapshot.records, []);
  assert.deepEqual(empty.snapshot.missing, ['meal', 'readiness']);
  await assert.rejects(readServiceRecords({ origin: hostedOrigin, date: day, token: unrelated, fetchImpl }));
  assert.equal(calls, 3);
  assert.deepEqual((await db.prepare('SELECT * FROM real_records ORDER BY seq').all()).results, saved.results);
});
test('independent service: fictional, plan, cache and unknown routes are never exposed', async () => {
  for (const path of ['/', '/index.html', '/app.mjs', '/queue.mjs', '/sw.js', '/manifest.json',
    '/plan', '/plan-view.mjs', '/api/day', '/api/changes', '/api/meals', '/api/readiness',
    '/api/approved-plan', '/worker.mjs', '/api/real/unknown']) {
    for (const method of ['GET', 'POST']) assert.equal((await call(path, { method })).status, 404, path);
  }
});
test('independent service: real shell/assets are public, uncached and contain no records or key', async () => {
  for (const path of ['/local-records', '/real-app.mjs', '/real-queue.mjs', '/style.css', '/icon.svg']) {
    const response = await call(path, { headers: { Authorization: '' } });
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const text = await response.text();
    assert.equal(text.includes(token), false);
    assert.equal(text.includes('Fictional independent-service entry'), false);
    if (path === '/local-records') {
      assert.match(text, /src="\/real-app.mjs"/);
      assert.equal(text.includes('id="sessions"'), false);
    }
  }
  assert.equal((await db.prepare('SELECT count(*) AS n FROM real_records').first()).n, 0);
});
test('independent service: origin, key and body checks precede storage changes', async () => {
  for (const path of ['/api/real/day', '/api/real/meals', '/api/real/readiness']) {
    for (const credential of ['', `Bearer ${unrelated}`]) {
      assert.equal((await call(path, { headers: { Authorization: credential } })).status, 401);
    }
    assert.equal((await call(path, { headers: { Origin: 'https://other.invalid' } })).status, 403);
  }
  assert.equal((await mf.dispatchFetch('http://other.invalid/api/real/day')).status, 403);
  assert.equal((await call('/api/real/meals', { raw: '{' })).status, 400);
  assert.equal((await call('/api/real/meals', { raw: ' '.repeat(16385) })).status, 413);
  assert.equal((await call('/api/real/meals', { body: { ...meal(), time: '24:00' } })).status, 400);
  assert.equal((await call('/api/real/day?date=2026-02-30')).status, 400);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM real_records').first()).n, 0);
});
test('independent service: exact body errors preserve existing state', async () => {
  assert.equal((await call('/api/real/meals', { body: meal('preserved-entry') })).status, 201);
  const snapshot = async () => JSON.stringify((await db.batch([
    db.prepare('SELECT * FROM real_records ORDER BY seq'), db.prepare('SELECT * FROM sqlite_sequence ORDER BY name')
  ])).map(result => result.results));
  const saved = await snapshot();
  for (const [raw, headers, status, message] of [
    ['', {}, 400, 'JSON no válido.'],
    ['{', {}, 400, 'JSON no válido.'],
    [new Uint8Array([0xff]), {}, 400, 'JSON no válido.'],
    [' '.repeat(16385), {}, 413, 'Registro demasiado grande.'],
    ['{}', { 'Content-Type': 'text/plain' }, 415, 'Se requiere JSON.']
  ]) {
    const response = await call('/api/real/meals', { raw, headers });
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: message });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await snapshot(), saved);
  }
});
test('independent service: durable replay, rollback, provenance and restart remain intact', async () => {
  const replies = await Promise.all(Array.from({ length: 4 }, () => call('/api/real/meals', { body: meal() })));
  assert.deepEqual(replies.map(response => response.status).sort(), [200, 200, 200, 201]);
  const records = await Promise.all(replies.map(response => response.json()));
  assert.equal(new Set(records.map(value => value.record.id)).size, 1);
  const snapshot = async () => JSON.stringify((await db.batch([
    db.prepare('SELECT * FROM real_records ORDER BY seq'), db.prepare('SELECT * FROM sqlite_sequence ORDER BY name')
  ])).map(value => value.results));
  const saved = await snapshot();
  for (const badHeaders of [{ Authorization: '' }, { Authorization: `Bearer ${unrelated}` },
    { Origin: 'https://other.invalid' }]) {
    const response = await call('/api/real/meals', { raw: '{', headers: badHeaders });
    assert.ok([401, 403].includes(response.status));
    assert.equal(await snapshot(), saved);
  }
  assert.equal((await call('/api/real/meals', { body: { ...meal(), description: 'Different fictional input' } })).status, 409);
  await db.prepare("CREATE TRIGGER reject_test BEFORE INSERT ON real_records BEGIN SELECT RAISE(ABORT, 'fictional failure'); END").run();
  try { assert.equal((await call('/api/real/meals', { body: meal('rollback-id') })).status, 500); }
  finally { await db.prepare('DROP TRIGGER reject_test').run(); }
  assert.equal(await snapshot(), saved);
  await mf.dispose(); mf = new Miniflare(options()); db = await mf.getD1Database('REAL_RECORDS_DB');
  assert.equal((await call('/api/real/meals', { body: meal() })).status, 200);
  assert.equal(await snapshot(), saved);
  assert.equal((await call('/api/real/readiness', { body: { requestId: 'rest', date: day, sleepHours: 0 } })).status, 201);
  const data = await (await call(`/api/real/day?date=${day}`)).json();
  assert.equal(data.synthetic, false); assert.equal(data.source, 'athlete-records');
  assert.equal(data.timezone, 'Atlantic/Canary'); assert.deepEqual(data.missing, []);
  assert.equal(data.records.length, 2);
  assert.ok(data.records.every(record => record.origin === 'athlete-input'));
  assert.equal(data.records[1].payload.sleepHours, 0);
  for (const key of ['sessions', 'guidance', 'plan']) assert.equal(key in data, false);
  const empty = await (await call('/api/real/day?date=2000-01-01')).json();
  assert.deepEqual(empty.records, []); assert.deepEqual(empty.missing, ['meal', 'readiness']);
  const tables = (await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).results.map(row => row.name);
  assert.equal(tables.includes('records'), false); assert.equal(tables.includes('context'), false);
});

test('production preparation: marker without enable blocks all routes and storage', async () => {
  await configure({ marker: 'production-preparation', flag: 'false' });
  for (const path of ['/local-records', '/real-app.mjs', '/real-queue.mjs', '/style.css', '/icon.svg',
    '/api/real/day', '/api/real/meals', '/api/real/readiness']) {
    const response = await call(path, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 404, path);
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
  assert.equal((await db.prepare('SELECT count(*) AS n FROM real_records').first()).n, 0);
  await configure();
});

test('production preparation: unknown marker is rejected even when enabled', async () => {
  await configure({ marker: 'wrong-marker', flag: 'true' });
  for (const path of ['/local-records', '/real-app.mjs', '/api/real/day']) {
    assert.equal((await call(path, { headers: { Authorization: `Bearer ${token}` } })).status, 404, path);
  }
  await configure();
});

test('production preparation: absent marker keeps the real test view unchanged', async () => {
  await configure({ marker: undefined, flag: 'true' });
  const html = await (await call('/local-records', { headers: { Authorization: '' } })).text();
  assert.match(html, /src="\/real-app.mjs"/);
  assert.equal(html.includes('id="sessions"'), false);
  assert.equal(html.includes('id="guidance"'), false);
  assert.equal(html.includes('Sin pautas de nutrición y recuperación vigentes.'), false);
  const client = await (await call('/real-app.mjs', { headers: { Authorization: '' } })).text();
  assert.match(client, /from '\/real-queue.mjs'/);
  assert.match(client, /Conectado a la preparación local\. Solo datos ficticios\./);
  await configure();
});

test('production preparation: enabled marker serves production HTML and module without plan or key, API guards intact', async () => {
  await configure({ marker: 'production-preparation', flag: 'true' });
  const htmlResponse = await call('/local-records', { headers: { Authorization: '' } });
  assert.equal(htmlResponse.status, 200);
  assert.match(htmlResponse.headers.get('cache-control'), /no-store/);
  const html = await htmlResponse.text();
  assert.equal(html.includes(token), false);
  assert.match(html, /Sin pautas de nutrición y recuperación vigentes\./);
  assert.equal(html.includes('id="sessions"'), false);
  assert.equal(html.includes('id="guidance"'), false);
  assert.equal(html.includes('ficticio'), false);
  assert.equal(html.includes('simulador'), false);
  assert.equal(html.includes('prueba'), false);
  assert.match(html, /src="\/real-app.mjs"/);

  const clientResponse = await call('/real-app.mjs', { headers: { Authorization: '' } });
  assert.equal(clientResponse.status, 200);
  assert.match(clientResponse.headers.get('cache-control'), /no-store/);
  const client = await clientResponse.text();
  assert.equal(client.includes(token), false);
  assert.match(client, /from '\/real-queue.mjs'/);
  assert.match(client, /Conectado a tu historial personal de registros\./);
  assert.equal(client.includes('ficticio'), false);
  assert.equal(client.includes('simulador'), false);
  assert.equal(client.includes('prueba'), false);

  assert.equal((await call('/api/real/day', { headers: { Authorization: '' } })).status, 401);
  assert.equal((await call('/api/real/meals', { headers: { Authorization: '' } })).status, 401);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM real_records').first()).n, 0);
  await configure();
});
