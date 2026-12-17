/* Acceso a Firestore. Traduce a llamadas del SDK las decisiones que toma
   `firestoreModelo.js`; aquí no hay reglas de negocio, para que lo que sí las tiene
   quede cubierto por `npm test`.

   Todo vive bajo `usuarios/{uid}/…`: cada consultor tiene sus estudios, sus clientes,
   su catálogo y sus estados financieros, y nadie ve lo de otro. Antes eran colecciones
   comunes y el equipo se pisaba —un estudio creado por una persona aparecía modificado
   por otra—, además de que los identificadores derivados del dato (el NIT en
   `clientes`, la razón social normalizada en `comparablesHistoricas`) hacían que dos
   personas pelearan por el mismo documento.

   Por eso cada función necesita saber de quién es el espacio: el `usuario` no es
   opcional en ninguna, y sin él se lanza en lugar de escribir en una ruta a medias.

   Cuidado con el costo: cada `getDoc` y cada `setDoc` se factura. Dos medidas
   deliberadas contra eso:

   1. El rastro de creación de cada documento (`creadoPor`, `creadoEn`) se guarda en
      un caché en memoria la primera vez que se lee o se escribe. Las reglas lo exigen
      inmutable, así que sin caché haría falta un `getDoc` antes de cada guardado, y
      el autoguardado del gestor dispara en cada cambio del estudio.
   2. El autoguardado llega con retardo desde `App.jsx`. Sin él, escribir una razón
      social letra por letra serían veinte escrituras del mismo documento. */

import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, collectionGroup, query,
  orderBy, where, limit, startAfter, serverTimestamp, runTransaction,
} from 'firebase/firestore';
import { db } from './firebase';
import { montoOperacion } from '../utils/calculations';
import {
  docEstudio, docCliente, docEeff, idEeff, normalizarNit, anioValido, aNumero,
  normalizarComparableHistorica, fusionarComparableHistorica, separarEstudio,
  verificarTamano, rastroPropio,
  rolEnEstudio, puedeEditarEstudio,
  docChat, verificarTamanoChat,
  claveEstudioIndice, docEstudioIndice,
} from './firestoreModelo';
import { diccionarioVacio } from './vocabularioEeff';

const ESTUDIOS = 'estudios';
const CLIENTES = 'clientes';
const COMPARABLES = 'comparablesHistoricas';
const EEFF = 'eeffComparables';
const ANALISIS_MERCADO = 'analisisMercado';
const ANALISIS_SECTOR = 'analisisSector';
const CHATS = 'chats';
const ESTUDIOS_INDICE = 'estudiosIndice';

/* Decisión del 2026-12-14 ("estudios compartidos"): `clientes`, `comparablesHistoricas`
   y `eeffComparables` dejan de estar bajo `usuarios/{uid}/…` y vuelven a ser colecciones
   compartidas en la raíz — son documentos pequeños y ya tienen lógica de fusión segura
   (`docCliente`, `fusionarComparableHistorica`, `docEeff`). `estudios` NO se mueve: pesa
   demasiado (hasta 1 MiB) para migrarlo, así que se queda en `usuarios/{uid}/estudios/
   {id}` y gana en su lugar `estudiosIndice/{NIT}-{anio}`, un documento delgado que sí
   vive en la raíz y es lo que de verdad cierra la unicidad empresa+año (ver
   `crearEstudioConIndice`). */
const COLECCIONES_COMPARTIDAS = new Set([CLIENTES, COMPARABLES, EEFF]);

/* Colecciones del modelo compartido anterior al 2026-08-03 que todavía pueden tener
   documentos sin recuperar, para la migración de `migrarDesdeRaiz`. Ya NO incluye
   `clientes`/`comparablesHistoricas`/`eeffComparables`: esas volvieron a ser la
   colección compartida de verdad (ver COLECCIONES_COMPARTIDAS), así que un documento
   que quedó en su raíz desde entonces ya está en el sitio correcto y no hay que
   moverlo a ningún `usuarios/{uid}/…` — lo que falta migrar en esa dirección es,
   en cambio, lo que un consultor guardó bajo su propio `usuarios/{uid}/clientes/…`
   mientras esas colecciones eran privadas: ese es un recorrido en el sentido
   CONTRARIO (privado → compartido) y lo hace `scripts/migrar-estudios-compartidos.js`,
   no esta función. */
const COLECCIONES_MIGRABLES = [ESTUDIOS];

/** Identificador del dueño del espacio, exigido de forma explícita. */
function uidDe(usuario) {
  const uid = usuario && usuario.uid;
  if (!uid) {
    throw new Error('Falta la sesión: no se puede acceder a los datos sin saber de quién son.');
  }
  return uid;
}

/* `usuario` se exige incluso para las colecciones compartidas: no hay lectura ni
   escritura de datos del sistema sin sesión, aunque la ruta resultante ya no lleve
   su uid. */
const coleccion = (usuario, nombre) => {
  const uid = uidDe(usuario);
  return COLECCIONES_COMPARTIDAS.has(nombre) ? collection(db, nombre) : collection(db, 'usuarios', uid, nombre);
};
const documento = (usuario, nombre, id) => {
  const uid = uidDe(usuario);
  return COLECCIONES_COMPARTIDAS.has(nombre) ? doc(db, nombre, id) : doc(db, 'usuarios', uid, nombre, id);
};

/* Los hilos de chat cuelgan del estudio al que pertenecen, no de una colección plana
   como las demás: hay varios por estudio y ninguno tiene sentido fuera de él. */
const coleccionChats = (usuario, estudioId) =>
  collection(db, 'usuarios', uidDe(usuario), ESTUDIOS, estudioId, CHATS);
const documentoChat = (usuario, estudioId, chatId) =>
  doc(db, 'usuarios', uidDe(usuario), ESTUDIOS, estudioId, CHATS, chatId);

/* Rastro de creación por documento ya visto en esta sesión. La clave incluye el uid
   porque dos consultores pueden tener un estudio con el mismo identificador. */
const cacheMeta = new Map();

const claveCache = (uid, nombre, id) => `${uid}/${nombre}/${id}`;

function recordarMeta(uid, nombre, id, datos) {
  if (!datos) return;
  cacheMeta.set(claveCache(uid, nombre, id), {
    creadoPor: datos.creadoPor,
    creadoEn: datos.creadoEn,
    creadoPorNombre: datos.creadoPorNombre,
    /* Los permisos también se recuerdan, y no por ahorrar lecturas: `docEstudio`
       conserva las listas de acceso tomándolas de `previo`, y `previo` es justo esto.
       Sin ellas aquí, el primer autoguardado tras compartir reescribía el documento sin
       `compartidoCon` y el estudio se descompartía solo, sin que nadie tocara nada. */
    compartidoCon: datos.compartidoCon,
    editores: datos.editores,
  });
}

