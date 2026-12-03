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

const MS_POR_DIA = 24 * 60 * 60 * 1000;
// Los sistemas de fecha 1900 y 1904 de Excel difieren en exactamente 1462 días (4 años,
// con el ajuste del falso 29/feb/1900 ya incluido en ese número).
const DIFERENCIA_EPOCAS_DIAS = 1462;

/** Serial de Excel -> Date, sistema 1900 (ancla en 1899-12-30, el truco estándar de toda
 *  librería de xlsx para que el falso 29/feb/1900 cuadre sin casos especiales). */
function serialAFecha1900(serial) {
  return new Date(Date.UTC(1899, 11, 30) + serial * MS_POR_DIA);
}

/** El archivo de Damodaran declara `date1904:true` en las propiedades del libro, pero ese
 *  indicador resultó NO ser confiable para esta celda en particular: para el serial real
 *  (44561), la fecha que da el sistema 1904 (2021-12-31) contradice el propio texto que
 *  Excel cachea para la celda ('1-Jan-26', confirmado contra una copia descargada e
 *  inspeccionada con openpyxl, que si acierta). En vez de confiar en el indicador del
 *  libro, se calculan las dos interpretaciones posibles (difieren en 1462 días exactos) y
 *  se adopta la más cercana a `ahora` — Damodaran actualiza este archivo más o menos una
 *  vez al año, así que la fecha correcta siempre debería caer cerca de la fecha real de
 *  la corrida, y la equivocada queda a ~4 años de distancia. */
function serialDeFechaAFecha(serial, ahora) {
  if (typeof serial !== 'number' || !Number.isFinite(serial)) return null;
  const candidata1900 = serialAFecha1900(serial);
  const candidata1904 = new Date(candidata1900.getTime() + DIFERENCIA_EPOCAS_DIAS * MS_POR_DIA);
  const refMs = (ahora instanceof Date ? ahora : new Date()).getTime();
  const diferencia = (fecha) => Math.abs(fecha.getTime() - refMs);
  return diferencia(candidata1900) <= diferencia(candidata1904) ? candidata1900 : candidata1904;
}

/** La fecha de publicación vive en una celda de notas fija (fila 1, columna 1), como
 *  número de serie de Excel crudo — el libro se debe leer SIN `cellDates:true` (ver
 *  `riesgoPaisDamodaran.js`) para que llegue así, y no como un `Date` ya convertido con el
 *  indicador `date1904` del libro, que para esta celda da la fecha equivocada. */
function extraerFechaPublicacion(filas, ahora) {
  const fila = (filas || [])[1];
  const serial = Array.isArray(fila) ? fila[1] : null;
  return serialDeFechaAFecha(serial, ahora);
}

module.exports = {
  normalizarIdPais,
  extraerPaises,
  extraerFechaPublicacion,
  serialDeFechaAFecha,
  localizarFilaEncabezado,
};
