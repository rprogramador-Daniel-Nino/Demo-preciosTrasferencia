import { test } from 'node:test';
import assert from 'node:assert';
import XLSX from 'xlsx-js-style';
import { parseExcelOperations } from './excelOperationsParser.js';

function workbookToFakeFile(wb) {
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  return { arrayBuffer: async () => buffer };
}

function workbookConHoja(nombreHoja, filas) {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(filas);
  XLSX.utils.book_append_sheet(wb, ws, nombreHoja);
  return wb;
}

test('un Excel sin las hojas de operaciones esperadas no inventa los datos de End Game Interactive', async () => {
  // Hoja irrelevante: ninguna de las 4 hojas que sheetsToScan busca existe.
  const filas = [];
  for (let i = 0; i < 12; i++) filas.push(['nada aquí', '', '']);
  const wb = workbookConHoja('Hoja1', filas);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.notStrictEqual(res.vinc, 'END GAME INTERACTIVE INC', 'no debe inventar el nombre del vinculado de End Game');
  assert.notStrictEqual(res.vinc_id, '604477955', 'no debe inventar el NIT de End Game');
  assert.notStrictEqual(res.pais_vinc, 'ESTADOS UNIDOS', 'no debe inventar el país de End Game');
  assert.notStrictEqual(res.t_s, 3435357400, 'no debe inventar el monto de End Game');
});

test('con la hoja "Op. Vinculados Economicos" y datos reales, sí extrae el vinculado real', async () => {
  const filas = [];
  // Filas de relleno no vacías: aoa_to_sheet() descarta filas []  al inicio,
  // así que se necesita al menos una celda para que sheet_to_json conserve
  // la posición real de la fila de encabezados (fila 10, como en el archivo real).
  for (let i = 0; i < 9; i++) filas.push(['(portada)']);
  filas.push(['Vinculado', 'Identificación', 'País', 'Tipo de Operación', 'Monto']);
  filas.push(['ACME COLOMBIA S.A.S', '900123456', 'MEXICO', 'Compra de inventarios (01)', 50000000]);
  filas.push(['tipos de operacion catalogo']);
  const wb = workbookConHoja('Op. Vinculados Economicos', filas);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.vinc, 'ACME COLOMBIA S.A.S');
  assert.strictEqual(res.vinc_id, '900123456');
  assert.strictEqual(res.pais_vinc, 'MEXICO');
  assert.strictEqual(res.t_s, 50000000);
});

test('título de hoja con "Vinculados" y columna de NIT con "país" no desvían la lectura de la fila de encabezados real', async () => {
  const filas = [];
  filas.push(['Operaciones con Vinculados']); // título de la hoja: contiene 'vinculado' pero no es el encabezado
  for (let i = 0; i < 8; i++) filas.push(['(portada)']);
  filas.push([
    'Vinculado (razón social)',
    'Número de Identificación fiscal del país de origen', // contiene 'país', pero es la columna de NIT
    'País de origen',
    'Tipo de operación',
    'Monto operación'
  ]);
  filas.push(['ACME COLOMBIA S.A.S', '900123456', 'MEXICO', 'Compra de inventarios (01)', 50000000]);
  filas.push(['* Ver lista de tipo de operaciones según DIAN', '', '', '', 50000000]); // nota al pie, no es una fila de datos
  const wb = workbookConHoja('Op. Vinculados Economicos', filas);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.vinc, 'ACME COLOMBIA S.A.S');
  assert.strictEqual(res.pais_vinc, 'MEXICO', 'no debe leer el NIT como si fuera el país');
  assert.strictEqual(res.t_s, 50000000, 'no debe duplicar el monto con la nota al pie');
});

/* Encabezado completo del formato real, con la columna 'Cod' entre el tipo de operación
   y el formato de medios magnéticos. */
const ENCABEZADO = [
  'Vinculado (razón social)',
  'Número de Identificación fiscal del país de origen',
  'País de origen',
  'Ciudad',
  'Tipo de operación*',
  'Cod',
  '',
  'Formato',
  'Concepto',
  '',
  'Monto operación',
];

const conEncabezado = (filasDeDatos) => {
  const filas = [];
  for (let i = 0; i < 9; i++) filas.push(['(portada)']);
  filas.push(ENCABEZADO);
  filasDeDatos.forEach((f) => filas.push(f));
  return workbookConHoja('Op. Vinculados Economicos', filas);
};

/** Como `conEncabezado`, pero con el nombre de hoja a elección (para probar variantes). */
const conEncabezadoEnHoja = (nombreHoja, filasDeDatos) => {
  const filas = [];
  for (let i = 0; i < 9; i++) filas.push(['(portada)']);
  filas.push(ENCABEZADO);
  filasDeDatos.forEach((f) => filas.push(f));
  return workbookConHoja(nombreHoja, filas);
};

