-- BIT-38 — Comprobación posterior inmediata (antes de publicar el frontend). SOLO LECTURA.
-- Todas las filas deben devolver ok = true.
SELECT 'tablas con RLS' AS control, (SELECT count(*) FROM pg_class WHERE oid IN
   ('public.paciente_estado'::regclass,'public.paciente_estado_historial'::regclass) AND relrowsecurity) = 2 AS ok
UNION ALL SELECT 'dos policies, solo lectura', (SELECT count(*) FILTER (WHERE cmd='SELECT')=2 AND count(*)=2 FROM pg_policies
   WHERE schemaname='public' AND tablename IN ('paciente_estado','paciente_estado_historial'))
UNION ALL SELECT 'anon sin acceso', NOT has_table_privilege('anon','public.paciente_estado','SELECT')
   AND NOT has_table_privilege('anon','public.paciente_estado_historial','SELECT')
   AND NOT has_function_privilege('anon','public.bit38_cambiar_estado(uuid,uuid,text,text,text,uuid,date,text,integer)','EXECUTE')
   AND NOT has_function_privilege('anon','public.bit38_confirmar_evento(uuid,uuid,uuid[],integer[],date,text)','EXECUTE')
UNION ALL SELECT 'authenticated sin escritura directa', NOT has_table_privilege('authenticated','public.paciente_estado','INSERT,UPDATE,DELETE')
   AND NOT has_table_privilege('authenticated','public.paciente_estado_historial','INSERT,UPDATE,DELETE')
UNION ALL SELECT 'authenticated ejecuta las dos funciones', has_function_privilege('authenticated','public.bit38_cambiar_estado(uuid,uuid,text,text,text,uuid,date,text,integer)','EXECUTE')
   AND has_function_privilege('authenticated','public.bit38_confirmar_evento(uuid,uuid,uuid[],integer[],date,text)','EXECUTE')
UNION ALL SELECT 'sin clasificacion masiva', NOT EXISTS (SELECT 1 FROM public.paciente_estado) AND NOT EXISTS (SELECT 1 FROM public.paciente_estado_historial);
