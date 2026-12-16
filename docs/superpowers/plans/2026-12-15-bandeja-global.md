# Bandeja global de estudios — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** La tabla "Todos los estudios" del Dashboard deja de mostrar solo los
estudios del consultor en sesión y muestra los de todo el equipo, con un filtro
"Solo mis estudios" para volver a la vista de antes cuando haga falta.

**Architecture:** Una consulta `collectionGroup('estudios')` nueva
(`listarEstudiosGlobal`), con su propio índice compuesto y su propia regla de
lectura en Firestore (la anidada bajo `usuarios/{uid}` no cubre `collectionGroup`).
`App.jsx` la usa para poblar `indice`; `Dashboard.jsx`/`BandejaEstudios.jsx` ganan
las props que necesitan para distinguir "mío" de "de un compañero" y para abrir
cualquiera de los dos reusando la plomería que ya existe (`abrirEstudioDesdeBusqueda`,
`abrirCompartido`, `leerFilaDeUid`).

**Tech Stack:** Sin cambios — Firestore (reglas + índices), React 19 en `frontend/`.

**Spec:** `docs/superpowers/specs/2026-12-15-bandeja-global-design.md`

## Global Constraints

- Código, comentarios y UI en español.
- `firestore.rules`/`firestore.indexes.json` se escriben en este plan, pero
  desplegarlos a `pruebas`/producción se confirma con el usuario antes de
  ejecutarse, no antes de escribirse (Task 6).
- `firestoreRepo.js` no tiene suite de pruebas unitarias propia en este repo (es
  código de integración con el SDK de Firestore, no lógica pura) — este plan no
  introduce una; se verifica con lint + build, igual que el resto del archivo.
- `Dashboard.jsx`/`BandejaEstudios.jsx` se verifican con `npm run build --prefix
  frontend` y `npm run lint --prefix frontend`; `smoke_panel.mjs` no los cubre (solo
  cubre `MotorComparables.jsx`/`IngestaCifras.jsx`) y no hay navegador disponible en
  esta sesión para la verificación visual — queda pendiente, igual que el resto de
  la UI de esta Fase.
- Ambos despliegues de Firestore (reglas e índice) van juntos, nunca por separado:
  desplegar uno sin el otro deja la consulta rota con el mismo síntoma del
  incidente del 2026-12-15 ("Missing or insufficient permissions").

## Review Focus

- Un `collectionGroup('estudios')` sin la regla `match /{path=**}/estudios/{estudioId}`
  desplegada se rechaza con "Missing or insufficient permissions" — cubierto por el
  paso de verificación del Task 1 contra el emulador, antes de tocar ningún otro
  archivo.
- Abrir desde la tabla un estudio de un compañero con permiso de edición debe
  abrirlo editable, no de solo lectura — se cubre reusando `abrirEstudioDesdeBusqueda`
  tal cual (Task 3), no reimplementando la decisión propio/ajeno.
- El filtro "Solo mis estudios" y el buscador de texto ya existente deben combinar
  (los dos a la vez), no anularse entre sí — cubierto en el Task 4, aplicando ambos
  antes de repartir en las tres sub-bandejas (general/préstamo/segmentación).
- El botón "Duplicar" debe ocultarse en una fila cuyo `uid` no sea el del consultor
  en sesión — cubierto en el Task 5.
- Tras guardar un estudio AJENO (con permiso de edición), su fila en la bandeja
  global debe reflejar el guardado sin esperar un refresco completo — hoy el
  autoguardado se salta ese parche a propósito para un estudio ajeno (comentario
  "nunca estuvo en indice"), que deja de ser cierto con la bandeja global — cubierto
  en el Task 3.

---

### Task 1: Reglas e índice de Firestore para la bandeja global

**Files:**
- Modify: `firestore.rules:540-560` (retira el bloque muerto de la colección raíz
  `estudios` y la función `esMioEnLaRaiz()`; agrega la regla de collection-group)
