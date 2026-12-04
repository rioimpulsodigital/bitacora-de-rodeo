-- BIT-38 — Comprobación previa. SOLO LECTURA. Todas las filas deben devolver ok = true.
SELECT 'sin tablas BIT-38' AS control,
       to_regclass('public.paciente_estado') IS NULL AND to_regclass('public.paciente_estado_historial') IS NULL AS ok
UNION ALL SELECT 'sin funciones bit38', NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'bit38%')
UNION ALL SELECT 'BIT-19 aplicada', to_regclass('public.novedades_animales') IS NOT NULL
UNION ALL SELECT 'tiene_acceso_establecimiento(uuid)', to_regprocedure('public.tiene_acceso_establecimiento(uuid)') IS NOT NULL
UNION ALL SELECT 'perfiles.activo', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='perfiles' AND column_name='activo')
UNION ALL SELECT 'columnas que consulta la ficha', (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND
   ((table_name='observaciones_campo' AND column_name IN ('id','created_at','descripcion','animal_id'))
 OR (table_name='atenciones_clinicas' AND column_name IN ('id','fecha','motivo','diagnostico','estado_validacion','animal_id'))
 OR (table_name='novedades_establecimiento' AND column_name IN ('id','fecha','tipo','descripcion','deleted_at','establecimiento_id')))) = 16
UNION ALL SELECT 'ejecutor postgres sin JWT', current_user='postgres' AND auth.uid() IS NULL;
