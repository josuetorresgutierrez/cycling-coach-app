import { fileURLToPath } from 'node:url';
import { canaryDay, validDate } from './domain.mjs';
export const HOSTED_ORIGIN = 'https://cycling-coach-fictional-test.josueypatri.workers.dev';
export const MAX_BODY_BYTES = 1048576;
class ReaderError extends Error {}
async function boundedText(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new ReaderError('Hosted response unavailable.');
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new ReaderError('Hosted response exceeds the reader limit.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
export async function readHostedDay({ date = canaryDay(new Date()), token, fetchImpl = fetch } = {}) {
  try {
    try { validDate(date); } catch { throw new ReaderError('Use a valid YYYY-MM-DD date.'); }
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
      throw new ReaderError('A valid private trial credential is required.');
    }
    const url = new URL('/api/day', HOSTED_ORIGIN);
    url.searchParams.set('date', date);
    const response = await fetchImpl(url, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new ReaderError(`Hosted reader returned HTTP ${response.status}.`);
    }
    if (response.url && response.url !== url.href) throw new ReaderError('Unexpected hosted response destination.');
    if (response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      throw new ReaderError('Hosted response must be JSON.');
    }
    const raw = await boundedText(response);
    const data = JSON.parse(raw);
    if (raw.includes(token) || JSON.stringify(data).includes(token)) throw new ReaderError('Sensitive response withheld.');
    if (!data || data.synthetic !== true || data.timezone !== 'Atlantic/Canary' || data.date !== date ||
        !['synthetic-fixture', null].includes(data.source) || !Array.isArray(data.sessions) ||
        !data.sessions.every(session => session?.status === 'approved') || !Array.isArray(data.records) ||
        !data.records.every(record => record?.origin === 'mobile' &&
          ['meal', 'readiness'].includes(record.kind) && record.payload?.date === date)) {
      throw new ReaderError('Unexpected fictional snapshot provenance.');
    }
    return { readOnly: true, source: HOSTED_ORIGIN, snapshot: data };
  } catch (error) {
    if (error instanceof ReaderError) throw error;
    throw new ReaderError('Hosted reader unavailable; no data was written.');
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const usage = 'Usage: node read-day.mjs [YYYY-MM-DD]\nUses COACH_HOSTED_TOKEN and the fixed fictional HTTPS trial. GET only; no local imports or writes.';
  if (args.length === 1 && args[0] === '--help') console.log(usage);
  else {
    try {
      if (args.length > 1 || args[0]?.startsWith('-')) throw new ReaderError(usage);
      console.log(JSON.stringify(await readHostedDay({ date: args[0], token: process.env.COACH_HOSTED_TOKEN }), null, 2));
    } catch (error) {
      console.error(error instanceof ReaderError ? error.message : 'Hosted reader unavailable.');
      process.exitCode = 1;
    }
  }
}