- Modify: `firestore.indexes.json` (nuevo índice `COLLECTION_GROUP`)

**Interfaces:**
- Produces: la regla `match /{path=**}/estudios/{estudioId} { allow read: if
  esMiembro(); }` y el índice nuevo son lo que hace posible, en Firestore, la
  consulta `collectionGroup(db, ESTUDIOS)` que usará `listarEstudiosGlobal` (Task 2).
  Nada de código JS consume esto directamente — es configuración de Firestore.

- [ ] **Step 1: Reemplazar el bloque de la colección raíz `estudios` en `firestore.rules`**

Reemplazar (líneas 540-560, el comentario de sección, `esMioEnLaRaiz()` y el
`match /estudios/{estudioId}`) por:

```
// =============================================================
// Collection-group de `estudios` — la bandeja global del Dashboard (2026-12-15,
// Step 4.1) consulta TODOS los `estudios` del equipo sin conocer el uid de
// antemano. La regla anidada bajo `usuarios/{uid}` (arriba) no cubre esto:
// Firestore exige una regla aparte con comodín recursivo para que un
// `collectionGroup()` se pueda leer. Existió antes, ligada a `compartidoCon`
// (retirada el 2026-12-14); esta versión usa la misma condición que ya protege la
// ruta conocida (`esMiembro()`), sin depender de `compartidoCon`.
//
// También cubre, de paso, la ruta raíz `estudios/{estudioId}` (sin
// `usuarios/{uid}/` delante): el resto sin migrar del modelo compartido anterior a
// 2026-08-03, que hasta hoy tenía su propia regla más restrictiva
// (`esMioEnLaRaiz()`, retirada aquí). Verificado contra Firestore el 2026-12-15 que
// esa colección está vacía en producción y en pruebas, y que ninguna regla de este
// archivo permite `create`/`update` ahí — sin una vía de escritura, no puede volver
// a tener documentos, así que ampliar su lectura a cualquier `esMiembro()` no
// expone nada real.
// =============================================================

match /{path=**}/estudios/{estudioId} {
  allow read: if esMiembro();
}
```

- [ ] **Step 2: Agregar el índice nuevo a `firestore.indexes.json`**

Agregar al arreglo `indexes` (junto a los otros tres de `estudios`):

```json
{
  "collectionGroup": "estudios",
  "queryScope": "COLLECTION_GROUP",
  "fields": [{ "fieldPath": "actualizadoEn", "order": "DESCENDING" }]
}
```

- [ ] **Step 3: Verificar que las reglas compilan contra el emulador**

Run: `firebase emulators:exec --only firestore "exit 0"`
Expected: el emulador arranca sin error de sintaxis ni de reglas, y termina en 0.

- [ ] **Step 4: Commit**

```bash
git add firestore.rules firestore.indexes.json
git commit -m "feat: regla e índice de collection-group para la bandeja global de estudios"
```

---

### Task 2: `listarEstudiosGlobal()` en `firestoreRepo.js`

**Files:**
- Modify: `frontend/src/services/firestoreRepo.js` (nueva función exportada, junto
  a `listarEstudios`, línea 345-354)

**Interfaces:**
- Consumes: `collectionGroup`, `query`, `orderBy`, `limit`, `getDocs` (ya
  importados del SDK en este archivo), `filaIndice(id, datos)` y `recordarMeta(uid,
  nombre, id, datos)` (funciones privadas ya existentes en este mismo archivo),
  `db`, `ESTUDIOS` (ya definidos en este archivo).
- Produces: `listarEstudiosGlobal(tope = 200): Promise<Array<FilaIndice & {uid:
  string}>>` — mismo objeto que devuelve `filaIndice` más el campo `uid` del dueño
  real del documento (`d.ref.parent.parent.id`). Lo consume `App.jsx` (Task 3).

- [ ] **Step 1: Agregar `collectionGroup` de vuelta al import del SDK**

