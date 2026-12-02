import React, { useState } from 'react';
import { Search, Loader2, CheckCircle2, AlertTriangle, ExternalLink, BookOpen, FileUp } from 'lucide-react';
import { consultarGeminiConBusqueda } from '../services/comparablesEngine';
import { parsePriorStudyFile } from '../services/priorStudyParser';
import {
  construirPromptTasasPrestamo, parsearRespuestaTasasPrestamo, fusionarTasasPrestamo,
  trocearFechas, combinarResultadosTasas,
} from '../services/prestamoTasasPrompts';
import { serieDisponible, trioDeDireccion, aplicaRiesgoPais, ETIQUETAS_SERIE } from '../services/prestamoTasasCalculo';
import {
  fechasPactoUnicas, filasTablaRangoIntercuartil, filasTablaTasasSeleccionadas,
  filasTablaAnalisisTasasAjustadas,
} from '../services/tablasPrestamoTasas';
import { direccionPrestamoEstudio } from '../services/tablasPrestamos';
import { prestamoTasasCompleto } from '../services/flujoEstudio';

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

export default function PrestamoTasas({ study, updateStudy, mostrarErrores }) {
  const [buscando, setBuscando] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [cargandoInformeAnterior, setCargandoInformeAnterior] = useState(false);
  const [mensajeInformeAnterior, setMensajeInformeAnterior] = useState('');

  const tasas = study.tasasPrestamo || { riesgoPais: {}, porFecha: {} };
  const fechas = fechasPactoUnicas(study);
  const { ok: completo, faltantes: faltantesTasas } = prestamoTasasCompleto(study);
  const direccion = direccionPrestamoEstudio(study);
  const trio = trioDeDireccion(direccion);
  const series = seriesParaDireccion(direccion);
  const riesgoPaisAplica = aplicaRiesgoPais(direccion);

  const guardarTasas = (siguiente) => updateStudy({ tasasPrestamo: siguiente });

  /* El banner equivalente del motor de márgenes (`MotorComparables.jsx`) quedó oculto
     para préstamo: lee el mismo documento pero su razón de ser es la continuidad de
     comparables de margen, que no existe aquí. La actividad económica y el vinculado que
     ese mismo documento trae SÍ hacen falta en un estudio de préstamo —la actividad
     alimenta el apartado sectorial (III.C, `analisisMercado.js`) igual que en cualquier
     otro estudio, y es además obligatoria para avanzar de etapa
     (`CAMPOS_OBLIGATORIOS_MOTOR_COMPARABLES`)—, así que este es el punto de ingesta
     propio de préstamo: mismo parser, sin la parte de comparables de margen ni el
     catálogo de continuidad, que aquí no aplican. */
  const handleCargarInformeAnterior = async (file) => {
    if (!file) return;
    setCargandoInformeAnterior(true);
    setMensajeInformeAnterior('🤖 Leyendo documento con Inteligencia Artificial...');
    try {
      const result = await parsePriorStudyFile(file);
      if (!result) {
        setMensajeInformeAnterior('⚠ No se pudo leer el documento.');
        return;
      }
      updateStudy({
        ...(result.actividad_especifica ? { actividad_especifica: result.actividad_especifica } : {}),
        estudioAnterior: {
          fuente: result.filename,
          actividad: result.actividad_especifica,
          anio: result.anio_gravable || null,
          vinculado: result.vinculado || null,
          capital_pagado: result.capital_pagado || null,
          total_acciones: result.total_acciones || null,
          accionistas: result.accionistas || [],
          comparables: result.comparables || [],
        },
      });
      setMensajeInformeAnterior('✅ Actividad económica y datos del vinculado extraídos. Revíselos antes de continuar.');
    } catch (err) {
      console.error('Error leyendo documentación del año anterior (préstamo):', err);
      setMensajeInformeAnterior('⚠ No se pudo leer el documento automáticamente. Puede escribir la actividad económica a mano abajo.');
    } finally {
      setCargandoInformeAnterior(false);
    }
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

  const handleCambiarValor = (fecha, serie, crudo) => {
    const valor = valorDesdeInput(crudo);
    const porFechaActual = tasas.porFecha?.[fecha] || {};
    guardarTasas({
      ...tasas,
      porFecha: {
        ...tasas.porFecha,
        [fecha]: {
          ...porFechaActual,
          [serie]: { valor, editadoManualmente: true, confiable: false, fuenteUrl: null },
        },
      },
    });
  };

  const handleCambiarRiesgoPais = (crudo) => {
    const valor = valorDesdeInput(crudo);
    guardarTasas({
      ...tasas,
      riesgoPais: { valor, editadoManualmente: true, confiable: false, fuenteUrl: null },
    });
  };

  const handleBuscarConIA = async () => {
    setBuscando(true);
    const lotes = trocearFechas(fechas);
    try {
      const resultadosPorLote = [];
      for (let i = 0; i < lotes.length; i++) {
        if (lotes.length > 1) {
          setMensaje(`Buscando tasas con Inteligencia Artificial... lote ${i + 1} de ${lotes.length}`);
        } else {
          const nombresTrio = trio.map((s) => ETIQUETAS_SERIE[s]).join(', ');
          setMensaje(`Buscando ${nombresTrio}, Moody's y Riesgo País con Inteligencia Artificial...`);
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

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-2">
        <h2 className="text-lg font-bold text-zinc-950 dark:text-zinc-50">
          Comparabilidad de tasas — Método PC
        </h2>
        <p className="text-xs text-zinc-500">
          Para cada fecha de pacto, compare la tasa pactada contra tasas de mercado DE ESA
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

      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-[#0FA3A1]" />
          <h3 className="text-sm font-bold text-zinc-950 dark:text-zinc-50">
            Documentación para el análisis de mercado
          </h3>
        </div>
        <p className="text-xs text-zinc-500">
          Cargue el informe, certificado o documento del año anterior (.pdf, .docx, .json, .txt)
          con el que el sistema reconoce la actividad económica de la empresa y el vinculado del
          exterior — alimenta el apartado sectorial que se redacta en una etapa posterior, igual
          que en los demás tipos de estudio.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 bg-[#0FA3A1] hover:bg-[#0B7C7A] text-white px-4 py-2.5 rounded-lg text-xs font-bold cursor-pointer transition-colors shadow-sm">
            <FileUp className="w-4 h-4" />
            <span>{cargandoInformeAnterior ? 'Analizando con Gemini AI...' : '📎 Cargar documento del año anterior'}</span>
            <input
              type="file"
              accept=".pdf,.docx,.doc,.json,.txt"
              disabled={cargandoInformeAnterior}
              onChange={(e) => e.target.files[0] && handleCargarInformeAnterior(e.target.files[0])}
              className="hidden"
            />
          </label>
          {mensajeInformeAnterior && (
            <span className="text-xs font-medium text-[#0FA3A1] bg-[#0FA3A1]/10 px-3 py-1.5 rounded-lg">
              {mensajeInformeAnterior}
            </span>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-col">
            <label className="text-xs font-semibold text-zinc-500 mb-1.5">
              Riesgo País Colombia (%) — un solo valor para todo el estudio
            </label>
            <input
              type="number" step="0.001"
              disabled={!riesgoPaisAplica}
              value={tasas.riesgoPais?.valor ?? ''}
              onChange={(e) => handleCambiarRiesgoPais(e.target.value)}
              placeholder="Ej: 2.845"
              className={`${mostrarErrores && riesgoPaisAplica && faltantesTasas.riesgoPais ? CLASE_INPUT_FALTANTE : CLASE_INPUT_NORMAL} w-48`}
            />
            <p className="text-[10px] text-zinc-500 mt-1.5">
              {riesgoPaisAplica
                ? `Country Risk Premium (Damodaran, NYU Stern), para el año ${study.anio || 'del estudio'}.`
                : 'No aplica en un préstamo activo (el contribuyente es acreedor) — no se usa en el cálculo.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleBuscarConIA}
            disabled={buscando || !fechas.length}
            className="flex items-center gap-2 bg-[#0FA3A1] hover:bg-[#0c8d8b] disabled:opacity-50 text-white text-xs font-semibold px-4 py-2.5 rounded-lg transition-colors shrink-0"
          >
            {buscando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Buscar con IA
          </button>
        </div>
        {mensaje && (
          <div className="p-3 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-900/50 text-zinc-600 dark:text-zinc-400">
            {mensaje}
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-4">
        <h3 className="text-sm font-bold text-zinc-950 dark:text-zinc-50">Tasas por fecha de pacto</h3>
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
                      <input
                        type="number" step="0.001"
                        disabled={!disponible}
                        value={campo.valor ?? ''}
                        onChange={(e) => handleCambiarValor(fecha, clave, e.target.value)}
                        placeholder={disponible ? '—' : 'No existía'}
                        className={marcar ? CLASE_CELDA_FALTANTE : CLASE_CELDA_NORMAL}
                      />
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
          <p className="text-xs text-zinc-500">No hay préstamos con fecha de pacto para analizar todavía.</p>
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
