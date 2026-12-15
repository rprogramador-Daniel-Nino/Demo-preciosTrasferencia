#!/usr/bin/env node
/* Migración a "estudios compartidos" (decisión de Don Carlos, 2026-12-14): ver
   docs/superpowers/specs/2026-12-14-estudios-compartidos-design.md y
   docs/superpowers/plans/2026-12-14-estudios-compartidos.md (Fase 1, Task 5).

   Administrativo, con el SDK de Admin (igual que
   scripts/sembrar-jurisdicciones-no-cooperantes.js): usa las credenciales por
   defecto del entorno (`gcloud auth application-default login`, o la cuenta de
   servicio del proyecto) y no pasa por `firestore.rules`.

   Hace dos cosas, siempre sin borrar nada en el origen:

   1. `estudiosIndice/{NIT}-{anio}` — recorre TODOS los `usuarios/{uid}/estudios/*`
      (de cualquier consultor) con un `collectionGroup`, calcula la clave de
      unicidad empresa+año y escribe el índice que de ahí en adelante Firestore
      hace cumplir solo (un segundo intento de crear la misma clave se rechaza).
      Cuando dos estudios distintos calzan la misma clave —el choque que esto
      viene a evitar hacia adelante, pero que ya pudo pasar antes de que existiera
      el índice—, gana el de `actualizadoEn` más reciente; el otro no se toca ni se
      oculta, solo se dice en el reporte y se guarda en
      `estudiosIndiceConflictos/{clave}` para que alguien lo revise a mano.

   2. `clientes` / `comparablesHistoricas` / `eeffComparables` — copia a la
      colección compartida de la raíz lo que haya quedado bajo el `usuarios/{uid}/`
      de cada consultor (de cuando estas tres colecciones eran privadas, 2026-08-03
      a 2026-12-14). Si la raíz ya tiene un documento con el mismo NIT/clave —de
      otro consultor que estudió la misma empresa—, se fusiona con
      `fusionarClientesDuplicados`/`fusionarComparablesDuplicadas`/
      `fusionarEeffDuplicados` (frontend/src/services/firestoreModelo.js): lo que
      ya hay no se pierde, un campo vacío se completa con el del otro lado.

   Uso:
     node scripts/migrar-estudios-compartidos.js --proyecto precios-trasnferencia-pruebas --dry-run
     node scripts/migrar-estudios-compartidos.js --proyecto precios-trasnferencia-pruebas
     node scripts/migrar-estudios-compartidos.js --proyecto precios-trasnferencia --dry-run
     node scripts/migrar-estudios-compartidos.js --proyecto precios-trasnferencia

   Antes de correrlo en modo real contra CUALQUIER proyecto: tomar un respaldo
   (`gcloud firestore export gs://<bucket>/respaldos/<fecha>
   --project=<proyecto>`). Contra producción (`precios-trasnferencia`), además:
   revisar primero el reporte de un `--dry-run` con el usuario — no basta con que
   el código exista, hace falta su confirmación explícita (ver el plan, Step 5.4).
   Correr este script no está automatizado desde la sesión de Claude Code por esa
   misma razón. */

const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');

function argumento(nombre) {
  const i = process.argv.indexOf('--' + nombre);
  return i >= 0 ? process.argv[i + 1] : null;
}

/* Las fechas llegan de Firestore como `Timestamp`; las funciones de fusión
   (firestoreModelo.js) son puras y trabajan en milisegundos para no depender del
   SDK. Esta conversión es, a propósito, cosa del script y no de esas funciones. */
function aMillis(datos) {
  const { creadoEn, actualizadoEn, ...resto } = datos;
  return {
    ...resto,
    creadoEnMs: creadoEn && creadoEn.toMillis ? creadoEn.toMillis() : 0,
    actualizadoEnMs: actualizadoEn && actualizadoEn.toMillis ? actualizadoEn.toMillis() : 0,
  };
}

function aTimestamps(datos) {
  const { creadoEnMs, actualizadoEnMs, ...resto } = datos;
  return {
    ...resto,
    creadoEn: Timestamp.fromMillis(creadoEnMs),
    actualizadoEn: Timestamp.fromMillis(actualizadoEnMs),
  };
}

