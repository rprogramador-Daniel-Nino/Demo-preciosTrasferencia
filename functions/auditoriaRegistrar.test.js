const { test } = require('node:test');
const assert = require('node:assert');
const { Timestamp } = require('firebase-admin/firestore');
const { extraerEstadoClave } = require('./auditoriaEstudio');
const {
  registrarAuditoria, manejarEventoAuditoria, esErrorTransitorio, autorDeScript,
} = require('./auditoriaRegistrar');
const { hashEvento } = require('./auditoriaHash');

const RUTA = 'usuarios/uCreador/estudios/est1';
const EN_MS = 1765900000000;

/* Firestore rechaza undefined en cualquier profundidad (y arreglos dentro de arreglos). */
function validarEscribible(valor, ruta = 'dato') {
  assert.notStrictEqual(valor, undefined, `${ruta} es undefined`);
  if (Array.isArray(valor)) {
    valor.forEach((x, i) => {
      assert.ok(!Array.isArray(x), `${ruta}[${i}] es un arreglo anidado`);
      validarEscribible(x, `${ruta}[${i}]`);
    });
  } else if (valor !== null && typeof valor === 'object' && !(valor instanceof Timestamp)) {
    Object.keys(valor).forEach((k) => validarEscribible(valor[k], `${ruta}.${k}`));
  }
}

/* Doble en memoria de Firestore: transacciones con lecturas-antes-que-escrituras, como el real. */
function crearDb(inicial = {}) {
  const docs = new Map(Object.entries(inicial));
  const db = {
    docs,
    transacciones: 0,
    doc: (ruta) => ({ path: ruta }),
    async runTransaction(fn) {
      db.transacciones += 1;
      const pendientes = new Map();
      let escribio = false;
      const tx = {
        async get(ref) {
          assert.ok(!escribio, 'lectura despues de una escritura dentro de la transaccion');
          const dato = docs.get(ref.path);
          return { exists: dato !== undefined, data: () => dato };
        },
        set(ref, datos) {
          validarEscribible(datos, ref.path);
          escribio = true;
          pendientes.set(ref.path, datos);
        },
      };
      const r = await fn(tx);
      pendientes.forEach((v, k) => docs.set(k, v));
      return r;
    },
  };
  return db;
}

const AUTOR_OK = async (uid) => ({ nombre: `Nombre de ${uid}`, correo: `${uid}@crconsultorescolombia.com` });

function base(db, extra = {}) {
  return {
    db,
    rutaEstudio: RUTA,
    eventId: 'ev-1',
    antes: { ent: 'ACME', t_s: 100 },
    despues: { ent: 'ACME', t_s: 150 },
    updateTimeMs: EN_MS,
    autorUid: 'uAna',
    resolverAutor: AUTOR_OK,
    ...extra,
  };
}

test('escribe el evento y avanza la cabecera', async () => {
  const db = crearDb();
  const r = await registrarAuditoria(base(db));
  assert.deepStrictEqual(r, { escritos: 1 });
  const evento = db.docs.get(`${RUTA}/auditoria/ev-1`);
  assert.ok(evento, 'falta el documento del evento');
  assert.strictEqual(evento.seq, 1);
  assert.strictEqual(evento.tipo, 'modificado');
  assert.strictEqual(evento.enMs, EN_MS);
  assert.ok(evento.en instanceof Timestamp);
  assert.strictEqual(evento.en.toMillis(), EN_MS);
  assert.strictEqual(evento.porUid, 'uAna');
  assert.strictEqual(evento.porNombre, 'Nombre de uAna');
  assert.strictEqual(evento.porCorreo, 'uAna@crconsultorescolombia.com');
  assert.strictEqual(evento.atribucionIncierta, false);
  assert.strictEqual(evento.hashPrevio, null);
  assert.match(evento.hash, /^[0-9a-f]{64}$/);
  assert.strictEqual(evento.cambios[0].campo, 't_s');
  const cabeza = db.docs.get(`${RUTA}/auditoriaCabeza/actual`);
  assert.strictEqual(cabeza.seq, 1);
  assert.strictEqual(cabeza.hash, evento.hash);
  assert.strictEqual(cabeza.updateTimeMs, EN_MS);
  assert.deepStrictEqual(cabeza.estadoClave, extraerEstadoClave({ ent: 'ACME', t_s: 150 }));
});

