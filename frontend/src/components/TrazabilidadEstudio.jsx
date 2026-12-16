import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { RefreshCw, TriangleAlert, History, ShieldQuestion, ShieldCheck, ShieldAlert } from 'lucide-react';
import { leerAuditoria } from '../services/firestoreRepo';
import {
  aFilas, filasVisibles, resumenPorPersona, formatearValor, formatearAntesDespues, volvioAlOriginal, verificarCadena,
} from '../services/trazabilidad';

/* Trazabilidad del estudio: quién cambió qué y cuándo, a partir del registro que escribe el
   disparador de Firestore (`functions/`). Es una vista de SOLO LECTURA: no recibe ni llama
   `updateStudy`, y las reglas de Firestore tampoco dejan escribir en `auditoria`.

   Se lee por la ruta del DUEÑO del estudio (`duenoUid`), propio o ajeno, y sin listener en
   vivo —un `onSnapshot` por estudio abierto cuesta lecturas continuas—: hay un botón
   «Actualizar». Como las pantallas del estudio se quedan montadas al cambiar de pestaña,
   ese botón es también la forma de ver lo último tras volver aquí. */

const TOPE_PAGINA = 100;
const TZ = 'America/Bogota';

const NOTA_AL_PIE = 'Registro de los campos clave del estudio. No incluye la narrativa de la Sección III, el catálogo de comparables, los anexos ni el cribado.';

const ETAPAS = {
  contribuyente: 'Contribuyente',
  operaciones: 'Operaciones',
  eeff: 'Estados financieros',
  comparables: 'Comparables',
  estado: 'Estado del estudio',
  otros: 'Otros campos',
  creado: 'Estudio',
};
const nombreEtapa = (g) => ETAPAS[g] || g || 'Otros';

const fechaLarga = (ms) => new Date(ms).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ });
const hora = (ms) => new Date(ms).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ });
/* Clave de día estable para agrupar (la fecha en Bogotá, no en UTC). */
const diaDe = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });

const clasesSelect = 'bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-lg px-2 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0FA3A1]/50';

/* Una lista de nombres, acotada: un guardado puede retirar decenas de comparables. */
function listaCorta(items, max = 8) {
  const textos = items.map((x) => (typeof x === 'string' ? x : formatearValor(x)));
  return textos.length > max ? `${textos.slice(0, max).join(', ')} y ${textos.length - max} más` : textos.join(', ');
}

function Flecha({ antes, despues, campo }) {
  const v = formatearAntesDespues(antes, despues, campo);
  return (
    <span className="font-mono text-xs text-zinc-700 dark:text-zinc-300 break-words">
      <span className="text-zinc-500 dark:text-zinc-400">{v.antes}</span>
      <span className="mx-1.5 text-[#0FA3A1]">→</span>
      <span className="font-semibold text-zinc-900 dark:text-zinc-100">{v.despues}</span>
    </span>
  );
}

function DetalleFila({ fila }) {
  if (fila.tipoCambio === 'creado') return null;
  if (fila.tipoCambio === 'otros') {
    return (
      <div className="text-xs text-zinc-500 dark:text-zinc-400">
        + otros campos modificados: <span className="font-mono">{fila.otros.join(', ')}</span>
      </div>
    );
  }
  if (fila.tipoCambio === 'opaco') {
    return <div className="text-xs text-zinc-500 dark:text-zinc-400 italic">modificado</div>;
  }
  if (fila.tipoCambio === 'lista') {
    return (
      <div className="text-xs text-zinc-600 dark:text-zinc-400 space-y-0.5">
        {fila.altas.length > 0 && <div>Se agregaron {fila.altas.length}: {listaCorta(fila.altas)}</div>}
        {fila.bajas.length > 0 && <div>Se retiraron {fila.bajas.length}: {listaCorta(fila.bajas)}</div>}
        {fila.modificadas.map((m, i) => (
          <div key={i}>
            <span className="font-medium">{formatearValor(m.id)}</span> · {m.subcampo}:{' '}
            <Flecha antes={m.antes} despues={m.despues} campo={m.subcampo} />
          </div>
        ))}
      </div>
    );
  }
  const neto = volvioAlOriginal(fila);
  return (
    <div>
      <Flecha antes={fila.antes} despues={fila.despues} campo={fila.campo} />
      {fila.repeticiones > 1 && (
        <span className="ml-2 text-[11px] text-zinc-400">
          {fila.repeticiones} ediciones seguidas{neto ? ' · volvió al valor original' : ''}
        </span>
      )}
    </div>
  );
}

