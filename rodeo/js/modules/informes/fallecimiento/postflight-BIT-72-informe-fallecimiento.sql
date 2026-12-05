-- BIT-72 Fallecimiento — POSTFLIGHT (SOLO LECTURA). Un unico SELECT. Esperado: todas OK.
SELECT c, CASE WHEN ok THEN 'OK' ELSE 'FALLA' END AS estado FROM (VALUES
 ('Q1 restriccion de pares tipo/formato', (SELECT count(*) = 1 AND bool_and(conname = 'emisiones_informe_tipo_formato_check' AND convalidated
    AND pg_get_constraintdef(oid) LIKE '%fallecimiento-1%' AND pg_get_constraintdef(oid) LIKE '%robo-1%')
    FROM pg_constraint WHERE conrelid = to_regclass('public.emisiones_informe') AND contype = 'c')),
 ('Q2 columnas de la traza sin cambios', (SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns
    WHERE table_schema='public' AND table_name='emisiones_informe')
    = 'id,tipo_informe,novedad_id,establecimiento_id,emitido_por,emitido_at,client_request_id,version_formato'),
 ('Q3 tres funciones definer con search_path fijo', (SELECT count(*) = 3 AND bool_and(prosecdef AND proconfig::text LIKE '%search_path=pg_catalog, pg_temp%')
    FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'bit72%')),
 ('Q4 execute solo authenticated', (SELECT bool_and(has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE')
    AND NOT has_function_privilege('service_role',oid,'EXECUTE')) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'bit72%')),
 ('Q5 firmantes admite robo y fallecimiento', (SELECT prosrc LIKE '%n.tipo IN (''robo'',''fallecimiento'')%' FROM pg_proc
    WHERE oid = to_regprocedure('public.bit72_firmantes_elegibles(uuid)'))),
 ('Q6 privilegios de la tabla sin cambios', has_table_privilege('authenticated','public.emisiones_informe','SELECT')
    AND NOT has_table_privilege('authenticated','public.emisiones_informe','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AND NOT has_table_privilege('anon','public.emisiones_informe','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AND NOT has_table_privilege('service_role','public.emisiones_informe','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
 ('Q7 unica policy, de lectura', (SELECT count(*) = 1 AND bool_and(cmd='SELECT') FROM pg_policies WHERE schemaname='public' AND tablename='emisiones_informe'))
) t(c, ok) ORDER BY c;
