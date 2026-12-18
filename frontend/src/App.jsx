import React, { useState, useEffect, useRef, useCallback } from 'react';
import Layout from './components/Layout';
import Dashboard from './components/Dashboard';
import DatosContribuyente from './components/DatosContribuyente';
import IngestaOperaciones from './components/IngestaOperaciones';
import IngestaCifras from './components/IngestaCifras';
import MotorComparables from './components/MotorComparables';
import AuditoriaNorma from './components/AuditoriaNorma';
import TrazabilidadEstudio from './components/TrazabilidadEstudio';
import ReporteGenerador from './components/ReporteGenerador';
import Acceso from './components/Acceso';
import Clientes from './components/Clientes';
import CatalogoHistorico from './components/CatalogoHistorico';
import BuscarEmpresaAnio from './components/BuscarEmpresaAnio';
import ChatFlotante from './components/chat/ChatFlotante';
import { guardarJSON } from './services/persistenciaLocal';
import { observarSesion, cerrarSesion } from './services/sesion';
import {
  usuarioDeSesion, guardarEstudio, leerEstudio,
  guardarCliente, migrarDesdeLocalStorage, migrarDesdeRaiz,
  leerEstudioCompartido, guardarEstudioCompartido,
  leerFilaIndice, crearEstudioConIndice,
  listarEstudiosGlobal, leerFilaDeUid,
} from './services/firestoreRepo';
import { separarEstudio, SELLO_ESTUDIO, sonDelEstudio, ROL_EDITOR } from './services/firestoreModelo';
import {
  NUMERO_ETAPA, validarEtapa, listarFaltantes,
  estadoDesdeEtapa, etapaMaximaEfectiva,
} from './services/flujoEstudio';
import {
  guardarAnexoEeff, leerAnexoEeff, guardarAnexoBImagenes, guardarAnexosDelEstudio,
} from './services/plantillaStore';
/* Lee las imágenes del ANEXO B y, de paso, recorta las que se guardaron como hoja
   completa antes de que existiera el recorte. Ver `recorteEeff.js`. */
import { recortarImagenesGuardadas } from './services/recorteEeff';
import {
  leerSesionUi, guardarSesionUi, limpiarSesionUi, acumularVistaMontada, tabCanonica,
  accionSobreElRecuerdo,
} from './services/sesionUi';
/* Rescata las cifras del EEFF que se guardaron con el separador de miles como punto
   decimal, antes de que `valorDeRubro` lo corrigiera en la lectura. Ver `eeffParser.js`. */
import { repararCifrasDelEstudio } from './services/eeffParser';
import {
  cargarEstudio as cargarEstudioGastoIA, suscribir as suscribirGastoIA,
  obtenerEstado as obtenerEstadoGastoIA,
} from './services/gastoIA';

/* Retardo del autoguardado. El estudio cambia con cada tecla y cada escritura en
   Firestore se factura y cuenta contra el límite de escrituras por documento, así que
   se espera a que la mano se detenga. Con localStorage esto no importaba. */
const RETARDO_GUARDADO = 1500;
/* Cuánto puede tardar un guardado antes de darlo por caído. Treinta segundos: ninguna de sus
   tres etapas tarda tanto de forma legítima, y esperar más deja al analista trabajando sobre un
   estudio que ya no se guarda. */
const TOPE_GUARDADO = 30000;

/* Qué se está guardando ahora mismo. «guardando…» a secas vale igual para «tarda un segundo»
   que para «lleva diez minutos colgado», y el analista no puede distinguirlas; nombrar la etapa
   convierte la barra en el primer sitio donde mirar cuando algo no se guarda. */
function textoGuardando(etapa) {
  if (etapa === 'anexos') return 'guardando… (anexos, en este navegador)';
  if (etapa === 'nube') return 'guardando… (en la nube)';
  if (etapa === 'cliente') return 'guardando… (ficha del cliente)';
  return 'guardando…';
}

/* Clave del veredicto de la curación con IA. Se queda en el navegador por decisión
   del usuario, y además es lo más pesado del estudio: un dictamen por candidata sobre
   más de mil empresas no cabe cómodo en un documento de Firestore. */
const claveIaMatch = (id) => `pt:iaMatch:${id}`;

/* Pestañas que no necesitan un estudio abierto: el tablero y las dos vistas de la
   base compartida. */
const VISTAS_SIN_ESTUDIO = ['dashboard', 'clientes', 'catalogo'];

