/* Comparación de dos fotos del estudio para el registro de trazabilidad.

   Módulo PURO (CommonJS, sin Firebase): el único que lo ejecuta es el disparador de Firestore
   (Tarea 3) y, por eso, vive en `functions/`. La vista no lo importa: los eventos que se
   escriben ya son autodescriptivos.

   Qué se registra y qué no (spec 2026-12-16-trazabilidad-estudio-design.md):

   1. CLAVE (catálogo): se registra con sus valores antes/después.
   2. RUIDO (lista explícita): `gastoIA`, `_estudioId` y lo que no se audita. No se registra nada.
   3. RESTO: todo campo que no está en el catálogo ni en el ruido. No se detalla, pero su
      NOMBRE va en `otrosCampos`: si mañana se agrega un campo al estudio y nadie lo cataloga,
      el evento igual dice "se modificó `x`". Nada cambia sin rastro.

   Dos funciones:
   - `extraerEstadoClave(datos)` reduce el documento a una foto compacta y comparable, la que
     se guarda en la cabecera de la auditoría para detectar saltos.
   - `diferenciar(antes, despues)` compara dos fotos y devuelve los cambios.

   Por qué se compara en dos pasos (foto → diferencia) y no los documentos crudos: la foto es
   lo que se persiste en `auditoriaCabeza/actual.estadoClave`, y debe ser pequeña (no el estudio
   entero) pero suficiente para reconstruir el diff si un evento se perdió. */

const crypto = require('node:crypto');

const GRUPOS = {
  contribuyente: 'Contribuyente',
  operaciones: 'Operaciones',
  eeff: 'Estados financieros',
  comparables: 'Comparables',
  estado: 'Estado del estudio',
};

/* Un evento admite como máximo este número de cambios; si hubo más, `truncado: true`. */
const TOPE_CAMBIOS = 50;
/* Toda cadena que se registra se recorta a esta longitud (el documento de evento no debe
   crecer sin límite por un texto largo). */
const TOPE_CADENA = 200;

const VERSION_ESTADO = 1;

/* Campos que viajan en el documento del estudio pero no se auditan: contadores de gasto de
   IA que cambian en cada llamada, el id duplicado dentro de los datos, y los bloques pesados
   que o no viajan a la nube (universo, imágenes) o son un derivado reconstruible (iaMatch). */
const RUIDO = new Set([
  'gastoIA', '_estudioId', 'iaMatch', 'universo', 'eeffImages', 'eeffImagenesComparables',
]);

/* Rótulos de los rubros `t_*` conocidos. Los que no están aquí se muestran con su nombre. */
const ETIQUETAS_T = {
  t_s: 'Ingresos operacionales',
  t_c: 'Costos',
  t_op: 'Utilidad operacional',
  t_gastos: 'Gastos operacionales',
  t_gastos_ventas: 'Gastos de ventas',
  t_gastos_administracion: 'Gastos de administración',
  t_ar: 'Cuentas por cobrar',
  t_ap: 'Cuentas por pagar',
  t_inv: 'Inventarios',
  t_ppe: 'Propiedad, planta y equipo',
  t_cash: 'Efectivo',
  t_act_tot: 'Activo total',
  t_act_curr: 'Activo corriente',
  t_act_nocurr: 'Activo no corriente',
  t_intang: 'Intangibles',
  t_dif: 'Diferidos',
  t_inv_assoc: 'Inversiones en asociadas',
  t_tax: 'Impuestos',
  t_ar_relacionada: 'Cuentas por cobrar a relacionadas',
  t_ap_relacionada: 'Cuentas por pagar a relacionadas',
  t_opFuente: 'Fuente de la utilidad operacional',
  t_correcciones: 'Correcciones a las cifras',
  t_lecturaEeff: 'Lectura de los estados financieros',
  t_lecturaSegmentacion: 'Lectura de la segmentación',
  t_camposAMano: 'Campos digitados a mano',
  t_activos_detalle: 'Detalle de activos',
};

