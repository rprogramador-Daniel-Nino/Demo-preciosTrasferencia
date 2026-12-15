/* Tests del lector de EEFF segmentado CON RESPALDO de Gemini.

   Todo el I/O va inyectado (la lectura, el OCR): ninguna prueba llama a Gemini. Lo que se
   defiende es la política —cuándo se gasta una segunda lectura, cuál se conserva, y que ningún
   fallo del respaldo deje al analista sin cifras—, no el modelo. El caso es ON OFF
   SOLUCIONES EN LINEA 2025 (estado segmentado en una foto, sin capa de texto). */

import { test } from 'node:test';
import assert from 'node:assert';
import {
  leerSegmentadoConRespaldo, motivoDeSegundaPasada, cifrasSinRespaldo,
} from './eeffSegmentacionRespaldo.js';

const seg = (etiqueta, s, c, gv, ga) => ({
  etiqueta, t_s: s, t_c: c, t_gastos_ventas: gv, t_gastos_administracion: ga, rotulos: {},
});

const lecturaBuena = (extra = {}) => ({
  segmentos: [
    seg('TERCEROS INDEPENDIENTES', 13904740477, 6830140783, 9824708990, 4441219648),
    seg('OPERACIÓN PARAISOS FISCALES', 0, 0, 0, 0),
    seg('OPERACIÓN VINCULADOS ECONOMICOS', 9335223712, 3100652470, 2407635230, 1603309560),
  ],
  totalCompania: { t_s: 23239964189, t_c: 9930793253, t_gastos_ventas: 12232344220, t_gastos_administracion: 6044529208 },
  textoPdf: '',
  anioObjetivo: '2025',
  ...extra,
});

/* Una lectura con el ingreso de vinculados mal leído: la suma ya no da el total. */
const lecturaDescuadrada = () => {
  const l = lecturaBuena();
  l.segmentos[2].t_s = 9000000000;
  return l;
};

/* Un lector que devuelve, en orden, lo que se le dé (o lanza si es un Error). */
const lectorDe = (...respuestas) => {
  const llamadas = [];
  const leer = async (file, anio, opciones) => {
    llamadas.push({ file, anio, opciones });
    const r = respuestas[Math.min(llamadas.length - 1, respuestas.length - 1)];
    if (r instanceof Error) throw r;
    return r;
  };
  return { leer, llamadas };
};

const sinOcr = async ({ lectura }) => ({ lectura, respaldoOcr: null });
const archivo = { name: 'on-off.pdf' };

test('motivoDeSegundaPasada: una lectura que cuadra con varios segmentos no tiene motivo', () => {
  assert.strictEqual(motivoDeSegundaPasada(lecturaBuena()), null);
});

test('motivoDeSegundaPasada: sin segmentos, con uno solo, o con descuadre', () => {
  assert.strictEqual(motivoDeSegundaPasada({ segmentos: [], totalCompania: {} }).motivo, 'sin-segmentos');
  assert.strictEqual(
    motivoDeSegundaPasada({ segmentos: [lecturaBuena().segmentos[0]], totalCompania: {} }).motivo,
    'pocos-segmentos',
  );
  const m = motivoDeSegundaPasada(lecturaDescuadrada());
  assert.strictEqual(m.motivo, 'descuadre');
  assert.match(m.refuerzo, /Ingresos de actividades ordinarias/);
  assert.match(m.refuerzo, /relee/i);
});

test('la primera lectura buena no gasta una segunda llamada', async () => {
  const { leer, llamadas } = lectorDe(lecturaBuena());
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: sinOcr });
  assert.strictEqual(llamadas.length, 1);
  assert.strictEqual(r.segundaPasada, null);
  assert.strictEqual(r.lectura.segmentos.length, 3);
});

test('un descuadre dispara una segunda lectura que se conserva si cuadra', async () => {
  const { leer, llamadas } = lectorDe(lecturaDescuadrada(), lecturaBuena());
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: sinOcr });
  assert.strictEqual(llamadas.length, 2);
  assert.match(llamadas[1].opciones.refuerzo, /Ingresos de actividades ordinarias/);
  assert.strictEqual(r.segundaPasada.motivo, 'descuadre');
  assert.strictEqual(r.segundaPasada.mejoro, true);
  assert.strictEqual(r.lectura.segmentos[2].t_s, 9335223712);
});

