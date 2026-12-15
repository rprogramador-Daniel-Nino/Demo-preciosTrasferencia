import React, { useState } from 'react';
import { Search, Plus, FileText, Calendar, Sparkles } from 'lucide-react';
import { fmt } from '../utils/calculations';
import BandejaEstudios from './BandejaEstudios';

/* El índice de estudios llega por props desde App: ahora vive en Firestore y lo
   comparte el equipo, así que el tablero ya no lo arma leyendo localStorage. La
   recarga después de duplicar también la hace App, que es quien conoce el resultado
   de la escritura remota.

   Sin "Compartidos conmigo" ni modal de borrado (2026-12-14, "estudios
   compartidos"): el acceso ya no es por invitación —todo miembro del equipo entra a
   todos los estudios igual, así que no hay una lista aparte de "lo que me
   compartieron"— y borrar quedó cerrado para todos en `firestore.rules`
   (`allow delete: if false`), así que ya no hay botón que ofrecer. */
export default function Dashboard({ indice = [], onAbrir, abrirBusqueda, duplicateStudy, miUid }) {
  const [search, setSearch] = useState('');
  const [soloMios, setSoloMios] = useState(false);

  const studies = [...indice].sort((a, b) => (b.updated || 0) - (a.updated || 0));

  const filteredStudies = studies
    .filter(s => !soloMios || s.uid === miUid)
    .filter(s =>
      String(s.ent || '').toLowerCase().includes(search.toLowerCase()) ||
      String(s.nit || '').toLowerCase().includes(search.toLowerCase()) ||
      String(s.anio || '').includes(search)
    );

  /* La bandeja general no filtra por tipo: un estudio de préstamo o segmentación
     aparece ahí Y en su propia bandeja, no en una sola. */
  const prestamoStudies = filteredStudies.filter(s => (s.tipoEstudio || 'estandar') === 'prestamo');
  const segmentacionStudies = filteredStudies.filter(s => (s.tipoEstudio || 'estandar') === 'segmentacion');

  const totalMonto = filteredStudies.reduce((acc, curr) => acc + (curr.monto || 0), 0);

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">Bandeja de estudios</h1>

        </div>
        <button
          onClick={() => abrirBusqueda()}
          className="flex items-center gap-2 bg-[#0FA3A1] hover:bg-[#0B7C7A] text-white rounded-lg px-4 py-2 text-sm font-semibold transition-colors shadow-sm cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0FA3A1]/50 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#09090b]"
        >
          <Plus className="w-4 h-4" />
          Nuevo Estudio
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Total Estudios</span>
            <FileText className="w-4 h-4 text-[#0FA3A1]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold tracking-tight">{filteredStudies.length}</span>
            <span className="text-xs text-zinc-500">Registrados</span>
          </div>
        </div>

        <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Monto Analizado</span>
            <Sparkles className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight">COP {fmt(totalMonto)}</span>
          </div>
        </div>

        <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Última Modificación</span>
            <Calendar className="w-4 h-4 text-[#0FA3A1]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
              {filteredStudies.length > 0 ? new Date(filteredStudies[0].updated).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'N/A'}
            </span>
          </div>
        </div>
      </div>

      {/* Buscador único: filtra las 3 bandejas de abajo a la vez. */}
      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 shadow-sm">
        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 absolute left-3 top-3 text-zinc-400" />
          <input
            type="text"
            placeholder="Buscar por Empresa, NIT o Año..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-[#ffffff] dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-[8px] pl-9 pr-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-[#0FA3A1]/50 focus:border-[#0FA3A1] text-zinc-950 dark:text-zinc-100 transition-all"
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400 mt-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={soloMios}
            onChange={(e) => setSoloMios(e.target.checked)}
            className="rounded border-zinc-300 dark:border-zinc-700 text-[#0FA3A1] focus:ring-[#0FA3A1]/50"
          />
          Solo mis estudios
        </label>
      </div>

      <BandejaEstudios
        titulo="Todos los estudios"
        estudios={filteredStudies}
        abiertoPorDefecto={true}
        onAbrir={onAbrir}
        miUid={miUid}
        duplicateStudy={duplicateStudy}
      />

      <BandejaEstudios
        titulo="Préstamo"
        estudios={prestamoStudies}
        abiertoPorDefecto={false}
        onAbrir={onAbrir}
        miUid={miUid}
        duplicateStudy={duplicateStudy}
      />
      <BandejaEstudios
        titulo="Segmentación"
        estudios={segmentacionStudies}
        abiertoPorDefecto={false}
        onAbrir={onAbrir}
        miUid={miUid}
        duplicateStudy={duplicateStudy}
      />
    </div>
  );
}
