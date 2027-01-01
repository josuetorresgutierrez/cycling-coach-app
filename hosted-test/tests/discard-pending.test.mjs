import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQueue } from '../../mobile-prototype/public/queue.mjs';
import { realClient } from '../real-page.mjs';
import { productionClient } from '../production-page.mjs';
import { setupRealClient } from './real-client-harness.mjs';

const day = '2026-12-26';
const key = 'coach-real-local-pending-v1';
const snapshot = () => ({
  synthetic: false, source: 'athlete-records', timezone: 'Atlantic/Canary',
  date: day, fetchedAt: '2026-12-26T12:00:00Z', records: [], missing: ['meal', 'readiness']
});
const response = data => ({ ok: true, json: async () => data });
const storage = () => {
  const values = new Map();
  return {
    values, getItem: name => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, value)
  };
};
const discardButton = client => client.get('pending').children.at(-1)?.children[0];
const login = async client => {
  client.get('token').value = 'fictional-discard-test-key';
  await client.submit('login');
};

test('discard: explicit local removal leaves the simulator and unrelated storage untouched', () => {
  const memory = storage(), queue = createQueue(memory, 'real');
  const simulator = createQueue(memory);
  simulator.enqueue('/api/meals', { date: day, time: '12:00', description: 'Fictional simulator' });
  queue.enqueue('/api/real/meals', { date: day, time: '12:00', description: 'Fictional pending meal' });
  queue.enqueue('/api/real/readiness', { date: day, sleepHours: 0 });
  memory.setItem('unrelated', 'preserve');
  const originalSimulator = memory.getItem('coach-synthetic-pending-v1');
  queue.discard();
  assert.deepEqual(queue.pending(), []);
  assert.equal(memory.getItem(key), '[]');
  assert.equal(memory.getItem('coach-synthetic-pending-v1'), originalSimulator);
  assert.equal(memory.getItem('unrelated'), 'preserve');
});

test('discard: an active flush cannot be discarded and existing acknowledgement behavior remains intact', async () => {
  const memory = storage(), queue = createQueue(memory, 'real');
  queue.enqueue('/api/real/meals', { date: day, description: 'Fictional pending meal' });
  const original = memory.getItem(key);
  let release;
  const running = queue.flush(() => new Promise(resolve => { release = resolve; }));
  assert.throws(() => queue.discard(), /curso/);
  assert.equal(memory.getItem(key), original);
  release({ id: 'fictional-acknowledgement' });
  await running;
  assert.deepEqual(queue.pending(), []);
});

for (const [name, clientSource] of [['local', realClient], ['production', productionClient]]) {
  test(`discard ${name}: confirmation is required, server-warning is explicit and discard sends no request`, async () => {
    const calls = [], prompts = [];
    let accept = false;
    const client = setupRealClient(async (path, options) => {
      calls.push({ path, options });
      if (options.method === 'POST') throw new Error('Fictional lost connection');
      return response(snapshot());
    }, clientSource, text => { prompts.push(text); return accept; });
    await login(client);
    client.get('meal').fields = { time: '12:00', description: 'Fictional pending meal' };
    await client.submit('meal');
    const before = client.values.get(key), count = calls.length;
    const confirmedView = client.get('records').children;
    assert.equal(JSON.parse(before).length, 1);
    const button = discardButton(client);
    assert.equal(button.type, 'button');
    assert.match(button.textContent, /Descartar pendientes/);
    assert.equal(button.disabled, false);
    await button.events.click();
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /no borra.*servidor/);
    assert.equal(client.values.get(key), before);
    assert.equal(calls.length, count);
    accept = true;
    await button.events.click();
    assert.equal(client.values.get(key), '[]');
    assert.equal(client.get('pending').children.length, 0);
    assert.equal(client.get('retry').disabled, true);
    assert.equal(client.get('records').children, confirmedView);
    assert.equal(calls.length, count);
    assert.match(client.get('status').textContent, /no se han borrado/);
  });

  test(`discard ${name}: sending disables discard; logout preserves retry identity without automatic resend`, async () => {
    const posts = [];
    let release, fail = true;
    const client = setupRealClient(async (path, options) => {
      if (options.method === 'GET') return response(snapshot());
      const body = JSON.parse(options.body);
      posts.push(body);
      if (fail) return new Promise((resolve, reject) => { release = () => reject(new Error('Fictional lost acknowledgement')); });
      return response({ record: { id: 'fictional-saved-record', kind: 'meal', origin: 'athlete-input', payload: body } });
    }, clientSource, () => { throw new Error('Confirmation must not open while sending'); });
    await login(client);
    client.get('meal').fields = { time: '12:00', description: 'Fictional retained meal' };
    const sending = client.submit('meal');
    const before = client.values.get(key);
    assert.equal(discardButton(client).disabled, true);
    await discardButton(client).events.click();
    assert.equal(client.values.get(key), before);
    assert.equal(posts.length, 1);
    release();
    await sending;
    assert.equal(discardButton(client).disabled, false);
    await client.get('logout').events.click();
    assert.equal(client.values.get(key), before);
    assert.equal(client.get('pending').children.length, 0);
    await login(client);
    assert.equal(posts.length, 1);
    assert.equal(client.values.get(key), before);
    fail = false;
    await client.get('retry').events.click();
    assert.equal(posts.length, 2);
    assert.equal(posts[1].requestId, posts[0].requestId);
    assert.equal(posts[1].description, posts[0].description);
    assert.equal(client.values.get(key), '[]');
  });

  test(`discard ${name}: retired send guards the replacement session`, async () => {
    let release, prompts = 0;
    const calls = [];
    const client = setupRealClient(async (path, options) => {
      calls.push({ path, options });
      if (options.method === 'GET') return response(snapshot());
      const body = JSON.parse(options.body);
      await new Promise(resolve => { release = resolve; });
      return response({
        record: { id: 'fictional-late-confirmation', kind: 'meal', origin: 'athlete-input', payload: body }
      });
    }, clientSource, () => { prompts++; return true; });
    const entries = [
      { path: '/api/real/meals', body: { requestId: 'fictional-old-meal', date: day } },
      { path: '/api/real/readiness', body: { requestId: 'fictional-old-rest', date: day, sleepHours: 0 } }
    ];
    client.values.set(key, JSON.stringify(entries));
    client.values.set('coach-synthetic-pending-v1', '[]');
    client.values.set('unrelated', 'preserve');
    await login(client);
    const running = client.get('retry').events.click();
    await client.get('logout').events.click();
    await login(client);
    const before = client.values.get(key);
    assert.equal(discardButton(client).disabled, true);
    await discardButton(client).events.click();
    assert.equal(prompts, 0);
    assert.equal(client.values.get(key), before);
    release();
    await running;
    assert.equal(calls.filter(call => call.options.method === 'POST').length, 1);
    assert.deepEqual(JSON.parse(client.values.get(key)), [entries[1]]);
    assert.equal(discardButton(client).disabled, false);
    const count = calls.length, confirmedView = client.get('records').children;
    await discardButton(client).events.click();
    assert.equal(prompts, 1);
    assert.equal(client.values.get(key), '[]');
    assert.equal(calls.length, count);
    assert.equal(client.get('records').children, confirmedView);
    assert.equal(client.values.get('coach-synthetic-pending-v1'), '[]');
    assert.equal(client.values.get('unrelated'), 'preserve');
  });
}
