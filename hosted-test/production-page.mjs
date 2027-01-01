// Production reader preparation screen: reuses the real local reader shell
// (createRealHtml/realClient) via narrow, strict copy replacements. Fail closed
// if any expected anchor is missing. The real exports are never edited or
// duplicated wholesale, and their outputs stay unchanged.
import { createRealHtml, realClient } from './real-page.mjs';

const htmlChanges = [
  ['Registros locales · Cycling Coach', 'Registros personales · Cycling Coach'],
  ['CYCLING COACH · REGISTROS LOCALES', 'CYCLING COACH · REGISTROS PERSONALES'],
  ['<h1>Registros locales</h1>', '<h1>Registros personales</h1>'],
  ['Solo datos ficticios durante esta preparación local. Cola y almacén separados del simulador. No introduzcas datos reales.',
    'Prepara tu historial personal de registros. Sin pautas de nutrición y recuperación vigentes.'],
  ['Clave temporal de la prueba local', 'Clave de acceso personal'],
  ['Esta cola local de prueba es independiente del simulador y se conserva en esta pestaña al recargarla.',
    'Tus envíos preparados se conservan en esta pestaña al recargarla. No son registros confirmados.'],
  ['Qué comiste (ejemplo ficticio)', 'Qué comiste']
];

export function createProductionHtml(template) {
  let html = createRealHtml(template);
  for (const [before, after] of htmlChanges) {
    if (!html.includes(before)) throw new Error('Plantilla de producción no disponible.');
    html = html.replace(before, after);
  }
  return html;
}

const clientChanges = [
  ['Canarias · almacén local separado · consulta ', 'Canarias · historial personal · consulta '],
  ['Conectado a la preparación local. Solo datos ficticios.', 'Conectado a tu historial personal de registros.'],
  ['Los pendientes de prueba permanecen en esta pestaña, sin enviarse.', 'Los envíos preparados permanecen en esta pestaña, sin enviarse.']
];

export const productionClient = (() => {
  let client = realClient;
  for (const [before, after] of clientChanges) {
    if (!realClient.includes(before)) throw new Error('Cliente de producción no disponible.');
    client = client.replace(before, after);
  }
  return client;
})();
