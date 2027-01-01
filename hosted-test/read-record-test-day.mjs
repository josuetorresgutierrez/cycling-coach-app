import { pathToFileURL } from 'node:url';
import { validDate } from './domain.mjs';
import { readServiceRecords } from './read-service-records.mjs';

const SERVICE_ORIGIN = 'https://cycling-coach-records-test.josueypatri.workers.dev';
const failure = 'Record test reader unavailable; no data was written.\n';

export async function readRecordTestDay({ date, token, fetchImpl } = {}) {
  validDate(date);
  return readServiceRecords({ origin: SERVICE_ORIGIN, date, token, fetchImpl });
}

export async function runRecordTestCli(args, { token, fetchImpl, writeOut, writeError }) {
  try {
    if (args.length === 1 && args[0] === '--help') {
      writeOut('Usage: read-record-test-day.mjs YYYY-MM-DD\nGET only; fixed fictional test service; no import or plan changes. Use the approved PowerShell wrapper.\n');
      return 0;
    }
    if (args.length !== 1) throw new Error('Explicit date required.');
    const result = await readRecordTestDay({ date: args[0], token, fetchImpl });
    writeOut(`${JSON.stringify(result)}\n`);
    return 0;
  } catch {
    writeError(failure);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = process.env.COACH_RECORD_TEST_TOKEN;
  delete process.env.COACH_RECORD_TEST_TOKEN;
  process.exitCode = await runRecordTestCli(process.argv.slice(2), {
    token, fetchImpl: globalThis.fetch,
    writeOut: text => process.stdout.write(text),
    writeError: text => process.stderr.write(text)
  });
}
