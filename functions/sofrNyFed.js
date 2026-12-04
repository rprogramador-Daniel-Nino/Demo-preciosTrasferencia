// functions/sofrNyFed.js
//
// Descarga la serie histórica de SOFR (Secured Overnight Financing Rate) que publica la
// Reserva Federal de Nueva York y la guarda en Firestore (`seriesTasasReferencia/sofr`,
// mismo criterio que `tmcBanrep.js`/`primeBanrep.js`).
//
// Confirmado en vivo (2026-12-04): markets.newyorkfed.org no exige headers de navegador ni
// expone ningún problema de cadena de certificados (a diferencia de SUAMECA, ver
// primeBanrep.js) — un `fetch()` normal basta. El parámetro `limit` de la URL por defecto
// trae solo los 25 registros más recientes (el tamaño de página de la UI); se usa un
// `limit` grande para traer la historia completa en una sola llamada (confirmado: 2167
// filas de dato desde el 2018-04-02, primera publicación de SOFR, hasta la fecha de la
// corrida — pedir más de lo que existe no falla, igual que SUAMECA con PRIME).
//
// Reemplaza la búsqueda por IA que antes usaba `PrestamoTasas.jsx` para SOFR
// (`prestamoTasasPrompts.js` seguía pidiéndoselo a Gemini como promedio mensual): el dato
// ahora viene del reporte oficial de la Fed de Nueva York, diario, no de una búsqueda de
// Gemini. A diario, mismo motivo que PRIME/TMC: el sistema necesita el valor de HOY
// disponible tan pronto como se pacte un préstamo nuevo. Se escribe en Firestore solo lo
// que todavía no está mapeado (ver seriesTasasReferenciaMerge.js) — pedido explícito del
// usuario (2026-12-04): cada corrida vuelve a descargar el histórico completo, pero
// reescribir el documento entero a diario no hace falta.
const XLSX = require('xlsx');
const { getFirestore } = require('firebase-admin/firestore');
const { asegurarAppFirebasePorDefecto } = require('./firebaseAdmin');
const { extraerSerieSofr } = require('./sofrNyFedParser');
const { guardarSerieSoloNuevos } = require('./seriesTasasReferenciaMerge');

asegurarAppFirebasePorDefecto();

const URL_FUENTE = 'https://www.newyorkfed.org/markets/reference-rates/sofr';
const URL_DESCARGA = 'https://markets.newyorkfed.org/read?productCode=50&eventCodes=520&limit=10000&startPosition=0&sort=postDt:-1&format=xlsx';
const NOMBRE_HOJA = 'Results';
const COLECCION = 'seriesTasasReferencia';
const DOCUMENTO = 'sofr';

async function actualizarSofrNyFed() {
  const respuesta = await fetch(URL_DESCARGA);
  if (!respuesta.ok) {
    throw new Error(`No se pudo descargar el histórico de SOFR del NY Fed: HTTP ${respuesta.status}`);
  }
  const buffer = Buffer.from(await respuesta.arrayBuffer());
  const libro = XLSX.read(buffer, { type: 'buffer' });
  const hoja = libro.Sheets[NOMBRE_HOJA];
  if (!hoja) {
    throw new Error(`El archivo descargado ya no trae la hoja "${NOMBRE_HOJA}" — revisar a mano.`);
  }
  const filas = XLSX.utils.sheet_to_json(hoja, { header: 1, raw: true });

  const { datos, fechaInicial, fechaFinal } = extraerSerieSofr(filas);
  const puntosTotal = Object.keys(datos).length;
  if (!puntosTotal) {
    throw new Error('El NY Fed no devolvió ningún punto para SOFR — revisar a mano.');
  }

  const db = getFirestore();
  const resultado = await guardarSerieSoloNuevos(db, COLECCION, DOCUMENTO, {
    nombre: 'SOFR (Secured Overnight Financing Rate)',
    unidad: '%',
    fuente: 'Federal Reserve Bank of New York',
    fuenteUrl: URL_FUENTE,
    datosNuevos: datos,
  });

  console.log(
    `sofrNyFed: ${resultado.nuevos} punto(s) nuevo(s) agregado(s) de ${puntosTotal} leído(s) `
    + `(rango ${resultado.fechaInicial} a ${resultado.fechaFinal}).`,
  );
  return { puntosTotal, ...resultado };
}

module.exports = { actualizarSofrNyFed, URL_DESCARGA, URL_FUENTE, COLECCION, DOCUMENTO };
