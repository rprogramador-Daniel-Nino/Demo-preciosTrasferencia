// functions/seriesTasasReferenciaMerge.js
//
// Escribe en `seriesTasasReferencia/{documento}` (o cualquier colección con la misma forma
// `{..., datos: {fechaIso: valor}}`) solo lo que todavía no está mapeado — ver
// fusionSerieDiaria.js para la lógica del "qué es nuevo". Usan esto los cuatro fetchers
// (primeBanrep.js, tmcBanrep.js, sofrNyFed.js, moodysFred.js): todos descargan el
// histórico completo de su fuente en cada corrida, pero solo hace falta persistir el
// patch, no reescribir el documento entero — pedido explícito del usuario (2026-12-04).
//
// La primera vez que corre (el documento todavía no existe) no hay nada que preservar, así
// que se escribe todo lo que trajo la fuente de una sola vez con `set()`. De ahí en
// adelante se usa `update()` con rutas de punto (`datos.<fecha>`): a diferencia de
// `set(..., {merge:true})`, `update()` con una ruta de punto SIEMPRE actualiza solo esa
// clave anidada del mapa `datos`, nunca reemplaza el mapa completo — es el único de los dos
// mecanismos de Firestore que no depende de confiar en un comportamiento de fusión
// implícito para un documento con miles de claves.
const { Timestamp } = require('firebase-admin/firestore');
const { calcularEntradasNuevas } = require('./fusionSerieDiaria');

async function guardarSerieSoloNuevos(db, coleccion, documento, {
  nombre, unidad, fuente, fuenteUrl, datosNuevos,
}) {
  const ref = db.doc(`${coleccion}/${documento}`);
  const instantanea = await ref.get();

  if (!instantanea.exists) {
    const fechas = Object.keys(datosNuevos).sort();
    const fechaInicial = fechas[0] || null;
    const fechaFinal = fechas[fechas.length - 1] || null;
    await ref.set({
      nombre,
      unidad,
      fuente,
      fuenteUrl,
      fechaInicial,
      fechaFinal,
      actualizadoEn: Timestamp.now(),
      datos: datosNuevos,
    });
    return {
      nuevos: fechas.length, creado: true, fechaInicial, fechaFinal,
    };
  }

  const datosExistentes = instantanea.data().datos || {};
  const {
    entradasNuevas, hayNuevas, fechaInicial, fechaFinal,
  } = calcularEntradasNuevas(datosExistentes, datosNuevos);

  if (!hayNuevas) {
    return {
      nuevos: 0, creado: false, fechaInicial, fechaFinal,
    };
  }

  const parche = { fechaInicial, fechaFinal, actualizadoEn: Timestamp.now() };
  Object.entries(entradasNuevas).forEach(([fecha, valor]) => {
    parche[`datos.${fecha}`] = valor;
  });
  await ref.update(parche);

  return {
    nuevos: Object.keys(entradasNuevas).length, creado: false, fechaInicial, fechaFinal,
  };
}

module.exports = { guardarSerieSoloNuevos };
