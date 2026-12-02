-- BIT-72 — 03 | Relevamiento de CATALOGO (SOLO LECTURA). Un unico SELECT. No consulta filas de tablas de la aplicacion ni datos personales.
-- Ejecutar como postgres en el editor SQL (sin JWT). Entregar TODAS las filas (seccion, objeto, detalle) sin recortar.
WITH t(rel) AS (VALUES ('perfiles'),('establecimientos'),('establecimientos_usuarios'),('animales'),('novedades_establecimiento'),('novedades_animales')),
cols AS (
  SELECT '01_columna' AS seccion, c.relname||'.'||a.attname AS objeto,
         format_type(a.atttypid,a.atttypmod)||CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
         ||coalesce(' DEFAULT '||pg_get_expr(d.adbin,d.adrelid),'') AS detalle
    FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
   WHERE c.relnamespace='public'::regnamespace AND c.relname IN (SELECT rel FROM t)),
cons AS (
  SELECT '02_constraint', c.relname||'.'||k.conname, pg_get_constraintdef(k.oid)
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
   WHERE c.relnamespace='public'::regnamespace AND c.relname IN (SELECT rel FROM t)),
rls AS (
  SELECT '03_rls', c.relname, 'rls='||c.relrowsecurity||' force='||c.relforcerowsecurity||' owner='||pg_get_userbyid(c.relowner)
    FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN (SELECT rel FROM t)),
pol AS (
  SELECT '04_policy', schemaname||'.'||tablename||'.'||policyname,
         permissive||' '||cmd||' TO '||array_to_string(roles,',')||' USING '||coalesce(qual,'-')||' CHECK '||coalesce(with_check,'-')
    FROM pg_policies WHERE (schemaname='public' AND tablename IN (SELECT rel FROM t)) OR (schemaname='storage' AND tablename='objects' AND (coalesce(qual,'')||coalesce(with_check,'')) LIKE '%paciente-fotos%')),
acl AS (
  SELECT '05_acl_tabla', c.relname, coalesce(c.relacl::text,'(defecto)')
    FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN (SELECT rel FROM t)),
colacl AS (
  SELECT '06_acl_columna', c.relname||'.'||a.attname, a.attacl::text
    FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attacl IS NOT NULL
   WHERE c.relnamespace='public'::regnamespace AND c.relname IN (SELECT rel FROM t)),
fn AS (
  SELECT '07_funcion', p.oid::regprocedure::text,
         'owner='||pg_get_userbyid(p.proowner)||' acl='||coalesce(p.proacl::text,'(defecto)')||E'\n'||pg_get_functiondef(p.oid)
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('tiene_acceso_establecimiento','get_mi_rol','is_admin')),
libre AS (
  SELECT '08_nombres_libres', x.n, CASE WHEN x.existe THEN 'YA EXISTE' ELSE 'libre' END
    FROM (VALUES ('tabla public.emisiones_informe', to_regclass('public.emisiones_informe') IS NOT NULL),
                 ('funciones public.bit72*', EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'bit72%'))) x(n,existe)),
bucket AS (
  SELECT '09_bucket', id, 'public='||public||' limite='||coalesce(file_size_limit::text,'-')||' mime='||coalesce(array_to_string(allowed_mime_types,','),'-')
    FROM storage.buckets WHERE id='paciente-fotos'),
def AS (
  SELECT '10_default_privileges', pg_get_userbyid(defaclrole)||' objtype='||defaclobjtype::text, defaclacl::text
    FROM pg_default_acl WHERE defaclnamespace IN (0,'public'::regnamespace)),
ver AS (SELECT '11_servidor', 'server_version', current_setting('server_version'))
SELECT * FROM cols UNION ALL SELECT * FROM cons UNION ALL SELECT * FROM rls UNION ALL SELECT * FROM pol UNION ALL SELECT * FROM acl
UNION ALL SELECT * FROM colacl UNION ALL SELECT * FROM fn UNION ALL SELECT * FROM libre UNION ALL SELECT * FROM bucket UNION ALL SELECT * FROM def
UNION ALL SELECT * FROM ver ORDER BY 1,2;
