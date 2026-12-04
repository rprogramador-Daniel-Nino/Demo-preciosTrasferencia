import { test } from 'node:test';
import assert from 'node:assert';
import {
  construirPromptTasasPrestamo, parsearRespuestaTasasPrestamo, fusionarTasasPrestamo,
  trocearFechas, combinarResultadosTasas, TAMANO_LOTE_FECHAS, seriesDePrompt,
} from './prestamoTasasPrompts.js';
import { TRIOS_POR_DIRECCION } from './prestamoTasasCalculo.js';

/* ══════ seriesDePrompt ══════ */
/* Trío pasivo = ['prime', 'sofr', 'tmc']; las tres YA tienen fuente propia (ver
   SERIES_CON_FUENTE_PROPIA en prestamoTasasPrompts.js), y Moody's también la tiene desde
   que se agregó FRED — así que de ese trío no queda NINGUNA serie por pedirle a la IA.
   El trío activo = ['prime', 'cirr', 'libor']: prime se descarta (fuente propia), cirr y
   libor sí siguen pidiéndose. */

test('seriesDePrompt: con el trío pasivo, no queda ninguna serie por pedir a la IA (todas tienen fuente propia)', () => {
  assert.deepStrictEqual(seriesDePrompt(TRIOS_POR_DIRECCION.pasivo), []);
});

test('seriesDePrompt: con el trío activo, quedan cirr y libor (prime y moodys tienen fuente propia)', () => {
  assert.deepStrictEqual(seriesDePrompt(TRIOS_POR_DIRECCION.activo), ['cirr', 'libor']);
});

/* ══════ construirPromptTasasPrestamo ══════ */

test('construirPromptTasasPrestamo: con trío activo, menciona cada fecha, CIRR/LIBOR y el año, pero no PRIME/TMC/SOFR/Moody\'s/Riesgo País', () => {
  const prompt = construirPromptTasasPrestamo(['2020-10-27', '2022-07-07'], 2025, TRIOS_POR_DIRECCION.activo);
  assert.match(prompt, /2020-10-27/);
  assert.match(prompt, /2022-07-07/);
  assert.match(prompt, /CIRR/);
  assert.match(prompt, /LIBOR/);
  assert.match(prompt, /2025/);
  // PRIME, TMC, SOFR y Moody's se leen de Firestore (seriesTasasReferencia), no se le piden a la IA.
  assert.doesNotMatch(prompt, /\bPRIME\b/i);
  assert.doesNotMatch(prompt, /\bTMC\b/i);
  assert.doesNotMatch(prompt, /\bSOFR\b/i);
  assert.doesNotMatch(prompt, /Moody/i);
  // El Riesgo País se lee de Firestore (riesgoPaisDamodaran), no se le pide a la IA.
  assert.doesNotMatch(prompt, /Riesgo Pa[ií]s/i);
});

test('construirPromptTasasPrestamo: instruye explícitamente a no inventar datos', () => {
  const prompt = construirPromptTasasPrestamo(['2020-10-27'], 2025, TRIOS_POR_DIRECCION.activo);
  assert.match(prompt, /no invent/i);
});

test('construirPromptTasasPrestamo: pide JSON como única salida', () => {
  const prompt = construirPromptTasasPrestamo(['2020-10-27'], 2025, TRIOS_POR_DIRECCION.activo);
  assert.match(prompt, /JSON/);
});

/* ══════ parsearRespuestaTasasPrestamo ══════ */

const RESPUESTA_ACTIVA = JSON.stringify({
  porFecha: {
    '2018-06-30': {
      cirr: 1.560,
      fuentes: { cirr: 'https://ejemplo.test/cirr' },
    },
  },
});

