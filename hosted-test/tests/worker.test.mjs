import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { createQueue, recordAcknowledgement } from '../../mobile-prototype/public/queue.mjs';

const origin = 'https://trial.example';
const token = randomBytes(32).toString('hex');
let scratch, mf, db;
const options = () => convertV4MiniflareOptions({
  modules: ['worker.mjs', 'http.mjs', 'domain.mjs', 'store.mjs', 'approved-plan.mjs', 'plan-page.mjs', 'real-page.mjs'].map(path => ({
    type: 'ESModule', path, contents: readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  })),
  compatibilityDate: '2026-12-26',
  rootPath: fileURLToPath(new URL('../', import.meta.url)),
  modulesRoot: fileURLToPath(new URL('../', import.meta.url)),
  bindings: { COACH_TOKEN: token, APP_ORIGIN: origin },
  d1Databases: { DB: 'fictional-test-db' }, resourcePersistencePath: join(scratch, 'state'),
  assets: {
    directory: fileURLToPath(new URL('../../mobile-prototype/public/', import.meta.url)),
    binding: 'ASSETS', run_worker_first: true,
    routerConfig: { has_user_worker: true }
  }
});
const call = (path, { body, headers = {}, ...rest } = {}) => mf.dispatchFetch(origin + path, {
  headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
  ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), ...rest
});
const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Atlantic/Canary' }).format(new Date());
const meal = (requestId = 'meal-1') => ({ requestId, date: day(), time: '12:30', description: 'Comida ficticia' });
before(async () => {
  const base = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Temp', 'opencode') : tmpdir();
  scratch = await mkdtemp(join(base, 'coach-hosted-tests-'));
  mf = new Miniflare(options());
  db = await mf.getD1Database('DB');
  const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
  await db.batch(schema.split(';').filter(sql => sql.trim()).map(sql => db.prepare(sql)));
  await db.prepare(await readFile(new URL('../approved-plan.sql', import.meta.url), 'utf8')).run();
});
beforeEach(async () => {
  await db.batch([db.prepare('DELETE FROM records'), db.prepare('DELETE FROM context'), db.prepare('DELETE FROM approved_plan_copy')]);
});
after(async () => {
  try { await mf?.dispose(); } finally { if (scratch) await rm(scratch, { recursive: true, force: true }); }
});

