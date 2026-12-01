-- BIT-19 — Linea base previa a la migracion: huellas para comparar despues.
\set ON_ERROR_STOP on
CREATE TABLE t19.pre(clave text PRIMARY KEY, valor text);
INSERT INTO t19.pre SELECT 'huella_novedades', md5(coalesce(string_agg(concat_ws('|', id, establecimiento_id, fecha, hora, tipo, descripcion, precipitacion_mm, visita_id, animal_id, lote_id, created_by, created_at, updated_at, updated_by, deleted_at, deleted_by), ';' ORDER BY id),''))
  FROM public.novedades_establecimiento;
INSERT INTO t19.pre SELECT 'n_novedades', count(*)::text FROM public.novedades_establecimiento;
INSERT INTO t19.pre SELECT 'n_con_animal', count(*)::text FROM public.novedades_establecimiento WHERE animal_id IS NOT NULL;
INSERT INTO t19.pre SELECT 'policies_novedades', md5(coalesce(string_agg(policyname||cmd||coalesce(qual,'')||coalesce(with_check,''), ';' ORDER BY policyname),'')) FROM pg_policies WHERE tablename='novedades_establecimiento';
INSERT INTO t19.pre SELECT 'triggers_novedades', md5(coalesce(string_agg(tgname, ';' ORDER BY tgname),'')) FROM pg_trigger WHERE tgrelid='public.novedades_establecimiento'::regclass AND NOT tgisinternal;
INSERT INTO t19.pre SELECT 'funciones_publicas', md5(string_agg(proname||md5(pg_get_functiondef(oid)), ';' ORDER BY proname, oid::text)) FROM pg_proc WHERE pronamespace='public'::regnamespace;
INSERT INTO t19.pre SELECT 'grants_novedades', md5(string_agg(grantee||privilege_type, ';' ORDER BY grantee, privilege_type)) FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name='novedades_establecimiento';
SELECT clave, valor FROM t19.pre ORDER BY clave;
