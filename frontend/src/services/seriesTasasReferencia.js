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
