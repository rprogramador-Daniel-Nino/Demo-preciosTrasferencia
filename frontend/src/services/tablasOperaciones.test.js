import { test } from 'node:test';
import assert from 'node:assert';
import {
  conceptoDeOperacion, filasOperacionesDeIngreso, filasOperacionAnalizar,
  filasTransaccionesIntercompania, filasMetodoAplicable, filasMetodoAplicablePrestamo, filasCompaniasVinculadas,
  filasCriteriosVinculacion, UVT_UMBRAL_OPERACION_ADICIONAL, umbralOperacionAdicional,
  tieneOperacionAdicional,
} from './tablasOperaciones.js';

/* ── conceptoDeOperacion ── */

test('el código entre paréntesis del propio estudio manda sobre el catálogo', () => {
  /* Si el Excel traía la columna «Cod» diligenciada, el tipo llega ya con su código y esa
     es la declaración del contribuyente: no se re-deriva. */
  assert.deepStrictEqual(
    conceptoDeOperacion({ vinc_tipo: 'Otros servicios (07)' }),
    { desc: 'Otros servicios', cod: '07' }
  );
});

test('sin código explícito se resuelve por el nombre del catálogo DIAN', () => {
  assert.deepStrictEqual(
    conceptoDeOperacion({ vinc_tipo: 'Otros servicios' }),
    { desc: 'Otros servicios', cod: '07' }
  );
});

test('el mismo nombre resuelve a otro código cuando la operación es de egreso', () => {
  assert.deepStrictEqual(
    conceptoDeOperacion({ vinc_tipo: 'Otros servicios', egreso: true }),
    { desc: 'Otros servicios', cod: '36' }
  );
});

test('un tipo en texto libre queda sin código en vez de inventarse uno', () => {
  /* El caso real del Excel 2025: «VENTA SERVICIOS», columna «Cod» vacía y ningún nombre
     del catálogo que empate. Antes `extraerCodigoYDesc` devolvía '07' fijo y el informe
     declaraba ante la DIAN un código que nadie escribió. */
  assert.deepStrictEqual(
    conceptoDeOperacion({ vinc_tipo: 'VENTA SERVICIOS' }),
    { desc: 'VENTA SERVICIOS', cod: null }
  );
});

test('sin tipo de operación no hay descripción ni código', () => {
  assert.deepStrictEqual(conceptoDeOperacion({}), { desc: null, cod: null });
});

test('en un estudio de préstamo, el concepto resuelve siempre al catálogo DIAN, sin importar qué traiga vinc_tipo', () => {
  assert.deepStrictEqual(
    conceptoDeOperacion({ tipo_estudio: 'prestamo', vinc_tipo: 'INTERESES (42)' }),
    { desc: 'Intereses sobre préstamos', cod: '42' }
  );
  assert.deepStrictEqual(
    conceptoDeOperacion({ tipo_estudio: 'prestamo', vinc_tipo: 'INTERESES' }),
    { desc: 'Intereses sobre préstamos', cod: '42' }
  );
  assert.deepStrictEqual(
    conceptoDeOperacion({ tipo_estudio: 'prestamo' }),
    { desc: 'Intereses sobre préstamos', cod: '42' }
  );
});

test('en préstamo, egreso: false resuelve al código de ingreso (13), no al de egreso (42)', () => {
  assert.deepStrictEqual(
    conceptoDeOperacion({ tipo_estudio: 'prestamo', egreso: false }),
    { desc: 'Intereses sobre préstamos', cod: '13' }
  );
});

/* ── Tabla 1. Operaciones de Ingreso ── */

const ESTUDIO = {
  vinc_tipo: 'VENTA SERVICIOS',
  vinc: 'END GAME INTERACTIVE INC',
  pais_vinc: 'ESTADOS UNIDOS',
  monto_operacion: 3433542684,
};

