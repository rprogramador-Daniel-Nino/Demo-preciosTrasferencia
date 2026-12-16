const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');

/* Rotada el 2026-10-05: la versión anterior quedó inválida en Anthropic y, de paso, un
   fragmento de ambas claves (pruebas y producción) se expuso sin querer en una sesión de
   depuración. `defineSecret` ata la función a una versión concreta EN EL MOMENTO DEL
   DEPLOY, así que una rotación en Secret Manager no basta: hace falta un deploy real
   (no "Skipped (No changes detected)") para que la función recoja la versión nueva. */
const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');
const GEMINI_MODEL_DEFAULT = 'gemini-3.5-flash';

/* Para la alerta por correo si falla PRIME/TMC/SOFR/Moody's (ver más abajo, junto a esos
   cuatro `onSchedule`): Gmail por SMTP con una Contraseña de aplicación de una cuenta
   existente del dominio, no un servicio transaccional de terceros. */
const GMAIL_USER = defineSecret('GMAIL_USER');
const GMAIL_APP_PASSWORD = defineSecret('GMAIL_APP_PASSWORD');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const {
  debeCaerAGemini, aPeticionGemini, aRespuestaAnthropic, PROVEEDOR_GEMINI, CABECERA_PROVEEDOR,
} = require('./fallbackGemini');
const { extraerJSON } = require('./extraerJSON');
const { peticionDeOrigenPermitido } = require('./origenesPermitidos');
const { crearLimitadorPorIp, ipDeLaPeticion } = require('./limitadorTasa');
const { peticionAutenticada } = require('./verificarSesion');
const { politicaClaude, politicaGemini } = require('./politicaModelos');

/* Filtro común de las cinco funciones HTTP públicas (`claude`, `gemini`, `extraerRut`,
   `extraerCamara`, `generarAnalisisSector`): todas hablan con una API de pago
   (Anthropic/Gemini) y ninguna comprobaba sesión, solo el método HTTP. Ver
   verificarSesion.js, origenesPermitidos.js y limitadorTasa.js para el porqué de cada
   capa. Mismo filtro que server.js. Un limitador por función: que una se llene no debe
   tapar a las demás. */
const limitadorClaude = crearLimitadorPorIp({ maxPorMinuto: 20 });
const limitadorGemini = crearLimitadorPorIp({ maxPorMinuto: 20 });
const limitadorExtraerRut = crearLimitadorPorIp({ maxPorMinuto: 20 });
const limitadorExtraerCamara = crearLimitadorPorIp({ maxPorMinuto: 20 });
const limitadorExtraerEeff = crearLimitadorPorIp({ maxPorMinuto: 20 });
const limitadorExtraerContrato = crearLimitadorPorIp({ maxPorMinuto: 20 });
const limitadorAnalisisSector = crearLimitadorPorIp({ maxPorMinuto: 20 });
async function bloqueadoAcceso(req, res, limitador) {
  if (!(await peticionAutenticada(req))) {
    res.status(401).json({ error: 'Se requiere iniciar sesión.' });
    return true;
  }
  if (!peticionDeOrigenPermitido(req)) {
    res.status(403).json({ error: 'Origen no permitido.' });
    return true;
  }
  if (!limitador.permitir(ipDeLaPeticion(req))) {
    res.status(429).json({ error: 'Demasiadas solicitudes; intente de nuevo en un minuto.' });
    return true;
  }
  return false;
}

/* Atiende con Gemini una petición que venía para Claude y devuelve la respuesta ya con forma
   de Anthropic. Si Gemini tampoco puede, se devuelve el error ORIGINAL de Anthropic: es el
   que explica por qué se llegó hasta aquí, y taparlo con un fallo de Gemini manda a depurar
   al proveedor equivocado.

   Mismo comportamiento que en `server.js`; las dos comparten `fallbackGemini.js`. */
async function atenderConGemini(cuerpoOriginal, errorAnthropic, statusAnthropic) {
  const original = { status: statusAnthropic, cuerpo: errorAnthropic, proveedor: 'anthropic' };

  const apiKey = GEMINI_API_KEY.value();
  if (!apiKey) {
    console.error('Claude no pudo atender y no hay GEMINI_API_KEY para el fallback.');
    return original;
  }

  console.warn(`[fallback] Claude no pudo atender (HTTP ${statusAnthropic}); se atiende con ${GEMINI_MODEL_DEFAULT}.`);

  try {
    const upstream = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL_DEFAULT}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(aPeticionGemini(cuerpoOriginal)),
        /* El mismo corte que /api/gemini: Hosting tumba el rewrite a los 60 s, y este
           camino ya gastó tiempo en el intento contra Anthropic. */
        signal: AbortSignal.timeout(GEMINI_CORTE_MS),
      }
    );
    const datos = await upstream.json();
    const traducida = upstream.ok ? aRespuestaAnthropic(datos, GEMINI_MODEL_DEFAULT) : null;
    if (!traducida) {
      console.error('El fallback a Gemini tampoco devolvió texto:', datos);
      return original;
    }
    return { status: 200, cuerpo: traducida, proveedor: PROVEEDOR_GEMINI };
  } catch (err) {
    console.error('Error llamando a Gemini como fallback de Claude:', err);
    return original;
  }
}

