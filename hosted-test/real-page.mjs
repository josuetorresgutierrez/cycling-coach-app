// Reuse the public form template, never athlete content. Fail closed on drift.
export function createRealHtml(template) {
  const changes = [
    ['src="/app.mjs"', 'src="/real-app.mjs"'],
    ['Mi día · Cycling Coach', 'Registros locales · Cycling Coach'],
    ['CYCLING COACH · PROTOTIPO LOCAL', 'CYCLING COACH · REGISTROS LOCALES'],
    ['<h1>Mi día</h1>', '<h1>Registros locales</h1>'],
    ['Solo datos ficticios. No es un plan deportivo ni nutricional personalizado. No introduzcas datos reales.',
      'Solo datos ficticios durante esta preparación local. Cola y almacén separados del simulador. No introduzcas datos reales.'],
    ['Clave temporal del simulador local', 'Clave temporal de la prueba local'],
    ['<section><h2>Entrenamiento aprobado</h2><ul id="sessions"></ul></section>', ''],
    ['<section><h2>Alimentación y recuperación preparadas</h2><div id="guidance"></div></section>', ''],
    ['Los pendientes ficticios se conservan en esta pestaña, incluso al recargarla.',
      'Esta cola local de prueba es independiente del simulador y se conserva en esta pestaña al recargarla.']
  ];
  for (const [before, after] of changes) {
    if (typeof template !== 'string' || !template.includes(before)) throw new Error('Plantilla local no disponible.');
    template = template.replace(before, after);
  }
  return template;
}
export const realClient = `
import { createQueue, recordAcknowledgement } from '/real-queue.mjs';
const el = id => document.getElementById(id);
let token = '', queue, session = 0, revision = 0, sending = 0;
const status = text => { el('status').textContent = text; };
function list(id, values) {
  el(id).replaceChildren(...values.map(text => {
    const item = document.createElement('li'); item.textContent = text; return item;
  }));
}
function pending() {
  const items = queue?.pending() ?? [];
  list('pending', items.map(item => item.body.date + ' · ' + (item.path.endsWith('/meals') ? 'Comida' : 'Descanso') + ' · sin confirmar'));
  el('retry').disabled = items.length === 0 || sending > 0;
  if (items.length) {
    const row = document.createElement('li'), button = document.createElement('button');
    button.type = 'button'; button.textContent = 'Descartar pendientes (' + items.length + ')';
    button.disabled = sending > 0;
    button.addEventListener('click', discardPending);
    row.append(button); el('pending').append(row);
  }
}
function discardPending() {
  if (!queue || !token || sending) return;
  const active = queue, connected = session;
  try {
    const count = active.pending().length;
    if (!count || !window.confirm('Se descartarán ' + count + ' envíos sin confirmar de esta pestaña. Esto no borra los registros que el servidor ya haya recibido. ¿Continuar?')) return;
    if (queue !== active || connected !== session || sending) return;
    active.discard(); pending();
    status('Pendientes descartados de esta pestaña. Los registros del servidor no se han borrado.');
  } catch {
    status('No se pudieron descartar los pendientes. Conserva esta pestaña para revisarlos.');
  }
}
const validRecord = (record, date) => record?.origin === 'athlete-input' &&
  typeof record.id === 'string' && record.id.length > 0 &&
  ['meal', 'readiness'].includes(record.kind) && record.payload?.date === date;
async function request(path, body, credential = token, expectedDate) {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(8000), cache: 'no-store', redirect: 'error'
  });
  if (!response.ok) throw new Error('Solicitud no confirmada.');
  const data = await response.json();
  if (body === undefined) {
    if (data.synthetic !== false || data.source !== 'athlete-records' || data.timezone !== 'Atlantic/Canary' ||
        !/^\\d{4}-\\d{2}-\\d{2}$/.test(data.date) || !Array.isArray(data.records) ||
        !Array.isArray(data.missing) || !data.records.every(row => validRecord(row, data.date)) ||
        (expectedDate !== undefined && data.date !== expectedDate)) throw new Error('Origen no válido.');
  } else if (!validRecord(data.record, body.date) ||
      data.record.kind !== (path.endsWith('/meals') ? 'meal' : 'readiness')) throw new Error('Confirmación no válida.');
  return data;
}
function render(data) {
  el('date').value = data.date;
  el('freshness').textContent = data.date + ' · Canarias · almacén local separado · consulta ' + data.fetchedAt;
  el('missing').textContent = data.missing.length ? 'Faltan registros. Un hueco no significa descanso.' : 'Sin ausencias en los campos consultados.';
  list('records', data.records.length ? data.records.map(row => {
    const p = row.payload;
    return row.kind === 'meal'
      ? 'Comida · ' + p.time + ' · ' + p.description + (p.quantity ? ' · ' + p.quantity : '') + ' · confirmado'
      : 'Descanso · sueño: ' + (p.sleepHours === undefined ? 'sin dato' : p.sleepHours + ' h') +
        ' · fatiga: ' + (p.fatigue === undefined ? 'sin dato' : p.fatigue + '/5') + (p.note ? ' · ' + p.note : '') + ' · confirmado';
  }) : ['No hay registros confirmados para esta fecha.']);
}
async function refresh() {
  const current = ++revision, connected = session;
  try {
    const date = el('date').value;
    const data = await request('/api/real/day?date=' + encodeURIComponent(date), undefined, token, date);
    if (current !== revision || connected !== session || !token) return;
    render(data); status('Consulta actualizada. Revisa los envíos pendientes.');
  } catch {
    if (current === revision && connected === session) {
      list('records', []); el('freshness').textContent = '';
      status('Sin datos actualizados. Los envíos sin confirmar siguen pendientes.');
    }
  }
}
async function flush() {
  if (!queue || !token) return;
  const connected = session, active = queue, credential = token;
  sending++; pending();
  try {
    await active.flush(async item => {
      if (connected !== session) throw new Error('Conexión retirada.');
      return recordAcknowledgement(await request(item.path, item.body, credential));
    });
    if (connected === session) await refresh();
  } catch {
    if (connected === session) status('No hay confirmación. Conserva los pendientes y reintenta.');
  } finally {
    sending--;
    if (queue && token) pending();
  }
}
el('login').addEventListener('submit', async event => {
  event.preventDefault();
  const connected = ++session, credential = el('token').value;
  revision++; token = credential; el('token').value = '';
  try {
    const data = await request('/api/real/day', undefined, credential);
    if (connected !== session) return;
    queue = createQueue(sessionStorage, 'real');
    render(data); pending(); el('login').hidden = true; el('workspace').hidden = false;
    status('Conectado a la preparación local. Solo datos ficticios.');
  } catch {
    if (connected === session) { token = ''; status('No se pudo conectar. No hay datos actuales ni confirmación de envíos.'); }
  }
});
for (const [id, path] of [['meal', '/api/real/meals'], ['readiness', '/api/real/readiness']]) {
  el(id).addEventListener('submit', async event => {
    event.preventDefault();
    if (!queue || !token) return;
    const body = { date: el('date').value };
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (value.trim()) body[key] = ['sleepHours', 'fatigue'].includes(key) ? Number(value) : value.trim();
    }
    if (id === 'readiness' && Object.keys(body).length === 1) { status('Completa al menos un dato de descanso.'); return; }
    try { queue.enqueue(path, body); event.currentTarget.reset(); pending(); await flush(); }
    catch { status('No se pudo preparar el envío. Conserva los pendientes.'); }
  });
}
el('refresh').addEventListener('click', refresh);
el('date').addEventListener('change', refresh);
el('retry').addEventListener('click', () => { if (queue && token) return flush(); });
function logout() {
  session++; revision++; token = ''; queue = undefined; el('token').value = '';
  el('workspace').hidden = true; el('login').hidden = false;
  for (const id of ['records', 'pending']) list(id, []);
  for (const id of ['freshness', 'missing']) el(id).textContent = '';
  el('meal').reset(); el('readiness').reset();
  status('Desconectado. Los pendientes de prueba permanecen en esta pestaña, sin enviarse.');
}
el('logout').addEventListener('click', logout);
window.addEventListener('pagehide', logout);
`;