test('la tabla de operaciones publica los datos ingeridos', () => {
  const t = filasOperacionesDeIngreso(ESTUDIO);
  assert.strictEqual(t.nombre, 'Operaciones de Ingreso');
  assert.deepStrictEqual(t.encabezados, [
    'Concepto de Operaciones a analizar', 'Nombre vinculado', 'País vinculado',
    'Monto de la Operación analizar',
  ]);
  assert.deepStrictEqual(t.filas, [[
    'VENTA SERVICIOS', 'END GAME INTERACTIVE INC', 'ESTADOS UNIDOS', '3.433.542.684',
  ]]);
});

test('un estudio de egreso cambia el nombre de la tabla', () => {
  assert.strictEqual(filasOperacionesDeIngreso({ ...ESTUDIO, egreso: true }).nombre,
    'Operaciones de Egreso');
});

test('las celdas sin dato salen como hueco y nunca heredan', () => {
  /* La plantilla es el informe del año anterior: cualquier celda que no se escriba se
     radica con el dato del cliente anterior. */
  const t = filasOperacionesDeIngreso({});
  assert.deepStrictEqual(t.filas, [['—', '—', '—', '—']]);
});

test('el monto se lee también de `monto` cuando `monto_operacion` no está', () => {
  /* La ingesta escribe los dos, pero un estudio viejo puede traer solo uno. */
  const t = filasOperacionesDeIngreso({ monto: 1140574 });
  assert.strictEqual(t.filas[0][3], '1.140.574');
});

/* ── Tabla 1, estudios de préstamo ── */

test('en préstamo, el concepto es el canónico del catálogo con su código, no el texto crudo de vinc_tipo', () => {
  const t = filasOperacionesDeIngreso({
    tipo_estudio: 'prestamo', vinc_tipo: 'INTERESES (42)',
    vinc: 'Inversiones San Jeronimo SpA', pais_vinc: 'Chile',
    prestamos: [{ interesesCOP: 100 }],
  });
  assert.strictEqual(t.filas[0][0], 'Intereses sobre préstamos (42)');
});

test('en préstamo, si el Excel trae monto_operacion, ese es el monto — no se recalcula desde interesesCOP', () => {
  /* `parseExcelOperations` acota `monto_operacion` a la contraparte real del préstamo
     (`excelOperationsParser.js`, corrección del 2026-11-26 contra `study_1795625967358`,
     Autoland SAS): esa cifra es la que recibe la DIAN y la que trae el Formato 1125
     radicado (2.370.840.142, verificado contra el PDF de la Dmuisca). Antes esta tabla
     ignoraba `monto_operacion` a propósito porque venía "desconectada" de la suma de
     intereses, pero esa desconexión era el síntoma del MISMO bug que mezclaba, en el
     Excel genérico, operaciones de un vinculado ajeno al préstamo ("BRUNO FRITSCH SA" en
     ese mismo caso) — no una razón para desconfiar de `monto_operacion` en general. */
  const t = filasOperacionesDeIngreso({
    tipo_estudio: 'prestamo', vinc: 'Inversiones San Jeronimo LTDA', pais_vinc: 'Chile',
    monto_operacion: 2370840142,
    prestamos: [
      { interesesCOP: 579346941, valorCOPDesembolso: 10431000000 },
      { interesesCOP: 510441906, valorCOPDesembolso: 8822000000 },
      { interesesCOP: 331784592, valorCOPDesembolso: 6194500000 },
      { interesesCOP: 1097445415, valorCOPDesembolso: 20657200000 },
    ],
  });
  assert.strictEqual(t.filas[0][3], '2.370.840.142');
});

test('en préstamo sin monto_operacion en el Excel (solo la hoja de desembolsos), cae a la suma de interesesCOP', () => {
  const t = filasOperacionesDeIngreso({
    tipo_estudio: 'prestamo', vinc: 'Inversiones San Jeronimo LTDA', pais_vinc: 'Chile',
    prestamos: [
      { interesesCOP: 545267665, valorCOPDesembolso: 10431000000 },
      { interesesCOP: 480413482, valorCOPDesembolso: 8822000000 },
      { interesesCOP: 312268763, valorCOPDesembolso: 6194500000 },
      { interesesCOP: 1032888986, valorCOPDesembolso: 20657200000 },
    ],
  });
  assert.strictEqual(t.filas[0][3], '2.370.838.896');
});

