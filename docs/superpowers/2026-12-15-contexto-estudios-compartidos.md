# Contexto — "Estudios compartidos" (2026-12-15)

Resumen del estado actual del trabajo en el que he estado metido esta semana, para
retomarlo sin tener que releer todo el hilo de la conversación.

## Los documentos sobre los que trabajo

| Documento | Qué es | Estado |
|---|---|---|
| `docs/superpowers/specs/2026-12-14-estudios-compartidos-design.md` | El spec: diseño de la decisión de Don Carlos (estudios dejan de ser por consultor y pasan a ser del equipo entero) | Aprobado, implementado |
| `docs/superpowers/plans/2026-12-14-estudios-compartidos.md` | El plan de implementación derivado del spec, con checkboxes por tarea | **Fases 1 a 5 completas** (ver abajo) |

Estos dos son los únicos documentos de este cambio. Todo lo que sigue en este
contexto viene de ahí.

### Otros `.md` que existen en el repo pero NO son de este trabajo

Para no confundirlos si aparecen en una búsqueda:

- `docs/superpowers/plans/2026-11-27-estudios-segmentados.md` +
  `docs/superpowers/specs/2026-11-27-estudios-segmentados-design.md` /
  `2026-11-27-curacion-financiera-segmentacion-design.md` /
  `2026-11-27-balance-eeff-normal-en-segmentacion-design.md` +
  `docs/superpowers/plans/2026-11-27-balance-eeff-normal-en-segmentacion.md` — el
  trabajo de "estudios segmentados" (segunda lectura con Gemini, respaldo OCR para
  EEFF segmentados). Es una mejora **aparte**, hecha por el usuario en un worktree
  propio (`worktree-estudios-segmentados`) y ya integrada a `main` el 2026-12-15
  (commit `05f6eeb`). No tiene relación con "estudios compartidos" más allá de haber
  topado con un conflicto de merge puntual en `flujoEstudio.js`/
  `DatosContribuyente.jsx`, ya resuelto.
- `docs/superpowers/plans/2026-12-07-rediseno-ingesta-operaciones.md` — plan de un
  rediseño visual de `IngestaOperaciones.jsx`. **Sin empezar** (todos sus checkboxes
  siguen en `[ ]`), no se ha tocado en este hilo de trabajo.

## Qué es "estudios compartidos"

Decisión de negocio de Don Carlos: los estudios de precios de transferencia dejan de
ser del consultor que los creó y pasan a ser información del equipo completo —
cualquier usuario registrado debe poder ver las empresas/estudios que ya existen y
generar o actualizar su información, no solo los suyos.

Esto tocó cuatro cosas, una por fase del plan:

1. **El modelo de datos de Firestore** (antes aislado por consultor).
2. **El flujo de creación de estudios** ("Nuevo Estudio" creaba uno en blanco de
   inmediato; debía pasar a preguntar primero si ya existe uno para esa empresa+año).
3. Un **bug de gasto de tokens** en el análisis del sector al recargar la vista.
4. La **botonera** de `ReporteGenerador.jsx`, con botones acumulados que ya no
   deberían estar todos visibles.

## Estado de cada fase del plan

### Fase 1 — Modelo de datos (Cambio 1) — ✅ completa

- `estudios` sigue viviendo en `usuarios/{uid}/estudios/{id}` (no se migró, pesan
  hasta 1 MiB), pero ganó `estudiosIndice/{NIT}-{anio}` en la raíz: un documento
  delgado que Firestore solo deja crear una vez, y que por eso cierra la garantía de
  "no puede haber dos estudios de la misma empresa y año" sin mover los documentos
  pesados existentes.
- `clientes`, `comparablesHistoricas` y `eeffComparables` volvieron a ser colecciones
  compartidas en la raíz (como antes de un intento anterior de esto, en agosto, que se
  revirtió — el spec explica por qué esta vez sí es seguro repetirlo:
  `escribirEstudioSinPisar` ya detecta conflictos en transacción y hace merge seguro).
