// functions/tmcBanrepParser.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { extraerSerieTmc } = require('./tmcBanrepParser');

// Reproduce la forma real del XML SDMX (recortada): cabecera, la serie diaria (FREQ="D")
// y la serie mensual (FREQ="M") del mismo dataflow — confirmado contra una copia
// descargada el 2026-12-03 de BANREP.CIE:DF_TPM.
const XML_REAL = `<?xml version='1.0' encoding='UTF-8'?><message:StructureSpecificData>` +
  `<message:DataSet><Series REF_AREA="COL" FREQ="D" MEASURE="IRCBRM01" UNIT_MEASURE="PA">` +
  `<Obs TIME_PERIOD="1999-01-04" OBS_VALUE="26" OBS_STATUS="A"/>` +
  `<Obs TIME_PERIOD="2026-12-03" OBS_VALUE="12.25" OBS_STATUS="A"/>` +
  `</Series>` +
  `<Series REF_AREA="COL" FREQ="M" MEASURE="IRCBRM01" UNIT_MEASURE="PA">` +
  `<Obs TIME_PERIOD="2026-11" OBS_VALUE="12.25" OBS_STATUS="A"/>` +
  `<Obs TIME_PERIOD="2026-12" OBS_VALUE="12.25" OBS_STATUS="A"/>` +
  `</Series></message:DataSet></message:StructureSpecificData>`;

test('extraerSerieTmc toma solo la serie diaria (FREQ="D"), nunca la mensual', () => {
  const r = extraerSerieTmc(XML_REAL);
  assert.equal(r.datos['1999-01-04'], 26);
  assert.equal(r.datos['2026-12-03'], 12.25);
  assert.equal(Object.keys(r.datos).length, 2, 'las dos observaciones mensuales no deben colarse');
  assert.equal(r.datos['2026-12'], undefined);
  assert.equal(r.datos['2026-11'], undefined);
});

test('extraerSerieTmc: fechaInicial/fechaFinal son el rango de la serie diaria', () => {
  const r = extraerSerieTmc(XML_REAL);
  assert.equal(r.fechaInicial, '1999-01-04');
  assert.equal(r.fechaFinal, '2026-12-03');
});

test('extraerSerieTmc devuelve vacío si no encuentra la serie diaria', () => {
  const sinDiaria = '<Series REF_AREA="COL" FREQ="M"><Obs TIME_PERIOD="2026-01" OBS_VALUE="9.5"/></Series>';
  assert.deepEqual(extraerSerieTmc(sinDiaria), { datos: {}, fechaInicial: null, fechaFinal: null });
});

test('extraerSerieTmc tolera entradas vacías o no textuales sin lanzar', () => {
  assert.deepEqual(extraerSerieTmc(''), { datos: {}, fechaInicial: null, fechaFinal: null });
  assert.deepEqual(extraerSerieTmc(null), { datos: {}, fechaInicial: null, fechaFinal: null });
  assert.deepEqual(extraerSerieTmc(undefined), { datos: {}, fechaInicial: null, fechaFinal: null });
});

test('extraerSerieTmc descarta una observación con OBS_VALUE no numérico', () => {
  const conNa = '<Series REF_AREA="COL" FREQ="D"><Obs TIME_PERIOD="2020-01-01" OBS_VALUE="NA" OBS_STATUS="M"/>'
    + '<Obs TIME_PERIOD="2020-01-02" OBS_VALUE="4.25" OBS_STATUS="A"/></Series>';
  const r = extraerSerieTmc(conNa);
  assert.equal(Object.keys(r.datos).length, 1);
  assert.equal(r.datos['2020-01-02'], 4.25);
});

test('extraerSerieTmc funciona dos veces seguidas sobre el mismo texto (sin estado colgado en la regex)', () => {
  extraerSerieTmc(XML_REAL);
  const r = extraerSerieTmc(XML_REAL);
  assert.equal(Object.keys(r.datos).length, 2);
});
