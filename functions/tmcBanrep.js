// functions/tmcBanrep.js
//
// Descarga la Tasa de Política Monetaria / TMC (tasa de intervención del Banco de la
// República, dataflow BANREP.CIE:DF_TPM) directamente del API REST SDMX oficial del banco
// y la guarda en Firestore (`seriesTasasReferencia/tmc`, dato compartido entre todos los
// consultores, mismo criterio que `riesgoPaisDamodaran`/`seriesTasasReferencia/prime`).
//
// A diferencia de SUAMECA (ver primeBanrep.js), este servidor (totoro.banrep.gov.co) SÍ
// manda su cadena de certificados completa (confirmado con
// `openssl s_client -showcerts`) — un `fetch()` normal basta, sin certificado de respaldo.
//
// Reemplaza la búsqueda por IA que antes usaba `PrestamoTasas.jsx` para TMC: el dato ahora
// viene del API oficial del propio Banco de la República, diario, no de una búsqueda de
// Gemini. A diario, mismo motivo que PRIME (primeBanrep.js): aunque la TMC solo cambia
// cuando la Junta Directiva decide, el sistema necesita el valor de HOY disponible tan
// pronto como se pacte un préstamo nuevo, y el costo de un GET diario es insignificante.
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { asegurarAppFirebasePorDefecto } = require('./firebaseAdmin');
const { extraerSerieTmc } = require('./tmcBanrepParser');

asegurarAppFirebasePorDefecto();

const URL_API = 'https://totoro.banrep.gov.co/sdmx/rest/data/BANREP.CIE,DF_TPM?format=xml-data-3.0.0';
const URL_FUENTE = 'https://totoro.banrep.gov.co/sdmx/rest/data/BANREP.CIE,DF_TPM?format=xml-data-3.0.0';
const COLECCION = 'seriesTasasReferencia';
const DOCUMENTO = 'tmc';

async function actualizarTmcBanrep() {
  const respuesta = await fetch(URL_API);
  if (!respuesta.ok) {
    throw new Error(`No se pudo consultar la TMC en el API de Banco de la República: HTTP ${respuesta.status}`);
  }
  const xmlTexto = await respuesta.text();
  const { datos, fechaInicial, fechaFinal } = extraerSerieTmc(xmlTexto);
  const puntosTotal = Object.keys(datos).length;
  if (!puntosTotal) {
    throw new Error('El API del Banco de la República no devolvió ningún punto para la TMC (DF_TPM) — revisar a mano.');
  }

  const db = getFirestore();
  await db.doc(`${COLECCION}/${DOCUMENTO}`).set({
    nombre: 'Tasa de Política Monetaria (TMC)',
    unidad: '%',
    fuente: 'Banco de la República de Colombia (API SDMX, BANREP.CIE:DF_TPM)',
    fuenteUrl: URL_FUENTE,
    fechaInicial,
    fechaFinal,
    actualizadoEn: Timestamp.now(),
    datos,
  });

  console.log(`tmcBanrep: ${puntosTotal} punto(s) guardados (${fechaInicial} a ${fechaFinal}).`);
  return { puntosTotal, fechaInicial, fechaFinal };
}

module.exports = { actualizarTmcBanrep, URL_API, URL_FUENTE, COLECCION, DOCUMENTO };
