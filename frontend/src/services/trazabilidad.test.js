import { test } from 'node:test';
import assert from 'node:assert';
import {
  aFilas, agruparFilas, resumenPorPersona, filtrarFilas, formatearValor, formatearAntesDespues, volvioAlOriginal, valoresIguales,
} from './trazabilidad.js';

const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 11, 16, 15, 0, 0);

/** Evento mínimo con la forma que escribe el disparador. */
function evento(seq, enMs, quien, cambios = [], extra = {}) {
  return {
    seq, enMs, porUid: quien, porNombre: quien === 'u1' ? 'Ana R.' : quien === 'u2' ? 'Luis P.' : '',
    porCorreo: '', tipo: 'modificado', atribucionIncierta: false,
    cambios, otrosCampos: [], truncado: false, ...extra,
  };
}

const escalar = (campo, antes, despues, grupo = 'eeff', etiqueta = campo) => ({
  campo, etiqueta, grupo, tipo: 'escalar', antes, despues,
});

test('aFilas expande un evento con tres cambios en tres filas y un otrosCampos en una fila "otros"', () => {
  const ev = evento(5, T0, 'u1', [
    escalar('t_s', 100, 200, 'eeff', 'Ingresos operacionales'),
    escalar('ciiu', '4711', '4719', 'contribuyente', 'Código CIIU'),
    { campo: 'comparables', etiqueta: 'Comparables', grupo: 'comparables', tipo: 'lista',
      antes: null, despues: null, altas: ['ACME'], bajas: [], modificadas: [] },
  ], { otrosCampos: ['embudoSeleccion', 'nota'] });

  const filas = aFilas([ev]);
  assert.strictEqual(filas.length, 4);
  assert.deepStrictEqual(filas.map((f) => f.campo), ['t_s', 'ciiu', 'comparables', 'otros']);
  assert.strictEqual(filas[0].seq, 5);
  assert.strictEqual(filas[0].enMs, T0);
  assert.strictEqual(filas[0].porNombre, 'Ana R.');
  assert.strictEqual(filas[0].etiqueta, 'Ingresos operacionales');
  assert.strictEqual(filas[0].antes, 100);
  assert.strictEqual(filas[0].despues, 200);
  assert.deepStrictEqual(filas[2].altas, ['ACME']);
  assert.strictEqual(filas[3].grupo, 'otros');
  assert.deepStrictEqual(filas[3].otros, ['embudoSeleccion', 'nota']);
  assert.strictEqual(new Set(filas.map((f) => f.clave)).size, 4, 'cada fila tiene clave propia');
});

test('aFilas: un evento "creado" da una fila "Estudio creado" y un "salto" queda marcado como incierto', () => {
  const creado = evento(1, T0, 'u1', [], { tipo: 'creado' });
  const salto = evento(2, T0 + MIN, '', [escalar('t_s', 1, 2)], { tipo: 'salto', atribucionIncierta: true });
  const [fc, fs] = aFilas([creado, salto]);
  assert.strictEqual(fc.tipo, 'creado');
  assert.strictEqual(fc.etiqueta, 'Estudio creado');
  assert.strictEqual(fc.incierta, false);
  assert.strictEqual(fs.tipo, 'salto');
  assert.strictEqual(fs.incierta, true);
  assert.strictEqual(fs.porUid, '');
});

test('aFilas conserva el aviso de truncado y tolera eventos sin cambios ni otrosCampos', () => {
  const [f] = aFilas([evento(3, T0, 'u1', [escalar('t_s', 1, 2)], { truncado: true })]);
  assert.strictEqual(f.truncado, true);
  assert.deepStrictEqual(aFilas([evento(4, T0, 'u1', [])]), []);
  assert.deepStrictEqual(aFilas(undefined), []);
});

test('agruparFilas une tres ediciones de t_s de la misma persona en 10 minutos: antes del primero, despues del ultimo', () => {
  const filas = aFilas([
    evento(1, T0, 'u1', [escalar('t_s', 100, 150)]),
    evento(2, T0 + 3 * MIN, 'u1', [escalar('t_s', 150, 180)]),
    evento(3, T0 + 8 * MIN, 'u1', [escalar('t_s', 180, 200)]),
  ]);
  const g = agruparFilas(filas);
  assert.strictEqual(g.length, 1);
  assert.strictEqual(g[0].antes, 100);
  assert.strictEqual(g[0].despues, 200);
  assert.strictEqual(g[0].repeticiones, 3);
  assert.strictEqual(g[0].seq, 3, 'la fila unida lleva la posición del último guardado');
  assert.strictEqual(g[0].enMs, T0 + 8 * MIN);

  /* Mismo resultado si llegan en el orden de la vista (más reciente primero), y se respeta
     ese orden en la salida. */
  const desc = agruparFilas([...filas].reverse());
  assert.strictEqual(desc.length, 1);
  assert.strictEqual(desc[0].antes, 100);
  assert.strictEqual(desc[0].despues, 200);
});

