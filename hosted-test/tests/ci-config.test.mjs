import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = () => readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');

test('CI: main and pull-request checks use pinned actions and read-only permissions', () => {
  const text = workflow();
  assert.match(text, /^  pull_request:\r?\n    branches: \[main\]/m);
  assert.match(text, /^  push:\r?\n    branches: \[main\]/m);
  assert.match(text, /^permissions:\r?\n  contents: read/m);
  assert.match(text, /persist-credentials: false/);
  const actions = [...text.matchAll(/uses: (\S+)/g)].map(match => match[1]);
  assert.equal(actions.length, 2);
  assert.ok(actions.some(action => /^actions\/checkout@[0-9a-f]{40}$/.test(action)));
  assert.ok(actions.some(action => /^actions\/setup-node@[0-9a-f]{40}$/.test(action)));
  assert.doesNotMatch(text, /pull_request_target|write-all|contents:\s*write|id-token:\s*write|secrets\.|upload-artifact|\b(?:cf|wrangler)\s+deploy/i);
});

test('CI: Windows runs the existing isolated tests and guarded production build', () => {
  const text = workflow();
  assert.match(text, /runs-on: windows-latest/);
  assert.match(text, /node-version: '24'/);
  assert.match(text, /timeout-minutes: 15/);
  assert.ok(text.includes('Temp/opencode'));
  assert.ok(text.includes('npm --prefix hosted-test ci --ignore-scripts --no-audit --no-fund'));
  assert.ok(text.includes('powershell -NoProfile -ExecutionPolicy Bypass -File mobile-prototype/tests/run-tests.ps1'));
  assert.match(text, /working-directory: hosted-test\r?\n\s+run: npm test/);
  assert.match(text, /COACH_LOCAL_RECORDS: 'true'/);
  assert.ok(text.includes('npm run build'));
  assert.ok(text.includes('npm run build:real'));
  assert.ok(text.includes('fictional-service/.cloudflare/output/v1/workers/default/worker.config.json'));
  assert.ok(text.includes('real-service/.cloudflare/output/v1/workers/default/worker.config.json'));
  for (const binding of ['COACH_TOKEN', 'REAL_RECORDS_DB', 'REAL_RECORDS_TOKEN']) assert.ok(text.includes(binding));
  assert.ok(text.includes('REAL_DB'));
  assert.ok(text.includes('ENABLE_REAL_RECORDS'));
  assert.doesNotMatch(text, /tests\/check-project\.ps1|data\/profile|knowledge\/|read-protected-day\.ps1|read-local-records\.ps1/i);
});

test('CI: publication allowlist exposes only the intended workflow and keeps private state ignored', () => {
  const text = readFileSync(new URL('../../.gitignore', import.meta.url), 'utf8');
  for (const line of ['/*', '**/.local/', '**/.env*', '**/.dev.vars*', '**/*.sqlite*', '**/*.key', '**/*.pem']) {
    assert.ok(text.split(/\r?\n/).includes(line), `Missing private boundary: ${line}`);
  }
  for (const line of ['!/.github/', '/.github/*', '!/.github/workflows/', '/.github/workflows/*', '!/.github/workflows/ci.yml']) {
    assert.ok(text.split(/\r?\n/).includes(line), `Missing narrow workflow boundary: ${line}`);
  }
  assert.ok(text.indexOf('/.github/workflows/*') < text.indexOf('!/.github/workflows/ci.yml'));
});

test('build: real service is a workspace reusing the existing exact tool versions', () => {
  const load = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const parent = load('../package.json');
  const lock = load('../package-lock.json');
  assert.deepEqual(parent.workspaces, ['fictional-service', 'real-service']);
  assert.deepEqual(lock.packages[''].workspaces, parent.workspaces);
  for (const directory of parent.workspaces) {
    const child = load(`../${directory}/package.json`);
    assert.equal(child.private, true);
    assert.deepEqual(Object.keys(child.devDependencies).sort(), ['@cloudflare/vite-plugin', 'cf', 'vite']);
    for (const [name, version] of Object.entries(child.devDependencies)) {
      assert.equal(version, parent.devDependencies[name]);
      assert.match(version, /^\d+\.\d+\.\d+$/);
    }
    assert.deepEqual(lock.packages[directory].devDependencies, child.devDependencies);
    assert.equal(lock.packages[`node_modules/${child.name}`].resolved, directory);
    assert.equal(lock.packages[`node_modules/${child.name}`].link, true);
  }
  assert.equal(parent.scripts.dev, 'cd fictional-service && cf dev --persist-to ../.cloudflare/state');
  const originalVite = readFileSync(new URL('../fictional-service/vite.config.mjs', import.meta.url), 'utf8');
  assert.match(originalVite, /envDir:\s*'\.\.'/);
  assert.match(originalVite, /port:\s*8789/);
});
