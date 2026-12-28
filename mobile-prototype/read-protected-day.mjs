import { fileURLToPath } from 'node:url';
export const PROTOTYPE_ORIGIN = 'http://127.0.0.1:8788';
const LIMIT = 1048576;
export async function readProtectedDay({ date, token, fetchImpl = fetch } = {}) {
  try {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) ||
        new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date ||
        typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) throw Error();
    const url = new URL('/api/day', PROTOTYPE_ORIGIN);
    url.searchParams.set('date', date);
    const response = await fetchImpl(url, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.status !== 200 || (response.url && response.url !== url.href) ||
        response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      await response.body?.cancel();
      throw Error();
    }
    const reader = response.body?.getReader();
    if (!reader) throw Error();
    let length = 0;
    const chunks = [];
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > LIMIT) { await reader.cancel(); throw Error(); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const data = JSON.parse(raw);
    if (raw.includes(token) || JSON.stringify(data).includes(token) ||
        data?.synthetic !== true || data.timezone !== 'Atlantic/Canary' || data.date !== date ||
        !['synthetic-fixture', null].includes(data.source) || !Array.isArray(data.sessions) ||
        !data.sessions.every(row => row?.status === 'approved') || !Array.isArray(data.records) ||
        !data.records.every(row => row?.origin === 'mobile' &&
          ['meal', 'readiness'].includes(row.kind) && row.payload?.date === date)) throw Error();
    return { readOnly: true, imported: false, source: PROTOTYPE_ORIGIN, snapshot: data };
  } catch {
    throw new Error('Protected prototype reader unavailable; no data was written.');
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw Error();
    console.log(JSON.stringify(await readProtectedDay({
      date: process.argv[2], token: process.env.COACH_PROTOTYPE_TOKEN
    })));
  } catch {
    console.error('Protected prototype reader unavailable; no data was written.');
    process.exitCode = 1;
  }
}