test('una hoja titulada distinto al literal de referencia igual se reconoce por palabra clave', async () => {
  /* Caso real de un cliente (Symtek): su hoja se llama "OPERACIONES CON VINCULADOS", no
     "Op. Vinculados Economicos". El contenido es el mismo formato DIAN, pero exigir el
     nombre exacto dejaba la hoja entera sin leer y el usuario veía "no se encontraron
     las hojas esperadas" con datos reales delante. */
  const wb = conEncabezadoEnHoja('OPERACIONES CON VINCULADOS', [
    ['TRINIDAD CEMENT LIMITED', '193174', 'Trinidad y Tobago', 'Puerto España', 'venta de bienes', '', '', '1007', '4001', '', 380899599],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.vinc, 'TRINIDAD CEMENT LIMITED');
  assert.strictEqual(res.monto, 380899599);
});

test('una hoja truncada a 31 caracteres ("...CON VINC") también se reconoce', async () => {
  /* El límite de 31 caracteres de Excel trunca "Operaciones Economicas Con Vinculados" hasta
     dejar solo "VINC" del final, sin llegar a "VINCULADOS". (Antes esta prueba usaba un
     nombre de hoja con "PRESTAMOS" — desde que esas hojas se excluyen del barrido genérico y
     se leen con su propio formato (`excelPrestamosParser.js`), ese nombre ya no probaba lo
     que el título dice.) */
  const wb = conEncabezadoEnHoja('OPERACIONES ECONOMICAS CON VINC', [
    ['ACME ECONOMICA SAS', '900123456', 'MEXICO', '', 'INTERESES', '', '', '1007', '4001', '', 700000],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.vinc, 'ACME ECONOMICA SAS');
  assert.strictEqual(res.monto, 700000);
});

test('una hoja sin "vinc" ni "paraiso" en el nombre se ignora, como antes', async () => {
  const wb = conEncabezadoEnHoja('SEGMENTACION OPERACIONES', [
    ['NO DEBERIA LEERSE', '900999999', 'MEXICO', '', 'VENTA', '', '', '1007', '4001', '', 999],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.vinc, null);
  assert.strictEqual(res.monto, null);
});

test('la columna Cod vacía en toda la hoja no descarta las operaciones', async () => {
  /* «Cod» es opcional en el formato: quien escribe el tipo de operación en texto la deja
     en blanco. Exigirla siempre descartaba la hoja entera de ese contribuyente y el monto
     salía vacío sin ninguna señal de por qué. */
  const wb = conEncabezado([
    ['VA SCALER INC', 'EIN 92-0518182', 'Estados unidos', 'Miami', 'Prestacion de servicio call center', '', '', '1007', '4001', '', 11393484600],
    ['OVADIA LAW GROUP', '454300253', 'Estados unidos', 'Miami', '', '', '', '1007', '4001', '', 967618000],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.rows.length, 2, 'sin Cod en ninguna fila, ninguna debe descartarse');
  assert.strictEqual(res.monto, 12361102600);
  assert.strictEqual(res.vinc, 'VA SCALER INC');
  assert.strictEqual(res.vinc_tipo, 'Prestacion de servicio call center');
});

test('con la columna Cod en uso se siguen descartando los renglones auxiliares', async () => {
  /* El comportamiento que motivó el filtro: en el archivo de referencia la operación real
     lleva código y el renglón del concepto 4002 —retención, IVA— no. Mientras la columna
     esté diligenciada en alguna fila, sigue mandando. */
  const wb = conEncabezado([
    ['END GAME INTERACTIVE INC', '444444001', '249', 'BELLEVUE', 'VENTA SERVICIOS', '7', '', '1007', '4001', '', 3432402110],
    ['END GAME INTERACTIVE INC', '444444001', '249', '', '', '', '', '1007', '4002', '', 1140574],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.rows.length, 1, 'el renglón sin código es auxiliar y no debe sumarse');
  assert.strictEqual(res.monto, 3432402110);
});

test('el filtro por Cod se decide por hoja, no por el archivo entero', async () => {
  /* Una hoja con la columna diligenciada no puede imponer su criterio a otra que la
     dejó en blanco: son formatos distintos rellenados por la misma persona. */
  const wb = XLSX.utils.book_new();
  const conCod = [];
  for (let i = 0; i < 9; i++) conCod.push(['(portada)']);
  conCod.push(ENCABEZADO);
  conCod.push(['CON CODIGO LTDA', '111', 'MEXICO', '', 'VENTA', '7', '', '1007', '4001', '', 1000]);
  conCod.push(['AUXILIAR LTDA', '111', 'MEXICO', '', '', '', '', '1007', '4002', '', 500]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(conCod), 'Op. Vinculados Economicos');

  const sinCod = [];
  for (let i = 0; i < 9; i++) sinCod.push(['(portada)']);
  sinCod.push(ENCABEZADO);
  sinCod.push(['SIN CODIGO SAS', '222', 'PANAMA', '', 'PRESTAMO', '', '', '1007', '4001', '', 2000]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sinCod), 'Op. Paraisos Fiscales');

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.rows.length, 2, 'la de la hoja con Cod y la de la hoja sin Cod');
  assert.strictEqual(res.monto, 3000, '1000 de la primera hoja + 2000 de la segunda');
  assert.ok(!res.rows.some(r => r.vinculado === 'AUXILIAR LTDA'), 'el auxiliar de la hoja con Cod se descarta igual');
});

test('las operaciones de egreso siguen sin sumarse aunque no haya Cod', async () => {
  const filas = [];
  for (let i = 0; i < 9; i++) filas.push(['(portada)']);
  filas.push(ENCABEZADO);
  filas.push(['INGRESO SAS', '111', 'MEXICO', '', 'VENTA', '', '', '1007', '4001', '', 1000]);
  filas.push(['2.', 'OPERACIONES DE EGRESO']);
  filas.push(['EGRESO SAS', '222', 'PANAMA', '', 'COMPRA', '', '', '1007', '4001', '', 9999]);
  const wb = workbookConHoja('Op. Vinculados Economicos', filas);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.monto, 1000, 'el egreso pertenece a otro formato y no va en el monto');
  assert.ok(!res.rows.some(r => r.vinculado === 'EGRESO SAS'));
});

test('se cuentan las contrapartes distintas, para poder avisar de que el estudio guarda una', async () => {
  /* El estudio tiene un campo para el vinculado, no una lista: con varias contrapartes el
     informe atribuye a la primera un monto que es la suma de todas. */
  const wb = conEncabezado([
    ['VA SCALER INC', '920518182', 'Estados unidos', '', 'SERVICIOS', '', '', '1007', '4001', '', 100],
    ['OVADIA LAW GROUP', '454300253', 'Estados unidos', '', '', '', '', '1007', '4001', '', 200],
    ['ABRAHAM SALOMON OVADIA', '533545104', 'Estados unidos', '', '', '', '', '1007', '4001', '', 300],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.contrapartes, 3);
  assert.strictEqual(res.monto, 600, 'el monto es la suma de las tres');
  assert.strictEqual(res.vinc, 'VA SCALER INC', 'y el estudio se queda con la primera');
});

test('una sola contraparte repetida en varias filas no dispara el aviso', async () => {
  const wb = conEncabezado([
    ['END GAME INTERACTIVE INC', '444444001', '249', '', 'VENTA', '', '', '1007', '4001', '', 100],
    ['END GAME INTERACTIVE INC', '444444001', '249', '', '', '', '', '1007', '4001', '', 200],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.contrapartes, 1, 'mismo NIT en las dos filas');
});

test('la misma razón social con identificaciones distintas se detecta cruzando ingresos y egresos', async () => {
  /* Caso real del archivo del cliente: END GAME INTERACTIVE INC va con 444444001 en la
     sección de ingresos y con 444444031 en la de egresos. El estudio guarda un solo
     `vinc_id`, así que sin este aviso el informe se radica con un Tax ID que no coincide
     con el resto del archivo. */
  const filas = [];
  for (let i = 0; i < 9; i++) filas.push(['(portada)']);
  filas.push(ENCABEZADO);
  filas.push(['END GAME INTERACTIVE INC', '444444001', '249', 'BELLEVUE', 'VENTA SERVICIOS', '7', '', '1007', '4001', '', 3432402110]);
  filas.push(['END GAME INTERACTIVE INC', '444444001', '249', '', '', '', '', '1007', '4002', '', 1140574]);
  filas.push(['2.', 'OPERACIONES DE EGRESO']);
  filas.push(ENCABEZADO); // la sección de egreso repite su propia fila de encabezados
  filas.push(['END GAME INTERACTIVE INC', '444444031', '249', '', '', '', '', '1001', '5088', '', 26484324]);
  const wb = workbookConHoja('Op. Vinculados Economicos', filas);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.idsDivergentes.length, 1);
  assert.strictEqual(res.idsDivergentes[0].vinculado, 'END GAME INTERACTIVE INC');
  assert.deepStrictEqual(res.idsDivergentes[0].ids, ['444444001', '444444031']);
  assert.strictEqual(res.monto, 3432402110, 'el aviso no cambia lo que se suma');
});

test('la razón social escrita con distinta caja o espacios se agrupa igual', async () => {
  const wb = conEncabezado([
    ['End Game  Interactive Inc', '444444001', '249', '', 'VENTA', '', '', '1007', '4001', '', 100],
    ['END GAME INTERACTIVE INC', '444444031', '249', '', '', '', '', '1007', '4001', '', 200],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.idsDivergentes.length, 1, 'es el mismo vinculado escrito de dos formas');
  assert.deepStrictEqual(res.idsDivergentes[0].ids, ['444444001', '444444031']);
});

test('los egresos descartados se cuentan y se totalizan', async () => {
  const filas = [];
  for (let i = 0; i < 9; i++) filas.push(['(portada)']);
  filas.push(ENCABEZADO);
  filas.push(['INGRESO SAS', '111', 'MEXICO', '', 'VENTA', '', '', '1007', '4001', '', 1000]);
  filas.push(['2.', 'OPERACIONES DE EGRESO']);
  filas.push(['EGRESO UNO SAS', '222', 'PANAMA', '', 'COMPRA', '', '', '1001', '5088', '', 9999]);
  filas.push(['EGRESO DOS SAS', '333', 'PANAMA', '', 'COMPRA', '', '', '1001', '5088', '', 1]);
  const wb = workbookConHoja('Op. Vinculados Economicos', filas);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.monto, 1000, 'los egresos siguen sin sumarse');
  assert.deepStrictEqual(res.egresosDescartados, { filas: 2, monto: 10000 });
});

test('la sección "3. OTRAS OPERACIONES" no se cuenta como egreso', async () => {
  /* Arrastraba el 'EGRESO' de la sección anterior e inflaría el aviso con filas que no
     son egresos. */
  const filas = [];
  for (let i = 0; i < 9; i++) filas.push(['(portada)']);
  filas.push(ENCABEZADO);
  filas.push(['INGRESO SAS', '111', 'MEXICO', '', 'VENTA', '', '', '1007', '4001', '', 1000]);
  filas.push(['2.', 'OPERACIONES DE EGRESO']);
  filas.push(['EGRESO SAS', '222', 'PANAMA', '', 'COMPRA', '', '', '1001', '5088', '', 500]);
  filas.push(['3.', 'OTRAS OPERACIONES']);
  filas.push(['OTRA COSA SAS', '333', 'PANAMA', '', 'CUENTA POR COBRAR', '', '', '', '', '', 777]);
  const wb = workbookConHoja('Op. Vinculados Economicos', filas);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.deepStrictEqual(res.egresosDescartados, { filas: 1, monto: 500 });
});

test('un archivo limpio no emite ninguna advertencia', async () => {
  const wb = conEncabezado([
    ['ACME MEXICO SA DE CV', '900123456', '484', '', 'VENTA', '', '', '1007', '4001', '', 1000],
    ['ACME MEXICO SA DE CV', '900123456', '484', '', '', '', '', '1007', '4001', '', 500],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.contrapartes, 1);
  assert.deepStrictEqual(res.idsDivergentes, []);
  assert.deepStrictEqual(res.egresosDescartados, { filas: 0, monto: 0 });
  assert.strictEqual(res.monto, 1500);
});

test('el país en código numérico se traduce con la tabla del sistema', async () => {
  /* Antes solo se reconocía el 249 del archivo de referencia y cualquier otro
     contribuyente veía el número crudo en su informe. */
  const wb = conEncabezado([
    ['ACME MEXICO SA DE CV', '111', '484', '', 'VENTA', '', '', '1007', '4001', '', 1000],
  ]);
  const res = await parseExcelOperations(workbookToFakeFile(wb));
  assert.strictEqual(res.pais_vinc, 'MEXICO');
});

test('el 249 del formato de operaciones sigue leyéndose como Estados Unidos', async () => {
  const wb = conEncabezado([
    ['END GAME INTERACTIVE INC', '444444001', '249', '', 'VENTA', '', '', '1007', '4001', '', 1000],
  ]);
  const res = await parseExcelOperations(workbookToFakeFile(wb));
  assert.strictEqual(res.pais_vinc, 'ESTADOS UNIDOS');
});

test('el país escrito con letras se respeta tal cual', async () => {
  const wb = conEncabezado([
    ['VA SCALER INC', '111', 'Estados unidos', '', 'SERVICIOS', '', '', '1007', '4001', '', 1000],
  ]);
  const res = await parseExcelOperations(workbookToFakeFile(wb));
  assert.strictEqual(res.pais_vinc, 'Estados unidos');
});

test('un código de país desconocido no se inventa', async () => {
  /* Ver el número crudo delata que falta traducirlo; un país plausible y equivocado, no. */
  const wb = conEncabezado([
    ['RARA LTD', '111', '999', '', 'VENTA', '', '', '1007', '4001', '', 1000],
  ]);
  const res = await parseExcelOperations(workbookToFakeFile(wb));
  assert.strictEqual(res.pais_vinc, '999');
});

test('el tipo de operación en texto libre no se completa con un código inventado', async () => {
  /* El Excel de referencia de 2025 trae «VENTA SERVICIOS» con la columna «Cod» vacía. El
     parser devolvía «Otros servicios (07)» por defecto —el concepto de END GAME 2024— y ese
     código viajaba al informe de cualquier contribuyente que dejara la columna en blanco. */
  const wb = conEncabezado([
    ['END GAME INTERACTIVE INC', '444444001', '249', 'BELLEVUE', 'VENTA SERVICIOS', '', '', '1007', '4001', '', 3432402110],
  ]);
  const res = await parseExcelOperations(workbookToFakeFile(wb));
  assert.strictEqual(res.vinc_tipo, 'VENTA SERVICIOS');
});

test('la columna Cod diligenciada compone el tipo con su código a dos dígitos', async () => {
  /* Así el concepto queda como lo escribe el informe —«Otros servicios (07)»— sin añadir
     ningún campo nuevo al estudio: `conceptoDeOperacion` ya sabe leer el paréntesis. */
  const wb = conEncabezado([
    ['ACME LLC', '900123456', '249', 'MIAMI', 'Otros servicios', '7', '', '1007', '4001', '', 1000],
  ]);
  const res = await parseExcelOperations(workbookToFakeFile(wb));
  assert.strictEqual(res.vinc_tipo, 'Otros servicios (07)');
});

test('sin tipo de operación en ninguna fila el concepto queda vacío y no por defecto', async () => {
  /* Un hueco visible en la Tabla 1 se corrige; un «Otros servicios (07)» plausible y
     equivocado se radica. */
  const wb = conEncabezado([
    ['ACME LLC', '900123456', '249', 'MIAMI', '', '', '', '1007', '4001', '', 1000],
  ]);
  const res = await parseExcelOperations(workbookToFakeFile(wb));
  assert.strictEqual(res.vinc_tipo, null);
});

test('si el archivo tiene solo operaciones de egreso, se ingieren como primarias y se marca egreso true', async () => {
  const filas = [];
  for (let i = 0; i < 9; i++) filas.push(['(portada)']);
  filas.push(ENCABEZADO);
  filas.push(['2.', 'OPERACIONES DE EGRESO']);
  filas.push(['EGRESO SAS', '222', 'PANAMA', '', 'COMPRA', '31', '', '1001', '5088', '', 9999]);
  const wb = workbookConHoja('Op. Vinculados Economicos', filas);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.egreso, true, 'se reconoce que el archivo es de egreso');
  assert.strictEqual(res.monto, 9999, 'el egreso se sumó al no haber ingresos');
  assert.strictEqual(res.vinc, 'EGRESO SAS');
  assert.strictEqual(res.vinc_tipo, 'COMPRA (31)');
  assert.deepStrictEqual(res.egresosDescartados, { filas: 0, monto: 0 }, 'los egresos no se descartan');
});

/* ══════════════ 4. Información adicional (códigos DIAN 61 a 63) ══════════════ */

/* La sección tal como la trae el formato oficial: su propio encabezado, y las columnas de
   movimiento y saldo DELANTE de la del monto. Es lo que obliga a recalcular los índices por
   sección: con los de la sección de ingreso, la columna «Monto operación» de aquí cae donde
   está «Saldo». */
function hojaConSeccionAdicional(filasAdicionales) {
  const filas = [];
  for (let i = 0; i < 6; i++) filas.push(['(portada)']);
  filas.push(['1.', 'OPERACIONES DE INGRESO']);
  filas.push(['(encabezado abajo)']);
  filas.push([
    'Vinculado (razón social)', 'Número de Identificación fiscal del país de origen',
    'País de origen', 'Ciudad', 'Tipo de operación*', 'Cod', 'Formato', 'Concepto',
    'Monto operación',
  ]);
  filas.push(['ACME INC', '900123456', 'MEXICO', 'CDMX', 'Otros servicios', '07', '1007', '4001', 50000000]);
  filas.push(['']);
  filas.push(['4.', 'INFORMACIÓN ADICIONAL']);
  filas.push(['(SON LAS OPERACIONES REALIZADAS DURANTE EL AÑO)']);
  filas.push([
    'Vinculado (razón social)', 'Número de Identificación fiscal del país de origen',
    'País de origen', 'Ciudad', 'Tipo de operación*', 'Cod',
    'Movimiento Débito 2025', 'Movimiento crédito 2025', 'Saldo 2025', 'Monto operación 2025',
  ]);
  for (const f of filasAdicionales) filas.push(f);
  filas.push(['Tipos de Operacion según DIAN']);
  return workbookConHoja('Op. Vinculados Economicos', filas);
}

const PRESTAMO = ['ACME INC', '900123456', 'MEXICO', 'CDMX',
  'Préstamos con vinculados que no fueron reflejados en el Estado de Resultados', '61',
  0, 0, 999999999, 1800000000];
const REINTEGRO = ['ACME INC', '900123456', 'MEXICO', 'CDMX',
  'Reintegros o reembolsos de gastos con vinculados que no fueron reflejados en el Estado de Resultados', '62',
  0, 0, 111111111, 900000000];

test('se lee la sección «4. Información adicional» del formato', async () => {
  const res = await parseExcelOperations(workbookToFakeFile(hojaConSeccionAdicional([PRESTAMO])));

  assert.ok(res.operacionAdicional, 'no se leyó la sección de información adicional');
  assert.strictEqual(res.operacionAdicional.filas.length, 1);
  assert.strictEqual(res.operacionAdicional.filas[0].vinculado, 'ACME INC');
  assert.strictEqual(res.operacionAdicional.filas[0].monto, 1800000000);
  assert.ok(res.operacionAdicional.filas[0].tipo.includes('(61)'),
    'el código DIAN no se pegó al tipo: ' + res.operacionAdicional.filas[0].tipo);
});

test('el monto adicional sale de «Monto operación» y no de «Saldo»', async () => {
  /* Es la razón de que cada sección calcule sus propios índices: la de información adicional
     lleva «Movimiento Débito | Movimiento crédito | Saldo | Monto operación», y con los
     índices de la sección de ingreso el monto caía en la columna del saldo. Publicar el
     saldo donde va el monto en un documento que se radica ante la DIAN es peor que no leer
     la sección. */
  const res = await parseExcelOperations(workbookToFakeFile(hojaConSeccionAdicional([PRESTAMO])));
  assert.strictEqual(res.operacionAdicional.monto, 1800000000);
  assert.notStrictEqual(res.operacionAdicional.monto, 999999999, 'se leyó el saldo por el monto');
});

test('el total de la información adicional es la suma de sus filas', async () => {
  const res = await parseExcelOperations(
    workbookToFakeFile(hojaConSeccionAdicional([PRESTAMO, REINTEGRO])));
  assert.strictEqual(res.operacionAdicional.filas.length, 2);
  assert.strictEqual(res.operacionAdicional.monto, 2700000000);
});

test('la información adicional no se suma al monto de la operación analizada', async () => {
  /* Los códigos 61 a 63 son operaciones que NO se reflejan en el Estado de Resultados, así
     que no entran en el monto que sustenta el rango ni en el que declara la Tabla 3. */
  const res = await parseExcelOperations(
    workbookToFakeFile(hojaConSeccionAdicional([PRESTAMO, REINTEGRO])));
  assert.strictEqual(res.t_s, 50000000, 'la información adicional se coló en el monto analizado');
  assert.strictEqual(res.monto_operacion, 50000000);
  assert.strictEqual(res.rows.length, 1, 'una fila adicional se contó como operación del estudio');
});

test('un formato sin información adicional la deja en null, no en cero', async () => {
  /* Es lo que distingue «este archivo no declaró información adicional» de «la declaró en
     cero», y de eso depende que el informe publique o no una tabla más. */
  const res = await parseExcelOperations(workbookToFakeFile(hojaConSeccionAdicional([])));
  assert.strictEqual(res.operacionAdicional, null);
});

test('las filas de la sección adicional sin monto no cuentan', async () => {
  const vacia = ['ACME INC', '900123456', 'MEXICO', 'CDMX', 'Préstamos', '61', 0, 0, 5000, ''];
  const res = await parseExcelOperations(
    workbookToFakeFile(hojaConSeccionAdicional([PRESTAMO, vacia])));
  assert.strictEqual(res.operacionAdicional.filas.length, 1);
  assert.strictEqual(res.operacionAdicional.monto, 1800000000);
});

/* ══════════════ Hojas de préstamo (excelPrestamosParser.js) ══════════════ */

test('una hoja de préstamos con formato genérico (no el propio de 18 columnas) no se lee como vinculados ni como préstamos', async () => {
  // Antes de este cambio, esta hoja se leía con el formato genérico por contener "Vinculados"
  // en el nombre. Ahora se enruta a parseHojaPrestamos, que no encuentra su fila de
  // encabezados ("crédito" + "razón social") en este formato y devuelve nada.
  const wb = conEncabezadoEnHoja('Op. Prestamos Vinculados Econom', [
    ['ACME PRESTAMOS SAS', '900123456', 'MEXICO', '', 'INTERESES', '', '', '1007', '4001', '', 700000],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.vinc, null, 'ya no debe leerse con el formato genérico de vinculados');
  assert.strictEqual(res.prestamos, null, 'el formato de esta hoja no es el de préstamos, así que tampoco hay filas de préstamo');
});

test('una hoja real de préstamos alimenta res.prestamos y no res.vinc/res.monto', async () => {
  const filas = [];
  for (let i = 0; i < 6; i++) filas.push(['']);
  filas.push([
    'Crédito', 'Razón Social de quien otorga el préstamo', 'Razón Social de quien recibe el préstamo',
    'Fuente de los recursos', 'Fecha original en la que se pactó', 'Valor del desembolso en la moneda pactada',
    'Moneda pactada', 'No. de desembolsos', 'Fecha de desembolso', 'Valor en COP en la fecha de desembolso',
    'Valor en COP del saldo al 31 de diciembre de 2025',
    'Monto de intereses causados o recibidos durante el FY 2025 (Moneda pactada)',
    'Monto de intereses causados o recibidos durante el FY 2025 (COP)', 'Plazo',
    'El préstamo fue renovado', 'El préstamo fue cancelado', 'Tasa de interés EFECTIVA ANUAL',
    'Tasa de interés pactada', 'Periodicidad',
  ]);
  filas.push([1, 'Inversiones San Jeronimo SpA', 'Autoland SAS', '', 44131, 3000000, 'USD', 1, 44131, 10431000000, 13227449999.999998, 138470, 579346941, 'No definido', '', '', '4,540% Efectivo Anual', '', '']);
  const wb = workbookConHoja('Op. Prestamos Vinculados Econom', filas);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.prestamos.length, 1);
  assert.strictEqual(res.prestamos[0].otorga, 'Inversiones San Jeronimo SpA');
  assert.strictEqual(res.prestamos[0].fechaPacto, '2020-10-27');
  assert.strictEqual(res.prestamos[0].esParaisoFiscal, false);
  assert.strictEqual(res.vinc, null, 'los préstamos no alimentan el vinculado del formato genérico');
  assert.strictEqual(res.monto, null, 'los préstamos no alimentan el monto de operación del formato genérico');
});

test('una hoja "Op. Prestamos Paraisos Fiscales" marca esParaisoFiscal en sus filas', async () => {
  const filas = [];
  for (let i = 0; i < 6; i++) filas.push(['']);
  filas.push([
    'Crédito', 'Razón Social de quien otorga el préstamo', 'Razón Social de quien recibe el préstamo',
    'Fuente de los recursos', 'Fecha original en la que se pactó', 'Valor del desembolso en la moneda pactada',
    'Moneda pactada', 'No. de desembolsos', 'Fecha de desembolso', 'Valor en COP en la fecha de desembolso',
    'Valor en COP del saldo al 31 de diciembre de 2025',
    'Monto de intereses causados o recibidos durante el FY 2025 (Moneda pactada)',
    'Monto de intereses causados o recibidos durante el FY 2025 (COP)', 'Plazo',
    'El préstamo fue renovado', 'El préstamo fue cancelado', 'Tasa de interés EFECTIVA ANUAL',
    'Tasa de interés pactada', 'Periodicidad',
  ]);
  filas.push([1, 'Offshore Holdings Ltd', 'Autoland SAS', '', 44131, 1000000, 'USD', 1, 44131, 3477000000, 3477000000, 10000, 34770000, 'No definido', '', '', '5,000% Efectivo Anual', '', '']);
  const wb = workbookConHoja('Op. Prestamos Paraisos Fiscales', filas);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.prestamos.length, 1);
  assert.strictEqual(res.prestamos[0].esParaisoFiscal, true);
});

test('sin ninguna hoja de préstamos, res.prestamos es null', async () => {
  const wb = workbookConHoja('Hoja1', [['nada aquí']]);
  const res = await parseExcelOperations(workbookToFakeFile(wb));
  assert.strictEqual(res.prestamos, null);
});

const ENCABEZADO_PRESTAMO = [
  'Crédito', 'Razón Social de quien otorga el préstamo', 'Razón Social de quien recibe el préstamo',
  'Fuente de los recursos', 'Fecha original en la que se pactó', 'Valor del desembolso en la moneda pactada',
  'Moneda pactada', 'No. de desembolsos', 'Fecha de desembolso', 'Valor en COP en la fecha de desembolso',
  'Valor en COP del saldo al 31 de diciembre de 2025',
  'Monto de intereses causados o recibidos durante el FY 2025 (Moneda pactada)',
  'Monto de intereses causados o recibidos durante el FY 2025 (COP)', 'Plazo',
  'El préstamo fue renovado', 'El préstamo fue cancelado', 'Tasa de interés EFECTIVA ANUAL',
  'Tasa de interés pactada', 'Periodicidad',
];

test('con hoja de préstamos, el vinculado y el monto genéricos se restringen a la contraparte del préstamo', async () => {
  /* Caso real (Autoland, reportado el 2026-11-26): la hoja "Op. Vinculados Economicos"
     trae TRES filas de dos vinculados distintos —BRUNO FRITSCH SA (dos contratos de
     servicios) e INVERSIONES SAN JERONIMO LTDA (los intereses del préstamo que este
     estudio analiza)—. El estudio es de tipo préstamo y la hoja de préstamos identifica
     a "Inversiones San Jeronimo SpA" (mismo vinculado, con la forma jurídica escrita
     distinto) como la contraparte real. Sin este filtro, `mainVinculado` se quedaba con
     la primera fila del archivo (Bruno Fritsch, un cliente ajeno al préstamo) y el monto
     con la suma de las tres, muy por encima de los intereses reales. */
  const wb = conEncabezado([
    ['BRUNO  FRITSCH  SA', '84807200', 'CHILE', 'SANTIAGO', 'CONTRATO DE PRESTACION DE SERIVICIOS TECNOLOGIA', '', '', '1001', '5004', '', 1875365406],
    ['BRUNO  FRITSCH  SA', '84807200', 'CHILE', 'SANTIAGO', 'CONTRATO DE ASESORIA TECNICA', '', '', '1001', '5002', '', 99300000],
    ['INVERSIONES SAN JERONIMO LTDA', '76421180', 'CHILE', 'SANTIAGO', 'INTERESES', '', '', '1001', '5006', '', 2370840142],
  ]);

  const filasPrestamo = [];
  for (let i = 0; i < 6; i++) filasPrestamo.push(['']);
  filasPrestamo.push(ENCABEZADO_PRESTAMO);
  filasPrestamo.push([1, 'Inversiones San Jeronimo SpA', 'Autoland SAS', '', 44131, 3000000, 'USD', 1, 44131, 10431000000, 13227449999.999998, 138470, 579346941, 'No definido', '', '', '4,540% Efectivo Anual', '', '']);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filasPrestamo), 'Op. Prestamos Vinculados Econom');

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.vinc, 'INVERSIONES SAN JERONIMO LTDA');
  assert.strictEqual(res.vinc_id, '76421180');
  assert.strictEqual(res.pais_vinc, 'CHILE');
  assert.strictEqual(res.monto, 2370840142);
  assert.strictEqual(res.rows.length, 1);
  assert.strictEqual(res.contrapartes, 1);
});

