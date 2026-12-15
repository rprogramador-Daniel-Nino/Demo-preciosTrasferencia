/**
 * Candado por etapas del wizard de un estudio. Las 6 pantallas (`contribuyente` →
 * `Operaciones` → `Estados financieros` → `comparables` → `auditoria` → `informe`) se
 * confirman en orden: cada una se desbloquea solo cuando la anterior queda confirmada, y
 * volver a editar una etapa ya confirmada revierte esa confirmación y las que le siguen.
 */

import { serieDisponible, trioDeDireccion, idPaisRiesgoPais, ETIQUETAS_SERIE } from './prestamoTasasCalculo.js';
import { direccionPrestamoEstudio } from './tablasPrestamos.js';

export const NUMERO_ETAPA = {
  contribuyente: 1,
  Operaciones: 2,
  'Estados financieros': 3,
  comparables: 4,
  auditoria: 5,
  informe: 6,
};

export const TOTAL_ETAPAS = 6;

/* Los mismos 5 campos que ya llevan el asterisco en el label de DatosContribuyente.jsx:
   Tipo de Estudio, Razón Social, NIT, Año Gravable, CIIU. */
export const CAMPOS_OBLIGATORIOS_CONTRIBUYENTE = ['tipo_estudio', 'ent', 'nit', 'anio', 'ciiu'];

const ETIQUETA_CAMPO_CONTRIBUYENTE = {
  tipo_estudio: 'Tipo de Estudio',
  ent: 'Razón Social',
  nit: 'NIT',
  anio: 'Año Gravable',
  ciiu: 'Actividad Económica (CIIU)',
};

export function contribuyenteCompleto(study) {
  const faltantes = CAMPOS_OBLIGATORIOS_CONTRIBUYENTE
    .filter((campo) => {
      const valor = study?.[campo];
      return campo === 'anio' ? !(Number(valor) > 0) : !(typeof valor === 'string' && valor.trim().length > 0);
    })
    .map((campo) => ({ campo, etiqueta: ETIQUETA_CAMPO_CONTRIBUYENTE[campo] }));
  return { ok: !!study && faltantes.length === 0, faltantes };
}

/* La actividad económica específica que detecta (o que edita a mano) el Motor de
   Comparables — es el campo del que depende la ponderación por actividad al puntuar
   candidatas, ver MotorComparables.jsx. */
export const CAMPOS_OBLIGATORIOS_MOTOR_COMPARABLES = ['actividad_especifica'];

/* Un valor de tasa "lleno" es un número real — ni `null`/`undefined` (sin capturar) ni un
   string vacío del input. No exige `confiable`: un valor traído por IA y marcado "sin
   verificar" sí cuenta para avanzar, el candado es sobre llenado, no sobre certeza. */
const valorDeTasaValido = (v) => typeof v === 'number' && Number.isFinite(v);

/* En un estudio de tipo préstamo, la etapa de Motor de Comparables no se puede confirmar
   sin que las 4 tasas (PRIME/SOFR/TMC/Moody's) de CADA fecha de pacto, más el Riesgo País
   del estudio, estén llenas — es el dato que sostiene las Tablas 6/18/19/20 del informe
   (Fase 4). SOFR se excluye del requisito cuando la fecha es anterior a `FECHA_INICIO_SOFR`
   (`prestamoTasasCalculo.js`): esa serie no existía, así que no se le puede pedir al
   analista un dato que no puede conseguir. */
/* Fechas únicas directo de `study.prestamos`, sin pasar por `fechasPactoUnicas`
   (`tablasPrestamoTasas.js`): esa exige `tipo_estudio === 'prestamo'` de puertas adentro
   (vía `tienePrestamos`), y este candado —igual que `operacionesPrestamoCompleto`, su
   precedente— debe depender solo de `study.prestamos`, no del tipo de estudio: es
   `motorComparableCompleto` quien decide SI aplicar este requisito según `tipo_estudio`. */
