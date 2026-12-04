// functions/primeBanrep.js
//
// Descarga la serie "Prime" (id=88, Bank Prime Rate de Estados Unidos, fuente Bloomberg)
// que publica el Banco de la República en su portal de estadísticas (SUAMECA) y la guarda
// en Firestore (`seriesTasasReferencia/prime`, dato compartido entre todos los
// consultores, mismo criterio que `riesgoPaisDamodaran`/`jurisdiccionesNoCooperantes`:
// solo lo escribe esta función con el SDK de Admin, `firestore.rules` lo niega desde el
// navegador).
//
// Reemplaza la búsqueda por IA que antes usaba `PrestamoTasas.jsx` para PRIME
// (`prestamoTasasPrompts.js` seguía pidiéndoselo a Gemini vía Google Search para cada
// fecha de pacto): esa búsqueda citaba al Banco de la República/Bloomberg pero dependía
// de que el modelo encontrara y leyera bien el valor histórico correcto; esto lee el API
// fuente directamente.
//
// A diferencia de `riesgoPaisDamodaran.js` (que corre dos veces al año porque Damodaran
// solo republica su archivo con esa cadencia), esta corre A DIARIO: PRIME es una serie
// diaria y puede cambiar cualquier día (decisión de la Reserva Federal de EE. UU.), y el
// sistema necesita el valor de HOY disponible tan pronto como se pacte un préstamo nuevo.
// El costo es un GET simple sin ninguna API de pago de por medio — SUAMECA siempre
// devuelve la serie completa en una sola llamada (confirmado: pedir más puntos de los que
// existen no falla, solo da lo que hay). Se escribe en Firestore solo lo que todavía no
// está mapeado (ver seriesTasasReferenciaMerge.js) — pedido explícito del usuario
// (2026-12-04): cada corrida vuelve a descargar el histórico completo, pero reescribir el
// documento entero a diario no hace falta.
const https = require('https');
const tls = require('tls');
const { getFirestore } = require('firebase-admin/firestore');
const { asegurarAppFirebasePorDefecto } = require('./firebaseAdmin');
const { extraerSeriePrime } = require('./primeBanrepParser');
const { guardarSerieSoloNuevos } = require('./seriesTasasReferenciaMerge');

asegurarAppFirebasePorDefecto();

const URL_FUENTE = 'https://suameca.banrep.gov.co/estadisticas-economicas/informacionSerie/220001/tasas_interes_prime';
const URL_API = 'https://suameca.banrep.gov.co/estadisticas-economicas-back/rest/estadisticaEconomicaRestService/consultaInformacionSerieXTipoDato?idSerie=88&tipoDato=0&cantDatos=20000';
const COLECCION = 'seriesTasasReferencia';
const DOCUMENTO = 'prime';

/* suameca.banrep.gov.co no manda su certificado intermedio (confirmado con
   `openssl s_client -showcerts`: solo manda la hoja, profundidad 0) — un defecto real del
   servidor, no de este código. Windows (y por tanto `curl`) lo resuelve solo vía AIA
   chasing de schannel; Node no lo hace nunca, así que un `fetch()` normal falla con
   UNABLE_TO_VERIFY_LEAF_SIGNATURE, tanto en local como ya desplegado (Cloud Functions
   también corre sobre Node). El certificado que falta —"GeoTrust EV RSA CA G2", emitido
   por "DigiCert Global Root G2", que sí es de confianza universal— se descargó de la URL
   oficial que el propio certificado hoja declara en su extensión Authority Information
   Access (http://cacerts.digicert.com/GeoTrustEVRSACAG2.crt) y se verificó que cierra la
   cadena (`openssl verify -untrusted`). Se AGREGA a `tls.rootCertificates`, nunca lo
   reemplaza ni desactiva `rejectUnauthorized` — la verificación sigue siendo real, solo que
   ahora tiene el eslabón que el servidor no manda. */