test('en préstamo, el monto excluye los abonos a capital (valorCOPDesembolso 0) del total de intereses', () => {
  /* Caso real (study_1795625967358, Autoland SAS): 4 desembolsos reales más 2 filas de
     abono a capital que el Excel trae con `valorCOPDesembolso: 0` y `interesesCOP`
     NEGATIVO — mismo criterio de exclusión que ya aplica `filasPrestamoConVinculado`
     (`tablasPrestamos.js`) para esas mismas dos filas. Sin el filtro, la resta de los
     abonos hundía el total muy por debajo de los intereses reales del año. */
  const t = filasOperacionesDeIngreso({
    tipo_estudio: 'prestamo', vinc: 'Inversiones San Jeronimo SpA', pais_vinc: 'Chile',
    prestamos: [
      { interesesCOP: 579346941, valorCOPDesembolso: 10431000000 },
      { interesesCOP: 510441906, valorCOPDesembolso: 8822000000 },
      { interesesCOP: 331784592, valorCOPDesembolso: 6194500000 },
      { interesesCOP: 1097445415, valorCOPDesembolso: 20657200000 },
      { interesesCOP: -1217329233, valorCOPDesembolso: 0 },
      { interesesCOP: -1153510906, valorCOPDesembolso: 0 },
    ],
  });
  assert.strictEqual(t.filas[0][3], '2.519.018.854');
});

test('en préstamo marcado pero sin prestamos[], cae al comportamiento genérico sin romperse', () => {
  const t = filasOperacionesDeIngreso({ tipo_estudio: 'prestamo', prestamos: [], monto_operacion: 123 });
  assert.strictEqual(t.filas[0][3], '123');
});

test('en préstamo, si ningún préstamo trae interesesCOP el monto sale como hueco y la tabla cuenta como sin datos', () => {
  /* Caso real: un estudio de préstamo recién creado, con el préstamo ya cargado pero antes
     de que la Fase de tasas/intereses se complete. Un `|| 0` silencioso aquí publicaría
     "0" y marcaría la tabla como "con datos", pisando la de la plantilla sin necesidad. */
  const t = filasOperacionesDeIngreso({
    tipo_estudio: 'prestamo',
    prestamos: [{ otorga: 'Inversiones San Jeronimo SpA', recibe: 'Autoland SAS', valorCOPDesembolso: 10431000000 }],
  });
  assert.strictEqual(t.filas[0][3], '—');
  assert.strictEqual(t.sinDatos, true);
});

test('un estudio estándar no cambia: sigue usando vinc_tipo crudo y monto_operacion/monto', () => {
  const t = filasOperacionesDeIngreso(ESTUDIO);
  assert.strictEqual(t.filas[0][0], 'VENTA SERVICIOS');
  assert.strictEqual(t.filas[0][3], '3.433.542.684');
});

/* ── Tabla 1, varios tipos de operación sobre el umbral (`operacionesUmbral`) ── */

test('con operacionesUmbral, la tabla trae una fila por cada tipo de operación, no solo la principal', () => {
  /* Caso real (Centros de Negocios Ofimio SAS, reportado 2026-12-01): «Otros servicios»
     queda como operación principal (la de mayor monto, para el análisis económico), pero
     el usuario pidió que TODO tipo que supere el umbral quede plasmado en la Tabla 1, no
     solo el principal. `operacionesUmbral` trae a todos los calificantes de
     `evaluarSeleccionPorUmbral`; esta tabla los publica todos, en vez de una sola fila. */
  const t = filasOperacionesDeIngreso({
    ...ESTUDIO,
    egreso: true,
    operacionesUmbral: [
      { clase: 'egreso', tipo: 'Otros servicios (36)', monto: 4389217235, vinc: '3S LATAM', pais: 'USA' },
      { clase: 'ingreso', tipo: 'Arrendamientos (14)', monto: 24999986, vinc: '3S LATAM', pais: 'USA' },
    ],
  });
  assert.deepStrictEqual(t.filas, [
    ['Otros servicios (36)', '3S LATAM', 'USA', '4.389.217.235'],
    ['Arrendamientos (14)', '3S LATAM', 'USA', '24.999.986'],
  ]);
});