test('un reintento con el mismo eventId no duplica ni avanza seq', async () => {
  const db = crearDb();
  await registrarAuditoria(base(db));
  const r = await registrarAuditoria(base(db));
  assert.deepStrictEqual(r, { escritos: 0 });
  assert.strictEqual(db.docs.get(`${RUTA}/auditoriaCabeza/actual`).seq, 1);
  assert.strictEqual([...db.docs.keys()].filter((k) => k.includes('/auditoria/')).length, 1);
});

test('un reintento tras un guardado que solo dejo un salto tampoco duplica', async () => {
  /* Hay hueco pero el guardado no cambia nada propio: solo se escribe `<eventId>-salto`. */
  const db = crearDb({
    [`${RUTA}/auditoriaCabeza/actual`]: {
      seq: 3, hash: null, estadoClave: extraerEstadoClave({ t_s: 80 }), updateTimeMs: 1,
    },
  });
  const args = base(db, { antes: { t_s: 100 }, despues: { t_s: 100 } });
  assert.deepStrictEqual(await registrarAuditoria(args), { escritos: 1 });
  assert.ok(db.docs.get(`${RUTA}/auditoria/ev-1-salto`));
  assert.deepStrictEqual(await registrarAuditoria(args), { escritos: 0 });
  assert.strictEqual(db.docs.get(`${RUTA}/auditoriaCabeza/actual`).seq, 4);
});

test('si resolverAutor lanza, el evento se escribe con "Usuario desconocido"', async () => {
  const db = crearDb();
  const r = await registrarAuditoria(base(db, {
    resolverAutor: async () => { throw new Error('auth/user-not-found'); },
  }));
  assert.deepStrictEqual(r, { escritos: 1 });
  const evento = db.docs.get(`${RUTA}/auditoria/ev-1`);
  assert.strictEqual(evento.porNombre, 'Usuario desconocido');
  assert.strictEqual(evento.porCorreo, '');
  assert.strictEqual(evento.porUid, 'uAna');
});

test('si resolverAutor lanza, se deja un console.warn en espanol con el uid y sin datos personales', async () => {
  const db = crearDb();
  const avisos = [];
  const original = console.warn;
  console.warn = (...args) => avisos.push(args.join(' '));
  try {
    await registrarAuditoria(base(db, {
      resolverAutor: async () => { const e = new Error('detalle'); e.code = 'auth/internal-error'; throw e; },
    }));
  } finally {
    console.warn = original;
  }
  assert.strictEqual(avisos.length, 1);
  assert.match(avisos[0], /no se pudo resolver al autor/);
  assert.match(avisos[0], /uAna/);
  assert.match(avisos[0], /auth\/internal-error/);
});

test('sin autorUid no se consulta al resolver, el autor es desconocido e incierto', async () => {
  const db = crearDb();
  let llamadas = 0;
  await registrarAuditoria(base(db, {
    autorUid: '',
    resolverAutor: async () => { llamadas += 1; return { nombre: 'X', correo: 'x@y' }; },
  }));
  assert.strictEqual(llamadas, 0);
  const evento = db.docs.get(`${RUTA}/auditoria/ev-1`);
  assert.strictEqual(evento.porNombre, 'Usuario desconocido');
  assert.strictEqual(evento.porUid, '');
  assert.strictEqual(evento.atribucionIncierta, true);
});

test('si el guardado no cambia nada clave no se escribe nada', async () => {
  const db = crearDb();
  const r = await registrarAuditoria(base(db, {
    antes: { ent: 'ACME', gastoIA: { total: 1 } },
    despues: { ent: 'ACME', gastoIA: { total: 2 } },
  }));
  assert.deepStrictEqual(r, { escritos: 0 });
  assert.strictEqual(db.docs.size, 0);
});

test('dos eventos con ids distintos reciben seq consecutivos', async () => {
  const db = crearDb();
  await registrarAuditoria(base(db, { eventId: 'ev-1' }));
  await registrarAuditoria(base(db, {
    eventId: 'ev-2', antes: { ent: 'ACME', t_s: 150 }, despues: { ent: 'ACME', t_s: 200 }, updateTimeMs: EN_MS + 1000,
  }));
  assert.strictEqual(db.docs.get(`${RUTA}/auditoria/ev-1`).seq, 1);
  assert.strictEqual(db.docs.get(`${RUTA}/auditoria/ev-2`).seq, 2);
  assert.strictEqual(db.docs.get(`${RUTA}/auditoriaCabeza/actual`).seq, 2);
});

