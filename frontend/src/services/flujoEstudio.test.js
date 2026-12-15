import { test } from 'node:test';
import assert from 'node:assert';
import {
  NUMERO_ETAPA, TOTAL_ETAPAS, CAMPOS_OBLIGATORIOS_CONTRIBUYENTE,
  contribuyenteCompleto, CAMPOS_OBLIGATORIOS_MOTOR_COMPARABLES, motorComparableCompleto,
  operacionesPrestamoCompleto, prestamoTasasCompleto,
  VALIDADORES_ETAPA, validarEtapa, listarFaltantes,
  estadoDesdeEtapa, etapaAlcanzable, etapaMaximaEfectiva,
  segmentacionCompleto, limpiezaAlCambiarTipoEstudio, teniaLecturaSegmentacion,
  parcheAlAplicarSegmento, parcheAlCargarEeffSegmentado,
} from './flujoEstudio.js';
import { analizarRango } from './rangoIntercuartil.js';

const PRESTAMO_BASE = { tipo_estudio: 'prestamo', actividad_especifica: 'Comercio de vehículos' };
const PRESTAMOS_DOS_FECHAS = [
  { fechaPacto: '2020-10-27' },
  { fechaPacto: '2022-07-07' },
];
const TASAS_COMPLETAS = {
  riesgoPais: { valor: 2.845 },
  porFecha: {
    '2020-10-27': {
      prime: { valor: 3.25 }, tmc: { valor: 1.75 }, sofr: { valor: 0.09 }, moodys: { valor: 1.56 },
    },
    '2022-07-07': {
      prime: { valor: 4.75 }, tmc: { valor: 7.5 }, sofr: { valor: 1.54 }, moodys: { valor: 1.19 },
    },
  },
};

/* Dirección "activo" (el contribuyente otorga el préstamo): un vinculado del exterior
   recibe. `direccionPrestamoEstudio` la deriva de `prestamos[0].recibe/otorga` contra `ent`. */
const PRESTAMO_ACTIVO_UNA_FECHA = [
  { fechaPacto: '2022-07-07', otorga: 'Autoland S.A.S.', recibe: 'Vinculado Exterior' },
];

test('NUMERO_ETAPA enumera las 6 etapas del sidebar en el mismo orden en que aparecen', () => {
  /* Layout.jsx numera sus botones "1. Contribuyente" ... "6. Generador Word": este mapa es
     la fuente de verdad que evita que el candado y el sidebar se desincronicen si alguien
     reordena uno de los dos por separado. */
  assert.deepStrictEqual(NUMERO_ETAPA, {
    contribuyente: 1, Operaciones: 2, 'Estados financieros': 3,
    comparables: 4, auditoria: 5, informe: 6,
  });
  assert.strictEqual(TOTAL_ETAPAS, 6);
});

test('contribuyenteCompleto exige los 5 campos que llevan asterisco en el formulario', () => {
  const completo = {
    tipo_estudio: 'estandar', ent: 'Acme S.A.S.', nit: '900123456', anio: 2025, ciiu: '6201',
  };
  assert.strictEqual(contribuyenteCompleto(completo).ok, true);
  assert.deepStrictEqual(contribuyenteCompleto(completo).faltantes, []);
  assert.deepStrictEqual(CAMPOS_OBLIGATORIOS_CONTRIBUYENTE, ['tipo_estudio', 'ent', 'nit', 'anio', 'ciiu']);
});

test('contribuyenteCompleto falla si falta cualquiera de los 5 campos obligatorios', () => {
  const base = { tipo_estudio: 'estandar', ent: 'Acme S.A.S.', nit: '900123456', anio: 2025, ciiu: '6201' };
  for (const campo of CAMPOS_OBLIGATORIOS_CONTRIBUYENTE) {
    const conUnoVacio = { ...base, [campo]: campo === 'anio' ? 0 : '' };
    const r = contribuyenteCompleto(conUnoVacio);
    assert.strictEqual(r.ok, false, `debe fallar sin ${campo}`);
    assert.deepStrictEqual(r.faltantes.map((f) => f.campo), [campo], `debe listar solo ${campo}`);
  }
});