/* Tipos de entrada del catálogo (lo que el extractor sabe leer):
   - escalar:     un valor simple. Si el dato resulta no ser simple (objeto/arreglo), se trata
                  como opaco: se detecta que cambió, no se guardan valores.
   - opaco:       texto largo o bloque generado: solo "modificado".
   - comparables: lista con identidad (`nameKey` o nombre normalizado): altas, bajas, cambios.
   - filas:       lista de objetos sin identidad: se compara por posición y subcampo.
   - objeto:      un nivel por clave (`<campo>.<clave>`); los arreglos de objetos anidados
                  se comparan como filas.
   - criterios:   arreglo `{conector, etiqueta, valor}` que se compara por etiqueta.

   Precedencia: una entrada explícita gana sobre el patrón `^t_` (por eso `t_activos_detalle`,
   `t_lecturaSegmentacion` y `t_camposAMano` son opacos y no escalares). */
const CATALOGO = [
  /* Contribuyente (etapa 1) */
  { campo: 'ent', etiqueta: 'Razón social', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'nit', etiqueta: 'NIT', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'anio', etiqueta: 'Año gravable', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'ciiu', etiqueta: 'Código CIIU', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'objeto', etiqueta: 'Objeto social', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'representante', etiqueta: 'Representante legal', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'actividad_especifica', etiqueta: 'Actividad específica', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'tipo_estudio', etiqueta: 'Tipo de estudio', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'vinc', etiqueta: 'Vinculado económico', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'vinc_id', etiqueta: 'Identificación del vinculado', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'pais_vinc', etiqueta: 'País del vinculado', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'vinc_tipo', etiqueta: 'Tipo de vinculado', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'tipo_vinculacion', etiqueta: 'Tipo de vinculación', grupo: 'contribuyente', tipo: 'escalar' },
  { campo: 'sintesisContratos', etiqueta: 'Síntesis de contratos', grupo: 'contribuyente', tipo: 'opaco' },

  /* Operaciones (etapa 2) */
  { campo: 'operacionAdicional', etiqueta: 'Operación adicional', grupo: 'operaciones', tipo: 'objeto' },
  { campo: 'prestamos', etiqueta: 'Préstamos', grupo: 'operaciones', tipo: 'filas' },
  { campo: 'monto_operacion', etiqueta: 'Monto de la operación', grupo: 'operaciones', tipo: 'escalar' },
  { campo: 'tasasPrestamo', etiqueta: 'Tasas de préstamo', grupo: 'operaciones', tipo: 'objeto' },

  /* Estados financieros (etapa 3). Las explícitas van ANTES del patrón `^t_`. */
  { campo: 't_activos_detalle', etiqueta: ETIQUETAS_T.t_activos_detalle, grupo: 'eeff', tipo: 'opaco' },
  { campo: 't_lecturaSegmentacion', etiqueta: ETIQUETAS_T.t_lecturaSegmentacion, grupo: 'eeff', tipo: 'opaco' },
  { campo: 't_camposAMano', etiqueta: ETIQUETAS_T.t_camposAMano, grupo: 'eeff', tipo: 'opaco' },
  { campo: 'segmentoSeleccionado', etiqueta: 'Segmento seleccionado', grupo: 'eeff', tipo: 'escalar' },
  { campo: 'seg_excluido', etiqueta: 'Segmento excluido', grupo: 'eeff', tipo: 'escalar' },
  { campo: 'seg_motivo', etiqueta: 'Motivo de la segmentación', grupo: 'eeff', tipo: 'escalar' },
  { campo: 'useadj', etiqueta: 'Usa cifras ajustadas', grupo: 'eeff', tipo: 'escalar' },
  { campo: 'prime', etiqueta: 'Tasa prime', grupo: 'eeff', tipo: 'escalar' },
  { campo: 'pli', etiqueta: 'Indicador de rentabilidad (PLI)', grupo: 'eeff', tipo: 'escalar' },
  { test: /^t_/, grupo: 'eeff', tipo: 'escalar', etiquetaDe: (campo) => ETIQUETAS_T[campo] || campo },

  /* Comparables (etapa 4) */
  { campo: 'comparables', etiqueta: 'Comparables', grupo: 'comparables', tipo: 'comparables' },
  { campo: 'cmode', etiqueta: 'Modo de comparables', grupo: 'comparables', tipo: 'escalar' },
  { campo: 'criteriosScreening', etiqueta: 'Criterio de búsqueda', grupo: 'comparables', tipo: 'criterios' },
  { campo: 'motorConfig', etiqueta: 'Configuración del motor', grupo: 'comparables', tipo: 'objeto' },
  { campo: 'causaPerdidasSector', etiqueta: 'Causa de pérdidas del sector', grupo: 'comparables', tipo: 'escalar' },

  /* Estado del estudio */
  { campo: 'etapaMaxima', etiqueta: 'Etapa máxima alcanzada', grupo: 'estado', tipo: 'escalar' },
  { campo: 'estado', etiqueta: 'Estado', grupo: 'estado', tipo: 'escalar' },
  { campo: 'finalizado', etiqueta: 'Finalizado', grupo: 'estado', tipo: 'escalar' },
];

