#!/usr/bin/env node
/* Corrección puntual: estudios creados con año gravable 2026 en vez de 2025
   (2026-12-18). Causa raíz: el campo "Año Gravable" nacía editable y, en el flujo de
   "Nuevo estudio" (BuscarEmpresaAnio.jsx), por defecto tomaba el año EN CURSO en vez
   del año anterior, que es el que de verdad declara un estudio que se prepara hoy (en
   2026 se preparan los estudios de 2025). Ya corregido en el código — ver
   `estudioEnBlanco()` en App.jsx, BuscarEmpresaAnio.jsx y DatosContribuyente.jsx (el
   campo ya no se puede editar, el sistema lo calcula solo) — pero los estudios que ya
   se habían creado con 2026 quedaron así y hay que corregirlos a mano en la nube.

   Administrativo, con el SDK de Admin (mismo patrón que
   scripts/migrar-estudios-compartidos.js): usa las credenciales por defecto del
   entorno y no pasa por firestore.rules. Por eso fija actualizadoPor:
   'script:corregir-anio-gravable' en cada documento que toca (ver CLAUDE.md,
   sección "Trazabilidad del estudio" — así el registro de auditoría le atribuye el
   cambio al script y no a quien lo editó por última vez).

   Por cada estudio con año gravable == --desde (2026 por defecto) corrige DOS cosas:
     1. El documento del estudio: `anio` en la raíz (lo que lee el tablero/bandeja) y
        `datos.anio` (lo que lee el formulario al abrirlo — si no se toca este
        también, el próximo autoguardado revierte la raíz otra vez a 2026).
     2. Su entrada en `estudiosIndice`: borra la clave NIT-2026 y crea NIT-2025, para
        que buscar esa empresa+año la encuentre.

   Si ya existe OTRO estudio para la misma empresa en el año de destino (--hasta,
   2025 por defecto) — sea porque alguien ya hizo aparte el estudio real de 2025, o
   porque dos estudios distintos quedaron mal puestos en 2026 para la misma empresa —
   ninguno de los dos se toca: se reporta como choque para revisar a mano. No hay
   forma automática segura de decidir cuál de dos estudios distintos es el bueno.

   Uso:
     node scripts/corregir-anio-gravable.js --proyecto precios-trasnferencia-pruebas --dry-run
     node scripts/corregir-anio-gravable.js --proyecto precios-trasnferencia-pruebas
     node scripts/corregir-anio-gravable.js --proyecto precios-trasnferencia --dry-run
     node scripts/corregir-anio-gravable.js --proyecto precios-trasnferencia

   Antes de correrlo en modo real contra CUALQUIER proyecto: tomar un respaldo
   (`gcloud firestore export gs://<bucket>/respaldos/<fecha> --project=<proyecto>`).
   Contra producción, además: revisar primero el reporte de un --dry-run con el
   usuario — no basta con que el código exista, hace falta su confirmación explícita.
   Correr este script no está automatizado desde la sesión de Claude Code por esa
   misma razón. */

const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

function argumento(nombre, porDefecto) {
  const i = process.argv.indexOf('--' + nombre);
  return i >= 0 ? process.argv[i + 1] : porDefecto;
}

