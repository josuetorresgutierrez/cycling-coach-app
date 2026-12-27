import { fileURLToPath } from 'node:url';
import { canaryDay, normalize, validDate } from './domain.mjs';
export const LOCAL_ORIGIN = 'http://127.0.0.1:8789';
export const MAX_BODY_BYTES = 1048576;
class ReaderError extends Error {}
const only = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => keys.includes(key));
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
function validSnapshot(data, date) {
  try {
    if (!only(data, ['synthetic', 'source', 'timezone', 'date', 'fetchedAt', 'records', 'missing']) ||
        data.synthetic !== false || data.source !== 'athlete-records' || data.timezone !== 'Atlantic/Canary' ||
        data.date !== date || !instant(data.fetchedAt) || !Array.isArray(data.records) || !Array.isArray(data.missing)) return false;
    const ids = new Set();
    let cursor = 0;
    for (const row of data.records) {
      if (!only(row, ['id', 'cursor', 'kind', 'origin', 'createdAt', 'payload']) ||
          row.origin !== 'athlete-input' || !['meal', 'readiness'].includes(row.kind) ||
          typeof row.id !== 'string' || !row.id.trim() || row.id.length > 100 || ids.has(row.id) ||
          !Number.isSafeInteger(row.cursor) || row.cursor <= cursor || !instant(row.createdAt) ||
          !row.payload || row.payload.date !== date) return false;
      const clean = normalize(row.kind, { ...row.payload, requestId: 'reader-validation' }).payload;
      if (Object.keys(clean).length !== Object.keys(row.payload).length ||
          Object.keys(clean).some(key => clean[key] !== row.payload[key])) return false;
      ids.add(row.id); cursor = row.cursor;
    }
    const missing = ['meal', 'readiness'].filter(kind => !data.records.some(row => row.kind === kind));
    return JSON.stringify(data.missing) === JSON.stringify(missing);
  } catch { return false; }
}
async function boundedText(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new ReaderError('Local response unavailable.');
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new ReaderError('Local response exceeds the reader limit.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
export async function readLocalRecords({ date = canaryDay(new Date()), token, fetchImpl = fetch } = {}) {
  try {
    try { validDate(date); } catch { throw new ReaderError('Use a valid YYYY-MM-DD date.'); }
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
      throw new ReaderError('A valid local preparation credential is required.');
    }
    const url = new URL('/api/real/day', LOCAL_ORIGIN);
    url.searchParams.set('date', date);
    const response = await fetchImpl(url, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.status !== 200 || (response.url && response.url !== url.href) ||
        response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      await response.body?.cancel();
      throw new ReaderError('Unexpected local response status, destination or type.');
    }
    const raw = await boundedText(response);
    const data = JSON.parse(raw);
    if (raw.includes(token) || JSON.stringify(data).includes(token)) throw new ReaderError('Sensitive response withheld.');
    if (!validSnapshot(data, date)) throw new ReaderError('Unexpected local record provenance.');
    return { readOnly: true, imported: false, preparationOnly: true, source: LOCAL_ORIGIN, snapshot: data };
  } catch (error) {
    if (error instanceof ReaderError) throw error;
    throw new ReaderError('Local reader unavailable; no data was written.');
  }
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
