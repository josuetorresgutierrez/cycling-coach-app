import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LOCAL_ORIGIN, MAX_BODY_BYTES, readLocalRecords } from '../read-local-records.mjs';

const date = '2026-12-26', token = 'fictional-local-reader-key-1234567890';
const snapshot = () => ({
  synthetic: false, source: 'athlete-records', timezone: 'Atlantic/Canary', date,
  fetchedAt: '2026-12-26T12:00:00.000Z', missing: ['readiness'],
  records: [{
    id: 'fictional-entry', cursor: 1, kind: 'meal', origin: 'athlete-input',
    createdAt: '2026-12-26T12:00:00.000Z',
    payload: { date, time: '12:00', description: 'Fictional local reader example' }
  }]
});
test('local reader S1/S3: fixed loopback GET returns a read-only preparation envelope', async () => {
  let calls = 0;
  const result = await readLocalRecords({ date, token, fetchImpl: async (url, options) => {
    calls++;
    assert.equal(url.origin, LOCAL_ORIGIN);
    assert.equal(url.pathname, '/api/real/day');
    assert.equal(url.searchParams.get('date'), date);
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(snapshot());
  } });
  assert.equal(calls, 1);
  assert.equal(result.readOnly, true); assert.equal(result.imported, false);
  assert.equal(result.preparationOnly, true);
  assert.equal(result.source, LOCAL_ORIGIN);
  assert.deepEqual(result.snapshot, snapshot());
});
test('local reader S3: invalid dates or credentials never reach transport', async () => {
  let calls = 0;
  for (const input of [{ date: '2026-02-30', token }, { date, token: '' }, { date: 'not-a-date', token }]) {
    await assert.rejects(readLocalRecords({ ...input, fetchImpl: async () => { calls++; } }));
  }
  assert.equal(calls, 0);
});
test('local reader S3: foreign, extra, inconsistent or credential-bearing data is withheld', async () => {
  const invalid = [
    { ...snapshot(), synthetic: true }, { ...snapshot(), source: 'synthetic-fixture' },
    { ...snapshot(), date: '2026-12-25' }, { ...snapshot(), profile: {} },
    { ...snapshot(), missing: [] },
    { ...snapshot(), records: [snapshot().records[0], snapshot().records[0]] },
    { ...snapshot(), records: [{ ...snapshot().records[0], origin: 'mobile' }] },
    { ...snapshot(), records: [{ ...snapshot().records[0], payload: { ...snapshot().records[0].payload, note: 'Unexpected field' } }] },
    { ...snapshot(), records: [{ ...snapshot().records[0], payload: { ...snapshot().records[0].payload, description: token } }] }
  ];
  for (const data of invalid) {
    await assert.rejects(readLocalRecords({ date, token, fetchImpl: async () => Response.json(data) }),
      error => !error.message.includes(token));
  }
});
test('local reader S3: redirects, HTTP failures, malformed and oversized responses fail privately', async () => {
  const foreign = Response.json(snapshot());
  Object.defineProperty(foreign, 'url', { value: 'https://other.example/api/real/day' });
  for (const response of [
    foreign, new Response('', { status: 301 }), new Response('', { status: 500 }),
    new Response('not json'), new Response('{', { headers: { 'Content-Type': 'application/json' } }),
    new Response('x'.repeat(MAX_BODY_BYTES + 1), { headers: { 'Content-Type': 'application/json' } })
  ]) {
    await assert.rejects(readLocalRecords({ date, token, fetchImpl: async () => response }),
      error => !error.message.includes(token));
  }
  await assert.rejects(readLocalRecords({ date, token, fetchImpl: async () => { throw new Error(token); } }),
    error => !error.message.includes(token));
});
test('local reader S3: help and invalid CLI arguments are offline with bounded output', () => {
  const script = fileURLToPath(new URL('../read-local-records.mjs', import.meta.url));
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(help.status, 0); assert.match(help.stdout, /GET only/);
  for (const args of [['--origin=https://other.example'], ['2026-02-30'], ['2026-12-26', 'extra']]) {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 1); assert.equal(result.stdout, '');
    assert.equal(result.stderr.includes(token), false);
  }
});
const cleanEnvironment = () => Object.fromEntries(
  ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'LOCALAPPDATA']
    .filter(name => process.env[name]).map(name => [name, process.env[name]])
);
test('local reader S3: wrapper and permission rules stay narrow, malformed dates never load a key', t => {
  const script = fileURLToPath(new URL('../read-local-records.ps1', import.meta.url));
  const wrapper = readFileSync(script, 'utf8');
  const agent = readFileSync(new URL('../../.opencode/agents/cycling-coach.md', import.meta.url), 'utf8');
  assert.match(wrapper, /EnvironmentVariables\.Clear\(\)/);
  assert.match(wrapper, /local-records-key\.txt/);
  assert.equal(wrapper.includes('trial-key.txt'), false);
  assert.match(agent, /action: shell\s+resource: "\*"\s+effect: deny/);
  assert.match(agent, /resource: "hosted-test\/\.local\/\*"\s+effect: deny/);
  assert.equal((agent.match(/resource: "powershell[^"\n]*read-local-records\.ps1[^"\n]*"\s+effect: ask/g) ?? []).length, 2);
  if (process.platform !== 'win32') { t.diagnostic('PowerShell execution unavailable; structural checks only.'); return; }
  const result = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Date', '2026-12-26;whoami'],
    { encoding: 'utf8', timeout: 20000, env: cleanEnvironment() });
  assert.ifError(result.error);
  assert.equal(result.status, 1); assert.equal(result.stdout, '');
  assert.equal(result.stderr.replace(/\r\n/g, '\n'), 'Local reader unavailable; no data was written.\n');
});
test('local reader S3: isolated wrapper fixture passes only its fake key through a minimal child environment', async t => {
  if (process.platform !== 'win32') { t.skip('PowerShell process fixture requires Windows.'); return; }
  const base = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Temp', 'opencode') : tmpdir();
  const scratch = await mkdtemp(join(base, 'coach-local-reader-wrapper-'));
  try {
    await mkdir(join(scratch, '.local'));
    await copyFile(new URL('../read-local-records.ps1', import.meta.url), join(scratch, 'read-local-records.ps1'));
    // Instrument only the disposable copy; retain launch selection and the minimal environment.
    const wrapperPath = join(scratch, 'read-local-records.ps1');
    const tracePath = join(scratch, 'wrapper-diagnostic.log');
    const stages = ['wrapper-entered', 'before-node-resolution', 'node-resolved',
      'before-arguments', 'arguments-ready', 'before-key-read', 'key-read',
      'before-node-start', 'node-started', 'node-exited', 'wrapper-caught'];
    const trace = value => `[System.IO.File]::AppendAllText([System.IO.Path]::Combine($PSScriptRoot, 'wrapper-diagnostic.log'), (${value} + [Environment]::NewLine))`;
    const startup = `
    try {
      ${trace("'node-match-count|' + @($node).Count")}
      ${trace("'executable-exists|' + [System.IO.File]::Exists($info.FileName)")}
      ${trace("'executable-rooted|' + [System.IO.Path]::IsPathRooted($info.FileName)")}
      ${trace("'working-directory-exists|' + [System.IO.Directory]::Exists($info.WorkingDirectory)")}
    } catch {}`;
    const errorCapture = `
    $diagnosticError = $_
    try {
      ${trace("'location|' + $diagnosticError.InvocationInfo.ScriptLineNumber + '|' + $diagnosticError.InvocationInfo.OffsetInLine")}
      $diagnosticException = $diagnosticError.Exception
      $diagnosticDepth = 0
      while ($null -ne $diagnosticException) {
        $diagnosticType = [regex]::Replace($diagnosticException.GetType().FullName, '[^A-Za-z0-9_.+<>:]', '_')
        $diagnosticNative = 'none'
        if ($diagnosticException -is [System.ComponentModel.Win32Exception]) {
          $diagnosticNative = [string]$diagnosticException.NativeErrorCode
        }
        ${trace("'exception|' + $diagnosticDepth + '|' + $diagnosticType + '|' + $diagnosticException.HResult + '|' + $diagnosticNative")}
        $diagnosticIndex = 0
        foreach ($diagnosticFrame in [System.Diagnostics.StackTrace]::new($diagnosticException, $false).GetFrames()) {
          $diagnosticMethod = $diagnosticFrame.GetMethod()
          $diagnosticSymbol = 'unknown'
          if ($null -ne $diagnosticMethod) {
            $diagnosticSymbol = [regex]::Replace(($diagnosticMethod.DeclaringType.FullName + '::' + $diagnosticMethod.Name), '[^A-Za-z0-9_.+<>:]', '_')
          }
          ${trace("'frame|' + $diagnosticDepth + '|' + $diagnosticIndex + '|' + $diagnosticSymbol")}
          $diagnosticIndex++
        }
        $diagnosticException = $diagnosticException.InnerException
        $diagnosticDepth++
      }
    } catch {
      try { ${trace("'capture-unavailable'")} } catch {}
    }`;
    let wrapper = await readFile(wrapperPath, 'utf8');
    for (const [anchor, name] of [
      ['    if ($Date -and', 'wrapper-entered'],
      ['    $node = Get-Command', 'before-node-resolution'],
      ['    $info = [System.Diagnostics.ProcessStartInfo]', 'node-resolved'],
      ['    $info.Arguments =', 'before-arguments'],
      ['    $info.WorkingDirectory =', 'arguments-ready'],
      ["    $info.EnvironmentVariables['COACH_LOCAL_RECORDS_TOKEN'] =", 'before-key-read'],
      ['    $process = [System.Diagnostics.Process]', 'key-read'],
      ['    $started = $process.Start()', 'before-node-start'],
      ['    $stdout = $process.StandardOutput.ReadToEndAsync()', 'node-started'],
      ['    $result = $process.ExitCode', 'node-exited'],
      ["    [Console]::Error.WriteLine('Local reader unavailable;", 'wrapper-caught']
    ]) {
      assert.ok(wrapper.includes(anchor), `Missing hosted wrapper anchor: ${name}`);
      assert.equal(wrapper.indexOf(anchor), wrapper.lastIndexOf(anchor),
        `Ambiguous hosted wrapper anchor: ${name}`);
      const extra = name === 'before-node-start' ? startup : name === 'wrapper-caught' ? errorCapture : '';
      wrapper = wrapper.replace(anchor, `    ${trace(`'stage|${name}'`)}${extra}\n${anchor}`);
    }
    await writeFile(wrapperPath, wrapper);
    const readDiagnostics = async () => {
      const text = await readFile(tracePath, 'utf8').catch(() => '');
      assert.equal(text.includes(token), false, 'Hosted diagnostics must not contain the fictional key');
      const lines = text.split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        assert.match(line, /^(?:stage\|[a-z-]+|node-match-count\|[0-9]+|(?:executable-exists|executable-rooted|working-directory-exists)\|(?:True|False)|location\|[0-9]+\|[0-9]+|exception\|[0-9]+\|[A-Za-z0-9_.+<>:]+\|-?[0-9]+\|(?:none|-?[0-9]+)|frame\|[0-9]+\|[0-9]+\|[A-Za-z0-9_.+<>:]+|capture-unavailable)$/);
        if (line.startsWith('stage|')) assert.ok(stages.includes(line.slice(6)));
      }
      return lines;
    };
    await writeFile(join(scratch, '.local/local-records-key.txt'), token);
    await writeFile(join(scratch, 'read-local-records.mjs'), `
      console.log(JSON.stringify({
        tokenPresent: process.env.COACH_LOCAL_RECORDS_TOKEN === ${JSON.stringify(token)},
        leaked: process.env.LEAK_CHECK !== undefined || process.env.COACH_HOSTED_TOKEN !== undefined,
        args: process.argv.slice(2)
      }));
    `);
    const firstBin = join(scratch, 'first-bin'), secondBin = join(scratch, 'second-bin');
    await mkdir(firstBin); await mkdir(secondBin);
    await copyFile(process.execPath, join(firstBin, 'node.exe'));
    await writeFile(join(secondBin, 'node.exe'), 'Unused fictional executable; the first Node must be selected.');
    const duplicateEnvironment = { ...cleanEnvironment(),
      PATH: `${firstBin};${secondBin};${process.env.PATH ?? ''}`,
      LEAK_CHECK: 'fictional-parent-marker', COACH_HOSTED_TOKEN: 'fictional-do-not-inherit' };
    const result = spawnSync('powershell', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(scratch, 'read-local-records.ps1'), '-Date', date
    ], { encoding: 'utf8', timeout: 20000,
      env: duplicateEnvironment });
    const diagnostics = await readDiagnostics();
    for (const line of diagnostics) t.diagnostic(`Fictional hosted wrapper: ${line}`);
    assert.ifError(result.error);
    assert.equal(result.status, 0); assert.equal(result.stderr, '');
    assert.deepEqual(JSON.parse(result.stdout), { tokenPresent: true, leaked: false, args: [date] });
    assert.equal(result.stdout.includes(token), false);
    assert.deepEqual(diagnostics.filter(line => line.startsWith('stage|')),
      stages.slice(0, -1).map(name => `stage|${name}`));
    assert.deepEqual(diagnostics.filter(line => !line.startsWith('stage|')).map(line => line.split('|')[0]),
      ['node-match-count', 'executable-exists', 'executable-rooted', 'working-directory-exists']);
    assert.ok(Number(diagnostics.find(line => line.startsWith('node-match-count|')).split('|')[1]) >= 2);
    // Also execute the production bytes without any diagnostic instrumentation.
    await copyFile(new URL('../read-local-records.ps1', import.meta.url), wrapperPath);
    const unchanged = spawnSync('powershell', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', wrapperPath, '-Date', date
    ], { encoding: 'utf8', timeout: 20000, env: duplicateEnvironment });
    assert.ifError(unchanged.error);
    assert.equal(unchanged.status, 0); assert.equal(unchanged.stderr, '');
    assert.equal(unchanged.stdout, result.stdout);
    // Trigger a fresh failure through fixture state, never by rewriting launch behavior.
    await writeFile(tracePath, '');
    await writeFile(wrapperPath, wrapper);
    await rm(join(scratch, '.local/local-records-key.txt'));
    const rejected = spawnSync('powershell', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', wrapperPath, '-Date', date
    ], { encoding: 'utf8', timeout: 20000, env: cleanEnvironment() });
    assert.ifError(rejected.error);
    assert.equal(rejected.status, 1); assert.equal(rejected.stdout, '');
    assert.equal(rejected.stderr.replace(/\r\n/g, '\n'), 'Local reader unavailable; no data was written.\n');
    const failure = await readDiagnostics();
    assert.ok(failure.includes('stage|wrapper-caught'));
    assert.ok(failure.some(line => /^exception\|[0-9]+\|System\.IO\.FileNotFoundException\|/.test(line)));
    assert.ok(failure.some(line => line.startsWith('location|')));
    assert.ok(failure.some(line => line.startsWith('frame|')));
  } finally { await rm(scratch, { recursive: true, force: true }); }
});
test('local reader S3/S4: empty days preserve missing values and cursor order is strict', async () => {
  const empty = { ...snapshot(), records: [], missing: ['meal', 'readiness'] };
  const result = await readLocalRecords({ date, token, fetchImpl: async () => Response.json(empty) });
  assert.deepEqual(result.snapshot, empty);
  for (const cursor of [0, -1, 1.5]) {
    const data = snapshot();
    data.records[0].cursor = cursor;
    await assert.rejects(readLocalRecords({ date, token, fetchImpl: async () => Response.json(data) }),
      { message: 'Unexpected local record provenance.' });
  }
  const unordered = snapshot();
  unordered.records = [{ ...snapshot().records[0], cursor: 2 },
    { ...snapshot().records[0], id: 'another-fictional-entry', cursor: 1 }];
  await assert.rejects(readLocalRecords({ date, token, fetchImpl: async () => Response.json(unordered) }),
    { message: 'Unexpected local record provenance.' });
});
test('local reader S3: JSON-escaped credentials are withheld after decoding', async () => {
  const data = snapshot();
  data.records[0].payload.description = token;
  const raw = JSON.stringify(data).replace(token, '\\u0066' + token.slice(1));
  assert.equal(raw.includes(token), false);
  await assert.rejects(readLocalRecords({
    date, token, fetchImpl: async () => new Response(raw, { headers: { 'Content-Type': 'application/json' } })
  }), { message: 'Sensitive response withheld.' });
});
