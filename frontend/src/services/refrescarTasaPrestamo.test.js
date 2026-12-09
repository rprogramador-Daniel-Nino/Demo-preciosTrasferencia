import { test } from 'node:test';
import assert from 'node:assert';
import { fechaElegibleParaRefresco } from './refrescarTasaPrestamo.js';

test('fechaElegibleParaRefresco: fecha pasada es elegible', () => {
  assert.strictEqual(fechaElegibleParaRefresco('2026-12-08', '2026-12-09'), true);
});

test('fechaElegibleParaRefresco: fecha de hoy es elegible', () => {
  assert.strictEqual(fechaElegibleParaRefresco('2026-12-09', '2026-12-09'), true);
});

test('fechaElegibleParaRefresco: fecha futura no es elegible (nada que scrapear todavía)', () => {
  assert.strictEqual(fechaElegibleParaRefresco('2026-12-10', '2026-12-09'), false);
});

test('fechaElegibleParaRefresco: sin fecha no es elegible', () => {
  assert.strictEqual(fechaElegibleParaRefresco(null, '2026-12-09'), false);
  assert.strictEqual(fechaElegibleParaRefresco(undefined, '2026-12-09'), false);
  assert.strictEqual(fechaElegibleParaRefresco('', '2026-12-09'), false);
});
