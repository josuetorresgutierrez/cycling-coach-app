import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { readLocalRecords } from '../read-local-records.mjs';
import { setupRealClient } from './real-client-harness.mjs';

const origin = 'http://127.0.0.1:8789';
const token = randomBytes(32).toString('hex');
const realToken = randomBytes(32).toString('hex');
let scratch, mf, db, realDb;
const options = ({ flag = 'true', binding = true, realKey = realToken } = {}) => convertV4MiniflareOptions({
  modules: ['worker.mjs', 'http.mjs', 'domain.mjs', 'store.mjs', 'approved-plan.mjs', 'plan-page.mjs', 'real-page.mjs'].map(path => ({
    type: 'ESModule', path, contents: readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  })),
  compatibilityDate: '2026-12-26',
  rootPath: fileURLToPath(new URL('../', import.meta.url)),
  modulesRoot: fileURLToPath(new URL('../', import.meta.url)),
  bindings: { COACH_TOKEN: token, APP_ORIGIN: origin,
    ...(realKey === null ? {} : { REAL_RECORDS_TOKEN: realKey }),
    ...(flag === null ? {} : { ENABLE_REAL_RECORDS: flag }) },
  d1Databases: { DB: 'fictional-test-db', ...(binding ? { REAL_DB: 'local-real-test-db' } : {}) },
  resourcePersistencePath: join(scratch, 'state'),
  assets: {
    directory: fileURLToPath(new URL('../../mobile-prototype/public/', import.meta.url)),
    binding: 'ASSETS', run_worker_first: true, routerConfig: { has_user_worker: true }
  }
});
const call = (path, { body, rawBody, headers = {}, ...rest } = {}) => mf.dispatchFetch(origin + path, {
  headers: { Authorization: `Bearer ${path.startsWith('/api/real/') ? realToken : token}`,
    ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
  ...(rawBody !== undefined ? { method: 'POST', body: rawBody } : body ? { method: 'POST', body: JSON.stringify(body) } : {}), ...rest
});
const day = '2026-12-26';
const meal = (requestId = 'same-id') => ({ requestId, date: day, time: '12:00', description: 'Fictional local namespace test' });
const configure = async value => {
  await mf.setOptions(options(value));
  db = await mf.getD1Database('DB');
  if (value?.binding !== false) realDb = await mf.getD1Database('REAL_DB');
};
before(async () => {
  scratch = await mkdtemp(join(process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Temp', 'opencode') : tmpdir(), 'coach-real-tests-'));
  mf = new Miniflare(options());
  db = await mf.getD1Database('DB'); realDb = await mf.getD1Database('REAL_DB');
  const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
  await db.batch(schema.split(';').filter(sql => sql.trim()).map(sql => db.prepare(sql)));
  await db.prepare(await readFile(new URL('../approved-plan.sql', import.meta.url), 'utf8')).run();
  await realDb.prepare(await readFile(new URL('../real-records.sql', import.meta.url), 'utf8')).run();
});
beforeEach(async () => {
  await configure();
  await db.batch([db.prepare('DELETE FROM records'), db.prepare('DELETE FROM context'), db.prepare('DELETE FROM approved_plan_copy')]);
  await realDb.prepare('DELETE FROM real_records').run();
});
after(async () => {
  try { await mf?.dispose(); } finally { if (scratch) await rm(scratch, { recursive: true, force: true }); }
});
test('real S1/S4: activation is exact and a missing binding fails closed without writes', async () => {
  for (const [settings, status] of [
    [{ flag: null }, 404], [{ flag: '' }, 404], [{ flag: 'false' }, 404], [{ flag: 'TRUE' }, 404],
    [{ flag: 'true', binding: false }, 503]
  ]) {
    await configure(settings);
    for (const path of ['/api/real/meals', '/api/real/readiness']) {
      assert.equal((await call(path, { body: meal() })).status, status);
    }
    assert.equal((await call('/api/real/day')).status, status);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 0);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM context').first()).n, 0);
  }
  await configure();
  assert.equal((await realDb.prepare('SELECT count(*) AS n FROM real_records').first()).n, 0);
});
test('real S2/S4: separate records reuse fields and never receive synthetic context or plan data', async () => {
  await call('/api/meals', { body: meal() });
  const before = (await db.prepare('SELECT * FROM context').all()).results;
  assert.equal((await call('/api/real/meals', { body: meal() })).status, 201);
  const saved = await call('/api/real/readiness', { body: { requestId: 'rest', date: day, sleepHours: 0 } });
  assert.equal(saved.status, 201);
  assert.deepEqual((await saved.json()).record.payload, { date: day, sleepHours: 0 });
  const response = await call(`/api/real/day?date=${day}`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const data = await response.json();
  assert.equal(data.synthetic, false); assert.equal(data.source, 'athlete-records');
  assert.equal(data.date, day); assert.equal(data.timezone, 'Atlantic/Canary');
  assert.equal(data.records.length, 2);
  assert.ok(data.records.every(row => row.origin === 'athlete-input'));
  assert.deepEqual(data.missing, []);
  for (const key of ['sessions', 'guidance', 'plan']) assert.equal(key in data, false);
  const empty = await (await call('/api/real/day?date=2000-01-01')).json();
  assert.deepEqual(empty.records, []); assert.deepEqual(empty.missing, ['meal', 'readiness']);
  assert.deepEqual((await db.prepare('SELECT * FROM context').all()).results, before);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 1);
  assert.equal((await realDb.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='context'").first()).n, 0);
});
test('real S2/S4: auth, origin and validation rejections leave both stores untouched', async () => {
  for (const path of ['/api/real/day', '/api/real/meals', '/api/real/readiness']) {
    assert.equal((await call(path, { headers: { Authorization: '' } })).status, 401);
    assert.equal((await call(path, { headers: { Origin: 'https://other.example' } })).status, 403);
  }
  assert.equal((await call('/api/real/day?date=2026-02-30')).status, 400);
  assert.equal((await call('/api/real/meals', { body: { ...meal(), time: '24:00' } })).status, 400);
  assert.equal((await call('/api/real/readiness', { body: { requestId: 'bad', date: day } })).status, 400);
  assert.equal((await call('/api/real/meals', { body: { ...meal(), table: 'records' } })).status, 400);
  assert.equal((await realDb.prepare('SELECT count(*) AS n FROM real_records').first()).n, 0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 0);
});
test('real access: credentials cannot cross namespaces or expose the approved plan', async () => {
  for (const [paths, credential] of [
    [['/api/real/day', '/api/real/meals', '/api/real/readiness'], token],
    [['/api/day', '/api/changes', '/api/meals', '/api/readiness', '/api/approved-plan'], realToken]
  ]) {
    for (const path of paths) {
      for (const method of ['GET', 'POST']) {
        const response = await call(path, { method, rawBody: method === 'POST' ? '{' : undefined,
          headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' } });
        assert.equal(response.status, 401);
        assert.match(response.headers.get('cache-control'), /no-store/);
        const text = await response.text();
        assert.equal(text.includes(token), false); assert.equal(text.includes(realToken), false);
      }
    }
  }
  for (const [database, table] of [[db, 'records'], [db, 'context'], [db, 'approved_plan_copy'], [realDb, 'real_records']]) {
    assert.equal((await database.prepare(`SELECT count(*) AS n FROM ${table}`).first()).n, 0);
  }
});
test('real access: missing, malformed and reused credentials fail before parsing or persistence', async () => {
  for (const realKey of [null, '', 'short', 'invalid fake key with spaces'.repeat(2), token]) {
    await configure({ realKey });
    for (const path of ['/api/real/day', '/api/real/meals', '/api/real/readiness']) {
      for (const credential of [token, realToken]) {
        const response = await call(path, { rawBody: path.endsWith('/day') ? undefined : '{',
          headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' } });
        assert.equal(response.status, 503);
        assert.match(response.headers.get('cache-control'), /no-store/);
        assert.deepEqual(await response.json(), { error: 'Registro personal no configurado.' });
      }
    }
    assert.equal((await realDb.prepare('SELECT count(*) AS n FROM real_records').first()).n, 0);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 0);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM context').first()).n, 0);
    // The existing fictional credential still serves its own APIs.
    assert.equal((await call('/api/changes')).status, 200);
  }
});
test('real access: rejected credentials preserve seeded records and sequences', async () => {
  await call('/api/meals', { body: meal('seed-fictional') });
  await call('/api/real/meals', { body: meal('seed-real') });
  const snapshot = async () => JSON.stringify(await Promise.all([
    [db, 'records'], [db, 'context'], [db, 'approved_plan_copy'], [db, 'sqlite_sequence'],
    [realDb, 'real_records'], [realDb, 'sqlite_sequence']
  ].map(async ([database, table]) =>
    (await database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results)));
  const before = await snapshot();
  for (const [path, credential] of [
    ['/api/meals', realToken], ['/api/readiness', realToken],
    ['/api/real/meals', token], ['/api/real/readiness', token]
  ]) {
    const response = await call(path, { rawBody: '{',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' } });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Acceso no autorizado.' });
    assert.equal(await snapshot(), before);
  }
  for (const realKey of [null, '', token]) {
    await configure({ realKey });
    for (const path of ['/api/real/meals', '/api/real/readiness']) {
      const response = await call(path, { rawBody: '{',
        headers: { 'Content-Type': 'application/json' } });
      assert.equal(response.status, 503);
      assert.equal(await snapshot(), before);
    }
  }
});
test('real S2/S4: concurrent replay, conflicts, rollback and restart preserve durable identity', async () => {
  const responses = await Promise.all(Array.from({ length: 8 }, () => call('/api/real/meals', { body: meal() })));
  assert.deepEqual(responses.map(value => value.status).sort(), [200, 200, 200, 200, 200, 200, 200, 201]);
  const bodies = await Promise.all(responses.map(value => value.json()));
  assert.equal(new Set(bodies.map(value => value.record.id)).size, 1);
  const snapshot = async () => JSON.stringify((await realDb.batch([
    realDb.prepare('SELECT * FROM real_records ORDER BY seq'), realDb.prepare('SELECT * FROM sqlite_sequence ORDER BY name')
  ])).map(value => value.results));
  const before = await snapshot();
  assert.equal((await call('/api/real/meals', { body: { ...meal(), description: 'Different fictional input' } })).status, 409);
  assert.equal((await call('/api/real/readiness', { body: { requestId: 'same-id', date: day, fatigue: 2 } })).status, 409);
  assert.equal(await snapshot(), before);
  await realDb.prepare("CREATE TRIGGER reject_test BEFORE INSERT ON real_records BEGIN SELECT RAISE(ABORT, 'fictional failure'); END").run();
  try {
    assert.equal((await call('/api/real/meals', { body: meal('new-id') })).status, 500);
    assert.equal(await snapshot(), before);
  } finally { await realDb.prepare('DROP TRIGGER reject_test').run(); }
  await mf.dispose(); mf = new Miniflare(options());
  db = await mf.getD1Database('DB'); realDb = await mf.getD1Database('REAL_DB');
  const replay = await call('/api/real/meals', { body: meal() });
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).record.id, bodies[0].record.id);
  assert.equal(await snapshot(), before);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 0);
});
test('real S2/S4: real writes never enter fictional reports or plan reads', async () => {
  const before = (await db.prepare('SELECT * FROM approved_plan_copy').all()).results;
  assert.equal((await call('/api/real/meals', { body: meal('real-report-isolation') })).status, 201);
  const changes = await call('/api/changes?cursor=0');
  assert.equal(changes.status, 200);
  assert.deepEqual(await changes.json(), { records: [], nextCursor: 0, hasMore: false });
  const fictional = await call(`/api/day?date=${day}`);
  assert.equal(fictional.status, 200);
  const data = await fictional.json();
  assert.equal(data.synthetic, true); assert.deepEqual(data.records, []);
  const plan = await call('/api/approved-plan');
  assert.equal(plan.status, 503);
  assert.deepEqual(await plan.json(), { error: 'No hay una copia del plan disponible.' });
  assert.deepEqual((await db.prepare('SELECT * FROM approved_plan_copy').all()).results, before);
});
test('real S1/S2/S4: disabled writes preserve existing namespaces before JSON parsing', async () => {
  await call('/api/meals', { body: meal('fictional-existing') });
  await call('/api/real/meals', { body: meal('real-existing') });
  const snapshot = async () => JSON.stringify(await Promise.all([
    [db, 'records'], [db, 'context'], [db, 'approved_plan_copy'], [db, 'sqlite_sequence'],
    [realDb, 'real_records'], [realDb, 'sqlite_sequence']
  ].map(async ([database, table]) => (await database.prepare(`SELECT * FROM ${table}`).all()).results)));
  const before = await snapshot();
  await configure({ flag: null });
  for (const path of ['/api/real/meals', '/api/real/readiness']) {
    const response = await call(path, { rawBody: '{', headers: { 'Content-Type': 'application/json' } });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Ruta no disponible.' });
    assert.equal(await snapshot(), before);
  }
});
test('real client: public page and aliases are guarded, uncached and never seed records', async () => {
  const paths = ['/local-records', '/real-app.mjs', '/real-queue.mjs'];
  await configure({ flag: null });
  for (const path of paths) assert.equal((await call(path)).status, 404);
  await configure({ binding: false });
  for (const path of paths) assert.equal((await call(path)).status, 503);
  await configure();
  for (const path of paths) {
    const response = await call(path, { headers: { Authorization: '' } });
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const text = await response.text();
    assert.ok(text.length > 0);
    assert.equal((await call(path, { headers: { Origin: 'https://other.example' } })).status, 403);
    if (path === '/local-records') {
      assert.match(text, /src="\/real-app.mjs"/);
      assert.equal(text.includes('id="sessions"'), false);
    }
    if (path === '/real-app.mjs') assert.match(text, /from '\/real-queue.mjs'/);
  }
  assert.equal((await realDb.prepare('SELECT count(*) AS n FROM real_records').first()).n, 0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM context').first()).n, 0);
});
test('local reader: actual local Worker records validate without importing or changing either store', async () => {
  await call('/api/meals', { body: meal('fictional-reader-existing') });
  await call('/api/real/meals', { body: meal('reader-meal') });
  await call('/api/real/readiness', { body: { requestId: 'reader-rest', date: day, sleepHours: 0 } });
  const before = (await realDb.prepare('SELECT * FROM real_records ORDER BY seq').all()).results;
  const fictionalBefore = (await db.prepare('SELECT * FROM records ORDER BY seq').all()).results;
  const contextBefore = (await db.prepare('SELECT * FROM context ORDER BY id').all()).results;
  const result = await readLocalRecords({
    date: day, token: realToken, fetchImpl: (url, options) => mf.dispatchFetch(url.href, options)
  });
  assert.equal(result.preparationOnly, true);
  assert.equal(result.readOnly, true); assert.equal(result.imported, false);
  assert.equal(result.snapshot.records.length, 2);
  assert.equal(result.snapshot.records[1].payload.sleepHours, 0);
  assert.deepEqual((await realDb.prepare('SELECT * FROM real_records ORDER BY seq').all()).results, before);
  assert.deepEqual((await db.prepare('SELECT * FROM records ORDER BY seq').all()).results, fictionalBefore);
  assert.deepEqual((await db.prepare('SELECT * FROM context ORDER BY id').all()).results, contextBefore);
});
test('real client S2/S4: lost acknowledgements retain exact queued bytes and retry once per form', async () => {
  const sent = [], acknowledgements = [];
  let loseResponse = false;
  const app = setupRealClient(async (path, options) => {
    const response = await mf.dispatchFetch(origin + path, options);
    if (options.method === 'POST') {
      sent.push({ path, body: options.body, status: response.status });
      acknowledgements.push(await response.clone().json());
      if (loseResponse) { loseResponse = false; throw new Error('Fictional lost response after durable write'); }
    }
    return response;
  });
  app.get('token').value = realToken;
  await app.submit('login');
  assert.equal(app.get('workspace').hidden, false);
  app.get('date').value = day;
  const key = 'coach-real-local-pending-v1';
  const fictionalBytes = JSON.stringify([{ path: '/api/meals', body: { ...meal('fictional-pending') } }]);
  app.values.set('coach-synthetic-pending-v1', fictionalBytes);
  for (const [id, fields] of [
    ['meal', { time: '12:00', description: 'Fictional lost-response meal' }],
    ['readiness', { sleepHours: '0' }]
  ]) {
    app.get(id).fields = fields; loseResponse = true;
    await app.submit(id);
    const pendingBytes = app.values.get(key);
    const pending = JSON.parse(pendingBytes);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].path, `/api/real/${id === 'meal' ? 'meals' : 'readiness'}`);
    assert.equal(JSON.stringify(pending[0].body), sent.at(-1).body);
    assert.match(app.get('status').textContent, /No hay confirmación/);
    const stored = (await realDb.prepare('SELECT * FROM real_records ORDER BY seq').all()).results;
    assert.equal(stored.length, id === 'meal' ? 1 : 2);
    await app.get('retry').events.click();
    assert.deepEqual(sent.at(-1), { ...sent.at(-2), status: 200 });
    assert.equal(acknowledgements.at(-1).replayed, true);
    assert.equal(acknowledgements.at(-1).record.id, acknowledgements.at(-2).record.id);
    assert.equal(app.values.get(key), '[]');
    assert.equal(app.values.get('coach-synthetic-pending-v1'), fictionalBytes);
    assert.deepEqual((await realDb.prepare('SELECT * FROM real_records ORDER BY seq').all()).results, stored);
  }
  assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM context').first()).n, 0);
  app.get('logout').events.click();
  assert.equal(app.get('workspace').hidden, true);
  assert.equal(JSON.stringify([...app.values]).includes(realToken), false);
  assert.equal(JSON.stringify([...app.values]).includes(token), false);
});
