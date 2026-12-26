import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createCoach } from '../server.mjs';

const token = randomBytes(32).toString('hex');
const now = () => new Date('2026-12-25T10:00:00Z');
const meal = { requestId: 'meal-1', date: '2026-12-25', time: '12:30', description: 'Comida ficticia', quantity: '200 g' };

async function open(t, database = ':memory:') {
  const coach = createCoach({ token, database, now });
  await new Promise(resolve => coach.server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${coach.server.address().port}`;
  t.after(async () => {
    await new Promise(resolve => coach.server.close(resolve));
    coach.close();
  });
  const request = async (path, body, extra = {}) => {
    const response = await fetch(url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...extra },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, data: await response.json() };
  };
  return { coach, url, request };
}

test('S2/S6: daily context has approved sessions, provenance and explicit missing records', async t => {
  const { request } = await open(t);
  const { status, data } = await request('/api/day');
  assert.equal(status, 200);
  assert.equal(data.date, '2026-12-25');
  assert.equal(data.timezone, 'Atlantic/Canary');
  assert.equal(data.synthetic, true);
  assert.equal(data.sessions.length, 2);
  assert.ok(data.sessions.every(s => s.status === 'approved' && s.durationMinutes > 0 && s.intensity));
  assert.equal(data.revision, 1);
  assert.equal(data.source, 'synthetic-fixture');
  assert.equal(data.fetchedAt, now().toISOString());
  assert.ok(data.guidance.nutrition && data.guidance.recovery);
  assert.deepEqual(data.missing, ['meal', 'readiness']);
  const absent = await request('/api/day?date=2026-12-26');
  assert.deepEqual(absent.data.sessions, []);
  assert.equal(absent.data.guidance, null);
  assert.ok(absent.data.missing.includes('approved-plan'));
});

test('S5: missing/wrong credentials and cross-origin requests cannot read or write', async t => {
  const { request } = await open(t);
  for (const Authorization of ['', 'Bearer wrong']) {
    assert.equal((await request('/api/day', undefined, { Authorization })).status, 401);
    assert.equal((await request('/api/meals', meal, { Authorization })).status, 401);
    assert.equal((await request('/api/readiness', { date: meal.date, requestId: 'r' }, { Authorization })).status, 401);
  }
  assert.equal((await request('/api/day', undefined, { Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await request('/api/day')).data.records.length, 0);
});

test('S3/S4/S6: concurrent retries save one meal; conflicting reuse cannot change it or plan', async t => {
  const { request } = await open(t);
  const original = (await request('/api/day')).data;
  const results = await Promise.all([request('/api/meals', meal), request('/api/meals', meal)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 201]);
  assert.equal(results[0].data.id, results[1].data.id);
  const conflict = await request('/api/meals', { ...meal, description: 'Otra comida' });
  assert.equal(conflict.status, 409);
  const context = (await request('/api/day')).data;
  assert.equal(context.records.length, 1);
  assert.equal(context.records[0].payload.description, meal.description);
  assert.equal(context.records[0].origin, 'mobile');
  assert.deepEqual(context.sessions, original.sessions);
  assert.deepEqual(context.guidance, original.guidance);
  assert.equal(context.revision, original.revision);
});

test('S3: readiness allows omitted fields, retains explicit units and rejects invalid input', async t => {
  const { request } = await open(t);
  const payload = { requestId: 'readiness-1', date: meal.date, sleepHours: 6, fatigue: 4, note: 'Ficticio' };
  assert.equal((await request('/api/readiness', payload)).status, 201);
  assert.equal((await request('/api/readiness', payload)).status, 200);
  assert.equal((await request('/api/readiness', { requestId: 'readiness-2', date: meal.date, note: 'Solo nota' })).status, 201);
  for (const body of [
    { ...payload, requestId: 'bad1', sleepHours: -1 },
    { ...payload, requestId: 'bad2', fatigue: 6 },
    { ...payload, requestId: 'bad3', date: '2026-02-30' },
    { requestId: 'bad4', date: meal.date },
    { ...payload, requestId: 'bad5', athleteId: 'another-person' }
  ]) assert.equal((await request('/api/readiness', body)).status, 400);
  assert.equal((await request('/api/day')).data.records.length, 2);
});

test('S3: meal quantity is optional; invalid dates, times and unknown fields do not persist', async t => {
  const { request } = await open(t);
  const { quantity, ...withoutQuantity } = meal;
  assert.equal((await request('/api/meals', withoutQuantity)).status, 201);
  for (const body of [
    { ...meal, requestId: 'bad1', time: '25:01' },
    { ...meal, requestId: 'bad2', description: ' ' },
    { ...meal, requestId: 'bad3', date: '2026-02-30' },
    { ...meal, requestId: 'bad4', quantity: 200 },
    { ...meal, requestId: 'bad5', approved: true }
  ]) assert.equal((await request('/api/meals', body)).status, 400);
  assert.equal((await request('/api/day')).data.records.length, 1);
});

test('S4/S5/S7: retrieval CLI reads the shared store without duplicating records', async t => {
  const { request, url } = await open(t);
  await request('/api/meals', meal);
  const read = () => promisify(execFile)(process.execPath, ['read-day.mjs', meal.date], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, COACH_TOKEN: token, COACH_URL: url }
  });
  const first = await read();
  const second = await read();
  assert.equal(first.stderr, '');
  assert.equal(JSON.parse(first.stdout).records.length, 1);
  assert.deepEqual(JSON.parse(first.stdout), JSON.parse(second.stdout));
  assert.ok(!first.stdout.includes(token));
  await assert.rejects(promisify(execFile)(process.execPath, ['read-day.mjs', meal.date], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, COACH_TOKEN: '', COACH_URL: url }
  }), error => error.code === 1 && !error.stdout);
});

test('S2: default day uses Canary timezone across summer midnight', async t => {
  const coach = createCoach({ token, now: () => new Date('2026-07-01T23:30:00Z') });
  await new Promise(resolve => coach.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => coach.server.close(resolve)); coach.close(); });
  const response = await fetch(`http://127.0.0.1:${coach.server.address().port}/api/day`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await response.json()).date, '2026-07-02');
});

