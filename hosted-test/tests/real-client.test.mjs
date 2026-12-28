import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRealHtml, realClient } from '../real-page.mjs';
import { setupRealClient as setup } from './real-client-harness.mjs';

test('real client: public shell is explicitly local, contains no plan and avoids fictional cached scripts', () => {
  const template = readFileSync(new URL('../../mobile-prototype/public/index.html', import.meta.url), 'utf8');
  const html = createRealHtml(template);
  assert.match(html, /Solo datos ficticios/);
  assert.match(html, /preparación local/);
  assert.match(html, /src="\/real-app.mjs"/);
  assert.equal(html.includes('id="sessions"'), false);
  assert.equal(html.includes('id="guidance"'), false);
  assert.match(realClient, /from '\/real-queue.mjs'/);
  assert.throws(() => createRealHtml('<html>Unexpected template</html>'));
});
const envelope = records => ({
  synthetic: false, source: 'athlete-records', timezone: 'Atlantic/Canary',
  date: '2026-12-26', fetchedAt: '2026-12-26T12:00:00Z', records, missing: []
});
test('real client: fictional inputs use only isolated endpoints, preserve zero and never store a key', async () => {
  const records = [], requests = [];
  let badSource = false, badDate = false;
  const app = setup(async (path, options) => {
    requests.push(path);
    assert.match(options.headers.Authorization, /^Bearer fictional-local-test-key/);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    let data = { ...envelope(badDate ? [] : records),
      ...(badDate ? { date: '2026-12-25' } : {}), ...(badSource ? { synthetic: true } : {}) };
    if (options.method === 'POST') {
      const { requestId, ...payload } = JSON.parse(options.body);
      assert.equal(typeof requestId, 'string');
      const record = { id: 'test-' + records.length, origin: 'athlete-input', kind: path.endsWith('/meals') ? 'meal' : 'readiness', payload };
      records.push(record); data = { replayed: false, record };
    }
    return { ok: true, json: async () => data };
  });
  app.get('token').value = 'fictional-local-test-key-1234567890';
  await app.submit('login');
  app.get('meal').fields = { time: '12:00', description: '<img src=x onerror=alert(1)>', quantity: '' };
  await app.submit('meal');
  app.get('readiness').fields = { sleepHours: '0', fatigue: '', note: '' };
  await app.submit('readiness');
  assert.equal(records.length, 2);
  assert.deepEqual(records[1].payload, { date: '2026-12-26', sleepHours: 0 });
  assert.ok(requests.every(path => path.startsWith('/api/real/')));
  assert.match(app.get('records').children[0].textContent, /<img src=x onerror=alert\(1\)>/);
  assert.equal(app.get('token').value, '');
  assert.equal(JSON.stringify([...app.values]).includes('fictional-local-test-key'), false);
  assert.deepEqual([...app.values.keys()], ['coach-real-local-pending-v1']);
  badDate = true;
  await app.get('refresh').events.click();
  assert.equal(app.get('records').children.length, 0);
  assert.equal(app.get('freshness').textContent, '');
  badDate = false;
  app.get('logout').events.click();
  assert.equal(app.get('workspace').hidden, true);
  assert.equal(app.get('records').children.length, 0);
  badSource = true;
  app.get('token').value = 'fictional-local-test-key-1234567890';
  await app.submit('login');
  assert.equal(app.get('workspace').hidden, true);
});
test('real client: logout prevents a delayed login from displaying or retaining records', async () => {
  let release;
  const app = setup(() => new Promise(resolve => { release = resolve; }));
  app.get('token').value = 'fictional-local-test-key-1234567890';
  const request = app.submit('login');
  app.get('logout').events.click();
  release({ ok: true, json: async () => envelope([]) });
  await request;
  assert.equal(app.get('workspace').hidden, true);
  assert.equal(app.get('token').value, '');
  assert.equal(app.get('records').children.length, 0);
});
test('independent T3: invalid real acknowledgements retain exact queue bytes', async () => {
  for (const form of ['meal', 'readiness']) {
    for (const defect of ['id', 'origin', 'date', 'kind']) {
      let before;
      const app = setup(async (path, options) => {
        if (options.method === 'GET') return { ok: true, json: async () => envelope([]) };
        before = [...app.values];
        const { requestId, ...payload } = JSON.parse(options.body);
        const record = { id: 'saved', origin: 'athlete-input', kind: form, payload };
        if (defect === 'id') record.id = '';
        if (defect === 'origin') record.origin = 'mobile';
        if (defect === 'date') record.payload.date = '2026-12-25';
        if (defect === 'kind') record.kind = form === 'meal' ? 'readiness' : 'meal';
        return { ok: true, json: async () => ({ id: 'must-not-fallback', record }) };
      });
      app.get('token').value = 'fictional-local-test-key-1234567890';
      await app.submit('login');
      app.get(form).fields = form === 'meal'
        ? { time: '12:00', description: 'Fictional meal' } : { sleepHours: '0' };
      await app.submit(form);
      assert.deepEqual([...app.values], before);
      assert.match(app.get('status').textContent, /No hay confirmación/);
    }
  }
});
test('independent T3: refresh ordering and logout discard stale responses', async () => {
  const waiting = [];
  let login = true;
  const app = setup(() => {
    if (login) {
      login = false;
      return Promise.resolve({ ok: true, json: async () => envelope([]) });
    }
    return new Promise(resolve => waiting.push(resolve));
  });
  const reply = fetchedAt => ({ ok: true, json: async () => ({ ...envelope([]), fetchedAt }) });
  app.get('token').value = 'fictional-local-test-key-1234567890';
  await app.submit('login');
  const first = app.get('refresh').events.click();
  const second = app.get('refresh').events.click();
  waiting[1](reply('newer'));
  await second;
  waiting[0](reply('older'));
  await first;
  assert.match(app.get('freshness').textContent, /newer/);
  const last = app.get('refresh').events.click();
  app.get('logout').events.click();
  waiting[2](reply('after-logout'));
  await last;
  assert.equal(app.get('workspace').hidden, true);
  assert.equal(app.get('freshness').textContent, '');
  assert.equal(app.get('records').children.length, 0);
});
test('real client: pagehide retires unsent batch entries after a late acknowledgement', async () => {
  const key = 'coach-real-local-pending-v1';
  const date = '2026-12-26';
  const entries = [
    {
      path: '/api/real/meals',
      body: {
        requestId: 'fictional-pagehide-meal',
        date, time: '12:00', description: 'Fictional meal'
      }
    },
    {
      path: '/api/real/readiness',
      body: {
        requestId: 'fictional-pagehide-rest',
        date, sleepHours: 0
      }
    }
  ];
  let release;
  const posts = [];
  const app = setup(async (path, options) => {
    if (options.method === 'GET') {
      return { ok: true, json: async () => envelope([]) };
    }
    posts.push(path);
    await new Promise(resolve => { release = resolve; });
    const { requestId, ...payload } = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        replayed: false,
        record: {
          id: 'fictional-confirmed-meal',
          origin: 'athlete-input', kind: 'meal', payload
        }
      })
    };
  });
  app.values.set(key, JSON.stringify(entries));
  app.get('token').value = 'fictional-local-test-key-1234567890';
  await app.submit('login');
  assert.deepEqual(posts, []);
  const flushing = app.get('retry').events.click();
  assert.equal(typeof release, 'function');
  app.events.pagehide();
  release();
  await flushing;
  assert.deepEqual(posts, ['/api/real/meals']);
  assert.deepEqual(JSON.parse(app.values.get(key)), [entries[1]]);
  assert.equal(app.get('workspace').hidden, true);
  assert.equal(app.get('token').value, '');
  assert.equal(app.get('records').children.length, 0);
  assert.equal(app.get('freshness').textContent, '');
});
test('real client: wrong-origin acknowledgement retains exact pending bytes for retry', async () => {
  const key = 'coach-real-local-pending-v1';
  const sent = [];
  let before;
  const app = setup(async (path, options) => {
    if (options.method === 'GET') {
      return { ok: true, json: async () => envelope([]) };
    }
    assert.equal(path, '/api/real/meals');
    sent.push(options.body);
    if (sent.length === 1) before = app.values.get(key);
    const { requestId, ...payload } = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        replayed: sent.length > 1,
        record: {
          id: 'fictional-confirmation',
          origin: sent.length === 1 ? 'mobile' : 'athlete-input',
          kind: 'meal', payload
        }
      })
    };
  });
  app.get('token').value = 'fictional-local-test-key-1234567890';
  await app.submit('login');
  app.get('meal').fields = {
    time: '12:00', description: 'Fictional acknowledgement probe'
  };
  await app.submit('meal');
  assert.equal(typeof before, 'string');
  assert.equal(app.values.get(key), before);
  assert.equal(JSON.parse(before).length, 1);
  await app.get('retry').events.click();
  assert.equal(sent.length, 2);
  assert.equal(sent[1], sent[0]);
  assert.deepEqual(JSON.parse(app.values.get(key)), []);
});