test('contribuyenteCompleto lista cada campo vacío por separado, con etiqueta legible', () => {
  const r = contribuyenteCompleto({ tipo_estudio: 'estandar', ent: '', nit: '', anio: 2025, ciiu: '6201' });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.faltantes.map((f) => f.campo), ['ent', 'nit']);
  assert.ok(r.faltantes.every((f) => typeof f.etiqueta === 'string' && f.etiqueta.length > 0));
});

test('contribuyenteCompleto ignora espacios en blanco disfrazando un campo vacío', () => {
  /* Sin trim(), " " pasaría el botón "Confirmar etapa" a verde con la Razón Social vacía. */
  const r = contribuyenteCompleto({ tipo_estudio: 'estandar', ent: '   ', nit: '900123456', anio: 2025, ciiu: '6201' });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.faltantes.map((f) => f.campo), ['ent']);
});

test('contribuyenteCompleto es falso sin estudio', () => {
  assert.strictEqual(contribuyenteCompleto(null).ok, false);
  assert.strictEqual(contribuyenteCompleto(undefined).ok, false);
});

test('motorComparableCompleto exige la actividad económica específica', () => {
  assert.deepStrictEqual(CAMPOS_OBLIGATORIOS_MOTOR_COMPARABLES, ['actividad_especifica']);
  const r = motorComparableCompleto({ actividad_especifica: 'Desarrollo de software' });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.faltantes.campos, []);
  assert.strictEqual(r.faltantes.prestamoTasas, null);
});

test('motorComparableCompleto falla sin actividad económica específica, con espacios o sin estudio', () => {
  assert.strictEqual(motorComparableCompleto({ actividad_especifica: '' }).ok, false);
  assert.strictEqual(motorComparableCompleto({ actividad_especifica: '   ' }).ok, false);
  assert.strictEqual(motorComparableCompleto({}).ok, false);
  assert.strictEqual(motorComparableCompleto(null).ok, false);
});

test('motorComparableCompleto para estándar/segmentación sigue exigiendo solo actividad_especifica', () => {
  /* No se rompe el comportamiento actual: sin tipo_estudio === 'prestamo', nunca se exige
     prestamoTasasCompleto. */
  assert.strictEqual(motorComparableCompleto({ actividad_especifica: 'Desarrollo de software' }).ok, true);
  assert.strictEqual(
    motorComparableCompleto({ tipo_estudio: 'estandar', actividad_especifica: 'Desarrollo de software' }).ok,
    true,
  );
});

test('motorComparableCompleto en préstamo exige también las tasas completas', () => {
  assert.strictEqual(motorComparableCompleto({ ...PRESTAMO_BASE, prestamos: PRESTAMOS_DOS_FECHAS }).ok, false);
  assert.strictEqual(
    motorComparableCompleto({
      ...PRESTAMO_BASE, prestamos: PRESTAMOS_DOS_FECHAS, tasasPrestamo: TASAS_COMPLETAS,
    }).ok,
    true,
  );
});

test('motorComparableCompleto en préstamo sigue exigiendo actividad_especifica', () => {
  const r = motorComparableCompleto({
    tipo_estudio: 'prestamo', prestamos: PRESTAMOS_DOS_FECHAS, tasasPrestamo: TASAS_COMPLETAS,
  });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.faltantes.campos.map((f) => f.campo), ['actividad_especifica']);
});

test('prestamoTasasCompleto: falso sin tasasPrestamo, o con riesgoPais sin llenar', () => {
  assert.strictEqual(prestamoTasasCompleto({ prestamos: PRESTAMOS_DOS_FECHAS }).ok, false);
  assert.strictEqual(
    prestamoTasasCompleto({ prestamos: PRESTAMOS_DOS_FECHAS, tasasPrestamo: { porFecha: TASAS_COMPLETAS.porFecha } }).ok,
    false,
  );
});

