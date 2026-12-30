import { createServer } from 'node:http';
import { createHash, createPublicKey, publicEncrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Local, short-lived bridge only: no Cloudflare credentials, private keys or secret-file reads.
export async function createTestDeployRelay({ payload, publicKey, persistSealed = async () => {} }) {
  const key = createPublicKey({ key: publicKey, format: 'jwk' });
  const nonce = randomBytes(32).toString('hex');
  let used = false, sealing = false, host = '';
  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 }, async (request, response) => {
    const reply = (status, data) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(data));
    };
    const supplied = Buffer.from(typeof request.headers['x-relay-nonce'] === 'string' ? request.headers['x-relay-nonce'] : '');
    if (request.headers.origin || request.headers.host !== host ||
        supplied.length !== nonce.length || !timingSafeEqual(supplied, Buffer.from(nonce))) {
      reply(403, { error: 'Forbidden.' }); return;
    }
    if (request.method === 'GET' && request.url === '/payload') { reply(200, payload); return; }
    if (request.method !== 'POST' || request.url !== '/seal' || used || sealing) { reply(404, { error: 'Unavailable.' }); return; }
    sealing = true;
    const chunks = [];
    let length = 0, bytes;
    try {
      for await (const chunk of request) {
        length += chunk.length;
        if (length > 128) throw new Error('Bound exceeded.');
        chunks.push(chunk);
      }
      bytes = Buffer.concat(chunks);
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(bytes.toString('utf8'))) throw new Error('Invalid test key.');
      const sealedToken = publicEncrypt({ key, oaepHash: 'sha256' }, bytes).toString('base64');
      await persistSealed(sealedToken);
      used = true;
      reply(200, { sealedToken });
      clearTimeout(expiry);
      server.close();
    } catch { reply(400, { error: 'Sealing unavailable.' }); }
    finally { sealing = false; bytes?.fill(0); for (const chunk of chunks) chunk.fill(0); }
  });
  const expiry = setTimeout(() => { server.closeAllConnections(); server.close(); }, 120000);
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => { host = `127.0.0.1:${server.address().port}`; resolve(); });
    });
  } catch (error) { clearTimeout(expiry); throw error; }
  return { origin: `http://${host}`, nonce,
    close: () => { clearTimeout(expiry); server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('Public handoff file required.');
    const { publicKey } = JSON.parse(await readFile(process.argv[2], 'utf8'));
    const config = JSON.parse(await readFile(new URL('real-service/.cloudflare/output/v1/workers/default/worker.config.json', import.meta.url), 'utf8'));
    if (config.name !== 'cycling-coach-records-test' || !config.workersDev || config.previewUrls ||
        !config.assets.runWorkerFirst || config.env.ENABLE_REAL_RECORDS?.value !== 'true' ||
        config.env.REAL_RECORDS_DB?.name !== 'cycling-coach-records-test-db' || !config.env.REAL_RECORDS_DB.id ||
        config.env.REAL_RECORDS_TOKEN?.type !== 'secret' ||
        config.env.REAL_RECORDS_TOKEN.value !== undefined) throw new Error('Test build required.');
    const bundle = await readFile(new URL('real-service/.cloudflare/output/v1/workers/default/bundle/index.js', import.meta.url));
    const payload = { sourceDigest: createHash('sha256').update(bundle).digest('hex'),
      config, modules: [{ name: 'index.js', content_type: 'application/javascript+module', content_base64: bundle.toString('base64') }],
      manifest: {}, files: {} };
    for (const name of ['index.html', 'queue.mjs', 'style.css', 'icon.svg']) {
      const content = await readFile(new URL(`../mobile-prototype/public/${name}`, import.meta.url));
      const hash = createHash('sha256').update(content).digest('hex').slice(0, 32);
      payload.manifest['/' + name] = { hash, size: content.length };
      payload.files[hash] = content.toString('base64');
    }
    const relay = await createTestDeployRelay({ payload, publicKey, persistSealed: sealed =>
      writeFile(new URL('.local/record-test-sealed.txt', import.meta.url), sealed, { flag: 'wx' }) });
    console.log(JSON.stringify({ origin: relay.origin, nonce: relay.nonce, sourceDigest: payload.sourceDigest }));
  } catch { console.error('Test deployment relay unavailable; no cloud operation performed.'); process.exitCode = 1; }
}
