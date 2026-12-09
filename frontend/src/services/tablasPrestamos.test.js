import { test } from 'node:test';
import assert from 'node:assert';
import {
  NOMBRES_TABLA_PRESTAMO, tienePrestamos, filasPrestamoConVinculado, filasVinculadoEconomicoPrestamo,
  direccionPrestamo, direccionPrestamoEstudio, gruposDePrestamos,
} from './tablasPrestamos.js';

const PRESTAMOS_AUTOLAND = [
  { otorga: 'Inversiones San Jeronimo SpA', recibe: 'Autoland SAS', fechaPacto: '2020-10-27', valorDesembolsoMoneda: 3000000, moneda: 'USD', valorCOPDesembolso: 10431000000, tasaEA: '4,540% Efectivo Anual' },
  { otorga: 'Inversiones San Jeronimo SpA', recibe: 'Autoland SAS', fechaPacto: '2022-07-07', valorDesembolsoMoneda: 2000000, moneda: 'USD', valorCOPDesembolso: 8822000000, tasaEA: '6,000% Efectivo Anual' },
  { otorga: 'Inversiones San Jeronimo SpA', recibe: 'Autoland SAS', fechaPacto: '2022-10-24', valorDesembolsoMoneda: 1300000, moneda: 'USD', valorCOPDesembolso: 6194500000, tasaEA: '6,000% Efectivo Anual' },
  { otorga: 'Inversiones San Jeronimo SpA', recibe: 'Autoland SAS', fechaPacto: '2023-03-09', valorDesembolsoMoneda: 4300000, moneda: 'USD', valorCOPDesembolso: 20657200000, tasaEA: '6,000% Efectivo Anual' },
];

test('NOMBRES_TABLA_PRESTAMO incluye el rótulo real de la tabla', () => {
  assert.ok(NOMBRES_TABLA_PRESTAMO.includes('Préstamo con su vinculado'));
});

test('tienePrestamos exige tipo_estudio prestamo y al menos una fila', () => {
  assert.strictEqual(tienePrestamos({ tipo_estudio: 'prestamo', prestamos: PRESTAMOS_AUTOLAND }), true);
});

test('tienePrestamos falla sin tipo prestamo, sin filas, o sin estudio', () => {
  assert.strictEqual(tienePrestamos({ tipo_estudio: 'estandar', prestamos: PRESTAMOS_AUTOLAND }), false);
  assert.strictEqual(tienePrestamos({ tipo_estudio: 'prestamo', prestamos: [] }), false);
  assert.strictEqual(tienePrestamos({ tipo_estudio: 'prestamo', prestamos: null }), false);
  assert.strictEqual(tienePrestamos(null), false);
});

test('filasPrestamoConVinculado devuelve null si tienePrestamos es falso', () => {
  assert.strictEqual(filasPrestamoConVinculado({ tipo_estudio: 'estandar', prestamos: PRESTAMOS_AUTOLAND }), null);
});

test('filasPrestamoConVinculado arma la tabla real de Autoland: el contribuyente RECIBE el préstamo', () => {
  const estudio = { tipo_estudio: 'prestamo', ent: 'Autoland SAS', prestamos: PRESTAMOS_AUTOLAND };
  const grupos = filasPrestamoConVinculado(estudio);
  assert.strictEqual(grupos.length, 1, 'un solo vinculado -> un solo grupo');
  const t = grupos[0];

  assert.strictEqual(t.nombre, 'Préstamo con su vinculado');
  assert.strictEqual(t.vinculado, 'Inversiones San Jeronimo SpA', 'el vinculado es quien otorga, no el contribuyente que recibe');
  assert.deepStrictEqual(t.encabezados, [
    'Fecha original en la que se pactó',
    'Valor del desembolso en USD',
    'Moneda pactada',
    'Valor en COP en la fecha de desembolso',
    'E. A',
  ]);
  assert.strictEqual(t.filas.length, 4);
  assert.deepStrictEqual(t.filas[0], ['27/10/2020', '3.000.000', 'USD', '10.431.000.000', '4,540% Efectivo Anual']);
  assert.deepStrictEqual(t.filas[3], ['09/03/2023', '4.300.000', 'USD', '20.657.200.000', '6,000% Efectivo Anual']);
  assert.strictEqual(t.fuente, 'Información suministrada por Autoland SAS.');
});

test('filasPrestamoConVinculado identifica al vinculado cuando el contribuyente OTORGA el préstamo', () => {
  const estudio = {
    tipo_estudio: 'prestamo', ent: 'Inversiones San Jeronimo SpA',
    prestamos: [PRESTAMOS_AUTOLAND[0]],
  };
  const grupos = filasPrestamoConVinculado(estudio);
  assert.strictEqual(grupos[0].vinculado, 'Autoland SAS');
});

/* Caso real: Sungrow 2024 tuvo dos vinculados de préstamo distintos (Singapur y Chile) —
   Fase 7 produce una tabla por cada uno, en vez de forzar todo bajo el primero. */
