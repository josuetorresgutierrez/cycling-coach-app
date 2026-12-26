import { bindings, defineConfig } from 'cf/config';

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'cycling-coach-fictional-test',
    entrypoint: './worker.mjs',
    compatibilityDate: '2026-12-26',
    workersDev: false,
    previewUrls: false,
    assets: { runWorkerFirst: true },
    observability: { enabled: true, traces: { enabled: true } },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({ name: 'cycling-coach-fictional-test-db' }),
      COACH_TOKEN: bindings.secret(),
      APP_ORIGIN: bindings.text(mode === 'development'
        ? 'http://127.0.0.1:8789' : 'https://configure-before-deployment.invalid')
    }
  }
}));