// Proxy hacia la API de Anthropic. El frontend llama a /api/claude,
// nunca directo a api.anthropic.com — así la key queda oculta.
exports.claude = onRequest(
  /* GEMINI_API_KEY también: cuando Anthropic no puede atender —sin saldo, con el límite de
     peticiones alcanzado o sobrecargado— esta misma función responde con Gemini, y sin el
     secreto declarado aquí `GEMINI_API_KEY.value()` llega vacío en producción. */
  {
    secrets: [ANTHROPIC_API_KEY, GEMINI_API_KEY],
    region: 'us-central1', cors: true, timeoutSeconds: 180,
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    if (await bloqueadoAcceso(req, res, limitadorClaude)) return;
    try {
      const apiKey = ANTHROPIC_API_KEY.value();
      if (!apiKey) {
        res.status(500).json({ error: 'ANTHROPIC_API_KEY no está configurada en Secret Manager.' });
        return;
      }

      /* Modelo por defecto (Haiku), lista blanca y techo de max_tokens: ver
         politicaModelos.js. Antes el cuerpo se reenviaba tal cual. */
      const politica = politicaClaude(req.body);
      if (politica.error) {
        res.status(400).json({ error: { message: politica.error } });
        return;
      }
      const body = politica.body;

      const upstream = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
      });

      const data = await upstream.json();

      if (debeCaerAGemini(upstream.status, data)) {
        const respuesta = await atenderConGemini(body, data, upstream.status);
        res.set(CABECERA_PROVEEDOR, respuesta.proveedor);
        res.status(respuesta.status).json(respuesta.cuerpo);
        return;
      }

      res.set(CABECERA_PROVEEDOR, 'anthropic');
      res.status(upstream.status).json(data);
    } catch (err) {
      console.error('Error llamando a Anthropic:', err);
      res.status(502).json({ error: { message: 'No se pudo contactar a la API de Claude: ' + err.message } });
    }
  }
);

/* Firebase Hosting corta a los 60 s toda petición que llega por un rewrite hacia una
   función, sin importar el `timeoutSeconds` de esta. Cuando eso pasaba, el navegador
   recibía un 502 opaco del borde y la curación por IA perdía el lote entero. Cortando
   nosotros a los 50 s la función alcanza a responder un error propio, con cuerpo JSON
   y código reintentable, antes de que el borde tumbe la conexión.
   Deliberadamente NO está en `server.js`: en local no existe ese techo, y /api/gemini
   también sirve lecturas de PDF grandes que legítimamente tardan más. */
const GEMINI_CORTE_MS = 50_000;

// Proxy hacia la API de Gemini. El frontend llama a /api/gemini para lectura/OCR
// de documentos (más económico que Claude para esta tarea), nunca directo a
// generativelanguage.googleapis.com — así la key queda oculta.
exports.gemini = onRequest(
  {
    secrets: [GEMINI_API_KEY], region: 'us-central1', cors: true, timeoutSeconds: 180,
    /* 512 MiB y no los 256 por defecto, con la concurrencia limitada: la curación por
       IA dispara varios lotes a la vez y con los 80 por instancia de fábrica todos
       caían en la misma, parseando respuestas grandes en paralelo. Una instancia que
       se queda sin memoria también se ve desde el navegador como un 502. */
    memory: '512MiB',
    concurrency: 8,
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    if (await bloqueadoAcceso(req, res, limitadorGemini)) return;
    try {
      const apiKey = GEMINI_API_KEY.value();
      if (!apiKey) {
        res.status(500).json({ error: 'GEMINI_API_KEY no está configurada en Secret Manager.' });
        return;
      }

      const { model, ...body } = req.body || {};
      const politica = politicaGemini(model, GEMINI_MODEL_DEFAULT);
      if (politica.error) {
        res.status(400).json({ error: politica.error });
        return;
      }
      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${politica.modelo}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(GEMINI_CORTE_MS),
        }
      );

      const data = await upstream.json();
      res.status(upstream.status).json(data);
    } catch (err) {
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        console.error(`Gemini no respondió en ${GEMINI_CORTE_MS / 1000} s; se corta antes del límite de Hosting.`);
        res.status(504).json({
          error: 'La consulta a Gemini superó el tiempo disponible.',
          detail: `Sin respuesta en ${GEMINI_CORTE_MS / 1000} s. Reintente con menos elementos por consulta.`,
        });
        return;
      }
      console.error('Error llamando a Gemini:', err);
      res.status(502).json({ error: 'No se pudo contactar a la API de Gemini.', detail: err.message });
    }
  }
);

