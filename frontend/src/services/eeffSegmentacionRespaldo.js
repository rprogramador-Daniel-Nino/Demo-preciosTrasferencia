/* ─────────────────────────────────────────────────────────────────────────────
   eeffSegmentacionRespaldo.js — la lectura del EEFF segmentado con respaldo de Gemini.

   POR QUÉ EXISTE. Con cuatro columnas de cifras de magnitud parecida, una celda mal leída cambia
   el margen que decide si el contribuyente cumple, y la verificación por columna solo existe
   cuando el PDF trae capa de texto. El caso real que lo motivó —ON OFF SOLUCIONES EN LINEA 2025,
   «Modelo Segmentacion Operaciones»— es una FOTO de un estado firmado: sin capa de texto no se
   verificaba absolutamente nada, y si Gemini se equivocaba en una cifra el analista no tenía cómo
   enterarse. Dos respaldos, los dos con Gemini y los dos solo cuando hacen falta:

     1. SEGUNDA LECTURA. Si la primera no ve columnas, ve una sola, no cuadra contra el total que
        el propio documento imprime (con tolerancia de redondeo, no del 1 % de la advertencia),
        trae cifras que una transcripción independiente del documento no confirma, o lanza, se
        vuelve a leer con un prompt que dice por qué la anterior no sirvió. Medido con el caso
        real: una cifra mal leída por 224 mil pesos sobre 23.240 millones cuadra al 1 % y solo la
        delata la transcripción. Se conserva la mejor de las dos —nunca la peor—: una segunda lectura
        que no mejora el cuadre no reemplaza a la primera. Una primera lectura buena no gasta
        ninguna llamada extra.

     2. TRANSCRIPCIÓN POR OCR de las páginas escaneadas (`respaldarLecturaConOcr`, el mismo
        respaldo de la ingesta estándar). Da texto contra el que comprobar que cada cifra del
        segmento elegido está impresa en el documento. Es una verificación más débil que la
        nativa —no distingue la columna— y por eso se publica aparte
        (`verificadoContraTranscripcion`); el cuadre contra el total sigue siendo la
        comprobación fuerte de columnas.

   Ningún respaldo puede dejar al analista peor que sin él: un fallo del OCR se ignora, y un
   fallo de la segunda lectura se conserva la primera. Solo si las DOS lecturas lanzan, el error
   sube y la pantalla lo muestra.

   I/O inyectado (`leer`, `respaldarOcr`), igual que `eeffOcrRespaldo.js`: sin red en las
   pruebas.
   ───────────────────────────────────────────────────────────────────────────── */

import { parseEeffSegmentadoWithGeminiOCR } from './eeffSegmentacionParser.js';
import { descuadresDeLectura, ETIQUETA_RUBRO } from './eeffSegmentacionVerificacion.js';
import { respaldarLecturaConOcr } from './eeffOcrRespaldo.js';
import { cifrasDelTexto, cifraApareceEnTexto } from './eeffTextoPdf.js';

/* La tolerancia con la que el cuadre DISPARA la segunda lectura: una millonésima, que es
   redondeo y nada más. La advertencia que ve el analista usa el 1 % de
   `eeffSegmentacionVerificacion.js`, pensado para un prorrateo manual del cliente; para decidir
   si vale la pena RELEER, un descuadre de 224 mil pesos sobre 23.240 millones ya es sospechoso, y
   releer cuesta una llamada. */
const TOLERANCIA_DISPARO = 1e-6;

/* Menos cifras distintas que esto no es un estado financiero con el que comparar: un título
   suelto, o una transcripción que no trajo números. Comprobar contra eso produciría puras falsas
   alarmas. */
const MINIMO_CIFRAS_PARA_COMPROBAR = 8;

const CAMPOS_COMPROBABLES = Object.keys(ETIQUETA_RUBRO);

