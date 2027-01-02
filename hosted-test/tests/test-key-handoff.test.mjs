import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { webcrypto } from 'node:crypto';

test('test key handoff: encrypted bridge, DPAPI storage, no overwrite or output leak', async t => {
  if (process.platform !== 'win32') { t.skip('Windows CNG/DPAPI fixture.'); return; }
  const dir = await mkdtemp(join(process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Temp', 'opencode') : tmpdir(), 'coach-test-handoff-'));
  const secret = 'fictional-test-handoff-key-1234567890';
  const quote = value => `'${value.replaceAll("'", "''")}'`;
  const command = script => spawnSync('powershell', ['-NoProfile', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 10000 });
  const run = (stage, args) => {
    const started = performance.now();
    const result = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', join(dir, 'test-key-handoff.ps1'), ...args], { encoding: 'utf8', timeout: 20000 });
    // Report fixture stages only; never include arguments, output, or key material.
    t.diagnostic(JSON.stringify({ stage, elapsedMs: Math.round(performance.now() - started),
      status: result.status, signal: result.signal, spawnError: result.error?.code ?? null }));
    return result;
  };
  try {
    await copyFile(new URL('../test-key-handoff.ps1', import.meta.url), join(dir, 'test-key-handoff.ps1'));
    const first = run('prepare', ['-Action', 'Prepare']);
    assert.ifError(first.error); assert.equal(first.status, 0, first.stderr);
    const { publicKey } = JSON.parse(first.stdout);
    assert.equal(publicKey.kty, 'RSA');
    const key = await webcrypto.subtle.importKey('jwk', publicKey,
      { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
    const sealed = Buffer.from(await webcrypto.subtle.encrypt({ name: 'RSA-OAEP' }, key,
      new TextEncoder().encode(secret))).toString('base64');
    const duplicate = run('reject-duplicate', ['-Action', 'Prepare']);
    assert.equal(duplicate.status, 1); assert.equal(duplicate.stdout, '');
    const invalid = run('reject-invalid', ['-Action', 'Complete', '-SealedToken', 'invalid']);
    assert.equal(invalid.status, 1); assert.equal(invalid.stdout, '');
    const completed = run('complete', ['-Action', 'Complete', '-SealedToken', sealed]);
    assert.ifError(completed.error); assert.equal(completed.status, 0, completed.stderr);
    const path = join(dir, '.local', 'record-test-key.dpapi');
    const saved = await readFile(path, 'utf8');
    assert.equal(saved.includes(secret), false);
    const check = command(`$s = ConvertTo-SecureString ([IO.File]::ReadAllText(${quote(path)})); try { [Console]::WriteLine(([Net.NetworkCredential]::new('', $s).Password -ceq ${quote(secret)})) } finally { $s.Dispose() }`);
    assert.ifError(check.error); assert.equal(check.status, 0, check.stderr);
    assert.equal(check.stdout.trim(), 'True');
    const overwrite = run('reject-overwrite', ['-Action', 'Complete', '-SealedToken', sealed]);
    assert.equal(overwrite.status, 1); assert.equal(overwrite.stdout, '');
    assert.equal(await readFile(path, 'utf8'), saved);
    for (const result of [first, duplicate, invalid, completed, overwrite, check]) {
      assert.equal((result.stdout + result.stderr).includes(secret), false);
    }
    const source = await readFile(new URL('../test-key-handoff.ps1', import.meta.url), 'utf8');
    assert.match(source, /FileMode\]::CreateNew/);
    assert.match(source, /ExportParameters\(\$false\)/);
    assert.match(source, /OaepSHA256/);
    assert.match(source, /'Copy'/);
    assert.equal(source.includes('prototype-reader-key'), false);
  } finally {
    // Remove only this fixture's owned CNG key if a failed assertion interrupted completion.
    const state = join(dir, '.local', 'record-test-handoff.json');
    const cleanup = command(`if (Test-Path -LiteralPath ${quote(state)}) { $n = (Get-Content -LiteralPath ${quote(state)} -Raw | ConvertFrom-Json).keyName; if ($n -match '^coach-record-test-[0-9a-f-]{36}$') { $k = [Security.Cryptography.CngKey]::Open($n); try { $k.Delete() } finally { $k.Dispose() } } }`);
    assert.ifError(cleanup.error); assert.equal(cleanup.status, 0, cleanup.stderr);
    await rm(dir, { recursive: true, force: true });
  }
});
