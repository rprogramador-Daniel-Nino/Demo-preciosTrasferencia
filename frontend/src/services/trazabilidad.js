/* Trazabilidad del estudio: transforma los eventos de auditoría (`usuarios/{uid}/estudios/
   {id}/auditoria/*`, escritos por el disparador de `functions/`) en lo que pinta la vista.

   Módulo PURO: sin React ni Firebase, para probarlo con `node --test`. Los eventos son
   autodescriptivos (`etiqueta`, `grupo`), así que aquí no hay catálogo de campos.

   Formas:
   - evento: { seq, enMs, porUid, porNombre, porCorreo, tipo: 'creado'|'modificado'|'salto',
               atribucionIncierta, cambios: Cambio[], otrosCampos: string[], truncado }
   - Cambio: { campo, etiqueta, grupo, tipo: 'escalar'|'lista'|'opaco', antes, despues,
               altas?, bajas?, modificadas?: [{ id, subcampo, antes, despues }] }
   - Fila:   una línea de la línea de tiempo; `tipo` es el del EVENTO y `tipoCambio` el del
             cambio ('escalar'|'lista'|'opaco'|'otros'|'creado'). */

/** Ventana por defecto para fundir ediciones seguidas (el autoguardado parte una edición larga). */
export const VENTANA_AGRUPAR_MS = 10 * 60 * 1000;

/* Un `salto` no tiene autor (lo declara la autocuración del disparador): su fila queda con
   `porUid` vacío e `incierta: true` y la vista la señala. */
function filaBase(ev) {
  return {
    seq: ev.seq,
    enMs: ev.enMs,
    porUid: ev.porUid || '',
    porNombre: ev.porNombre || '',
    tipo: ev.tipo || 'modificado',
    incierta: ev.atribucionIncierta === true || ev.tipo === 'salto',
    truncado: ev.truncado === true,
  };
}

/**
 * Expande eventos en filas: una por cambio, una "otros" por los campos no detallados y una
 * "Estudio creado" por un evento de creación. Conserva el orden de entrada.
 */
export function aFilas(eventos) {
  const filas = [];
  (Array.isArray(eventos) ? eventos : []).forEach((ev) => {
    if (!ev) return;
    const base = filaBase(ev);
    const cambios = Array.isArray(ev.cambios) ? ev.cambios : [];
    const otros = Array.isArray(ev.otrosCampos) ? ev.otrosCampos : [];

    if (ev.tipo === 'creado') {
      filas.push({
        ...base, clave: `${ev.seq}:creado`, tipoCambio: 'creado', grupo: 'creado',
        etiqueta: 'Estudio creado', campo: '',
        antes: null, despues: null, altas: [], bajas: [], modificadas: [], otros: [],
      });
    }
    cambios.forEach((c, i) => {
      filas.push({
        ...base,
        clave: `${ev.seq}:${i}:${c.campo}`,
        tipoCambio: c.tipo || 'escalar',
        grupo: c.grupo || '',
        etiqueta: c.etiqueta || c.campo,
        campo: c.campo,
        antes: c.antes === undefined ? null : c.antes,
        despues: c.despues === undefined ? null : c.despues,
        altas: Array.isArray(c.altas) ? c.altas : [],
        bajas: Array.isArray(c.bajas) ? c.bajas : [],
        modificadas: Array.isArray(c.modificadas) ? c.modificadas : [],
        otros: [],
      });
    });
    if (otros.length) {
      filas.push({
        ...base, clave: `${ev.seq}:otros`, tipoCambio: 'otros', grupo: 'otros',
        etiqueta: 'Otros campos', campo: 'otros',
        antes: null, despues: null, altas: [], bajas: [], modificadas: [], otros: [...otros],
      });
    }
  });
  return filas;
}

const fundible = (f) => f.tipo === 'modificado' && f.tipoCambio === 'escalar' && !f.incierta && !!f.porUid;

/**
 * Une ediciones seguidas de la MISMA persona sobre el MISMO campo escalar dentro de la
 * ventana: primer `antes`, último `despues`, `repeticiones: n`. Solo se funde cuando la
 * última fila de ese campo es de la misma persona: si otra persona tocó el campo en medio,
 * fundir las de la primera ocultaría el cambio de la segunda. Las listas, los saltos y las
 * filas de autoría incierta nunca se funden. Acepta las filas en cualquier orden y devuelve
 * el mismo sentido (cronológico o más reciente primero).
 */
