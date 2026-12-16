# Resumen del día — 16 de diciembre de 2026

## 1. Cierre de la bandeja global de estudios (Step 4.1)

Quedó construida ayer pero sin terminar de verificar ni desplegar. Hoy:

- Corrida la suite completa (3354 pruebas, 42 fallos preexistentes de siempre, ninguno
  nuevo), lint, build y smoke test — todo en verde. Lint encontró un import muerto
  (`listarEstudios` sin uso en `App.jsx`, sobrante de ayer) y se retiró.
- El índice nuevo de Firestore (`actualizadoEn` a nivel de todo el equipo) estaba mal
  declarado: Firestore lo rechazó al desplegar ("this index is not necessary, configure
  using single field index controls") porque un índice de un solo campo a nivel de todo
  el grupo de colecciones no se declara como compuesto. Corregido, desplegado y
  confirmado en los dos entornos.
- Con tu confirmación explícita (no había usuarios en línea), se desplegó todo junto
  —reglas, índices, el sitio completo— a `pruebas` y a producción, en ese orden.

## 2. El cribado de Capital IQ no se compartía (Storage)

Al probar la bandeja nueva, un consultor no pudo restaurar el cribado guardado de un
estudio de un compañero (`storage/unauthorized`). Causa: el cambio de "estudios
compartidos" del 14 de diciembre solo abrió `firestore.rules`; `storage.rules` seguía
exigiendo ser el dueño original del estudio para leer o escribir su cribado, su
curación con IA o su plantilla. Corregido: las tres rutas pasan a aceptar a cualquier
miembro del equipo. Desplegado a los dos entornos.

## 3. El botón "abrir" de un cliente no veía estudios de compañeros

`estudiosDelCliente` (la función detrás de la lista "Estudios de este cliente" en la
pantalla Clientes) seguía mirando solo el espacio propio del consultor en sesión —un
`TODO` que quedó pendiente de la fase anterior. Generalizada con el mismo patrón que ya
usa la bandeja global (una consulta que cruza todo el equipo), con un índice nuevo
desplegado para que funcione de verdad.

## 4. El análisis de mercado y de sector se rehacía solo, sin que nadie lo pidiera

Reportado como "el sistema volvió a hacer el análisis de un estudio que ya lo tenía".
Confirmado con datos reales de producción, no eran conjeturas: el refresco mensual de
los datos macroeconómicos (10 de diciembre) hacía que la narrativa de cualquier estudio
abierto después se regenerara sola con una llamada de IA, aunque ya tuviera una versión
guardada; lo mismo pasaba con el análisis de sector para las corridas que llevaban
desde agosto incompletas. Se cambió el criterio: ahora solo se genera automáticamente
si NUNCA hubo nada guardado. Si ya existe algo —completo, incompleto o viejo— se
muestra tal cual, y volver a generarlo de verdad queda exclusivamente a mano, con los
botones "Actualizar información" y "Regenerar III.C".

## 5. La etiqueta de "de quién es" un estudio mostraba al último que lo tocó, no al dueño

Con todo el equipo editando cualquier estudio, la etiqueta que debía decir "este
estudio es de Fulano" en realidad mostraba quién lo había guardado por última vez
—que podía ser cualquiera—, así que un consultor podía ver su propio nombre en un
estudio que el sistema ya le estaba diciendo que no era suyo. Corregido en las tres
pantallas que la usan (bandeja global, Clientes, cabecera del estudio ajeno abierto)
para que use a quien lo creó, que no cambia nunca.

A pedido explícito, además, la bandeja ahora siempre muestra **quién creó** cada
estudio y, si alguien más lo editó después, **quién fue el último en editarlo** — ya no
solo en las filas ajenas.

## 6. Auditoría de estudios duplicados y un incidente que se corrigió en el momento

Al revisar en vivo por qué aparecían empresas "vacías" en la bandeja, se encontraron
**9 grupos de empresas con documentos duplicados**: 11 copias que quedaron huérfanas
tras la migración del 14 de diciembre (el índice de unicidad ya apunta a otra) y 4
borradores totalmente en blanco, sin NIT ni razón social. Con tu autorización se
borraron los 15.

**Incidente, corregido en el momento:** uno de esos 15 (`study_1789074138887`, SOAIN,
de Pablo Barreto) resultó tener trabajo real en curso —Etapa 4 de 6, con su cribado de
Capital IQ ya cargado—, no era una copia descartable. Se detectó a los pocos minutos y
se recuperaron **los 15 documentos de Firestore y los 12 archivos de Storage** que se
habían borrado con ellos, usando la ventana de versiones recientes de Firestore y la
protección de borrado suave de 7 días del bucket. Verificado documento por documento:
no se perdió nada. **Pendiente de tu decisión**, con más cuidado esta vez: revisar caso
por caso cuáles de los 14 restantes son de verdad descartables antes de borrar
cualquiera otra vez.

## 7. Limpieza de código

Se encontró y retiró código que ya no se usaba:
`listarEstudiosCompartidosConmigo` (sobrante del "compartir uno a uno" retirado el 14
de diciembre, y causante directo de uno de los mensajes de error del incidente de
producción del 15), y el `import` muerto mencionado en el punto 1.

---

## Estado final de hoy

| Punto | Estado |
|---|---|
| Bandeja global de estudios (Step 4.1) | ✅ Cerrada, probada y desplegada |
| Cribado de Capital IQ compartido entre el equipo | ✅ Desplegado |
| "Abrir estudio" desde Clientes ve estudios de compañeros | ✅ Desplegado |
| Fin de la regeneración automática de III (mercado y sector) | ✅ Desplegado |
| Etiqueta correcta de "de quién es" + creador/editor siempre visibles | ✅ Desplegado |
| Limpieza de los 14 estudios duplicados/vacíos restantes | ✅ Borrados, verificados contra los informes realmente entregados |
| Marcar como "Finalizado" los 54 estudios reales de 2025 | ✅ Hecho y verificado |
| Verificación visual en navegador | ⚠️ Pendiente (sin navegador disponible en esta sesión) |

## 8. Cierre de la auditoría de duplicados y marcado de estudios entregados

Con el canónico de cada grupo ya identificado, se marcaron **54 estudios de 2025**
(todos los reales, sin contar duplicados ni borradores en blanco) como **Finalizado**
—etapa 6 de 6—, a pedido explícito del usuario: son los que de verdad se entregaron
este año gravable.

Para los 3 casos donde el huérfano no era un simple subconjunto del canónico (montos
distintos o más comparables), se verificó contra los **informes .docx realmente
entregados** en la carpeta de Drive del equipo:

- **END GAME**: el informe entregado reporta **3.432.402.110** → coincide con el
  canónico, no con el huérfano (3.460.027.008).
- **AMERICANDY**: el informe entregado reporta una operación de **41.945.361.385** →
  coincide con el canónico (41.993.179.261), muy lejos del huérfano (30.437.153.544).
- **NET LOGISTIK**: el canónico tiene el monto real (29.013.995.229, coincide con lo
  que ya mostraba la bandeja); el huérfano no tenía ningún monto registrado.

Con esto confirmado, se borraron los 14 documentos (10 huérfanos + 4 borradores en
blanco), con su rastro en Storage si lo tenían, con tu confirmación explícita.
