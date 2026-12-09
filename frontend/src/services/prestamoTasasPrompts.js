/* ─────────────────────────────────────────────────────────────────────────────
   prestamoTasasPrompts.js — Fase 4 de los estudios tipo préstamo: construcción del
   prompt de búsqueda (CIRR/LIBOR) y parseo de la respuesta.

   El Riesgo País (Country Risk Premium de Colombia), PRIME, TMC, SOFR y Moody's Seasoned
   Aaa YA NO se piden aquí: se leen directamente de Firestore — Riesgo País de
   `riesgoPaisDamodaran` (Damodaran/NYU Stern, dos veces al año), PRIME de
   `seriesTasasReferencia/prime` (Banco de la República/SUAMECA, a diario), TMC de
   `seriesTasasReferencia/tmc` (API SDMX oficial del Banco de la República, dataflow
   BANREP.CIE:DF_TPM, a diario), SOFR de `seriesTasasReferencia/sofr` (Federal Reserve Bank
   of New York, a diario) y Moody's de `seriesTasasReferencia/moodys` (FRED, Federal Reserve
   Bank of St. Louis, a diario — serie AAA10Y, spread Aaa/Tesoro 10Y, desde el 2026-12-09)
   — no por búsqueda de IA, ver
   `PrestamoTasas.jsx`. Antes este módulo también los pedía en el mismo prompt, y
   `fusionarTasasPrestamo` los trataba igual que cualquier otra serie; se retiraron de los
   dos para que un "Buscar con IA" posterior (que sigue haciendo falta para CIRR/LIBOR) no
   sobreescriba en silencio el valor que ya vino de la fuente autoritativa.

   On-demand por estudio (lo dispara el botón "Buscar con IA" del componente nuevo), no un
   cron — a diferencia de `functions/analisisMercadoPrompts.js`, que es su precedente más
   cercano pero corre una vez al mes para el año en curso. Si el estudio tiene muchas fechas
   de pacto distintas, el troceo en varias llamadas es responsabilidad de quien llama
   (`construirPromptTasasPrestamo` arma un prompt para la lista que se le dé, sin opinar
   sobre cuántas fechas es razonable pedir de una vez).

   El criterio de "confiable" nunca es un asunto del LLM: por decisión explícita del
   usuario, la búsqueda trae el dato, el código decide qué tan confiable es (según si
   `groundingChunks`/`webSearchQueries` confirman que hubo una búsqueda real) y si la serie
   existía para esa fecha (`serieDisponible`, nunca lo que la IA diga de sí misma).
   ───────────────────────────────────────────────────────────────────────────── */

import { extraerJSON } from './comparablesEngine.js';
import { serieDisponible, TRIOS_POR_DIRECCION } from './prestamoTasasCalculo.js';

/** Series que ya tienen su propia fuente autoritativa en Firestore y por eso ya NO se le
 *  piden a la IA (ver cabecera del archivo) — exportado para que `PrestamoTasas.jsx` pueda
 *  anunciar con precisión cuáles busca de verdad "Buscar con IA". */
export const SERIES_CON_FUENTE_PROPIA = new Set(['prime', 'tmc', 'sofr', 'moodys']);

/** Series a pedir/parsear para un trío dado: el trío mismo más Moody's, menos las que ya
 *  tienen fuente propia (hoy, con Moody's en `SERIES_CON_FUENTE_PROPIA`, el resultado para
 *  el trío pasivo `prime/sofr/tmc` es un array vacío — ver guard de "Buscar con IA" en
 *  `PrestamoTasas.jsx`). */
export const seriesDePrompt = (trio) => [...trio, 'moodys'].filter((serie) => !SERIES_CON_FUENTE_PROPIA.has(serie));

/* Descripción de cada serie reconocida, para armar el prompt según el trío que
 * corresponda (condicionado por dirección — ver TRIOS_POR_DIRECCION). PRIME, TMC, SOFR y
 * Moody's no tienen entrada: ya no se le piden a la IA (ver cabecera del archivo). */
