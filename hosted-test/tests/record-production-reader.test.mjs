import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const origin = 'https://cycling-coach-records.josueypatri.workers.dev';
const date = '2026-12-30', token = 'fictional-record-production-key-1234567890';
const snapshot = () => ({
  synthetic: false, source: 'athlete-records', timezone: 'Atlantic/Canary', date,
  fetchedAt: '2026-12-30T12:00:00.000Z', records: [], missing: ['meal', 'readiness']
});
const load = () => import('../read-record-day.mjs');
const environment = () => Object.fromEntries(
  ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'LOCALAPPDATA']
    .filter(name => process.env[name]).map(name => [name, process.env[name]])
);

test('record production reader: one fixed GET preserves validated read-only output', async () => {
  const { readRecordDay } = await load();
  let calls = 0;
  const result = await readRecordDay({ date, token, fetchImpl: async (url, options) => {
    calls++;
    assert.equal(url.href, `${origin}/api/real/day?date=${date}`);
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(snapshot());
  } });
  assert.equal(calls, 1);
  assert.deepEqual(result, { readOnly: true, imported: false, preparationOnly: true,
    source: origin, snapshot: snapshot() });
});

test('record production reader: missing dates and invalid credentials never contact transport', async () => {
  const { readRecordDay } = await load();
  let calls = 0;
  for (const input of [{ token }, { date: '2026-02-30', token }, { date, token: '' }]) {
    await assert.rejects(readRecordDay({ ...input, fetchImpl: async () => { calls++; } }));
  }
  assert.equal(calls, 0);
});

test('record production CLI: offline help, exact dated arguments and private errors', async () => {
  const { runRecordCli } = await load();
  let calls = 0;
  const run = async (args, response = snapshot()) => {
    let stdout = '', stderr = '';
    const code = await runRecordCli(args, { token,
      fetchImpl: async () => { calls++; return Response.json(response); },
      writeOut: text => { stdout += text; }, writeError: text => { stderr += text; } });
    return { code, stdout, stderr };
  };
  assert.match((await run(['--help'])).stdout, /GET only/);
  for (const args of [[], ['2026-02-30'], [date, 'extra'], ['--origin=https://other.example']]) {
    const result = await run(args);
    assert.equal(result.code, 1); assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'Record production reader unavailable; no data was written.\n');
  }
  assert.equal(calls, 0);
  const success = await run([date]);
  assert.equal(success.code, 0); assert.equal(success.stderr, '');
  assert.deepEqual(JSON.parse(success.stdout).snapshot, snapshot());
  for (const response of [{ ...snapshot(), date: '2026-12-29' },
    { ...snapshot(), secret: token }]) {
    const failure = await run([date], response);
    assert.equal(failure.code, 1); assert.equal(failure.stdout, '');
    assert.equal(failure.stderr.includes(token), false);
  }
});

test('record production permissions: dated ask command, secret denial and existing reader rules preserved', () => {
  const agent = readFileSync(new URL('../../.opencode/agents/cycling-coach.md', import.meta.url), 'utf8');
  assert.match(agent, /action: shell\s+resource: "\*"\s+effect: deny/);
  assert.match(agent, /resource: "hosted-test\/\.local\/\*"\s+effect: deny/);
  const rules = agent.match(/resource: "powershell[^"\n]*read-record-day\.ps1[^"\n]*"\s+effect: ask/g) ?? [];
  assert.equal(rules.length, 1);
  assert.match(rules[0], /-Date \?\?\?\?-\?\?-\?\?/);
  for (const [file, count] of [['hosted-test/read-day.ps1', 2],
    ['hosted-test/read-local-records.ps1', 2], ['mobile-prototype/read-protected-day.ps1', 1],
    ['hosted-test/read-record-test-day.ps1', 1]]) {
    assert.equal(agent.split('\n').filter(line => line.includes('resource: "powershell') && line.includes(file)).length, count);
  }
  assert.match(agent, /Before each production read/);
});

