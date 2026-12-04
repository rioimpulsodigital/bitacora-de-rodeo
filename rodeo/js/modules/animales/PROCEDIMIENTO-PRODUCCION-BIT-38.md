# BIT-38 — Procedimiento de liberación a Producción

**Estado: preparado, NO ejecutado. Requiere autorización expresa de la titular.**
Responsables previstos: catálogo y SQL productivo, rol CLAUDY. Código y publicación, rol ANTHY.

## 0. Antes de empezar
1. Autorización vigente y accesos comprobados por cada responsable.
2. Versión fija: commit y huellas del manifiesto de la entrega. Si algo difiere: DETENERSE.
3. Exclusión de Preview (solo lectura, sin cambiar configuración). Una rama nueva NO está excluida del Preview de Cloudflare:
   no empujar `bit-38-paciente-estado`. La vía usada en entregas anteriores es la rama excluida `bit-75-usuarios-produccion`,
   con avance rápido hasta el commit fijado. Confirmar en Cloudflare que la exclusión sigue vigente y que la rama remota es
   ancestro del commit. Si no se puede confirmar: DETENERSE.

## 1. Base de datos (antes que el frontend)
Ejecutor `postgres` sin JWT.

| Paso | Archivo | Continuar solo si |
| --- | --- | --- |
| 1 | `paridad-BIT-38-estado-paciente.sql` (solo lectura) | 7 filas con `ok = true` |
| 2 | `preflight-BIT-38-estado-paciente.sql` (solo lectura) | 7 filas con `ok = true` |
| 3 | `migration-BIT-38-estado-paciente.sql` (una transacción) | termina en COMMIT |
| 4 | `postflight-BIT-38-estado-paciente.sql` (solo lectura) | 9 filas con `ok = true` |

Si la API no reconoce las tablas nuevas tras el paso 3: `NOTIFY pgrst, 'reload schema';`.
Con el frontend actual todavía publicado, comprobar que Pacientes y Novedades siguen abriendo.

## 2. Frontend
Publicar solo después del paso 4. Publicarlo antes de la migración rompe el listado y la ficha de Pacientes y el detalle de Novedades.

## 3. Validación posterior mínima (sin modificar registros reales)
- Listado de Pacientes y una ficha abren. Es esperado que todos figuren **Por confirmar** y Presentes en 0.
- El detalle de una Novedad existente de Robo abre; no confirmar.
- El informe de Robo abre.
- Si hay una sesión disponible de operador de campo o asistente: no ve formulario de confirmación.
- No confirmar estados, retornos ni fallecimientos solo para probar.

## 4. Reversa
1. Volver al frontend anterior (`91086ce`). Funciona sobre la base migrada, con o sin estados confirmados.
2. SQL: `rollback-BIT-38-estado-paciente.sql` solo procede sin estados ni historial; con datos aborta.
3. Con estados confirmados: conservar los datos y, si hay que impedir cambios, aplicar la contención comentada al final del
   archivo de reversa (REVOKE EXECUTE de las dos funciones a `authenticated`). Se restituye con GRANT EXECUTE.
4. Nunca borrar estados ni historial para forzar la reversa.

## 5. Límites conocidos
- El Laboratorio tiene un esquema reducido; la paridad con Producción solo se acredita con la compuerta del paso 1.
- La Papelera se probó simulando `deleted_at`: `soft_delete_novedad` solo existe en Producción.
- Un Fallecimiento confirmado por error sobre un Robado se rectifica, pero no vuelve a «Robado» sin una nueva Novedad de Robo.
