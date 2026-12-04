// functions/fusionSerieDiaria.js
//
// Lógica PURA (sin Firestore) para decidir qué agregar a una serie diaria/mensual ya
// guardada (seriesTasasReferencia/{prime,tmc,sofr,moodys}) sin reescribir lo que ya está
// mapeado — pedido explícito del usuario (2026-12-04): cada corrida descarga el histórico
// completo de la fuente, pero solo hace falta persistir las fechas que todavía no existen
// en Firestore, para ahorrar tiempo y no sobrescribir las colecciones a cada rato.
//
// Una fecha que ya está mapeada NUNCA se toca, ni siquiera si la fuente trajera un valor
// distinto para ella en una corrida posterior: estas son tasas de referencia oficiales ya
// publicadas (no estimaciones que se revisen), así que una vez guardado un valor se
// considera definitivo. Ver seriesTasasReferenciaMerge.js, que usa esto para escribir solo
// el parche con lo nuevo.

function calcularEntradasNuevas(datosExistentes, datosNuevos) {
  const existentes = datosExistentes || {};
  const nuevos = datosNuevos || {};
  const entradasNuevas = {};
  Object.entries(nuevos).forEach(([fecha, valor]) => {
    if (!(fecha in existentes)) entradasNuevas[fecha] = valor;
  });

  const todasLasFechas = [...Object.keys(existentes), ...Object.keys(entradasNuevas)].sort();
  return {
    entradasNuevas,
    hayNuevas: Object.keys(entradasNuevas).length > 0,
    fechaInicial: todasLasFechas[0] || null,
    fechaFinal: todasLasFechas[todasLasFechas.length - 1] || null,
  };
}

module.exports = { calcularEntradasNuevas };