export function agruparFilas(filas, ventanaMs = VENTANA_AGRUPAR_MS) {
  const entrada = Array.isArray(filas) ? filas : [];
  if (!entrada.length) return [];
  const descendente = entrada.length > 1 && entrada[0].seq > entrada[entrada.length - 1].seq;
  const ordenadas = [...entrada].sort((a, b) => a.seq - b.seq);

  const salida = [];
  const ultimaPorCampo = new Map(); // campo → índice en `salida` de la última fila de ese campo
  ordenadas.forEach((f) => {
    const idx = f.campo ? ultimaPorCampo.get(f.campo) : undefined;
    const previa = idx === undefined ? null : salida[idx];
    if (
      previa && fundible(f) && fundible(previa)
      && previa.porUid === f.porUid
      && f.enMs - previa.enMs <= ventanaMs
    ) {
      salida[idx] = {
        ...previa,
        seq: f.seq,
        enMs: f.enMs,
        despues: f.despues,
        repeticiones: (previa.repeticiones || 1) + 1,
        enMsInicio: previa.enMsInicio === undefined ? previa.enMs : previa.enMsInicio,
        clave: f.clave,
      };
      return;
    }
    salida.push(f);
    if (f.campo) ultimaPorCampo.set(f.campo, salida.length - 1);
  });
  return descendente ? salida.reverse() : salida;
}

/**
 * Cuántos cambios hizo cada persona, el más activo primero. Cuenta cada cambio detallado, un
 * punto por los "otros campos" de un guardado y uno por crear el estudio. Los saltos no
 * tienen autor y no figuran: son la señal de que algo ocurrió sin registro, no una persona.
 */
export function resumenPorPersona(eventos) {
  const porUid = new Map();
  (Array.isArray(eventos) ? eventos : []).forEach((ev) => {
    if (!ev || ev.tipo === 'salto' || !ev.porUid) return;
    const n = ev.tipo === 'creado'
      ? 1
      : (Array.isArray(ev.cambios) ? ev.cambios.length : 0)
        + (Array.isArray(ev.otrosCampos) && ev.otrosCampos.length ? 1 : 0);
    const actual = porUid.get(ev.porUid) || { porUid: ev.porUid, porNombre: '', cambios: 0 };
    if (!actual.porNombre && ev.porNombre) actual.porNombre = ev.porNombre;
    actual.cambios += n;
    porUid.set(ev.porUid, actual);
  });
  return [...porUid.values()]
    .filter((p) => p.cambios > 0)
    .sort((a, b) => b.cambios - a.cambios);
}

/** Filtra por persona, grupo (etapa) y campo; un criterio vacío o ausente no filtra. */
export function filtrarFilas(filas, { porUid, grupo, campo } = {}) {
  return (Array.isArray(filas) ? filas : []).filter((f) =>
    (!porUid || f.porUid === porUid)
    && (!grupo || f.grupo === grupo)
    && (!campo || f.campo === campo));
}

/**
 * Las filas que ve la pantalla: primero se agrupa y después se filtra. Al revés, con un filtro
 * de persona las ediciones de A sobre un campo quedarían seguidas por haber quitado la de B
 * en medio, y se fundirían ocultando el cambio de B (y hasta diciendo «volvió al valor
 * original»). Agrupar antes es seguro: la fusión es por campo y solo junta filas de la misma
 * persona, así que el filtro (persona, etapa o campo) no parte ningún grupo ya formado.
 */
export function filasVisibles(filas, filtros, agrupar = true) {
  const base = agrupar ? agruparFilas(filas) : (Array.isArray(filas) ? filas : []);
  return filtrarFilas(base, filtros);
}

/* Campos que son dinero (pesos): los rubros del estado financiero (`t_*`), el monto de la
   operación y las cifras de cada comparable. El resto de números (año, tasas) no lleva
   separador de miles: «2025» no es «2.025». */
const CAMPOS_MONEDA = new Set(['monto_operacion', 'monto', 'seg_excluido', 's', 'c', 'op']);
const esMoneda = (campo) => typeof campo === 'string' && (campo.startsWith('t_') || CAMPOS_MONEDA.has(campo));

