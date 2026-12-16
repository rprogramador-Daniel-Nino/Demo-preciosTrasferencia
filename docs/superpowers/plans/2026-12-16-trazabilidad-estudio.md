# Trazabilidad del estudio — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Una vista dentro del estudio que muestra, a partir de un registro inalterable desde el navegador, quién cambió qué campo clave, cuándo y de qué valor a qué valor.

**Architecture:** Un disparador de Firestore (Admin SDK) compara cada guardado del estudio contra la instantánea de campos clave del último evento registrado y escribe eventos append-only en `usuarios/{uid}/estudios/{id}/auditoria`. Las reglas dejan esa colección solo en lectura y se endurece la autoría de `estudios`. La lógica de comparación es un módulo puro en `functions/`; el frontend solo lee eventos autodescriptivos.

**Tech Stack:** Firebase Functions v2 (`firebase-functions` 5.1, `firebase-admin` 12), Firestore, React 19 + Vite, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-16-trazabilidad-estudio-design.md`

## Global Constraints

- Código, comentarios, textos de UI y docs en español.
- Pruebas con `node:test` (`require('node:test')` en `functions/`, `import` en `frontend/`); `npm test` ya recoge `functions/*.test.js` y `frontend/src/services/*.test.js`. En este equipo Node 20 no expande globs en `--test` (memoria `project_npm_test_node20_glob`): correr los archivos por ruta explícita.
- `functions/` es CommonJS; `frontend/` es ESM. Un módulo de `functions/` no puede importar de `frontend/`.
- Un evento nunca contiene `undefined` (Firestore lo rechaza): usar `null`.
- Cadenas registradas recortadas a 200 caracteres; máximo 50 cambios por evento (`truncado: true` si hubo más).
- Región de la función: `us-central1`, `retry: true`.
- Fecha del evento = `updateTime` del documento; autor = `actualizadoPor`, con nombre y correo resueltos por `getAuth().getUser(uid)`.
- Nada de `window.confirm/alert` (memoria `feedback_no_window_confirm`).
- Antes de implementar: correr `/revisar-ramas-equipo`. Antes de producción: confirmación explícita del usuario.
- Mensajes de commit terminan con `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Primer evento tras desplegar** (no existe la cabecera): la línea base es el `antes` del evento; no debe emitirse un `salto` falso.
2. **Equivalencias que no son cambio:** `'7.37'` vs `7.37`, `''` vs `null` vs ausente, cifras con espacios.
3. **Valores `undefined` en el diff** (campos que el cliente dejó sin definir): el evento no debe llevarlos a Firestore.
4. **Más de 50 cambios en un guardado** (p. ej. una carga masiva de comparables): `truncado`, sin pasarse del tope de documento.
5. **Usuario borrado de Auth o `getUser` caído:** el evento se escribe igual, con `porNombre: 'Usuario desconocido'`; el disparador no debe lanzar por eso.

(Cada línea tiene su prueba en la tarea dueña del código: 1→T2, 2/3/4→T1, 5→T3.)

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `functions/auditoriaEstudio.js` (nuevo) | Catálogo de campos clave, `extraerEstadoClave`, `diferenciar`. Puro. |
| `functions/auditoriaEventos.js` (nuevo) | `planificarEventos`: decide eventos (`salto`, `creado`, `modificado`) y la cabecera nueva. Puro. |
| `functions/auditoriaRegistrar.js` (nuevo) | `registrarAuditoria`: transacción sobre Firestore (inyectable). |
| `functions/auditoriaHash.js` (nuevo, T6) | JSON canónico, SHA-256 y `sellar`. |
| `functions/index.js` | Exporta el disparador `auditarCambiosEstudio`. |
| `firestore.rules` | Variantes de autoría para `estudios`; reglas de `auditoria` y `auditoriaCabeza`. |
| `frontend/src/services/trazabilidad.js` (nuevo) | Filas, agrupación, resumen, filtros y formato de valores. Puro. |
| `frontend/src/services/firestoreRepo.js` | `leerAuditoria`. |
| `frontend/src/components/TrazabilidadEstudio.jsx` (nuevo) | La vista. |
| `frontend/src/components/Layout.jsx`, `App.jsx`, `services/sesionUi.js` | Entrada de menú y render de la pestaña `trazabilidad`. |

## Esquema del evento (lo usan T1–T6)

`usuarios/{uid}/estudios/{id}/auditoria/{eventoId}`:

```
{ seq: number, enMs: number, en: Timestamp, porUid: string, porNombre: string, porCorreo: string,
  tipo: 'creado' | 'modificado' | 'salto', atribucionIncierta: boolean,
  cambios: Cambio[], otrosCampos: string[], truncado: boolean,
  hashPrevio: string|null, hash: string|null }   // hash/hashPrevio: null hasta T6
```

`usuarios/{uid}/estudios/{id}/auditoriaCabeza/actual` (solo Admin):
`{ seq: number, hash: string|null, estadoClave: EstadoClave, updateTimeMs: number }`.
Se separa de `auditoria` (el spec la llamaba `_cabeza`) para que no aparezca en la consulta por `seq`.

```
Cambio = { campo: string, etiqueta: string, grupo: string, tipo: 'escalar'|'lista'|'opaco',
           antes: any|null, despues: any|null,
           altas?: string[], bajas?: string[],
           modificadas?: { id: string, subcampo: string, antes: any, despues: any }[] }
EstadoClave = { v: 1, valores: { [campo]: any }, huellas: { [campo]: string } }
```

---

### Task 1: Catálogo y comparación de campos clave

**Files:**
- Create: `functions/auditoriaEstudio.js`
- Test: `functions/auditoriaEstudio.test.js`

**Interfaces:**
- Produces:
  - `GRUPOS`: `{ contribuyente: 'Contribuyente', operaciones: 'Operaciones', eeff: 'Estados financieros', comparables: 'Comparables', estado: 'Estado del estudio' }`
  - `TOPE_CAMBIOS = 50`, `TOPE_CADENA = 200`
  - `extraerEstadoClave(datos: object) → EstadoClave`
  - `diferenciar(antes: EstadoClave, despues: EstadoClave) → { cambios: Cambio[], otrosCampos: string[], truncado: boolean }`

- [ ] **Step 1: Escribir las pruebas que fallan** (`functions/auditoriaEstudio.test.js`), una por comportamiento:
  - `un cambio de t_s produce un Cambio escalar con etiqueta, grupo "Estados financieros", antes y despues`
  - `'7.37' y 7.37 no son un cambio; '' , null y ausente tampoco` (Review Focus 2)
  - `los campos con prefijo t_ son clave sin estar listados uno a uno` (ej. `t_ar`, `t_cash`)
  - `gastoIA y _estudioId no generan cambios ni otrosCampos`
  - `un campo fuera del catálogo que cambia aparece solo por nombre en otrosCampos, sin valores`
  - `comparables: altas y bajas por nameKey (o nombre normalizado si no hay nameKey), y modificadas cuando cambian s, c, op o amb`
  - `prestamos se compara por posición y subcampo`
  - `criteriosScreening y motorConfig producen un Cambio por clave, con campo "motorConfig.<clave>"`
  - `sintesisContratos y otros textos largos salen tipo "opaco" sin antes/despues`
  - `ningun valor del resultado es undefined` (recorrer recursivamente; Review Focus 3)
  - `mas de 50 cambios: se devuelven 50 y truncado es true; las cadenas se recortan a 200` (Review Focus 4)
  - `datos iguales producen cambios [] y otrosCampos []`

- [ ] **Step 2: Correr y ver que fallan:** `node --test functions/auditoriaEstudio.test.js` → FAIL ("Cannot find module").

- [ ] **Step 3: Implementar `extraerEstadoClave` y `diferenciar`** en `functions/auditoriaEstudio.js`. El catálogo es una lista de `{ campo | test, etiqueta, grupo, tipo }` por forma (no por empresa), con las filas de la tabla "Catálogo de campos clave" del spec; `t_*` se resuelve por `test: /^t_/` con etiqueta tomada de un mapa de rótulos conocidos (`t_s` "Ingresos operacionales", `t_c` "Costos", `t_op` "Utilidad operacional", …) y, si no hay rótulo, el propio nombre. Ruido: `gastoIA`, `_estudioId`, `iaMatch`, `universo`, `eeffImages`, `eeffImagenesComparables`. Todo lo demás entra a `huellas` (SHA-1 truncado a 12 hex del JSON estable) y se compara solo por huella. Normalizar para comparar: número y texto numérico equivalentes, `''`/`null`/ausente iguales.

- [ ] **Step 4: Correr:** `node --test functions/auditoriaEstudio.test.js` → PASS.

- [ ] **Step 5: Commit** — `feat: catálogo y comparación de campos clave del estudio`.

---

### Task 2: Planificación de eventos y autocuración

**Files:**
- Create: `functions/auditoriaEventos.js`
- Test: `functions/auditoriaEventos.test.js`

**Interfaces:**
- Consumes: `extraerEstadoClave`, `diferenciar` (T1).
- Produces: `planificarEventos({ antes, despues, cabeza, autor, enMs }) → { eventos: EventoPlano[], cabezaNueva }`
  - `antes`: datos del estudio previos (`null` si el estudio se crea ahora); `despues`: datos nuevos.
  - `cabeza`: `{ seq, hash, estadoClave, updateTimeMs } | null`.
  - `autor`: `{ uid, nombre, correo, incierto: boolean }`; `enMs`: `updateTime` en ms.
  - `EventoPlano` = esquema del evento sin `en`, `hashPrevio`, `hash`; con `seq` ya asignado.

- [ ] **Step 1: Escribir las pruebas que fallan:**
  - `sin cabecera, el primer evento toma el antes como linea base y no emite salto` (Review Focus 1)
  - `un guardado que solo cambia gastoIA no emite evento y la cabecera no cambia`
  - `un cambio en t_s emite un evento modificado con seq = cabeza.seq + 1 y cabezaNueva.estadoClave igual al estado de despues`
  - `si el antes no coincide con cabeza.estadoClave emite primero un evento salto (atribucionIncierta true, autor vacio) y luego el modificado, con seq consecutivos`
  - `estudio nuevo (antes null) emite un evento creado sin cambios`
  - `un evento con atribucion incierta del autor conserva atribucionIncierta true`

- [ ] **Step 2: Correr:** `node --test functions/auditoriaEventos.test.js` → FAIL.

- [ ] **Step 3: Implementar `planificarEventos`** en `functions/auditoriaEventos.js`. Compara `extraerEstadoClave(antes)` contra `cabeza.estadoClave` (si hay) con `diferenciar`; sin diferencias, sigue; con ellas, emite el `salto`. Después `diferenciar(antes, despues)`. `cabezaNueva.updateTimeMs = enMs`.

- [ ] **Step 4: Correr:** → PASS.

- [ ] **Step 5: Commit** — `feat: planificación de eventos de auditoría con autocuración`.

---

### Task 3: Registro transaccional y disparador

**Files:**
- Create: `functions/auditoriaRegistrar.js`
- Modify: `functions/index.js` (nuevo `require` junto a `onSchedule` y un `exports.auditarCambiosEstudio` al final del bloque de funciones)
- Test: `functions/auditoriaRegistrar.test.js`

**Interfaces:**
- Consumes: `planificarEventos` (T2).
- Produces:
  - `registrarAuditoria({ db, rutaEstudio, eventId, antes, despues, updateTimeMs, resolverAutor }) → Promise<{ escritos: number }>`
    - `db`: `{ runTransaction(fn), doc(path) }` (el `Firestore` de Admin o un doble en memoria); `tx.get(ref)` devuelve `{ exists, data() }`, `tx.set(ref, datos)`.
    - `resolverAutor(uid) → Promise<{ nombre, correo }>`; si lanza, se usa `{ nombre: 'Usuario desconocido', correo: '' }`.
    - Los eventos se escriben en `<rutaEstudio>/auditoria/<eventId>` (y `<eventId>-salto` para el salto) y la cabecera en `<rutaEstudio>/auditoriaCabeza/actual`.
  - `exports.auditarCambiosEstudio`: `onDocumentWritten({ document: 'usuarios/{uid}/estudios/{estudioId}', region: 'us-central1', retry: true }, …)`.

- [ ] **Step 1: Escribir las pruebas que fallan** con un `db` en memoria:
  - `escribe el evento y avanza la cabecera`
  - `un reintento con el mismo eventId no duplica ni avanza seq` (idempotencia dentro de la transacción)
  - `si resolverAutor lanza, el evento se escribe con "Usuario desconocido"` (Review Focus 5)
  - `si el guardado no cambia nada clave no se escribe nada`
  - `dos eventos con ids distintos reciben seq consecutivos`

- [ ] **Step 2: Correr:** `node --test functions/auditoriaRegistrar.test.js` → FAIL.

- [ ] **Step 3: Implementar `registrarAuditoria`.** Una sola `db.runTransaction`: leer el documento del evento (si existe, salir con `escritos: 0`), leer la cabecera, llamar a `planificarEventos`, escribir eventos con `en: Timestamp.fromMillis(updateTimeMs)` y `enMs`, y la cabecera. Sin `undefined`.

- [ ] **Step 4: Implementar el disparador** en `functions/index.js`: llama a `asegurarAppFirebasePorDefecto()` (`functions/firebaseAdmin.js`), toma `antes`/`despues` de `event.data.before/after` (`.data().datos`), `updateTimeMs` de `event.data.after.updateTime`, y `resolverAutor` con `getAuth().getUser(uid)` (`firebase-admin/auth`). Si el evento no trae `before`/`after` (payload demasiado grande), lee el documento con el Admin SDK y pasa `autor.incierto = true`. Si `despues` es `null` (borrado), no hace nada.

- [ ] **Step 5: Correr:** `node --test functions/auditoriaRegistrar.test.js` → PASS; `node -e "require('./functions/index.js')"` desde la raíz sin error de carga.

- [ ] **Step 6: Commit** — `feat: disparador que registra los cambios del estudio`.

---

### Task 4: Reglas de Firestore

**Files:**
- Modify: `firestore.rules` (variantes junto a `creacionCoherente`/`modificacionCoherente`, líneas ~130-155; `match /estudios/{estudioId}` líneas ~325-345)

**Interfaces:**
- Produces: `creacionEstudioCoherente(datos)`, `modificacionEstudioCoherente(datos)` — copias de las compartidas con la exigencia adicional `'actualizadoPor' in datos && datos.actualizadoPor == request.auth.uid`. `match /auditoria/{eventoId}` (`allow read: if esMiembro(); allow write: if false;`) y `match /auditoriaCabeza/{docId}` (`allow read, write: if false;`), ambos anidados en `estudios/{estudioId}`.

- [ ] **Step 1:** Crear las dos variantes (sin tocar las compartidas, que usan `chats`, `clientes`, `comparablesHistoricas`, `eeffComparables`) y usarlas en el `create`/`update` de `estudios`.
- [ ] **Step 2:** Añadir las dos reglas anidadas. Actualizar el comentario de cabecera del archivo con una línea sobre la auditoría.
- [ ] **Step 3: Verificar** a mano contra `pruebas` tras desplegar reglas (`firebase deploy --only firestore:rules -P pruebas`; el repo no tiene pruebas de reglas): (a) guardar desde la aplicación sigue funcionando; (b) desde la consola del navegador, un `setDoc` sin `actualizadoPor` sobre un estudio es rechazado con `permission-denied`; (c) un `addDoc` a `auditoria` es rechazado.
- [ ] **Step 4: Commit** — `feat: reglas — autoría obligatoria en estudios y auditoría de solo lectura`.

---

### Task 5: Servicio, lectura y vista

**Files:**
- Create: `frontend/src/services/trazabilidad.js`, `frontend/src/services/trazabilidad.test.js`, `frontend/src/components/TrazabilidadEstudio.jsx`
- Modify: `frontend/src/services/firestoreRepo.js`, `frontend/src/services/sesionUi.js:20`, `frontend/src/components/Layout.jsx:24-31,115`, `frontend/src/App.jsx:1028-1055`, `frontend/smoke_panel.mjs`

**Interfaces:**
- Produces (`trazabilidad.js`):
  - `aFilas(eventos: Evento[]) → Fila[]`; `Fila = { clave, seq, enMs, porUid, porNombre, tipo, grupo, etiqueta, campo, antes, despues, altas, bajas, modificadas, incierta }`
  - `agruparFilas(filas: Fila[], ventanaMs = 600000) → Fila[]` — une filas consecutivas de la misma persona y campo escalar dentro de la ventana: primer `antes`, último `despues`, `repeticiones: n`.
  - `resumenPorPersona(eventos) → { porUid, porNombre, cambios }[]` (más activo primero)
  - `filtrarFilas(filas, { porUid?, grupo?, campo? }) → Fila[]`
  - `formatearValor(valor, campo) → string` (moneda es-CO para `t_*`, `—` para vacío).
- Produces (`firestoreRepo.js`): `leerAuditoria(duenoUid: string, estudioId: string, { tope = 100, despuesDeSeq = null, orden = 'desc' } = {}) → Promise<{ eventos: Evento[], hayMas: boolean }>` — consulta `usuarios/{duenoUid}/estudios/{estudioId}/auditoria` por `seq`; importar `startAfter`.
- Produces (`TrazabilidadEstudio.jsx`): `export default function TrazabilidadEstudio({ estudioId, duenoUid })`. `duenoUid` = `estudioAjeno ? estudioAjeno.duenoUid : usuario.uid`.

- [ ] **Step 1: Escribir las pruebas que fallan** en `trazabilidad.test.js`:
  - `aFilas expande un evento con tres cambios en tres filas y un otrosCampos en una fila "otros"`
  - `agruparFilas une tres ediciones de t_s de la misma persona en 10 minutos: antes del primero, despues del ultimo`
  - `agruparFilas no une ediciones de personas distintas ni fuera de la ventana`
  - `resumenPorPersona cuenta cambios por persona y ordena por actividad`
  - `filtrarFilas por persona, grupo y campo`
  - `formatearValor da moneda con separador de miles para t_s y "—" para null`

- [ ] **Step 2: Correr:** `node --test frontend/src/services/trazabilidad.test.js` → FAIL.
- [ ] **Step 3: Implementar `trazabilidad.js`** (puro, sin React ni Firebase).
- [ ] **Step 4: Correr** → PASS.
- [ ] **Step 5: Implementar `leerAuditoria`** en `firestoreRepo.js`.
- [ ] **Step 6: Implementar `TrazabilidadEstudio.jsx`** según el boceto del spec: línea de tiempo por día, resumen por persona, filtros (persona/etapa/campo), botón **Actualizar**, paginación "Ver más" con `despuesDeSeq`, aviso "Registro desde <fecha>; los cambios anteriores no existen" (primer evento con `orden: 'asc', tope: 1`), estado vacío ("Todavía no hay cambios registrados"), error visible, y la nota al pie del spec. Estilo Tailwind del resto de pantallas (`#0FA3A1`, modo oscuro).
- [ ] **Step 7: Integrar.**
  - `sesionUi.js`: añadir `'trazabilidad'` a `VISTAS_DEL_ESTUDIO` (y su prueba en `sesionUi.test.js`).
  - `Layout.jsx`: segunda lista `menuAuxiliar = [{ id: 'trazabilidad', label: 'Trazabilidad', icon: History }]` (de `lucide-react`) renderizada bajo un separador, debajo de las 6 etapas, siempre habilitada; el título del encabezado busca en ambas listas.
  - `App.jsx`: `{tab === 'trazabilidad' && <TrazabilidadEstudio estudioId={activeStudyId} duenoUid={estudioAjeno ? estudioAjeno.duenoUid : usuario.uid} />}`.
- [ ] **Step 8: Smoke:** extender `frontend/smoke_panel.mjs` para renderizar `TrazabilidadEstudio` con eventos de ejemplo y comprobar que sale una fila con el valor formateado, el aviso "Registro desde" y la nota al pie.
- [ ] **Step 9: Verificar:** `npm run lint --prefix frontend`, `npm run build`, `node frontend/smoke_panel.mjs` sin fallos; abrir un estudio en el navegador contra `pruebas` y comprobar a mano que la pestaña aparece, no tiene candado y no se puede editar nada.
- [ ] **Step 10: Commit** — `feat: vista de trazabilidad dentro del estudio`.

---

### Task 6 (separable): Cadena de hash e indicador de integridad

**Files:**
- Create: `functions/auditoriaHash.js`, `functions/auditoriaHash.test.js`
- Modify: `functions/auditoriaRegistrar.js` (sellar antes de escribir), `frontend/src/services/trazabilidad.js` (`verificarCadena`), `frontend/src/services/trazabilidad.test.js`, `frontend/src/components/TrazabilidadEstudio.jsx` (indicador)

**Interfaces:**
- Produces (`functions/auditoriaHash.js`): `canonico(valor) → string` (JSON con claves ordenadas recursivamente); `hashEvento(evento: EventoPlano, hashPrevio: string|null) → string` = SHA-256 hex de `hashPrevio + '|' + canonico({ seq, enMs, porUid, tipo, atribucionIncierta, cambios, otrosCampos, truncado })`; `sellar(eventos: EventoPlano[], hashPrevio) → (EventoPlano & { hashPrevio, hash })[]`.
- Produces (frontend): `verificarCadena(eventosAscendentes: Evento[]) → Promise<{ integra: boolean, primerRoto: number|null }>` con `crypto.subtle`; **debe replicar `canonico` y `hashEvento` byte a byte**.

- [ ] **Step 1: Pruebas que fallan** en ambos lados con el **mismo vector fijo**: un evento literal y su hash hexadecimal esperado (calcularlo una vez con la implementación de `functions/` y pegarlo en las dos pruebas, para que una divergencia rompa alguna). Más: `sellar encadena: el hashPrevio del segundo es el hash del primero`; `verificarCadena detecta un evento editado y devuelve su seq`; `verificarCadena detecta un seq faltante`.
- [ ] **Step 2: Correr** → FAIL.
- [ ] **Step 3: Implementar** `auditoriaHash.js`, el sellado en `registrarAuditoria` (la cabecera ya guarda `hash`) y `verificarCadena`.
- [ ] **Step 4: Correr** ambas pruebas → PASS.
- [ ] **Step 5: Indicador** en la vista: "Cadena íntegra ✓" o "Cadena rota en el evento N" (el evento anterior al primero cargado no se verifica: indicarlo cuando haya paginación pendiente).
- [ ] **Step 6: Commit** — `feat: cadena de hash del registro de auditoría`.

---

### Task 7: Despliegue y cierre

**Files:**
- Modify: `CLAUDE.md` (sección Arquitectura: una entrada sobre la trazabilidad y su límite)

- [ ] **Step 1: Verificar la región de la base:** `firebase firestore:databases:get "(default)" -P pruebas`; si la ubicación no es compatible con `us-central1`, detener y ajustar la región del disparador.
- [ ] **Step 2: Desplegar a `pruebas`:** `firebase deploy --only firestore:rules,functions:auditarCambiosEstudio,hosting -P pruebas`. El primer despliegue de un disparador de Firestore puede fallar una vez por permisos de Eventarc; reintentar tras unos minutos.
- [ ] **Step 3: Verificación en `pruebas`:** editar `t_s` y `comparables` de un estudio de prueba, comprobar los eventos en la pestaña; un guardado solo de IA no crea evento; un `setDoc` directo sin `actualizadoPor` es rechazado; **guardar un estudio de ~900 KB** y comprobar que genera evento (o `salto`/`atribucionIncierta`) y no se pierde.
- [ ] **Step 4: Pedir confirmación al usuario** (indicando que hay usuarios en línea o no) y desplegar a producción con el mismo comando sin `-P pruebas`.
- [ ] **Step 4b: Scripts administrativos.** Revisar con `grep -ln "estudios" scripts/*.js` los que escriben documentos de `estudios` (p. ej. `scripts/migrar-estudios-compartidos.js`) y hacer que fijen `actualizadoPor: 'script:<nombre>'`, para que el registro no los atribuya al último editor. Hacerlo **antes** del paso anterior si alguno va a correr contra producción.
- [ ] **Step 5:** Anotar en `CLAUDE.md` qué audita y qué no (narrativa Sección III, catálogo de comparables, anexos, cribado). Correr `npm test` por rutas explícitas y dejarlo en verde.
- [ ] **Step 6: Commit** — `docs: trazabilidad del estudio en CLAUDE.md`.
