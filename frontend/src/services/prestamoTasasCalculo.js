/* ─────────────────────────────────────────────────────────────────────────────
   prestamoTasasCalculo.js — Fase 4 de los estudios tipo préstamo: núcleo matemático
   del método PC (Precio Comparable) sobre tasas de interés.

   Código puro, sin IA: la búsqueda de las tasas crudas (PRIME/SOFR/TMC/Moody's/Riesgo
   País) vive en `prestamoTasasPrompts.js` y nunca entra aquí — por decisión explícita del
   usuario, la aritmética nunca se delega al LLM.

   Todas las tasas de este archivo son PORCENTAJES (p.ej. 3.25 significa 3,25 %), igual
   que el campo `study.prime` ya existente (`IngestaCifras.jsx`) — la conversión a
   fracción para la fórmula de composición es interna a `tasaAjustada`.
   ───────────────────────────────────────────────────────────────────────────── */

import { cuartilInterpolado } from './ajusteRangoCapitalTrabajo.js';

/* SOFR empezó a publicarse el 2 de abril de 2018 (New York Fed) — un préstamo pactado
   antes de esa fecha no tiene con qué comparar esa serie, y no debe tratarse como un
   dato faltante por error de captura. */
export const FECHA_INICIO_SOFR = '2018-04-02';

/* El panel oficial de USD LIBOR dejó de publicarse el 30 de junio de 2023 (sustituido por
   SOFR) — a diferencia de SOFR, que es un piso (no existe antes de su fecha de inicio),
   LIBOR es un techo: no existe un valor real después de esa fecha, y no debe inventarse ni
   sustituirse en silencio por otra serie. */
export const FECHA_FIN_LIBOR_USD = '2023-06-30';

export const ETIQUETAS_SERIE = {
  prime: 'PRIME', sofr: 'SOFR', tmc: 'TMC', cirr: 'CIRR', libor: 'LIBOR', moodys: "Moody's",
};

export function serieDisponible(serie, fechaIso) {
  if (serie === 'sofr') return !fechaIso || fechaIso >= FECHA_INICIO_SOFR;
  if (serie === 'libor') return !fechaIso || fechaIso <= FECHA_FIN_LIBOR_USD;
  return true;
}

