import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, privateDecrypt } from 'node:crypto';
import { request } from 'node:http';
import { createTestDeployRelay } from '../test-deploy-relay.mjs';

test('test relay: loopback-only bounded public payload and one sealed credential, no plaintext output', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const payload = { sourceDigest: 'fictional-public-build', modules: [], manifest: {}, files: {} };
  let checkpoint;
  const relay = await createTestDeployRelay({ payload, publicKey: publicKey.export({ format: 'jwk' }),
    persistSealed: async sealed => { await Promise.resolve(); checkpoint = sealed; } });
  const headers = { 'X-Relay-Nonce': relay.nonce };
  try {
    assert.match(relay.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal((await fetch(relay.origin + '/payload')).status, 403);
    assert.equal((await fetch(relay.origin + '/payload', { headers: { ...headers, Origin: 'https://other.invalid' } })).status, 403);
    assert.equal((await fetch(relay.origin + '/other', { headers })).status, 404);
    const response = await fetch(relay.origin + '/payload', { headers });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), payload);
    assert.equal((await fetch(relay.origin + '/seal', { method: 'POST', headers, body: 'short' })).status, 400);
    const token = 'fictional-relay-key-12345678901234567890';
    const attempts = await Promise.allSettled([1, 2].map(() =>
      fetch(relay.origin + '/seal', { method: 'POST', headers, body: token })));
    const successes = attempts.filter(value => value.status === 'fulfilled' && value.value.status === 200);
    assert.equal(successes.length, 1);
    for (const attempt of attempts) {
      if (attempt.status === 'fulfilled' && attempt.value.status !== 200) assert.equal(attempt.value.status, 404);
    }
    const sealed = successes[0].value;
    assert.equal(sealed.status, 200);
    const raw = await sealed.text();
    assert.equal(raw.includes(token), false);
    const value = JSON.parse(raw);
    assert.deepEqual(Object.keys(value), ['sealedToken']);
    assert.equal(checkpoint, value.sealedToken);
    assert.equal(privateDecrypt({ key: privateKey, oaepHash: 'sha256' },
      Buffer.from(value.sealedToken, 'base64')).toString(), token);
  } finally { await relay.close(); }
});
test('test relay: reject changed Host and oversized seal without consuming handoff', async () => {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const relay = await createTestDeployRelay({ payload: {}, publicKey: publicKey.export({ format: 'jwk' }) });
  const headers = { 'X-Relay-Nonce': relay.nonce };
  try {
    const changedHost = await new Promise((resolve, reject) => {
      const call = request(relay.origin + '/payload', { headers: { ...headers, Host: 'localhost:1' } }, response => {
        let body = '';
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, body: JSON.parse(body) }));
      });
      call.on('error', reject); call.end();
    });
    assert.equal(changedHost.status, 403);
    assert.deepEqual(changedHost.body, { error: 'Forbidden.' });
    const oversized = await fetch(relay.origin + '/seal', { method: 'POST', headers, body: 'a'.repeat(129) });
    assert.equal(oversized.status, 400);
    assert.deepEqual(await oversized.json(), { error: 'Sealing unavailable.' });
    const valid = await fetch(relay.origin + '/seal', { method: 'POST', headers, body: 'a'.repeat(32) });
    assert.equal(valid.status, 200);
    assert.deepEqual(Object.keys(await valid.json()), ['sealedToken']);
  } finally { await relay.close(); }
});
test('test relay: a failed durable checkpoint never acknowledges a seal', async () => {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const relay = await createTestDeployRelay({ payload: {}, publicKey: publicKey.export({ format: 'jwk' }),
    persistSealed: async () => { throw new Error('fictional checkpoint failure'); } });
  const token = 'fictional-checkpoint-key-1234567890';
  try {
    const reply = await fetch(relay.origin + '/seal',
      { method: 'POST', headers: { 'X-Relay-Nonce': relay.nonce }, body: token });
    assert.equal(reply.status, 400);
    assert.deepEqual(await reply.json(), { error: 'Sealing unavailable.' });
  } finally { await relay.close(); }
});
