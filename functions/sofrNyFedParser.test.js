// functions/sofrNyFedParser.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { extraerSerieSofr } = require('./sofrNyFedParser');

// Reproduce la forma real de la hoja "Results" del archivo que descarga
// markets.newyorkfed.org (productCode=50, eventCodes=520) — confirmado contra una copia
// descargada el 2026-12-04, parseada con XLSX.utils.sheet_to_json(hoja, {header:1, raw:true}).
// La fila final en blanco (`['']`) también es real: el archivo descargado la trae.
const FILAS_REALES = [
  ['Effective Date', 'Rate Type', 'Rate (%)', '1st Percentile (%)', '25th Percentile (%)', '75th Percentile (%)', '99th Percentile (%)', 'Volume ($Billions)', 'Target Rate From (%)', 'Target Rate To (%)', 'Intra Day - Low (%)', 'Intra Day - High (%)', 'Standard Deviation (%)', '30-Day Average SOFR', '90-Day Average SOFR', '180-Day Average SOFR', 'SOFR Index', 'Revision Indicator (Y/N)', 'Footnote ID'],
  ['12/03/2026', 'SOFR', 3.93, 3.86, 3.91, 3.99, 4.02, 3298, '', '', '', '', '', '', '', '', '', '', ''],
  ['12/02/2026', 'SOFR', 3.99, 3.91, 3.98, 4.05, 4.07, 3310, '', '', '', '', '', '', '', '', '', '', ''],
  ['04/02/2018', 'SOFR', 1.8, 1.25, 1.77, 1.89, 2.25, 849, '', '', '', '', '', '', '', '', '', '', ''],
  [''],
];

test('extraerSerieSofr extrae fecha (reformateada a ISO) y tasa de cada fila', () => {
  const r = extraerSerieSofr(FILAS_REALES);
  assert.equal(r.datos['2026-12-03'], 3.93);
  assert.equal(r.datos['2026-12-02'], 3.99);
  assert.equal(r.datos['2018-04-02'], 1.8);
  assert.equal(Object.keys(r.datos).length, 3);
});

test('extraerSerieSofr: fechaInicial/fechaFinal son el rango de la serie', () => {
  const r = extraerSerieSofr(FILAS_REALES);
  assert.equal(r.fechaInicial, '2018-04-02');
  assert.equal(r.fechaFinal, '2026-12-03');
});

test('extraerSerieSofr tolera la fila final en blanco sin lanzar y sin agregar entradas espurias', () => {
  const r = extraerSerieSofr(FILAS_REALES);
  assert.equal(Object.keys(r.datos).length, 3, 'la fila [""] no debe generar una cuarta entrada');
});

test('extraerSerieSofr descarta una fila cuyo "Rate Type" no sea "SOFR"', () => {
  const filas = [
    FILAS_REALES[0],
    ['12/01/2026', 'OTRO', 9.99, 9, 9, 9, 9, 1, '', '', '', '', '', '', '', '', '', '', ''],
    FILAS_REALES[1],
  ];
  const r = extraerSerieSofr(filas);
  assert.equal(r.datos['2026-12-01'], undefined);
  assert.equal(Object.keys(r.datos).length, 1);
});

test('extraerSerieSofr descarta una fila con "Rate (%)" no numérico', () => {
  const filas = [
    FILAS_REALES[0],
    ['12/01/2026', 'SOFR', 'NA', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    FILAS_REALES[1],
  ];
  const r = extraerSerieSofr(filas);
  assert.equal(r.datos['2026-12-01'], undefined);
  assert.equal(Object.keys(r.datos).length, 1);
});

test('extraerSerieSofr tolera entradas vacías o no arreglos sin lanzar', () => {
  assert.deepEqual(extraerSerieSofr([]), { datos: {}, fechaInicial: null, fechaFinal: null });
  assert.deepEqual(extraerSerieSofr(null), { datos: {}, fechaInicial: null, fechaFinal: null });
  assert.deepEqual(extraerSerieSofr(undefined), { datos: {}, fechaInicial: null, fechaFinal: null });
});
