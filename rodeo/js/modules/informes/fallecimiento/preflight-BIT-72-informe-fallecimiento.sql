-- BIT-72 Fallecimiento — PREFLIGHT (SOLO LECTURA). Un unico SELECT. Cualquier fila con estado STOP impide aplicar.
SELECT c, CASE WHEN ok THEN 'OK' ELSE 'STOP' END AS estado FROM (VALUES
 ('P1 postgres sin JWT', current_user = 'postgres' AND auth.uid() IS NULL),
 ('P2 base del Informe de Robo presente', to_regclass('public.emisiones_informe') IS NOT NULL
    AND to_regprocedure('public.bit72_registrar_emision_robo(uuid,uuid,uuid,text,uuid[],timestamptz)') IS NOT NULL),
 ('P3 funcion de Fallecimiento libre', to_regprocedure('public.bit72_registrar_emision_fallecimiento(uuid,uuid,uuid,text,uuid[],timestamptz)') IS NULL),
 ('P4 columnas de causa (BIT-19)', (SELECT count(*) FROM information_schema.columns WHERE table_schema='public'
    AND (table_name, column_name) IN (('novedades_establecimiento','causa'),('novedades_animales','causa'))) = 2),
 ('P5 restricciones de la traza esperadas', (SELECT string_agg(conname, ',' ORDER BY conname) FROM pg_constraint
    WHERE conrelid = to_regclass('public.emisiones_informe') AND contype = 'c') = 'emisiones_informe_tipo_informe_check,emisiones_informe_version_formato_check'),
 ('P6 firmantes_elegibles identica a la publicada', (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
    WHERE oid = to_regprocedure('public.bit72_firmantes_elegibles(uuid)')) = 'c38eb1d43c3ac4ea45dafb9354f84527'),
 ('P7 el CHECK de tipos admite fallecimiento', EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.novedades_establecimiento'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%fallecimiento%'))
) t(c, ok) ORDER BY c;
