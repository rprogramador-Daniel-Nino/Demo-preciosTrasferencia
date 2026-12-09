import { test } from 'node:test';
import assert from 'node:assert';
import { valorVigenteEnFecha, valorMasRecienteDisponible } from './seriesTasasReferencia.js';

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

test('valorMasRecienteDisponible: sin límite, trae el real más reciente en o antes de la fecha', () => {
  const datos = { '2026-11-01': 3.5, '2026-09-01': 3.2 };
  assert.deepStrictEqual(valorMasRecienteDisponible(datos, '2026-12-09'), { valor: 3.5, fecha: '2026-11-01' });
});

test('valorMasRecienteDisponible: ignora fechas posteriores a la pedida', () => {
  const datos = { '2026-12-15': 9.9, '2026-11-01': 3.5 };
  assert.deepStrictEqual(valorMasRecienteDisponible(datos, '2026-12-09'), { valor: 3.5, fecha: '2026-11-01' });
});

test('valorMasRecienteDisponible: coincidencia exacta cuenta como "en o antes"', () => {
  const datos = { '2026-12-09': 4.1, '2026-11-01': 3.5 };
  assert.deepStrictEqual(valorMasRecienteDisponible(datos, '2026-12-09'), { valor: 4.1, fecha: '2026-12-09' });
});

test('valorMasRecienteDisponible: null si no hay ningún dato en o antes de la fecha', () => {
  assert.strictEqual(valorMasRecienteDisponible({ '2026-12-15': 9.9 }, '2026-12-09'), null);
});

test('valorMasRecienteDisponible: null con datos/fecha ausentes o mal formados', () => {
  assert.strictEqual(valorMasRecienteDisponible(null, '2026-12-09'), null);
  assert.strictEqual(valorMasRecienteDisponible({ '2026-11-01': 3.5 }, null), null);
});

test('valorMasRecienteDisponible: nunca inventa un valor no numérico guardado por error', () => {
  const datos = { '2026-12-01': 'NA', '2026-11-01': 3.5 };
  assert.deepStrictEqual(valorMasRecienteDisponible(datos, '2026-12-09'), { valor: 3.5, fecha: '2026-11-01' });
});
