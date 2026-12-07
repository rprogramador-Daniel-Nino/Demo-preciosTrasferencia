import React, {
  useState, useEffect, useRef,
} from 'react';
import {
  Search, Loader2, CheckCircle2, AlertTriangle, ExternalLink, RefreshCw,
} from 'lucide-react';
import { consultarGeminiConBusqueda } from '../services/comparablesEngine';
import {
  construirPromptTasasPrestamo, parsearRespuestaTasasPrestamo, fusionarTasasPrestamo,
  trocearFechas, combinarResultadosTasas, seriesDePrompt,
} from '../services/prestamoTasasPrompts';
import {
  serieDisponible, trioDeDireccion, aplicaRiesgoPais, ETIQUETAS_SERIE, corregirFuenteUrlTmcDesactualizada,
} from '../services/prestamoTasasCalculo';
import {
  fechasPactoUnicas, filasTablaRangoIntercuartil, filasTablaTasasSeleccionadas,
  filasTablaAnalisisTasasAjustadas,
} from '../services/tablasPrestamoTasas';
import { direccionPrestamoEstudio } from '../services/tablasPrestamos';
import { prestamoTasasCompleto } from '../services/flujoEstudio';
import {
  leerRiesgoPaisColombiaDamodaran, leerSeriePrimeBanrep, leerSerieTmcBanrep, leerSerieSofrNyFed,
  leerSerieMoodysFred,
} from '../services/firestoreRepo';
import { valorVigenteEnFecha } from '../services/seriesTasasReferencia';

/* Respaldo si el documento en Firestore no trajera su propio `fuenteUrl` (no debería
   pasar: `functions/riesgoPaisDamodaran.js` siempre lo escribe, pero un dato ausente
   nunca debe dejar el enlace roto). */
const URL_FUENTE_DAMODARAN = 'https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/ctryprem.html';

/* Un borde rojo completo y literal (nunca `border-${color}` interpolado — Tailwind no lo
   reconoce) para marcar, al fallar "Confirmar etapa", el campo concreto que falta. */
const CLASE_INPUT_NORMAL = 'bg-[#ffffff] dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-[8px] px-[12px] py-[8px] text-sm disabled:opacity-40 disabled:bg-zinc-100 dark:disabled:bg-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#0FA3A1]/50 focus:border-[#0FA3A1] text-zinc-950 dark:text-zinc-100';
const CLASE_INPUT_FALTANTE = 'bg-[#ffffff] dark:bg-[#09090b] border border-rose-400 dark:border-rose-700 rounded-[8px] px-[12px] py-[8px] text-sm disabled:opacity-40 disabled:bg-zinc-100 dark:disabled:bg-zinc-900 focus:outline-none focus:ring-2 focus:ring-rose-500/50 focus:border-rose-500 text-zinc-950 dark:text-zinc-100';
const CLASE_CELDA_NORMAL = 'bg-[#ffffff] dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-[8px] px-[10px] py-[6px] text-sm disabled:opacity-40 disabled:bg-zinc-100 dark:disabled:bg-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#0FA3A1]/50 text-zinc-950 dark:text-zinc-100';
const CLASE_CELDA_FALTANTE = 'bg-[#ffffff] dark:bg-[#09090b] border border-rose-400 dark:border-rose-700 rounded-[8px] px-[10px] py-[6px] text-sm disabled:opacity-40 disabled:bg-zinc-100 dark:disabled:bg-zinc-900 focus:outline-none focus:ring-2 focus:ring-rose-500/50 text-zinc-950 dark:text-zinc-100';

/* El trío de tasas de referencia depende de la dirección del préstamo (pasivo: el
   contribuyente recibe, PRIME+SOFR+TMC; activo: el contribuyente otorga, PRIME+CIRR+LIBOR —
   ver prestamoTasasCalculo.js). Moody's acompaña a cualquier trío. */
const seriesParaDireccion = (direccion) => [...trioDeDireccion(direccion), 'moodys']
  .map((clave) => ({ clave, etiqueta: ETIQUETAS_SERIE[clave] }));

/* Mismo criterio que `generarTablaOoxml`/`tablaHTML`: un porcentaje se muestra con 3
   decimales y coma, como ya lo hace el resto del informe para estas tasas. */
const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(3).replace('.', ',') + ' %' : '—');

/* Lista en español con "y" antes del último elemento ("Prime, TMC y SOFR"), para el aviso
 * de "Leyendo X de la base de datos..." cuando más de una serie está cargando a la vez. */