test('S4: acknowledged records and retry identity survive a service restart', async t => {
  assert.ok(process.env.COACH_TEST_DIR, 'Run with an external COACH_TEST_DIR');
  const database = join(process.env.COACH_TEST_DIR, 'restart.sqlite');
  const first = createCoach({ token, database, now });
  let closed = false;
  t.after(async () => {
    if (!closed) {
      await new Promise(resolve => first.server.close(resolve));
      first.close();
    }
  });
  await new Promise(resolve => first.server.listen(0, '127.0.0.1', resolve));
  const response = await fetch(`http://127.0.0.1:${first.server.address().port}/api/meals`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(meal)
  });
  assert.equal(response.status, 201);
  const record = await response.json();
  await new Promise(resolve => first.server.close(resolve));
  first.close();
  closed = true;
  const second = await open(t, database);
  const retry = await second.request('/api/meals', meal);
  assert.equal(retry.status, 200);
  assert.equal(retry.data.id, record.id);
  assert.equal((await second.request('/api/day')).data.records.length, 1);
});

test('S5/S6: incremental reads are protected and no API can approve a plan', async t => {
  const { request } = await open(t);
  assert.equal((await request('/api/changes', undefined, { Authorization: '' })).status, 401);
  assert.equal((await request('/api/approve', { revision: 2 })).status, 404);
  await request('/api/meals', meal);
  const changes = await request('/api/changes?cursor=0');
  assert.equal(changes.status, 200);
  assert.equal(changes.data.records.length, 1);
  const cursor = changes.data.nextCursor;
  assert.equal(cursor, changes.data.records[0].cursor);
  const next = await request(`/api/changes?cursor=${cursor}`);
  assert.deepEqual(next.data.records, []);
  assert.equal(next.data.nextCursor, cursor);
  assert.equal((await request('/api/changes?cursor=-1')).status, 400);
  assert.equal((await request('/api/readiness', { requestId: meal.requestId, date: meal.date, sleepHours: 6 })).status, 409);
  assert.equal((await request('/api/day')).data.revision, 1);
});

test('S8: public mobile shell is Spanish and contains no athlete context', async t => {
  const { url } = await open(t);
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const html = await response.text();
  assert.match(html, /lang="es"/);
  assert.match(html, /id="workspace" hidden/);
  assert.match(html, /Solo datos ficticios/);
  assert.doesNotMatch(html, new RegExp(token));
  assert.doesNotMatch(html, /demo-1/);
  assert.equal((await fetch(`${url}/icon.svg`)).status, 200);
});
