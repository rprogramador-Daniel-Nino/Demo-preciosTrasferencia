const { test } = require('node:test');
const assert = require('node:assert');
const {
  GRUPOS, TOPE_CAMBIOS, TOPE_CADENA, extraerEstadoClave, diferenciar,
} = require('./auditoriaEstudio');

/* Atajo: compara dos documentos de estudio de punta a punta. */
function comparar(antes, despues) {
  return diferenciar(extraerEstadoClave(antes), extraerEstadoClave(despues));
}

/* Recorre recursivamente un valor y devuelve la ruta del primer `undefined` (o null si no hay). */
function buscarUndefined(valor, ruta = 'raiz') {
  if (valor === undefined) return ruta;
  if (Array.isArray(valor)) {
    for (let i = 0; i < valor.length; i += 1) {
      const r = buscarUndefined(valor[i], `${ruta}[${i}]`);
      if (r) return r;
    }
  } else if (valor !== null && typeof valor === 'object') {
    for (const k of Object.keys(valor)) {
      const r = buscarUndefined(valor[k], `${ruta}.${k}`);
      if (r) return r;
    }
  }
  return null;
}

test('las constantes publicadas son las del contrato', () => {
  assert.strictEqual(TOPE_CAMBIOS, 50);
  assert.strictEqual(TOPE_CADENA, 200);
  assert.deepStrictEqual(GRUPOS, {
    contribuyente: 'Contribuyente',
    operaciones: 'Operaciones',
    eeff: 'Estados financieros',
    comparables: 'Comparables',
    estado: 'Estado del estudio',
  });
});

test('un cambio de t_s produce un Cambio escalar con etiqueta, grupo "Estados financieros", antes y despues', () => {
  const { cambios, otrosCampos, truncado } = comparar({ t_s: 1000 }, { t_s: 1500 });
  assert.deepStrictEqual(cambios, [{
    campo: 't_s',
    etiqueta: 'Ingresos operacionales',
    grupo: 'Estados financieros',
    tipo: 'escalar',
    antes: 1000,
    despues: 1500,
  }]);
  assert.deepStrictEqual(otrosCampos, []);
  assert.strictEqual(truncado, false);
});

test("'7.37' y 7.37 no son un cambio; '' , null y ausente tampoco", () => {
  assert.deepStrictEqual(comparar({ t_s: '7.37' }, { t_s: 7.37 }).cambios, []);
  assert.deepStrictEqual(comparar({ t_s: 7.37 }, { t_s: '7.37' }).cambios, []);
  assert.deepStrictEqual(comparar({ ent: '' }, { ent: null }).cambios, []);
  assert.deepStrictEqual(comparar({ ent: null }, {}).cambios, []);
  assert.deepStrictEqual(comparar({}, { ent: '' }).cambios, []);
  assert.deepStrictEqual(comparar({ ent: '  ' }, {}).cambios, []);
  /* Y cuando sí cambia, el valor registrado es el original, no el normalizado. */
  const { cambios } = comparar({ t_s: '7.37' }, { t_s: '8.10' });
  assert.strictEqual(cambios[0].antes, '7.37');
  assert.strictEqual(cambios[0].despues, '8.10');
  /* Pasar de vacío a un valor es un cambio con antes null. */
  const nuevo = comparar({}, { ent: 'ACME SAS' }).cambios[0];
  assert.strictEqual(nuevo.antes, null);
  assert.strictEqual(nuevo.despues, 'ACME SAS');
  assert.strictEqual(nuevo.grupo, 'Contribuyente');
});

test('los campos con prefijo t_ son clave sin estar listados uno a uno', () => {
  const { cambios, otrosCampos } = comparar(
    { t_ar: 10, t_cash: 5, t_inventado_manana: 1 },
    { t_ar: 20, t_cash: 5, t_inventado_manana: 2 },
  );
  const porCampo = Object.fromEntries(cambios.map((c) => [c.campo, c]));
  assert.strictEqual(porCampo.t_ar.etiqueta, 'Cuentas por cobrar');
  assert.strictEqual(porCampo.t_ar.grupo, 'Estados financieros');
  /* Sin rótulo conocido, la etiqueta es el propio nombre. */
  assert.strictEqual(porCampo.t_inventado_manana.etiqueta, 't_inventado_manana');
  assert.strictEqual(porCampo.t_cash, undefined);
  assert.deepStrictEqual(otrosCampos, []);
});

