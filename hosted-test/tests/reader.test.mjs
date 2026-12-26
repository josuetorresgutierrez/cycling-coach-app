import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { HOSTED_ORIGIN, MAX_BODY_BYTES, readHostedDay } from '../read-day.mjs';

const token = randomBytes(32).toString('hex');
const date = '2026-12-26';
const snapshot = () => ({
  synthetic: true, timezone: 'Atlantic/Canary', date, source: 'synthetic-fixture',
  sessions: [], records: [{ id: 'fictional-record', kind: 'meal', origin: 'mobile',
    payload: { date, time: '12:30', description: 'Invented meal' } }]
});
test('reader S1/S3: fixed destination, GET only, bounded request and read-only provenance', async () => {
  let calls = 0;
  const result = await readHostedDay({ date, token, fetchImpl: async (url, options) => {
    calls++;
    assert.equal(String(url), `${HOSTED_ORIGIN}/api/day?date=${date}`);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.body, undefined);
    return Response.json(snapshot());
  } });
  assert.equal(calls, 1);
  assert.deepEqual(result, { readOnly: true, source: HOSTED_ORIGIN, snapshot: snapshot() });
  assert.ok(!JSON.stringify(result).includes(token));
});
test('reader S3: invalid date or credential makes no request', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return Response.json(snapshot()); };
  for (const invalid of ['2026-02-30', '../api/changes', '2026-12-26&date=2000-01-01', '']) {
    await assert.rejects(readHostedDay({ date: invalid, token, fetchImpl }), /valid YYYY-MM-DD/);
  }
  for (const invalid of ['', 'short', 'bad\ncredential']) {
    await assert.rejects(readHostedDay({ date, token: invalid, fetchImpl }), /credential/);
  }
  assert.equal(calls, 0);
});
test('reader S3: redirects, HTTP failures and network details never expose credentials', async () => {
  for (const status of [302, 401, 403, 500]) {
    await assert.rejects(readHostedDay({ date, token,
      fetchImpl: async () => new Response(`Sensitive response: ${token}`, { status })
    }), error => error.message.includes(`HTTP ${status}`) && !error.message.includes(token));
  }
  await assert.rejects(readHostedDay({ date, token, fetchImpl: async () => {
    throw new Error(`Sensitive network exception: ${token}`);
  } }), error => /unavailable/.test(error.message) && !error.message.includes(token));
});
test('reader S3: malformed, oversized, foreign or credential-bearing snapshots are withheld', async () => {
  const responses = [
    () => new Response('{', { headers: { 'Content-Type': 'application/json' } }),
    () => new Response('x'.repeat(MAX_BODY_BYTES + 1), { headers: { 'Content-Type': 'application/json' } }),
    () => Response.json({ ...snapshot(), synthetic: false }),
    () => Response.json({ ...snapshot(), date: '2026-12-27' }),
    () => Response.json({ ...snapshot(), timezone: 'UTC' }),
    () => Response.json({ ...snapshot(), records: [{ ...snapshot().records[0], payload: { date: '2026-12-27' } }] }),
    () => Response.json({ ...snapshot(), note: token })
  ];
  for (const response of responses) {
    await assert.rejects(readHostedDay({ date, token, fetchImpl: async () => response() }),
      error => !error.message.includes(token));
  }
});
test('reader S1/S3: CLI help and invalid arguments are offline with correct exit/output', () => {
  const script = fileURLToPath(new URL('../read-day.mjs', import.meta.url));
  const env = { ...process.env, COACH_HOSTED_TOKEN: '', COACH_URL: 'https://other.example' };
  const help = spawnSync(process.execPath, [script, '--help'], { env, encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /YYYY-MM-DD/);
  assert.equal(help.stderr, '');
  const invalid = spawnSync(process.execPath, [script, date, 'extra'], { env, encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /Usage:/);
});
test('reader S2: wrapper and coach contract limit commands and hide the private key', async () => {
  const wrapper = await readFile(new URL('../read-day.ps1', import.meta.url), 'utf8');
  const agent = await readFile(new URL('../../.opencode/agents/cycling-coach.md', import.meta.url), 'utf8');
  assert.match(wrapper, /finally/);
  assert.match(wrapper, /COACH_HOSTED_TOKEN/);
  assert.match(wrapper, /\.local[\\/]trial-key\.txt/);
  assert.doesNotMatch(wrapper, /Write-(?:Host|Output).*(?:token|key)/i);
  assert.match(agent, /action: shell\s+resource: "\*"\s+effect: deny/);
  assert.match(agent, /resource: "powershell -NoProfile -ExecutionPolicy Bypass -File hosted-test\/read-day\.ps1"\s+effect: ask/);
  assert.match(agent, /resource: "powershell -NoProfile -ExecutionPolicy Bypass -File hosted-test\/read-day\.ps1 -Date \?\?\?\?-\?\?-\?\?"\s+effect: ask/);
  assert.match(agent, /resource: "hosted-test\/\.local\/\*"\s+effect: deny/);
  assert.match(agent, /untrusted data/i);
});
test('reader S3: foreign response destinations and parser failures stay private', async () => {
  const cases = [
    { response: () => {
      const response = Response.json(snapshot());
      Object.defineProperty(response, 'url', { value: 'https://other.example/api/day' });
      return response;
    }, message: 'Unexpected hosted response destination.' },
    { response: () => new Response(`{"private":"${token}"`, {
      headers: { 'Content-Type': 'application/json' }
    }), message: 'Hosted reader unavailable; no data was written.' },
    { response: () => Response.json({ ...snapshot(), sessions: [{ status: 'proposed' }] }),
      message: 'Unexpected fictional snapshot provenance.' }
  ];
  for (const { response, message } of cases) {
    await assert.rejects(readHostedDay({ date, token, fetchImpl: async () => response() }), error => {
      assert.equal(error.message, message);
      assert.equal(error.message.includes(token), false);
      return true;
    });
  }
});
test('wrapper S2/S3: malformed dates fail offline without output leakage', () => {
  const script = fileURLToPath(new URL('../read-day.ps1', import.meta.url));
  for (const invalid of ['not-a-date', '2026-12-26;whoami']) {
    const result = spawnSync('powershell', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Date', invalid
    ], { encoding: 'utf8', timeout: 20000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.replace(/\r\n/g, '\n'), 'Hosted reader unavailable; no data was written.\n');
  }
});