/**
 * Las cifras de CUALQUIER segmento, o del total, que el texto del documento (nativo o
 * transcrito) no trae. Vacío si no hay texto con el que comparar.
 *
 * A diferencia de la verificación por columna, que solo mira el segmento elegido y solo con capa
 * de texto, esto mira todas las columnas y sirve también con la transcripción de un escaneo:
 * una cifra mal leída de un segmento que no se va a elegir también delata una lectura mala.
 */
export function cifrasSinRespaldo(lectura) {
  const texto = lectura && lectura.textoPdf;
  if (!texto || !String(texto).trim()) return [];
  const impresas = cifrasDelTexto(texto);
  if (impresas.size < MINIMO_CIFRAS_PARA_COMPROBAR) return [];

  const columnas = [
    ...(Array.isArray(lectura.segmentos) ? lectura.segmentos : [])
      .map((s) => ({ etiqueta: (s && s.etiqueta) || '(sin encabezado)', fuente: s })),
    { etiqueta: 'Total de la compañía', fuente: lectura.totalCompania },
  ];
  const faltan = [];
  columnas.forEach(({ etiqueta, fuente }) => {
    CAMPOS_COMPROBABLES.forEach((campo) => {
      const valor = fuente ? fuente[campo] : null;
      if (valor === null || valor === undefined) return;
      if (!cifraApareceEnTexto(valor, impresas)) faltan.push({ etiqueta, campo, valor });
    });
  });
  return faltan;
}

/**
 * ¿Esta lectura justifica gastar una segunda llamada a Gemini? Devuelve el motivo y el texto con
 * el que se le explica al modelo qué falló, o `null` si la lectura está bien.
 *
 * Un solo segmento cuenta como «pocos»: un estado segmentado tiene al menos dos columnas por
 * contraparte o línea de negocio, y con una el documento o no es segmentado o se leyó a medias.
 */
export function motivoDeSegundaPasada(lectura) {
  const segmentos = Array.isArray(lectura && lectura.segmentos) ? lectura.segmentos : [];

  if (segmentos.length === 0) {
    return {
      motivo: 'sin-segmentos',
      refuerzo: 'no se identificó ninguna columna de segmento. Si el estado de resultados viene '
        + 'partido en columnas (por contraparte, línea de negocio o geografía), transcribe cada una '
        + 'con su encabezado exacto.',
    };
  }
  if (segmentos.length === 1) {
    return {
      motivo: 'pocos-segmentos',
      refuerzo: 'solo se identificó UNA columna de segmento. Revisa si el estado trae más columnas '
        + '—cada una con su encabezado— además de la del total de la compañía.',
    };
  }

  const descuadres = descuadresDeLectura(lectura, TOLERANCIA_DISPARO);
  if (descuadres.length) {
    const rubros = descuadres.map((d) => `«${ETIQUETA_RUBRO[d.campo]}»`).join(', ');
    return {
      motivo: 'descuadre',
      refuerzo: `la suma de las columnas de segmento no reproduce el total de la compañía en ${rubros}. `
        + 'Alguna cifra de esos rubros está mal leída: relee esas filas en cada columna.',
      descuadres,
    };
  }

  const sinRespaldo = cifrasSinRespaldo(lectura);
  if (sinRespaldo.length) {
    const lista = sinRespaldo.slice(0, 6)
      .map((f) => `«${ETIQUETA_RUBRO[f.campo]}» de «${f.etiqueta}» (${f.valor})`).join('; ');
    return {
      motivo: 'cifras-no-impresas',
      refuerzo: 'estas cifras no aparecen impresas en una transcripción independiente del '
        + `documento: ${lista}${sinRespaldo.length > 6 ? '; y otras' : ''}. Relee esas celdas.`,
      sinRespaldo,
    };
  }
  return null;
}

/* Qué tan buena es una lectura, comparable de forma lexicográfica: primero que sea
   segmentada de verdad (al menos dos columnas), luego que cuadre (menos descuadres mejor), luego
   que el texto confirme más cifras y, a igualdad, que traiga más columnas. */
function calidad(lectura) {
  const n = Array.isArray(lectura && lectura.segmentos) ? lectura.segmentos.length : 0;
  return [
    n >= 2 ? 1 : 0,
    -descuadresDeLectura(lectura, TOLERANCIA_DISPARO).length,
    -cifrasSinRespaldo(lectura).length,
    n,
  ];
}