test('t_activos_detalle, t_lecturaSegmentacion y t_camposAMano son opacos: solo "modificado"', () => {
  const { cambios } = comparar(
    { t_activos_detalle: [{ n: 'a', v: 1 }], t_lecturaSegmentacion: { x: 1 }, t_camposAMano: ['t_s'] },
    { t_activos_detalle: [{ n: 'a', v: 2 }], t_lecturaSegmentacion: { x: 2 }, t_camposAMano: ['t_s', 't_c'] },
  );
  assert.strictEqual(cambios.length, 3);
  cambios.forEach((c) => {
    assert.strictEqual(c.tipo, 'opaco');
    assert.strictEqual(c.antes, null);
    assert.strictEqual(c.despues, null);
    assert.strictEqual(c.grupo, 'Estados financieros');
  });
});

test('gastoIA y _estudioId no generan cambios ni otrosCampos', () => {
  const r = comparar(
    { gastoIA: { total: 1 }, _estudioId: 'a', iaMatch: { a: 1 }, universo: [1], eeffImages: ['x'] },
    { gastoIA: { total: 99 }, _estudioId: 'b', iaMatch: { a: 2 }, universo: [1, 2], eeffImages: ['y'] },
  );
  assert.deepStrictEqual(r, { cambios: [], otrosCampos: [], truncado: false });
});

test('un campo fuera del catálogo que cambia aparece solo por nombre en otrosCampos, sin valores', () => {
  const r = comparar(
    { campoNuevo: 'secreto viejo', otro: 1, ent: 'A' },
    { campoNuevo: 'secreto nuevo', otro: 1, ent: 'A', apareceDeRepente: { a: 1 } },
  );
  assert.deepStrictEqual(r.cambios, []);
  assert.deepStrictEqual(r.otrosCampos, ['apareceDeRepente', 'campoNuevo']);
  assert.ok(!JSON.stringify(r).includes('secreto'));
});

test('comparables: altas y bajas por nameKey (o nombre normalizado si no hay nameKey), y modificadas cuando cambian s, c, op o amb', () => {
  const antes = {
    comparables: [
      { name: 'Alfa Inc.', nameKey: 'ALFA', op: 0.1, s: 100, c: 80, amb: false },
      { name: 'Beta Corp', op: 0.2, s: 200, c: 150, amb: false },
      { name: 'Gamma Ltd', nameKey: 'GAMMA', op: 0.3, s: 300, c: 250, amb: false },
    ],
  };
  const despues = {
    comparables: [
      /* Alfa cambia s y amb; se compara por nameKey aunque el nombre visible varíe. */
      { name: 'Alfa Incorporated', nameKey: 'ALFA', op: 0.1, s: 110, c: 80, amb: true },
      /* Beta no trae nameKey: se identifica por el nombre normalizado, y cambia op y c. */
      { name: 'BETA, corp', op: '0.25', s: 200, c: 160, amb: false },
      /* Gamma se fue; Delta entró. */
      { name: 'Delta SA', nameKey: 'DELTA', op: 0.4, s: 400, c: 350, amb: false },
    ],
  };
  const { cambios, otrosCampos } = comparar(antes, despues);
  assert.deepStrictEqual(otrosCampos, []);
  assert.strictEqual(cambios.length, 1);
  const c = cambios[0];
  assert.strictEqual(c.campo, 'comparables');
  assert.strictEqual(c.tipo, 'lista');
  assert.strictEqual(c.grupo, 'Comparables');
  assert.deepStrictEqual(c.altas, ['Delta SA']);
  assert.deepStrictEqual(c.bajas, ['Gamma Ltd']);
  const mods = c.modificadas.map((m) => `${m.id}|${m.subcampo}|${m.antes}|${m.despues}`).sort();
  assert.deepStrictEqual(mods, [
    'Alfa Incorporated|amb|null|true',
    'Alfa Incorporated|s|100|110',
    'BETA, corp|c|150|160',
    'BETA, corp|op|0.2|0.25',
  ]);
  assert.strictEqual(c.antes, null);
  assert.strictEqual(c.despues, null);
});

