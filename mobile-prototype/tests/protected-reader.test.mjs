import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readProtectedDay, PROTOTYPE_ORIGIN } from '../read-protected-day.mjs';
import { createCoach } from '../server.mjs';

const execute = promisify(execFile);
const token = 'fictional-protected-reader-key-1234567890';
const date = '2026-12-26';
const snapshot = () => ({
  synthetic: true, timezone: 'Atlantic/Canary', date, source: 'synthetic-fixture',
  sessions: [], records: [], missing: ['meal', 'readiness']
});
const cleanEnvironment = () => Object.fromEntries(
  ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'LOCALAPPDATA']
    .filter(name => process.env[name]).map(name => [name, process.env[name]])
);

test('protected reader: fixed authenticated GET produces a read-only fictional envelope', async () => {
  let calls = 0;
  const result = await readProtectedDay({ date, token, fetchImpl: async (url, options) => {
    calls++;
    assert.equal(url.href, `${PROTOTYPE_ORIGIN}/api/day?date=${date}`);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(snapshot());
  } });
  assert.equal(calls, 1);
  assert.deepEqual(result, { readOnly: true, imported: false, source: PROTOTYPE_ORIGIN, snapshot: snapshot() });
});

test('protected reader: calendar and credential boundaries fail privately', async () => {
  const message = 'Protected prototype reader unavailable; no data was written.';
  for (const [day, key] of [
    ['2027-02-29', 'a'.repeat(32)], ['2026-04-31', 'a'.repeat(32)],
    ['', 'a'.repeat(32)], [date, 'a'.repeat(31)], [date, 'a'.repeat(129)]
  ]) {
    let calls = 0;
    await assert.rejects(readProtectedDay({
      date: day, token: key, fetchImpl: async () => { calls++; throw Error('unexpected'); }
    }), { message });
    assert.equal(calls, 0);
  }
  for (const length of [32, 128]) {
    const day = '2028-02-29';
    const result = await readProtectedDay({
      date: day, token: 'a'.repeat(length),
      fetchImpl: async () => Response.json({ ...snapshot(), date: day })
    });
    assert.equal(result.snapshot.date, day);
    assert.equal(result.readOnly, true);
    assert.equal(result.imported, false);
  }
});

test('protected reader: invalid inputs never reach transport and unsafe responses stay private', async () => {
  for (const input of [{ date: '2026-02-30', token }, { date, token: '' }, { date: '--help', token }]) {
    await assert.rejects(readProtectedDay({ ...input, fetchImpl: () => assert.fail('Unexpected transport') }));
  }
  const redirected = Response.json(snapshot());
  Object.defineProperty(redirected, 'url', { value: 'http://127.0.0.1:9999/api/day' });
  for (const response of [
    redirected, new Response('', { status: 401 }), new Response('broken'),
    Response.json({ ...snapshot(), synthetic: false }),
    Response.json({ ...snapshot(), date: '2026-12-25' }),
    Response.json({ ...snapshot(), records: [{ origin: 'other', kind: 'meal', payload: { date } }] }),
    Response.json({ ...snapshot(), note: token }),
    new Response(JSON.stringify({ ...snapshot(), note: token }).replace(token, '\\u0066' + token.slice(1)),
      { headers: { 'Content-Type': 'application/json' } }),
    new Response('x'.repeat(1048577), { headers: { 'Content-Type': 'application/json' } })
  ]) {
    await assert.rejects(readProtectedDay({ date, token, fetchImpl: async () => response }),
      error => !error.message.includes(token));
  }
  await assert.rejects(readProtectedDay({ date, token, fetchImpl: async () => { throw Error(token); } }),
    error => !error.message.includes(token));
});

