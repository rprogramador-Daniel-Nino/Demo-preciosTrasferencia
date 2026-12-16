/* Cadena de hashes del registro de auditoría del estudio.

   Cada evento lleva `hashPrevio` (el hash del evento anterior; `null` en el primero del
   estudio) y `hash` = SHA-256 hexadecimal de `${hashPrevio ?? ''}|${canonico(contenido)}`.
   `contenido` son TODOS los campos del evento salvo `hash`, `hashPrevio` (entra como prefijo)
   y `en` (la marca de tiempo de Firestore: la cubre `enMs`). Incluye `porNombre` y `porCorreo`
   porque editar el nombre de quien hizo un cambio es justo lo que haría un fraude.

   Este módulo es el original: `frontend/src/services/trazabilidad.js` (`canonico`,
   `hashEvento`, `verificarCadena`) lo replica byte a byte y ambas pruebas comparten un mismo
   vector fijo. Si cambias algo aquí, cambia lo mismo allá o la verificación del navegador
   reportará la cadena como rota. */

const crypto = require('crypto');

/** JSON con las claves ordenadas recursivamente, sin espacios. Los arreglos conservan su orden.
 *  `undefined` nunca aparece: una clave con `undefined` se omite y en un arreglo es `null`. */
function canonico(valor) {
  if (valor === undefined || valor === null) return 'null';
  if (Array.isArray(valor)) return `[${valor.map((x) => canonico(x)).join(',')}]`;
  if (typeof valor === 'object') {
    const claves = Object.keys(valor).filter((k) => valor[k] !== undefined).sort();
    return `{${claves.map((k) => `${JSON.stringify(k)}:${canonico(valor[k])}`).join(',')}}`;
  }
  return JSON.stringify(valor);
}

/** Los campos del evento que entran al hash (ver el encabezado). Lo ausente cuenta como `null`. */
function contenidoDe(evento) {
  const e = evento || {};
  const o = (v) => (v === undefined ? null : v);
  return {
    seq: o(e.seq),
    enMs: o(e.enMs),
    porUid: o(e.porUid),
    porNombre: o(e.porNombre),
    porCorreo: o(e.porCorreo),
    tipo: o(e.tipo),
    atribucionIncierta: o(e.atribucionIncierta),
    cambios: o(e.cambios),
    otrosCampos: o(e.otrosCampos),
    truncado: o(e.truncado),
  };
}

function hashEvento(evento, hashPrevio) {
  const entrada = `${hashPrevio ?? ''}|${canonico(contenidoDe(evento))}`;
  return crypto.createHash('sha256').update(entrada, 'utf8').digest('hex');
}

/** Encadena `eventos` (en orden de `seq` ascendente) a partir de `hashPrevio`: cada uno recibe
 *  el hash del anterior y el suyo. No modifica los de entrada. */
function sellar(eventos, hashPrevio) {
  let previo = hashPrevio === undefined ? null : hashPrevio;
  return eventos.map((e) => {
    const hash = hashEvento(e, previo);
    const sellado = { ...e, hashPrevio: previo, hash };
    previo = hash;
    return sellado;
  });
}

module.exports = { canonico, contenidoDe, hashEvento, sellar };
