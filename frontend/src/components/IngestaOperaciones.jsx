import React, { useState } from 'react';
import { FileSpreadsheet, CheckCircle2, Loader2, FileCheck, Building2, Globe, DollarSign, AlertTriangle, Info, Trash2 } from 'lucide-react';
import { fmt, montoOperacion } from '../utils/calculations';
import { parseExcelOperations } from '../services/excelOperationsParser';
import { avisoIdentificacionVinculado } from '../services/cotejoVinculado';
import {
  umbralOperacionAdicional, tieneOperacionAdicional, montoOperacionAdicional,
} from '../services/tablasOperaciones';
import { evaluarSeleccionPorUmbral } from '../services/seleccionOperacionUmbral';
import { operacionesPrestamoCompleto } from '../services/flujoEstudio';
import { direccionPrestamoEstudio, textoDireccionPrestamo } from '../services/tablasPrestamos';

export default function IngestaOperaciones({ study, updateStudy, mostrarErrores }) {
  const [loadingExcel, setLoadingExcel] = useState(false);
  const [excelMsg, setExcelMsg] = useState(null);
  const [fileName, setFileName] = useState('');

  const actualizarPrestamo = (indice, campo, valor) => {
    const prestamos = study.prestamos.map((p, i) => (i === indice ? { ...p, [campo]: valor } : p));
    updateStudy({ prestamos });
  };

  const agregarPrestamo = () => {
    const nuevo = {
      credito: '', otorga: study.vinc || '', recibe: study.ent || '', fuente: '',
      fechaPacto: '', valorDesembolsoMoneda: 0, moneda: '', numDesembolsos: '',
      fechaDesembolso: '', valorCOPDesembolso: 0, saldoCOP: 0,
      interesesMoneda: 0, interesesCOP: 0, plazo: '', renovado: '', cancelado: '',
      tasaEA: '', tasaPactada: '', periodicidad: '', esParaisoFiscal: false,
    };
    updateStudy({ prestamos: [...(study.prestamos || []), nuevo] });
  };

  const eliminarPrestamo = (indice) => {
    updateStudy({ prestamos: study.prestamos.filter((_, i) => i !== indice) });
  };

  const actualizarMontoOperacion = (valor) => {
    updateStudy({ monto_operacion: valor === '' ? null : Number(valor) });
  };

  const actualizarMontoOperacionAdicional = (valor) => {
    updateStudy({
      operacionAdicional: { ...study.operacionAdicional, monto: valor === '' ? 0 : Number(valor) },
    });
  };

  /* Editable igual que `prestamos` de más abajo: el Excel de operaciones trae esta sección
     tal cual la trajo el archivo, pero el dato puede llegar incompleto o mal leído (p. ej.
     vinculado/país/tipo de operación cortados o el monto en otra unidad) — pedido explícito
     del usuario (2026-12-07) para el estudio de MC Colombia. El monto AGREGADO de la tarjeta
     de arriba (`operacionAdicional.monto`, que decide el umbral) tiene su propio campo
     editable y no se toca aquí a propósito: mismo criterio de responsabilidad única que ya
     tenía ese campo frente a `filas` (ver `montoOperacionAdicional` en tablasOperaciones.js). */
  const actualizarFilaOperacionAdicional = (indice, campo, valor) => {
    const filas = study.operacionAdicional.filas.map((f, i) => (i === indice ? { ...f, [campo]: valor } : f));
    updateStudy({ operacionAdicional: { ...study.operacionAdicional, filas } });
  };

  const eliminarFilaOperacionAdicional = (indice) => {
    const filas = study.operacionAdicional.filas.filter((_, i) => i !== indice);
    updateStudy({ operacionAdicional: { ...study.operacionAdicional, filas } });
  };

  const handleExcelUpload = async (file) => {
    if (!file) return;
    setLoadingExcel(true);
    setFileName(file.name);
    setExcelMsg({ tipo: 'alerta', titulo: 'Analizando Excel de Operaciones con Vinculados...', avisos: [] });
    
    try {
      const res = await parseExcelOperations(file);
      if (res && res.vinc && (res.monto || res.t_s)) {
        const valMonto = res.monto || res.t_s;

        /* El archivo puede traer, para el mismo vinculado, un tipo de operación de
           ingreso Y uno o varios de egreso (p. ej. un ingreso pequeño por arrendamientos
           junto a un egreso grande por servicios). `res.vinc`/`res.monto` siguen con la
           prioridad fija de `parseExcelOperations` (ingreso gana si existe), que no es
           el criterio correcto: lo que decide si una operación entra al Informe Local es
           si supera los 45.000 UVT del año gravable (10.000 UVT con paraísos fiscales,
           art. 260-5 E.T. y Decreto 2120 de 2017), sin importar si es ingreso o egreso.
           No aplica a préstamo: ese tipo de estudio ignora `vinc_tipo` a propósito
           (`conceptoDeOperacion`) y ya filtra su propia contraparte más arriba. */
        const seleccionUmbral = study.tipo_estudio === 'prestamo'
          ? null
          : evaluarSeleccionPorUmbral({
            candidatas: res.operacionesCandidatas,
            anio: study.anio,
            actual: { clase: res.egreso ? 'egreso' : 'ingreso', tipo: res.vinc_tipo },
          });
        const operacionElegida = seleccionUmbral && seleccionUmbral.operacion;

        const vinc = operacionElegida ? operacionElegida.vinc : res.vinc;
        const vinc_id = operacionElegida ? operacionElegida.vinc_id : res.vinc_id;
        const pais_vinc = operacionElegida ? operacionElegida.pais : res.pais_vinc;
        const vinc_tipo = operacionElegida ? operacionElegida.tipo : res.vinc_tipo;
        const monto = operacionElegida ? operacionElegida.monto : valMonto;
        const egreso = operacionElegida ? operacionElegida.clase === 'egreso' : (res.egreso || false);

        updateStudy({
          vinc,
          vinc_id,
          pais_vinc,
          vinc_tipo,
          monto,
          monto_operacion: monto,
          egreso,
          /* La sección «4. Información adicional» del formato (códigos DIAN 61 a 63). Se
             guarda tal como vino, supere o no el umbral: el dato está en el archivo del
             contribuyente y quien revise el estudio tiene que poder verlo. Quién decide si
             llega al informe es `tieneOperacionAdicional`, no esta pantalla.
             Se escribe siempre —también cuando es `null`— para que cargar un archivo sin la
             sección borre la del archivo anterior en vez de dejarla pegada al estudio. */
          operacionAdicional: res.operacionAdicional || null,
          /* Todos los tipos de operación que superan el umbral (45.000/10.000 UVT), de
             ingreso y de egreso juntos — no solo la principal. `filasOperacionesDeIngreso`
             (tablasOperaciones.js) los publica TODOS en la Tabla 1 cuando hay más de uno;
             con 0 o 1 no cambia nada (esa tabla sigue leyendo los campos editables de
             arriba). Se escribe siempre —también `null`— por lo mismo que
             `operacionAdicional`: que un Excel nuevo sin varios calificantes borre los de
             la carga anterior. No aplica a préstamo, que es monotemático por diseño. */
          operacionesUmbral: (study.tipo_estudio !== 'prestamo' && seleccionUmbral)
            ? seleccionUmbral.calificantes
            : null,
          /* Solo para estudios de tipo préstamo: el parser lee la hoja de préstamos sin
             importar el tipo de estudio, pero guardarla siempre expondría datos de
             préstamo en un estudio estándar que nunca los va a usar. `res.prestamos || null`
             y no condicionar el spread entero: así un Excel nuevo sin la hoja borra los
             préstamos de una carga anterior, igual que ya hace `operacionAdicional`. */
          ...(study.tipo_estudio === 'prestamo' ? { prestamos: res.prestamos || null } : {}),
        });
        const avisos = [];
        /* Con varias contrapartes el total es la suma de todas y el estudio se queda
           con la primera. Decirlo aquí es lo que evita que el informe declare ante la
           DIAN una operación con un vinculado que no es el único. */
        if (res.contrapartes > 1) {
          avisos.push({
            nivel: 'alerta',
            texto: `el archivo trae ${res.contrapartes} contrapartes distintas y el estudio guarda una sola ` +
              `(${vinc}): revise el vinculado y el monto antes de generar el informe`,
          });
        }
        /* Misma razón social con varios NIT entre secciones. El estudio guarda un solo
           `vinc_id`, así que sin este aviso el informe se va con la identificación de la
           primera fila y la diferencia con el resto del archivo no la ve nadie. */
        (res.idsDivergentes || []).forEach(d => {
          avisos.push({
            nivel: 'alerta',
            texto: `«${d.vinculado}» aparece en el archivo con ${d.ids.length} identificaciones distintas ` +
              `(${d.ids.join(', ')}): verifique cuál corresponde al vinculado del informe`,
          });
        });
        /* Los egresos son de otro formato (1001) y por eso `rows`/`monto` no los suma,
           pero callarlo hacía que el usuario viera un total menor al del archivo sin
           explicación. No se muestra cuando la selección por umbral de abajo ya corrigió
           el estudio a una operación de egreso: ahí el egreso no se descartó, se usó. */
        const egresos = res.egresosDescartados;
        if (egresos && egresos.filas > 0 && egreso !== true) {
          avisos.push({
            nivel: 'alerta',
            texto: `se descartaron ${egresos.filas} ${egresos.filas === 1 ? 'operación' : 'operaciones'} de egreso ` +
              `por COP $ ${fmt(egresos.monto)}: el estudio solo suma las operaciones de ingreso`,
          });
        }
        /* El umbral de 45.000/10.000 UVT decide cuál tipo de operación va al Informe
           Local, sin importar si es ingreso o egreso (ver comentario de más arriba). */
        if (seleccionUmbral && seleccionUmbral.aviso) {
          /* `aviso` trae su propio «⚠ » inicial (ver seleccionOperacionUmbral.js): se
             recorta aquí, en la capa de presentación, para no duplicar el símbolo junto
             al icono que ahora pinta el render según `nivel`. El servicio no cambia —
             sigue siendo el texto que usan sus propias pruebas. */
          avisos.push({ nivel: 'alerta', texto: seleccionUmbral.aviso.replace(/^⚠\s*/, '') });
        }
        /* El parser ya no rellena el tipo con «Otros servicios (07)» cuando el archivo no
           lo trae, así que aquí puede llegar vacío. Decirlo es la mitad del trabajo: la
           Tabla 1 del informe saldrá con el concepto en blanco y hay que completarlo. */
        if (!vinc_tipo) {
          avisos.push({
            nivel: 'alerta',
            texto: 'el archivo no trae el tipo de operación (columna «Tipo de operación»): ' +
              'el concepto de la Tabla 1 saldrá en blanco, complételo antes de radicar',
          });
        }
        /* «4. Información adicional»: préstamos, reintegros y operaciones a nombre de
           vinculados que no se reflejan en el Estado de Resultados. No entran en el monto
           analizado ni sustentan el rango, pero por encima del umbral hay que declararlas en
           su propia tabla. Se avisa en los dos sentidos: cuando entra, para que se revise; y
           cuando se leyó pero no llega al umbral, para que nadie la busque en el informe. */
        const ad = res.operacionAdicional;
        if (ad && ad.monto > umbralOperacionAdicional(study.anio)) {
          avisos.push({
            nivel: 'info',
            texto: `el archivo trae información adicional (códigos 61 a 63) por COP $ ${fmt(ad.monto)} ` +
              `en ${ad.filas.length} ${ad.filas.length === 1 ? 'operación' : 'operaciones'}: ` +
              'supera el umbral, así que se publicará en la tabla «Operación adicional ' +
              'Transacciones Intercompañía»',
          });
        } else if (ad) {
          avisos.push({
            nivel: 'info',
            texto: `el archivo trae información adicional por COP $ ${fmt(ad.monto)}, que no supera ` +
              `los COP $ ${fmt(umbralOperacionAdicional(study.anio))}: no se publica en el informe`,
          });
        }
        /* Aviso propio de estudios de préstamo: el parser ya leyó la hoja (o no la
           encontró) sin importar el tipo de estudio; aquí es donde se le dice al analista
           qué significa eso para SU estudio. */
        if (study.tipo_estudio === 'prestamo') {
          if (res.prestamos && res.prestamos.length) {
            avisos.push({
              nivel: 'info',
              texto: `se detectaron ${res.prestamos.length} ${res.prestamos.length === 1 ? 'operación' : 'operaciones'} ` +
                `de préstamo con ${res.prestamos[0].otorga || res.prestamos[0].recibe || 'el vinculado'}`,
            });
          } else {
            avisos.push({
              nivel: 'alerta',
              texto: 'no se encontró la hoja de préstamos en este Excel (se esperaba un nombre que ' +
                'contenga «préstamo»): verifique el archivo o ingrese los datos manualmente',
            });
          }
        }
        const concepto = vinc_tipo || 'sin tipo de operación';
        setExcelMsg({ tipo: 'exito', titulo: `Operaciones procesadas con éxito: ${concepto} por COP $ ${fmt(monto)}`, avisos });
      } else if (study.tipo_estudio === 'prestamo' && res && res.prestamos && res.prestamos.length) {
        /* Excel de un estudio préstamo con solo la hoja de desembolsos, sin una operación de
           vinculados en la hoja genérica (p. ej. los intereses del préstamo todavía no se
           registraron ahí). Desde que la Tarea 4 excluyó las hojas de préstamo del barrido
           genérico, este archivo nunca va a llenar `res.vinc`/`res.monto` y cae aquí en vez
           de en el `if` de arriba. Los préstamos sí se guardan —no caen en el mensaje
           genérico de "no se encontraron las hojas", que sería falso: sí se encontraron. */
        updateStudy({ prestamos: res.prestamos });
        setExcelMsg({
          tipo: 'exito',
          titulo: `Se detectaron ${res.prestamos.length} ${res.prestamos.length === 1 ? 'operación' : 'operaciones'} de préstamo ` +
            `con ${res.prestamos[0].otorga || res.prestamos[0].recibe || 'el vinculado'}. ` +
            'No se encontró una operación de vinculados en la hoja genérica del Excel — verifique si el archivo debía traer también los intereses.',
          avisos: [],
        });
      } else {
        setExcelMsg({
          tipo: 'alerta',
          titulo: 'No se encontraron las hojas u operaciones esperadas en este Excel. Verifique la estructura o ingrese los datos manualmente.',
          avisos: [],
        });
      }
    } catch (err) {
      console.error("Error al procesar el Excel de operaciones:", err);
      setExcelMsg({
        tipo: 'alerta',
        titulo: 'No se pudo procesar el archivo Excel. Verifique la estructura de las hojas.',
        avisos: [],
      });
    } finally {
      setLoadingExcel(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm flex flex-col md:flex-row gap-4 items-start md:items-center justify-between">
        <div>
          <h2 className="text-lg font-bold text-zinc-950 dark:text-zinc-50">2. Ingesta de Cifras y Operaciones con Vinculados</h2>
          <p className="text-xs text-zinc-500">Cargue el archivo Excel de operaciones del año gravable para extraer montos y contrapartes.</p>
          {/* Solo en estudios de tipo préstamo esta etapa exige la hoja de préstamos para
              poder confirmarla y avanzar (ver `operacionesPrestamoCompleto` en
              flujoEstudio.js y el botón "Confirmar etapa" en App.jsx). En estándar y
              segmentación esta etapa nunca exigió nada, así que aquí no se muestra nada. */}
          {study.tipo_estudio === 'prestamo' && (() => {
            const { ok: operacionesOk } = operacionesPrestamoCompleto(study);
            const marcar = mostrarErrores && !operacionesOk;
            return (
              <p className={`text-xs font-semibold mt-1 ${
                operacionesOk
                  ? 'text-emerald-600 dark:text-emerald-500'
                  : marcar ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-500'
              }`}>
                Datos de préstamo* — obligatorios para avanzar a la siguiente etapa
              </p>
            );
          })()}
        </div>
        {fileName && (
          <span className="text-xs bg-[#0FA3A1]/10 text-[#0FA3A1] font-semibold px-3 py-1.5 rounded-full flex items-center gap-1.5">
            <FileCheck className="w-4 h-4" />
            {fileName}
          </span>
        )}
      </div>

      {/* Recuadro de Carga de Archivo */}
      <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-4">
        <div className={`border-2 border-dashed rounded-xl p-6 flex flex-col items-center justify-center text-center hover:border-[#0FA3A1] focus-within:border-[#0FA3A1] focus-within:ring-2 focus-within:ring-[#0FA3A1]/30 transition-colors relative cursor-pointer bg-zinc-50/50 dark:bg-zinc-900/30 ${
          mostrarErrores && study.tipo_estudio === 'prestamo' && !operacionesPrestamoCompleto(study).ok
            ? 'border-rose-400 dark:border-rose-700'
            : 'border-zinc-200 dark:border-zinc-800'
        }`}>
          <input
            type="file"
            accept=".xlsx,.xlsm,.xlsb,.xls,.xltx,.xltm,.xlt,.ods,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroEnabled.12,application/vnd.ms-excel"
            disabled={loadingExcel}
            onChange={(e) => {
              if (e.target.files[0]) {
                handleExcelUpload(e.target.files[0]);
              }
            }}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
          {loadingExcel ? (
            <div className="flex flex-col items-center gap-2 py-4">
              <div className="p-3 rounded-full bg-[#0FA3A1]/10">
                <Loader2 className="w-10 h-10 text-[#0FA3A1] animate-spin" />
              </div>
              <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-300">Procesando hojas de operaciones...</span>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 py-4">
              <div className="p-3 rounded-full bg-[#0FA3A1]/10">
                <FileSpreadsheet className="w-10 h-10 text-[#0FA3A1]" />
              </div>
              <div>
                <span className="text-sm text-zinc-800 dark:text-zinc-200 font-bold block">
                  Seleccionar o arrastrar archivo Excel de Operaciones PT (.xlsx, .xlsm, .xlsb, .xls)
                </span>
                <span className="text-xs text-zinc-400">Ejemplo: <code>Información Operaciones PT 2025-2 modificado cr.xlsx</code></span>
              </div>
            </div>
          )}
        </div>

        {excelMsg && (
          <div className={`p-4 rounded-xl text-xs space-y-2 ${
            excelMsg.tipo === 'exito'
              ? 'bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/20 border border-rose-200 text-rose-800 dark:text-rose-300'
          }`}>
            <div className="flex gap-2 items-center">
              {excelMsg.tipo === 'exito'
                ? <CheckCircle2 className="w-5 h-5 text-emerald-500 flex-shrink-0" />
                : <AlertTriangle className="w-5 h-5 text-rose-500 flex-shrink-0" />}
              <span className="font-medium text-sm">{excelMsg.titulo}</span>
            </div>
            {excelMsg.avisos.length > 0 && (
              <ul className="space-y-1.5 pl-7">
                {excelMsg.avisos.map((a, i) => (
                  <li key={i} className={`flex gap-1.5 items-start ${
                    a.nivel === 'alerta' ? 'text-amber-700 dark:text-amber-500' : 'text-zinc-600 dark:text-zinc-400'
                  }`}>
                    {a.nivel === 'alerta'
                      ? <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                      : <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />}
                    <span>{a.texto}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* El cotejo contra el informe del año anterior va aparte del mensaje de la carga:
          el estudio anterior se ingiere en el paso 4, después de este, así que cuando
          llega ya no hay mensaje de carga donde colgarlo. Como se calcula del estudio,
          aparece en cuanto el dato existe y sigue visible al volver a este paso. */}
      {avisoIdentificacionVinculado(study) && (
        <div className="p-4 rounded-xl text-xs flex gap-2 items-start bg-amber-50 dark:bg-amber-950/20 border border-amber-200 text-amber-800 dark:text-amber-300">
          <AlertTriangle className="w-5 h-5 flex-shrink-0" />
          <span className="font-medium text-sm">{avisoIdentificacionVinculado(study)}</span>
        </div>
      )}

      {/* Tarjeta Detallada de Operación Extraída. La condición no puede ser solo
          `study.vinc_tipo`: desde que el parser dejó de inventarlo, un archivo sin la
          columna «Tipo de operación» escondía la tarjeta entera —vinculado, país y monto
          incluidos— justo cuando hay más que revisar. */}
      {(study.vinc_tipo || study.vinc || montoOperacion(study) !== null || study.operacionAdicional) && (
        <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-4">
          <h3 className="text-md font-bold text-zinc-900 dark:text-zinc-50 border-b border-zinc-100 dark:border-zinc-800 pb-2">
            Resumen de Operación Extraída
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 space-y-1">
              <span className="text-xs text-zinc-500 font-semibold uppercase tracking-wider block">Concepto de Operación</span>
              <input
                type="text"
                value={study.vinc_tipo || ''}
                onChange={(e) => updateStudy({ vinc_tipo: e.target.value })}
                className="w-full bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-base font-bold text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
              />
            </div>

            <div className="p-4 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/10 border border-emerald-200 dark:border-emerald-900/30 space-y-1">
              <span className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold uppercase tracking-wider block"><DollarSign className="w-3.5 h-3.5 inline mr-1" />Monto Total Transaccionado</span>
              {/* El monto de la operación, no `t_s`: este paso escribe `monto` y
                  `monto_operacion`, y `t_s` son los ingresos operacionales que llegan
                  del estado financiero. Leer t_s aquí mostraba «COP $ 0» justo al lado
                  del mensaje de éxito que sí traía la cifra. Al editar se escribe siempre
                  en `monto_operacion`, que es el campo con prioridad en `montoOperacion()`. */}
              <div className="flex items-center gap-1">
                <span className="text-xl font-bold text-emerald-600 dark:text-emerald-400 font-mono">COP $</span>
                <input
                  type="number"
                  value={montoOperacion(study) ?? ''}
                  onChange={(e) => actualizarMontoOperacion(e.target.value)}
                  className="w-full bg-transparent border border-emerald-200 dark:border-emerald-900/40 rounded px-2 py-1 text-xl font-bold text-emerald-600 dark:text-emerald-400 font-mono focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 space-y-1">
              <span className="text-xs text-zinc-500 font-semibold uppercase tracking-wider block"><Building2 className="w-3.5 h-3.5 inline mr-1" />Compañía Vinculada</span>
              <input
                type="text"
                value={study.vinc || ''}
                onChange={(e) => updateStudy({ vinc: e.target.value })}
                className="w-full bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-base font-bold text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
              />
            </div>

            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 space-y-1">
              <span className="text-xs text-zinc-500 font-semibold uppercase tracking-wider block"><Globe className="w-3.5 h-3.5 inline mr-1" />País e ID Fiscal</span>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={study.pais_vinc || ''}
                  onChange={(e) => updateStudy({ pais_vinc: e.target.value })}
                  placeholder="País"
                  className="w-1/2 bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-base font-bold text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                />
                <input
                  type="text"
                  value={study.vinc_id || ''}
                  onChange={(e) => updateStudy({ vinc_id: e.target.value })}
                  placeholder="ID Fiscal"
                  className="w-1/2 bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-base font-bold text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                />
              </div>
            </div>

            {/* El monto de la sección «4. Información adicional» del formato, en el resumen y
                no solo en la tarjeta de detalle de abajo. Va aquí porque este recuadro lee del
                ESTUDIO y sobrevive a salir del paso y volver, mientras el mensaje de carga es
                estado del componente y se pierde. Sin esto, el caso en que más falta saber la
                cifra —la sección existe, no llega al umbral y por eso la tabla se borra del
                informe— era justo el que no la mostraba.

                Ámbar y no verde: no es el monto analizado. La leyenda dice cuál de las dos
                cosas va a pasar en el informe, que es lo que el usuario necesita antes de
                generar. */}
            {study.operacionAdicional && (
              <div className="md:col-span-2 p-4 rounded-xl bg-amber-50/50 dark:bg-amber-950/10 border border-amber-200 dark:border-amber-900/30 space-y-1">
                <span className="text-xs text-amber-700 dark:text-amber-500 font-semibold uppercase tracking-wider block">
                  Monto de Operación · Información Adicional (códigos 61 a 63)
                </span>
                <div className="flex items-center gap-1">
                  <span className="text-xl font-bold text-amber-700 dark:text-amber-500 font-mono">COP $</span>
                  <input
                    type="number"
                    value={montoOperacionAdicional(study) ?? ''}
                    onChange={(e) => actualizarMontoOperacionAdicional(e.target.value)}
                    className="w-full bg-transparent border border-amber-200 dark:border-amber-900/40 rounded px-2 py-1 text-xl font-bold text-amber-700 dark:text-amber-500 font-mono focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <span className="text-xs text-zinc-500 block">
                  {tieneOperacionAdicional(study)
                    ? `Supera el umbral de 45.000 UVT (COP $ ${fmt(umbralOperacionAdicional(study.anio))}): se declara en la tabla «Operación adicional Transacciones Intercompañía» del informe.`
                    : `No supera el umbral de 45.000 UVT (COP $ ${fmt(umbralOperacionAdicional(study.anio))}): esa tabla se elimina del informe.`}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Operación adicional — sección «4. Información adicional» del formato (códigos DIAN
          61 a 63: préstamos, reintegros y operaciones a nombre de vinculados que no se
          reflejan en el Estado de Resultados).

          Se dibuja siempre que el formato TRAIGA la sección, supere o no el umbral. Antes
          solo aparecía por encima, con el criterio de que enseñar una tarjeta de algo que no
          va a salir en el informe hace esperarlo ahí. Pero el monto se leyó del archivo y es
          un dato del estudio: esconderlo dejaba la cifra viva solo en el mensaje de carga,
          que es estado del componente y se pierde al salir del paso y volver. Y desde que la
          tabla se ELIMINA del informe cuando no llega al umbral, saber por qué desapareció
          importa más, no menos. Lo que hace el trabajo de no crear expectativa es la
          leyenda, que dice explícitamente cuál de las dos cosas va a pasar. */}
      {study.operacionAdicional && (
        <div className="bg-white dark:bg-[#0c0c0f] border border-amber-200 dark:border-amber-900/40 rounded-xl p-6 shadow-sm space-y-4">
          <div className="flex items-start gap-2 border-b border-zinc-100 dark:border-zinc-800 pb-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-500 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-md font-bold text-zinc-900 dark:text-zinc-50">
                Operación Adicional Detectada
              </h3>
              <p className="text-xs text-zinc-500">
                Información adicional del formato (códigos 61 a 63) por COP $ {fmt(montoOperacionAdicional(study))}
                {tieneOperacionAdicional(study)
                  ? `, que supera los COP $ ${fmt(umbralOperacionAdicional(study.anio))}. Se publicará en la tabla «Operación adicional Transacciones Intercompañía».`
                  : `, que no supera los COP $ ${fmt(umbralOperacionAdicional(study.anio))}. No se publica en el informe, y la tabla que traiga la plantilla se elimina.`}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-zinc-500 uppercase tracking-wider text-left">
                  <th className="py-2 pr-2 font-semibold">Compañía vinculada</th>
                  <th className="py-2 pr-2 font-semibold">País</th>
                  <th className="py-2 pr-2 font-semibold">Tipo de operación</th>
                  <th className="py-2 pr-2 font-semibold text-right">Monto en pesos</th>
                  <th className="py-2 font-semibold text-center">Quitar</th>
                </tr>
              </thead>
              <tbody>
                {(study.operacionAdicional.filas || []).map((f, i) => (
                  <tr key={i} className="border-t border-zinc-100 dark:border-zinc-800 odd:bg-zinc-50/50 dark:odd:bg-zinc-900/20">
                    <td className="py-1.5 pr-2">
                      <input
                        type="text"
                        value={f.vinculado || ''}
                        onChange={(e) => actualizarFilaOperacionAdicional(i, 'vinculado', e.target.value)}
                        className="w-full min-w-[9rem] bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-xs text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        type="text"
                        value={f.pais || ''}
                        onChange={(e) => actualizarFilaOperacionAdicional(i, 'pais', e.target.value)}
                        className="w-28 bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-xs text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        type="text"
                        value={f.tipo || ''}
                        onChange={(e) => actualizarFilaOperacionAdicional(i, 'tipo', e.target.value)}
                        className="w-full min-w-[9rem] bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-xs text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        type="number"
                        value={f.monto ?? ''}
                        onChange={(e) => actualizarFilaOperacionAdicional(i, 'monto', e.target.value === '' ? null : Number(e.target.value))}
                        className="w-36 bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-xs text-right font-mono text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                      />
                    </td>
                    <td className="py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => eliminarFilaOperacionAdicional(i)}
                        title="Quitar esta operación"
                        className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/20 text-zinc-400 hover:text-red-600 transition-colors focus:outline-none focus:ring-2 focus:ring-[#0FA3A1]/50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* No se suma al monto analizado y eso hay que decirlo aquí: si no, la diferencia
              entre este total y el de arriba parece un error del lector del archivo. */}
          <p className="text-xs text-zinc-500">
            No se suma al monto total transaccionado: son operaciones que no afectan el Estado
            de Resultados, así que no sustentan el rango ni la operación analizada.
          </p>
        </div>
      )}

      {/* Resumen de préstamos con vinculados — solo para estudios de tipo préstamo. Muestra
          las columnas que alimentan la Tabla "Préstamo con su vinculado" del informe
          (ver docs/superpowers/specs/2026-09-24-estudios-prestamo-design.md); el resto de
          columnas que trae la hoja (saldo, intereses, plazo...) ya quedaron guardadas en el
          estudio, pero no hace falta mostrarlas aquí todavía. "Otorga"/"Recibe" son editables
          porque tablasPrestamos.js las usa para identificar el vinculado en el informe: una
          fila agregada a mano sin ellas no podría clasificarse. */}
      {study.tipo_estudio === 'prestamo' && (
        <div className="bg-white dark:bg-[#0c0c0f] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800 pb-2">
            <h3 className="text-md font-bold text-zinc-900 dark:text-zinc-50">
              Operaciones de Préstamo Detectadas
            </h3>
            <button
              type="button"
              onClick={agregarPrestamo}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#0FA3A1]/10 text-[#0FA3A1] hover:bg-[#0FA3A1]/20 transition-colors focus:outline-none focus:ring-2 focus:ring-[#0FA3A1]/50"
            >
              + Agregar préstamo
            </button>
          </div>
          {/* Dirección (activo/pasivo) detectada automáticamente comparando el contribuyente
              contra Otorga/Recibe (direccionPrestamoEstudio, tablasPrestamos.js) — texto de
              solo lectura: no hay nada que seleccionar, ya sale de las columnas de abajo. Si hay
              fila(s) de préstamo pero ninguna coincide con la Razón Social, se avisa en vez de
              quedar en silencio (reportado 2026-12-09: "AUTOLAND S.A.S." vs "Autoland SAS" en el
              Excel — la comparación es sensible a puntuación, no solo a mayúsculas/espacios). */}
          {(() => {
            const direccionDetectada = direccionPrestamoEstudio(study);
            if (direccionDetectada) {
              return <p className="text-xs text-zinc-500">{textoDireccionPrestamo(direccionDetectada)}</p>;
            }
            if (study.prestamos?.length > 0) {
              return (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-800">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-500 shrink-0 mt-0.5" />
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    <span className="font-semibold">Tipo de préstamo: No reconocido.</span> Ni Otorga
                    ni Recibe coinciden con la Razón Social del contribuyente (Datos del
                    Contribuyente) — valide ambos datos, incluida la forma de escribir la razón
                    social (p. ej. &quot;S.A.S.&quot; vs &quot;SAS&quot;).
                  </p>
                </div>
              );
            }
            return null;
          })()}
          {!study.prestamos || !study.prestamos.length ? (
            <p className="text-xs text-zinc-500">
              No hay operaciones de préstamo cargadas todavía. Suba el Excel de operaciones o agregue una fila a mano.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-zinc-500 uppercase tracking-wider text-left">
                    <th className="py-2 pr-2 font-semibold">Otorga</th>
                    <th className="py-2 pr-2 font-semibold">Recibe</th>
                    <th className="py-2 pr-2 font-semibold">Fecha original en la que se pactó</th>
                    <th className="py-2 pr-2 font-semibold text-right">Valor del desembolso</th>
                    <th className="py-2 pr-2 font-semibold">Moneda pactada</th>
                    <th className="py-2 pr-2 font-semibold text-right">Valor en COP en la fecha de desembolso</th>
                    <th className="py-2 pr-2 font-semibold">Tasa EA</th>
                    <th className="py-2 font-semibold text-center">Quitar</th>
                  </tr>
                </thead>
                <tbody>
                  {study.prestamos.map((p, i) => (
                    <tr key={i} className="border-t border-zinc-100 dark:border-zinc-800 odd:bg-zinc-50/50 dark:odd:bg-zinc-900/20">
                      <td className="py-1.5 pr-2">
                        <input
                          type="text"
                          value={p.otorga || ''}
                          onChange={(e) => actualizarPrestamo(i, 'otorga', e.target.value)}
                          className="w-32 bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-xs text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                        />
                      </td>
                      <td className="py-1.5 pr-2">
                        <input
                          type="text"
                          value={p.recibe || ''}
                          onChange={(e) => actualizarPrestamo(i, 'recibe', e.target.value)}
                          className="w-32 bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-xs text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                        />
                      </td>
                      <td className="py-1.5 pr-2">
                        <input
                          type="date"
                          value={p.fechaPacto || ''}
                          onChange={(e) => actualizarPrestamo(i, 'fechaPacto', e.target.value)}
                          className="bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-xs text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                        />
                      </td>
                      <td className="py-1.5 pr-2">
                        <input
                          type="number"
                          value={p.valorDesembolsoMoneda ?? ''}
                          onChange={(e) => actualizarPrestamo(i, 'valorDesembolsoMoneda', e.target.value === '' ? 0 : Number(e.target.value))}
                          className="w-32 bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-xs text-right font-mono text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                        />
                      </td>
                      <td className="py-1.5 pr-2">
                        <input
                          type="text"
                          value={p.moneda || ''}
                          onChange={(e) => actualizarPrestamo(i, 'moneda', e.target.value)}
                          className="w-16 bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-xs text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                        />
                      </td>
                      <td className="py-1.5 pr-2">
                        <input
                          type="number"
                          value={p.valorCOPDesembolso ?? ''}
                          onChange={(e) => actualizarPrestamo(i, 'valorCOPDesembolso', e.target.value === '' ? 0 : Number(e.target.value))}
                          className="w-36 bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-xs text-right font-mono text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                        />
                      </td>
                      <td className="py-1.5 pr-2">
                        <input
                          type="text"
                          value={p.tasaEA || ''}
                          onChange={(e) => actualizarPrestamo(i, 'tasaEA', e.target.value)}
                          className="w-28 bg-transparent border border-zinc-200 dark:border-zinc-800 rounded px-2 py-1 text-xs text-zinc-950 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-[#0FA3A1]"
                        />
                      </td>
                      <td className="py-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => eliminarPrestamo(i)}
                          title="Quitar esta operación"
                          className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/20 text-zinc-400 hover:text-red-600 transition-colors focus:outline-none focus:ring-2 focus:ring-[#0FA3A1]/50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