// Proxy para extracción de RUT con visión/documentos, vía Gemini (lectura de
// archivos: más económico que Claude para esta tarea).
exports.extraerRut = onRequest(
  { secrets: [GEMINI_API_KEY], region: 'us-central1', cors: true, timeoutSeconds: 180 },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    if (await bloqueadoAcceso(req, res, limitadorExtraerRut)) return;
    try {
      const apiKey = GEMINI_API_KEY.value();
      if (!apiKey) {
        res.status(500).json({ error: 'GEMINI_API_KEY no está configurada en Secret Manager.' });
        return;
      }

      const { archivo_base64, tipo } = req.body || {};
      if (!archivo_base64) {
        res.status(400).json({ error: 'Falta archivo_base64.' });
        return;
      }

      /* El `tipo` que manda el navegador YA es el MIME real del archivo (`file.type` de la
         File API) — HEIC/WEBP incluidos, que Gemini Vision sí acepta. Antes se descartaba
         ese dato y se reducía a solo 3 valores fijos, así que una foto de celular (iOS
         suele mandar `image/heic`, a veces vacío) se mandaba a Gemini etiquetada como
         `image/jpeg` sobre bytes que no lo eran, y la lectura fallaba sin ningún síntoma
         distinguible de un OCR genuino mal leído. Se usa tal cual cuando ya es un MIME de
         imagen o PDF reconocible; el heurístico de antes queda solo para el caso raro en que
         no lo sea (o venga vacío). */
      const mimeType = /^(?:image\/|application\/pdf)/i.test(tipo || '')
        ? tipo
        : ((tipo || '').includes('pdf') ? 'application/pdf' : 'image/jpeg');

      const promptText = "Extrae la información de este RUT colombiano (DIAN) en formato JSON estricto con las siguientes llaves:\n"
        + "- nit: string con dígito de verificación (ej: '900123456-7')\n"
        + "- razon_social: string con la razón social o nombre completo\n"
        + "- municipio: string con la ciudad o municipio principal de la dirección\n"
        + "- direccion: string con la dirección física\n"
        + "- ciiu: string con el código de actividad económica principal (4 dígitos, casilla 46 o 'Código CIIU')\n"
        + "- representante_legal: string con el nombre completo del representante legal, si figura en el documento\n"
        + "- responsabilidades: array de strings con los códigos de casillas 53/54 (ej: ['05', '09', '14', '48'])\n"
        + "- confianza: número de 0 a 100\n\n"
        + "Responde ÚNICAMENTE con el objeto JSON válido sin marcas markdown.";

      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL_DEFAULT}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{
              parts: [
                { inline_data: { mime_type: mimeType, data: archivo_base64 } },
                { text: promptText }
              ]
            }]
          }),
        }
      );

      const data = await upstream.json();
      const cand = data && data.candidates && data.candidates[0];
      const texto = cand && cand.content && cand.content.parts
        ? cand.content.parts.map(p => p.text || '').join('')
        : '';
      if (upstream.ok && texto) {
        /* `extraerJSON` (no un `.replace(fences).trim()` + `JSON.parse` a secas): escanea
           llaves balanceadas, así que una frase colgada antes o después del objeto —algo que
           Gemini hace con cierta frecuencia— no tira la extracción entera a un 502 (CLAUDE.md,
           «Respuestas de IA»). */
        const parsed = extraerJSON(texto);
        res.json({
          ...parsed,
          /* Namespaced para no chocar con los campos reales extraídos del RUT. Misma
             forma que `usage` de /api/claude, para que el frontend reutilice un solo
             extractor de uso al registrar el gasto de IA. */
          _uso: {
            modelo: GEMINI_MODEL_DEFAULT,
            proveedor: 'gemini',
            usage: {
              input_tokens: (data.usageMetadata && data.usageMetadata.promptTokenCount) || 0,
              output_tokens: (data.usageMetadata && data.usageMetadata.candidatesTokenCount) || 0,
            },
          },
        });
      } else {
        res.status(upstream.status).json({ error: 'No se pudo extraer el RUT', raw: data });
      }
    } catch (err) {
      console.error('Error extrayendo RUT:', err);
      res.status(502).json({ error: 'Error procesando RUT con Gemini API', detail: err.message });
    }
  }
);

// Proxy para extracción del Certificado de Existencia y Representación Legal
// (Cámara de Comercio), vía Gemini Vision — mismo patrón que el RUT.
exports.extraerCamara = onRequest(
  { secrets: [GEMINI_API_KEY], region: 'us-central1', cors: true, timeoutSeconds: 180 },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    if (await bloqueadoAcceso(req, res, limitadorExtraerCamara)) return;
    try {
      const apiKey = GEMINI_API_KEY.value();
      if (!apiKey) {
        res.status(500).json({ error: 'GEMINI_API_KEY no está configurada en Secret Manager.' });
        return;
      }

      const { archivo_base64, tipo } = req.body || {};
      if (!archivo_base64) {
        res.status(400).json({ error: 'Falta archivo_base64.' });
        return;
      }

      /* El `tipo` que manda el navegador YA es el MIME real del archivo (`file.type` de la
         File API) — HEIC/WEBP incluidos, que Gemini Vision sí acepta. Antes se descartaba
         ese dato y se reducía a solo 3 valores fijos, así que una foto de celular (iOS
         suele mandar `image/heic`, a veces vacío) se mandaba a Gemini etiquetada como
         `image/jpeg` sobre bytes que no lo eran, y la lectura fallaba sin ningún síntoma
         distinguible de un OCR genuino mal leído. Se usa tal cual cuando ya es un MIME de
         imagen o PDF reconocible; el heurístico de antes queda solo para el caso raro en que
         no lo sea (o venga vacío). */
      const mimeType = /^(?:image\/|application\/pdf)/i.test(tipo || '')
        ? tipo
        : ((tipo || '').includes('pdf') ? 'application/pdf' : 'image/jpeg');

      const promptText = "Extrae la información de este Certificado de Existencia y Representación Legal (Cámara de Comercio de Colombia) en formato JSON estricto con las siguientes llaves:\n"
        + "- razon_social: string con la razón social o denominación social completa\n"
        + "- nit: string con dígito de verificación (ej: '900123456-7')\n"
        + "- matricula: string con el número de matrícula mercantil, si figura\n"
        + "- fecha_constitucion: string con la fecha de constitución tal como aparece en el documento (ej: '15 de marzo de 2018')\n"
        + "- objeto_social: string con el objeto social completo, o su resumen si es muy extenso\n"
        + "- representante_legal: string con el nombre completo del representante legal o gerente\n"
        + "- confianza: número de 0 a 100\n\n"
        + "Responde ÚNICAMENTE con el objeto JSON válido sin marcas markdown.";

      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL_DEFAULT}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{
              parts: [
                { inline_data: { mime_type: mimeType, data: archivo_base64 } },
                { text: promptText }
              ]
            }]
          }),
        }
      );

      const data = await upstream.json();
      const cand = data && data.candidates && data.candidates[0];
      const texto = cand && cand.content && cand.content.parts
        ? cand.content.parts.map(p => p.text || '').join('')
        : '';
      if (upstream.ok && texto) {
        /* `extraerJSON` (no un `.replace(fences).trim()` + `JSON.parse` a secas): escanea
           llaves balanceadas, así que una frase colgada antes o después del objeto —algo que
           Gemini hace con cierta frecuencia— no tira la extracción entera a un 502 (CLAUDE.md,
           «Respuestas de IA»). */
        const parsed = extraerJSON(texto);
        res.json({
          ...parsed,
          _uso: {
            modelo: GEMINI_MODEL_DEFAULT,
            proveedor: 'gemini',
            usage: {
              input_tokens: (data.usageMetadata && data.usageMetadata.promptTokenCount) || 0,
              output_tokens: (data.usageMetadata && data.usageMetadata.candidatesTokenCount) || 0,
            },
          },
        });
      } else {
        res.status(upstream.status).json({ error: 'No se pudo extraer la Cámara de Comercio', raw: data });
      }
    } catch (err) {
      console.error('Error extrayendo Cámara de Comercio:', err);
      res.status(502).json({ error: 'Error procesando Cámara de Comercio con Gemini API', detail: err.message });
    }
  }
);