function fechasPactoDirecto(study) {
  if (!Array.isArray(study?.prestamos)) return [];
  const vistas = new Set();
  const fechas = [];
  study.prestamos.forEach((p) => {
    // Fecha de DESEMBOLSO, cayendo a fechaPacto si el préstamo no trae desembolso — mismo
    // criterio que `fechaReferenciaTasas` en tablasPrestamoTasas.js (pedido explícito del
    // usuario, 2026-12-04): el requisito de completitud debe exigir las tasas por la misma
    // fecha que de verdad se usa para buscarlas/guardarlas, no por la de pacto.
    const fecha = p?.fechaDesembolso || p?.fechaPacto;
    if (fecha && !vistas.has(fecha)) { vistas.add(fecha); fechas.push(fecha); }
  });
  return fechas;
}

/* El trío de series es siempre PRIME+SOFR+TMC, sin importar la dirección del préstamo
   (`direccionPrestamoEstudio`, derivada de `prestamos[0]` contra `ent` — decisión
   explícita del usuario, 2026-12-09, ver `trioDeDireccion` en prestamoTasasCalculo.js).
   El Riesgo País siempre es obligatorio para los dos — solo cambia su fuente (Colombia en
   pasivo, el país del vinculado en activo — ver `idPaisRiesgoPais` en
   prestamoTasasCalculo.js). */
export function prestamoTasasCompleto(study) {
  if (!study) return { ok: false, faltantes: { riesgoPais: false, porFecha: {} } };

  const direccion = direccionPrestamoEstudio(study);
  const trio = trioDeDireccion(direccion);
  const riesgoPais = study.tasasPrestamo?.riesgoPais;
  /* `paisId` (estampado en PrestamoTasas.jsx junto con el valor) es el país para el que ese
     valor es válido. Un estudio duplicado ("Duplicar estudio", App.jsx) hereda el
     `riesgoPais` del original tal cual — si luego se cambia el país del vinculado del
     duplicado, este candado no debe dejarlo "completo" con el valor del país viejo. Sin
     `paisId` (cualquier estudio guardado antes de este cambio) se asume vigente: no se
     puede saber para qué país se trajo, y tratarlo como desactualizado invalidaría en masa
     estudios ya completos que nunca tuvieron este problema. */
  const riesgoPaisDesactualizado = riesgoPais?.paisId != null
    && riesgoPais.paisId !== idPaisRiesgoPais(direccion, study.pais_vinc);
  const riesgoPaisFalta = !valorDeTasaValido(riesgoPais?.valor) || riesgoPaisDesactualizado;

  const porFecha = {};
  fechasPactoDirecto(study).forEach((fecha) => {
    const t = study.tasasPrestamo?.porFecha?.[fecha] || {};
    const seriesRequeridas = [...trio.filter((serie) => serieDisponible(serie, fecha)), 'moodys'];
    const faltantesFecha = seriesRequeridas.filter((serie) => !valorDeTasaValido(t[serie]?.valor));
    if (faltantesFecha.length) porFecha[fecha] = faltantesFecha;
  });

  return { ok: !riesgoPaisFalta && Object.keys(porFecha).length === 0, faltantes: { riesgoPais: riesgoPaisFalta, porFecha } };
}

const ETIQUETA_ACTIVIDAD_ESPECIFICA = 'Actividad económica específica';
const ETIQUETA_SEGMENTACION_INCOMPLETA = 'Lectura de EEFF segmentado y segmento elegido';

export function motorComparableCompleto(study) {
  const actividadFalta = !(typeof study?.actividad_especifica === 'string' && study.actividad_especifica.trim().length > 0);
  const campos = actividadFalta ? [{ campo: 'actividad_especifica', etiqueta: ETIQUETA_ACTIVIDAD_ESPECIFICA }] : [];

  if (!study) return { ok: false, faltantes: { campos, prestamoTasas: null, segmentacion: null } };

  if (study.tipo_estudio === 'prestamo') {
    const tasas = prestamoTasasCompleto(study);
    return { ok: campos.length === 0 && tasas.ok, faltantes: { campos, prestamoTasas: tasas.faltantes, segmentacion: null } };
  }
  if (study.tipo_estudio === 'segmentacion') {
    const segmentacionOk = segmentacionCompleto(study);
    return {
      ok: campos.length === 0 && segmentacionOk,
      faltantes: { campos, prestamoTasas: null, segmentacion: segmentacionOk ? null : true },
    };
  }
  return { ok: campos.length === 0, faltantes: { campos, prestamoTasas: null, segmentacion: null } };
}