/* Última modificación conocida por esta pestaña, en milisegundos y por documento. Es lo
   que permite ver que otra persona escribió el estudio entre lo que aquí se leyó y lo
   que se va a guardar. Hace falta desde que se puede conceder edición: el autoguardado
   reescribe el documento entero, así que sin esta comprobación el último en guardar
   borra el trabajo del otro y ninguno de los dos se entera. */
const marcaConocida = new Map();

const marcaDe = (datos) => (datos && datos.actualizadoEn && datos.actualizadoEn.toMillis
  ? datos.actualizadoEn.toMillis()
  : 0);

function recordarMarca(clave, datos) {
  marcaConocida.set(clave, marcaDe(datos));
}

/* Tras escribir, la marca buena solo la sabe el servidor —`serverTimestamp()` es un
   centinela—, así que se relee. Si la relectura falla no se rompe nada: la siguiente
   escritura verá que el último en guardar fue este mismo usuario y no la tomará por
   una modificación ajena. */
async function refrescarMarca(clave, referencia) {
  try {
    const instantanea = await getDoc(referencia);
    if (instantanea.exists()) recordarMarca(clave, instantanea.data());
  } catch (err) {
    console.warn('[estudios] no se pudo releer la marca de ' + clave, err);
  }
}

/**
 * Rastro de creación conocido, o el que traiga la nube si es la primera vez. Devuelve
 * null cuando el documento no existe todavía.
 */
async function metaPrevia(usuario, nombre, id) {
  const uid = uidDe(usuario);
  const enCache = cacheMeta.get(claveCache(uid, nombre, id));
  if (enCache) return enCache;
  const instantanea = await getDoc(documento(usuario, nombre, id));
  if (!instantanea.exists()) return null;
  recordarMeta(uid, nombre, id, instantanea.data());
  return cacheMeta.get(claveCache(uid, nombre, id));
}

/** Datos del usuario que las reglas esperan ver en los documentos. */
export function usuarioDeSesion(user) {
  if (!user) return null;
  return { uid: user.uid, nombre: user.displayName || '', correo: user.email || '' };
}

/* ══════════════════════ estudios ══════════════════════ */

/**
 * Escribe el estudio comprobando, dentro de la misma transacción, que nadie lo modificó
 * desde la última vez que esta pestaña lo leyó o lo guardó.
 *
 * Si otra persona se adelantó no se escribe nada y se devuelve quién fue. Pisarla sería
 * lo peor que puede pasar aquí: el documento se reescribe entero, así que su trabajo
 * desaparecería sin dejar rastro y sin que ninguno de los dos lo notara hasta mucho
 * después. Perder el último cambio propio se nota y se repite; borrar el ajeno no.
 *
 * Que el último en escribir haya sido uno mismo no es conflicto: puede ser el guardado
 * anterior de esta misma pestaña cuya marca no se pudo releer.
 */
async function escribirEstudioSinPisar({ referencia, duenoUid, id, study, usuario, exigirEdicion = false }) {
  const clave = claveCache(duenoUid, ESTUDIOS, id);
  const marcaBase = marcaConocida.get(clave) || 0;
  const resultado = await runTransaction(db, async (tx) => {
    const instantanea = await tx.get(referencia);
    if (!instantanea.exists()) {
      return { error: 'El estudio ya no está en la nube: puede que su dueño lo haya borrado.' };
    }
    const enLaNube = instantanea.data();
    if (exigirEdicion && !puedeEditarEstudio(enLaNube, usuario.correo)) {
      return { error: 'Su acceso a este estudio es de solo consulta: no se guardaron los cambios.' };
    }
    const marcaNube = marcaDe(enLaNube);
    if (marcaBase && marcaNube && marcaNube !== marcaBase && enLaNube.actualizadoPor !== usuario.uid) {
      return { conflicto: true, quien: enLaNube.actualizadoPorNombre || 'otra persona' };
    }
    /* `previo` es el documento real de la nube, así que las dos listas de acceso se
       reescriben tal como estaban. Es también lo que las reglas exigen de un editor:
       puede cambiar el contenido, no quién entra. */
    const documentoNuevo = docEstudio({ study, usuario, previo: enLaNube, marcaDeTiempo: serverTimestamp() });
    verificarTamano(documentoNuevo);
    tx.set(referencia, documentoNuevo);
    return { conflicto: false, previo: enLaNube };
  });
  if (resultado.previo) {
    recordarMeta(duenoUid, ESTUDIOS, id, resultado.previo);
    await refrescarMarca(clave, referencia);
  }
  return resultado;
}

export async function guardarEstudio(id, study, usuario) {
  const uid = uidDe(usuario);
  const referencia = documento(usuario, ESTUDIOS, id);
  const previo = await metaPrevia(usuario, ESTUDIOS, id);

  /* Antes esto solo pasaba por la transacción de conflicto cuando el estudio tenía
     `editores` habilitados (compartido uno a uno con `CompartirEstudio.jsx`). Con
     estudios compartidos entre todo el equipo (2026-12-14) cualquier estudio YA
     guardado puede estar siendo editado por otra persona, no solo los que alguien
     marcó como compartidos explícitamente — así que ahora se pasa SIEMPRE que ya
     exista, y el atajo directo (sin transacción) queda solo para la primera vez que
     se guarda un estudio nuevo, que por definición nadie más puede estar tocando
     todavía. Esto añade una lectura+transacción a cada autoguardado en vez de un
     `setDoc` directo: medir el costo real en vivo antes de dar esto por cerrado
     (ver "Review Focus" del plan de implementación). */
  if (previo) {
    return escribirEstudioSinPisar({ referencia, duenoUid: uid, id, study, usuario });
  }

  const documentoNuevo = docEstudio({ study, usuario, previo, marcaDeTiempo: serverTimestamp() });
  /* Antes de gastar la escritura: si excede el máximo, el error explica qué campo lo
     hace pesar. Firestore solo dice cuánto pesa, y con decenas de campos eso no basta
     para saber qué sacar. */
  verificarTamano(documentoNuevo);
  await setDoc(referencia, documentoNuevo);
  return { id, conflicto: false };
}