async function main() {
  const proyecto = argumento('proyecto', null);
  if (!proyecto) {
    console.error('Falta --proyecto <id>. Ejemplo: --proyecto precios-trasnferencia-pruebas');
    process.exitCode = 1;
    return;
  }
  const dryRun = process.argv.includes('--dry-run');
  const anioDesde = Number(argumento('desde', '2026'));
  const anioHasta = Number(argumento('hasta', '2025'));

  // Import tardío: el módulo del frontend es ESM, este script es CommonJS (mismo
  // patrón que scripts/migrar-estudios-compartidos.js).
  const modelo = await import('../frontend/src/services/firestoreModelo.js');

  initializeApp({ projectId: proyecto });
  const db = getFirestore();

  console.log(`Proyecto: ${proyecto}${dryRun ? ' (dry-run, no escribe nada)' : ''}`);
  console.log(`Corrigiendo año gravable ${anioDesde} -> ${anioHasta}\n`);

  const estudiosSnap = await db.collectionGroup('estudios').get();

  // Clave empresa+año -> estudioId, para toda la base (sirve para detectar choques).
  const porClave = new Map();
  estudiosSnap.forEach((doc) => {
    const data = doc.data();
    const nit = data.nit || (data.datos && data.datos.nit);
    const clave = modelo.claveEstudioIndice(nit, data.anio);
    if (clave) porClave.set(clave, doc.id);
  });

  const candidatos = [];
  estudiosSnap.forEach((doc) => {
    const data = doc.data();
    const uid = doc.ref.parent.parent ? doc.ref.parent.parent.id : null;
    const anioRaiz = data.anio;
    const anioNido = data.datos && data.datos.anio;
    if (anioRaiz === anioDesde || anioNido === anioDesde) {
      candidatos.push({
        uid, estudioId: doc.id, ref: doc.ref,
        ent: data.ent || (data.datos && data.datos.ent) || '',
        nit: data.nit || (data.datos && data.datos.nit) || '',
        anioRaiz, anioNido,
        finalizado: !!(data.datos && data.datos.finalizado),
      });
    }
  });

  console.log(`Estudios con año gravable ${anioDesde} (raíz o anidado): ${candidatos.length}`);

  const sinChoque = [];
  const conChoque = [];
  const vistosEnDestino = new Set(); // detecta dos candidatos que apuntarían a la misma clave de destino
  for (const c of candidatos) {
    const claveDestino = modelo.claveEstudioIndice(c.nit, anioHasta);
    const yaExisteOtro = claveDestino
      && porClave.has(claveDestino)
      && porClave.get(claveDestino) !== c.estudioId;
    const chocaConOtroCandidato = claveDestino && vistosEnDestino.has(claveDestino);
    if (yaExisteOtro || chocaConOtroCandidato) {
      conChoque.push(c);
    } else {
      if (claveDestino) vistosEnDestino.add(claveDestino);
      sinChoque.push(c);
    }
  }

  console.log(`Se pueden corregir sin conflicto: ${sinChoque.length}`);
  console.log(`En choque (ya existe otro estudio de la misma empresa en ${anioHasta}, revisar a mano): ${conChoque.length}\n`);

  sinChoque.forEach((c) => console.log(
    `  OK      uid=${c.uid} estudioId=${c.estudioId} ent="${c.ent}" nit=${c.nit} `
    + `anio(raiz)=${c.anioRaiz} anio(datos)=${c.anioNido} finalizado=${c.finalizado}`
  ));
  conChoque.forEach((c) => console.log(
    `  CHOQUE  uid=${c.uid} estudioId=${c.estudioId} ent="${c.ent}" nit=${c.nit} `
    + `anio(raiz)=${c.anioRaiz} anio(datos)=${c.anioNido} finalizado=${c.finalizado}`
  ));

  if (dryRun) {
    console.log('\nDry-run: nada se escribió.');
    return;
  }

  let corregidos = 0;
  for (const c of sinChoque) {
    // eslint-disable-next-line no-await-in-loop
    await c.ref.update({
      anio: anioHasta,
      'datos.anio': anioHasta,
      actualizadoPor: 'script:corregir-anio-gravable',
      actualizadoEn: FieldValue.serverTimestamp(),
    });
    const claveVieja = modelo.claveEstudioIndice(c.nit, anioDesde);
    const claveNueva = modelo.claveEstudioIndice(c.nit, anioHasta);
    if (claveVieja) {
      // eslint-disable-next-line no-await-in-loop
      await db.collection('estudiosIndice').doc(claveVieja).delete();
    }
    if (claveNueva) {
      // eslint-disable-next-line no-await-in-loop
      await db.collection('estudiosIndice').doc(claveNueva).set({
        uid: c.uid, estudioId: c.estudioId, actualizadoEn: FieldValue.serverTimestamp(),
      });
    }
    corregidos += 1;
  }
  console.log(`\nCorregidos: ${corregidos}. Sin tocar por choque: ${conChoque.length}.`);
}

main().catch((err) => {
  console.error('No se pudo corregir:', err);
  process.exitCode = 1;
});