async function migrarEstudiosIndice(db, { claveEstudioIndice, docEstudioIndice }, dryRun) {
  const estudiosSnap = await db.collectionGroup('estudios').get();

  const porClave = new Map();
  const sinClave = [];
  estudiosSnap.forEach((doc) => {
    const data = doc.data();
    const uid = doc.ref.parent.parent ? doc.ref.parent.parent.id : null;
    const clave = uid ? claveEstudioIndice(data.nit, data.anio) : null;
    if (!clave) {
      sinClave.push({ uid, estudioId: doc.id, ent: data.ent, anio: data.anio });
      return;
    }
    const actualizadoEnMs = data.actualizadoEn && data.actualizadoEn.toMillis ? data.actualizadoEn.toMillis() : 0;
    if (!porClave.has(clave)) porClave.set(clave, []);
    porClave.get(clave).push({ uid, estudioId: doc.id, ent: data.ent, nit: data.nit, anio: data.anio, actualizadoEnMs });
  });

  const choques = [...porClave.entries()].filter(([, entradas]) => entradas.length > 1);

  console.log(`\n=== estudiosIndice ===`);
  console.log(`Estudios leídos: ${estudiosSnap.size}`);
  console.log(`Claves empresa+año únicas: ${porClave.size - choques.length}`);
  console.log(`Claves en choque (dos o más estudios para la misma empresa+año): ${choques.length}`);
  if (sinClave.length) {
    console.log(`Sin NIT o año utilizable (no se les crea índice todavía): ${sinClave.length}`);
    sinClave.forEach((s) => console.log(`  - uid=${s.uid} estudioId=${s.estudioId} ent="${s.ent || ''}" anio=${s.anio}`));
  }
  choques.forEach(([clave, entradas]) => {
    console.log(`  CHOQUE ${clave}:`);
    entradas.forEach((e) => console.log(
      `    - uid=${e.uid} estudioId=${e.estudioId} ent="${e.ent || ''}" `
      + `actualizadoEn=${e.actualizadoEnMs ? new Date(e.actualizadoEnMs).toISOString() : 'desconocido'}`
    ));
  });

  if (dryRun) return;

  let escritos = 0;
  let yaExistian = 0;
  for (const [clave, entradas] of porClave) {
    const refIndice = db.collection('estudiosIndice').doc(clave);
    // eslint-disable-next-line no-await-in-loop
    const existe = await refIndice.get();
    if (existe.exists) { yaExistian += 1; continue; }
    const ganador = entradas.reduce((a, b) => (a.actualizadoEnMs >= b.actualizadoEnMs ? a : b));
    // eslint-disable-next-line no-await-in-loop
    await refIndice.set(docEstudioIndice({ uid: ganador.uid, estudioId: ganador.estudioId, marcaDeTiempo: FieldValue.serverTimestamp() }));
    escritos += 1;
    if (entradas.length > 1) {
      const descartados = entradas.filter((e) => e !== ganador);
      // eslint-disable-next-line no-await-in-loop
      await db.collection('estudiosIndiceConflictos').doc(clave).set({
        clave, ganador, descartados, detectadoEn: FieldValue.serverTimestamp(),
      });
    }
  }
  console.log(`Índices escritos: ${escritos}. Ya existían (no se tocaron): ${yaExistian}.`);
}

async function migrarColeccionCompartida(db, nombre, fusionar, dryRun) {
  const snap = await db.collectionGroup(nombre).get();
  // Solo los que están bajo `usuarios/{uid}/…`: un documento ya en la raíz tiene
  // `ref.parent.parent === null` (una colección de primer nivel no tiene padre) y
  // no hay que volver a procesarlo.
  const propios = snap.docs.filter((d) => d.ref.parent.parent !== null);

  console.log(`\n=== ${nombre} ===`);
  console.log(`Documentos bajo 'usuarios/{uid}/${nombre}' por llevar a la raíz: ${propios.length}`);
  if (dryRun) return;

  let creados = 0;
  let fusionados = 0;
  for (const doc of propios) {
    const origen = aMillis(doc.data());
    const destinoRef = db.collection(nombre).doc(doc.id);
    // eslint-disable-next-line no-await-in-loop
    const existente = await destinoRef.get();
    if (!existente.exists) {
      // eslint-disable-next-line no-await-in-loop
      await destinoRef.set(aTimestamps(origen));
      creados += 1;
    } else {
      const fundido = fusionar(aMillis(existente.data()), origen);
      // eslint-disable-next-line no-await-in-loop
      await destinoRef.set(aTimestamps(fundido));
      fusionados += 1;
    }
  }
  console.log(`  ${nombre}: ${creados} creado(s) en la raíz, ${fusionados} fusionado(s) con uno ya existente.`);
}

async function main() {
  const proyecto = argumento('proyecto');
  if (!proyecto) {
    console.error('Falta --proyecto <id>. Ejemplo: --proyecto precios-trasnferencia-pruebas');
    process.exitCode = 1;
    return;
  }
  const dryRun = process.argv.includes('--dry-run');

  // Import tardío: el módulo del frontend es ESM, este script es CommonJS (mismo
  // patrón que scripts/sembrar-jurisdicciones-no-cooperantes.js).
  const modelo = await import('../frontend/src/services/firestoreModelo.js');

  initializeApp({ projectId: proyecto });
  const db = getFirestore();

  console.log(`Proyecto: ${proyecto}${dryRun ? ' (dry-run, no escribe nada)' : ''}`);

  await migrarEstudiosIndice(db, modelo, dryRun);
  await migrarColeccionCompartida(db, 'clientes', modelo.fusionarClientesDuplicados, dryRun);
  await migrarColeccionCompartida(db, 'comparablesHistoricas', modelo.fusionarComparablesDuplicadas, dryRun);
  await migrarColeccionCompartida(db, 'eeffComparables', modelo.fusionarEeffDuplicados, dryRun);

  console.log(dryRun ? '\nDry-run: nada se escribió.' : '\nListo.');
}

main().catch((err) => {
  console.error('No se pudo migrar:', err);
  process.exitCode = 1;
});