/**
 * Crea un estudio NUEVO garantizando, en la misma transacción, que no exista ya uno
 * para la misma empresa (NIT) y año gravable: ese es el cierre de unicidad del Cambio
 * 1 (ver `estudiosIndice` en el spec) — `estudiosIndice/{NIT}-{anio}` es un documento
 * que Firestore solo deja crear una vez, así que la segunda transacción que lo intenta
 * pierde la carrera y se entera en el acto, no después por un `listarEstudios` que
 * muestre dos filas para la misma empresa+año.
 *
 * Reemplaza a `guardarEstudio` SOLO en el camino de creación (el flujo de la bandeja,
 * Fase 2): `guardarEstudio` sigue siendo el del autoguardado de un estudio que ya
 * existe. Si el estudio no trae todavía un NIT o un año gravable utilizables —no
 * debería pasar desde la bandeja nueva, que los pide antes de ofrecer "Crear"— se
 * lanza en vez de crear un estudio sin ancla de unicidad.
 *
 * @returns {Promise<{id, error}>} `error` es `'ya existe'` cuando la empresa+año ya
 *          tiene un estudio (de cualquier consultor); en ese caso no se escribió nada.
 */
export async function crearEstudioConIndice(id, study, usuario) {
  const uid = uidDe(usuario);
  const clave = claveEstudioIndice(study && study.nit, study && study.anio);
  if (!clave) {
    throw new Error(
      'Falta un NIT o un año gravable válidos: no se puede crear el estudio sin saber ' +
      'a qué empresa y año pertenece.'
    );
  }
  const referenciaEstudio = documento(usuario, ESTUDIOS, id);
  const referenciaIndice = doc(db, ESTUDIOS_INDICE, clave);
  const marca = serverTimestamp();

  const resultado = await runTransaction(db, async (tx) => {
    /* El índice se lee primero: si ya existe, no se toca el estudio ni se gasta esa
       escritura. El orden importa porque Firestore exige que toda lectura de una
       transacción vaya antes que su primera escritura. */
    const indiceExistente = await tx.get(referenciaIndice);
    if (indiceExistente.exists()) {
      return { error: 'ya existe', existente: indiceExistente.data() };
    }
    const documentoNuevo = docEstudio({ study, usuario, previo: null, marcaDeTiempo: marca });
    verificarTamano(documentoNuevo);
    tx.set(referenciaEstudio, documentoNuevo);
    tx.set(referenciaIndice, docEstudioIndice({ uid, estudioId: id, marcaDeTiempo: marca }));
    return { error: null };
  });

  return { id, ...resultado };
}

/** El índice de unicidad de una empresa+año, o `null` si todavía no existe estudio
 *  para esa combinación (de ningún consultor). Es la consulta barata para "¿ya existe
 *  un estudio de esta empresa en este año?" que usa la bandeja (Fase 2): no hace falta
 *  un `collectionGroup` sobre `estudios` para resolver esa pregunta. */
export async function buscarEstudioIndice(nit, anio) {
  const clave = claveEstudioIndice(nit, anio);
  if (!clave) return null;
  const instantanea = await getDoc(doc(db, ESTUDIOS_INDICE, clave));
  return instantanea.exists() ? instantanea.data() : null;
}

export async function leerEstudio(id, usuario) {
  const instantanea = await getDoc(documento(usuario, ESTUDIOS, id));
  if (!instantanea.exists()) return null;
  const datos = instantanea.data();
  const uid = uidDe(usuario);
  recordarMeta(uid, ESTUDIOS, id, datos);
  recordarMarca(claveCache(uid, ESTUDIOS, id), datos);
  return datos.datos || {};
}

/* Misma forma que usa el tablero para pintar una fila, ya sea de una lista completa
   (`listarEstudios`) o de un solo documento recién guardado (`leerFilaIndice`). Un único
   lugar donde se decide qué campos importan evita que una lectura y la otra diverjan —eso
   fue lo que le pasó al parche a mano que hacía `App.jsx` tras cada autoguardado: copiaba
   solo `ent`/`nit`/`anio`, y `tipoEstudio`/`estado` se quedaban con el valor viejo hasta el
   siguiente `listarEstudios()`. */
function filaIndice(id, datos) {
  return {
    id,
    ent: datos.ent || 'Sin razón social',
    nit: datos.nit || '—',
    anio: datos.anio || '—',
    /* Fallback aquí también (y no solo al escribir en `docEstudio`): estudios creados
       antes de que existieran estos campos no tienen `tipoEstudio`/`estado` en el
       documento, y sin este respaldo desaparecerían de las bandejas del tablero. */
    tipoEstudio: datos.tipoEstudio || 'estandar',
    estado: datos.estado || 'borrador',
    /* Mismo criterio de respaldo que en `docEstudio` (firestoreModelo.js): un estudio sin
       `etapaMaxima` es uno guardado antes de que existiera el candado por etapas, no uno
       bloqueado en la etapa 1. */
    etapaMaxima: Number.isInteger(datos.etapaMaxima) ? datos.etapaMaxima : 6,
    actualizadoPorNombre: datos.actualizadoPorNombre || '',
    /* De quién es el espacio (uid) donde vive el documento — el `uid` en el path no
       cambia nunca, así que es lo correcto para decir "de Fulano" en una bandeja
       compartida; `actualizadoPorNombre` es quien lo tocó por última vez y puede ser
       cualquier miembro del equipo, lo que hacía mostrar "de [quien ve la bandeja]" en
       un estudio que claramente no es suyo (bug reportado 2026-12-16). */
    creadoPorNombre: datos.creadoPorNombre || '',
    /* El monto de operaciones con vinculados, que es lo que anuncia la columna del
       tablero. Se lee de `datos`, que ya viene en la respuesta —Firestore cobra por
       documento leído, no por campo—, en vez de duplicar la cifra en un campo propio. */
    monto: montoOperacion(datos.datos) || 0,
    /* Timestamp de Firestore -> milisegundos, que es lo que ya consumía el tablero.
       Puede venir null si se lee justo después de escribir, antes de que el
       servidor resuelva el centinela. */
    updated: datos.actualizadoEn ? datos.actualizadoEn.toMillis() : 0,
  };
}

/** Índice para el tablero: solo los estudios del consultor en sesión. */
export async function listarEstudios(usuario, tope = 200) {
  const consulta = query(coleccion(usuario, ESTUDIOS), orderBy('actualizadoEn', 'desc'), limit(tope));
  const instantanea = await getDocs(consulta);
  const uid = uidDe(usuario);
  return instantanea.docs.map(d => {
    const datos = d.data();
    recordarMeta(uid, ESTUDIOS, d.id, datos);
    return filaIndice(d.id, datos);
  });
}

