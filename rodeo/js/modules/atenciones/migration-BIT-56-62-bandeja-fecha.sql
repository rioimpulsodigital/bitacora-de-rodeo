-- BIT-56-62 — Correccion focalizada de bit56_list_pendientes (error 42804 en Produccion).
-- PROPUESTA: NO AUTORIZADA en Produccion. Probada solo en el Laboratorio con esquema representativo (fecha timestamptz).
-- Ejecutor de Produccion: editor SQL sin JWT (rol postgres), UNA transaccion, y SOLO con autorizacion expresa y separada.
--
-- Causa: atenciones_clinicas.fecha es timestamptz en Produccion; la funcion declara RETURNS TABLE(fecha date) y devuelve a.fecha
-- sin conversion => 42804 "Returned type timestamp with time zone does not match expected type date in column 2".
-- Cambio (unico): a.fecha  ->  (a.fecha AT TIME ZONE 'UTC')::date.
-- Criterio de zona: la app escribe 'YYYY-MM-DD' (form.js) que PostgREST guarda a medianoche UTC, y la UI lo lee con
-- String(valor).split('T')[0] (UTC). 'UTC' explicito reproduce el dia ingresado y NO depende de TimeZone de sesion.
-- (Convertir a America/Argentina/Buenos_Aires adelantaria el dia hacia atras: 00:00Z = 21:00 del dia anterior.)
-- La compuerta 3 exige que TODA fecha productiva sea medianoche UTC; si no, ABORTA sin cambios.
--
-- No cambia: firma, tipo de retorno (date), nombres de columnas de salida, orden (enviado_at,id), filtros, SECURITY DEFINER,
-- search_path, owner, ACL (CREATE OR REPLACE conserva owner y privilegios), tipos de columnas ni datos historicos.
-- Consumidor (rodeo/js/dashboard.js) usa id, animal_nombre, animal_identificacion, autor_nombre, created_by, enviado_at; NO usa fecha.
BEGIN;
DO $guardas$
DECLARE d text; n int;
BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'BIT-56-62: ejecutar como postgres sin JWT'; END IF;
  -- 1. La funcion existe una sola vez (sin sobrecargas) y es la definicion rota conocida (hash md5 de pg_get_functiondef).
  SELECT count(*) INTO n FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='bit56_list_pendientes';
  IF n <> 1 THEN RAISE EXCEPTION 'BIT-56-62: se esperaba 1 funcion bit56_list_pendientes, hay %', n; END IF;
  SELECT md5(pg_get_functiondef('public.bit56_list_pendientes(uuid)'::regprocedure)) INTO d;
  IF d <> '1422f9447a1cafe3aa7d66dfcb984689' THEN RAISE EXCEPTION 'BIT-56-62: definicion previa inesperada (md5 %)', d; END IF;
  -- 2. La columna es timestamptz (esquema representativo de Produccion).
  IF (SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='atenciones_clinicas' AND column_name='fecha') <> 'timestamp with time zone'
  THEN RAISE EXCEPTION 'BIT-56-62: atenciones_clinicas.fecha no es timestamptz; esta migracion no aplica'; END IF;
  -- 3. Toda fecha existente es medianoche UTC (valor "fecha pura": la conversion UTC reproduce el dia ingresado).
  SELECT count(*) INTO n FROM public.atenciones_clinicas WHERE fecha IS NOT NULL AND (fecha AT TIME ZONE 'UTC')::time <> time '00:00';
  IF n <> 0 THEN RAISE EXCEPTION 'BIT-56-62: % fecha(s) no son medianoche UTC; STOP y escalar (criterio de zona a revisar)', n; END IF;
  -- 3b. Los tipos de las demas columnas de origen coinciden EXACTAMENTE con el contrato (plpgsql compara tipos exactos y solo
  --     informa la primera columna con diferencia: no basta corregir la columna 2 si otra tambien difiere).
  SELECT count(*) INTO n FROM (VALUES ('atenciones_clinicas','id','uuid'),('atenciones_clinicas','enviado_at','timestamp with time zone'),
      ('atenciones_clinicas','created_by','uuid'),('perfiles','nombre','text'),('animales','nombre','text'),
      ('animales','numero_identificacion','text'),('animales','especie','text')) e(tbl,col,tipo)
    LEFT JOIN pg_attribute a ON a.attrelid = ('public.' || e.tbl)::regclass AND a.attname = e.col AND a.attnum > 0 AND NOT a.attisdropped
    WHERE a.attrelid IS NULL OR format_type(a.atttypid, a.atttypmod) <> e.tipo;
  IF n <> 0 THEN RAISE EXCEPTION 'BIT-56-62: % columna(s) de origen con tipo distinto al contrato; STOP y escalar (requiere conversion explicita adicional)', n; END IF;
  -- 4. Identidad/privilegios esperados antes del cambio.
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.bit56_list_pendientes(uuid)'::regprocedure AND prosecdef AND proconfig = ARRAY['search_path=pg_catalog, pg_temp'] AND proowner='postgres'::regrole)
  THEN RAISE EXCEPTION 'BIT-56-62: atributos previos inesperados (SECURITY DEFINER/search_path/owner)'; END IF;
  -- La ACL previa (cualquiera que sea en Produccion) se guarda en la transaccion y debe quedar IGUAL tras el cambio.
  PERFORM set_config('bit5662.acl', coalesce((SELECT proacl::text FROM pg_proc WHERE oid='public.bit56_list_pendientes(uuid)'::regprocedure),'-'), true);
