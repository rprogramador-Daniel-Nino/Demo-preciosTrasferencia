/* Registro transaccional de la auditoría del estudio y lógica del disparador de Firestore.

   Aquí vive todo lo que el disparador (`exports.auditarCambiosEstudio` en `index.js`) hace,
   con la E/S inyectada para poder probarlo con un Firestore en memoria:

   - `registrarAuditoria`: una sola transacción que (1) lee los documentos de evento y sale si
     ya existen (idempotencia ante reintentos: `retry: true` puede entregar el mismo evento
     varias veces), (2) lee la cabecera, (3) planifica con `planificarEventos` y (4) escribe
     los eventos y la cabecera. Firestore exige todas las lecturas antes de la primera
     escritura.
   - `manejarEventoAuditoria`: extrae antes/después/hora/autor de un evento v2 de
     `onDocumentWritten` y llama a la anterior.

   Dónde queda lo escrito (hermanas del documento del estudio):
     <rutaEstudio>/auditoria/<eventId>             evento normal (o 'creado')
     <rutaEstudio>/auditoria/<eventId>-salto       hueco detectado por la autocuración
     <rutaEstudio>/auditoriaCabeza/actual          cabecera { seq, hash, estadoClave, updateTimeMs }

   Cadena de hashes (`auditoriaHash.js`): dentro de la MISMA transacción que asigna `seq`, los
   eventos se sellan a partir del hash de la cabecera (`null` si no hay) y la cabecera guarda
   el hash del último. Así dos guardados simultáneos no pueden bifurcar la cadena: Firestore
   reintenta la transacción perdedora con la cabecera ya actualizada. */

const { Timestamp } = require('firebase-admin/firestore');
const { planificarEventos } = require('./auditoriaEventos');
const { sellar } = require('./auditoriaHash');

const AUTOR_DESCONOCIDO = { nombre: 'Usuario desconocido', correo: '' };

function cadena(v) {
  return typeof v === 'string' ? v : '';
}

/* Resuelve nombre y correo del autor. NUNCA lanza: si la consulta falla (o no hay uid) el
   evento se escribe igual con "Usuario desconocido" — perder un evento de auditoría por no
   poder poner un nombre sería peor que escribirlo sin él. */
async function resolverDatosAutor(uid, resolverAutor) {
  if (!uid || typeof resolverAutor !== 'function') return { ...AUTOR_DESCONOCIDO };
  try {
    const r = await resolverAutor(uid);
    const nombre = cadena(r && r.nombre).trim();
    return { nombre: nombre || AUTOR_DESCONOCIDO.nombre, correo: cadena(r && r.correo) };
  } catch (err) {
    /* Sin este rastro, una caída transitoria de Auth dejaría "Usuario desconocido" sin
       explicación en los logs. Solo el uid y el código del error, nada más personal. */
    console.warn(`auditoria: no se pudo resolver al autor (uid ${uid}): ${(err && err.code) || 'error'}`);
    return { ...AUTOR_DESCONOCIDO };
  }
}

/* Registra los eventos de un guardado del estudio.
   - db:           `{ runTransaction(fn), doc(path) }` (Firestore de Admin o un doble en memoria).
   - rutaEstudio:  `usuarios/<uid>/estudios/<estudioId>`.
   - eventId:      id del evento de Cloud Events; da el id del documento y la idempotencia.
   - antes/despues: `datos` del estudio antes y después (`antes` null si se crea ahora).
   - updateTimeMs: `updateTime` del guardado, en ms.
   - autorUid:     `actualizadoPor` del documento ('' si falta: autor desconocido e incierto).
   - autorIncierto: fuerza `atribucionIncierta` (p. ej. cuando se leyó el documento a mano).
   - antesDesconocido: ver `planificarEventos`.
   - resolverAutor(uid) → { nombre, correo }; si lanza se usa "Usuario desconocido".
   Devuelve `{ escritos }` = número de eventos escritos (0 en un reintento o sin cambios). */
