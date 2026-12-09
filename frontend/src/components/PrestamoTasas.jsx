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
  serieDisponible, trioDeDireccion, idPaisRiesgoPais, ETIQUETAS_SERIE, corregirFuenteUrlTmcDesactualizada,
} from '../services/prestamoTasasCalculo';
import {
  fechasPactoUnicas, filasTablaRangoIntercuartil, filasTablaTasasSeleccionadas,
  filasTablaAnalisisTasasAjustadas,
} from '../services/tablasPrestamoTasas';
import { direccionPrestamoEstudio, textoDireccionPrestamo } from '../services/tablasPrestamos';
import { prestamoTasasCompleto } from '../services/flujoEstudio';
import {
  leerRiesgoPaisDamodaran, leerSeriePrimeBanrep, leerSerieTmcBanrep, leerSerieSofrNyFed,
  leerSerieMoodysFred,
} from '../services/firestoreRepo';
import { valorVigenteEnFecha, valorMasRecienteDisponible } from '../services/seriesTasasReferencia';
import { refrescarTasaPrestamo, fechaElegibleParaRefresco } from '../services/refrescarTasaPrestamo';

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

/* El trío de tasas de referencia es siempre PRIME+SOFR+TMC, sin importar la dirección del
   préstamo (decisión explícita del usuario, 2026-12-09 — ver `trioDeDireccion` en
   prestamoTasasCalculo.js). Moody's acompaña al trío. */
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
 *  (`maxDiasAtras`: 10 por defecto, el mismo para las cuatro series desde que Moody's pasó
 *  de la serie mensual AAA a la diaria AAA10Y — 2026-12-09; antes necesitaba 31, al venir
 *  una sola fecha por mes).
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

    /* Aplica `serie` (lo que trajo `lector()`) a las fechas pendientes: guarda lo que
       encuentre y reporta si el documento existía y si, tras aplicarlo, todavía queda
       alguna fecha pendiente sin valor vigente (gap mayor a `maxDiasAtras`).
       `permitirFallbackSinLimite`: solo se pasa `true` en el segundo intento, DESPUÉS de
       haber disparado el refresco bajo demanda — si la fuente confirma que no tiene nada
       más nuevo que publicar (p. ej. Moody's/FRED, que puede quedarse semanas sin un dato
       nuevo), usa el último valor real publicado aunque exceda `maxDiasAtras`, en vez de
       dejarlo en blanco: sigue sin inventar nada, solo es más viejo que la ventana normal.
       Se marca con `fechaDato` para que quien lo revise sepa que no es del día pedido. */
    const aplicarSerie = (serie, permitirFallbackSinLimite = false) => {
      if (!serie?.datos) return { existeDocumento: false, quedaAlgunaSinValor: true };
      const tasasActuales = tasasRef.current;
      const porFechaActualizado = { ...tasasActuales.porFecha };
      let huboCambios = false;
      let quedaAlgunaSinValor = false;
      fechas.forEach((fecha) => {
        const actualFecha = porFechaActualizado[fecha] || {};
        if (actualFecha[claveSerie]?.editadoManualmente || typeof actualFecha[claveSerie]?.valor === 'number') return;
        const valor = valorVigenteEnFecha(serie.datos, fecha, maxDiasAtras);
        if (valor != null) {
          huboCambios = true;
          porFechaActualizado[fecha] = {
            ...actualFecha,
            [claveSerie]: { valor, confiable: true, fuenteUrl: serie.fuenteUrl, editadoManualmente: false },
          };
          return;
        }
        quedaAlgunaSinValor = true;
        if (!permitirFallbackSinLimite || !fechaElegibleParaRefresco(fecha)) return;
        const masReciente = valorMasRecienteDisponible(serie.datos, fecha);
        if (!masReciente) return;
        huboCambios = true;
        porFechaActualizado[fecha] = {
          ...actualFecha,
          [claveSerie]: {
            valor: masReciente.valor, confiable: true, fuenteUrl: serie.fuenteUrl, editadoManualmente: false,
            fechaDato: masReciente.fecha,
          },
        };
      });
      if (huboCambios) guardarTasas({ ...tasasActuales, porFecha: porFechaActualizado });
      return { existeDocumento: true, quedaAlgunaSinValor };
    };

    (async () => {
      try {
        let serie = await lector();
        if (cancelado) return;
        let resultado = aplicarSerie(serie);

        /* Si falta el documento entero, o quedó alguna fecha pedida sin valor vigente, y
           al menos una de esas fechas todavía puede tener algo publicado (no es futura ni
           anterior al arranque de la serie — `fechaElegibleParaRefresco`/`serieDisponible`),
           disparamos el refresco bajo demanda (ver refrescarTasaPrestamo.js) antes de
           resignarnos al aviso de "escríbala a mano": cubre tanto "el cron de hoy no ha
           corrido todavía" como "este entorno nunca sembró esta serie". Nunca se dispara
           para una fecha futura o fuera de rango — ahí no hay nada que scrapear. */
        if (!resultado.existeDocumento || resultado.quedaAlgunaSinValor) {
          const hayFechaElegible = fechas.some(
            (fecha) => fechaElegibleParaRefresco(fecha) && serieDisponible(claveSerie, fecha),
          );
          if (hayFechaElegible) {
            setMensaje('Actualizando desde la fuente oficial...');
            await refrescarTasaPrestamo(claveSerie).catch(() => {});
            if (cancelado) return;
            serie = await lector();
            if (cancelado) return;
            resultado = aplicarSerie(serie, true);
          }
        }

        setMensaje(resultado.existeDocumento ? '' : '⚠ Todavía no hay datos en la base de datos — escríbala a mano.');
      } catch (err) {
        console.error(`No se pudo leer la serie "${claveSerie}" en Firestore:`, err);
        if (!cancelado) setMensaje('⚠ No se pudo leer automáticamente — escríbala a mano.');
      } finally {
        if (!cancelado) setCargando(false);
      }
    })();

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
      let serie = await lector();
      if (!montadoRef.current) return;
      let valor = serie?.datos ? valorVigenteEnFecha(serie.datos, fecha, maxDiasAtras) : null;
      let fechaDato = null;

      /* Mismo criterio que el efecto automático de arriba: si no hay documento o no hay
         valor vigente para ESTA fecha, y la fecha todavía puede tener algo publicado,
         intentamos el refresco bajo demanda una vez antes de resignarnos al aviso. Si tras
         refrescar la fuente sigue sin tener nada dentro de la ventana normal (p. ej.
         Moody's/FRED con semanas de rezago), usamos el último valor real publicado en vez
         de dejarlo en blanco — marcado con `fechaDato` para que se note que no es del día
         pedido. */
      if (valor == null && fechaElegibleParaRefresco(fecha) && serieDisponible(claveSerie, fecha)) {
        setMensaje('Actualizando desde la fuente oficial...');
        await refrescarTasaPrestamo(claveSerie).catch(() => {});
        if (!montadoRef.current) return;
        serie = await lector();
        if (!montadoRef.current) return;
        valor = serie?.datos ? valorVigenteEnFecha(serie.datos, fecha, maxDiasAtras) : null;
        if (valor == null && serie?.datos) {
          const masReciente = valorMasRecienteDisponible(serie.datos, fecha);
          if (masReciente) { valor = masReciente.valor; fechaDato = masReciente.fecha; }
        }
      }

      if (!serie?.datos) {
        setMensaje('⚠ Todavía no hay datos en la base de datos — escríbala a mano.');
        return;
      }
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
            [claveSerie]: {
              valor, confiable: true, fuenteUrl: serie.fuenteUrl, editadoManualmente: false,
              ...(fechaDato ? { fechaDato } : {}),
            },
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
  const idPaisRiesgo = idPaisRiesgoPais(direccion, study.pais_vinc);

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
     se intenta mientras no haya ya un valor VIGENTE (ver `riesgoPaisVigente` abajo) y nadie
     lo haya corregido a mano para ESE MISMO país — una vez lleno, este efecto no vuelve a
     tocarlo. `idPaisRiesgo` decide cuál documento traer: 'colombia' en pasivo, el país del
     vinculado (`study.pais_vinc`, mapeado por `idPaisRiesgoPais`) en activo — `null` si ese
     país todavía no se ha capturado o no tiene un id de Damodaran conocido, caso en el que
     no hay nada que traer. */
  /* `paisId` queda estampado en `tasas.riesgoPais` junto con el valor (ver las tres
     escrituras más abajo) — el país para el que ese valor es válido. Sin este chequeo, un
     estudio duplicado ("Duplicar estudio", App.jsx) hereda el `riesgoPais` del original
     tal cual; si luego se cambia el país del vinculado del duplicado, el valor viejo
     (del país equivocado) se quedaría para siempre porque la guarda solo miraba "¿ya hay
     un número?", nunca de qué país era ese número — reportado por un compañero en una
     sesión paralela, 2026-12-09. Un valor de un país distinto al actual se trata como no
     vigente SIEMPRE, incluso si quedó marcado `editadoManualmente`: una corrección manual
     hecha para un país ya no sirve para otro. Un `riesgoPais` SIN `paisId` (cualquier
     estudio guardado antes de este cambio) se trata como vigente igual — no se puede saber
     para qué país se trajo, y asumir que ya no sirve invalidaría en masa estudios ya
     completos que nunca tuvieron este problema. */
  const riesgoPaisVigente = !!tasas.riesgoPais
    && (tasas.riesgoPais.paisId == null || tasas.riesgoPais.paisId === idPaisRiesgo);
  const firmaRiesgoPais = !riesgoPaisVigente
    ? '_'
    : (tasas.riesgoPais?.editadoManualmente ? 'M' : (typeof tasas.riesgoPais?.valor === 'number' ? 'V' : '_'));

  useEffect(() => {
    if (!idPaisRiesgo) {
      setMensajeRiesgoPais('⚠ Falta el país del vinculado (cárguelo en Operaciones) — escriba el valor a mano mientras tanto.');
      return undefined;
    }
    if (riesgoPaisVigente && tasas.riesgoPais?.editadoManualmente) return undefined;
    if (riesgoPaisVigente && typeof tasas.riesgoPais?.valor === 'number') return undefined;

    let cancelado = false;
    setCargandoRiesgoPais(true);
    leerRiesgoPaisDamodaran(idPaisRiesgo)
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
              paisId: idPaisRiesgo,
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
  }, [idPaisRiesgo, firmaRiesgoPais]);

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
    habilitada: true, claveSerie: 'moodys', lector: leerSerieMoodysFred, fechas, tasas, tasasRef, guardarTasas,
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
      riesgoPais: {
        valor, editadoManualmente: valor !== null, confiable: false, fuenteUrl: null, paisId: idPaisRiesgo,
      },
    });
  };

  /* Botón "Traer de la base de datos" para el Riesgo País — mismo criterio que
     `recargarFecha` de `useAutocompletarSerieDiaria`: sobreescribe sin mirar
     `editadoManualmente`, porque el analista lo pidió a propósito. */
  const recargarRiesgoPais = async () => {
    if (!idPaisRiesgo) return;
    setCargandoRiesgoPais(true);
    try {
      const datos = await leerRiesgoPaisDamodaran(idPaisRiesgo);
      if (!montadoRef.current) return;
      if (datos && typeof datos.crp === 'number') {
        guardarTasas({
          ...tasasRef.current,
          riesgoPais: {
            valor: datos.crp * 100,
            confiable: true,
            fuenteUrl: datos.fuenteUrl || URL_FUENTE_DAMODARAN,
            editadoManualmente: false,
            paisId: idPaisRiesgo,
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

  /* Lo que de verdad le queda por pedir a la IA para este trío: desde que el trío es
     siempre PRIME+SOFR+TMC (2026-12-09), un arreglo vacío — las cuatro series ya tienen
     fuente propia (ver prestamoTasasPrompts.js), caso en el que el botón se deshabilita
     más abajo. `seriesDePrompt` sigue soportando un trío con CIRR/LIBOR si alguna vez
     vuelve a pasarse uno (prestamoTasasPrompts.js, código genérico sin cambios). */
  const seriesPorBuscar = seriesDePrompt(trio);
  /* El resto de `series` (ver `seriesParaDireccion` más arriba) ya tiene fuente propia:
     PRIME, SOFR, TMC y Moody's, las cuatro del trío único actual. */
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
          <p className="text-xs text-zinc-500">{textoDireccionPrestamo(direccion)}</p>
        )}
        {!direccion && study.prestamos?.length > 0 && (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-800">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-500 shrink-0 mt-0.5" />
            <p className="text-xs text-amber-700 dark:text-amber-400">
              <span className="font-semibold">Tipo de préstamo: No reconocido.</span> Ni Otorga ni
              Recibe (Operaciones) coinciden con la Razón Social del contribuyente (Datos del
              Contribuyente) — valide ambos datos, incluida la forma de escribir la razón social
              (p. ej. &quot;S.A.S.&quot; vs &quot;SAS&quot;).
            </p>
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-2">
        <div className="flex flex-col">
          <label className="text-xs font-semibold text-zinc-500 mb-1.5 flex items-center gap-1">
            {`Riesgo País ${direccion === 'activo' ? (study.pais_vinc || '(falta el país del vinculado)') : 'Colombia'} (%) — un solo valor para todo el estudio`}
            {tasas.riesgoPais?.valor != null && (
              tasas.riesgoPais?.confiable
                ? <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                : <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
            )}
          </label>
          <div className="flex items-center gap-2 w-48">
            <input
              type="number" step="0.001"
              value={tasas.riesgoPais?.valor ?? ''}
              onChange={(e) => handleCambiarRiesgoPais(e.target.value)}
              placeholder="Ej: 2.845"
              className={`${mostrarErrores && faltantesTasas.riesgoPais ? CLASE_INPUT_FALTANTE : CLASE_INPUT_NORMAL} flex-1`}
            />
            <button
              type="button"
              onClick={recargarRiesgoPais}
              disabled={cargandoRiesgoPais || !idPaisRiesgo}
              title="Traer de la base de datos"
              className="shrink-0 p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-[#0FA3A1] hover:border-[#0FA3A1] disabled:opacity-50 disabled:cursor-wait transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0FA3A1]/50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${cargandoRiesgoPais ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <p className="text-[10px] text-zinc-500 mt-1.5">
            {idPaisRiesgo
              ? 'Country Risk Premium (Damodaran, NYU Stern) — se trae automáticamente de la base de datos, actualizada dos veces al año.'
              : 'Falta el país del vinculado (cárguelo en Operaciones) para traerlo automáticamente — escríbalo a mano mientras tanto.'}
          </p>
          {cargandoRiesgoPais && (
            <p className="text-[10px] text-zinc-400 mt-1 flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" /> Leyendo de la base de datos...
            </p>
          )}
          {!cargandoRiesgoPais && mensajeRiesgoPais && (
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
                      {disponible && campo.fechaDato && (
                        <p className="text-[9px] text-amber-600 dark:text-amber-500 mt-1">
                          {`Último valor publicado: ${campo.fechaDato} (nada más reciente en la fuente)`}
                        </p>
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
