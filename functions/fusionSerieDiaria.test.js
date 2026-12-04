// functions/fusionSerieDiaria.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calcularEntradasNuevas } = require('./fusionSerieDiaria');

test('calcularEntradasNuevas: sin nada existente, todo lo que trae la fuente es nuevo', () => {
  const r = calcularEntradasNuevas({}, { '2026-12-01': 3.9, '2026-12-02': 3.95 });
  assert.deepEqual(r.entradasNuevas, { '2026-12-01': 3.9, '2026-12-02': 3.95 });
  assert.equal(r.hayNuevas, true);
  assert.equal(r.fechaInicial, '2026-12-01');
  assert.equal(r.fechaFinal, '2026-12-02');
});

test('calcularEntradasNuevas: solo agrega las fechas que todavía no estaban mapeadas', () => {
  const existentes = { '2026-12-01': 3.9, '2026-12-02': 3.95 };
  const nuevos = { '2026-12-01': 3.9, '2026-12-02': 3.95, '2026-12-03': 3.93 };
  const r = calcularEntradasNuevas(existentes, nuevos);
  assert.deepEqual(r.entradasNuevas, { '2026-12-03': 3.93 }, 'las dos ya existentes no se repiten en el patch');
  assert.equal(r.hayNuevas, true);
});

test('calcularEntradasNuevas: nada nuevo que agregar, no marca cambios', () => {
  const existentes = { '2026-12-01': 3.9, '2026-12-02': 3.95 };
  const r = calcularEntradasNuevas(existentes, { '2026-12-01': 3.9, '2026-12-02': 3.95 });
  assert.deepEqual(r.entradasNuevas, {});
  assert.equal(r.hayNuevas, false);
});

test('calcularEntradasNuevas: fechaInicial/fechaFinal cubren la unión de lo existente y lo nuevo', () => {
  const existentes = { '2020-01-01': 1 };
  const nuevos = { '2026-12-03': 3.93 };
  const r = calcularEntradasNuevas(existentes, nuevos);
  assert.equal(r.fechaInicial, '2020-01-01');
  assert.equal(r.fechaFinal, '2026-12-03');
});

test('calcularEntradasNuevas: una fecha ya mapeada no se reescribe aunque la fuente traiga otro valor', () => {
  // Decisión explícita: una vez mapeada una fecha, no se toca, incluso si la fuente parece
  // traer un valor distinto — ver cabecera del archivo.
  const existentes = { '2026-12-01': 3.9 };
  const r = calcularEntradasNuevas(existentes, { '2026-12-01': 9.99 });
  assert.deepEqual(r.entradasNuevas, {});
  assert.equal(r.hayNuevas, false);
});

test('calcularEntradasNuevas: tolera existentes/nuevos nulos o indefinidos sin lanzar', () => {
  assert.deepEqual(calcularEntradasNuevas(null, { a: 1 }).entradasNuevas, { a: 1 });
  assert.deepEqual(calcularEntradasNuevas({ a: 1 }, null).entradasNuevas, {});
  assert.equal(calcularEntradasNuevas(null, null).hayNuevas, false);
});
