-- BIT-81 — 03: EXTRACCIÓN DE DEFINICIONES PRODUCTIVAS (SOLO LECTURA) para Lucio | HAMILTON.
-- Objetivo: contrastar contra Producción las definiciones que el Laboratorio sintético solo pudo aproximar, para que la paridad
-- del Lab y la migración se corrijan con el texto real. NO lee datos de aplicación: solo catálogo del sistema (estructura, policies,
-- privilegios, triggers y código de funciones). No crea, modifica ni elimina nada. Ejecutar en el editor SQL de Producción.
-- Resultado: una fila por elemento (categoria, objeto, definicion). Exportar/pegar en la Nota de BIT-81 (sin datos).
--
-- Qué se necesita contrastar y por qué:
--  * historiales: animales_tutores_historial / animales_ubicaciones_historial no están definidas en ningún archivo del repositorio;
--    el Lab usa una estructura mínima (animal_id → animales NO ACTION). Se necesitan columnas, FKs, policies, triggers y grants reales.
--  * triggers bit56 / bit70 sobre las tablas de la Papelera y el código de sus funciones (¿bloquean soft-delete/restore?).
--  * policies y privilegios DELETE efectivos (la migración los cierra y los guarda en bit81_baseline).
--  * policies de storage.objects del bucket paciente-fotos (la migración agrega una RESTRICTIVE aditiva).

WITH objetivo AS (
  SELECT unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento','lotes_animales','jornadas',
                      'atenciones_clinicas','animales_tutores_historial','animales_ubicaciones_historial','paciente_estado',
                      'paciente_estado_historial','novedades_animales','novedades_adjuntos']) AS t
)
SELECT categoria, objeto, definicion FROM (
  -- 1. Columnas
  SELECT '1-columna' AS categoria, c.table_name || '.' || c.column_name AS objeto,
         c.data_type || CASE WHEN c.is_nullable = 'NO' THEN ' NOT NULL' ELSE '' END || coalesce(' DEFAULT ' || c.column_default, '') AS definicion
    FROM information_schema.columns c JOIN objetivo o ON o.t = c.table_name WHERE c.table_schema = 'public'
  UNION ALL
  -- 2. Restricciones y FKs (entrantes y salientes de las tablas objetivo)
  SELECT '2-restriccion', c.conrelid::regclass::text || '.' || c.conname, pg_get_constraintdef(c.oid)
    FROM pg_constraint c
   WHERE c.connamespace = 'public'::regnamespace
     AND (c.conrelid::regclass::text IN (SELECT t FROM objetivo) OR c.confrelid::regclass::text IN (SELECT t FROM objetivo))
  UNION ALL
  -- 3. Índices
  SELECT '3-indice', i.tablename || '.' || i.indexname, i.indexdef FROM pg_indexes i JOIN objetivo o ON o.t = i.tablename WHERE i.schemaname = 'public'
  UNION ALL
  -- 4. RLS
  SELECT '4-rls', c.relname, 'rowsecurity=' || c.relrowsecurity || ' force=' || c.relforcerowsecurity
    FROM pg_class c JOIN objetivo o ON o.t = c.relname WHERE c.relnamespace = 'public'::regnamespace
  UNION ALL
  -- 5. Policies (texto completo)
  SELECT '5-policy', p.tablename || '.' || p.policyname,
         p.permissive || ' ' || p.cmd || ' TO ' || array_to_string(p.roles, ',') || ' USING (' || coalesce(p.qual, '-') || ') WITH CHECK (' || coalesce(p.with_check, '-') || ')'
    FROM pg_policies p JOIN objetivo o ON o.t = p.tablename WHERE p.schemaname = 'public'
  UNION ALL
  SELECT '5-policy-storage', p.policyname,
         p.permissive || ' ' || p.cmd || ' TO ' || array_to_string(p.roles, ',') || ' USING (' || coalesce(p.qual, '-') || ') WITH CHECK (' || coalesce(p.with_check, '-') || ')'
    FROM pg_policies p WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
  UNION ALL
  -- 6. Privilegios de tabla (ACL real) para los roles de aplicación
  SELECT '6-privilegio', g.table_name || ' → ' || g.grantee, string_agg(g.privilege_type, ', ' ORDER BY g.privilege_type)
    FROM information_schema.role_table_grants g JOIN objetivo o ON o.t = g.table_name
   WHERE g.table_schema = 'public' AND g.grantee IN ('anon', 'authenticated', 'service_role', 'PUBLIC') GROUP BY g.table_name, g.grantee
  UNION ALL
  SELECT '6-privilegio-columna', g.table_name || '.' || g.column_name || ' → ' || g.grantee, string_agg(g.privilege_type, ', ' ORDER BY g.privilege_type)
    FROM information_schema.column_privileges g JOIN objetivo o ON o.t = g.table_name
   WHERE g.table_schema = 'public' AND g.grantee IN ('anon', 'authenticated') AND g.table_name IN ('jornadas', 'animales_tutores_historial', 'animales_ubicaciones_historial')
   GROUP BY g.table_name, g.column_name, g.grantee
  UNION ALL
  -- 7. Triggers de las tablas objetivo (definición completa)
  SELECT '7-trigger', c.relname || '.' || t.tgname || CASE WHEN t.tgenabled <> 'O' THEN ' [habilitado=' || t.tgenabled::text || ']' ELSE '' END, pg_get_triggerdef(t.oid)
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN objetivo o ON o.t = c.relname
   WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
  UNION ALL
  -- 8. Código de las funciones de esos triggers (bit56 / bit70 / BIT-63 / BIT-19 / BIT-38 / BIT-48 / BIT-61)
  SELECT '8-funcion-trigger', p.oid::regprocedure::text, pg_get_functiondef(p.oid)
    FROM pg_proc p
   WHERE p.oid IN (SELECT t.tgfoid FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN objetivo o ON o.t = c.relname
                    WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace)
     AND p.pronamespace = 'public'::regnamespace
  UNION ALL
  -- 9. Funciones de Papelera existentes y sus permisos (BIT-48 / BIT-49)
  SELECT '9-funcion-papelera', p.oid::regprocedure::text || ' [secdef=' || p.prosecdef || ' acl=' ||
         coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a), 'default') || ']', pg_get_functiondef(p.oid)
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
     AND (p.proname IN ('restore_novedad', 'hard_delete_novedad', 'soft_delete_novedad', 'soft_delete_jornada', 'restore_jornada', 'hard_delete_jornada')
          OR p.proname ~ '_papelera$')
  UNION ALL
  -- 10. Versión y extensiones relevantes (para reproducir el comportamiento del servidor)
  SELECT '10-servidor', 'version', version()
) x
ORDER BY categoria, objeto;