test('si la segunda lectura no mejora, se queda la primera', async () => {
  const primera = lecturaDescuadrada();
  const { leer } = lectorDe(primera, lecturaDescuadrada());
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: sinOcr });
  assert.strictEqual(r.segundaPasada.mejoro, false);
  assert.strictEqual(r.lectura.segmentos[2].t_s, 9000000000);
});

test('una segunda lectura que empeora el cuadre no reemplaza a la primera', async () => {
  const peor = lecturaDescuadrada();
  peor.segmentos[0].t_c = 1;
  peor.segmentos[2].t_gastos_ventas = 1;
  const { leer } = lectorDe(lecturaDescuadrada(), peor);
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: sinOcr });
  assert.strictEqual(r.segundaPasada.mejoro, false);
  assert.strictEqual(r.lectura.segmentos[0].t_c, 6830140783);
});

test('sin segmentos en la primera, una segunda lectura puede encontrarlos', async () => {
  const vacia = { segmentos: [], totalCompania: {}, textoPdf: '' };
  const { leer, llamadas } = lectorDe(vacia, lecturaBuena());
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: sinOcr });
  assert.strictEqual(llamadas.length, 2);
  assert.strictEqual(r.segundaPasada.motivo, 'sin-segmentos');
  assert.strictEqual(r.lectura.segmentos.length, 3);
});

test('si la primera lectura lanza, la segunda la reemplaza', async () => {
  const { leer, llamadas } = lectorDe(new Error('JSON inválido'), lecturaBuena());
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: sinOcr });
  assert.strictEqual(llamadas.length, 2);
  assert.strictEqual(r.segundaPasada.motivo, 'error-primera-lectura');
  assert.strictEqual(r.segundaPasada.mejoro, true);
  assert.strictEqual(r.lectura.segmentos.length, 3);
});

test('si las dos lecturas lanzan, el error sube para que la pantalla lo muestre', async () => {
  const { leer } = lectorDe(new Error('Gemini caído'), new Error('Gemini caído otra vez'));
  await assert.rejects(
    leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: sinOcr }),
    /Gemini caído/,
  );
});

test('si la primera sirve a medias y la segunda lanza, se conserva la primera', async () => {
  const { leer } = lectorDe(lecturaDescuadrada(), new Error('timeout'));
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: sinOcr });
  assert.strictEqual(r.segundaPasada.mejoro, false);
  assert.match(r.segundaPasada.error, /timeout/);
  assert.strictEqual(r.lectura.segmentos.length, 3);
});

test('escaneo: la transcripción se mezcla en el texto sin perder el nativo, y queda marcada', async () => {
  const { leer } = lectorDe(lecturaBuena({ textoPdf: '' }));
  const respaldarOcr = async ({ lectura }) => ({
    lectura: { ...lectura, textoPdf: 'Ingresos | 13.904.740.477' },
    respaldoOcr: { paginasTranscritas: 1, paginasOmitidas: 0 },
  });
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr });
  assert.strictEqual(r.lectura.textoPdf, 'Ingresos | 13.904.740.477');
  assert.strictEqual(r.lectura.textoNativoPdf, '', 'el nativo se guarda ANTES de mezclar');
  assert.strictEqual(r.respaldoOcr.paginasTranscritas, 1);
  assert.strictEqual(r.lectura.respaldoOcr.paginasTranscritas, 1);
});

test('documento con capa de texto: el OCR no cambia nada y no hay marca de respaldo', async () => {
  const { leer } = lectorDe(lecturaBuena({ textoPdf: 'texto nativo' }));
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: sinOcr });
  assert.strictEqual(r.respaldoOcr, null);
  assert.strictEqual(r.lectura.textoNativoPdf, 'texto nativo');
  assert.strictEqual(r.lectura.respaldoOcr, undefined);
});

test('un fallo del OCR no tumba la lectura: se sigue sin transcripción', async () => {
  const { leer } = lectorDe(lecturaBuena());
  const respaldarOcr = async () => { throw new Error('rasterizado roto'); };
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr });
  assert.strictEqual(r.lectura.segmentos.length, 3);
  assert.strictEqual(r.respaldoOcr, null);
});

/* La transcripción tal como la devuelve el OCR de Gemini, con las cifras de ON OFF. */
const TRANSCRIPCION = `--- Página 1 ---
Ingresos 2025 | 13.904.740.477 | 0 | 9.335.223.712 | 23.239.964.189
Costos | 6.830.140.783 | | 3.100.652.470 | 9.930.793.253
Gastos de Administracion | 4.441.219.648 | 0 | 1.603.309.560 | 6.044.529.208
Gastos de Ventas | 9.824.708.990 | 0 | 2.407.635.230 | 12.232.344.220`;