/* Fase 8 de los estudios tipo préstamo: lectura de EEFF (a menudo PDFs escaneados sin capa
   de texto — confirmado en 2 de 3 casos reales revisados, Suma y parte de Alciautos), vía
   Gemini Vision, mismo patrón que RUT/Cámara. No se pagina: Gemini ya acepta el PDF completo
   como `inline_data` igual que las otras dos rutas; si en la práctica aparece un límite de
   tamaño, se revisita entonces. */
exports.extraerEeff = onRequest(
  { secrets: [GEMINI_API_KEY], region: 'us-central1', cors: true, timeoutSeconds: 180 },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    if (await bloqueadoAcceso(req, res, limitadorExtraerEeff)) return;
    try {
      const apiKey = GEMINI_API_KEY.value();
      if (!apiKey) {
        res.status(500).json({ error: 'GEMINI_API_KEY no está configurada en Secret Manager.' });
        return;
      }

      const { archivo_base64, tipo } = req.body || {};
      if (!archivo_base64) {
        res.status(400).json({ error: 'Falta archivo_base64.' });
        return;
      }

      /* El `tipo` que manda el navegador YA es el MIME real del archivo (`file.type` de la
         File API) — HEIC/WEBP incluidos, que Gemini Vision sí acepta. Antes se descartaba
         ese dato y se reducía a solo 3 valores fijos, así que una foto de celular (iOS
         suele mandar `image/heic`, a veces vacío) se mandaba a Gemini etiquetada como
         `image/jpeg` sobre bytes que no lo eran, y la lectura fallaba sin ningún síntoma
         distinguible de un OCR genuino mal leído. Se usa tal cual cuando ya es un MIME de
         imagen o PDF reconocible; el heurístico de antes queda solo para el caso raro en que
         no lo sea (o venga vacío). */
      const mimeType = /^(?:image\/|application\/pdf)/i.test(tipo || '')
        ? tipo
        : ((tipo || '').includes('pdf') ? 'application/pdf' : 'image/jpeg');

      const promptText = "Extrae la información de la nota de partes relacionadas/vinculados económicos de estos Estados Financieros en formato JSON estricto con las siguientes llaves:\n"
        + "- es_separado: boolean — true si los estados financieros son SEPARADOS/INDIVIDUALES, false si son CONSOLIDADOS (revisa el título del estado o el dictamen del revisor fiscal), null si no se puede determinar\n"
        + "- unidad: string — 'pesos' o 'miles de pesos', según cómo estén expresadas las cifras en el estado\n"
        + "- saldo_partes_relacionadas: number — el saldo de cuentas por cobrar o por pagar a partes relacionadas/vinculados económicos al cierre del ejercicio, EN LA MISMA unidad que el resto del estado (no conviertas a pesos si está en miles), null si no lo encuentra\n"
        + "- vinculado: string con el nombre de la parte relacionada principal mencionada en la nota, null si no aplica\n"
        + "- nota_texto: string con el texto literal de la nota de partes relacionadas/vinculados económicos (o su extracto más relevante si es muy extensa), null si no existe esa nota\n"
        + "- confianza: número de 0 a 100\n\n"
        + "NO inviertas ni estimes ningún valor que no encuentres publicado: usa null.\n"
        + "Responde ÚNICAMENTE con el objeto JSON válido sin marcas markdown.";

      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL_DEFAULT}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{
              parts: [
                { inline_data: { mime_type: mimeType, data: archivo_base64 } },
                { text: promptText }
              ]
            }]
          }),
        }
      );

      const data = await upstream.json();
      const cand = data && data.candidates && data.candidates[0];
      const texto = cand && cand.content && cand.content.parts
        ? cand.content.parts.map(p => p.text || '').join('')
        : '';
      if (upstream.ok && texto) {
        /* `extraerJSON` (no un `.replace(fences).trim()` + `JSON.parse` a secas): escanea
           llaves balanceadas, así que una frase colgada antes o después del objeto —algo que
           Gemini hace con cierta frecuencia— no tira la extracción entera a un 502 (CLAUDE.md,
           «Respuestas de IA»). */
        const parsed = extraerJSON(texto);
        res.json({
          ...parsed,
          _uso: {
            modelo: GEMINI_MODEL_DEFAULT,
            proveedor: 'gemini',
            usage: {
              input_tokens: (data.usageMetadata && data.usageMetadata.promptTokenCount) || 0,
              output_tokens: (data.usageMetadata && data.usageMetadata.candidatesTokenCount) || 0,
            },
          },
        });
      } else {
        res.status(upstream.status).json({ error: 'No se pudo extraer los EEFF', raw: data });
      }
    } catch (err) {
      console.error('Error extrayendo EEFF:', err);
      res.status(502).json({ error: 'Error procesando EEFF con Gemini API', detail: err.message });
    }
  }
);

/* Síntesis de contratos de crédito/mutuo entre vinculados, vía Gemini Vision, mismo patrón
   que RUT/Cámara/EEFF. Se carga en el paso 1 (Contribuyente → Ingesta Inteligente de
   Documentos), uno por contrato: cada respuesta se agrega a `estudio.sintesisContratos`
   (un elemento por contrato) y de ahí la toma `actualizarTablasOperacionesOoxml`
   (docxRelleno.js) para "II.A Contratos de Créditos" — nunca se inventa una síntesis que no
   salga de un contrato real. */