function FilaTrazabilidad({ fila }) {
  const esSalto = fila.tipo === 'salto';
  return (
    <li className={'flex gap-3 py-2.5 px-3 rounded-lg border ' + (esSalto
      ? 'border-amber-400/60 bg-amber-50 dark:bg-amber-950/20'
      : 'border-transparent hover:bg-zinc-50 dark:hover:bg-zinc-800/30')}
    >
      <span className="w-12 shrink-0 text-xs font-mono text-zinc-500 dark:text-zinc-400 pt-0.5">{hora(fila.enMs)}</span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          {esSalto ? (
            <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
              <TriangleAlert className="w-3.5 h-3.5" />
              Autor indeterminado — ocurrió entre dos registros
            </span>
          ) : (
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">{fila.porNombre || 'Usuario desconocido'}</span>
          )}
          {!esSalto && fila.incierta && (
            <span
              className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border border-amber-400/50 text-amber-600 dark:text-amber-400"
              title="No se pudo confirmar con certeza quién hizo este cambio"
            >
              <ShieldQuestion className="w-3 h-3" /> autoría incierta
            </span>
          )}
          <span className="text-zinc-600 dark:text-zinc-400">
            {fila.tipoCambio === 'creado' ? (
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">{fila.etiqueta}</span>
            ) : fila.tipoCambio === 'otros' ? (
              nombreEtapa(fila.grupo)
            ) : (
              <>{nombreEtapa(fila.grupo)} · {fila.etiqueta}</>
            )}
            {fila.campo && fila.campo !== 'otros' && fila.campo.toLowerCase() !== String(fila.etiqueta).toLowerCase() && (
              <span className="ml-1 font-mono text-[11px] text-zinc-400">({fila.campo})</span>
            )}
          </span>
        </div>
        <DetalleFila fila={fila} />
        {fila.truncado && (
          <div className="text-[11px] text-amber-600 dark:text-amber-400">El registro de este guardado se recortó</div>
        )}
      </div>
    </li>
  );
}

/* Verifica la cadena de hash de los eventos cargados cada vez que cambian (carga inicial,
   «Ver más», «Actualizar»). Devuelve `null` mientras verifica, `{ fallo: true }` si el
   navegador no puede calcular SHA-256 y, si no, el resultado de `verificarCadena`. Cada
   verificación lleva su `cancelado`: si los eventos cambian a mitad de camino, el resultado
   viejo se descarta y no pisa al nuevo. */
function useIntegridad(eventos, hayMas) {
  const [integridad, setIntegridad] = useState(null);
  useEffect(() => {
    if (!Array.isArray(eventos) || !eventos.length) { setIntegridad(null); return undefined; }
    let cancelado = false;
    setIntegridad(null);
    verificarCadena(eventos, { hayMas })
      .then((r) => { if (!cancelado) setIntegridad(r); })
      .catch(() => { if (!cancelado) setIntegridad({ fallo: true }); });
    return () => { cancelado = true; };
  }, [eventos, hayMas]);
  return integridad;
}

const AYUDA_INTEGRIDAD = 'Detecta ediciones y borrados intermedios que no recalculen la cadena; no detecta que se borren los eventos más recientes ni que alguien recalcule toda la cadena.';

/* `primerRoto` puede faltar o no ser un número si un evento llegó sin `seq` válido. */
const etiquetaEvento = (seq) => (typeof seq === 'number' && Number.isFinite(seq) ? `el evento ${seq}` : 'un evento desconocido');

const clasesAlertaIntegridad = 'inline-flex flex-wrap items-center justify-end gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300';

/**
 * Indicador de integridad del registro. `integridad` es el resultado de `verificarCadena`
 * (`null` mientras verifica). Aparte de `hayMas`, es presentacional: sirve para pintarlo con
 * resultados de ejemplo (`smoke_panel.mjs`). «Sin alteraciones detectadas» NO afirma que el
 * registro esté completo: solo que los eventos cargados son coherentes entre sí.
 */
