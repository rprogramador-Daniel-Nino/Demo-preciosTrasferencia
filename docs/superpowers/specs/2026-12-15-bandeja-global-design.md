# Bandeja global de estudios (Step 4.1)

**Fecha:** 2026-12-15
**De dónde sale:** `docs/superpowers/plans/2026-12-14-estudios-compartidos.md`, Task 4,
Step 4.1 — dejado pendiente "a propósito" en la Fase 1 porque dependía del diseño de la
bandeja (Fase 2). El contexto completo de lo avanzado en "estudios compartidos" está en
`docs/superpowers/2026-12-15-contexto-estudios-compartidos.md`.

## Intención y por qué

La decisión de negocio de Don Carlos (spec `2026-12-14-estudios-compartidos-design.md`)
es que los estudios dejan de ser del consultor que los creó y pasan a ser del equipo
completo. La Fase 2 ya construyó la mitad de esto: `BuscarEmpresaAnio.jsx` consulta
`estudiosIndice` (de cualquier consultor) antes de crear, así que el flujo de "buscar
antes de crear" ya es transversal al equipo. Pero la tabla de abajo del Dashboard —la
bandeja que se ve al entrar, sin buscar nada— sigue mostrando solo los estudios del uid
en sesión (`listarEstudios(usuario)`, que lee `usuarios/{uid}/estudios`). Alguien que
entra a mirar "qué hay" ve solo lo suyo, que es justo lo que la decisión de negocio
quiere dejar atrás.

## Goals

- La tabla "Todos los estudios" del Dashboard muestra los estudios de **todo el
  equipo**, no solo los del consultor en sesión.
- Un filtro **"Solo mis estudios"** sobre esa misma tabla, para volver rápido a la
  vista de antes cuando hace falta (decidido con el usuario, 2026-12-15).
- Abrir, desde esa tabla, un estudio de un compañero funciona igual que ya funciona
  desde la bandeja de búsqueda (Fase 2): de solo lectura o con edición, según el rol
  que `rolEnEstudio` resuelva.
- Los KPIs de la parte de arriba (Total Estudios, Monto Analizado, Última
  Modificación) pasan a ser del equipo completo — es una consecuencia natural de que
  `indice` se vuelva global, no un cambio aparte.

## Non-goals

- Paginación real (cursor, "cargar más"). La bandeja de hoy ya usa un `limit(200)`
  plano sin paginación; este cambio mantiene ese mismo límite, ahora sobre el total
  del equipo en vez de sobre un solo consultor. Con 70 estudios hoy en producción,
  sobra margen. Si el total se acerca al límite, paginar de verdad es trabajo
  aparte, no de este Step.
- Denormalizar los campos de la tabla en `estudiosIndice` para evitar leer los
  documentos completos de `estudios`. Ver "Approaches" — descartado por ahora.
- Duplicar un estudio ajeno. Se oculta el botón "Duplicar" para filas que no son del
  consultor en sesión (ver "Riesgos"); construir esa función queda para cuando
  alguien la pida.
- Tocar `estudiosDelCliente` (el botón "abrir" de `Clientes.jsx` sobre un estudio
  ajeno) — es el pendiente #4 de la lista, un Step aparte.

## Anti-goals

- Que la bandeja global tarde notoriamente más en cargar que la de hoy para el uso
  normal del equipo (decenas de estudios). Si las mediciones de "Approaches" hubieran
  dado otro resultado (miles de documentos, varios MB), la respuesta correcta habría
  sido la denormalización, no forzar el `collectionGroup` igual.
- Que abrir un estudio de un compañero desde esta tabla se vea "de solo lectura"
  cuando las reglas sí permiten editar — es exactamente el bug que la Fase 2 ya tuvo
  que corregir en `rolEnEstudio` (default a `ROL_EDITOR`); este cambio no debe
  reintroducir una variante del mismo problema por no reusar la plomería existente.

## Constraints

- Código, comentarios y UI en español, como el resto del repo.
- `firestore.rules`/`firestore.indexes.json` se escriben en este Step, pero
  desplegarlos a `pruebas`/producción se confirma con el usuario antes de ejecutarse
  (mismo criterio que toda la Fase 1).
- Los servicios puros necesitan prueba en `npm test`; `Dashboard.jsx`/
  `BandejaEstudios.jsx` se verifican con `smoke_panel.mjs` y a mano en el navegador
  (no hay suite de componentes en este repo) — la verificación visual real queda
  pendiente igual que el resto de la UI de esta Fase, por falta de navegador en esta
  sesión.

## Approaches

