// functions/alertaErrorCorreoFormato.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { construirAlertaError } = require('./alertaErrorCorreoFormato');

test('construirAlertaError incluye el nombre de la corrida en el asunto', () => {
  const { asunto } = construirAlertaError('SOFR (Federal Reserve Bank of New York)', new Error('HTTP 500'));
  assert.match(asunto, /SOFR \(Federal Reserve Bank of New York\)/);
});

test('construirAlertaError incluye el mensaje y el stack del error en el texto', () => {
  const error = new Error('No se pudo descargar el histórico');
  const { texto } = construirAlertaError('PRIME (Banco de la República)', error);
  assert.match(texto, /No se pudo descargar el histórico/);
  assert.match(texto, /PRIME \(Banco de la República\)/);
  assert.match(texto, new RegExp(error.stack.split('\n')[1].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('construirAlertaError maneja un error sin .message (string plano)', () => {
  const { texto } = construirAlertaError('TMC (Banco de la República)', 'fallo crudo sin Error()');
  assert.match(texto, /fallo crudo sin Error\(\)/);
});

test('construirAlertaError maneja un error undefined sin lanzar', () => {
  const { texto, asunto } = construirAlertaError('TMC (Banco de la República)', undefined);
  assert.equal(typeof asunto, 'string');
  assert.match(texto, /undefined/);
});