test('S1/S3: public shell is unchanged, Spanish and has no authenticated records', async () => {
  const response = await call('/', { headers: { Authorization: '' } });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), await readFile(new URL('../../mobile-prototype/public/index.html', import.meta.url), 'utf8'));
  assert.equal((await db.prepare('SELECT count(*) AS n FROM context').first()).n, 0);
  const sw = await call('/sw.js');
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get('cache-control'), /no-store/);
});
test('S2/S4: credentials and origin guard all reads and writes without database mutations', async () => {
  for (const path of ['/api/day', '/api/changes', '/api/meals', '/api/readiness']) {
    for (const Authorization of ['', 'Bearer wrong']) {
      const response = await call(path, { headers: { Authorization }, ...(path.endsWith('meals') ? { body: meal() } : {}) });
      assert.equal(response.status, 401);
      assert.match(response.headers.get('cache-control'), /no-store/);
    }
    assert.equal((await call(path, { headers: { Origin: 'https://other.example' } })).status, 403);
  }
  assert.equal((await mf.dispatchFetch('https://other.example/api/day', { headers: { Authorization: `Bearer ${token}` } })).status, 403);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM context').first()).n, 0);
});
test('S3: day context preserves provenance, missing values and approved fictional content', async () => {
  const response = await call('/api/day');
  assert.equal(response.status, 200);
  const context = await response.json();
  assert.equal(context.synthetic, true);
  assert.equal(context.date, day());
  assert.equal(context.timezone, 'Atlantic/Canary');
  assert.equal(context.source, 'synthetic-fixture');
  assert.equal(context.sessions.length, 2);
  assert.ok(context.sessions.every(session => session.status === 'approved'));
  assert.deepEqual(context.missing, ['meal', 'readiness']);
  const missing = await (await call('/api/day?date=2000-01-01')).json();
  assert.equal(missing.revision, null);
  assert.deepEqual(missing.sessions, []);
  assert.ok(missing.missing.includes('approved-plan'));
  assert.equal((await call('/api/day?date=2026-02-30')).status, 400);
});
test('plan S3: separate plan read is guarded, uncached and absent without seeding or a write API', async () => {
  assert.equal((await call('/api/approved-plan', { headers: { Authorization: '' } })).status, 401);
  assert.equal((await call('/api/approved-plan', { headers: { Origin: 'https://other.example' } })).status, 403);
  const response = await call('/api/approved-plan');
  assert.equal(response.status, 503);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await response.json(), { error: 'No hay una copia del plan disponible.' });
  assert.equal((await call('/api/approved-plan', { body: {} })).status, 404);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM context').first()).n, 0);
});
test('plan S1-S3: authenticated copy stays separate from fictional records and survives restart', async () => {
  const body = {
    version: 1, status: 'partially_approved', week_start: '2026-12-21', timezone: 'Atlantic/Canary',
    approved_at: '2026-12-21', approval_scope: 'Fictional test approval.',
    sessions: [], history: [{ private: 'do not expose' }]
  };
  await call('/api/meals', { body: meal('plan-separation') });
  const before = await (await call('/api/day')).json();
  const copied = '2026-12-26T00:00:00Z';
  await db.prepare('INSERT INTO approved_plan_copy (id, body, copied_at) VALUES (1, ?, ?)').bind(JSON.stringify(body), copied).run();
  await mf.dispose(); mf = new Miniflare(options()); db = await mf.getD1Database('DB');
  const response = await call('/api/approved-plan');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const copy = await response.json();
  assert.equal(copy.synthetic, false);
  assert.equal(copy.source, 'local-approved-plan-copy');
  assert.equal(copy.copiedAt, copied);
  assert.equal('history' in copy.plan, false);
  const after = await (await call('/api/day')).json();
  assert.deepEqual({ ...after, fetchedAt: null }, { ...before, fetchedAt: null });
  const page = await call('/plan', { headers: { Authorization: '' } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /registros ficticios/);
  assert.equal(html.includes(body.approval_scope), false);
  const script = await call('/plan-view.mjs', { headers: { Authorization: '' } });
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
  assert.equal((await call('/api/approved-plan', { body: {} })).status, 404);
  assert.equal((await db.prepare('SELECT body FROM approved_plan_copy').first()).body, JSON.stringify(body));
});
test('S3: concurrent retries persist exactly once; conflicting content or kind is rejected', async () => {
  const responses = await Promise.all(Array.from({ length: 10 }, () => call('/api/meals', { body: meal() })));
  assert.equal(responses.filter(response => response.status === 201).length, 1);
  assert.equal(responses.filter(response => response.status === 200).length, 9);
  const bodies = await Promise.all(responses.map(response => response.json()));
  assert.equal(new Set(bodies.map(body => body.record.id)).size, 1);
  assert.equal((await call('/api/meals', { body: { ...meal(), description: 'Otra' } })).status, 409);
  assert.equal((await call('/api/readiness', { body: { requestId: 'meal-1', date: day(), fatigue: 2 } })).status, 409);
  const records = (await (await call('/api/day')).json()).records;
  assert.equal(records.length, 1);
  assert.equal(records[0].payload.description, 'Comida ficticia');
  assert.equal(records[0].origin, 'mobile');
});
test('real-record prerequisite: actual hosted acknowledgements clear pending state and replay preserves one record per form', async () => {
  const values = new Map();
  const queue = createQueue({
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  });
  for (const [path, payload] of [
    ['/api/meals', meal()],
    ['/api/readiness', { date: day(), sleepHours: 0 }]
  ]) {
    queue.enqueue(path, payload);
    const pending = queue.pending()[0];
    let saved;
    await queue.flush(async item => {
      const response = await call(item.path, { body: item.body });
      assert.equal(response.status, 201);
      const body = await response.json();
      saved = body.record;
      return recordAcknowledgement(body);
    });
    assert.deepEqual(queue.pending(), []);
    const replay = await call(pending.path, { body: pending.body });
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { replayed: true, record: saved });
  }
  assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 2);
});
test('real-record prerequisite: lost hosted responses retry through the adapted queue without duplicate writes', async () => {
  const values = new Map();
  const queue = createQueue({
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  });
  for (const [path, payload] of [
    ['/api/meals', meal()],
    ['/api/readiness', { date: day(), sleepHours: 0 }]
  ]) {
    queue.enqueue(path, payload);
    const before = [...values];
    let saved;
    await assert.rejects(queue.flush(async item => {
      const response = await call(item.path, { body: item.body });
      assert.equal(response.status, 201);
      saved = (await response.json()).record;
      throw new TypeError('Simulated lost acknowledgement');
    }), /Simulated lost acknowledgement/);
    assert.deepEqual([...values], before);
    await queue.flush(async item => {
      const response = await call(item.path, { body: item.body });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.deepEqual(body, { replayed: true, record: saved });
      return recordAcknowledgement(body);
    });
    assert.deepEqual(queue.pending(), []);
  }
  assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 2);
});
test('S3: optional readiness fields stay absent and invalid submissions never persist', async () => {
  const saved = await call('/api/readiness', { body: { requestId: 'rest', date: day(), fatigue: 2 } });
  assert.equal(saved.status, 201);
  assert.deepEqual((await saved.json()).record.payload, { date: day(), fatigue: 2 });
  for (const body of [
    { requestId: 'bad1', date: day() },
    { requestId: 'bad2', date: day(), sleepHours: 25 },
    { requestId: 'bad3', date: day(), fatigue: 0 },
    { requestId: 'bad4', date: day(), note: 'x', extra: true }
  ]) assert.equal((await call('/api/readiness', { body })).status, 400);
  assert.equal((await call('/api/meals', { body: { ...meal(), time: '25:01' } })).status, 400);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 1);
});
test('S2/S3: body limits, no plan-write API and uncached authenticated pagination', async () => {
  assert.equal((await call('/api/meals', { body: { ...meal(), description: 'x'.repeat(17000) } })).status, 413);
  assert.equal((await call('/api/meals', { method: 'POST', body: '{', headers: { 'Content-Type': 'application/json' } })).status, 400);
  assert.equal((await call('/api/day', { body: {} })).status, 404);
  await call('/api/meals', { body: meal() });
  const response = await call('/api/changes?cursor=0');
  assert.match(response.headers.get('cache-control'), /no-store/);
  const changes = await response.json();
  assert.equal(changes.records.length, 1);
  assert.equal(changes.hasMore, false);
  assert.deepEqual((await (await call(`/api/changes?cursor=${changes.nextCursor}`)).json()).records, []);
  assert.equal((await call('/api/changes?cursor=-1')).status, 400);
});
test('S3: local D1 acknowledgement and retry identity survive a runtime restart', async () => {
  const first = await (await call('/api/meals', { body: meal('durable') })).json();
  const plan = JSON.parse((await db.prepare('SELECT body FROM context WHERE id=1').first()).body);
  await mf.dispose();
  mf = new Miniflare(options());
  db = await mf.getD1Database('DB');
  const replay = await call('/api/meals', { body: meal('durable') });
  assert.equal(replay.status, 200);
  assert.deepEqual((await replay.json()).record, first.record);
  assert.deepEqual(JSON.parse((await db.prepare('SELECT body FROM context WHERE id=1').first()).body), plan);
});