test('prestamoTasasCompleto: falso si a alguna fecha le falta cualquiera de las 4 tasas', () => {
  const incompleto = {
    prestamos: PRESTAMOS_DOS_FECHAS,
    tasasPrestamo: {
      riesgoPais: { valor: 2.845 },
      porFecha: {
        '2020-10-27': TASAS_COMPLETAS.porFecha['2020-10-27'],
        '2022-07-07': { prime: { valor: 4.75 }, tmc: { valor: 7.5 }, moodys: { valor: 1.19 } }, // sin sofr
      },
    },
  };
  const r = prestamoTasasCompleto(incompleto);
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.faltantes.porFecha['2022-07-07'], ['sofr']);
});

test('prestamoTasasCompleto: verdadero con todas las fechas llenas', () => {
  const r = prestamoTasasCompleto({ prestamos: PRESTAMOS_DOS_FECHAS, tasasPrestamo: TASAS_COMPLETAS });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.faltantes.riesgoPais, false);
  assert.deepStrictEqual(r.faltantes.porFecha, {});
});

test('prestamoTasasCompleto: con fechaDesembolso, exige las tasas por esa fecha, no por fechaPacto', () => {
  const conDesembolso = {
    prestamos: [{ fechaPacto: '2020-10-27', fechaDesembolso: '2020-11-03' }],
    tasasPrestamo: {
      riesgoPais: { valor: 2.845 },
      porFecha: { '2020-11-03': TASAS_COMPLETAS.porFecha['2020-10-27'] },
    },
  };
  assert.strictEqual(prestamoTasasCompleto(conDesembolso).ok, true, 'completo porque 2020-11-03 (desembolso) sí está lleno');

  const soloPactoLleno = {
    prestamos: [{ fechaPacto: '2020-10-27', fechaDesembolso: '2020-11-03' }],
    tasasPrestamo: {
      riesgoPais: { valor: 2.845 },
      porFecha: { '2020-10-27': TASAS_COMPLETAS.porFecha['2020-10-27'] }, // llenado por la fecha equivocada
    },
  };
  const r = prestamoTasasCompleto(soloPactoLleno);
  assert.strictEqual(r.ok, false, 'incompleto: lo que hay guardado es para fechaPacto, no para fechaDesembolso');
  assert.ok(r.faltantes.porFecha['2020-11-03'], 'exige la fecha de desembolso, no la de pacto');
});

test('prestamoTasasCompleto: no exige sofr si la única fecha de pacto es anterior a abril de 2018', () => {
  const prestamoViejo = {
    prestamos: [{ fechaPacto: '2015-01-15' }],
    tasasPrestamo: {
      riesgoPais: { valor: 2.845 },
      porFecha: { '2015-01-15': { prime: { valor: 3 }, tmc: { valor: 2 }, moodys: { valor: 1 } } },
    },
  };
  assert.strictEqual(prestamoTasasCompleto(prestamoViejo).ok, true);
});

test('prestamoTasasCompleto: falso sin estudio', () => {
  assert.strictEqual(prestamoTasasCompleto(null).ok, false);
});

test('prestamoTasasCompleto: riesgoPais con paisId del país correcto sigue completo', () => {
  const estudio = {
    prestamos: PRESTAMOS_DOS_FECHAS,
    tasasPrestamo: { ...TASAS_COMPLETAS, riesgoPais: { valor: 2.845, paisId: 'colombia' } },
  };
  assert.strictEqual(prestamoTasasCompleto(estudio).ok, true);
});

test('prestamoTasasCompleto: riesgoPais con paisId de OTRO país queda incompleto (desactualizado)', () => {
  /* Caso real: un estudio duplicado ("Duplicar estudio") hereda el riesgoPais del
     original — si el nuevo es pasivo (debería ser Colombia) pero el valor heredado trae
     paisId de otro país, no debe contar como lleno aunque el número esté ahí. */
  const estudio = {
    prestamos: PRESTAMOS_DOS_FECHAS,
    tasasPrestamo: { ...TASAS_COMPLETAS, riesgoPais: { valor: 99, paisId: 'chile' } },
  };
  const r = prestamoTasasCompleto(estudio);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.faltantes.riesgoPais, true);
});