/* Busca la entrada del catálogo para un campo (que puede ser aplanado: `motorConfig.nTarget`).
   Devuelve `{ entrada, etiqueta }` o null si el campo no es clave. Orden: exacta, luego
   prefijo de un objeto/criterios, luego patrón. */
function buscarEntrada(campo) {
  const exacta = CATALOGO.find((e) => e.campo === campo);
  if (exacta) return { entrada: exacta, etiqueta: exacta.etiqueta };
  const padre = CATALOGO.find((e) => e.campo
    && (e.tipo === 'objeto' || e.tipo === 'criterios')
    && campo.startsWith(`${e.campo}.`));
  if (padre) {
    return { entrada: padre, etiqueta: acotarTexto(`${padre.etiqueta}: ${campo.slice(padre.campo.length + 1)}`) };
  }
  const patron = CATALOGO.find((e) => e.test && e.test.test(campo));
  if (patron) return { entrada: patron, etiqueta: acotarTexto(patron.etiquetaDe ? patron.etiquetaDe(campo) : campo) };
  return null;
}

/* ── Normalización ── */

const PATRON_NUMERICO = /^-?\d+(\.\d+)?$/;

/* Un texto numérico con cero inicial que no sea `0.x` (`'0111'`, `'-007'`) es un código, no
   una cantidad: NIT, CIIU, identificaciones. `'0111'` y `'111'` NO son lo mismo. */
const PATRON_CERO_INICIAL = /^-?0\d/;

/* Forma comparable de un valor simple: `''`, null, undefined, NaN y `false` son lo mismo
   (null: una bandera apagada equivale a una ausente, así que `finalizado` pasando de ausente a
   false no es un cambio, pero false → true sí); un texto numérico es el número (`'7.37'`,
   `' 7.37 '` y 7.37 no son un cambio); un texto se compara sin espacios en los extremos.
   Un entero demasiado grande para un número seguro, o un texto con cero inicial, se queda
   como texto para no perder dígitos (un NIT largo) ni ceros (un CIIU). */
function normalizarPrimitivo(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? true : null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const t = v.trim();
    if (t === '') return null;
    if (PATRON_NUMERICO.test(t) && !PATRON_CERO_INICIAL.test(t)) {
      const n = Number(t);
      if (Number.isFinite(n) && (!Number.isInteger(n) || Number.isSafeInteger(n))) return n;
    }
    return t;
  }
  return null;
}

/* Forma canónica de un valor cualquiera (para huellas): primitivos normalizados, objetos con
   las claves ordenadas y sin las que quedan vacías, arreglos conservando posición. Devuelve
   null si todo quedó vacío (un `[]` o `{}` equivale a ausente). */
function canonico(v) {
  if (Array.isArray(v)) {
    if (v.length === 0) return null;
    return v.map((x) => canonico(x));
  }
  if (v !== null && typeof v === 'object') {
    const salida = {};
    Object.keys(v).sort().forEach((k) => {
      const c = canonico(v[k]);
      if (c !== null) salida[k] = c;
    });
    return Object.keys(salida).length ? salida : null;
  }
  return normalizarPrimitivo(v);
}

function huella(v) {
  return crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 12);
}

/* Valor tal cual se registra en un evento: el ORIGINAL (no el normalizado), nunca undefined,
   con las cadenas recortadas. Lo vacío se registra como null. Un objeto suelto se registra
   como su JSON recortado (el evento no guarda estructuras sin tope). */
function registrable(v) {
  if (normalizarPrimitivo(v) === null && (v === undefined || v === null || typeof v !== 'object')) {
    return null;
  }
  if (typeof v === 'string') return v.length > TOPE_CADENA ? v.slice(0, TOPE_CADENA) : v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  let json;
  try { json = JSON.stringify(v); } catch (e) { json = null; }
  if (typeof json !== 'string') return null;
  return json.length > TOPE_CADENA ? json.slice(0, TOPE_CADENA) : json;
}

