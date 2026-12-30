import { fileURLToPath } from 'node:url';
import { ReaderError, readRecordSnapshot } from './record-reader.mjs';
export { MAX_BODY_BYTES } from './record-reader.mjs';
export const LOCAL_ORIGIN = 'http://127.0.0.1:8789';

export async function readLocalRecords({ date, token, fetchImpl = fetch } = {}) {
  return readRecordSnapshot({ origin: LOCAL_ORIGIN, date, token, fetchImpl, label: 'Local',
    credentialMessage: 'A valid local preparation credential is required.' });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const usage = 'Usage: node read-local-records.mjs [YYYY-MM-DD]\nUses COACH_LOCAL_RECORDS_TOKEN and fixed loopback port8789. GET only; preparation only; no imports or writes.';
  if (args.length === 1 && args[0] === '--help') console.log(usage);
  else {
    try {
      if (args.length > 1 || args[0]?.startsWith('-')) throw new ReaderError(usage);
      console.log(JSON.stringify(await readLocalRecords({ date: args[0], token: process.env.COACH_LOCAL_RECORDS_TOKEN }), null, 2));
    } catch (error) {
      console.error(error instanceof ReaderError ? error.message : 'Local reader unavailable.');
      process.exitCode = 1;
    }
  }
}