test('sin hoja de préstamos, el vinculado y el monto genéricos NO se restringen (no hay con qué comparar)', async () => {
  const wb = conEncabezado([
    ['BRUNO  FRITSCH  SA', '84807200', 'CHILE', 'SANTIAGO', 'SERVICIOS', '', '', '1001', '5004', '', 1875365406],
    ['INVERSIONES SAN JERONIMO LTDA', '76421180', 'CHILE', 'SANTIAGO', 'INTERESES', '', '', '1001', '5006', '', 2370840142],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.vinc, 'BRUNO  FRITSCH  SA', 'sin hoja de préstamos, sigue la primera fila como hasta ahora');
  assert.strictEqual(res.monto, 1875365406 + 2370840142, 'sin hoja de préstamos, sigue sumando todo como hasta ahora');
});

/* ══════════════ operacionesCandidatas: ingreso y egreso sin descartar ninguno ══════════════ */

test('operacionesCandidatas trae los tipos de ingreso y de egreso agrupados, sin descartar el egreso', async () => {
  /* Caso real (Centros de Negocios Ofimio SAS, reportado 2026-12-01): el mismo vinculado
     trae una fila de ingreso (Arrendamientos, 24.999.986) y dos de egreso (Otros servicios
     4.389.217.235, Otros egresos 12.430.688). `rows`/`monto` siguen con la prioridad de
     siempre (ingreso gana), pero `operacionesCandidatas` debe traer los TRES tipos para que
     quien decide el umbral (`seleccionOperacionUmbral.js`) los vea todos. */
  const filas = [];
  for (let i = 0; i < 9; i++) filas.push(['(portada)']);
  filas.push(ENCABEZADO);
  filas.push(['3S LATAM SCIENTIFIC SOFTWARE SHOP LATIN AMERICA INC', '611582039', 'USA', 'Miami', 'Arrendamientos', '14', '', '1007', '4001', '', 24999986]);
  filas.push(['2.', 'OPERACIONES DE EGRESO']);
  filas.push(['3S LATAM SCIENTIFIC SOFTWARE SHOP LATIN AMERICA INC', '611582039', 'USA', 'Miami', 'Otros servicios', '36', '', '1001', '5007', '', 4389217235]);
  filas.push(['3S LATAM SCIENTIFIC SOFTWARE SHOP LATIN AMERICA INC', '611582039', 'USA', 'Miami', 'Otros egresos', '58', '', '1001', '5016', '', 12430688]);
  const wb = workbookConHoja('Op. Vinculados Economicos', filas);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.operacionesCandidatas.length, 3);
  const porTipo = Object.fromEntries(res.operacionesCandidatas.map(c => [c.tipo, c]));
  assert.strictEqual(porTipo['Arrendamientos (14)'].clase, 'ingreso');
  assert.strictEqual(porTipo['Arrendamientos (14)'].monto, 24999986);
  assert.strictEqual(porTipo['Otros servicios (36)'].clase, 'egreso');
  assert.strictEqual(porTipo['Otros servicios (36)'].monto, 4389217235);
  assert.strictEqual(porTipo['Otros egresos (58)'].clase, 'egreso');
  assert.strictEqual(porTipo['Otros egresos (58)'].monto, 12430688);
  assert.strictEqual(porTipo['Otros servicios (36)'].vinc, '3S LATAM SCIENTIFIC SOFTWARE SHOP LATIN AMERICA INC');
});

