#!/usr/bin/env node
/* Corre a mano la misma actualización que dispara el cron diario `actualizarSofrNyFedScheduled`
   (functions/index.js): descarga el histórico de SOFR del Federal Reserve Bank of New York
   y lo guarda en Firestore (seriesTasasReferencia/sofr).

   Para qué sirve este script aparte del cron: sembrar la colección la primera vez (o
   refrescarla a mano) sin esperar a la próxima corrida diaria — p. ej. para probar el
   cambio en `precios-trasnferencia-pruebas` hoy mismo.

   Administrativo, no pasa por `firestore.rules` (que prohíbe escribir esta colección desde
   el navegador a propósito): usa el SDK de Admin con las credenciales por defecto del
   entorno (`gcloud auth application-default login`, o las de la cuenta de servicio del
   proyecto) — mismo patrón que actualizar-tmc-banrep.js/actualizar-prime-banrep.js.

   Uso:
     node scripts/actualizar-sofr-nyfed.js --proyecto precios-trasnferencia-pruebas
     node scripts/actualizar-sofr-nyfed.js --proyecto precios-trasnferencia */

const { initializeApp } = require('firebase-admin/app');

function argumento(nombre) {
  const i = process.argv.indexOf('--' + nombre);
  return i >= 0 ? process.argv[i + 1] : null;
}

async function main() {
  const proyecto = argumento('proyecto');
  if (!proyecto) {
    console.error('Falta --proyecto <id>. Ejemplo: --proyecto precios-trasnferencia-pruebas');
    process.exitCode = 1;
    return;
  }

  initializeApp({ projectId: proyecto });

  // Import tardío: initializeApp({projectId}) debe correr ANTES de que
  // `functions/sofrNyFed.js` llame a `asegurarAppFirebasePorDefecto()`, que no inicializa
  // nada si ya existe la app `[DEFAULT]` (ver functions/firebaseAdmin.js).
  const { actualizarSofrNyFed } = require('../functions/sofrNyFed');

  console.log(`Proyecto: ${proyecto}`);
  console.log('Consultando el histórico de SOFR del Federal Reserve Bank of New York...');
  const resultado = await actualizarSofrNyFed();
  console.log(
    `Listo: ${resultado.nuevos} punto(s) nuevo(s) agregado(s) de ${resultado.puntosTotal} leído(s) `
    + `en seriesTasasReferencia/sofr (rango ${resultado.fechaInicial} a ${resultado.fechaFinal}).`,
  );
}

main().catch((err) => {
  console.error('No se pudo actualizar:', err);
  process.exitCode = 1;
});
