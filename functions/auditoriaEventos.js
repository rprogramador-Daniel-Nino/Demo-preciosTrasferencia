/* Planificación de los eventos de auditoría de un guardado del estudio.

   Módulo PURO (CommonJS, sin Firebase ni E/S): el disparador de Firestore (Tarea 3) lo llama
   dentro de su transacción con la cabecera leída (`auditoriaCabeza/actual`), y él decide qué
   eventos hay que escribir y cómo queda la cabecera. Lo que este módulo NO hace: asignar
   `en`, `hashPrevio` ni `hash` (los pone el disparador al encadenar), ni leer ni escribir nada.

   Autocuración (spec 2026-12-16-trazabilidad-estudio-design.md, "Autocuración"): la cabecera
   guarda el `estadoClave` posterior al último evento registrado. Si el `antes` del guardado
   actual ya no coincide con él, es que ocurrió un guardado cuyo evento nunca llegó; se
   declara primero un evento `salto` con ese hueco (autor indeterminado) y luego el evento
   normal. Sin cabecera (primer evento tras el despliegue) el `antes` ES la línea base: no
   se inventa un salto contra algo que nunca se registró.

   Formas:
   - cabeza:  { seq, hash, estadoClave, updateTimeMs } | null
   - autor:   { uid, nombre, correo, incierto }
   - evento:  { seq, enMs, porUid, porNombre, porCorreo, tipo, atribucionIncierta,
                cambios, otrosCampos, truncado }   (nunca undefined) */

const { extraerEstadoClave, diferenciar } = require('./auditoriaEstudio');

function hayDiferencias(diff) {
  return diff.cambios.length > 0 || diff.otrosCampos.length > 0;
}

function texto(v) {
  return typeof v === 'string' ? v : '';
}

/* Planifica los eventos de un guardado.
   - antes:   datos previos del estudio (null si el estudio se crea ahora).
   - despues: datos nuevos.
   - cabeza:  cabecera actual de la auditoría (null si aún no existe).
   - autor:   quién guardó; `incierto` si no se pudo determinar con certeza.
   - enMs:    `updateTime` del guardado, en milisegundos.
   - antesDesconocido: el disparador no pudo leer el `antes` (payload demasiado grande). Con
     cabecera se compara `cabeza.estadoClave` → `despues` directo, sin salto (el hueco y el
     cambio propio se funden en un único evento con `atribucionIncierta`). Sin cabecera no
     hay nada contra qué comparar: no se emite evento y se devuelve la cabecera base (el único
     caso con `cabezaNueva` no nula sin eventos).
   - Evento superado: si hay cabecera y `enMs <= cabeza.updateTimeMs`, este guardado ya lo
     cubrió uno posterior (entrega fuera de orden) o es una reentrega: no se emite nada ni se
     retrocede la cabecera, también con `antesDesconocido`. Sin esto, un evento tardío
     compararía su `antes` (más viejo) contra la cabecera (más nueva) y fabricaría un salto falso.
   Devuelve `{ eventos, cabezaNueva }`. Sin nada que escribir: `eventos: []` y
   `cabezaNueva: null` (el disparador no toca la cabecera). */
function planificarEventos({ antes, despues, cabeza, autor, enMs, antesDesconocido }) {
  if (cabeza && Number.isFinite(cabeza.updateTimeMs) && enMs <= cabeza.updateTimeMs) {
    return { eventos: [], cabezaNueva: null };
  }
  const quien = autor || {};
  const estadoDespues = extraerEstadoClave(despues);
  const eventos = [];
  let seq = (cabeza && Number.isFinite(cabeza.seq) ? cabeza.seq : 0) + 1;

  function nuevoEvento(tipo, diff, atribucionIncierta, firmado) {
    return {
      seq: seq++,
      enMs,
      porUid: firmado ? texto(quien.uid) : '',
      porNombre: firmado ? texto(quien.nombre) : '',
      porCorreo: firmado ? texto(quien.correo) : '',
      tipo,
      atribucionIncierta,
      cambios: diff.cambios,
      otrosCampos: diff.otrosCampos,
      truncado: diff.truncado,
    };
  }

  if (antesDesconocido === true) {
    if (!cabeza || !cabeza.estadoClave) {
      /* Línea base: conserva seq y hash de una cabecera existente (sin estadoClave) en vez de
         reiniciarlos. */
      return {
        eventos: [],
        cabezaNueva: {
          seq: cabeza && Number.isFinite(cabeza.seq) ? cabeza.seq : 0,
          hash: cabeza && cabeza.hash !== undefined ? cabeza.hash : null,
          estadoClave: estadoDespues,
          updateTimeMs: enMs,
        },
      };
    }
    const diff = diferenciar(cabeza.estadoClave, estadoDespues);
    if (hayDiferencias(diff)) eventos.push(nuevoEvento('modificado', diff, true, true));
  } else if (antes === null || antes === undefined) {
    eventos.push(nuevoEvento('creado', { cambios: [], otrosCampos: [], truncado: false }, quien.incierto === true, true));
  } else {
    const estadoAntes = extraerEstadoClave(antes);
    if (cabeza && cabeza.estadoClave) {
      const hueco = diferenciar(cabeza.estadoClave, estadoAntes);
      if (hayDiferencias(hueco)) eventos.push(nuevoEvento('salto', hueco, true, false));
    }
    const diff = diferenciar(estadoAntes, estadoDespues);
    if (hayDiferencias(diff)) eventos.push(nuevoEvento('modificado', diff, quien.incierto === true, true));
  }

  if (!eventos.length) return { eventos: [], cabezaNueva: null };

  return {
    eventos,
    cabezaNueva: {
      seq: eventos[eventos.length - 1].seq,
      hash: cabeza && cabeza.hash !== undefined ? cabeza.hash : null,
      estadoClave: estadoDespues,
      updateTimeMs: enMs,
    },
  };
}

module.exports = { planificarEventos };