/* En un estudio de segmentación, la etapa de Motor de Comparables no se puede confirmar sin
   una lectura segmentada de los EEFF (`t_lecturaSegmentacion`) Y un segmento elegido: una
   lectura sin segmento todavía no decidió qué cifras son las del estudio. */
export function segmentacionCompleto(study) {
  if (!study) return false;
  const segmentoOk = typeof study.segmentoSeleccionado === 'string' && study.segmentoSeleccionado.trim().length > 0;
  return Boolean(study.t_lecturaSegmentacion) && segmentoOk;
}

/* ¿Corrió alguna vez una lectura de EEFF segmentado sobre este estudio? Basta la lectura o el
   segmento elegido: cualquiera de los dos solo los escribe la ingesta segmentada. */
export function teniaLecturaSegmentacion(study) {
  return Boolean(study && (study.t_lecturaSegmentacion || study.segmentoSeleccionado));
}

/* Al salir de segmentación DESPUÉS de haber corrido una lectura segmentada (spec §6), los
   campos del segmento (tasas t_s/t_c/t_gastos/t_op, la lectura y el segmento elegido) dejan
   de tener sentido para el nuevo tipo: se devuelven en `null` para que el llamador los
   fusione sobre el estudio. `null` si no hay nada que limpiar — en particular si nunca hubo
   lectura (`teniaLectura` falso): un clic errado en «Segmentación» sobre un estudio con
   cifras estándar, o un estudio con cifras a mano, no debe perderlas al volver. */
export function limpiezaAlCambiarTipoEstudio(tipoAnterior, tipoNuevo, teniaLectura = false) {
  if (tipoAnterior === 'segmentacion' && tipoNuevo !== 'segmentacion' && teniaLectura) {
    return {
      t_s: null, t_c: null, t_gastos: null, t_op: null,
      t_lecturaSegmentacion: null, segmentoSeleccionado: null,
    };
  }
  return null;
}

/* El parche que aplica al estudio el segmento elegido de un EEFF segmentado: sus cifras (ya
   reparadas por el llamador con `repararCifrasDelEstudio`), el segmento y el resumen de la
   lectura que exige `segmentacionCompleto`.

   Anula además `seg_excluido`: para segmentación el spec dice que ese campo «no se muestra ni
   se usa», y aunque ya no se ve en la UI, los cálculos del rango, la auditoría, el informe y
   el Excel siguen restando `t_s − seg_excluido` / `t_op − seg_excluido`. Las cifras de un
   segmento ya vienen aisladas; restarles una exclusión pensada para la compañía entera la
   descontaría dos veces. `seg_motivo` no se toca: queda como rastro de auditoría. */
export function parcheAlAplicarSegmento(cifras, etiqueta, verificacion) {
  const v = verificacion || {};
  return {
    ...(cifras || {}),
    seg_excluido: null,
    segmentoSeleccionado: etiqueta,
    t_lecturaSegmentacion: {
      advertencias: v.advertencias,
      verificadoContraTexto: v.verificadoContraTexto,
      /* Un escaneo se verifica contra la transcripción de Gemini: más débil que el texto nativo
         (no distingue la columna), por eso se publica aparte y la pantalla lo dice. */
      verificadoContraTranscripcion: Boolean(v.verificadoContraTranscripcion),
      segmentosDisponibles: v.segmentosDisponibles,
    },
  };
}

/* Al empezar a cargar un EEFF segmentado NUEVO, la elección hecha sobre el documento anterior
   deja de valer: se anulan el segmento y la lectura para volver a cerrar la etapa 4 hasta que
   se elija un segmento del documento nuevo (y para que ningún botón del nuevo aparezca como
   ya elegido). Las cifras se conservan: las reemplaza la próxima elección. */
export function parcheAlCargarEeffSegmentado() {
  return { segmentoSeleccionado: null, t_lecturaSegmentacion: null };
}

/* En un estudio de tipo préstamo, la etapa de Ingesta de Operaciones no se puede confirmar
   sin haber cargado la hoja de préstamos del Excel — es el único dato que sostiene la
   tabla "Préstamo con su vinculado" del informe. No aplica a estudios estándar/segmentación,
   donde esta etapa nunca exigió nada (ver el `numero === 2 && ...` en App.jsx). */
