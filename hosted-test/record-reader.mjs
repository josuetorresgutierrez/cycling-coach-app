import { canaryDay, normalize, validDate } from './domain.mjs';
export const MAX_BODY_BYTES = 1048576;
export class ReaderError extends Error {}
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
async function boundedText(response, label) {
  const reader = response.body?.getReader();
  if (!reader) throw new ReaderError(`${label} response unavailable.`);
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new ReaderError(`${label} response exceeds the reader limit.`);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
// Callers own destination and transport policy; this core only reads and validates.
export async function readRecordSnapshot({ origin, date = canaryDay(new Date()), token, fetchImpl, label, credentialMessage }) {
  try {
    try { validDate(date); } catch { throw new ReaderError('Use a valid YYYY-MM-DD date.'); }
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
      throw new ReaderError(credentialMessage);
    }
    const url = new URL('/api/real/day', origin);
    url.searchParams.set('date', date);
    const response = await fetchImpl(url, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.status !== 200 || (response.url && response.url !== url.href) ||
        response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      await response.body?.cancel();
      throw new ReaderError(`Unexpected ${label.toLowerCase()} response status, destination or type.`);
    }
    const raw = await boundedText(response, label);
    const data = JSON.parse(raw);
    if (raw.includes(token) || JSON.stringify(data).includes(token)) throw new ReaderError('Sensitive response withheld.');
    if (!validSnapshot(data, date)) throw new ReaderError(`Unexpected ${label.toLowerCase()} record provenance.`);
    return { readOnly: true, imported: false, preparationOnly: true, source: origin, snapshot: data };
  } catch (error) {
    if (error instanceof ReaderError) throw error;
    throw new ReaderError(`${label} reader unavailable; no data was written.`);
  }
}
