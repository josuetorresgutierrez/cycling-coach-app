import test from 'node:test';
import assert from 'node:assert/strict';
import configure from '../real-service/cloudflare.config.ts';

const names = ['COACH_LOCAL_RECORDS', 'COACH_RECORDS_ACCOUNT_ID',
  'COACH_RECORDS_DATABASE_ID', 'COACH_RECORDS_ORIGIN'];
const fictional = {
  COACH_LOCAL_RECORDS: 'true',
  COACH_RECORDS_ACCOUNT_ID: '1234567890abcdef1234567890abcdef',
  COACH_RECORDS_DATABASE_ID: '12345678-1234-4234-8234-123456789abc',
  COACH_RECORDS_ORIGIN: 'https://records.offline-fixture.net'
};
function withEnvironment(values, run) {
  const saved = names.map(name => [name, process.env[name]]);
  try {
    for (const name of names) {
      if (values[name] === undefined) delete process.env[name];
      else process.env[name] = values[name];
    }
    return run();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
const config = (mode = 'records-deployment', isPreview = false) => configure({ mode, isPreview });

const productionOrigin = 'https://cycling-coach-records.josueypatri.workers.dev';
test('production preparation: selected origin stays isolated and disabled', () => {
  withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: productionOrigin }, () => {
    const result = config('records-production-preparation');
    assert.equal(result.accountId, fictional.COACH_RECORDS_ACCOUNT_ID);
    assert.equal(result.worker.name, 'cycling-coach-records');
    assert.equal(result.worker.workersDev, false);
    assert.equal(result.worker.previewUrls, false);
    assert.equal(result.worker.assets.runWorkerFirst, true);
    assert.deepEqual(result.worker.env.APP_ORIGIN, { type: 'text', value: productionOrigin });
    assert.deepEqual(result.worker.env.REAL_RECORDS_DB,
      { type: 'd1', id: fictional.COACH_RECORDS_DATABASE_ID, name: 'cycling-coach-records-db' });
    assert.deepEqual(result.worker.env.REAL_RECORDS_TOKEN, { type: 'secret' });
    assert.deepEqual(result.worker.env.RECORDS_UI, { type: 'text', value: 'production-preparation' });
    assert.deepEqual(Object.keys(result.worker.env).sort(),
      ['APP_ORIGIN', 'ASSETS', 'REAL_RECORDS_DB', 'REAL_RECORDS_TOKEN', 'RECORDS_UI']);
  });
});

test('production preparation: RECORDS_UI marker is absent in every other mode', () => {
  withEnvironment(fictional, () => {
    const deployment = config('records-deployment');
    assert.deepEqual(Object.keys(deployment.worker.env).sort(),
      ['APP_ORIGIN', 'ASSETS', 'REAL_RECORDS_DB', 'REAL_RECORDS_TOKEN']);
    assert.equal('RECORDS_UI' in deployment.worker.env, false);
  });
  withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: 'https://cycling-coach-records-test.fixture.workers.dev' }, () => {
    const testing = config('records-test');
    assert.deepEqual(Object.keys(testing.worker.env).sort(),
      ['APP_ORIGIN', 'ASSETS', 'ENABLE_REAL_RECORDS', 'REAL_RECORDS_DB', 'REAL_RECORDS_TOKEN']);
    assert.equal('RECORDS_UI' in testing.worker.env, false);
  });
  withEnvironment(fictional, () => {
    const development = config('development');
    assert.deepEqual(Object.keys(development.worker.env).sort(),
      ['APP_ORIGIN', 'ASSETS', 'ENABLE_REAL_RECORDS', 'REAL_RECORDS_DB', 'REAL_RECORDS_TOKEN']);
    assert.equal('RECORDS_UI' in development.worker.env, false);
  });
});
test('production preparation: other destinations, previews and missing identifiers fail closed', () => {
  for (const origin of [fictional.COACH_RECORDS_ORIGIN,
    'https://cycling-coach-records-test.josueypatri.workers.dev',
    'https://cycling-coach-records.other.workers.dev', `${productionOrigin}/`]) {
    withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: origin }, () =>
      assert.throws(() => config('records-production-preparation')));
  }
  for (const name of names.slice(1)) {
    withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: productionOrigin, [name]: undefined }, () =>
      assert.throws(() => config('records-production-preparation')));
  }
  withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: productionOrigin }, () =>
    assert.throws(() => config('records-production-preparation', true), /preview/i));
});