exports.extraerContrato = onRequest(
  { secrets: [GEMINI_API_KEY], region: 'us-central1', cors: true, timeoutSeconds: 180 },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    if (await bloqueadoAcceso(req, res, limitadorExtraerContrato)) return;
    try {
      const apiKey = GEMINI_API_KEY.value();
      if (!apiKey) {
        res.status(500).json({ error: 'GEMINI_API_KEY no está configurada en Secret Manager.' });
        return;
      }

      const { archivo_base64, tipo } = req.body || {};
      if (!archivo_base64) {
        res.status(400).json({ error: 'Falta archivo_base64.' });
        return;
      }

      /* El `tipo` que manda el navegador YA es el MIME real del archivo (`file.type` de la
         File API) — HEIC/WEBP incluidos, que Gemini Vision sí acepta. Antes se descartaba
         ese dato y se reducía a solo 3 valores fijos, así que una foto de celular (iOS
         suele mandar `image/heic`, a veces vacío) se mandaba a Gemini etiquetada como
         `image/jpeg` sobre bytes que no lo eran, y la lectura fallaba sin ningún síntoma
         distinguible de un OCR genuino mal leído. Se usa tal cual cuando ya es un MIME de
         imagen o PDF reconocible; el heurístico de antes queda solo para el caso raro en que
         no lo sea (o venga vacío). */
      const mimeType = /^(?:image\/|application\/pdf)/i.test(tipo || '')
        ? tipo
        : ((tipo || '').includes('pdf') ? 'application/pdf' : 'image/jpeg');

      const promptText = "Lee este contrato de crédito/mutuo entre vinculados económicos — puede cubrir UN SOLO desembolso o VARIOS en fechas distintas bajo el mismo pagaré/contrato marco — y devuelve un objeto JSON estricto con las siguientes llaves:\n"
        + "- vinculado: string con el nombre de la contraparte del contribuyente en el contrato (el otro vinculado), null si no se identifica\n"
        + "- fecha_suscripcion: string con la fecha de suscripción del contrato tal como aparece (ej: '27 de octubre de 2020'), null si no figura\n"
        + "- monto: number con el monto principal del crédito (el del desembolso más reciente si hay varios), sin símbolos ni separadores de miles, null si no figura\n"
        + "- moneda: string con la moneda del crédito (ej: 'USD', 'COP'), null si no figura\n"
        + "- tasa_pactada: string con la tasa de interés pactada tal como aparece en el contrato (ej: '4,540% E.A.', 'SOFR + 2 puntos'), null si no figura\n"
        + "- plazo: string con el plazo o vigencia del crédito tal como aparece, null si no figura\n"
        + "- objeto: string con el objeto o destinación de los recursos del crédito, null si no figura\n"
        + "- sintesis: string con la síntesis del contrato en español formal y tercera persona, lista para insertarse TAL CUAL en el Informe Local de Precios de Transferencia (apartado \"Contratos de Créditos\"), sin encabezados ni viñetas. Si el contrato cubre VARIOS desembolsos o modificaciones en fechas distintas, redacta UN PÁRRAFO POR CADA UNO, en orden cronológico, separados entre sí por una línea en blanco; si el contrato prevé consecuencias por mora o aceleración del plazo, ciérralo con un párrafo aparte que las describa. Sigue EXACTAMENTE este estilo y nivel de detalle (es un ejemplo de FORMA de un contrato de OTRO cliente — no copies sus cifras, sus partes ni sus fechas, redacta solo con los datos REALES de ESTE contrato):\n\n"
        + "El 28 de diciembre 2020, AUTOLAND S.A.S., adquirió un préstamo con su accionista INVERSIONES SAN JERONIMO LTDA, el cual le permitió a la compañía cancelar todas sus obligaciones financieras. Dicho préstamo tiene un plazo de 3 años a una tasa de 4,54% con amortización anual de intereses y capital al vencimiento.\n\n"
        + "Según pagaré el monto del préstamo principal es de USD 2.370.840.142 (Tres Millones de dólares de los estados unidos), la deuda será pagadera a la vista, debiendo ser restituida por el mutuario (AUTOLAND S.A.S.), dentro de los tres días hábiles siguientes desde su pago le sea solicitado por escrito por parte del Mutuante (INVERSIONES SAN JERONIMO LTDA).\n\n"
        + "El no pago oportuno del mutuo, en la forma, condición y plazo señalados, hará exigible de inmediato el total de la obligación, en capital, la que se considera un plazo vencido.\n\n"
        + "- confianza: número de 0 a 100\n\n"
        + "NO inventes ni estimes ningún dato que no esté en el documento: usa null.\n"
        + "Responde ÚNICAMENTE con el objeto JSON válido sin marcas markdown.";

      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL_DEFAULT}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{
              parts: [
                { inline_data: { mime_type: mimeType, data: archivo_base64 } },
                { text: promptText }
              ]
            }]
          }),
        }
      );

      const data = await upstream.json();
      const cand = data && data.candidates && data.candidates[0];
      const texto = cand && cand.content && cand.content.parts
        ? cand.content.parts.map(p => p.text || '').join('')
        : '';
      if (upstream.ok && texto) {
        /* `extraerJSON` (no un `.replace(fences).trim()` + `JSON.parse` a secas): escanea
           llaves balanceadas, así que una frase colgada antes o después del objeto —algo que
           Gemini hace con cierta frecuencia— no tira la extracción entera a un 502 (CLAUDE.md,
           «Respuestas de IA»). */
        const parsed = extraerJSON(texto);
        res.json({
          ...parsed,
          _uso: {
            modelo: GEMINI_MODEL_DEFAULT,
            proveedor: 'gemini',
            usage: {
              input_tokens: (data.usageMetadata && data.usageMetadata.promptTokenCount) || 0,
              output_tokens: (data.usageMetadata && data.usageMetadata.candidatesTokenCount) || 0,
            },
          },
        });
      } else {
        res.status(upstream.status).json({ error: 'No se pudo extraer el contrato', raw: data });
      }
    } catch (err) {
      console.error('Error extrayendo contrato:', err);
      res.status(502).json({ error: 'Error procesando contrato con Gemini API', detail: err.message });
    }
  }
);

