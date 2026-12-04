// functions/sofrNyFedParser.js
//
// Lógica PURA (sin fetch ni Firestore) para interpretar la hoja "Results" del archivo que
// descarga markets.newyorkfed.org (productCode=50, eventCodes=520 — la serie SOFR) ya
// pasado por XLSX.utils.sheet_to_json(hoja, {header:1, raw:true}): un array de filas, la
// primera de encabezado.
//
// Confirmado en vivo (2026-12-04): la fila 0 siempre es el encabezado real (es un reporte
// de API generado por máquina, no una planilla editorial como la de Damodaran), así que se
// hardcodean los índices de columna en vez de buscarlas por contenido — mismo criterio que
// tmcBanrepParser.js/primeBanrepParser.js, las dos fuentes más parecidas en estabilidad.
// "Effective Date" (columna 0) llega como texto "MM/DD/YYYY", no como serial de Excel (a
// diferencia de la hoja de Damodaran), así que el reformateo a ISO es texto→texto. "Rate
// Type" (columna 1) siempre fue "SOFR" en la fuente real, pero se valida por si el Fed
// agrega otro tipo de tasa al mismo reporte. La última fila del archivo real es una fila
// en blanco (`[""]`) que se descarta como cualquier fila corta o malformada.

const COLUMNA_FECHA = 0;
const COLUMNA_TIPO = 1;
const COLUMNA_TASA = 2;
const REGEX_FECHA_US = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/** Mapa {fechaIso: valor} a partir de las filas de la hoja "Results", más el rango de
 *  fechas que cubre. `{}` si no hay filas válidas — nunca inventa un valor para una fecha. */
function extraerSerieSofr(filas) {
  const datos = {};
  (Array.isArray(filas) ? filas : []).slice(1).forEach((fila) => {
    if (!Array.isArray(fila) || fila.length < 3) return;
    if (fila[COLUMNA_TIPO] !== 'SOFR') return;

    const m = REGEX_FECHA_US.exec(fila[COLUMNA_FECHA]);
    if (!m) return;
    const [, mes, dia, anio] = m;
    const fechaIso = `${anio}-${mes}-${dia}`;

    const valor = fila[COLUMNA_TASA];
    if (typeof valor !== 'number' || !Number.isFinite(valor)) return;

    datos[fechaIso] = valor;
  });

  const fechas = Object.keys(datos).sort();
  return {
    datos,
    fechaInicial: fechas[0] || null,
    fechaFinal: fechas[fechas.length - 1] || null,
  };
}

module.exports = { extraerSerieSofr };
