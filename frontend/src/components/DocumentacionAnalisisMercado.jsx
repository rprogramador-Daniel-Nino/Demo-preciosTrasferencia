import React, { useState } from 'react';
import { BookOpen, FileUp } from 'lucide-react';
import { parsePriorStudyFile } from '../services/priorStudyParser';

/* Punto de ingesta propio de préstamo para el mismo documento que en el motor de
   márgenes alimenta el banner "Documentación Comprobatoria del Año Anterior": mismo
   parser, sin la parte de continuidad de comparables ni el catálogo compartido, que
   aquí no aplican. La actividad económica y el vinculado que trae ese documento SÍ
   hacen falta en un estudio de préstamo — alimentan el apartado sectorial (III.C,
   `analisisMercado.js`) igual que en cualquier otro tipo de estudio, y `actividad_especifica`
   es además obligatoria para avanzar de etapa (`CAMPOS_OBLIGATORIOS_MOTOR_COMPARABLES`,
   ver `flujoEstudio.js`). Extraído de `PrestamoTasas.jsx` para poder intercalar el panel
   de "Actividad Económica Detectada" entre este panel y el de "Comparabilidad de tasas". */
export default function DocumentacionAnalisisMercado({ updateStudy }) {
  const [cargandoInformeAnterior, setCargandoInformeAnterior] = useState(false);
  const [mensajeInformeAnterior, setMensajeInformeAnterior] = useState('');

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

  return (
    <div className="p-6 space-y-3">
      <div className="flex items-center gap-2">
        <BookOpen className="w-5 h-5 text-[#0FA3A1]" />
        <h3 className="text-sm font-bold text-zinc-950 dark:text-zinc-50">
          Documentación para el análisis de mercado
        </h3>
      </div>
      {/* Explicación de 10 palabras: qué gana el analista con esta sección, no cómo
          funciona por dentro. */}
      <p className="text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
        Detecta automáticamente actividad económica y vinculado del informe anterior.
      </p>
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
  );
}
