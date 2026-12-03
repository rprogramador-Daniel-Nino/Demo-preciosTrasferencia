// functions/primeBanrepParser.js
//
// Lógica PURA (sin fetch ni Firestore) para interpretar la respuesta del API de SUAMECA
// (Banco de la República) para la serie "Prime" (id=88, fuente Bloomberg, diaria desde el
// 5 de noviembre de 1987):
// https://suameca.banrep.gov.co/estadisticas-economicas-back/rest/estadisticaEconomicaRestService/consultaInformacionSerieXTipoDato?idSerie=88&tipoDato=0&cantDatos=20000
//
// La respuesta es una lista con un solo objeto `{ id, nombre, ..., data: [[ms, valor], ...] }`.
// Cada `ms` es siempre las 05:00:00 UTC de la fecha (medianoche en Bogotá, que no tiene
// horario de verano — nunca cambia de día al convertir a UTC), confirmado contra la propia
// respuesta del API el 2026-12-03.

function msAFechaIso(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Mapa {fechaIso: valor} a partir de la respuesta cruda, más el rango de fechas que cubre.
 *  Descarta silenciosamente cualquier punto que no sea `[número, número]` — nunca inventa
 *  un valor para un punto mal formado. */
function extraerSeriePrime(crudo) {
  const serie = Array.isArray(crudo) ? crudo[0] : crudo;
  const puntos = serie && serie.data;
  if (!Array.isArray(puntos)) return { datos: {}, fechaInicial: null, fechaFinal: null };

  const datos = {};
  puntos.forEach((punto) => {
    if (!Array.isArray(punto) || punto.length < 2) return;
    const [ms, valor] = punto;
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return;
    if (typeof valor !== 'number' || !Number.isFinite(valor)) return;
    datos[msAFechaIso(ms)] = valor;
  });

  const fechas = Object.keys(datos).sort();
  return {
    datos,
    fechaInicial: fechas[0] || null,
    fechaFinal: fechas[fechas.length - 1] || null,
  };
}

module.exports = { extraerSeriePrime, msAFechaIso };