function acotarTexto(t) {
  const texto = String(t);
  return texto.length > TOPE_CADENA ? texto.slice(0, TOPE_CADENA) : texto;
}

function esPrimitivo(v) {
  return v === null || v === undefined || ['string', 'number', 'boolean'].includes(typeof v);
}

function esObjetoPlano(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/* Identidad de un nombre cuando el item no trae `nameKey`. */
function normalizarNombre(nombre) {
  return String(nombre || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]/g, '');
}

/* ── Extracción ── */

/* Reduce una lista de comparables a `[{ id, name, op, s, c, amb }]`. `id` es `nameKey` o el
   nombre normalizado; los repetidos reciben sufijo `#n` y los sin nombre ni clave usan su
   posición. Se compara `s`, `c`, `op` y `amb`; el nombre es solo para mostrar. */
function compactarComparables(lista) {
  const vistos = new Map();
  return lista.map((item, i) => {
    const it = esObjetoPlano(item) ? item : {};
    let id = String(it.nameKey || normalizarNombre(it.name) || `#${i + 1}`);
    const veces = (vistos.get(id) || 0) + 1;
    vistos.set(id, veces);
    if (veces > 1) id = `${id}#${veces}`;
    return {
      id,
      name: registrable(it.name) || id,
      op: registrable(it.op),
      s: registrable(it.s),
      c: registrable(it.c),
      amb: registrable(it.amb),
    };
  });
}

function compactarFilas(lista) {
  return lista.map((fila) => {
    const f = esObjetoPlano(fila) ? fila : { valor: fila };
    const salida = {};
    Object.keys(f).forEach((k) => { salida[k] = registrable(f[k]); });
    return salida;
  });
}

/* Agrega al mapa de campos una entrada ya resuelta. `valor` undefined = opaco (solo huella). */
function agregar(campos, campo, valor, huellaDe) {
  /* El nombre del campo puede venir de entrada del usuario (la etiqueta de un criterio, una
     clave de configuración): se acota como toda cadena que se registra. */
  campos[acotarTexto(campo)] = { valor, huella: huella(huellaDe) };
}

function extraerFilas(campos, campo, lista) {
  const c = canonico(lista);
  if (c === null) return;
  agregar(campos, campo, compactarFilas(lista), c);
}

function extraerEscalar(campos, campo, v) {
  if (esPrimitivo(v)) {
    const n = normalizarPrimitivo(v);
    if (n !== null) agregar(campos, campo, registrable(v), n);
    return;
  }
  const c = canonico(v);
  if (c !== null) agregar(campos, campo, undefined, c);
}

function extraerObjeto(campos, campo, v) {
  if (Array.isArray(v)) { extraerFilas(campos, campo, v); return; }
  if (esPrimitivo(v)) { extraerEscalar(campos, campo, v); return; }
  Object.keys(v).forEach((clave) => {
    const sub = v[clave];
    const nombre = `${campo}.${clave}`;
    if (esPrimitivo(sub)) extraerEscalar(campos, nombre, sub);
    else if (Array.isArray(sub) && sub.length && sub.every(esObjetoPlano)) extraerFilas(campos, nombre, sub);
    else extraerEscalar(campos, nombre, sub);
  });
}

function extraerCriterios(campos, campo, v) {
  if (!Array.isArray(v)) { extraerObjeto(campos, campo, v); return; }
  const vistos = new Map();
  v.forEach((item, i) => {
    if (!esObjetoPlano(item)) {
      extraerEscalar(campos, `${campo}.#${i + 1}`, item);
      return;
    }
    const base = String(item.etiqueta || `#${i + 1}`);
    const veces = (vistos.get(base) || 0) + 1;
    vistos.set(base, veces);
    const clave = veces > 1 ? `${base} (${veces})` : base;
    const valor = normalizarPrimitivo(item.valor) === null ? null : String(item.valor);
    const texto = valor === null ? null : (item.conector ? `${item.conector}: ${valor}` : valor);
    extraerEscalar(campos, `${campo}.${clave}`, texto);
  });
}

