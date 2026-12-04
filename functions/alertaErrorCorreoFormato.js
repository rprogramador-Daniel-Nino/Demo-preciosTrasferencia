// functions/alertaErrorCorreoFormato.js
//
// Lógica PURA (sin nodemailer ni Firestore) para armar el asunto/cuerpo del correo de
// alerta cuando falla una corrida programada de PRIME/TMC/SOFR — ver alertaErrorCorreo.js,
// que es quien de verdad lo envía. Separado igual que tmcBanrep.js/tmcBanrepParser.js: lo
// único que varía entre una corrida y otra es el texto, así que se testea aparte del I/O.

function construirAlertaError(origen, error) {
  const mensaje = error?.message ?? String(error);
  const stack = error?.stack ? `\n\n${error.stack}` : '';
  return {
    asunto: `[Sistema PT] Falló la actualización de ${origen}`,
    texto: `La corrida programada de "${origen}" falló el ${new Date().toISOString()}.\n\n`
      + `Error: ${mensaje}${stack}`,
  };
}

module.exports = { construirAlertaError };