END
$guardas$;

CREATE OR REPLACE FUNCTION public.bit56_list_pendientes(p_establecimiento uuid)
 RETURNS TABLE(id uuid, fecha date, enviado_at timestamp with time zone, created_by uuid, autor_nombre text, animal_nombre text, animal_identificacion text, animal_especie text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.get_mi_rol()<>'PROFESIONAL'
     OR public.bit56_validador(p_establecimiento) IS DISTINCT FROM auth.uid()
  THEN RAISE EXCEPTION 'Bandeja no autorizada' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT a.id,(a.fecha AT TIME ZONE 'UTC')::date,a.enviado_at,a.created_by,p.nombre,
    an.nombre,an.numero_identificacion,an.especie
    FROM public.atenciones_clinicas a JOIN public.perfiles p ON p.id=a.created_by
    LEFT JOIN public.animales an ON an.id=a.animal_id
    WHERE a.establecimiento_id=p_establecimiento
      AND a.estado_validacion='PENDIENTE_VALIDACION'
      AND a.profesional_responsable_id=auth.uid()
    ORDER BY a.enviado_at,a.id;
END $function$;

-- Verificacion dentro de la transaccion: identidad y privilegios intactos; si algo difiere, ABORTA (nada queda aplicado).
DO $verif$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.bit56_list_pendientes(uuid)'::regprocedure AND prosecdef AND provolatile='s' AND proconfig = ARRAY['search_path=pg_catalog, pg_temp'] AND proowner='postgres'::regrole)
  THEN RAISE EXCEPTION 'BIT-56-62: atributos posteriores inesperados'; END IF;
  IF coalesce((SELECT proacl::text FROM pg_proc WHERE oid='public.bit56_list_pendientes(uuid)'::regprocedure),'-') <> current_setting('bit5662.acl')
  THEN RAISE EXCEPTION 'BIT-56-62: ACL de la funcion cambio'; END IF;
  IF pg_get_function_result('public.bit56_list_pendientes(uuid)'::regprocedure) <> 'TABLE(id uuid, fecha date, enviado_at timestamp with time zone, created_by uuid, autor_nombre text, animal_nombre text, animal_identificacion text, animal_especie text)'
  THEN RAISE EXCEPTION 'BIT-56-62: el contrato de salida cambio'; END IF;
END
$verif$;
COMMIT;
