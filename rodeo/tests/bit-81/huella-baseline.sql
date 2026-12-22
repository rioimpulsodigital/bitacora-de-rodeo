-- BIT-81 — 03: huella canónica del esquema 'public' (solo lectura). Se ejecuta ANTES de migrar y DESPUÉS del rollback:
-- los dos listados deben ser idénticos. Salida: una línea por elemento, ordenada. No incluye datos de aplicación.
SELECT linea FROM (
  SELECT 'col|' || c.table_name || '.' || c.column_name || '|' || c.data_type || '|' || c.is_nullable || '|' || coalesce(c.column_default,'') AS linea
    FROM information_schema.columns c WHERE c.table_schema = 'public'
  UNION ALL
  SELECT 'pol|' || p.tablename || '|' || p.policyname || '|' || p.permissive || '|' || array_to_string(p.roles, ',') || '|' || p.cmd || '|' ||
         coalesce(p.qual,'') || '|' || coalesce(p.with_check,'')
    FROM pg_policies p WHERE p.schemaname = 'public'
  UNION ALL
  SELECT 'polstorage|' || p.policyname || '|' || p.permissive || '|' || array_to_string(p.roles, ',') || '|' || p.cmd || '|' ||
         coalesce(p.qual,'') || '|' || coalesce(p.with_check,'')
    FROM pg_policies p WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
  UNION ALL
  SELECT 'rls|' || c.relname || '|' || c.relrowsecurity || '|' || c.relforcerowsecurity
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
  UNION ALL
  SELECT 'grant|' || g.table_name || '|' || g.grantee || '|' || g.privilege_type || '|' || g.is_grantable
    FROM information_schema.role_table_grants g WHERE g.table_schema = 'public'
  UNION ALL
  SELECT 'cgrant|' || g.table_name || '.' || g.column_name || '|' || g.grantee || '|' || g.privilege_type
    FROM information_schema.column_privileges g WHERE g.table_schema = 'public' AND g.grantee IN ('anon','authenticated')
  UNION ALL
  SELECT 'fn|' || p.oid::regprocedure::text || '|' || md5(pg_get_functiondef(p.oid)) || '|' || p.prosecdef || '|' ||
         coalesce(p.proconfig::text,'') || '|' || coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a),'') || '|' || p.provolatile::text
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
  UNION ALL
  SELECT 'trg|' || c.relname || '|' || t.tgname || '|' || md5(pg_get_triggerdef(t.oid)) || '|' || t.tgenabled::text
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
   WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'idx|' || i.tablename || '|' || i.indexname || '|' || i.indexdef FROM pg_indexes i WHERE i.schemaname = 'public'
  UNION ALL
  SELECT 'con|' || c.conrelid::regclass::text || '|' || c.conname || '|' || pg_get_constraintdef(c.oid)
    FROM pg_constraint c WHERE c.connamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'tbl|' || t.tablename FROM pg_tables t WHERE t.schemaname = 'public'
) x ORDER BY linea;
