// server.js — Servidor local del Gestor de Reportes de Precios de Transferencia
// Sirve el HTML y actúa como proxy seguro hacia la API de Anthropic.
// La API key NUNCA se expone al navegador: vive solo en el servidor (.env).

require('dotenv').config();
const express = require('express');
const path = require('path');
/* La lógica del fallback vive en functions/ porque es lo que Firebase despliega; aquí se
   requiere desde la raíz para que las dos implementaciones del proxy compartan una sola
   definición en vez de divergir. Es lógica pura: sin red, sin secretos y sin Firebase. */
const {
  debeCaerAGemini, aPeticionGemini, aRespuestaAnthropic, PROVEEDOR_GEMINI, CABECERA_PROVEEDOR,
} = require('./functions/fallbackGemini');
const { extraerJSON } = require('./functions/extraerJSON');
const { peticionDeOrigenPermitido } = require('./functions/origenesPermitidos');
const { crearLimitadorPorIp, ipDeLaPeticion } = require('./functions/limitadorTasa');
const { peticionAutenticada } = require('./functions/verificarSesion');
const { politicaClaude, politicaGemini } = require('./functions/politicaModelos');

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.ANTHROPIC_API_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL_DEFAULT = 'gemini-3.5-flash';

/* Filtro común de las rutas que hablan con una API de pago (Anthropic/Gemini):
   /api/claude, /api/gemini, /api/extraer-rut, /api/extraer-camara, /api/extraer-eeff y
   /api/extraer-contrato. Ninguna comprobaba sesión, solo el método HTTP. Ver
   functions/verificarSesion.js, functions/origenesPermitidos.js y functions/limitadorTasa.js
   para el porqué de cada capa. Mismo filtro que functions/index.js. Un limitador por ruta:
   que una se llene no debe tapar a las demás. */
const limitadorClaude = crearLimitadorPorIp({ maxPorMinuto: 20 });
const limitadorGemini = crearLimitadorPorIp({ maxPorMinuto: 20 });
const limitadorExtraerRut = crearLimitadorPorIp({ maxPorMinuto: 20 });
const limitadorExtraerCamara = crearLimitadorPorIp({ maxPorMinuto: 20 });
const limitadorExtraerEeff = crearLimitadorPorIp({ maxPorMinuto: 20 });
const limitadorExtraerContrato = crearLimitadorPorIp({ maxPorMinuto: 20 });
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

if (!API_KEY) {
  console.error('\n⚠️  Falta ANTHROPIC_API_KEY en el archivo .env — el proxy no va a funcionar.\n');
}
if (!GEMINI_API_KEY) {
  console.error('\n⚠️  Falta GEMINI_API_KEY en el archivo .env — la lectura de archivos con Gemini no va a funcionar.\n');
}

// La lectura de documentos manda varias páginas rasterizadas en base64 en un
// solo cuerpo, y el 2 MB por defecto las rechazaba con 413. Solo aplica al
// servidor local: Firebase Functions admite 32 MB, así que no hay que tocar
// functions/, y por encima de esa cifra el límite de aquí deja de importar.
app.use(express.json({ limit: '50mb' }));

/* El HTML nunca se cachea; los assets con hash en el nombre, para siempre.
   Sin esto el navegador reutiliza el index.html anterior, que nombra un bundle que el
   build siguiente ya borró del disco: la aplicación sigue ejecutando código viejo y
   los arreglos parecen no surtir efecto, incluso tras recargar. Pasó de verdad —un
   error ya corregido seguía apareciendo desde index-BGY9AcVI.js, un archivo que no
   existía— y con tres personas desplegando builds se repetiría en cada cambio.

   Los assets sí pueden cachearse indefinidamente porque Vite les pone el hash del
   contenido en el nombre: si cambian, cambia la URL. */
const SIN_CACHE = {
  etag: false,
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  },
};

const htmlSinCache = (res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
};

// Los assets con hash van primero y con caché larga, antes del estático general.
const assets = express.static(path.join(__dirname, 'public/gestor-reportes/assets'), {
  immutable: true,
  maxAge: '1y',
});
app.use('/gestor-reportes/assets', assets);
app.use('/assets', assets);