En la línea del `import { ... } from 'firebase/firestore';` (hoy sin
`collectionGroup`, se retiró en el commit `1de34e7` por quedar sin uso), agregarlo
de nuevo: `collectionGroup` junto a `collection`.

- [ ] **Step 2: Implementar `listarEstudiosGlobal(tope = 200)` después de `listarEstudios`**

```js
/** Índice para el tablero: los estudios de TODO el equipo (2026-12-15, Step 4.1).
 *  `collectionGroup` porque no se conoce de antemano el uid de cada estudio — por
 *  eso hace falta su propio índice compuesto (`firestore.indexes.json`) y su propia
 *  regla de lectura (`match /{path=**}/estudios/{estudioId}` en `firestore.rules`,
 *  sin la cual Firestore rechaza la consulta entera, no documento por documento). */
export async function listarEstudiosGlobal(tope = 200) {
  const consulta = query(collectionGroup(db, ESTUDIOS), orderBy('actualizadoEn', 'desc'), limit(tope));
  const instantanea = await getDocs(consulta);
  return instantanea.docs.map(d => {
    const datos = d.data();
    const uid = d.ref.parent.parent ? d.ref.parent.parent.id : '';
    /* Mismo precalentamiento de caché que ya hace `listarEstudios` para lo propio:
       sin esto, el primer autoguardado de cualquier estudio propio tras abrir el
       Dashboard gastaba un `getDoc` extra en `metaPrevia()` que antes evitaba. Se
       recuerda para TODAS las filas, no solo las del uid en sesión: no cuesta nada
       extra (el documento ya se leyó) y de paso adelanta lo que `leerEstudioCompartido`
       volvería a recordar si luego se abre un estudio ajeno desde esta misma tabla. */
    if (uid) recordarMeta(uid, ESTUDIOS, d.id, datos);
    return { ...filaIndice(d.id, datos), uid };
  });
}
```

- [ ] **Step 3: Lint**

Run: `npm run lint --prefix frontend`
Expected: exit 0, sin warnings nuevos sobre `firestoreRepo.js`.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/services/firestoreRepo.js
git commit -m "feat: listarEstudiosGlobal, el índice de estudios de todo el equipo"
```

---

### Task 3: `App.jsx` — usar la bandeja global y generalizar el parche de fila

**Files:**
- Modify: `frontend/src/App.jsx:17-22` (import de `firestoreRepo`)
- Modify: `frontend/src/App.jsx:137-146` (`refrescarIndice`)
- Modify: `frontend/src/App.jsx:326-339` (parche de una fila tras el autoguardado)
- Modify: `frontend/src/App.jsx:964-971` (props que recibe `<Dashboard>`)

**Interfaces:**
- Consumes: `listarEstudiosGlobal` y `leerFilaDeUid` (Task 2 y ya existente en
  `firestoreRepo.js`), `abrirEstudioDesdeBusqueda(fila)` (ya existe en este mismo
  archivo, línea 716 — sin cambios, solo se reutiliza como prop).
- Produces: `<Dashboard miUid={...} onAbrir={abrirEstudioDesdeBusqueda} .../>` —
  las dos props nuevas que `Dashboard.jsx` espera (Task 4).

- [ ] **Step 1: Actualizar el import de `firestoreRepo`**

En las líneas 17-22, agregar `listarEstudiosGlobal` y `leerFilaDeUid` a la lista
importada; `listarEstudios` se queda en el import (sigue exportada por si algo más
la necesita, aunque tras este cambio no la llame nada en `App.jsx`).

- [ ] **Step 2: `refrescarIndice` usa `listarEstudiosGlobal`**

En la línea 140, cambiar `setIndice(await listarEstudios(usuario));` por
`setIndice(await listarEstudiosGlobal());` (ya no hace falta `usuario` para esta
llamada, pero la función sigue necesitándolo para el resto del cuerpo —
`refrescarIndice` no cambia de firma).

- [ ] **Step 3: Generalizar el parche de una fila tras el autoguardado**

Reemplazar el bloque de las líneas 326-339:

```js
        /* Un estudio ajeno compartido con edición vive en `usuarios/{duenoUid}/…`, no en
           el espacio propio: nunca estuvo en `indice` (ese es el índice del consultor en
           sesión) y no hay nada que releer aquí para él. */
        if (!estudioAjeno) {
          const fila = await leerFilaIndice(activeStudyId, usuario);
          if (fila) {
            /* `updated` puede llegar en 0 si el centinela del servidor no se resolvió
               todavía (ver comentario de `leerFilaIndice`/`listarEstudios`); se usa la
               hora local en ese caso para no romper el orden "más reciente primero". */
            setIndice(prev => prev.map(e => e.id === activeStudyId
              ? { ...fila, updated: fila.updated || Date.now() }
              : e));
          }
        }
