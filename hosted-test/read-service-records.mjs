import { ReaderError, readRecordSnapshot } from './record-reader.mjs';

// Programmatic preparation only: no CLI, environment lookup or default network transport.
export async function readServiceRecords({ origin, date, token, fetchImpl } = {}) {
  let destination;
  try { destination = new URL(origin); } catch {}
  if (typeof origin !== 'string' || !destination || destination.protocol !== 'https:' ||
      destination.username || destination.password || destination.origin !== origin) {
    throw new ReaderError('An explicit canonical HTTPS service origin is required.');
  }
  if (typeof fetchImpl !== 'function') {
    throw new ReaderError('An explicit preparation transport is required.');
  }
  return readRecordSnapshot({ origin, date, token, fetchImpl, label: 'Service',
    credentialMessage: 'A valid dedicated service credential is required.' });
}