test('comparables: reordenar la lista o cambiar solo el nombre visible no es un cambio', () => {
  const a = [
    { name: 'Alfa', nameKey: 'ALFA', op: 1, s: 1, c: 1, amb: false },
    { name: 'Beta', nameKey: 'BETA', op: 2, s: 2, c: 2, amb: false },
  ];
  const d = [
    { name: 'Beta SA', nameKey: 'BETA', op: 2, s: 2, c: 2, amb: false },
    { name: 'Alfa', nameKey: 'ALFA', op: 1, s: 1, c: 1, amb: false },
  ];
  assert.deepStrictEqual(comparar({ comparables: a }, { comparables: d }).cambios, []);
});

test('prestamos se compara por posición y subcampo', () => {
  const antes = {
    prestamos: [
      { otorga: 'A', recibe: 'B', tasaEA: '4%', valorDesembolsoMoneda: 1000 },
      { otorga: 'C', recibe: 'D', tasaEA: '5%', valorDesembolsoMoneda: 2000 },
    ],
  };
  const despues = {
    prestamos: [
      { otorga: 'A', recibe: 'B', tasaEA: '4.5%', valorDesembolsoMoneda: '1000' },
      { otorga: 'C', recibe: 'D', tasaEA: '5%', valorDesembolsoMoneda: 2000 },
      { otorga: 'E', recibe: 'F', tasaEA: '6%', valorDesembolsoMoneda: 3000 },
    ],
  };
  const { cambios } = comparar(antes, despues);
  assert.strictEqual(cambios.length, 1);
  const c = cambios[0];
  assert.strictEqual(c.campo, 'prestamos');
  assert.strictEqual(c.tipo, 'lista');
  assert.strictEqual(c.grupo, 'Operaciones');
  assert.deepStrictEqual(c.modificadas, [
    { id: 'Fila 1', subcampo: 'tasaEA', antes: '4%', despues: '4.5%' },
  ]);
  assert.deepStrictEqual(c.altas, ['Fila 3']);
  assert.deepStrictEqual(c.bajas, []);

  const quitado = comparar(antes, { prestamos: [antes.prestamos[0]] }).cambios[0];
  assert.deepStrictEqual(quitado.bajas, ['Fila 2']);
});

test('operacionAdicional: el monto es un escalar y las filas se comparan por posición', () => {
  const { cambios } = comparar(
    { operacionAdicional: { monto: 100, filas: [{ concepto: 'x', valor: 1 }] } },
    { operacionAdicional: { monto: 200, filas: [{ concepto: 'x', valor: 2 }] } },
  );
  const porCampo = Object.fromEntries(cambios.map((c) => [c.campo, c]));
  assert.strictEqual(porCampo['operacionAdicional.monto'].tipo, 'escalar');
  assert.strictEqual(porCampo['operacionAdicional.monto'].antes, 100);
  assert.strictEqual(porCampo['operacionAdicional.monto'].despues, 200);
  assert.strictEqual(porCampo['operacionAdicional.filas'].tipo, 'lista');
  assert.deepStrictEqual(porCampo['operacionAdicional.filas'].modificadas, [
    { id: 'Fila 1', subcampo: 'valor', antes: 1, despues: 2 },
  ]);
  assert.strictEqual(porCampo['operacionAdicional.monto'].grupo, 'Operaciones');
});

