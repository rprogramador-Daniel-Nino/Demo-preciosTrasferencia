const { test } = require('node:test');
const assert = require('node:assert');
const { extraerEstadoClave } = require('./auditoriaEstudio');
const { planificarEventos } = require('./auditoriaEventos');

const AUTOR = { uid: 'u1', nombre: 'Ana Pérez', correo: 'ana@crconsultorescolombia.com', incierto: false };
const EN_MS = 1765900000000;

/* Que ninguna parte del resultado contenga undefined (Firestore lo rechaza). */
function sinUndefined(valor, ruta = 'resultado') {
  assert.notStrictEqual(valor, undefined, `${ruta} es undefined`);
  if (Array.isArray(valor)) valor.forEach((x, i) => sinUndefined(x, `${ruta}[${i}]`));
  else if (valor !== null && typeof valor === 'object') {
    Object.keys(valor).forEach((k) => sinUndefined(valor[k], `${ruta}.${k}`));
  }
}

test('sin cabecera, el primer evento toma el antes como linea base y no emite salto', () => {
  const antes = { ent: 'ACME', t_s: 100 };
  const despues = { ent: 'ACME', t_s: 150 };
  const { eventos, cabezaNueva } = planificarEventos({
    antes, despues, cabeza: null, autor: AUTOR, enMs: EN_MS,
  });
  assert.strictEqual(eventos.length, 1);
  assert.strictEqual(eventos[0].tipo, 'modificado');
  assert.strictEqual(eventos[0].seq, 1);
  assert.strictEqual(eventos.filter((e) => e.tipo === 'salto').length, 0);
  assert.strictEqual(cabezaNueva.seq, 1);
  assert.strictEqual(cabezaNueva.hash, null);
  sinUndefined({ eventos, cabezaNueva });
});

test('un guardado que solo cambia gastoIA no emite evento y la cabecera no cambia', () => {
  const antes = { ent: 'ACME', gastoIA: { total: 1 } };
  const despues = { ent: 'ACME', gastoIA: { total: 2 } };
  const cabeza = { seq: 4, hash: 'abc', estadoClave: extraerEstadoClave(antes), updateTimeMs: 1 };
  const r = planificarEventos({ antes, despues, cabeza, autor: AUTOR, enMs: EN_MS });
  assert.deepStrictEqual(r.eventos, []);
  assert.strictEqual(r.cabezaNueva, null);
});

test('un cambio en t_s emite un evento modificado con seq = cabeza.seq + 1 y cabezaNueva.estadoClave igual al estado de despues', () => {
  const antes = { ent: 'ACME', t_s: 100 };
  const despues = { ent: 'ACME', t_s: 150 };
  const cabeza = { seq: 4, hash: 'abc', estadoClave: extraerEstadoClave(antes), updateTimeMs: 1 };
  const { eventos, cabezaNueva } = planificarEventos({
    antes, despues, cabeza, autor: AUTOR, enMs: EN_MS,
  });
  assert.strictEqual(eventos.length, 1);
  const e = eventos[0];
  assert.strictEqual(e.tipo, 'modificado');
  assert.strictEqual(e.seq, 5);
  assert.strictEqual(e.enMs, EN_MS);
  assert.strictEqual(e.porUid, 'u1');
  assert.strictEqual(e.porNombre, 'Ana Pérez');
  assert.strictEqual(e.porCorreo, 'ana@crconsultorescolombia.com');
  assert.strictEqual(e.atribucionIncierta, false);
  assert.strictEqual(e.truncado, false);
  assert.deepStrictEqual(e.otrosCampos, []);
  assert.strictEqual(e.cambios.length, 1);
  assert.strictEqual(e.cambios[0].campo, 't_s');
  assert.strictEqual(e.cambios[0].antes, 100);
  assert.strictEqual(e.cambios[0].despues, 150);
  assert.deepStrictEqual(cabezaNueva, {
    seq: 5, hash: 'abc', estadoClave: extraerEstadoClave(despues), updateTimeMs: EN_MS,
  });
  sinUndefined({ eventos, cabezaNueva });
});

