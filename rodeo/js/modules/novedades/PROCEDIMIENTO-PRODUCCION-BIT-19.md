# BIT-19 — Procedimiento de publicación: Novedades multi-Paciente (Robo y Fallecimiento)

**Versión 04 — propuesta para revisión, SIN autorización productiva.** Producción no tocada; sin push, PR, merge ni despliegue. Corrección estrictamente focal del paquete 03 por el dictamen BIT-19 — 06 (el paquete 03 se conserva sin cambios). Este documento prepara una futura decisión agrupada; ninguna etapa P2–P6 queda autorizada por su existencia.

**Qué corrige la versión 04.** El ejecutor acreditó (BIT-19 — 05) el literal real de `pg_get_constraintdef` del CHECK productivo: `CHECK ((tipo = ANY (ARRAY['clima'::text, 'infraestructura'::text, 'movimiento'::text, 'productivo'::text, 'trabajo'::text, 'otro'::text])))`, nombre `novedades_establecimiento_tipo_check`, clase `c`, validado, local, no diferible, único CHECK sobre `tipo`. **No contiene `IS NULL OR`**: el paquete 03 había heredado esa paráfrasis y su compuerta (migración, P22, Q12, rollback) abortaba con el literal real. En la versión 04:

- la compuerta de origen (migración y P22) compara contra la forma literal real, normalizada con la misma expresión; sigue verificando nombre, clase y validación, y **no acepta paráfrasis** (se probó que la forma `IS NULL OR` ahora aborta);
- el CHECK nuevo de ocho tipos tiene **la misma forma sin `IS NULL OR`**; el tipo nulo (3 Novedades productivas sin tipo) sigue admitido por la semántica SQL de CHECK (la expresión da NULL), igual que hoy; la migración verifica al final el literal de ocho tipos y Q12 lo comprueba;
- el rollback (solo sin datos nuevos) comprueba el CHECK de ocho tipos con la forma real y **restituye el literal original, verificado byte a byte** antes de confirmar; con datos nuevos sigue abortando sin mutar.

No cambian el frontend, los permisos ni la lógica. **No confundir las listas:** el CHECK original tiene **seis** tipos; el nuevo tiene **ocho** (suma `robo` y `fallecimiento`).

## 1. Contenido del paquete

| Pieza | Archivo |
|---|---|
| Migración aditiva (CHECK de seis a ocho tipos, 2 columnas, 1 tabla, 4 policies, 7 funciones, 5 triggers) | `migration-BIT-19-novedades-multi-animal.sql` |
| Preflight y postflight (solo lectura) | `preflight-…sql`, `postflight-…sql` |
| Reversión / contingencia con respaldo | `rollback-BIT-19-novedades-multi-animal.sql` |
| Frontend | `services.js`, `form.js`, `list.js`, `detail.js`, `index.js`, `selector-pacientes.js`, `seleccion.js`, `rodeo/css/app.css` |
| Diferencia contra la base | `BIT-19-04-diff-vs-main.patch` (base `main` `4a39a29`, con binarios completos) |
| Pruebas y evidencia | `rodeo/tests/bit-19/` (suite, resultados, capturas), `rodeo/tests/bit-19-seleccion.test.mjs` |
| Verificación de integridad | `BIT-19-04-package.sha256.txt` en la raíz del ZIP y `rodeo/tests/bit-19/BIT-19-manifest.sha256.txt` para las fuentes |

## 2. Diseño