**(A) `collectionGroup('estudios')` tal cual, con un índice compuesto nuevo.**
Mismo patrón que ya usaba el retirado `listarEstudiosCompartidosConmigo`: una
consulta de grupo de colecciones, ordenada por `actualizadoEn desc`, con
`limit(200)`, mapeada con la función `filaIndice` que ya existe. Necesita: (1) un
índice `collectionGroup: estudios, queryScope: COLLECTION_GROUP, fields:
[actualizadoEn DESC]` en `firestore.indexes.json`; (2) restaurar una regla
`match /{path=**}/estudios/{estudioId} { allow read: if esMiembro(); }` en
`firestore.rules` (se retiró el 2026-12-14 junto con `compartidoCon`, y sin ella la
consulta se rechaza con "Missing or insufficient permissions" — confirmado leyendo
las reglas actuales, no es una suposición). Costo real medido contra producción hoy:
70 estudios, 5.55 MiB en total (promedio 81 KB, p90 151 KB, máximo 256 KB) — leerlos
todos en cada carga del Dashboard es barato al volumen actual.

**(B) Denormalizar los campos de la tabla en `estudiosIndice`.** `estudiosIndice` ya
es una colección en la raíz (sin `collectionGroup`, índice de un solo campo que
Firestore crea solo). Si cada documento llevara además `ent`/`nit`/`anio`/
`tipoEstudio`/`estado`/`monto`/`actualizadoPorNombre`, la bandeja global podría leer
SOLO esta colección (documentos mínimos) en vez de los `estudios` completos. Pero
`estudiosIndice` hoy es de escritura única a propósito (`allow update, delete: if
false`, Step 3.2 de la Fase 1) — exactamente lo que cierra la garantía de unicidad.
Mantener esos campos al día exigiría: relajar la regla para permitir actualizar
SOLO los campos de exhibición (nunca `uid`/`estudioId`), y tocar cada ruta de
guardado (`crearEstudioConIndice`, `guardarEstudio`, `guardarEstudioCompartido`)
para que también escriba el espejo. Es la opción que escala mejor a largo plazo,
pero es var más trabajo e introduce más superficie de riesgo (una regla de
seguridad más permisiva) para un problema que, medido, no existe todavía.

**Elegida: (A).** Con 5.55 MiB/70 documentos reales, (B) es resolver un problema de
escala que no está presente — exactamente el tipo de cosa que CLAUDE.md pide no
hacer ("no diseñar para requisitos hipotéticos futuros"). Si el total de estudios
del equipo crece un orden de magnitud y la carga del Dashboard se vuelve
perceptiblemente lenta, (B) queda documentada aquí como el camino siguiente.

## Decisiones ya tomadas (en la conversación)

- Filtro "Solo mis estudios" sobre la tabla ya global: **sí**, además de la vista
  "Todos los estudios" (2026-12-15, confirmado con el usuario).
- Enfoque (A) sobre (B): decidido arriba, con la medición real como razón.

## Lo que decide este documento (para que el builder no tenga que adivinar)

### Dónde vive la nueva consulta

Nueva función en `frontend/src/services/firestoreRepo.js`, junto a `listarEstudios`:

```js
/** Índice para el tablero: los estudios de TODO el equipo (2026-12-15, Step 4.1).
 *  `collectionGroup` porque no se conoce de antemano el uid de cada estudio — por
 *  eso hace falta su propio índice compuesto (`firestore.indexes.json`) y su propia
 *  regla de lectura (`match /{path=**}/estudios/{estudioId}` en firestore.rules,
 *  sin la cual Firestore rechaza la consulta entera, no documento por documento). */
export async function listarEstudiosGlobal(tope = 200) {
  const consulta = query(collectionGroup(db, ESTUDIOS), orderBy('actualizadoEn', 'desc'), limit(tope));
  const instantanea = await getDocs(consulta);
  return instantanea.docs.map(d => {
    const datos = d.data();
    const uid = d.ref.parent.parent ? d.ref.parent.parent.id : '';
    /* Mismo precalentamiento de caché que ya hace `listarEstudios` para lo propio
       (hallazgo del builder check, 2026-12-15): sin esto, el primer autoguardado de
       cualquier estudio propio tras abrir el Dashboard gastaba un `getDoc` extra en
       `metaPrevia()` que antes evitaba. Se recuerda para TODAS las filas, no solo
       las del uid en sesión — no cuesta nada extra (ya se leyó el documento) y de
       paso adelanta lo que `leerEstudioCompartido` volvería a recordar si luego se
       abre un estudio ajeno desde esta misma tabla. */
    if (uid) recordarMeta(uid, ESTUDIOS, d.id, datos);
    return { ...filaIndice(d.id, datos), uid };
  });
}
```