/* Reduce el documento del estudio (`datos`) a su foto de campos clave.

   `valores[campo]` guarda el valor registrable de lo que se puede mostrar (escalares y
   listas compactas); `huellas[campo]` guarda la huella (SHA-1 truncado a 12 hex de la forma
   canónica) de TODO campo no vacío que no sea ruido, de modo que un campo sin valor guardado
   (opaco o fuera del catálogo) igual se detecta cuando cambia. Una huella igual ⇒ sin cambio:
   es lo que hace que `'7.37'` y 7.37 no se registren. */
function extraerEstadoClave(datos) {
  const fuente = esObjetoPlano(datos) ? datos : {};
  const campos = {};

  Object.keys(fuente).forEach((clave) => {
    if (RUIDO.has(clave)) return;
    const v = fuente[clave];
    const hallado = buscarEntrada(clave);
    const tipo = hallado ? hallado.entrada.tipo : null;

    if (tipo === 'comparables' && Array.isArray(v)) {
      const compactas = compactarComparables(v);
      if (!compactas.length) return;
      const paraHuella = compactas
        .map((x) => ({ id: x.id, op: x.op, s: x.s, c: x.c, amb: x.amb }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      agregar(campos, clave, compactas, canonico(paraHuella));
    } else if (tipo === 'filas' && Array.isArray(v)) {
      extraerFilas(campos, clave, v);
    } else if (tipo === 'objeto') {
      extraerObjeto(campos, clave, v);
    } else if (tipo === 'criterios') {
      extraerCriterios(campos, clave, v);
    } else if (tipo === 'escalar') {
      extraerEscalar(campos, clave, v);
    } else {
      /* Opaco del catálogo, comparables/filas con forma inesperada, o campo fuera del
         catálogo: solo huella. */
      const c = canonico(v);
      if (c !== null) agregar(campos, clave, undefined, c);
    }
  });

  const valores = {};
  const huellas = {};
  Object.keys(campos).forEach((campo) => {
    huellas[campo] = campos[campo].huella;
    if (campos[campo].valor !== undefined) valores[campo] = campos[campo].valor;
  });
  return { v: VERSION_ESTADO, valores, huellas };
}

/* ── Diferencia ── */

function clase(estado, campo) {
  if (!estado.huellas[campo]) return 'ausente';
  if (!(campo in estado.valores)) return 'opaco';
  return Array.isArray(estado.valores[campo]) ? 'lista' : 'escalar';
}

/* Tope por lista dentro de un cambio; si se corta, el evento queda marcado `truncado`. */
function acotar(arreglo, ctx) {
  if (arreglo.length > TOPE_CAMBIOS) {
    ctx.truncado = true;
    return arreglo.slice(0, TOPE_CAMBIOS);
  }
  return arreglo;
}

function igual(a, b) {
  return JSON.stringify(canonico(a)) === JSON.stringify(canonico(b));
}

function diferenciarComparables(listaAntes, listaDespues, ctx) {
  const mapaAntes = new Map(listaAntes.map((x) => [x.id, x]));
  const mapaDespues = new Map(listaDespues.map((x) => [x.id, x]));
  const altas = listaDespues.filter((x) => !mapaAntes.has(x.id)).map((x) => x.name);
  const bajas = listaAntes.filter((x) => !mapaDespues.has(x.id)).map((x) => x.name);
  const modificadas = [];
  listaDespues.forEach((d) => {
    const a = mapaAntes.get(d.id);
    if (!a) return;
    ['s', 'c', 'op', 'amb'].forEach((sub) => {
      if (!igual(a[sub], d[sub])) {
        modificadas.push({ id: d.name, subcampo: sub, antes: a[sub], despues: d[sub] });
      }
    });
  });
  return { altas: acotar(altas, ctx), bajas: acotar(bajas, ctx), modificadas: acotar(modificadas, ctx) };
}

function diferenciarFilas(listaAntes, listaDespues, ctx) {
  const altas = [];
  const bajas = [];
  const modificadas = [];
  const total = Math.max(listaAntes.length, listaDespues.length);
  for (let i = 0; i < total; i += 1) {
    const id = `Fila ${i + 1}`;
    if (i >= listaAntes.length) { altas.push(id); continue; }
    if (i >= listaDespues.length) { bajas.push(id); continue; }
    const a = listaAntes[i];
    const d = listaDespues[i];
    const subcampos = [...new Set([...Object.keys(a), ...Object.keys(d)])];
    subcampos.forEach((sub) => {
      if (!igual(a[sub], d[sub])) {
        modificadas.push({
          id,
          subcampo: sub,
          antes: a[sub] === undefined ? null : a[sub],
          despues: d[sub] === undefined ? null : d[sub],
        });
      }
    });
  }
  return { altas: acotar(altas, ctx), bajas: acotar(bajas, ctx), modificadas: acotar(modificadas, ctx) };
}

/* Compara dos fotos (`extraerEstadoClave`) y devuelve:
   - cambios:     los campos clave que cambiaron, con sus valores (o solo "modificado" si opaco);
   - otrosCampos: nombres de los campos fuera del catálogo que cambiaron, sin valores;
   - truncado:    true si hubo más de TOPE_CAMBIOS cambios o se recortó alguna lista. */
function diferenciar(antes, despues) {
  const a = antes && antes.huellas ? { valores: antes.valores || {}, huellas: antes.huellas } : { valores: {}, huellas: {} };
  const d = despues && despues.huellas ? { valores: despues.valores || {}, huellas: despues.huellas } : { valores: {}, huellas: {} };
  const ctx = { truncado: false };
  const cambios = [];
  const otros = new Set();

  const campos = [...new Set([...Object.keys(a.huellas), ...Object.keys(d.huellas)])];
  campos.forEach((campo) => {
    if (a.huellas[campo] === d.huellas[campo]) return;

    const hallado = buscarEntrada(campo);
    if (!hallado) { otros.add(campo); return; }

    const grupo = GRUPOS[hallado.entrada.grupo];
    const base = { campo, etiqueta: hallado.etiqueta, grupo };
    const opaco = () => ({ ...base, tipo: 'opaco', antes: null, despues: null });
    const ca = clase(a, campo);
    const cd = clase(d, campo);

    if (ca === 'opaco' || cd === 'opaco') { cambios.push(opaco()); return; }

    if (ca === 'lista' || cd === 'lista') {
      /* Una lista contra un escalar es un cambio de forma: no hay diff útil que mostrar. */
      if ((ca !== 'lista' && ca !== 'ausente') || (cd !== 'lista' && cd !== 'ausente')) {
        cambios.push(opaco());
        return;
      }
      const la = ca === 'lista' ? a.valores[campo] : [];
      const ld = cd === 'lista' ? d.valores[campo] : [];
      const diff = hallado.entrada.tipo === 'comparables'
        ? diferenciarComparables(la, ld, ctx)
        : diferenciarFilas(la, ld, ctx);
      if (!diff.altas.length && !diff.bajas.length && !diff.modificadas.length) {
        cambios.push(opaco());
        return;
      }
      cambios.push({ ...base, tipo: 'lista', antes: null, despues: null, ...diff });
      return;
    }

    const valorAntes = ca === 'escalar' ? a.valores[campo] : null;
    const valorDespues = cd === 'escalar' ? d.valores[campo] : null;
    /* Un texto largo que cambió después del carácter 200 queda idéntico al recortarse: el
       evento diría "antes X, después X". Se registra como modificado sin valores. */
    if (typeof valorAntes === 'string' && valorAntes === valorDespues) {
      cambios.push(opaco());
      return;
    }
    cambios.push({ ...base, tipo: 'escalar', antes: valorAntes, despues: valorDespues });
  });

  const orden = Object.keys(GRUPOS).map((k) => GRUPOS[k]);
  cambios.sort((x, y) => (orden.indexOf(x.grupo) - orden.indexOf(y.grupo))
    || (x.campo < y.campo ? -1 : x.campo > y.campo ? 1 : 0));

  let truncado = ctx.truncado;
  let resultado = cambios;
  if (cambios.length > TOPE_CAMBIOS) {
    resultado = cambios.slice(0, TOPE_CAMBIOS);
    truncado = true;
  }
  let otrosCampos = [...otros].sort();
  if (otrosCampos.length > TOPE_CAMBIOS) {
    otrosCampos = otrosCampos.slice(0, TOPE_CAMBIOS);
    truncado = true;
  }
  return { cambios: resultado, otrosCampos, truncado };
}

module.exports = {
  GRUPOS,
  TOPE_CAMBIOS,
  TOPE_CADENA,
  extraerEstadoClave,
  diferenciar,
};