test('agruparFilas no une ediciones de personas distintas ni fuera de la ventana', () => {
  const distintas = agruparFilas(aFilas([
    evento(1, T0, 'u1', [escalar('t_s', 100, 150)]),
    evento(2, T0 + MIN, 'u2', [escalar('t_s', 150, 180)]),
    evento(3, T0 + 2 * MIN, 'u1', [escalar('t_s', 180, 200)]),
  ]));
  /* La edición de Luis en medio impide fundir las de Ana: ocultaría su cambio. */
  assert.strictEqual(distintas.length, 3);

  const lejos = agruparFilas(aFilas([
    evento(1, T0, 'u1', [escalar('t_s', 100, 150)]),
    evento(2, T0 + 11 * MIN, 'u1', [escalar('t_s', 150, 180)]),
  ]));
  assert.strictEqual(lejos.length, 2);

  const otroCampo = agruparFilas(aFilas([
    evento(1, T0, 'u1', [escalar('t_s', 100, 150)]),
    evento(2, T0 + MIN, 'u1', [escalar('t_c', 10, 20)]),
  ]));
  assert.strictEqual(otroCampo.length, 2);
});

test('agruparFilas no toca listas, saltos ni autoría incierta', () => {
  const lista = (seq, ms) => evento(seq, ms, 'u1', [{
    campo: 'comparables', etiqueta: 'Comparables', grupo: 'comparables', tipo: 'lista',
    antes: null, despues: null, altas: ['A'], bajas: [], modificadas: [],
  }]);
  assert.strictEqual(agruparFilas(aFilas([lista(1, T0), lista(2, T0 + MIN)])).length, 2);

  const saltos = [
    evento(1, T0, '', [escalar('t_s', 1, 2)], { tipo: 'salto', atribucionIncierta: true }),
    evento(2, T0 + MIN, '', [escalar('t_s', 2, 3)], { tipo: 'salto', atribucionIncierta: true }),
  ];
  assert.strictEqual(agruparFilas(aFilas(saltos)).length, 2);

  const inciertos = [
    evento(1, T0, 'u1', [escalar('t_s', 1, 2)]),
    evento(2, T0 + MIN, 'u1', [escalar('t_s', 2, 3)], { atribucionIncierta: true }),
  ];
  assert.strictEqual(agruparFilas(aFilas(inciertos)).length, 2);
});

test('resumenPorPersona cuenta cambios por persona y ordena por actividad', () => {
  const eventos = [
    evento(1, T0, 'u2', [escalar('t_s', 1, 2)]),
    evento(2, T0 + MIN, 'u1', [escalar('t_s', 2, 3), escalar('t_c', 1, 2)], { otrosCampos: ['x'] }),
    evento(3, T0 + 2 * MIN, 'u1', [escalar('ciiu', '1', '2', 'contribuyente')]),
    evento(4, T0 + 3 * MIN, '', [escalar('t_s', 3, 4)], { tipo: 'salto', atribucionIncierta: true }),
  ];
  const r = resumenPorPersona(eventos);
  assert.deepStrictEqual(r, [
    { porUid: 'u1', porNombre: 'Ana R.', cambios: 4 },
    { porUid: 'u2', porNombre: 'Luis P.', cambios: 1 },
  ], 'los saltos no tienen autor y no figuran en el resumen');
});

test('filtrarFilas por persona, grupo y campo', () => {
  const filas = aFilas([
    evento(1, T0, 'u1', [escalar('t_s', 1, 2, 'eeff'), escalar('ciiu', '1', '2', 'contribuyente')]),
    evento(2, T0 + MIN, 'u2', [escalar('t_s', 2, 3, 'eeff')]),
  ]);
  assert.strictEqual(filtrarFilas(filas, { porUid: 'u2' }).length, 1);
  assert.strictEqual(filtrarFilas(filas, { grupo: 'eeff' }).length, 2);
  assert.strictEqual(filtrarFilas(filas, { campo: 'ciiu' }).length, 1);
  assert.strictEqual(filtrarFilas(filas, { porUid: 'u1', grupo: 'eeff' }).length, 1);
  assert.strictEqual(filtrarFilas(filas, {}).length, 3);
  assert.strictEqual(filtrarFilas(filas).length, 3);
  assert.strictEqual(filtrarFilas(filas, { porUid: '', grupo: '', campo: '' }).length, 3, 'vacío = sin filtro');
});

