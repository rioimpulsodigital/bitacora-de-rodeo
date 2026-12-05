-- BIT-38 — Compuerta de paridad. SOLO LECTURA. No devuelve datos personales.
-- Ejecutar en Producción únicamente con la liberación autorizada, ANTES del preflight.
-- El Laboratorio tiene un esquema reducido: esta compuerta contrasta lo que allí no se acredita.
-- Todas las filas deben devolver ok = true; ante cualquier false, DETENERSE y reportar.
WITH esperadas(tabla, columna, tipo) AS (VALUES
  ('animales','id','uuid'), ('animales','establecimiento_actual_id','uuid'),
  ('establecimientos','id','uuid'),
  ('perfiles','id','uuid'), ('perfiles','nombre','text'), ('perfiles','rol','text'), ('perfiles','activo','boolean'),
  ('novedades_establecimiento','id','uuid'), ('novedades_establecimiento','establecimiento_id','uuid'),
  ('novedades_establecimiento','tipo','text'), ('novedades_establecimiento','fecha','date'),
  ('novedades_establecimiento','descripcion','text'), ('novedades_establecimiento','deleted_at','timestamp with time zone'),
  ('novedades_animales','novedad_id','uuid'), ('novedades_animales','animal_id','uuid'),
  ('atenciones_clinicas','id',NULL), ('atenciones_clinicas','animal_id','uuid'), ('atenciones_clinicas','fecha',NULL),
  ('atenciones_clinicas','motivo',NULL), ('atenciones_clinicas','diagnostico',NULL), ('atenciones_clinicas','estado_validacion',NULL),
  ('observaciones_campo','id',NULL), ('observaciones_campo','animal_id','uuid'),
  ('observaciones_campo','descripcion',NULL), ('observaciones_campo','created_at',NULL)
), reales AS (
  SELECT e.tabla, e.columna, e.tipo, c.data_type
    FROM esperadas e LEFT JOIN information_schema.columns c
      ON c.table_schema='public' AND c.table_name=e.tabla AND c.column_name=e.columna
)
SELECT 'columnas y tipos' AS control,
       bool_and(data_type IS NOT NULL AND (tipo IS NULL OR data_type=tipo)) AS ok,
       coalesce(string_agg(tabla||'.'||columna||'='||coalesce(data_type,'falta'), ', ')
         FILTER (WHERE data_type IS NULL OR (tipo IS NOT NULL AND data_type<>tipo)), 'sin diferencias') AS detalle
  FROM reales
UNION ALL
SELECT 'authenticated puede leer las columnas de la ficha',
       bool_and(has_column_privilege('authenticated', format('public.%I', tabla)::regclass, columna, 'SELECT')),
       coalesce(string_agg(tabla||'.'||columna, ', ')
         FILTER (WHERE NOT has_column_privilege('authenticated', format('public.%I', tabla)::regclass, columna, 'SELECT')), 'completo')
  FROM reales WHERE data_type IS NOT NULL
UNION ALL
SELECT 'claves primarias referenciadas', count(*)=4, string_agg(conrelid::regclass::text, ', ')
  FROM pg_constraint WHERE contype='p' AND conrelid IN
   (to_regclass('public.animales'), to_regclass('public.establecimientos'),
    to_regclass('public.perfiles'), to_regclass('public.novedades_establecimiento'))
   AND array_length(conkey,1)=1
UNION ALL
SELECT 'tipos robo y fallecimiento admitidos',
       coalesce(bool_or(pg_get_constraintdef(oid) LIKE '%robo%' AND pg_get_constraintdef(oid) LIKE '%fallecimiento%'), false),
       coalesce(string_agg(conname, ', '), 'sin CHECK de tipo')
  FROM pg_constraint WHERE conrelid=to_regclass('public.novedades_establecimiento') AND contype='c'
   AND pg_get_constraintdef(oid) LIKE '%tipo%'
UNION ALL
SELECT 'roles ADMINISTRADOR y PROFESIONAL definidos',
       coalesce(bool_or(pg_get_constraintdef(oid) LIKE '%ADMINISTRADOR%' AND pg_get_constraintdef(oid) LIKE '%PROFESIONAL%'), false),
       coalesce(string_agg(conname, ', '), 'sin CHECK de rol')
  FROM pg_constraint WHERE conrelid=to_regclass('public.perfiles') AND contype='c'
   AND pg_get_constraintdef(oid) LIKE '%rol%'
UNION ALL
SELECT 'tiene_acceso_establecimiento es SECURITY DEFINER',
       coalesce(bool_and(prosecdef), false), 'md5 definicion: '||coalesce(string_agg(md5(pg_get_functiondef(oid)), ', '), 'falta')
  FROM pg_proc WHERE oid=to_regprocedure('public.tiene_acceso_establecimiento(uuid)')
UNION ALL
SELECT 'RLS activa en tablas que lee la ficha', bool_and(coalesce(c.relrowsecurity, false)),
       coalesce(string_agg(t.nombre, ', ') FILTER (WHERE NOT coalesce(c.relrowsecurity, false)), 'completa')
  FROM (VALUES ('animales'), ('novedades_establecimiento'), ('novedades_animales'),
               ('atenciones_clinicas'), ('observaciones_campo')) t(nombre)
  LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||t.nombre);
