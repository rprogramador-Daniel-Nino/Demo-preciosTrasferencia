// functions/riesgoPaisDamodaranParser.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizarIdPais, extraerPaises, extraerFechaPublicacion, localizarFilaEncabezado,
} = require('./riesgoPaisDamodaranParser');

// Reproduce la forma real de ctryprem.xlsx, hoja "ERPs by country": notas arriba, luego
// el encabezado, luego filas de país (algunas con 'NA' en las columnas basadas en CDS).
const FILAS_REALES = [
  ['Country and Equity Risk Premiums', null, null, null, null, null, null, null, null],
  ['Date of update:', new Date(2026, 0, 1), '(Updated Feb 16 for sovereign ratings', null, null, null, null, null, null],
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

test('extraerFechaPublicacion lee la celda de notas (fila 1, columna 1)', () => {
  const fecha = extraerFechaPublicacion(FILAS_REALES);
  assert.ok(fecha instanceof Date);
  assert.equal(fecha.getFullYear(), 2026);
  assert.equal(fecha.getMonth(), 0);
});

test('extraerFechaPublicacion devuelve null si la celda no es una fecha real', () => {
  assert.equal(extraerFechaPublicacion([['x'], ['y', 'no es fecha']]), null);
  assert.equal(extraerFechaPublicacion([]), null);
});

test('normalizarIdPais quita acentos, espacios y mayúsculas', () => {
  assert.equal(normalizarIdPais('Colombia'), 'colombia');
  assert.equal(normalizarIdPais('Côte d\'Ivoire'), 'cote-d-ivoire');
  assert.equal(normalizarIdPais('Korea (South)'), 'korea-south');
  assert.equal(normalizarIdPais(''), '');
  assert.equal(normalizarIdPais(null), '');
});
