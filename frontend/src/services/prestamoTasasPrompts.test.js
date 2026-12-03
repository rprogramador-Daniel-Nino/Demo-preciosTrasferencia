import { test } from 'node:test';
import assert from 'node:assert';
import {
  construirPromptTasasPrestamo, parsearRespuestaTasasPrestamo, fusionarTasasPrestamo,
  trocearFechas, combinarResultadosTasas, TAMANO_LOTE_FECHAS,
} from './prestamoTasasPrompts.js';
import { TRIOS_POR_DIRECCION } from './prestamoTasasCalculo.js';

/* ══════ construirPromptTasasPrestamo ══════ */

test('construirPromptTasasPrestamo: menciona cada fecha, las series y el año, pero no pide Riesgo País', () => {
  const prompt = construirPromptTasasPrestamo(['2020-10-27', '2022-07-07'], 2025);
  assert.match(prompt, /2020-10-27/);
  assert.match(prompt, /2022-07-07/);
  assert.match(prompt, /PRIME/i);
  assert.match(prompt, /SOFR/i);
  assert.match(prompt, /TMC|Tasa.*Interés.*Monetaria|Banco de la Rep[uú]blica/i);
  assert.match(prompt, /Moody/i);
  assert.match(prompt, /2025/);
  // El Riesgo País se lee de Firestore (riesgoPaisDamodaran), no se le pide a la IA.
  assert.doesNotMatch(prompt, /Riesgo Pa[ií]s/i);
});

test('construirPromptTasasPrestamo: instruye explícitamente a no inventar datos', () => {
  const prompt = construirPromptTasasPrestamo(['2020-10-27'], 2025);
  assert.match(prompt, /no invent/i);
});

test('construirPromptTasasPrestamo: pide JSON como única salida', () => {
  const prompt = construirPromptTasasPrestamo(['2020-10-27'], 2025);
  assert.match(prompt, /JSON/);
});

/* ══════ parsearRespuestaTasasPrestamo ══════ */

const RESPUESTA_COMPLETA = JSON.stringify({
  porFecha: {
    '2020-10-27': {
      prime: 3.250, sofr: 0.090, tmc: 1.750, moodys: 1.560,
      fuentes: { prime: 'https://fred.stlouisfed.org/series/RIFSPBLPNA' },
    },
  },
});

test('parsearRespuestaTasasPrestamo: con groundingChunks no vacíos, marca todo confiable', () => {
  const r = parsearRespuestaTasasPrestamo(RESPUESTA_COMPLETA, [{ web: { uri: 'https://fred.stlouisfed.org' } }], []);
  assert.strictEqual(r.porFecha['2020-10-27'].prime.valor, 3.250);
  assert.strictEqual(r.porFecha['2020-10-27'].prime.confiable, true);
  assert.strictEqual(r.riesgoPais, undefined, 'ya no lo parsea: viene de Firestore, no de la IA');
});

test('parsearRespuestaTasasPrestamo: sin groundingChunks pero con webSearchQueries, igual confiable', () => {
  /* gemini-3-flash-preview trae webSearchQueries de forma consistente pero no siempre
     groundingChunks — no se puede exigir solo el primero (ver comparablesEngine.js). */
  const r = parsearRespuestaTasasPrestamo(RESPUESTA_COMPLETA, [], ['PRIME rate 27 octubre 2020']);
  assert.strictEqual(r.porFecha['2020-10-27'].prime.confiable, true);
});

test('parsearRespuestaTasasPrestamo: sin ningún indicio de búsqueda real, nada es confiable', () => {
  const r = parsearRespuestaTasasPrestamo(RESPUESTA_COMPLETA, [], []);
  assert.strictEqual(r.porFecha['2020-10-27'].prime.confiable, false);
  assert.strictEqual(r.porFecha['2020-10-27'].sofr.confiable, false);
  // el valor igual se precarga -- el analista decide si lo confirma o lo corrige
  assert.strictEqual(r.porFecha['2020-10-27'].prime.valor, 3.250);
});

