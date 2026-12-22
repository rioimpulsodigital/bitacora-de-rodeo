-- BIT-81 — 05: EXTRACCIÓN ÍNTEGRA DE CATÁLOGO (SOLO LECTURA, SIN DATOS DE APLICACIÓN) para la validación independiente y como
-- resguardo privado de esquema. Reemplaza la revisión 03 (H2 del informe 04: el editor SQL de Supabase corta el resultado a 100 filas
-- y la consulta única devolvía solo las primeras columnas).
--
-- QUÉ LEE: únicamente el catálogo del sistema (estructura, constraints, índices, RLS, policies, privilegios, triggers, código de
-- funciones, versión). NO lee ninguna fila de las tablas de la aplicación. No crea, modifica ni elimina nada.
--
-- CÓMO SE EJECUTA (una sección por vez, para no depender del límite de 100 filas):
--   1. Seleccionar el texto de UNA sección (desde su línea "-- >>> SECCIÓN" hasta su punto y coma final) y ejecutar solo esa selección.
--   2. Cada sección devuelve MENOS de 100 filas (una fila por tabla, policy, trigger o función) con estas columnas:
--        seccion | objeto | largo | md5_8 | definicion
--      La PRIMERA fila es el control: objeto = '#CONTROL' y definicion = 'elementos=N'. Verificación de completitud:
--        (a) la sección trae exactamente N filas además del control;  (b) para cada fila, length(definicion) pegado = columna "largo"
--        (si una celda se truncó en pantalla, "largo" no coincide: copiar la celda desde el panel de detalle o usar la exportación);
--        (c) md5_8 = primeros 8 caracteres de md5(definicion) permite comparar el contenido contra el Laboratorio sin enviar el texto.
--   3. Guardar el resultado de cada sección en la carpeta PRIVADA de resguardo (no en el repositorio) con su SHA-256.
--
-- RECUPERACIÓN: las filas de policies y privilegios son SENTENCIAS EJECUTABLES (CREATE POLICY / GRANT) y las de funciones traen su
-- CREATE OR REPLACE FUNCTION completo, de modo que pueden reproducirse tal cual. Los triggers traen su CREATE TRIGGER. La definición de
-- columnas, constraints e índices es textual. Segunda vía independiente (más completa): supabase db dump --schema public,storage
-- --schema-only desde la CLI (requiere credenciales de Dirección; no se ejecuta sin autorización).
-- NOTA DE ALCANCE: este script y bit81_baseline (dentro de la migración) recuperan ESQUEMA, no datos ni archivos de Storage.
--
-- Tablas objetivo: animales, lotes, visitas, observaciones_campo, novedades_establecimiento, lotes_animales, jornadas, atenciones_clinicas,
-- animales_tutores_historial, animales_ubicaciones_historial, paciente_estado, paciente_estado_historial, novedades_animales,
-- novedades_adjuntos, personas, establecimientos, establecimientos_usuarios.

-- >>> SECCIÓN S01 — columnas (una fila por tabla)
WITH objetivo(t) AS (SELECT unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento','lotes_animales','jornadas','atenciones_clinicas','animales_tutores_historial','animales_ubicaciones_historial','paciente_estado','paciente_estado_historial','novedades_animales','novedades_adjuntos','personas','establecimientos','establecimientos_usuarios'])),
filas AS (
  SELECT 'S01'::text AS seccion, c.relname::text AS objeto,
         string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
                    || coalesce(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), ''), E'\n' ORDER BY a.attnum) AS definicion
    FROM pg_class c JOIN objetivo o ON o.t = c.relname
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
   GROUP BY c.relname)
SELECT seccion, objeto, length(definicion) AS largo, left(md5(definicion), 8) AS md5_8, definicion FROM (
  SELECT 'S01'::text AS seccion, '#CONTROL'::text AS objeto, 'elementos=' || count(*) AS definicion, 0 AS ord FROM filas
  UNION ALL SELECT seccion, objeto, definicion, 1 FROM filas) z ORDER BY ord, objeto;