const DESCRIPCION_SERIE = {
  cirr: '- CIRR: Commercial Interest Reference Rate de la OCDE (Arrangement on Officially\n'
    + '  Supported Export Credits, Anexo XVI), para la moneda del préstamo, tasa vigente en la\n'
    + '  fecha.',
  libor: '- LIBOR: London Interbank Offered Rate, USD, a 12 meses, tasa diaria vigente en la\n'
    + '  fecha. Esta serie dejó de publicarse el 30 de junio de 2023 — si la fecha es posterior,\n'
    + '  OMITE la clave "libor" para esa fecha, nunca inventes ni estimes un valor publicado\n'
    + '  después de esa fecha de cesación.',
};

/* Un estudio con muchos préstamos de fechas distintas puede tener más de 8 fechas de pacto
   únicas. Pedirlas todas en un solo prompt arriesga el corte de `GEMINI_CORTE_MS` (50 s,
   `functions/index.js`) y repite el problema de contaminación de citas entre series que ya
   tiene documentado `analisisMercadoPrompts.js` con 8 series en una sola llamada. */
export const TAMANO_LOTE_FECHAS = 8;

export function trocearFechas(fechasPacto) {
  const fechas = fechasPacto || [];
  const lotes = [];
  for (let i = 0; i < fechas.length; i += TAMANO_LOTE_FECHAS) {
    lotes.push(fechas.slice(i, i + TAMANO_LOTE_FECHAS));
  }
  return lotes;
}

export function construirPromptTasasPrestamo(fechasPacto, anioInforme, trio = TRIOS_POR_DIRECCION.pasivo) {
  const listaFechas = (fechasPacto || []).map((f) => `- ${f}`).join('\n');
  const series = seriesDePrompt(trio);
  const descripciones = series.map((s) => DESCRIPCION_SERIE[s]).join('\n');
  const clavesJson = series.map((s) => `"${s}": <número>`).join(', ');
  const fuentesJson = series.map((s) => `"${s}": "<url>"`).join(', ');
  return `Eres un asistente de investigación de precios de transferencia. Para cada una de
las siguientes fechas de desembolso de un préstamo intercompañía, busca el valor real y
publicado de estas ${series.length} tasas/series de referencia:

${descripciones}

Fechas de desembolso a buscar (año del informe: ${anioInforme}):
${listaFechas}

Reglas estrictas:
- NO inventes, redondees ni estimes ningún valor que no encuentres publicado. Si no
  encuentras un dato real para una fecha o serie, omite esa clave por completo.
- Responde ÚNICAMENTE con un objeto JSON, sin texto antes ni después, con esta forma exacta:

{
  "porFecha": {
    "<fecha ISO>": { ${clavesJson},
      "fuentes": { ${fuentesJson} } }
  }
}

Los valores van en porcentaje (ej. 3.25 significa 3,25 %), nunca en fracción.`;
}

const esNumero = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Convierte la respuesta cruda de `consultarGeminiConBusqueda` en la forma que persiste
 * `estudio.tasasPrestamo`: cada valor con `{valor, confiable, fuenteUrl, disponible}`.
 *
 * `confiable` es el mismo criterio OR verificado en `comparablesEngine.js` para este
 * modelo: `groundingChunks.length>0 || webSearchQueries.length>0`. `disponible` lo decide
 * `serieDisponible` a partir de la fecha, nunca lo que la IA haya mandado — si la IA
 * devuelve un `libor` para una fecha posterior al 30 de junio de 2023 (no debería, pero
 * puede equivocarse), se descarta: `valor` sale `null` y `disponible:false` igual.
 */