/** Índice para el tablero: los estudios de TODO el equipo (2026-12-15, Step 4.1).
 *  `collectionGroup` porque no se conoce de antemano el uid de cada estudio — por
 *  eso hace falta su propio índice compuesto (`firestore.indexes.json`) y su propia
 *  regla de lectura (`match /{path=**}/estudios/{estudioId}` en `firestore.rules`,
 *  sin la cual Firestore rechaza la consulta entera, no documento por documento). */
export async function listarEstudiosGlobal(tope = 200) {
  const consulta = query(collectionGroup(db, ESTUDIOS), orderBy('actualizadoEn', 'desc'), limit(tope));
  const instantanea = await getDocs(consulta);
  return instantanea.docs.map(d => {
    const datos = d.data();
    const uid = d.ref.parent.parent ? d.ref.parent.parent.id : '';
    /* Mismo precalentamiento de caché que ya hace `listarEstudios` para lo propio:
       sin esto, el primer autoguardado de cualquier estudio propio tras abrir el
       Dashboard gastaba un `getDoc` extra en `metaPrevia()` que antes evitaba. Se
       recuerda para TODAS las filas, no solo las del uid en sesión: no cuesta nada
       extra (el documento ya se leyó) y de paso adelanta lo que `leerEstudioCompartido`
       volvería a recordar si luego se abre un estudio ajeno desde esta misma tabla. */
    if (uid) recordarMeta(uid, ESTUDIOS, d.id, datos);
    return { ...filaIndice(d.id, datos), uid };
  });
}

/**
 * Fila del índice de un solo estudio, releída después de guardarlo. Se usa para
 * mantener el tablero al día tras el autoguardado sin tener que acordarse a mano de
 * qué campos cambiaron (la causa del bug de `tipoEstudio`/`estado` desincronizados) ni
 * repetir la consulta completa de `listarEstudios` en cada guardado.
 */
export async function leerFilaIndice(id, usuario) {
  const instantanea = await getDoc(documento(usuario, ESTUDIOS, id));
  if (!instantanea.exists()) return null;
  const datos = instantanea.data();
  recordarMeta(uidDe(usuario), ESTUDIOS, id, datos);
  return filaIndice(id, datos);
}

/**
 * Fila del índice de un estudio de un `uid` cualquiera, no solo el propio — lo que
 * necesita la bandeja de búsqueda (Fase 2, Task 6) para mostrar «estado/último
 * editor/fecha» antes de abrir: `buscarEstudioIndice` solo da `{uid, estudioId}`, sin
 * campos para mostrar. No recuerda rastro de creación: es una consulta de solo
 * lectura, no el preámbulo de un guardado.
 */
export async function leerFilaDeUid(uid, id) {
  if (!uid || !id) return null;
  const instantanea = await getDoc(doc(db, 'usuarios', uid, ESTUDIOS, id));
  if (!instantanea.exists()) return null;
  return { ...filaIndice(id, instantanea.data()), uid };
}

/**
 * Eventos de auditoría de un estudio (trazabilidad), por `seq`. Solo lectura: los escribe el
 * disparador de `functions/` y las reglas no permiten otra cosa.
 *
 * Se lee por la ruta COMPLETA con el uid del DUEÑO del estudio —no el del usuario en
 * sesión—: `auditoria` no tiene regla de collection-group, y en un estudio ajeno el espacio
 * es el de quien lo creó. Sin `onSnapshot` a propósito: un listener por estudio abierto
 * cuesta lecturas continuas, y la vista tiene su botón «Actualizar».
 *
 * Pagina con cursor: `despuesDeSeq` es el último `seq` ya visto. Pide uno de más para saber
 * si queda otra página sin una consulta extra. Devuelve `{ eventos, hayMas }`.
 */
export async function leerAuditoria(duenoUid, estudioId, { tope = 100, despuesDeSeq = null, orden = 'desc' } = {}) {
  if (!duenoUid || !estudioId) throw new Error('Falta el estudio o su dueño para leer la trazabilidad.');
  const restricciones = [orderBy('seq', orden === 'asc' ? 'asc' : 'desc')];
  if (despuesDeSeq !== null && despuesDeSeq !== undefined) restricciones.push(startAfter(despuesDeSeq));
  restricciones.push(limit(tope + 1));
  const instantanea = await getDocs(query(
    collection(db, 'usuarios', duenoUid, ESTUDIOS, estudioId, 'auditoria'),
    ...restricciones,
  ));
  const todos = instantanea.docs.map(d => {
    const datos = d.data();
    /* `enMs` viene escrito; la marca de `en` solo sirve de respaldo. */
    const enMs = Number.isFinite(datos.enMs) ? datos.enMs : (datos.en && datos.en.toMillis ? datos.en.toMillis() : 0);
    return { id: d.id, ...datos, enMs };
  });
  return { eventos: todos.slice(0, tope), hayMas: todos.length > tope };
}

/* ══════════════════════ chat del asistente (por estudio) ══════════════════════ */