`listarEstudios(usuario)` (la de un solo uid) NO se retira: la sigue usando
cualquier otro consumidor que de verdad necesite solo lo propio (hoy no hay otro,
pero no es este Step el que decide retirarla — ver "Riesgos").

### `firestore.indexes.json` — índice nuevo

```json
{
  "collectionGroup": "estudios",
  "queryScope": "COLLECTION_GROUP",
  "fields": [{ "fieldPath": "actualizadoEn", "order": "DESCENDING" }]
}
```

### `firestore.rules` — regla restaurada, con la condición nueva

Dentro de `match /databases/{database}/documents { ... }`, junto a los demás
`match /{path=**}/...` si los hay, o al nivel que corresponda según la estructura
actual del archivo:

```
// Collection-group: la bandeja global (Step 4.1) consulta TODOS los `estudios` sin
// conocer el uid de antemano. La regla anidada bajo `usuarios/{uid}` no cubre esto
// — Firestore exige una regla aparte con comodín recursivo para collectionGroup.
// Existió antes (ligada a `compartidoCon`) y se retiró el 2026-12-14; esta versión
// usa la misma condición que ya protege la ruta conocida (`esMiembro()`), sin volver
// a depender de `compartidoCon`.
match /{path=**}/estudios/{estudioId} {
  allow read: if esMiembro();
}
```

Solo `read`: crear/actualizar/borrar siguen pasando por la regla anidada existente
(`usuarios/{uid}/estudios/{estudioId}`), que ya los cubre por la ruta conocida.