export function IndicadorIntegridad({ integridad, hayMas = false }) {
  const aviso = hayMas ? '(el enlace con los eventos anteriores no se verifica)' : '';
  if (integridad === null || integridad === undefined) {
    return (
      <div data-integridad="verificando" className="text-xs text-zinc-400 dark:text-zinc-500" aria-live="polite">
        Verificando la cadena…
      </div>
    );
  }
  if (integridad.fallo) {
    return (
      <div data-integridad="fallo" className="text-xs text-amber-700 dark:text-amber-400">
        No se pudo verificar la cadena en este navegador
      </div>
    );
  }
  if (!integridad.integra) {
    return (
      <div data-integridad="rota" role="alert" title={AYUDA_INTEGRIDAD} className={clasesAlertaIntegridad}>
        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
        <span>Cadena rota en {etiquetaEvento(integridad.primerRoto)}</span>
        {hayMas && <span className="font-normal">{aviso}</span>}
      </div>
    );
  }
  if (integridad.sinSellarTrasCadena !== null && integridad.sinSellarTrasCadena !== undefined) {
    return (
      <div
        data-integridad="sin-sellar-tras-cadena"
        role="alert"
        title={`${AYUDA_INTEGRIDAD} Un evento sin sellar puede ser legítimo si se guardó durante un despliegue de la función; si no, alguien le borró el sello.`}
        className={clasesAlertaIntegridad}
      >
        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
        <span>Evento sin sellar tras la cadena ({etiquetaEvento(integridad.sinSellarTrasCadena)})</span>
        {hayMas && <span className="font-normal">{aviso}</span>}
      </div>
    );
  }
  if (!integridad.verificados) {
    return (
      <div
        data-integridad="sin-sellar"
        title={AYUDA_INTEGRIDAD}
        className="inline-flex items-center justify-end gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400"
      >
        <TriangleAlert className="w-3.5 h-3.5 shrink-0" />
        Registro sin sellar: no se puede comprobar la integridad
      </div>
    );
  }
  const n = integridad.verificados;
  return (
    <div data-integridad="integra" title={AYUDA_INTEGRIDAD} className="text-xs text-emerald-700 dark:text-emerald-400">
      <span className="inline-flex items-center gap-1 font-semibold">
        <ShieldCheck className="w-3.5 h-3.5" />
        {n === 1 ? 'Sin alteraciones detectadas en el evento cargado' : `Sin alteraciones detectadas en los ${n} eventos cargados`}
      </span>
      {integridad.sinSellar > 0 && (
        <span className="text-zinc-500 dark:text-zinc-400">{' '}· {integridad.sinSellar} sin sellar</span>
      )}
      {hayMas && <span className="text-zinc-500 dark:text-zinc-400">{' '}{aviso}</span>}
    </div>
  );
}

/**
 * Contenido de la vista, sin acceso a datos: recibe los eventos ya leídos. Separado del
 * contenedor para poder pintarlo con eventos de ejemplo (`smoke_panel.mjs`).
 */