const INTERMEDIO_GEOTRUST_EV_RSA_CA_G2 = `-----BEGIN CERTIFICATE-----
MIIFPDCCBCSgAwIBAgIQDWASYsinchpuqwNh5WGVgDANBgkqhkiG9w0BAQsFADBh
MQswCQYDVQQGEwJVUzEVMBMGA1UEChMMRGlnaUNlcnQgSW5jMRkwFwYDVQQLExB3
d3cuZGlnaWNlcnQuY29tMSAwHgYDVQQDExdEaWdpQ2VydCBHbG9iYWwgUm9vdCBH
MjAeFw0yMDA3MDIxMjQyNTdaFw0zMDA3MDIxMjQyNTdaMEQxCzAJBgNVBAYTAlVT
MRUwEwYDVQQKEwxEaWdpQ2VydCBJbmMxHjAcBgNVBAMTFUdlb1RydXN0IEVWIFJT
QSBDQSBHMjCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBANDSvFMMGIOI
D2N+rpyaGTPfyItp3atCyimRJCPtAakU984EB19Zugrb82ui0iy0zLKMDrOuN+Ku
H6jF4F4ZCoHjN7tFdMtSsCUAbrpFVO/5BLY+VTIg7YUN5LwRHUb2QVSGwKyIeYS+
SqPV8mzTMkG9GnWjG1IQT0F1+Xu7+uAGRFVnIdYCSBgl7iG4qOWZjcPKnW+3OJRO
dZtwGE39E7WoasoW8Nvpu5FFp2WIsvY6B/0whr3w+xKeBYb2WNKI1ZXvk4y+AmUa
BdRTY0HPBZ4+6Ipcq2Rl+QLQXQuGXH95YujYNYpbnV7ASU5/dVmqVPY0LHnp2sNK
IN65/n+DbcsCAwEAAaOCAgswggIHMB0GA1UdDgQWBBQo0s/uCYR13bWytb881aDG
c4hdHzAfBgNVHSMEGDAWgBROIlQgGJXm427mD/r6uRLtBhePOTAOBgNVHQ8BAf8E
BAMCAYYwHQYDVR0lBBYwFAYIKwYBBQUHAwEGCCsGAQUFBwMCMBIGA1UdEwEB/wQI
MAYBAf8CAQAwNAYIKwYBBQUHAQEEKDAmMCQGCCsGAQUFBzABhhhodHRwOi8vb2Nz
cC5kaWdpY2VydC5jb20wewYDVR0fBHQwcjA3oDWgM4YxaHR0cDovL2NybDMuZGln
aWNlcnQuY29tL0RpZ2lDZXJ0R2xvYmFsUm9vdEcyLmNybDA3oDWgM4YxaHR0cDov
L2NybDQuZGlnaWNlcnQuY29tL0RpZ2lDZXJ0R2xvYmFsUm9vdEcyLmNybDCBzgYD
VR0gBIHGMIHDMIHABgRVHSAAMIG3MCgGCCsGAQUFBwIBFhxodHRwczovL3d3dy5k
aWdpY2VydC5jb20vQ1BTMIGKBggrBgEFBQcCAjB+DHxBbnkgdXNlIG9mIHRoaXMg
Q2VydGlmaWNhdGUgY29uc3RpdHV0ZXMgYWNjZXB0YW5jZSBvZiB0aGUgUmVseWlu
ZyBQYXJ0eSBBZ3JlZW1lbnQgbG9jYXRlZCBhdCBodHRwczovL3d3dy5kaWdpY2Vy
dC5jb20vcnBhLXVhMA0GCSqGSIb3DQEBCwUAA4IBAQBVbQs8KD6qRnOf/dtOHNAy
ieoRcA1Zk3lGMLwqNfuLpTb9gDQFpvxGN/3X7i0mAEtRhN/r9fDv8oiVLn6gfpm0
UUN47vFJCzf5dqkV/N7LkMTqlhDA0Ve/GBJ3A2E5yFT7TgAGN4wJ9cCZrKbqKHVU
RatwJ+T58jmhbvtEM7t2ucB7u+Dmu4KoOTEx8LR8+qn8OyLh1VLq75vzDTsnhTN5
3AgPdMVFk6F8sjT2P2xbvAb0kAlyAtldAtpGvBzXhacmRs7rTqz/oTDwYZLkrm+q
EltdmGwUOWvFPjwucH6tS+gQgiUYiNJqijzI1jr8TZ01VGOSTW7rRUKgkN5WJqDA
-----END CERTIFICATE-----`;

/** `fetch()` global no deja pasar opciones de TLS por request (solo un `dispatcher` de
 *  `undici`, que no está entre las dependencias de este paquete) — se usa `https.get` para
 *  poder sumar el certificado intermedio solo en esta llamada, sin tocar la confianza TLS
 *  del resto de funciones de este archivo. */
function obtenerJson(url, headers) {
  return new Promise((resolve, reject) => {
    const peticion = https.get(url, {
      headers,
      ca: [...tls.rootCertificates, INTERMEDIO_GEOTRUST_EV_RSA_CA_G2],
    }, (respuesta) => {
      if (respuesta.statusCode < 200 || respuesta.statusCode >= 300) {
        respuesta.resume();
        reject(new Error(`No se pudo consultar la serie Prime en SUAMECA: HTTP ${respuesta.statusCode}`));
        return;
      }
      let cuerpo = '';
      respuesta.setEncoding('utf8');
      respuesta.on('data', (trozo) => { cuerpo += trozo; });
      respuesta.on('end', () => {
        try {
          resolve(JSON.parse(cuerpo));
        } catch (err) {
          reject(err);
        }
      });
    });
    peticion.on('error', reject);
  });
}

async function actualizarPrimeBanrep() {
  /* Confirmado en vivo: sin `Accept`/`Referer`/`User-Agent` el API de SUAMECA responde
     "Error inesperado..." en vez del JSON — no exige sesión ni API key, solo estas
     cabeceras de navegador. */
  const crudo = await obtenerJson(URL_API, {
    Accept: 'application/json, text/plain, */*',
    Referer: URL_FUENTE,
    'User-Agent': 'Mozilla/5.0',
  });
  const { datos, fechaInicial, fechaFinal } = extraerSeriePrime(crudo);
  const puntosTotal = Object.keys(datos).length;
  if (!puntosTotal) {
    throw new Error('SUAMECA no devolvió ningún punto para la serie Prime (id 88) — revisar a mano.');
  }

  const db = getFirestore();
  const resultado = await guardarSerieSoloNuevos(db, COLECCION, DOCUMENTO, {
    nombre: 'Prime',
    unidad: '%',
    fuente: 'Bloomberg (vía Banco de la República, SUAMECA, serie 88)',
    fuenteUrl: URL_FUENTE,
    datosNuevos: datos,
  });

  console.log(
    `primeBanrep: ${resultado.nuevos} punto(s) nuevo(s) agregado(s) de ${puntosTotal} leído(s) `
    + `(rango ${resultado.fechaInicial} a ${resultado.fechaFinal}).`,
  );
  return { puntosTotal, ...resultado };
}

module.exports = { actualizarPrimeBanrep, URL_API, URL_FUENTE, COLECCION, DOCUMENTO };
