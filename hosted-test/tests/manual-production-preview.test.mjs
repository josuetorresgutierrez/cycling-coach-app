import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startManualPreview } from '../manual-production-preview.mjs';
import { createProductionHtml, productionClient } from '../production-page.mjs';

test('manual preview: actual production screen, fictional isolated storage and unchanged API guards', async () => {
  const preview = await startManualPreview({ port: 0 });
  const day = '2026-12-26';
  const api = `${preview.origin}/api/real`;
  const headers = { Authorization: `Bearer ${preview.token}`, Origin: preview.origin };
  try {
    assert.equal(new URL(preview.origin).hostname, '127.0.0.1');
    assert.match(preview.token, /^[a-f0-9]{64}$/);
    assert.ok(existsSync(preview.scratch));
    const page = await fetch(`${preview.origin}/local-records`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('cache-control'), /no-store/);
    const expected = createProductionHtml(readFileSync(new URL('../../mobile-prototype/public/index.html', import.meta.url), 'utf8'));
    assert.equal(await page.text(), expected);
    const client = await fetch(`${preview.origin}/real-app.mjs`);
    assert.equal(client.status, 200);
    assert.equal(await client.text(), productionClient);
    assert.equal(expected.includes(preview.token), false);
    assert.equal(productionClient.includes(preview.token), false);
    assert.equal((await fetch(`${preview.origin}/api/approved-plan`)).status, 404);
    assert.equal((await fetch(`${api}/day?date=${day}`)).status, 401);
    assert.equal((await fetch(`${api}/day?date=${day}`, {
      headers: { ...headers, Authorization: 'Bearer fictional-wrong-preview-token-00000000' }
    })).status, 401);
    assert.equal((await fetch(`${api}/day?date=${day}`, {
      headers: { ...headers, Origin: 'https://other.invalid' }
    })).status, 403);
    const empty = await fetch(`${api}/day?date=${day}`, { headers });
    assert.equal(empty.status, 200);
    assert.deepEqual((await empty.json()).records, []);
    const meal = { requestId: 'manual-preview-meal', date: day, time: '12:00', description: 'Fictional preview meal' };
    const readiness = { requestId: 'manual-preview-rest', date: day, sleepHours: 0, fatigue: 1 };
    for (const [kind, body] of [['meals', meal], ['readiness', readiness]]) {
      const saved = await fetch(`${api}/${kind}`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      assert.equal(saved.status, 201);
    }
    for (let reload = 0; reload < 2; reload++) {
      const snapshot = await fetch(`${api}/day?date=${day}`, { headers });
      assert.equal(snapshot.status, 200);
      const { records } = await snapshot.json();
      assert.equal(records.length, 2);
      assert.equal(records.find(record => record.kind === 'meal').payload.description, meal.description);
      assert.equal(records.find(record => record.kind === 'readiness').payload.sleepHours, 0);
    }
  } finally {
    await preview.stop();
  }
  assert.equal(existsSync(preview.scratch), false);
  await preview.stop();
  const fresh = await startManualPreview({ port: 0 });
  try {
    assert.notEqual(fresh.token, preview.token);
    assert.notEqual(fresh.scratch, preview.scratch);
    const retiredKey = await fetch(`${fresh.origin}/api/real/day?date=${day}`, {
      headers: { Authorization: `Bearer ${preview.token}` }
    });
    assert.equal(retiredKey.status, 401);
    const response = await fetch(`${fresh.origin}/api/real/day?date=${day}`, {
      headers: { Authorization: `Bearer ${fresh.token}` }
    });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).records, []);
  } finally {
    await fresh.stop();
  }
  assert.equal(existsSync(fresh.scratch), false);
});

test('manual preview: help is offline and invalid arguments never start the simulator', () => {
  const script = fileURLToPath(new URL('../manual-production-preview.mjs', import.meta.url));
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /fictional/i);
  assert.match(help.stdout, /8791/);
  assert.equal(help.stderr, '');
  const invalid = spawnSync(process.execPath, [script, '--origin', 'https://other.invalid'], { encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /Unsupported arguments/);
});