export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [activeStudyId, setActiveStudyId] = useState(null);
  const [study, setStudy] = useState({});
  /* Pantallas del estudio que se mantienen montadas: { estudioId, tabs }. Cambiar de
     pestaña las desmontaba, y con ellas se iba su estado —el registro de la importación,
     el avance de una lectura de documentos, una curación a medias—. Ver
     `acumularVistaMontada`. */
  const [vistasMontadas, setVistasMontadas] = useState({ estudioId: null, tabs: [] });
  /* Restauración de la sesión anterior en curso, para no enseñar el tablero un instante
     antes de abrir el estudio que el usuario ya tenía abierto. */
  const [restaurandoSesion, setRestaurandoSesion] = useState(false);
  /* Si ya se intentó recuperar dónde estaba el usuario. Mientras sea `false`, nadie escribe
     ni borra ese recuerdo: en el primer render no hay estudio abierto todavía y el guardado
     lo interpretaba como «cerró el estudio», borrándolo antes de poder leerlo. */
  const [restauracionIntentada, setRestauracionIntentada] = useState(false);

  /* Panel de "buscar empresa + año antes de crear" (BuscarEmpresaAnio.jsx, Fase 2). */
  const [busquedaAbierta, setBusquedaAbierta] = useState(false);

  const [usuario, setUsuario] = useState(null);
  const [cargandoSesion, setCargandoSesion] = useState(true);
  const [avisoSesion, setAvisoSesion] = useState('');

  const [indice, setIndice] = useState([]);
  /* Cuando el estudio abierto es de otra persona: { duenoUid, duenoNombre }. Mientras
     esté puesto, el autoguardado no escribe —las reglas lo rechazarían— y la barra lo
     advierte. */
  const [estudioAjeno, setEstudioAjeno] = useState(null);
  const [migracion, setMigracion] = useState(null);
  /* 'guardado' | 'guardando' | 'error': con la base remota una escritura puede
     fallar, y el problema que traíamos era justamente perder cambios sin avisar. */
  const [estadoGuardado, setEstadoGuardado] = useState('guardado');
  /* ── EN QUÉ ETAPA VA EL GUARDADO ──
     Un guardado que se queda a medias solo decía «guardando…», y esa palabra vale igual para
     «tardando un segundo» que para «colgado desde hace diez minutos y perdiendo todo lo que
     escriba». El 2026-09-05 costó dos rondas de diagnóstico a ciegas: sin saber en qué etapa se
     detenía, no había forma de distinguir un fallo de la base local del navegador de uno de la
     escritura en la nube. La etapa se nombra y se ve. */
  const [etapaGuardado, setEtapaGuardado] = useState('');
  /* La misma etapa en una ref: el `catch` y el vigilante corren dentro de una función que
     capturó el render anterior, así que leer el estado ahí daría el valor de entonces. */
  const etapaRef = useRef('');
  const vigilante = useRef(null);
  /* Identificador recién copiado, para confirmarlo en el botón un instante. */
  const [idCopiado, setIdCopiado] = useState(null);
  /* Qué etapas ya intentaron confirmarse y fallaron: decide SI se pintan bordes rojos en la
     pantalla activa, nunca CUÁLES campos — eso siempre sale de `validarEtapa(numero, study)`
     en vivo, para que corregir un campo quite su borde rojo sin otro clic. */
  const [mostrarErroresEtapa, setMostrarErroresEtapa] = useState({});

  const temporizador = useRef(null);
  const cargando = useRef(false);

  /* ── sesión ── */
  useEffect(() => {
    return observarSesion((user, error) => {
      setUsuario(usuarioDeSesion(user));
      setAvisoSesion(error ? error.message : '');
      setCargandoSesion(false);
    });
  }, []);

  const refrescarIndice = useCallback(async () => {
    if (!usuario) return;
    try {
      setIndice(await listarEstudiosGlobal());
    } catch (err) {
      console.error('[estudios] no se pudo leer el índice', err);
      setAvisoSesion('No se pudo leer la lista de estudios: ' +
        (err && err.message ? err.message : 'error desconocido'));
    }
  }, [usuario]);

  /* ── al entrar: recuperar lo propio y leer el índice ──
     Dos migraciones, ambas idempotentes: la del navegador sube lo que quedó en
     localStorage, y la de la raíz recoge lo que este consultor creó cuando las
     colecciones eran comunes al equipo. Ninguna toca lo de otra persona. */
  useEffect(() => {
    if (!usuario) return;
    let vigente = true;
    (async () => {
      try {
        const resultado = await migrarDesdeLocalStorage(usuario, {
          guardarLocales: async (id, local) => {
            if (local.eeffImages && local.eeffImages.length) await guardarAnexoEeff(id, local.eeffImages);
            if (local.eeffImagenesComparables && Object.keys(local.eeffImagenesComparables).length) {
              await guardarAnexoBImagenes(id, local.eeffImagenesComparables);
            }
          },
        });
        if (vigente && !resultado.yaHecha && resultado.total) setMigracion(resultado);
      } catch (err) {
        console.error('[migración] falló', err);
      }
      try {
        const privada = await migrarDesdeRaiz(usuario);
        if (vigente && privada.movidos) {
          setMigracion(prev => ({ ...(prev || {}), movidosARaizPrivada: privada.movidos }));
        }
      } catch (err) {
        console.error('[migración privada] falló', err);
      }
      if (vigente) await refrescarIndice();
    })();
    return () => { vigente = false; };
  }, [usuario, refrescarIndice]);

  /* ── autoguardado con retardo ── */
  useEffect(() => {
    if (!usuario || !activeStudyId || !study || Object.keys(study).length === 0) return;
    /* No guardar lo que se acaba de leer: abrir un estudio no es modificarlo. */
    if (cargando.current) { cargando.current = false; return; }
    /* Un estudio ajeno compartido para consultar no se guarda: intentarlo daría un error
       de permisos por cada tecla. La barra ya avisa de que es de solo lectura. Si el
       dueño concedió edición sí se guarda, pero en SU espacio y por el camino que
       comprueba que nadie más se adelantó. */
    if (estudioAjeno && estudioAjeno.rol !== ROL_EDITOR) return;

    /* Los datos en memoria tienen que ser los del estudio activo. Sin esta comprobación
       un estudio acabó con los datos de otro —dos documentos, misma razón social, mismo
       NIT y mismo monto—: cada pantalla guarda su propio estado y lo escribe en «el
       estudio activo» sin comprobar de dónde salió, y `setDoc` sin `merge` reemplaza el
       documento entero.

       Ante la duda no se guarda. Perder el último cambio se nota y se repite; escribir
       los datos de un contribuyente en el estudio de otro no se nota hasta que ya se
       radicó. El aviso es visible a propósito: un guardado que se salta en silencio es
       lo mismo que un fallo silencioso. */
    if (!sonDelEstudio(study, activeStudyId)) {
      console.error(
        '[estudios] guardado bloqueado: los datos en memoria son del estudio ' +
        study[SELLO_ESTUDIO] + ' y el activo es ' + activeStudyId
      );
      setEstadoGuardado('error');
      setAvisoSesion(
        'No se guardó: los datos en pantalla no corresponden al estudio abierto. ' +
        'Recargue la página (F5) y vuelva a abrirlo antes de seguir editando.'
      );
      return;
    }

    /* Mueve el estado visible y la ref a la vez: tenerlos separados es como se desincronizan. */
    const marcarEtapa = (e) => { etapaRef.current = e; setEtapaGuardado(e); };

    setEstadoGuardado('guardando');
    if (temporizador.current) clearTimeout(temporizador.current);
    temporizador.current = setTimeout(async () => {
      /* ── EL VIGILANTE ──
         Un guardado colgado no lanza, así que ni el `catch` ni la barra se enteran: se queda en
         «guardando…» indefinidamente mientras el analista sigue trabajando sobre algo que ya no
         se está guardando. Es la peor forma de fallar que tiene esta aplicación, y ocurrió el
         2026-09-05: horas de trabajo perdidas sin un solo aviso.

         Ninguna de las tres etapas tarda de forma legítima medio minuto. Pasado ese tiempo se
         declara caído y se NOMBRA la etapa, que es lo que permite saber dónde mirar. No se
         cancela nada —no se puede abortar una escritura de Firestore a medias, y si acaba
         llegando, mejor—: lo que se corrige es el silencio.

         `miVigilante` es la variable local de ESTE intento; `vigilante.current` solo la
         refleja para quien quiera mirarla desde fuera. Si un cambio nuevo en `study` llega
         mientras este intento sigue colgado —el caso típico es el cribado de Capital IQ
         traduciendo varios criterios seguidos con IA, cada uno reescribiendo `study`—, el
         efecto se vuelve a montar y antes se cancelaba aquí el vigilante del intento
         anterior, que es justo el que estaba vigilando el cuelgue real: la barra se
         quedaba en «guardando…» sin aviso aunque llevara minutos colgada. Reportado en
         vivo 2026-12-16 con un estudio compartido con permiso de edición. Por eso ahora el
         cleanup del efecto (más abajo) ya no toca `vigilante.current`, y el `finally` de
         cada intento solo apaga el SUYO, comparando antes de tocar la ref compartida, para
         que un intento viejo tampoco apague por error el vigilante de uno más nuevo. */
      const miVigilante = setTimeout(() => {
        if (etapaRef.current === '') return;
        const donde = {
          anexos: 'guardando las páginas de los anexos en este navegador',
          nube: 'escribiendo el estudio en la nube',
          cliente: 'actualizando la ficha del cliente',
        }[etapaRef.current] || etapaRef.current;
        console.error('[estudios] el guardado lleva demasiado tiempo en la etapa: ' + etapaRef.current);
        setEstadoGuardado('error');
        /* ── POR QUÉ LA ETAPA «nube» LLEVA SU PROPIA EXPLICACIÓN ──
           Diagnosticado el 2026-09-05, y costó el día: el navegador estaba BLOQUEANDO las
           peticiones a Firestore —`net::ERR_BLOCKED_BY_CLIENT` en el canal de escritura, obra de
           una extensión de bloqueo—. El SDK de Firestore no falla ante eso: reintenta
           indefinidamente, así que la promesa de `setDoc` no se resuelve NUNCA. Desde dentro se
           ve igual que una red lenta, y JavaScript no puede leer ese motivo: el bloqueo ocurre
           por debajo, en el propio navegador.

           Los síntomas no apuntaban a nada de esto: las comparables borradas reaparecían al
           recargar y las nuevas desaparecían, porque al leer de la nube volvía la versión
           anterior. Se persiguió durante horas dentro del código, que estaba bien.

           Por eso el aviso nombra la causa probable en vez de decir solo «no respondió»: es la
           única pista que el usuario puede accionar, y sin ella el siguiente que lo sufra
           repetirá el mismo día de diagnóstico. */
        const pista = etapaRef.current === 'nube'
          ? ' Lo más probable es que una EXTENSIÓN DEL NAVEGADOR esté bloqueando la conexión con '
            + 'la base de datos (un bloqueador de anuncios o de rastreo, o el antivirus). '
            + 'Compruébelo abriendo la aplicación en una ventana de incógnito, o permita este '
            + 'sitio en esa extensión. En la consola del navegador se ve como '
            + '«ERR_BLOCKED_BY_CLIENT» en peticiones a firestore.googleapis.com.'
          : '';
        setAvisoSesion(
          `El guardado se quedó ${donde} y no respondió en 30 segundos. Lo que cambie a partir `
          + 'de ahora NO se está guardando: copie aparte lo último antes de seguir.' + pista
        );
      }, TOPE_GUARDADO);
      vigilante.current = miVigilante;

      try {
        const { local } = separarEstudio(study);
        if (local.iaMatch) guardarJSON(claveIaMatch(activeStudyId), local.iaMatch);
        /* ── LOS ANEXOS NO PUEDEN TUMBAR EL GUARDADO DEL ESTUDIO ──
           Las páginas de los estados financieros van a IndexedDB: son data URLs y no caben ni
           en el documento de Firestore ni en localStorage (ANEXO A el del contribuyente,
           ANEXO B uno por comparable; ver CAMPOS_SOLO_LOCALES).

           Antes se escribían aquí con un `await` suelto, en el mismo bloque y ANTES de la nube.
           Así, un fallo local se llevaba por delante `guardarEstudio` y se perdía el trabajo
           entero, no solo el adjunto. El 2026-09-05 pasó en su peor forma —la escritura no
           fallaba, se COLGABA (ver `onabort` en plantillaStore), de modo que el estudio dejó de
           guardarse sin un solo error y la barra se quedó en «guardando…»—.

           `guardarAnexosDelEstudio` no lanza nunca: intenta los dos, devuelve un aviso por cada
           uno que no pudo, y el estudio sigue camino a Firestore. La jerarquía es esa: el
           adjunto se vuelve a generar cargando otra vez el PDF; el estudio, no. */
        marcarEtapa('anexos');
        const { avisos: avisosAnexos } = await guardarAnexosDelEstudio(activeStudyId, local);
        marcarEtapa('nube');
        const resultado = estudioAjeno
          ? await guardarEstudioCompartido(estudioAjeno.duenoUid, activeStudyId, study, usuario)
          : await guardarEstudio(activeStudyId, study, usuario);

        /* Otra persona escribió el estudio entre lo que se abrió aquí y este guardado.
           No se pisa: se avisa y se deja el trabajo en pantalla, que es lo único que
           permite decidir qué conservar. Guardar encima borraría lo suyo sin rastro. */
        if (resultado && resultado.conflicto) {
          marcarEtapa('');
          setEstadoGuardado('error');
          setAvisoSesion(
            `No se guardó: ${resultado.quien} modificó este estudio mientras usted trabajaba. ` +
            'Copie aparte lo que acaba de cambiar y recargue la página (F5) antes de seguir, ' +
            'o se perdería el trabajo de uno de los dos.'
          );
          return;
        }
        if (resultado && resultado.error) {
          marcarEtapa('');
          setEstadoGuardado('error');
          setAvisoSesion(resultado.error);
          return;
        }

        marcarEtapa('cliente');
        await guardarCliente(study, usuario);
        marcarEtapa('');
        /* El estudio SÍ se guardó; lo que falló son los adjuntos de este navegador. Se dice,
           porque el informe saldría sin esas páginas y eso hay que notarlo antes de generarlo,
           pero no se marca el guardado como fallido: decir «no se pudo guardar» cuando el
           trabajo está a salvo empuja a repetirlo o a no cerrar, que es el daño contrario. */
        setEstadoGuardado('guardado');
        setAvisoSesion(avisosAnexos.length
          ? avisosAnexos.join(' · ') + ' El estudio sí quedó guardado en la nube; lo que falta '
            + 'son las páginas que se adjuntan al informe. Vuelva a cargar esos PDF, o libere '
            + 'espacio del sitio en el navegador.'
          : '');
        /* `indice` ahora es el de todo el equipo (2026-12-15, bandeja global): un
           estudio ajeno con permiso de edición SÍ está ahí, así que su fila también
           se actualiza tras guardar — antes se saltaba a propósito porque nunca
           había estado en el índice. */
        const fila = estudioAjeno
          ? await leerFilaDeUid(estudioAjeno.duenoUid, activeStudyId)
          : await leerFilaIndice(activeStudyId, usuario);
        if (fila) {
          /* `updated` puede llegar en 0 si el centinela del servidor no se resolvió
             todavía (ver comentario de `leerFilaIndice`/`listarEstudiosGlobal`); se usa
             la hora local en ese caso para no romper el orden "más reciente primero". */
          setIndice(prev => prev.map(e => e.id === activeStudyId
            ? { ...fila, updated: fila.updated || Date.now() }
            : e));
        }
      } catch (err) {
        console.error('[estudios] no se pudo guardar (etapa: ' + (etapaRef.current || '?') + ')', err);
        marcarEtapa('');
        setEstadoGuardado('error');
        /* El motivo va a la vista: un fallo de guardado que solo aparece en la consola
           es lo mismo que un fallo silencioso, y ese era el problema de partida. */
        setAvisoSesion((err && err.message) || 'No se pudo guardar el estudio en la nube.');
      } finally {
        /* El vigilante de ESTE intento se retira pase lo que pase: si no, un guardado que
           acabó en error dispararía además su aviso treinta segundos después, pisando el
           motivo real. Se apaga por su variable local (`miVigilante`), nunca por
           `vigilante.current` a secas: si mientras este intento corría ya empezó uno
           nuevo (`study` volvió a cambiar y el efecto se repitió), esa ref ya apunta al
           vigilante del intento nuevo, y tocarla a ciegas apagaría la vigilancia de un
           guardado que todavía sigue en curso. */
        clearTimeout(miVigilante);
        if (vigilante.current === miVigilante) vigilante.current = null;
      }
    }, RETARDO_GUARDADO);

    return () => {
      /* Solo se cancela el debounce que todavía no arrancó. El vigilante de un intento ya
         en curso NO se toca aquí: ver la nota en su propia declaración, más arriba, sobre
         por qué cancelarlo en cada cambio de `study` dejaba un guardado colgado sin aviso. */
      if (temporizador.current) clearTimeout(temporizador.current);
    };
  }, [study, activeStudyId, usuario, estudioAjeno]);

  /* `estadoGuardado` pasa a 'guardando' en el mismo instante en que cambia `study` (línea
     241), antes de que arranque siquiera el debounce de `RETARDO_GUARDADO` (1500 ms) — así
     que cubre toda la ventana real en la que un cambio reciente todavía no llegó a
     localStorage ni a Firestore. Un cierre de pestaña o una recarga (F5, Ctrl+Shift+R) en
     esa ventana no da tiempo a que el guardado termine, y como hoy no hay ningún aviso, se
     pierde en silencio lo último que se escribió — reportado en vivo tras usar Ctrl+Shift+R
     justo después de editar la vista nueva de tasas de préstamo, pero el riesgo es el mismo
     para cualquier campo del wizard, no uno nuevo de esa vista.

     El diálogo nativo de `beforeunload` (no `window.confirm`/`alert`, que el usuario ya pidió
     no usar: esto es la confirmación de navegación propia del navegador) es la única
     protección real contra ese caso, porque corre sin esperar a React. */
  useEffect(() => {
    if (estadoGuardado !== 'guardando') return undefined;
    const avisar = (e) => {
      e.preventDefault();
      e.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [estadoGuardado]);

  /* Mismo candado que `updateStudyDeEtapa` (activeStudyId contra el sello del estudio
     activo, ver más abajo), sin su lógica de reversión de etapas: el gasto de IA es un
     contador pasivo, no una edición del analista, y no debe revertir la confirmación de
     etapas posteriores. */
  const updateStudyGastoIA = (gastoIA) => {
    setStudy(prev => {
      if (activeStudyId && prev[SELLO_ESTUDIO] && activeStudyId !== prev[SELLO_ESTUDIO]) return prev;
      return { ...prev, gastoIA };
    });
  };

  /* Siembra (o vacía) el store de gasto de IA cada vez que cambia el estudio activo:
     abrir, cerrar o restaurar uno cambian `activeStudyId` y `study` en el mismo commit,
     así que leer `study.gastoIA` aquí ya ve los datos del estudio correcto. */
  useEffect(() => {
    cargarEstudioGastoIA(activeStudyId ? study.gastoIA : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStudyId]);

  /* Se resuscribe cada vez que cambia `activeStudyId`, y no una sola vez al montar: con
     dependencias vacías, `updateStudyGastoIA` quedaba con el `activeStudyId` de aquel
     primer render (siempre null) capturado para siempre en el cierre, y su candado
     `if (activeStudyId && ...)` nunca se activaba — el gasto de un estudio podía
     escribirse sobre el que estuviera abierto después. Reabrir la suscripción en cada
     cambio hace que el cierre siempre lea el `activeStudyId` del render vigente, igual
     que ya hace `updateStudyDeEtapa` al llamarse desde el propio render. */
  /* El oyente NO recibe el estado como argumento —`suscribir` solo avisa que cambió,
     como cualquier store externo de React (useSyncExternalStore ignora ese argumento y
     vuelve a leer)—, así que hay que pedirlo con `obtenerEstadoGastoIA()`. Pasarlo por
     el argumento del oyente dejaba `gastoIA` en `undefined` en cada registro, y
     Firestore rechazaba el guardado del estudio entero («Unsupported field value:
     undefined (found in field datos.gastoIA)»), verificado en producción el
     2026-10-03. */
  useEffect(() => suscribirGastoIA(() => updateStudyGastoIA(obtenerEstadoGastoIA())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeStudyId]);
  /* `tabInicial` existe para la restauración al arrancar: abrir un estudio a mano empieza
     por el primer paso, pero volver tras una recarga tiene que dejar al usuario en el paso
     donde estaba. */
  /* Completa lo que llega de la nube con lo que vive en este navegador: el veredicto de
     la curación (localStorage) y las imágenes de los anexos A y B (IndexedDB). Nada de
     eso cabe en el documento de Firestore —ver CAMPOS_SOLO_LOCALES—, así que el estudio
     llega sin ello y hay que volver a pegarlo aquí.

     Es la misma función para un estudio propio y para uno compartido, y esa es la
     corrección: cuando abrir un compartido era un camino aparte que no leía nada de
     esto, la pantalla de estados financieros abría vacía aunque el editor ya hubiera
     cargado el PDF, y al cargar un formato nuevo `updates.eeffImages` reemplazaba la
     lista entera —dejando solo lo nuevo y perdiendo lo que ni siquiera se había leído. */
  const conRecursosLocales = async (id, datos) => {
    const crudo = localStorage.getItem(claveIaMatch(id));
    const iaMatch = crudo ? JSON.parse(crudo) : null;
    /* Las páginas del ANEXO A: sin esto el informe saldría sin los estados financieros
       adjuntos, que es lo que inserta docxRelleno.js. */
    let eeffImages = [];
    try {
      eeffImages = await leerAnexoEeff(id);
    } catch (err) {
      console.error('[anexo EEFF] no se pudieron leer las páginas guardadas', err);
    }
    /* Mismo motivo, pero las imágenes del EEFF de cada comparable para el ANEXO B.
       La lectura recorta y vuelve a guardar las que quedaron como hoja completa: no
       se deja al autoguardado porque abrir un estudio no lo dispara
       (`cargando.current`), y el informe se generaría con la página en blanco. */
    const eeffImagenesComparables = await recortarImagenesGuardadas(id);
    return {
      /* Antes que nada, las cifras: un estudio guardado antes del arreglo trae el detalle
         de activos y los rubros del balance con el punto de miles leído como decimal, y
         publicaría la Tabla 10 con «4» donde el documento imprime 4.064.393. */
      ...repararCifrasDelEstudio(datos || {}),
      ...(iaMatch ? { iaMatch } : {}),
      ...(eeffImages && eeffImages.length ? { eeffImages } : {}),
      ...(eeffImagenesComparables && Object.keys(eeffImagenesComparables).length ? { eeffImagenesComparables } : {}),
      /* Sello del estudio del que salieron estos datos: el autoguardado no escribe si
         no coincide con el estudio activo. Ver SELLO_ESTUDIO. */
      [SELLO_ESTUDIO]: id,
    };
  };

  /* Pone en pantalla un estudio ya resuelto: el identificador, sus datos y el paso por el
     que se entra, todo en el mismo render.

     Que sea uno solo es el punto. Antes cada camino hacía `setActiveStudyId(id)` y después
     `setStudy(await conRecursosLocales(...))`, y ese `await` en medio partía el cambio en
     dos renders: en el primero el estudio activo ya era el nuevo mientras los datos en
     memoria —y la pestaña— seguían siendo los del anterior. En esa ventana la aplicación
     montaba las pantallas del estudio nuevo alimentándolas con el estudio viejo, y el motor
     de comparables toma su estado inicial UNA sola vez, al montarse: se quedaba con las
     comparables, el cribado de Capital IQ, el informe del año anterior y las imágenes de
     los EEFF del estudio anterior. Cuando llegaban los datos buenos ya no se remontaba —el
     identificador no había vuelto a cambiar—, así que su efecto volcaba todo eso en el
     estudio recién abierto, ya con el sello correcto, y el autoguardado lo subía a la nube
     sin poder distinguirlo de un trabajo legítimo. El resultado: un estudio nuevo que abría
     el paso 4 con las comparables y los EEFF de otro contribuyente.

     Los datos llegan ya completos —leídos de la nube y con los recursos de este navegador
     pegados por `conRecursosLocales`—: aquí no se espera nada. */
  const abrirEstudio = ({ id, datos, tab = 'contribuyente', ajeno = null }) => {
    /* Abrir un estudio no es modificarlo: el autoguardado se salta el primer disparo. */
    cargando.current = true;
    setEstudioAjeno(ajeno);
    setActiveStudyId(id);
    setMostrarErroresEtapa({});
    /* Estudios guardados antes de que existiera el candado por etapas no traen
       `etapaMaxima`: sin este respaldo amanecerían con el sidebar bloqueado en la etapa 1
       aunque ya estén completos o finalizados. Los estudios nuevos ya traen `etapaMaxima: 0`
       explícito desde `estudioEnBlanco()`, así que esto no los toca. */
    setStudy(Number.isInteger(datos?.etapaMaxima)
      ? datos
      : { ...datos, etapaMaxima: 6, finalizado: datos?.estado === 'finalizado' });
    setActiveTab(tabCanonica(tab));
  };

  /* Inverso de `abrirEstudio`: lo que dispara el botón "Salir" de la barra de
     estado. No cierra sesión, vuelve al Dashboard sin sidebar. El efecto que
     vigila `activeStudyId` se encarga de borrar el recuerdo de sesión UI y de
     desmontar las pantallas del estudio. */
  const cerrarEstudio = () => {
    setEstudioAjeno(null);
    setActiveStudyId(null);
    setStudy({});
    setActiveTab('dashboard');
  };

  const selectStudy = async (id, { tabInicial = 'contribuyente' } = {}) => {
    try {
      const datos = await leerEstudio(id, usuario);
      /* TODO lo asíncrono, antes de tocar el estado. El `await` que había en medio abría
         una ventana de un render en la que el estudio activo ya era el nuevo y los datos
         en memoria seguían siendo los del anterior; ver `abrirEstudio`. */
      const conLocales = await conRecursosLocales(id, datos);
      abrirEstudio({ id, datos: conLocales, tab: tabInicial });
      return true;
    } catch (err) {
      console.error('[estudios] no se pudo abrir', err);
      setAvisoSesion('No se pudo abrir el estudio: ' + (err && err.message ? err.message : 'error desconocido'));
      return false;
    }
  };

  /* ── volver donde estaba ──
     Recargar la página devolvía al tablero con el estudio cerrado, y había que buscarlo y
     abrirlo otra vez. Y no hace falta recargar a mano: basta que el navegador descarte la
     pestaña o que se despliegue una versión nueva. Corre una sola vez, cuando la sesión ya
     está resuelta: sin usuario las reglas rechazan la lectura.

     Si el estudio guardado ya no se puede abrir —borrado, o de otra cuenta— se olvida, para
     no reintentarlo en cada arranque. */
  const sesionRestaurada = useRef(false);
  useEffect(() => {
    if (cargandoSesion || !usuario || sesionRestaurada.current) return;
    sesionRestaurada.current = true;
    const anterior = leerSesionUi();
    /* Se marca como intentada en todos los caminos, incluido «no había nada guardado»:
       hasta que esto ocurre, el efecto de abajo no puede tocar el recuerdo. */
    if (!anterior) { setRestauracionIntentada(true); return; }
    setRestaurandoSesion(true);
    (async () => {
      /* Un estudio de otra persona se reabre por la ruta de su dueño. Es lo que hace
         que recargar no eche del estudio a quien tiene permiso de edición. */
      const abierto = anterior.duenoUid
        ? await abrirCompartido(
          { duenoUid: anterior.duenoUid, id: anterior.estudioId },
          { tabInicial: anterior.tab }
        )
        : await selectStudy(anterior.estudioId, { tabInicial: anterior.tab });
      if (!abierto) limpiarSesionUi();
      setRestaurandoSesion(false);
      setRestauracionIntentada(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cargandoSesion, usuario]);

  /* Anota dónde está el usuario, para el arranque siguiente. Solo con estudio abierto:
     sin él no hay nada que restaurar y el tablero ya es el punto de partida.

     `restauracionIntentada` es lo que hace que esto funcione, y su ausencia era el fallo:
     en el primer render `activeStudyId` vale null —todavía no se ha resuelto la sesión de
     Google, así que el efecto de arriba aún no ha podido abrir nada— y este efecto borraba
     el recuerdo antes de que hubiera ocasión de usarlo. El resultado era exactamente lo que
     este arreglo venía a evitar: recargar devolvía al tablero con el estudio cerrado. Hasta
     que la restauración se haya intentado, aquí no se escribe ni se borra nada.

     Los estudios que otro compartió se recuerdan junto al uid de su dueño, que es lo que
     `leerEstudioCompartido` necesita para reabrirlos. Antes quedaban fuera —restaurarlos
     con `leerEstudio` fallaba contra las reglas—, y eso echaba del estudio a quien tenía
     permiso de edición cada vez que recargaba. */
  useEffect(() => {
    const accion = accionSobreElRecuerdo({ restauracionIntentada, estudioId: activeStudyId });
    if (accion === 'guardar') {
      guardarSesionUi({
        estudioId: activeStudyId,
        tab: activeTab,
        duenoUid: estudioAjeno ? estudioAjeno.duenoUid : '',
      });
    } else if (accion === 'limpiar') limpiarSesionUi();
  }, [activeStudyId, activeTab, estudioAjeno, restauracionIntentada]);

  /* Qué pantallas del estudio quedan montadas. Se acumulan a medida que se visitan y no
     se retiran al cambiar de pestaña, que es lo que conserva lo que esté en marcha. */
  useEffect(() => {
    setVistasMontadas(prev => acumularVistaMontada(prev, { estudioId: activeStudyId, tab: activeTab }));
  }, [activeStudyId, activeTab]);

  /* Abre un estudio que otra persona compartió, con el nivel que su dueño concedió y con
     los mismos recursos locales que uno propio: quien tiene permiso de edición trabaja
     ahí de verdad, y abrirlo a medias hacía que el trabajo se perdiera al recargar.

     Lo que sigue sin poder traerse son los anexos que cargó el DUEÑO: viven en la
     IndexedDB de su navegador y no viajan a ninguna parte. Los que cargue el editor sí
     quedan aquí y se recuperan al reabrir.

     El rol se toma de la lectura y no de la fila del tablero: esa puede llevar minutos
     en memoria y el acceso haber cambiado entretanto. */
  const abrirCompartido = async (compartido, { tabInicial = 'contribuyente' } = {}) => {
    try {
      const leido = await leerEstudioCompartido(compartido.duenoUid, compartido.id, usuario);
      if (!leido) {
        setAvisoSesion('Ese estudio ya no está disponible: puede que su dueño le haya retirado el acceso.');
        return false;
      }
      const conLocales = await conRecursosLocales(compartido.id, leido.datos);
      abrirEstudio({
        id: compartido.id,
        datos: conLocales,
        tab: tabInicial,
        ajeno: {
          duenoUid: compartido.duenoUid,
          duenoNombre: compartido.duenoNombre || leido.duenoNombre || 'otro consultor',
          rol: leido.rol,
        },
      });
      return true;
    } catch (err) {
      console.error('[compartidos] no se pudo abrir', err);
      setAvisoSesion('No se pudo abrir el estudio compartido: ' + (err && err.message ? err.message : 'error desconocido'));
      return false;
    }
  };

  /* Campos con los que nace un estudio. Se extrajo a función porque ahora hay dos
     puntos de creación: en blanco y a partir de un cliente del catálogo. */
  const estudioEnBlanco = () => ({
    /* Razón social vacía y no «Nueva Empresa S.A.S»: ese texto se veía como un dato ya
       diligenciado y llegaba al informe si nadie lo cambiaba. Vacío, el tablero muestra
       «Sin razón social» y las guardas del generador lo cuentan como campo sin dato. */
    /* Año gravable: por defecto, el año actual - 1, no el actual. Un estudio de
       precios de transferencia se prepara el año SIGUIENTE al que cubre (en 2026 se
       preparan los de 2025), así que partir del año en curso tal cual —como hacía
       antes— producía estudios marcados con un año que no era el que realmente
       declaran. Este valor es solo el de arranque: `crearEstudioDesdeBusqueda` lo
       sobrescribe con el año que la persona escogió en BuscarEmpresaAnio.jsx (ahí sí
       es editable, para poder crear el estudio de un año distinto o uno atrasado); el
       único punto de creación que se queda con este default sin preguntar es
       `nuevoEstudioDesdeCliente` (crear directo desde la fila de un cliente). Una vez
       creado, el año ya no se edita en DatosContribuyente.jsx: cambiarlo ahí no
       actualiza `estudiosIndice`, el candado de unicidad empresa+año. */
    ent: '', nit: '', anio: new Date().getFullYear() - 1,
    /* `tipo_estudio` y `estado` parten en los valores por defecto del ciclo de vida del
       estudio: Estándar/Borrador. `estado` lo cambia más adelante otra feature (acciones
       de confirmación), no un selector manual en este formulario. */
    tipo_estudio: 'estandar', estado: 'borrador',
    /* Candado por etapas: nace en 0, bloqueado hasta más allá de la etapa 1. Es la única vía
       por la que un estudio arranca explícitamente bloqueado — cualquier estudio que no pase
       por aquí (uno guardado antes de que existiera este campo) se asume desbloqueado, ver
       `etapaMaximaEfectiva` en flujoEstudio.js. */
    etapaMaxima: 0, finalizado: false,
    ciiu: '', objeto: '', representante: '', vinc: '', pais_vinc: '', vinc_id: '',
    vinc_tipo: '',
    /* Los quince rubros de la parte examinada, los mismos y en el mismo orden que
       `RUBROS_EXAMINADA` del libro. Los ocho del balance —efectivo, inversiones
       asociadas, impuestos corrientes, los dos subtotales, el total, intangibles y
       diferidos— no estaban declarados aquí ni tenían casilla en el formulario: existían
       solo si la lectura del documento acertaba, y si no, la única forma de corregirlos
       era editar el Excel a mano. */
    t_s: '', t_c: '', t_op: '',
    t_cash: '', t_inv_assoc: '', t_ar: '', t_inv: '', t_tax: '', t_act_curr: '',
    t_ppe: '', t_intang: '', t_dif: '', t_act_nocurr: '', t_act_tot: '', t_ap: '',
    /* El detalle completo de la sección ACTIVOS, tal como la ingesta la transcribe del
       EEFF (ver eeffParser.js): alimenta la Tabla 10 sin depender de una lista fija de
       campos con nombre que no cubre cualquier estructura de balance. */
    t_activos_detalle: [],
    /* `prime` arranca en 7,37: el promedio anual 2025 de la Bank Prime Loan Rate
       (Reserva Federal, H.15 · serie FRED RIFSPBLPNA). Es editable como cualquier otro
       campo, y hay que cambiarlo si el año gravable no es 2025. Antes arrancaba vacío,
       y un estudio con el ajuste activado y la tasa sin diligenciar producía un ajuste
       idénticamente cero sin avisar de nada. */
    pli: 'MO', useadj: false, prime: '7.37', comparables: [], cmode: 'all',
  });

  /* Crea garantizando unicidad empresa+año (`crearEstudioConIndice`, Fase 2): si ya
     existe un estudio de esa empresa+año —de cualquier consultor— no se escribe nada
     y se avisa, en vez de duplicar silenciosamente lo que `guardarEstudio` habría
     hecho. Devuelve `false` cuando no creó por ese motivo, para que quien llama (la
     bandeja de búsqueda) pueda ofrecer "Abrir" en su lugar. */
  const crearEstudio = async (datos) => {
    const newId = 'study_' + Date.now();
    try {
      const resultado = await crearEstudioConIndice(newId, datos, usuario);
      if (resultado.error === 'ya existe') return false;
      abrirEstudio({ id: newId, datos: { ...datos, [SELLO_ESTUDIO]: newId }, tab: 'contribuyente' });
      await refrescarIndice();
      return true;
    } catch (err) {
      console.error('[estudios] no se pudo crear', err);
      setAvisoSesion('No se pudo crear el estudio: ' + (err && err.message ? err.message : 'error desconocido'));
      return false;
    }
  };

  /* Estudio nuevo con los datos del contribuyente ya diligenciados. El año gravable
     lo pone `estudioEnBlanco()` (año actual - 1) y ya no se edita en el paso 1. */
  const nuevoEstudioDesdeCliente = (cliente) => crearEstudio({
    ...estudioEnBlanco(),
    ent: cliente.razonSocial || '',
    nit: cliente.nit || '',
    ciiu: cliente.ciiu || '',
    objeto: cliente.objeto || '',
    representante: cliente.representante || '',
    actividad_especifica: cliente.actividadEspecifica || '',
  });

  /* Flujo de la bandeja de búsqueda (`BuscarEmpresaAnio.jsx`, Fase 2 Task 6): el
     componente ya resolvió empresa, año y —si hay estudio del año anterior— el parche
     de campos heredados; aquí solo se arma el estudio y se crea. */
  const crearEstudioDesdeBusqueda = async ({ cliente, anio, heredado }) => {
    const ok = await crearEstudio({
      ...estudioEnBlanco(),
      anio,
      ent: cliente.razonSocial || '',
      nit: cliente.nit || '',
      ciiu: cliente.ciiu || '',
      objeto: cliente.objeto || '',
      representante: cliente.representante || '',
      actividad_especifica: cliente.actividadEspecifica || '',
      ...heredado,
    });
    if (ok) setBusquedaAbierta(false);
    return ok;
  };

  /* Abrir lo que encontró la bandeja de búsqueda: propio (selectStudy, ya en el
     índice local) o de un compañero (abrirCompartido, que lee directo de su uid). */
  const abrirEstudioDesdeBusqueda = (fila) => {
    if (!fila) return;
    setBusquedaAbierta(false);
    if (fila.uid && fila.uid !== (usuario && usuario.uid)) {
      abrirCompartido({ duenoUid: fila.uid, id: fila.id, duenoNombre: fila.creadoPorNombre });
    } else {
      selectStudy(fila.id);
    }
  };

  const duplicateStudy = async (id) => {
    try {
      const original = await leerEstudio(id, usuario);
      if (!original) return;
      const newId = 'study_' + Date.now();
      await guardarEstudio(newId, { ...original, ent: (original.ent || '') + ' (Copia)' }, usuario);
      await refrescarIndice();
    } catch (err) {
      console.error('[estudios] no se pudo duplicar', err);
      setAvisoSesion('No se pudo duplicar el estudio: ' + (err && err.message ? err.message : 'error desconocido'));
    }
  };

  /* La causa real de que un estudio se escribiera sobre otro (2026-09-14, con logs en
     consola de por medio): no era una carrera de "quién es más rápido", sino el orden en
     que React aplica actualizaciones encoladas. Un efecto asíncrono de una pantalla —la
     traducción de criterios de búsqueda, por ejemplo— deja su `setStudy` en cola al
     terminar; si en ese mismo instante se abre o crea otro estudio, React aplica primero
     el reemplazo de `abrirEstudio` y LUEGO, de la cola anterior, la fusión de ese efecto
     tardío —con los datos del estudio VIEJO, porque su `updateStudy` es un cierre
     capturado antes del cambio—. `updateStudy` fusionaba sin preguntar sobre qué estudio
     estaba escribiendo.

     La solución no depende de adivinar cuándo puede llegar tarde un efecto —esa lista
     nunca se termina de completar—: cada pantalla del wizard invoca esto con la etapa para
     la que se montó (capturada en el cierre que arma el JSX de abajo), y se compara, dentro
     del propio actualizador funcional de `setStudy`, el `activeStudyId` contra el sello del
     estudio que sea el verdadero activo en ese instante —`prev` ahí nunca es viejo, es la
     garantía que da React—. Si no coinciden, la escritura se descarta entera: un efecto
     tardío de un estudio cerrado no tiene forma de tocar el que esté abierto ahora.

     Atarlo a la etapa (y no solo al estudio) hace falta porque las 6 pantallas del wizard
     quedan montadas para siempre una vez visitadas (`vistasMontadas`, más abajo): cuál está
     activa en pantalla no dice nada sobre cuál disparó este cambio. Y porque editar una
     etapa que ya estaba confirmada revierte esa confirmación y las de las etapas
     siguientes —así lo pidió el usuario—, lo que exige saber de qué etapa viene cada
     escritura. */
  const updateStudyDeEtapa = (etapaId, fields) => {
    setStudy(prev => {
      if (activeStudyId && prev[SELLO_ESTUDIO] && activeStudyId !== prev[SELLO_ESTUDIO]) {
        console.error('[estudios] updateStudy descartado: era para ' + activeStudyId +
          ' pero el estudio activo es ' + prev[SELLO_ESTUDIO]);
        return prev;
      }
      const next = { ...prev, ...fields };
      const numero = NUMERO_ETAPA[etapaId];
      const etapaMaxima = etapaMaximaEfectiva(prev);
      if (numero && numero <= etapaMaxima) {
        /* Solo revertir si `fields` de verdad cambia algo respecto al estudio actual. Sin
           este filtro, el `useEffect` de MotorComparables que republica sus valores locales
           en cada montaje —incluido el primero— revertiría el candado con solo abrir la
           pestaña de comparables a mirar un estudio ya confirmado. */
        const cambioReal = Object.keys(fields).some(k => JSON.stringify(prev[k]) !== JSON.stringify(fields[k]));
        if (cambioReal) {
          next.etapaMaxima = numero - 1;
          next.estado = estadoDesdeEtapa(next.etapaMaxima, next.finalizado);
        }
      }
      return next;
    });
  };

  /* Confirma la etapa en la que está parado el usuario y desbloquea la siguiente. Llamar
     esto con la propia `activeTab` es seguro: como aquí `numero` es siempre la etapa
     frontera (`etapaMaxima + 1`), la reversión de `updateStudyDeEtapa` nunca se dispara. */
  const confirmarEtapaActual = () => {
    const numero = NUMERO_ETAPA[activeTab];
    if (!numero) return;
    if (!validarEtapa(numero, study).ok) {
      setMostrarErroresEtapa((prev) => ({ ...prev, [activeTab]: true }));
      return;
    }
    setMostrarErroresEtapa((prev) => ({ ...prev, [activeTab]: false }));
    updateStudyDeEtapa(activeTab, {
      etapaMaxima: numero,
      estado: estadoDesdeEtapa(numero, study.finalizado),
    });
  };

  const finalizarEstudio = () => {
    /* `etapaMaxima: 6` explícito: no hay una "etapa 7" que desbloquear, pero así Finalizar
       participa del mismo mecanismo genérico — si luego se edita la etapa 6, se revierte
       como cualquier otra, aunque el badge "Finalizado" de la bandeja no se mueva (ver
       `estadoDesdeEtapa`). */
    updateStudyDeEtapa('informe', { etapaMaxima: 6, finalizado: true, estado: 'finalizado' });
  };

  /* Copia el identificador al portapapeles. `navigator.clipboard` no existe en
     contextos sin HTTPS ni con el permiso denegado, y ahí se deja el texto
     seleccionable en lugar de romper: el botón muestra el id de todas formas. */
  const copiarId = async (id) => {
    try {
      await navigator.clipboard.writeText(id);
      setIdCopiado(id);
      setTimeout(() => setIdCopiado(null), 1500);
    } catch (err) {
      console.warn('[estudios] no se pudo copiar el identificador', err);
    }
  };

  if (cargandoSesion) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-[#09090b]">
        <span className="text-xs text-zinc-500">Comprobando la sesión…</span>
      </div>
    );
  }

  if (!usuario) return <Acceso />;

  return (
    <>
    <Layout
      activeTab={activeTab}
      setActiveTab={setActiveTab}
      cerrarSesion={cerrarSesion}
      mostrarSidebar={!!activeStudyId}
      etapaMaxima={etapaMaximaEfectiva(study)}
      mostrarFinalizar={activeTab === 'informe' && !!activeStudyId && (!estudioAjeno || estudioAjeno.rol === ROL_EDITOR)}
      finalizado={!!study.finalizado}
      onFinalizar={finalizarEstudio}
    >
      {/* Barra de estado de la sesión y del guardado. Con la base compartida importa
          saber con qué cuenta se está trabajando y si lo último quedó guardado. */}
      <div className="flex items-center gap-3 mb-4 text-[11px] text-zinc-500">
        <span>
          {usuario.nombre || usuario.correo}
          {usuario.nombre ? <span className="text-zinc-400"> · {usuario.correo}</span> : null}
        </span>
        {/* Identificador del estudio abierto. Los mensajes de error de la base lo
            nombran —«no se pudo guardar … estudios/study_1785772970844»— y hasta ahora
            no aparecía en ninguna pantalla, así que no había manera de saber a qué
            estudio se referían. Un clic lo copia, para pegarlo en la consola de
            Firestore o al reportar un problema. */}
        {activeStudyId && (
          <button
            onClick={() => copiarId(activeStudyId)}
            className="font-mono text-[10.5px] px-1.5 py-0.5 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500"
            title="Identificador del estudio en la base de datos · clic para copiarlo"
          >
            {idCopiado === activeStudyId ? '✓ copiado' : activeStudyId}
          </button>
        )}

        {/* En un estudio ajeno con edición interesa lo mismo que en el propio —si lo
            último quedó guardado—, más de quién es. Con solo lectura no hay estado de
            guardado que mostrar, porque no se guarda nada. */}
        {activeStudyId && estudioAjeno ? (
          <span className={estudioAjeno.rol === ROL_EDITOR
            ? 'text-zinc-500'
            : 'text-amber-600 dark:text-amber-400 font-semibold'}>
            {estudioAjeno.rol === ROL_EDITOR ? (
              <>
                <span className={
                  estadoGuardado === 'error' ? 'text-amber-600 dark:text-amber-400 font-semibold'
                    : estadoGuardado === 'guardando' ? 'text-zinc-400' : 'text-emerald-600 dark:text-emerald-500'
                }>
                  {estadoGuardado === 'error' ? '⚠ no se pudo guardar en la nube'
                    : estadoGuardado === 'guardando' ? textoGuardando(etapaGuardado) : 'guardado'}
                </span>
                {' · puede editar · de '}{estudioAjeno.duenoNombre}
              </>
            ) : `solo lectura · compartido por ${estudioAjeno.duenoNombre}`}
          </span>
        ) : activeStudyId && (
          <span className={
            estadoGuardado === 'error' ? 'text-amber-600 dark:text-amber-400 font-semibold'
              : estadoGuardado === 'guardando' ? 'text-zinc-400' : 'text-emerald-600 dark:text-emerald-500'
          }>
            {estadoGuardado === 'error' ? '⚠ no se pudo guardar en la nube'
              : estadoGuardado === 'guardando' ? textoGuardando(etapaGuardado) : 'guardado'}
          </span>
        )}
        {/* Confirma la etapa activa y desbloquea la siguiente en el sidebar. Solo el dueño
            o un editor compartido pueden mover el candado — con solo lectura no hay nada
            que confirmar. El botón está SIEMPRE habilitado: al hacer clic, `validarEtapa`
            dice qué falta (la 1 los 5 campos de Contribuyente, la 2 la hoja de préstamos
            solo en estudios de tipo préstamo, la 4 la actividad económica y, en préstamo,
            las tasas; las demás no exigen nada) y, si falta algo, no confirma y lo señala
            en rojo en la pantalla activa en vez de avanzar. La etapa 6 (informe) no pasa
            por aquí: tiene su botón "Finalizar" en el header. */}
        {activeStudyId && (!estudioAjeno || estudioAjeno.rol === ROL_EDITOR) && (() => {
          const numero = NUMERO_ETAPA[activeTab];
          if (!numero || numero >= 6) return null;
          const etapaMaxima = etapaMaximaEfectiva(study);
          if (numero <= etapaMaxima) {
            return <span className="text-emerald-600 dark:text-emerald-500 font-semibold">✓ Etapa confirmada</span>;
          }
          const resultado = validarEtapa(numero, study);
          const mostrarErrores = !!mostrarErroresEtapa[activeTab] && !resultado.ok;
          /* Mientras el guardado anterior sigue en curso, confirmar la etapa activa
             dispararía uno nuevo encima del que todavía no terminó —dos escrituras a la
             vez sobre el mismo estudio—. Se bloquea el botón en vez de dejarlo avanzar:
             así solo hay un guardado en vuelo cada vez. Con error no se bloquea: ya hay
             un aviso aparte y no tiene sentido impedir avanzar para siempre. */
          const guardandoAhora = estadoGuardado === 'guardando';
          return (
            <>
              <button
                onClick={confirmarEtapaActual}
                disabled={guardandoAhora}
                title={guardandoAhora
                  ? 'Esperando a que termine de guardar antes de confirmar la etapa'
                  : 'Confirmar esta etapa y desbloquear la siguiente'}
                className={'px-2 py-0.5 rounded border ' + (guardandoAhora
                  ? 'border-zinc-300 bg-zinc-200 text-zinc-500 cursor-not-allowed dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-500'
                  : 'border-emerald-500 bg-emerald-500 text-white hover:bg-emerald-600')}
              >
                {guardandoAhora ? textoGuardando(etapaGuardado) : 'Confirmar etapa'}
              </button>
              {mostrarErrores && (
                <span className="text-rose-600 dark:text-rose-400 font-semibold">
                  Falta: {listarFaltantes(numero, resultado.faltantes).join(', ')}
                </span>
              )}
            </>
          );
        })()}
        {activeStudyId && (
          <button
            onClick={() => cerrarEstudio()}
            className="ml-auto px-2 py-0.5 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            Salir
          </button>
        )}
      </div>

      {avisoSesion && (
        <div className="mb-4 text-[11px] bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 rounded-lg p-2.5">
          {avisoSesion}
        </div>
      )}

      {migracion && (
        <div className="mb-4 text-[11px] bg-[#0FA3A1]/5 border border-[#0FA3A1]/30 text-zinc-700 dark:text-zinc-200 rounded-lg p-2.5">
          Se subieron a la base compartida {migracion.subidos} de {migracion.total} estudios que estaban
          guardados en este navegador
          {migracion.fallidos ? `; ${migracion.fallidos} no se pudieron subir y se volverá a intentar al abrir la aplicación` : ''}.
          Lo local no se borró.
          <button onClick={() => setMigracion(null)} className="ml-2 underline">entendido</button>
        </div>
      )}

      {activeTab === 'dashboard' && (restaurandoSesion ? (
        /* Sin esto se ve el tablero un instante y salta al estudio, que parece un fallo. */
        <div className="text-center text-xs text-zinc-500 py-10">
          Volviendo al estudio que tenía abierto…
        </div>
      ) : (
        <Dashboard
          indice={indice}
          onAbrir={abrirEstudioDesdeBusqueda}
          miUid={usuario && usuario.uid}
          abrirBusqueda={() => setBusquedaAbierta(true)}
          duplicateStudy={duplicateStudy}
        />
      ))}

      {busquedaAbierta && (
        <BuscarEmpresaAnio
          usuario={usuario}
          alCerrar={() => setBusquedaAbierta(false)}
          onCrear={crearEstudioDesdeBusqueda}
          onAbrir={abrirEstudioDesdeBusqueda}
        />
      )}

      {/* Vistas de la base compartida: no dependen de tener un estudio abierto. */}
      {activeTab === 'clientes' && (
        <Clientes
          usuario={usuario}
          nuevoEstudioDesdeCliente={nuevoEstudioDesdeCliente}
          selectStudy={selectStudy}
          abrirEstudioAjeno={({ uid, id, creadoPorNombre }) =>
            abrirCompartido({ duenoUid: uid, id, duenoNombre: creadoPorNombre })}
        />
      )}

      {activeTab === 'catalogo' && <CatalogoHistorico usuario={usuario} />}

      {activeStudyId ? (
        /* `key` con el id del estudio: al cambiar de estudio React destruye estas
           pantallas y las crea de nuevo, así que ningún estado local sobrevive de un
           estudio al siguiente. El motor de comparables guarda en estado local las
           comparables, el ámbito, la configuración, el embudo y la curación, y lo
           inicializa una sola vez al montarse; sin remontar, ese estado se escribía en el
           estudio que estuviera activo después. */
        /* Las pantallas visitadas se quedan montadas y solo se ocultan. Antes se
           renderizaba `activeTab === 'x' && <Pantalla/>`, así que cambiar de pestaña
           desmontaba la anterior y se perdía todo su estado local: el registro de la
           importación de Capital IQ, el avance de una lectura de documentos, una curación
           por IA a medias —con sus consultas ya pagadas—. Oculta pero montada, lo que está
           en marcha sigue en marcha y al volver todo está donde estaba.

           Se ocultan con `display:none` y no con la clase `hidden` de Tailwind porque
           cualquier utilidad de layout en el componente la sobreescribiría.

           `key` con el identificador del estudio se conserva: al cambiar de estudio estas
           pantallas se destruyen y se crean de nuevo, y ese remonte es lo que impide que el
           estado local de un estudio acabe escrito en el siguiente. */
        <React.Fragment key={activeStudyId}>
          {/* Y no se monta ninguna hasta que los datos en memoria sean los de ESTE estudio.
              La pantalla que se monta se queda con lo que le llegue en ese primer render
              —el motor de comparables copia ahí sus comparables, su cribado y su informe
              anterior, y ya no los suelta—, así que montarla con el estudio anterior es
              exactamente cómo los datos de uno acababan escritos en el otro. `abrirEstudio`
              cierra la ventana en la que eso podía pasar; esto lo cierra también para
              cualquier camino que se agregue después. */}
          {vistasMontadas.estudioId === activeStudyId && sonDelEstudio(study, activeStudyId)
            && vistasMontadas.tabs.map(tab => (
            <div key={tab} style={{ display: tab === tabCanonica(activeTab) ? undefined : 'none' }}>
              {tab === 'contribuyente' && (
                <DatosContribuyente study={study} updateStudy={(f) => updateStudyDeEtapa('contribuyente', f)}
                  mostrarErrores={!!mostrarErroresEtapa.contribuyente} />
              )}
              {tab === 'Operaciones' && (
                <IngestaOperaciones study={study} updateStudy={(f) => updateStudyDeEtapa('Operaciones', f)}
                  mostrarErrores={!!mostrarErroresEtapa.Operaciones} />
              )}
              {tab === 'Estados financieros' && (
                <IngestaCifras study={study} updateStudy={(f) => updateStudyDeEtapa('Estados financieros', f)} />
              )}
              {tab === 'comparables' && (
                <MotorComparables study={study} updateStudy={(f) => updateStudyDeEtapa('comparables', f)} estudioId={activeStudyId} usuario={usuario}
                  mostrarErrores={!!mostrarErroresEtapa.comparables} />
              )}
              {tab === 'auditoria' && (
                <AuditoriaNorma study={study} />
              )}
              {tab === 'informe' && (
                /* `usuario` hace falta para guardar la plantilla del informe en la nube:
                   la ruta de Storage cuelga de su uid. */
                <ReporteGenerador study={study} updateStudy={(f) => updateStudyDeEtapa('informe', f)} estudioId={activeStudyId} usuario={usuario} />
              )}
              {tab === 'trazabilidad' && (
                /* Solo lectura: no recibe `updateStudy`. Lee por la ruta del DUEÑO. */
                <TrazabilidadEstudio estudioId={activeStudyId} duenoUid={estudioAjeno ? estudioAjeno.duenoUid : usuario.uid} />
              )}
            </div>
          ))}
        </React.Fragment>
      ) : (
        /* El aviso solo vale para los pasos del estudio: el tablero, los clientes y el
           catálogo se consultan sin tener ninguno abierto. */
        !VISTAS_SIN_ESTUDIO.includes(activeTab) && (
          <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 text-amber-800 dark:text-amber-300 p-4 rounded-lg text-sm text-center">
            Por favor, seleccione o cree un estudio en la pestaña de <strong>Inicio</strong> antes de continuar.
          </div>
        )
      )}
    </Layout>
    {/* Hermano de `Layout`, no hijo: así sobrevive a cualquier cambio de `activeTab`
        sin depender de su árbol interno. Vive por estudio —sin uno abierto, no
        aparece— y siempre con las cifras en vivo de `study`, sin importar en qué
        paso del estudio esté el analista. */}
    <ChatFlotante study={study} estudioId={activeStudyId} usuario={usuario} />
    </>
  );
}
