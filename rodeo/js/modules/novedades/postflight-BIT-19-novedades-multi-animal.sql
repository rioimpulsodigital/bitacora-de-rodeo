-- BIT-19 — POSTFLIGHT (SOLO LECTURA). Ejecutar despues de la migracion, como postgres sin JWT. Comparar con el preflight.
SELECT 'Q1 tabla puente con RLS activa' AS control,
       CASE WHEN to_regclass('public.novedades_animales') IS NOT NULL AND (SELECT relrowsecurity FROM pg_class WHERE oid='public.novedades_animales'::regclass) THEN 'OK' ELSE 'STOP' END AS resultado,
       coalesce(to_regclass('public.novedades_animales')::text,'-') AS dato
UNION ALL SELECT 'Q2 policies de la tabla puente = 4 (select, insert, update, delete)', CASE WHEN count(*)=4 THEN 'OK' ELSE 'STOP' END,
       coalesce(string_agg(policyname||':'||cmd, ', ' ORDER BY policyname),'-') FROM pg_policies WHERE tablename='novedades_animales'
UNION ALL SELECT 'Q3 grants tabla puente: solo authenticated SELECT,INSERT,DELETE', CASE WHEN coalesce(string_agg(grantee||':'||privilege_type, ',' ORDER BY grantee, privilege_type),'')='authenticated:DELETE,authenticated:INSERT,authenticated:SELECT' THEN 'OK' ELSE 'STOP' END,
       coalesce(string_agg(grantee||':'||privilege_type, ',' ORDER BY grantee, privilege_type),'-')
  FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='novedades_animales' AND grantee IN ('anon','authenticated','PUBLIC','service_role')
UNION ALL SELECT 'Q3b unico privilegio de columna: UPDATE(causa) para authenticated', CASE WHEN coalesce(string_agg(grantee||':'||privilege_type||':'||column_name, ',' ORDER BY column_name),'')='authenticated:UPDATE:causa' THEN 'OK' ELSE 'STOP' END, coalesce(string_agg(grantee||':'||privilege_type||':'||column_name, ',' ORDER BY column_name),'-')
  FROM information_schema.column_privileges WHERE table_schema='public' AND table_name='novedades_animales' AND privilege_type='UPDATE' AND grantee IN ('anon','authenticated','PUBLIC','service_role')
UNION ALL SELECT 'Q3c authenticated puede escribir las columnas nuevas de novedades_establecimiento (causa, client_request_id)',
       CASE WHEN has_column_privilege('authenticated','public.novedades_establecimiento','causa','INSERT') AND has_column_privilege('authenticated','public.novedades_establecimiento','causa','UPDATE')
             AND has_column_privilege('authenticated','public.novedades_establecimiento','client_request_id','INSERT') THEN 'OK' ELSE 'STOP' END, '-'
UNION ALL SELECT 'Q4 triggers bit19 (5) y los previos intactos', CASE WHEN (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE 'bit19%')=5 AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.novedades_establecimiento'::regclass AND tgname='bit56_guard_novedad') THEN 'OK' ELSE 'STOP' END,
       (SELECT string_agg(tgname, ',' ORDER BY tgname) FROM pg_trigger WHERE tgrelid='public.novedades_establecimiento'::regclass AND NOT tgisinternal)
UNION ALL SELECT 'Q5 funciones: RPC invoker con EXECUTE solo authenticated; triggers sin EXECUTE de clientes', CASE WHEN
       (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('crear_novedad_multi','actualizar_novedad_multi') AND NOT prosecdef AND has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE'))=2
   AND (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'bit19%' AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE'))=4 THEN 'OK' ELSE 'STOP' END, '-'
UNION ALL SELECT 'Q6 backfill: Novedades con vinculos = Novedades con animal_id (total debe ser IGUAL al P8 tras migrar; despues puede haber mas vinculos que Novedades)', CASE WHEN (SELECT count(DISTINCT novedad_id) FROM public.novedades_animales)=(SELECT count(*) FROM public.novedades_establecimiento WHERE animal_id IS NOT NULL) THEN 'OK' ELSE 'STOP' END,
       (SELECT count(*) FROM public.novedades_animales)::text||' vinculos / '||(SELECT count(DISTINCT novedad_id) FROM public.novedades_animales)::text||' Novedades'
UNION ALL SELECT 'Q7 espejo animal_id = primer Paciente en todas las Novedades', CASE WHEN count(*)=0 THEN 'OK' ELSE 'STOP' END, count(*)::text
  FROM public.novedades_establecimiento n WHERE n.animal_id IS DISTINCT FROM (SELECT v.animal_id FROM public.novedades_animales v WHERE v.novedad_id=n.id ORDER BY v.orden LIMIT 1)
UNION ALL SELECT 'Q8 huella de datos de Novedades (debe ser IGUAL al P16 si no hubo escrituras)', 'INFO',
       md5(coalesce(string_agg(concat_ws('|', id, establecimiento_id, fecha, hora, tipo, descripcion, precipitacion_mm, visita_id, animal_id, lote_id, created_by, created_at, updated_at, updated_by, deleted_at, deleted_by), ';' ORDER BY id),''))
  FROM public.novedades_establecimiento
UNION ALL SELECT 'Q9 huella de funciones previas (debe ser IGUAL al P17)', 'INFO',
       md5(string_agg(proname||md5(pg_get_functiondef(oid)), ';' ORDER BY proname, oid::text)) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname NOT LIKE 'bit19%' AND proname NOT IN ('crear_novedad_multi','actualizar_novedad_multi')
UNION ALL SELECT 'Q10 policies previas de novedades (debe ser IGUAL al P14)', 'INFO',
       md5(coalesce(string_agg(policyname||cmd||coalesce(qual,'')||coalesce(with_check,''), ';' ORDER BY policyname),'')) FROM pg_policies WHERE tablename='novedades_establecimiento'
UNION ALL SELECT 'Q11 ningun Robo ni Fallecimiento activo sin Paciente', CASE WHEN count(*)=0 THEN 'OK' ELSE 'STOP' END, count(*)::text
  FROM public.novedades_establecimiento n WHERE n.tipo IN ('robo','fallecimiento') AND n.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM public.novedades_animales v WHERE v.novedad_id=n.id)
UNION ALL SELECT 'Q12 CHECK de tipo validado con ocho valores (incluye Robo y Fallecimiento)',
       CASE WHEN count(*)=1 AND min(regexp_replace(lower(pg_get_constraintdef(c.oid)), '::text|[[:space:]()]', '', 'g')) =
         'checktipoisnullortipo=anyarray[''clima'',''infraestructura'',''movimiento'',''productivo'',''trabajo'',''otro'',''robo'',''fallecimiento'']'
         THEN 'OK' ELSE 'STOP' END,
       coalesce(string_agg(pg_get_constraintdef(c.oid), ' | '),'-')
  FROM pg_constraint c WHERE c.conrelid='public.novedades_establecimiento'::regclass
    AND c.conname='novedades_establecimiento_tipo_check' AND c.contype='c' AND c.convalidated
ORDER BY 1;
-- La verificacion de la interfaz (crear un Robo con varios Pacientes) requiere una Novedad real o temporal y autorizacion propia;
-- NO forma parte de este postflight de solo lectura.