test('prestamoTasasCompleto: riesgoPais SIN paisId (estudio guardado antes de este cambio) sigue completo', () => {
  const estudio = {
    prestamos: PRESTAMOS_DOS_FECHAS,
    tasasPrestamo: TASAS_COMPLETAS, // riesgoPais: { valor: 2.845 }, sin paisId
  };
  assert.strictEqual(prestamoTasasCompleto(estudio).ok, true);
});

test('prestamoTasasCompleto: en activo, riesgoPais con paisId del país del vinculado queda completo', () => {
  const estudio = {
    tipo_estudio: 'prestamo',
    ent: 'Autoland S.A.S.',
    pais_vinc: 'CHILE',
    prestamos: PRESTAMO_ACTIVO_UNA_FECHA,
    tasasPrestamo: {
      riesgoPais: { valor: 1.5, paisId: 'chile' },
      porFecha: {
        '2022-07-07': { prime: { valor: 4.75 }, sofr: { valor: 1.1 }, tmc: { valor: 7.5 }, moodys: { valor: 1.19 } },
      },
    },
  };
  assert.strictEqual(prestamoTasasCompleto(estudio).ok, true);
});

test('prestamoTasasCompleto: en activo, riesgoPais con paisId de un país DISTINTO al vinculado queda incompleto', () => {
  /* Simula duplicar un estudio activo con un vinculado en Perú y luego cambiar el país
     del vinculado a Chile sin volver a traer el Riesgo País. */
  const estudio = {
    tipo_estudio: 'prestamo',
    ent: 'Autoland S.A.S.',
    pais_vinc: 'CHILE',
    prestamos: PRESTAMO_ACTIVO_UNA_FECHA,
    tasasPrestamo: {
      riesgoPais: { valor: 2.1, paisId: 'peru' },
      porFecha: {
        '2022-07-07': { prime: { valor: 4.75 }, sofr: { valor: 1.1 }, tmc: { valor: 7.5 }, moodys: { valor: 1.19 } },
      },
    },
  };
  const r = prestamoTasasCompleto(estudio);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.faltantes.riesgoPais, true);
});

test('prestamoTasasCompleto: préstamo activo pide el mismo trío PRIME/SOFR/TMC que pasivo (ya no CIRR/LIBOR)', () => {
  /* Decisión explícita del usuario (2026-12-09): el trío de tasas de mercado es el mismo
     sin importar la dirección del préstamo — ver `trioDeDireccion` en
     prestamoTasasCalculo.js. Antes de esto, un préstamo activo pedía PRIME+CIRR+LIBOR. */
  const estudio = {
    tipo_estudio: 'prestamo',
    ent: 'Autoland S.A.S.',
    prestamos: PRESTAMO_ACTIVO_UNA_FECHA,
    tasasPrestamo: {
      riesgoPais: { valor: 2.845 },
      porFecha: {
        '2022-07-07': {
          prime: { valor: 4.75 }, sofr: { valor: 1.1 }, tmc: { valor: 7.5 }, moodys: { valor: 1.19 },
        },
      },
    },
  };
  const r = prestamoTasasCompleto(estudio);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.faltantes.riesgoPais, false);
  assert.deepStrictEqual(r.faltantes.porFecha, {});
});

test('prestamoTasasCompleto: préstamo activo también exige Riesgo País (del país del vinculado, no de Colombia)', () => {
  const estudio = {
    tipo_estudio: 'prestamo',
    ent: 'Autoland S.A.S.',
    prestamos: PRESTAMO_ACTIVO_UNA_FECHA,
    tasasPrestamo: {
      porFecha: {
        '2022-07-07': {
          prime: { valor: 4.75 }, sofr: { valor: 1.1 }, tmc: { valor: 7.5 }, moodys: { valor: 1.19 },
        },
      },
    },
  };
  const r = prestamoTasasCompleto(estudio);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.faltantes.riesgoPais, true);
});

