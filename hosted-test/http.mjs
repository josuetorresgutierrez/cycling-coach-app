import { fail } from './domain.mjs';

export const headers = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
};
export const json = (body, status = 200) => Response.json(body, { status, headers });
export const validToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(value);
export async function sameCredential(provided, expected) {
  const encode = value => new TextEncoder().encode(value);
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', encode(provided)),
    crypto.subtle.digest('SHA-256', encode(expected))
  ]);
  return crypto.subtle.timingSafeEqual(providedHash, expectedHash);
}
export async function authorized(request, token) {
  return sameCredential(request.headers.get('Authorization') ?? '', `Bearer ${token}`);
}
export async function readJson(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    fail(415, 'Se requiere JSON.');
  }
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'JSON no válido.');
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 16384) {
        await reader.cancel();
        fail(413, 'Registro demasiado grande.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { fail(400, 'JSON no válido.'); }
}
export function checkOrigin(request, appOrigin) {
  let configured;
  try { configured = new URL(appOrigin); } catch { fail(503, 'Prueba no configurada.'); }
  if (configured.origin !== appOrigin ||
      (configured.protocol !== 'https:' && !(configured.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(configured.hostname)))) {
    fail(503, 'Prueba no configurada.');
  }
  const url = new URL(request.url);
  if (url.origin !== configured.origin) fail(403, 'Host no permitido.');
  if (request.headers.has('Origin') && request.headers.get('Origin') !== configured.origin) fail(403, 'Origen no permitido.');
  return url;
}
