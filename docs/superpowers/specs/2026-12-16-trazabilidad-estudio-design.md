# Trazabilidad y auditoría de cambios dentro del estudio

**Fecha:** 2026-12-16
**Pedido por:** el usuario, a raíz del modelo de estudios compartidos (2026-12-14).
**Estado:** borrador para aprobación. Nada de esto está implementado.

## Intención

Desde el 2026-12-14 cualquier miembro del equipo puede editar cualquier estudio. El
autoguardado reescribe el documento entero y solo conserva al **último** editor
(`actualizadoPor`, `actualizadoPorNombre`, `actualizadoEn`): lo que había antes, y quién
lo puso, desaparece. Si alguien cambia una cifra de operaciones, saca una comparable del
rango o reescribe el margen, no queda rastro.

Se quiere una vista **dentro del estudio** que muestre quién cambió qué, cuándo y de qué
valor a qué valor, para seguir la trazabilidad de un estudio y hacer difícil el fraude
(alterar una cifra y que no se note).

## Cómo funciona hoy (verificado en el código)

- Autoguardado: `App.jsx:184-360`, con retardo de 1,5 s (`RETARDO_GUARDADO`). Cada pausa
  de edición es una escritura. Escribe por `escribirEstudioSinPisar`
  (`firestoreRepo.js:183`), que hace `tx.set` del documento completo armado por
  `docEstudio` (`firestoreModelo.js:288`).
- El estudio vive en `usuarios/{uid}/estudios/{id}`; el `{uid}` es el de quien lo creó y
  ya no limita el acceso (`firestore.rules`, `match /estudios/{estudioId}`). Borrar está
  prohibido (`allow delete: if false`).
- `datos` es un mapa plano de campos (`ent`, `nit`, `t_s`, `t_c`, `t_op`, `comparables`,
  `prestamos`, `operacionAdicional`, `criteriosScreening`, `motorConfig`, `etapaMaxima`,
  `estado`, …) más cosas voluminosas o generadas (`matrizRechazo`, `cribadoIQ`,
  `embudoSeleccion`, `gastoIA`, narrativas de IA). Lo que no cabe en Firestore
  (`CAMPOS_SOLO_LOCALES`: `universo`, `iaMatch`, imágenes de anexos) vive en el navegador.
- `functions/index.js` solo tiene `onRequest` y `onSchedule`; no hay ningún disparador
  de Firestore todavía. Las funciones están en `us-central1`.
- El menú lateral (`Layout.jsx:24`) lista las 6 etapas; `etapaAlcanzable`
  (`flujoEstudio.js:264`) devuelve `true` para cualquier id que no sea una etapa, así que
  una entrada nueva no queda bloqueada por el candado.

### Hallazgo que condiciona el diseño: la autoría no es confiable

`modificacionCoherente` (`firestore.rules`) exige `actualizadoPor == request.auth.uid`
**solo si el campo viene** (`!('actualizadoPor' in datos) || …`), y `estudioValido` no
lo exige en `tieneTodos`. Un cliente que escriba directo a Firestore, sin pasar por la
aplicación, puede omitir `actualizadoPor` y el cambio queda sin autor. `creacionCoherente`
tampoco lo comprueba al crear. Un registro de auditoría construido sobre ese campo
tendría un hueco exactamente donde se quiere cerrar. **Hay que endurecer las reglas**
(ver más abajo).

Esas dos funciones son compartidas: también las usan `chats`, `clientes`,
`comparablesHistoricas` y `eeffComparables`, y `firestoreModelo.js` omite `actualizadoPor`
a propósito en varios de esos documentos cuando el origen no lo tenía. Por eso el
endurecimiento **no edita** las funciones compartidas: se crean variantes solo para
`estudios` (`creacionEstudioCoherente`, `modificacionEstudioCoherente`).

## Objetivos

