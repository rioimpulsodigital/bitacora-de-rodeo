-- BIT-19 — PREFLIGHT (SOLO LECTURA). Ejecutar antes de la migracion, como postgres sin JWT. Una fila por control: OK / STOP / INFO.
-- STOP = no aplicar. INFO = guardar el dato para compararlo con el postflight.
SELECT 'P1 rol postgres sin JWT' AS control,
       CASE WHEN current_user='postgres' AND auth.uid() IS NULL THEN 'OK' ELSE 'STOP' END AS resultado,
       current_user::text AS dato
UNION ALL SELECT 'P2 novedades_establecimiento con las 16 columnas esperadas',
       CASE WHEN count(*)=16 THEN 'OK' ELSE 'STOP' END, count(*)::text
  FROM information_schema.columns WHERE table_schema='public' AND table_name='novedades_establecimiento'
   AND column_name IN ('id','establecimiento_id','fecha','hora','tipo','descripcion','precipitacion_mm','visita_id','animal_id','lote_id','created_by','created_at','updated_at','updated_by','deleted_at','deleted_by')
UNION ALL SELECT 'P3 tabla puente NO existe', CASE WHEN to_regclass('public.novedades_animales') IS NULL THEN 'OK' ELSE 'STOP' END, coalesce(to_regclass('public.novedades_animales')::text,'-')
UNION ALL SELECT 'P4 columnas client_request_id y causa NO existen', CASE WHEN count(*)=0 THEN 'OK' ELSE 'STOP' END, count(*)::text
  FROM information_schema.columns WHERE table_schema='public' AND table_name='novedades_establecimiento' AND column_name IN ('client_request_id','causa')
UNION ALL SELECT 'P5 funciones nuevas NO existen', CASE WHEN count(*)=0 THEN 'OK' ELSE 'STOP' END, count(*)::text
  FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('crear_novedad_multi','actualizar_novedad_multi','bit19_vinculo_validar','bit19_vinculo_sincronizar','bit19_novedad_legacy_sync','bit19_exigir_pacientes_evento','bit19_validar_causas')
UNION ALL SELECT 'P6 funciones requeridas existen (get_mi_rol, tiene_acceso_establecimiento)',
       CASE WHEN to_regprocedure('public.get_mi_rol()') IS NOT NULL AND to_regprocedure('public.tiene_acceso_establecimiento(uuid)') IS NOT NULL THEN 'OK' ELSE 'STOP' END, '-'
UNION ALL SELECT 'P7 tablas animales y establecimientos', CASE WHEN to_regclass('public.animales') IS NOT NULL AND to_regclass('public.establecimientos') IS NOT NULL THEN 'OK' ELSE 'STOP' END, '-'
UNION ALL SELECT 'P8 Novedades: total / con animal_id / en Papelera', 'INFO',
       count(*)::text||' / '||count(animal_id)::text||' / '||count(*) FILTER (WHERE deleted_at IS NOT NULL)::text FROM public.novedades_establecimiento
UNION ALL SELECT 'P9 animal_id sin Paciente existente (debe ser 0)', CASE WHEN count(*)=0 THEN 'OK' ELSE 'STOP' END, count(*)::text
  FROM public.novedades_establecimiento n WHERE n.animal_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.animales a WHERE a.id=n.animal_id)
UNION ALL SELECT 'P10 vinculos historicos cuyo Paciente esta HOY en otro establecimiento (se preservan; informativo)', 'INFO', count(*)::text
  FROM public.novedades_establecimiento n JOIN public.animales a ON a.id=n.animal_id WHERE a.establecimiento_actual_id IS DISTINCT FROM n.establecimiento_id
UNION ALL SELECT 'P11 Novedades ya tipificadas robo o fallecimiento (esperado 0; si hay alguna sin Paciente la migracion aborta)', CASE WHEN count(*)=0 THEN 'OK' ELSE 'STOP' END, count(*)::text
  FROM public.novedades_establecimiento WHERE tipo IN ('robo','fallecimiento')
UNION ALL SELECT 'P12 distribucion de tipos (informativo)', 'INFO', coalesce(string_agg(coalesce(tipo,'(sin tipo)')||'='||c, ', ' ORDER BY tipo),'-')
  FROM (SELECT tipo, count(*) c FROM public.novedades_establecimiento GROUP BY tipo) t