test('protected reader: actual isolated prototype store is read without new records', async t => {
  const coach = createCoach({ token, database: ':memory:', now: () => new Date(`${date}T12:00:00Z`) });
  await new Promise(resolve => coach.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => coach.server.close(resolve)); coach.close(); });
  const origin = `http://127.0.0.1:${coach.server.address().port}`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const saved = await fetch(`${origin}/api/meals`, {
    method: 'POST', headers,
    body: JSON.stringify({ requestId: 'protected-fixture', date, time: '12:00', description: 'Fictional test' })
  });
  assert.equal(saved.status, 201);
  const transport = (url, options) => {
    assert.equal(url.origin, PROTOTYPE_ORIGIN);
    return fetch(`${origin}${url.pathname}${url.search}`, options).then(async response =>
      new Response(await response.arrayBuffer(), { status: response.status, headers: response.headers }));
  };
  const before = await (await fetch(`${origin}/api/day?date=${date}`, { headers })).json();
  const result = await readProtectedDay({ date, token, fetchImpl: transport });
  const after = await (await fetch(`${origin}/api/day?date=${date}`, { headers })).json();
  assert.deepEqual(result.snapshot.records, before.records);
  assert.deepEqual(after.records, before.records);
  assert.deepEqual(after.sessions, before.sessions);
  assert.deepEqual(after.guidance, before.guidance);
});