test('independent probes: fixed reader boundaries and escaped secret rejection', async () => {
  const { runRecordCli } = await load();
  let calls = 0;
  const run = async (args, transport) => {
    let stdout = '', stderr = '';
    const code = await runRecordCli(args, { token,
      fetchImpl: async (url, options) => {
        calls++;
        assert.equal(url.href, `${origin}/api/real/day?date=${date}`);
        assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
        assert.equal(options.cache, 'no-store');
        return transport();
      },
      writeOut: text => { stdout += text; }, writeError: text => { stderr += text; } });
    return { code, stdout, stderr };
  };
  const failure = { code: 1, stdout: '', stderr: 'Record production reader unavailable; no data was written.\n' };
  for (const args of [[], [''], ['2026-02-29'], ['2026-13-01'],
    [date, '--origin=https://other.example'], [date, 'extra']]) {
    assert.deepEqual(await run(args, () => { throw new Error('Must not execute'); }), failure);
  }
  assert.equal(calls, 0);
  const escaped = [...token].map(char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
  const raw = JSON.stringify({ ...snapshot(), source: token }).replace(token, escaped);
  assert.equal(raw.includes(token), false);
  assert.deepEqual(await run([date], () => new Response(raw, {
    headers: { 'Content-Type': 'application/json' }
  })), failure);
  assert.deepEqual(await run([date], () => {
    const response = Response.json(snapshot());
    Object.defineProperty(response, 'url', { value: 'https://other.example/api/real/day' });
    return response;
  }), failure);
  assert.deepEqual(await run([date], () => new Response(null, { status: 302 })), failure);
});

test('record production wrapper: protected fictional fixture, UTF-8, isolation and failure withholding', async t => {
  if (process.platform !== 'win32') { t.skip('Windows DPAPI fixture required.'); return; }
  const base = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Temp', 'opencode') : tmpdir();
  const scratch = await mkdtemp(join(base, 'coach-record-production-reader-'));
  try {
    await mkdir(join(scratch, '.local'));
    await copyFile(new URL('../read-record-day.ps1', import.meta.url), join(scratch, 'read-record-day.ps1'));
    await writeFile(join(scratch, 'prepare.ps1'), `
$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'None'
Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1" -ErrorAction Stop
Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Management/Microsoft.PowerShell.Management.psd1" -ErrorAction Stop
$secret = ConvertTo-SecureString '${token}' -AsPlainText -Force
[IO.File]::WriteAllText((Join-Path $PSScriptRoot '.local/record-production-key.dpapi'), (ConvertFrom-SecureString $secret))
$secret.Dispose()
`);
    const ps = (file, args = [], env = environment()) => spawnSync('powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(scratch, file), ...args],
      { encoding: 'utf8', timeout: 25000, env });
    const prepared = ps('prepare.ps1');
    assert.ifError(prepared.error); assert.equal(prepared.status, 0, prepared.stderr);
    const before = await readFile(join(scratch, '.local/record-production-key.dpapi'));
    const payload = snapshot();
    payload.records = [{ id: 'fictional', cursor: 1, kind: 'meal', origin: 'athlete-input',
      createdAt: payload.fetchedAt, payload: { date, time: '12:00', description: 'Proteínas' } }];
    payload.missing = ['readiness'];
    const envelope = { readOnly: true, imported: false, preparationOnly: true, source: origin, snapshot: payload };
    const child = join(scratch, 'read-record-day.mjs');
    await writeFile(child, `
if (process.env.COACH_PRODUCTION_RECORDS_TOKEN !== ${JSON.stringify(token)} ||
    process.env.LEAK_CHECK || process.env.NODE_OPTIONS || process.argv[2] !== ${JSON.stringify(date)}) process.exit(1);
console.log(JSON.stringify(${JSON.stringify(envelope)}));
`);
    const result = ps('read-record-day.ps1', ['-Date', date],
      { ...environment(), LEAK_CHECK: 'fictional', NODE_OPTIONS: '--no-warnings' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr); assert.equal(result.stderr, '');
    assert.deepEqual(JSON.parse(result.stdout), envelope);
    for (const args of [['-Date', '2026-02-30'], ['-Date', date, 'extra']]) {
      const failed = ps('read-record-day.ps1', args);
      assert.equal(failed.status, 1); assert.equal(failed.stdout, '');
    }
    for (const output of [
      { ...envelope, imported: true }, { ...envelope, preparationOnly: false },
      { ...envelope, source: 'https://other.example' },
      { ...envelope, snapshot: { ...payload, date: '2026-12-29' } },
      { ...envelope, note: token }
    ]) {
      await writeFile(child, `console.log(JSON.stringify(${JSON.stringify(output)}));`);
      const failed = ps('read-record-day.ps1', ['-Date', date]);
      assert.equal(failed.status, 1); assert.equal(failed.stdout, '');
      assert.equal(failed.stderr.replace(/\r\n/g, '\n'), 'Record production reader unavailable; no data was written.\n');
    }
    const escapedToken = [...token].map(char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
    const escapedJson = JSON.stringify({ ...envelope, note: token }).replace(token, escapedToken);
    for (const source of [
      `console.log(${JSON.stringify(escapedJson)});`,
      `console.log(JSON.stringify(${JSON.stringify(envelope)})); console.error('Fictional failure');`,
      `console.log(JSON.stringify(${JSON.stringify(envelope)})); process.exitCode = 1;`
    ]) {
      await writeFile(child, source);
      const failed = ps('read-record-day.ps1', ['-Date', date]);
      assert.equal(failed.status, 1); assert.equal(failed.stdout, '');
      assert.equal(failed.stderr.replace(/\r\n/g, '\n'), 'Record production reader unavailable; no data was written.\n');
    }
    assert.deepEqual(await readFile(join(scratch, '.local/record-production-key.dpapi')), before);
  } finally { await rm(scratch, { recursive: true, force: true }); }
});