test('con operacionesUmbral de una sola operación, sigue el camino de siempre (los campos editables del estudio, no el arreglo)', () => {
  /* Con un solo tipo calificante, `vinc_tipo`/`vinc`/`monto_operacion` del estudio son la
     fuente editable (la pantalla de ingesta los deja corregir a mano); `operacionesUmbral`
     solo importa cuando hay más de un tipo que mostrar. Si esta tabla leyera el arreglo
     también con uno solo, una corrección manual posterior a la carga del Excel dejaría de
     verse en la Tabla 1. */
  const t = filasOperacionesDeIngreso({
    ...ESTUDIO,
    operacionesUmbral: [
      { clase: 'ingreso', tipo: 'VENTA SERVICIOS', monto: 3433542684, vinc: 'END GAME INTERACTIVE INC', pais: 'ESTADOS UNIDOS' },
    ],
  });
  assert.deepStrictEqual(t.filas, [[
    'VENTA SERVICIOS', 'END GAME INTERACTIVE INC', 'ESTADOS UNIDOS', '3.433.542.684',
  ]]);
});

test('operacionesUmbral vacío no rompe nada: sigue el camino de siempre', () => {
  const t = filasOperacionesDeIngreso({ ...ESTUDIO, operacionesUmbral: [] });
  assert.strictEqual(t.filas[0][0], 'VENTA SERVICIOS');
});

test('en préstamo, operacionesUmbral no aplica: sigue con la fila canónica del catálogo', () => {
  const t = filasOperacionesDeIngreso({
    tipo_estudio: 'prestamo', vinc_tipo: 'INTERESES (42)',
    vinc: 'Inversiones San Jeronimo SpA', pais_vinc: 'Chile',
    prestamos: [{ interesesCOP: 100 }],
    operacionesUmbral: [
      { clase: 'egreso', tipo: 'Otros servicios (36)', monto: 999, vinc: 'OTRO', pais: 'OTRO' },
    ],
  });
  assert.strictEqual(t.filas.length, 1);
  assert.strictEqual(t.filas[0][0], 'Intereses sobre préstamos (42)');
});

/* ── Tabla 2. Operación analizar ── */

test('la operación a analizar declara el tipo con su código', () => {
  const t = filasOperacionAnalizar({ vinc_tipo: 'Otros servicios (07)' });
  assert.strictEqual(t.nombre, 'Operación analizar');
  assert.deepStrictEqual(t.encabezados, ['No. Operaciones de análisis', 'Descripción']);
  assert.deepStrictEqual(t.filas, [['Ingreso (07)', 'Otros servicios']]);
});

test('en préstamo, declara el concepto canónico aunque vinc_tipo venga abreviado', () => {
  const t = filasOperacionAnalizar({ tipo_estudio: 'prestamo', egreso: true, vinc_tipo: 'INTERESES (42)' });
  assert.deepStrictEqual(t.filas, [['Egreso (42)', 'Intereses sobre préstamos']]);
});

test('sin código resoluble la operación a analizar deja el hueco a la vista', () => {
  assert.deepStrictEqual(
    filasOperacionAnalizar({ vinc_tipo: 'VENTA SERVICIOS' }).filas,
    [['Ingreso (—)', 'VENTA SERVICIOS']]
  );
});

test('un estudio de egreso declara Egreso y el código de egreso', () => {
  assert.deepStrictEqual(
    filasOperacionAnalizar({ vinc_tipo: 'Otros servicios', egreso: true }).filas,
    [['Egreso (36)', 'Otros servicios']]
  );
});

test('las dos tablas citan la misma fuente', () => {
  const fuente = 'Información suministrada por la Administración de la Compañía.';
  assert.strictEqual(filasOperacionesDeIngreso(ESTUDIO).fuente, fuente);
  assert.strictEqual(filasOperacionAnalizar(ESTUDIO).fuente, fuente);
});

/* ── Tabla 3. Transacciones Inter compañía ── */