- **Una Novedad por hecho**, con 0..N Pacientes del mismo establecimiento (tabla puente `novedades_animales`, PK sustituta, unicidad `(novedad_id, animal_id)` y `(novedad_id, orden)`).
- **Compatibilidad hacia atrás:** `novedades_establecimiento.animal_id` se conserva como **espejo del primer Paciente**: Informes, Papelera y listados antiguos no cambian. Un escritor antiguo (UPDATE directo de `animal_id`) se sincroniza con ≤1 Paciente y se **rechaza** con varios.
- **PK sustituta a propósito:** con PK compuesta PostgREST trata la tabla como unión N:M y el embed `animales(...)` actual queda ambiguo (rompería Informes y listados).
- **Escritura atómica** por `crear_novedad_multi` (idempotente por clave del formulario) y `actualizar_novedad_multi`, `SECURITY INVOKER`: las policies vigentes siguen mandando.
- **Integridad:** el Paciente debe estar en el mismo establecimiento **al vincularse** (los vínculos históricos no se revalidan: un Paciente trasladado conserva su historia). Duplicados, nulos y más de 100 Pacientes se rechazan sin dejar nada parcial.
- **Robo — disponible en todos los establecimientos autorizados** (decisión de la titular); Fundación Dolly es prioridad de uso, no restricción. Exige ≥1 Paciente.
- **Fallecimiento (requisitos aprobados, BIT-19-02):** uno o varios Pacientes **obligatorios**, del mismo establecimiento; fecha del hecho y descripción obligatorias (campos existentes); **causa** opcional del hecho (`novedades_establecimiento.causa`, ≤500 caracteres, sin exigir diagnóstico) y **causa propia por Paciente** opcional cuando difiere (`novedades_animales.causa`); **actor automático** (`created_by` = sesión); sin duplicar evento ni Paciente. La regla (≥1 Paciente) se comprueba al confirmar, también contra escritores directos.
- **Lo que NO hace (derivado a BIT-38 y BIT-72 por decisión):** no cambia el estado operativo del animal (vivo/fallecido/robado), no descuenta el conteo del establecimiento ni genera informes formales. La relación canónica Novedad↔Paciente y la causa quedan disponibles como fuente para ambas tareas.
- **Permisos sin ampliar:** el Asistente solo agrega (Novedad nueva con sus Pacientes y causas en la misma transacción); no edita ni borra lo persistido. Operador edita lo propio; profesional/administrador según la regla vigente. Cuentas inactivas y sin acceso quedan fuera por `tiene_acceso_establecimiento`.
- **BIT-59:** la tabla puente da `SELECT, INSERT, DELETE` y `UPDATE(causa)` solo a `authenticated`; nada a `anon` ni `service_role`; el resto de las columnas del vínculo es inmutable.
- **CHECK de tipo:** dentro de la misma transacción, y solo tras verificar el CHECK validado de seis tipos, se instala el CHECK validado de ocho que suma `robo` y `fallecimiento`, preservando `NULL` y los seis anteriores. P22 y Q12 muestran las definiciones efectivas.
- **Sondeo del trigger:** `bit19_vinculo_validar` acredita JWT, establecimiento y derecho de escritura antes de bloquear Novedad o Paciente. Novedad ajena, borrada, de otro establecimiento o inexistente, y Paciente ajeno o inexistente reciben el mismo `42501` sin detalle de existencia. Las policies RLS siguen aplicándose a la escritura.

## 3. Compatibilidad verificada

| Superficie | Resultado |
|---|---|
| API (PostgREST) | embed histórico `animales(...)` de Novedades sin ambigüedad; embed nuevo de la tabla puente; RPC con sesión real; las dos RPC y `bit19_validar_causas` solo con EXECUTE para `authenticated` |
| Roles | administrador, profesional, operador (autor y ajeno), Asistente (solo alta), cuenta inactiva, sin acceso al establecimiento y anónimo, contra RLS y triggers |
| Informes | siguen leyendo el espejo `animal_id` (primer Paciente); la consulta actual funciona con la base migrada. Mostrar todos los Pacientes queda para BIT-72 |
| Papelera | `soft_delete`/`restore`/`hard_delete` operan sobre `novedades_establecimiento`: el borrado definitivo arrastra los vínculos (`ON DELETE CASCADE`); restaurar un Robo/Fallecimiento sin Pacientes se rechaza. **Esas funciones no existen en el Laboratorio y se simularon con rol postgres: el preflight (P20) registra su definición real y debe contrastarse antes de aplicar.** |
| Frontend anterior | con la base migrada, el frontend de `main` sigue funcionando (listado, alta y edición con un Paciente, consulta de Informes) |
| Frontend nuevo con base sin migrar | degrada al modo de un solo Paciente sin romperse (no ofrece Robo ni Fallecimiento) |

## 4. Orden de publicación (única secuencia segura): SQL → recarga → frontend

