-- BIT-81 — POSTFLIGHT de la migración de Papelera transversal.
-- SOLO LECTURA. Se ejecuta DESPUÉS de la migración. Una fila por verificación con estado OK / FALLA.
-- Cualquier FALLA: no publicar el frontend; evaluar el rollback (ver PROCEDIMIENTO-PRODUCCION-BIT-81.md).
-- ESTADO: preparado en LOCAL. No ejecutado en Producción.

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
UNION ALL SELECT * FROM definer UNION ALL SELECT * FROM pols UNION ALL SELECT * FROM trigs UNION ALL SELECT * FROM sin_datos_tocados
) resultado
ORDER BY CASE estado WHEN 'FALLA' THEN 0 WHEN 'AVISO' THEN 1 ELSE 2 END, verificacion;

-- Tras el postflight: ejecutar NOTIFY pgrst, 'reload schema'; (o recargar el esquema desde el panel) antes de publicar el frontend.