test('parsearRespuestaTasasPrestamo: fuenteUrl pasa de la respuesta al resultado', () => {
  const r = parsearRespuestaTasasPrestamo(RESPUESTA_COMPLETA, [{}], []);
  assert.strictEqual(r.porFecha['2020-10-27'].prime.fuenteUrl, 'https://fred.stlouisfed.org/series/RIFSPBLPNA');
});

test('parsearRespuestaTasasPrestamo: SOFR antes del 2 de abril de 2018 sale disponible:false, valor null', () => {
  const respuestaPreSofr = JSON.stringify({
    porFecha: {
      '2015-01-15': { prime: 3.0, tmc: 2.0, moodys: 1.0, sofr: 9.99 }, // la IA se equivocó e igual lo mandó
    },
  });
  const r = parsearRespuestaTasasPrestamo(respuestaPreSofr, [{}], []);
  assert.strictEqual(r.porFecha['2015-01-15'].sofr.disponible, false);
  assert.strictEqual(r.porFecha['2015-01-15'].sofr.valor, null, 'se descarta aunque la IA lo haya mandado');
  assert.strictEqual(r.porFecha['2015-01-15'].prime.disponible, true);
});

test('parsearRespuestaTasasPrestamo: una fecha sin sofr en la respuesta (posterior a 2018) sale disponible:true, valor null', () => {
  const sinSofr = JSON.stringify({
    porFecha: { '2020-10-27': { prime: 3.25, tmc: 1.75, moodys: 1.56 } },
  });
  const r = parsearRespuestaTasasPrestamo(sinSofr, [], []);
  assert.strictEqual(r.porFecha['2020-10-27'].sofr.disponible, true);
  assert.strictEqual(r.porFecha['2020-10-27'].sofr.valor, null, 'disponible pero la IA no lo encontró');
});

test('parsearRespuestaTasasPrestamo: sin ningún objeto JSON en el texto, lanza (como extraerJSON)', () => {
  assert.throws(() => parsearRespuestaTasasPrestamo('esto no es JSON', [], []));
});

/* ══════ fusionarTasasPrestamo ══════ */

test('fusionarTasasPrestamo: sin nada previo, adopta lo que trajo la búsqueda y deja riesgoPais sin valor', () => {
  const nuevo = parsearRespuestaTasasPrestamo(RESPUESTA_COMPLETA, [{}], []);
  const fusion = fusionarTasasPrestamo(null, nuevo);
  assert.strictEqual(fusion.porFecha['2020-10-27'].prime.valor, 3.250);
  assert.strictEqual(fusion.riesgoPais.valor, null);
});

test('fusionarTasasPrestamo: un valor de tasa editado a mano nunca se pisa con un resultado nuevo de IA', () => {
  const actual = {
    porFecha: { '2020-10-27': { prime: { valor: 1.111, editadoManualmente: true } } },
  };
  const nuevo = parsearRespuestaTasasPrestamo(RESPUESTA_COMPLETA, [{}], []);
  const fusion = fusionarTasasPrestamo(actual, nuevo);
  assert.strictEqual(fusion.porFecha['2020-10-27'].prime.valor, 1.111, 'el prime editado a mano se conserva');
  // los campos que SÍ trajo la IA sin que el analista los hubiera tocado antes, sí se adoptan
  assert.strictEqual(fusion.porFecha['2020-10-27'].sofr.valor, 0.090);
});

test('fusionarTasasPrestamo: conserva el riesgoPais existente (leído de Firestore) tal cual, lo edite o no el analista', () => {
  const actual = {
    riesgoPais: { valor: 2.845, confiable: true, fuenteUrl: 'https://pages.stern.nyu.edu/~adamodar/' },
    porFecha: {},
  };
  const nuevo = parsearRespuestaTasasPrestamo(RESPUESTA_COMPLETA, [{}], []);
  const fusion = fusionarTasasPrestamo(actual, nuevo);
  assert.strictEqual(fusion.riesgoPais.valor, 2.845, 'Buscar con IA no debe tocar el riesgoPais de Firestore');
  assert.strictEqual(fusion.riesgoPais.confiable, true);

  const actualEditado = {
    riesgoPais: { valor: 9.999, editadoManualmente: true },
    porFecha: {},
  };
  const fusionEditado = fusionarTasasPrestamo(actualEditado, nuevo);
  assert.strictEqual(fusionEditado.riesgoPais.valor, 9.999, 'tampoco se toca si el analista ya lo corrigió a mano');
});