test('la ficha del vinculado publica sus seis filas con los datos del estudio', () => {
  const t = filasTransaccionesIntercompania({
    ...ESTUDIO, vinc_id: '444444001', ent: 'ACME COLOMBIA S.A.S',
  });
  assert.strictEqual(t.nombre, 'Transacciones Inter compañía');
  assert.deepStrictEqual(t.filas, [
    ['Razón social', 'END GAME INTERACTIVE INC'],
    ['Identificación fiscal', '444444001'],
    ['País - Residencia fiscal', 'ESTADOS UNIDOS'],
    ['Tipo de vinculación', 'Art 260-1 E-T Inciso 1'],
    ['Tipo de operaciones (Ingreso)', 'VENTA SERVICIOS'],
    ['Monto en pesos', '3.433.542.684'],
  ]);
  assert.strictEqual(t.fuente, 'Información de ACME COLOMBIA S.A.S.');
});

test('la ficha del vinculado respeta el tipo de vinculación que traiga el estudio', () => {
  const t = filasTransaccionesIntercompania({ ...ESTUDIO, tipo_vinculacion: 'Art 260-1 E-T Inciso 5' });
  assert.deepStrictEqual(t.filas[3], ['Tipo de vinculación', 'Art 260-1 E-T Inciso 5']);
});

test('en un estudio de egreso la ficha rotula la fila como Egreso', () => {
  const t = filasTransaccionesIntercompania({ ...ESTUDIO, egreso: true });
  assert.strictEqual(t.filas[4][0], 'Tipo de operaciones (Egreso)');
});

test('sin razón social del contribuyente la fuente no nombra a nadie concreto', () => {
  assert.strictEqual(filasTransaccionesIntercompania({}).fuente, 'Información de la Compañía.');
});

test('en préstamo, el tipo de operación es el concepto canónico del catálogo, no vinc_tipo crudo', () => {
  const t = filasTransaccionesIntercompania({
    tipo_estudio: 'prestamo', egreso: true, vinc_tipo: 'INTERESES (42)',
    vinc: 'Inversiones San Jeronimo SpA', prestamos: [{ interesesCOP: 100 }],
  });
  assert.deepStrictEqual(t.filas[4], ['Tipo de operaciones (Egreso)', 'Intereses sobre préstamos']);
});

test('en préstamo, el monto en pesos usa monto_operacion cuando el Excel lo trae', () => {
  /* Mismo caso y razonamiento que en `filasOperacionesDeIngreso` (ver su comentario). */
  const t = filasTransaccionesIntercompania({
    tipo_estudio: 'prestamo', monto_operacion: 2370840142,
    prestamos: [
      { interesesCOP: 545267665, valorCOPDesembolso: 10431000000 },
      { interesesCOP: 480413482, valorCOPDesembolso: 8822000000 },
    ],
  });
  assert.deepStrictEqual(t.filas[5], ['Monto en pesos', '2.370.840.142']);
});

test('en préstamo sin monto_operacion, el monto en pesos cae a la suma de interesesCOP', () => {
  const t = filasTransaccionesIntercompania({
    tipo_estudio: 'prestamo',
    prestamos: [
      { interesesCOP: 545267665, valorCOPDesembolso: 10431000000 },
      { interesesCOP: 480413482, valorCOPDesembolso: 8822000000 },
    ],
  });
  assert.deepStrictEqual(t.filas[5], ['Monto en pesos', '1.025.681.147']);
});

/* ── Tabla 4. Método de Precios de Transferencia Aplicable ── */

test('el método publica el código y la descripción de la operación', () => {
  const t = filasMetodoAplicable({ vinc_tipo: 'Otros servicios (07)', metodo: 'TU', pli: 'MO' });
  assert.strictEqual(t.nombre, 'Método de Precios de Transferencia');
  assert.strictEqual(t.titulo, 'Método de Precios de Transferencia Aplicable');
  assert.deepStrictEqual(t.filas, [['07', 'Otros servicios', 'TU', 'MO']]);
});

test('el método cae a TU y MO cuando el estudio no los fija', () => {
  assert.deepStrictEqual(
    filasMetodoAplicable({ vinc_tipo: 'Otros servicios (07)' }).filas[0].slice(2),
    ['TU', 'MO']
  );
});