// Sirve el HTML y cualquier otro estático desde public/ (misma carpeta que despliega Firebase Hosting)
app.use(express.static(path.join(__dirname, 'public'), SIN_CACHE));

// Ruta de la aplicación React (Gestor de Reportes)
app.get('/gestor-reportes-inicio', (req, res) => {
  htmlSinCache(res);
  res.sendFile(path.join(__dirname, 'public/gestor-reportes/index.html'));
});

/* Cualquier ruta que empiece con /gestor-reportes sirve la app de React (para soportar
   React Router), EXCEPTO las que piden un archivo concreto.

   Un asset que falta tiene que dar 404, no el index.html con 200: si el catch-all
   responde HTML a la petición de un .js, el navegador intenta ejecutar HTML como
   módulo y el error que sale ni menciona el archivo que falta. Con builds que renombran
   los bundles por hash, pedir uno que ya no existe es justo lo que ocurre cuando queda
   un index.html viejo en caché. */
app.get('/gestor-reportes*', (req, res, next) => {
  if (/\.[a-z0-9]+$/i.test(req.path)) return next();
  htmlSinCache(res);
  res.sendFile(path.join(__dirname, 'public/gestor-reportes/index.html'));
});

// Proxy hacia la API de Anthropic. El frontend llama a /api/claude,
// nunca directo a api.anthropic.com — así la key queda oculta.
app.post('/api/claude', async (req, res) => {
  if (await bloqueadoAcceso(req, res, limitadorClaude)) return;
  if (!API_KEY) {
    return res.status(500).json({ error: 'Servidor sin ANTHROPIC_API_KEY configurada.' });
  }
  /* Misma política que functions/index.js: modelo por defecto, lista blanca y techo
     de max_tokens (functions/politicaModelos.js). */
  const politica = politicaClaude(req.body);
  if (politica.error) return res.status(400).json({ error: { message: politica.error } });
  const cuerpo = politica.body;
  try {
    const upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(cuerpo),
    });

    const data = await upstream.json();

    if (debeCaerAGemini(upstream.status, data)) {
      const respuesta = await atenderConGemini(cuerpo, data, upstream.status);
      return res.status(respuesta.status)
        .set(CABECERA_PROVEEDOR, respuesta.proveedor)
        .json(respuesta.cuerpo);
    }

    res.set(CABECERA_PROVEEDOR, 'anthropic');
    res.status(upstream.status).json(data);
  } catch (err) {
    console.error('Error llamando a Anthropic:', err);
    res.status(502).json({ error: 'No se pudo contactar a la API de Claude.', detail: err.message });
  }
});

/* Atiende con Gemini una petición que venía para Claude, y devuelve la respuesta ya con
   forma de Anthropic. Si Gemini tampoco puede, se devuelve el error ORIGINAL de Anthropic:
   es el que explica por qué se llegó hasta aquí, y taparlo con un fallo de Gemini manda a
   depurar al proveedor equivocado. */
async function atenderConGemini(cuerpoOriginal, errorAnthropic, statusAnthropic) {
  const original = {
    status: statusAnthropic,
    cuerpo: errorAnthropic,
    proveedor: 'anthropic',
  };

  if (!GEMINI_API_KEY) {
    console.error('Claude no pudo atender y no hay GEMINI_API_KEY para el fallback.');
    return original;
  }

  console.warn('[fallback] Claude no pudo atender (HTTP ' + statusAnthropic + '); se atiende con '
    + GEMINI_MODEL_DEFAULT + '.');

  try {
    const upstream = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL_DEFAULT}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
        body: JSON.stringify(aPeticionGemini(cuerpoOriginal)),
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

// Proxy hacia la API de Gemini. El frontend llama a /api/gemini para lectura/OCR
// de documentos (más económico que Claude para esta tarea), nunca directo a
// generativelanguage.googleapis.com — así la key queda oculta.
//
// A diferencia de functions/index.js, aquí el fetch NO lleva corte por tiempo, y es
// deliberado: ese corte existe allá solo para responder antes de los 60 s que Firebase
// Hosting concede al rewrite hacia la función. En local no hay tal techo, y este mismo
// endpoint lee PDFs grandes (estados financieros, estudio anterior) que tardan más.
app.post('/api/gemini', async (req, res) => {
  if (await bloqueadoAcceso(req, res, limitadorGemini)) return;
  if (!GEMINI_API_KEY) {
    return res.status(500).json({ error: 'Servidor sin GEMINI_API_KEY configurada.' });
  }
  try {
    const { model, ...body } = req.body || {};
    const politica = politicaGemini(model, GEMINI_MODEL_DEFAULT);
    if (politica.error) return res.status(400).json({ error: politica.error });
    const upstream = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${politica.modelo}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': GEMINI_API_KEY,
        },
        body: JSON.stringify(body),
      }
    );

    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (err) {
    console.error('Error llamando a Gemini:', err);
    res.status(502).json({ error: 'No se pudo contactar a la API de Gemini.', detail: err.message });
  }
});