const ocrConTranscripcion = (contador) => async ({ lectura }) => {
  if (contador) contador.n += 1;
  return {
    lectura: { ...lectura, textoPdf: TRANSCRIPCION },
    respaldoOcr: { paginasTranscritas: 1, paginasOmitidas: 0 },
  };
};

test('cifrasSinRespaldo: nada que comprobar sin texto, o con una transcripción casi vacía', () => {
  assert.deepStrictEqual(cifrasSinRespaldo(lecturaBuena()), []);
  assert.deepStrictEqual(cifrasSinRespaldo(lecturaBuena({ textoPdf: 'Total 1.000' })), []);
});

test('cifrasSinRespaldo: lista las cifras de cualquier segmento o del total que el texto no trae', () => {
  assert.deepStrictEqual(cifrasSinRespaldo(lecturaBuena({ textoPdf: TRANSCRIPCION })), []);
  const l = lecturaBuena({ textoPdf: TRANSCRIPCION });
  l.segmentos[2].t_s = 9335000000;
  l.totalCompania.t_c = 9930793000;
  const f = cifrasSinRespaldo(l);
  assert.deepStrictEqual(f.map((x) => [x.etiqueta, x.campo]).sort(), [
    ['OPERACIÓN VINCULADOS ECONOMICOS', 't_s'], ['Total de la compañía', 't_c'],
  ].sort());
});

test('motivoDeSegundaPasada: un cuadre que ya no es de redondeo dispara aunque sea menor al 1 %', () => {
  const l = lecturaBuena();
  l.segmentos[2].t_s = 9335000000; // 223.712 pesos de 23.239.964.189: 0,001 %
  assert.strictEqual(motivoDeSegundaPasada(l).motivo, 'descuadre');
});

test('motivoDeSegundaPasada: una cifra que la transcripción no confirma dispara la relectura', () => {
  const l = lecturaBuena({ textoPdf: TRANSCRIPCION });
  l.segmentos[0].t_gastos_ventas = 9824708000;
  l.totalCompania.t_gastos_ventas = 12232343230; // mantiene el cuadre: solo el texto lo delata
  const m = motivoDeSegundaPasada(l);
  assert.strictEqual(m.motivo, 'cifras-no-impresas');
  assert.match(m.refuerzo, /TERCEROS INDEPENDIENTES/);
  assert.match(m.refuerzo, /transcripción independiente/);
});

test('una cifra mal leída que cuadra pero no está impresa: la segunda lectura la corrige', async () => {
  const mala = lecturaBuena();
  mala.segmentos[2].t_s = 9335000000;
  mala.segmentos[0].t_s = 23239964189 - 9335000000; // cuadra contra el total
  const { leer, llamadas } = lectorDe(mala, lecturaBuena());
  const contador = { n: 0 };
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: ocrConTranscripcion(contador) });
  assert.strictEqual(llamadas.length, 2);
  assert.strictEqual(r.segundaPasada.motivo, 'cifras-no-impresas');
  assert.strictEqual(r.segundaPasada.mejoro, true);
  assert.strictEqual(r.lectura.segmentos[2].t_s, 9335223712);
  assert.strictEqual(contador.n, 1, 'la transcripción se pide UNA vez, no una por lectura');
});

test('la lectura elegida hereda la transcripción y la marca de escaneo', async () => {
  const mala = lecturaBuena();
  mala.segmentos[2].t_s = 9335000000;
  mala.segmentos[0].t_s = 23239964189 - 9335000000;
  const { leer } = lectorDe(mala, lecturaBuena({ textoPdf: '' }));
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: ocrConTranscripcion() });
  assert.strictEqual(r.lectura.textoPdf, TRANSCRIPCION);
  assert.strictEqual(r.lectura.textoNativoPdf, '');
  assert.strictEqual(r.lectura.respaldoOcr.paginasTranscritas, 1);
});

test('si la primera lanza, el OCR se hace sobre la segunda lectura', async () => {
  const { leer } = lectorDe(new Error('JSON inválido'), lecturaBuena());
  const contador = { n: 0 };
  const r = await leerSegmentadoConRespaldo(archivo, '2025', { leer, respaldarOcr: ocrConTranscripcion(contador) });
  assert.strictEqual(contador.n, 1);
  assert.strictEqual(r.lectura.textoPdf, TRANSCRIPCION);
  assert.strictEqual(r.segundaPasada.motivo, 'error-primera-lectura');
});
