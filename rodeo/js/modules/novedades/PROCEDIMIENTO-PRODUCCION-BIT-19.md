# BIT-19 — Procedimiento de publicación: Novedades multi-Paciente (Robo y Fallecimiento)

**Estado: PROPUESTA. NO AUTORIZADA. Producción no tocada; sin push, PR, merge ni despliegue.** La implementación y la prueba se hicieron solo en el Laboratorio local con datos ficticios. Versión 02: incorpora los requisitos aprobados de Fallecimiento (decisión de la titular, 01/12/2026). Este paquete agrupa todo lo que habría que autorizar después, en una única ventana.

## 1. Contenido del paquete

| Pieza | Archivo |
|---|---|
| Migración aditiva (2 columnas, 1 tabla, 4 policies, 7 funciones, 5 triggers) | `migration-BIT-19-novedades-multi-animal.sql` |
| Preflight y postflight (solo lectura) | `preflight-…sql`, `postflight-…sql` |
| Reversión / contingencia con respaldo | `rollback-BIT-19-novedades-multi-animal.sql` |
| Frontend | `services.js`, `form.js`, `list.js`, `detail.js`, `index.js`, `selector-pacientes.js`, `seleccion.js`, `rodeo/css/app.css` |
| Diferencia contra la base | `BIT-19-02-diff-vs-main.patch` (base `main` `4a39a29`) |
| Pruebas y evidencia | `rodeo/tests/bit-19/` (suite, resultados, capturas), `rodeo/tests/bit-19-seleccion.test.mjs` |
| Verificación de integridad | `BIT-19-02-manifest.sha256.txt` |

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

1. **P0 — paquete:** verificar `BIT-19-02-manifest.sha256.txt` (SHA-256 completo de cada archivo; LF).
2. **P1 — preflight** (solo lectura, rol postgres, sin JWT): ninguna fila `STOP`. Guardar P8, P14, P16, P17 y P20. **Contrastar P20** con las definiciones asumidas de Papelera y **P19** (privilegios de tabla); si algo difiere, detenerse y escalar. P11/P4: si ya existiera alguna Novedad robo/fallecimiento, o las columnas nuevas, detenerse.
3. **P2 — migración** (editor SQL, una transacción). Las compuertas internas abortan sin cambios si algo no coincide.
4. **P3 — postflight:** Q1–Q7, Q3b, Q3c y Q11 `OK`; Q8 = P16, Q9 = P17, Q10 = P14 si no hubo escrituras entre medio.
5. **P4 — recarga del esquema de la API** (Supabase lo hace tras el DDL; si no: `NOTIFY pgrst, 'reload schema';`).
6. **P5 — frontend** (PR y merge a `main`; Cloudflare publica sin pasos manuales). **Nunca antes de P2.** Antes de publicar: **verificar y registrar la exclusión de Preview de la rama** (dictamen: no tratar el registro histórico como confirmación actual; si no se puede confirmar, STOP).
7. **P6 — verificación en la interfaz** con una Novedad real o temporal (Robo y Fallecimiento con 2 Pacientes): requiere autorización propia; no forma parte del postflight.

## 5. Contingencia segura ante escrituras multi-Paciente

Hay que distinguir dos situaciones y **no hacer reversión destructiva por inferencia**:

- **Falla el frontend nuevo (la base ya migrada):** revertir **solo el commit del frontend**. La base migrada es compatible con el frontend anterior, y las Novedades creadas con varios Pacientes siguen íntegras (los lectores anteriores ven el primer Paciente). No se toca la base.
- **Se necesita revertir la base:** solo con instrucción expresa. Antes, **contar las escrituras nuevas** (Novedades con >1 Paciente, Robos, Fallecimientos, causas): `rollback-…sql` respalda **todo** en `bit19_respaldo_vinculos` y `bit19_respaldo_novedades` antes de eliminar nada y conserva las Novedades y `animal_id`; lo único que deja de existir en la base viva son los Pacientes adicionales y las causas, que la sección B restituye tras reaplicar. Los respaldos solo se eliminan con instrucción expresa. Si hay escrituras multi-Paciente, el ejecutor informa cantidad y decide con la titular antes de revertir: un Robo o Fallecimiento ya registrado con varios Pacientes no se «adelgaza» sin autorización.
- **Corte inmediato de la función (reversible, sin tocar datos):** `REVOKE EXECUTE` de las dos RPC a `authenticated`; el frontend muestra el error de guardado y el resto del módulo sigue operando. Reponer con `GRANT EXECUTE`.

## 6. Límites y decisiones abiertas

- **Evidencia fotográfica de Fallecimiento (opcional, aprobada):** **no está implementada.** Requiere adjuntos (`novedades_adjuntos`, bucket y políticas de Storage), hoy anunciados como «próxima versión»; es una función aparte, con su propia superficie de seguridad (Storage y limpieza). No bloquea Robo ni Fallecimiento. Decisión para KLIAM y la titular: abrir tarea propia.
- **Estado operativo del animal y conteo por establecimiento** (observación de la titular: vivo/fallecido/robado): **BIT-38**; informes: **BIT-72**. No se tocaron.
- **Concurrencia:** la idempotencia se probó en secuencia y con la sesión real; ante dos envíos simultáneos con la misma clave descansa en el índice único (`ON CONFLICT DO NOTHING`); no se estresó.
- **Laboratorio ≠ Producción:** faltan en el Laboratorio `soft_delete_novedad`/`restore_novedad` (ver §3). Tipos de columna, privilegios y definiciones de Producción se comprueban en vivo en el preflight (P2, P9, P18–P20).
- **Una sola causa de texto libre**, sin catálogo ni diagnóstico, por decisión aprobada; no se normalizan ni se cruzan con informes.
- Las fotos de la selección se firman por lote (las de las tarjetas visibles); no se guardan ni se cachean fuera de la sesión.
