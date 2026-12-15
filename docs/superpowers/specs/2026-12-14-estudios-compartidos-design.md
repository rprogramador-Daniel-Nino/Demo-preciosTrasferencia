# Estudios compartidos entre todos los usuarios registrados

**Fecha:** 2026-12-14
**Decisión de negocio:** Don Carlos — los estudios dejan de ser del consultor que los
creó y pasan a ser información del equipo: cualquier usuario registrado puede ver las
empresas y estudios que ya existen, y generar o actualizar su información.

Este documento cubre cuatro cambios relacionados: (1) el modelo de datos compartido,
(2) el nuevo flujo de la bandeja, (3) un bug de gasto de IA en el análisis del sector,
y (4) la limpieza de la botonera del generador de informe. Los tres primeros dependen
entre sí (2 y 3 solo tienen sentido sobre el modelo de datos de 1); el cuarto es
independiente y puede implementarse aparte.

**Este documento no es la última palabra de nadie.** Dos decisiones de arquitectura ya
se conversaron con el usuario antes de escribirlo (quedan marcadas como tal, con su
razón) — el resto son propuestas a confirmar en la sección de preguntas abiertas.

---

## Cambio 1 — Modelo de datos compartido

### Cómo funciona hoy

Todo vive bajo `usuarios/{uid}/…` (`frontend/src/services/firestoreRepo.js:40-68`):
`estudios`, `clientes`, `comparablesHistoricas`, `eeffComparables`, cada uno en el
espacio exclusivo de quien los creó. `firestore.rules:59-69` (`esMiembro()`/`esDueno()`)
hace el aislamiento estructural, no solo por campo.