-- >>> SECCIÓN S02 — constraints y claves foráneas, salientes y ENTRANTES (una fila por tabla que las declara)
WITH objetivo(t) AS (SELECT unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento','lotes_animales','jornadas','atenciones_clinicas','animales_tutores_historial','animales_ubicaciones_historial','paciente_estado','paciente_estado_historial','novedades_animales','novedades_adjuntos','personas','establecimientos','establecimientos_usuarios'])),
filas AS (
  SELECT 'S02'::text AS seccion, c.conrelid::regclass::text AS objeto,
         string_agg('ALTER TABLE ' || c.conrelid::regclass || ' ADD CONSTRAINT ' || quote_ident(c.conname) || ' ' || pg_get_constraintdef(c.oid) || ';', E'\n' ORDER BY c.conname) AS definicion
    FROM pg_constraint c
   WHERE c.connamespace = 'public'::regnamespace
     AND (c.conrelid::regclass::text IN (SELECT t FROM objetivo) OR c.confrelid::regclass::text IN (SELECT t FROM objetivo))
   GROUP BY c.conrelid)
SELECT seccion, objeto, length(definicion) AS largo, left(md5(definicion), 8) AS md5_8, definicion FROM (
  SELECT 'S02'::text AS seccion, '#CONTROL'::text AS objeto, 'elementos=' || count(*) AS definicion, 0 AS ord FROM filas
  UNION ALL SELECT seccion, objeto, definicion, 1 FROM filas) z ORDER BY ord, objeto;

-- >>> SECCIÓN S03 — RLS e índices (una fila por tabla)
WITH objetivo(t) AS (SELECT unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento','lotes_animales','jornadas','atenciones_clinicas','animales_tutores_historial','animales_ubicaciones_historial','paciente_estado','paciente_estado_historial','novedades_animales','novedades_adjuntos','personas','establecimientos','establecimientos_usuarios'])),
filas AS (
  SELECT 'S03'::text AS seccion, c.relname::text AS objeto,
         'rowsecurity=' || c.relrowsecurity || ' force=' || c.relforcerowsecurity || E'\n' ||
         coalesce((SELECT string_agg(i.indexdef || ';', E'\n' ORDER BY i.indexname) FROM pg_indexes i WHERE i.schemaname = 'public' AND i.tablename = c.relname), '(sin índices)') AS definicion
    FROM pg_class c JOIN objetivo o ON o.t = c.relname
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r')
SELECT seccion, objeto, length(definicion) AS largo, left(md5(definicion), 8) AS md5_8, definicion FROM (
  SELECT 'S03'::text AS seccion, '#CONTROL'::text AS objeto, 'elementos=' || count(*) AS definicion, 0 AS ord FROM filas
  UNION ALL SELECT seccion, objeto, definicion, 1 FROM filas) z ORDER BY ord, objeto;

-- >>> SECCIÓN S04 — policies del esquema public como sentencias CREATE POLICY (una fila por tabla)
WITH objetivo(t) AS (SELECT unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento','lotes_animales','jornadas','atenciones_clinicas','animales_tutores_historial','animales_ubicaciones_historial','paciente_estado','paciente_estado_historial','novedades_animales','novedades_adjuntos','personas','establecimientos','establecimientos_usuarios'])),
filas AS (
  SELECT 'S04'::text AS seccion, p.tablename::text AS objeto,
         string_agg('CREATE POLICY ' || quote_ident(p.policyname) || ' ON public.' || quote_ident(p.tablename) || ' AS ' || p.permissive || ' FOR ' || p.cmd
                    || ' TO ' || array_to_string(p.roles, ', ')
                    || coalesce(' USING (' || p.qual || ')', '') || coalesce(' WITH CHECK (' || p.with_check || ')', '') || ';', E'\n' ORDER BY p.policyname) AS definicion
    FROM pg_policies p JOIN objetivo o ON o.t = p.tablename
   WHERE p.schemaname = 'public' GROUP BY p.tablename)
SELECT seccion, objeto, length(definicion) AS largo, left(md5(definicion), 8) AS md5_8, definicion FROM (
  SELECT 'S04'::text AS seccion, '#CONTROL'::text AS objeto, 'elementos=' || count(*) AS definicion, 0 AS ord FROM filas
  UNION ALL SELECT seccion, objeto, definicion, 1 FROM filas) z ORDER BY ord, objeto;

-- >>> SECCIÓN S05 — policies de storage.objects como sentencias CREATE POLICY (una fila por policy)
WITH filas AS (
  SELECT 'S05'::text AS seccion, p.policyname::text AS objeto,
         'CREATE POLICY ' || quote_ident(p.policyname) || ' ON storage.objects AS ' || p.permissive || ' FOR ' || p.cmd || ' TO ' || array_to_string(p.roles, ', ')
         || coalesce(' USING (' || p.qual || ')', '') || coalesce(' WITH CHECK (' || p.with_check || ')', '') || ';' AS definicion
    FROM pg_policies p WHERE p.schemaname = 'storage' AND p.tablename = 'objects')
SELECT seccion, objeto, length(definicion) AS largo, left(md5(definicion), 8) AS md5_8, definicion FROM (
  SELECT 'S05'::text AS seccion, '#CONTROL'::text AS objeto, 'elementos=' || count(*) AS definicion, 0 AS ord FROM filas
  UNION ALL SELECT seccion, objeto, definicion, 1 FROM filas) z ORDER BY ord, objeto;

-- >>> SECCIÓN S06 — privilegios de tabla y de columna como sentencias GRANT (una fila por tabla)
WITH objetivo(t) AS (SELECT unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento','lotes_animales','jornadas','atenciones_clinicas','animales_tutores_historial','animales_ubicaciones_historial','paciente_estado','paciente_estado_historial','novedades_animales','novedades_adjuntos','personas','establecimientos','establecimientos_usuarios'])),
tabla AS (
  SELECT c.relname::text AS t, a.grantee, a.privilege_type
    FROM pg_class c JOIN objetivo o ON o.t = c.relname,
         LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'),
columna AS (
  SELECT c.relname::text AS t, at.attname::text AS col, a.grantee, a.privilege_type
    FROM pg_class c JOIN objetivo o ON o.t = c.relname
    JOIN pg_attribute at ON at.attrelid = c.oid AND at.attnum > 0 AND NOT at.attisdropped AND at.attacl IS NOT NULL,
         LATERAL aclexplode(at.attacl) a
   WHERE c.relnamespace = 'public'::regnamespace),
filas AS (
  SELECT 'S06'::text AS seccion, x.t AS objeto,
         string_agg(x.linea, E'\n' ORDER BY x.orden, x.linea) AS definicion
    FROM (
      SELECT t, 1 AS orden, 'GRANT ' || string_agg(privilege_type, ', ' ORDER BY privilege_type) || ' ON TABLE public.' || quote_ident(t) || ' TO '
             || CASE WHEN grantee = 0 THEN 'PUBLIC' ELSE (SELECT rolname FROM pg_roles WHERE oid = grantee) END || ';' AS linea
        FROM tabla GROUP BY t, grantee
      UNION ALL
      SELECT t, 2, 'GRANT ' || string_agg(privilege_type || ' (' || col || ')', ', ' ORDER BY privilege_type, col) || ' ON TABLE public.' || quote_ident(t) || ' TO '
             || CASE WHEN grantee = 0 THEN 'PUBLIC' ELSE (SELECT rolname FROM pg_roles WHERE oid = grantee) END || ';'
        FROM columna GROUP BY t, grantee
    ) x GROUP BY x.t)
SELECT seccion, objeto, length(definicion) AS largo, left(md5(definicion), 8) AS md5_8, definicion FROM (
  SELECT 'S06'::text AS seccion, '#CONTROL'::text AS objeto, 'elementos=' || count(*) AS definicion, 0 AS ord FROM filas
  UNION ALL SELECT seccion, objeto, definicion, 1 FROM filas) z ORDER BY ord, objeto;

-- >>> SECCIÓN S07 — triggers como sentencias CREATE TRIGGER, con su estado de habilitación (una fila por tabla)
WITH objetivo(t) AS (SELECT unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento','lotes_animales','jornadas','atenciones_clinicas','animales_tutores_historial','animales_ubicaciones_historial','paciente_estado','paciente_estado_historial','novedades_animales','novedades_adjuntos','personas','establecimientos','establecimientos_usuarios'])),
filas AS (
  SELECT 'S07'::text AS seccion, c.relname::text AS objeto,
         string_agg('-- habilitado=' || t.tgenabled::text || E'\n' || pg_get_triggerdef(t.oid) || ';', E'\n' ORDER BY t.tgname) AS definicion
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN objetivo o ON o.t = c.relname
   WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
   GROUP BY c.relname)
SELECT seccion, objeto, length(definicion) AS largo, left(md5(definicion), 8) AS md5_8, definicion FROM (
  SELECT 'S07'::text AS seccion, '#CONTROL'::text AS objeto, 'elementos=' || count(*) AS definicion, 0 AS ord FROM filas
  UNION ALL SELECT seccion, objeto, definicion, 1 FROM filas) z ORDER BY ord, objeto;

-- >>> SECCIÓN S08 — código de las funciones de esos triggers (una fila por función; md5_8 = md5(pg_get_functiondef), el hash que usa la validación)
WITH objetivo(t) AS (SELECT unnest(ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento','lotes_animales','jornadas','atenciones_clinicas','animales_tutores_historial','animales_ubicaciones_historial','paciente_estado','paciente_estado_historial','novedades_animales','novedades_adjuntos','personas','establecimientos','establecimientos_usuarios'])),
filas AS (
  SELECT 'S08'::text AS seccion, p.oid::regprocedure::text AS objeto, pg_get_functiondef(p.oid) AS definicion
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.oid IN (SELECT t.tgfoid FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN objetivo o ON o.t = c.relname
                    WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace))
SELECT seccion, objeto, length(definicion) AS largo, left(md5(definicion), 8) AS md5_8, definicion FROM (
  SELECT 'S08'::text AS seccion, '#CONTROL'::text AS objeto, 'elementos=' || count(*) AS definicion, 0 AS ord FROM filas
  UNION ALL SELECT seccion, objeto, definicion, 1 FROM filas) z ORDER BY ord, objeto;

-- >>> SECCIÓN S09 — funciones de Papelera existentes y RPC que escriben en las tablas de la Papelera, con sus permisos (una fila por función)
WITH filas AS (
  SELECT 'S09'::text AS seccion, p.oid::regprocedure::text AS objeto,
         '-- secdef=' || p.prosecdef || ' acl=' || coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a), 'default') || E'\n' || pg_get_functiondef(p.oid) AS definicion
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND (p.proname IN ('restore_novedad', 'hard_delete_novedad', 'soft_delete_novedad', 'soft_delete_jornada', 'restore_jornada', 'hard_delete_jornada', 'bit70_trasladar_paciente', 'bit38_cambiar_estado', 'crear_novedad_multi', 'actualizar_novedad_multi')
          OR p.proname ~ '_papelera$'))
SELECT seccion, objeto, length(definicion) AS largo, left(md5(definicion), 8) AS md5_8, definicion FROM (
  SELECT 'S09'::text AS seccion, '#CONTROL'::text AS objeto, 'elementos=' || count(*) AS definicion, 0 AS ord FROM filas
  UNION ALL SELECT seccion, objeto, definicion, 1 FROM filas) z ORDER BY ord, objeto;

-- >>> SECCIÓN S10 — servidor (una fila)
WITH filas AS (SELECT 'S10'::text AS seccion, 'version'::text AS objeto, version() AS definicion)
SELECT seccion, objeto, length(definicion) AS largo, left(md5(definicion), 8) AS md5_8, definicion FROM (
  SELECT 'S10'::text AS seccion, '#CONTROL'::text AS objeto, 'elementos=' || count(*) AS definicion, 0 AS ord FROM filas
  UNION ALL SELECT seccion, objeto, definicion, 1 FROM filas) z ORDER BY ord, objeto;
