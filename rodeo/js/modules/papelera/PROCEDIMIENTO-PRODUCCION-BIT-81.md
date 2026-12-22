# BIT-81 — Procedimiento de liberación y recuperación (Papelera transversal) — revisión 03

**Escrito para:** quien ejecute la liberación a Producción, con autorización expresa de Dirección; y para Lucio | HAMILTON (validación).
**Estado:** PREPARADO EN LOCAL. Nada de esto se ejecutó en Producción. No ejecutar sin la instrucción de liberación.
Las pruebas LOCALES no declaran conformidad de Producción: el preflight es el control que lo verifica contra el esquema real.

Cambios de la revisión 03 respecto de la 01: resuelve los 2 STOP del preflight productivo (historiales del Paciente), cierra el DELETE
directo, agrega la protección de fotos en Storage y un rollback que restaura la baseline exacta.

## 0. Qué se libera
| Parte | Archivo | Reversible |
|---|---|---|
| Migración | `migration-BIT-81-papelera-transversal.sql` (una transacción) | Sí, `rollback-BIT-81-papelera-transversal.sql` (§6) |
| Preflight (solo lectura) | `preflight-BIT-81-papelera.sql` | — |
| Postflight (solo lectura) | `postflight-BIT-81-papelera.sql` | — |
| Extracción de definiciones (solo lectura, sin datos) | `definiciones-produccion-BIT-81-solo-lectura.sql` | — |
| Frontend | módulos `papelera`, `novedades`, `animales`, `visitas`, `observaciones`, `css/app.css` | Sí, volver al commit anterior |

La migración: agrega `deleted_at` / `deleted_by` a `animales`, `lotes`, `visitas`, `observaciones_campo`; 16 funciones nuevas; reemplaza
`restore_novedad(uuid)` y `hard_delete_novedad(uuid,boolean)` (misma firma); triggers de protección y vínculo; una policy RESTRICTIVE de lectura
por tabla; **cierra el DELETE directo** (quita las policies DELETE y revoca DELETE/TRUNCATE a `anon` y `authenticated`) en `animales`, `lotes`,
`visitas`, `observaciones_campo` y `novedades_establecimiento`; agrega una policy RESTRICTIVE de DELETE en `storage.objects` para que la foto de un
Paciente en la Papelera no se pueda retirar; y guarda el estado previo exacto en `public.bit81_baseline`.
**No modifica datos existentes, ni policies de SELECT/INSERT/UPDATE, ni Atenciones Clínicas.** `lotes_animales` conserva su DELETE (desvinculación
legítima Paciente↔Lote). El rol `service_role` (Edge Functions) no se modifica.

## 1. Condiciones previas (todas)
1. Instrucción de liberación escrita de Dirección en BIT-81. Sin ella, detenerse.
2. BIT-48 y BIT-49 ya están en Producción (lo confirma el preflight).
3. BIT-43 (Dashboard) sigue pausada en la rama `bit-43-dashboard-local`; **no** se libera junto con BIT-81. Ver §7.1 (compatibilidad que debe resolverse antes de retomarla).
4. Ventana sin carga de escritura intensiva (la migración toma bloqueos breves de `ALTER TABLE`).
5. Quien ejecute la migración debe poder crear policies en `storage.objects` (SQL Editor como `postgres`, igual que BIT-50).

## 2. Preflight (solo lectura)
Ejecutar `preflight-BIT-81-papelera.sql` en el editor SQL de Supabase. Criterio:
- **Cualquier fila `STOP` → no migrar.** Reportar a Dirección el texto exacto. En la revisión 02 dio 2 STOP (`animales_tutores_historial.animal_id` y
  `animales_ubicaciones_historial.animal_id`); ambas FK ya están contempladas (bloquean el envío y la eliminación del Paciente con historial, sin borrar ni fusionar historia).
  Una "FK no contemplada" nueva significa una dependencia que la regla no conoce: hay que diseñar su regla antes de migrar, no ignorarla.
- `AVISO` (p. ej. falta `observaciones_campo.created_by`) no detiene; queda en el informe.
- Las filas `Vía DELETE directa hoy: …` (INFO) son la auditoría de vías de borrado directo; las 5 tablas marcadas "la migración la cierra" deben coincidir con lo esperado.
- Guardar el resultado completo como evidencia previa.

## 3. Respaldo recuperable proporcional (BIT-60) — antes de migrar
**Qué toca la migración y por qué no hace falta descargar datos para migrar.** No reescribe filas: agrega columnas nulas, objetos nuevos, quita 3 policies DELETE
(`lotes_delete`, `visitas_delete`, `observaciones_campo_delete`), revoca privilegios y reemplaza 2 funciones. Todo lo que quita o reemplaza queda guardado **dentro de la
misma transacción** en `public.bit81_baseline` (definiciones exactas y ACL), y el rollback lo restaura sentencia por sentencia (comprobado en el Lab: la huella del esquema
antes de migrar y después del rollback es idéntica). Por eso **para migrar no se descarga ningún dato real**.

