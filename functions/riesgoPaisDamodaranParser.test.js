// functions/riesgoPaisDamodaranParser.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizarIdPais, extraerPaises, extraerFechaPublicacion, serialDeFechaAFecha,
  localizarFilaEncabezado,
} = require('./riesgoPaisDamodaranParser');

// Serial de Excel real para la celda de "Date of update:" del archivo descargado en vivo
// el 2026-12-03 (confirmado: la librería `xlsx` lo convierte mal con el `date1904` del
// libro — ver riesgoPaisDamodaran.js — pero el propio texto cacheado de la celda decía
// '1-Jan-26', y ese es el que corresponde a este serial en el sistema 1900).
const SERIAL_1_ENERO_2026 = 44561;

// Reproduce la forma real de ctryprem.xlsx, hoja "ERPs by country": notas arriba, luego
// el encabezado, luego filas de país (algunas con 'NA' en las columnas basadas en CDS). La
// celda de fecha va como serial crudo (número), no como `Date` — el libro se lee sin
// `cellDates:true` a propósito (ver riesgoPaisDamodaran.js).
const FILAS_REALES = [
  ['Country and Equity Risk Premiums', null, null, null, null, null, null, null, null],
  ['Date of update:', SERIAL_1_ENERO_2026, '(Updated Feb 16 for sovereign ratings', null, null, null, null, null, null],
  ['Enter the current risk premium for a mature equity market', null, null, null, 0.0423, null, null, null, null],
  ['Enter the current risk premium for the US =', null, null, null, 0.0446, null, null, null, null],
  [null, null, null, null, null, null, null, null, null],
  [
    'Country', 'Africa', "Moody's rating", 'Rating-based Default Spread',
    'Total Equity Risk Premium', 'Country Risk Premium', 'Sovereign CDS, net of Swiss CDS',
    'Total Equity Risk Premium2', 'Country Risk Premium3',
  ],
  [
    'Albania', 'Eastern Europe & Russia', 'Ba3', 0.0306, 0.0889, 0.0466,
    'NA', 'NA', 'NA',
  ],
  [
    'Colombia', 'Central and South America', 'Baa3', 0.0187, 0.0708, 0.0285,
    0.032, 0.0910, 0.0487,
  ],
  [null, null, null, null, null, null, null, null, null],
];

test('localizarFilaEncabezado encuentra la fila por contenido, no por índice fijo', () => {
  assert.equal(localizarFilaEncabezado(FILAS_REALES), 5);
  assert.equal(localizarFilaEncabezado([]), -1);
  assert.equal(localizarFilaEncabezado([['nada aquí']]), -1);
});

test('extraerPaises lee Colombia con la columna "Country Risk Premium" (no la "...3")', () => {
  const paises = extraerPaises(FILAS_REALES);
  const colombia = paises.find((p) => p.pais === 'Colombia');
  assert.ok(colombia, 'Colombia debe estar en el resultado');
  assert.equal(colombia.id, 'colombia');
  assert.equal(colombia.crp, 0.0285);
  assert.equal(colombia.region, 'Central and South America');
  assert.equal(colombia.rating, 'Baa3');
});

test('extraerPaises incluye un país aunque sus columnas basadas en CDS sean "NA"', () => {
  const paises = extraerPaises(FILAS_REALES);
  const albania = paises.find((p) => p.pais === 'Albania');
  assert.ok(albania, 'Albania no debe omitirse solo porque el CDS venga NA');
  assert.equal(albania.crp, 0.0466);
});

test('extraerPaises omite la fila final en blanco y no revienta con filas vacías', () => {
  const paises = extraerPaises(FILAS_REALES);
  assert.equal(paises.length, 2);
});

test('extraerPaises devuelve [] si no encuentra el encabezado', () => {
  assert.deepEqual(extraerPaises([['algo', 'distinto']]), []);
});

test('extraerFechaPublicacion, con "ahora" cerca de la fecha real, acierta 2026-01-01 y no 2021-12-31', () => {
  const ahora = new Date(Date.UTC(2026, 11, 3)); // "hoy" en esta sesión
  const fecha = extraerFechaPublicacion(FILAS_REALES, ahora);
  assert.ok(fecha instanceof Date);
  assert.equal(fecha.getUTCFullYear(), 2026);
  assert.equal(fecha.getUTCMonth(), 0);
  assert.equal(fecha.getUTCDate(), 1);
});

test('extraerFechaPublicacion devuelve null si la celda no es un serial numérico', () => {
  assert.equal(extraerFechaPublicacion([['x'], ['y', 'no es una fecha']]), null);
  assert.equal(extraerFechaPublicacion([['x'], ['y', null]]), null);
  assert.equal(extraerFechaPublicacion([]), null);
});

/* ══════ serialDeFechaAFecha — desambiguación 1900 vs 1904 ══════ */

test('serialDeFechaAFecha elige la interpretación 1900 cuando es la más cercana a "ahora"', () => {
  const ahora = new Date(Date.UTC(2026, 0, 15));
  const fecha = serialDeFechaAFecha(SERIAL_1_ENERO_2026, ahora);
  assert.equal(fecha.getUTCFullYear(), 2026);
});

test('serialDeFechaAFecha elige la interpretación 1904 cuando es la más cercana a "ahora"', () => {
  // Si "ahora" cae cerca de 2022, la interpretación 1904 (2021-12-31) es la plausible,
  // no la 1900 (2026-01-01) — confirma que la elección depende de `ahora`, no de una regla
  // fija hacia un solo sistema.
  const ahora = new Date(Date.UTC(2022, 0, 5));
  const fecha = serialDeFechaAFecha(SERIAL_1_ENERO_2026, ahora);
  assert.equal(fecha.getUTCFullYear(), 2021);
  assert.equal(fecha.getUTCMonth(), 11);
  assert.equal(fecha.getUTCDate(), 31);
});

test('serialDeFechaAFecha devuelve null para un serial no numérico', () => {
  assert.equal(serialDeFechaAFecha('no es numero', new Date()), null);
  assert.equal(serialDeFechaAFecha(null, new Date()), null);
  assert.equal(serialDeFechaAFecha(NaN, new Date()), null);
});

test('normalizarIdPais quita acentos, espacios y mayúsculas', () => {
  assert.equal(normalizarIdPais('Colombia'), 'colombia');
  assert.equal(normalizarIdPais('Côte d\'Ivoire'), 'cote-d-ivoire');
  assert.equal(normalizarIdPais('Korea (South)'), 'korea-south');
  assert.equal(normalizarIdPais(''), '');
  assert.equal(normalizarIdPais(null), '');
});
