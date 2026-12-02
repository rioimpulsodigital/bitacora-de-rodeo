-- BIT-72 — PREFLIGHT (SOLO LECTURA). Un unico SELECT. Cualquier fila con estado STOP impide aplicar.
SELECT c, CASE WHEN ok THEN 'OK' ELSE 'STOP' END AS estado FROM (VALUES
 ('P1 postgres sin JWT', current_user = 'postgres' AND auth.uid() IS NULL),
 ('P2 BIT-19 aplicada (tabla puente)', to_regclass('public.novedades_animales') IS NOT NULL),
 ('P3 tabla emisiones_informe libre', to_regclass('public.emisiones_informe') IS NULL),
 ('P4 funciones bit72 libres', NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'bit72%')),
 ('P5 funciones de acceso presentes', to_regprocedure('public.get_mi_rol()') IS NOT NULL AND to_regprocedure('public.tiene_acceso_establecimiento(uuid)') IS NOT NULL),
 ('P6 columnas requeridas (16)', (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND (table_name, column_name) IN (
    ('perfiles','id'),('perfiles','nombre'),('perfiles','rol'),('perfiles','activo'),
    ('establecimientos_usuarios','perfil_id'),('establecimientos_usuarios','establecimiento_id'),
    ('animales','id'),('animales','especie'),('animales','establecimiento_actual_id'),
    ('novedades_establecimiento','id'),('novedades_establecimiento','establecimiento_id'),('novedades_establecimiento','tipo'),
    ('novedades_establecimiento','updated_at'),('novedades_establecimiento','deleted_at'),
    ('novedades_animales','novedad_id'),('novedades_animales','animal_id'))) = 16),
 ('P7 columnas que lee el informe', (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND (table_name, column_name) IN (
    ('establecimientos','nombre'),('animales','nombre'),('animales','numero_identificacion'),('animales','sexo'),('animales','pelaje'),
    ('animales','edad_aproximada_anios'),('animales','foto_path'),('novedades_establecimiento','fecha'),('novedades_establecimiento','hora'),
    ('novedades_establecimiento','descripcion'),('novedades_animales','orden'))) = 11),
 ('P8 bucket paciente-fotos privado', EXISTS (SELECT 1 FROM storage.buckets WHERE id='paciente-fotos' AND NOT public)),
 ('P9 tipos: ids uuid y activo boolean', (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND (
    (table_name='perfiles' AND column_name='id' AND data_type='uuid') OR (table_name='perfiles' AND column_name='activo' AND data_type='boolean')
    OR (table_name='animales' AND column_name='id' AND data_type='uuid') OR (table_name='novedades_establecimiento' AND column_name='updated_at' AND data_type='timestamp with time zone'))) = 4)
) t(c, ok) ORDER BY c;
