// functions/refrescarTasaBajoDemanda.js
//
// Lógica PURA (sin fetch ni Firestore) para el refresco bajo demanda de las 5 series de
// tasas del motor de préstamos intercompañía (prime/tmc/sofr/moodys/riesgoPais): decide si
// hay que disparar de nuevo el scraper correspondiente o si ya corrió hace poco. Separado
// de index.js para poder probarlo con `node --test` sin levantar Firestore ni red, mismo
// patrón que limitadorTasa.js/fusionSerieDiaria.js.

const SERIES_SOPORTADAS = ['prime', 'tmc', 'sofr', 'moodys', 'riesgoPais'];

// Dónde vive el `actualizadoEn` que decide el throttle de cada serie. `riesgoPais` no se
// parametriza por país: `actualizarRiesgoPaisDamodaran()` siempre repuebla TODOS los
// países de una sola corrida (un solo `batch()`), así que su throttle mira el
// `actualizadoEn` de `riesgoPaisDamodaran/_meta`, no un documento por país.
const DOCUMENTO_THROTTLE_POR_SERIE = {
  prime: { coleccion: 'seriesTasasReferencia', documento: 'prime' },
  tmc: { coleccion: 'seriesTasasReferencia', documento: 'tmc' },
  sofr: { coleccion: 'seriesTasasReferencia', documento: 'sofr' },
  moodys: { coleccion: 'seriesTasasReferencia', documento: 'moodys' },
  riesgoPais: { coleccion: 'riesgoPaisDamodaran', documento: '_meta' },
};

// 30 min: generoso frente a la cadencia real de las fuentes (diaria o semestral) pero
// corto frente a lo que tarda un analista en llenar un estudio — cubre "varios analistas
// abren estudios con fechas parecidas casi a la vez" sin pegarle en bucle a las fuentes
// externas (SUAMECA, NY Fed, FRED, Damodaran).
const VENTANA_THROTTLE_MS = 30 * 60 * 1000;

function esSerieSoportada(serie) {
  return SERIES_SOPORTADAS.includes(serie);
}

/** true si hay que disparar la corrida real: nunca corrió (`actualizadoEnMs` ausente) o ya
 *  pasó la ventana de throttle. Nunca lanza — si `actualizadoEnMs` no es un número válido,
 *  se trata como "nunca corrió". */
function debeRefrescar(actualizadoEnMs, ahoraMs = Date.now(), ventanaMs = VENTANA_THROTTLE_MS) {
  if (typeof actualizadoEnMs !== 'number' || !Number.isFinite(actualizadoEnMs)) return true;
  return (ahoraMs - actualizadoEnMs) >= ventanaMs;
}

module.exports = {
  SERIES_SOPORTADAS,
  DOCUMENTO_THROTTLE_POR_SERIE,
  VENTANA_THROTTLE_MS,
  esSerieSoportada,
  debeRefrescar,
};
