import { fail, fixture, normalize, validDate } from './domain.mjs';

const decode = row => ({
  id: row.id, cursor: row.seq, kind: row.kind, origin: 'mobile',
  createdAt: row.created_at, payload: JSON.parse(row.payload)
});
export function createStore(db, now = () => new Date()) {
  const seed = () => db.prepare('INSERT INTO context (id, body) VALUES (1, ?) ON CONFLICT(id) DO NOTHING')
    .bind(JSON.stringify(fixture(now())));
  return {
    async day(date) {
      validDate(date);
      const [, context, records] = await db.batch([
        seed(),
        db.prepare('SELECT body FROM context WHERE id=1'),
        db.prepare("SELECT * FROM records WHERE json_extract(payload, '$.date')=? ORDER BY seq").bind(date)
      ]);
      const plan = JSON.parse(context.results[0].body);
      const rows = records.results.map(decode);
      const hasPlan = plan.date === date;
      return {
        synthetic: true, timezone: 'Atlantic/Canary', date,
        revision: hasPlan ? plan.revision : null, source: hasPlan ? plan.source : null,
        updatedAt: hasPlan ? plan.updatedAt : null, fetchedAt: now().toISOString(),
        sessions: hasPlan ? plan.sessions : [], guidance: hasPlan ? plan.guidance : null, records: rows,
        missing: [...(hasPlan ? [] : ['approved-plan', 'prepared-guidance']),
          ...['meal', 'readiness'].filter(kind => !rows.some(row => row.kind === kind))]
      };
    },
    async changes(cursor) {
      const result = await db.prepare('SELECT * FROM records WHERE seq > ? ORDER BY seq LIMIT 100').bind(cursor).all();
      const rows = result.results.map(decode);
      return { records: rows, nextCursor: rows.at(-1)?.cursor ?? cursor, hasMore: rows.length === 100 };
    },
    async append(kind, input) {
      const { requestId, payload } = normalize(kind, input);
      const body = JSON.stringify(payload);
      const id = crypto.randomUUID();
      // D1 executes the insert and lookup in one transaction. Never read-then-insert.
      // The SELECT guard also avoids advancing AUTOINCREMENT on replay/conflict.
      const [, , selected] = await db.batch([
        seed(),
        db.prepare('INSERT INTO records (id, request_id, kind, payload, created_at) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM records WHERE request_id=?) ON CONFLICT(request_id) DO NOTHING')
          .bind(id, requestId, kind, body, now().toISOString(), requestId),
        db.prepare('SELECT * FROM records WHERE request_id=?').bind(requestId)
      ]);
      const row = selected.results[0];
      if (row.kind !== kind || row.payload !== body) fail(409, 'La clave ya corresponde a otro contenido.');
      return { replayed: row.id !== id, record: decode(row) };
    }
  };
}
