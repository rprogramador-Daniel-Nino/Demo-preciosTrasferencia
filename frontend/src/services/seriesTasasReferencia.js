/* seriesTasasReferencia.js — lógica pura para consultar una serie histórica guardada en
   Firestore con la forma `{ fechaIso: valor }` (p. ej. `seriesTasasReferencia/prime`,
   `functions/primeBanrep.js`). Sin fetch ni Firestore aquí: solo la búsqueda por fecha. */

const MS_POR_DIA = 24 * 60 * 60 * 1000;

/** Valor vigente en `fecha` (ISO 'YYYY-MM-DD') dentro de `datos`: coincidencia exacta
 *  primero (el caso normal para una serie diaria como Prime). Si `fecha` cae en fin de
 *  semana o festivo sin dato propio, retrocede día a día hasta `maxDiasAtras` buscando el
 *  último valor publicado — nunca interpola ni inventa uno. `null` si no encuentra nada
 *  dentro de esa ventana, o si `fecha`/`datos` no son válidos. */
export function valorVigenteEnFecha(datos, fecha, maxDiasAtras = 10) {
  if (!datos || typeof fecha !== 'string') return null;
  if (typeof datos[fecha] === 'number') return datos[fecha];

  const base = new Date(`${fecha}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return null;

  for (let i = 1; i <= maxDiasAtras; i++) {
    const anterior = new Date(base.getTime() - i * MS_POR_DIA).toISOString().slice(0, 10);
    if (typeof datos[anterior] === 'number') return datos[anterior];
  }
  return null;
}

/** El valor más reciente publicado en o antes de `fecha`, SIN el límite de `maxDiasAtras`
 *  — a diferencia de `valorVigenteEnFecha`. Último recurso: se usa solo después de haber
 *  intentado el refresco bajo demanda (ver refrescarTasaPrestamo.js/PrestamoTasas.jsx) y
 *  confirmado que la fuente no tiene nada más nuevo que publicar — en ese caso, usar el
 *  último dato real sigue siendo mejor que dejarlo en blanco (nunca interpola ni inventa:
 *  el valor es real, solo más viejo que la ventana normal de tolerancia). Devuelve
 *  `{valor, fecha}` con la fecha real encontrada (para que quien lo revise sepa que no es
 *  del día pedido), o `null` si no hay ningún dato en o antes de `fecha`. */
export function valorMasRecienteDisponible(datos, fecha) {
  if (!datos || typeof fecha !== 'string') return null;
  let mejorFecha = null;
  for (const f of Object.keys(datos)) {
    if (typeof datos[f] !== 'number') continue;
    if (f > fecha) continue;
    if (mejorFecha === null || f > mejorFecha) mejorFecha = f;
  }
  if (mejorFecha === null) return null;
  return { valor: datos[mejorFecha], fecha: mejorFecha };
}
