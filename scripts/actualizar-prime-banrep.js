#!/usr/bin/env node
/* Corre a mano la misma actualización que dispara el cron diario `actualizarPrimeBanrepScheduled`
   (functions/index.js): consulta el API de SUAMECA (Banco de la República) para la serie
   "Prime" (id=88, Bloomberg) y la guarda en Firestore (seriesTasasReferencia/prime).

   Para qué sirve este script aparte del cron: sembrar la colección la primera vez (o
   refrescarla a mano) sin esperar a la próxima corrida diaria — p. ej. para probar el
   cambio en `precios-trasnferencia-pruebas` hoy mismo.

   Administrativo, no pasa por `firestore.rules` (que prohíbe escribir esta colección desde
   el navegador a propósito): usa el SDK de Admin con las credenciales por defecto del
   entorno (`gcloud auth application-default login`, o las de la cuenta de servicio del
   proyecto) — mismo patrón que actualizar-riesgo-pais-damodaran.js.

   Uso:
     node scripts/actualizar-prime-banrep.js --proyecto precios-trasnferencia-pruebas
     node scripts/actualizar-prime-banrep.js --proyecto precios-trasnferencia */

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
  // `functions/primeBanrep.js` llame a `asegurarAppFirebasePorDefecto()`, que no
  // inicializa nada si ya existe la app `[DEFAULT]` (ver functions/firebaseAdmin.js).
  const { actualizarPrimeBanrep } = require('../functions/primeBanrep');

  console.log(`Proyecto: ${proyecto}`);
  console.log('Consultando SUAMECA (Banco de la República)...');
  const resultado = await actualizarPrimeBanrep();
  console.log(
    `Listo: ${resultado.nuevos} punto(s) nuevo(s) agregado(s) de ${resultado.puntosTotal} leído(s) `
    + `en seriesTasasReferencia/prime (rango ${resultado.fechaInicial} a ${resultado.fechaFinal}).`,
  );
}

main().catch((err) => {
  console.error('No se pudo actualizar:', err);
  process.exitCode = 1;
});