test('parsearRespuestaTasasPrestamo: con groundingChunks no vacíos, marca todo confiable', () => {
  const r = parsearRespuestaTasasPrestamo(RESPUESTA_ACTIVA, [{ web: { uri: 'https://ejemplo.test' } }], [], TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(r.porFecha['2018-06-30'].cirr.valor, 1.560);
  assert.strictEqual(r.porFecha['2018-06-30'].cirr.confiable, true);
  assert.strictEqual(r.porFecha['2018-06-30'].prime, undefined, 'ya no lo parsea: viene de Firestore, no de la IA');
  assert.strictEqual(r.porFecha['2018-06-30'].tmc, undefined, 'ya no lo parsea: viene de Firestore, no de la IA');
  assert.strictEqual(r.porFecha['2018-06-30'].sofr, undefined, 'ya no lo parsea: viene de Firestore, no de la IA');
  assert.strictEqual(r.porFecha['2018-06-30'].moodys, undefined, 'ya no lo parsea: viene de Firestore, no de la IA');
  assert.strictEqual(r.riesgoPais, undefined, 'ya no lo parsea: viene de Firestore, no de la IA');
});

test('parsearRespuestaTasasPrestamo: sin groundingChunks pero con webSearchQueries, igual confiable', () => {
  /* gemini-3-flash-preview trae webSearchQueries de forma consistente pero no siempre
     groundingChunks — no se puede exigir solo el primero (ver comparablesEngine.js). */
  const r = parsearRespuestaTasasPrestamo(RESPUESTA_ACTIVA, [], ['CIRR 30 junio 2018'], TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(r.porFecha['2018-06-30'].cirr.confiable, true);
});

test('parsearRespuestaTasasPrestamo: sin ningún indicio de búsqueda real, nada es confiable', () => {
  const r = parsearRespuestaTasasPrestamo(RESPUESTA_ACTIVA, [], [], TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(r.porFecha['2018-06-30'].cirr.confiable, false);
  // el valor igual se precarga -- el analista decide si lo confirma o lo corrige
  assert.strictEqual(r.porFecha['2018-06-30'].cirr.valor, 1.560);
});

test('parsearRespuestaTasasPrestamo: fuenteUrl pasa de la respuesta al resultado', () => {
  const r = parsearRespuestaTasasPrestamo(RESPUESTA_ACTIVA, [{}], [], TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(r.porFecha['2018-06-30'].cirr.fuenteUrl, 'https://ejemplo.test/cirr');
});

test('parsearRespuestaTasasPrestamo: si la IA manda "prime"/"tmc"/"sofr"/"moodys" de todos modos, se ignoran (no se parsean)', () => {
  const conColadas = JSON.stringify({
    porFecha: { '2018-06-30': { prime: 3.25, tmc: 9.5, sofr: 0.090, moodys: 1.560, cirr: 5 } },
  });
  const r = parsearRespuestaTasasPrestamo(conColadas, [{}], [], TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(r.porFecha['2018-06-30'].prime, undefined);
  assert.strictEqual(r.porFecha['2018-06-30'].tmc, undefined);
  assert.strictEqual(r.porFecha['2018-06-30'].sofr, undefined);
  assert.strictEqual(r.porFecha['2018-06-30'].moodys, undefined);
  assert.strictEqual(r.porFecha['2018-06-30'].cirr.valor, 5);
});

test('parsearRespuestaTasasPrestamo: LIBOR después del 30 de junio de 2023 sale disponible:false, valor null', () => {
  const respuestaPostLibor = JSON.stringify({
    porFecha: { '2024-01-01': { cirr: 5, libor: 9.99 } }, // la IA se equivocó e igual lo mandó
  });
  const r = parsearRespuestaTasasPrestamo(respuestaPostLibor, [{}], [], TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(r.porFecha['2024-01-01'].libor.disponible, false);
  assert.strictEqual(r.porFecha['2024-01-01'].libor.valor, null, 'se descarta aunque la IA lo haya mandado');
  assert.strictEqual(r.porFecha['2024-01-01'].cirr.disponible, true);
});

test('parsearRespuestaTasasPrestamo: una fecha sin libor en la respuesta (antes de la fecha de cese) sale disponible:true, valor null', () => {
  const sinLibor = JSON.stringify({
    porFecha: { '2018-06-30': { cirr: 5 } },
  });
  const r = parsearRespuestaTasasPrestamo(sinLibor, [], [], TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(r.porFecha['2018-06-30'].libor.disponible, true);
  assert.strictEqual(r.porFecha['2018-06-30'].libor.valor, null, 'disponible pero la IA no lo encontró');
});

test('parsearRespuestaTasasPrestamo: sin ningún objeto JSON en el texto, lanza (como extraerJSON)', () => {
  assert.throws(() => parsearRespuestaTasasPrestamo('esto no es JSON', [], [], TRIOS_POR_DIRECCION.activo));
});

/* ══════ fusionarTasasPrestamo ══════ */

test('fusionarTasasPrestamo: sin nada previo, adopta lo que trajo la búsqueda; prime/tmc/sofr/moodys/riesgoPais quedan sin valor', () => {
  const nuevo = parsearRespuestaTasasPrestamo(RESPUESTA_ACTIVA, [{}], [], TRIOS_POR_DIRECCION.activo);
  const fusion = fusionarTasasPrestamo(null, nuevo, TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(fusion.porFecha['2018-06-30'].cirr.valor, 1.560);
  assert.strictEqual(fusion.porFecha['2018-06-30'].prime, undefined, 'nada que preservar si no había nada antes');
  assert.strictEqual(fusion.porFecha['2018-06-30'].tmc, undefined, 'nada que preservar si no había nada antes');
  assert.strictEqual(fusion.porFecha['2018-06-30'].sofr, undefined, 'nada que preservar si no había nada antes');
  assert.strictEqual(fusion.porFecha['2018-06-30'].moodys, undefined, 'nada que preservar si no había nada antes');
  assert.strictEqual(fusion.riesgoPais.valor, null);
});

test('fusionarTasasPrestamo: un valor de tasa editado a mano nunca se pisa con un resultado nuevo de IA', () => {
  const actual = {
    porFecha: { '2018-06-30': { cirr: { valor: 1.111, editadoManualmente: true } } },
  };
  const texto = JSON.stringify({
    porFecha: { '2018-06-30': { cirr: 9.99, libor: 5.535 } },
  });
  const nuevo = parsearRespuestaTasasPrestamo(texto, [{}], [], TRIOS_POR_DIRECCION.activo);
  const fusion = fusionarTasasPrestamo(actual, nuevo, TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(fusion.porFecha['2018-06-30'].cirr.valor, 1.111, 'el cirr editado a mano se conserva');
  // el campo que SÍ trajo la IA sin que el analista lo hubiera tocado antes, sí se adopta
  assert.strictEqual(fusion.porFecha['2018-06-30'].libor.valor, 5.535);
});

test('fusionarTasasPrestamo: conserva prime, tmc, sofr y moodys existentes (leídos de sus fuentes propias) sin tocarlos', () => {
  const actual = {
    porFecha: {
      '2020-10-27': {
        prime: { valor: 7.25, confiable: true, fuenteUrl: 'https://suameca.banrep.gov.co/' },
        tmc: { valor: 12.25, confiable: true, fuenteUrl: 'https://totoro.banrep.gov.co/' },
        sofr: { valor: 4.33, confiable: true, fuenteUrl: 'https://www.newyorkfed.org/markets/reference-rates/sofr' },
        moodys: { valor: 5.5, confiable: true, fuenteUrl: 'https://fred.stlouisfed.org/series/AAA' },
      },
    },
  };
  const respuestaActivaMismaFecha = JSON.stringify({
    porFecha: { '2020-10-27': { cirr: 1.560, fuentes: { cirr: 'https://ejemplo.test/cirr' } } },
  });
  const nuevo = parsearRespuestaTasasPrestamo(respuestaActivaMismaFecha, [{}], [], TRIOS_POR_DIRECCION.activo);
  const fusion = fusionarTasasPrestamo(actual, nuevo, TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(fusion.porFecha['2020-10-27'].prime.valor, 7.25, 'Buscar con IA no debe tocar el prime de Firestore');
  assert.strictEqual(fusion.porFecha['2020-10-27'].tmc.valor, 12.25, 'ni el tmc de Firestore');
  assert.strictEqual(fusion.porFecha['2020-10-27'].sofr.valor, 4.33, 'ni el sofr de Firestore');
  assert.strictEqual(fusion.porFecha['2020-10-27'].moodys.valor, 5.5, 'ni el moodys de Firestore');
  assert.strictEqual(fusion.porFecha['2020-10-27'].cirr.valor, 1.560, 'pero cirr sí se adopta normalmente');

  // Incluso si el modelo devolviera claves "prime"/"tmc"/"sofr"/"moodys" (no se le pidieron, pero podría alucinarlas).
  const conColadas = JSON.stringify({
    porFecha: { '2020-10-27': { prime: 99.9, tmc: 88.8, sofr: 77.7, moodys: 66.6, cirr: 1.560 } },
  });
  const nuevoConColadas = parsearRespuestaTasasPrestamo(conColadas, [{}], [], TRIOS_POR_DIRECCION.activo);
  const fusionBlindada = fusionarTasasPrestamo(actual, nuevoConColadas, TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(fusionBlindada.porFecha['2020-10-27'].prime.valor, 7.25, 'ni una clave "prime" alucinada lo sobreescribe');
  assert.strictEqual(fusionBlindada.porFecha['2020-10-27'].tmc.valor, 12.25, 'ni una clave "tmc" alucinada lo sobreescribe');
  assert.strictEqual(fusionBlindada.porFecha['2020-10-27'].sofr.valor, 4.33, 'ni una clave "sofr" alucinada lo sobreescribe');
  assert.strictEqual(fusionBlindada.porFecha['2020-10-27'].moodys.valor, 5.5, 'ni una clave "moodys" alucinada lo sobreescribe');
});

test('fusionarTasasPrestamo: conserva el riesgoPais existente (leído de Firestore) tal cual, lo edite o no el analista', () => {
  const actual = {
    riesgoPais: { valor: 2.845, confiable: true, fuenteUrl: 'https://pages.stern.nyu.edu/~adamodar/' },
    porFecha: {},
  };
  const nuevo = parsearRespuestaTasasPrestamo(RESPUESTA_ACTIVA, [{}], [], TRIOS_POR_DIRECCION.activo);
  const fusion = fusionarTasasPrestamo(actual, nuevo, TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(fusion.riesgoPais.valor, 2.845, 'Buscar con IA no debe tocar el riesgoPais de Firestore');
  assert.strictEqual(fusion.riesgoPais.confiable, true);

  const actualEditado = {
    riesgoPais: { valor: 9.999, editadoManualmente: true },
    porFecha: {},
  };
  const fusionEditado = fusionarTasasPrestamo(actualEditado, nuevo, TRIOS_POR_DIRECCION.activo);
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
  const lote1 = { porFecha: { '2020-01-01': { cirr: { valor: 1 } } } };
  const lote2 = { porFecha: { '2020-01-02': { cirr: { valor: 2 } } } };
  const combinado = combinarResultadosTasas([lote1, lote2]);
  assert.deepStrictEqual(Object.keys(combinado.porFecha).sort(), ['2020-01-01', '2020-01-02']);
});

test('combinarResultadosTasas: con una lista vacía, da porFecha vacío', () => {
  const combinado = combinarResultadosTasas([]);
  assert.deepStrictEqual(combinado.porFecha, {});
});

/* ══════ trío condicionado por dirección (Fase 6) ══════ */

test('construirPromptTasasPrestamo con trío activo pide CIRR y LIBOR, no SOFR/TMC/PRIME/Moody\'s', () => {
  const prompt = construirPromptTasasPrestamo(['2018-06-30'], 2025, TRIOS_POR_DIRECCION.activo);
  assert.match(prompt, /CIRR/);
  assert.match(prompt, /LIBOR/);
  assert.doesNotMatch(prompt, /\bSOFR\b/);
  assert.doesNotMatch(prompt, /\bTMC\b/i);
  assert.doesNotMatch(prompt, /\bPRIME\b/i);
  assert.doesNotMatch(prompt, /Moody/i);
});

test('construirPromptTasasPrestamo con trío pasivo (por defecto) ya no pide ninguna tasa de referencia: las cuatro tienen fuente propia', () => {
  const prompt = construirPromptTasasPrestamo(['2023-01-01'], 2025);
  assert.doesNotMatch(prompt, /\bSOFR\b/i);
  assert.doesNotMatch(prompt, /\bCIRR\b/);
  assert.doesNotMatch(prompt, /\bLIBOR\b/);
  assert.doesNotMatch(prompt, /\bTMC\b/i);
  assert.doesNotMatch(prompt, /\bPRIME\b/i);
  assert.doesNotMatch(prompt, /Moody/i);
});

test('parsearRespuestaTasasPrestamo con trío activo procesa cirr/libor y no sofr/tmc/prime/moodys', () => {
  const texto = JSON.stringify({
    porFecha: { '2018-06-30': { cirr: 5, libor: 5.535, moodys: 1.14 } },
  });
  const r = parsearRespuestaTasasPrestamo(texto, ['x'], [], TRIOS_POR_DIRECCION.activo);
  assert.strictEqual(r.porFecha['2018-06-30'].cirr.valor, 5);
  assert.strictEqual(r.porFecha['2018-06-30'].libor.valor, 5.535);
  assert.strictEqual(r.porFecha['2018-06-30'].sofr, undefined);
  assert.strictEqual(r.porFecha['2018-06-30'].tmc, undefined);
  assert.strictEqual(r.porFecha['2018-06-30'].prime, undefined);
  assert.strictEqual(r.porFecha['2018-06-30'].moodys, undefined);
});
