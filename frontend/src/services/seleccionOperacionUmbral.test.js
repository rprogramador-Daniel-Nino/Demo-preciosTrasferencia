import { test } from 'node:test';
import assert from 'node:assert';
import {
  UVT_UMBRAL_OPERACION,
  UVT_UMBRAL_OPERACION_PARAISO_FISCAL,
  umbralOperacion,
  operacionesQueSuperanUmbral,
  evaluarSeleccionPorUmbral,
} from './seleccionOperacionUmbral.js';

test('el umbral normal es 45.000 UVT del año gravable', () => {
  assert.strictEqual(umbralOperacion(2025, false), 45000 * 49799);
});

test('el umbral de paraísos fiscales es 10.000 UVT del año gravable', () => {
  assert.strictEqual(umbralOperacion(2025, true), 10000 * 49799);
});

test('las constantes de UVT son las del art. 260-5 E.T.', () => {
  assert.strictEqual(UVT_UMBRAL_OPERACION, 45000);
  assert.strictEqual(UVT_UMBRAL_OPERACION_PARAISO_FISCAL, 10000);
});

/* Caso real: Centros de Negocios Ofimio SAS, reportado 2026-12-01. El Excel trae un
   ingreso (Arrendamientos, 24.999.986) y dos egresos (Otros servicios 4.389.217.235,
   Otros egresos 12.430.688) para el mismo vinculado. Solo "Otros servicios" supera el
   umbral de 45.000 UVT de 2025 (COP $2.240.955.000). */
const CANDIDATAS_OFIMIO = [
  { clase: 'ingreso', tipo: 'Arrendamientos (14)', monto: 24999986, vinc: '3S LATAM', vinc_id: '611582039', pais: 'USA', esParaisoFiscal: false },
  { clase: 'egreso', tipo: 'Otros servicios (36)', monto: 4389217235, vinc: '3S LATAM', vinc_id: '611582039', pais: 'USA', esParaisoFiscal: false },
  { clase: 'egreso', tipo: 'Otros egresos (58)', monto: 12430688, vinc: '3S LATAM', vinc_id: '611582039', pais: 'USA', esParaisoFiscal: false },
];

test('operacionesQueSuperanUmbral solo deja el tipo cuyo monto supera el umbral del año', () => {
  const res = operacionesQueSuperanUmbral(CANDIDATAS_OFIMIO, 2025);
  assert.strictEqual(res.length, 1);
  assert.strictEqual(res[0].tipo, 'Otros servicios (36)');
});

test('operacionesQueSuperanUmbral usa el umbral de paraísos fiscales cuando la fila lo trae marcado', () => {
  const candidatas = [
    { clase: 'egreso', tipo: 'Otros servicios (36)', monto: 600000000, esParaisoFiscal: true },
  ];
  // 600.000.000 supera 10.000 UVT (497.990.000) pero no 45.000 UVT (2.240.955.000)
  const res = operacionesQueSuperanUmbral(candidatas, 2025);
  assert.strictEqual(res.length, 1);
});

test('evaluarSeleccionPorUmbral corrige la operación cuando la vigente no es la que supera el umbral', () => {
  const res = evaluarSeleccionPorUmbral({
    candidatas: CANDIDATAS_OFIMIO,
    anio: 2025,
    actual: { clase: 'ingreso', tipo: 'Arrendamientos (14)' },
  });
  assert.strictEqual(res.calificantes.length, 1);
  assert.strictEqual(res.operacion.tipo, 'Otros servicios (36)');
  assert.strictEqual(res.operacion.clase, 'egreso');
  assert.ok(res.aviso, 'debe avisar que corrigió la operación');
  assert.match(res.aviso, /Otros servicios/);
});

test('evaluarSeleccionPorUmbral no avisa cuando la operación vigente ya es la que supera el umbral', () => {
  const res = evaluarSeleccionPorUmbral({
    candidatas: CANDIDATAS_OFIMIO,
    anio: 2025,
    actual: { clase: 'egreso', tipo: 'Otros servicios (36)' },
  });
  assert.strictEqual(res.aviso, null);
  assert.strictEqual(res.operacion.tipo, 'Otros servicios (36)');
});

test('evaluarSeleccionPorUmbral avisa cuando ninguna operación supera el umbral', () => {
  const candidatas = [
    { clase: 'ingreso', tipo: 'Arrendamientos (14)', monto: 24999986, esParaisoFiscal: false },
  ];
  const res = evaluarSeleccionPorUmbral({ candidatas, anio: 2025, actual: null });
  assert.strictEqual(res.calificantes.length, 0);
  assert.strictEqual(res.operacion, null);
  assert.match(res.aviso, /ninguna/i);
});

test('con más de un tipo sobre el umbral, todas quedan en calificantes y el análisis económico toma la de mayor monto', () => {
  /* Cada tipo que supera el umbral debe quedar PLASMADO en la Tabla 1 (decisión del
     2026-12-01): `calificantes` las trae todas para eso. El análisis económico (método,
     comparables, rango) sigue siendo de una sola operación — la de mayor monto, por ser
     la más representativa —, así que `operacion` no puede quedar en `null` como antes. */
  const candidatas = [
    { clase: 'egreso', tipo: 'Otros servicios (36)', monto: 4389217235, esParaisoFiscal: false },
    { clase: 'ingreso', tipo: 'Venta de bienes (02)', monto: 3000000000, esParaisoFiscal: false },
  ];
  const res = evaluarSeleccionPorUmbral({ candidatas, anio: 2025, actual: null });
  assert.strictEqual(res.calificantes.length, 2);
  assert.strictEqual(res.operacion.tipo, 'Otros servicios (36)', 'la de mayor monto es la principal');
  assert.match(res.aviso, /segmentad/i);
  assert.match(res.aviso, /Otros servicios/, 'el aviso dice cuál quedó como principal');
});

test('sin candidatas, evaluarSeleccionPorUmbral no revienta', () => {
  const res = evaluarSeleccionPorUmbral({ candidatas: [], anio: 2025, actual: null });
  assert.strictEqual(res.calificantes.length, 0);
  assert.strictEqual(res.operacion, null);
});