// Refresca mensualmente las cifras y la narrativa de la Sección III (III.A/III.B)
// en Firestore. No se ejecuta en cada informe: ver spec
// docs/superpowers/specs/2026-08-03-analisis-mercado-ia-design.md.
exports.actualizarAnalisisMercadoScheduled = onSchedule(
  {
    /* Día 10 y no día 1: las cifras que busca esta corrida son las del mes que acaba de
       cerrar, y el día 1 todavía no están publicadas —el DANE saca la inflación hacia el
       día 5 y el desempleo al filo del cierre—. Arrancando el día 1, el informe se
       radicaba con las series del mes anterior al anterior sin que nada lo señalara.
       Sigue siendo una corrida al mes: lo que cambia es que caiga donde ya hay dato. */
    schedule: '0 6 10 * *',
    timeZone: 'America/Bogota',
    region: 'us-central1',
    secrets: [GEMINI_API_KEY, ANTHROPIC_API_KEY],
    timeoutSeconds: 300,
  },
  async () => {
    /* require dentro del handler y no arriba del archivo: este módulo arrastra
       firebase-admin (y su inicialización), y todas las funciones de este archivo
       comparten el mismo index.js. Requerido arriba, cada cold start de claude,
       gemini, extraerRut y extraerCamara —que nunca tocan Firestore— pagaba esa
       carga. Este cron corre una vez al mes; la carga la paga él. */
    const { actualizarAnalisisMercado } = require('./analisisMercadoActualizar');
    const anioActual = new Date().getFullYear();
    await actualizarAnalisisMercado({
      geminiApiKey: GEMINI_API_KEY.value(),
      claudeApiKey: ANTHROPIC_API_KEY.value(),
      anioActual,
    });
  }
);

/* Refresca el Country Risk Premium por país (Damodaran, NYU Stern) que usa
   `PrestamoTasas.jsx` para el Riesgo País de Colombia. Dos corridas al año, no una: el
   usuario pidió validar en cada una si la fuente trae una fecha de publicación nueva
   (Damodaran republica con la revisión anual de enero, y a veces una de mitad de año).
   Sin secrets: es un GET simple al archivo público, sin ninguna API de pago de por
   medio. Misma función en las dos, solo cambia cuándo dispara. */
const CONFIG_RIESGO_PAIS_DAMODARAN = {
  timeZone: 'America/Bogota',
  region: 'us-central1',
  timeoutSeconds: 120,
};

async function corridaRiesgoPaisDamodaran() {
  const { actualizarRiesgoPaisDamodaran } = require('./riesgoPaisDamodaran');
  await actualizarRiesgoPaisDamodaran();
}

exports.actualizarRiesgoPaisEneroScheduled = onSchedule(
  { ...CONFIG_RIESGO_PAIS_DAMODARAN, schedule: '0 6 7 1 *' },
  corridaRiesgoPaisDamodaran,
);

exports.actualizarRiesgoPaisJunioScheduled = onSchedule(
  { ...CONFIG_RIESGO_PAIS_DAMODARAN, schedule: '0 6 1 6 *' },
  corridaRiesgoPaisDamodaran,
);

/* Envuelve la corrida de una de las cuatro actualizaciones diarias (PRIME/TMC/SOFR/Moody's)
   para avisar por correo si falla — pedido explícito del usuario, para enterarse sin tener que
   revisar Cloud Logging a mano. El correo es un aviso adicional, no un reemplazo del log
   de error normal: si el envío del correo también falla, se registra aparte pero la
   ejecución original sigue marcándose como fallida (el `throw error` final). */
async function corridaConAlertaCorreo(origen, fn) {
  try {
    await fn();
  } catch (error) {
    console.error(`${origen}: la corrida programada falló:`, error);
    const { enviarAlertaError } = require('./alertaErrorCorreo');
    await enviarAlertaError({
      origen,
      error,
      gmailUser: GMAIL_USER.value(),
      gmailAppPassword: GMAIL_APP_PASSWORD.value(),
    }).catch((errCorreo) => console.error(`${origen}: además, no se pudo enviar el correo de alerta:`, errCorreo));
    throw error;
  }
}

/* Refresca la serie Prime (Banco de la República, SUAMECA) que usa `PrestamoTasas.jsx`
   para el trío de tasas de referencia del Método PC — a diario, a diferencia del Riesgo
   País de arriba: Prime puede cambiar cualquier día. */
exports.actualizarPrimeBanrepScheduled = onSchedule(
  {
    schedule: '0 6 * * *',
    timeZone: 'America/Bogota',
    region: 'us-central1',
    timeoutSeconds: 120,
    secrets: [GMAIL_USER, GMAIL_APP_PASSWORD],
  },
  async () => {
    const { actualizarPrimeBanrep } = require('./primeBanrep');
    await corridaConAlertaCorreo('PRIME (Banco de la República)', actualizarPrimeBanrep);
  },
);

/* Refresca la TMC (API SDMX oficial del Banco de la República) que usa PrestamoTasas.jsx
   para el trío de un préstamo pasivo. A diario, igual que PRIME y por el mismo motivo —
   ver tmcBanrep.js. Corre 10 minutos después de la de PRIME, sin razón funcional (son
   fuentes y colecciones distintas, no compiten por nada): solo para no disparar las dos a
   la misma hora exacta. */
exports.actualizarTmcBanrepScheduled = onSchedule(
  {
    schedule: '10 6 * * *',
    timeZone: 'America/Bogota',
    region: 'us-central1',
    timeoutSeconds: 120,
    secrets: [GMAIL_USER, GMAIL_APP_PASSWORD],
  },
  async () => {
    const { actualizarTmcBanrep } = require('./tmcBanrep');
    await corridaConAlertaCorreo('TMC (Banco de la República)', actualizarTmcBanrep);
  },
);

