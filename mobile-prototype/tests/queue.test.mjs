import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueue, recordAcknowledgement } from '../public/queue.mjs';

function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
const payload = { date: '2026-12-25', time: '12:30', description: 'Comida ficticia' };

test('real-record prerequisite: UI adaptation accepts local and hosted acknowledgements, never malformed confirmations', async () => {
  for (const response of [{ id: 'local-record' }, { replayed: false, record: { id: 'hosted-record' } }]) {
    const queue = createQueue(storage());
    queue.enqueue('/api/meals', payload);
    await queue.flush(async () => recordAcknowledgement(response));
    assert.deepEqual(queue.pending(), []);
  }
  for (const response of [null, {}, { record: {} }, { record: { id: '' } }, { record: { id: 1 } },
    { id: 'not-an-envelope-confirmation', record: null }, { error: 'Rejected' }]) {
    const queue = createQueue(storage());
    queue.enqueue('/api/meals', payload);
    await assert.rejects(queue.flush(async () => recordAcknowledgement(response)), /confirmación/);
    assert.equal(queue.pending().length, 1);
  }
});
test('real-record prerequisite: rejected envelopes preserve exact queued bytes', async () => {
  for (const path of ['/api/meals', '/api/readiness']) {
    for (const record of [null, false, 0, '', {}, { id: '' }, { id: 0 }]) {
      const values = new Map();
      const queue = createQueue({
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value)
      });
      queue.enqueue(path, path === '/api/meals' ? payload : { date: payload.date, sleepHours: 0 });
      const before = [...values];
      await assert.rejects(queue.flush(async () => recordAcknowledgement({
        id: 'must-not-be-used', record
      })), { message: 'Sin confirmación del servidor.' });
      assert.deepEqual([...values], before);
      await queue.flush(async () => recordAcknowledgement({ replayed: true, record: { id: 'saved' } }));
      assert.deepEqual(queue.pending(), []);
    }
  }
});
test('real client: queues isolate pending records and accept only fixed namespace paths', async () => {
  const local = storage();
  const fictional = createQueue(local);
  const real = createQueue(local, 'real');
  fictional.enqueue('/api/meals', payload);
  real.enqueue('/api/real/meals', payload);
  const before = fictional.pending();
  assert.throws(() => fictional.enqueue('/api/real/readiness', {}), /Operación/);
  assert.throws(() => real.enqueue('/api/readiness', {}), /Operación/);
  assert.throws(() => createQueue(local, 'arbitrary'), /Contexto/);
  await real.flush(async item => {
    assert.equal(item.path, '/api/real/meals');
    return { id: 'fictional-real-namespace-ack' };
  });
  assert.deepEqual(real.pending(), []);
  assert.deepEqual(fictional.pending(), before);
  assert.deepEqual(createQueue(local).pending(), before);
});
test('real client: foreign pending paths fail closed without changing either queue', () => {
  const values = new Map([
    ['coach-real-local-pending-v1', JSON.stringify([{ path: '/api/meals', body: { requestId: 'foreign' } }])]
  ]);
  const local = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const before = [...values];
  assert.throws(() => createQueue(local, 'real'), /Cola local/);
  assert.deepEqual([...values], before);
  assert.deepEqual(createQueue(local).pending(), []);
});

test('S4: lost acknowledgement retains the same request ID through reload and retry', async () => {
  const local = storage();
  const first = createQueue(local);
  first.enqueue('/api/meals', payload);
  const id = first.pending()[0].body.requestId;
  let serverWrites = 0;
  const ids = new Set();
  const lostAck = async item => {
    if (!ids.has(item.body.requestId)) { ids.add(item.body.requestId); serverWrites++; }
    throw new Error('Connection interrupted after save');
  };
  await assert.rejects(first.flush(lostAck));
  assert.equal(first.pending().length, 1);
  const reloaded = createQueue(local);
  assert.equal(reloaded.pending()[0].body.requestId, id);
  assert.throws(() => reloaded.enqueue('/api/meals', payload), /pendiente/i);
  await reloaded.flush(async item => {
    if (!ids.has(item.body.requestId)) { ids.add(item.body.requestId); serverWrites++; }
    return { id: 'acknowledged-record' };
  });
  assert.equal(serverWrites, 1);
  assert.equal(reloaded.pending().length, 0);
  assert.equal(createQueue(local).pending().length, 0);
});

test('S4: concurrent flush triggers never submit one queued record twice', async () => {
  const queue = createQueue(storage());
  queue.enqueue('/api/meals', payload);
  let sends = 0;
  const send = async () => { sends++; return { id: 'acknowledged-record' }; };
  await Promise.all([queue.flush(send), queue.flush(send)]);
  assert.equal(sends, 1);
});

test('S4: storage failure or malformed acknowledgement cannot claim a save', async () => {
  const broken = { getItem: () => null, setItem() { throw new Error('Storage unavailable'); } };
  const queue = createQueue(broken);
  assert.throws(() => queue.enqueue('/api/meals', payload), /Storage unavailable/);
  assert.equal(queue.pending().length, 0);
  const healthy = createQueue(storage());
  healthy.enqueue('/api/meals', payload);
  await assert.rejects(healthy.flush(async () => ({})), /confirmación/i);
  assert.equal(healthy.pending().length, 1);
});

test('S4: reconnect cannot erase an unsent record on old acknowledgement', async () => {
  const local = storage();
  const first = createQueue(local);
  first.enqueue('/api/meals', {
    date: '2026-12-25', time: '10:00', description: 'Ficticio'
  });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const oldFlush = first.flush(async () => {
    await gate;
    return { id: 'confirmed-meal' };
  });
  const reconnected = createQueue(local);
  reconnected.enqueue('/api/readiness', { date: '2026-12-25', sleepHours: 0 });
  const readiness = reconnected.pending().find(item => item.path === '/api/readiness');
  await assert.rejects(reconnected.flush(async () => {
    throw new TypeError('Network interrupted');
  }));
  release();
  await oldFlush;
  const restored = createQueue(local).pending();
  assert.deepEqual(restored.find(item => item.body.requestId === readiness.body.requestId), readiness);
});