test('filasPrestamoConVinculado con varios vinculados produce una tabla por cada uno (Sungrow 2024)', () => {
  const estudio = {
    tipo_estudio: 'prestamo', ent: 'Sungrow Renewables Colombia S.A.S',
    prestamos: [
      {
        otorga: 'Sungrow Renewable Energy Investment Pte Ltd', recibe: 'Sungrow Renewables Colombia S.A.S',
        fechaPacto: '2021-10-29', valorDesembolsoMoneda: 2111995542, moneda: 'USD',
        valorCOPDesembolso: 2111995542, tasaEA: '8,0% E.A.',
      },
      {
        otorga: 'Sungrow Power Chile SpA', recibe: 'Sungrow Renewables Colombia S.A.S',
        fechaPacto: '2024-01-15', valorDesembolsoMoneda: 70963333, moneda: 'USD',
        valorCOPDesembolso: 70963333, tasaEA: '8,0% E.A.',
      },
    ],
  };
  const grupos = filasPrestamoConVinculado(estudio);
  assert.strictEqual(grupos.length, 2);
  assert.strictEqual(grupos[0].vinculado, 'Sungrow Renewable Energy Investment Pte Ltd');
  assert.strictEqual(grupos[0].filas.length, 1);
  assert.strictEqual(grupos[1].vinculado, 'Sungrow Power Chile SpA');
  assert.strictEqual(grupos[1].filas.length, 1);
});

test('filasPrestamoConVinculado muestra "—" para fecha o montos ausentes, salvo el Valor en COP real', () => {
  /* El Valor en COP sí tiene que ser real (ver el bloque de arriba): con él presente, los
     demás campos ausentes siguen mostrando "—" como siempre. */
  const estudio = {
    tipo_estudio: 'prestamo', ent: 'Autoland SAS',
    prestamos: [{ otorga: 'Vinc SAS', recibe: 'Autoland SAS', fechaPacto: null, valorDesembolsoMoneda: null, moneda: '', valorCOPDesembolso: 500000, tasaEA: '' }],
  };
  const grupos = filasPrestamoConVinculado(estudio);
  assert.deepStrictEqual(grupos[0].filas[0], ['—', '—', '—', '500.000', '—']);
});

test('gruposDePrestamos agrupa en orden de primera aparición, uno por contraparte distinta', () => {
  const estudio = {
    tipo_estudio: 'prestamo', ent: 'Autoland SAS',
    prestamos: [
      PRESTAMOS_AUTOLAND[0],
      { ...PRESTAMOS_AUTOLAND[1], otorga: 'Otro Vinculado Ltda' },
      PRESTAMOS_AUTOLAND[2],
    ],
  };
  const grupos = gruposDePrestamos(estudio);
  assert.strictEqual(grupos.length, 2);
  assert.strictEqual(grupos[0].vinculado, 'Inversiones San Jeronimo SpA');
  assert.strictEqual(grupos[0].prestamos.length, 2);
  assert.strictEqual(grupos[1].vinculado, 'Otro Vinculado Ltda');
  assert.strictEqual(grupos[1].prestamos.length, 1);
});

test('gruposDePrestamos: vacío sin préstamos', () => {
  assert.deepStrictEqual(gruposDePrestamos({ tipo_estudio: 'estandar' }), []);
});

/* ══════ Tabla 11. Vinculado económica — mismo criterio otorga/recibe que la Tabla 1,
   nunca `estudio.vinc` ══════

   Reportado el 2026-10-09: un estudio de préstamo real mostraba "BRUNO FRITSCH SA" como
   vinculado en la Tabla 11, el nombre de OTRO cliente — porque nada en el sistema rellenaba
   esa tabla para préstamo y se quedaba con lo que trajera la plantilla reutilizada de otro
   informe. El vinculado correcto (el prestamista, "Inversiones San Jeronimo SpA" en este
   caso) ya se identifica bien en la Tabla 1 comparando otorga/recibe contra `estudio.ent`:
   esta tabla usa la MISMA identificación, no un campo aparte que puede quedar desactualizado. */

test('filasVinculadoEconomicoPrestamo identifica al vinculado igual que la Tabla 1 (quien NO es el contribuyente)', () => {
  const estudio = {
    tipo_estudio: 'prestamo', ent: 'Autoland SAS', pais_vinc: 'Chile', vinc_id: '76.421.180-4',
    prestamos: [PRESTAMOS_AUTOLAND[0]],
  };
  const t = filasVinculadoEconomicoPrestamo(estudio);
  assert.strictEqual(t.nombre, 'Vinculado económica');
  assert.deepStrictEqual(t.encabezados, ['Nombre Vinculada', 'País', 'Identificación Fiscal']);
  assert.deepStrictEqual(t.filas, [['Inversiones San Jeronimo SpA', 'Chile', '76.421.180-4']]);
});