Resguardo previo (sin datos de aplicación; no requiere autorización de descarga de datos):
1. Ejecutar `definiciones-produccion-BIT-81-solo-lectura.sql` (solo catálogo: estructura, policies, privilegios, triggers y código de funciones) y guardar el resultado en la carpeta privada
   de resguardos del proyecto, con su hash SHA-256 anotado. Es la segunda vía de rollback, independiente de `bit81_baseline`, y la base para contrastar la paridad del Lab.
2. Anotar el volumen que informa el preflight (`animales` 55, `lotes` 2, `visitas` 7, `observaciones_campo` 3, `novedades_establecimiento` 13, `lotes_animales` 2 al 22/12/2026).

**Protección de datos frente a eliminaciones definitivas posteriores** (no frente a la migración): el proyecto está en plan FREE, sin backups ni PITR del proveedor. La eliminación definitiva
es irreversible por diseño (solo ADMINISTRADOR, desde la Papelera, con confirmación reforzada). Proporcional al riesgo:
- **Novedades de Establecimiento Fernández: se conservan y no se exportan "por las dudas".** No se exportan indiscriminadamente las 13 Novedades: la limpieza de pruebas es una operación posterior de
  la usuaria, y por diseño nada se elimina definitivamente sin pasar antes por la Papelera (reversible).
- Si Dirección quiere una red de seguridad adicional antes de esa limpieza, la protección necesaria es un **export acotado a las filas que se van a eliminar definitivamente**
  (no de la tabla entera): Novedades de prueba a limpiar y Pacientes duplicados del Catastro (`novedades_establecimiento`, `animales` y, si corresponde, `lotes_animales` de esos pacientes).
  `lotes`, `visitas` y `observaciones_campo` (2, 7 y 3 filas) solo si se van a eliminar.
- **Autorización de descarga:** cualquier export de datos reales (CSV desde el editor SQL o `supabase db dump`) requiere autorización expresa de Brenda con el alcance exacto
  (qué tabla, qué filas, dónde se guarda). **No se descarga nada real hasta esa autorización.** Se eleva cuando llegue el momento de la limpieza, no para migrar.

## 4. Migración
1. Abrir el editor SQL como `postgres`, pegar `migration-BIT-81-papelera-transversal.sql` y ejecutar **completo, una sola vez**.
2. Si aborta (precondición, FK no contemplada, policy FOR ALL, etc.): no queda ningún cambio (transacción única). Reportar el mensaje; **no reintentar a ciegas**.
3. **No reaplicar** si ya se ejecutó (el preflight y la propia migración lo detectan: `Ya existe public.bit81_baseline`).

## 5. Postflight y publicación
1. Ejecutar `postflight-BIT-81-papelera.sql`: debe dar **0 filas `FALLA`**. Cualquier `FALLA` → no publicar el frontend; evaluar §6.
2. Recargar el esquema de la API: `NOTIFY pgrst, 'reload schema';`.
3. Publicar el frontend **solo después** del postflight limpio. Flujo: commit local → autorización de push → `main` → Cloudflare Pages (artefacto sanitizado de BIT-79: solo páginas runtime y
   recursos locales; los `.sql`, `.md` y pruebas **no** se publican; verificado en LOCAL con `node scripts/build-pages.mjs`).
4. **Cloudflare Preview usa la base de Producción.** Nunca empujar una rama nueva "para probar": cada Preview opera contra Producción real.
5. Humo posterior con cuentas reales y registros de prueba **creados para ese fin** (no tocar datos reales ni las Novedades del Establecimiento Fernández): enviar y restaurar una Novedad de
   prueba; enviar el duplicado de prueba de Catastro; comprobar que desaparece de listados y del conteo; confirmar que un PROFESIONAL no ve la Papelera; comprobar que un DELETE directo por la API
   (como ADMINISTRADOR y como PROFESIONAL) sobre un lote/visita/observación de prueba es rechazado; eliminar definitivamente solo el registro de prueba.

## 6. Recuperación / contingencia
Orden de menor a mayor impacto:
1. **Frontend con problemas** (la base está bien): revertir el frontend al commit anterior. La base nueva es compatible con el frontend viejo salvo por una consecuencia buscada: el frontend viejo
   no ofrece borrado físico (el frontend no hace DELETE físico en ninguna entidad), así que nada se rompe.
