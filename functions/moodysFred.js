// functions/moodysFred.js
//
// Descarga la serie histórica de Moody's Seasoned Aaa Corporate Bond Yield Relative to
// Yield on 10-Year Treasury Constant Maturity que publica FRED (Federal Reserve Bank of
// St. Louis, serie AAA10Y) y la guarda en Firestore (`seriesTasasReferencia/moodys`, mismo
// criterio que `tmcBanrep.js`/`primeBanrep.js`/`sofrNyFed.js`).
//
// Hasta el 2026-12-09 se usaba la serie AAA (el rendimiento ABSOLUTO del Aaa de Moody's,
// mensual) — pedido explícito del usuario (verificado con un analista del despacho) para
// cambiar al SPREAD diario (Aaa menos el Tesoro a 10 años, serie AAA10Y): no es un
// reemplazo "mismo dato más seguido", es un dato distinto (una diferencia de tasas, no un
// rendimiento absoluto) que el analista indicó como la referencia correcta para el ajuste
// de la fórmula. `fredgraph.xls?id=AAA10Y` trae dos hojas ("README" y "Daily"), con
// columnas `observation_date` (serial de Excel) y `AAA10Y` (spread en %) — misma forma que
// la hoja "Monthly" de la serie anterior, así que `moodysFredParser.js` no cambia de
// lógica, solo de qué hoja/columna describe en sus comentarios.
//
// Reemplaza la búsqueda por IA que antes usaba `PrestamoTasas.jsx` para Moody's
// (`prestamoTasasPrompts.js` seguía pidiéndoselo a Gemini): el dato ahora viene del reporte
// oficial de FRED. Corre a diario igual que PRIME/TMC/SOFR — ahora con más razón, al ser
// una serie genuinamente diaria. Se escribe en Firestore solo lo que todavía no está
// mapeado (ver seriesTasasReferenciaMerge.js) — pedido explícito del usuario (2026-12-04).
const XLSX = require('xlsx');
const { getFirestore } = require('firebase-admin/firestore');
const { asegurarAppFirebasePorDefecto } = require('./firebaseAdmin');
const { extraerSerieMoodys } = require('./moodysFredParser');
const { guardarSerieSoloNuevos } = require('./seriesTasasReferenciaMerge');

asegurarAppFirebasePorDefecto();

const URL_FUENTE = 'https://fred.stlouisfed.org/series/AAA10Y';
const URL_DESCARGA = 'https://fred.stlouisfed.org/graph/fredgraph.xls?id=AAA10Y';
const NOMBRE_HOJA = 'Daily';
const COLECCION = 'seriesTasasReferencia';
const DOCUMENTO = 'moodys';

async function actualizarMoodysFred() {
  const respuesta = await fetch(URL_DESCARGA);
  if (!respuesta.ok) {
    throw new Error(`No se pudo descargar el histórico de Moody's Seasoned Aaa (spread 10Y) en FRED: HTTP ${respuesta.status}`);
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
    throw new Error('FRED no devolvió ningún punto para Moody\'s Seasoned Aaa (serie AAA10Y) — revisar a mano.');
  }

  const db = getFirestore();
  const resultado = await guardarSerieSoloNuevos(db, COLECCION, DOCUMENTO, {
    nombre: "Moody's Seasoned Aaa Corporate Bond Yield Relative to Yield on 10-Year Treasury Constant Maturity",
    unidad: '%',
    fuente: 'Federal Reserve Bank of St. Louis (FRED, serie AAA10Y)',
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