test('si el antes no coincide con cabeza.estadoClave emite primero un evento salto (atribucionIncierta true, autor vacio) y luego el modificado, con seq consecutivos', () => {
  /* La cabecera recuerda t_s = 80; el `antes` del disparador ya trae 100: alguien guardó
     entre ambos y su evento no llegó. */
  const registrado = { ent: 'ACME', t_s: 80 };
  const antes = { ent: 'ACME', t_s: 100 };
  const despues = { ent: 'ACME', t_s: 150 };
  const cabeza = { seq: 7, hash: 'h7', estadoClave: extraerEstadoClave(registrado), updateTimeMs: 1 };
  const { eventos, cabezaNueva } = planificarEventos({
    antes, despues, cabeza, autor: AUTOR, enMs: EN_MS,
  });
  assert.strictEqual(eventos.length, 2);
  const [salto, normal] = eventos;
  assert.strictEqual(salto.tipo, 'salto');
  assert.strictEqual(salto.seq, 8);
  assert.strictEqual(salto.atribucionIncierta, true);
  assert.strictEqual(salto.porUid, '');
  assert.strictEqual(salto.porNombre, '');
  assert.strictEqual(salto.porCorreo, '');
  assert.strictEqual(salto.cambios.length, 1);
  assert.strictEqual(salto.cambios[0].campo, 't_s');
  assert.strictEqual(salto.cambios[0].antes, 80);
  assert.strictEqual(salto.cambios[0].despues, 100);
  assert.strictEqual(normal.tipo, 'modificado');
  assert.strictEqual(normal.seq, 9);
  assert.strictEqual(normal.porUid, 'u1');
  assert.strictEqual(normal.cambios[0].antes, 100);
  assert.strictEqual(normal.cambios[0].despues, 150);
  assert.strictEqual(cabezaNueva.seq, 9);
  assert.deepStrictEqual(cabezaNueva.estadoClave, extraerEstadoClave(despues));
  sinUndefined({ eventos, cabezaNueva });
});

test('estudio nuevo (antes null) emite un evento creado sin cambios', () => {
  const despues = { ent: 'ACME', nit: '900123456' };
  const { eventos, cabezaNueva } = planificarEventos({
    antes: null, despues, cabeza: null, autor: AUTOR, enMs: EN_MS,
  });
  assert.strictEqual(eventos.length, 1);
  const e = eventos[0];
  assert.strictEqual(e.tipo, 'creado');
  assert.strictEqual(e.seq, 1);
  assert.deepStrictEqual(e.cambios, []);
  assert.deepStrictEqual(e.otrosCampos, []);
  assert.strictEqual(e.truncado, false);
  assert.strictEqual(e.porUid, 'u1');
  assert.strictEqual(e.porNombre, 'Ana Pérez');
  assert.strictEqual(e.enMs, EN_MS);
  assert.strictEqual(cabezaNueva.seq, 1);
  assert.deepStrictEqual(cabezaNueva.estadoClave, extraerEstadoClave(despues));
  assert.strictEqual(cabezaNueva.updateTimeMs, EN_MS);
  sinUndefined({ eventos, cabezaNueva });
});

test('un evento con atribucion incierta del autor conserva atribucionIncierta true', () => {
  const antes = { ent: 'ACME', t_s: 100 };
  const despues = { ent: 'ACME', t_s: 150 };
  const { eventos } = planificarEventos({
    antes, despues, cabeza: null, autor: { ...AUTOR, incierto: true }, enMs: EN_MS,
  });
  assert.strictEqual(eventos.length, 1);
  assert.strictEqual(eventos[0].atribucionIncierta, true);
});

test('un autor con campos ausentes no deja undefined en el evento', () => {
  const { eventos, cabezaNueva } = planificarEventos({
    antes: { t_s: 1 }, despues: { t_s: 2 }, cabeza: null, autor: { incierto: true }, enMs: EN_MS,
  });
  assert.strictEqual(eventos[0].porUid, '');
  assert.strictEqual(eventos[0].porNombre, '');
  assert.strictEqual(eventos[0].porCorreo, '');
  sinUndefined({ eventos, cabezaNueva });
});

