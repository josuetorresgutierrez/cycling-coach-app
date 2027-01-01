const contexts = {
  synthetic: { key: 'coach-synthetic-pending-v1', paths: ['/api/meals', '/api/readiness'] },
  real: { key: 'coach-real-local-pending-v1', paths: ['/api/real/meals', '/api/real/readiness'] }
};
export function recordAcknowledgement(response) {
  if (response && typeof response === 'object' && Object.hasOwn(response, 'record')) return response.record;
  return response;
}
export function createQueue(storage, context = 'synthetic') {
  if (!Object.hasOwn(contexts, context)) throw new Error('Contexto de cola no válido.');
  const { key, paths } = contexts[context];
  const read = () => {
    const saved = storage.getItem(key);
    const items = saved ? JSON.parse(saved) : [];
    if (!Array.isArray(items) || items.some(item =>
      !paths.includes(item?.path) ||
      typeof item.body?.requestId !== 'string')) throw new Error('Cola local no válida; conserva el contenido para revisarlo.');
    return items;
  };
  read();
  let active;
  const commit = next => storage.setItem(key, JSON.stringify(next));
  return {
    pending: () => read(),
    discard() {
      if (active) throw new Error('Hay un envío en curso. Espera a que termine.');
      read();
      commit([]);
    },
    enqueue(path, payload) {
      const items = read();
      if (!paths.includes(path)) throw new Error('Operación no disponible.');
      if (items.some(item => item.path === path)) throw new Error('Hay un envío pendiente de este formulario. Reintenta primero.');
      const item = { path, body: { ...structuredClone(payload), requestId: crypto.randomUUID() } };
      commit([...items, item]);
    },
    flush(send) {
      if (active) return active;
      active = (async () => {
        // A retired connection may acknowledge only its original batch.
        const batch = read().map(item => item.body.requestId);
        for (const id of batch) {
          const item = read().find(entry => entry.body.requestId === id);
          if (!item) continue;
          const acknowledgement = await send(item);
          if (typeof acknowledgement?.id !== 'string' || !acknowledgement.id) throw new Error('Sin confirmación del servidor.');
          // Merge against current storage; a new connection may have queued data.
          commit(read().filter(entry => entry.body.requestId !== id));
        }
      })().finally(() => { active = undefined; });
      return active;
    }
  };
}
