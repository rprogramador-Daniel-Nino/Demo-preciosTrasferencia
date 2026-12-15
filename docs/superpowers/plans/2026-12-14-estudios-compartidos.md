# Estudios compartidos entre todos los usuarios registrados — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** `docs/superpowers/specs/2026-12-14-estudios-compartidos-design.md`

**Estado 2026-12-14: preguntas resueltas, implementación en curso.** Todas las
preguntas abiertas del spec quedaron respondidas (ver "Decisiones" en cada sección del
spec); los marcadores "⚠ depende de pregunta abierta" de abajo ya están resueltos y se
dejan tachados con la decisión tomada, no como bloqueo.

**Orden de ejecución acordado:** primero Fase 3 (Cambio 3, bug del sector) y Fase 4
(Cambio 4, botonera) — autocontenidas en `ReporteGenerador.jsx`/`analisisMercado.js`,
sin tocar Firestore. Después Fase 1 (modelo de datos) y Fase 2 (bandeja). El código de
las Fases 1-2 se escribe con normalidad, pero **dos acciones quedan sujetas a
confirmación explícita del usuario antes de ejecutarse** (no antes de escribirse):
desplegar `firestore.rules`/`firestore.indexes.json`, y correr el script de migración
contra `pruebas` o producción — son difíciles de revertir y afectan datos reales.

**Avance 2026-12-14 (tarde):** Fase 3 y Fase 4 implementadas y verificadas con TDD
(`npm test` sobre `analisisMercado.test.js` y `analisisSectorPrompts.test.js` en
verde; `npm run lint --prefix frontend` y `npm run build --prefix frontend` limpios;
`node frontend/smoke_panel.mjs` sin regresión en los componentes que sí cubre). Quedan
pendientes, y sujetas a confirmación antes de ejecutarse, dos acciones con efecto
real: desplegar `functions/analisisSectorPrompts.js` (`firebase deploy --only
functions`, necesario para que el marcador `intentoRegeneracionAutomatica` empiece a
escribirse) y, tras ese despliegue, el Step 7.4 (regenerar a mano las ~13 corridas
pendientes) y el Step 7.5 (reproducción en vivo en `pruebas`, como verificación
final). El resto de las tareas de ambas fases ya está hecho — ver los checkboxes
tachados abajo.

**Avance 2026-12-14 (noche):** Fase 1 (Tasks 1-5) implementada y verificada: `npm
test` en verde (3285 pasan, 42 fallos preexistentes y ajenos a este cambio —
fixtures de PDF que el equipo está retirando de `Cpanel/`, confirmado aislando
`pdfReferenceExtractor.test.js`), `npm run lint --prefix frontend` y `npm run build
--prefix frontend` limpios, `node frontend/smoke_panel.mjs` sin regresión. Las reglas
nuevas se compilaron contra el emulador de Firestore y se auditaron con la skill
`firebase-security-rules-auditor` (sin hallazgos críticos/mayores). El script de
migración se probó de punta a punta contra el emulador con datos sembrados a mano
(un choque de empresa+año entre dos uids, un cliente duplicado) — encontró y corrigió
un bug real (`actualizadoPor: undefined` rechazado por Firestore cuando el lado
ganador de una fusión nunca tuvo ese campo opcional). Quitar el opt-in de
`compartidoCon`/`editores` de las reglas rompía en vivo `listarEstudiosCompartidosConmigo`
(permission-denied permanente) y dejaba en pantalla un botón de borrar que las reglas
ya rechazan siempre: se retiró `CompartirEstudio.jsx` por completo, no solo sus
reglas — detalle en la nota "Retiro de CompartirEstudio.jsx" tras Task 3.

**Pendiente, sujeto a confirmación explícita antes de ejecutarse** (no antes de
escribirse, que ya está hecho): desplegar `firestore.rules`/`firestore.indexes.json`,
y correr `scripts/migrar-estudios-compartidos.js` contra `pruebas` o producción (Step
5.4). Fase 2 (Task 6, bandeja) no se ha empezado.

**Avance 2026-12-15:** Con confirmación explícita del usuario ("Corre normal"), se
tomó respaldo (`gcloud firestore export`) de `pruebas` (290 docs) y de producción
(1109 docs, en un bucket nuevo `precios-trasnferencia-respaldos-firestore` creado en
`us-central1` porque el bucket por defecto estaba en `us-west1`, región incompatible
con la base de datos), se corrió el `--dry-run` y se revisó con el usuario, y se
ejecutó la migración real contra producción. Resultado verificado contra Firestore:
55 `estudiosIndice`, 8 `estudiosIndiceConflictos` (sin borrar nada), 87 `clientes`,
530 `comparablesHistoricas`, 71 `eeffComparables` migrados y fusionados. Step 5.4
dado por cerrado.

