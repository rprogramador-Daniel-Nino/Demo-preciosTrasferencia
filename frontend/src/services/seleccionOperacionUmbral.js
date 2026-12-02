/* ─────────────────────────────────────────────────────────────────────────────
   seleccionOperacionUmbral.js — qué tipo(s) de operación hay que declarar y analizar
   en el Informe Local, según el umbral del art. 260-5 E.T. y el Decreto 2120 de 2017:
   45.000 UVT del año gravable (10.000 UVT si la contraparte es de un paraíso fiscal).

   `parseExcelOperations` (excelOperationsParser.js) ya agrupa TODAS las filas —de
   ingreso y de egreso— por tipo de operación en `operacionesCandidatas`, sin descartar
   ninguna. Este archivo decide, con esas candidatas y el año del estudio, cuál (o
   cuáles) de esos tipos supera el umbral: eso y no «ingreso gana si existe» es lo que
   hace que una operación entre al Informe Local.

   Caso real que lo motivó (Centros de Negocios Ofimio SAS, reportado 2026-12-01): el
   archivo trae un ingreso pequeño (Arrendamientos, $24.999.986, bajo el umbral) y un
   egreso grande (Otros servicios, $4.389.217.235, sobre el umbral). La prioridad fija
   de `rows`/`monto` se quedaba con el ingreso — el único de los dos que NO debía
   declararse — y el Informe Local salía con el concepto y el monto equivocados.
   ───────────────────────────────────────────────────────────────────────────── */

import { getUvtValue, fmt } from '../utils/calculations.js';

export const UVT_UMBRAL_OPERACION = 45000;
export const UVT_UMBRAL_OPERACION_PARAISO_FISCAL = 10000;

/**
 * El umbral en pesos del año gravable.
 *
 * @param {number|string} anio año gravable del estudio.
 * @param {boolean} esParaisoFiscal si la contraparte es de una jurisdicción no
 *        cooperante o de régimen preferencial (umbral de 10.000 UVT en vez de 45.000).
 * @returns {number} pesos colombianos.
 */
export function umbralOperacion(anio, esParaisoFiscal) {
  const uvt = esParaisoFiscal ? UVT_UMBRAL_OPERACION_PARAISO_FISCAL : UVT_UMBRAL_OPERACION;
  return uvt * getUvtValue(anio);
}

/**
 * Las candidatas (de `operacionesCandidatas`) cuyo monto supera el umbral que les
 * aplica. Cada una se evalúa con SU propio umbral (45.000 o 10.000 UVT según
 * `esParaisoFiscal`), no con uno solo para todas.
 *
 * @param {Array} candidatas
 * @param {number|string} anio
 * @returns {Array}
 */
export function operacionesQueSuperanUmbral(candidatas, anio) {
  return (candidatas || []).filter(
    (c) => c && c.monto > umbralOperacion(anio, !!c.esParaisoFiscal)
  );
}

/**
 * Decide cuál operación debe declarar el estudio, comparando contra la vigente
 * (`actual`, lo que el estudio tiene guardado hoy: `{clase, tipo}`).
 *
 * - Ninguna candidata supera el umbral: no hay nada que el sistema pueda elegir por su
 *   cuenta — se avisa para que el analista revise si el contribuyente debe presentar
 *   Informe Local.
 * - Más de una supera el umbral: son operaciones DISTINTAS, cada una exige su propio
 *   método y comparables (un estudio segmentado). El estudio actual solo guarda una
 *   operación, así que tampoco aquí se elige por su cuenta — se avisa para que el
 *   analista decida (y, si hace falta, abra un estudio por cada tipo).
 * - Exactamente una supera el umbral: esa es la operación. Si no es la que el estudio
 *   ya tenía, se avisa que se corrigió.
 *
 * @param {{candidatas: Array, anio: number|string, actual: {clase:string, tipo:string}|null}} args
 * @returns {{calificantes: Array, operacion: object|null, aviso: string|null}}
 */
export function evaluarSeleccionPorUmbral({ candidatas, anio, actual }) {
  const calificantes = operacionesQueSuperanUmbral(candidatas, anio);

  if (calificantes.length === 0) {
    return {
      calificantes,
      operacion: null,
      aviso:
        '⚠ ninguna operación supera el umbral de 45.000 UVT (10.000 UVT con paraísos ' +
        `fiscales) de COP $ ${fmt(umbralOperacion(anio, false))}: verifique si el ` +
        'contribuyente debe presentar Informe Local para este año.',
    };
  }

  if (calificantes.length > 1) {
    /* Todos los tipos que superan el umbral quedan en `calificantes` — es lo que lee
       `filasOperacionesDeIngreso` (tablasOperaciones.js) para publicarlos TODOS en la
       Tabla 1, uno por fila (decisión del 2026-12-01: ya no basta con uno). El análisis
       económico (método, comparables, rango) sigue siendo de una sola operación, porque
       cada tipo exigiría su propio universo de comparables — se toma la de mayor monto
       por ser la más representativa, hasta que el estudio soporte un análisis por tipo. */
    const lista = calificantes.map((c) => `«${c.tipo}» (${c.clase})`).join(', ');
    const principal = [...calificantes].sort((a, b) => b.monto - a.monto)[0];
    return {
      calificantes,
      operacion: principal,
      aviso:
        `⚠ ${calificantes.length} tipos de operación superan el umbral (estudio ` +
        `segmentado): ${lista}. Los ${calificantes.length} quedarán en la Tabla 1, pero el ` +
        `análisis económico (método, comparables y rango) se hace sobre «${principal.tipo}» ` +
        `(${principal.clase}), por ser la de mayor monto: revise si los demás requieren su ` +
        'propio análisis.',
    };
  }

  const operacion = calificantes[0];
  const coincideConActual =
    actual && actual.clase === operacion.clase && actual.tipo === operacion.tipo;

  return {
    calificantes,
    operacion,
    aviso: coincideConActual
      ? null
      : `⚠ la operación que supera el umbral es «${operacion.tipo}» (${operacion.clase}) ` +
        `por COP $ ${fmt(operacion.monto)}, no la registrada en el estudio: se corrigió ` +
        'automáticamente.',
  };
}
