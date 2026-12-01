# BIT-19 — Procedimiento de publicación futura: Novedades multi-Paciente

**Estado: PROPUESTA. NO AUTORIZADA. Producción no tocada, sin push, PR, merge ni despliegue.** La implementación y la prueba se hicieron solo en el Laboratorio local con datos ficticios. Esta propuesta agrupa en un único paquete lo que habría que autorizar después.

## 1. Qué incluye

| Pieza | Archivo |
|---|---|
| Migración aditiva (1 columna, 1 tabla, 3 policies, 6 funciones, 5 triggers) | `migration-BIT-19-novedades-multi-animal.sql` |
| Preflight (solo lectura) / Postflight (solo lectura) | `preflight-…sql` / `postflight-…sql` |
| Reversión y contingencia (con respaldo de vínculos) | `rollback-BIT-19-novedades-multi-animal.sql` |
| Frontend (listado, formulario, ficha, selector visual, lógica pura) | `services.js`, `form.js`, `list.js`, `detail.js`, `index.js`, `selector-pacientes.js`, `seleccion.js`, `rodeo/css/app.css` |
| Pruebas y evidencia del Laboratorio | `rodeo/tests/bit-19/`, `rodeo/tests/bit-19-seleccion.test.mjs` |

## 2. Diseño en una página

- **Una Novedad por hecho**, con 0..N Pacientes del mismo establecimiento. Tabla puente `novedades_animales` (PK sustituta; unicidad `(novedad_id, animal_id)` y `(novedad_id, orden)`).
- **Compatibilidad hacia atrás.** `novedades_establecimiento.animal_id` NO se elimina: es el **espejo del primer Paciente**, para que Informes, Papelera y listados antiguos sigan iguales. Un escritor antiguo (UPDATE directo de `animal_id`) se sincroniza si la Novedad tiene ≤1 Paciente y se **rechaza** si tiene varios (nunca divergencia silenciosa).
- **PK sustituta a propósito.** Con PK compuesta, PostgREST trata la tabla como unión N:M y el embed actual `animales(...)` de `novedades_establecimiento` pasa a ser ambiguo (rompería Informes y listados). Probado en el Laboratorio.
- **Escritura atómica** por dos RPC `SECURITY INVOKER` (`crear_novedad_multi`, `actualizar_novedad_multi`): las policies vigentes siguen siendo la autoridad. `crear` es idempotente con `client_request_id` (clave por autor).
- **Integridad:** el Paciente debe estar en el mismo establecimiento **al vincularse** (los vínculos históricos no se revalidan: un Paciente trasladado conserva su historia). Duplicados, nulos y más de 100 Pacientes se rechazan. Un **Robo activo exige ≥1 Paciente** (regla diferida al confirmar, también contra escritores directos).
- **Permisos sin ampliar:** el Asistente solo puede **agregar** (Novedad nueva con sus Pacientes en la misma transacción); no edita ni borra lo persistido. Operador edita lo propio; profesional/administrador, según la regla vigente. Cuentas inactivas y sin acceso quedan fuera por `tiene_acceso_establecimiento`.
- **BIT-59:** la tabla nueva solo da `SELECT, INSERT, DELETE` a `authenticated`; sin acceso para `anon` ni `service_role`; sin UPDATE (los vínculos son inmutables).

## 3. Orden de publicación (única secuencia segura)

1. **P0 — paquete:** verificar el manifiesto SHA-256 del paquete (ver informe A).
2. **P1 — preflight** (solo lectura, rol postgres, sin JWT). Cero filas `STOP`. Guardar P8 (conteos), P14 (policies), P16 (huella de datos) y P17 (huella de funciones). **Atención a P11:** si ya existiera algún Robo/Fallecimiento sin Paciente, detenerse y escalar.
3. **P2 — migración** (editor SQL, una transacción). Las compuertas internas abortan sin cambios si algo no coincide.
4. **P3 — postflight**: Q1–Q7 y Q11 `OK`; Q8 = P16, Q9 = P17, Q10 = P14 (si no hubo escrituras entre medio).
5. **P4 — recarga del esquema de la API** (Supabase lo hace solo tras el DDL; si no: `NOTIFY pgrst, 'reload schema';`).
6. **P5 — publicar el frontend** (PR y merge a `main`; Cloudflare publica sin pasos manuales). **Nunca antes de P2:** el frontend nuevo detecta la tabla y, si falta, degrada al modo de un solo Paciente sin romperse (probado), pero la función completa exige la migración aplicada.
7. **P6 — verificación en la interfaz** con una Novedad real o temporal: requiere autorización propia (no forma parte del postflight).

Antes de publicar, **confirmar o detener** (dictamen 66): condición de la rama respecto de Preview y de cualquier automatización que reaplique SQL. El repositorio no tiene workflows; Cloudflare solo publica activos.

## 4. Contingencia

- **Con la migración aplicada y el frontend nuevo fallando:** revertir el commit del frontend. La base migrada es compatible con el frontend anterior (el de `main` antes de este cambio): se probó en el navegador contra el Laboratorio migrado (listado, alta y edición con un Paciente, consulta de Informes) y con escritores directos en SQL.
- **Si hay que revertir la base:** `rollback-BIT-19-…sql`, sección A, solo con instrucción expresa. Respalda **todos** los vínculos en `bit19_respaldo_vinculos`, elimina todo lo agregado y conserva las Novedades y `animal_id` (primer Paciente). Lo único que deja de existir en la base viva son los Pacientes adicionales al primero; la sección B los recupera tras reaplicar. El respaldo solo se elimina con instrucción expresa.
- No hay pérdida de datos históricos posible por la migración: solo agrega y copia (backfill de un vínculo por `animal_id`).

## 5. Límites y decisiones pendientes

- **Fallecimiento:** se incorporó como tipo con 0..N Pacientes y **sin campos propios**; los requisitos de negocio (¿exige Paciente? ¿qué datos?) están pendientes y no bloquean Robo. Integración prevista: la regla vive en un solo trigger y en `validarSeleccion`.
- **Alcance «Fundación Dolly primero»:** Robo está disponible para todos los establecimientos con la migración; no se creó una capacidad por establecimiento (no estaba definida). Si se desea limitarlo a Dolly, se agrega con el mecanismo de capacidades vigente (BIT-50) sin tocar este diseño.
- **Informes (BIT-72), Papelera y estado operativo del Paciente (BIT-38):** siguen leyendo el espejo `animal_id` (primer Paciente). Mostrar todos los Pacientes allí queda como punto de integración; no se modificó.
- **Concurrencia:** la idempotencia se probó en secuencia y con la sesión real; la protección ante dos envíos simultáneos descansa en el índice único (`ON CONFLICT DO NOTHING`) y no se estresó.
- **El Laboratorio no reproduce todo Producción** (por ejemplo, no tiene `soft_delete_novedad`/`restore_novedad`): esas rutas se simularon con rol postgres. Los tipos de columna y policies de Producción se comprueban en vivo en el preflight (P2, P9, P14).
- Fotos: se firman por lote solo las de las tarjetas visibles (60); no se guardan ni se cachean fuera de la sesión.
