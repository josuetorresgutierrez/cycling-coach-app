import { createQueue, recordAcknowledgement } from './queue.mjs';

const $ = id => document.getElementById(id);
let token = '';
let queue;
let displayed;
let generation = 0;
let session = 0;
const status = message => { $('status').textContent = message; };
const localTime = value => new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Atlantic/Canary', hour: '2-digit', minute: '2-digit'
}).format(new Date(value));
function list(id, values) {
  $(id).replaceChildren(...values.map(value => {
    const item = document.createElement('li');
    item.textContent = value;
    return item;
  }));
}
function pending() {
  const entries = queue.pending();
  list('pending', entries.map(item => `${item.body.date} · ${item.path === '/api/meals' ? 'Comida' : 'Descanso'} · sin confirmar`));
  $('retry').disabled = entries.length === 0;
}
async function request(path, body, credential = token) {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(8000), cache: 'no-store', redirect: 'error'
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? `Error HTTP ${response.status}`);
  return data;
}
function render(data) {
  displayed = data;
  $('freshness').textContent = `${data.date} · última consulta ${localTime(data.fetchedAt)} (Canarias) · origen ${data.source ?? 'sin copia del plan'} · revisión ${data.revision ?? 'sin dato'} · copia preparada ${data.updatedAt ?? 'sin fecha'}`;
  list('sessions', data.sessions.length ? data.sessions.map(s =>
    `${localTime(s.start)} · ${s.durationMinutes} min · ${s.intensity} · aprobado · ${s.objective}`
  ) : ['No hay sesiones en la copia disponible. No significa descanso.']);
  $('guidance').replaceChildren();
  for (const value of data.guidance ? Object.values(data.guidance) : ['No hay orientación preparada para esta fecha.']) {
    const p = document.createElement('p'); p.textContent = value; $('guidance').append(p);
  }
  const labels = { meal: 'comida registrada', readiness: 'descanso registrado', 'approved-plan': 'copia del plan aprobado', 'prepared-guidance': 'orientación preparada' };
  $('missing').textContent = data.missing.length ? data.missing.map(key => labels[key] ?? key).join(', ') : 'Sin ausencias en los campos de este prototipo.';
  list('records', data.records.length ? data.records.map(row => {
    const p = row.payload;
    const description = row.kind === 'meal'
      ? `${p.time} · ${p.description}${p.quantity ? ` · ${p.quantity}` : ''}`
      : `Sueño: ${p.sleepHours === undefined ? 'sin dato' : `${p.sleepHours} h`} · fatiga: ${p.fatigue === undefined ? 'sin dato' : `${p.fatigue}/5`}${p.note ? ` · ${p.note}` : ''}`;
    return `${row.kind === 'meal' ? 'Comida consumida' : 'Descanso'} · ${description} · confirmado · origen móvil`;
  }) : ['Todavía no hay registros confirmados.']);
}
function stale(error) {
  const reason = error instanceof TypeError || error.name === 'TimeoutError'
    ? 'No se pudo contactar con el servicio' : error.message;
  status(`${displayed ? 'Datos anteriores: no actualizados. ' : 'Sin datos actualizados. '}${reason}. Los envíos sin respuesta siguen pendientes.`);
}
async function refresh() {
  const current = ++generation;
  try {
    const data = await request(`/api/day${$('date').value ? `?date=${encodeURIComponent($('date').value)}` : ''}`);
    if (current !== generation || !token) return;
    $('date').value = data.date;
    render(data);
    status('Consulta actualizada. Los pendientes no cuentan como guardados.');
  } catch (error) { if (current === generation) stale(error); }
}
async function flush() {
  const current = session;
  const activeQueue = queue;
  const credential = token;
  $('retry').disabled = true;
  try {
    await activeQueue.flush(item => {
      if (current !== session) throw new Error('La conexión ha cambiado; conserva el envío pendiente.');
      return request(item.path, item.body, credential).then(recordAcknowledgement);
    });
    if (current !== session) return;
    status('Guardado confirmado por el servidor.');
    await refresh();
  } catch (error) { if (current === session) stale(error); }
  finally { if (current === session && activeQueue === queue) pending(); }
}
$('login').addEventListener('submit', async event => {
  event.preventDefault();
  const current = ++session;
  generation++;
  const credential = $('token').value;
  token = credential;
  $('token').value = '';
  try {
    const data = await request('/api/day', undefined, credential);
    if (current !== session) return;
    queue = createQueue(sessionStorage);
    $('login').hidden = true; $('workspace').hidden = false;
    $('date').value = data.date; render(data); pending();
    status('Conectado al simulador. Solo datos ficticios.');
  } catch (error) { if (current === session) { token = ''; stale(error); } }
});
for (const [id, path] of [['meal', '/api/meals'], ['readiness', '/api/readiness']]) {
  $(id).addEventListener('submit', async event => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const payload = { date: $('date').value };
    for (const [key, value] of Object.entries(fields)) {
      if (value.trim()) payload[key] = ['sleepHours', 'fatigue'].includes(key) ? Number(value) : value.trim();
    }
    if (id === 'readiness' && Object.keys(payload).length === 1) { status('Completa al menos un dato de descanso.'); return; }
    try {
      queue.enqueue(path, payload);
      event.currentTarget.reset();
      pending(); status('Envío pendiente; todavía no está confirmado.');
      await flush();
    } catch (error) { stale(error); }
  });
}
$('date').addEventListener('change', refresh);
$('refresh').addEventListener('click', refresh);
$('retry').addEventListener('click', flush);
$('logout').addEventListener('click', () => {
  generation++; session++; token = ''; displayed = undefined; queue = undefined;
  $('workspace').hidden = true; $('login').hidden = false;
  for (const id of ['sessions', 'guidance', 'records', 'pending']) $(id).replaceChildren();
  $('freshness').textContent = ''; $('missing').textContent = '';
  status('Desconectado. Los pendientes ficticios se conservan, pero no se enviarán sin conectar.');
});
window.addEventListener('offline', () => stale(new Error('Sin conexión')));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {
  status('No se pudo preparar la pantalla sin conexión. Puedes usarla mientras el servicio esté disponible.');
});
