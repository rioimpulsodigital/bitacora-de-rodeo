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
UNION ALL SELECT 'funciones sin PUBLIC ni service_role', NOT EXISTS (SELECT 1 FROM pg_proc p,
     LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'bit38%'
     AND (a.grantee=0 OR a.grantee=to_regrole('service_role')))
UNION ALL SELECT 'funciones SECURITY DEFINER, de postgres y con search_path fijo', (SELECT count(*)=2
     AND bool_and(prosecdef AND pg_get_userbyid(proowner)='postgres'
       AND coalesce(array_to_string(proconfig,';'),'') LIKE 'search_path=pg_catalog%pg_temp')
   FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'bit38%')
UNION ALL SELECT 'privilegios de tabla minimos', NOT EXISTS (SELECT 1 FROM pg_class c,
     LATERAL aclexplode(c.relacl) a
   WHERE c.oid IN ('public.paciente_estado'::regclass,'public.paciente_estado_historial'::regclass)
     AND a.grantee<>c.relowner AND NOT (a.grantee=to_regrole('authenticated') AND a.privilege_type='SELECT'))
UNION ALL SELECT 'sin clasificacion masiva', NOT EXISTS (SELECT 1 FROM public.paciente_estado) AND NOT EXISTS (SELECT 1 FROM public.paciente_estado_historial);