test('criteriosScreening y motorConfig producen un Cambio por clave, con campo "motorConfig.<clave>"', () => {
  const { cambios, otrosCampos } = comparar(
    {
      motorConfig: { nTarget: 12, holding: 'excluir', alternativa: 1 },
      criteriosScreening: [
        { conector: 'Y', etiqueta: 'Industry', valor: 'Software' },
        { conector: 'Y', etiqueta: 'Country', valor: 'US' },
      ],
    },
    {
      motorConfig: { nTarget: 15, holding: 'excluir', alternativa: 1, nuevaOpcion: true },
      criteriosScreening: [
        { conector: 'Y', etiqueta: 'Industry', valor: 'Hardware' },
        { conector: 'Y', etiqueta: 'Country', valor: 'US' },
      ],
    },
  );
  assert.deepStrictEqual(otrosCampos, []);
  const porCampo = Object.fromEntries(cambios.map((c) => [c.campo, c]));
  assert.deepStrictEqual(Object.keys(porCampo).sort(), [
    'criteriosScreening.Industry', 'motorConfig.nTarget', 'motorConfig.nuevaOpcion',
  ]);
  assert.strictEqual(porCampo['motorConfig.nTarget'].tipo, 'escalar');
  assert.strictEqual(porCampo['motorConfig.nTarget'].antes, 12);
  assert.strictEqual(porCampo['motorConfig.nTarget'].despues, 15);
  assert.strictEqual(porCampo['motorConfig.nTarget'].grupo, 'Comparables');
  assert.strictEqual(porCampo['motorConfig.nuevaOpcion'].antes, null);
  assert.strictEqual(porCampo['motorConfig.nuevaOpcion'].despues, true);
  assert.strictEqual(porCampo['criteriosScreening.Industry'].antes, 'Y: Software');
  assert.strictEqual(porCampo['criteriosScreening.Industry'].despues, 'Y: Hardware');
});

test('sintesisContratos y otros textos largos salen tipo "opaco" sin antes/despues', () => {
  const largo = 'x'.repeat(500);
  const { cambios } = comparar(
    { sintesisContratos: 'texto viejo', objeto: `${largo}A` },
    { sintesisContratos: 'texto nuevo', objeto: `${largo}B` },
  );
  const porCampo = Object.fromEntries(cambios.map((c) => [c.campo, c]));
  assert.strictEqual(porCampo.sintesisContratos.tipo, 'opaco');
  assert.strictEqual(porCampo.sintesisContratos.antes, null);
  assert.strictEqual(porCampo.sintesisContratos.despues, null);
  /* Un texto que solo cambió después del carácter 200 quedaría "antes X, después X": opaco. */
  assert.strictEqual(porCampo.objeto.tipo, 'opaco');
  assert.strictEqual(porCampo.objeto.antes, null);
  assert.strictEqual(porCampo.objeto.despues, null);
});

test('ningun valor del resultado es undefined', () => {
  const antes = {
    ent: undefined,
    t_s: undefined,
    prestamos: [{ a: undefined, b: 1 }],
    comparables: [{ name: 'A' }, { nameKey: 'K' }, {}],
    motorConfig: { x: undefined, y: 1 },
    criteriosScreening: [{ etiqueta: 'e' }, { valor: 'v' }, 'suelto'],
    operacionAdicional: { filas: [{ q: undefined }] },
    raro: undefined,
  };
  const despues = {
    ent: 'X',
    t_s: NaN,
    prestamos: [{ a: 1, b: undefined }, { c: 2 }],
    comparables: [{ name: 'A', s: 1 }, { nameKey: 'K', amb: undefined }, { op: 3 }],
    motorConfig: { x: 2, y: undefined },
    criteriosScreening: [{ etiqueta: 'e', valor: 'nuevo' }, { valor: 'v2' }, 'suelto2'],
    operacionAdicional: { monto: 5, filas: [{ q: 1 }] },
    raro: { z: undefined, w: [1] },
  };
  const estadoA = extraerEstadoClave(antes);
  const estadoD = extraerEstadoClave(despues);
  assert.strictEqual(buscarUndefined(estadoA), null);
  assert.strictEqual(buscarUndefined(estadoD), null);
  assert.strictEqual(buscarUndefined(diferenciar(estadoA, estadoD)), null);
  assert.strictEqual(buscarUndefined(diferenciar(estadoD, estadoA)), null);
  assert.strictEqual(buscarUndefined(diferenciar(extraerEstadoClave(null), estadoD)), null);
  /* Y la foto sobrevive a un viaje por JSON (Firestore) sin cambiar de forma. */
  assert.deepStrictEqual(JSON.parse(JSON.stringify(estadoD)), estadoD);
});