test('un hueco escribe el salto con id "<eventId>-salto" antes del evento normal', async () => {
  const db = crearDb({
    [`${RUTA}/auditoriaCabeza/actual`]: {
      seq: 7, hash: null, estadoClave: extraerEstadoClave({ ent: 'ACME', t_s: 80 }), updateTimeMs: 1,
    },
  });
  const r = await registrarAuditoria(base(db));
  assert.deepStrictEqual(r, { escritos: 2 });
  const salto = db.docs.get(`${RUTA}/auditoria/ev-1-salto`);
  const normal = db.docs.get(`${RUTA}/auditoria/ev-1`);
  assert.strictEqual(salto.tipo, 'salto');
  assert.strictEqual(salto.seq, 8);
  assert.strictEqual(salto.porUid, '');
  assert.strictEqual(normal.seq, 9);
  assert.strictEqual(db.docs.get(`${RUTA}/auditoriaCabeza/actual`).seq, 9);
});

/* ── cadena de hashes ── */

const sinSello = ({ hash, hashPrevio, en, ...resto }) => resto;

test('el primer evento del estudio tiene hashPrevio null y su hash recalculable', async () => {
  const db = crearDb();
  await registrarAuditoria(base(db));
  const e = db.docs.get(`${RUTA}/auditoria/ev-1`);
  assert.strictEqual(e.hashPrevio, null);
  assert.strictEqual(e.hash, hashEvento(sinSello(e), null));
});

test('el hashPrevio del segundo evento es el hash del primero y la cabecera guarda el del ultimo', async () => {
  const db = crearDb();
  await registrarAuditoria(base(db, { eventId: 'ev-1' }));
  await registrarAuditoria(base(db, {
    eventId: 'ev-2', antes: { ent: 'ACME', t_s: 150 }, despues: { ent: 'ACME', t_s: 200 }, updateTimeMs: EN_MS + 1000,
  }));
  const e1 = db.docs.get(`${RUTA}/auditoria/ev-1`);
  const e2 = db.docs.get(`${RUTA}/auditoria/ev-2`);
  assert.strictEqual(e2.hashPrevio, e1.hash);
  assert.strictEqual(e2.hash, hashEvento(sinSello(e2), e1.hash));
  assert.notStrictEqual(e2.hash, e1.hash);
  assert.strictEqual(db.docs.get(`${RUTA}/auditoriaCabeza/actual`).hash, e2.hash);
});

test('un salto y su evento normal quedan encadenados en orden y la cabecera guarda el del normal', async () => {
  const hashCabeza = 'b'.repeat(64);
  const db = crearDb({
    [`${RUTA}/auditoriaCabeza/actual`]: {
      seq: 7, hash: hashCabeza, estadoClave: extraerEstadoClave({ ent: 'ACME', t_s: 80 }), updateTimeMs: 1,
    },
  });
  await registrarAuditoria(base(db));
  const salto = db.docs.get(`${RUTA}/auditoria/ev-1-salto`);
  const normal = db.docs.get(`${RUTA}/auditoria/ev-1`);
  assert.strictEqual(salto.hashPrevio, hashCabeza);
  assert.strictEqual(salto.hash, hashEvento(sinSello(salto), hashCabeza));
  assert.strictEqual(normal.hashPrevio, salto.hash);
  assert.strictEqual(normal.hash, hashEvento(sinSello(normal), salto.hash));
  assert.strictEqual(db.docs.get(`${RUTA}/auditoriaCabeza/actual`).hash, normal.hash);
});

test('un reintento con el mismo eventId no reencadena ni cambia la cabecera', async () => {
  const db = crearDb();
  await registrarAuditoria(base(db));
  const antesEvento = { ...db.docs.get(`${RUTA}/auditoria/ev-1`) };
  const antesCabeza = { ...db.docs.get(`${RUTA}/auditoriaCabeza/actual`) };
  await registrarAuditoria(base(db));
  assert.deepStrictEqual(db.docs.get(`${RUTA}/auditoria/ev-1`), antesEvento);
  assert.deepStrictEqual(db.docs.get(`${RUTA}/auditoriaCabeza/actual`), antesCabeza);
});

