import { test } from 'node:test';
import assert from 'node:assert';
import { valorVigenteEnFecha } from './seriesTasasReferencia.js';

const DATOS = {
  '2026-11-30': 7.0, // lunes
  '2026-12-01': 7.0, // martes
  '2026-12-03': 7.0, // jueves (falta el miércoles 2026-12-02 a propósito)
};

test('valorVigenteEnFecha: coincidencia exacta', () => {
  assert.strictEqual(valorVigenteEnFecha(DATOS, '2026-12-01'), 7.0);
});

test('valorVigenteEnFecha: sin dato ese día, retrocede al más reciente anterior', () => {
  assert.strictEqual(valorVigenteEnFecha(DATOS, '2026-12-02'), 7.0, 'cae al 2026-12-01');
});

test('valorVigenteEnFecha: retrocede varios días si hace falta (puente largo)', () => {
  const datos = { '2026-11-27': 6.5 };
  assert.strictEqual(valorVigenteEnFecha(datos, '2026-12-01', 10), 6.5);
});

test('valorVigenteEnFecha: null si no hay nada dentro de la ventana', () => {
  assert.strictEqual(valorVigenteEnFecha({ '2020-01-01': 1 }, '2026-12-01', 5), null);
});

test('valorVigenteEnFecha: null con datos/fecha ausentes o mal formados', () => {
  assert.strictEqual(valorVigenteEnFecha(null, '2026-12-01'), null);
  assert.strictEqual(valorVigenteEnFecha(DATOS, null), null);
  assert.strictEqual(valorVigenteEnFecha(DATOS, 'no-es-fecha'), null);
  assert.strictEqual(valorVigenteEnFecha(DATOS, undefined), null);
});

test('valorVigenteEnFecha: nunca inventa un valor no numérico guardado por error', () => {
  const datos = { '2026-12-01': 'NA', '2026-11-30': 7.0 };
  assert.strictEqual(valorVigenteEnFecha(datos, '2026-12-01'), 7.0, 'salta el valor no numérico y sigue buscando atrás');
});