test('filasVinculadoEconomicoPrestamo identifica al vinculado cuando el contribuyente OTORGA el préstamo', () => {
  const estudio = {
    tipo_estudio: 'prestamo', ent: 'Inversiones San Jeronimo SpA',
    prestamos: [PRESTAMOS_AUTOLAND[0]],
  };
  const t = filasVinculadoEconomicoPrestamo(estudio);
  assert.strictEqual(t.filas[0][0], 'Autoland SAS');
});

test('filasVinculadoEconomicoPrestamo sin país ni identificación muestra "—"', () => {
  const estudio = { tipo_estudio: 'prestamo', ent: 'Autoland SAS', prestamos: [PRESTAMOS_AUTOLAND[0]] };
  const t = filasVinculadoEconomicoPrestamo(estudio);
  assert.deepStrictEqual(t.filas[0], ['Inversiones San Jeronimo SpA', '—', '—']);
});

test('filasVinculadoEconomicoPrestamo: null sin estudio.prestamos', () => {
  assert.strictEqual(filasVinculadoEconomicoPrestamo({ tipo_estudio: 'prestamo' }), null);
});

/* ── Tabla 1. Préstamo con su vinculado: sin Valor en COP, no se indexa ──
   Pedido el 2026-10-10: un abono a capital o un movimiento sin desembolso real llega del
   Excel con `valorCOPDesembolso` en 0 o ausente (visto en un informe real: dos filas con
   monto negativo y "0" de COP). Esa fila no es un préstamo nuevo que declarar en la Tabla
   1, así que no debe aparecer ahí —ni como fila con guiones—, aunque sí siga existiendo en
   `estudio.prestamos` para lo que otras tablas necesiten de ella. */

test('filasPrestamoConVinculado excluye los préstamos sin Valor en COP en la fecha de desembolso', () => {
  const estudio = {
    tipo_estudio: 'prestamo', ent: 'Autoland SAS',
    prestamos: [
      PRESTAMOS_AUTOLAND[0],
      { ...PRESTAMOS_AUTOLAND[1], valorCOPDesembolso: 0 },
      { ...PRESTAMOS_AUTOLAND[2], valorCOPDesembolso: null },
      { ...PRESTAMOS_AUTOLAND[3], valorCOPDesembolso: undefined },
    ],
  };
  const grupos = filasPrestamoConVinculado(estudio);
  assert.strictEqual(grupos[0].filas.length, 1, 'solo el préstamo con un Valor en COP real queda en la tabla');
  assert.strictEqual(grupos[0].filas[0][3], '10.431.000.000');
});

test('filasPrestamoConVinculado: null si NINGÚN préstamo trae Valor en COP (nada que indexar)', () => {
  const estudio = {
    tipo_estudio: 'prestamo', ent: 'Autoland SAS',
    prestamos: [{ ...PRESTAMOS_AUTOLAND[0], valorCOPDesembolso: 0 }],
  };
  assert.strictEqual(filasPrestamoConVinculado(estudio), null);
});

test('direccionPrestamo es pasivo cuando el contribuyente recibe el préstamo (Suma Móvil)', () => {
  const fila = { otorga: 'Grupo Ingenium Tecnologia S.L.', recibe: 'Suma Movil SAS' };
  assert.strictEqual(direccionPrestamo(fila, 'Suma Movil SAS'), 'pasivo');
});

test('direccionPrestamo es activo cuando el contribuyente otorga el préstamo (Alciautos)', () => {
  const fila = { otorga: 'Alciautos S.A.S.', recibe: 'Favina Holdings Inc' };
  assert.strictEqual(direccionPrestamo(fila, 'Alciautos S.A.S.'), 'activo');
});

test('direccionPrestamo es null si ni otorga ni recibe coinciden con el contribuyente', () => {
  const fila = { otorga: 'A', recibe: 'B' };
  assert.strictEqual(direccionPrestamo(fila, 'C'), null);
});

test('direccionPrestamo ignora puntos/comas al comparar — "AUTOLAND S.A.S." (contribuyente) vs "Autoland SAS" (Excel)', () => {
  /* Reportado 2026-12-09: antes de ignorar la puntuación, esta diferencia bastaba para
     que `direccionPrestamo` devolviera null sin avisar — aunque el estudio real sí tenía
     la fila de préstamo correcta. */
  const fila = { otorga: 'Inversiones San Jeronimo SpA', recibe: 'Autoland SAS' };
  assert.strictEqual(direccionPrestamo(fila, 'AUTOLAND S.A.S.'), 'pasivo');
});

test('direccionPrestamoEstudio usa el primer préstamo del estudio', () => {
  const estudio = {
    tipo_estudio: 'prestamo', ent: 'Suma Movil SAS',
    prestamos: [{ otorga: 'Grupo Ingenium Tecnologia S.L.', recibe: 'Suma Movil SAS' }],
  };
  assert.strictEqual(direccionPrestamoEstudio(estudio), 'pasivo');
});

test('direccionPrestamoEstudio es null sin préstamos', () => {
  assert.strictEqual(direccionPrestamoEstudio({ tipo_estudio: 'estandar' }), null);
});