test('protected reader: setup and wrapper protect a fake key without ambient environment or overwrite', async t => {
  if (process.platform !== 'win32') { t.skip('Windows DPAPI fixture only'); return; }
  assert.ok(process.env.COACH_TEST_DIR, 'Use tests/run-tests.ps1 for external scratch');
  const scratch = await mkdtemp(join(process.env.COACH_TEST_DIR, 'protected-wrapper-'));
  // Instrument only the disposable script copy; never record key values or environment contents.
  const stages = ['script-entered', 'before-read', 'after-read', 'before-encrypt',
    'after-encrypt', 'before-open', 'before-write', 'fixture-entered', 'mock-entered',
    'before-command-lookup', 'command-resolved', 'secure-value-created',
    'before-module-import', 'module-imported', 'before-management-import', 'management-imported',
    'before-setup-invoke', 'setup-returned'];
  // These statements use no cmdlets, so logging does not itself require command discovery.
  const traceStatement = (file, name) => `[System.IO.File]::AppendAllText([System.IO.Path]::Combine($PSScriptRoot, '${file}'), ('${name}|' + [System.Diagnostics.Stopwatch]::GetTimestamp() + '|' + [System.Diagnostics.Stopwatch]::Frequency + [Environment]::NewLine))`;
  const readStageTrace = async (file, allowed) => {
    const text = await readFile(join(scratch, file), 'utf8').catch(() => '');
    const timeline = [];
    let origin;
    let frequency;
    let previous;
    for (const line of text.split(/\r?\n/)) {
      const match = /^([a-z-]+)\|([0-9]{1,20})\|([0-9]{1,20})$/.exec(line);
      if (!match || !allowed.includes(match[1])) continue;
      const ticks = BigInt(match[2]);
      const rate = BigInt(match[3]);
      if (rate === 0n || (frequency !== undefined && rate !== frequency) ||
          (previous !== undefined && ticks < previous)) continue;
      origin ??= ticks;
      frequency ??= rate;
      const elapsedMs = Number((ticks - origin) * 1000n / rate);
      if (!Number.isSafeInteger(elapsedMs)) continue;
      timeline.push({ stage: match[1], elapsedMs });
      previous = ticks;
    }
    return timeline;
  };
  const stage = name => traceStatement('setup-stages.log', name);
  let setupScript = await readFile(new URL('../setup-reader-key.ps1', import.meta.url), 'utf8');
  for (const [anchor, name] of [
    ["    if ([Environment]::OSVersion", 'script-entered'],
    ['    $secret = Read-Host', 'before-read'],
    ['    $plain = [System.Net.NetworkCredential]', 'after-read'],
    ['    $encrypted = ConvertFrom-SecureString', 'before-encrypt'],
    ['    [void][System.IO.Directory]::CreateDirectory', 'after-encrypt'],
    ['    $stream = [System.IO.File]::Open', 'before-open'],
    ['    $stream.Write(', 'before-write']
  ]) {
    assert.ok(setupScript.includes(anchor), `Missing diagnostic anchor: ${name}`);
    assert.equal(setupScript.indexOf(anchor), setupScript.lastIndexOf(anchor),
      `Ambiguous diagnostic anchor: ${name}`);
    setupScript = setupScript.replace(anchor, `    ${stage(name)}\n${anchor}`);
  }
  await writeFile(join(scratch, 'setup-reader-key.ps1'), setupScript);
  await copyFile(new URL('../read-protected-day.ps1', import.meta.url), join(scratch, 'read-protected-day.ps1'));
  const wrapperStages = ['wrapper-entered', 'before-management-import', 'management-imported',
    'before-security-import', 'security-imported',
    'before-utility-import', 'utility-imported',
    'before-key-file', 'before-key-size-check',
    'before-decrypt', 'after-decrypt',
    'before-node-resolution', 'node-resolved', 'before-node-start', 'node-started', 'node-exited',
    'before-child-output-check', 'before-json', 'json-parsed', 'before-envelope-check',
    'envelope-validated', 'wrapper-caught'];
  const wrapperStage = name => traceStatement('wrapper-stages.log', name);
  const captureStartInfo = `
    try {
      $diagnosticMatches = @(Get-Command node.exe -CommandType Application -ErrorAction Stop).Count
      [System.IO.File]::WriteAllLines([System.IO.Path]::Combine($PSScriptRoot, 'wrapper-start.log'), [string[]]@(
        ('node-match-count|' + $diagnosticMatches),
        ('executable-exists|' + [System.IO.File]::Exists($info.FileName)),
        ('executable-rooted|' + [System.IO.Path]::IsPathRooted($info.FileName)),
        ('working-directory-exists|' + [System.IO.Directory]::Exists($info.WorkingDirectory))
      ))
    } catch {
      try {
        [System.IO.File]::WriteAllText([System.IO.Path]::Combine($PSScriptRoot, 'wrapper-start.log'), 'capture-unavailable')
      } catch {}
    }`;
  const readStartInfo = async () => {
    const text = await readFile(join(scratch, 'wrapper-start.log'), 'utf8').catch(() => '');
    assert.equal(text.includes(token), false, 'Startup diagnostic must not contain the fictional key');
    const lines = text.split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      assert.match(line, /^(?:node-match-count\|[0-9]+|(?:executable-exists|executable-rooted|working-directory-exists)\|(?:True|False)|capture-unavailable)$/);
    }
    return lines;
  };
  // Capture exception metadata and every available frame, never messages or source paths.
  const captureWrapperError = `
    $diagnosticError = $_
    try {
      $diagnosticLines = [System.Collections.Generic.List[string]]::new()
      $diagnosticLines.Add(('location|' + $diagnosticError.InvocationInfo.ScriptLineNumber + '|' + $diagnosticError.InvocationInfo.OffsetInLine))
      $diagnosticException = $diagnosticError.Exception
      $diagnosticDepth = 0
      while ($null -ne $diagnosticException) {
        $diagnosticType = [regex]::Replace($diagnosticException.GetType().FullName, '[^A-Za-z0-9_.+<>:]', '_')
        $diagnosticNative = 'none'
        if ($diagnosticException -is [System.ComponentModel.Win32Exception]) {
          $diagnosticNative = [string]$diagnosticException.NativeErrorCode
        }
        $diagnosticLines.Add(('exception|' + $diagnosticDepth + '|' + $diagnosticType + '|' + $diagnosticException.HResult + '|' + $diagnosticNative))
        $diagnosticTrace = [System.Diagnostics.StackTrace]::new($diagnosticException, $false)
        $diagnosticIndex = 0
        foreach ($diagnosticFrame in $diagnosticTrace.GetFrames()) {
          $diagnosticMethod = $diagnosticFrame.GetMethod()
          $diagnosticSymbol = 'unknown'
          if ($null -ne $diagnosticMethod) {
            $diagnosticSymbol = [regex]::Replace(($diagnosticMethod.DeclaringType.FullName + '::' + $diagnosticMethod.Name), '[^A-Za-z0-9_.+<>:]', '_')
          }
          $diagnosticLines.Add(('frame|' + $diagnosticDepth + '|' + $diagnosticIndex + '|' + $diagnosticSymbol))
          $diagnosticIndex++
        }
        $diagnosticException = $diagnosticException.InnerException
        $diagnosticDepth++
      }
      [System.IO.File]::WriteAllLines([System.IO.Path]::Combine($PSScriptRoot, 'wrapper-error.log'), $diagnosticLines)
    } catch {
      try {
        [System.IO.File]::WriteAllText([System.IO.Path]::Combine($PSScriptRoot, 'wrapper-error.log'), 'capture-unavailable')
      } catch {}
    }`;
  const readWrapperError = async () => {
    const text = await readFile(join(scratch, 'wrapper-error.log'), 'utf8').catch(() => '');
    assert.equal(text.includes(token), false, 'Diagnostic must not contain the fictional key');
    const lines = text.split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      assert.match(line, /^(?:location\|[0-9]+\|[0-9]+|exception\|[0-9]+\|[A-Za-z0-9_.+<>:]+\|-?[0-9]+\|(?:none|-?[0-9]+)|frame\|[0-9]+\|[0-9]+\|[A-Za-z0-9_.+<>:]+|capture-unavailable)$/);
    }
    return lines;
  };
  let wrapperScript = await readFile(join(scratch, 'read-protected-day.ps1'), 'utf8');
  for (const [anchor, name] of [
    ['    $parsed = [datetime]::MinValue', 'wrapper-entered'],
    ['    $path = Join-Path', 'before-key-file'],
    ['    if ((Get-Item -LiteralPath $path).Length', 'before-key-size-check'],
    ['    $secret = ConvertTo-SecureString', 'before-decrypt'],
    ['    $token = [System.Net.NetworkCredential]', 'after-decrypt'],
    ['    $info.FileName = (Get-Command node.exe', 'before-node-resolution'],
    ['    $info.Arguments =', 'node-resolved'],
    ['    $started = $process.Start()', 'before-node-start'],
    ['    $stdout = $process.StandardOutput.ReadToEndAsync()', 'node-started'],
    ['    $text = $stdout.GetAwaiter().GetResult()', 'node-exited'],
    ['    if ($process.ExitCode -ne 0', 'before-child-output-check'],
    ['    $data = ConvertFrom-Json', 'before-json'],
    ['    $safe = ConvertTo-Json', 'json-parsed'],
    ['    if ($safe.Contains($token)', 'before-envelope-check'],
    ['    [Console]::Out.WriteLine($safe)', 'envelope-validated'],
    ['    [Console]::Error.WriteLine(', 'wrapper-caught']
  ]) {
    assert.ok(wrapperScript.includes(anchor), `Missing wrapper diagnostic anchor: ${name}`);
    assert.equal(wrapperScript.indexOf(anchor), wrapperScript.lastIndexOf(anchor),
      `Ambiguous wrapper diagnostic anchor: ${name}`);
    const preload = name === 'wrapper-entered' ? `
    ${wrapperStage('before-management-import')}
    Import-Module -Name ($PSHOME + '\\Modules\\Microsoft.PowerShell.Management\\Microsoft.PowerShell.Management.psd1') -ErrorAction Stop
    ${wrapperStage('management-imported')}
    ${wrapperStage('before-security-import')}
    Import-Module -Name ($PSHOME + '\\Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
    ${wrapperStage('security-imported')}
    ${wrapperStage('before-utility-import')}
    Import-Module -Name ($PSHOME + '\\Modules\\Microsoft.PowerShell.Utility\\Microsoft.PowerShell.Utility.psd1') -ErrorAction Stop
    ${wrapperStage('utility-imported')}` : '';
    const errorCapture = name === 'wrapper-caught' ? captureWrapperError : '';
    const startCapture = name === 'before-node-start' ? captureStartInfo : '';
    wrapperScript = wrapperScript.replace(anchor, `    ${wrapperStage(name)}${preload}${errorCapture}${startCapture}\n${anchor}`);
  }
  const wrapperKeyPath = "    $path = Join-Path $PSScriptRoot '.local/prototype-reader-key.dpapi'";
  assert.ok(wrapperScript.includes(wrapperKeyPath), 'Missing wrapper key path experiment anchor');
  assert.equal(wrapperScript.indexOf(wrapperKeyPath), wrapperScript.lastIndexOf(wrapperKeyPath),
    'Ambiguous wrapper key path experiment anchor');
  wrapperScript = wrapperScript.replace(wrapperKeyPath,
    "    $path = [System.IO.Path]::Combine($PSScriptRoot, '.local/prototype-reader-key.dpapi')");
  const wrapperNode = '    $info.FileName = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source';
  assert.ok(wrapperScript.includes(wrapperNode), 'Missing wrapper executable experiment anchor');
  assert.equal(wrapperScript.indexOf(wrapperNode), wrapperScript.lastIndexOf(wrapperNode),
    'Ambiguous wrapper executable experiment anchor');
  wrapperScript = wrapperScript.replace(wrapperNode,
    '    $info.FileName = @(Get-Command node.exe -CommandType Application -ErrorAction Stop)[0].Source');
  await writeFile(join(scratch, 'read-protected-day.ps1'), wrapperScript);
  await writeFile(join(scratch, 'setup-fixture.ps1'), `
    ${stage('fixture-entered')}
    ${stage('before-module-import')}
    # Load only the built-in module from this child process's installation, not discovery paths.
    Import-Module -Name ($PSHOME + '\\Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
    ${stage('module-imported')}
    ${stage('before-management-import')}
    Import-Module -Name ($PSHOME + '\\Modules\\Microsoft.PowerShell.Management\\Microsoft.PowerShell.Management.psd1') -ErrorAction Stop
    ${stage('management-imported')}
    function global:Read-Host {
      param($Prompt, [switch]$AsSecureString)
      ${stage('mock-entered')}
      ${stage('before-command-lookup')}
      # Explicit discovery may trigger module loading; report no command or module details.
      $null = Get-Command -Name ConvertTo-SecureString -ErrorAction Stop
      ${stage('command-resolved')}
      $secureValue = ConvertTo-SecureString '${token}' -AsPlainText -Force
      ${stage('secure-value-created')}
      $secureValue
    }
    ${stage('before-setup-invoke')}
    & ([System.IO.Path]::Combine($PSScriptRoot, 'setup-reader-key.ps1'))
    ${stage('setup-returned')}
    exit $LASTEXITCODE
  `);
  const operationLabels = new Map([
    ['setup-fixture.ps1', 'setup'],
    ['read-protected-day.ps1', 'wrapper'],
    ['probe-startup.ps1', 'probe-startup'],
    ['probe-trace.ps1', 'probe-trace'],
    ['probe-conversion.ps1', 'probe-conversion'],
    ['probe-conversion-windows-context.ps1', 'probe-conversion-windows-context']
  ]);
  let runId = 0;
  const run = async (file, args = [], env = cleanEnvironment()) => {
    const id = ++runId;
    const operation = operationLabels.get(file) ?? 'unlisted';
    const started = Date.now();
    const signalLabel = value => value == null ? null : value === 'SIGTERM' ? 'SIGTERM' : 'other';
    const report = (event, details = {}) => t.diagnostic(`Fictional subprocess: ${JSON.stringify({
      id, operation, event, elapsedMs: Math.max(0, Date.now() - started), ...details
    })}`);
    const summary = (value, ok) => ({
      ok, exitCode: ok ? 0 : Number.isInteger(value.code) ? value.code : null,
      spawnErrorCode: ['ENOENT', 'EACCES', 'EPERM'].includes(value.code) ? value.code : null,
      killed: value.killed === true, signal: signalLabel(value.signal),
      stdoutChars: typeof value.stdout === 'string' ? value.stdout.length : null,
      stderrChars: typeof value.stderr === 'string' ? value.stderr.length : null
    });
    let heartbeat;
    report('start');
    try {
      const pending = execute('powershell', [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(scratch, file), ...args
      ], { env, timeout: 20000, maxBuffer: 2097152 });
      pending.child.once('spawn', () => report('spawned'));
      pending.child.once('exit', (code, signal) => report('exited', {
        exitCode: Number.isInteger(code) ? code : null, signal: signalLabel(signal)
      }));
      let waits = 0;
      heartbeat = setInterval(() => {
        report('waiting');
        if (++waits === 3) clearInterval(heartbeat);
      }, 5000);
      heartbeat.unref();
      const result = await pending;
      report('complete', summary(result, true));
      return result;
    } catch (error) {
      report('complete', summary(error, false));
      throw error;
    } finally {
      clearInterval(heartbeat);
    }
  };
  let setup;
  try {
    setup = await run('setup-fixture.ps1');
  } finally {
    const timeline = await readStageTrace('setup-stages.log', stages);
    const reached = timeline.map(entry => entry.stage);
    t.diagnostic(`Fictional setup stages: ${reached.join(' -> ') || 'no stage recorded'}`);
    t.diagnostic(`Fictional setup timeline: ${JSON.stringify(timeline)}`);
    if (setup) {
      assert.deepEqual(reached, ['fixture-entered', 'before-module-import', 'module-imported',
        'before-management-import', 'management-imported', 'before-setup-invoke',
        'script-entered', 'before-read',
        'mock-entered', 'before-command-lookup', 'command-resolved', 'secure-value-created',
        'after-read', 'before-encrypt', 'after-encrypt', 'before-open', 'before-write',
        'setup-returned']);
    } else {
      // Separate children; only the comparison probe receives the fixed Windows-context allowlist.
      const start = "[Console]::Out.WriteLine('probe-started')";
      const conversion = `${start}
        [Console]::Out.WriteLine('before-conversion')
        $value = ConvertTo-SecureString '${token}' -AsPlainText -Force
        if ($null -eq $value) { exit 1 }
        [Console]::Out.WriteLine('conversion-completed')
        $value.Dispose()`;
      const windowsContext = Object.fromEntries(
        ['USERPROFILE', 'APPDATA', 'ProgramData', 'PSModulePath', 'HOMEDRIVE', 'HOMEPATH']
          .filter(name => process.env[name]).map(name => [name, process.env[name]])
      );
      const probes = [
        ['startup', start],
        ['trace', `${start}
          [System.IO.File]::AppendAllText(($PSScriptRoot + '\\probe-trace.log'), 'trace-written')
          [Console]::Out.WriteLine('probe-completed')`],
        ['conversion', conversion],
        ['conversion-windows-context', conversion, true]
      ];
      const markers = ['probe-started', 'probe-completed', 'before-conversion', 'conversion-completed'];
      for (const [name, script, includeWindowsContext = false] of probes) {
        const environment = includeWindowsContext
          ? { ...cleanEnvironment(), ...windowsContext } : cleanEnvironment();
        const started = Date.now();
        let ok = false;
        let result;
        try {
          await writeFile(join(scratch, `probe-${name}.ps1`), `$ErrorActionPreference = 'Stop'\n${script}`);
          result = await run(`probe-${name}.ps1`, [], environment);
          ok = true;
        } catch (error) {
          result = error;
        }
        const output = typeof result.stdout === 'string' ? result.stdout : '';
        const traceWritten = name === 'trace'
          ? await readFile(join(scratch, 'probe-trace.log'), 'utf8')
            .then(text => text === 'trace-written').catch(() => false)
          : undefined;
        t.diagnostic(`Fictional setup probe ${name}: ${JSON.stringify({
          ok, elapsedMs: Date.now() - started,
          exitCode: ok ? 0 : Number.isInteger(result.code) ? result.code : null,
          killed: result.killed === true,
          signal: result.signal === 'SIGTERM' ? 'SIGTERM' : null,
          markers: output.split(/\r?\n/).filter(value => markers.includes(value)).slice(0, 4),
          stderrPresent: typeof result.stderr === 'string' && result.stderr.length > 0,
          traceWritten,
          additionalEnvCount: includeWindowsContext ? Object.keys(windowsContext).length : 0
        })}`);
      }
    }
  }
  assert.equal(setup.stderr, '');
  assert.equal(setup.stdout.includes(token), false);
  const keyPath = join(scratch, '.local/prototype-reader-key.dpapi');
  const encrypted = await readFile(keyPath, 'utf8');
  assert.equal(encrypted.includes(token), false);
  await assert.rejects(run('setup-fixture.ps1'), error => error.code === 1 && !error.stderr.includes(token));
  assert.equal(await readFile(keyPath, 'utf8'), encrypted);
  await writeFile(join(scratch, 'read-protected-day.mjs'), `
    if (process.env.COACH_PROTOTYPE_TOKEN !== ${JSON.stringify(token)} ||
        process.env.LEAK_CHECK || process.env.NODE_OPTIONS || process.env.COACH_URL ||
        process.env.COACH_TOKEN || process.argv[2] !== ${JSON.stringify(date)}) process.exit(2);
    console.log(JSON.stringify(${JSON.stringify({ readOnly: true, imported: false,
      source: PROTOTYPE_ORIGIN, snapshot: snapshot() })}));
  `);
  let result;
  try {
    result = await run('read-protected-day.ps1', ['-Date', date], {
      ...cleanEnvironment(), LEAK_CHECK: 'fake-parent', COACH_TOKEN: 'wrong-fake-parent',
      COACH_URL: 'https://do-not-contact.invalid', NODE_OPTIONS: '--no-warnings'
    });
  } finally {
    const timeline = await readStageTrace('wrapper-stages.log', wrapperStages);
    const reached = timeline.map(entry => entry.stage);
    t.diagnostic(`Fictional wrapper stages: ${reached.join(' -> ') || 'no stage recorded'}`);
    t.diagnostic(`Fictional wrapper timeline: ${JSON.stringify(timeline)}`);
    const startInfo = await readStartInfo();
    for (const line of startInfo) t.diagnostic(`Fictional wrapper startup: ${line}`);
    for (const line of await readWrapperError()) t.diagnostic(`Fictional wrapper error: ${line}`);
    if (result) {
      assert.deepEqual(reached, wrapperStages.slice(0, -1));
      assert.deepEqual(startInfo.map(line => line.split('|')[0]),
        ['node-match-count', 'executable-exists', 'executable-rooted', 'working-directory-exists']);
    }
  }
  assert.equal(result.stderr, '');
  assert.equal(JSON.parse(result.stdout).readOnly, true);
  assert.equal(result.stdout.includes(token), false);
  await assert.rejects(run('read-protected-day.ps1', ['-Date', '2026-02-30']));
  await writeFile(join(scratch, 'read-protected-day.mjs'), `console.log(${JSON.stringify(token)});`);
  await assert.rejects(run('read-protected-day.ps1', ['-Date', date]),
    error => error.code === 1 && error.stdout === '' && !error.stderr.includes(token));
  await writeFile(keyPath, 'invalid fake encrypted value');
  await writeFile(join(scratch, 'wrapper-error.log'), '');
  await assert.rejects(run('read-protected-day.ps1', ['-Date', date]),
    error => error.code === 1 && error.stdout === '' && !error.stderr.includes(token));
  const errorTrace = await readWrapperError();
  assert.ok(errorTrace.some(line => line.startsWith('location|')));
  assert.ok(errorTrace.some(line => line.startsWith('exception|0|')));
  assert.ok(errorTrace.some(line => line.startsWith('frame|')));
});

test('protected reader: agent grants only the wrapper, keeps shell denial and protects local key paths', () => {
  const agent = readFileSync(new URL('../../.opencode/agents/cycling-coach.md', import.meta.url), 'utf8');
  assert.match(agent, /resource: "powershell -NoProfile -ExecutionPolicy Bypass -File mobile-prototype\/read-protected-day\.ps1 -Date \?\?\?\?-\?\?-\?\?"\s+effect: ask/);
  assert.match(agent, /resource: "mobile-prototype\/\.local\/\*"\s+effect: deny/);
  assert.match(agent, /action: shell\s+resource: "\*"\s+effect: deny/);
  assert.equal(agent.includes('resource: "node ./mobile-prototype/read-day.mjs'), false);
  assert.equal(agent.includes('resource: "powershell -NoProfile -ExecutionPolicy Bypass -File mobile-prototype/setup-reader-key.ps1'), false);
});