test('un campo fuera del catalogo cambia: el evento lo nombra en otrosCampos', () => {
  const { eventos } = planificarEventos({
    antes: { ent: 'ACME', campoNuevo: 'a' },
    despues: { ent: 'ACME', campoNuevo: 'b' },
    cabeza: null,
    autor: AUTOR,
    enMs: EN_MS,
  });
  assert.strictEqual(eventos.length, 1);
  assert.deepStrictEqual(eventos[0].cambios, []);
  assert.deepStrictEqual(eventos[0].otrosCampos, ['campoNuevo']);
});

test('con cabecera coincidente y despues igual al antes no emite nada', () => {
  const datos = { ent: 'ACME', t_s: 100 };
  const cabeza = { seq: 2, hash: 'h', estadoClave: extraerEstadoClave(datos), updateTimeMs: 1 };
  const r = planificarEventos({ antes: datos, despues: { ...datos }, cabeza, autor: AUTOR, enMs: EN_MS });
  assert.deepStrictEqual(r.eventos, []);
  assert.strictEqual(r.cabezaNueva, null);
});

test('un salto sin cambio propio del guardado emite solo el salto y avanza la cabecera', () => {
  /* Hay hueco, pero este guardado no cambió nada clave: el salto igual debe quedar escrito. */
  const registrado = { t_s: 80 };
  const antes = { t_s: 100 };
  const cabeza = { seq: 3, hash: 'h3', estadoClave: extraerEstadoClave(registrado), updateTimeMs: 1 };
  const { eventos, cabezaNueva } = planificarEventos({
    antes, despues: { ...antes }, cabeza, autor: AUTOR, enMs: EN_MS,
  });
  assert.strictEqual(eventos.length, 1);
  assert.strictEqual(eventos[0].tipo, 'salto');
  assert.strictEqual(eventos[0].seq, 4);
  assert.strictEqual(cabezaNueva.seq, 4);
  assert.strictEqual(cabezaNueva.hash, 'h3');
});

test('antesDesconocido con cabecera: omite el salto y compara cabeza.estadoClave contra despues con atribucion incierta', () => {
  /* El antes real no se conoce (payload demasiado grande): el hueco y el cambio propio se
     funden en un solo evento normal, sin salto. */
  const registrado = { ent: 'ACME', t_s: 80 };
  const despues = { ent: 'ACME', t_s: 150 };
  const cabeza = { seq: 7, hash: 'h7', estadoClave: extraerEstadoClave(registrado), updateTimeMs: 1 };
  const { eventos, cabezaNueva } = planificarEventos({
    antes: null, despues, cabeza, autor: AUTOR, enMs: EN_MS, antesDesconocido: true,
  });
  assert.strictEqual(eventos.length, 1);
  const e = eventos[0];
  assert.strictEqual(e.tipo, 'modificado');
  assert.strictEqual(e.seq, 8);
  assert.strictEqual(e.atribucionIncierta, true);
  assert.strictEqual(e.porUid, 'u1');
  assert.strictEqual(e.cambios.length, 1);
  assert.strictEqual(e.cambios[0].antes, 80);
  assert.strictEqual(e.cambios[0].despues, 150);
  assert.strictEqual(eventos.filter((x) => x.tipo === 'salto').length, 0);
  assert.strictEqual(cabezaNueva.seq, 8);
  assert.deepStrictEqual(cabezaNueva.estadoClave, extraerEstadoClave(despues));
  sinUndefined({ eventos, cabezaNueva });
});

test('antesDesconocido con cabecera y sin diferencias claves no emite nada', () => {
  const datos = { ent: 'ACME', t_s: 100 };
  const cabeza = { seq: 2, hash: 'h', estadoClave: extraerEstadoClave(datos), updateTimeMs: 1 };
  const r = planificarEventos({
    antes: null, despues: { ...datos }, cabeza, autor: AUTOR, enMs: EN_MS, antesDesconocido: true,
  });
  assert.deepStrictEqual(r.eventos, []);
  assert.strictEqual(r.cabezaNueva, null);
});