test('una cabecera sin hash (anterior a la cadena) deja el primer evento con hashPrevio null', async () => {
  const db = crearDb({
    [`${RUTA}/auditoriaCabeza/actual`]: {
      seq: 2, hash: null, estadoClave: extraerEstadoClave({ ent: 'ACME', t_s: 100 }), updateTimeMs: 1,
    },
  });
  await registrarAuditoria(base(db));
  const e = db.docs.get(`${RUTA}/auditoria/ev-1`);
  assert.strictEqual(e.seq, 3);
  assert.strictEqual(e.hashPrevio, null);
  assert.match(e.hash, /^[0-9a-f]{64}$/);
});

test('sin eventos (linea base) la cabecera conserva su hash', async () => {
  const db = crearDb({
    [`${RUTA}/auditoriaCabeza/actual`]: { seq: 4, hash: 'c'.repeat(64), updateTimeMs: 1 },
  });
  const r = await registrarAuditoria(base(db, { antes: null, antesDesconocido: true, autorIncierto: true }));
  assert.deepStrictEqual(r, { escritos: 0 });
  assert.strictEqual(db.docs.get(`${RUTA}/auditoriaCabeza/actual`).hash, 'c'.repeat(64));
  assert.strictEqual(db.docs.get(`${RUTA}/auditoriaCabeza/actual`).seq, 4);
});

test('antesDesconocido sin cabecera escribe solo la cabecera base, sin eventos', async () => {
  const db = crearDb();
  const r = await registrarAuditoria(base(db, { antes: null, antesDesconocido: true, autorIncierto: true }));
  assert.deepStrictEqual(r, { escritos: 0 });
  const cabeza = db.docs.get(`${RUTA}/auditoriaCabeza/actual`);
  assert.strictEqual(cabeza.seq, 0);
  assert.strictEqual(cabeza.updateTimeMs, EN_MS);
  assert.deepStrictEqual(cabeza.estadoClave, extraerEstadoClave({ ent: 'ACME', t_s: 150 }));
  assert.strictEqual([...db.docs.keys()].filter((k) => k.includes('/auditoria/')).length, 0);
});

test('autorIncierto marca el evento con atribucionIncierta', async () => {
  const db = crearDb();
  await registrarAuditoria(base(db, { autorIncierto: true }));
  assert.strictEqual(db.docs.get(`${RUTA}/auditoria/ev-1`).atribucionIncierta, true);
});

/* ── manejarEventoAuditoria: extrae antes/despues del evento v2 ── */

function snap(datosEstudio, { existe = true, actualizadoPor = 'uAna', updateMs = EN_MS } = {}) {
  return {
    exists: existe,
    updateTime: existe ? Timestamp.fromMillis(updateMs) : undefined,
    data: () => (existe ? { datos: datosEstudio, actualizadoPor } : undefined),
  };
}

function evento(extra = {}) {
  return {
    id: 'ev-9',
    params: { uid: 'uCreador', estudioId: 'est1' },
    data: { before: snap({ ent: 'ACME', t_s: 100 }), after: snap({ ent: 'ACME', t_s: 150 }) },
    ...extra,
  };
}

test('manejarEvento: usa actualizadoPor (no el uid de la ruta) como autor y el id del evento', async () => {
  const db = crearDb();
  const consultados = [];
  const r = await manejarEventoAuditoria(evento(), {
    db,
    resolverAutor: async (uid) => { consultados.push(uid); return { nombre: 'Ana', correo: 'ana@x' }; },
  });
  assert.deepStrictEqual(r, { escritos: 1 });
  assert.deepStrictEqual(consultados, ['uAna']);
  const e = db.docs.get('usuarios/uCreador/estudios/est1/auditoria/ev-9');
  assert.strictEqual(e.porUid, 'uAna');
  assert.strictEqual(e.atribucionIncierta, false);
});