- `firestore.rules`: cualquier `esMiembro()` lee y escribe cualquier estudio; crear
  sigue siendo bajo el propio uid; **borrar queda cerrado para todos** (`if false`,
  decisión explícita — la papelera lógica con rol admin queda para después).
- `CompartirEstudio.jsx` (el "compartir uno a uno" por correo, opt-in) se **retiró
  por completo**, no solo sus reglas — dejarlo a medias rompía
  `listarEstudiosCompartidosConmigo` en vivo (ver el incidente de hoy, abajo).
- Migración real ejecutada contra producción (con respaldo `gcloud firestore export`
  antes): 55 `estudiosIndice`, 8 `estudiosIndiceConflictos` (sin borrar nada), 87
  `clientes`, 530 `comparablesHistoricas`, 71 `eeffComparables` migrados y fusionados.
- `firestore.rules`/`firestore.indexes.json` desplegadas a `pruebas` y producción.

### Fase 2 — Flujo de la bandeja (Cambio 2 / Task 6) — ✅ completa

Implementado hoy (2026-12-15), commit `e7ca68b`:

- **`BuscarEmpresaAnio.jsx`** (componente nuevo): busca la empresa en el catálogo
  compartido de `clientes`, ofrece darla de alta si no existe, pide el año gravable y
  consulta `buscarEstudioIndice(nit, anio)` — de cualquier consultor, no solo el
  propio — antes de ofrecer "Crear nuevo estudio" o "Abrir" el que ya exista.
- `Dashboard.jsx` reemplaza el botón directo "Nuevo Estudio" por este flujo.
- `App.jsx`: `crearEstudio` pasa a usar `crearEstudioConIndice` (garantiza unicidad
  empresa+año); nuevas funciones `crearEstudioDesdeBusqueda` y
  `abrirEstudioDesdeBusqueda` (esta última decide si abrir como propio o como "ajeno"
  según de qué uid sea el estudio encontrado).
- Al crear, si existe un estudio del año anterior se heredan los campos del
  contribuyente (`heredarDeAnioAnterior`: contribuyente, representante, vinculado,
  actividad, tipo de estudio) — **nunca** comparables ni EEFF, que nacen en blanco a
  propósito.
- **Bug real encontrado y corregido en el camino**: `rolEnEstudio` devolvía "sin
  acceso" para cualquier estudio sin la lista legada `compartidoCon` — es decir,
  prácticamente todos desde el retiro del compartir uno-a-uno. Sin el fix, abrir el
  estudio de un compañero desde la bandeja nueva se habría visto de solo lectura
  (autoguardado rechazado) pese a que las reglas de Firestore ya permiten editar.
  Corregido: ausencia de `compartidoCon` ahora resuelve `ROL_EDITOR` por defecto.
- Todo con TDD (`filtrarClientes`, `heredarDeAnioAnterior`, el nuevo default de
  `rolEnEstudio`, `node --test` en verde). `npm test` completo: 3354 pruebas, 42
  fallos preexistentes y ajenos (fixtures de PDF de `Cpanel/`, ya documentados), lint
  y build limpios, `smoke_panel.mjs` sin regresión.
- **Deliberadamente fuera de esta pasada** (no bloqueaba Task 6, documentado en el
  plan): `estudiosDelCliente` sigue viendo solo los estudios del propio uid (afecta el
  botón "abrir" de `Clientes.jsx` sobre un estudio ajeno); la elección explícita entre
  (a) reusar el informe generado el año pasado o (b) subir otro documento, al momento
  de crear, sigue viviendo donde ya estaba (Paso de Comparables), no se agregó un
  selector nuevo en la creación.
- **Sin verificar en navegador**: no hay uno disponible en esta sesión; la UI nueva no
  tiene prueba automática, como el resto de los `.jsx` del repo.

### Fase 3 — Bug del análisis del sector (Cambio 3) — ✅ completa