test('antesDesconocido sin cabecera: no emite eventos y devuelve la cabecera base con el estado de despues', () => {
  const despues = { ent: 'ACME', t_s: 150 };
  const { eventos, cabezaNueva } = planificarEventos({
    antes: null, despues, cabeza: null, autor: AUTOR, enMs: EN_MS, antesDesconocido: true,
  });
  assert.deepStrictEqual(eventos, []);
  assert.deepStrictEqual(cabezaNueva, {
    seq: 0, hash: null, estadoClave: extraerEstadoClave(despues), updateTimeMs: EN_MS,
  });
  sinUndefined({ eventos, cabezaNueva });
});

test('evento superado: enMs anterior a la cabecera no emite nada ni retrocede la cabecera', () => {
  const antes = { ent: 'ACME', t_s: 100 };
  const despues = { ent: 'ACME', t_s: 150 };
  const cabeza = { seq: 4, hash: 'h', estadoClave: extraerEstadoClave({ ent: 'ACME', t_s: 900 }), updateTimeMs: EN_MS + 5000 };
  const r = planificarEventos({ antes, despues, cabeza, autor: AUTOR, enMs: EN_MS });
  assert.deepStrictEqual(r, { eventos: [], cabezaNueva: null });
  const r2 = planificarEventos({ antes: null, despues, cabeza, autor: AUTOR, enMs: EN_MS, antesDesconocido: true });
  assert.deepStrictEqual(r2, { eventos: [], cabezaNueva: null });
});

test('evento superado: enMs igual al de la cabecera no emite (reentrega)', () => {
  const antes = { ent: 'ACME', t_s: 100 };
  const despues = { ent: 'ACME', t_s: 150 };
  const cabeza = { seq: 4, hash: 'h', estadoClave: extraerEstadoClave(despues), updateTimeMs: EN_MS };
  const r = planificarEventos({ antes, despues, cabeza, autor: AUTOR, enMs: EN_MS });
  assert.deepStrictEqual(r, { eventos: [], cabezaNueva: null });
});

test('entrega invertida: N+1 antes que N produce salto + normal y luego N no produce nada', () => {
  const sN1 = { ent: 'ACME', t_s: 100 }; /* estado antes de N */
  const sN = { ent: 'ACME', t_s: 150 }; /* despues de N, antes de N+1 */
  const sN2 = { ent: 'ACME', t_s: 200 }; /* despues de N+1 */
  const cabeza0 = { seq: 3, hash: null, estadoClave: extraerEstadoClave(sN1), updateTimeMs: EN_MS - 1000 };
  const rN1 = planificarEventos({ antes: sN, despues: sN2, cabeza: cabeza0, autor: AUTOR, enMs: EN_MS + 1000 });
  assert.deepStrictEqual(rN1.eventos.map((e) => e.tipo), ['salto', 'modificado']);
  assert.strictEqual(rN1.cabezaNueva.updateTimeMs, EN_MS + 1000);
  const rN = planificarEventos({ antes: sN1, despues: sN, cabeza: rN1.cabezaNueva, autor: AUTOR, enMs: EN_MS });
  assert.deepStrictEqual(rN, { eventos: [], cabezaNueva: null });
});

test('antesDesconocido con cabecera sin estadoClave conserva seq y hash en la linea base', () => {
  const despues = { ent: 'ACME', t_s: 150 };
  const { eventos, cabezaNueva } = planificarEventos({
    antes: null, despues, cabeza: { seq: 6, hash: 'h6', updateTimeMs: 1 }, autor: AUTOR, enMs: EN_MS, antesDesconocido: true,
  });
  assert.deepStrictEqual(eventos, []);
  assert.deepStrictEqual(cabezaNueva, {
    seq: 6, hash: 'h6', estadoClave: extraerEstadoClave(despues), updateTimeMs: EN_MS,
  });
});
