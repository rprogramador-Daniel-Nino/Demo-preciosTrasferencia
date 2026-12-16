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