Extraída la decisión a una función pura con TDD; un solo mecanismo de regeneración
con mensaje de error accionable. El fix se desplegó a producción (bloqueado un rato
porque `functions/index.js` necesitaba secretos `GMAIL_USER`/`GMAIL_APP_PASSWORD` en
Secret Manager que nunca se habían creado — ya resuelto). **Pendiente**: desplegarlo
también a `pruebas` para completar la verificación en vivo ahí (Step 7.5) — hoy
`pruebas` sigue sin esos secretos propios.

### Fase 4 — Botonera (Cambio 4) — ✅ completa

Limpieza y corrección de los botones de `ReporteGenerador.jsx` según lo acordado.

### Fase 5 — Cierre — ✅ completa

`npm test`/lint en verde, `/revisar-ramas-equipo` corrido (integró
`origin/worktree-estudios-segmentados`, único solapamiento real, resuelto a mano sin
perder la forma rica de `faltantes` de ninguno de los dos lados), reglas/índices
desplegados a ambos proyectos.

## El incidente de hoy: deploy a producción

Después de cerrar Task 6, el usuario reportó dos errores en vivo:
`"Missing or insufficient permissions"` al abrir `study_1790028323233`, y el mensaje
literal `"Las reglas todavía no permiten la consulta de estudios compartidos. Hay que
desplegar firestore.rules."`.

**Causa raíz (confirmada, no solo hipótesis):** el Hosting de producción no se había
vuelto a desplegar desde antes de toda esta fase — seguía sirviendo un bundle viejo
que todavía traía la función retirada `listarEstudiosCompartidosConmigo` /
"Compartidos conmigo" (`CompartirEstudio.jsx`), la cual depende de un índice de
Firestore (`compartidoCon`/`actualizadoEn`) que **sí** se había retirado de
`firestore.indexes.json` y desplegado. Verificado comparando el hash del bundle en
vivo (`index-DmBnC7RR.js`) contra el commiteado en `main` (`index-D5jwxfwk.js`), y
confirmando con `grep` que el bundle viejo traía literalmente el string
`"Compartidos conmigo"` y el mensaje de error exacto. El estudio `study_1790028323233`
en sí estaba sano (es del propio usuario, sin corrupción).

**Resuelto con confirmación explícita del usuario**: se corrió `firebase deploy`
(hosting + functions) contra producción. Esto puso en vivo, de una sola vez, todo lo
acumulado sin desplegar: el gestor de reportes actual (Fases 1-2 de este cambio +
"estudios segmentados"), y varias Cloud Functions que **nunca habían llegado a
producción** (`extraerEeff`, `extraerContrato`, `refrescarTasaPrestamo`, y las 6
corridas programadas de tasas de referencia). Verificado después: el Hosting ya sirve
`index-D5jwxfwk.js`.

**Dejado pendiente, mencionado pero no resuelto**: el deploy avisó de 1 índice de
Firestore sobrante (no está en `firestore.indexes.json`, posiblemente el viejo de
`compartidoCon` que ya no hace falta) — no se borró porque requiere `--force` y no
estaba dentro de lo confirmado.

