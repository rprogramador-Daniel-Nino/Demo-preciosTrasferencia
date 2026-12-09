// refrescarTasaPrestamo.js — dispara el refresco bajo demanda de una de las 5 series de
// tasas del motor de préstamos (prime/tmc/sofr/moodys/riesgoPais), ver
// functions/refrescarTasaPrestamo (el `onRequest` en functions/index.js) y
// functions/refrescarTasaBajoDemanda.js (throttle server-side).
import axios from 'axios';
import { projectIdFirebase } from './firebase.js';

/* Llamada directa a la URL de la función, no a /api/*: mismo motivo y mismo patrón que
   URL_ANALISIS_SECTOR en ReporteGenerador.jsx — al ser absoluta, el proyecto sale de
   `projectIdFirebase` y no se escribe a mano, así que correr esto desde el entorno de
   pruebas nunca termina golpeando el Firestore de producción. */
const URL_REFRESCAR_TASA_PRESTAMO = `https://us-central1-${projectIdFirebase}.cloudfunctions.net/refrescarTasaPrestamo`;

/**
 * @param {'prime'|'tmc'|'sofr'|'moodys'|'riesgoPais'} serie
 * @returns {Promise<{ok:boolean, refrescado:boolean, motivo?:string}>}
 */
export async function refrescarTasaPrestamo(serie) {
  const { data } = await axios.post(URL_REFRESCAR_TASA_PRESTAMO, { serie });
  return data;
}

/** true si `fechaIso` no es futura respecto a `hoyIso` — gatea que el refresco bajo demanda
 *  nunca se dispare contra una fecha para la que ninguna fuente puede tener nada publicado
 *  todavía (no tiene sentido scrapear por un dato que no existe en ningún lado). Combinar
 *  con `serieDisponible()` (frontend/src/services/prestamoTasasCalculo.js, sin tocar aquí)
 *  para los límites de inicio/fin propios de cada serie (SOFR desde 2018, LIBOR hasta
 *  jun-2023). */
export function fechaElegibleParaRefresco(fechaIso, hoyIso = new Date().toISOString().slice(0, 10)) {
  return !!fechaIso && fechaIso <= hoyIso;
}