/** Hilos de chat de un estudio, del más reciente al más antiguo. */
export async function listarChats(usuario, estudioId) {
  const consulta = query(coleccionChats(usuario, estudioId), orderBy('actualizadoEn', 'desc'));
  const instantanea = await getDocs(consulta);
  return instantanea.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function leerChat(usuario, estudioId, chatId) {
  const instantanea = await getDoc(documentoChat(usuario, estudioId, chatId));
  return instantanea.exists() ? { id: chatId, ...instantanea.data() } : null;
}

/** Abre un hilo nuevo y vacío, y devuelve su identificador. */
export async function crearChat(usuario, estudioId) {
  const referencia = doc(coleccionChats(usuario, estudioId));
  await setDoc(referencia, docChat({ mensajes: [], usuario, marcaDeTiempo: serverTimestamp() }));
  return referencia.id;
}

/** Agrega mensajes al final de un hilo y actualiza su rastro. Lee antes de escribir
 *  porque, a diferencia del estudio, un hilo de chat no se guarda con autoguardado con
 *  retardo — cada turno de la conversación es su propia escritura. */
export async function agregarMensajesChat(usuario, estudioId, chatId, mensajesNuevos) {
  const referencia = documentoChat(usuario, estudioId, chatId);
  const instantanea = await getDoc(referencia);
  const previo = instantanea.exists() ? instantanea.data() : null;
  const mensajes = [...((previo && previo.mensajes) || []), ...(mensajesNuevos || [])];
  const documentoNuevo = docChat({ mensajes, usuario, previo, marcaDeTiempo: serverTimestamp() });
  verificarTamanoChat(documentoNuevo);
  await setDoc(referencia, documentoNuevo);
}

export async function borrarChat(usuario, estudioId, chatId) {
  await deleteDoc(documentoChat(usuario, estudioId, chatId));
}

/** Renombra un hilo a mano. Solo toca `titulo` y el rastro de modificación —no hace
 *  falta leer ni reescribir `mensajes`—, y `docChat` no vuelve a derivarlo del primer
 *  mensaje mientras el título no sea `TITULO_NUEVO_CHAT` (ver `docChat`). */
export async function renombrarChat(usuario, estudioId, chatId, tituloNuevo) {
  const limpio = String(tituloNuevo || '').trim().slice(0, 60);
  if (!limpio) throw new Error('El título no puede quedar vacío.');
  await updateDoc(documentoChat(usuario, estudioId, chatId), {
    titulo: limpio,
    actualizadoPor: uidDe(usuario),
    actualizadoEn: serverTimestamp(),
  });
}

/**
 * Lee un estudio que otra persona compartió, junto con el nivel de acceso concedido.
 *
 * Devuelve `{ datos, rol }`: el rol se resuelve aquí y no en la pantalla porque sale del
 * documento recién leído, que es la única fuente al día —el del tablero puede llevar
 * minutos en memoria y el dueño haber cambiado el acceso entretanto.
 */
export async function leerEstudioCompartido(duenoUid, id, usuario) {
  if (!duenoUid || !id) return null;
  const referencia = doc(db, 'usuarios', duenoUid, ESTUDIOS, id);
  const instantanea = await getDoc(referencia);
  if (!instantanea.exists()) return null;
  const datos = instantanea.data();
  /* El rastro de creación y la marca sí se recuerdan ahora: con acceso de edición este
     documento se puede llegar a escribir, y ambas cosas hacen falta para hacerlo sin
     pisar a nadie. */
  recordarMeta(duenoUid, ESTUDIOS, id, datos);
  recordarMarca(claveCache(duenoUid, ESTUDIOS, id), datos);
  return {
    datos: datos.datos || {},
    rol: rolEnEstudio(datos, usuario && usuario.correo),
    /* De quién es. Hace falta al restaurar tras una recarga: ahí no se viene del tablero
       y no hay ninguna fila de la que sacar el nombre para la barra de estado. */
    duenoNombre: datos.creadoPorNombre || '',
  };
}

/**
 * Guarda un estudio ajeno sobre el que se tiene acceso de edición. Escribe en el espacio
 * del dueño —`usuarios/{duenoUid}/estudios/{id}`—, no en el propio: el estudio sigue
 * siendo suyo y no se duplica.
 *
 * Devuelve `{ conflicto, quien }` o `{ error }`; nunca lanza por permisos, para que el
 * autoguardado pueda avisar en la barra en lugar de romperse en cada tecla.
 */
export async function guardarEstudioCompartido(duenoUid, id, study, usuario) {
  if (!duenoUid || !id) return { error: 'No se sabe de quién es este estudio.' };
  const referencia = doc(db, 'usuarios', duenoUid, ESTUDIOS, id);
  try {
    return await escribirEstudioSinPisar({
      referencia, duenoUid, id, study, usuario, exigirEdicion: true,
    });
  } catch (err) {
    console.error('[compartidos] no se pudo guardar el estudio ' + id, err);
    if (esSinPermiso(err)) {
      return {
        error: 'La nube rechazó el cambio: puede que le hayan retirado el acceso de edición, ' +
          'o que falte desplegar firestore.rules.',
      };
    }
    return { error: (err && err.message) || 'No se pudo guardar el estudio compartido.' };
  }
}

/* ══════════════════════ clientes ══════════════════════ */

/* Tope de espera por la confirmación de la ficha del cliente. Reportado en vivo
   2026-12-17: el canal de escrituras de Firestore puede quedarse sin entregar nunca el
   recibido de un `setDoc` —el mismo cuelgue del 2026-09-05, aquí en vez de en el estudio—
   y como la promesa ni resuelve ni rechaza, `guardarCliente` no terminaba jamás: el
   autoguardado (App.jsx) se quedaba en «guardando…» para siempre, sin ningún aviso, porque
   su propio vigilante de 30s vigila la ETAPA, no cada escritura suelta dentro de ella. Con
   este tope, una escritura colgada rechaza a los 15s y el `catch` de App.jsx hace lo que ya
   sabe hacer: avisar y dejar seguir editando. El estudio en sí ya quedó guardado antes de
   llegar aquí —esta ficha es secundaria—, así que perderla no pierde el trabajo del
   analista. */
const TOPE_GUARDADO_CLIENTE_MS = 15000;

function conTopeDeTiempo(promesa, ms, mensaje) {
  return Promise.race([
    promesa,
    new Promise((_resolve, reject) => setTimeout(() => reject(new Error(mensaje)), ms)),
  ]);
}

/** Guarda o completa el contribuyente del estudio. Devuelve el NIT normalizado. */
export async function guardarCliente(study, usuario) {
  const nit = normalizarNit(study && study.nit);
  if (!nit || nit.length < 5) return null;
  return conTopeDeTiempo((async () => {
    const instantanea = await getDoc(documento(usuario, CLIENTES, nit));
    const previo = instantanea.exists() ? instantanea.data() : null;
    const documentoNuevo = docCliente({ study, usuario, previo, marcaDeTiempo: serverTimestamp() });
    if (!documentoNuevo) return null;
    await setDoc(documento(usuario, CLIENTES, nit), documentoNuevo);
    return nit;
  })(), TOPE_GUARDADO_CLIENTE_MS,
  'Se agotó el tiempo esperando que la nube confirmara la ficha del cliente.');
}

export async function listarClientes(usuario, tope = 500) {
  const consulta = query(coleccion(usuario, CLIENTES), orderBy('razonSocial'), limit(tope));
  const instantanea = await getDocs(consulta);
  return instantanea.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function leerCliente(nit, usuario) {
  const clave = normalizarNit(nit);
  if (!clave) return null;
  const instantanea = await getDoc(documento(usuario, CLIENTES, clave));
  return instantanea.exists() ? { id: instantanea.id, ...instantanea.data() } : null;
}

/**
 * Estudios de un mismo contribuyente, del más reciente al más antiguo — de TODO el
 * equipo, no solo del consultor en sesión (igual que `listarEstudiosGlobal`): con
 * estudios compartidos, el estudio de este contribuyente puede estar bajo el
 * `usuarios/{uid}/estudios` de OTRO consultor. Cada fila trae su `uid` para que quien
 * la abra (`Clientes.jsx`) decida entre `selectStudy` (propio) o `abrirCompartido`
 * (ajeno), el mismo criterio que ya resuelve `abrirEstudioDesdeBusqueda` en App.jsx.
 */
export async function estudiosDelCliente(nit, usuario, tope = 20) {
  const clave = normalizarNit(nit);
  if (!clave) return [];
  const consulta = query(
    collectionGroup(db, ESTUDIOS), where('clienteNit', '==', clave), orderBy('anio', 'desc'), limit(tope)
  );
  const instantanea = await getDocs(consulta);
  return instantanea.docs.map(d => {
    const datos = d.data();
    const uid = d.ref.parent.parent ? d.ref.parent.parent.id : '';
    return { ...filaIndice(d.id, datos), uid };
  });
}

/* ══════════════ comparables históricas (el catálogo) ══════════════ */

/**
 * Registra en el catálogo del consultor las empresas leídas de la documentación
 * comprobatoria de un año anterior. Cada una se fusiona con lo que ya hubiera: la
 * misma empresa vista en varios de sus estudios es un solo documento, con el rastro de
 * todas sus apariciones.
 *
 * Va en transacción por documento porque la fusión necesita leer antes de escribir.
 * Devuelve un resumen para poder decir en pantalla qué se guardó y qué se descartó.
 */
export async function registrarComparablesHistoricas({ comparables, aparicion, usuario }) {
  const normalizadas = (comparables || [])
    .map(normalizarComparableHistorica)
    .filter(Boolean);

  /* Dos filas del mismo informe pueden ser la misma empresa escrita distinto; se
     unifican antes de escribir para no pelear con la transacción de la otra. */
  const porClave = new Map();
  normalizadas.forEach(c => { if (!porClave.has(c.nameKey)) porClave.set(c.nameKey, c); });

  const resumen = { guardadas: 0, nuevas: 0, actualizadas: 0, descartadas: (comparables || []).length - normalizadas.length, fallidas: 0 };

  for (const entrante of porClave.values()) {
    const referencia = documento(usuario, COMPARABLES, entrante.nameKey);
    try {
      const eraNueva = await runTransaction(db, async (tx) => {
        const instantanea = await tx.get(referencia);
        const existente = instantanea.exists() ? instantanea.data() : null;
        const documentoNuevo = fusionarComparableHistorica({
          existente, entrante, aparicion, usuario, marcaDeTiempo: serverTimestamp(),
        });
        tx.set(referencia, documentoNuevo);
        return !existente;
      });
      resumen.guardadas++;
      if (eraNueva) resumen.nuevas++; else resumen.actualizadas++;
    } catch (err) {
      resumen.fallidas++;
      console.error('[catálogo histórico] no se pudo guardar ' + entrante.nombre, err);
    }
  }
  return resumen;
}

export async function listarComparablesHistoricas(usuario, tope = 500) {
  const consulta = query(coleccion(usuario, COMPARABLES), orderBy('nombre'), limit(tope));
  const instantanea = await getDocs(consulta);
  return instantanea.docs.map(d => ({ id: d.id, ...d.data() }));
}

/** Las que se usaron en un año gravable concreto. */
export async function comparablesHistoricasDelAnio(anio, usuario, tope = 500) {
  const n = anioValido(anio);
  if (!n) return [];
  const consulta = query(
    coleccion(usuario, COMPARABLES), where('anios', 'array-contains', n), orderBy('nombre'), limit(tope)
  );
  const instantanea = await getDocs(consulta);
  return instantanea.docs.map(d => ({ id: d.id, ...d.data() }));
}

/* ══════════════ estados financieros de comparables ══════════════ */

/**
 * Guarda las cifras ya leídas de las comparables con estado financiero cargado. Solo
 * sube las que traen ingresos: sin esa cifra no hay nada aprovechable que reutilizar.
 */
export async function guardarEeffComparables({ comparables, anio, usuario }) {
  const resumen = { guardadas: 0, omitidas: 0, fallidas: 0 };
  for (const comparable of comparables || []) {
    if (aNumero(comparable && comparable.s) === null) { resumen.omitidas++; continue; }
    const clave = comparable.nameKey || '';
    const anioNum = anioValido(anio);
    const id = idEeff(clave || comparable.name, anioNum);
    try {
      const instantanea = await getDoc(documento(usuario, EEFF, id));
      const previo = instantanea.exists() ? instantanea.data() : null;
      const documentoNuevo = docEeff({ comparable, anio: anioNum, usuario, previo, marcaDeTiempo: serverTimestamp() });
      if (!documentoNuevo) { resumen.omitidas++; continue; }
      await setDoc(documento(usuario, EEFF, id), documentoNuevo);
      resumen.guardadas++;
    } catch (err) {
      resumen.fallidas++;
      console.error('[EEFF] no se pudo guardar ' + (comparable.name || id), err);
    }
  }
  return resumen;
}

/** Cifras ya cargadas de una empresa, por año. Devuelve un mapa clave -> documento. */
export async function leerEeffDeComparables(claves, anio, usuario) {
  const anioNum = anioValido(anio);
  const encontrados = {};
  if (!anioNum) return encontrados;
  for (const clave of claves || []) {
    if (!clave) continue;
    const instantanea = await getDoc(documento(usuario, EEFF, idEeff(clave, anioNum)));
    if (instantanea.exists()) encontrados[clave] = instantanea.data();
  }
  return encontrados;
}

/* ══════════════════════ análisis de mercado (Sección III) ══════════════════════ */

/** Cifras y narrativa vigentes de la Sección III (III.A/III.B), o null si el cron
 *  programado (`actualizarAnalisisMercadoScheduled`) todavía no ha corrido. No pasa
 *  por documento(usuario, …): es dato compartido, no por consultor. */
export async function leerAnalisisMercado() {
  const instantanea = await getDoc(doc(db, ANALISIS_MERCADO, 'actual'));
  return instantanea.exists() ? instantanea.data() : null;
}

/** Análisis de sector (III.C) ya generado para una actividad, o null si
 *  todavía no existe corrida para ninguna de sus años. Tampoco pasa por
 *  documento(usuario, …): es compartido entre todos los estudios de la misma
 *  actividad, no por consultor ni por cliente. */
export async function leerAnalisisSector(claveActividad) {
  if (!claveActividad) return null;
  const instantanea = await getDoc(doc(db, ANALISIS_SECTOR, claveActividad));
  return instantanea.exists() ? instantanea.data() : null;
}

const JURISDICCIONES_NO_COOPERANTES = 'jurisdiccionesNoCooperantes';

/** Lista vigente de jurisdicciones no cooperantes o de baja o nula imposición (Artículo
 *  260-7 del E.T.), para cruzarla contra `pais_vinc` del estudio
 *  (`esJurisdiccionNoCooperante`, `jurisdiccionesNoCooperantes.js`). Dato compartido entre
 *  todos los consultores, no por usuario ni por cliente — mismo criterio que
 *  `analisisMercado`/`analisisSector`. Solo lectura desde el navegador: el Decreto que fija
 *  la lista cambia por resolución, no por un consultor editando a mano (ver
 *  `firestore.rules`); sembrarla o actualizarla es tarea de un script administrativo
 *  (`scripts/sembrar-jurisdicciones-no-cooperantes.js`), no de esta función. `[]` si la
 *  colección todavía no se sembró: el llamador cae al respaldo embebido
 *  (`JURISDICCIONES_NO_COOPERANTES_DEFAULT`). */
export async function leerJurisdiccionesNoCooperantes() {
  const instantanea = await getDocs(collection(db, JURISDICCIONES_NO_COOPERANTES));
  return instantanea.docs.map((d) => d.data());
}

const RIESGO_PAIS_DAMODARAN = 'riesgoPaisDamodaran';

/** Country Risk Premium de un país según Damodaran (NYU Stern), para el Riesgo País de
 *  `PrestamoTasas.jsx` — `idPais` es el id de Firestore (ver `idPaisRiesgoPais` en
 *  `prestamoTasasCalculo.js`: 'colombia' en pasivo, el país del vinculado en activo).
 *  Dato compartido, no por usuario — mismo criterio que `jurisdiccionesNoCooperantes`.
 *  Solo lectura desde el navegador: lo actualiza `functions/riesgoPaisDamodaran.js` dos
 *  veces al año (ver `firestore.rules`). `null` si `idPais` viene vacío (país del
 *  vinculado todavía sin capturar o sin mapeo conocido) o si el documento no existe
 *  todavía en Firestore. */
export async function leerRiesgoPaisDamodaran(idPais) {
  if (!idPais) return null;
  const instantanea = await getDoc(doc(db, RIESGO_PAIS_DAMODARAN, idPais));
  return instantanea.exists() ? instantanea.data() : null;
}

const SERIES_TASAS_REFERENCIA = 'seriesTasasReferencia';

/** Serie histórica de Prime (Banco de la República, SUAMECA, serie 88) para
 *  `PrestamoTasas.jsx` — `{ datos: {fechaIso: valor}, fuenteUrl, ... }`. Dato compartido,
 *  no por usuario — mismo criterio que `riesgoPaisDamodaran`. Solo lectura desde el
 *  navegador: lo actualiza `functions/primeBanrep.js` a diario (ver `firestore.rules`).
 *  `null` si el cron todavía no corrió nunca. */
export async function leerSeriePrimeBanrep() {
  const instantanea = await getDoc(doc(db, SERIES_TASAS_REFERENCIA, 'prime'));
  return instantanea.exists() ? instantanea.data() : null;
}

/** Serie histórica de la TMC (API SDMX del Banco de la República, dataflow
 *  BANREP.CIE:DF_TPM) para `PrestamoTasas.jsx` — misma forma que `leerSeriePrimeBanrep`.
 *  Lo actualiza `functions/tmcBanrep.js` a diario. `null` si el cron todavía no corrió. */
export async function leerSerieTmcBanrep() {
  const instantanea = await getDoc(doc(db, SERIES_TASAS_REFERENCIA, 'tmc'));
  return instantanea.exists() ? instantanea.data() : null;
}

/** Serie histórica de SOFR (Federal Reserve Bank of New York) para `PrestamoTasas.jsx` —
 *  misma forma que `leerSeriePrimeBanrep`/`leerSerieTmcBanrep`. Lo actualiza
 *  `functions/sofrNyFed.js` a diario. `null` si el cron todavía no corrió. */
export async function leerSerieSofrNyFed() {
  const instantanea = await getDoc(doc(db, SERIES_TASAS_REFERENCIA, 'sofr'));
  return instantanea.exists() ? instantanea.data() : null;
}

/** Serie histórica de Moody's Seasoned Aaa Corporate Bond Yield Relative to Yield on
 *  10-Year Treasury Constant Maturity (FRED, Federal Reserve Bank of St. Louis, serie
 *  AAA10Y — un spread, no el rendimiento absoluto; hasta el 2026-12-09 se usaba la serie
 *  AAA, mensual) para `PrestamoTasas.jsx` — misma forma y misma frecuencia diaria que las
 *  anteriores. Lo actualiza `functions/moodysFred.js` a diario. `null` si el cron todavía
 *  no corrió. */
export async function leerSerieMoodysFred() {
  const instantanea = await getDoc(doc(db, SERIES_TASAS_REFERENCIA, 'moodys'));
  return instantanea.exists() ? instantanea.data() : null;
}

const NARRATIVA_MACRO_ESTUDIO = 'narrativaMacroPorEstudio';

/** Narrativa macro redactada en vivo para ESTE estudio (no el documento global
 *  `analisisMercado/actual` — este es el caché por estudio de la redacción en vivo,
 *  para no volver a llamar a Claude si ya se redactó para la misma corrida de
 *  series). null si nunca se redactó para este estudio. */
export async function leerNarrativaMacroEstudio(estudioId) {
  if (!estudioId) return null;
  const instantanea = await getDoc(doc(db, NARRATIVA_MACRO_ESTUDIO, estudioId));
  return instantanea.exists() ? instantanea.data() : null;
}

/** Guarda el resultado de una redacción en vivo para este estudio, con la fecha de
 *  la corrida de series (`analisisMercado.actualizadoEn`) que la originó — así
 *  `necesitaRedaccion` (analisisMercadoRedaccion.js) puede saber si el caché sigue
 *  vigente o si las series se refrescaron después. */
export async function guardarNarrativaMacroEstudio(estudioId, seriesActualizadoEnMs, narrativa) {
  if (!estudioId) return;
  await setDoc(doc(db, NARRATIVA_MACRO_ESTUDIO, estudioId), { seriesActualizadoEnMs, narrativa });
}

/* ══════════════════════ vocabulario de EEFF (diccionario compartido) ══════════════════════ */

const VOCABULARIO_EEFF = 'vocabularioEeff';

/** El diccionario compartido de un campo (costo de ventas, partes relacionadas,
 *  inventarios), o uno vacío si nunca se ha escrito. Dato compartido entre todos los
 *  consultores, igual que `analisisSector` — no pasa por `usuarios/{uid}`. */
export async function leerVocabularioEeff(campo) {
  const instantanea = await getDoc(doc(db, VOCABULARIO_EEFF, campo));
  return instantanea.exists() ? instantanea.data() : diccionarioVacio();
}

export async function guardarVocabularioEeff(campo, diccionario) {
  await setDoc(doc(db, VOCABULARIO_EEFF, campo), diccionario);
}

/* ══════ rótulos de partes relacionadas confirmados por empresa ══════
   Un rótulo genérico («Cuentas comerciales por pagar») puede ser, para una empresa
   puntual, la cuenta con la vinculada, y para otra, terceros normales — así que esto NO
   se comparte entre empresas como `vocabularioEeff`, sino que se guarda por NIT. Sí se
   comparte entre consultores (no bajo `usuarios/{uid}`), igual que `vocabularioEeff`: es
   un hecho de la estructura contable de la empresa, no del consultor que la estudió. */

const ROTULOS_RELACIONADAS_POR_EMPRESA = 'rotulosRelacionadasPorEmpresa';

/** Los rótulos que ya se confirmaron para este NIT, o `{}` si nunca se ha escrito. */
export async function leerRotulosConfirmadosPorEmpresa(nit) {
  const clave = normalizarNit(nit);
  if (!clave) return {};
  const instantanea = await getDoc(doc(db, ROTULOS_RELACIONADAS_POR_EMPRESA, clave));
  return instantanea.exists() ? instantanea.data() : {};
}

export async function guardarRotulosConfirmadosPorEmpresa(nit, datos) {
  const clave = normalizarNit(nit);
  if (!clave) return;
  await setDoc(doc(db, ROTULOS_RELACIONADAS_POR_EMPRESA, clave), datos);
}

/* ══════════════════════ migraciones ══════════════════════ */

const MARCA_MIGRACION = 'pt:migracion:firestore';

/**
 * Sube al espacio del consultor los estudios que ya estaban en localStorage. Se
 * ejecuta una vez por navegador —queda una marca— y no borra nada del almacenamiento
 * local: si algo sale mal, el original sigue ahí.
 */
export async function migrarDesdeLocalStorage(usuario, { guardarLocales } = {}) {
  if (localStorage.getItem(MARCA_MIGRACION)) return { yaHecha: true, subidos: 0, fallidos: 0 };

  const crudo = localStorage.getItem('pt:study:index');
  const indice = crudo ? JSON.parse(crudo) : {};
  const ids = Object.keys(indice);
  const resultado = { yaHecha: false, subidos: 0, fallidos: 0, total: ids.length, errores: [] };

  for (const id of ids) {
    const detalle = localStorage.getItem(`pt:study:${id}`);
    if (!detalle) continue;
    try {
      const study = JSON.parse(detalle);
      /* Los campos que se quedan en el navegador se separan aquí para que el documento
         de la nube no los lleve. El veredicto de la curación va a localStorage y el
         resto —las páginas del ANEXO A— lo coloca quien llame, que es el que sabe de
         IndexedDB; así este módulo no necesita conocer ese almacén. */
      const { local } = separarEstudio(study);
      if (local.iaMatch) localStorage.setItem(`pt:iaMatch:${id}`, JSON.stringify(local.iaMatch));
      if (typeof guardarLocales === 'function') await guardarLocales(id, local);
      await guardarEstudio(id, study, usuario);
      await guardarCliente(study, usuario);
      resultado.subidos++;
    } catch (err) {
      resultado.fallidos++;
      resultado.errores.push(`${id}: ${err && err.message ? err.message : 'error desconocido'}`);
      console.error('[migración] falló el estudio ' + id, err);
    }
  }

  /* La marca solo se pone si no quedó nada pendiente: con un fallo a medias, el
     siguiente arranque vuelve a intentarlo en lugar de dar por buena una migración
     incompleta. Volver a subir un estudio ya subido es inofensivo. */
  if (!resultado.fallidos) localStorage.setItem(MARCA_MIGRACION, new Date().toISOString());
  return resultado;
}

/**
 * Traslada al espacio privado del consultor lo que él mismo creó cuando las
 * colecciones eran comunes al equipo.
 *
 * Solo alcanza a sus propios documentos: la consulta filtra por `creadoPor` y las
 * reglas, además, no le dejarían leer los de otro. Cada consultor recupera lo suyo la
 * primera vez que entra, y lo que otro creó lo recupera esa otra persona.
 *
 * El documento se copia y solo entonces se borra del sitio viejo: si la copia falla, no
 * se pierde nada y el siguiente arranque vuelve a intentarlo.
 */
/** `permission-denied` tal como lo emite el SDK web, y con el prefijo del servicio por
    si alguna versión lo entrega así. Ver una sola vez cuál llega no basta: el código es
    lo único que distingue «las reglas no lo permiten» de un fallo de red. */
const esSinPermiso = (err) =>
  !!err && (err.code === 'permission-denied' || err.code === 'firestore/permission-denied');

export async function migrarDesdeRaiz(usuario) {
  const uid = uidDe(usuario);
  const resumen = { movidos: 0, fallidos: 0, sinPermiso: false, porColeccion: {} };

  for (const nombre of COLECCIONES_MIGRABLES) {
    const cuenta = { movidos: 0, fallidos: 0 };
    try {
      const consulta = query(collection(db, nombre), where('creadoPor', '==', uid), limit(500));
      const instantanea = await getDocs(consulta);
      for (const d of instantanea.docs) {
        try {
          await setDoc(doc(db, 'usuarios', uid, nombre, d.id), rastroPropio(d.data(), usuario));
          await deleteDoc(d.ref);
          cuenta.movidos++;
        } catch (err) {
          cuenta.fallidos++;
          /* `permission-denied` aquí no es cosa de este documento: significa que las
             reglas del espacio privado no están desplegadas todavía, así que van a
             fallar todos. Se corta y se informa una vez, en lugar de dejar un error por
             documento en la consola —cientos de líneas para una única causa. */
          if (esSinPermiso(err)) {
            resumen.sinPermiso = true;
            console.warn(
              '[migración privada] las reglas del espacio privado no están desplegadas: ' +
              'no se movió nada. Al desplegarlas, la migración se reintenta al abrir la aplicación.'
            );
            resumen.porColeccion[nombre] = cuenta;
            resumen.fallidos += cuenta.fallidos;
            return resumen;
          }
          console.error(`[migración privada] no se pudo mover ${nombre}/${d.id}`, err);
        }
      }
    } catch (err) {
      /* Sin permiso de lectura o sin la colección: no hay nada que mover y no es un
         fallo que deba impedir entrar a la aplicación. */
      if (esSinPermiso(err)) resumen.sinPermiso = true;
      console.warn(`[migración privada] no se pudo revisar ${nombre}`, err && err.code ? err.code : err);
    }
    resumen.porColeccion[nombre] = cuenta;
    resumen.movidos += cuenta.movidos;
    resumen.fallidos += cuenta.fallidos;
  }

  return resumen;
}
