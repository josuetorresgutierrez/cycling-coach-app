import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export const canaryDay = date => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Atlantic/Canary', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(date);

export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    fail(400, 'Fecha no válida.');
  }
  return value;
}

function text(value, max, required = false) {
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail(400, 'Texto no válido.');
  return value.trim();
}

function normalize(kind, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'Registro no válido.');
  const allowed = kind === 'meal'
    ? ['requestId', 'date', 'time', 'description', 'quantity']
    : ['requestId', 'date', 'sleepHours', 'fatigue', 'note'];
  if (Object.keys(input).some(key => !allowed.includes(key))) fail(400, 'Campo desconocido.');
  if (typeof input.requestId !== 'string' || !/^[\w-]{1,100}$/.test(input.requestId)) fail(400, 'requestId no válido.');
  const payload = { date: validDate(input.date) };
  if (kind === 'meal') {
    if (typeof input.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) fail(400, 'Hora no válida.');
    Object.assign(payload, { time: input.time, description: text(input.description, 1000, true) });
    if (input.quantity !== undefined) payload.quantity = text(input.quantity, 100);
  } else {
    if (input.sleepHours !== undefined) {
      if (typeof input.sleepHours !== 'number' || !Number.isFinite(input.sleepHours) || input.sleepHours < 0 || input.sleepHours > 24) fail(400, 'Sueño no válido.');
      payload.sleepHours = input.sleepHours;
    }
    if (input.fatigue !== undefined) {
      if (!Number.isInteger(input.fatigue) || input.fatigue < 1 || input.fatigue > 5) fail(400, 'Fatiga no válida.');
      payload.fatigue = input.fatigue;
    }
    if (input.note !== undefined) payload.note = text(input.note, 1000);
    if (Object.keys(payload).length === 1) fail(400, 'Indica al menos un dato de descanso.');
  }
  return { requestId: input.requestId, payload };
}

const decode = row => ({
  id: row.id, cursor: row.seq, kind: row.kind, origin: 'mobile',
  createdAt: row.created_at, payload: JSON.parse(row.payload)
});

export function createStore(database, now) {
  const db = new DatabaseSync(database);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS context (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS records (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      request_id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
      payload TEXT NOT NULL, created_at TEXT NOT NULL
    );`);
  const day = canaryDay(now());
  const fixture = {
    date: day, revision: 1, source: 'synthetic-fixture', updatedAt: now().toISOString(),
    sessions: [
      { id: 'demo-1', start: `${day}T16:30:00Z`, durationMinutes: 60, intensity: 'Suave', status: 'approved', objective: 'Ejemplo ficticio, no prescripción' },
      { id: 'demo-2', start: `${day}T19:00:00Z`, durationMinutes: 15, intensity: 'Muy suave', status: 'approved', objective: 'Segunda sesión ficticia' }
    ],
    guidance: {
      nutrition: 'Ejemplo preparado: registra tu comida; no es una pauta nutricional personalizada.',
      recovery: 'Ejemplo preparado: anota cómo descansaste; no es una recomendación médica.'
    }
  };
  db.prepare('INSERT OR IGNORE INTO context (id, body) VALUES (1, ?)').run(JSON.stringify(fixture));
  return {
    day(date) {
      validDate(date);
      const plan = JSON.parse(db.prepare('SELECT body FROM context WHERE id=1').get().body);
      const records = db.prepare('SELECT * FROM records ORDER BY seq').all().map(decode).filter(row => row.payload.date === date);
      const hasPlan = plan.date === date;
      return {
        synthetic: true, timezone: 'Atlantic/Canary', date,
        revision: hasPlan ? plan.revision : null, source: hasPlan ? plan.source : null,
        updatedAt: hasPlan ? plan.updatedAt : null, fetchedAt: now().toISOString(),
        sessions: hasPlan ? plan.sessions : [], guidance: hasPlan ? plan.guidance : null, records,
        missing: [...(hasPlan ? [] : ['approved-plan', 'prepared-guidance']),
          ...['meal', 'readiness'].filter(kind => !records.some(row => row.kind === kind))]
      };
    },
    changes(cursor) {
      const rows = db.prepare('SELECT * FROM records WHERE seq > ? ORDER BY seq LIMIT 100').all(cursor).map(decode);
      return { records: rows, nextCursor: rows.at(-1)?.cursor ?? cursor, hasMore: rows.length === 100 };
    },
    append(kind, input) {
      const { requestId, payload } = normalize(kind, input);
      const body = JSON.stringify(payload);
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = db.prepare('SELECT * FROM records WHERE request_id=?').get(requestId);
        if (existing) {
          if (existing.kind !== kind || existing.payload !== body) fail(409, 'La clave ya corresponde a otro contenido.');
          db.exec('COMMIT');
          return { replayed: true, record: decode(existing) };
        }
        db.prepare('INSERT INTO records (id, request_id, kind, payload, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(randomUUID(), requestId, kind, body, now().toISOString());
        const row = db.prepare('SELECT * FROM records WHERE request_id=?').get(requestId);
        db.exec('COMMIT');
        return { replayed: false, record: decode(row) };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close() { db.close(); }
  };
}
