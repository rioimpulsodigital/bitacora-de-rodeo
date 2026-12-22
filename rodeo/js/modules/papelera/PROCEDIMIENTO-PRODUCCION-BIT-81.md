# BIT-81 — Procedimiento de liberación y recuperación (Papelera transversal)

**Escrito para:** quien ejecute la liberación a Producción, con autorización expresa de Dirección.
**Estado:** PREPARADO EN LOCAL. Nada de esto se ejecutó en Producción. No ejecutar sin la instrucción de liberación.
Las pruebas LOCALES no declaran conformidad de Producción: el preflight es el control que lo verifica contra el esquema real.

## 0. Qué se libera
| Parte | Archivo | Reversible |
|---|---|---|
| Migración | `migration-BIT-81-papelera-transversal.sql` (una transacción) | Sí, `rollback-BIT-81-papelera-transversal.sql` (ver §6) |
| Preflight (solo lectura) | `preflight-BIT-81-papelera.sql` | — |
| Postflight (solo lectura) | `postflight-BIT-81-papelera.sql` | — |
| Frontend | módulos `papelera`, `novedades`, `animales`, `visitas`, `observaciones`, `css/app.css` | Sí, volver al commit anterior |

La migración agrega `deleted_at` / `deleted_by` a `animales`, `lotes`, `visitas`, `observaciones_campo`; 16 funciones nuevas; reemplaza
`restore_novedad(uuid)` y `hard_delete_novedad(uuid,boolean)` (misma firma); triggers de protección y vínculo; una policy RESTRICTIVE
de lectura por tabla. **No modifica datos existentes, ni policies existentes, ni Atenciones Clínicas.**

## 1. Condiciones previas (todas)
1. Instrucción de liberación escrita de Dirección en BIT-81. Sin ella, detenerse.
2. BIT-48 y BIT-49 ya están en Producción (lo confirma el preflight).
3. BIT-43 (Dashboard) sigue pausada en la rama `bit-43-dashboard-local`; **no** se libera junto con BIT-81. Si se libera después, reverificar que sus
   consultas excluyen eliminados (la policy RESTRICTIVE lo hace automáticamente) y que `novedades_revisiones` (FK CASCADE) no se usa para conservar historia.
4. Ventana sin carga de escritura intensiva (la migración toma bloqueos breves de `ALTER TABLE`).

## 2. Preflight (solo lectura)
Ejecutar `preflight-BIT-81-papelera.sql` en el editor SQL de Supabase. Criterio:
- **Cualquier fila `STOP` → no migrar.** Reportar a Dirección el texto exacto (tabla/columna/FK desconocida). Una "FK no contemplada" significa una dependencia
  que la regla de BIT-81 no conoce: hay que diseñar su regla antes de migrar, no ignorarla.
- `AVISO` (p. ej. falta `observaciones_campo.created_by`) no detiene; queda en el informe.
- Guardar el resultado completo (captura/exportación) como evidencia previa.

## 3. Resguardo proporcional (BIT-60) — antes de migrar
La migración solo agrega columnas y objetos: no reescribe filas. El resguardo proporcional es:
1. **Exportar** (CSV o `pg_dump --data-only` de solo estas tablas) `animales`, `lotes`, `visitas`, `observaciones_campo`, `lotes_animales`,
   `novedades_establecimiento`, `novedades_animales`, y las definiciones actuales de `restore_novedad` / `hard_delete_novedad`
   (`SELECT pg_get_functiondef('public.restore_novedad(uuid)'::regprocedure);` y análogo para `hard_delete_novedad(uuid,boolean)`).
2. Guardar el export y las definiciones en la carpeta privada de resguardos del proyecto (solo propietaria), con el hash SHA-256 anotado.
3. **Verificar la recuperación**: abrir el export y confirmar que el conteo de filas coincide con el `Volumen` del preflight.
4. Si el plan de Supabase ofrece backup/PITR de la base, anotar el último punto de recuperación disponible antes de migrar.
> El rollback de §6 restaura las definiciones de BIT-48 desde su propio SQL; el export de definiciones es la segunda vía, independiente.

## 4. Migración
1. Abrir el editor SQL como `postgres`, pegar `migration-BIT-81-papelera-transversal.sql` y ejecutar **completo, una sola vez**.
2. Si aborta (precondición, FK no contemplada, etc.): no queda ningún cambio (transacción única). Reportar el mensaje; **no reintentar a ciegas**.
3. **No reaplicar** si ya se ejecutó (el preflight lo detecta: `Ya existe`).

