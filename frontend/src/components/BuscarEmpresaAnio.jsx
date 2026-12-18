import React, { useEffect, useState } from 'react';
import { X, Search, Plus, FolderOpen, Loader2 } from 'lucide-react';
import { listarClientes, guardarCliente, buscarEstudioIndice, leerFilaDeUid, leerEstudioCompartido } from '../services/firestoreRepo';
import { filtrarClientes, heredarDeAnioAnterior } from '../services/firestoreModelo';

/**
 * Paso previo a "Nuevo Estudio" (Fase 2, Task 6 del plan de estudios compartidos):
 * busca la empresa en el catálogo compartido, pide el año gravable y comprueba contra
 * `estudiosIndice` si ya existe un estudio de esa empresa+año — de cualquier
 * consultor, no solo el que tiene la sesión abierta — antes de ofrecer crear uno.
 *
 * `onCrear({ cliente, anio, heredado })` y `onAbrir(fila)` quedan en `App.jsx`: son las
 * únicas dos acciones que de verdad crean/abren un estudio y ya saben cómo hacerlo
 * (`crearEstudioConIndice`, `abrirEstudio`/`abrirCompartido`). Este componente solo
 * busca y pregunta; no toca `estudios` directamente.
 */
export default function BuscarEmpresaAnio({ usuario, alCerrar, onCrear, onAbrir }) {
  const [clientes, setClientes] = useState([]);
  const [cargandoClientes, setCargandoClientes] = useState(true);
  const [texto, setTexto] = useState('');
  const [cliente, setCliente] = useState(null);
  /* Sí es editable: aquí es donde se elige para qué año se crea el estudio (puede ser
     el de la empresa que ya tiene uno y hace falta el siguiente, o uno atrasado). Lo
     que se corrigió fue el valor con el que arranca: año actual - 1, porque un
     estudio se prepara el año siguiente al que cubre y dejarlo en el año en curso era
     lo que llevaba a crear estudios marcados con un año que no era el que declaran. */
  const [anio, setAnio] = useState(new Date().getFullYear() - 1);
  const [altaAbierta, setAltaAbierta] = useState(false);
  const [altaCampos, setAltaCampos] = useState({ nit: '', razonSocial: '', ciiu: '', objeto: '', representante: '', actividadEspecifica: '' });
  const [altaError, setAltaError] = useState('');
  const [guardandoAlta, setGuardandoAlta] = useState(false);
  const [consulta, setConsulta] = useState(null); // null | 'cargando' | { existe: bool, fila? }
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let vigente = true;
    (async () => {
      try {
        const lista = await listarClientes(usuario);
        if (vigente) setClientes(lista);
      } catch (err) {
        console.error('[busqueda] no se pudo leer el catálogo de clientes', err);
      } finally {
        if (vigente) setCargandoClientes(false);
      }
    })();
    return () => { vigente = false; };
  }, [usuario]);

  useEffect(() => {
    if (!cliente || !anio) { setConsulta(null); return; }
    let vigente = true;
    setConsulta('cargando');
    (async () => {
      try {
        const indice = await buscarEstudioIndice(cliente.nit, anio);
        if (!indice) { if (vigente) setConsulta({ existe: false }); return; }
        const fila = await leerFilaDeUid(indice.uid, indice.estudioId);
        if (vigente) setConsulta({ existe: true, fila: fila || { ...indice, id: indice.estudioId, uid: indice.uid } });
      } catch (err) {
        console.error('[busqueda] no se pudo consultar el índice de estudios', err);
        if (vigente) setConsulta({ existe: false });
      }
    })();
    return () => { vigente = false; };
  }, [cliente, anio]);

  const resultados = filtrarClientes(clientes, texto).slice(0, 20);
  const sinResultados = !cargandoClientes && texto.trim().length > 0 && resultados.length === 0 && !cliente;

  const elegirCliente = (c) => { setCliente(c); setTexto(c.razonSocial); setError(''); };

  const abrirAlta = () => {
    setAltaCampos({ nit: '', razonSocial: texto.trim(), ciiu: '', objeto: '', representante: '', actividadEspecifica: '' });
    setAltaError('');
    setAltaAbierta(true);
  };

  const confirmarAlta = async () => {
    const nit = String(altaCampos.nit || '').replace(/\D/g, '');
    const razonSocial = altaCampos.razonSocial.trim();
    if (nit.length < 5) { setAltaError('El NIT debe tener al menos 5 dígitos.'); return; }
    if (!razonSocial) { setAltaError('La razón social es obligatoria.'); return; }
    setGuardandoAlta(true);
    setAltaError('');
    try {
      const nitGuardado = await guardarCliente({
        nit, ent: razonSocial, ciiu: altaCampos.ciiu, objeto: altaCampos.objeto,
        representante: altaCampos.representante, actividad_especifica: altaCampos.actividadEspecifica,
      }, usuario);
      if (!nitGuardado) { setAltaError('No se pudo guardar el cliente.'); return; }
      const nuevo = {
        nit: nitGuardado, razonSocial, ciiu: altaCampos.ciiu, objeto: altaCampos.objeto,
        representante: altaCampos.representante, actividadEspecifica: altaCampos.actividadEspecifica,
      };
      setClientes((prev) => [...prev, nuevo]);
      setAltaAbierta(false);
      elegirCliente(nuevo);
    } catch (err) {
      console.error('[busqueda] no se pudo dar de alta el cliente', err);
      setAltaError((err && err.message) || 'No se pudo guardar el cliente.');
    } finally {
      setGuardandoAlta(false);
    }
  };

  const crear = async () => {
    if (!cliente || !anio) return;
    setCreando(true);
    setError('');
    try {
      let heredado = {};
      const indicePrevio = await buscarEstudioIndice(cliente.nit, anio - 1);
      if (indicePrevio) {
        const previo = await leerEstudioCompartido(indicePrevio.uid, indicePrevio.estudioId, usuario);
        if (previo) heredado = heredarDeAnioAnterior(previo.datos);
      }
      const ok = await onCrear({ cliente, anio, heredado });
      if (ok === false) setError('Ya existe un estudio de esta empresa para ese año: ábrelo en vez de crear uno nuevo.');
    } catch (err) {
      console.error('[busqueda] no se pudo crear el estudio', err);
      setError((err && err.message) || 'No se pudo crear el estudio.');
    } finally {
      setCreando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={alCerrar}>
      <div
        className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-xl w-full max-w-lg max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-zinc-200 dark:border-zinc-800">
          <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">Nuevo estudio</h3>
          <button onClick={alCerrar} className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 p-1" type="button">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          <div>
            <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-400 mb-1">Empresa</label>
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-zinc-400" />
              <input
                type="text"
                placeholder="Buscar por razón social o NIT..."
                value={texto}
                onChange={(e) => { setTexto(e.target.value); setCliente(null); setConsulta(null); }}
                className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#0FA3A1]/50 focus:border-[#0FA3A1] text-zinc-950 dark:text-zinc-100"
              />
            </div>

            {texto.trim().length > 0 && !cliente && (
              <ul className="mt-2 max-h-40 overflow-y-auto border border-zinc-200 dark:border-zinc-800 rounded-lg divide-y divide-zinc-100 dark:divide-zinc-800">
                {resultados.map((c) => (
                  <li key={c.nit}>
                    <button
                      type="button"
                      onClick={() => elegirCliente(c)}
                      className="w-full text-left px-3 py-2 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-900/60"
                    >
                      <span className="font-medium text-zinc-900 dark:text-zinc-100">{c.razonSocial}</span>
                      <span className="text-xs text-zinc-500 ml-2">NIT {c.nit}</span>
                    </button>
                  </li>
                ))}
                {sinResultados && (
                  <li className="px-3 py-2 text-sm text-zinc-500">
                    No se encontró ninguna empresa con ese nombre o NIT.
                  </li>
                )}
              </ul>
            )}

            {sinResultados && !altaAbierta && (
              <button
                type="button"
                onClick={abrirAlta}
                className="mt-2 text-xs font-semibold text-[#0B7C7A] hover:underline flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Dar de alta «{texto.trim()}» como empresa nueva
              </button>
            )}
          </div>

          {altaAbierta && (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-lg p-3 space-y-2">
              <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Datos de la empresa nueva</p>
              <input
                type="text" placeholder="NIT (solo números)"
                value={altaCampos.nit}
                onChange={(e) => setAltaCampos((p) => ({ ...p, nit: e.target.value }))}
                className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-1.5 text-sm text-zinc-950 dark:text-zinc-100"
              />
              <input
                type="text" placeholder="Razón social"
                value={altaCampos.razonSocial}
                onChange={(e) => setAltaCampos((p) => ({ ...p, razonSocial: e.target.value }))}
                className="w-full bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-1.5 text-sm text-zinc-950 dark:text-zinc-100"
              />
              {altaError && <p className="text-xs text-rose-600">{altaError}</p>}
              <div className="flex gap-2 justify-end">
                <button type="button" onClick={() => setAltaAbierta(false)} className="text-xs px-3 py-1.5 rounded-lg text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900">
                  Cancelar
                </button>
                <button
                  type="button" onClick={confirmarAlta} disabled={guardandoAlta}
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#0FA3A1] hover:bg-[#0B7C7A] text-white disabled:opacity-50"
                >
                  {guardandoAlta ? 'Guardando…' : 'Guardar empresa'}
                </button>
              </div>
            </div>
          )}

          {cliente && (
            <div className="space-y-3">
              <div className="flex items-center justify-between bg-zinc-50 dark:bg-zinc-900/40 rounded-lg px-3 py-2">
                <div>
                  <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{cliente.razonSocial}</p>
                  <p className="text-xs text-zinc-500">NIT {cliente.nit}</p>
                </div>
                <button type="button" onClick={() => { setCliente(null); setTexto(''); }} className="text-xs text-zinc-500 hover:underline">
                  Cambiar
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-600 dark:text-zinc-400 mb-1">Año gravable</label>
                <input
                  type="number"
                  value={anio}
                  onChange={(e) => setAnio(Number(e.target.value) || '')}
                  className="w-32 bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-1.5 text-sm text-zinc-950 dark:text-zinc-100"
                />
              </div>

              {consulta === 'cargando' && (
                <p className="text-xs text-zinc-500 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Consultando…</p>
              )}

              {consulta && consulta.existe && (
                <div className="border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/20 rounded-lg p-3 space-y-2">
                  <p className="text-xs text-amber-800 dark:text-amber-300">
                    Ya existe un estudio de esta empresa para {anio}
                    {consulta.fila && consulta.fila.actualizadoPorNombre ? ` — última edición de ${consulta.fila.actualizadoPorNombre}` : ''}.
                  </p>
                  <button
                    type="button"
                    onClick={() => onAbrir(consulta.fila)}
                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#0FA3A1] hover:bg-[#0B7C7A] text-white"
                  >
                    <FolderOpen className="w-3.5 h-3.5" /> Abrir estudio existente
                  </button>
                </div>
              )}

              {consulta && consulta.existe === false && (
                <button
                  type="button"
                  onClick={crear}
                  disabled={creando}
                  className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#0FA3A1] hover:bg-[#0B7C7A] text-white disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" /> {creando ? 'Creando…' : 'Crear nuevo estudio'}
                </button>
              )}

              {error && <p className="text-xs text-rose-600">{error}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