test('operacionesCandidatas suma varias filas del mismo tipo y clase', async () => {
  const wb = conEncabezado([
    ['ACME LLC', '900123456', '249', 'MIAMI', 'Otros servicios', '7', '', '1007', '4001', '', 1000],
    ['ACME LLC', '900123456', '249', 'MIAMI', 'Otros servicios', '7', '', '1007', '4001', '', 500],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.operacionesCandidatas.length, 1);
  assert.strictEqual(res.operacionesCandidatas[0].monto, 1500);
});

test('operacionesCandidatas marca esParaisoFiscal cuando la fila viene de una hoja de paraísos', async () => {
  const wb = conEncabezadoEnHoja('Op. Paraisos Fiscales', [
    ['OFFSHORE LTD', '111', 'PANAMA', '', 'Otros servicios', '36', '', '1001', '5007', '', 600000000],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.operacionesCandidatas.length, 1);
  assert.strictEqual(res.operacionesCandidatas[0].esParaisoFiscal, true);
});

test('operacionesCandidatas no marca esParaisoFiscal para la hoja genérica de vinculados', async () => {
  const wb = conEncabezado([
    ['ACME LLC', '900123456', '249', 'MIAMI', 'Otros servicios', '7', '', '1007', '4001', '', 1000],
  ]);

  const res = await parseExcelOperations(workbookToFakeFile(wb));

  assert.strictEqual(res.operacionesCandidatas[0].esParaisoFiscal, false);
});