2. **Un registro enviado por error**: restaurarlo desde la Papelera (ADMINISTRADOR). No requiere SQL.
3. **Rollback de base** (`rollback-BIT-81-papelera-transversal.sql`): **se niega a ejecutar** si hay filas en la Papelera de las 4 tablas nuevas (no "revive" en silencio lo que alguien eliminó) y **si falta
   `public.bit81_baseline`** (no reconstruye nada de memoria). Pasos: restaurar o decidir caso por caso lo que haya en la Papelera → ejecutar el rollback → comparar con el export de §3.1 →
   recargar esquema. Restaura las policies DELETE, los privilegios y las dos funciones de Novedades exactamente como estaban, elimina todo lo de BIT-81 (incluida la policy de Storage) y por último la baseline.
4. **Eliminación definitiva ya hecha**: irreversible por diseño; la única recuperación es un export acotado previo (§3) o el backup que Dirección decida contratar.
5. **Archivo de foto huérfano**: al eliminar definitivamente un Paciente la app intenta retirar su foto de Storage y lo informa de forma explícita: "retirada" (retiró 1), "compartida" (otro paciente la usa: no se toca) o
   "pendiente" (Storage no la retiró: sin permiso o sin archivo). Conciliar huérfanos con la consulta de BIT-70-24.

## 7. Riesgos materiales y compatibilidades que Dirección debe conocer antes de autorizar
1. **BIT-43 (Dashboard) — compatibilidad a resolver ANTES de retomarla** (rama `bit-43-dashboard-local`, no modificada):
   a. `novedades_revisiones.novedad_id` es `PRIMARY KEY REFERENCES novedades_establecimiento(id) ON DELETE CASCADE`: la eliminación definitiva de una Novedad (BIT-81) borra en cascada su revisión.
      Decidir: aceptarlo y documentarlo (la revisión no tiene sentido sin su Novedad) o pasar a `NO ACTION` y tratarlo explícitamente en `hard_delete_novedad`.
   b. Las funciones `SECURITY DEFINER` del Dashboard no pasan por la policy RESTRICTIVE de lectura (BIT-81): ya filtran `deleted_at IS NULL` en Novedades; cualquier lectura futura de `animales`,
      `lotes`, `visitas` u `observaciones_campo` desde una función `SECURITY DEFINER` debe agregar ese filtro de forma explícita.
   c. Sus preflight/postflight deberán tolerar los objetos de BIT-81 (`bit81_*`, `public.bit81_baseline`).
2. **Pacientes duplicados con historia:** un duplicado de Catastro con atenciones, novedades, observaciones, historial de estado, de tutores o de ubicación **no se puede eliminar** (no hay fusión automática por
   decisión de BIT-81). Solo se eliminan duplicados "limpios". Requiere una tarea futura de fusión si hay duplicados con historia.
3. **Cierre del DELETE directo:** cualquier cliente externo que borre filas de esas 5 tablas con la clave `anon`/`authenticated` dejará de funcionar. En el repositorio no existe ninguno (la única Edge Function que usa REST
   es `admin-usuarios`, con `service_role`, sobre usuarios). Un cliente ajeno al repositorio no puede descartarse desde el Lab: es una de las cosas que debe confirmar Dirección.
4. **Auditoría de otras vías de borrado (no se modifican en BIT-81):** el preflight lista, por tabla, privilegios y policies DELETE. Quedan fuera del cierre: `atenciones_clinicas` (historia clínica: rige la anulación de BIT-35; hoy sin policy DELETE),
   `jornadas` (BIT-49b ya quitó su policy), y tablas de vínculos/adjuntos con policy propia (`novedades_adjuntos`, `novedades_animales`, `personas_establecimientos`, `atenciones_clinicas_participantes`, `bit56_validadores`).
5. **Jornada en la Papelera con Visitas activas:** `soft_delete_jornada` (BIT-49) no bloquea por visitas activas (solo la eliminación definitiva lo hace). Es el comportamiento ya liberado; no se cambia aquí.
6. **Verificación contra Producción pendiente:** el Lab es un esquema sintético. Las tablas de historial no están definidas en el repositorio: su estructura en el Lab es mínima. `definiciones-produccion-BIT-81-solo-lectura.sql`
   (a ejecutar por Lucio) permite contrastarla con la real.
7. **Atenciones clínicas** conservan la regla de anulación (no van a la Papelera). **Personas/Tutores** y **Establecimientos** quedan fuera por decisión de BIT-35.

## 8. Reglas operativas
- Commits sin atribución de IA, autor `rioimpulsodigital`; añadir archivos por nombre (nunca `git add .`/`-A`); sin `git clean`.
- Incluir en la publicación autorizada solo la rama de BIT-81 (no arrastrar BIT-43 ni `.bit*`).
- Ninguna credencial en estos archivos: las cuentas del Lab son ficticias y su contraseña vive fuera del repositorio.
