# Rediseño visual de IngestaOperaciones.jsx Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mejorar la legibilidad visual del paso "2. Ingesta de Cifras y Operaciones con Vinculados" (`frontend/src/components/IngestaOperaciones.jsx`) sin tocar ninguna lógica de negocio (umbrales, parser de Excel, validación de préstamo).

**Architecture:** Cambio contenido en un solo archivo de componente React. La única pieza de lógica que cambia es la forma del estado `excelMsg`: pasa de un string concatenado con " · " a un objeto `{ tipo, titulo, avisos[] }` que el render recorre para pintar una lista en vez de un párrafo. El resto son ajustes de JSX/Tailwind (iconos, dropzone, zebra striping).

**Tech Stack:** React 19, Tailwind 4, `lucide-react` (ya instalado, sin nuevas dependencias).

**Spec:** diseño corto acordado en conversación (no se escribió a archivo aparte por ser cambio pequeño): reestructurar `excelMsg`, conectar `Building2`/`Globe`/`DollarSign` en las tarjetas de resumen, mejorar el dropzone, zebra striping en las tablas, quitar imports no usados (`Upload`, `ArrowRight`).

## Global Constraints

- Todo el código, comentarios y texto visible permanecen en español.
- No se agregan dependencias nuevas.
- No se modifica ninguna función de `services/` (parser, umbral, tablasOperaciones, flujoEstudio) ni el orden/contenido de los avisos de negocio — solo su forma de transporte y presentación.
- Estilo visual: mantener la paleta ya usada en el componente (`#0FA3A1` teal, zinc para neutros, emerald para éxito, amber para alerta/info, rose para error), `rounded-xl`, `dark:` variants en todo elemento nuevo.
- Este es un cambio puramente visual: no hay suite de pruebas unitarias sobre componentes de `frontend/src/components/` (`npm test` solo cubre `scripts/lib/`, `frontend/src/services/`, `frontend/src/utils/` y `functions/`), así que la verificación de cada tarea es manual: `npm run lint --prefix frontend`, inspección visual con `npm run dev --prefix frontend`, y `node frontend/smoke_panel.mjs` para atrapar errores de render que el lint no ve.

## Review Focus

- El mensaje de error simple (líneas actuales 228 y 232: "no se encontraron las hojas", "no se pudo procesar") debe seguir viéndose como alerta roja, no como éxito, al migrar a la nueva forma — un error de mapeo de `tipo` lo mostraría en verde.
- El mensaje de "solo préstamos sin hoja genérica" (líneas actuales 214-226) es `tipo: 'exito'` con avisos vacíos — no debe perderse su texto ni truncarse al quedar sin lista de avisos debajo.
- Cuando `avisos` queda vacío (caso normal sin advertencias), no debe quedar un contenedor vacío o un divisor huérfano debajo del título.
- Los textos de los avisos deben conservar exactamente las mismas palabras que hoy (son explicaciones legales/contables ya revisadas) — solo se les quita el símbolo inicial (⚠/ℹ), que pasa a ser el icono.
- La tarjeta de "Monto de Operación · Información adicional" y el bloque de "Operación Adicional Detectada" ya usan ámbar para avisos — el nuevo icono `Info` para nivel `'info'` no debe chocar visualmente con ese ámbar ya establecido (usar el mismo tono para no introducir un tercer significado de color).

---

### Task 1: Reestructurar `excelMsg` a `{ tipo, titulo, avisos[] }`

**Files:**
- Modify: `frontend/src/components/IngestaOperaciones.jsx:14` (declaración de estado), `:64-236` (`handleExcelUpload`), `:307-318` (render del mensaje)

**Interfaces:**
- Produces: `excelMsg` pasa de `string` a `{ tipo: 'exito' | 'alerta', titulo: string, avisos: Array<{ nivel: 'alerta' | 'info', texto: string }> } | null`. Tareas posteriores no consumen este estado, así que no hay interfaz de salida hacia otras tareas.

- [ ] **Step 1: Cambiar el estado inicial**

En la línea 14, `const [excelMsg, setExcelMsg] = useState('');` pasa a `useState(null)`.

- [ ] **Step 2: Reescribir la construcción del mensaje en `handleExcelUpload`**

Reemplazar el array `avisos` de strings (declarado en la línea 132) por un array de objetos `{ nivel, texto }`. Cada `avisos.push('⚠ ...')` existente pasa a `avisos.push({ nivel: 'alerta', texto: '...' })` (mismo texto, sin el `⚠ ` inicial); cada `avisos.push('ℹ ...')` pasa a `avisos.push({ nivel: 'info', texto: '...' })` (sin el `ℹ ` inicial). El orden de los `push` no cambia.

Al final de la rama de éxito (donde hoy está `const aviso = avisos.length ? ...; setExcelMsg(...)` en las líneas 211-213), reemplazar por:

```js
setExcelMsg({ tipo: 'exito', titulo: `${concepto} por COP $ ${fmt(monto)}`, avisos });
```

(se quita el prefijo "Operaciones procesadas con éxito: " del texto porque ese rótulo fijo lo pone ahora el render, ver Step 4).

La rama de "solo préstamos sin hoja genérica" (líneas 214-226) pasa a:

```js
setExcelMsg({
  tipo: 'exito',
  titulo: `Se detectaron ${res.prestamos.length} ${res.prestamos.length === 1 ? 'operación' : 'operaciones'} de préstamo con ${res.prestamos[0].otorga || res.prestamos[0].recibe || 'el vinculado'}. No se encontró una operación de vinculados en la hoja genérica del Excel — verifique si el archivo debía traer también los intereses.`,
  avisos: [],
});
```

