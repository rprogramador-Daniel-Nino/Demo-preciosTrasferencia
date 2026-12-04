// functions/alertaErrorCorreo.js
//
// Envía un correo de alerta cuando falla una corrida programada de PRIME/TMC/SOFR — pedido
// explícito del usuario para enterarse sin tener que revisar Cloud Logging a mano. Gmail por
// SMTP (nodemailer) con una Contraseña de aplicación de una cuenta existente del dominio;
// no se usa un servicio transaccional de terceros ni la extensión "Trigger Email" de
// Firebase. Las credenciales nunca viven en este archivo: las resuelve `index.js` con
// `defineSecret` y las pasa como parámetro (mismo patrón que
// `actualizarAnalisisMercado({geminiApiKey, claudeApiKey, anioActual})`).
const nodemailer = require('nodemailer');
const { construirAlertaError } = require('./alertaErrorCorreoFormato');

const DESTINATARIO_ALERTAS = 'r.programador@crconsultorescolombia.com';

async function enviarAlertaError({
  origen, error, gmailUser, gmailAppPassword,
}) {
  const { asunto, texto } = construirAlertaError(origen, error);
  const transportador = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: gmailUser, pass: gmailAppPassword },
  });
  await transportador.sendMail({
    from: gmailUser,
    to: DESTINATARIO_ALERTAS,
    subject: asunto,
    text: texto,
  });
}

module.exports = { enviarAlertaError, DESTINATARIO_ALERTAS };
