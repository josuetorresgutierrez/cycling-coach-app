import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRealHtml, realClient } from '../real-page.mjs';
import { createProductionHtml, productionClient } from '../production-page.mjs';

const template = readFileSync(new URL('../../mobile-prototype/public/index.html', import.meta.url), 'utf8');

test('production preparation: page reuses the real shell via narrow strict fail-closed replacements', () => {
  const html = createProductionHtml(template);
  assert.match(html, /src="\/real-app.mjs"/);
  assert.match(html, /Registros personales · Cycling Coach/);
  assert.match(html, /<h1>Registros personales<\/h1>/);
  assert.match(html, /Sin pautas de nutrición y recuperación vigentes\./);
  assert.equal(html.includes('id="sessions"'), false);
  assert.equal(html.includes('id="guidance"'), false);
  assert.equal(html.includes('ficticio'), false);
  assert.equal(html.includes('simulador'), false);
  assert.equal(html.includes('prueba'), false);
  assert.equal(html.includes('Solo datos ficticios'), false);
  // Real output unchanged.
  const realHtml = createRealHtml(template);
  assert.match(realHtml, /Solo datos ficticios/);
  assert.match(realHtml, /preparación local/);
  assert.match(realHtml, /src="\/real-app.mjs"/);
});

test('production preparation: fail closed when any production anchor is missing', () => {
  assert.throws(() => createProductionHtml('<html>no template</html>'));
  const missingWarning = template.replace('Solo datos ficticios. No es un plan deportivo ni nutricional personalizado. No introduzcas datos reales.', '');
  assert.throws(() => createProductionHtml(missingWarning));
});

test('production preparation: client keeps the real queue and protocol with production copy', () => {
  assert.match(productionClient, /from '\/real-queue.mjs'/);
  assert.match(productionClient, /Conectado a tu historial personal de registros\./);
  assert.match(productionClient, /Los envíos preparados permanecen en esta pestaña, sin enviarse\./);
  assert.equal(productionClient.includes('ficticio'), false);
  assert.equal(productionClient.includes('simulador'), false);
  assert.equal(productionClient.includes('prueba'), false);
  assert.equal(productionClient.includes('almacén local'), false);
  // Real client unchanged.
  assert.match(realClient, /Conectado a la preparación local\. Solo datos ficticios\./);
  assert.match(realClient, /from '\/real-queue.mjs'/);
});