/* Refresca SOFR (Federal Reserve Bank of New York) que usa PrestamoTasas.jsx para el trío
   de un préstamo pasivo. A diario, igual que PRIME y TMC y por el mismo motivo — ver
   sofrNyFed.js. Corre 10 minutos después de TMC, sin razón funcional: solo para no
   disparar las tres a la misma hora exacta. */
exports.actualizarSofrNyFedScheduled = onSchedule(
  {
    schedule: '20 6 * * *',
    timeZone: 'America/Bogota',
    region: 'us-central1',
    timeoutSeconds: 120,
    secrets: [GMAIL_USER, GMAIL_APP_PASSWORD],
  },
  async () => {
    const { actualizarSofrNyFed } = require('./sofrNyFed');
    await corridaConAlertaCorreo('SOFR (Federal Reserve Bank of New York)', actualizarSofrNyFed);
  },
);

/* Refresca Moody's Seasoned Aaa Corporate Bond Yield Relative to Yield on 10-Year Treasury
   Constant Maturity (FRED, Federal Reserve Bank of St. Louis, serie AAA10Y — un spread,
   diaria; hasta el 2026-12-09 se usaba la serie AAA, mensual) que usa PrestamoTasas.jsx. A
   diario igual que PRIME/TMC/SOFR — ver moodysFred.js. Corre 10 minutos después de SOFR,
   sin razón funcional: solo para no disparar las cuatro a la misma hora exacta. */
exports.actualizarMoodysFredScheduled = onSchedule(
  {
    schedule: '30 6 * * *',
    timeZone: 'America/Bogota',
    region: 'us-central1',
    timeoutSeconds: 120,
    secrets: [GMAIL_USER, GMAIL_APP_PASSWORD],
  },
  async () => {
    const { actualizarMoodysFred } = require('./moodysFred');
    await corridaConAlertaCorreo("Moody's Seasoned Aaa (FRED)", actualizarMoodysFred);
  },
);

/* El frontend llama a la URL de esta función directamente, no a
   /api/generar-analisis-sector: ver el comentario junto a esa llamada en
   ReporteGenerador.jsx. Este corte es un respaldo para el propio límite de
   180 s de la función (Cloud Run responde su propio 504 sin cuerpo JSON si
   se deja llegar hasta ahí) — no es el mismo problema que GEMINI_CORTE_MS
   resuelve para /api/gemini, que es el corte de 60 s del rewrite de Hosting.

   Subido de 170 s a 350 s (y el `timeoutSeconds` de la función de 180 a 360) el
   2026-08-13, al fijar mínimos por apartado en `construirPromptRedaccionSector`:
   la redacción pasó de ~820 a ~2.600 palabras y una corrida medida en vivo tardó
   163 s. Con el corte anterior quedaban siete segundos de margen, así que la
   primera corrida un poco más lenta se habría caído con un 504. */
const ANALISIS_SECTOR_CORTE_MS = 350_000;

// Análisis del Sector (III.C), bajo demanda: a diferencia del cron mensual de
// arriba (un solo documento global), este se dispara desde el frontend la
// primera vez que ve una actividad+año que no estén ya en
// analisisSector/{clave} — ver frontend/src/components/ReporteGenerador.jsx.
// Los estudios siguientes con la misma actividad leen el resultado guardado
// sin volver a consumir Gemini/Claude.
exports.generarAnalisisSector = onRequest(
  { secrets: [GEMINI_API_KEY, ANTHROPIC_API_KEY], region: 'us-central1', cors: true, timeoutSeconds: 360 },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    if (await bloqueadoAcceso(req, res, limitadorAnalisisSector)) return;
    const { actividad, year } = req.body || {};
    if (typeof actividad !== 'string' || !actividad.trim()) {
      res.status(400).json({ error: 'Falta "actividad".' });
      return;
    }
    const anioNum = Number(year);
    if (!Number.isInteger(anioNum) || anioNum < 2000 || anioNum > 2100) {
      res.status(400).json({ error: 'Falta "year" (año gravable) válido.' });
      return;
    }
    try {
      // Mismo motivo que en el cron: no cargar firebase-admin en cada cold
      // start de claude/gemini/extraerRut/extraerCamara.
      const { actualizarAnalisisSector } = require('./analisisSectorActualizar');
      const resultado = await Promise.race([
        actualizarAnalisisSector({
          geminiApiKey: GEMINI_API_KEY.value(),
          claudeApiKey: ANTHROPIC_API_KEY.value(),
          actividad,
          year: anioNum,
        }),
        new Promise((_resolve, reject) => {
          setTimeout(() => reject(Object.assign(new Error('corte interno'), { esCorte: true })), ANALISIS_SECTOR_CORTE_MS);
        }),
      ]);
      res.json(resultado);
    } catch (err) {
      if (err && err.esCorte) {
        console.error(`generarAnalisisSector no respondió en ${ANALISIS_SECTOR_CORTE_MS / 1000} s; se corta antes del límite de la función.`);
        res.status(504).json({
          error: 'La generación del análisis de sector superó el tiempo disponible.',
          detail: `Sin respuesta en ${ANALISIS_SECTOR_CORTE_MS / 1000} s. Reintente.`,
        });
        return;
      }
      console.error('Error generando el análisis de sector:', err);
      res.status(502).json({ error: 'No se pudo generar el análisis de sector: ' + err.message });
    }
  }
);

