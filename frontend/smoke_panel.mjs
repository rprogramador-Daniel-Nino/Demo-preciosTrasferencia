/* Smoke del Motor de Comparables: carga el componente REAL con Vite (SSR) y lo renderiza con
   el universo REAL de Capital IQ. Es lo más cerca del navegador sin driver: ejecuta la ruta de
   render completa, donde vive el riesgo que ni el build ni las pruebas de servicio atrapan.

   Correr:  node frontend/smoke_panel.mjs      (desde frontend/, o con la ruta completa) */
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

globalThis.FileReader = class {
  readAsArrayBuffer(f) { f.arrayBuffer().then((b) => this.onload({ target: { result: b } })); }
};

const RUTA_IQ = 'G:/.shortcut-targets-by-id/1AhE4eqM8c6mfTdaitS_hpQkb28vUXOO8/PRECIOS TRANSFERENCIA/AÑO 2025/Makita/CAPITAL IQ MAKITA COLOMBIA 2025.xls';

const limpio = (t) => t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
let fallos = 0;
const comprobar = (etq, cond) => {
  if (!cond) fallos += 1;
  console.log(`  ${cond ? '✓' : '✗'} ${etq}`);
};

const vite = await createServer({
  root: import.meta.dirname,
  server: { middlewareMode: true }, appType: 'custom', logLevel: 'error',
});

