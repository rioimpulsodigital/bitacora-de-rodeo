-- BIT-81 — POSTFLIGHT de la migración de Papelera transversal.
-- SOLO LECTURA. Se ejecuta DESPUÉS de la migración. Una fila por verificación con estado OK / FALLA.
-- Cualquier FALLA: no publicar el frontend; evaluar el rollback (ver PROCEDIMIENTO-PRODUCCION-BIT-81.md).
-- ESTADO: revisión BIT-81 — 05 (cierre del DELETE directo, baseline, Storage, guardia de traslado de la Papelera). Preparado en LOCAL. No ejecutado en Producción.

WITH
cols AS (
  SELECT t || '.' || c AS verificacion,
         CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=t AND column_name=c)
              THEN 'OK' ELSE 'FALLA' END AS estado, 'Columna de Papelera' AS detalle
    FROM unnest(ARRAY['animales','lotes','visitas','observaciones_campo']) AS t, unnest(ARRAY['deleted_at','deleted_by']) AS c
),
funcs AS (
  SELECT 'Función ' || f AS verificacion,
         CASE WHEN to_regprocedure('public.' || f) IS NOT NULL THEN 'OK' ELSE 'FALLA' END AS estado, 'Existe' AS detalle
    FROM unnest(ARRAY[
      'soft_delete_animal(uuid)','restore_animal(uuid)','hard_delete_animal(uuid,boolean)','listar_animales_papelera(uuid)',
      'soft_delete_lote(uuid)','restore_lote(uuid)','hard_delete_lote(uuid)','listar_lotes_papelera(uuid)',
      'soft_delete_visita(uuid)','restore_visita(uuid)','hard_delete_visita(uuid)','listar_visitas_papelera(uuid)',
      'soft_delete_observacion(uuid)','restore_observacion(uuid)','hard_delete_observacion(uuid)','listar_observaciones_papelera(uuid)',
      'restore_novedad(uuid)','hard_delete_novedad(uuid,boolean)','soft_delete_novedad(uuid)','listar_novedades_papelera(uuid)'
    ]) AS f
),
grants AS (
  -- Ninguna función de la Papelera ejecutable por anon ni por PUBLIC; sí por authenticated (la autorización real vive dentro)
  SELECT 'Permisos ' || p.oid::regprocedure::text AS verificacion,
         CASE WHEN NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
              THEN 'OK' ELSE 'FALLA' END AS estado, 'anon sin EXECUTE, authenticated con EXECUTE' AS detalle
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND (p.proname ~ '^(soft_delete|restore|hard_delete)_(animal|lote|visita|observacion|novedad)$'
          OR p.proname ~ '^listar_(animales|lotes|visitas|observaciones|novedades)_papelera$')
),
helpers AS (
  -- Los helpers internos no deben poder ejecutarse desde el cliente
  SELECT 'Helper interno cerrado ' || p.oid::regprocedure::text AS verificacion,
         CASE WHEN p.proname IN ('bit81_exigir_rol','bit81_contar','bit81_texto_bloqueos','bit81_bloqueos_animal','bit81_bloqueos_lote','bit81_bloqueos_visita')
               AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
              THEN 'OK' ELSE 'FALLA' END AS estado, 'Sin EXECUTE para anon ni authenticated' AS detalle
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN
      ('bit81_exigir_rol','bit81_contar','bit81_texto_bloqueos','bit81_bloqueos_animal','bit81_bloqueos_lote','bit81_bloqueos_visita')
),
definer AS (
  -- Todas con search_path fijo. SECURITY DEFINER salvo dos que lo son por diseño INVOKER: el trigger bit81_proteger_papelera
  -- (necesita ver el usuario real de la conexión) y la función pura de texto bit81_texto_bloqueos.
  SELECT 'search_path fijo y modo de ejecución ' || p.proname AS verificacion,
         CASE WHEN EXISTS (SELECT 1 FROM unnest(p.proconfig) cfg WHERE cfg LIKE 'search_path=%')
               AND (p.prosecdef = (p.proname NOT IN ('bit81_proteger_papelera','bit81_texto_bloqueos'))) THEN 'OK' ELSE 'FALLA' END AS estado,
         'Función de Papelera' AS detalle
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
     AND (p.proname LIKE 'bit81\_%' OR p.proname ~ '^(soft_delete|restore|hard_delete)_(animal|lote|visita|observacion)$'
          OR p.proname ~ '^listar_(animales|lotes|visitas|observaciones)_papelera$' OR p.proname IN ('restore_novedad','hard_delete_novedad'))
),
pols AS (
  SELECT 'Policy RESTRICTIVE en ' || t AS verificacion,
         CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname='bit81_excluir_eliminados'
                           AND permissive='RESTRICTIVE' AND cmd='SELECT') THEN 'OK' ELSE 'FALLA' END AS estado,
         'Exclusión de eliminados en el servidor' AS detalle
    FROM unnest(ARRAY['animales','lotes','visitas','observaciones_campo']) AS t
),
trigs AS (
  SELECT 'Trigger ' || tg || ' en ' || t AS verificacion,
         CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = ('public.' || t)::regclass AND tgname = tg AND NOT tgisinternal)
              THEN 'OK' ELSE 'FALLA' END AS estado, 'Existe' AS detalle
    FROM (VALUES ('bit81_proteger_papelera','animales'),('bit81_proteger_papelera','lotes'),('bit81_proteger_papelera','visitas'),
      ('bit81_proteger_papelera','observaciones_campo'),('bit81_proteger_papelera','novedades_establecimiento'),
      ('bit81_vinculo_eliminado','atenciones_clinicas'),('bit81_vinculo_eliminado','novedades_animales'),
      ('bit81_vinculo_eliminado','novedades_establecimiento'),('bit81_vinculo_eliminado','observaciones_campo'),
      ('bit81_vinculo_eliminado','lotes_animales'),('bit81_vinculo_eliminado','visitas'),('bit81_vinculo_eliminado','paciente_estado'),
      ('bit81_novedad_estado_guard','novedades_establecimiento')) AS x(tg, t)
),
cierre AS (
  -- Ningún rol de aplicación borra filas de las 5 tablas: ni privilegio DELETE/TRUNCATE (anon, authenticated) ni policies DELETE/ALL.
  SELECT 'Sin ' || priv || ' para ' || rol || ' en ' || t AS verificacion,
         CASE WHEN has_table_privilege(rol, ('public.' || t)::regclass, priv) THEN 'FALLA' ELSE 'OK' END AS estado,
         'Cierre del DELETE directo (solo las funciones de la Papelera borran)' AS detalle
    FROM unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento']) AS t,
         unnest(ARRAY['anon','authenticated']) AS rol, unnest(ARRAY['DELETE','TRUNCATE']) AS priv
  UNION ALL
  SELECT 'Sin policies DELETE/ALL en ' || t, CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND cmd IN ('DELETE','ALL'))
         THEN 'FALLA' ELSE 'OK' END, 'Cierre del DELETE directo'
    FROM unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento']) AS t
  UNION ALL
  -- La desvinculación legítima Paciente↔Lote NO se cierra.
  SELECT 'lotes_animales conserva su DELETE (desvinculación legítima)',
         CASE WHEN has_table_privilege('authenticated', 'public.lotes_animales', 'DELETE')
               AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='lotes_animales' AND cmd='DELETE') THEN 'OK' ELSE 'FALLA' END,
         'Tabla de unión: quitar a un paciente de un lote no elimina registros'
),
baseline AS (
  SELECT 'Baseline guardada (' || tipo || ')' AS verificacion,
         CASE WHEN n >= minimo THEN 'OK' ELSE 'FALLA' END AS estado, n::text || ' sentencia(s) para el rollback exacto' AS detalle
    FROM (SELECT x.tipo, x.minimo, (SELECT count(*) FROM public.bit81_baseline b WHERE b.tipo = x.tipo) AS n
            FROM (VALUES ('funcion', 2), ('funcion_acl', 4)) AS x(tipo, minimo)) q
   WHERE to_regclass('public.bit81_baseline') IS NOT NULL
  UNION ALL
  SELECT 'Baseline: tabla public.bit81_baseline', CASE WHEN to_regclass('public.bit81_baseline') IS NOT NULL THEN 'OK' ELSE 'FALLA' END, 'Conservar hasta el cierre autorizado de BIT-81'
  UNION ALL
  SELECT 'Baseline inaccesible para la aplicación', CASE WHEN to_regclass('public.bit81_baseline') IS NOT NULL
         AND NOT has_table_privilege('anon', 'public.bit81_baseline', 'SELECT') AND NOT has_table_privilege('authenticated', 'public.bit81_baseline', 'SELECT')
         THEN 'OK' ELSE 'FALLA' END, 'Sin SELECT para anon ni authenticated'
),
traslado AS (
  -- H1 (BIT-81 — 05): el trigger de la Papelera impide cambiar de establecimiento a un registro eliminado.
  SELECT 'Guardia: un registro en la Papelera no se traslada (bit81_proteger_papelera)' AS verificacion,
         CASE WHEN to_regprocedure('public.bit81_proteger_papelera()') IS NOT NULL
               AND (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.bit81_proteger_papelera()')) LIKE '%establecimiento_actual_id%'
               AND (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.bit81_proteger_papelera()')) LIKE '%no se puede trasladar%'
              THEN 'OK' ELSE 'FALLA' END AS estado,
         'Cubre bit70_trasladar_paciente (SECURITY DEFINER) sin reescribirla' AS detalle
),
storage AS (
  SELECT 'Storage: policy bit81_fotos_delete_restrictiva' AS verificacion,
         CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='bit81_fotos_delete_restrictiva'
                           AND permissive='RESTRICTIVE' AND cmd='DELETE') THEN 'OK' ELSE 'FALLA' END AS estado,
         'La foto de un paciente en la Papelera no se puede retirar' AS detalle
  UNION ALL
  SELECT 'Storage: bit81_foto_referenciada con EXECUTE solo para authenticated',
         CASE WHEN to_regprocedure('public.bit81_foto_referenciada(text)') IS NOT NULL
               AND has_function_privilege('authenticated', 'public.bit81_foto_referenciada(text)', 'EXECUTE')
               AND NOT has_function_privilege('anon', 'public.bit81_foto_referenciada(text)', 'EXECUTE') THEN 'OK' ELSE 'FALLA' END, 'SECURITY DEFINER'
  UNION ALL
  SELECT 'hard_delete_animal devuelve jsonb {foto_path, foto_compartida}',
         CASE WHEN to_regprocedure('public.hard_delete_animal(uuid,boolean)') IS NOT NULL
               AND pg_get_function_result('public.hard_delete_animal(uuid,boolean)'::regprocedure) = 'jsonb' THEN 'OK' ELSE 'FALLA' END, 'Contrato con el frontend'
),
sin_datos_tocados AS (
  -- La migración no debe haber enviado nada a la Papelera ni cambiado datos
  SELECT 'Sin registros en Papelera tras migrar: ' || t AS verificacion,
         CASE WHEN n = 0 THEN 'OK' ELSE 'AVISO' END AS estado, n::text || ' en la Papelera (esperado 0 tras migrar; Novedades previas de BIT-48 pueden existir)' AS detalle
    FROM (
      SELECT 'animales' AS t, count(*) AS n FROM public.animales WHERE deleted_at IS NOT NULL
      UNION ALL SELECT 'lotes', count(*) FROM public.lotes WHERE deleted_at IS NOT NULL
      UNION ALL SELECT 'visitas', count(*) FROM public.visitas WHERE deleted_at IS NOT NULL
      UNION ALL SELECT 'observaciones_campo', count(*) FROM public.observaciones_campo WHERE deleted_at IS NOT NULL
    ) z
)
SELECT * FROM (
SELECT * FROM cols UNION ALL SELECT * FROM funcs UNION ALL SELECT * FROM grants UNION ALL SELECT * FROM helpers
UNION ALL SELECT * FROM definer UNION ALL SELECT * FROM pols UNION ALL SELECT * FROM trigs UNION ALL SELECT * FROM cierre
UNION ALL SELECT * FROM baseline UNION ALL SELECT * FROM traslado UNION ALL SELECT * FROM storage UNION ALL SELECT * FROM sin_datos_tocados
) resultado
ORDER BY CASE estado WHEN 'FALLA' THEN 0 WHEN 'AVISO' THEN 1 ELSE 2 END, verificacion;

-- Tras el postflight: ejecutar NOTIFY pgrst, 'reload schema'; (o recargar el esquema desde el panel) antes de publicar el frontend.