test('manejarEvento: sin actualizadoPor el autor es desconocido e incierto y el resolver no corre', async () => {
  const db = crearDb();
  let llamadas = 0;
  const ev = evento({ data: { before: snap({ t_s: 1 }), after: snap({ t_s: 2 }, { actualizadoPor: '' }) } });
  await manejarEventoAuditoria(ev, {
    db, resolverAutor: async () => { llamadas += 1; return { nombre: 'X', correo: '' }; },
  });
  assert.strictEqual(llamadas, 0);
  const e = db.docs.get('usuarios/uCreador/estudios/est1/auditoria/ev-9');
  assert.strictEqual(e.porNombre, 'Usuario desconocido');
  assert.strictEqual(e.atribucionIncierta, true);
});

test('manejarEvento: un documento borrado (sin after) no hace nada', async () => {
  const db = crearDb();
  const ev = evento({ data: { before: snap({ t_s: 1 }), after: snap(null, { existe: false }) } });
  const r = await manejarEventoAuditoria(ev, { db, resolverAutor: AUTOR_OK });
  assert.deepStrictEqual(r, { escritos: 0 });
  assert.strictEqual(db.docs.size, 0);
});

test('manejarEvento: una creacion (before inexistente) emite el evento creado', async () => {
  const db = crearDb();
  const ev = evento({ data: { before: snap(null, { existe: false }), after: snap({ ent: 'ACME' }) } });
  const r = await manejarEventoAuditoria(ev, { db, resolverAutor: AUTOR_OK });
  assert.deepStrictEqual(r, { escritos: 1 });
  assert.strictEqual(db.docs.get('usuarios/uCreador/estudios/est1/auditoria/ev-9').tipo, 'creado');
});

test('manejarEvento: sin event.data (payload grande) lee el documento con Admin y marca la atribucion incierta', async () => {
  const db = crearDb({
    'usuarios/uCreador/estudios/est1/auditoriaCabeza/actual': {
      seq: 2, hash: null, estadoClave: extraerEstadoClave({ ent: 'ACME', t_s: 100 }), updateTimeMs: 1,
    },
  });
  const rutasLeidas = [];
  const ev = evento({ data: undefined });
  const r = await manejarEventoAuditoria(ev, {
    db,
    resolverAutor: AUTOR_OK,
    leerDocumento: async (ruta) => { rutasLeidas.push(ruta); return snap({ ent: 'ACME', t_s: 150 }); },
  });
  assert.deepStrictEqual(rutasLeidas, ['usuarios/uCreador/estudios/est1']);
  assert.deepStrictEqual(r, { escritos: 1 });
  const e = db.docs.get('usuarios/uCreador/estudios/est1/auditoria/ev-9');
  assert.strictEqual(e.atribucionIncierta, true);
  assert.strictEqual(e.seq, 3);
  assert.strictEqual(e.cambios[0].antes, 100);
  assert.strictEqual(e.cambios[0].despues, 150);
});

test('manejarEvento: sin event.data y el documento ya no existe no hace nada', async () => {
  const db = crearDb();
  const r = await manejarEventoAuditoria(evento({ data: undefined }), {
    db, resolverAutor: AUTOR_OK, leerDocumento: async () => snap(null, { existe: false }),
  });
  assert.deepStrictEqual(r, { escritos: 0 });
  assert.strictEqual(db.docs.size, 0);
});

/* ── Errores transitorios vs permanentes (retry: true) ── */

function conCodigo(codigo, mensaje = 'fallo') {
  const e = new Error(mensaje);
  e.code = codigo;
  return e;
}

/* Silencia y captura console.error durante `fn`, y lo restaura siempre. */
async function capturandoConsoleError(fn) {
  const original = console.error;
  const llamadas = [];
  console.error = (...args) => { llamadas.push(args.join(' ')); };
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return llamadas;
}

test('esErrorTransitorio: codigos gRPC transitorios (1, 2, 4, 8, 10, 13, 14, 16) y errores de red reintentan', () => {
  [1, 2, 4, 8, 10, 13, 14, 16].forEach((c) => assert.strictEqual(esErrorTransitorio(conCodigo(c)), true, `codigo ${c}`));
  assert.strictEqual(esErrorTransitorio(conCodigo('ECONNRESET')), true);
  assert.strictEqual(esErrorTransitorio(conCodigo('unavailable')), true);
  assert.strictEqual(esErrorTransitorio(new Error('socket hang up')), true, 'sin codigo: transitorio');
});