async function registrarAuditoria({
  db, rutaEstudio, eventId, antes, despues, updateTimeMs, autorUid, autorIncierto,
  antesDesconocido, resolverAutor,
}) {
  const uid = cadena(autorUid).trim();
  const datosAutor = await resolverDatosAutor(uid, resolverAutor);
  const autor = {
    uid,
    nombre: datosAutor.nombre,
    correo: datosAutor.correo,
    incierto: autorIncierto === true || !uid,
  };

  const idNormal = eventId;
  const idSalto = `${eventId}-salto`;
  const refNormal = db.doc(`${rutaEstudio}/auditoria/${idNormal}`);
  const refSalto = db.doc(`${rutaEstudio}/auditoria/${idSalto}`);
  const refCabeza = db.doc(`${rutaEstudio}/auditoriaCabeza/actual`);

  return db.runTransaction(async (tx) => {
    /* Todas las lecturas primero. Un reintento ya registrado deja rastro en uno de los dos
       ids (puede haber solo salto, o solo evento normal), así que se miran ambos. */
    const yaNormal = await tx.get(refNormal);
    const yaSalto = await tx.get(refSalto);
    if (yaNormal.exists || yaSalto.exists) return { escritos: 0 };
    const snapCabeza = await tx.get(refCabeza);
    const cabeza = snapCabeza.exists ? snapCabeza.data() : null;

    const { eventos, cabezaNueva } = planificarEventos({
      antes, despues, cabeza, autor, enMs: updateTimeMs, antesDesconocido: antesDesconocido === true,
    });

    const sellados = sellar(eventos, cabeza && cabeza.hash ? cabeza.hash : null);
    sellados.forEach((e) => {
      const ref = e.tipo === 'salto' ? refSalto : refNormal;
      tx.set(ref, { ...e, en: Timestamp.fromMillis(e.enMs) });
    });
    /* Con `antesDesconocido` y sin cabecera hay cabecera nueva sin eventos: se escribe igual
       y conserva el hash que traiga. Con eventos, el hash de la cabecera es el del último. */
    if (cabezaNueva !== null) {
      tx.set(refCabeza, sellados.length
        ? { ...cabezaNueva, hash: sellados[sellados.length - 1].hash }
        : cabezaNueva);
    }
    return { escritos: eventos.length };
  });
}

function datosDe(snapshot) {
  const doc = snapshot && snapshot.exists ? snapshot.data() : null;
  if (!doc) return null;
  const datos = doc.datos;
  return datos !== null && typeof datos === 'object' && !Array.isArray(datos) ? datos : {};
}

function milisegundosDe(snapshot, evento) {
  if (snapshot && snapshot.updateTime && typeof snapshot.updateTime.toMillis === 'function') {
    return snapshot.updateTime.toMillis();
  }
  const deEvento = evento && evento.time ? Date.parse(evento.time) : NaN;
  return Number.isFinite(deEvento) ? deEvento : Date.now();
}

/* Maneja un evento v2 de `onDocumentWritten` sobre `usuarios/{uid}/estudios/{estudioId}`.
   `event.data` es un `Change` con `before`/`after` (DocumentSnapshot de Admin: `.exists`,
   `.data()`, `.updateTime`); llega `undefined` cuando el payload del evento supera el tope de
   Eventarc, y entonces se lee el documento con `leerDocumento(ruta)` y el `antes` se declara
   desconocido.
   El autor es `actualizadoPor` del documento (quien guardó), NO `params.uid` (el creador). */
async function procesarEventoAuditoria(event, { db, resolverAutor, leerDocumento }) {
  const params = event.params || {};
  const rutaEstudio = `usuarios/${params.uid}/estudios/${params.estudioId}`;

  let antes = null;
  let despues;
  let snapDespues;
  let antesDesconocido = false;
  let autorIncierto = false;

  if (event.data && event.data.after) {
    snapDespues = event.data.after;
    if (!snapDespues.exists) return { escritos: 0 }; /* borrado: nada que registrar */
    despues = datosDe(snapDespues);
    antes = datosDe(event.data.before);
  } else {
    if (typeof leerDocumento !== 'function') return { escritos: 0 };
    snapDespues = await leerDocumento(rutaEstudio);
    if (!snapDespues || !snapDespues.exists) return { escritos: 0 };
    despues = datosDe(snapDespues);
    antesDesconocido = true;
    autorIncierto = true;
  }

  const doc = snapDespues.data() || {};
  return registrarAuditoria({
    db,
    rutaEstudio,
    eventId: event.id,
    antes,
    despues,
    updateTimeMs: milisegundosDe(snapDespues, event),
    autorUid: doc.actualizadoPor,
    autorIncierto,
    antesDesconocido,
    resolverAutor,
  });
}

