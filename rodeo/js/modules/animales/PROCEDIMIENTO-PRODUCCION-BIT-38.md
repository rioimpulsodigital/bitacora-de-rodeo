# BIT-38 — Procedimiento de liberación a Producción

**Estado: NO ejecutado. Liberación condicionada y contingencias C1–C3 autorizadas por la titular (BIT-38 — 04).**
Dirección registró **GO técnico condicionado** (BIT-38 — 04): vale solo si el rol CLAUDY verifica que, respecto de `23ae405`,
el único cambio es la corrección de la fecha propuesta al crear una Novedad (con su prueba y documentación), que la prueba
focal pasa y que el SQL conserva sus huellas. `23ae405` no se libera sin esa corrección. Ante otro delta, un fallo o
necesidad de cambiar SQL: DETENERSE y elevar a dirección.
Responsables previstos: catálogo y SQL productivo, rol CLAUDY. Código y publicación, rol ANTHY.

## 0. Antes de empezar
1. Condiciones del GO técnico verificadas, accesos comprobados por cada responsable y sin otra operación material en curso.
   `main` debe seguir en `91086ce`.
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
En la paridad, contrastar además la definición de `tiene_acceso_establecimiento` con el catálogo vigente (el md5 informado
es referencia, no se compara con el del Laboratorio). Con el frontend actual todavía publicado, comprobar que Pacientes y
Novedades siguen abriendo.

## 2. Frontend
Publicar solo después del paso 4. Publicarlo antes de la migración rompe el listado y la ficha de Pacientes y el detalle de Novedades.

## 3. Validación posterior mínima (sin modificar registros reales)
- Listado de Pacientes y una ficha abren. Es esperado que todos figuren **Por confirmar** y Presentes en 0: no significa
  catastro vacío. Informar a la titular el total de fichas y de no confirmados. Sin reclasificación masiva.
- El detalle de una Novedad existente de Robo abre; no confirmar.
- «Nueva Novedad» propone el día de Argentina; salir sin guardar.
- El informe de Robo abre.
- Si hay una sesión disponible de operador de campo o asistente: no ve formulario de confirmación.
- No confirmar estados, retornos ni fallecimientos solo para probar.

## 4. Reversa
Contingencias autorizadas solo con dictamen técnico y evidencia. Ante una discrepancia no improvisar ni reintentar a ciegas.

1. **C1.** Volver al frontend anterior (`91086ce`), conservando tablas e historial. Funciona sobre la base migrada.
2. **C2.** `rollback-BIT-38-estado-paciente.sql`, solo después de retirar el frontend BIT-38 y sin estados ni historial;
   con datos aborta.
3. **C3.** Con estados confirmados y riesgo material: contención comentada al final del archivo de reversa (REVOKE EXECUTE
   de las dos funciones a `authenticated`), preservando lectura y datos. Restituir (GRANT EXECUTE) según autorización aplicable.
4. Nunca borrar estados ni historial para forzar la reversa.

## 5. Límites conocidos
- El Laboratorio tiene un esquema reducido; la paridad con Producción solo se acredita con la compuerta del paso 1.
- La Papelera se probó simulando `deleted_at`: `soft_delete_novedad` solo existe en Producción.
- Volver a «Robado» solo es posible al rectificar el Fallecimiento vigente, en el establecimiento donde se confirmó. El estado
  restituido se sustenta en la rectificación: un cambio posterior de la Novedad de Robo original no genera aviso.
- El alta de Novedad propone el día de Argentina (`services/fecha-argentina.js`). La confirmación de estado conserva su
  validación con el día del equipo como máximo: en un equipo con huso al oeste de Argentina, una Novedad creada después de
  las 00:00 de Argentina no se puede confirmar hasta que cambie el día en ese equipo. El servidor rechaza fechas futuras
  según su propia fecha (UTC). Otros usos de fecha en UTC no se revisaron.
- Prueba focal: `BIT38_PRUEBA=rodeo/tests/bit-38-e2e-fecha.mjs sh rodeo/tests/bit-38-e2e-lab.sh`.