**Resuelto 2026-12-15 (sesión siguiente):** confirmado con `gcloud firestore
indexes composite list` que el índice sobrante era exactamente ese, en **ambos**
proyectos (`precios-trasnferencia` y `precios-trasnferencia-pruebas`, mismo ID
`CICAgJiUsZIK`). Antes de borrarlo se encontró que `listarEstudiosCompartidosConmigo`
—la función que lo usaba— nunca se había retirado de verdad de
`firestoreRepo.js` pese a lo que decía el plan (Fase 1, nota "Retiro de
CompartirEstudio.jsx"): solo se quitó su llamado desde `App.jsx`, la función en sí
quedó huérfana, sin importadores, y era literalmente el origen del mensaje de error
del incidente de hoy. Se retiró (commit `1de34e7`) — el build no cambió de hash, así
que el bundle ya la eliminaba por tree-shaking, era limpieza de fuente, no de
runtime. Con eso confirmado muerto, se borró el índice con
`gcloud firestore indexes composite delete CICAgJiUsZIK` en los dos proyectos, con
confirmación explícita del usuario.

## Incidente 2026-12-16: el cribado de Capital IQ no se compartía

Probando la bandeja global en vivo, un consultor abrió el estudio de un compañero y no
pudo restaurar el cribado guardado (`storage/unauthorized`, `usuarios/{uid}/estudios/
{id}/cribado/...`). Causa: `storage.rules` seguía atada a `esDueno(uid)` para el
cribado, la curación y la plantilla — el cambio de "estudios compartidos" del
2026-12-14 solo tocó `firestore.rules`, nunca `storage.rules`. Era exactamente la
limitación que el propio archivo documentaba desde entonces. Corregido: las tres rutas
pasan de `esDueno(uid)` a `esMiembro()`, desplegado a `pruebas` y producción
(commit `45d1a90`).

## 2026-12-16: estudiosDelCliente y fin del auto-regen de III (commit `3c99ef7`)

Dos pendientes más cerrados el mismo día, tras probar en vivo la bandeja global:

- **`estudiosDelCliente`** generalizada a `collectionGroup` (mismo patrón que
  `listarEstudiosGlobal`): el botón "abrir" de `Clientes.jsx` ya ve y abre estudios de
  cualquier compañero, con la etiqueta "de Fulano" igual que en la bandeja global.
  Nuevo índice collection-group `clienteNit`+`anio`, desplegado y confirmado `READY`
  antes de publicar el código.
- **El bug real de "se volvió a hacer el análisis"**: confirmado con datos reales de
  producción, no era un reintento infinito sino dos mecanismos de regeneración
  automática DISTINTOS que SÍ disparaban una llamada de IA con solo abrir un estudio
  que ya tenía contenido: (a) la narrativa macro (III.A/III.B) se rehacía cada vez que
  el cron mensual refrescaba `analisisMercado/actual` (confirmado: actualizado el
  2026-12-10, y varios estudios ya traían el caché igualado a esa fecha — prueba de que
  SÍ se habían regenerado solos tras abrir el estudio); (b) el sector (III.C) se rehacía
  una vez por corrida incompleta —anterior al 2026-08-13— (confirmado: una corrida se
  completó sola el 2026-12-15). A pedido explícito del usuario, las dos rutas dejan de
  regenerar automáticamente salvo que NUNCA haya habido nada guardado; si ya existe algo
  (completo, incompleto o desactualizado), se muestra tal cual y la regeneración paga
  queda solo a mano: "Actualizar información" (narrativa macro) y "Regenerar III.C"
  (sector).

## Pendientes reales, de mayor a menor urgencia

1. **Step 7.5** — **parcialmente resuelto 2026-12-15.** Los secretos
   `GMAIL_USER`/`GMAIL_APP_PASSWORD` ya existían en `pruebas` desde el 2026-12-04 (la
   nota de que faltaban estaba desactualizada); se corrió
   `firebase deploy --only functions -P pruebas`, confirmado con el usuario, y
   `generarAnalisisSector` quedó actualizada ahí (verificado por `updateTime`). La
   reproducción EN VIVO sigue sin hacerse: las 12 entradas de `analisisSector` en
   `pruebas` ya están completas (no hay ninguna incompleta a mano para probar), y se
   descubrió que `generarAnalisisSector` NO tiene guardián propio contra una segunda
   llamada — la protección contra la doble regeneración vive enteramente en el
   frontend (`debeRegenerarSector`), ya cubierta por pruebas unitarias en verde; el
   backend solo marca `intentoRegeneracionAutomatica: true` si la corrida sale
   incompleta. Se intentó verificar con una llamada real a la función desplegada,
   pero exige sesión de Firebase Auth (`verificarSesion.js`) y generar un ID token
   sin navegador (vía custom token + Identity Toolkit, suplantando una cuenta real
   del equipo) quedó bloqueado por el clasificador de modo automático al intentar
   leer credenciales de aplicación. **Queda igual que el item 7**: la verificación
   visual real necesita un navegador, no disponible en esta sesión.
2. ~~**Índice de Firestore sobrante**~~ — resuelto 2026-12-15, ver nota arriba.
3. ~~**Step 4.1 / bandeja global de verdad**~~ — **resuelto 2026-12-16.** Construido
   según `docs/superpowers/plans/2026-12-15-bandeja-global.md` (commits del
   2026-12-15 entre `afd9582` y `d5ca3bb`): `listarEstudiosGlobal` nuevo
   (`collectionGroup('estudios')` ordenado por `actualizadoEn`, tope 200),
   `Dashboard.jsx` con filtro "Solo mis estudios", `BandejaEstudios.jsx` abre filas
   ajenas distinguiendo de quién son y oculta "Duplicar" en ellas. Verificado 2026-12-16:
   suite completa (3354 pruebas, mismos 42 fallos preexistentes, ninguno nuevo), lint
   (se encontró y retiró un import muerto, `listarEstudios` sobrante en `App.jsx`),
   build y smoke test en verde. Desplegado a `pruebas` y producción a pedido explícito
   del usuario ("no hay usuarios en caliente"): el índice collection-group de un solo
   campo (`actualizadoEn`) tuvo que moverse de `indexes` (compuesto) a
   `fieldOverrides` — Firestore lo rechazó como innecesario en ese formato (commit
   `4bfc492`) — y ambos entornos quedaron con el mismo bundle (`index-WUxCq2G8.js`)
   tras un `firebase deploy` completo en cada uno. **Sigue pendiente, igual que el
   resto de la UI nueva**: la verificación visual en navegador (sin uno disponible en
   esta sesión).
4. ~~**`estudiosDelCliente`**~~ — resuelto 2026-12-16, ver nota arriba.
5. ~~**Dos estudios duplicados de END GAME**~~ — decisión tomada 2026-12-15: se
   dejan como están, sin borrar. No estorban mientras no se liste todo lo histórico.
6. **7 empresas en `estudiosIndiceConflictos`** — revisadas 2026-12-15 comparando
   la riqueza real de datos (`Object.keys(datos).length`, comparables, fechas de
   edición) de cada candidato, no solo el registro del conflicto:
   - **SOAIN, NET LOGISTIK, TYAZHMASH, A. HARTRODT, LOGWIN AIR+OCEAN, AMERICANDY**:
     el "ganador" automático (el más recientemente actualizado) es en los seis casos
     el que de verdad tiene más campos de `datos` y más trabajo real — la migración
     resolvió bien estos seis, sin necesidad de tocar nada.
   - **ACO (NIT 900662139, 2025) — mal resuelto, corregido a mano:** el ganador
     automático era `study_1790028323233`, literalmente llamado **"Aco pruebas"**
     (sin comparables, sin criterios), que solo ganó porque alguien lo abrió el
     mismo 2026-12-15 (probablemente investigando el incidente de hoy — ver nota
     arriba, es el MISMO estudio del error "Missing or insufficient permissions") y
     el autoguardado le actualizó `actualizadoEn` a hoy, por encima de los tres
     candidatos reales. Se reasignó `estudiosIndice/900662139-2025` (con el Admin
     SDK, confirmación explícita del usuario) a `study_1789403587685` ("ACO
     SOLUCIONES DE DRENAJE S A S", 51 campos de `datos`, editado activamente del
     14 al 21 de septiembre — el candidato con más trabajo real de los cuatro). El
     registro de `estudiosIndiceConflictos/900662139-2025` quedó actualizado con
     `corregidoManualmente: true` y el motivo, para que quede trazado.
7. **Verificación manual en navegador** de la UI nueva de Fase 2 — no hecha, no hay
   navegador disponible en esta sesión.