La rama de "no se encontraron las hojas" (línea 228) y el `catch` (línea 232) pasan a:

```js
setExcelMsg({ tipo: 'alerta', titulo: '...(mismo texto actual, sin el "⚠ " inicial)...', avisos: [] });
```

- [ ] **Step 3: Actualizar el chequeo del bloque "aviso de identificación de vinculado"**

Ningún cambio necesario ahí (`avisoIdentificacionVinculado(study)` es independiente de `excelMsg`), solo confirmar que no referencia `excelMsg`.

- [ ] **Step 4: Reescribir el render del mensaje (líneas 307-318)**

```jsx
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
      <span className="font-medium text-sm">
        {excelMsg.tipo === 'exito' ? 'Operaciones procesadas con éxito: ' : ''}
        {excelMsg.titulo}
      </span>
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
```

Agregar `Info` al import de `lucide-react` (línea 2).

- [ ] **Step 5: Verificación manual**

Ejecutar `npm run lint --prefix frontend` (debe pasar sin nuevos errores) y `node frontend/smoke_panel.mjs` (debe seguir renderizando sin excepciones). Luego `npm run dev --prefix frontend`, abrir el paso 2, cargar un Excel de prueba y confirmar: el título se ve en una línea, los avisos en una lista legible debajo, el color sigue siendo verde en éxito y rojo en los dos casos de alerta/error.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/components/IngestaOperaciones.jsx
git commit -m "refactor: excelMsg como lista estructurada de avisos en vez de string concatenado"
```

---

### Task 2: Iconos en las tarjetas de resumen y limpieza de imports

**Files:**
- Modify: `frontend/src/components/IngestaOperaciones.jsx:2` (import), `:371-399` (tarjetas "Compañía Vinculada" y "País e ID Fiscal"), tarjeta "Monto Total Transaccionado" (`:353-369`)

**Interfaces:**
- Consumes: ninguna (cambio aislado de JSX).
- Produces: ninguna interfaz nueva.

- [ ] **Step 1: Quitar `Upload` y `ArrowRight` del import de `lucide-react`** (línea 2) — no se usan en el archivo.

- [ ] **Step 2: Agregar icono a la tarjeta "Compañía Vinculada"**

En el `<span className="text-xs text-zinc-500 ...">Compañía Vinculada</span>` (línea 372), envolver el rótulo junto con `<Building2 className="w-3.5 h-3.5 inline mr-1" />` antes del texto, mismo patrón de clase que el resto de rótulos (`text-xs ... uppercase tracking-wider`).

- [ ] **Step 3: Agregar icono a la tarjeta "País e ID Fiscal"**

Mismo patrón con `<Globe className="w-3.5 h-3.5 inline mr-1" />` antes del rótulo (línea 382).

- [ ] **Step 4: Agregar icono a la tarjeta "Monto Total Transaccionado"**

Mismo patrón con `<DollarSign className="w-3.5 h-3.5 inline mr-1" />` antes del rótulo (línea 354). No reemplaza el `COP $` ya existente junto al input — es solo en el rótulo de la tarjeta, igual que las otras dos.

- [ ] **Step 5: Verificación manual**

`npm run lint --prefix frontend` sin errores de import no usado. Revisión visual en `npm run dev --prefix frontend`: las tres tarjetas muestran su icono junto al rótulo, sin romper el layout en móvil (`grid-cols-1 md:grid-cols-2`).

- [ ] **Step 6: Commit**

```bash
git add frontend/src/components/IngestaOperaciones.jsx
git commit -m "style: iconos en tarjetas de resumen y limpieza de imports sin usar"
```

---

### Task 3: Dropzone y zebra striping en tablas

**Files:**
- Modify: `frontend/src/components/IngestaOperaciones.jsx:272-305` (dropzone), `:477` y `:577` (filas de las tablas de operación adicional y préstamos)

**Interfaces:** ninguna (cambio aislado de JSX/clases).

- [ ] **Step 1: Icono del dropzone en círculo**

En el bloque `<FileSpreadsheet className="w-10 h-10 text-[#0FA3A1]" />` (línea 296, estado no-loading), envolverlo en `<div className="p-3 rounded-full bg-[#0FA3A1]/10">...</div>`. Igual para el `Loader2` del estado loading (línea 291), mismo contenedor circular.

- [ ] **Step 2: Zebra striping en la tabla de "Operación Adicional"**

En la fila `<tr key={i} className="border-t border-zinc-100 dark:border-zinc-800">` (línea 478), agregar `odd:bg-zinc-50/50 dark:odd:bg-zinc-900/20`.

- [ ] **Step 3: Zebra striping en la tabla de "Operaciones de Préstamo"**

Mismo cambio de clase en la fila `<tr key={i} className="border-t border-zinc-100 dark:border-zinc-800">` (línea 578).

- [ ] **Step 4: Verificación manual**

`npm run dev --prefix frontend`: confirmar que el dropzone se ve con el icono en círculo en ambos estados (idle y cargando), y que las filas de ambas tablas alternan fondo sutil sin afectar la legibilidad de los inputs dentro de cada celda.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/IngestaOperaciones.jsx
git commit -m "style: dropzone con icono circular y zebra striping en tablas"
```