test('esErrorTransitorio: codigos permanentes y errores de programacion no reintentan', () => {
  [3, 5, 6, 7, 9].forEach((c) => assert.strictEqual(esErrorTransitorio(conCodigo(c)), false, `codigo ${c}`));
  assert.strictEqual(esErrorTransitorio(conCodigo('app/invalid-credential')), false);
  assert.strictEqual(esErrorTransitorio(new TypeError('x')), false);
  assert.strictEqual(esErrorTransitorio(new RangeError('x')), false);
  assert.strictEqual(esErrorTransitorio(new SyntaxError('x')), false);
});

test('manejarEvento: un error transitorio de la transaccion se relanza (para que retry lo reintente)', async () => {
  const db = crearDb();
  db.runTransaction = async () => { throw conCodigo(14, 'UNAVAILABLE'); };
  await assert.rejects(
    manejarEventoAuditoria(evento(), { db, resolverAutor: AUTOR_OK }),
    (err) => err.code === 14
  );
});

test('manejarEvento: CANCELLED (1), UNKNOWN (2) y UNAUTHENTICATED (16) se relanzan como transitorios', async () => {
  for (const codigo of [1, 2, 16]) {
    const db = crearDb();
    db.runTransaction = async () => { throw conCodigo(codigo, 'transitorio'); };
    await assert.rejects(
      manejarEventoAuditoria(evento(), { db, resolverAutor: AUTOR_OK }),
      (err) => err.code === codigo,
      `codigo ${codigo}`
    );
  }
});

test('manejarEvento: los codigos permanentes (3, 5, 7, 9) se registran y NO se relanzan', async () => {
  for (const codigo of [3, 5, 7, 9]) {
    const db = crearDb();
    db.runTransaction = async () => { throw conCodigo(codigo, 'permanente'); };
    let r;
    const logs = await capturandoConsoleError(async () => {
      r = await manejarEventoAuditoria(evento(), { db, resolverAutor: AUTOR_OK });
    });
    assert.deepStrictEqual(r, { escritos: 0 }, `codigo ${codigo}`);
    assert.strictEqual(logs.length, 1, `codigo ${codigo}`);
  }
});

test('manejarEvento: un error transitorio al leer el documento (sin event.data) se relanza', async () => {
  const db = crearDb();
  await assert.rejects(
    manejarEventoAuditoria(evento({ data: undefined }), {
      db, resolverAutor: AUTOR_OK, leerDocumento: async () => { throw conCodigo(4, 'DEADLINE_EXCEEDED'); },
    }),
    (err) => err.code === 4
  );
});

test('manejarEvento: un error permanente (INVALID_ARGUMENT) se registra con id y ruta y NO se relanza', async () => {
  const db = crearDb();
  db.runTransaction = async () => { throw conCodigo(3, 'documento demasiado grande'); };
  let r;
  const logs = await capturandoConsoleError(async () => {
    r = await manejarEventoAuditoria(evento(), { db, resolverAutor: AUTOR_OK });
  });
  assert.deepStrictEqual(r, { escritos: 0 });
  assert.strictEqual(logs.length, 1);
  assert.match(logs[0], /ev-9/);
  assert.match(logs[0], /usuarios\/uCreador\/estudios\/est1/);
  assert.match(logs[0], /documento demasiado grande/);
});

test('manejarEvento: un TypeError (defecto del codigo) se registra y NO se relanza', async () => {
  const db = crearDb();
  db.runTransaction = async () => { null.x; }; // eslint-disable-line no-unused-expressions
  let r;
  const logs = await capturandoConsoleError(async () => {
    r = await manejarEventoAuditoria(evento(), { db, resolverAutor: AUTOR_OK });
  });
  assert.deepStrictEqual(r, { escritos: 0 });
  assert.strictEqual(logs.length, 1);
  assert.match(logs[0], /ev-9/);
  assert.match(logs[0], /TypeError/);
});

/* ── Autores de script ── */

test('autorDeScript: "script:<nombre>" se usa tal cual y lo demas devuelve null', () => {
  assert.deepStrictEqual(autorDeScript('script:migracion'), { nombre: 'script:migracion', correo: '' });
  assert.strictEqual(autorDeScript('uAna'), null);
  assert.strictEqual(autorDeScript('script:'), null);
  assert.strictEqual(autorDeScript(''), null);
  assert.strictEqual(autorDeScript(undefined), null);
});