1. Cada guardado que cambie un **campo clave** deja un evento con: quién, cuándo, qué
   campo (con etiqueta legible y etapa a la que pertenece), valor anterior y valor nuevo.
2. El registro es **append-only y a prueba de alteración desde el navegador**: ningún
   cliente puede crear, editar ni borrar eventos.
3. Una **vista de solo lectura dentro del estudio**, siempre accesible (no bloqueada por
   el candado de etapas), con línea de tiempo, filtros y resumen por persona.
4. Que **nada cambie sin rastro**: los campos fuera del catálogo no se detallan, pero su
   nombre queda anotado en el evento.

## No-objetivos (v1)

- Alertas o notificaciones por cambios sospechosos.
- Exportar el registro (CSV/PDF).
- Auditar lo que no está en el documento de Firestore: anexos (IndexedDB), cribado de
  Capital IQ y curación (Storage). Es un trabajo aparte.
- Restringir quién ve el registro: lo ve cualquier miembro, como el resto del estudio.
- Revertir un cambio desde la vista.
- Reconstruir historia anterior al despliegue: el primer evento es el primer guardado
  después de desplegar, y la vista lo dice.
- Auditar las colecciones que están **fuera** del documento del estudio, aunque lo
  alimenten: `narrativaMacroPorEstudio/{id}` (texto de la Sección III, escribible por
  cualquier miembro), `comparablesHistoricas`, `eeffComparables`, `clientes` y
  `estudiosIndice`. La vista lo dice en una nota al pie ("registro de los campos clave
  del estudio"); no promete trazabilidad total.

## Anti-objetivos (lo que haría fallar esto aunque "funcione")

- Que el autoguardado se vuelva más lento o falle por culpa de la auditoría: el registro
  se escribe después, en el servidor, y nunca bloquea al guardado.
- Una línea de tiempo ilegible por ruido (cada pausa de tecleo como evento suelto, o
  cada contador de gasto de IA).
- Que la vista permita editar, o que algo de ella llegue al informe Word.
- Atribuir un cambio a quien no lo hizo.

## Enfoques considerados

| | A. Cloud Function (elegido) | B. El navegador anota al guardar |
|---|---|---|
| Quién escribe el registro | Disparador de Firestore con Admin SDK | `guardarEstudio` en el cliente |
| ¿Se puede saltar? | No: ve toda escritura al documento | Sí, escribiendo directo a Firestore |
| Costo | Una función nueva + una invocación por guardado | Ninguno extra, pero una escritura más por guardado |
| Riesgo | Primer disparador de Firestore del proyecto (región, Eventarc) | El registro no sirve contra el caso que motiva el pedido |

El usuario aceptó A. B se descarta porque, con reglas que no pueden revisar el contenido
de `datos`, quien quiera ocultar un cambio solo tiene que no pasar por la aplicación.

## Diseño

### 1. Módulo puro de comparación — `functions/auditoriaEstudio.js`

CommonJS, sin dependencias de Firebase, probado en `functions/auditoriaEstudio.test.js`
(lo recoge `npm test`). Vive en `functions/` porque el único que lo ejecuta es el
disparador; la vista no lo importa (los eventos son autodescriptivos).

`compararEstudios(antes, despues) → { cambios, otrosCampos, truncado }`

**Catálogo de campos clave.** Entradas `{ campo | test(clave), etiqueta, grupo, tipo }`,
por forma y no por empresa:

| Grupo (etapa) | Campos |
|---|---|
| Contribuyente (1) | `ent`, `nit`, `anio`, `ciiu`, `objeto`, `representante`, `actividad_especifica`, `tipo_estudio`, `vinc`, `vinc_id`, `pais_vinc`, `vinc_tipo`, `tipo_vinculacion`, `sintesisContratos` (texto: solo "modificado") |
| Operaciones (2) | `operacionAdicional` (monto y filas), `prestamos` (por posición y campo), `monto_operacion`, `tasasPrestamo` |
| Estados financieros (3) | todo campo `^t_` (rubros: `t_s`, `t_c`, `t_op`, `t_ar`, …), `t_activos_detalle` (resumen), `t_gastos`, `t_camposAMano`, `segmentoSeleccionado`, `seg_excluido`, `seg_motivo`, `useadj`, `prime`, `pli` |
| Comparables (4) | `comparables` (altas, bajas y cambios por nombre normalizado), `cmode`, `criteriosScreening` (por clave), `motorConfig` (por clave), `causaPerdidasSector` |
| Estado del estudio | `etapaMaxima`, `estado`, `finalizado` |

Tipos de diferencia: `escalar` (antes/después), `lista` (altas/bajas/cambios por
identidad), `objeto` (por clave, un nivel), `opaco` (texto largo o bloque generado: solo
"modificado", sin valores).

**Tres clases de campo**, para que nada cambie sin rastro:

1. *Clave* (catálogo): se registra con valores.
2. *Ruido* (lista explícita de exclusión): `gastoIA`, `_estudioId`, y lo que ya no viaja
   a la nube. No se registra.
3. *Resto*: no se detalla, pero su nombre va en `otrosCampos`. Si mañana se agrega un
   campo nuevo al estudio y nadie lo cataloga, el evento igual dice "se modificó `x`".

Las cadenas se recortan a 200 caracteres y un evento admite como máximo 50 cambios
(`truncado: true` si hubo más). Número y texto se comparan normalizados (`'7.37'` y
`7.37` no son un cambio), pero el valor registrado es el original.

### 2. Disparador — `functions/index.js`

`onDocumentWritten('usuarios/{uid}/estudios/{estudioId}')`, región `us-central1` (a
verificar contra la ubicación de la base antes de desplegar).

- Sale rápido si `antes.datos` y `despues.datos` son iguales.
- **Autor**: `despues.actualizadoPor`. El nombre y el correo se resuelven con
  `getAuth().getUser(uid)` (Admin), no con `actualizadoPorNombre` del documento.
- **Fecha**: el `updateTime` del documento, no la hora del cliente.
- Si no hay `cambios` ni `otrosCampos`, no escribe nada.
- **Idempotente**: el id del evento es el `event.id` del disparador, y la transacción
  comprueba dentro de sí misma si ese documento ya existe antes de asignar `seq`.
  Firestore entrega "al menos una vez", así que un reintento no duplica ni avanza `seq`.
- **Reintentos activados** (`retry: true`). Si la invocación agota los reintentos, el
  hueco lo detecta y declara el siguiente evento (ver "Autocuración").
- Creación del estudio: un evento `creado`, sin diff.

**Autocuración: ningún guardado puede desaparecer sin dejar huella.** Un evento que no
llega (documento demasiado grande para el disparador, reintentos agotados, entrega
perdida) no puede quedar sin registro: es justo el caso de fraude que motiva esto. Por
eso el documento de cabecera (`auditoriaCabeza/actual`) guarda también `estadoClave`, una
instantánea compacta de los campos clave tras el último evento registrado. Cada evento
compara el `antes` del propio disparador contra ese `estadoClave`:

- Coinciden (lo normal): el evento registra el diff `antes → despues`, con su autor exacto.
- No coinciden: se registra primero un evento `salto` con el diff `estadoClave → antes`,
  marcado como "ocurrió entre dos registros; autor indeterminado", y luego el evento
  normal. El cambio aparece aunque su evento se haya perdido.
- Si el disparador no trae `antes`/`despues` (payload demasiado grande), la función lee el
  documento con el Admin SDK y marca el evento `atribucionIncierta`.

Esto convierte el límite de tamaño del payload de Eventarc en un problema de precisión de
autoría y no de pérdida. **El límite exacto no está confirmado**: la documentación
consultada no lo declara. El constructor debe probarlo en `pruebas` con un estudio de
~900 KB antes de desplegar a producción.

### 3. Colección y reglas

`usuarios/{uid}/estudios/{estudioId}/auditoria/{eventoId}`:

```
seq          número consecutivo por estudio
en           timestamp (updateTime del documento)
porUid, porNombre, porCorreo
tipo         'creado' | 'modificado'
cambios      [{ campo, etiqueta, grupo, tipo, antes, despues }]
otrosCampos  [nombres]
truncado     boolean
hashPrevio, hash
```

Reglas: `allow read: if esMiembro(); allow create, update, delete: if false;`. Solo el
Admin SDK escribe (las reglas no lo afectan). La regla de collection-group
`/{path=**}/estudios/{estudioId}` no cubre `auditoria`.

**Endurecer la autoría** (parte de este trabajo): en las variantes nuevas para
`estudios` (`creacionEstudioCoherente`, `modificacionEstudioCoherente`, copias de las
compartidas más esta exigencia), exigir `'actualizadoPor' in datos &&
datos.actualizadoPor == request.auth.uid`. La aplicación siempre lo envía
(`docEstudio`); los scripts administrativos usan Admin y no pasan por las reglas.
`chats`, `clientes`, `comparablesHistoricas` y `eeffComparables` quedan como están.

**Orden.** El orden autoritativo es `seq`: se asigna dentro de la transacción sobre
`auditoriaCabeza/actual`, que serializa los eventos. La vista pagina y muestra por `seq`
descendente (índice de un solo campo, sin índice compuesto) y enseña `en` como la hora de
cada cambio. Si dos guardados llegan invertidos, el orden mostrado difiere de la hora real
en segundos; lo cubre la autocuración (el estado encadenado sigue siendo coherente).

**Cadena de hash** (se construye como **última fase separable**: si se recorta, el resto
funciona igual): cada evento lleva `hash = SHA-256(hashPrevio + JSON canónico del evento
sin hash)`, calculado en la misma transacción de la cabecera. La cadena se verifica en
orden `seq`. Detecta ediciones y borrados intermedios hechos por alguien con acceso de
administrador (el único que puede tocar la colección) que no recalculen la cadena. No
detecta el borrado de los eventos más recientes ni que se recalcule toda la cadena; ver
"Restricciones y riesgos". El indicador de la vista dice «Sin alteraciones detectadas en los
N eventos cargados»: no afirma que el registro esté completo.

### 4. Vista — `frontend/src/components/TrazabilidadEstudio.jsx`

Entrada nueva en el menú lateral, **separada de las 6 etapas** (id `trazabilidad`, sin
número de etapa, por lo que `etapaAlcanzable` ya devuelve `true`). Es de solo lectura.

```
Trazabilidad del estudio            Registro desde 16-dic-2026 · Sin alteraciones detectadas en los N eventos cargados
─────────────────────────────────────────────────────────────────────────────
Quién ha tocado este estudio    Ana R. · 14 cambios   Luis P. · 3 cambios
Filtros: [Persona ▾] [Etapa ▾] [Campo ▾]                         [Actualizar]

16 dic
  10:42  Luis P.   Estados financieros · Ingresos operacionales (t_s)
                   12.400.000.000  →  9.800.000.000
  10:40  Ana R.    Comparables · Se retiraron 2: ACME S.A., Beta Ltda.
  09:15  Ana R.    Contribuyente · CIIU  4711 → 4719
                   + otros campos modificados: embudoSeleccion
```

- Lectura con `getDocs` ordenada por `seq` descendente, páginas de 100; sin `onSnapshot`
  (un listener por pestaña por estudio abierto cuesta lecturas continuas).
- Nota al pie fija: "Registro de los campos clave del estudio. No incluye la narrativa de
  la Sección III, el catálogo de comparables, los anexos ni el cribado."
- **Se agrupan en la vista** las ediciones seguidas de la misma persona sobre el mismo
  campo dentro de una ventana de 10 minutos: se muestra el primer `antes` y el último
  `después`. El registro en sí no se toca (sigue siendo append-only); el autoguardado
  parte una edición larga en varios eventos y esto evita que se vea como ruido.
- Verifica la cadena en el navegador (SubtleCrypto) y muestra el indicador.
- Estudio propio y ajeno: usa el `uid` del dueño del path (`estudioAjeno.duenoUid` o el
  del usuario), como ya hace `guardarEstudioCompartido`.
- Los eventos son autodescriptivos (`etiqueta`, `grupo`), así que la vista no depende del
  catálogo de `functions/`.

## Restricciones y riesgos

- **Primer disparador de Firestore del proyecto.** El primer despliegue puede pedir
  habilitar APIs (Eventarc) y fallar una vez mientras se propagan permisos. Desplegar
  primero a `pruebas`, y la región debe coincidir con la de la base.
- **Costo**: una invocación por guardado (cada pausa de 1,5 s mientras alguien edita);
  las que no cambian nada salen antes de escribir. Medir en `pruebas`.
- **Orden**: Firestore no garantiza el orden de entrega de los disparadores. Ver
  "Orden" arriba: `seq` es el orden autoritativo y la autocuración cubre las inversiones.
- **Tamaño**: un estudio puede pesar hasta ~1 MiB y las reglas no acotan el tamaño de
  `datos`. No se confirmó el techo del payload del disparador; ver "Autocuración".
- **Escrituras de scripts administrativos** (p. ej. `scripts/migrar-estudios-compartidos.js`)
  se atribuirían al último editor, porque no pasan por las reglas. Convención: fijar
  `actualizadoPor` a `script:<nombre>` en esos scripts.
- **Límites de la cadena de hash.** (1) Si se borran los eventos más recientes la cadena
  restante sigue siendo coherente: la cabecera (`auditoriaCabeza/actual`) no es legible
  desde el cliente, así que no hay con qué contrastar el último `seq`/`hash`. (2) Un
  administrador que recalcule toda la cadena la deja válida: no hay HMAC ni ancla externa.
  (3) Un evento sin sellar legítimo —una instancia vieja de la función que escribe después de
  una nueva durante un despliegue— se verá como alerta permanente «Evento sin sellar tras la
  cadena» (con la cadena posterior enlazada al último evento sellado). Mitigaciones futuras,
  fuera de alcance: leer la cabecera desde un callable y contrastarla, y/o anclar la cadena
  con un HMAC bajo una clave de Secret Manager.
- **Reglas sin pruebas automáticas**: el repo no tiene pruebas de `firestore.rules`.
  Validar el endurecimiento a mano en `pruebas` (guardar desde la aplicación, y un
  intento directo sin `actualizadoPor` que debe rechazarse).

## Decisiones tomadas por el usuario

- Nivel de detalle: **campos clave** (no todo el estudio).
- Construcción: **Cloud Function** (A).

## Decisiones mías (a revisar al leer)

1. Tres clases de campo con `otrosCampos`, para que nada cambie sin rastro.
2. Agrupar ediciones seguidas en la vista y no en el registro.
3. Cadena de hash como última fase separable (opcional).
4. Visible para todo el equipo; sin exportar ni alertas en v1.
5. Endurecer la autoría en las reglas, solo para `estudios` (variantes nuevas).
6. Autocuración con `estadoClave` en la cabecera y reintentos activados, para que un
   evento perdido no se traduzca en un cambio sin registro.
7. `seq` como orden autoritativo de paginación y visualización.
8. Las colecciones fuera del documento del estudio quedan declaradas como no auditadas.

## Qué queda para quien construya

- Lista final de campos del catálogo y su identidad en listas (`comparables` por
  `nameKey` u otro campo estable; `prestamos` por posición).
- Formato de visualización de valores (moneda, porcentajes).
- Nombre y forma exacta del documento de cabecera y del JSON canónico para el hash.
- Plan de despliegue: reglas + functions a `pruebas`, verificar, luego producción.