// Refresco bajo demanda de una de las 5 series de tasas del motor de préstamos
// intercompañía (prime/tmc/sofr/moodys/riesgoPais) que usa PrestamoTasas.jsx. A diferencia
// de los `onSchedule` de arriba (que corren solos, diario o 2x/año), este lo dispara el
// frontend cuando detecta que no hay valor vigente para la fecha/país pedido — p. ej. al
// probar con la fecha de hoy antes de que corra el cron diario, o en un Firestore de
// pruebas recién creado donde el cron bianual de Damodaran nunca sembró ningún país.
// Dispara EL MISMO scraper ya usado por el cron correspondiente (nunca duplica esa
// lógica), con throttle server-side (ver refrescarTasaBajoDemanda.js) para no pegarle en
// bucle a las fuentes externas si varios analistas abren estudios con fechas parecidas
// casi al mismo tiempo. Mismo patrón que generarAnalisisSector: URL absoluta a esta Cloud
// Function (ver frontend/src/services/refrescarTasaPrestamo.js), no pasa por el rewrite
// /api/* de Hosting, no se porta a server.js (no tiene firebase-admin) ni al PHP de
// cPanel. `firestore.rules` no cambia: las colecciones ya niegan escritura desde el
// navegador; esta función escribe con el Admin SDK, que no pasa por esas reglas.
const limitadorRefrescarTasaPrestamo = crearLimitadorPorIp({ maxPorMinuto: 10 });

exports.refrescarTasaPrestamo = onRequest(
  { region: 'us-central1', cors: true, timeoutSeconds: 120 },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    if (await bloqueadoAcceso(req, res, limitadorRefrescarTasaPrestamo)) return;

    const { esSerieSoportada, DOCUMENTO_THROTTLE_POR_SERIE, debeRefrescar } = require('./refrescarTasaBajoDemanda');
    const serie = req.body && req.body.serie;
    if (!esSerieSoportada(serie)) {
      res.status(400).json({ error: `Serie no reconocida: "${serie}".` });
      return;
    }

    try {
      // Mismo motivo que en generarAnalisisSector/extraerEeff: no cargar firebase-admin
      // ni los módulos de scraping en cada cold start de claude/gemini/extraerRut.
      const { getFirestore } = require('firebase-admin/firestore');
      const { asegurarAppFirebasePorDefecto } = require('./firebaseAdmin');
      asegurarAppFirebasePorDefecto();
      const db = getFirestore();
      const { coleccion, documento } = DOCUMENTO_THROTTLE_POR_SERIE[serie];
      const snap = await db.doc(`${coleccion}/${documento}`).get();
      const actualizadoEnMs = snap.exists && snap.data().actualizadoEn
        ? snap.data().actualizadoEn.toMillis()
        : null;

      if (!debeRefrescar(actualizadoEnMs)) {
        res.status(200).json({ ok: true, refrescado: false, motivo: 'reciente' });
        return;
      }

      // Dos invocaciones casi simultáneas pueden leer el mismo `actualizadoEn` viejo y
      // ambas disparar la corrida real: aceptado a propósito (sin transacción de
      // Firestore) porque los scrapers son idempotentes (`set()`/`guardarSerieSoloNuevos`)
      // — solo duplica el costo de una llamada externa, nunca corrompe el dato.
      const CORREDORES_POR_SERIE = {
        prime: () => require('./primeBanrep').actualizarPrimeBanrep(),
        tmc: () => require('./tmcBanrep').actualizarTmcBanrep(),
        sofr: () => require('./sofrNyFed').actualizarSofrNyFed(),
        moodys: () => require('./moodysFred').actualizarMoodysFred(),
        riesgoPais: () => require('./riesgoPaisDamodaran').actualizarRiesgoPaisDamodaran(),
      };
      await CORREDORES_POR_SERIE[serie]();
      res.status(200).json({ ok: true, refrescado: true });
    } catch (err) {
      console.error(`refrescarTasaPrestamo: no se pudo refrescar "${serie}":`, err);
      res.status(502).json({ error: `No se pudo refrescar la serie "${serie}": ${err.message}` });
    }
  }
);

/* ── Trazabilidad del estudio ──────────────────────────────────────────────────────────
   PRIMER disparador de Firestore del proyecto (el resto son onRequest/onSchedule). Cada vez
   que se escribe `usuarios/{uid}/estudios/{estudioId}` registra, en `auditoria/` y
   `auditoriaCabeza/` bajo ese mismo estudio, qué campos clave cambiaron y quién lo guardó.
   La lógica y su razón de ser están en `auditoriaRegistrar.js`; aquí solo se cablea con el
   Admin real. `retry: true`: un evento que falla se reintenta, y por eso el registro es
   idempotente por `event.id`. El autor es `actualizadoPor` del documento, no el uid de la
   ruta (que es el creador del estudio). */
const CACHE_AUTORES = new Map();

async function resolverAutorAuditoria(uid) {
  if (CACHE_AUTORES.has(uid)) return CACHE_AUTORES.get(uid);
  const deScript = require('./auditoriaRegistrar').autorDeScript(uid);
  if (deScript) {
    CACHE_AUTORES.set(uid, deScript);
    return deScript;
  }
  const { getAuth } = require('firebase-admin/auth');
  const usuario = await getAuth().getUser(uid);
  const autor = {
    nombre: usuario.displayName || usuario.email || '',
    correo: usuario.email || '',
  };
  CACHE_AUTORES.set(uid, autor);
  return autor;
}

exports.auditarCambiosEstudio = onDocumentWritten(
  { document: 'usuarios/{uid}/estudios/{estudioId}', region: 'us-central1', retry: true },
  async (event) => {
    const { getFirestore } = require('firebase-admin/firestore');
    const { asegurarAppFirebasePorDefecto } = require('./firebaseAdmin');
    const { manejarEventoAuditoria } = require('./auditoriaRegistrar');
    asegurarAppFirebasePorDefecto();
    const db = getFirestore();
    await manejarEventoAuditoria(event, {
      db,
      resolverAutor: resolverAutorAuditoria,
      leerDocumento: (ruta) => db.doc(ruta).get(),
    });
  }
);