/* ¿`nueva` es ESTRICTAMENTE mejor que `vieja`? El empate la deja como está. */
function esMejor(nueva, vieja) {
  const a = calidad(nueva);
  const b = calidad(vieja);
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

const mensajeDe = (err) => String((err && err.message) || err);

/**
 * Lee el EEFF segmentado con respaldo de Gemini.
 *
 * @param {File} file
 * @param {string|number} anioEstudio
 * @param {object} [opciones]
 * @param {Function} [opciones.leer]        la lectura (default: `parseEeffSegmentadoWithGeminiOCR`).
 * @param {Function} [opciones.respaldarOcr] el respaldo OCR (default: `respaldarLecturaConOcr`).
 * @param {Function} [opciones.alAvanzar]   progreso del OCR por lotes, para la pantalla.
 * @returns {Promise<{
 *   lectura: object,
 *   respaldoOcr: object|null,
 *   segundaPasada: {motivo:string, mejoro:boolean, error?:string}|null,
 * }>} `lectura.textoNativoPdf` es la capa de texto del PDF ANTES de mezclar la transcripción, y
 *   `lectura.respaldoOcr` solo existe si hubo transcripción: así la verificación distingue un
 *   texto nativo (con geometría) de uno transcrito (sin ella).
 */
export async function leerSegmentadoConRespaldo(file, anioEstudio, {
  leer = parseEeffSegmentadoWithGeminiOCR,
  respaldarOcr = respaldarLecturaConOcr,
  alAvanzar,
} = {}) {
  /* La transcripción por OCR describe el DOCUMENTO, no una lectura: se pide una sola vez y la
     comparten las dos lecturas. Por eso va sobre la primera, ANTES de decidir si hace falta una
     segunda —es ella la que permite saber si alguna cifra no está impresa—, y la segunda hereda
     su texto. Un fallo del OCR se ignora: se sigue sin transcripción. */
  let ocr = null; // { textoPdf, textoNativoPdf, respaldoOcr }
  const conTexto = async (lectura) => {
    const textoNativoPdf = lectura.textoPdf || '';
    if (ocr) return { ...lectura, ...ocr };
    try {
      const r = await respaldarOcr({ file, lectura: { ...lectura, textoNativoPdf }, alAvanzar });
      if (r && r.respaldoOcr) {
        ocr = { textoPdf: r.lectura.textoPdf, textoNativoPdf, respaldoOcr: r.respaldoOcr };
        return { ...r.lectura, ...ocr };
      }
    } catch (err) {
      console.error('No se pudo respaldar con OCR la lectura segmentada:', err);
    }
    return { ...lectura, textoNativoPdf };
  };

  let primera = null;
  let errorPrimera = null;
  try {
    primera = await conTexto(await leer(file, anioEstudio, {}));
  } catch (err) {
    errorPrimera = err;
  }

  let elegida = primera;
  let segundaPasada = null;

  const necesidad = errorPrimera
    ? { motivo: 'error-primera-lectura', refuerzo: '' }
    : motivoDeSegundaPasada(primera);

  if (necesidad) {
    try {
      const segunda = await conTexto(await leer(file, anioEstudio, { refuerzo: necesidad.refuerzo }));
      const mejoro = !primera || esMejor(segunda, primera);
      if (mejoro) elegida = segunda;
      segundaPasada = { motivo: necesidad.motivo, mejoro };
    } catch (err) {
      /* Sin primera lectura no hay nada que conservar: sube el error ORIGINAL, que es el que
         explica por qué no hay cifras. Con ella, la segunda que falla solo se anota. */
      if (!primera) throw errorPrimera;
      segundaPasada = { motivo: necesidad.motivo, mejoro: false, error: mensajeDe(err) };
    }
  }
  if (!elegida) throw errorPrimera;

  return { lectura: elegida, respaldoOcr: ocr ? ocr.respaldoOcr : null, segundaPasada };
}