1. **P0 — paquete:** verificar `BIT-19-04-package.sha256.txt` (ZIP) y `BIT-19-manifest.sha256.txt` (fuentes), SHA-256 completo de cada archivo y base `4a39a29`. Confirmar que el parche completo aplica sin errores sobre esa base. La rama literal `bit-75-usuarios-produccion` está excluida de Preview según comprobación directa de Lucio — 03, pero hay que confirmar la exclusión vigente y fast-forward seguro antes de cualquier push; sin esa prueba, `STOP`.
2. **P1 — preflight** (solo lectura, rol postgres, sin JWT): ninguna fila `STOP`. **P22 es obligatorio**: P22 compara el literal real del CHECK (`CHECK ((tipo = ANY (ARRAY[… 'otro'::text])))`, seis tipos, sin `IS NULL OR`) con la forma esperada; si el literal de la ventana difiere, `STOP`, no ajustar SQL en la ventana ni aceptar paráfrasis. Guardar P8, P14, P16, P17, P20 y P22. Contrastar P20 con las funciones reales de Papelera ya revisadas por Lucio y P19 con privilegios vigentes. Si algo difiere, detenerse y escalar. P11/P4: si ya existiera una Novedad de tipo nuevo o las columnas nuevas, detenerse.
3. **P2 — migración** (editor SQL, una transacción). Las compuertas internas abortan sin cambios si algo no coincide.
4. **P3 — postflight:** Q1–Q7, Q3b, Q3c, Q11 y **Q12** `OK`; Q8 = P16, Q9 = P17, Q10 = P14 si no hubo escrituras entre medio. Q12 debe mostrar el CHECK validado de ocho tipos.
5. **P4 — recarga del esquema de la API** (`NOTIFY pgrst, 'reload schema'` si se requiere); **antes del frontend**, GET REST con JWT ADMINISTRADOR al embed histórico `animales(...)` y nuevo vínculo, comprobando HTTP 200 y ausencia de ambigüedad. Si falla, `STOP`.
6. **P4b — roles:** comprobar identidad y vínculos elegibles antes de simular sesiones; distinguir negativos RLS de positivos no cubiertos por simulación. No presentar un rol bloqueado o una sesión simulada como PASS de uso real.
7. **P5 — frontend** (PR y merge único a `main`, tras autorización posterior). Usar la rama literal excluida `bit-75-usuarios-produccion` solo si puede avanzarse por fast-forward desde `main` sin force push ni cambios ajenos. **Nunca antes de P2–P4.** No cambiar configuración Cloudflare.
8. **P6 — verificación en interfaz** solo en establecimiento sintético identificado, con Robo/Fallecimiento de dos Pacientes y Papelera. Hard delete solo para fixtures nuevos y con autorización expresa; no P9 BIT-56 ni datos reales.

## 5. Contingencia segura ante escrituras multi-Paciente

Hay que distinguir dos situaciones y **no hacer reversión destructiva por inferencia**:

- **Falla el frontend nuevo (la base ya migrada):** revertir **solo el commit del frontend**. La base migrada es compatible con el frontend anterior, y las Novedades creadas con varios Pacientes siguen íntegras (los lectores anteriores ven el primer Paciente). No se toca la base.
- **Se necesita revertir la base:** solo con instrucción expresa y nueva comparación de catálogo/datos. El `rollback-…sql` versión 03 **aborta antes de cambiar nada** si hay cualquier Robo/Fallecimiento, vínculo múltiple, causa o clave de reintento. Conserva así el CHECK de ocho tipos y los datos nuevos. La reversión disponible en ese caso es **parcial: solo frontend**; una reducción de esquema exige otra decisión y plan específico que preserve hechos, vínculos y causas. No usar `NOT VALID` para aparentar la restitución del CHECK original. Si no existen datos nuevos, el rollback respalda vínculos y columnas, retira los objetos BIT-19 y restaura el CHECK validado de seis tipos, todo en una transacción; los respaldos se conservan hasta instrucción expresa.
- **Corte reversible de escritura (solo si se autoriza por separado):** `REVOKE EXECUTE` de `crear_novedad_multi` y `actualizar_novedad_multi` **no basta**: persisten `INSERT/DELETE` directos en `novedades_animales`, `UPDATE(causa)` y escrituras directas de la cabecera histórica. Para cortar únicamente los vínculos nuevos se necesitarían además `REVOKE INSERT, DELETE ON public.novedades_animales FROM authenticated` y `REVOKE UPDATE (causa) ON public.novedades_animales FROM authenticated`, con reposición exacta mediante `GRANT INSERT, DELETE` y `GRANT UPDATE (causa)`. Esto interrumpe también escritores antiguos que disparan la sincronización del puente; por tanto no se ejecuta automáticamente. Un corte total de la cabecera requeriría revocar INSERT/UPDATE en `novedades_establecimiento`, afectaría Novedades previas y excede esta contingencia. Registrar ACL antes/después, confirmar ausencia de cambios concurrentes y obtener decisión específica sobre el impacto. `SELECT` de la puente permanece para lectura compatible.