test('prestamoTasasCompleto: préstamo activo con solo PRIME/Moody\'s lleno sigue incompleto (pide SOFR/TMC)', () => {
  const estudio = {
    tipo_estudio: 'prestamo',
    ent: 'Autoland S.A.S.',
    prestamos: PRESTAMO_ACTIVO_UNA_FECHA,
    tasasPrestamo: {
      riesgoPais: { valor: 2.845 },
      porFecha: {
        '2022-07-07': {
          prime: { valor: 4.75 }, moodys: { valor: 1.19 },
        },
      },
    },
  };
  const r = prestamoTasasCompleto(estudio);
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.faltantes.porFecha['2022-07-07'].slice().sort(), ['sofr', 'tmc']);
});

test('operacionesPrestamoCompleto exige al menos una fila de préstamo detectada', () => {
  const r = operacionesPrestamoCompleto({ prestamos: [{ otorga: 'Acme' }] });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.faltantes, []);
});

test('operacionesPrestamoCompleto falla sin préstamos, con arreglo vacío, null o sin estudio', () => {
  for (const study of [{ prestamos: [] }, { prestamos: null }, {}, null]) {
    const r = operacionesPrestamoCompleto(study);
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(r.faltantes.map((f) => f.campo), ['prestamos']);
  }
});

test('VALIDADORES_ETAPA solo tiene entradas para las etapas con requisitos (1, 2, 4)', () => {
  assert.deepStrictEqual(Object.keys(VALIDADORES_ETAPA).map(Number).sort(), [1, 2, 4]);
});

test('validarEtapa: etapas sin validador (3 y 5) siempre están ok, cualquiera sea el estudio', () => {
  assert.strictEqual(validarEtapa(3, {}).ok, true);
  assert.strictEqual(validarEtapa(5, null).ok, true);
});

test('validarEtapa: la etapa 2 solo exige la hoja de préstamos en estudios de tipo préstamo', () => {
  assert.strictEqual(validarEtapa(2, { tipo_estudio: 'estandar' }).ok, true);
  assert.strictEqual(validarEtapa(2, { tipo_estudio: 'prestamo', prestamos: [] }).ok, false);
  assert.strictEqual(validarEtapa(2, { tipo_estudio: 'prestamo', prestamos: [{ otorga: 'Acme' }] }).ok, true);
});

test('validarEtapa: la etapa 1 delega en contribuyenteCompleto y la 4 en motorComparableCompleto', () => {
  assert.strictEqual(validarEtapa(1, {}).ok, false);
  assert.strictEqual(validarEtapa(4, {}).ok, false);
  assert.strictEqual(
    validarEtapa(1, { tipo_estudio: 'estandar', ent: 'Acme S.A.S.', nit: '900123456', anio: 2025, ciiu: '6201' }).ok,
    true,
  );
});

test('listarFaltantes: etapa 1 devuelve las etiquetas de los campos vacíos', () => {
  const { faltantes } = contribuyenteCompleto({ tipo_estudio: 'estandar', ent: '', nit: '', anio: 2025, ciiu: '6201' });
  const textos = listarFaltantes(1, faltantes);
  assert.strictEqual(textos.length, 2);
  assert.ok(textos.every((t) => typeof t === 'string' && t.length > 0));
});

test('listarFaltantes: etapa 4 en préstamo junta el texto de actividad y de tasas en un solo arreglo', () => {
  const { faltantes } = motorComparableCompleto({
    tipo_estudio: 'prestamo', prestamos: PRESTAMOS_DOS_FECHAS, tasasPrestamo: { porFecha: TASAS_COMPLETAS.porFecha },
  });
  const textos = listarFaltantes(4, faltantes);
  assert.ok(textos.length > 1, 'debe incluir tanto actividad_especifica como lo que falte de tasas');
});

test('listarFaltantes: sin faltantes (null) devuelve un arreglo vacío', () => {
  assert.deepStrictEqual(listarFaltantes(3, null), []);
});

test('estadoDesdeEtapa: sin ninguna etapa confirmada el estudio es un borrador', () => {
  assert.strictEqual(estadoDesdeEtapa(0, false), 'borrador');
});

test('estadoDesdeEtapa: con al menos una etapa confirmada el estudio está en progreso', () => {
  assert.strictEqual(estadoDesdeEtapa(1, false), 'en_progreso');
  assert.strictEqual(estadoDesdeEtapa(5, false), 'en_progreso');
});

