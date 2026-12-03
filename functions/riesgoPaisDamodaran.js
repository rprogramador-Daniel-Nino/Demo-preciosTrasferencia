// functions/riesgoPaisDamodaran.js
//
// Descarga el archivo que publica Aswath Damodaran (NYU Stern) con el Country Risk
// Premium de cada país — https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/ctryprem.html —
// y lo guarda en Firestore (`riesgoPaisDamodaran/{paisId}`, dato compartido entre todos los
// consultores, mismo criterio que `analisisMercado`/`jurisdiccionesNoCooperantes`: solo lo
// escribe esta función con el SDK de Admin, `firestore.rules` lo niega desde el navegador).
//
// Reemplaza la búsqueda por IA que antes usaba `PrestamoTasas.jsx` para el Riesgo País de
// Colombia (`prestamoTasasPrompts.js` seguía pidiéndoselo a Gemini vía Google Search): esa
// búsqueda citaba a Damodaran pero dependía de que el modelo encontrara y leyera bien la
// página; esto lee el archivo fuente directamente.
//
// Se dispara dos veces al año (7 de enero y 1 de junio, ver los `onSchedule` en index.js)
// porque así es como el usuario pidió "validar si la fuente fue actualizada" — Damodaran
// republica este archivo con la revisión anual de enero y a veces una revisión de mitad de
// año. Cada corrida es un GET simple más un parseo; no hace falta ninguna API key.
const XLSX = require('xlsx');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { asegurarAppFirebasePorDefecto } = require('./firebaseAdmin');
const { extraerPaises, extraerFechaPublicacion } = require('./riesgoPaisDamodaranParser');

asegurarAppFirebasePorDefecto();

const URL_DESCARGA = 'https://www.stern.nyu.edu/~adamodar/pc/datasets/ctryprem.xlsx';
const URL_FUENTE = 'https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/ctryprem.html';
const NOMBRE_HOJA = 'ERPs by country';
const COLECCION = 'riesgoPaisDamodaran';

async function actualizarRiesgoPaisDamodaran() {
  const respuesta = await fetch(URL_DESCARGA);
  if (!respuesta.ok) {
    throw new Error(`No se pudo descargar ${URL_DESCARGA}: HTTP ${respuesta.status}`);
  }
  const buffer = Buffer.from(await respuesta.arrayBuffer());
  /* SIN `cellDates:true`: el libro declara `date1904:true`, pero ese indicador resultó
     equivocado para la celda de "fecha de actualización" (ver el comentario de
     `extraerFechaPublicacion` en riesgoPaisDamodaranParser.js) — se lee el serial crudo y
     se decide la fecha ahí, por plausibilidad, no confiando en el indicador del libro. */
  const libro = XLSX.read(buffer, { type: 'buffer' });
  const hoja = libro.Sheets[NOMBRE_HOJA];
  if (!hoja) {
    throw new Error(`El archivo descargado ya no trae la hoja "${NOMBRE_HOJA}" — revisar a mano.`);
  }
  const filas = XLSX.utils.sheet_to_json(hoja, { header: 1, raw: true });

  const paises = extraerPaises(filas);
  if (!paises.length) {
    throw new Error('No se pudo leer ningún país de la hoja — probablemente cambió de formato.');
  }
  const ahoraDate = new Date();
  const fechaPublicacion = extraerFechaPublicacion(filas, ahoraDate);

  const db = getFirestore();
  const metaRef = db.doc(`${COLECCION}/_meta`);
  const metaAnterior = await metaRef.get();
  const fechaAnteriorMs = metaAnterior.exists && metaAnterior.data().fechaPublicacion
    ? metaAnterior.data().fechaPublicacion.toMillis()
    : null;
  const huboActualizacion = !!fechaPublicacion && fechaAnteriorMs !== fechaPublicacion.getTime();

  const ahora = Timestamp.fromDate(ahoraDate);
  const lote = db.batch();
  paises.forEach((p) => {
    lote.set(db.doc(`${COLECCION}/${p.id}`), {
      pais: p.pais,
      region: p.region,
      rating: p.rating,
      crp: p.crp,
      fuenteUrl: URL_FUENTE,
      actualizadoEn: ahora,
    });
  });
  lote.set(metaRef, {
    fuenteUrl: URL_FUENTE,
    fechaPublicacion: fechaPublicacion ? Timestamp.fromDate(fechaPublicacion) : null,
    actualizadoEn: ahora,
    paisesTotal: paises.length,
  });
  await lote.commit();

  console.log(
    `riesgoPaisDamodaran: ${paises.length} país(es) actualizados`
    + (huboActualizacion
      ? ' — la fuente trae una fecha de publicación distinta a la corrida anterior'
      : ' — misma fecha de publicación que la corrida anterior'),
  );

  return { paisesTotal: paises.length, fechaPublicacion, huboActualizacion };
}

module.exports = { actualizarRiesgoPaisDamodaran, URL_DESCARGA, URL_FUENTE, COLECCION };