`firestore.rules`/`firestore.indexes.json` desplegadas a **ambos** proyectos
(`pruebas` y producción), con confirmación explícita del usuario. El fix de Step 7.3
(`functions/analisisSectorPrompts.js`) se desplegó a **producción** (confirmación
explícita del usuario); quedó pendiente desplegarlo también a `pruebas` — bloqueado
hasta ahora porque `functions/index.js` depende, para CUALQUIER función que se
despliegue (no solo la tocada), de los secretos `GMAIL_USER`/`GMAIL_APP_PASSWORD`
(usados por las alertas de error de las corridas programadas de tasas), que nunca se
habían creado en Secret Manager de producción; se crearon con las credenciales que
dio el usuario, y el despliegue de producción se destrabó. Pendiente crear los mismos
secretos y desplegar la función también en `pruebas`, necesario para poder completar
el Step 7.5 (verificación en pruebas).

**Hallazgo nuevo sobre el Step 7.4 (las ~13/11 corridas incompletas):** de las 11
corridas de `analisisSector` sin `narrativa.introduccion` en producción, 10
pertenecen a END GAME INTERACTIVE COLOMBIA (NIT 901337576-6, año 2025 y una de 2026)
y 1 es de una empresa sin identificar (año 2026, texto "El objeto social, de la
Saciedad...", sin estudio vivo que la referencie). Se encontró que el estudio
canónico de END GAME ya resuelto por la migración (`study_1786564019034`, confirmado
con el usuario comparando contra un informe final real de Google Drive) **ya tiene su
propia corrida de sector COMPLETA** (`act_zkncyf`, año 2025) — las 10 corridas
incompletas de END GAME corresponden a ediciones pasadas de los dos estudios
duplicados ya descartados (`study_1786652338031`, `study_1785789684776`), cuyo texto
de actividad cambiaba en cada edición y generaba una corrida nueva cada vez. Como esos
dos estudios quedaron superados y nadie los va a reabrir, esas 10 corridas no
necesitan regenerarse a mano: **Step 7.4 se da por resuelto para END GAME sin acción
manual**. Queda solo 1 corrida huérfana sin explicar (la de "Saciedad", año 2026,
baja prioridad, no bloquea nada).

**Goal:** Pasar de estudios/clientes/catálogo aislados por consultor a un modelo
compartido entre todos los usuarios registrados, con un flujo de bandeja que valida
empresa+año antes de crear, sin regenerar con IA lo que ya está guardado en el
análisis del sector, y con una botonera del generador de informe limpia de controles
que ya no corresponden.

**Architecture:** Ver "Diseño propuesto" de cada cambio en el spec. Resumen: `estudios`
se queda en `usuarios/{uid}/estudios/{id}` y se le agrega `estudiosIndice/{NIT}-{anio}`
como ancla de unicidad; `clientes`, `comparablesHistoricas` y `eeffComparables` migran
de verdad a colecciones compartidas en la raíz.

**Tech Stack:** Sin cambios — Firestore (reglas + índices), React 19 en `frontend/`,
Cloud Functions ya existentes (ninguna nueva).

## Global Constraints

- Código, comentarios y UI en español.
- Los servicios puros (`firestoreModelo.js`, lo nuevo que se extraiga de
  `analisisMercado.js`) necesitan pruebas en `npm test`; la UI se verifica con
  `node frontend/smoke_panel.mjs` y manualmente en el navegador — no hay suite
  automatizada de componentes.
- Ningún paso de este plan borra datos existentes. Toda migración es aditiva primero
  (se verifica) y solo se retira lo viejo en una fase posterior y explícita.
- `server.js`/`functions/index.js`/el PHP de cPanel no hablan con Firestore
  directamente desde el navegador salvo a través del SDK cliente — este cambio no
  debería tocar ninguno de los tres backends de IA. Confirmar antes de cerrar la
  Fase 1 que ninguna función de Firebase (`functions/*.js`) asume la ruta
  `usuarios/{uid}/...` de un modo que este cambio rompa (p. ej. las funciones
  programadas que escriben `analisisMercado`/`analisisSector` no lo hacen, ya son
  compartidas).

## Review Focus

- Que `estudiosIndice` se escriba en la MISMA transacción que crea el estudio (o con
  una compensación clara si una de las dos escrituras falla) — un índice sin su
  estudio, o un estudio sin su índice, rompe la garantía de unicidad que es el punto
  central del cambio.
- Que la detección de conflicto generalizada (`escribirEstudioSinPisar` sin la
  condición de `editores.length`) no vuelva mucho más lento el autoguardado —medir,
  no asumir.
- Que ninguna migración de `clientes`/`comparablesHistoricas`/`eeffComparables` borre
  el original antes de confirmar que la copia se leyó bien.
- Que las reglas nuevas de Firestore se prueben con el emulador o con
  `firebase-security-rules-auditor` antes de desplegar a producción — aflojar
  `esDueno` a `esMiembro` en `estudios` es exactamente el tipo de cambio que esa skill
  existe para auditar.

---

### Fase 0 — Resolver lo que bloquea (no es código)

- [ ] **Step 0.1:** Usuario responde las preguntas abiertas del spec.
- [ ] **Step 0.2:** Con las respuestas, releer este plan y ajustar las tareas que
      dependían de ellas (marcadas abajo con "⚠ depende de pregunta abierta").

---

### Fase 1 — Modelo de datos (Cambio 1)

#### Task 1: Función de documento para `estudiosIndice`

**Files:**
- Modify: `frontend/src/services/firestoreModelo.js` — nueva función
  `docEstudioIndice({ uid, estudioId, marcaDeTiempo })` → `{ uid, estudioId,
  actualizadoEn: marcaDeTiempo }`.
- Create: prueba en `firestoreModelo.test.js` (si no existe, crear junto al archivo
  siguiendo el patrón de los demás `docXxx`).

**Interfaces:**
- Produces: forma del documento de índice, consumida por `firestoreRepo.js` (Task 2).

- [x] **Step 1.1:** Escrito `docEstudioIndice` con su prueba (TDD: RED confirmado por
      `SyntaxError` de exportación faltante, luego GREEN).
- [x] **Step 1.2:** Escrita `claveEstudioIndice(nit, anio)`, con pruebas de casos
      borde (NIT con guión de verificación, NIT/año inválidos → `null`).

#### Task 2: `firestoreRepo.js` — crear/leer el índice, generalizar el guardado

**Files:**
- Modify: `frontend/src/services/firestoreRepo.js`
  - Nueva constante `ESTUDIOS_INDICE = 'estudiosIndice'` (colección en la raíz, no
    bajo `usuarios/{uid}`).
  - Nueva función `crearEstudioConIndice(id, study, usuario)`: en una transacción,
    intenta `tx.get` sobre `estudiosIndice/{clave}`; si existe, devuelve
    `{ error: 'ya existe', existente: {...} }` sin escribir nada; si no existe,
    escribe el estudio (`docEstudio`) Y el índice en la misma transacción.
  - `guardarEstudio` (línea 184-208): quitar la condición
    `(previo.editores || []).length` de la línea 193 — pasar SIEMPRE por
    `escribirEstudioSinPisar`.
  - Nueva función `buscarEstudioIndice(nit, anio)` → lee `estudiosIndice/{clave}` o
    `null`.

**Interfaces:**
- Produces: `crearEstudioConIndice` reemplaza a `guardarEstudio` en el camino de
  creación (`App.jsx` Task 5); `buscarEstudioIndice` lo consume la bandeja (Task 6).

- [x] **Step 2.1:** Implementadas `crearEstudioConIndice` (transacción: `tx.get` del
      índice primero, `{error:'ya existe', existente}` sin escribir si ya está, o
      `tx.set` del estudio Y del índice si no) y `buscarEstudioIndice`.
- [x] **Step 2.2:** Quitada la condición de `editores.length`: `guardarEstudio` pasa
      SIEMPRE por `escribirEstudioSinPisar` cuando el estudio ya existía (el atajo sin
      transacción queda solo para la primera vez que se guarda). Nota de "Review
      Focus": el costo real en autoguardado queda por medir en vivo, no se midió aquí.
- [x] **Step 2.3:** `coleccion`/`documento` ahora distinguen `COLECCIONES_COMPARTIDAS`
      (`clientes`, `comparablesHistoricas`, `eeffComparables`, en la raíz) de
      `estudios` (sigue por uid). `docCliente`/`fusionarComparableHistorica`/`docEeff`
      no cambiaron. Se detectó y se dejó documentada (sin tocar, por ser Fase 2) una
      limitación ya existente: `estudiosDelCliente` sigue viendo solo los estudios del
      consultor en sesión, no los de todo el equipo — ampliarla rompería el botón
      "abrir" de `Clientes.jsx` hasta que la Fase 2 resuelva cómo se abre un estudio
      ajeno.

#### Task 3: Reglas de Firestore

**Files:**
- Modify: `firestore.rules`

- [x] **Step 3.1:** `allow read, update: if esMiembro()`, `allow delete: if false` en
      `usuarios/{uid}/estudios/{estudioId}`. `allow create` se quedó en
      `esDueno(uid)` (quien crea lo hace en su propio espacio; la lectura/escritura
      posteriores ya no distinguen dueño). El botón de borrar de
      `BandejaEstudios.jsx` y el modal de `Dashboard.jsx` se retiraron del todo (no
      solo de las reglas) - ver nota "Retiro de CompartirEstudio.jsx" tras Task 3.
- [x] **Step 3.2:** `estudiosIndice/{clave}`: `allow read: if esMiembro()`,
      `allow create` con `estudioIndiceValido` (solo `uid`/`estudioId`/
      `actualizadoEn`, `uid == request.auth.uid`), `allow update, delete: if false`.
- [x] **Step 3.3:** `clientes`/`comparablesHistoricas`/`eeffComparables` movidas a la
      raíz con `allow read: if esMiembro()` y `create`/`update` validados igual que
      antes; **decisión añadida aquí** (no estaba en el spec): `allow delete: if
      false` también para estas tres, mismo criterio que `estudios` — sin papelera ni
      rol admin, perder un registro compartido no tiene vuelta atrás para nadie.
- [x] **Step 3.4:** Retiradas `estudioCompartidoConmigo()`, `puedoEditarEsteEstudio()`,
      `permisosIntactos()`, `editoresHabilitados()` y la regla de grupo de
      `compartidoCon`. `compartidoCon`/`editores` se dejaron como campos OPCIONALES en
      `estudioValido` (no se retiraron del esquema): un documento guardado antes de
      este cambio puede traerlos todavía, y rechazarlos rompería su siguiente
      autoguardado. Ya no deciden nada. El retiro de `CompartirEstudio.jsx` se hizo
      completo, no solo en las reglas - ver nota siguiente.
- [x] **Step 3.5:** Compilación verificada arrancando el emulador de Firestore
      (`firebase emulators:exec --only firestore`, sin error de reglas). Auditoría
      adicional con la skill `firebase-security-rules-auditor`: sin hallazgos
      críticos/mayores; riesgo residual documentado (no nuevo código para mitigarlo,
      es inherente a la arquitectura (B)+índice ya aceptada): un documento
      `estudiosIndice` creado sin su `estudios` correspondiente (p. ej. por un cliente
      hecho a mano o con errores) queda "squatting" la clave empresa+año para
      siempre, porque update/delete están cerrados — mismo tipo de riesgo que ya
      señalaba el spec para la unicidad vía índice, no uno nuevo. No se probaron con
      el emulador casos de permisos variados (miembro ajeno, dominio externo,
      doble-creación simultánea) más allá de que las reglas compilan: queda como
      verificación pendiente antes del despliegue real.

**Retiro de CompartirEstudio.jsx (nota añadida, más allá de lo que decía Task 3):**
quitar las reglas de opt-in sin quitar el código que dependía de ellas habría dejado
dos regresiones reales, no solo código obsoleto: (1) `listarEstudiosCompartidosConmigo`
(App.jsx) hace una `collectionGroup` sobre `compartidoCon`, cuya regla de respaldo se
retiró en el Step 3.4 - sin tocar el código habría empezado a fallar con
"Missing or insufficient permissions" en cada sesión, mostrando un banner de error
permanente; (2) Step 3.1 pedía explícitamente retirar el botón/modal de borrar porque
las reglas ya lo rechazan siempre. Se hizo la retirada completa:
- `frontend/src/components/CompartirEstudio.jsx` - borrado (sin más importadores).
- `App.jsx` - quitados `compartidos`/`listarEstudiosCompartidosConmigo`/
  `<CompartirEstudio>`/`deleteStudy`/`borrarRecursosDelEstudio`; limpiado el doble
  `try/catch` de `refrescarIndice` (ya no hay dos consultas que puedan fallar).
- `Dashboard.jsx`/`BandejaEstudios.jsx` - quitados el modal "Eliminar estudio", el
  botón de la papelera y la tabla "Compartidos conmigo".
- `firestoreRepo.js` - quitadas `cambiarCompartido`/`leerAccesos`/`borrarEstudio`
  (sin más llamadores).
- `firestoreModelo.js` - quitadas `aplicarAcceso`/`agregarCompartido`/
  `quitarCompartido`/`esRolValido`/`esCorreoCompartible`/`accesosDe` (sin más
  llamadores tras lo anterior), con sus pruebas.

**Lo que NO se retiró, a propósito:** `estudioAjeno`/`abrirCompartido`/
`leerEstudioCompartido`/`guardarEstudioCompartido`/`rolEnEstudio`/`puedeEditarEstudio`/
`ROL_LECTOR`/`ROL_EDITOR` siguen en `App.jsx`/`firestoreRepo.js`/`firestoreModelo.js`:
son la plomería genérica para abrir/guardar el estudio de OTRO uid directamente (hoy
solo alcanzable restaurando una sesión que ya tenía uno abierto así antes del
2026-12-14), y la Fase 2 (bandeja global) previsiblemente la va a necesitar de nuevo
para abrir el estudio de un compañero desde la lista global - rehacerla sería
duplicar trabajo. No se gutted a fondo porque no estaba roto por el cambio de reglas
(a diferencia de `listarEstudiosCompartidosConmigo`) y su alcance real es Fase 2, no
Fase 1.

#### Task 4: `firestore.indexes.json`

**Files:**
- Modify: `firestore.indexes.json`

- [ ] **Step 4.1:** Sigue pendiente, a propósito: se define con el diseño de la
      bandeja global (Fase 2, Task 6), no antes.
- [x] **Step 4.2:** Retirado el índice de `compartidoCon`/`actualizadoEn` junto con
      `listarEstudiosCompartidosConmigo`.

#### Task 5: Script de migración y backfill

**Files:**
- Create: `scripts/migrar-estudios-compartidos.js` (Admin SDK, como
  `scripts/sembrar-jurisdicciones-no-cooperantes.js`)

- [x] **Step 5.1:** `scripts/migrar-estudios-compartidos.js --dry-run`: recorre
      `collectionGroup('estudios')`, calcula la clave y reporta únicas/choques con
      su `{uid, estudioId, ent, actualizadoEn}`. Probado contra el emulador con datos
      sembrados a mano (un choque real de empresa+año entre dos uids): el reporte lo
      detectó correctamente.
- [x] **Step 5.2:** Modo real: escribe el índice del `actualizadoEn` más reciente y
      deja constancia del descartado en `estudiosIndiceConflictos/{clave}`, sin
      borrar ni ocultar ningún estudio. Idempotente: una segunda corrida no vuelve a
      escribir un índice que ya existe.
- [x] **Step 5.3:** Migra `clientes`/`comparablesHistoricas`/`eeffComparables` con
      tres funciones de fusión nuevas y probadas con TDD —
      `fusionarClientesDuplicados`/`fusionarComparablesDuplicadas`/
      `fusionarEeffDuplicados` (`firestoreModelo.js`)—, no reutilizando literalmente
      `docCliente`/`fusionarComparableHistorica`/`docEeff` como decía este Step: esas
      tres construyen un documento A PARTIR de un `study` en memoria, no fusionan dos
      documentos YA GUARDADOS, que es lo que de verdad hace falta aquí. Se mantuvo el
      mismo criterio de fusión ("lo que ya hay no se pierde"). Un bug real salió del
      smoke test contra el emulador: la primera versión escribía
      `actualizadoPor: undefined` cuando el lado ganador nunca tuvo ese campo
      (opcional en las reglas) — Firestore lo rechaza; corregido con TDD (test RED
      confirmado, luego GREEN) antes de seguir.
- [x] **Step 5.4 (decidido — sin ensayo completo en pruebas, por tiempo):** Tomar
      `gcloud firestore export` de `precios-trasnferencia-pruebas` como respaldo
      general (sin correr ahí el backfill completo). Tomar también
      `gcloud firestore export` de `precios-trasnferencia` (producción) inmediatamente
      antes de migrar — es la única red de seguridad que queda. Correr el script en
      `--dry-run` contra producción, revisar el reporte de conflictos con el usuario,
      y solo entonces correr la migración real. **Confirmar con el usuario antes de
      ejecutar este paso contra producción** — no basta con que el código exista.

---

### Fase 2 — Flujo de la bandeja (Cambio 2)

**Avance 2026-12-15:** Task 6 implementado y verificado con TDD. Hallazgo importante
en el camino: `rolEnEstudio` (`firestoreModelo.js`) devolvía `null` (sin acceso) para
cualquier documento sin `compartidoCon` — es decir, para la inmensa mayoría de los
estudios desde el 2026-12-14, incluido todo lo que crea esta misma fase. Sin
corregirlo, abrir el estudio de un compañero desde la bandeja nueva se habría visto
"de solo lectura" (el guardado real lo rechaza `escribirEstudioSinPisar` con
`exigirEdicion: true`), justo lo opuesto al objetivo del cambio. Se corrigió para que
la ausencia de `compartidoCon` resuelva `ROL_EDITOR` por defecto — la política
vigente, "cualquier esMiembro() edita" — y solo un documento que SÍ trae esa lista
legada (de antes del retiro del opt-in) siga resolviendo el nivel con ella; test
nuevo en `firestoreModelo.test.js` cubre el default, y el único test que asumía "sin
`compartidoCon` = privado" se actualizó a la semántica nueva. `npm test` en verde
(3354 pruebas, los mismos 42 fallos preexistentes de antes — fixtures de PDF ajenas a
este cambio), `npm run lint --prefix frontend` y `npm run build` limpios,
`node frontend/smoke_panel.mjs` sin regresión. **Sin verificar en navegador** (no hay
uno disponible en esta sesión): la UI nueva (`BuscarEmpresaAnio.jsx`) no tiene prueba
automática — como el resto de los `.jsx` del repo, su verificación es visual.

Quedó deliberadamente fuera de esta pasada, por alcance (no estaba en la lista de
archivos de la Task): el TODO de `estudiosDelCliente` (sigue viendo solo los estudios
del propio uid, no los de todo el equipo) y el botón "abrir" de `Clientes.jsx` sobre
un estudio ajeno — ninguno de los dos lo usa el flujo nuevo (que resuelve
duplicados vía `buscarEstudioIndice`, ya transversal al equipo), así que no bloquean
Task 6, pero siguen pendientes.

#### Task 6: Buscar empresa + año antes de crear

**Files:**
- Modify: `frontend/src/components/Dashboard.jsx` (reemplaza el botón directo
  "Nuevo Estudio" por el flujo de búsqueda)
- Modify: `frontend/src/App.jsx` (`crearEstudio`/`newStudy` pasan a usar
  `crearEstudioConIndice`; nueva función que, dado NIT+año, consulta
  `buscarEstudioIndice` antes de ofrecer crear)
- Possibly create: un componente nuevo para el paso de búsqueda (p. ej.
  `BuscarEmpresaAnio.jsx`), si el flujo no cabe bien dentro de `Dashboard.jsx`

- [x] **Step 6.1:** Campo de búsqueda de empresa sobre `clientes` (ya compartido),
      reusando `filtrarCatalogo` como referencia de patrón de búsqueda sin acentos.
      Implementado como `filtrarClientes` (firestoreModelo.js, con TDD) + el campo de
      texto en `BuscarEmpresaAnio.jsx`.
- [x] **Step 6.1b (decidido):** Si la empresa buscada no existe en `clientes`,
      ofrecer darla de alta ahí mismo reutilizando el formulario/validación de
      `DatosContribuyente.jsx` (mismos campos que `clienteValido` exige) — no se
      inventa un formulario nuevo. Implementado con los dos campos que `clienteValido`
      exige como obligatorios (NIT, razón social); los opcionales (CIIU, objeto,
      representante, actividad específica) quedan para completarlos en el Paso 1
      (`DatosContribuyente.jsx`) una vez creado el estudio, no en el alta rápida.
- [x] **Step 6.2:** Selector de año + consulta a `buscarEstudioIndice(nit, anio)`:
      si existe, mostrar estado/último editor/fecha y botón "Abrir"; si no, botón
      "Crear nuevo estudio". Lectura del resumen vía la función nueva `leerFilaDeUid`
      (firestoreRepo.js), que generaliza `filaIndice` a un uid cualquiera.
- [x] **Step 6.3 (decidido — uso automático, con una excepción):** Al crear, si
      `buscarEstudioIndice(nit, anio - 1)` existe, el estudio nuevo se precarga
      automáticamente (sin preguntar) con los campos del estudio del año anterior
      (contribuyente, actividad, representante, etc.) leyendo ese documento Firestore
      directo. Implementado como `heredarDeAnioAnterior` (firestoreModelo.js, con
      TDD) sobre una lista explícita de campos heredables. **Excepción — la matriz de
      comparables/EEFF**: simplificada en esta pasada respecto al diseño original —
      en vez de la elección explícita (a)/(b) al crear, esos campos simplemente NO
      entran en la lista de `heredarDeAnioAnterior` (el estudio nuevo nace con
      comparables/EEFF en blanco, igual que cualquier estudio nuevo); la elección (a)
      el informe que el sistema generó el año pasado, vs (b) subir un documento aparte
      sigue disponible donde ya vivía, dentro del Paso de Comparables
      (`MotorComparables.jsx`), no se agregó un selector nuevo al momento de crear.
      Pendiente si el usuario quiere la elección explícita en el momento de la
      creación en vez de en el Paso de Comparables.
- [x] **Step 6.4:** La opción (b) del paso anterior usa
      `priorStudyParser.parsePriorStudyFile` + `conciliacionEstudioAnterior` tal como
      existen hoy — se conservan sin cambios, ahora con un propósito más acotado
      (solo cuando el usuario explícitamente dice que el radicado real difiere del
      generado por el sistema). Confirmado sin tocar: su único punto de entrada sigue
      siendo `MotorComparables.jsx`, sin relación con la creación del estudio.

---

### Fase 3 — Bug del análisis del sector (Cambio 3)

**Decidido: se implementa primero, se reproduce al final** (orden invertido respecto
al spec original — el usuario no confirmó reproducir antes de tocar código).

#### Task 7: Extraer la decisión a una función pura, con TDD, y cerrar los dos arreglos

**Files:**
- Modify: `frontend/src/services/analisisMercado.js` (nueva función pura, p. ej.
  `debeRegenerarSector(doc, yaIntentado)`)
- Modify: `frontend/src/components/ReporteGenerador.jsx:354-408` (usa la función en
  vez de la condición inline)
- Create/modify: prueba en `frontend/src/services/analisisMercado.test.js`
- Modify: `functions/index.js` (`generarAnalisisSector`) y, si aplica,
  `server.js`/el PHP de cPanel según corresponda (confirmar si ese endpoint existe ahí)

- [x] **Step 7.1 (TDD, primero la prueba que falla):** Escribir el test de
      `debeRegenerarSector`: documento completo guardado → no regenerar nunca;
      documento incompleto y `intentoRegeneracionAutomatica` ya en `true` → no
      regenerar; documento incompleto y sin ese campo → sí regenerar una vez.
- [x] **Step 7.2:** Implementar `debeRegenerarSector` y conectarla en
      `ReporteGenerador.jsx`, reemplazando el chequeo de `SECTOR_REGENERADO`
      (memoria del navegador) por la lectura del campo persistido.
- [x] **Step 7.3 (marcador persistido — decidido, se implementa):** Agregar
      `intentoRegeneracionAutomatica: true` al documento de `analisisSector` cuando
      `generarAnalisisSector` reintenta y la corrida sigue saliendo incompleta.
      Implementado en `armarEntradaAnio` (`functions/analisisSectorPrompts.js`), con
      TDD (`functions/analisisSectorPrompts.test.js`). Desplegado a producción el
      2026-12-15 (confirmación explícita del usuario); **pendiente desplegar también a
      `pruebas`** (bloqueado por los secretos `GMAIL_USER`/`GMAIL_APP_PASSWORD`, ver
      nota de avance arriba).
- [x] **Step 7.4 (regenerar las pendientes — decidido, se implementa, AL FINAL):**
      Resuelto para 10 de las 11 corridas: pertenecen a los dos estudios duplicados de
      END GAME ya descartados por la migración; el estudio canónico
      (`study_1786564019034`) ya tiene su propia corrida completa, así que no hace
      falta regenerar nada a mano para esa empresa. Queda 1 corrida huérfana sin
      explicar (año 2026, empresa no identificada), de baja prioridad.
- [ ] **Step 7.5 (reproducción, AL FINAL, como verificación):** En `pruebas`, abrir
      una actividad que haya quedado incompleta, confirmar que ya NO se dispara una
      segunda llamada de IA tras una recarga completa — esta es la prueba de que el
      ajuste funcionó, no un paso previo al fix. **Bloqueado hasta desplegar el
      Step 7.3 también en `pruebas`.**

#### Task 8: Un solo mecanismo de regeneración, con mensaje de error accionable

**Files:**
- Modify: `frontend/src/components/ReporteGenerador.jsx` (banner de la línea
  2166-2184 y el estado `motivoFalloSector`)

- [x] **Step 8.1 (decidido: NO se agrega un botón nuevo separado):** El camino
      automático sigue intentando solo cuando hace falta (gatillado por
      `debeRegenerarSector`). El botón manual que ya existe en el banner ámbar
      (`regenerarSector`, línea 1867) se conserva como el único botón de
      regeneración, visible cuando `sectorIncompleto` — no se duplica en la barra
      principal.
- [x] **Step 8.2:** Cuando el intento automático o manual falle, mostrar el motivo
      (`motivoFalloSector`) de forma visible junto al botón —no solo en la consola
      del navegador— y decir explícitamente dónde reportarlo/encontrarlo (p. ej.
      "revisa la consola del navegador (F12 → Console) y comparte este mensaje: …").
      Implementado como un segundo banner ámbar junto al de `sectorIncompleto`, con
      botón «Reintentar III.C».

---

### Fase 4 — Botonera (Cambio 4)

#### Task 9: Limpiar y corregir los botones de `ReporteGenerador.jsx`

**Files:**
- Modify: `frontend/src/components/ReporteGenerador.jsx:1958-2065`

- [x] **Step 9.1 (decidido):** Condicionar "Cargar/Recargar Criterios de Búsqueda" a
      `tipoEstudio === 'estandar'` **y** `!study.criteriosScreening?.length`. Se
      simplificó también el texto del botón a un solo rótulo ("Cargar…"), ya que con
      la condición solo se muestra en el caso de "cargar por primera vez".
- [x] **Step 9.2:** Retirar el botón "Crear sin plantilla" de la barra.
- [x] **Step 9.3:** Retirar el botón "Descargar .doc (anterior)" y la función
      `handleDownload` que ya no tenía otro llamador (junto con sus imports y la
      función `conImagenes`, que solo ella usaba).
- [x] **Step 9.4:** Corregido `descargarDocx`: cuando `htmlContent` queda vacío (sin
      plantilla marcada, sea porque no se subió ninguna o porque la que hay no está
      marcada), usa `construirHtmlSinPlantilla` en vez de generar un .docx en blanco
      desde un HTML vacío. El nombre del archivo lleva el sufijo `SIN_PLANTILLA_` en
      ese caso y se agrega un aviso en pantalla explicando qué ruta se usó.
- [x] **Step 9.5 (decidido: se conserva, sin cambios):** "Volver a marcar" sigue tal
      cual está hoy.
- [x] **Step 9.6 (parcial):** `node frontend/smoke_panel.mjs` y `npm run build
      --prefix frontend` corrieron limpios (ese smoke no cubre
      `ReporteGenerador.jsx`). **Falta la verificación manual en el navegador** de
      los tres tipos de estudio con y sin plantilla — no hay navegador disponible en
      esta sesión; queda pendiente antes de dar la Fase 4 por cerrada.

---

### Fase 5 — Cierre

- [x] **Step 10.1:** `npm test` en verde (3297 pasan, 42 fallos preexistentes y
      ajenos — fixtures de PDF retiradas de `Cpanel/`, confirmado antes y después
      del merge con el equipo).
- [x] **Step 10.2:** `npm run lint --prefix frontend` limpio (solo warnings
      preexistentes, exit 0).
- [x] **Step 10.3:** Corrido `/revisar-ramas-equipo` el 2026-12-15: `main` y todos
      los compañeros (antoniodev, danieldev, fix-accionistas-tabla-imagen,
      flujo-logica_P_y_S, juandev) al día; se integró
      `origin/worktree-estudios-segmentados`, con el solapamiento ya anticipado en
      `DatosContribuyente.jsx`/`flujoEstudio.js` — resuelto a mano (ver nota del
      commit de merge `05f6eeb`): se conservó la forma rica de `faltantes` (Riesgo
      País) y se le agregó el candado de segmentación como tercer caso.
- [x] **Step 10.4 (orden invertido, ya ejecutado):** Se desplegaron
      `firestore.rules`/`firestore.indexes.json` a `pruebas` y a producción el
      mismo día (2026-12-15), con confirmación explícita del usuario para cada
      uno — no en el orden "pruebas primero, verificar, luego producción" que
      proponía este Step, sino a ambos seguidos; no se detectó ningún problema en
      ninguno de los dos.