test('el método no inventa el código de operación', () => {
  assert.strictEqual(filasMetodoAplicable({ vinc_tipo: 'VENTA SERVICIOS' }).filas[0][0], '—');
});

/* ── Método de Precios de Transferencia Aplicable, estudios de préstamo (Tabla 5/17) ──
   Verificado contra Informe Local_Autoland 2025.docx: 3 columnas, sin "Indicador de
   Rentabilidad" (un préstamo no tiene PLI), método siempre "PC" — no hay selector de
   método en la UI de préstamo, así que nunca llega un `estudio.metodo` propio. */

test('el método de préstamo publica PC y 3 columnas, sin indicador de rentabilidad', () => {
  const t = filasMetodoAplicablePrestamo({ vinc_tipo: 'Intereses Sobre Préstamos (42)' });
  assert.strictEqual(t.titulo, 'Método de Precios de Transferencia Aplicable');
  assert.deepStrictEqual(t.encabezados, [
    'Código de Operación', 'Descripción de la operación', 'Método seleccionado',
  ]);
  assert.deepStrictEqual(t.filas, [['42', 'Intereses Sobre Préstamos', 'PC']]);
});

test('el método de préstamo no inventa el código cuando no se puede resolver', () => {
  const t = filasMetodoAplicablePrestamo({ vinc_tipo: 'INTERESES' });
  assert.strictEqual(t.filas[0][0], '—');
  assert.strictEqual(t.filas[0][2], 'PC');
});

test('con tipo_estudio: prestamo, el método normaliza el concepto al catálogo DIAN aunque vinc_tipo no sea el nombre canónico', () => {
  const t = filasMetodoAplicablePrestamo({ tipo_estudio: 'prestamo', vinc_tipo: 'Intereses Sobre Préstamos (42)' });
  assert.deepStrictEqual(t.filas, [['42', 'Intereses sobre préstamos', 'PC']]);
});

test('con tipo_estudio: prestamo, SÍ resuelve el código aunque vinc_tipo venga abreviado ("no se puede resolver" antes)', () => {
  const t = filasMetodoAplicablePrestamo({ tipo_estudio: 'prestamo', vinc_tipo: 'INTERESES' });
  assert.strictEqual(t.filas[0][0], '42');
  assert.strictEqual(t.filas[0][1], 'Intereses sobre préstamos');
  assert.strictEqual(t.filas[0][2], 'PC');
});

/* ── Tabla 8. Compañías vinculadas ── */

test('las compañías vinculadas llevan el año gravable en el título', () => {
  /* El título es un DATO, no redacción: la plantilla trae el año del informe anterior y
     dejarlo publica «al 31 de diciembre de 2024» en el informe de 2025. */
  const t = filasCompaniasVinculadas({ ...ESTUDIO, anio: 2025, vinc_id: '444444001' });
  assert.strictEqual(t.nombre, 'Compañías vinculadas');
  assert.strictEqual(t.titulo, 'Compañías vinculadas al 31 de diciembre de 2025');
  assert.deepStrictEqual(t.filas, [['END GAME INTERACTIVE INC', '444444001', 'ESTADOS UNIDOS']]);
});

/* ── Tabla 9. Criterios de vinculación económica ── */

test('los criterios de vinculación citan el artículo y el detalle', () => {
  const t = filasCriteriosVinculacion(ESTUDIO);
  assert.strictEqual(t.nombre, 'Criterios de vinculación');
  assert.deepStrictEqual(t.filas, [[
    'END GAME INTERACTIVE INC', 'ESTADOS UNIDOS',
    'Artículo. 260-1 del Estatuto Tributario, numeral 1, literal a', 'Vinculación Directa',
  ]]);
});

/* Artículo 260-7 del E.T. (jurisdicciones no cooperantes): cuando el vinculado reside en una
   de esas jurisdicciones, el criterio y el detalle citan esa norma en vez de la vinculación
   directa del Artículo 260-1 — pedido por el usuario el 2026-10-09, con la lista oficial del
   Artículo 1.2.2.5.1. del Decreto 1625 de 2016. El booleano lo decide quien llama
   (`esJurisdiccionNoCooperante`, cruzando `pais_vinc` contra la lista vigente), esta función
   solo elige qué fila publicar. */
