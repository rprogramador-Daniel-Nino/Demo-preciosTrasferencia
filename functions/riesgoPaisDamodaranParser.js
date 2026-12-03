// functions/riesgoPaisDamodaranParser.js
//
// Lógica PURA (sin fetch ni Firestore) para interpretar las filas crudas de la hoja
// "ERPs by country" del archivo que publica Aswath Damodaran (NYU Stern):
// https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/ctryprem.html
//
// El archivo real (ctryprem.xlsx, revisado el 2026-12-03) trae 7 filas de notas/fórmulas
// de la hoja antes de la tabla real, así que el encabezado se localiza por contenido
// ("Country" en la primera columna), nunca por un índice fijo de fila — el archivo de
// Damodaran ha movido esa fila entre versiones.
//
// La hoja trae DOS columnas llamadas "Country Risk Premium": una basada en el rating de
// Moody's (columna 5, 0-indexada) y otra basada en el CDS soberano ("...3", columna 8).
// Este sistema usa la primera: para Colombia (enero 2026) da 2,8454 %, que coincide con el
// valor de ejemplo que ya traía el campo en la UI (`placeholder="Ej: 2.845"`,
// PrestamoTasas.jsx) antes de que existiera esta fuente automática.

const COLUMNA_PAIS = 0;
const COLUMNA_REGION = 1;
const COLUMNA_RATING = 2;
const COLUMNA_CRP = 5;

function localizarFilaEncabezado(filas) {
  return (filas || []).findIndex((fila) => Array.isArray(fila) && fila[COLUMNA_PAIS] === 'Country');
}

function normalizarIdPais(nombre) {
  return String(nombre || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Un registro por país con Country Risk Premium publicado (numérico): los territorios sin
 *  rating de Moody's traen "NA" en esa columna y se omiten — nunca se inventa un valor. */
function extraerPaises(filas) {
  const idxEncabezado = localizarFilaEncabezado(filas);
  if (idxEncabezado < 0) return [];

  const registros = [];
  for (let i = idxEncabezado + 1; i < (filas || []).length; i++) {
    const fila = filas[i];
    if (!Array.isArray(fila)) continue;
    const pais = fila[COLUMNA_PAIS];
    const crp = fila[COLUMNA_CRP];
    if (typeof pais !== 'string' || !pais.trim()) continue;
    if (typeof crp !== 'number' || !Number.isFinite(crp)) continue;
    registros.push({
      id: normalizarIdPais(pais),
      pais,
      region: typeof fila[COLUMNA_REGION] === 'string' ? fila[COLUMNA_REGION] : null,
      rating: typeof fila[COLUMNA_RATING] === 'string' ? fila[COLUMNA_RATING] : null,
      crp,
    });
  }
  return registros;
}

/** La fecha de publicación vive en una celda de notas fija (fila 1, columna 1), no en la
 *  tabla — se exige `cellDates:true` al leer el libro con la librería `xlsx` para que llegue
 *  como `Date`, no como el número de serie de Excel. */
function extraerFechaPublicacion(filas) {
  const fila = (filas || [])[1];
  const valor = Array.isArray(fila) ? fila[1] : null;
  return valor instanceof Date ? valor : null;
}

module.exports = {
  normalizarIdPais, extraerPaises, extraerFechaPublicacion, localizarFilaEncabezado,
};
