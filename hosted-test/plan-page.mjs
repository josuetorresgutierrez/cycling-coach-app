// Public shell only. Athlete content is fetched after explicit sign-in.
export const planHtml = `<!doctype html>
<html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Copia parcial del plan</title><link rel="stylesheet" href="/style.css">
<body><main><h1>Copia del plan aprobado disponible</h1>
<p>Vista separada de los registros ficticios. El original local sigue siendo la fuente oficial.</p>
<p>Solo contiene lo ya aprobado y disponible. No completa ciclismo ni interpreta huecos como descanso.</p>
<form id="plan-login"><label>Clave privada <input id="plan-key" type="password" required autocomplete="off"></label>
<button id="plan-load">Consultar copia</button></form>
<button id="plan-clear" type="button">Cerrar y borrar de la pantalla</button>
<p id="plan-status" role="status">Sin consultar. No se guarda el plan ni la clave en este dispositivo.</p>
<section id="plan-content" hidden><h2 id="plan-title"></h2><p id="plan-meta"></p>
<p id="plan-scope"></p><h3>Sesiones aprobadas disponibles</h3><ul id="plan-sessions"></ul>
<h3>Pautas ya preparadas</h3><p id="plan-guidance"></p></section>
<p><a href="/">Volver al simulador: registros ficticios, no datos reales</a></p>
<script type="module" src="/plan-view.mjs"></script></main></body></html>`;

export const planClient = `
const el = id => document.getElementById(id);
let active;
function clear() {
  active?.abort(); active = undefined;
  el('plan-key').value = '';
  el('plan-content').hidden = true;
  for (const id of ['plan-title', 'plan-meta', 'plan-scope', 'plan-sessions', 'plan-guidance']) el(id).replaceChildren();
}
el('plan-clear').addEventListener('click', () => {
  clear(); el('plan-status').textContent = 'Copia retirada de la pantalla. Sin sesión guardada.';
});
window.addEventListener('pagehide', clear);
el('plan-login').addEventListener('submit', async event => {
  event.preventDefault();
  const credential = el('plan-key').value;
  clear();
  const controller = new AbortController(); active = controller;
  const timer = setTimeout(() => controller.abort(), 8000);
  el('plan-status').textContent = 'Consultando copia…';
  try {
    const response = await fetch('/api/approved-plan', {
      headers: { Authorization: 'Bearer ' + credential }, signal: controller.signal,
      cache: 'no-store', redirect: 'error'
    });
    if (!response.ok) throw new Error('Unavailable');
    const data = await response.json();
    if (active !== controller) return;
    if (data.synthetic !== false || data.source !== 'local-approved-plan-copy') throw new Error('Invalid source');
    const p = data.plan;
    el('plan-title').textContent = p.status === 'partially_approved' ? 'Plan incompleto: aprobación parcial' : 'Copia de lo aprobado';
    el('plan-meta').textContent = 'Semana ' + p.week_start + ' · ' + p.timezone + ' · versión ' + p.version +
      ' · aprobado ' + p.approved_at + ' · copia preparada ' + data.copiedAt;
    el('plan-scope').textContent = 'Alcance original: ' + p.approval_scope;
    for (const session of p.sessions) {
      const item = document.createElement('li');
      item.textContent = session.date + ' · ' + session.activity + ' · ' +
        (session.planned_duration_minutes === undefined ? 'Duración no registrada' : session.planned_duration_minutes + ' min') +
        ' · ' + (session.optional ? 'opcional' : 'aprobada') + ' · ' + session.purpose +
        ' · ' + (session.intensity?.description ?? 'Intensidad no registrada') +
        (session.exercises ? ' · ' + session.exercises.join('; ') : '');
      el('plan-sessions').append(item);
    }
    if (!p.sessions.length) el('plan-sessions').textContent = 'Sin sesiones registradas. No significa descanso.';
    el('plan-guidance').textContent = p.strength_guidance ?? 'No hay pautas de fuerza preparadas en esta copia.';
    el('plan-content').hidden = false;
    el('plan-status').textContent = 'Copia consultada, no sincronizada automáticamente. Comprueba las fechas: no es una prescripción para hoy. No hay pautas de nutrición o recuperación en esta copia.';
  } catch {
    if (active === controller) {
      clear(); el('plan-status').textContent = 'No se pudo consultar la copia. Sin datos actuales; vuelve a introducir la clave para reintentar.';
    }
  } finally { clearTimeout(timer); }
});
`;