UNION ALL SELECT 'P13 triggers sobre novedades_establecimiento (guardar; deben seguir tras la migracion)', 'INFO', coalesce(string_agg(tgname, ',' ORDER BY tgname),'-')
  FROM pg_trigger WHERE tgrelid='public.novedades_establecimiento'::regclass AND NOT tgisinternal
UNION ALL SELECT 'P14 policies sobre novedades_establecimiento (huella; no cambian)', 'INFO',
       md5(coalesce(string_agg(policyname||cmd||coalesce(qual,'')||coalesce(with_check,''), ';' ORDER BY policyname),'')) FROM pg_policies WHERE tablename='novedades_establecimiento'
UNION ALL SELECT 'P15 trigger de guardia del Asistente (bit56_guard_novedad) presente', CASE WHEN EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.novedades_establecimiento'::regclass AND tgname='bit56_guard_novedad') THEN 'OK' ELSE 'STOP' END, '-'
UNION ALL SELECT 'P16 huella de datos de Novedades (md5; debe ser igual en el postflight)', 'INFO',
       md5(coalesce(string_agg(concat_ws('|', id, establecimiento_id, fecha, hora, tipo, descripcion, precipitacion_mm, visita_id, animal_id, lote_id, created_by, created_at, updated_at, updated_by, deleted_at, deleted_by), ';' ORDER BY id),''))
  FROM public.novedades_establecimiento
UNION ALL SELECT 'P18 tipos de las columnas que usa la migracion (animal_id uuid, establecimiento_id uuid, tipo text, descripcion text, deleted_at timestamptz, created_by uuid)',
       CASE WHEN count(*)=6 THEN 'OK' ELSE 'STOP' END, count(*)::text||' de 6'
  FROM information_schema.columns WHERE table_schema='public' AND table_name='novedades_establecimiento'
   AND (column_name, data_type) IN (('animal_id','uuid'),('establecimiento_id','uuid'),('tipo','text'),('descripcion','text'),('deleted_at','timestamp with time zone'),('created_by','uuid'))
UNION ALL SELECT 'P19 authenticated con INSERT y UPDATE a nivel de TABLA en novedades_establecimiento (las columnas nuevas dependen de eso)',
       CASE WHEN has_table_privilege('authenticated','public.novedades_establecimiento','INSERT') AND has_table_privilege('authenticated','public.novedades_establecimiento','UPDATE') THEN 'OK' ELSE 'STOP' END, '-'
UNION ALL SELECT 'P20 funciones de Papelera/borrado existentes: nombre:SECURITY DEFINER:md5(definicion) (contrastar con lo asumido; no se presume equivalencia con el Laboratorio)', 'INFO',
       coalesce((SELECT string_agg(proname||':'||prosecdef||':'||md5(pg_get_functiondef(oid)), ' | ' ORDER BY proname) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('soft_delete_novedad','restore_novedad','hard_delete_novedad','listar_novedades_papelera')),'-')
UNION ALL SELECT 'P21 policies y grants de novedades_adjuntos (informativo: la evidencia fotografica de Fallecimiento no forma parte de este paquete)', 'INFO',
       coalesce((SELECT count(*)::text||' policies' FROM pg_policies WHERE tablename='novedades_adjuntos'),'-')
UNION ALL SELECT 'P22 CHECK de tipo: forma literal productiva de seis valores (sin IS NULL OR), validado, y definicion exacta normalizada',
       CASE WHEN count(*)=1 AND min(regexp_replace(lower(pg_get_constraintdef(c.oid)), '::text|[[:space:]()]', '', 'g')) =
         'checktipo=anyarray[''clima'',''infraestructura'',''movimiento'',''productivo'',''trabajo'',''otro'']'
         THEN 'OK' ELSE 'STOP' END,
       coalesce(string_agg(pg_get_constraintdef(c.oid), ' | '),'-')
  FROM pg_constraint c WHERE c.conrelid='public.novedades_establecimiento'::regclass
    AND c.conname='novedades_establecimiento_tipo_check' AND c.contype='c' AND c.convalidated
UNION ALL SELECT 'P17 huella de definiciones de funciones public (md5; debe ser igual salvo las nuevas)', 'INFO',
       md5(string_agg(proname||md5(pg_get_functiondef(oid)), ';' ORDER BY proname, oid::text)) FROM pg_proc WHERE pronamespace='public'::regnamespace
ORDER BY 1;