```

por:

```js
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
```

- [ ] **Step 4: Pasar las props nuevas a `<Dashboard>`**

En las líneas 964-971, reemplazar `selectStudy={selectStudy}` por
`onAbrir={abrirEstudioDesdeBusqueda}` y agregar `miUid={usuario && usuario.uid}`.

- [ ] **Step 5: Build y lint**

Run: `npm run build --prefix frontend && npm run lint --prefix frontend`
Expected: ambos en verde (el build fallará primero si `Dashboard.jsx` todavía
espera `selectStudy` en vez de `onAbrir` — se corrige en el Task 4, así que este
paso puede quedar en rojo hasta cerrar ese task; confirmarlo en verde al final del
Task 4, no aquí).

- [ ] **Step 6: Commit**

```bash
git add frontend/src/App.jsx
git commit -m "feat: App.jsx usa la bandeja global y generaliza el parche de fila a estudios ajenos"
```

---

### Task 4: `Dashboard.jsx` — filtro "Solo mis estudios" y props nuevas

**Files:**
- Modify: `frontend/src/components/Dashboard.jsx`

**Interfaces:**
- Consumes: prop `miUid: string` y prop `onAbrir: (fila) => void` (en vez de
  `selectStudy`), ambas provistas por `App.jsx` (Task 3).
- Produces: pasa `onAbrir` y `miUid` a `<BandejaEstudios>` (Task 5).

- [ ] **Step 1: Cambiar la firma del componente**

`export default function Dashboard({ indice = [], onAbrir, abrirBusqueda,
duplicateStudy, miUid })` (se retira `selectStudy` del todo).

- [ ] **Step 2: Estado nuevo `soloMios`**

`const [soloMios, setSoloMios] = useState(false);` junto al `search` existente.

- [ ] **Step 3: Aplicar el filtro antes de repartir en las tres sub-bandejas**

Donde hoy se calcula `filteredStudies` (filtro de texto), encadenar el filtro de
`soloMios` en el mismo punto, antes de derivar `prestamoStudies`/
`segmentacionStudies` y antes de calcular `totalMonto`:

```js
const filteredStudies = studies
  .filter(s => !soloMios || s.uid === miUid)
  .filter(s =>
    String(s.ent || '').toLowerCase().includes(search.toLowerCase()) ||
    String(s.nit || '').toLowerCase().includes(search.toLowerCase()) ||
    String(s.anio || '').includes(search)
  );
```

El KPI "Total Estudios"/"Monto Analizado"/"Última Modificación" sigue calculándose
sobre `studies` hoy — cambiar esas tres referencias a `filteredStudies` para que,
con "Solo mis estudios" activo, los KPI también sean los propios (decidido en el
diseño: si alguien marca el filtro, espera ver SUS números).

- [ ] **Step 4: El checkbox "Solo mis estudios", junto al buscador de texto**

En el mismo bloque donde está el `<input>` de búsqueda (línea ~88-99), agregar un
`<label>` con checkbox:

```jsx
<label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400 mt-3 cursor-pointer select-none">
  <input
    type="checkbox"
    checked={soloMios}
    onChange={(e) => setSoloMios(e.target.checked)}
    className="rounded border-zinc-300 dark:border-zinc-700 text-[#0FA3A1] focus:ring-[#0FA3A1]/50"
  />
  Solo mis estudios
