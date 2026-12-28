import { fail, fixture, normalize, validDate } from './domain.mjs';

export function createStore(db, now = () => new Date(), namespace = 'synthetic') {
  if (!['synthetic', 'real'].includes(namespace)) fail(500, 'Almacén no disponible.');
  // Only internal constants select SQL identifiers; request data never does.
  const table = namespace === 'real' ? 'real_records' : 'records';
  const decode = row => ({
    id: row.id, cursor: row.seq, kind: row.kind, origin: namespace === 'real' ? 'athlete-input' : 'mobile',
    createdAt: row.created_at, payload: JSON.parse(row.payload)
  });
  const missing = rows => ['meal', 'readiness'].filter(kind => !rows.some(row => row.kind === kind));
  const seed = () => db.prepare('INSERT INTO context (id, body) VALUES (1, ?) ON CONFLICT(id) DO NOTHING')
    .bind(JSON.stringify(fixture(now())));
  return {
    async day(date) {
      validDate(date);
      if (namespace === 'real') {
        const result = await db.prepare(`SELECT * FROM ${table} WHERE json_extract(payload, '$.date')=? ORDER BY seq`).bind(date).all();
        const records = result.results.map(decode);
        return {
          synthetic: false, source: 'athlete-records', timezone: 'Atlantic/Canary',
          date, fetchedAt: now().toISOString(), records, missing: missing(records)
        };
      }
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
          ...missing(rows)]
      };
    },
    async changes(cursor) {
      const result = await db.prepare(`SELECT * FROM ${table} WHERE seq > ? ORDER BY seq LIMIT 100`).bind(cursor).all();
      const rows = result.results.map(decode);
      return { records: rows, nextCursor: rows.at(-1)?.cursor ?? cursor, hasMore: rows.length === 100 };
    },
    async append(kind, input) {
      const { requestId, payload } = normalize(kind, input);
      const body = JSON.stringify(payload);
      const id = crypto.randomUUID();
      // D1 executes the insert and lookup in one transaction. Never read-then-insert.
      // The SELECT guard also avoids advancing AUTOINCREMENT on replay/conflict.
      const results = await db.batch([
        ...(namespace === 'synthetic' ? [seed()] : []),
        db.prepare(`INSERT INTO ${table} (id, request_id, kind, payload, created_at) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE request_id=?) ON CONFLICT(request_id) DO NOTHING`)
          .bind(id, requestId, kind, body, now().toISOString(), requestId),
        db.prepare(`SELECT * FROM ${table} WHERE request_id=?`).bind(requestId)
      ]);
      const row = results.at(-1).results[0];
      if (row.kind !== kind || row.payload !== body) fail(409, 'La clave ya corresponde a otro contenido.');
      return { replayed: row.id !== id, record: decode(row) };
    }
  };
}