## 5. Postflight y publicación
1. Ejecutar `postflight-BIT-81-papelera.sql`: debe dar **0 filas `FALLA`**. Cualquier `FALLA` → no publicar el frontend; evaluar §6.
2. Recargar el esquema de la API: `NOTIFY pgrst, 'reload schema';`.
3. Publicar el frontend **solo después** del postflight limpio (si se publica antes, los botones llamarían a funciones inexistentes).
   Flujo: commit local → autorización de push → `main` → Cloudflare Pages (artefacto sanitizado de BIT-79: solo páginas runtime y recursos locales;
   los `.sql`, `.md` y pruebas **no** se publican; verificado en LOCAL con `node scripts/build-pages.mjs`).
4. **Cloudflare Preview usa la base de Producción.** Nunca empujar una rama nueva "para probar": cada Preview opera contra Producción real.
5. Humo posterior con cuentas reales y registros de prueba **creados para ese fin** (no tocar datos reales ni las Novedades del Establecimiento Fernández):
   enviar y restaurar una Novedad de prueba; enviar el duplicado de prueba de Catastro; comprobar que desaparece de listados y del conteo; confirmar que un
   PROFESIONAL no ve la Papelera; eliminar definitivamente solo el registro de prueba.

## 6. Recuperación / contingencia
Orden de menor a mayor impacto:
1. **Frontend con problemas** (la base está bien): revertir el frontend al commit anterior. La base nueva es compatible con el frontend viejo
   (solo agrega objetos; los listados viejos siguen funcionando porque las policies RESTRICTIVE solo ocultan lo que está en la Papelera).
2. **Un registro enviado por error**: restaurarlo desde la Papelera (ADMINISTRADOR). No requiere SQL.
3. **Rollback de base** (`rollback-BIT-81-papelera-transversal.sql`): el script **se niega a ejecutar** si hay filas en la Papelera de las 4 tablas nuevas,
   para no "revivir" en silencio registros que alguien decidió eliminar. Pasos: restaurar o decidir caso por caso lo que haya en la Papelera → ejecutar el rollback →
   verificar que `restore_novedad` / `hard_delete_novedad` vuelven a su definición de BIT-48 (comparar con el export de §3) → recargar esquema.
   El rollback elimina las columnas nuevas (los datos en ellas son solo marcas de Papelera).
4. **Eliminación definitiva ya hecha**: es irreversible por diseño. La única recuperación es el export de §3 (filas) o el backup/PITR de Supabase. Por eso la confirmación reforzada
   y la restricción a ADMINISTRADOR.
5. **Archivo de foto huérfano**: al eliminar definitivamente un Paciente, la app intenta retirar su foto de Storage; si falla queda un archivo huérfano sin riesgo
   funcional (se informa en pantalla). Conciliar con la consulta de BIT-70-24.

## 7. Riesgos materiales que Dirección debe conocer antes de autorizar
- **Pacientes duplicados con historia:** un duplicado de Catastro que ya tiene atenciones, novedades, observaciones o historial de estado **no se puede eliminar**
  (no hay fusión automática por decisión de BIT-81). Solo se eliminan duplicados "limpios". Requiere una tarea futura de fusión si hay duplicados con historia.
- **Limpieza de Novedades de prueba:** se hace por fila desde la app (no hay selección masiva). Las del Establecimiento Fernández deben conservarse: la limpieza
  de las demás es una operación posterior de la persona usuaria, no parte de las pruebas.
- **Verificación contra Producción pendiente:** el Lab es un esquema reducido y distinto; solo el preflight/postflight demuestran compatibilidad real.
- **Atenciones clínicas** conservan la regla de anulación (no van a la Papelera). **Personas/Tutores** y **Establecimientos** quedan fuera por decisión de BIT-35.

## 8. Reglas operativas
- Commits sin atribución de IA, autor `rioimpulsodigital`; añadir archivos por nombre (nunca `git add .`/`-A`); sin `git clean`.
- Incluir en la publicación autorizada solo la rama de BIT-81 (no arrastrar BIT-43 ni `.bit*`).
- Ninguna credencial en estos archivos: las cuentas del Lab son ficticias y su contraseña vive fuera del repositorio.
