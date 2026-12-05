/* Puerto a CommonJS de `extraerJSON` (frontend/src/services/comparablesEngine.js):
   escanea llaves balanceadas respetando cadenas, en vez de `texto.replace(fences).trim()`
   seguido de `JSON.parse` — ese reemplazo se queda corto en cuanto el modelo agrega una
   frase suelta antes o después del objeto (CLAUDE.md, «Respuestas de IA»), y los cuatro
   endpoints de extracción (RUT, Cámara, EEFF, Contrato) de `server.js`/`functions/index.js`
   hacían exactamente eso. Lógica idéntica a la del frontend: mantenerla sincronizada si
   cambia una de las dos (mismo criterio que ya aplica el comentario de `extraerJSON` del
   frontend respecto a `analisisSectorPrompts.js`/`analisisMercadoPrompts.js`). */
function extraerJSON(texto) {
  const s = String(texto || '');
  const inicio = s.indexOf('{');
  if (inicio < 0) throw new Error('La respuesta no contiene ningún objeto JSON.');
  let nivel = 0, enCadena = false, escapado = false, saneado = '';
  for (let i = inicio; i < s.length; i++) {
    const ch = s[i];
    if (enCadena) {
      if (escapado) {
        escapado = false;
      } else if (ch === '\\') {
        escapado = true;
      } else if (ch === '"') {
        let j = i + 1;
        while (j < s.length && /\s/.test(s[j])) j++;
        const siguiente = s[j];
        let cierreReal = siguiente === undefined || siguiente === ':' || siguiente === '}' || siguiente === ']';
        if (!cierreReal && siguiente === ',') {
          let k = j + 1;
          while (k < s.length && /\s/.test(s[k])) k++;
          cierreReal = k >= s.length || s[k] === '"';
        }
        if (cierreReal) enCadena = false;
        else saneado += '\\';
      }
      saneado += ch;
      continue;
    }
    if (ch === '"') { enCadena = true; saneado += ch; continue; }
    if (ch === '{') nivel++;
    else if (ch === '}') {
      nivel--;
      saneado += ch;
      if (nivel === 0) return JSON.parse(saneado);
      continue;
    }
    saneado += ch;
  }
  throw new Error('El objeto JSON de la respuesta quedó incompleto.');
}

module.exports = { extraerJSON };
