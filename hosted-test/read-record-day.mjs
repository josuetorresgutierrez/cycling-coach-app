import { pathToFileURL } from 'node:url';
import { validDate } from './domain.mjs';
import { readServiceRecords } from './read-service-records.mjs';

const SERVICE_ORIGIN = 'https://cycling-coach-records.josueypatri.workers.dev';
const failure = 'Record production reader unavailable; no data was written.\n';

export async function readRecordDay({ date, token, fetchImpl } = {}) {
  validDate(date);
  return readServiceRecords({ origin: SERVICE_ORIGIN, date, token, fetchImpl });
}

export async function runRecordCli(args, { token, fetchImpl, writeOut, writeError }) {
  try {
    if (args.length === 1 && args[0] === '--help') {
      writeOut('Usage: read-record-day.mjs YYYY-MM-DD\nGET only; fixed production service; no import or plan changes. Use the approved PowerShell wrapper.\n');
      return 0;
    }
    if (args.length !== 1) throw new Error('Explicit date required.');
    const result = await readRecordDay({ date: args[0], token, fetchImpl });
    writeOut(`${JSON.stringify(result)}\n`);
    return 0;
  } catch {
    writeError(failure);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = process.env.COACH_PRODUCTION_RECORDS_TOKEN;
  delete process.env.COACH_PRODUCTION_RECORDS_TOKEN;
  process.exitCode = await runRecordCli(process.argv.slice(2), {
    token, fetchImpl: globalThis.fetch,
    writeOut: text => process.stdout.write(text),
    writeError: text => process.stderr.write(text)
  });
}
