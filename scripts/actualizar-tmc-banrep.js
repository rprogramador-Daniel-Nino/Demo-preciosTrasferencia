#!/usr/bin/env node
/* Corre a mano la misma actualización que dispara el cron diario `actualizarTmcBanrepScheduled`
   (functions/index.js): consulta el API SDMX oficial del Banco de la República (dataflow
   BANREP.CIE:DF_TPM) para la Tasa de Política Monetaria (TMC) y la guarda en Firestore
   (seriesTasasReferencia/tmc).

   Para qué sirve este script aparte del cron: sembrar la colección la primera vez (o
   refrescarla a mano) sin esperar a la próxima corrida diaria — p. ej. para probar el
   cambio en `precios-trasnferencia-pruebas` hoy mismo.

   Administrativo, no pasa por `firestore.rules` (que prohíbe escribir esta colección desde
   el navegador a propósito): usa el SDK de Admin con las credenciales por defecto del
   entorno (`gcloud auth application-default login`, o las de la cuenta de servicio del
   proyecto) — mismo patrón que actualizar-prime-banrep.js.

   Uso:
     node scripts/actualizar-tmc-banrep.js --proyecto precios-trasnferencia-pruebas
     node scripts/actualizar-tmc-banrep.js --proyecto precios-trasnferencia */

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
  // `functions/tmcBanrep.js` llame a `asegurarAppFirebasePorDefecto()`, que no inicializa
  // nada si ya existe la app `[DEFAULT]` (ver functions/firebaseAdmin.js).
  const { actualizarTmcBanrep } = require('../functions/tmcBanrep');

  console.log(`Proyecto: ${proyecto}`);
  console.log('Consultando el API SDMX del Banco de la República (BANREP.CIE:DF_TPM)...');
  const resultado = await actualizarTmcBanrep();
  console.log(
    `Listo: ${resultado.nuevos} punto(s) nuevo(s) agregado(s) de ${resultado.puntosTotal} leído(s) `
    + `en seriesTasasReferencia/tmc (rango ${resultado.fechaInicial} a ${resultado.fechaFinal}).`,
  );
}

main().catch((err) => {
  console.error('No se pudo actualizar:', err);
  process.exitCode = 1;
});
