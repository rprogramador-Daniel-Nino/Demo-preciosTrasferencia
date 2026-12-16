import { test } from 'node:test';
import assert from 'node:assert';
import {
  aFilas, agruparFilas, resumenPorPersona, filtrarFilas, formatearValor, formatearAntesDespues, volvioAlOriginal, valoresIguales,
  canonico, hashEvento, verificarCadena, filasVisibles,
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

test('filasVisibles agrupa antes de filtrar: con el filtro de persona no funde las ediciones de A a través de la de B', () => {
  const filas = aFilas([
    evento(1, T0, 'u1', [escalar('t_s', 100, 200)]),
    evento(2, T0 + MIN, 'u2', [escalar('t_s', 200, 300)]),
    evento(3, T0 + 2 * MIN, 'u1', [escalar('t_s', 300, 100)]),
  ]);
  // Filtrar primero dejaría las dos de A seguidas y las fundiría en 100 → 100 («volvió al original»).
  const deA = filasVisibles(filas, { porUid: 'u1' }, true);
  assert.deepStrictEqual(
    deA.map((f) => [f.seq, f.porUid, f.antes, f.despues, f.repeticiones]),
    [[1, 'u1', 100, 200, undefined], [3, 'u1', 300, 100, undefined]],
  );
  assert.ok(deA.every((f) => !volvioAlOriginal(f)), 'ninguna fila dice que volvió al original');
  // Sin filtro el resultado es el mismo conjunto agrupado; con agrupar=false, las filas tal cual.
  assert.strictEqual(filasVisibles(filas, {}, true).length, 3);
  assert.strictEqual(filasVisibles(filas, { porUid: 'u1' }, false).length, 2);
});

test('filasVisibles sigue fundiendo las ediciones seguidas de la misma persona', () => {
  const filas = aFilas([
    evento(1, T0, 'u1', [escalar('t_s', 100, 200)]),
    evento(2, T0 + MIN, 'u1', [escalar('t_s', 200, 300)]),
    evento(3, T0 + 2 * MIN, 'u2', [escalar('ciiu', '1', '2', 'contribuyente')]),
  ]);
  const deA = filasVisibles(filas, { porUid: 'u1' }, true);
  assert.strictEqual(deA.length, 1);
  assert.strictEqual(deA[0].antes, 100);
  assert.strictEqual(deA[0].despues, 300);
  assert.strictEqual(deA[0].repeticiones, 2);
  assert.deepStrictEqual(filasVisibles(null), []);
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

/* ── cadena de hash ── */

/* VECTOR COMPARTIDO: el mismo evento y los mismos hashes están pegados en
   `functions/auditoriaHash.test.js`. Si una implementación cambia su canonización, una de las
   dos pruebas se rompe. No recalcular sin cambiar las dos. */
const EVENTO_VECTOR = {
  seq: 42,
  enMs: 1765900123456,
  porUid: 'uMuñoz1',
  porNombre: 'María Ángela Peña',
  porCorreo: 'maria.pena@crconsultorescolombia.com',
  tipo: 'modificado',
  atribucionIncierta: false,
  cambios: [
    { campo: 't_s', etiqueta: 'Ingresos operacionales', grupo: 'eeff', tipo: 'escalar', antes: 1250000.5, despues: null },
    {
      tipo: 'lista', grupo: 'comparables', etiqueta: 'Comparables', campo: 'comparables', antes: null, despues: null,
      altas: ['Compañía Ñandú S.A.'], bajas: [],
      modificadas: [{ subcampo: 'op', id: 'ACME', despues: { z: 1, a: [true, null, 0.041] }, antes: { b: 'x', a: false } }],
    },
  ],
  otrosCampos: ['nota', 'embudoSeleccion'],
  truncado: false,
};
const HASH_PREVIO_VECTOR = 'a3f1c2d4e5b60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const HASH_ESPERADO_SIN_PREVIO = '72a6e38ca90894700fbef4279b92d34bf78efcf7e706e497ebee00b8780fe7fe';
const HASH_ESPERADO_CON_PREVIO = '91f186921ae7d41714f0b0ca3cd0d36812f8e7b89537a7d3abb8626864539647';

test('vector compartido: el hash del primer evento (hashPrevio null) coincide con el de functions/', async () => {
  assert.strictEqual(await hashEvento(EVENTO_VECTOR, null), HASH_ESPERADO_SIN_PREVIO);
});

test('vector compartido: el hash con hashPrevio coincide con el de functions/', async () => {
  assert.strictEqual(await hashEvento(EVENTO_VECTOR, HASH_PREVIO_VECTOR), HASH_ESPERADO_CON_PREVIO);
});

test('canonico ordena claves recursivamente y nunca emite undefined', () => {
  assert.strictEqual(canonico({ b: 1, a: { d: [3, 1, 2], c: 'x' } }), '{"a":{"c":"x","d":[3,1,2]},"b":1}');
  assert.strictEqual(canonico({ a: undefined, b: 1 }), '{"b":1}');
  assert.strictEqual(canonico([undefined, 1]), '[null,1]');
});

/** Cadena sellada de `n` eventos (seq desde `desde`), a partir de `previo`. */
async function cadena(n, desde = 1, previo = null) {
  const eventos = [];
  let hashPrevio = previo;
  for (let i = 0; i < n; i += 1) {
    const base = evento(desde + i, T0 + i * MIN, 'u1', [escalar('t_s', i, i + 1)]);
    const hash = await hashEvento(base, hashPrevio);
    eventos.push({ ...base, hashPrevio, hash });
    hashPrevio = hash;
  }
  return eventos;
}

test('verificarCadena acepta una cadena íntegra', async () => {
  const r = await verificarCadena(await cadena(4));
  assert.deepStrictEqual(r, { integra: true, primerRoto: null, sinSellar: 0, verificados: 4, sinSellarTrasCadena: null });
});

test('verificarCadena acepta una cadena vacía', async () => {
  assert.deepStrictEqual(await verificarCadena([]), { integra: true, primerRoto: null, sinSellar: 0, verificados: 0, sinSellarTrasCadena: null });
});

test('verificarCadena detecta un evento editado (un despues) y devuelve su seq', async () => {
  const ev = await cadena(4);
  ev[2] = { ...ev[2], cambios: [{ ...ev[2].cambios[0], despues: 999 }] };
  const r = await verificarCadena(ev);
  assert.strictEqual(r.integra, false);
  assert.strictEqual(r.primerRoto, 3);
});

test('verificarCadena detecta que se editó el nombre de quien hizo el cambio', async () => {
  const ev = await cadena(3);
  ev[1] = { ...ev[1], porNombre: 'Otra Persona' };
  const r = await verificarCadena(ev);
  assert.strictEqual(r.integra, false);
  assert.strictEqual(r.primerRoto, 2);
});

test('verificarCadena detecta un hashPrevio que no es el hash del evento anterior', async () => {
  const ev = await cadena(3);
  /* Se recalcula el hash propio del evento 2 con otro hashPrevio: el hash propio cuadra
     pero el enlace con el evento 1 no. */
  const falso = 'f'.repeat(64);
  const base = { ...ev[1] };
  ev[1] = { ...base, hashPrevio: falso, hash: await hashEvento(base, falso) };
  const r = await verificarCadena(ev);
  assert.strictEqual(r.integra, false);
  assert.strictEqual(r.primerRoto, 2);
});

test('verificarCadena detecta un seq faltante y marca el evento posterior al hueco', async () => {
  const ev = await cadena(4);
  ev.splice(1, 1); // quita el seq 2
  const r = await verificarCadena(ev);
  assert.strictEqual(r.integra, false);
  assert.strictEqual(r.primerRoto, 3);
});

test('verificarCadena no puede comprobar el enlace del primer evento cargado, pero sí su propio hash', async () => {
  const completa = await cadena(5);
  const recorte = completa.slice(2); // seq 3..5: el 3 enlaza con un evento no cargado
  assert.strictEqual((await verificarCadena(recorte)).integra, true);
  recorte[0] = { ...recorte[0], porUid: 'uX' };
  const r = await verificarCadena(recorte);
  assert.strictEqual(r.integra, false);
  assert.strictEqual(r.primerRoto, 3);
});

test('verificarCadena omite los eventos sin sellar (anteriores a la cadena) y los cuenta aparte', async () => {
  const viejos = [
    evento(1, T0, 'u1', [escalar('t_s', 1, 2)], { hash: null, hashPrevio: null }),
    evento(2, T0 + MIN, 'u1', [escalar('t_s', 2, 3)]), // sin los campos de sello
  ];
  const sellados = await cadena(2, 3, null);
  const r = await verificarCadena([...viejos, ...sellados]);
  assert.deepStrictEqual(r, { integra: true, primerRoto: null, sinSellar: 2, verificados: 2, sinSellarTrasCadena: null });
  const soloViejos = await verificarCadena(viejos);
  assert.deepStrictEqual(soloViejos, { integra: true, primerRoto: null, sinSellar: 2, verificados: 0, sinSellarTrasCadena: null });
});

test('un evento sin sellar tras la cadena se informa aparte (no es "cadena rota") y la cadena posterior sigue enlazando', async () => {
  const ev = await cadena(4);
  /* Instancia vieja: el evento 3 quedó sin sellar y el 4 enlaza con el último sellado (el 2). */
  const base3 = { ...ev[2], hash: null, hashPrevio: null };
  const base4 = { ...ev[3] };
  const hash4 = await hashEvento(base4, ev[1].hash);
  const r = await verificarCadena([ev[0], ev[1], base3, { ...base4, hashPrevio: ev[1].hash, hash: hash4 }]);
  assert.deepStrictEqual(r, { integra: true, primerRoto: null, sinSellar: 1, verificados: 3, sinSellarTrasCadena: 3 });
});

test('verificarCadena: un hash despojado en medio de la cadena rompe el evento siguiente y se informa el sin sellar', async () => {
  const ev = await cadena(4);
  const r = await verificarCadena([ev[0], ev[1], { ...ev[2], hash: null, hashPrevio: null }, ev[3]]);
  assert.strictEqual(r.integra, false);
  assert.strictEqual(r.primerRoto, 4); // el 4 enlaza con el hash original del 3, no con el del 2
  assert.strictEqual(r.sinSellarTrasCadena, 3);
});

test('prefijo despojado de hashes: el evento 2 sellado con hashPrevio no nulo tras uno sin sellar es roto', async () => {
  const ev = await cadena(3);
  const r = await verificarCadena([{ ...ev[0], hash: null, hashPrevio: null }, ev[1], ev[2]], { hayMas: false });
  assert.strictEqual(r.integra, false);
  assert.strictEqual(r.primerRoto, 2);
  assert.strictEqual(r.sinSellar, 1);
  /* También con hayMas: tras un evento cargado sin sellar, el sellado debe empezar en null. */
  const conMas = await verificarCadena([{ ...ev[0], hash: null, hashPrevio: null }, ev[1], ev[2]]);
  assert.strictEqual(conMas.integra, false);
  assert.strictEqual(conMas.primerRoto, 2);
});

test('verificarCadena: tras eventos sin sellar, el primer sellado con hashPrevio null es válido', async () => {
  const viejo = evento(1, T0, 'u1', [], { hash: null });
  const sellados = await cadena(2, 2, null);
  const r = await verificarCadena([viejo, ...sellados], { hayMas: false });
  assert.deepStrictEqual(r, { integra: true, primerRoto: null, sinSellar: 1, verificados: 2, sinSellarTrasCadena: null });
});

test('con hayMas false el primer evento cargado debe ser el seq 1', async () => {
  const recorte = (await cadena(5)).slice(1); // seq 2..5, cabeza borrada
  const r = await verificarCadena(recorte, { hayMas: false });
  assert.strictEqual(r.integra, false);
  assert.strictEqual(r.primerRoto, 2);
  /* Con hayMas (valor por defecto) el mismo recorte es una página normal. */
  assert.strictEqual((await verificarCadena(recorte)).integra, true);
  assert.strictEqual((await verificarCadena(recorte, { hayMas: true })).integra, true);
});

test('con hayMas false el primer evento sellado debe tener hashPrevio null', async () => {
  const base = evento(1, T0, 'u1', [escalar('t_s', 1, 2)]);
  const falso = 'e'.repeat(64);
  const ev = { ...base, hashPrevio: falso, hash: await hashEvento(base, falso) };
  const r = await verificarCadena([ev], { hayMas: false });
  assert.strictEqual(r.integra, false);
  assert.strictEqual(r.primerRoto, 1);
  assert.strictEqual((await verificarCadena([ev], { hayMas: true })).integra, true);
});

test('un registro entero sin sellar no se puede comprobar: verificados 0', async () => {
  const todos = (await cadena(3)).map((e) => ({ ...e, hash: null, hashPrevio: null }));
  const r = await verificarCadena(todos, { hayMas: false });
  assert.deepStrictEqual(r, { integra: true, primerRoto: null, sinSellar: 3, verificados: 0, sinSellarTrasCadena: null });
});

test('verificarCadena detecta un seq duplicado', async () => {
  const ev = await cadena(3);
  const r = await verificarCadena([ev[0], ev[1], { ...ev[1] }, ev[2]]);
  assert.strictEqual(r.integra, false);
  assert.strictEqual(r.primerRoto, 2);
});

test('verificarCadena detecta un seq que no es un entero', async () => {
  const ev = await cadena(3);
  const r = await verificarCadena([ev[0], { ...ev[1], seq: '2' }, ev[2]]);
  assert.strictEqual(r.integra, false);
  assert.strictEqual(r.primerRoto, '2');
  const sinSeq = await verificarCadena([ev[0], { ...ev[1], seq: undefined }, ev[2]]);
  assert.strictEqual(sinSeq.integra, false);
  assert.strictEqual(sinSeq.primerRoto, null);
});

test('verificarCadena acepta los eventos en orden descendente tal como los lee la vista', async () => {
  const ev = await cadena(3);
  const r = await verificarCadena([...ev].reverse());
  assert.strictEqual(r.integra, true);
});