test('mas de 50 cambios: se devuelven 50 y truncado es true; las cadenas se recortan a 200', () => {
  const antes = {};
  const despues = {};
  for (let i = 0; i < 60; i += 1) {
    antes[`t_rubro${String(i).padStart(2, '0')}`] = 1;
    despues[`t_rubro${String(i).padStart(2, '0')}`] = 2;
  }
  const r = comparar(antes, despues);
  assert.strictEqual(r.cambios.length, TOPE_CAMBIOS);
  assert.strictEqual(r.truncado, true);

  const recortado = comparar({ ent: 'a'.repeat(300) }, { ent: 'b'.repeat(300) });
  assert.strictEqual(recortado.cambios[0].antes.length, TOPE_CADENA);
  assert.strictEqual(recortado.cambios[0].despues.length, TOPE_CADENA);
  assert.strictEqual(recortado.truncado, false);

  /* Una lista con más de 50 altas también se acota y marca el evento. */
  const muchas = Array.from({ length: 80 }, (_, i) => ({ name: `Empresa ${i}`, nameKey: `E${i}`, s: i }));
  const lista = comparar({}, { comparables: muchas });
  assert.strictEqual(lista.cambios[0].altas.length, TOPE_CAMBIOS);
  assert.strictEqual(lista.truncado, true);
});

test('datos iguales producen cambios [] y otrosCampos []', () => {
  const datos = {
    ent: 'ACME', nit: '900123456', t_s: 100, t_activos_detalle: [{ a: 1 }],
    comparables: [{ name: 'A', nameKey: 'A', op: 1, s: 1, c: 1, amb: false }],
    prestamos: [{ a: 1 }], motorConfig: { nTarget: 12 }, campoNuevo: 'x', gastoIA: { n: 1 },
  };
  assert.deepStrictEqual(comparar(datos, JSON.parse(JSON.stringify(datos))), {
    cambios: [], otrosCampos: [], truncado: false,
  });
  assert.deepStrictEqual(comparar({}, {}), { cambios: [], otrosCampos: [], truncado: false });
  assert.deepStrictEqual(comparar(null, undefined), { cambios: [], otrosCampos: [], truncado: false });
});

test('la foto trae version, valores y huellas, y las huellas son de 12 hex', () => {
  const e = extraerEstadoClave({ t_s: 5, campoNuevo: 'x', gastoIA: 1 });
  assert.strictEqual(e.v, 1);
  assert.deepStrictEqual(e.valores, { t_s: 5 });
  assert.deepStrictEqual(Object.keys(e.huellas).sort(), ['campoNuevo', 't_s']);
  Object.values(e.huellas).forEach((h) => assert.match(h, /^[0-9a-f]{12}$/));
});

test('los campos de estado se registran con su grupo', () => {
  const { cambios } = comparar(
    { etapaMaxima: 3, finalizado: false },
    { etapaMaxima: 4, finalizado: true },
  );
  assert.deepStrictEqual(cambios.map((c) => [c.campo, c.grupo, c.antes, c.despues]), [
    ['etapaMaxima', 'Estado del estudio', 3, 4],
    ['finalizado', 'Estado del estudio', null, true],
  ]);
});

test("los ceros a la izquierda cuentan: '0111' y '111' son distintos; ' 7.37 ' y 7.37 no", () => {
  /* NIT, CIIU e identificaciones son códigos: el cero inicial es parte del dato. */
  const ciiu = comparar({ ciiu: '0111' }, { ciiu: '111' }).cambios;
  assert.strictEqual(ciiu.length, 1);
  assert.strictEqual(ciiu[0].antes, '0111');
  assert.strictEqual(ciiu[0].despues, '111');
  assert.strictEqual(comparar({ nit: '0900123' }, { nit: 900123 }).cambios.length, 1);
  assert.strictEqual(comparar({ vinc_id: '-007' }, { vinc_id: '-7' }).cambios.length, 1);
  assert.strictEqual(comparar({ ciiu: '0111' }, { ciiu: ' 0111 ' }).cambios.length, 0);
  /* '0.x' sigue siendo una cantidad, y el cero solo también. */
  assert.deepStrictEqual(comparar({ t_s: '0.50' }, { t_s: 0.5 }).cambios, []);
  assert.deepStrictEqual(comparar({ t_s: '0' }, { t_s: 0 }).cambios, []);
  /* Los espacios alrededor de un número no son un cambio. */
  assert.deepStrictEqual(comparar({ t_s: ' 7.37 ' }, { t_s: 7.37 }).cambios, []);
  assert.deepStrictEqual(comparar({ t_s: 7.37 }, { t_s: ' 7.37 ' }).cambios, []);
});

