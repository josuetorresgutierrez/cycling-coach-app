import { bindings, defineConfig } from 'cf/config';

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'cycling-coach-real-records-preparation',
    entrypoint: './worker.mjs',
    compatibilityDate: '2026-12-26',
    workersDev: false,
    previewUrls: false,
    assets: { runWorkerFirst: true },
    observability: { enabled: true, traces: { enabled: true } },
    env: {
      ASSETS: bindings.assets(),
      APP_ORIGIN: bindings.text(mode === 'development'
        ? 'http://127.0.0.1:8790' : 'https://configure-before-deployment.invalid'),
      ...(mode === 'development' && process.env.COACH_LOCAL_RECORDS === 'true' ? {
        ENABLE_REAL_RECORDS: bindings.text('true'),
        REAL_RECORDS_DB: bindings.d1({ name: 'cycling-coach-real-records-local-db' }),
        REAL_RECORDS_TOKEN: bindings.secret()
      } : {})
    }
  }
}));
