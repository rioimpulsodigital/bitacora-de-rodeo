-- BIT-81 — PREFLIGHT de la migración de Papelera transversal.
-- SOLO LECTURA: no crea, modifica ni elimina nada. Se ejecuta en el editor SQL de Supabase ANTES de la migración.
-- Resultado: una fila por verificación con estado OK / STOP / AVISO. Cualquier STOP detiene la liberación:
-- no ejecutar la migración y reportar a Dirección. AVISO no detiene, pero se registra en el informe.
-- ESTADO: revisión BIT-81 — 03 (incluye los historiales del Paciente, el cierre del DELETE directo y Storage). Preparado en LOCAL.
-- El preflight de la revisión 02 dio 2 STOP (animales_tutores_historial y animales_ubicaciones_historial): ya están contemplados.
-- No ejecutado en Producción con esta revisión (requiere autorización de liberación).

WITH
tablas AS (
  SELECT t AS nombre FROM unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento',
    'novedades_animales','lotes_animales','atenciones_clinicas','paciente_estado','paciente_estado_historial',
    'perfiles','personas','jornadas']) AS t
),
c1 AS (
  SELECT 'Tabla ' || nombre AS verificacion,
         CASE WHEN to_regclass('public.' || nombre) IS NULL THEN 'STOP' ELSE 'OK' END AS estado,
         CASE WHEN to_regclass('public.' || nombre) IS NULL THEN 'No existe' ELSE 'Existe' END AS detalle
    FROM tablas
),
c2 AS (
  SELECT 'Función ' || f AS verificacion,
         CASE WHEN to_regprocedure('public.' || f) IS NULL THEN 'STOP' ELSE 'OK' END AS estado,
         CASE WHEN to_regprocedure('public.' || f) IS NULL THEN 'No existe (precondición de BIT-35/48/70)' ELSE 'Existe' END AS detalle
    FROM unnest(ARRAY['is_admin()','get_mi_rol()','tiene_acceso_establecimiento(uuid)',
      'restore_novedad(uuid)','hard_delete_novedad(uuid,boolean)','soft_delete_novedad(uuid)']) AS f
),
c3 AS (
  -- BIT-48 aplicada: columnas de Papelera de Novedades presentes
  SELECT 'novedades_establecimiento.' || col AS verificacion,
         CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
              AND table_name='novedades_establecimiento' AND column_name=col) THEN 'OK' ELSE 'STOP' END AS estado,
         'BIT-48 debe estar aplicada' AS detalle
    FROM unnest(ARRAY['deleted_at','deleted_by']) AS col
),
c4 AS (
  -- Columnas que usan las funciones nuevas
  SELECT tabla || '.' || col AS verificacion,
         CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
              AND table_name=tabla AND column_name=col) THEN 'OK' ELSE 'STOP' END AS estado,
         'Columna usada por la migración' AS detalle
    FROM (VALUES
      ('animales','id'),('animales','nombre'),('animales','numero_identificacion'),('animales','especie'),('animales','sexo'),
      ('animales','establecimiento_actual_id'),('animales','tutor_responsable_id'),('animales','foto_path'),
      ('lotes','id'),('lotes','nombre'),('lotes','establecimiento_id'),
      ('visitas','id'),('visitas','fecha'),('visitas','tipo'),('visitas','estado'),('visitas','establecimiento_id'),
      ('observaciones_campo','id'),('observaciones_campo','descripcion'),('observaciones_campo','created_at'),
      ('observaciones_campo','establecimiento_id'),
      ('lotes_animales','animal_id'),('lotes_animales','lote_id'),
      ('perfiles','id'),('perfiles','nombre'),('perfiles','rol'),('perfiles','activo')
    ) AS x(tabla, col)
),
c5 AS (
  -- created_by de Observaciones: sin él, OPERADOR_CAMPO no podría eliminar la propia (se degrada a solo ADMIN/PROFESIONAL)
  SELECT 'observaciones_campo.created_by' AS verificacion,
         CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
              AND table_name='observaciones_campo' AND column_name='created_by') THEN 'OK' ELSE 'AVISO' END AS estado,
         'Autoría de Observaciones (BIT-63). Si falta, el operador de campo no podrá eliminar la propia' AS detalle
),
c6 AS (
  -- No debe existir ya deleted_at/deleted_by en las 4 tablas destino
  SELECT 'Sin ' || table_name || '.' || column_name || ' previa' AS verificacion, 'STOP' AS estado,
         'Ya existe: no reaplicar sin revisar (¿se aplicó antes?)' AS detalle
    FROM information_schema.columns
   WHERE table_schema='public' AND table_name IN ('animales','lotes','visitas','observaciones_campo')
     AND column_name IN ('deleted_at','deleted_by')
),
c7 AS (
  -- Dependencias: toda FK hacia las 4 tablas destino debe ser una de las conocidas
  SELECT 'FK no contemplada ' || ref AS verificacion, 'STOP' AS estado,
         'Dependencia desconocida hacia una tabla de la Papelera. Detenerse: hay que diseñar su regla antes de migrar' AS detalle
    FROM (
      SELECT replace(c.confrelid::regclass::text || '<-' || c.conrelid::regclass::text || '.' || a.attname, 'public.', '') AS ref
        FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.contype = 'f' AND c.confrelid IN ('public.animales'::regclass,'public.lotes'::regclass,
             'public.visitas'::regclass,'public.observaciones_campo'::regclass)
    ) r
   WHERE ref <> ALL (ARRAY[
     'animales<-atenciones_clinicas.animal_id','animales<-lotes_animales.animal_id','animales<-novedades_animales.animal_id',
     'animales<-novedades_establecimiento.animal_id','animales<-observaciones_campo.animal_id',
     'animales<-paciente_estado.animal_id','animales<-paciente_estado_historial.animal_id',
     'animales<-animales_tutores_historial.animal_id','animales<-animales_ubicaciones_historial.animal_id',
     'lotes<-atenciones_clinicas.lote_id','lotes<-lotes_animales.lote_id','lotes<-novedades_establecimiento.lote_id',
     'lotes<-observaciones_campo.lote_id','lotes<-visitas.lote_id',
     'visitas<-atenciones_clinicas.visita_id','visitas<-novedades_establecimiento.visita_id',
     'visitas<-observaciones_campo.visita_id'])
),
c8 AS (
  -- Objetos de BIT-81 que no deben existir todavía
  SELECT 'Sin objeto previo ' || proname AS verificacion, 'STOP' AS estado, 'Ya existe: ¿migración aplicada parcialmente?' AS detalle
    FROM pg_proc WHERE pronamespace = 'public'::regnamespace
     AND (proname LIKE 'bit81\_%' OR proname IN ('soft_delete_animal','restore_animal','hard_delete_animal','listar_animales_papelera',
          'soft_delete_lote','restore_lote','hard_delete_lote','listar_lotes_papelera','soft_delete_visita','restore_visita',
          'hard_delete_visita','listar_visitas_papelera','soft_delete_observacion','restore_observacion',
          'hard_delete_observacion','listar_observaciones_papelera'))
),
c9 AS (
  -- Cambios de rol/estado que la migración no debe pisar: policies RESTRICTIVE previas con el mismo nombre
  SELECT 'Sin policy previa ' || policyname || ' en ' || tablename AS verificacion, 'STOP' AS estado, 'Ya existe' AS detalle
    FROM pg_policies WHERE schemaname='public' AND policyname = 'bit81_excluir_eliminados'
),
c9b AS (
  -- Historiales del Paciente (BIT-81 — 03): si existen deben exponer animal_id; se informa cuántas filas tienen (bloquean al paciente).
  SELECT 'Historial ' || t AS verificacion,
         CASE WHEN to_regclass('public.' || t) IS NULL THEN 'INFO'
              WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=t AND column_name='animal_id') THEN 'OK'
              ELSE 'STOP' END AS estado,
         CASE WHEN to_regclass('public.' || t) IS NULL THEN 'No existe en esta base (la regla de bloqueo lo tolera)'
              WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=t AND column_name='animal_id') THEN 'Existe con animal_id'
              ELSE 'Existe pero sin animal_id: la regla de bloqueo no puede aplicarse' END AS detalle
    FROM unnest(ARRAY['animales_tutores_historial','animales_ubicaciones_historial']) AS t
),
c9c AS (
  SELECT 'Sin baseline previa' AS verificacion, 'STOP' AS estado, 'Ya existe public.bit81_baseline: ¿migración aplicada, total o parcialmente?' AS detalle
   WHERE to_regclass('public.bit81_baseline') IS NOT NULL
  UNION ALL
  SELECT 'Storage: storage.objects', CASE WHEN to_regclass('storage.objects') IS NULL THEN 'STOP' ELSE 'OK' END, 'Necesario para la policy de protección de fotos'
  UNION ALL
  SELECT 'Sin policy previa bit81_fotos_delete_restrictiva', 'STOP', 'Ya existe en storage.objects'
   WHERE EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='bit81_fotos_delete_restrictiva')
  UNION ALL
  SELECT 'Sin policy FOR ALL en ' || tablename || '.' || policyname, 'STOP',
         'El cierre del DELETE exige revisar una policy FOR ALL antes de migrar'
    FROM pg_policies WHERE schemaname='public' AND cmd='ALL'
     AND tablename IN ('animales','lotes','visitas','observaciones_campo','novedades_establecimiento')
),
c9d AS (
  -- Auditoría de vías de eliminación directa (INFO): qué roles de aplicación pueden borrar filas hoy, por tabla.
  -- Las 5 tablas de la Papelera se CIERRAN con la migración; lotes_animales conserva su DELETE (desvinculación legítima, no baja de registro);
  -- el resto se informa para decisión de Dirección (no se modifica en BIT-81).
  SELECT 'Vía DELETE directa hoy: ' || c.relname AS verificacion,
         'INFO' AS estado,
         'privilegio authenticated=' || has_table_privilege('authenticated', c.oid, 'DELETE')::text
           || ', anon=' || has_table_privilege('anon', c.oid, 'DELETE')::text
           || '; policies DELETE/ALL: ' || coalesce((SELECT string_agg(p.policyname || '(' || p.cmd || ')', ', ') FROM pg_policies p
                                                      WHERE p.schemaname='public' AND p.tablename=c.relname AND p.cmd IN ('DELETE','ALL')), 'ninguna')
           || CASE WHEN c.relname IN ('animales','lotes','visitas','observaciones_campo','novedades_establecimiento') THEN ' → la migración la cierra'
                   WHEN c.relname = 'lotes_animales' THEN ' → se conserva: desvinculación legítima Paciente↔Lote'
                   WHEN c.relname = 'atenciones_clinicas' THEN ' → historia clínica: rige la anulación (BIT-35); no se modifica aquí'
                   ELSE ' → fuera del alcance de BIT-81 (informado)' END AS detalle
    FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
     AND (has_table_privilege('authenticated', c.oid, 'DELETE') OR has_table_privilege('anon', c.oid, 'DELETE')
          OR EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname AND p.cmd IN ('DELETE','ALL')))
),
c10 AS (
  -- Volumen afectado (informativo, para dimensionar el resguardo)
  SELECT 'Volumen ' || t AS verificacion, 'INFO' AS estado,
         (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', t), false, true, '')))[1]::text || ' filas' AS detalle
    FROM unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento','lotes_animales','animales_tutores_historial','animales_ubicaciones_historial']) AS t
   WHERE to_regclass('public.' || t) IS NOT NULL
)
SELECT * FROM (
SELECT * FROM c1 UNION ALL SELECT * FROM c2 UNION ALL SELECT * FROM c3 UNION ALL SELECT * FROM c4
UNION ALL SELECT * FROM c5 UNION ALL SELECT * FROM c6 UNION ALL SELECT * FROM c7 UNION ALL SELECT * FROM c8
UNION ALL SELECT * FROM c9 UNION ALL SELECT * FROM c9b UNION ALL SELECT * FROM c9c UNION ALL SELECT * FROM c9d UNION ALL SELECT * FROM c10
) resultado
ORDER BY CASE estado WHEN 'STOP' THEN 0 WHEN 'AVISO' THEN 1 WHEN 'INFO' THEN 2 ELSE 3 END, verificacion;

-- Lectura del resultado: si aparece cualquier fila con estado STOP, NO ejecutar la migración.
-- Si todas las filas son OK / INFO / AVISO, continuar con el resguardo proporcional (ver PROCEDIMIENTO-PRODUCCION-BIT-81.md).