</label>
```

- [ ] **Step 5: Pasar `onAbrir`/`miUid` a las tres `<BandejaEstudios>`**

Reemplazar `selectStudy={selectStudy}` por `onAbrir={onAbrir}` y agregar
`miUid={miUid}` en cada una de las tres instancias (general/préstamo/segmentación).

- [ ] **Step 6: Build y lint**

Run: `npm run build --prefix frontend && npm run lint --prefix frontend`
Expected: el build puede seguir en rojo si `BandejaEstudios.jsx` todavía espera
`selectStudy` — confirmarlo en verde al cerrar el Task 5, no aquí.

- [ ] **Step 7: Commit**

```bash
git add frontend/src/components/Dashboard.jsx
git commit -m "feat: Dashboard.jsx - filtro Solo mis estudios sobre la bandeja global"
```

---

### Task 5: `BandejaEstudios.jsx` — abrir filas ajenas, distinguir de quién son, ocultar Duplicar

**Files:**
- Modify: `frontend/src/components/BandejaEstudios.jsx`

**Interfaces:**
- Consumes: prop `onAbrir: (fila) => void` (en vez de `selectStudy`), prop
  `miUid: string`, ambas provistas por `Dashboard.jsx` (Task 4). Cada fila de
  `estudios` ya trae `uid` y `actualizadoPorNombre` (de `listarEstudiosGlobal`,
  Task 2).

- [ ] **Step 1: Cambiar la firma del componente**

`export default function BandejaEstudios({ titulo, estudios, abiertoPorDefecto =
true, onAbrir, duplicateStudy, miUid })` (se retira `selectStudy`).

- [ ] **Step 2: La fila abre con `onAbrir(study)`, no `selectStudy(study.id)`**

En el `<tr onClick={...}>` (línea 77) y el `onKeyDown` (línea 79), cambiar
`selectStudy(study.id)` por `onAbrir(study)` en ambos sitios — `onAbrir` recibe la
fila completa porque decidir propio/ajeno necesita `study.uid`.

- [ ] **Step 3: Línea "de Fulano" para una fila ajena**

Bajo la razón social (línea 95, `<td className="py-3 px-4 font-medium ...">{study.ent}</td>`),
si `study.uid && study.uid !== miUid`, agregar una línea pequeña con el mismo
criterio de redacción que ya usan `BuscarEmpresaAnio.jsx` ("última edición de X") y
la barra de estado de un estudio ajeno abierto ("· de {duenoNombre}"):

```jsx
<td className="py-3 px-4 font-medium text-zinc-900 dark:text-zinc-100">
  {study.ent}
  {study.uid && study.uid !== miUid && (
    <div className="text-[11px] font-normal text-zinc-400">
      de {study.actualizadoPorNombre || 'otro consultor'}
    </div>
  )}
</td>
```

- [ ] **Step 4: Ocultar "Duplicar" en una fila ajena**

El botón "Duplicar" (línea 116-122) solo se pinta si `!study.uid || study.uid ===
miUid`. Envolver el `<button>` existente en esa condición (si queda sin botones la
celda de "Acciones" para una fila ajena, no hace falta un placeholder: una celda
vacía es un resultado válido, no un hueco visual raro, dado que ya no hay botón de
borrar tampoco).

- [ ] **Step 5: Build y lint**

Run: `npm run build --prefix frontend && npm run lint --prefix frontend`
Expected: ambos en verde — con esto cerrado, también deben quedar en verde los
Steps 5/6 pendientes de los Tasks 3 y 4.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/components/BandejaEstudios.jsx
git commit -m "feat: BandejaEstudios.jsx - abrir filas ajenas y distinguir de quién son"
```

---

### Task 6: Cierre — pruebas completas y despliegue confirmado

**Files:** ninguno nuevo; verificación de todo lo anterior.