const ETIQUETA_HOJA_PRESTAMOS = 'Hoja de préstamos (Excel), con al menos un registro';

export function operacionesPrestamoCompleto(study) {
  const ok = !!study && Array.isArray(study.prestamos) && study.prestamos.length > 0;
  return { ok, faltantes: ok ? [] : [{ campo: 'prestamos', etiqueta: ETIQUETA_HOJA_PRESTAMOS }] };
}

/* Mapa central número de etapa → función de completitud: agregar un requisito a una etapa
   nueva es agregar una entrada aquí, sin tocar el `if/else` que decidía esto antes en
   App.jsx. Las etapas sin entrada (3 "Estados financieros", 5 "Auditoría Norma") nunca
   exigieron nada y `validarEtapa` las deja pasar siempre — a propósito no están en este
   mapa, para no repetir un `() => ({ok:true, faltantes:null})` por cada una. */
export const VALIDADORES_ETAPA = {
  1: contribuyenteCompleto,
  2: (study) => (study?.tipo_estudio === 'prestamo' ? operacionesPrestamoCompleto(study) : { ok: true, faltantes: [] }),
  4: motorComparableCompleto,
};

export function validarEtapa(numero, study) {
  const validador = VALIDADORES_ETAPA[numero];
  return validador ? validador(study) : { ok: true, faltantes: null };
}

function listarFaltantesPrestamoTasas(faltantes) {
  const textos = [];
  if (faltantes.riesgoPais) textos.push('Riesgo País');
  Object.entries(faltantes.porFecha).forEach(([fecha, series]) => {
    series.forEach((serie) => textos.push(`${ETIQUETAS_SERIE[serie]} (pacto ${fecha})`));
  });
  return textos;
}

const TEXTO_FALTANTES_POR_ETAPA = {
  1: (faltantes) => faltantes.map((f) => f.etiqueta),
  2: (faltantes) => faltantes.map((f) => f.etiqueta),
  4: (faltantes) => [
    ...faltantes.campos.map((f) => f.etiqueta),
    ...(faltantes.prestamoTasas ? listarFaltantesPrestamoTasas(faltantes.prestamoTasas) : []),
    ...(faltantes.segmentacion ? [ETIQUETA_SEGMENTACION_INCOMPLETA] : []),
  ],
};

/** Aplana el `faltantes` (de forma propia por etapa) de `validarEtapa` a textos legibles,
 *  para el banner "Falta: ..." junto al botón "Confirmar etapa". */
export function listarFaltantes(numero, faltantes) {
  if (!faltantes) return [];
  const fn = TEXTO_FALTANTES_POR_ETAPA[numero];
  return fn ? fn(faltantes) : [];
}

/* `finalizado` es una etiqueta manual y pegajosa (la pone el botón "Finalizar estudio"):
   una vez puesta, no se revierte aunque después se edite una etapa anterior y eso baje
   `etapaMaxima` — así lo pidió el usuario explícitamente. */
export function estadoDesdeEtapa(etapaMaxima, finalizado) {
  if (finalizado) return 'finalizado';
  return etapaMaxima > 0 ? 'en_progreso' : 'borrador';
}

export function etapaAlcanzable(etapaId, etapaMaxima) {
  const numero = NUMERO_ETAPA[etapaId];
  if (!numero) return true;
  return numero <= etapaMaxima + 1;
}

/* Estudios guardados antes de que existiera este candado no traen `etapaMaxima`: no deben
   amanecer bloqueados en la etapa 1 solo por no tener el campo nuevo, así que se asumen con
   todas las etapas alcanzadas. Los estudios realmente nuevos nacen con `etapaMaxima: 0` de
   forma explícita en `estudioEnBlanco()` (App.jsx) — ese 0 sí es un 0 de verdad y se respeta. */
export function etapaMaximaEfectiva(datos) {
  if (Number.isInteger(datos?.etapaMaxima)) {
    return Math.min(Math.max(datos.etapaMaxima, 0), TOTAL_ETAPAS);
  }
  return TOTAL_ETAPAS;
}