test('independent: rejected requests preserve persisted state', async () => {
  // Compare persisted rows, not query timing/row-read metadata.
  const snapshot = async () => JSON.stringify((await Promise.all([
    db.prepare('SELECT * FROM context ORDER BY id').all(),
    db.prepare('SELECT * FROM records ORDER BY seq').all(),
    db.prepare('SELECT * FROM sqlite_sequence ORDER BY name').all()
  ])).map(result => result.results));
  const body = meal('independent-invariant');
  assert.equal((await call('/api/meals', { body })).status, 201);
  const before = await snapshot();
  const cases = [
    [{ body, headers: { Authorization: '' } }, 401, 'Acceso no autorizado.'],
    [{ body, headers: { Origin: 'https://other.example' } }, 403, 'Origen no permitido.'],
    [{ body: { ...body, time: '24:00' } }, 400, 'Hora no válida.'],
    [{ body: { ...body, description: 'Different fictional meal' } }, 409, 'La clave ya corresponde a otro contenido.']
  ];
  for (const [options, status, error] of cases) {
    const response = await call('/api/meals', options);
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error });
    assert.equal(await snapshot(), before, error);
  }
});
test('independent: failed batch rolls back before acknowledgement', async () => {
  await db.prepare(`
    CREATE TRIGGER independent_fail BEFORE INSERT ON records
    BEGIN SELECT RAISE(ABORT, 'fictional storage failure'); END
  `).run();
  const sequence = (await db.prepare('SELECT * FROM sqlite_sequence ORDER BY name').all()).results;
  const body = meal('independent-recovery');
  try {
    const response = await call('/api/meals', { body });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 'Servicio no disponible; conserva el envío pendiente.' });
    assert.equal((await db.prepare('SELECT count(*) AS n FROM context').first()).n, 0);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM records').first()).n, 0);
    assert.deepEqual((await db.prepare('SELECT * FROM sqlite_sequence ORDER BY name').all()).results, sequence);
  } finally { await db.prepare('DROP TRIGGER independent_fail').run(); }
  const recovered = await call('/api/meals', { body });
  assert.equal(recovered.status, 201);
  assert.equal((await recovered.json()).replayed, false);
});
test('independent: cross-kind identity survives reports and restart', async () => {
  for (const path of ['/worker.mjs', '/schema.sql', '/package.json']) {
    const response = await call(path, { headers: { Authorization: '' } });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Ruta no disponible.' });
  }
  const requestId = 'independent-cross-kind';
  const attempts = [
    ['/api/meals', meal(requestId)],
    ['/api/readiness', { requestId, date: day(), sleepHours: 0, fatigue: 1 }]
  ];
  const responses = await Promise.all(attempts.map(([path, body]) => call(path, { body })));
  assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
  const winner = responses.findIndex(response => response.status === 201);
  const record = (await responses[winner].json()).record;
  assert.deepEqual(await responses[1 - winner].json(), { error: 'La clave ya corresponde a otro contenido.' });
  await mf.dispose();
  mf = new Miniflare(options());
  db = await mf.getD1Database('DB');
  const [path, body] = attempts[winner];
  const retry = await call(path, { body });
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { replayed: true, record });
  const context = await (await call(`/api/day?date=${body.date}`)).json();
  assert.deepEqual(context.records, [record]);
  assert.deepEqual(context.missing, [record.kind === 'meal' ? 'readiness' : 'meal']);
  const changes = await (await call('/api/changes?cursor=0')).json();
  assert.deepEqual(changes, { records: [record], nextCursor: record.cursor, hasMore: false });
});
