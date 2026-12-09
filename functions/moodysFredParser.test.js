// functions/moodysFredParser.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { extraerSerieMoodys } = require('./moodysFredParser');

// Reproduce la forma real de la hoja "Daily" del archivo que descarga
// fred.stlouisfed.org/graph/fredgraph.xls?id=AAA10Y (Moody's Seasoned Aaa Corporate Bond
// Yield Relative to Yield on 10-Year Treasury Constant Maturity — un spread, no el
// rendimiento absoluto de la serie AAA que se usaba hasta el 2026-12-09) — confirmado
// contra una copia descargada el 2026-12-09, parseada con
// XLSX.utils.sheet_to_json(hoja, {header:1, raw:true}). `observation_date` llega como
// serial de fecha de Excel (sistema 1900), no como texto. Serial 30319 = 1983-01-03
// (primer dato real de la serie), 30320 = 1983-01-04, 46363 = 2026-12-07 (último dato
// real), verificado con XLSX.SSF.parse_date_code() y con la fórmula manual
// Date.UTC(1899,11,30) + serial*86400000.
const FILAS_REALES = [
  ['observation_date', 'AAA10Y'],
  [30319, 1.45],
  [30320, 1.42],
  [46363, 1.09],
];

test('extraerSerieMoodys extrae fecha (serial de Excel reformateado a ISO) y tasa de cada fila', () => {
  const r = extraerSerieMoodys(FILAS_REALES);
  assert.equal(r.datos['1983-01-03'], 1.45);
  assert.equal(r.datos['1983-01-04'], 1.42);
  assert.equal(r.datos['2026-12-07'], 1.09);
  assert.equal(Object.keys(r.datos).length, 3);
});

test('extraerSerieMoodys: fechaInicial/fechaFinal son el rango de la serie', () => {
  const r = extraerSerieMoodys(FILAS_REALES);
  assert.equal(r.fechaInicial, '1983-01-03');
  assert.equal(r.fechaFinal, '2026-12-07');
});

test('extraerSerieMoodys descarta una fila con "AAA" no numérico', () => {
  const filas = [
    FILAS_REALES[0],
    [46358, 'NA'],
    FILAS_REALES[1],
  ];
  const r = extraerSerieMoodys(filas);
  assert.equal(Object.keys(r.datos).length, 1);
});

test('extraerSerieMoodys descarta una fila cuyo "observation_date" no sea un serial numérico', () => {
  const filas = [
    FILAS_REALES[0],
    ['no es una fecha', 5.5],
    FILAS_REALES[1],
  ];
  const r = extraerSerieMoodys(filas);
  assert.equal(Object.keys(r.datos).length, 1);
});

test('extraerSerieMoodys tolera fila corta o malformada sin lanzar', () => {
  const filas = [FILAS_REALES[0], [], [6941], FILAS_REALES[1]];
  const r = extraerSerieMoodys(filas);
  assert.equal(Object.keys(r.datos).length, 1);
});

test('extraerSerieMoodys tolera entradas vacías o no arreglos sin lanzar', () => {
  assert.deepEqual(extraerSerieMoodys([]), { datos: {}, fechaInicial: null, fechaFinal: null });
  assert.deepEqual(extraerSerieMoodys(null), { datos: {}, fechaInicial: null, fechaFinal: null });
  assert.deepEqual(extraerSerieMoodys(undefined), { datos: {}, fechaInicial: null, fechaFinal: null });
});
