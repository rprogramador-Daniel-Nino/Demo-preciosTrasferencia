// functions/moodysFred.js
//
// Descarga la serie histórica de Moody's Seasoned Aaa Corporate Bond Yield que publica FRED
// (Federal Reserve Bank of St. Louis, serie AAA) y la guarda en Firestore
// (`seriesTasasReferencia/moodys`, mismo criterio que `tmcBanrep.js`/`primeBanrep.js`/
// `sofrNyFed.js`).
//
// Confirmado en vivo (2026-12-04): fredgraph.xls?id=AAA no exige headers de navegador ni
// expone ningún problema de cadena de certificados — un `fetch()` normal basta. El archivo
// trae dos hojas ("README" y "Monthly"); solo interesa "Monthly", con columnas
// `observation_date` (serial de Excel) y `AAA` (tasa en %). Es una serie MENSUAL, una fecha
// por mes (siempre día 01), a diferencia de PRIME/TMC/SOFR que son diarias.
//
// Reemplaza la búsqueda por IA que antes usaba `PrestamoTasas.jsx` para Moody's
// (`prestamoTasasPrompts.js` seguía pidiéndoselo a Gemini): el dato ahora viene del reporte
// oficial de FRED. Corre a diario igual que PRIME/TMC/SOFR por simplicidad operativa (un
// `defineSecret`/cron más no cuesta nada extra), aunque FRED solo publica un dato nuevo una
// vez al mes — el costo de un GET diario es insignificante y `guardarSerieSoloNuevos` ya
// evita cualquier reescritura de lo que no cambió. Se escribe en Firestore solo lo que
// todavía no está mapeado (ver seriesTasasReferenciaMerge.js) — pedido explícito del usuario
// (2026-12-04).
const XLSX = require('xlsx');
const { getFirestore } = require('firebase-admin/firestore');
const { asegurarAppFirebasePorDefecto } = require('./firebaseAdmin');
const { extraerSerieMoodys } = require('./moodysFredParser');
const { guardarSerieSoloNuevos } = require('./seriesTasasReferenciaMerge');

asegurarAppFirebasePorDefecto();

const URL_FUENTE = 'https://fred.stlouisfed.org/series/AAA';
const URL_DESCARGA = 'https://fred.stlouisfed.org/graph/fredgraph.xls?id=AAA';
const NOMBRE_HOJA = 'Monthly';
const COLECCION = 'seriesTasasReferencia';
const DOCUMENTO = 'moodys';

async function actualizarMoodysFred() {
  const respuesta = await fetch(URL_DESCARGA);
  if (!respuesta.ok) {
    throw new Error(`No se pudo descargar el histórico de Moody's Seasoned Aaa en FRED: HTTP ${respuesta.status}`);
  }
  const buffer = Buffer.from(await respuesta.arrayBuffer());
  const libro = XLSX.read(buffer, { type: 'buffer' });
  const hoja = libro.Sheets[NOMBRE_HOJA];
  if (!hoja) {
    throw new Error(`El archivo descargado ya no trae la hoja "${NOMBRE_HOJA}" — revisar a mano.`);
  }
  const filas = XLSX.utils.sheet_to_json(hoja, { header: 1, raw: true });

  const { datos, fechaInicial, fechaFinal } = extraerSerieMoodys(filas);
  const puntosTotal = Object.keys(datos).length;
  if (!puntosTotal) {
    throw new Error('FRED no devolvió ningún punto para Moody\'s Seasoned Aaa (serie AAA) — revisar a mano.');
  }

  const db = getFirestore();
  const resultado = await guardarSerieSoloNuevos(db, COLECCION, DOCUMENTO, {
    nombre: "Moody's Seasoned Aaa Corporate Bond Yield",
    unidad: '%',
    fuente: 'Federal Reserve Bank of St. Louis (FRED, serie AAA)',
    fuenteUrl: URL_FUENTE,
    datosNuevos: datos,
  });

  console.log(
    `moodysFred: ${resultado.nuevos} punto(s) nuevo(s) agregado(s) de ${puntosTotal} leído(s) `
    + `(rango ${resultado.fechaInicial} a ${resultado.fechaFinal}).`,
  );
  return { puntosTotal, ...resultado };
}

module.exports = { actualizarMoodysFred, URL_DESCARGA, URL_FUENTE, COLECCION, DOCUMENTO };
