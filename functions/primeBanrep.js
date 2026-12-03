// functions/primeBanrep.js
//
// Descarga la serie "Prime" (id=88, Bank Prime Rate de Estados Unidos, fuente Bloomberg)
// que publica el Banco de la República en su portal de estadísticas (SUAMECA) y la guarda
// en Firestore (`seriesTasasReferencia/prime`, dato compartido entre todos los
// consultores, mismo criterio que `riesgoPaisDamodaran`/`jurisdiccionesNoCooperantes`:
// solo lo escribe esta función con el SDK de Admin, `firestore.rules` lo niega desde el
// navegador).
//
// Reemplaza la búsqueda por IA que antes usaba `PrestamoTasas.jsx` para PRIME
// (`prestamoTasasPrompts.js` seguía pidiéndoselo a Gemini vía Google Search para cada
// fecha de pacto): esa búsqueda citaba al Banco de la República/Bloomberg pero dependía
// de que el modelo encontrara y leyera bien el valor histórico correcto; esto lee el API
// fuente directamente.
//
// A diferencia de `riesgoPaisDamodaran.js` (que corre dos veces al año porque Damodaran
// solo republica su archivo con esa cadencia), esta corre A DIARIO: PRIME es una serie
// diaria y puede cambiar cualquier día (decisión de la Reserva Federal de EE. UU.), y el
// sistema necesita el valor de HOY disponible tan pronto como se pacte un préstamo nuevo.
// El costo es un GET simple sin ninguna API de pago de por medio — SUAMECA siempre
// devuelve la serie completa en una sola llamada (confirmado: pedir más puntos de los que
// existen no falla, solo da lo que hay), así que cada corrida sobreescribe todo el mapa,
// sin lógica incremental.
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { asegurarAppFirebasePorDefecto } = require('./firebaseAdmin');
const { extraerSeriePrime } = require('./primeBanrepParser');

asegurarAppFirebasePorDefecto();

const URL_FUENTE = 'https://suameca.banrep.gov.co/estadisticas-economicas/informacionSerie/220001/tasas_interes_prime';
const URL_API = 'https://suameca.banrep.gov.co/estadisticas-economicas-back/rest/estadisticaEconomicaRestService/consultaInformacionSerieXTipoDato?idSerie=88&tipoDato=0&cantDatos=20000';
const COLECCION = 'seriesTasasReferencia';
const DOCUMENTO = 'prime';

async function actualizarPrimeBanrep() {
  const respuesta = await fetch(URL_API, {
    headers: {
      /* Confirmado en vivo: sin `Accept`/`Referer`/`User-Agent` el API de SUAMECA responde
         "Error inesperado..." en vez del JSON — no exige sesión ni API key, solo estas
         cabeceras de navegador. */
      Accept: 'application/json, text/plain, */*',
      Referer: URL_FUENTE,
      'User-Agent': 'Mozilla/5.0',
    },
  });
  if (!respuesta.ok) {
    throw new Error(`No se pudo consultar la serie Prime en SUAMECA: HTTP ${respuesta.status}`);
  }
  const crudo = await respuesta.json();
  const { datos, fechaInicial, fechaFinal } = extraerSeriePrime(crudo);
  const puntosTotal = Object.keys(datos).length;
  if (!puntosTotal) {
    throw new Error('SUAMECA no devolvió ningún punto para la serie Prime (id 88) — revisar a mano.');
  }

  const db = getFirestore();
  await db.doc(`${COLECCION}/${DOCUMENTO}`).set({
    nombre: 'Prime',
    unidad: '%',
    fuente: 'Bloomberg (vía Banco de la República, SUAMECA, serie 88)',
    fuenteUrl: URL_FUENTE,
    fechaInicial,
    fechaFinal,
    actualizadoEn: Timestamp.now(),
    datos,
  });

  console.log(`primeBanrep: ${puntosTotal} punto(s) guardados (${fechaInicial} a ${fechaFinal}).`);
  return { puntosTotal, fechaInicial, fechaFinal };
}

module.exports = { actualizarPrimeBanrep, URL_API, URL_FUENTE, COLECCION, DOCUMENTO };