try {
  const { importCapitalIQExcel } = await vite.ssrLoadModule('/src/services/comparablesEngine.js');
  const { default: MotorComparables } = await vite.ssrLoadModule('/src/components/MotorComparables.jsx');

  /* El cribado real si está a mano; si no, uno sintético del mismo tamaño, para que el arnés
     corra en cualquier máquina del equipo sin depender de Google Drive. */
  let universo;
  try {
    const buf = await readFile(RUTA_IQ);
    const imp = await importCapitalIQExcel({
      name: 'CAPITAL IQ MAKITA.xls',
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    });
    universo = imp.rows;
    console.log(`universo REAL de Capital IQ: ${universo.length} compañías`);
  } catch {
    universo = Array.from({ length: 1632 }, (_, i) => ({
      id: 'C' + i, name: (i % 12 === 0 ? 'Sintetica Holding ' : 'Sintetica ') + i,
      s: 1000, c: 600, op: 100, desc: 'services', country: 'Colombia',
    }));
    console.log(`sin acceso al cribado de Drive; universo sintético de ${universo.length}`);
  }

  const pintar = (study, id) => renderToStaticMarkup(
    React.createElement(MotorComparables, {
      study, updateStudy: () => {}, estudioId: id, usuario: { uid: 'u1' },
    }),
  );

  /* ── 1. El paso 2, antes de correr nada ── */
  const study = {
    ent: 'MAKITA COLOMBIA S.A.S.', anio: 2025, pli: 'MO',
    t_s: 1000, t_c: 800, t_op: -13.56,
    universo, actividad: 'herramientas electricas',
    motorConfig: {
      nTarget: 12, perdidaOp: 'excluir', holding: 'excluir', saldoNegativo: 'excluir',
      control: 'excluir', umbralControl: 50, negativasObjetivo: 0, geo: 'ninguna',
      justificacionPerdida: '',
    },
  };
  const html = pintar(study, 'smoke');
  console.log(`\n═══ PASO 2 · render OK, ${html.length} caracteres ═══\n`);

  comprobar('bloque «Decisiones de método»', /Decisiones de método/.test(html));
  comprobar('pliegue «Afinaciones»', /Afinaciones/.test(html));
  comprobar('afinaciones CERRADAS por defecto', !/Prioridad Geográfica/.test(html));
  comprobar('el costo del pliegue se ve aun cerrado', /sacan/.test(html));
  comprobar('universo con separador de miles', /1\.632/.test(html));
  comprobar('el costo se pega a cada control activo', /saca\s*<b/.test(html));
  comprobar('el selector «Rigor Funcional» ya no existe', !/Rigor Funcional/.test(html));

  console.log('\n  costos pegados a cada control:');
  (html.match(/saca\s*<b[^>]*>[^<]*<\/b>\s*de\s*[\d.]+/g) || []).forEach((c) => console.log('   ·', limpio(c)));

  const cierre = html.match(/Universo\s*<b[^>]*>[\s\S]{0,400}?en reserva/);
  if (cierre) console.log('\n  el cierre:\n   ·', limpio(cierre[0]));
  const pago = html.match(/Al ejecutar el paso 3[\s\S]{0,320}?<\/span>/);
  if (pago) console.log('   ·', limpio(pago[0]));

  console.log('\n  avisos:');
  (html.match(/(El contribuyente está en|Tras los filtros quedan|Las pérdidas están admitidas)[^<]{0,320}/g) || [])
    .forEach((a) => console.log('   ·', limpio(a)));

  /* ── 2. El paso 2 con las pérdidas admitidas: el aviso debe cambiar de contenido ── */
  const html1b = pintar({
    ...study,
    motorConfig: { ...study.motorConfig, perdidaOp: 'incluir', negativasObjetivo: 4 },
  }, 'smoke1b');
  console.log('\n═══ PASO 2 · con pérdidas admitidas y cuota 4 ═══\n');
  comprobar('aparece el campo de justificación', /Justificación de admitir pérdidas/.test(html1b));
  comprobar('avisa que falta y que va al informe', /falta, y va al informe/.test(html1b));
  comprobar('el asistente pide la causa del sector', /Por qué el sector tuvo pérdidas/.test(html1b));
  comprobar('y ofrece redactar con IA', /Redactar con IA/.test(html1b));
  (html1b.match(/(Se piden \d+ comparable|El contribuyente está en)[^<]{0,260}/g) || [])
    .forEach((a) => console.log('   ·', limpio(a)));

  /* ── 3. Después de correr el motor: tarjeta del paso 3 y de cumplimiento ── */
  const comp = (n, pct) => ({ name: n, id: n, s: 1000, c: 600, op: (pct / 100) * 1000, amb: 'Int', desc: 'x' });
  const muestra = [5.1, 5.4, 5.9, 6.2, 6.4, 6.8, 7.3, 7.6, 8.0, 8.4, 8.8, 9.1]
    .map((m, i) => comp('Comparable ' + i, m));

  const html2 = pintar({
    ...study,
    comparables: muestra, cmode: 'all', useadj: false,
    embudoSeleccion: {
      evaluadas: 1632, rechazadasFiltros: 382, curadas: 1250, reutilizadas: 0,
      rechazadasIA: 205, rechazadasRigor: 1163, validas: 12, seleccionadas: 12,
      objetivo: 12, ampliadas: 0,
    },
  }, 'smoke2');
  console.log(`\n═══ PASO 3 y CUMPLIMIENTO · render OK, ${html2.length} caracteres ═══\n`);

  comprobar('embudo: «Diferencias funcionales»', /Diferencias funcionales/.test(html2));
  comprobar('ya no dice «Rechazadas por el rigor»', !/Rechazadas por el rigor/.test(html2));
  comprobar('no muestra el valor del selector retirado', !/\(estandar\)/.test(html2));
  comprobar('cita el Art. 260-4', /Art\. 260-4/.test(html2));
  comprobar('tarjeta de cumplimiento con veredicto', /NO CUMPLE|CUMPLE \(Dentro/.test(html2));
  comprobar('la brecha hasta el cuartil', /Faltan/.test(html2));
  comprobar('dice cuál de los dos rangos decide', /Decide el rango/.test(html2));
  comprobar('la tabla marca el veredicto de actividad por fila', /Misma actividad|Actividad sin verificar/.test(html2));
  comprobar('y muestra la actividad de cada comparable', /line-clamp-2|Sin descripción del negocio/.test(html2));

  const emb = html2.match(/Diferencias funcionales[\s\S]{0,240}?260-4\)/);
  if (emb) console.log('\n  embudo del paso 3:\n   ·', limpio(emb[0]));
  const brecha = html2.match(/Faltan[\s\S]{0,260}?<\/p>/);
  if (brecha) console.log('\n  tarjeta de cumplimiento:\n   ·', limpio(brecha[0]));
  const decide = html2.match(/Decide el rango[\s\S]{0,200}?<\/p>/);
  if (decide) console.log('   ·', limpio(decide[0]));
  const vias = html2.match(/(vía\(s\) que sí cambian el veredicto|Se probaron la política)[\s\S]{0,300}?<\/(li|span)>/);
  if (vias) console.log('\n  vías:\n   ·', limpio(vias[0]).slice(0, 260));

  /* ── 4. La ingesta de EEFF: que el paso 3 pinte los hallazgos de Llantas Emotion ── */
  const { default: IngestaCifras } = await vite.ssrLoadModule('/src/components/IngestaCifras.jsx');
  const html3 = renderToStaticMarkup(React.createElement(IngestaCifras, {
    study: {
      anio: 2025, pli: 'MO',
      t_s: 35850121412, t_c: 33136894215, t_gastos: 9457526064, t_op: -6744298867,
      t_ar: 4003623665, t_inv: 21381500956, t_ap: 53708962262,
      t_act_curr: 39814259760, t_act_tot: 45170661307, t_ppe: 571386211,
      /* La corrección real que la verificación por columna aplicó sobre ese documento. */
      t_correcciones: [{
        campo: 't_ap', etiqueta: 'Cuentas por pagar comerciales',
        valorLeido: 53708962282, valorAplicado: 53708962262,
        motivo: 'La lectura atribuyó 53.708.962.282 a «Cuentas comerciales por pagar», pero en el '
          + 'documento esa fila dice 53.708.962.262 en la columna del 2025.',
      }],
      t_lecturaEeff: { verificadoContraTexto: true, advertencias: [], correcciones: [{ campo: 't_ap' }], respaldoOcr: null },
      t_camposAMano: [],
    },
    updateStudy: () => {},
  }));
  console.log(`
═══ INGESTA DE EEFF (Llantas Emotion) · render OK, ${html3.length} caracteres ═══
`);
  comprobar('pinta las cifras del estado de resultados', /35\.850\.121\.412/.test(html3));
  comprobar('y el costo de ventas que antes se descartaba', /33\.136\.894\.215/.test(html3));
  comprobar('la cuenta por pagar CORRIENTE, no la no corriente', /53\.708\.962\.262/.test(html3));
  comprobar('no cuela la no corriente (59.805.002)', !/59\.805\.002/.test(html3));
  const margen = html3.match(/-?[\d.,]+\s*%/);
  if (margen) console.log('   · margen que muestra la tarjeta:', margen[0]);

  /* ── 5. Estudio de segmentación: la ingesta cambia de carta y oculta la exclusión manual ── */
  const html4 = renderToStaticMarkup(React.createElement(IngestaCifras, {
    study: { tipo_estudio: 'segmentacion', anio: 2025, t_s: null, t_c: null },
    updateStudy: () => {},
  }));
  console.log(`
═══ INGESTA DE EEFF (estudio segmentado) · render OK, ${html4.length} caracteres ═══
`);
  comprobar('estudio segmentado: no muestra el bloque de exclusión manual', !/Monto Excluido/.test(html4));

  const html5 = renderToStaticMarkup(React.createElement(IngestaCifras, {
    study: { tipo_estudio: 'segmentacion', anio: 2025 },
    updateStudy: () => {},
  }));
  /* El regex del plan original (`/EEFF.*toda la compañía|balance/i`) ya daba falso positivo
     antes de implementar nada: por precedencia de `|`, la alternativa suelta "balance" ya
     calzaba con el texto existente de RUBROS_BALANCE_ADICIONALES ("...si el balance los
     trae."), fuera de la rama de segmentación. Se ajusta a una frase que sí es nueva. */
  comprobar('estudio segmentado: muestra la segunda carga para el EEFF normal (balance)', /EEFF de toda la compañía/i.test(html5));

  /* ── 6. La trazabilidad: la vista pintada con eventos de ejemplo (sin Firestore) ── */
  const { TrazabilidadContenido, IndicadorIntegridad } = await vite.ssrLoadModule('/src/components/TrazabilidadEstudio.jsx');
  const { hashEvento, verificarCadena } = await vite.ssrLoadModule('/src/services/trazabilidad.js');
  const T0 = Date.UTC(2026, 11, 16, 15, 0, 0); // 16-dic-2026, 10:00 en Bogotá
  const ev = (seq, min, uid, nombre, cambios, extra = {}) => ({
    seq, enMs: T0 + min * 60000, porUid: uid, porNombre: nombre, porCorreo: '',
    tipo: 'modificado', atribucionIncierta: false, cambios, otrosCampos: [], truncado: false, ...extra,
  });
  const esc = (campo, etiqueta, grupo, antes, despues) => ({ campo, etiqueta, grupo, tipo: 'escalar', antes, despues });
  const eventosTraza = [
    ev(8, 42, 'u2', 'Luis P.', [esc('t_s', 'Ingresos operacionales', 'eeff', 11000000000, 9800000000)]),
    ev(7, 40, 'u1', 'Ana R.', [{
      campo: 'comparables', etiqueta: 'Comparables', grupo: 'comparables', tipo: 'lista',
      antes: null, despues: null, altas: [], bajas: ['ACME S.A.', 'Beta Ltda.'], modificadas: [],
    }]),
    ev(6, 30, '', '', [esc('t_c', 'Costos', 'eeff', 1, 2)], { tipo: 'salto', atribucionIncierta: true }),
    ev(5, 15, 'u1', 'Ana R.', [esc('useadj', 'Usa cifras ajustadas', 'eeff', null, true)],
      { atribucionIncierta: true, otrosCampos: ['embudoSeleccion'], truncado: true }),
    ev(4, 6, 'u1', 'Ana R.', [esc('t_s', 'Ingresos operacionales', 'eeff', 11500000000, 12400000000)]),
    ev(3, 3, 'u1', 'Ana R.', [esc('t_s', 'Ingresos operacionales', 'eeff', 11000000000, 11500000000)]),
    ev(2, 1, 'u1', 'Ana R.', [{ campo: 'sintesisContratos', etiqueta: 'Síntesis de contratos', grupo: 'contribuyente', tipo: 'opaco', antes: null, despues: null }]),
    ev(1, 0, 'u1', 'Ana R.', [], { tipo: 'creado' }),
  ];
  const htmlTraza = limpio(renderToStaticMarkup(React.createElement(TrazabilidadContenido, {
    eventos: eventosTraza, hayMas: true, registroDesde: T0, primerEventoEsCreacion: false,
  })));
  console.log(`
═══ TRAZABILIDAD · render OK, ${htmlTraza.length} caracteres ═══
`);
  comprobar('la fila de t_s muestra el valor formateado', /11\.000\.000\.000.*→.*9\.800\.000\.000/.test(htmlTraza));
  comprobar('las dos ediciones seguidas de Ana se unen: 11.000.000.000 → 12.400.000.000', /11\.000\.000\.000 → 12\.400\.000\.000/.test(htmlTraza) && /2 ediciones seguidas/.test(htmlTraza));
  comprobar('el aviso «Registro desde» con los cambios anteriores', /Registro desde 16 de dic de 2026 ; los cambios anteriores no existen/.test(htmlTraza));
  comprobar('la nota al pie', /No incluye la narrativa de la Sección III, el catálogo de comparables, los anexos ni el cribado/.test(htmlTraza));
  comprobar('el salto sale como autor indeterminado', /Autor indeterminado — ocurrió entre dos registros/.test(htmlTraza));
  comprobar('la autoría incierta se marca', /autoría incierta/.test(htmlTraza));
  comprobar('la bandera que se enciende se lee No → Sí', /No\s*→\s*Sí/.test(htmlTraza));
  comprobar('un campo opaco dice solo «modificado»', /modificado/.test(htmlTraza));
  comprobar('el guardado recortado se avisa', /El registro de este guardado se recortó/.test(htmlTraza));
  comprobar('los comparables retirados se nombran', /Se retiraron 2: ACME S\.A\., Beta Ltda\./.test(htmlTraza));
  comprobar('los otros campos se listan', /otros campos modificados: embudoSeleccion/.test(htmlTraza));
  comprobar('el estudio creado', /Estudio creado/.test(htmlTraza));
  comprobar('resumen por persona: Ana 7 cambios, Luis 1', /Ana R\. · 7 cambios/.test(htmlTraza) && /Luis P\. · 1 cambio/.test(htmlTraza));
  const htmlSinMas = limpio(renderToStaticMarkup(React.createElement(TrazabilidadContenido, { eventos: eventosTraza, hayMas: false })));
  comprobar('con más páginas, el resumen por persona y el aviso de saltos dicen «entre los 8 eventos cargados»',
    /Quién ha tocado este estudio\s*\(entre los 8 eventos cargados\)/.test(htmlTraza)
    && /no se pudo atribuirlos a nadie\s*\(entre los 8 eventos cargados\)\./.test(htmlTraza));
  comprobar('sin más páginas no hay etiqueta de conteo parcial',
    !/\(entre los \d+ eventos cargados\)/.test(htmlSinMas) && /Quién ha tocado este estudio/.test(htmlSinMas));
  comprobar('hay «Ver más» y «Actualizar»', /Ver más/.test(htmlTraza) && /Actualizar/.test(htmlTraza));
  comprobar('sin cargar ni error no hay avisos de carga', !/Cargando la trazabilidad/.test(htmlTraza));
  comprobar('es de solo lectura: sin campos de texto ni botón de guardar',
    !/<textarea/.test(renderToStaticMarkup(React.createElement(TrazabilidadContenido, { eventos: eventosTraza })))
    && !/Guardar/.test(htmlTraza));

  /* Indicador de integridad: el render de servidor no corre efectos, así que se pinta con
     el resultado de verificar cadenas de ejemplo (una íntegra, una alterada, una sin sellar). */
  const sellarCadena = async (lista) => {
    const asc = [...lista].sort((a, b) => a.seq - b.seq);
    let previo = null;
    const salida = [];
    for (const e of asc) {
      const hash = await hashEvento(e, previo);
      salida.push({ ...e, hashPrevio: previo, hash });
      previo = hash;
    }
    return salida;
  };
  const cadenaOk = await sellarCadena(eventosTraza);
  const cadenaAlterada = cadenaOk.map((e) => (e.seq === 4
    ? { ...e, cambios: [{ ...e.cambios[0], despues: 1 }] }
    : e));
  const pintarIndicador = (props) => limpio(renderToStaticMarkup(React.createElement(IndicadorIntegridad, props)));
  const crudo = (props) => renderToStaticMarkup(React.createElement(IndicadorIntegridad, props));
  const okHtml = pintarIndicador({ integridad: await verificarCadena(cadenaOk, { hayMas: false }) });
  comprobar('cadena sin alteraciones: «Sin alteraciones detectadas en los 8 eventos cargados»', /Sin alteraciones detectadas en los 8 eventos cargados/.test(okHtml) && !/íntegra/.test(okHtml));
  const rotaHtml = pintarIndicador({ integridad: await verificarCadena(cadenaAlterada, { hayMas: false }) });
  comprobar('cadena alterada: «Cadena rota en el evento 4» como alerta', /Cadena rota en el evento 4/.test(rotaHtml)
    && /role="alert"/.test(crudo({ integridad: await verificarCadena(cadenaAlterada, { hayMas: false }) })));
  comprobar('primerRoto desconocido: etiqueta de respaldo', /Cadena rota en un evento desconocido/.test(pintarIndicador({ integridad: { integra: false, primerRoto: null, sinSellar: 0, verificados: 3, sinSellarTrasCadena: null } })));
  const sinHtml = pintarIndicador({ integridad: await verificarCadena(eventosTraza, { hayMas: false }) });
  comprobar('registro sin sellar: advertencia ámbar, no neutro', /Registro sin sellar: no se puede comprobar la integridad/.test(sinHtml)
    && /text-amber-700/.test(crudo({ integridad: await verificarCadena(eventosTraza, { hayMas: false }) })));
  const prefijoDespojado = cadenaOk.map((e) => (e.seq === 1 ? { ...e, hash: null, hashPrevio: null } : e));
  comprobar('prefijo despojado de hashes: cadena rota en el evento 2',
    /Cadena rota en el evento 2/.test(pintarIndicador({ integridad: await verificarCadena(prefijoDespojado, { hayMas: false }) })));
  const hashBorradoAlFinal = cadenaOk.map((e) => (e.seq === 8 ? { ...e, hash: null, hashPrevio: null } : e));
  const trasCadena = pintarIndicador({ integridad: await verificarCadena(hashBorradoAlFinal, { hayMas: false }) });
  comprobar('evento sin sellar tras la cadena: estado propio con alerta', /Evento sin sellar tras la cadena \(el evento 8\)/.test(trasCadena) && !/Cadena rota/.test(trasCadena));
  comprobar('la ayuda aclara los límites de la verificación', /no detecta que se borren los eventos más recientes/.test(crudo({ integridad: await verificarCadena(cadenaOk, { hayMas: false }) })));
  comprobar('con paginación pendiente avisa que el enlace anterior no se verifica',
    /el enlace con los eventos anteriores no se verifica/.test(pintarIndicador({ integridad: await verificarCadena(cadenaOk), hayMas: true })));
  comprobar('mientras verifica muestra un estado neutro', /Verificando la cadena/.test(pintarIndicador({ integridad: null })));
  comprobar('la vista completa muestra el indicador (verificando en el render de servidor)', /Verificando la cadena/.test(htmlTraza));

  const htmlVacio = limpio(renderToStaticMarkup(React.createElement(TrazabilidadContenido, { eventos: [] })));
  comprobar('estado vacío', /Todavía no hay cambios registrados/.test(htmlVacio));
  const htmlError = limpio(renderToStaticMarkup(React.createElement(TrazabilidadContenido, { eventos: [], error: 'permiso denegado' })));
  comprobar('el error es visible', /No se pudo leer la trazabilidad: permiso denegado/.test(htmlError));
  const htmlCarga = limpio(renderToStaticMarkup(React.createElement(TrazabilidadContenido, { eventos: [], cargando: true })));
  comprobar('estado de carga', /Cargando la trazabilidad/.test(htmlCarga));

  console.log(fallos === 0
    ? '\n→ todas las comprobaciones pasaron'
    : `\n→ ${fallos} comprobación(es) fallaron`);
  process.exitCode = fallos === 0 ? 0 : 1;
} finally {
  await vite.close();
}