**Esto no siempre fue así, y el cambio de vuelta no es gratis.** El commit `c631474`
(pablo-barreto, 2026-08-03, *"estudios privados de cada consultor, compartibles uno a
uno"*) dice, en su propio mensaje:

> "La base se montó con lectura y escritura comunes a todo el equipo, y el resultado
> fue que un estudio creado por una persona aparecía modificado por otra sin que
> ninguna lo supiera." […] "los identificadores se derivan del dato —el NIT en
> clientes, la razón social normalizada en comparablesHistoricas—, de modo que en una
> colección común dos personas que trabajen el mismo cliente pelean por el mismo
> documento y la segunda no puede escribir."

Las colecciones compartidas de entonces siguen en `firestore.rules:539-573` como zona
de solo lectura y borrado del propio dueño (para que cada quien recupere lo que haya
quedado ahí), y `migrarDesdeRaiz` (`firestoreRepo.js:857-902`) es la migración que ya
se corrió una vez para vaciarlas. Antes de proponer "deshacer" esa decisión hay que
explicar por qué esta vez es distinto — y sí lo es:

**Ya existe lo que faltaba en agosto.** Desde entonces el equipo construyó, para la
compartición opt-in (`fa3b143`, *"compartir un estudio con permiso de edición"*):

- **Detección de conflicto de escritura**, en transacción:
  `escribirEstudioSinPisar` (`firestoreRepo.js:153-182`) relee el documento dentro de
  una `runTransaction`, compara la marca de tiempo conocida contra la de la nube y, si
  alguien más escribió entre medias, devuelve `{conflicto: true, quien}` en vez de
  pisar. Esto es exactamente lo que pide este cambio ("como mínimo, la última
  modificación con su autor y fecha, y un aviso si el estudio cambió mientras se
  editaba") — ya construido, solo hace falta generalizarlo.
- **Merge transaccional del catálogo histórico**: `fusionarComparableHistorica`
  (`frontend/src/services/firestoreModelo.js:495-538`) combina lo que ya había con lo
  que trae una carga nueva, sin perder nada ("lo que ya estaba no se pierde"). Mismo
  patrón conservador en `docCliente` (líneas 431-458: un campo vacío nunca sobrescribe
  uno con contenido) y en `docEeff` (líneas 550-614).
- **Un mecanismo de compartir ya en producción**, aunque opt-in: `CompartirEstudio.jsx`
  + `cambiarCompartido`/`leerAccesos` (`firestoreRepo.js:338-386`), con dos listas por
  estudio (`compartidoCon`, `editores`) y las reglas que las protegen
  (`estudioCompartidoConmigo()`, `puedoEditarEsteEstudio()`, `permisosIntactos()` —
  `firestore.rules:210-231`). También existe `listarEstudiosCompartidosConmigo`
  (`firestoreRepo.js:395-445`), una consulta `collectionGroup` sobre `estudios` con
  `where('compartidoCon', 'array-contains', correo)`, con su índice ya desplegado
  (`firestore.indexes.json:27-35`).

**Dato clave sobre rendimiento:** hoy `guardarEstudio` (`firestoreRepo.js:184-208`)
solo pasa por la transacción de conflicto cuando el estudio YA tiene `editores` no
vacío (línea 193: `if (previo && (previo.editores || []).length)`). Es una
optimización deliberada: la mayoría de los estudios no se comparten, y el autoguardado
dispara en cada cambio. Con el modelo nuevo, **todo** estudio está "compartido" por
definición, así que esa condición deja de tener sentido — la transacción debe correr
siempre.

### Diseño propuesto

**Decisión ya tomada con el usuario:** para `estudios` se adopta **(B) mantener la
ruta `usuarios/{uid}/estudios/{id}` + una colección índice delgada para la unicidad**,
no la opción de migrar los documentos a una colección compartida real. Motivo: cero
movimiento de los documentos existentes (que además son grandes — cerca del límite de
1 MiB de Firestore, ver `TOPE_DOCUMENTO` en `firestoreModelo.js:136`), a cambio de
aceptar que el "dueño" del path queda como un accidente histórico sin significado una
vez que cualquiera puede editar.

**Refinamiento que propongo** (a confirmar): tratar cada colección según su propio
costo real de migración, no las cuatro igual:

| Colección | Tamaño típico de documento | Propuesta |
|---|---|---|
| `estudios` | Grande, cerca del tope de 1 MiB | **(B) + índice**: queda en `usuarios/{uid}/estudios/{id}`, se agrega `estudiosIndice/{NIT}-{anio}` |
| `clientes` | Pequeño (nombre, NIT, objeto social) | **(A) migración real** a `clientes/{NIT}` en la raíz — documentos chicos, sin riesgo de tamaño, y es literalmente "las empresas que ya existen" que el usuario pidió poder ver |
| `comparablesHistoricas` | Pequeño | **(A) migración real** a `comparablesHistoricas/{nameKey}` — ya tiene merge transaccional (`fusionarComparableHistorica`) que resuelve exactamente el problema que motivó el split de agosto |
| `eeffComparables` | Pequeño | **(A) migración real** a `eeffComparables/{idEeff}` — mismo razonamiento, `docEeff` ya hace merge conservador |

Es decir: lo único que se queda "a medias" (índice en vez de migración completa) es
`estudios`, porque es la única de las cuatro donde mover el documento es caro y
riesgoso. Las otras tres vuelven a ser colecciones compartidas de verdad, con el
mismo patrón que ya usan `analisisMercado`/`analisisSector`/`vocabularioEeff` (dato
compartido, no por usuario — `firestore.rules:395-510`).

#### `estudiosIndice/{NIT}-{anio}`

Documento mínimo: `{ uid, estudioId, actualizadoEn }`. Se escribe en una transacción
al crear un estudio (`allow create: if esMiembro()`, sin `update` desde el cliente —
solo lo reescribe `borrarEstudio`/un futuro "fusionar duplicados"). Como es un
documento de verdad, Firestore rechaza el segundo intento de crearlo: eso es lo que
cierra la garantía de "no puede haber dos estudios de la misma empresa y año" sin
migrar los `estudios` pesados. Sirve además como lookup barato para "¿ya existe esta
empresa+año?" en el flujo nuevo de la bandeja (Cambio 2), sin necesitar escanear con
`collectionGroup`.

#### Reglas de Firestore — qué cambia en `usuarios/{uid}/estudios/{estudioId}`

```
allow read, update: if esMiembro()  // antes: esDueno(uid) || estudioCompartidoConmigo()
allow create: if esMiembro() && estudioValido(...) && creacionCoherente(...)
allow delete: if esMiembro()  // ver pregunta abierta sobre borrado
```

`compartidoCon`/`editores` y toda la maquinaria de `permisosIntactos()` dejan de
tener trabajo que hacer (cualquier miembro ya puede editar sin estar en esas listas) —
se pueden retirar de las reglas y del `estudioValido`, o dejarse inertes un tiempo por
si queda algún documento viejo que los trae. Recomiendo retirarlos: mantener un campo
que ya no significa nada es la clase de cosa que confunde a la próxima persona que lea
las reglas.

#### Generalizar la detección de conflicto

`guardarEstudio` (`firestoreRepo.js:184-208`) deja de mirar `editores.length` para
decidir si transacciona: con el modelo compartido, **siempre** pasa por
`escribirEstudioSinPisar`. Esto es más caro (una lectura extra por guardado, porque el
autoguardado dispara en cada cambio) — a evaluar si conviene un debounce más largo en
el autoguardado para compensar, o si el costo es aceptable tal cual.

#### Qué pasa con `CompartirEstudio.jsx`

**Decisión confirmada: se retira.** Ya no hay nada que "compartir uno a uno" — todo el
mundo ya tiene acceso, y no tiene sentido mantenerlo. El aviso de conflicto al guardar
(lo que ya devuelve `escribirEstudioSinPisar`) sigue haciendo falta, pero en un
componente aparte, no en éste — a confirmar dónde se consume `conflicto` hoy, si en
algún lado, antes de decidir si hay que construir ese aviso de cero o solo conectarlo.

### Riesgos y plan de migración

**Riesgos residuales de la arquitectura (B) para `estudios`**, incluso con el índice:

1. El "dueño" del path queda fijo para siempre en el uid de quien creó el documento.
   Si esa persona deja el equipo (se borra o deshabilita su cuenta de Google), el
   estudio sigue existiendo y siendo editable por cualquiera — la regla no depende de
   que el uid del path siga siendo una cuenta activa, solo de quien hace la petición
   — pero cualquier herramienta futura que razone "por consultor" (reportes de
   actividad, limpieza) tiene que saber que ese agrupamiento ya no significa nada.
2. Borrado: **decidido** — nadie puede borrar por ahora (`allow delete: if false`),
   hasta que exista un rol admin. Ningún estudio queda huérfano sin dueño que lo
   borre porque, de momento, nadie lo borra.
3. La bandeja global (listar TODOS los estudios de TODOS los usuarios, no solo "los
   míos" o "compartidos conmigo") necesita una consulta `collectionGroup('estudios')`
   nueva, con su propio índice compuesto — hoy el único índice de grupo que existe es
   el de `compartidoCon` (`firestore.indexes.json:27-35`), que deja de usarse.

**Plan de migración:**

1. **Backfill de `estudiosIndice`** para los estudios que ya existen: un script
   (Admin SDK, como `scripts/sembrar-jurisdicciones-no-cooperantes.js`) que recorre
   todos los `usuarios/{uid}/estudios/*` existentes y, por cada uno, intenta crear
   `estudiosIndice/{NIT}-{anio}`.
   - **Detección de duplicados**: si ya existe un índice para ese NIT+año (porque dos
     consultores distintos hicieron, sin saberlo, el estudio de la misma empresa el
     mismo año), el backfill NO sobrescribe: registra el choque en un reporte aparte
     (qué dos `{uid, estudioId}` compiten) y dentro de `estudiosIndice` queda el que
     tenga `actualizadoEn` más reciente — es una resolución automática razonable para
     que el sistema arranque, pero **ninguno de los dos estudios se borra ni se
     oculta**: ambos siguen abribles desde su uid de origen, y el reporte queda para
     que un humano decida si hay que fusionarlos a mano o marcar uno como obsoleto.
     Cuántos casos así hay en la base real es algo que el script debe decir ANTES de
     tocar nada (modo `--dry-run` primero).
   - **Migración real** (copiar documentos, no solo indexar) para `clientes`,
     `comparablesHistoricas` y `eeffComparables`: recorrer cada `usuarios/{uid}/…` y
     escribir en la colección de la raíz reusando las mismas funciones de merge que ya
     existen (`fusionarComparableHistorica` para el catálogo; una versión del mismo
     criterio de `docCliente`/`docEeff` — "un campo vacío no sobrescribe uno con
     contenido" — para fusionar dos copias del mismo NIT/empresa venidas de
     consultores distintos). **No se borra el original** hasta confirmar que la copia
     se leyó bien (mismo criterio que ya usa `migrarDesdeRaiz`).
2. **Backup, sin ensayo previo en pruebas — decidido.** Por tiempo, no se ensaya la
   migración completa en `pruebas` antes: se deja un `gcloud firestore export` de
   `precios-trasnferencia-pruebas` como respaldo general, y la migración real corre
   directo contra producción. Es indispensable, aun así, tomar su propio
   `gcloud firestore export` de `precios-trasnferencia` (producción) inmediatamente
   antes de correr el backfill ahí — es la única red de seguridad que queda una vez
   que se salta el ensayo, y correr el script en modo `--dry-run` primero (contra
   producción, sin escribir nada) para revisar el reporte de duplicados antes de la
   corrida real.
3. **Desplegar `firestore.rules` y `firestore.indexes.json` nuevos** antes de que el
   frontend deje de escribir bajo las reglas viejas — un desajuste entre lo
   desplegado y lo que el cliente espera es exactamente el tipo de error que ya
   documentan los mensajes de error de `firestoreRepo.js` (`esSinPermiso`).
4. **El PHP de cPanel no tiene equivalente de Firestore** (no habla con la base), así
   que este cambio no lo toca — se confirma con una lectura rápida de
   `Cpanel/public_html/api/*.php` antes de dar esto por sentado, porque hoy ese
   directorio aparece borrado en el working tree (ver la nota sobre el árbol sucio) y
   no debería afectar este plan de ningún modo.

### Decisiones (Cambio 1) — confirmadas con el usuario, 2026-12-14

1. **Borrado de un estudio compartido**: la visión final es papelera lógica
   (`estado: 'borrado'` + `borradoPor`/`borradoEn`) con borrado reservado a un futuro
   rol ADMIN (todavía no existe en el sistema — es trabajo aparte). **Por ahora:
   nadie puede borrar un estudio**, ni siquiera quien lo creó. En esta fase no se
   construye la papelera lógica (depende del rol admin, que no es parte de este
   cambio); solo se deshabilita el borrado para todos. `allow delete: if false` en
   las reglas, y el botón/ícono de borrar se retira de `BandejaEstudios.jsx`/
   `Dashboard.jsx` (no se deja visible apuntando a una operación que siempre va a
   fallar).
2. **Backup pruebas ↔ migración en producción**: se confirma que NO hace falta
   ensayar la migración completa en `pruebas` primero por tiempo — se deja un backup
   (`gcloud firestore export`) de `pruebas` como respaldo general, y la migración
   real se corre directo en producción. Se mantiene, como mínimo indispensable, el
   `gcloud firestore export` de producción inmediatamente antes de migrarla (no es
   opcional: es la única red de seguridad que queda dado que se salta el ensayo).
3. **`comparablesHistoricas` y `eeffComparables` también se migran** a colecciones
   compartidas en la raíz, igual que `clientes` y por el mismo motivo.
4. **`CompartirEstudio.jsx` se retira.** No hay ningún escenario de acceso selectivo
   que deba sobrevivir (no hay clientes externos con acceso de solo consulta por
   ahora).

---

## Cambio 2 — Nuevo flujo de la bandeja

### Cómo funciona hoy

`Dashboard.jsx:38-44`: el botón "Nuevo Estudio" llama a `newStudy()` sin pedir nada.
`App.jsx:700`: `const newStudy = () => crearEstudio(estudioEnBlanco())`.
`crearEstudio` (`App.jsx:688-698`) genera un id `study_<Date.now()>`, guarda el
estudio en blanco y lo abre de inmediato en el paso 1 ("contribuyente"). No hay
ningún paso intermedio de búsqueda ni de año.

Lo que SÍ existe ya y se puede reutilizar:

- **Catálogo de empresas**: `clientes` (`listarClientes`, `firestoreRepo.js:515-519`)
  y `nuevoEstudioDesdeCliente(cliente)` (`App.jsx:705-713`), que prellena NIT/razón
  social/CIIU/objeto/representante/actividad desde un cliente ya guardado.
- **Estudios de un mismo contribuyente por año**: `estudiosDelCliente(nit, usuario)`
  (`firestoreRepo.js:529-537`) — hoy limitado al espacio del propio usuario
  (`coleccion(usuario, ESTUDIOS)`), así que bajo el aislamiento actual no encuentra el
  estudio que OTRO consultor haya hecho de la misma empresa. Con el modelo compartido
  del Cambio 1, esta consulta deja de servir tal cual (ya no hay "coleccion del
  usuario" universal) y se reemplaza por lecturas directas a `estudiosIndice` (ver
  abajo).
- **Reutilizar el año anterior**: dos servicios ya existen, pero los dos parten de
  SUBIR UN ARCHIVO, no de leer el estudio del año anterior que ya está en el sistema:
  - `parsePriorStudyFile(file)` (`priorStudyParser.js:91`) — lee e ingiere con Gemini
    Vision OCR un informe anterior (Word/PDF) que el usuario sube.
  - `conciliarConEstudioAnterior` / `parecidoEnElUniverso`
    (`conciliacionEstudioAnterior.js:89,116`) — concilia las comparables leídas de ese
    documento contra el universo de Capital IQ del estudio nuevo.

### Diseño propuesto

**Nuevo flujo** (sustituye el botón directo de `Dashboard.jsx`):

1. Un cuadro de búsqueda de empresa (NIT o razón social) sobre el catálogo
   `clientes` (ya compartido, Cambio 1) — texto libre, reutilizando el patrón de
   `filtrarCatalogo` (`firestoreModelo.js:783-797`), que ya hace exactamente esta
   búsqueda sin acentos ni mayúsculas para el catálogo de comparables.
2. **Decidido**: si la empresa no existe en `clientes`, la bandeja ofrece darla de
   alta ahí mismo, con el mismo formulario que hoy diligencia el paso 1 del wizard
   ("Datos del contribuyente" — `DatosContribuyente.jsx`): mismos campos, misma
   validación (`clienteValido` en las reglas), sin inventar un formulario nuevo —
   solo se reubica/reutiliza ese paso dentro del flujo de la bandeja.
3. Selector de año gravable.
4. Consulta a `estudiosIndice/{NIT}-{anio}`:
   - **Si existe**: trae `{uid, estudioId, actualizadoEn}`. Se muestra el estudio con
     su estado (`leerFilaIndice`, ya devuelve `estado`/`actualizadoPorNombre`/
     `updated`) y un botón "Abrir". No hace falta tocar `leerFilaIndice` — ya lee por
     path completo (`usuarios/{uid}/estudios/{id}`), que es justo el dato que da el
     índice.
   - **Si no existe**: botón "Crear nuevo estudio".
5. Al crear, si `estudiosIndice/{NIT}-{año-1}` existe, **se usa automáticamente como
   base (decidido — no es opcional)**, con una excepción importante que el usuario
   señaló: la matriz de comparables/estados financieros.
   - **Datos del contribuyente, actividad, representante y demás campos del
     estudio**: se copian directo del documento Firestore del año anterior al nuevo
     estudio en blanco, sin preguntar — ya no hace falta que el usuario suba ningún
     Word, porque ese documento siempre está disponible en el sistema compartido.
   - **Matriz de empresas comparables / estados financieros**: aquí NO se copia sin
     preguntar. El usuario pidió explícitamente poder elegir entre dos fuentes,
     porque el Informe Local que de verdad se radicó pudo llevar ediciones manuales
     después de que el sistema lo generó, y esas ediciones no viven en Firestore:
     1. **El informe que el propio sistema generó** el año pasado para ese estudio
        (el `.docx`/HTML ya producido, el mismo que hoy se guarda vía
        `guardarDocx`/`leerDocx`, `plantillaStore.js`) — opción por defecto, más
        rápida.
     2. **Un documento aparte** que el usuario sube a mano (el que de verdad se
        radicó, si difiere del generado) — aquí sí se usa `parsePriorStudyFile`
        (`priorStudyParser.js`) + `conciliarConEstudioAnterior`
        (`conciliacionEstudioAnterior.js`), que es exactamente para este caso: leer
        con OCR un informe ya redactado y conciliar sus comparables contra el
        universo nuevo.
   - La UI debe preguntar, solo para esta matriz, cuál de las dos fuentes usar — el
     resto del estudio se precarga sin preguntar.

**Unicidad**: la creación escribe primero (en transacción) `estudiosIndice/{NIT}-
{año}`; si Firestore rechaza por ya existir, se avisa "ya hay un estudio de esta
empresa para este año" y se ofrece abrir el existente en vez de crear uno nuevo — así
la garantía no depende de que la UI alcance a consultar antes de crear (como sería el
caso con una query previa de "¿existe?").

### Riesgos

- `estudiosDelCliente` deja de poder usarse tal cual (está bajo `coleccion(usuario,
  …)`) — hay que decidir si se retira o se adapta a leer `estudiosIndice` filtrando
  por prefijo de NIT (Firestore permite rango de ids: `where(documentId(), '>=',
  nit+'-'), where(documentId(), '<', nit+'-9999')` o similar) para listar todos los
  años de una empresa de una sola consulta.
- El formulario de alta de empresa nueva (paso 2) necesita decidir reglas mínimas de
  validez (`clienteValido` ya las impone del lado de Firestore) para no crear
  registros vacíos en el catálogo compartido.

### Decisiones (Cambio 2) — confirmadas con el usuario, 2026-12-14

Ambas preguntas quedaron resueltas arriba: alta de empresa reutilizando el formulario
actual de "Datos del contribuyente", y uso automático del año anterior salvo en la
matriz de comparables/EEFF, donde el usuario elige la fuente.

---

## Cambio 3 — Bug de gasto de IA en el análisis del sector

### Cómo funciona hoy (y por qué el síntoma puede no ser lo que parece)

El efecto que decide si llama a la IA está en `ReporteGenerador.jsx:354-408`. Ya lee
lo guardado primero (`leerAnalisisSector(clave)`, línea 367) y **solo** llama a
`pedirAnalisisSector` (que sí gasta IA, línea 119-123) si:

- no hay corrida guardada para esa actividad+año (`!yaTieneEsteAnio`), o
- la corrida guardada está "incompleta" (`corridaSectorIncompleta`, de
  `frontend/src/services/analisisMercado.js` — corridas de antes del 2026-08-13 que
  no traen `narrativa.introduccion`) **y** todavía no se reintentó en esta página
  (`!SECTOR_REGENERADO.has(claveIntento)`).

`SECTOR_REGENERADO` (línea 76) es un `Set` **a nivel de módulo**, declarado así a
propósito ("sobrevive a que el estudio se cierre y se vuelva a abrir") para no
reintentar más de una vez por actividad+año "en toda la vida de la página". Esto
significa que, dentro de UNA sesión de navegador (sin recargar), el componente ya NO
debería regenerar dos veces lo mismo.

**Hipótesis principal, a confirmar con reproducción real antes de tocar nada:** ese
`Set` vive en memoria del navegador y se resetea con cada recarga completa de la
página (F5, cerrar y volver a abrir la pestaña). Según mi memoria de proyecto, hay
~13 corridas de actividad+año que quedaron sin `narrativa.introduccion` de antes del
2026-08-13 y todavía no se regeneraron. Para esas ~13 (no para todas), **cada recarga
completa de la página vuelve a disparar una llamada de IA**, porque el `Set` en
memoria no sobrevive al F5 aunque sí sobreviva a navegar dentro de la SPA. Esto
encajaría con el síntoma reportado ("se vuelve a crear siempre que se carga la
vista") si el usuario (o quien lo reportó) estaba probando con recargas de página en
vez de solo navegando entre estudios.

**Hipótesis secundaria, menos probable:** la narrativa macro (III.A/III.B, el otro
bloque de la Sección III, `analisisMercado`/`redactarNarrativaMacroEnVivo`). A
diferencia del sector, esta SÍ tiene un caché persistido en Firestore por estudio
(`narrativaMacroPorEstudio`, vía `leerNarrativaMacroEstudio`/`necesitaRedaccion`,
`ReporteGenerador.jsx:286-307`), así que en principio es más robusta frente a
recargas — pero no se revisó a fondo `necesitaRedaccion` (`analisisMercadoRedaccion.js`)
en esta ronda, y conviene descartarla con evidencia antes de concluir.

**Decidido: orden invertido respecto al pedido original.** El usuario no confirmó
reproducir antes de tocar código — pidió lo contrario: ajustar el código primero
sobre la base del análisis de arriba, y dejar la reproducción en vivo para el final,
como prueba de que el ajuste ya resolvió el síntoma (no como paso previo al fix).

### Diseño propuesto — ambos arreglos se implementan (decidido)

La causa de fondo no es un bug de lógica — es que persiste un estado "ya se intentó"
únicamente en memoria del navegador, cuando el problema (corridas incompletas) es del
lado del servidor. Se hacen los dos arreglos complementarios:

1. **De una vez**: regenerar manualmente las ~13 corridas pendientes conocidas —
   último paso, después del punto 2, usando el botón ya existente/consolidado (ver
   Cambio 4). Una vez que ninguna esté incompleta, el camino de auto-regeneración ya
   no se dispara más para ellas.
2. **De fondo (defensa permanente)**: mover la marca de "ya se reintentó" de
   `SECTOR_REGENERADO` (memoria del navegador, se resetea en cada F5) a un campo en
   el propio documento de Firestore (`intentoRegeneracionAutomatica: true` en
   `analisisSector/{clave}`), escrito por `generarAnalisisSector`
   (`functions/index.js`) la primera vez que una corrida sale incompleta pese a
   reintentar. Así sobrevive a cualquier recarga de cualquier navegador, no solo a la
   sesión actual — y protege contra corridas incompletas futuras, no solo las ~13 de
   hoy.

Extraer la condición "¿hay que llamar a la IA?" (hoy repartida entre
`corridaSectorIncompleta` y el chequeo de `SECTOR_REGENERADO`) a una función pura en
`frontend/src/services/analisisMercado.js`, testeable sin montar el componente — el
patrón que ya sigue el resto del repo ("servicios puros… con sus pruebas").
- **Prueba que falla con el comportamiento actual y pasa con la corrección**: no hay
  hoy ningún test de `ReporteGenerador.jsx` (es un componente grande, verificado solo
  con `smoke_panel.mjs` y en el navegador, según `CLAUDE.md`). La prueba debe ir sobre
  esa función pura extraída: dado un documento de `analisisSector` completo (con
  `narrativa.introduccion`) y "no se ha intentado antes", la función debe decir "no
  llamar a la IA"; dado uno incompleto y ya intentado (según el nuevo marcador
  persistido), también debe decir "no llamar".

### Decisiones (Cambio 3) — confirmadas con el usuario, 2026-12-14

Orden invertido (ajustar código primero, reproducir al final) y ambos arreglos
(regenerar las pendientes + marcador persistido) se implementan — ver arriba. El
botón de regeneración se consolida en uno solo con el de Cambio 4 (ver esa sección):
automático por defecto, manual solo si el automático falla, informando dónde
conseguir el registro del error.

---

## Cambio 4 — Botonera del generador de informe

### Inventario real (`ReporteGenerador.jsx:1958-2065`, más el banner condicional de
más abajo) — son 7 controles, no 4:

| # | Botón/control | Línea | Condición actual | Qué hace | Propuesta |
|---|---|---|---|---|---|
| 1 | **Cargar/Recargar Criterios de Búsqueda (Capital IQ)** | 1966-1988 | **Siempre visible**, para cualquier tipo de estudio — el comentario dice "siempre disponible" a propósito | Sube de nuevo el export de Capital IQ para completar solo la hoja de criterios de búsqueda, sin tocar las comparables ya seleccionadas | **Decidido**: solo visible si `tipoEstudio === 'estandar'` **y** la tabla de criterios no se cargó (`!study.criteriosScreening?.length`) |
| 2 | **Subir Otra Plantilla Word** | 1990-2008 | Siempre visible | Reemplaza la plantilla activa del estudio | **Conservar** (es uno de los 4 pedidos) |
| 3 | **Volver a marcar** | 2013-2023 | Solo si `plantillaActiva.marcada` | Descarta el marcado por IA guardado y vuelve a marcar la plantilla desde cero | **Decidido: se conserva visible**, tal como está hoy. |
| 4 | **Actualizar información** | 2027-2035 | Siempre visible | Relee análisis de mercado y de sector ya guardados, recalcula la matriz de rechazo, rehace la vista previa — NO gasta IA | **Conservar** (uno de los 4) |
| 5 | **Descargar Word (.docx)** | 2036-2044 | Deshabilitado mientras `analisisMercado === undefined` | Si hay plantilla `.docx` marcada, rellena esa plantilla (`descargarDocx`, línea 1574). **Si no hay plantilla activa, cae a un camino que usa `htmlContent`, que puede estar vacío** si nunca se cargó ninguna plantilla — no hay hoy un fallback automático a `construirHtmlSinPlantilla` | **Conservar, pero corregir su lógica**: si no hay plantilla cargada (`!plantillaActiva`), debe usar `construirHtmlSinPlantilla` (el mismo motor de "Crear sin plantilla") en vez de generar desde un `htmlContent` que puede venir vacío. El nombre del archivo descargado debe decir con cuál de las dos rutas se generó (hoy "Crear sin plantilla" ya lo hace, con el sufijo `_SIN_PLANTILLA_`) |
| 6 | **Crear sin plantilla** | 2049-2057 | Siempre visible y habilitado | Genera un borrador con `construirHtmlSinPlantilla`, sin plantilla ni informe de referencia | **Se retira como botón visible** — su lógica se absorbe en el punto 5, como pide el usuario |
| 7 | **Descargar .doc (anterior)** | 2058-2064 | Siempre visible | Genera un `.doc` (HTML con estilos de Word) a partir de `htmlContent`, la ruta vieja antes del `.docx` real por OOXML | **Se retira**, como pide el usuario |
| — | **Regenerar III.C** | 2173-2182 (banner ámbar) | Solo visible si `sectorIncompleto` (ver Cambio 3) | Rehace la corrida del sector, aunque ya haya una guardada — gasta IA vía `pedirAnalisisSector`, que ya registra el gasto (`registrarUsoIA`) | **Decidido**: se mantiene UN solo mecanismo, no dos botones. El camino automático (el `useEffect` de `ReporteGenerador.jsx:354-408`) sigue intentando solo; si falla, se muestra el botón manual que ya existe en el banner ámbar, pero su mensaje de error debe decir explícitamente dónde encontrar el registro del fallo (hoy `motivoFalloSector` ya guarda el motivo — falta mostrarlo de forma clara junto al botón, en vez de solo en consola, para que quien lo vea sepa qué reportar). No se agrega un botón nuevo y separado en la barra principal. |

### Decisiones (Cambio 4) — confirmadas con el usuario, 2026-12-14

1. "Tipo de estudio global" = `tipoEstudio === 'estandar'` (`TIPOS_ESTUDIO_VALIDOS`,
   `firestoreModelo.js:372`).
2. "Volver a marcar" se conserva visible.
3. Un solo mecanismo de regeneración del sector: automático, con botón manual de
   respaldo solo si el automático falla, mostrando dónde está el registro del error.

---

## Resumen — estado 2026-12-14

Todas las preguntas abiertas quedaron resueltas con el usuario (ver "Decisiones" en
cada sección). Orden de implementación acordado:

1. Cambio 4 (botonera) y Cambio 3 (bug del sector) primero — autocontenidos en
   `ReporteGenerador.jsx`/`analisisMercado.js`, sin tocar Firestore.
2. Reproducción en vivo del Cambio 3 al final, como verificación de que el ajuste
   funcionó — no como paso previo.
3. Cambio 1 (modelo de datos) y Cambio 2 (bandeja) después: requieren cambios de
   `firestore.rules`/`firestore.indexes.json` y un script de migración — el código se
   escribe, pero desplegar reglas y correr la migración contra `pruebas`/producción
   se confirma con el usuario antes de ejecutarse, por ser acciones difíciles de
   revertir.
4. Plan de implementación: `docs/superpowers/plans/2026-12-14-estudios-compartidos.md`
   (actualizado con estas mismas decisiones). Correr `/revisar-ramas-equipo` otra vez
   antes del merge final.