// Proxy para extracción de RUT con visión/documentos, vía Gemini (lectura de
// archivos: más económico que Claude para esta tarea).
const handlerExtraerRut = async (req, res) => {
  if (await bloqueadoAcceso(req, res, limitadorExtraerRut)) return;
  if (!GEMINI_API_KEY) {
    return res.status(500).json({ error: 'Servidor sin GEMINI_API_KEY configurada.' });
  }
  try {
    const { archivo_base64, tipo } = req.body;
    if (!archivo_base64) {
      return res.status(400).json({ error: 'Falta archivo_base64.' });
    }
    /* `tipo` ya es el MIME real (`file.type`) — ver el mismo comentario en
       `functions/index.js`. */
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
          'x-goog-api-key': GEMINI_API_KEY,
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
      /* `extraerJSON`, no `.replace(fences).trim()` + `JSON.parse` a secas: ver el mismo
         comentario en `functions/index.js`. */
      const parsed = extraerJSON(texto);
      return res.json({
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
    }
    res.status(upstream.status).json({ error: 'No se pudo extraer el RUT', raw: data });
  } catch (err) {
    console.error('Error extrayendo RUT:', err);
    res.status(502).json({ error: 'Error procesando RUT con Gemini API', detail: err.message });
  }
};

app.post('/api/extraer-rut', handlerExtraerRut);
app.post('/extraer-rut', handlerExtraerRut);

// Proxy para extracción del Certificado de Existencia y Representación Legal
// (Cámara de Comercio), vía Gemini Vision — mismo patrón que el RUT.
const handlerExtraerCamara = async (req, res) => {
  if (await bloqueadoAcceso(req, res, limitadorExtraerCamara)) return;
  if (!GEMINI_API_KEY) {
    return res.status(500).json({ error: 'Servidor sin GEMINI_API_KEY configurada.' });
  }
  try {
    const { archivo_base64, tipo } = req.body;
    if (!archivo_base64) {
      return res.status(400).json({ error: 'Falta archivo_base64.' });
    }
    /* `tipo` ya es el MIME real (`file.type`) — ver el mismo comentario en
       `functions/index.js`. */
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
          'x-goog-api-key': GEMINI_API_KEY,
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
      /* `extraerJSON`, no `.replace(fences).trim()` + `JSON.parse` a secas: ver el mismo
         comentario en `functions/index.js`. */
      const parsed = extraerJSON(texto);
      return res.json({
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
    }
    res.status(upstream.status).json({ error: 'No se pudo extraer la Cámara de Comercio', raw: data });
  } catch (err) {
    console.error('Error extrayendo Cámara de Comercio:', err);
    res.status(502).json({ error: 'Error procesando Cámara de Comercio con Gemini API', detail: err.message });
  }
};

app.post('/api/extraer-camara', handlerExtraerCamara);
app.post('/extraer-camara', handlerExtraerCamara);

/* Fase 8 de los estudios tipo préstamo: lectura de EEFF (a menudo PDFs escaneados sin capa
   de texto — confirmado en 2 de 3 casos reales revisados, Suma y parte de Alciautos), vía
   Gemini Vision, mismo patrón que RUT/Cámara. No se pagina: Gemini ya acepta el PDF completo
   como `inline_data` igual que las otras dos rutas; si en la práctica aparece un límite de
   tamaño, se revisita entonces. */
const handlerExtraerEeff = async (req, res) => {
  if (await bloqueadoAcceso(req, res, limitadorExtraerEeff)) return;
  if (!GEMINI_API_KEY) {
    return res.status(500).json({ error: 'Servidor sin GEMINI_API_KEY configurada.' });
  }
  try {
    const { archivo_base64, tipo } = req.body;
    if (!archivo_base64) {
      return res.status(400).json({ error: 'Falta archivo_base64.' });
    }
    /* `tipo` ya es el MIME real (`file.type`) — ver el mismo comentario en
       `functions/index.js`. */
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
          'x-goog-api-key': GEMINI_API_KEY,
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
      /* `extraerJSON`, no `.replace(fences).trim()` + `JSON.parse` a secas: ver el mismo
         comentario en `functions/index.js`. */
      const parsed = extraerJSON(texto);
      return res.json({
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
    }
    res.status(upstream.status).json({ error: 'No se pudo extraer los EEFF', raw: data });
  } catch (err) {
    console.error('Error extrayendo EEFF:', err);
    res.status(502).json({ error: 'Error procesando EEFF con Gemini API', detail: err.message });
  }
};

app.post('/api/extraer-eeff', handlerExtraerEeff);
app.post('/extraer-eeff', handlerExtraerEeff);

/* Síntesis de contratos de crédito/mutuo entre vinculados, vía Gemini Vision, mismo patrón
   que RUT/Cámara/EEFF. Se carga en el paso 1 (Contribuyente → Ingesta Inteligente de
   Documentos), uno por contrato: cada respuesta se agrega a `estudio.sintesisContratos`
   (un elemento por contrato) y de ahí la toma `actualizarTablasOperacionesOoxml`
   (docxRelleno.js) para "II.A Contratos de Créditos" — nunca se inventa una síntesis que no
   salga de un contrato real. */
const handlerExtraerContrato = async (req, res) => {
  if (await bloqueadoAcceso(req, res, limitadorExtraerContrato)) return;
  if (!GEMINI_API_KEY) {
    return res.status(500).json({ error: 'Servidor sin GEMINI_API_KEY configurada.' });
  }
  try {
    const { archivo_base64, tipo } = req.body;
    if (!archivo_base64) {
      return res.status(400).json({ error: 'Falta archivo_base64.' });
    }
    /* `tipo` ya es el MIME real (`file.type`) — ver el mismo comentario en
       `functions/index.js`. */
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
          'x-goog-api-key': GEMINI_API_KEY,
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
      /* `extraerJSON`, no `.replace(fences).trim()` + `JSON.parse` a secas: ver el mismo
         comentario en `functions/index.js`. */
      const parsed = extraerJSON(texto);
      return res.json({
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
    }
    res.status(upstream.status).json({ error: 'No se pudo extraer el contrato', raw: data });
  } catch (err) {
    console.error('Error extrayendo contrato:', err);
    res.status(502).json({ error: 'Error procesando contrato con Gemini API', detail: err.message });
  }
};

app.post('/api/extraer-contrato', handlerExtraerContrato);
app.post('/extraer-contrato', handlerExtraerContrato);

// Estado del servidor local, para el panel de diagnóstico ("Probar conector").
// Nunca devuelve la clave real, solo si está configurada.
app.get('/api/estado', (req, res) => {
  res.json({
    ok: true,
    clave: API_KEY ? 'configurada' : 'no configurada',
    claveGemini: GEMINI_API_KEY ? 'configurada' : 'no configurada',
  });
});

/* El Gestor de Reportes es ahora la única aplicación: cualquier ruta que no sea
   un archivo concreto ni una de las de arriba sirve su HTML, igual que hace
   /gestor-reportes* para las suyas. Mismo criterio del 404-antes-que-HTML: un
   asset que falta no debe recibir este HTML con 200. */
app.get('*', (req, res, next) => {
  if (/\.[a-z0-9]+$/i.test(req.path)) return next();
  htmlSinCache(res);
  res.sendFile(path.join(__dirname, 'public/gestor-reportes/index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n✅ Gestor de Reportes corriendo en:`);
  console.log(`   Local:     http://localhost:${PORT}`);
  console.log(`   En tu red: http://<TU-IP-LOCAL>:${PORT}  (usa ipconfig / ifconfig para verla)\n`);
});
