#!/usr/bin/env node
/* Corre a mano la misma actualización que disparan los crons `actualizarRiesgoPaisEneroScheduled`/
   `actualizarRiesgoPaisJunioScheduled` (functions/index.js): descarga el archivo de Damodaran
   (NYU Stern) con el Country Risk Premium por país y lo guarda en Firestore
   (`riesgoPaisDamodaran/{paisId}` + `riesgoPaisDamodaran/_meta`).

   Para qué sirve este script aparte del cron: sembrar la colección la primera vez (o
   refrescarla a mano) sin esperar a la próxima fecha programada — p. ej. para probar el
   cambio en `precios-trasnferencia-pruebas` hoy mismo.

   Administrativo, no pasa por `firestore.rules` (que prohíbe escribir esta colección desde
   el navegador a propósito): usa el SDK de Admin con las credenciales por defecto del
   entorno (`gcloud auth application-default login`, o las de la cuenta de servicio del
   proyecto) — mismo patrón que `sembrar-jurisdicciones-no-cooperantes.js`.

   Uso:
     node scripts/actualizar-riesgo-pais-damodaran.js --proyecto precios-trasnferencia-pruebas
     node scripts/actualizar-riesgo-pais-damodaran.js --proyecto precios-trasnferencia */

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
  // `functions/riesgoPaisDamodaran.js` llame a `asegurarAppFirebasePorDefecto()`, que no
  // inicializa nada si ya existe la app `[DEFAULT]` (ver functions/firebaseAdmin.js).
  const { actualizarRiesgoPaisDamodaran } = require('../functions/riesgoPaisDamodaran');

  console.log(`Proyecto: ${proyecto}`);
  console.log('Descargando y parseando el archivo de Damodaran...');
  const resultado = await actualizarRiesgoPaisDamodaran();
  console.log(
    `Listo: ${resultado.paisesTotal} país(es) guardados en riesgoPaisDamodaran.`
    + (resultado.fechaPublicacion
      ? ` Fecha de publicación de la fuente: ${resultado.fechaPublicacion.toISOString().slice(0, 10)}.`
      : ' La fuente no traía fecha de publicación legible.'),
  );
  console.log(
    resultado.huboActualizacion
      ? 'La fuente trae una fecha de publicación distinta a la última corrida registrada.'
      : 'Misma fecha de publicación que la última corrida registrada (o es la primera siembra).',
  );
}

main().catch((err) => {
  console.error('No se pudo actualizar:', err);
  process.exitCode = 1;
});