## 6. Límites y decisiones abiertas

- **Evidencia fotográfica del hecho:** **no está implementada** en BIT-19. La titular autorizó separarla en BIT-77, pendiente y sin autorización de ejecución; no bloquea Robo ni Fallecimiento. Las fotos identificativas existentes de Pacientes sí se usan en el selector.
- **Estado operativo del animal y conteo por establecimiento** (observación de la titular: vivo/fallecido/robado): **BIT-38**; informes: **BIT-72**. No se tocaron.
- **Concurrencia:** se ensayaron dos sesiones simultáneas con la misma clave en `lab19`: quedó una Novedad y dos vínculos. También se ensayaron INSERT directo de vínculo y UPDATE legacy de cabecera simultáneos: el espejo siguió igual al primer vínculo y no hubo duplicados. Son pruebas focales en una base descartable, no una garantía de todas las intercalaciones productivas.
- **Laboratorio ≠ Producción:** faltan en el Laboratorio `soft_delete_novedad`/`restore_novedad` (ver §3). Tipos de columna, privilegios y definiciones de Producción se comprueban en vivo en P1, incluido P22. En la versión 04 el CHECK de seis tipos se reprodujo con el **literal exacto** acreditado por el ejecutor (BIT-19 — 05), incluidas tres Novedades sin tipo.
- **Una sola causa de texto libre**, sin catálogo ni diagnóstico, por decisión aprobada; no se normalizan ni se cruzan con informes.
- Las fotos de la selección se firman por lote (las de las tarjetas visibles); no se guardan ni se cachean fuera de la sesión.

## 7. Validación local de la versión 04 (corrección focal; se conserva la evidencia del paquete 03 en lo no afectado)

- `run-t19.sh` sobre `lab19` descartable, con el CHECK productivo sembrado con su **literal original exacto** y tres Novedades sin tipo: **145/145** controles funcionales PASS (+8: grupo H) y **24/24** controles de compuertas y reversión. P22 y Q12 `OK`.
- Grupo H: identidad conservada (nombre, clase, validado, no diferible, único CHECK sobre `tipo`); el CHECK de ocho tipos tiene la misma forma sin `IS NULL OR`; las tres Novedades sin tipo se preservan y el tipo NULL sigue admitido; los seis tipos previos se aceptan; un tipo fuera de lista se rechaza (23514); Robo y Fallecimiento se aceptan con Paciente.
- Compuertas nuevas o reforzadas: S1 (el sembrado es el literal exacto), G4 (CHECK distinto aborta), **G5 (la paráfrasis `IS NULL OR` ya no se acepta y no crea nada)**, RB0 (con datos nuevos la reversión se detiene sin mutar) y **RB5b (sin datos nuevos, el CHECK restituido coincide byte a byte con el literal original y las tres Novedades sin tipo siguen)**.
- Reutilizado sin repetir, porque el cambio no toca lógica de datos ni frontend: concurrencia focal del paquete 03 (`resultados-concurrency-lab-03.txt`) y evidencia de navegador y lógica pura del paquete 02. El diff 03→04 afecta solo migración, preflight, postflight, rollback, fixture, corredor SQL y este procedimiento.
- El parche binario se verifica contra la base exacta antes de transferir.