/* ══════ trocearFechas ══════ */

test('trocearFechas: con 8 fechas o menos, un solo lote', () => {
  const fechas = Array.from({ length: 8 }, (_, i) => `2020-01-${String(i + 1).padStart(2, '0')}`);
  assert.deepStrictEqual(trocearFechas(fechas), [fechas]);
});

test('trocearFechas: con más de 8, trocea en varios lotes de hasta 8', () => {
  const fechas = Array.from({ length: 10 }, (_, i) => `2020-01-${String(i + 1).padStart(2, '0')}`);
  const lotes = trocearFechas(fechas);
  assert.strictEqual(lotes.length, 2);
  assert.strictEqual(lotes[0].length, TAMANO_LOTE_FECHAS);
  assert.strictEqual(lotes[1].length, 2);
  assert.deepStrictEqual(lotes.flat(), fechas, 'ninguna fecha se pierde ni se duplica');
});

test('trocearFechas: vacío da un arreglo vacío de lotes', () => {
  assert.deepStrictEqual(trocearFechas([]), []);
});

/* ══════ combinarResultadosTasas ══════ */

test('combinarResultadosTasas: une el porFecha de varios lotes sin perder ninguna fecha', () => {
  const lote1 = { porFecha: { '2020-01-01': { prime: { valor: 1 } } } };
  const lote2 = { porFecha: { '2020-01-02': { prime: { valor: 2 } } } };
  const combinado = combinarResultadosTasas([lote1, lote2]);
  assert.deepStrictEqual(Object.keys(combinado.porFecha).sort(), ['2020-01-01', '2020-01-02']);
});

test('combinarResultadosTasas: con una lista vacía, da porFecha vacío', () => {
  const combinado = combinarResultadosTasas([]);
  assert.deepStrictEqual(combinado.porFecha, {});
});

/* ══════ trío condicionado por dirección (Fase 6) ══════ */

test('construirPromptTasasPrestamo con trío activo pide CIRR y LIBOR, no SOFR/TMC', () => {
  const prompt = construirPromptTasasPrestamo(['2018-06-30'], 2025, TRIOS_POR_DIRECCION.activo);
  assert.match(prompt, /CIRR/);
  assert.match(prompt, /LIBOR/);
  assert.doesNotMatch(prompt, /\bSOFR\b/);
  assert.doesNotMatch(prompt, /\bTMC\b/);
});

test('construirPromptTasasPrestamo sin trío sigue pidiendo PRIME/SOFR/TMC (regresión)', () => {
  const prompt = construirPromptTasasPrestamo(['2023-01-01'], 2025);
  assert.match(prompt, /\bSOFR\b/);
  assert.match(prompt, /\bTMC\b/);
  assert.doesNotMatch(prompt, /\bCIRR\b/);
  assert.doesNotMatch(prompt, /\bLIBOR\b/);
});

test('parsearRespuestaTasasPrestamo con trío activo procesa cirr/libor y no sofr/tmc', () => {
  const texto = JSON.stringify({
    porFecha: { '2018-06-30': { prime: 8, cirr: 5, libor: 5.535, moodys: 1.14 } },
  });
  const r = parsearRespuestaTasasPrestamo(texto, ['x'], [], TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(r.porFecha['2018-06-30'].cirr.valor, 5);
  assert.strictEqual(r.porFecha['2018-06-30'].libor.valor, 5.535);
  assert.strictEqual(r.porFecha['2018-06-30'].sofr, undefined);
  assert.strictEqual(r.porFecha['2018-06-30'].tmc, undefined);
});