- [x] **Step 1: Suite completa**

Run: `npm test`
Expected: mismo resultado base que antes de este plan (3305 pasan / 42 fallos
preexistentes de fixtures de PDF ajenas a este cambio) — sin fallos nuevos.
Corrido 2026-12-16: 3354 pruebas, 3305 pasan, 42 fallos — exactamente los 42
preexistentes (fixtures de PDF del Cpanel retirado), sin fallos nuevos.

- [x] **Step 2: Lint y build del frontend**

Run: `npm run lint --prefix frontend && npm run build --prefix frontend`
Expected: ambos en verde.
Corrido 2026-12-16: lint encontró un import muerto nuevo (`listarEstudios` sin
uso en `App.jsx`, resto de la migración a `listarEstudiosGlobal` del commit
`f308db3`) — retirado. Build en verde tras el fix, sin cambio de hash en
`public/gestor-reportes` (ya se descartaba por tree-shaking).

- [x] **Step 3: Smoke test**

Run: `node frontend/smoke_panel.mjs`
Expected: sin regresión (no cubre `Dashboard.jsx`/`BandejaEstudios.jsx`
directamente, pero confirma que el resto de componentes que sí renderiza sigue
sano tras el cambio de `App.jsx`).
Corrido 2026-12-16: todas las comprobaciones pasaron, sin regresión.

- [x] **Step 4: Confirmar con el usuario antes de desplegar**

Antes de ejecutar el Step 5, confirmar explícitamente: desplegar
`firestore.rules`+`firestore.indexes.json` a `pruebas` y a producción es una
acción difícil de revertir sobre datos reales — mismo criterio que el resto de
esta Fase.
Confirmado explícitamente 2026-12-16: el usuario pidió desplegar a ambos
entornos de una vez ("no hay usuarios en caliente en el sistema").

- [x] **Step 5: Desplegar reglas e índice — juntos, nunca por separado**

Run (pruebas primero): `firebase deploy --only firestore:rules,firestore:indexes -P pruebas`
Run (producción, tras confirmar que pruebas quedó bien): `firebase deploy --only firestore:rules,firestore:indexes`
Expected: ambos despliegues sin error; el índice nuevo puede tardar en terminar de
construirse (collection-group sobre 70+ documentos) — confirmar con `firebase
firestore:indexes --project <proyecto>` que su estado final es `READY`, no
`CREATING`, antes de dar el Step por cerrado.
Ejecutado 2026-12-16. El primer intento falló: Firestore rechazó el índice de
`actualizadoEn` (un solo campo, `queryScope: COLLECTION_GROUP`) declarado como
entrada de `indexes` ("this index is not necesary, configure using single
field index controls") — un índice de un solo campo a nivel de todo el grupo
de colecciones no se declara como compuesto, va como `fieldOverrides`.
Corregido (commit `4bfc492`), desplegado sin error a `pruebas` y a
producción, confirmado `READY` en ambos con
`firebase firestore:indexes --project <proyecto>`. Además, a pedido explícito
del usuario, se corrió `firebase deploy` completo (Hosting + Functions) en los
dos entornos para dejarlos sincronizados — confirmado por hash de bundle
(`index-WUxCq2G8.js` en los dos).

- [x] **Step 6: Nota pendiente — verificación visual**

Dejar anotado en `docs/superpowers/2026-12-15-contexto-estudios-compartidos.md`
que la bandeja global (Step 4.1) quedó implementada y desplegada, pero su
verificación visual en navegador (abrir una fila ajena, marcar/desmarcar "Solo mis
estudios", confirmar que "Duplicar" no aparece en filas ajenas) sigue pendiente por
falta de navegador en esta sesión — mismo pendiente que el resto de la Fase 2.

- [x] **Step 7: Commit**

```bash
git add docs/superpowers/2026-12-15-contexto-estudios-compartidos.md
git commit -m "docs: cerrar Step 4.1 (bandeja global) - desplegado, verificación visual pendiente"
```
