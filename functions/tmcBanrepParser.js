// functions/tmcBanrepParser.js
//
// Lógica PURA (sin fetch ni Firestore) para interpretar la respuesta SDMX (XML) del API
// REST del Banco de la República para la Tasa de Política Monetaria / TMC (dataflow
// BANREP.CIE:DF_TPM, measure IRCBRM01):
// https://totoro.banrep.gov.co/sdmx/rest/data/BANREP.CIE,DF_TPM?format=xml-data-3.0.0
//
// El dataflow trae DOS series en el mismo XML: una diaria (FREQ="D", TIME_PERIOD
// "YYYY-MM-DD") y una mensual (FREQ="M", TIME_PERIOD "YYYY-MM"). Se usa la diaria —
// confirmado contra una copia descargada el 2026-12-03 que llega hasta el día de la
// corrida (12,25 % el 2026-12-03)— para poder buscar el valor exacto de cualquier fecha
// de pacto, igual que ya hace `primeBanrepParser.js` con PRIME.
//
// No se usa un parser XML genérico (no hay ninguno entre las dependencias de `functions/`,
// y añadir uno solo para esto sería más riesgo que esta extracción puntual): cada `<Obs>`
// es un elemento self-closing con atributos simples, sin anidar nada ni necesitar CDATA,
// así que una expresión regular acotada al bloque de la serie diaria es suficiente y no
// depende de interpretar XML en general.

const APERTURA_SERIE_DIARIA = '<Series REF_AREA="COL" FREQ="D"';
const REGEX_OBS = /<Obs TIME_PERIOD="(\d{4}-\d{2}-\d{2})" OBS_VALUE="([^"]+)"/g;

/** Mapa {fechaIso: valor} a partir del XML crudo, tomando solo la serie diaria (FREQ="D"),
 *  más el rango de fechas que cubre. `{}` si no encuentra esa serie o no hay observaciones
 *  numéricas — nunca inventa un valor para una fecha. */
function extraerSerieTmc(xmlTexto) {
  const texto = typeof xmlTexto === 'string' ? xmlTexto : '';
  const inicio = texto.indexOf(APERTURA_SERIE_DIARIA);
  if (inicio < 0) return { datos: {}, fechaInicial: null, fechaFinal: null };

  const finEtiqueta = texto.indexOf('</Series>', inicio);
  const bloque = finEtiqueta >= 0 ? texto.slice(inicio, finEtiqueta) : texto.slice(inicio);

  const datos = {};
  REGEX_OBS.lastIndex = 0;
  let m = REGEX_OBS.exec(bloque);
  while (m) {
    const fecha = m[1];
    const valor = Number(m[2]);
    if (Number.isFinite(valor)) datos[fecha] = valor;
    m = REGEX_OBS.exec(bloque);
  }

  const fechas = Object.keys(datos).sort();
  return {
    datos,
    fechaInicial: fechas[0] || null,
    fechaFinal: fechas[fechas.length - 1] || null,
  };
}

module.exports = { extraerSerieTmc };