test('false equivale a ausente: finalizado ausente -> false no es un cambio; false -> true sí', () => {
  assert.deepStrictEqual(comparar({}, { finalizado: false }).cambios, []);
  assert.deepStrictEqual(comparar({ finalizado: false }, {}).cambios, []);
  assert.deepStrictEqual(comparar({ finalizado: null }, { finalizado: false }).cambios, []);
  const enciende = comparar({ finalizado: false }, { finalizado: true }).cambios;
  assert.strictEqual(enciende.length, 1);
  assert.strictEqual(enciende[0].antes, null);
  assert.strictEqual(enciende[0].despues, true);
  const apaga = comparar({ finalizado: true }, { finalizado: false }).cambios;
  assert.strictEqual(apaga.length, 1);
  assert.strictEqual(apaga[0].antes, true);
  assert.strictEqual(apaga[0].despues, null);
  /* Cualquier escalar, incluido uno dentro de un objeto. */
  assert.deepStrictEqual(comparar({ useadj: false }, { useadj: undefined }).cambios, []);
  assert.deepStrictEqual(comparar({ motorConfig: { a: false } }, { motorConfig: {} }).cambios, []);
  /* `amb` en una comparable: ausente y false son lo mismo; false -> true es una modificada. */
  const base = { name: 'A', nameKey: 'A', op: 1, s: 1, c: 1 };
  assert.deepStrictEqual(
    comparar({ comparables: [{ ...base }] }, { comparables: [{ ...base, amb: false }] }).cambios,
    [],
  );
  const mod = comparar(
    { comparables: [{ ...base, amb: false }] },
    { comparables: [{ ...base, amb: true }] },
  ).cambios[0];
  assert.deepStrictEqual(mod.modificadas, [{ id: 'A', subcampo: 'amb', antes: null, despues: true }]);
});

test('los nombres y etiquetas que vienen de entrada del usuario se acotan a 200', () => {
  const larga = 'E'.repeat(300);
  const r = comparar(
    { criteriosScreening: [{ conector: 'Y', etiqueta: larga, valor: 'a' }], [`campo_${larga}`]: 1 },
    { criteriosScreening: [{ conector: 'Y', etiqueta: larga, valor: 'b' }], [`campo_${larga}`]: 2 },
  );
  assert.strictEqual(r.cambios.length, 1);
  assert.ok(r.cambios[0].campo.length <= TOPE_CADENA);
  assert.ok(r.cambios[0].etiqueta.length <= TOPE_CADENA);
  assert.ok(r.cambios[0].campo.startsWith('criteriosScreening.EEE'));
  assert.strictEqual(r.otrosCampos.length, 1);
  assert.ok(r.otrosCampos[0].length <= TOPE_CADENA);
  /* Una clave larga del motor también. */
  const m = comparar({ motorConfig: { [larga]: 1 } }, { motorConfig: { [larga]: 2 } }).cambios[0];
  assert.ok(m.campo.length <= TOPE_CADENA && m.etiqueta.length <= TOPE_CADENA);
});

test('otrosCampos se limita a 50 nombres y marca truncado', () => {
  const antes = {};
  const despues = {};
  for (let i = 0; i < 60; i += 1) {
    antes[`extra${String(i).padStart(2, '0')}`] = 1;
    despues[`extra${String(i).padStart(2, '0')}`] = 2;
  }
  const r = comparar(antes, despues);
  assert.strictEqual(r.otrosCampos.length, TOPE_CAMBIOS);
  assert.strictEqual(r.truncado, true);
  assert.deepStrictEqual(r.cambios, []);
  /* Exactamente 50 no es truncado. */
  const justo = {};
  const justoD = {};
  for (let i = 0; i < 50; i += 1) { justo[`x${i}`] = 1; justoD[`x${i}`] = 2; }
  const j = comparar(justo, justoD);
  assert.strictEqual(j.otrosCampos.length, 50);
  assert.strictEqual(j.truncado, false);
});
