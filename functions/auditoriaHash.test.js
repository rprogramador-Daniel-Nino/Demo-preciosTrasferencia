const { test } = require('node:test');
const assert = require('node:assert');
const { canonico, hashEvento, sellar } = require('./auditoriaHash');

/* VECTOR COMPARTIDO: el mismo evento y los mismos hashes están pegados en
   `frontend/src/services/trazabilidad.test.js`. Si una de las dos implementaciones cambia su
   canonización, una de las dos pruebas se rompe. No recalcular sin cambiar las dos. */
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

test('vector compartido: el hash del primer evento (hashPrevio null) es el esperado', () => {
  assert.strictEqual(hashEvento(EVENTO_VECTOR, null), HASH_ESPERADO_SIN_PREVIO);
});

test('vector compartido: el hash con un hashPrevio de 64 hexadecimales es el esperado', () => {
  assert.strictEqual(hashEvento(EVENTO_VECTOR, HASH_PREVIO_VECTOR), HASH_ESPERADO_CON_PREVIO);
});

test('canonico ordena las claves recursivamente, conserva el orden de los arreglos y no deja espacios', () => {
  assert.strictEqual(canonico({ b: 1, a: { d: [3, 1, 2], c: 'x' } }), '{"a":{"c":"x","d":[3,1,2]},"b":1}');
  assert.strictEqual(canonico({ a: 1, b: 2 }), canonico({ b: 2, a: 1 }));
});

test('canonico nunca emite undefined: se omite la clave y en un arreglo es null', () => {
  assert.strictEqual(canonico({ a: undefined, b: 1 }), '{"b":1}');
  assert.strictEqual(canonico([undefined, 1]), '[null,1]');
  assert.strictEqual(canonico(undefined), 'null');
  assert.ok(!canonico({ x: { y: undefined } }).includes('undefined'));
});

test('canonico escapa como JSON y respeta el texto no ASCII', () => {
  assert.strictEqual(canonico({ 'a"b': 'ñ\n"' }), '{"a\\"b":"ñ\\n\\""}');
});

test('el hash no depende de hash, hashPrevio ni en del evento (el hashPrevio entra como argumento)', () => {
  const a = hashEvento(EVENTO_VECTOR, null);
  const b = hashEvento({ ...EVENTO_VECTOR, hash: 'x', hashPrevio: 'y', en: new Date(0), id: 'ev-1' }, null);
  assert.strictEqual(a, b);
});

test('el hash cambia si se altera cualquier campo cubierto, incluido el nombre del autor', () => {
  const original = hashEvento(EVENTO_VECTOR, null);
  const cambios = JSON.parse(JSON.stringify(EVENTO_VECTOR.cambios));
  cambios[0].despues = 1;
  assert.notStrictEqual(hashEvento({ ...EVENTO_VECTOR, cambios }, null), original);
  assert.notStrictEqual(hashEvento({ ...EVENTO_VECTOR, porNombre: 'Otra Persona' }, null), original);
  assert.notStrictEqual(hashEvento({ ...EVENTO_VECTOR, porCorreo: 'x@y.com' }, null), original);
  assert.notStrictEqual(hashEvento({ ...EVENTO_VECTOR, seq: 43 }, null), original);
  assert.notStrictEqual(hashEvento({ ...EVENTO_VECTOR, enMs: EVENTO_VECTOR.enMs + 1 }, null), original);
  assert.notStrictEqual(hashEvento({ ...EVENTO_VECTOR, truncado: true }, null), original);
  assert.notStrictEqual(hashEvento(EVENTO_VECTOR, HASH_PREVIO_VECTOR), original);
});

test('un campo ausente cuenta como null: nunca llega undefined a la entrada del hash', () => {
  const { truncado, ...sinTruncado } = EVENTO_VECTOR;
  assert.strictEqual(hashEvento(sinTruncado, null), hashEvento({ ...EVENTO_VECTOR, truncado: null }, null));
  assert.strictEqual(hashEvento({ ...EVENTO_VECTOR, truncado: undefined }, null), hashEvento({ ...EVENTO_VECTOR, truncado: null }, null));
});

test('sellar encadena: el hashPrevio del segundo es el hash del primero', () => {
  const e1 = { ...EVENTO_VECTOR, seq: 1 };
  const e2 = { ...EVENTO_VECTOR, seq: 2, porNombre: 'Luis' };
  const [s1, s2] = sellar([e1, e2], null);
  assert.strictEqual(s1.hashPrevio, null);
  assert.strictEqual(s1.hash, hashEvento(e1, null));
  assert.strictEqual(s2.hashPrevio, s1.hash);
  assert.strictEqual(s2.hash, hashEvento(e2, s1.hash));
  assert.match(s1.hash, /^[0-9a-f]{64}$/);
});

test('sellar parte del hashPrevio dado y no muta los eventos de entrada', () => {
  const entrada = [{ ...EVENTO_VECTOR }];
  const [s] = sellar(entrada, HASH_PREVIO_VECTOR);
  assert.strictEqual(s.hashPrevio, HASH_PREVIO_VECTOR);
  assert.strictEqual(s.hash, HASH_ESPERADO_CON_PREVIO);
  assert.ok(!('hash' in entrada[0]) && !('hashPrevio' in entrada[0]));
  assert.deepStrictEqual(sellar([], null), []);
});
