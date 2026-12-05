const test = require('node:test');
const assert = require('node:assert/strict');
const { extraerJSON } = require('./extraerJSON');

/* Mismos casos que `frontend/src/services/comparablesEngine.test.js` para su
   `extraerJSON` — este archivo es el puerto a CommonJS que usan los endpoints de
   extracción de `server.js`/`functions/index.js` (RUT, Cámara, EEFF, Contrato). */

test('extraerJSON aguanta prosa alrededor y vallas de markdown', () => {
  const esperado = { evaluacion: [{ id: 'A', coincide: true, motivo: 'ok' }] };
  assert.deepStrictEqual(extraerJSON('```json\n' + JSON.stringify(esperado) + '\n```'), esperado);
  assert.deepStrictEqual(extraerJSON('Claro, aquí tienes: ' + JSON.stringify(esperado) + ' Espero que sirva.'), esperado);
  assert.deepStrictEqual(extraerJSON(JSON.stringify({ a: '{ no es una llave }' })), { a: '{ no es una llave }' },
    'las llaves dentro de una cadena no cuentan');
  assert.throws(() => extraerJSON('sin json aquí'), /no contiene ningún objeto JSON/);
  assert.throws(() => extraerJSON('{"a": 1'), /incompleto/);
});

test('extraerJSON tolera una comilla doble sin escapar incrustada en un valor de texto', () => {
  const texto = '{"motivo": "el comparable usa "cloud computing" como línea de negocio"}';
  assert.deepStrictEqual(extraerJSON(texto), { motivo: 'el comparable usa "cloud computing" como línea de negocio' });
});

test('extraerJSON no confunde una coma de puntuación tras una frase citada con el fin de la cadena', () => {
  const texto = '{"motivo": "el sector vive un "boom", según el analista"}';
  assert.deepStrictEqual(extraerJSON(texto), { motivo: 'el sector vive un "boom", según el analista' });
});

test('extraerJSON lee la síntesis de un contrato de crédito con una frase colgada después del objeto', () => {
  /* Caso real del endpoint `/api/extraer-contrato`: Gemini a veces cierra con una
     advertencia de buena fe fuera del JSON ("Recuerde verificar..."), que el
     `.replace(fences).trim()` + `JSON.parse` anterior no toleraba. */
  const esperado = { vinculado: 'INVERSIONES SAN JERONIMO LTDA', monto: 2370840142, sintesis: 'texto' };
  const texto = '```json\n' + JSON.stringify(esperado) + '\n```\nRecuerde verificar las cifras contra el pagaré original.';
  assert.deepStrictEqual(extraerJSON(texto), esperado);
});