/* La moneda se muestra con 2 decimales como mucho; cualquier otro número (una tasa, un
   porcentaje) con su precisión natural: redondearlo mostraría un valor distinto del guardado
   —`0,041 → 0,044` se leería `0,04 → 0,04`—, que en una vista de auditoría es inadmisible. */
function decimalesNaturales(abs) {
  const crudo = String(abs);
  if (!/e/i.test(crudo)) return crudo;
  return abs.toFixed(20).replace(/0+$/, '').replace(/\.$/, '');
}

function numeroEsCo(n, conMiles) {
  if (!Number.isFinite(n) || Math.abs(n) >= 1e21) return String(n);
  const [ent, dec = ''] = (conMiles ? Math.abs(n).toFixed(2) : decimalesNaturales(Math.abs(n))).split('.');
  const decimales = dec.replace(/0+$/, '');
  const entero = conMiles ? ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : ent;
  const signo = n < 0 && (Number(ent) !== 0 || decimales) ? '-' : '';
  return `${signo}${entero}${decimales ? `,${decimales}` : ''}`;
}

/**
 * Valor legible: moneda es-CO (`12.400.000.000`) para los rubros en pesos, `—` para vacío,
 * Sí/No para booleanos y la cadena tal cual para el resto.
 */
export function formatearValor(valor, campo) {
  if (valor === null || valor === undefined || valor === '') return '—';
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
  if (typeof valor === 'number') return numeroEsCo(valor, esMoneda(campo));
  if (typeof valor === 'string') return valor;
  try { return JSON.stringify(valor); } catch { return String(valor); }
}

/** Igualdad profunda de valores CRUDOS (nunca de cadenas formateadas): `null` y `undefined`
 *  son lo mismo (ausente); números, textos, booleanos, listas y objetos se comparan por valor. */
export function valoresIguales(a, b) {
  const ausente = (v) => v === null || v === undefined;
  if (ausente(a) || ausente(b)) return ausente(a) && ausente(b);
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && valoresIguales(a[k], b[k]));
}

/** ¿Una fila unida (`repeticiones > 1`) terminó donde empezó? Sobre los valores crudos. */
export function volvioAlOriginal(fila) {
  return !!fila && fila.repeticiones > 1 && valoresIguales(fila.antes, fila.despues);
}

/**
 * `antes → despues` listos para mostrar. Una bandera que se enciende llega como `null → true`
 * (el estudio guarda `false` como ausente): sin esto se leería «— → Sí» y no «No → Sí».
 */
export function formatearAntesDespues(antes, despues, campo) {
  const esBandera = typeof antes === 'boolean' || typeof despues === 'boolean';
  const a = esBandera && (antes === null || antes === undefined) ? false : antes;
  const d = esBandera && (despues === null || despues === undefined) ? false : despues;
  return { antes: formatearValor(a, campo), despues: formatearValor(d, campo) };
}

/* ── Cadena de hash ──────────────────────────────────────────────────────────────────────
   Réplica de `functions/auditoriaHash.js`: el servidor sella cada evento con
   SHA-256(`${hashPrevio ?? ''}|${canonico(contenido)}`) y aquí se recalcula para comprobar que
   nadie tocó el registro. DEBE producir los mismos bytes: las dos pruebas comparten un vector
   fijo (`trazabilidad.test.js` y `auditoriaHash.test.js`). Si cambias algo aquí, cámbialo allá. */

/** JSON con claves ordenadas recursivamente, sin espacios; `undefined` nunca aparece. */
export function canonico(valor) {
  if (valor === undefined || valor === null) return 'null';
  if (Array.isArray(valor)) return `[${valor.map((x) => canonico(x)).join(',')}]`;
  if (typeof valor === 'object') {
    const claves = Object.keys(valor).filter((k) => valor[k] !== undefined).sort();
    return `{${claves.map((k) => `${JSON.stringify(k)}:${canonico(valor[k])}`).join(',')}}`;
  }
  return JSON.stringify(valor);
}

/* Campos del evento que entran al hash: todos menos `hash`, `hashPrevio` y `en` (la cubre `enMs`). */
function contenidoDe(ev) {
  const o = (v) => (v === undefined ? null : v);
  return {
    seq: o(ev.seq),
    enMs: o(ev.enMs),
    porUid: o(ev.porUid),
    porNombre: o(ev.porNombre),
    porCorreo: o(ev.porCorreo),
    tipo: o(ev.tipo),
    atribucionIncierta: o(ev.atribucionIncierta),
    cambios: o(ev.cambios),
    otrosCampos: o(ev.otrosCampos),
    truncado: o(ev.truncado),
  };
}