**Hallazgo del builder check (2026-12-15), resuelto:** `{path=**}` también matchea
CERO segmentos, así que esta regla nueva alcanzaría igual a la colección raíz
`estudios/{estudioId}` (línea 557 de `firestore.rules` hoy) — el resto por migrar
del modelo anterior a 2026-08-03, que a propósito solo deja leer/borrar a
`esMioEnLaRaiz()`, más restrictivo que `esMiembro()`. Verificado contra Firestore
(2026-12-15): esa colección está **vacía en producción y en pruebas**, y su propia
regla ya tiene `allow create, update: if false` — no hay ningún camino de cliente
por el que pueda volver a tener documentos. Eso es exactamente la condición que el
comentario de esa sección pedía para retirarla ("se retira cuando se confirme que
ya no queda nada aquí"). **Se retira como parte de este Step**: el bloque
`match /estudios/{estudioId} { ... }` (líneas 557-560) y la función
`esMioEnLaRaiz()` (551-555) se borran de `firestore.rules`, junto con su comentario
de sección — así la regla nueva de collection-group no se superpone con nada, en
vez de documentar una superposición que ya no hace falta tener.

### `App.jsx`

- `refrescarIndice` pasa a llamar `listarEstudiosGlobal()` en vez de
  `listarEstudios(usuario)`.
- El parche de una sola fila tras el autoguardado (hoy gateado por `if
  (!estudioAjeno)`, con el comentario "nunca estuvo en indice") se generaliza: para
  un estudio propio sigue usando `leerFilaIndice(activeStudyId, usuario)`; para uno
  ajeno pasa a usar `leerFilaDeUid(estudioAjeno.duenoUid, activeStudyId)` — misma
  forma de fila, ya la devuelve esa función (ver `firestoreRepo.js:377-382`). Ambos
  casos actualizan la misma fila de `indice` por `id`.
- `abrirEstudioDesdeBusqueda` (ya existe, línea ~716) se reutiliza tal cual como el
  manejador "abrir" de la tabla del Dashboard — no hace falta una función nueva, ya
  decide propio vs. ajeno por `fila.uid`. Se pasa a `Dashboard`/`BandejaEstudios` en
  vez de `selectStudy` a secas.
- `Dashboard` recibe una prop nueva, `miUid={usuario && usuario.uid}` (hoy no recibe
  `usuario` en absoluto), para que la tabla sepa qué filas son propias (filtro "Solo
  mis estudios", ocultar "Duplicar" en ajenas, mostrar "de Fulano").

### `Dashboard.jsx`

- Nueva prop `miUid`; nueva prop `onAbrir` (en vez de `selectStudy`) que se pasa a
  `BandejaEstudios` como manejador de clic de fila.
- Filtro "Solo mis estudios": un `<label>`/checkbox simple junto al buscador de
  texto existente (no un tercer cuadro de búsqueda aparte). Estado local
  `soloMios` (booleano, por defecto `false` — la bandeja abre mostrando todo el
  equipo, que es el punto de este cambio). Cuando está activo, filtra
  `filteredStudies` por `s.uid === miUid` antes de repartir en las tres tablas
  (general/préstamo/segmentación) — mismo lugar donde ya se aplica el filtro de
  texto, para que ambos combinen sin pisarse.
- Los KPIs (`studies.length`, `totalMonto`, última modificación) se calculan sobre
  la lista YA filtrada por "Solo mis estudios" cuando está activo — si alguien
  marca el filtro, espera ver SUS números, no los del equipo con una tabla filtrada
  debajo. Sin el filtro activo, siguen siendo los del equipo completo.

### `BandejaEstudios.jsx`

- Prop `selectStudy` se renombra a `onAbrir` (recibe la fila completa, no solo el
  id) — porque decidir propio/ajeno necesita `fila.uid`, que un `id` a secas no
  trae. El `onClick`/`onKeyDown` de la fila pasan de `selectStudy(study.id)` a
  `onAbrir(study)`.
- Prop nueva `miUid`, para dos cosas en la misma fila:
  - Si `study.uid && study.uid !== miUid`: una línea pequeña bajo la razón social,
    `de {study.actualizadoPorNombre || 'otro consultor'}` — mismo campo
    (`actualizadoPorNombre`) y la misma redacción que ya usa
    `BuscarEmpresaAnio.jsx` ("última edición de X") y la barra de estado de un
    estudio ajeno abierto ("· de {duenoNombre}"), para no inventar un tercer
    criterio de a quién se le atribuye un estudio.
  - El botón "Duplicar" solo se pinta si `!study.uid || study.uid === miUid` (los
    estudios propios, listados por `listarEstudios`, nunca traen `uid` en su fila
    hoy — así que `!study.uid` cubre ese caso sin tocar `filaIndice`).

## Riesgos

- **Builder check (2026-12-15):** un agente revisó este documento antes de pasarlo a
  aprobación y encontró dos puntos reales, ya resueltos arriba (ver las notas en
  "`firestore.rules`" y en la función `listarEstudiosGlobal`): la colección raíz
  `estudios` (resto premigración) quedaba alcanzada por la regla nueva de
  collection-group, y la nueva consulta no precalentaba `cacheMeta` como sí hace
  `listarEstudios`. Ambos se cerraron con verificación directa contra Firestore, no
  solo razonando sobre el código.
- **La regla de collectionGroup es el punto más fácil de olvidar.** Si se despliega
  el índice sin la regla (o al revés), la consulta falla con "Missing or
  insufficient permissions" — el mismo síntoma del incidente de hoy. Desplegar
  ambos (`firestore.rules` y `firestore.indexes.json`) juntos, no por separado.
- **`listarEstudios(usuario)` queda sin ningún consumidor** tras este cambio (hoy
  solo lo usaba `refrescarIndice`). No se retira en este Step — no es su alcance, y
  alguien podría necesitarla para algo puntual (p. ej. un reporte "mis estudios" en
  otro lugar). Si tras este cambio de verdad no la usa nadie más, retirarla es
  limpieza para otro momento, no de este Step.
- **El filtro "Solo mis estudios" interactúa con las 3 sub-bandejas (general,
  préstamo, segmentación).** Se decidió aplicarlo ANTES de repartir por tipo (mismo
  punto que el filtro de texto), para que las tres respeten el filtro igual — nunca
  "mis estudios" solo en la general y el total del equipo en las otras dos.
- **No se puede verificar en navegador en esta sesión.** La verificación visual real
  (clic en una fila ajena, confirmar que abre con el rol correcto; marcar y
  desmarcar el filtro) queda pendiente, igual que el resto de la UI de esta Fase.

## Lo que queda al constructor

- Redacción exacta de los comentarios (más allá del contenido técnico ya fijado
  arriba).
- Dónde exactamente insertar el nuevo bloque `match /{path=**}/estudios/{estudioId}`
  dentro de `firestore.rules` (junto a qué sección, con qué comentario de
  transición) — el contenido de la regla ya está decidido arriba.
- Clases Tailwind exactas del checkbox "Solo mis estudios" y de la línea "de
  Fulano" (seguir el estilo ya existente en `Dashboard.jsx`/`BandejaEstudios.jsx`,
  sin inventar un sistema de diseño nuevo).
- Si hace falta una prueba unitaria nueva en `firestoreModelo.test.js` para alguna
  pieza de lógica que se extraiga como función pura (p. ej. el filtro combinado
  texto+"solo míos") — `filtrarClientes` ya sentó el patrón de extraer el filtrado a
  una función pura testeable; evaluar si el filtro de Dashboard amerita lo mismo o
  si es simple al punto de no necesitarlo (es una decisión menor, no cambia lo que
  se construye).
