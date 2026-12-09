const { test } = require('node:test');
const assert = require('node:assert');
const {
  SERIES_SOPORTADAS, VENTANA_THROTTLE_MS, esSerieSoportada, debeRefrescar,
} = require('./refrescarTasaBajoDemanda');

test('esSerieSoportada acepta las 5 series con scraper propio', () => {
  for (const serie of SERIES_SOPORTADAS) {
    assert.strictEqual(esSerieSoportada(serie), true);
  }
  assert.deepStrictEqual(SERIES_SOPORTADAS, ['prime', 'tmc', 'sofr', 'moodys', 'riesgoPais']);
});

test('esSerieSoportada rechaza series sin scraper propio (CIRR/LIBOR se buscan con IA)', () => {
  assert.strictEqual(esSerieSoportada('cirr'), false);
  assert.strictEqual(esSerieSoportada('libor'), false);
  assert.strictEqual(esSerieSoportada(''), false);
  assert.strictEqual(esSerieSoportada(undefined), false);
  assert.strictEqual(esSerieSoportada(null), false);
});

test('debeRefrescar: nunca corrió (actualizadoEnMs ausente o inválido) siempre refresca', () => {
  assert.strictEqual(debeRefrescar(null), true);
  assert.strictEqual(debeRefrescar(undefined), true);
  assert.strictEqual(debeRefrescar(NaN), true);
  assert.strictEqual(debeRefrescar('no es un número'), true);
});

test('debeRefrescar: dentro de la ventana de throttle no refresca', () => {
  const ahora = 1_000_000_000;
  const haceDiezMin = ahora - 10 * 60 * 1000;
  assert.strictEqual(debeRefrescar(haceDiezMin, ahora), false);
});

test('debeRefrescar: fuera de la ventana de throttle sí refresca', () => {
  const ahora = 1_000_000_000;
  const haceTreintaYUnMin = ahora - 31 * 60 * 1000;
  assert.strictEqual(debeRefrescar(haceTreintaYUnMin, ahora), true);
});

test('debeRefrescar: en el límite exacto de la ventana, refresca (>=)', () => {
  const ahora = 1_000_000_000;
  const haceExactamenteLaVentana = ahora - VENTANA_THROTTLE_MS;
  assert.strictEqual(debeRefrescar(haceExactamenteLaVentana, ahora), true);
});

test('debeRefrescar: un milisegundo antes del límite, no refresca', () => {
  const ahora = 1_000_000_000;
  const unMsAntes = ahora - VENTANA_THROTTLE_MS + 1;
  assert.strictEqual(debeRefrescar(unMsAntes, ahora), false);
});
