// functions/primeBanrepParser.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { extraerSeriePrime, msAFechaIso } = require('./primeBanrepParser');

test('msAFechaIso convierte el serial real de SUAMECA (05:00 UTC = medianoche Bogotá) sin cambiar de día', () => {
  assert.equal(msAFechaIso(1796274000000), '2026-12-03');
  assert.equal(msAFechaIso(563086800000), '1987-11-05');
});

test('extraerSeriePrime con la forma real de la respuesta (lista de un objeto con .data)', () => {
  const crudo = [{
    id: 88,
    nombre: 'Prime',
    data: [
      [563086800000, 8.75],
      [1796187600000, 7.0],
      [1796274000000, 7.0],
    ],
  }];
  const r = extraerSeriePrime(crudo);
  assert.equal(r.datos['1987-11-05'], 8.75);
  assert.equal(r.datos['2026-12-02'], 7.0);
  assert.equal(r.datos['2026-12-03'], 7.0);
  assert.equal(Object.keys(r.datos).length, 3);
  assert.equal(r.fechaInicial, '1987-11-05');
  assert.equal(r.fechaFinal, '2026-12-03');
});

test('extraerSeriePrime también acepta el objeto suelto, sin la lista envolvente', () => {
  const crudo = { id: 88, data: [[1796274000000, 7.0]] };
  const r = extraerSeriePrime(crudo);
  assert.equal(r.datos['2026-12-03'], 7.0);
});

test('extraerSeriePrime descarta puntos mal formados sin lanzar', () => {
  const crudo = [{
    data: [
      [1796274000000, 7.0],
      ['no es numero', 7.0],
      [1796187600000, 'NA'],
      [1796101200000],
      null,
      [1796014800000, 7.0],
    ],
  }];
  const r = extraerSeriePrime(crudo);
  assert.equal(Object.keys(r.datos).length, 2);
  assert.equal(r.datos['2026-12-03'], 7.0);
  assert.equal(r.datos['2026-11-30'], 7.0);
});

test('extraerSeriePrime con data vacía o ausente da mapa vacío y fechas null', () => {
  assert.deepEqual(extraerSeriePrime([{ data: [] }]), { datos: {}, fechaInicial: null, fechaFinal: null });
  assert.deepEqual(extraerSeriePrime([{}]), { datos: {}, fechaInicial: null, fechaFinal: null });
  assert.deepEqual(extraerSeriePrime([]), { datos: {}, fechaInicial: null, fechaFinal: null });
  assert.deepEqual(extraerSeriePrime(null), { datos: {}, fechaInicial: null, fechaFinal: null });
});