export function parsearRespuestaTasasPrestamo(texto, groundingChunks, webSearchQueries, trio = TRIOS_POR_DIRECCION.pasivo) {
  const datos = extraerJSON(texto);
  const confiable = Boolean((groundingChunks || []).length) || Boolean((webSearchQueries || []).length);

  const porFecha = {};
  Object.entries(datos.porFecha || {}).forEach(([fecha, valores]) => {
    const fuentes = valores?.fuentes || {};
    const fila = {};
    seriesDePrompt(trio).forEach((serie) => {
      const disponible = serieDisponible(serie, fecha);
      const crudo = valores?.[serie];
      fila[serie] = {
        valor: disponible && esNumero(crudo) ? crudo : null,
        confiable: disponible && esNumero(crudo) ? confiable : false,
        fuenteUrl: (disponible && fuentes[serie]) || null,
        disponible,
      };
    });
    porFecha[fecha] = fila;
  });

  return { porFecha };
}

/**
 * Une los resultados de varios lotes (`trocearFechas`) en uno solo: cada lote pide fechas
 * distintas, así que `porFecha` simplemente se junta.
 */
export function combinarResultadosTasas(resultados) {
  const lista = resultados || [];
  const porFecha = Object.assign({}, ...lista.map((r) => r.porFecha || {}));
  return { porFecha };
}

/**
 * Fusiona un resultado nuevo de `parsearRespuestaTasasPrestamo` sobre el
 * `estudio.tasasPrestamo` actual, sin pisar ningún valor que el analista ya haya editado a
 * mano (`editadoManualmente: true`) — "Buscar con IA" nunca sobreescribe una corrección
 * humana en silencio. Lo que sí trae el resultado nuevo se adopta con
 * `editadoManualmente: false`, para que una futura búsqueda SÍ pueda refrescarlo si todavía
 * nadie lo tocó.
 *
 * `riesgoPais` se conserva tal cual venía en `actual`, sin tocarlo: ya no es parte de lo que
 * busca la IA (ver cabecera del archivo), así que `nuevo` nunca trae uno que fusionar — si
 * se tocara aquí, un "Buscar con IA" posterior borraría en silencio el valor que puso
 * `PrestamoTasas.jsx` al leer Firestore. Por la misma razón, cada serie de
 * `SERIES_CON_FUENTE_PROPIA` (PRIME, TMC, SOFR, Moody's) se conserva tal cual dentro de cada fecha:
 * `seriesDePrompt` ya no las incluye, así que `valores` nunca trae una — pero sin
 * copiarlas explícitamente, `filaFusionada` (construida solo a partir de `claves`) las
 * perdería en vez de conservarlas.
 */
export function fusionarTasasPrestamo(actual, nuevo, trio = TRIOS_POR_DIRECCION.pasivo) {
  const a = actual || {};
  const adoptar = (campoActual, campoNuevo) => (
    campoActual?.editadoManualmente ? campoActual : { ...campoNuevo, editadoManualmente: false }
  );

  const porFecha = { ...a.porFecha };
  Object.entries(nuevo?.porFecha || {}).forEach(([fecha, valores]) => {
    const actualFecha = a.porFecha?.[fecha] || {};
    const filaFusionada = {};
    SERIES_CON_FUENTE_PROPIA.forEach((serie) => { filaFusionada[serie] = actualFecha[serie]; });
    /* Unión del trío esperado con las claves que de verdad trae `valores`: así una fusión no
       pierde una serie que el resultado nuevo sí trajo (p.ej. si se fusiona con el trío por
       defecto pero `nuevo` viene de una búsqueda hecha con otro trío). */
    const claves = new Set([...seriesDePrompt(trio), ...Object.keys(valores || {})]);
    /* Por si el modelo devolviera una clave de `SERIES_CON_FUENTE_PROPIA` de todos modos
       (no se le pidió, pero nada impide que la alucine): se excluye explícitamente, nunca
       implícitamente por omisión en `seriesDePrompt` — el preservado de arriba no debe
       poder perderse aquí. */
    SERIES_CON_FUENTE_PROPIA.forEach((serie) => claves.delete(serie));
    claves.forEach((serie) => {
      filaFusionada[serie] = adoptar(actualFecha[serie], valores[serie]);
    });
    porFecha[fecha] = filaFusionada;
  });

  return {
    riesgoPais: a.riesgoPais || { valor: null, confiable: false, fuenteUrl: null },
    porFecha,
  };
}