/* Códigos gRPC que merecen reintento. Replica la lista de reintentables del propio Admin SDK
   (`isRetryableTransactionError` en @google-cloud/firestore): CANCELLED 1, UNKNOWN 2,
   DEADLINE_EXCEEDED 4, RESOURCE_EXHAUSTED 8, ABORTED 10, INTERNAL 13, UNAVAILABLE 14 y
   UNAUTHENTICATED 16. Cualquier otro (INVALID_ARGUMENT 3, PERMISSION_DENIED 7,
   FAILED_PRECONDITION 9, ...) fallaría igual en cada reintento. */
const CODIGOS_GRPC_TRANSITORIOS = new Set([1, 2, 4, 8, 10, 13, 14, 16]);
const NOMBRES_GRPC_TRANSITORIOS = new Set([
  'CANCELLED', 'UNKNOWN', 'DEADLINE_EXCEEDED', 'RESOURCE_EXHAUSTED', 'ABORTED', 'INTERNAL',
  'UNAVAILABLE', 'UNAUTHENTICATED',
]);
const ERRORES_DE_PROGRAMACION = [TypeError, RangeError, SyntaxError, ReferenceError];

/* ¿Vale la pena que Cloud Functions reintente el evento tras este error? Con `retry: true` un
   fallo permanente (documento de más de 1 MiB, nombre de campo inválido, un defecto del código)
   se reintentaría hasta 7 días, releyendo cada vez un payload de hasta ~2 MiB.
   - código gRPC numérico: solo los transitorios;
   - código de texto: nombre gRPC transitorio o error de red de Node (ECONNRESET, ETIMEDOUT...);
   - sin código: transitorio (los fallos de red suelen llegar sin código), salvo los errores de
     programación (TypeError, RangeError...), que se repetirían idénticos. */
function esErrorTransitorio(err) {
  const codigo = err && err.code;
  if (typeof codigo === 'number') return CODIGOS_GRPC_TRANSITORIOS.has(codigo);
  if (typeof codigo === 'string' && codigo) {
    return NOMBRES_GRPC_TRANSITORIOS.has(codigo.toUpperCase().replace(/-/g, '_')) || /^E[A-Z]+$/.test(codigo);
  }
  return !ERRORES_DE_PROGRAMACION.some((C) => err instanceof C);
}

/* Envoltorio de `procesarEventoAuditoria`: relanza solo los errores transitorios (para que
   `retry: true` los reintente) y registra y descarta los demás. Cubre la resolución del autor,
   la lectura del documento y la transacción. */
async function manejarEventoAuditoria(event, deps) {
  try {
    return await procesarEventoAuditoria(event, deps);
  } catch (err) {
    if (esErrorTransitorio(err)) throw err;
    const params = (event && event.params) || {};
    console.error(
      `auditoria: error permanente, el evento ${event && event.id} (usuarios/${params.uid}/estudios/${params.estudioId}) `
      + `se descarta sin reintentos: ${(err && err.code) || (err && err.name) || 'error'}: ${(err && err.message) || err}`
    );
    return { escritos: 0 };
  }
}

/* Los usuarios de servicio de los scripts (`actualizadoPor = 'script:<nombre>'`) no existen en
   Auth: se usan tal cual como nombre. Devuelve null si el uid no sigue esa convención. */
function autorDeScript(uid) {
  return typeof uid === 'string' && uid.startsWith('script:') && uid.length > 'script:'.length
    ? { nombre: uid, correo: '' }
    : null;
}

module.exports = {
  registrarAuditoria, manejarEventoAuditoria, esErrorTransitorio, autorDeScript,
};