test('estadoDesdeEtapa: `finalizado` es pegajoso, gana aunque etapaMaxima baje después', () => {
  /* El botón Finalizar es solo una etiqueta: si luego se edita una etapa anterior y eso
     revierte `etapaMaxima` a 0, el badge de la bandeja debe seguir diciendo "Finalizado" —
     así lo pidió el usuario, y es justo el caso que este test fija. */
  assert.strictEqual(estadoDesdeEtapa(0, true), 'finalizado');
  assert.strictEqual(estadoDesdeEtapa(6, true), 'finalizado');
});

test('etapaAlcanzable deja pasar la etapa siguiente a la última confirmada, no más', () => {
  assert.strictEqual(etapaAlcanzable('contribuyente', 0), true, 'la etapa 1 siempre se puede ver');
  assert.strictEqual(etapaAlcanzable('Operaciones', 0), false, 'sin confirmar la 1, la 2 está bloqueada');
  assert.strictEqual(etapaAlcanzable('Operaciones', 1), true, 'con la 1 confirmada, la 2 se desbloquea');
  assert.strictEqual(etapaAlcanzable('comparables', 1), false, 'no se puede saltar de la 2 a la 4');
  assert.strictEqual(etapaAlcanzable('comparables', 3), true, 'con la 3 confirmada, la 4 se desbloquea');
});

test('etapaAlcanzable deja pasar cualquier id que no sea una etapa del wizard', () => {
  /* Dashboard, Clientes y Catálogo no participan del candado. */
  assert.strictEqual(etapaAlcanzable('dashboard', 0), true);
  assert.strictEqual(etapaAlcanzable('clientes', 0), true);
});

test('etapaMaximaEfectiva respeta un 0 explícito de un estudio recién creado', () => {
  assert.strictEqual(etapaMaximaEfectiva({ etapaMaxima: 0 }), 0);
});

test('etapaMaximaEfectiva acota el valor guardado al rango 0-6', () => {
  assert.strictEqual(etapaMaximaEfectiva({ etapaMaxima: 9 }), 6);
  assert.strictEqual(etapaMaximaEfectiva({ etapaMaxima: -3 }), 0);
});

test('etapaMaximaEfectiva trata un estudio sin el campo como completamente desbloqueado', () => {
  /* Estudios guardados antes de que existiera este candado no deben amanecer bloqueados en
     la etapa 1 solo por no tener `etapaMaxima` — ver el comentario en flujoEstudio.js. */
  assert.strictEqual(etapaMaximaEfectiva({}), 6);
  assert.strictEqual(etapaMaximaEfectiva(null), 6);
  assert.strictEqual(etapaMaximaEfectiva(undefined), 6);
});

test('segmentacionCompleto exige lectura Y segmento elegido', () => {
  assert.equal(segmentacionCompleto({ tipo_estudio: 'segmentacion' }), false);
  assert.equal(segmentacionCompleto({ tipo_estudio: 'segmentacion', t_lecturaSegmentacion: {} }), false, 'sin segmento elegido no basta');
  assert.equal(segmentacionCompleto({ tipo_estudio: 'segmentacion', t_lecturaSegmentacion: {}, segmentoSeleccionado: 'Tecnologia' }), true);
});

test('motorComparableCompleto exige segmentacionCompleto solo para tipo_estudio segmentacion', () => {
  const base = { actividad_especifica: 'Comercio de tecnología' };
  assert.equal(motorComparableCompleto({ ...base, tipo_estudio: 'segmentacion' }).ok, false);
  assert.equal(motorComparableCompleto({
    ...base, tipo_estudio: 'segmentacion', t_lecturaSegmentacion: {}, segmentoSeleccionado: 'Tecnologia',
  }).ok, true);
  // no rompe el caso existente de préstamo ni el estándar:
  assert.equal(motorComparableCompleto({ ...base, tipo_estudio: 'estandar' }).ok, true);
});

