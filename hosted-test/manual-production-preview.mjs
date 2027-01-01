import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

const root = fileURLToPath(new URL('./', import.meta.url));

export async function startManualPreview({ port = 8791 } = {}) {
  if (!Number.isInteger(port) || (port !== 0 && (port < 1024 || port > 65535))) {
    throw new Error('Invalid loopback preview port.');
  }
  const temporaryRoot = process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'Temp', 'opencode') : tmpdir();
  await mkdir(temporaryRoot, { recursive: true });
  const scratch = await mkdtemp(join(temporaryRoot, 'coach-screen-preview-'));
  const token = randomBytes(32).toString('hex');
  let mf, stopping;
  const stop = () => stopping ??= (async () => {
    try { await mf?.dispose(); }
    finally { await rm(scratch, { recursive: true, force: true }); }
  })();
  const options = (origin, enabled, listeningPort) => ({
    ...convertV4MiniflareOptions({
      modules: ['real-service/worker.mjs', 'http.mjs', 'domain.mjs', 'store.mjs', 'real-page.mjs', 'production-page.mjs']
        .map(path => ({ type: 'ESModule', path, contents: readFileSync(new URL(path, import.meta.url), 'utf8') })),
      rootPath: root, modulesRoot: root, compatibilityDate: '2026-12-26',
      bindings: {
        APP_ORIGIN: origin, ENABLE_REAL_RECORDS: enabled ? 'true' : 'false',
        REAL_RECORDS_TOKEN: token, RECORDS_UI: 'production-preparation'
      },
      d1Databases: { REAL_RECORDS_DB: 'fictional-manual-preview' },
      resourcePersistencePath: join(scratch, 'state'),
      assets: {
        directory: fileURLToPath(new URL('../mobile-prototype/public/', import.meta.url)),
        binding: 'ASSETS', run_worker_first: true, routerConfig: { has_user_worker: true }
      }
    }),
    host: '127.0.0.1', port: listeningPort, cf: false, enableDevRegistry: false
  });
  try {
    // Keep every route disabled until the listener and isolated schema are ready.
    mf = new Miniflare(options(`http://127.0.0.1:${port}`, false, port));
    const address = await mf.ready;
    const origin = address.origin;
    if (address.hostname !== '127.0.0.1' || address.protocol !== 'http:') {
      throw new Error('Preview must remain on HTTP loopback.');
    }
    const db = await mf.getD1Database('REAL_RECORDS_DB');
    await db.prepare(readFileSync(new URL('./real-records.sql', import.meta.url), 'utf8')).run();
    await mf.setOptions(options(origin, true, Number(address.port)));
    if ((await mf.ready).origin !== origin) throw new Error('Preview origin changed.');
    return { origin, token, scratch, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

function copyPreviewKey(token, scratch) {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  execFileSync(join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
    '-NoProfile', '-NonInteractive', '-Command',
    '$key = [Console]::In.ReadToEnd(); Microsoft.PowerShell.Management\\Set-Clipboard -Value $key'
  ], {
    input: token, stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true,
    env: { SystemRoot: systemRoot, WINDIR: systemRoot, TEMP: scratch, TMP: scratch }
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('Local production-screen preview: fictional data only, no deployment.');
    console.log('Run npm run preview:production on Windows; open http://127.0.0.1:8791/local-records.');
    console.log('A fresh temporary key is copied to your clipboard, never printed or read from existing credentials.');
    console.log('Ctrl+C stops the preview and removes its temporary records. Clear the clipboard afterward.');
    return;
  }
  if (args.length) throw new Error('Unsupported arguments.');
  if (process.platform !== 'win32') throw new Error('This clipboard launcher requires Windows.');
  const preview = await startManualPreview();
  try {
    copyPreviewKey(preview.token, preview.scratch);
  } catch {
    await preview.stop();
    throw new Error('Could not copy the temporary preview key.');
  }
  console.log('FICTIONAL LOCAL PREVIEW ONLY. The production-screen wording does not make these real records.');
  console.log(`Open ${preview.origin}/local-records and paste the temporary key from your clipboard.`);
  console.log('No production service is activated. Records are temporary; restart creates an empty store and a new key.');
  console.log("Stop with Ctrl+C. Afterward clear the clipboard with: Set-Clipboard -Value ''");
  const shutdown = () => {
    preview.stop().catch(() => {
      console.error('Preview cleanup failed; no credential details were printed.');
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message === 'Unsupported arguments.' ? error.message
      : 'Could not start the isolated preview. Check that port 8791 is free and local dependencies are available.');
    process.exitCode = 1;
  });
}
