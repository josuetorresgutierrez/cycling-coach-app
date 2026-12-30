import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readServiceRecords } from '../read-service-records.mjs';
import { LOCAL_ORIGIN, MAX_BODY_BYTES, readLocalRecords } from '../read-local-records.mjs';

const origin = 'https://records.example', date = '2026-12-26';
const token = 'fictional-service-reader-key-1234567890';
const snapshot = () => ({
  synthetic: false, source: 'athlete-records', timezone: 'Atlantic/Canary', date,
  fetchedAt: '2026-12-26T12:00:00.000Z', records: [], missing: ['meal', 'readiness']
});
test('service reader: explicit HTTPS destination and injected GET transport only', async () => {
  let calls = 0;
  const result = await readServiceRecords({ origin, date, token, fetchImpl: async (url, options) => {
    calls++;
    assert.equal(url.href, `${origin}/api/real/day?date=${date}`);
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(snapshot());
  } });
  assert.equal(calls, 1);
  assert.deepEqual(result, { readOnly: true, imported: false, preparationOnly: true, source: origin, snapshot: snapshot() });
});
test('service reader: noncanonical or missing origins and invalid inputs never send credentials', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; };
  for (const bad of [undefined, '', LOCAL_ORIGIN, 'http://records.example', `${origin}/`,
    `${origin}/path`, `${origin}?x=1`, `${origin}#x`, 'https://user:pass@records.example',
    'https://RECORDS.example', ' https://records.example', 'https://records.example:443']) {
    await assert.rejects(readServiceRecords({ origin: bad, date, token, fetchImpl }));
  }
  for (const input of [{ date: '2026-02-30', token }, { date, token: '' }]) {
    await assert.rejects(readServiceRecords({ origin, ...input, fetchImpl }));
  }
  await assert.rejects(readServiceRecords({ origin, date, token }), /transport/);
  assert.equal(calls, 0);
});
test('service reader: unsafe responses and transport failures are withheld privately', async () => {
  const foreign = Response.json(snapshot());
  Object.defineProperty(foreign, 'url', { value: 'https://other.example/api/real/day' });
  const escaped = { ...snapshot(), fetchedAt: token };
  for (const response of [
    foreign, new Response('', { status: 302 }), new Response('', { status: 401 }),
    new Response('{}', { headers: { 'Content-Type': 'text/plain' } }),
    new Response('{', { headers: { 'Content-Type': 'application/json' } }),
    new Response(new Uint8Array([0xff]), { headers: { 'Content-Type': 'application/json' } }),
    new Response('x'.repeat(MAX_BODY_BYTES + 1), { headers: { 'Content-Type': 'application/json' } }),
    Response.json({ ...snapshot(), synthetic: true }),
    Response.json({ ...snapshot(), source: 'synthetic-fixture' }),
    Response.json({ ...snapshot(), missing: [] }),
    new Response(JSON.stringify(escaped).replace(token, '\\u0066' + token.slice(1)),
      { headers: { 'Content-Type': 'application/json' } })
  ]) {
    await assert.rejects(readServiceRecords({ origin, date, token, fetchImpl: async () => response }),
      error => !error.message.includes(token) && !error.message.includes(origin));
  }
  await assert.rejects(readServiceRecords({ origin, date, token, fetchImpl: async () => { throw new Error(token); } }),
    { message: 'Service reader unavailable; no data was written.' });
});
test('service reader: adding origin to local options cannot redirect the local reader', async () => {
  const result = await readLocalRecords({ origin, date, token, fetchImpl: async url => {
    assert.equal(url.origin, LOCAL_ORIGIN);
    return Response.json(snapshot());
  } });
  assert.equal(result.source, LOCAL_ORIGIN);
});
test('service reader: input failures have exact private errors', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; };
  for (const [input, message] of [
    [{ origin: `${origin}/`, date, token, fetchImpl },
      'An explicit canonical HTTPS service origin is required.'],
    [{ origin, date, token },
      'An explicit preparation transport is required.'],
    [{ origin, date: '2026-02-30', token, fetchImpl },
      'Use a valid YYYY-MM-DD date.'],
    [{ origin, date, token: '', fetchImpl },
      'A valid dedicated service credential is required.']
  ]) {
    await assert.rejects(readServiceRecords(input), { message });
  }
  assert.equal(calls, 0);
});