test('formatearValor da moneda con separador de miles para t_s y "—" para null', () => {
  assert.strictEqual(formatearValor(12400000000, 't_s'), '12.400.000.000');
  assert.strictEqual(formatearValor(-9800000, 't_op'), '-9.800.000');
  assert.strictEqual(formatearValor(null, 't_s'), '—');
  assert.strictEqual(formatearValor(undefined, 'ciiu'), '—');
  assert.strictEqual(formatearValor('', 'ent'), '—');
  assert.strictEqual(formatearValor('4711', 'ciiu'), '4711');
});

test('formatearValor: booleanos como Sí/No, cifras que no son t_* quedan tal cual y los objetos se resumen', () => {
  assert.strictEqual(formatearValor(true, 'useadj'), 'Sí');
  assert.strictEqual(formatearValor(false, 'useadj'), 'No');
  assert.strictEqual(formatearValor(2025, 'anio'), '2025', 'un año no es dinero');
  assert.strictEqual(formatearValor(7.37, 'prime'), '7,37');
  assert.strictEqual(formatearValor({ a: 1 }, 'x'), '{"a":1}');
});

test('formatearAntesDespues: una bandera que se enciende (null → true) se lee "No → Sí"', () => {
  assert.deepStrictEqual(formatearAntesDespues(null, true, 'useadj'), { antes: 'No', despues: 'Sí' });
  assert.deepStrictEqual(formatearAntesDespues(true, null, 'useadj'), { antes: 'Sí', despues: 'No' });
  assert.deepStrictEqual(formatearAntesDespues(null, 5, 't_s'), { antes: '—', despues: '5' });
  assert.deepStrictEqual(formatearAntesDespues('a', null, 'ent'), { antes: 'a', despues: '—' });
});

test('formatearValor no redondea los números que no son moneda: muestra la precisión natural con coma', () => {
  assert.strictEqual(formatearValor(7.375, 'prime'), '7,375');
  assert.strictEqual(formatearValor(0.041, 'prime'), '0,041');
  assert.strictEqual(formatearValor(0.044, 'prime'), '0,044');
  assert.notStrictEqual(formatearValor(0.041, 'prime'), formatearValor(0.044, 'prime'));
  assert.strictEqual(formatearValor(7.37, 'prime'), '7,37');
  assert.strictEqual(formatearValor(-0.5, 'pli'), '-0,5');
  assert.strictEqual(formatearValor(2025, 'anio'), '2025');
  assert.strictEqual(formatearValor(1e-7, 'prime'), '0,0000001');
  /* La moneda conserva su formato. */
  assert.strictEqual(formatearValor(1234567.891, 't_s'), '1.234.567,89');
  assert.strictEqual(formatearValor(12400000000, 't_s'), '12.400.000.000');
});

test('volvioAlOriginal compara valores crudos: dos distintos que se verían iguales no cuentan', () => {
  const fila = (antes, despues, repeticiones = 3) => ({ antes, despues, repeticiones, campo: 'prime' });
  assert.strictEqual(volvioAlOriginal(fila(0.041, 0.044)), false, 'se muestran distintos y lo son');
  assert.strictEqual(volvioAlOriginal(fila(7.374, 7.375)), false);
  assert.strictEqual(volvioAlOriginal(fila(100, 100)), true);
  assert.strictEqual(volvioAlOriginal(fila(null, undefined)), true);
  assert.strictEqual(volvioAlOriginal(fila(0, null)), false, '0 no es ausente');
  assert.strictEqual(volvioAlOriginal(fila(100, 100, 1)), false, 'sin edición unida no hay "volvió"');
  assert.strictEqual(volvioAlOriginal(fila({ a: [1, 2] }, { a: [1, 2] })), true);
  assert.strictEqual(volvioAlOriginal(fila({ a: [1, 2] }, { a: [1, 3] })), false);
  assert.strictEqual(valoresIguales('1', 1), false);
});