/** SHA-256 hexadecimal del evento encadenado a `hashPrevio` (`null` en el primero del estudio). */
export async function hashEvento(ev, hashPrevio) {
  const entrada = new TextEncoder().encode(`${hashPrevio ?? ''}|${canonico(contenidoDe(ev || {}))}`);
  const resumen = await globalThis.crypto.subtle.digest('SHA-256', entrada);
  return [...new Uint8Array(resumen)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Verifica la cadena de hash de los eventos cargados (en cualquier orden; se ordenan por `seq`).
 * `hayMas` dice si existen eventos más antiguos sin cargar (por defecto sí, el caso prudente).
 *
 * Detecta ediciones y borrados intermedios que no recalculen la cadena. NO detecta que se
 * borren los eventos más recientes (la cabecera no es legible desde el cliente) ni que alguien
 * con acceso de administrador recalcule toda la cadena (no hay HMAC ni ancla).
 *
 * Es «roto» (`integra: false`, `primerRoto` = `seq` del primer evento inconsistente) cuando:
 * - un `seq` no es un entero, o no es el siguiente al del evento anterior (hueco o repetido);
 * - un evento sellado no tiene el hash que sale de recalcularlo;
 * - un evento sellado no enlaza con el anterior: su `hashPrevio` debe ser el `hash` del último
 *   evento sellado que lo precede o, si no hay ninguno (los anteriores están sin sellar, o
 *   despojados de su hash), `null` —el servidor siempre escribe `null` ahí—;
 * - con `hayMas === false` (todo cargado), el primer evento no es el `seq` 1 o, estando
 *   sellado, su `hashPrevio` no es `null`. Con `hayMas`, el primero enlaza con un evento no
 *   cargado: solo se comprueba su propio hash.
 *
 * Un evento sin `hash` ('sin sellar') se cuenta en `sinSellar`. Si aparece DESPUÉS de uno
 * sellado no es una rotura: se informa aparte en `sinSellarTrasCadena` (`seq` del primero) —
 * puede ser legítimo (una instancia vieja de la función durante un despliegue) o un hash
 * borrado a mano—, y la cadena posterior sigue enlazando con el último evento sellado.
 *
 * Devuelve `{ integra, primerRoto, sinSellar, verificados, sinSellarTrasCadena }`.
 */
export async function verificarCadena(eventos, { hayMas = true } = {}) {
  const clave = (e) => (Number.isFinite(e.seq) ? e.seq : -Infinity); // los de seq inválido primero: se marcan antes que el hueco que causan
  const lista = (Array.isArray(eventos) ? eventos : []).filter(Boolean)
    .slice().sort((a, b) => clave(a) - clave(b));
  let roto = false;
  let primerRoto = null;
  let sinSellar = 0;
  let verificados = 0;
  let sinSellarTrasCadena = null;
  let ultimoSellado = null;
  const marcar = (seq) => { if (!roto) { roto = true; primerRoto = seq === undefined ? null : seq; } };
  const hayHash = (e) => typeof e.hash === 'string' && e.hash !== '';

  for (let i = 0; i < lista.length; i += 1) {
    const ev = lista[i];
    const previo = i > 0 ? lista[i - 1] : null;
    if (!Number.isInteger(ev.seq)) marcar(ev.seq);
    else if (previo && Number.isInteger(previo.seq) && ev.seq - previo.seq !== 1) marcar(ev.seq);
    if (i === 0 && !hayMas && ev.seq !== 1) marcar(ev.seq);

    if (!hayHash(ev)) {
      sinSellar += 1;
      if (ultimoSellado && sinSellarTrasCadena === null) sinSellarTrasCadena = ev.seq;
      continue;
    }
    verificados += 1;
    if ((await hashEvento(ev, ev.hashPrevio ?? null)) !== ev.hash) marcar(ev.seq);
    if (ultimoSellado) {
      if ((ev.hashPrevio ?? null) !== ultimoSellado.hash) marcar(ev.seq);
    } else if ((i > 0 || !hayMas) && (ev.hashPrevio ?? null) !== null) {
      marcar(ev.seq);
    }
    ultimoSellado = ev;
  }
  return { integra: !roto, primerRoto, sinSellar, verificados, sinSellarTrasCadena };
}
