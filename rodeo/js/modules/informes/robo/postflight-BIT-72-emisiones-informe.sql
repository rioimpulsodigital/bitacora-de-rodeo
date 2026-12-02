-- BIT-72 — POSTFLIGHT (SOLO LECTURA). Un unico SELECT. Esperado: todas OK.
SELECT c, CASE WHEN ok THEN 'OK' ELSE 'FALLA' END AS estado FROM (VALUES
 ('Q1 tabla con RLS', (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.emisiones_informe'))),
 ('Q2 columnas exactas, sin datos personales ni archivo', (SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema='public' AND table_name='emisiones_informe')
    = 'id,tipo_informe,novedad_id,establecimiento_id,emitido_por,emitido_at,client_request_id,version_formato'),
 ('Q3 authenticated solo SELECT', has_table_privilege('authenticated','public.emisiones_informe','SELECT')
    AND NOT has_table_privilege('authenticated','public.emisiones_informe','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
 ('Q4 anon y service_role sin privilegios', NOT has_table_privilege('anon','public.emisiones_informe','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AND NOT has_table_privilege('service_role','public.emisiones_informe','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
 ('Q5 unica policy, de lectura', (SELECT count(*) = 1 AND bool_and(cmd='SELECT') FROM pg_policies WHERE schemaname='public' AND tablename='emisiones_informe')),
 ('Q6 dos funciones definer con search_path fijo', (SELECT count(*) = 2 AND bool_and(prosecdef AND proconfig::text LIKE '%search_path=pg_catalog, pg_temp%') FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'bit72%')),
 ('Q7 execute solo authenticated', (SELECT bool_and(has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('service_role',oid,'EXECUTE')) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'bit72%')),
 ('Q8 sin claves foraneas (no bloquea eliminar Novedades)', NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.emisiones_informe') AND contype='f'))
) t(c, ok) ORDER BY c;
