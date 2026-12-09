// functions/moodysFredParser.js
//
// Lógica PURA (sin fetch ni Firestore) para interpretar la hoja "Daily" del archivo que
// descarga fred.stlouisfed.org/graph/fredgraph.xls?id=AAA10Y (Moody's Seasoned Aaa
// Corporate Bond Yield Relative to Yield on 10-Year Treasury Constant Maturity — un
// SPREAD, no el rendimiento absoluto; hasta el 2026-12-09 se usaba la serie AAA, mensual y
// absoluta) ya pasado por XLSX.utils.sheet_to_json(hoja, {header:1, raw:true}): un array
// de filas, la primera de encabezado (`observation_date`, `AAA10Y`).
//
// Confirmado en vivo (2026-12-04, re-verificado 2026-12-09 contra AAA10Y): la fila 0
// siempre es el encabezado real (reporte de FRED generado por máquina), así que se
// hardcodean los índices de columna, mismo criterio que sofrNyFedParser.js/
// tmcBanrepParser.js. `observation_date` llega como SERIAL de fecha de Excel (sistema
// 1900), a diferencia de la hoja "Results" de SOFR que trae texto "MM/DD/YYYY" — por eso
// el reformateo a ISO es serial→fecha, no texto→texto. No hace falta la lógica de
// ambigüedad 1900/1904 de riesgoPaisDamodaranParser.js: FRED exporta siempre en sistema
// 1900 sin el bug de Lotus 1-2-3 (confirmado con XLSX.SSF.parse_date_code() y la fórmula
// manual Date.UTC(1899,11,30) + serial*86400000, que coinciden).
// Es una serie DIARIA (igual que PRIME/TMC/SOFR) desde el cambio a AAA10Y — ya no hace
// falta la ventana de búsqueda ampliada que sí necesitaba la serie mensual anterior (ver
// `maxDiasAtras` en PrestamoTasas.jsx).

const COLUMNA_FECHA = 0;
const COLUMNA_TASA = 1;
const MS_POR_DIA = 86400000;
const EPOCA_EXCEL_1900 = Date.UTC(1899, 11, 30);

function serialExcelAIso(serial) {
  const fecha = new Date(EPOCA_EXCEL_1900 + serial * MS_POR_DIA);
  return fecha.toISOString().slice(0, 10);
}

/** Mapa {fechaIso: valor} a partir de las filas de la hoja "Monthly", más el rango de
 *  fechas que cubre. `{}` si no hay filas válidas — nunca inventa un valor para una fecha. */
function extraerSerieMoodys(filas) {
  const datos = {};
  (Array.isArray(filas) ? filas : []).slice(1).forEach((fila) => {
    if (!Array.isArray(fila) || fila.length < 2) return;

    const serial = fila[COLUMNA_FECHA];
    if (typeof serial !== 'number' || !Number.isFinite(serial)) return;

    const valor = fila[COLUMNA_TASA];
    if (typeof valor !== 'number' || !Number.isFinite(valor)) return;

    datos[serialExcelAIso(serial)] = valor;
  });

  const fechas = Object.keys(datos).sort();
  return {
    datos,
    fechaInicial: fechas[0] || null,
    fechaFinal: fechas[fechas.length - 1] || null,
  };
}

module.exports = { extraerSerieMoodys };