test('los criterios de vinculación citan el Art. 260-7 cuando el vinculado es de una jurisdicción no cooperante', () => {
  const t = filasCriteriosVinculacion(ESTUDIO, { esNoCooperante: true });
  assert.deepStrictEqual(t.filas, [[
    'END GAME INTERACTIVE INC', 'ESTADOS UNIDOS',
    'Artículo 260-7 del Estatuto Tributario.',
    'Operaciones con jurisdicciones no cooperantes de baja o nula imposición (Paraíso Fiscal).',
  ]]);
});

test('sin el booleano, sigue citando el Art. 260-1 (comportamiento de siempre, sin cambios)', () => {
  const t = filasCriteriosVinculacion(ESTUDIO, { esNoCooperante: false });
  assert.strictEqual(t.filas[0][2], 'Artículo. 260-1 del Estatuto Tributario, numeral 1, literal a');
});

/* ── El umbral de la operación adicional, en UVT del año gravable ───────────── */

const conAdicional = (monto, anio) => ({
  anio,
  operacionAdicional: {
    monto,
    filas: [{ vinculado: 'BETA GMBH', nit: '900222', pais: 'ALEMANIA',
      tipo: 'Reintegros o reembolsos de gastos con vinculados (62)', monto }],
  },
});

test('el umbral son 45.000 UVT del año gravable, no un número escrito a mano', () => {
  assert.strictEqual(UVT_UMBRAL_OPERACION_ADICIONAL, 45000);
  /* 2.240.955.000 es el umbral de 2025 y el único que la gente tiene en la cabeza. Escrito
     como constante, el estudio de 2026 mediría contra él sin avisar. */
  assert.strictEqual(umbralOperacionAdicional(2025), 2240955000);
  assert.strictEqual(umbralOperacionAdicional(2024), 2117925000);
  assert.strictEqual(umbralOperacionAdicional(2026), 2353500000);
});

test('el año llega como cadena desde el estudio y también resuelve', () => {
  assert.strictEqual(umbralOperacionAdicional('2025'), 2240955000);
});

test('un año ausente o desconocido cae en el mismo respaldo que getUvtValue', () => {
  assert.strictEqual(umbralOperacionAdicional(undefined), 45000 * 47065);
  assert.strictEqual(umbralOperacionAdicional(1999), 45000 * 47065);
});

test('el mismo monto declara o no según el año gravable del estudio', () => {
  /* Es el defecto que este cambio cierra: con la constante fija de 2.500.000.000 los tres
     años daban el mismo veredicto, y el umbral de cada uno es distinto. */
  const monto = 2300000000;
  assert.strictEqual(tieneOperacionAdicional(conAdicional(monto, 2025)), true,
    '2.300 millones superan los 2.240.955.000 de 2025');
  assert.strictEqual(tieneOperacionAdicional(conAdicional(monto, 2026)), false,
    '2.300 millones NO superan los 2.353.500.000 de 2026');
});

test('exactamente en el umbral no se declara', () => {
  /* La norma habla de operaciones que SUPEREN 45.000 UVT. */
  assert.strictEqual(tieneOperacionAdicional(conAdicional(2240955000, 2025)), false);
  assert.strictEqual(tieneOperacionAdicional(conAdicional(2240955001, 2025)), true);
});

test('el umbral viejo de 2.500 millones ya no manda', () => {
  /* Un monto entre el umbral nuevo y el viejo tiene que declararse: con la constante
     anterior no lo hacía. */
  assert.strictEqual(tieneOperacionAdicional(conAdicional(2400000000, 2025)), true);
});

test('sin sección 4 en el formato no hay nada que declarar, sea cual sea el umbral', () => {
  assert.strictEqual(tieneOperacionAdicional({ anio: 2025 }), false);
  assert.strictEqual(tieneOperacionAdicional({ anio: 2025, operacionAdicional: null }), false);
  assert.strictEqual(
    tieneOperacionAdicional({ anio: 2025, operacionAdicional: { monto: 9e9, filas: [] } }),
    false, 'la sección sin filas no declara aunque traiga un monto');
});
