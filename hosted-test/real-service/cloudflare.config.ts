import { bindings, defineConfig } from 'cf/config';
import { isIP } from 'node:net';

function requiredIdentifier(name: string, pattern: RegExp) {
  const value = process.env[name];
  if (!value || !pattern.test(value) || /^0+$/.test(value.replaceAll('-', ''))) {
    throw new Error(`${name} must be an explicit resource identifier.`);
  }
  return value;
}

function requiredOrigin() {
  const value = process.env.COACH_RECORDS_ORIGIN ?? '';
  let url: URL | undefined;
  try { url = new URL(value); } catch {}
  const host = url?.hostname ?? '';
  const dnsLabels = host.length <= 253 && host.split('.').every(label =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  const reserved = ['invalid', 'example', 'test', 'localhost', 'local',
    'example.com', 'example.net', 'example.org'];
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.origin !== value ||
      !host.includes('.') || !dnsLabels || isIP(host.replace(/^\[|\]$/g, '')) ||
      reserved.some(name => host === name || host.endsWith(`.${name}`))) {
    throw new Error('COACH_RECORDS_ORIGIN must be an explicit canonical public HTTPS origin.');
  }
  return value;
}

export default defineConfig(({ mode, isPreview }) => {
  const deployment = mode === 'records-deployment';
  const testing = mode === 'records-test';
  const preparingProduction = mode === 'records-production-preparation';
  const explicit = deployment || testing || preparingProduction;
  let accountId = '', databaseId = '', origin = '';
  if (explicit) {
    if (isPreview) throw new Error('Record deployment configuration does not support previews.');
    accountId = requiredIdentifier('COACH_RECORDS_ACCOUNT_ID', /^[0-9a-f]{32}$/i);
    databaseId = requiredIdentifier('COACH_RECORDS_DATABASE_ID', /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
    origin = requiredOrigin();
    if (preparingProduction && origin !== 'https://cycling-coach-records.josueypatri.workers.dev') {
      throw new Error('Production preparation origin must match the selected records Worker.');
    }
    if (testing && !/^https:\/\/cycling-coach-records-test\.[^.]+\.workers\.dev$/.test(origin)) {
      throw new Error('Test origin must match the dedicated test Worker on workers.dev.');
    }
  }
  return {
    ...(explicit ? { accountId } : {}),
    worker: {
      name: testing ? 'cycling-coach-records-test' : deployment || preparingProduction ? 'cycling-coach-records' : 'cycling-coach-real-records-preparation',
      entrypoint: './worker.mjs',
      compatibilityDate: '2026-12-26',
      workersDev: testing,
      previewUrls: false,
      assets: { runWorkerFirst: true },
      observability: { enabled: true, traces: { enabled: true } },
      env: {
        ASSETS: bindings.assets(),
        APP_ORIGIN: bindings.text(explicit ? origin : mode === 'development'
          ? 'http://127.0.0.1:8790' : 'https://configure-before-deployment.invalid'),
        ...(explicit ? {
          REAL_RECORDS_DB: bindings.d1({ id: databaseId, name: testing ? 'cycling-coach-records-test-db' : 'cycling-coach-records-db' }),
          REAL_RECORDS_TOKEN: bindings.secret(),
          ...(testing ? { ENABLE_REAL_RECORDS: bindings.text('true') } : {}),
          ...(preparingProduction ? { RECORDS_UI: bindings.text('production-preparation') } : {})
        } : mode === 'development' && process.env.COACH_LOCAL_RECORDS === 'true' ? {
          ENABLE_REAL_RECORDS: bindings.text('true'),
          REAL_RECORDS_DB: bindings.d1({ name: 'cycling-coach-real-records-local-db' }),
          REAL_RECORDS_TOKEN: bindings.secret()
        } : {})
      }
    }
  };
});
