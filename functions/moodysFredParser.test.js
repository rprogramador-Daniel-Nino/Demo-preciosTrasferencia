// functions/moodysFredParser.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { extraerSerieMoodys } = require('./moodysFredParser');

// Reproduce la forma real de la hoja "Monthly" del archivo que descarga
// fred.stlouisfed.org/graph/fredgraph.xls?id=AAA (Moody's Seasoned Aaa Corporate Bond
// Yield) — confirmado contra una copia descargada el 2026-12-04, parseada con
// XLSX.utils.sheet_to_json(hoja, {header:1, raw:true}). `observation_date` llega como
// serial de fecha de Excel (sistema 1900), no como texto. Serial 6941 = 1919-01-01 (primer
// dato real de la serie), 7337 = 1920-02-01, 46327 = 2026-11-01 (último dato real),
// verificado con XLSX.SSF.parse_date_code() y con la fórmula manual
// Date.UTC(1899,11,30) + serial*86400000.
const FILAS_REALES = [
  ['observation_date', 'AAA'],
  [6941, 5.35],
  [7337, 5.44],
  [46327, 6.06],
];

test('extraerSerieMoodys extrae fecha (serial de Excel reformateado a ISO) y tasa de cada fila', () => {
  const r = extraerSerieMoodys(FILAS_REALES);
  assert.equal(r.datos['1919-01-01'], 5.35);
  assert.equal(r.datos['1920-02-01'], 5.44);
  assert.equal(r.datos['2026-11-01'], 6.06);
  assert.equal(Object.keys(r.datos).length, 3);
});

test('extraerSerieMoodys: fechaInicial/fechaFinal son el rango de la serie', () => {
  const r = extraerSerieMoodys(FILAS_REALES);
  assert.equal(r.fechaInicial, '1919-01-01');
  assert.equal(r.fechaFinal, '2026-11-01');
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