test('deployment config: explicit IDs and HTTPS origin declare isolated but disabled resources', () => {
  withEnvironment(fictional, () => {
    const result = config();
    assert.equal(result.accountId, fictional.COACH_RECORDS_ACCOUNT_ID);
    assert.equal(result.worker.name, 'cycling-coach-records');
    assert.equal(result.worker.entrypoint, './worker.mjs');
    assert.equal(result.worker.workersDev, false);
    assert.equal(result.worker.previewUrls, false);
    assert.equal(result.worker.assets.runWorkerFirst, true);
    assert.equal(result.worker.observability.enabled, true);
    assert.equal(result.worker.observability.traces.enabled, true);
    assert.deepEqual(Object.keys(result.worker.env).sort(),
      ['APP_ORIGIN', 'ASSETS', 'REAL_RECORDS_DB', 'REAL_RECORDS_TOKEN']);
    assert.deepEqual(result.worker.env.APP_ORIGIN, { type: 'text', value: fictional.COACH_RECORDS_ORIGIN });
    assert.deepEqual(result.worker.env.REAL_RECORDS_DB,
      { type: 'd1', id: fictional.COACH_RECORDS_DATABASE_ID, name: 'cycling-coach-records-db' });
    assert.deepEqual(result.worker.env.REAL_RECORDS_TOKEN, { type: 'secret' });
  });
});
test('deployment config: missing or placeholder identifiers and origin fail without disclosing values', () => {
  for (const name of names.slice(1)) {
    for (const value of [undefined, '', ' ', 'configure-before-deployment']) {
      withEnvironment({ ...fictional, [name]: value }, () => {
        assert.throws(() => config(), error => error.message.includes(name) &&
          (!value?.trim() || !error.message.includes(value)));
      });
    }
  }
  for (const [name, value] of [
    ['COACH_RECORDS_ACCOUNT_ID', '0'.repeat(32)],
    ['COACH_RECORDS_DATABASE_ID', '00000000-0000-0000-0000-000000000000']
  ]) withEnvironment({ ...fictional, [name]: value }, () => assert.throws(() => config()));
});
test('deployment config: invalid, noncanonical and reserved origins fail closed', () => {
  for (const origin of ['http://records.offline-fixture.net',
    'https://records.offline-fixture.net/', 'https://records.offline-fixture.net/path',
    'https://user:pass@records.offline-fixture.net', 'https://records.offline-fixture.net?x=1',
    'https://records.offline-fixture.net#fragment', 'https://RECORDS.offline-fixture.net',
    'https://configure-before-deployment.invalid', 'https://records.example',
    'https://example.com', 'https://localhost', 'https://records.localhost',
    'https://127.0.0.1', 'https://[::1]']) {
    withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: origin }, () =>
      assert.throws(() => config(), { message: 'COACH_RECORDS_ORIGIN must be an explicit canonical public HTTPS origin.' }));
  }
  withEnvironment(fictional, () =>
    assert.throws(() => config('records-deployment', true), /preview/i));
});
test('deployment config: default builds still omit account, real bindings and activation', () => {
  withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: 'not-an-origin' }, () => {
    for (const mode of [undefined, 'production', 'records-deployment-typo']) {
      const result = configure({ mode, isPreview: false });
      assert.equal('accountId' in result, false);
      assert.equal(result.worker.name, 'cycling-coach-real-records-preparation');
      assert.deepEqual(Object.keys(result.worker.env).sort(), ['APP_ORIGIN', 'ASSETS']);
      assert.deepEqual(result.worker.env.APP_ORIGIN,
        { type: 'text', value: 'https://configure-before-deployment.invalid' });
    }
  });
});
test('deployment config: existing local opt-in keeps its own database and port 8790', () => {
  withEnvironment(fictional, () => {
    const result = config('development');
    assert.equal('accountId' in result, false);
    assert.equal(result.worker.name, 'cycling-coach-real-records-preparation');
    assert.deepEqual(result.worker.env.APP_ORIGIN, { type: 'text', value: 'http://127.0.0.1:8790' });
    assert.deepEqual(result.worker.env.REAL_RECORDS_DB, { type: 'd1', name: 'cycling-coach-real-records-local-db' });
    assert.deepEqual(result.worker.env.ENABLE_REAL_RECORDS, { type: 'text', value: 'true' });
  });
  withEnvironment({ COACH_LOCAL_RECORDS: 'TRUE' }, () =>
    assert.deepEqual(Object.keys(config('development').worker.env).sort(), ['APP_ORIGIN', 'ASSETS']));
});
test('deployment config: non-DNS hostname labels fail closed', () => {
  for (const origin of [
    'https://records_bad.domain.net',
    'https://records..domain.net',
    'https://-records.domain.net',
    'https://records-.domain.net',
    `https://${'a'.repeat(64)}.domain.net`,
    `https://${Array(4).fill('a'.repeat(63)).join('.')}`
  ]) {
    withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: origin }, () =>
      assert.throws(() => config(), {
        message: 'COACH_RECORDS_ORIGIN must be an explicit canonical public HTTPS origin.'
      }));
  }
});
test('test deployment: fixed test resources alone enable records and the public test URL', () => {
  const origin = 'https://cycling-coach-records-test.fixture.workers.dev';
  withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: origin }, () => {
    const result = config('records-test');
    assert.equal(result.accountId, fictional.COACH_RECORDS_ACCOUNT_ID);
    assert.equal(result.worker.name, 'cycling-coach-records-test');
    assert.equal(result.worker.workersDev, true);
    assert.equal(result.worker.previewUrls, false);
    assert.equal(result.worker.assets.runWorkerFirst, true);
    assert.deepEqual(result.worker.env.APP_ORIGIN, { type: 'text', value: origin });
    assert.deepEqual(result.worker.env.REAL_RECORDS_DB,
      { type: 'd1', id: fictional.COACH_RECORDS_DATABASE_ID, name: 'cycling-coach-records-test-db' });
    assert.deepEqual(result.worker.env.REAL_RECORDS_TOKEN, { type: 'secret' });
    assert.deepEqual(result.worker.env.ENABLE_REAL_RECORDS, { type: 'text', value: 'true' });
    assert.deepEqual(Object.keys(result.worker.env).sort(),
      ['APP_ORIGIN', 'ASSETS', 'ENABLE_REAL_RECORDS', 'REAL_RECORDS_DB', 'REAL_RECORDS_TOKEN']);
  });
});
test('test deployment: missing identifiers, other destinations and previews fail closed', () => {
  const testOrigin = 'https://cycling-coach-records-test.fixture.workers.dev';
  for (const name of names.slice(1)) {
    withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: testOrigin, [name]: undefined }, () =>
      assert.throws(() => config('records-test')));
  }
  for (const origin of [fictional.COACH_RECORDS_ORIGIN,
    'https://cycling-coach-records.fixture.workers.dev',
    'https://cycling-coach-records-test.fixture.extra.workers.dev',
    'https://cycling-coach-records-test.fixture.workers.dev:8443']) {
    withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: origin }, () =>
      assert.throws(() => config('records-test')));
  }
  withEnvironment({ ...fictional, COACH_RECORDS_ORIGIN: testOrigin }, () =>
    assert.throws(() => config('records-test', true), /preview/i));
});