export function TrazabilidadContenido({
  eventos, hayMas = false, registroDesde = null, primerEventoEsCreacion = false,
  cargando = false, cargandoMas = false, error = '', onActualizar, onVerMas,
}) {
  const [filtros, setFiltros] = useState({ porUid: '', grupo: '', campo: '' });
  const [agrupar, setAgrupar] = useState(true);

  const filas = useMemo(() => aFilas(eventos), [eventos]);
  const personas = useMemo(() => resumenPorPersona(eventos), [eventos]);
  const saltos = useMemo(() => (eventos || []).filter((e) => e.tipo === 'salto').length, [eventos]);

  const etapas = useMemo(() => [...new Set(filas.map((f) => f.grupo).filter(Boolean))], [filas]);
  const campos = useMemo(() => {
    const vistos = new Map();
    filas.forEach((f) => { if (f.campo && f.campo !== 'otros' && !vistos.has(f.campo)) vistos.set(f.campo, f.etiqueta); });
    return [...vistos.entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [filas]);

  const visibles = useMemo(() => filasVisibles(filas, filtros, agrupar), [filas, filtros, agrupar]);

  const dias = useMemo(() => {
    const mapa = new Map();
    visibles.forEach((f) => {
      const d = diaDe(f.enMs);
      if (!mapa.has(d)) mapa.set(d, { ms: f.enMs, filas: [] });
      mapa.get(d).filas.push(f);
    });
    return [...mapa.values()];
  }, [visibles]);

  const integridad = useIntegridad(eventos, hayMas);
  const hayEventos = (eventos || []).length > 0;
  /* Con más páginas por traer, los conteos de arriba son de lo cargado y no del estudio entero. */
  const parcial = hayMas ? ` (entre los ${(eventos || []).length} eventos cargados)` : '';
  const hayFiltros = !!(filtros.porUid || filtros.grupo || filtros.campo);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <History className="w-4 h-4 text-[#0FA3A1]" /> Trazabilidad del estudio
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Quién cambió qué y cuándo. Solo lectura: este registro no se puede editar desde la aplicación.
          </p>
        </div>
        {(registroDesde || hayEventos) ? (
          <div className="text-xs text-zinc-500 dark:text-zinc-400 text-right space-y-1.5">
            {registroDesde ? (
              <div>
                Registro desde <span className="font-semibold text-zinc-700 dark:text-zinc-300">{fechaLarga(registroDesde)}</span>
                {!primerEventoEsCreacion && '; los cambios anteriores no existen'}
              </div>
            ) : null}
            {hayEventos ? <IndicadorIntegridad integridad={integridad} hayMas={hayMas} /> : null}
          </div>
        ) : null}
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 p-3 rounded-lg text-sm">
          <TriangleAlert className="w-4 h-4 mt-0.5 shrink-0" />
          <span>No se pudo leer la trazabilidad: {error}</span>
        </div>
      )}

      {saltos > 0 && (
        <div className="flex items-start gap-2 bg-amber-50 dark:bg-amber-950/20 border border-amber-300/60 text-amber-800 dark:text-amber-300 p-3 rounded-lg text-xs">
          <TriangleAlert className="w-4 h-4 shrink-0" />
          <span>
            Hay {saltos} {saltos === 1 ? 'cambio detectado' : 'cambios detectados'} sin autor identificado: ocurrieron entre dos registros
            y no se pudo atribuirlos a nadie{parcial}.
          </span>
        </div>
      )}

      {personas.length > 0 && (
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1.5">
            Quién ha tocado este estudio{hayMas && <span className="normal-case font-normal tracking-normal">{parcial}</span>}
          </div>
          <div className="flex flex-wrap gap-2">
            {personas.map((p) => (
              <span key={p.porUid} className="text-xs px-2.5 py-1 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                <span className="font-semibold">{p.porNombre || 'Usuario desconocido'}</span> · {p.cambios} {p.cambios === 1 ? 'cambio' : 'cambios'}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">Filtros:</span>
        <select aria-label="Persona" className={clasesSelect} value={filtros.porUid}
          onChange={(e) => setFiltros((f) => ({ ...f, porUid: e.target.value }))}>
          <option value="">Persona: todas</option>
          {personas.map((p) => <option key={p.porUid} value={p.porUid}>{p.porNombre || p.porUid}</option>)}
        </select>
        <select aria-label="Etapa" className={clasesSelect} value={filtros.grupo}
          onChange={(e) => setFiltros((f) => ({ ...f, grupo: e.target.value }))}>
          <option value="">Etapa: todas</option>
          {etapas.map((g) => <option key={g} value={g}>{nombreEtapa(g)}</option>)}
        </select>
        <select aria-label="Campo" className={clasesSelect} value={filtros.campo}
          onChange={(e) => setFiltros((f) => ({ ...f, campo: e.target.value }))}>
          <option value="">Campo: todos</option>
          {campos.map(([campo, etiqueta]) => <option key={campo} value={campo}>{etiqueta}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400 ml-1 cursor-pointer">
          <input type="checkbox" checked={agrupar} onChange={(e) => setAgrupar(e.target.checked)} className="accent-[#0FA3A1]" />
          Unir ediciones seguidas
        </label>
        <button
          type="button"
          onClick={onActualizar}
          disabled={cargando}
          className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[#0FA3A1]/50 text-[#0FA3A1] hover:bg-[#0FA3A1]/10 disabled:opacity-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0FA3A1]/50"
        >
          <RefreshCw className={'w-3.5 h-3.5' + (cargando ? ' animate-spin' : '')} /> Actualizar
        </button>
      </div>

      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 shadow-sm">
        {cargando && !hayEventos ? (
          <div className="py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">Cargando la trazabilidad…</div>
        ) : !hayEventos ? (
          !error && (
            <div className="py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
              Todavía no hay cambios registrados
            </div>
          )
        ) : dias.length === 0 ? (
          <div className="py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
            {hayFiltros ? 'Ningún cambio cumple los filtros elegidos.' : 'Sin cambios para mostrar.'}
          </div>
        ) : (
          <div className="space-y-4">
            {dias.map((dia) => (
              <section key={dia.ms}>
                <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1">{fechaLarga(dia.ms)}</h4>
                <ul className="space-y-0.5">
                  {dia.filas.map((f) => <FilaTrazabilidad key={f.clave} fila={f} />)}
                </ul>
              </section>
            ))}
          </div>
        )}
        {hayMas && (
          <div className="pt-4 text-center">
            <button
              type="button"
              onClick={onVerMas}
              disabled={cargandoMas}
              className="px-4 py-1.5 rounded-lg text-xs font-semibold border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0FA3A1]/50"
            >
              {cargandoMas ? 'Cargando…' : 'Ver más'}
            </button>
          </div>
        )}
      </div>

      <p className="text-[11px] text-zinc-400 dark:text-zinc-500">{NOTA_AL_PIE}</p>
    </div>
  );
}

/**
 * Contenedor: lee el registro del estudio por la ruta de su dueño y lo pasa a la vista.
 * `duenoUid` es el del usuario en sesión si el estudio es propio, o el de su creador si es
 * de otra persona (`estudioAjeno.duenoUid`).
 */
export default function TrazabilidadEstudio({ estudioId, duenoUid }) {
  const [eventos, setEventos] = useState([]);
  const [hayMas, setHayMas] = useState(false);
  const [primero, setPrimero] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [cargandoMas, setCargandoMas] = useState(false);
  const [error, setError] = useState('');
  /* Solo vale la última lectura pedida: si se cambia de estudio o se pulsa Actualizar dos
     veces, una respuesta tardía no debe pisar a la más reciente. */
  const lectura = useRef(0);

  const cargar = useCallback(async () => {
    const mia = ++lectura.current;
    setCargando(true);
    setError('');
    try {
      const [pagina, inicio] = await Promise.all([
        leerAuditoria(duenoUid, estudioId, { tope: TOPE_PAGINA }),
        leerAuditoria(duenoUid, estudioId, { tope: 1, orden: 'asc' }),
      ]);
      if (mia !== lectura.current) return;
      setEventos(pagina.eventos);
      setHayMas(pagina.hayMas);
      setPrimero(inicio.eventos[0] || null);
    } catch (e) {
      if (mia !== lectura.current) return;
      setError(e && e.message ? e.message : String(e));
    } finally {
      if (mia === lectura.current) setCargando(false);
    }
  }, [duenoUid, estudioId]);

  useEffect(() => {
    setEventos([]); setHayMas(false); setPrimero(null);
    cargar();
    return () => { lectura.current += 1; };
  }, [cargar]);

  const verMas = async () => {
    if (!eventos.length || cargandoMas) return;
    const mia = lectura.current;
    setCargandoMas(true);
    try {
      const pagina = await leerAuditoria(duenoUid, estudioId, {
        tope: TOPE_PAGINA, despuesDeSeq: eventos[eventos.length - 1].seq,
      });
      if (mia !== lectura.current) return;
      setEventos((previos) => [...previos, ...pagina.eventos]);
      setHayMas(pagina.hayMas);
    } catch (e) {
      if (mia === lectura.current) setError(e && e.message ? e.message : String(e));
    } finally {
      setCargandoMas(false);
    }
  };

  return (
    <TrazabilidadContenido
      eventos={eventos}
      hayMas={hayMas}
      registroDesde={primero ? primero.enMs : null}
      primerEventoEsCreacion={!!primero && primero.tipo === 'creado'}
      cargando={cargando}
      cargandoMas={cargandoMas}
      error={error}
      onActualizar={cargar}
      onVerMas={verMas}
    />
  );
}