test('motorComparableCompleto en segmentación incompleta deja faltantes.segmentacion en true, sin tocar prestamoTasas', () => {
  const r = motorComparableCompleto({ actividad_especifica: 'Comercio de tecnología', tipo_estudio: 'segmentacion' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.faltantes.segmentacion, true);
  assert.strictEqual(r.faltantes.prestamoTasas, null);
});

test('listarFaltantes: etapa 4 en segmentación incompleta avisa que falta la lectura/segmento', () => {
  const { faltantes } = motorComparableCompleto({ actividad_especifica: 'Comercio de tecnología', tipo_estudio: 'segmentacion' });
  const textos = listarFaltantes(4, faltantes);
  assert.ok(textos.some((t) => /segmento/i.test(t)), 'debe avisar que falta el segmento/lectura');
});

test('segmentacionCompleto no acepta un segmento elegido que es solo espacios', () => {
  assert.equal(segmentacionCompleto({ tipo_estudio: 'segmentacion', t_lecturaSegmentacion: {}, segmentoSeleccionado: '   ' }), false);
});

test('limpiezaAlCambiarTipoEstudio limpia los campos del segmento al salir de segmentación con una lectura corrida', () => {
  const patch = limpiezaAlCambiarTipoEstudio('segmentacion', 'estandar', true);
  assert.deepEqual(patch, {
    t_s: null, t_c: null, t_gastos: null, t_op: null,
    t_lecturaSegmentacion: null, segmentoSeleccionado: null,
  });
});

test('limpiezaAlCambiarTipoEstudio no hace nada si no se sale de segmentación', () => {
  assert.equal(limpiezaAlCambiarTipoEstudio('estandar', 'prestamo', true), null);
  assert.equal(limpiezaAlCambiarTipoEstudio('estandar', 'prestamo', false), null);
  assert.equal(limpiezaAlCambiarTipoEstudio('segmentacion', 'segmentacion', true), null);
});

/* Revisión final (I4): el spec solo autoriza borrar las cifras al salir de Segmentación
   «después de haber corrido una lectura de segmentación». Un clic errado en Segmentación
   sobre un estudio con cifras estándar —o un estudio de la era anterior con cifras a mano—
   no debe perderlas al volver. */
test('limpiezaAlCambiarTipoEstudio: segmentacion → estandar sin haber corrido nunca una lectura no borra las cifras', () => {
  assert.equal(limpiezaAlCambiarTipoEstudio('segmentacion', 'estandar', false), null);
  assert.equal(limpiezaAlCambiarTipoEstudio('segmentacion', 'prestamo', false), null);
  assert.equal(limpiezaAlCambiarTipoEstudio('segmentacion', 'estandar'), null, 'sin el flag, no se asume lectura');
});

test('teniaLecturaSegmentacion: basta la lectura o el segmento elegido', () => {
  assert.equal(teniaLecturaSegmentacion({}), false);
  assert.equal(teniaLecturaSegmentacion(null), false);
  assert.equal(teniaLecturaSegmentacion({ t_s: 1000, t_op: 100 }), false, 'cifras a mano no son una lectura');
  assert.equal(teniaLecturaSegmentacion({ t_lecturaSegmentacion: { advertencias: [] } }), true);
  assert.equal(teniaLecturaSegmentacion({ segmentoSeleccionado: 'Tecnologia' }), true);
});

/* Revisión final (C1): para segmentación, `seg_excluido` «no se muestra ni se usa». El campo
   ya no se ve en la UI, pero ~9 cálculos (rango, auditoría, informe, Excel…) siguen restando
   `t_s − seg_excluido` y `t_op − seg_excluido`. Aplicar un segmento lo deja en null en el mismo
   parche, así ninguno de ellos descuenta dos veces una exclusión pensada para la compañía
   entera. `seg_motivo` se conserva como rastro de auditoría. */
const VERIFICACION_TECNOLOGIA = {
  campos: { t_s: 1000, t_c: 600, t_gastos: 300, t_op: 100 },
  advertencias: [{ tipo: 'descuadre-segmentos', campo: 't_s', mensaje: 'x' }],
  verificadoContraTexto: true,
  segmentosDisponibles: ['Tecnologia', 'Otros'],
};

test('parcheAlAplicarSegmento aplica las cifras, el segmento, la lectura y anula seg_excluido', () => {
  const parche = parcheAlAplicarSegmento(VERIFICACION_TECNOLOGIA.campos, 'Tecnologia', VERIFICACION_TECNOLOGIA);
  assert.deepEqual(parche, {
    t_s: 1000, t_c: 600, t_gastos: 300, t_op: 100,
    seg_excluido: null,
    segmentoSeleccionado: 'Tecnologia',
    t_lecturaSegmentacion: {
      advertencias: VERIFICACION_TECNOLOGIA.advertencias,
      verificadoContraTexto: true,
      verificadoContraTranscripcion: false,
      segmentosDisponibles: ['Tecnologia', 'Otros'],
    },
  });
  assert.equal('seg_motivo' in parche, false, 'seg_motivo no se toca: queda como rastro');
});

test('un estudio de segmentación con seg_excluido viejo mide el margen del segmento tras aplicarlo, sin descontar dos veces', () => {
  const estudio = {
    tipo_estudio: 'segmentacion', pli: 'MO',
    t_s: 9000, t_c: 5000, t_op: 900,
    seg_excluido: 500, seg_motivo: 'Ingreso no operacional de la compañía',
  };
  // Antes de aplicar el segmento, el seg_excluido viejo sí entra al cálculo (comportamiento existente).
  const antes = analizarRango(estudio).tPLI;
  const despues = { ...estudio, ...parcheAlAplicarSegmento(VERIFICACION_TECNOLOGIA.campos, 'Tecnologia', VERIFICACION_TECNOLOGIA) };
  const { tPLI } = analizarRango(despues);
  assert.ok(Math.abs(tPLI - 100 / 1000) < 1e-9, `margen del segmento 10 %, no ${tPLI}`);
  assert.notEqual(antes, tPLI);
  assert.equal(despues.seg_motivo, 'Ingreso no operacional de la compañía');
  assert.equal(segmentacionCompleto(despues), true);
});

/* Revisión final (I5): subir un documento nuevo deja sin efecto la elección hecha sobre el
   anterior —vuelve a cerrar la etapa 4 y ningún botón del documento nuevo aparece como ya
   elegido—, pero NO borra las cifras: se reemplazan cuando se elija un segmento del nuevo. */
test('parcheAlCargarEeffSegmentado anula la elección y la lectura anteriores sin tocar las cifras', () => {
  const parche = parcheAlCargarEeffSegmentado();
  assert.deepEqual(parche, { segmentoSeleccionado: null, t_lecturaSegmentacion: null });

  const estudioPrevio = {
    tipo_estudio: 'segmentacion', actividad_especifica: 'Comercio de tecnología',
    t_s: 1000, t_c: 600, t_gastos: 300, t_op: 100,
    segmentoSeleccionado: 'Tecnologia', t_lecturaSegmentacion: { advertencias: [] },
  };
  assert.equal(motorComparableCompleto(estudioPrevio).ok, true);
  const tras = { ...estudioPrevio, ...parche };
  assert.equal(motorComparableCompleto(tras).ok, false, 'la etapa 4 vuelve a cerrarse');
  assert.deepEqual([tras.t_s, tras.t_c, tras.t_gastos, tras.t_op], [1000, 600, 300, 100]);
});

test('parcheAlAplicarSegmento publica si la lectura se verificó contra la transcripción de un escaneo', () => {
  const parche = parcheAlAplicarSegmento({ t_s: 1 }, 'OPERACIÓN VINCULADOS ECONOMICOS', {
    advertencias: [], verificadoContraTexto: false, verificadoContraTranscripcion: true,
    segmentosDisponibles: ['A', 'B'],
  });
  assert.strictEqual(parche.t_lecturaSegmentacion.verificadoContraTexto, false);
  assert.strictEqual(parche.t_lecturaSegmentacion.verificadoContraTranscripcion, true);
});

test('parcheAlAplicarSegmento: sin transcripción queda en false y no en undefined', () => {
  const parche = parcheAlAplicarSegmento({}, 'A', { advertencias: [], verificadoContraTexto: false, segmentosDisponibles: [] });
  assert.strictEqual(parche.t_lecturaSegmentacion.verificadoContraTranscripcion, false);
});