const formatoListaY = (items) => (
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`
);

/** Autocompleta `tasas.porFecha[fecha][claveSerie]` para cada fecha (de desembolso, o de
 *  pacto si el préstamo no trae desembolso — ver `fechasPactoUnicas` en
 *  tablasPrestamoTasas.js) que todavía no tenga valor propio ni corrección manual, leyendo
 *  una serie guardada en Firestore con la
 *  forma `{fechaIso: valor}` (PRIME, TMC, SOFR, Moody's — ver `seriesTasasReferencia.js` y
 *  `firestoreRepo.js`). Generalizado porque las cuatro comparten exactamente este mecanismo;
 *  lo único que cambia entre una y otra es cuál leer, si aplica para la dirección de este
 *  préstamo (`habilitada`) y cuántos días hacia atrás buscar un valor vigente
 *  (`maxDiasAtras`: 10 por defecto para las series diarias, 31 para Moody's, que es
 *  mensual y queda mapeada siempre al día 01 de cada mes).
 *
 *  `tasasRef` (no `tasas` directo) es lo que arma el guardado dentro del `.then()`: con
 *  prime/tmc/sofr/moodys (y el riesgoPaís aparte) resolviendo cada uno su propia promesa en
 *  paralelo, usar la `tasas` cerrada en el momento en que el efecto arrancó pisaría el
 *  guardado que ya hubiera hecho un hermano que resolvió primero (las cuatro/cinco parten
 *  del mismo `tasas` de montaje). `tasasRef.current` siempre apunta al valor más reciente
 *  (ver el efecto que lo actualiza en el componente), así que cada guardado parte de lo que
 *  de verdad hay guardado ahora, no de una foto vieja. */
function useAutocompletarSerieDiaria({
  habilitada, claveSerie, lector, fechas, tasas, tasasRef, guardarTasas, maxDiasAtras = 10,
}) {
  const [cargando, setCargando] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [fechasRecargando, setFechasRecargando] = useState(() => new Set());

  /* Para `recargarFecha` (botón "Traer de la base de datos") más abajo: a diferencia del
     efecto automático de arriba, que ya se protege con su propio `cancelado` por venir
     dentro de un `useEffect`, este es un handler imperativo de clic — si el analista
     navega a otro paso del wizard (o cierra este estudio) mientras la consulta a Firestore
     sigue en vuelo, su `then`/`finally` no debe seguir llamando `setState` ni `guardarTasas`
     sobre un componente ya desmontado. */
  const montadoRef = useRef(true);
  useEffect(() => () => { montadoRef.current = false; }, []);

  /* Firma de qué tan llena/bloqueada está ESTA serie en cada fecha — no solo qué fechas hay
     (`fechas.join('|')`, el otro dependency de abajo): si el analista borra un valor
     (`handleCambiarValor` ya no lo deja marcado `editadoManualmente` al dejarlo vacío — ver
     ese comentario), la firma cambia y el efecto se vuelve a disparar ahí mismo, sin esperar
     a recargar la página, e intenta traerlo de Firestore de nuevo. */
  const firma = fechas.map((fecha) => {
    const campo = tasas.porFecha?.[fecha]?.[claveSerie];
    return campo?.editadoManualmente ? 'M' : (typeof campo?.valor === 'number' ? 'V' : '_');
  }).join('');

  useEffect(() => {
    if (!habilitada || !fechas.length) return undefined;
    const faltaAlguna = fechas.some((fecha) => {
      const campo = tasas.porFecha?.[fecha]?.[claveSerie];
      return !campo?.editadoManualmente && typeof campo?.valor !== 'number';
    });
    if (!faltaAlguna) return undefined;

    let cancelado = false;
    setCargando(true);
    lector()
      .then((serie) => {
        if (cancelado) return;
        if (!serie?.datos) {
          setMensaje('⚠ Todavía no hay datos en la base de datos — escríbala a mano.');
          return;
        }
        const tasasActuales = tasasRef.current;
        const porFechaActualizado = { ...tasasActuales.porFecha };
        let huboCambios = false;
        fechas.forEach((fecha) => {
          const actualFecha = porFechaActualizado[fecha] || {};
          if (actualFecha[claveSerie]?.editadoManualmente || typeof actualFecha[claveSerie]?.valor === 'number') return;
          const valor = valorVigenteEnFecha(serie.datos, fecha, maxDiasAtras);
          if (valor == null) return;
          huboCambios = true;
          porFechaActualizado[fecha] = {
            ...actualFecha,
            [claveSerie]: { valor, confiable: true, fuenteUrl: serie.fuenteUrl, editadoManualmente: false },
          };
        });
        if (huboCambios) guardarTasas({ ...tasasActuales, porFecha: porFechaActualizado });
        setMensaje('');
      })
      .catch((err) => {
        console.error(`No se pudo leer la serie "${claveSerie}" en Firestore:`, err);
        if (!cancelado) setMensaje('⚠ No se pudo leer automáticamente — escríbala a mano.');
      })
      .finally(() => { if (!cancelado) setCargando(false); });
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [habilitada, fechas.join('|'), firma]);

  /* Botón "Traer de la base de datos" (pedido explícito del usuario, 2026-12-04): a
     diferencia del efecto automático de arriba —que solo llena lo que está vacío y nunca
     pisa `editadoManualmente`—, esto SIEMPRE sobreescribe el valor de esa fecha con lo que
     haya en Firestore: el analista lo pide a propósito, así que una corrección manual o un
     valor ya traído dejan de importar. */
  const recargarFecha = async (fecha) => {
    setFechasRecargando((actual) => new Set(actual).add(fecha));
    try {
      const serie = await lector();
      if (!montadoRef.current) return;
      if (!serie?.datos) {
        setMensaje('⚠ Todavía no hay datos en la base de datos — escríbala a mano.');
        return;
      }
      const valor = valorVigenteEnFecha(serie.datos, fecha, maxDiasAtras);
      if (valor == null) {
        setMensaje('⚠ No hay un valor vigente para esa fecha en la base de datos — escríbala a mano.');
        return;
      }
      const tasasActuales = tasasRef.current;
      const actualFecha = tasasActuales.porFecha?.[fecha] || {};
      guardarTasas({
        ...tasasActuales,
        porFecha: {
          ...tasasActuales.porFecha,
          [fecha]: {
            ...actualFecha,
            [claveSerie]: { valor, confiable: true, fuenteUrl: serie.fuenteUrl, editadoManualmente: false },
          },
        },
      });
      setMensaje('');
    } catch (err) {
      console.error(`No se pudo traer la serie "${claveSerie}" en Firestore:`, err);
      if (montadoRef.current) setMensaje('⚠ No se pudo traer el valor automáticamente — inténtelo de nuevo.');
    } finally {
      if (montadoRef.current) {
        setFechasRecargando((actual) => {
          const siguiente = new Set(actual);
          siguiente.delete(fecha);
          return siguiente;
        });
      }
    }
  };

  return {
    cargando, mensaje, recargarFecha, recargandoFecha: (fecha) => fechasRecargando.has(fecha),
  };
}

export default function PrestamoTasas({ study, updateStudy, mostrarErrores }) {
  const [buscando, setBuscando] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [cargandoRiesgoPais, setCargandoRiesgoPais] = useState(false);
  const [mensajeRiesgoPais, setMensajeRiesgoPais] = useState('');

  const tasas = study.tasasPrestamo || { riesgoPais: {}, porFecha: {} };
  /* Ver el comentario de `useAutocompletarSerieDiaria`: los guardados asíncronos (Riesgo
     País + prime/tmc/sofr/moodys) deben partir de la `tasas` más reciente al resolver, no
     de la que estaba cerrada cuando cada efecto arrancó — si no, el que resuelve después
     pisa el guardado del que resolvió antes. Se actualiza en cada render (abajo), pero eso
     solo cubre la staleness ENTRE renders: si dos de los cinco efectos resuelven en el mismo
     tick, antes de que React re-renderice, esto no alcanza a actualizarse entre uno y otro
     — por eso `guardarTasas` (más abajo) TAMBIÉN lo actualiza de forma síncrona en cuanto se
     llama, sin esperar al próximo render. */
  const tasasRef = useRef(tasas);
  tasasRef.current = tasas;
  /* Mismo guard que `montadoRef` de `useAutocompletarSerieDiaria`, para `recargarRiesgoPais`
     más abajo (también un handler de clic, no un `useEffect` con su propio `cancelado`). */
  const montadoRef = useRef(true);
  useEffect(() => () => { montadoRef.current = false; }, []);
  const fechas = fechasPactoUnicas(study);
  const { ok: completo, faltantes: faltantesTasas } = prestamoTasasCompleto(study);
  const direccion = direccionPrestamoEstudio(study);
  const trio = trioDeDireccion(direccion);
  const series = seriesParaDireccion(direccion);
  const riesgoPaisAplica = aplicaRiesgoPais(direccion);

  /* Actualiza `tasasRef.current` de forma SÍNCRONA, no solo al re-renderizar (ver el
     comentario de `tasasRef` más arriba): si dos de los cinco efectos (riesgoPaís +
     prime/tmc/sofr/moodys) resuelven su promesa en el mismo tick, antes de que React
     alcance a re-renderizar, el segundo en ejecutar su `.then()` debe ver ya el guardado
     del primero — JS es de un solo hilo, así que dos `.then()` nunca corren a la vez, pero
     sin este guardado síncrono el segundo leería `tasasRef.current` todavía con el valor
     de montaje (el `tasas = tasas` del render solo se actualiza en el *siguiente* render, no
     entre dos microtareas consecutivas) y su `{...tasasActuales, ...}` perdería en silencio
     lo que el primero acababa de guardar. */
  const guardarTasas = (siguiente) => {
    tasasRef.current = siguiente;
    updateStudy({ tasasPrestamo: siguiente });
  };

  /* Corrige en silencio, al abrir el estudio, cualquier TMC que se haya traído entre el
     2026-12-04 y el 2026-12-07 con el enlace viejo (totoro.banrep.gov.co) — ver el
     comentario de `corregirFuenteUrlTmcDesactualizada` en prestamoTasasCalculo.js. No
     requiere que el analista pulse "Traer de la base de datos" fecha por fecha; `tasas` no
     cambia de referencia cuando no hay nada que corregir, así que esto no re-dispara en
     cada render. */
  useEffect(() => {
    const { tasas: corregido, huboCambios } = corregirFuenteUrlTmcDesactualizada(tasas);
    if (huboCambios) guardarTasas(corregido);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasas]);

  /* El Riesgo País ya NO se busca con "Buscar con IA" (ver prestamoTasasPrompts.js): se
     lee de Firestore (riesgoPaisDamodaran, actualizado dos veces al año desde el archivo
     de Damodaran/NYU Stern) apenas hace falta, sin que el analista tenga que pedirlo. Solo
     se intenta mientras no haya ya un valor y nadie lo haya corregido a mano — una vez
     lleno, este efecto no vuelve a tocarlo. */
  const firmaRiesgoPais = tasas.riesgoPais?.editadoManualmente
    ? 'M' : (typeof tasas.riesgoPais?.valor === 'number' ? 'V' : '_');

  useEffect(() => {
    if (!riesgoPaisAplica) return undefined;
    if (tasas.riesgoPais?.editadoManualmente) return undefined;
    if (typeof tasas.riesgoPais?.valor === 'number') return undefined;

    let cancelado = false;
    setCargandoRiesgoPais(true);
    leerRiesgoPaisColombiaDamodaran()
      .then((datos) => {
        if (cancelado) return;
        if (datos && typeof datos.crp === 'number') {
          guardarTasas({
            ...tasasRef.current,
            riesgoPais: {
              valor: datos.crp * 100,
              confiable: true,
              fuenteUrl: datos.fuenteUrl || URL_FUENTE_DAMODARAN,
              editadoManualmente: false,
            },
          });
          setMensajeRiesgoPais('');
        } else {
          setMensajeRiesgoPais('⚠ Todavía no hay un valor de Damodaran en la base de datos — escríbalo a mano.');
        }
      })
      .catch((err) => {
        console.error('No se pudo leer el Riesgo País de Damodaran en Firestore:', err);
        if (!cancelado) setMensajeRiesgoPais('⚠ No se pudo leer el Riesgo País automáticamente — escríbalo a mano.');
      })
      .finally(() => { if (!cancelado) setCargandoRiesgoPais(false); });
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [riesgoPaisAplica, firmaRiesgoPais]);

  /* PRIME, TMC, SOFR y Moody's ya NO se buscan con "Buscar con IA" (ver
     prestamoTasasPrompts.js): se leen de Firestore (seriesTasasReferencia/prime, Banco de
     la República/SUAMECA; seriesTasasReferencia/tmc, API SDMX oficial del Banco de la
     República; seriesTasasReferencia/sofr, Federal Reserve Bank of New York; y
     seriesTasasReferencia/moodys, FRED/Federal Reserve Bank of St. Louis — las cuatro
     actualizadas a diario) apenas hace falta. TMC y SOFR solo aplican al trío pasivo
     (TRIOS_POR_DIRECCION en prestamoTasasCalculo.js), por eso `habilitada` depende de
     `trio`; PRIME y Moody's acompañan a los dos tríos, así que siempre están habilitadas. */
  const {
    cargando: cargandoPrime, mensaje: mensajePrime, recargarFecha: recargarFechaPrime, recargandoFecha: recargandoFechaPrime,
  } = useAutocompletarSerieDiaria({
    habilitada: true, claveSerie: 'prime', lector: leerSeriePrimeBanrep, fechas, tasas, tasasRef, guardarTasas,
  });
  const {
    cargando: cargandoTmc, mensaje: mensajeTmc, recargarFecha: recargarFechaTmc, recargandoFecha: recargandoFechaTmc,
  } = useAutocompletarSerieDiaria({
    habilitada: trio.includes('tmc'), claveSerie: 'tmc', lector: leerSerieTmcBanrep, fechas, tasas, tasasRef, guardarTasas,
  });
  const {
    cargando: cargandoSofr, mensaje: mensajeSofr, recargarFecha: recargarFechaSofr, recargandoFecha: recargandoFechaSofr,
  } = useAutocompletarSerieDiaria({
    habilitada: trio.includes('sofr'), claveSerie: 'sofr', lector: leerSerieSofrNyFed, fechas, tasas, tasasRef, guardarTasas,
  });
  const {
    cargando: cargandoMoodys, mensaje: mensajeMoodys, recargarFecha: recargarFechaMoodys, recargandoFecha: recargandoFechaMoodys,
  } = useAutocompletarSerieDiaria({
    habilitada: true, claveSerie: 'moodys', lector: leerSerieMoodysFred, fechas, tasas, tasasRef, guardarTasas, maxDiasAtras: 31,
  });

  /* Mapa clave → función/estado de "Traer de la base de datos", para el botón de cada
     campo en la grilla de más abajo — solo cubre las series con fuente propia (PRIME/TMC/
     SOFR/Moody's); CIRR/LIBOR no tienen botón porque no hay de dónde traerlas (se buscan
     con IA). */
  const recargarPorClave = {
    prime: recargarFechaPrime, tmc: recargarFechaTmc, sofr: recargarFechaSofr, moodys: recargarFechaMoodys,
  };
  const recargandoPorClave = {
    prime: recargandoFechaPrime, tmc: recargandoFechaTmc, sofr: recargandoFechaSofr, moodys: recargandoFechaMoodys,
  };

  /* '' -> null (campo vacío); cualquier otra cosa no numérica -> null también, nunca NaN
     guardado en el estudio (un <input type="number"> ya filtra casi todo, pero no pegar un
     texto suelto). Al corregir a mano, se limpian `confiable`/`fuenteUrl` del fetch de IA
     anterior: de lo contrario el valor nuevo se quedaría con el badge y la fuente de un
     número que ya no es el que hay en el campo. */
  const valorDesdeInput = (crudo) => {
    if (crudo === '') return null;
    const n = Number(crudo);
    return Number.isFinite(n) ? n : null;
  };

  /* `editadoManualmente` solo se marca si de verdad queda un valor escrito a mano: al
     borrar el campo (`valor === null`) se destraba, para que el efecto automático de
     arriba (o el botón "Traer de la base de datos") puedan volver a llenarlo sin esperar a
     que el analista recargue la página — pedido explícito del usuario (2026-12-04). */
  const handleCambiarValor = (fecha, serie, crudo) => {
    const valor = valorDesdeInput(crudo);
    const porFechaActual = tasas.porFecha?.[fecha] || {};
    guardarTasas({
      ...tasas,
      porFecha: {
        ...tasas.porFecha,
        [fecha]: {
          ...porFechaActual,
          [serie]: { valor, editadoManualmente: valor !== null, confiable: false, fuenteUrl: null },
        },
      },
    });
  };

  const handleCambiarRiesgoPais = (crudo) => {
    const valor = valorDesdeInput(crudo);
    guardarTasas({
      ...tasas,
      riesgoPais: { valor, editadoManualmente: valor !== null, confiable: false, fuenteUrl: null },
    });
  };

  /* Botón "Traer de la base de datos" para el Riesgo País — mismo criterio que
     `recargarFecha` de `useAutocompletarSerieDiaria`: sobreescribe sin mirar
     `editadoManualmente`, porque el analista lo pidió a propósito. */
  const recargarRiesgoPais = async () => {
    setCargandoRiesgoPais(true);
    try {
      const datos = await leerRiesgoPaisColombiaDamodaran();
      if (!montadoRef.current) return;
      if (datos && typeof datos.crp === 'number') {
        guardarTasas({
          ...tasasRef.current,
          riesgoPais: {
            valor: datos.crp * 100,
            confiable: true,
            fuenteUrl: datos.fuenteUrl || URL_FUENTE_DAMODARAN,
            editadoManualmente: false,
          },
        });
        setMensajeRiesgoPais('');
      } else {
        setMensajeRiesgoPais('⚠ Todavía no hay un valor de Damodaran en la base de datos — escríbalo a mano.');
      }
    } catch (err) {
      console.error('No se pudo traer el Riesgo País de Damodaran en Firestore:', err);
      if (montadoRef.current) setMensajeRiesgoPais('⚠ No se pudo traer el valor automáticamente — inténtelo de nuevo.');
    } finally {
      if (montadoRef.current) setCargandoRiesgoPais(false);
    }
  };

  /* Lo que de verdad le queda por pedir a la IA para este trío — hoy, CIRR/LIBOR en el
     trío activo; en el pasivo, un arreglo vacío (PRIME/TMC/SOFR/Moody's ya tienen fuente
     propia, ver prestamoTasasPrompts.js), caso en el que el botón se deshabilita más abajo. */
  const seriesPorBuscar = seriesDePrompt(trio);
  /* El resto de `series` (ver `seriesParaDireccion` más arriba) ya tiene fuente propia para
     este trío — PRIME y Moody's siempre, TMC/SOFR solo en el trío pasivo. */
  const etiquetasFuentePropia = series
    .map(({ clave }) => clave)
    .filter((clave) => !seriesPorBuscar.includes(clave))
    .map((clave) => ETIQUETAS_SERIE[clave]);

  const handleBuscarConIA = async () => {
    if (!seriesPorBuscar.length) return;
    setBuscando(true);
    const lotes = trocearFechas(fechas);
    try {
      const resultadosPorLote = [];
      for (let i = 0; i < lotes.length; i++) {
        if (lotes.length > 1) {
          setMensaje(`Buscando tasas con Inteligencia Artificial... lote ${i + 1} de ${lotes.length}`);
        } else {
          const nombresBuscadosPorIA = seriesPorBuscar.map((s) => ETIQUETAS_SERIE[s]);
          setMensaje(`Buscando ${formatoListaY(nombresBuscadosPorIA)} con Inteligencia Artificial...`);
        }
        const prompt = construirPromptTasasPrestamo(lotes[i], study.anio, trio);
        // Secuencial, no en paralelo: son varias fechas pidiendo lo mismo con
        // Google Search, y no hay necesidad de disparar varias búsquedas a la vez.
        // eslint-disable-next-line no-await-in-loop
        const { texto, groundingChunks, webSearchQueries } = await consultarGeminiConBusqueda(prompt);
        resultadosPorLote.push(parsearRespuestaTasasPrestamo(texto, groundingChunks, webSearchQueries, trio));
      }
      const resultado = combinarResultadosTasas(resultadosPorLote);
      guardarTasas(fusionarTasasPrestamo(tasas, resultado, trio));
      setMensaje('✅ Tasas encontradas. Revise cada valor y su fuente antes de confirmar la etapa.');
    } catch (err) {
      console.error('Error buscando tasas de préstamo con IA:', err);
      setMensaje('⚠ No se pudieron buscar las tasas automáticamente. Complételas manualmente abajo.');
    } finally {
      setBuscando(false);
    }
  };

  const tablaRango = filasTablaRangoIntercuartil(study, tasas);
  const tablaSeleccionadas = filasTablaTasasSeleccionadas(study);
  const tablaAjustadas = filasTablaAnalisisTasasAjustadas(study, tasas);

  const etiquetasCargando = [
    { etiqueta: 'Prime', cargando: cargandoPrime },
    { etiqueta: 'TMC', cargando: cargandoTmc },
    { etiqueta: 'SOFR', cargando: cargandoSofr },
    { etiqueta: "Moody's", cargando: cargandoMoodys },
  ].filter((s) => s.cargando).map((s) => s.etiqueta);

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-2">
        <h2 className="text-lg font-bold text-zinc-950 dark:text-zinc-50">
          Comparabilidad de tasas — Método PC
        </h2>
        <p className="text-xs text-zinc-500">
          Para cada fecha de desembolso, compare la tasa pactada contra tasas de mercado DE ESA
          misma fecha — no las de hoy. Las tasas se pueden buscar con IA o escribir a mano;
          siempre quedan editables.
        </p>
        <p className={`text-xs font-semibold mt-1 ${completo
          ? 'text-emerald-600 dark:text-emerald-500' : 'text-amber-600 dark:text-amber-500'}`}
        >
          Tasas de préstamo* — obligatorias para avanzar a la siguiente etapa
        </p>
        {direccion && (
          <p className="text-xs text-zinc-500">
            {direccion === 'pasivo'
              ? 'Préstamo pasivo — el contribuyente recibe el préstamo: trío de referencia PRIME + SOFR + TMC.'
              : 'Préstamo activo — el contribuyente otorga el préstamo: trío de referencia PRIME + CIRR + LIBOR.'}
          </p>
        )}
      </div>

      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-2">
        <div className="flex flex-col">
          <label className="text-xs font-semibold text-zinc-500 mb-1.5 flex items-center gap-1">
            Riesgo País Colombia (%) — un solo valor para todo el estudio
            {tasas.riesgoPais?.valor != null && (
              tasas.riesgoPais?.confiable
                ? <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                : <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
            )}
          </label>
          <div className="flex items-center gap-2 w-48">
            <input
              type="number" step="0.001"
              disabled={!riesgoPaisAplica}
              value={tasas.riesgoPais?.valor ?? ''}
              onChange={(e) => handleCambiarRiesgoPais(e.target.value)}
              placeholder="Ej: 2.845"
              className={`${mostrarErrores && riesgoPaisAplica && faltantesTasas.riesgoPais ? CLASE_INPUT_FALTANTE : CLASE_INPUT_NORMAL} flex-1`}
            />
            {riesgoPaisAplica && (
              <button
                type="button"
                onClick={recargarRiesgoPais}
                disabled={cargandoRiesgoPais}
                title="Traer de la base de datos"
                className="shrink-0 p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-[#0FA3A1] hover:border-[#0FA3A1] disabled:opacity-50 disabled:cursor-wait transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0FA3A1]/50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${cargandoRiesgoPais ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
          <p className="text-[10px] text-zinc-500 mt-1.5">
            {riesgoPaisAplica
              ? 'Country Risk Premium (Damodaran, NYU Stern) — se trae automáticamente de la base de datos, actualizada dos veces al año.'
              : 'No aplica en un préstamo activo (el contribuyente es acreedor) — no se usa en el cálculo.'}
          </p>
          {riesgoPaisAplica && cargandoRiesgoPais && (
            <p className="text-[10px] text-zinc-400 mt-1 flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" /> Leyendo de la base de datos...
            </p>
          )}
          {riesgoPaisAplica && !cargandoRiesgoPais && mensajeRiesgoPais && (
            <p className="text-[10px] text-amber-600 dark:text-amber-500 mt-1">{mensajeRiesgoPais}</p>
          )}
          {tasas.riesgoPais?.fuenteUrl && (
            <a href={tasas.riesgoPais.fuenteUrl} target="_blank" rel="noreferrer"
              className="text-[10px] text-[#0FA3A1] mt-1 flex items-center gap-0.5 w-fit">
              <ExternalLink className="w-2.5 h-2.5" /> fuente
            </a>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-zinc-950 dark:text-zinc-50">Tasas por fecha de desembolso</h3>
          <button
            type="button"
            onClick={handleBuscarConIA}
            disabled={buscando || !fechas.length || !seriesPorBuscar.length}
            className="flex items-center gap-2 bg-[#0FA3A1] hover:bg-[#0B7C7A] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold px-4 py-2.5 rounded-lg transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0FA3A1]/50"
          >
            {buscando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Buscar con IA
          </button>
        </div>
        <p className="text-[10px] text-zinc-500 -mt-2">
          {seriesPorBuscar.length
            ? `${formatoListaY(etiquetasFuentePropia)} se completan automáticamente desde sus fuentes oficiales para cada fecha — ${formatoListaY(seriesPorBuscar.map((s) => ETIQUETAS_SERIE[s]))} se busca${seriesPorBuscar.length > 1 ? 'n' : ''} con el botón.`
            : `${formatoListaY(etiquetasFuentePropia)} se completan automáticamente desde sus fuentes oficiales — no queda ninguna tasa de este trío por buscar con IA.`}
        </p>
        {etiquetasCargando.length > 0 && (
          <p className="text-[10px] text-zinc-400 -mt-2 flex items-center gap-1">
            <Loader2 className="w-3 h-3 animate-spin" />
            {`Leyendo ${formatoListaY(etiquetasCargando)} de la base de datos...`}
          </p>
        )}
        {!cargandoPrime && mensajePrime && (
          <p className="text-[10px] text-amber-600 dark:text-amber-500 -mt-2">{mensajePrime}</p>
        )}
        {!cargandoTmc && mensajeTmc && (
          <p className="text-[10px] text-amber-600 dark:text-amber-500 -mt-2">{mensajeTmc}</p>
        )}
        {!cargandoSofr && mensajeSofr && (
          <p className="text-[10px] text-amber-600 dark:text-amber-500 -mt-2">{mensajeSofr}</p>
        )}
        {!cargandoMoodys && mensajeMoodys && (
          <p className="text-[10px] text-amber-600 dark:text-amber-500 -mt-2">{mensajeMoodys}</p>
        )}
        {mensaje && (
          <div className="p-3 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-900/50 text-zinc-600 dark:text-zinc-400">
            {mensaje}
          </div>
        )}
        {fechas.map((fecha) => {
          const porFecha = tasas.porFecha?.[fecha] || {};
          return (
            <div key={fecha} className="border border-zinc-200 dark:border-zinc-800 rounded-lg p-4 space-y-3">
              <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">{fecha}</p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {series.map(({ clave, etiqueta }) => {
                  const disponible = serieDisponible(clave, fecha);
                  const campo = porFecha[clave] || {};
                  const marcar = mostrarErrores && disponible && faltantesTasas.porFecha[fecha]?.includes(clave);
                  return (
                    <div key={clave} className="flex flex-col">
                      <label className="text-[10px] font-semibold text-zinc-500 mb-1 flex items-center gap-1">
                        {etiqueta} (%)
                        {disponible && (campo.valor != null) && (
                          campo.confiable
                            ? <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                            : <AlertTriangle className="w-3 h-3 text-amber-500" />
                        )}
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          type="number" step="0.001"
                          disabled={!disponible}
                          value={campo.valor ?? ''}
                          onChange={(e) => handleCambiarValor(fecha, clave, e.target.value)}
                          placeholder={disponible ? '—' : 'No existía'}
                          className={`${marcar ? CLASE_CELDA_FALTANTE : CLASE_CELDA_NORMAL} flex-1`}
                        />
                        {disponible && recargarPorClave[clave] && (
                          <button
                            type="button"
                            onClick={() => recargarPorClave[clave](fecha)}
                            disabled={recargandoPorClave[clave](fecha)}
                            title="Traer de la base de datos"
                            className="shrink-0 p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-[#0FA3A1] hover:border-[#0FA3A1] disabled:opacity-50 disabled:cursor-wait transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0FA3A1]/50"
                          >
                            <RefreshCw className={`w-3 h-3 ${recargandoPorClave[clave](fecha) ? 'animate-spin' : ''}`} />
                          </button>
                        )}
                      </div>
                      {!disponible && (
                        <p className="text-[9px] text-zinc-400 mt-1">
                          {clave === 'sofr' ? 'SOFR no existía antes del 2/04/2018'
                            : clave === 'libor' ? 'LIBOR dejó de publicarse el 30/06/2023'
                              : 'No disponible para esta fecha'}
                        </p>
                      )}
                      {disponible && campo.fuenteUrl && (
                        <a href={campo.fuenteUrl} target="_blank" rel="noreferrer"
                          className="text-[9px] text-[#0FA3A1] mt-1 flex items-center gap-0.5 truncate">
                          <ExternalLink className="w-2.5 h-2.5 shrink-0" /> fuente
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        {!fechas.length && (
          <p className="text-xs text-zinc-500">No hay préstamos con fecha de desembolso o de pacto para analizar todavía.</p>
        )}
      </div>

      {tablaRango && (
        <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm overflow-x-auto">
          <h3 className="text-sm font-bold text-zinc-950 dark:text-zinc-50 mb-3">
            Vista previa — {tablaRango.nombre}
          </h3>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                <th className="py-1.5 pr-3">Vinculado</th>
                <th className="py-1.5 pr-3">Fecha de pacto</th>
                <th className="py-1.5 pr-3">Valor USD</th>
                <th className="py-1.5 pr-3">E. A</th>
                <th className="py-1.5 pr-3">Rango mínimo</th>
                <th className="py-1.5 pr-3">Rango mediana</th>
                <th className="py-1.5 pr-3">Rango superior</th>
              </tr>
            </thead>
            <tbody>
              {tablaRango.filas.map((fila, i) => (
                <tr key={i} className="border-b border-zinc-100 dark:border-zinc-900">
                  <td className="py-1.5 pr-3">{fila.vinculado}</td>
                  <td className="py-1.5 pr-3">{fila.fechaPacto}</td>
                  <td className="py-1.5 pr-3">{fila.valorDesembolsoMoneda}</td>
                  <td className="py-1.5 pr-3">{fila.tasaEA}</td>
                  <td className="py-1.5 pr-3">{fila.rango ? pct(fila.rango.minimo) : '—'}</td>
                  <td className="py-1.5 pr-3">{fila.rango ? pct(fila.rango.mediana) : '—'}</td>
                  <td className="py-1.5 pr-3">{fila.rango ? pct(fila.rango.superior) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tablaAjustadas && (
        <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm overflow-x-auto">
          <h3 className="text-sm font-bold text-zinc-950 dark:text-zinc-50 mb-3">
            Vista previa — {tablaAjustadas.nombre}
          </h3>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                <th className="py-1.5 pr-3">Fecha</th>
                <th className="py-1.5 pr-3">Tasa utilizada</th>
                <th className="py-1.5 pr-3">% Tasa</th>
                <th className="py-1.5 pr-3">Moody's Seasoned</th>
                <th className="py-1.5 pr-3">Country Risk Premium</th>
                <th className="py-1.5 pr-3">Total</th>
              </tr>
            </thead>
            <tbody>
              {tablaAjustadas.filas.map((fila, i) => (
                <tr key={i} className="border-b border-zinc-100 dark:border-zinc-900">
                  <td className="py-1.5 pr-3">{fila.fechaPacto}</td>
                  <td className="py-1.5 pr-3">{fila.tasa}</td>
                  <td className="py-1.5 pr-3">{pct(fila.porcentajeTasa)}</td>
                  <td className="py-1.5 pr-3">{pct(fila.moodys)}</td>
                  <td className="py-1.5 pr-3">{pct(fila.riesgoPais)}</td>
                  <td className="py-1.5 pr-3 font-semibold">{pct(fila.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tablaSeleccionadas && (
        <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-2">
          <h3 className="text-sm font-bold text-zinc-950 dark:text-zinc-50">
            Vista previa — {tablaSeleccionadas.nombre}
          </h3>
          <p className="text-xs text-zinc-500">{tablaSeleccionadas.banner}</p>
          {tablaSeleccionadas.filas.map((fila) => (
            <div key={fila.tasa} className="text-xs border-t border-zinc-100 dark:border-zinc-900 pt-2">
              <p className="font-semibold text-zinc-700 dark:text-zinc-300">
                {fila.tasa} — <span className="text-emerald-600 dark:text-emerald-500">{fila.conclusion}</span>
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