const esNumero = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Tasa Ajustada = (1+Ref) * (1+Moody's) * (1+RiesgoPaís) - 1, compuesta (no sumada).
 * Entra y sale en porcentaje. `null` si falta cualquiera de las tres tasas.
 */
export function tasaAjustada(refPct, moodysPct, riesgoPaisPct) {
  if (!esNumero(refPct) || !esNumero(moodysPct) || !esNumero(riesgoPaisPct)) return null;
  const ref = refPct / 100;
  const moodys = moodysPct / 100;
  const riesgo = riesgoPaisPct / 100;
  return ((1 + ref) * (1 + moodys) * (1 + riesgo) - 1) * 100;
}

/* Históricamente el trío dependía de si el contribuyente colombiano era deudor (préstamo
   pasivo, PRIME+SOFR+TMC) o acreedor (préstamo activo, PRIME+CIRR+LIBOR) — confirmado
   contra los libros de Excel reales de los contadores del despacho ("Análisis de tasas
   ALCIAUTOS 2025.xlsx", "...SUNGROUW_2025.xlsx"). Por decisión explícita del usuario
   (2026-12-09), `trioDeDireccion` ya NO distingue: usa siempre el trío pasivo, sin
   importar la dirección. `TRIOS_POR_DIRECCION.activo` se conserva (lo siguen usando
   `prestamoTasasPrompts.js` y sus pruebas, parametrizadas explícitamente) pero ya no lo
   entrega `trioDeDireccion`. */
export const TRIOS_POR_DIRECCION = {
  pasivo: ['prime', 'sofr', 'tmc'],
  activo: ['prime', 'cirr', 'libor'],
};

/* Id de Firestore (riesgoPaisDamodaran/{id}) para cada país de PAIS_DIAN
   (frontend/src/utils/calculations.js) — el id es el slug del nombre TAL COMO LO ESCRIBE
   DAMODARAN EN INGLÉS (normalizarIdPais en functions/riesgoPaisDamodaranParser.js), no el
   nombre común en inglés (ej. "Corea del Sur" es 'korea', no 'south-korea'). Verificado
   el 2026-12-09 descargando y parseando el ctryprem.xlsx real (157 países). Rusia/
   Federación Rusa queda fuera a propósito: el archivo actual no trae esa fila (Damodaran
   dejó de publicarle Country Risk Premium) — un país ausente aquí cae al aviso ámbar
   "escríbalo a mano" en PrestamoTasas.jsx, nunca se inventa un id. */
export const MAPEO_PAIS_DIAN_A_ID_DAMODARAN = {
  COLOMBIA: 'colombia',
  'EMIRATOS ARABES': 'united-arab-emirates',
  'EMIRATOS ARABES UNIDOS': 'united-arab-emirates',
  MEXICO: 'mexico',
  PERU: 'peru',
  ECUADOR: 'ecuador',
  ARGENTINA: 'argentina',
  BRASIL: 'brazil',
  BOLIVIA: 'bolivia',
  CHILE: 'chile',
  ALEMANIA: 'germany',
  ESPANA: 'spain',
  CHINA: 'china',
  INDIA: 'india',
  JAPON: 'japan',
  'COREA DEL SUR': 'korea',
  'PAISES BAJOS': 'netherlands',
  SERBIA: 'serbia',
  'ESTADOS UNIDOS': 'united-states',
  TAIWAN: 'taiwan',
  AUSTRALIA: 'australia',
  SUDAFRICA: 'south-africa',
  EGIPTO: 'egypt',
  SINGAPUR: 'singapore',
};

/* Sin tilde, mayúsculas, sin espacios de sobra — mismo criterio que `paisCodigo` en
   utils/calculations.js para el mismo tipo de dato. `study.pais_vinc` es un campo de
   texto libre (no restringido a las claves de PAIS_DIAN): reportado 2026-12-09, un
   estudio con "peru" en minúsculas no encontraba la clave 'PERU' del mapa de arriba, y el
   Riesgo País quedaba sin poder traerse aunque el país sí estuviera capturado. */
const sinAcentos = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

export function idDamodaranDePais(paisDian) {
  return MAPEO_PAIS_DIAN_A_ID_DAMODARAN[sinAcentos(paisDian)] || null;
}

/* El API SDMX de BANREP.CIE:DF_TPM (totoro.banrep.gov.co) fue, por error, el `fuenteUrl`
   que `functions/tmcBanrep.js` guardaba para TMC hasta el 2026-12-07: un enlace que un
   humano no puede abrir para verificar el dato (descarga XML crudo), no la página SUAMECA
   que sí se puede citar. Ya se corrigió en el origen (`functions/tmcBanrep.js`) y en el
   documento maestro de Firestore (`seriesTasasReferencia/tmc`), pero un estudio que ya
   había TRAÍDO el valor de TMC en esa ventana se quedó con el enlace viejo: `fuenteUrl` se
   congela la primera vez que se trae (ver `useAutocompletarSerieDiaria` en
   `PrestamoTasas.jsx`) y no se vuelve a leer solo. Este helper corrige, al cargar el
   estudio, cualquier TMC que todavía apunte ahí, sin tocar el valor ni ninguna otra serie
   — pedido explícito del usuario (2026-12-07): que el sistema actualice el enlace, no que
   el analista tenga que abrir cada fecha y pulsar "Traer de la base de datos" a mano. */
const URL_TOTORO_TMC_DESACTUALIZADA_SUBSTR = 'totoro.banrep.gov.co';
export const URL_FUENTE_TMC_VIGENTE = 'https://suameca.banrep.gov.co/estadisticas-economicas/informacionSerie/59/tasas_interes_politica_monetaria';

/**
 * @param {object} tasas  `study.tasasPrestamo` (o el valor por defecto `{riesgoPais:{}, porFecha:{}}`).
 * @returns {{tasas: object, huboCambios: boolean}}  Si no hay nada que corregir devuelve el
 *   MISMO objeto `tasas` (misma referencia) para que un efecto en React no dispare un
 *   guardado — y por tanto un re-render— en cada fecha donde ya estaba bien.
 */
export function corregirFuenteUrlTmcDesactualizada(tasas) {
  const porFecha = tasas && tasas.porFecha;
  if (!porFecha || typeof porFecha !== 'object') return { tasas, huboCambios: false };

  let huboCambios = false;
  const porFechaCorregido = {};
  Object.entries(porFecha).forEach(([fecha, porSerie]) => {
    const tmc = porSerie && porSerie.tmc;
    if (tmc && typeof tmc.fuenteUrl === 'string' && tmc.fuenteUrl.includes(URL_TOTORO_TMC_DESACTUALIZADA_SUBSTR)) {
      huboCambios = true;
      porFechaCorregido[fecha] = { ...porSerie, tmc: { ...tmc, fuenteUrl: URL_FUENTE_TMC_VIGENTE } };
    } else {
      porFechaCorregido[fecha] = porSerie;
    }
  });

  if (!huboCambios) return { tasas, huboCambios: false };
  return { tasas: { ...tasas, porFecha: porFechaCorregido }, huboCambios: true };
}

/** Siempre el trío pasivo (PRIME+SOFR+TMC), sin importar la dirección — decisión explícita
 *  del usuario (2026-12-09): un préstamo activo ya no usa PRIME+CIRR+LIBOR. El parámetro
 *  se conserva para no romper a quien llama con una dirección (`PrestamoTasas.jsx`,
 *  `flujoEstudio.js`, `tablasPrestamoTasas.js`), aunque ya no lo use. */
export function trioDeDireccion(_direccion) {
  return TRIOS_POR_DIRECCION.pasivo;
}

/** El Riesgo País SIEMPRE aplica, pero la fuente cambia con la dirección: en pasivo
 *  (Colombia es el país deudor) es siempre Colombia; en activo es el país del vinculado
 *  al que se le presta (`study.pais_vinc`, capturado del Excel de operaciones) — `null`
 *  si ese país todavía no se ha capturado o no tiene un id de Damodaran conocido
 *  (`idDamodaranDePais`), nunca se asume Colombia por defecto en ese caso. */
export function idPaisRiesgoPais(direccion, paisVinc) {
  if (direccion === 'activo') return idDamodaranDePais(paisVinc);
  return 'colombia';
}

/**
 * Arma los totales ajustados de cada serie del trío (por defecto PRIME/SOFR/TMC, para no
 * romper el comportamiento de un préstamo pasivo) para una fecha de pacto, a partir de las
 * tasas crudas de esa fecha (`{prime:{valor}, sofr:{valor}, tmc:{valor}, cirr:{valor},
 * libor:{valor}, moodys:{valor}}`, la forma que persiste `estudio.tasasPrestamo.porFecha[fecha]`)
 * y el Riesgo País del estudio (un solo número, igual para todas las fechas — `0` cuando no
 * aplica, nunca `null`: `tasaAjustada` trataría `null` como "falta el dato" y anularía todo
 * el cálculo). Si una serie del trío no vino (SOFR ausente antes de abril de 2018, o
 * cualquier otra sin capturar aún), su total sale `null` — no se inventa un cero.
 */
export function totalesPorFecha(tasasFecha, riesgoPaisPct, series = TRIOS_POR_DIRECCION.pasivo) {
  const t = tasasFecha || {};
  const moodys = t.moodys?.valor;
  const calc = (serie) => tasaAjustada(t[serie]?.valor, moodys, riesgoPaisPct);
  return Object.fromEntries(series.map((serie) => [serie, calc(serie)]));
}

/**
 * Rango intercuartil (P25/mediana/P75, por interpolación lineal — `cuartilInterpolado`,
 * la misma función ya usada por el motor de comparables) sobre los totales no nulos de
 * `totalesPorFecha`. `null` si ninguno es válido.
 */
export function rangoIntercuartil(totales) {
  const valores = Object.values(totales || {}).filter(esNumero).sort((a, b) => a - b);
  if (!valores.length) return null;
  return {
    minimo: cuartilInterpolado(valores, 0.25),
    mediana: cuartilInterpolado(valores, 0.5),
    superior: cuartilInterpolado(valores, 0.75),
    n: valores.length,
  };
}

/* El primer número que trae el texto, sin importar lo que lo rodee: `tasaEA` llega del
   Excel como "4,540% E.A." (coma decimal, símbolo de porcentaje y el sufijo "E.A."), nunca
   como un número limpio. Vive aquí (y no en `tablasPrestamoTasas.js`, su dueño original)
   porque ahora también la usa `tasaEfectivaDeFila`, de este mismo archivo. */
export function numeroDesdeTexto(texto) {
  const m = /-?\d+(?:[.,]\d+)?/.exec(String(texto || '').replace(',', '.'));
  return m ? Number(m[0].replace(',', '.')) : null;
}

const INDICES_RECONOCIDOS = ['libor', 'sofr'];

/** Extrae `{indice, spreadPct}` de un texto libre tipo "LIBOR + 1 punto" / "Libor USD tres
 *  meses + 1,5%" / "SOFR+2". `indice` es 'libor'|'sofr'|null; `spreadPct` es 0 si no se
 *  menciona spread. Nunca reconoce 'prime'/'tmc'/'cirr' como índice variable del préstamo
 *  mismo: en los casos reales vistos son solo tasas de referencia de mercado para el rango,
 *  nunca la base de la tasa pactada en el contrato. */
export function parsearIndiceSpread(texto) {
  const norm = String(texto || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  const indice = INDICES_RECONOCIDOS.find((i) => norm.includes(i)) || null;
  if (!indice) return { indice: null, spreadPct: 0 };
  const m = /\+\s*([\d.,]+)\s*(?:%|puntos?|pts?)?/.exec(norm);
  const spreadPct = m ? Number(m[1].replace(',', '.')) : 0;
  return { indice, spreadPct };
}

/**
 * La tasa efectiva anual de un préstamo: si `tasaEA` trae un número legible, se usa tal
 * cual. Si no, y `periodicidad`/`tasaPactada` describen un índice reconocido ("LIBOR"/"SOFR",
 * con o sin "+ N punto(s)"/"+ N%"), se resuelve buscando el valor del índice en
 * `tasasPrestamo.porFecha[fechaPacto]` (la misma forma que ya busca/guarda
 * `prestamoTasasPrompts.js`) y sumando el spread. `null` si no hay ninguna de las dos
 * fuentes, o el índice mencionado no es uno de los ya soportados — nunca se inventa una
 * serie nueva.
 */
export function tasaEfectivaDeFila(fila, tasasPrestamo) {
  const f = fila || {};
  const directa = numeroDesdeTexto(f.tasaEA);
  if (directa !== null) return directa;

  const { indice, spreadPct } = parsearIndiceSpread(f.periodicidad || f.tasaPactada);
  if (!indice) return null;
  // Igual que tablasPrestamoTasas.js: se busca por fecha de DESEMBOLSO, cayendo a fechaPacto
  // si el préstamo no trae desembolso — pedido explícito del usuario (2026-12-04).
  const valorIndice = tasasPrestamo?.porFecha?.[f.fechaDesembolso || f.fechaPacto]?.[indice]?.valor;
  return esNumero(valorIndice) ? valorIndice + spreadPct : null;
}
