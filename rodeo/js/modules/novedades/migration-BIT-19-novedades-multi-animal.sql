-- BIT-19 — Novedades multi-animal: una Novedad por hecho, con 0..N Pacientes del mismo establecimiento.
-- ESTADO: PREPARADA, NO APLICADA EN PRODUCCION. Probada solo en Laboratorio local (base descartable).
-- Aplicarla en Produccion requiere autorizacion expresa y separada (SQL productivo). Ejecutor: editor SQL, rol postgres, sin JWT.
--
-- DISENO (resumen; el informe A de la tarea tiene el detalle)
--  * Tabla puente aditiva public.novedades_animales (novedad_id, animal_id) con unicidad evento-paciente.
--  * La columna historica novedades_establecimiento.animal_id NO se elimina: queda como ESPEJO del primer Paciente
--    (menor `orden`) para que los lectores existentes (Informes, Papelera, listados antiguos) sigan funcionando.
--  * Escritura atomica por dos RPC (SECURITY INVOKER, RLS vigente): crear_novedad_multi / actualizar_novedad_multi.
--  * Compatibilidad con escritores antiguos (animal_id directo): trigger de sincronizacion. Si la Novedad ya tiene
--    varios Pacientes, un UPDATE directo de animal_id se RECHAZA (no hay divergencia silenciosa).
--  * Integridad: el Paciente debe pertenecer, AL VINCULARSE, al mismo establecimiento de la Novedad (los vinculos
--    historicos no se revalidan: un Paciente trasladado conserva su historia). Un Robo o un Fallecimiento activo exige >= 1 Paciente (BIT-19-02).
--  * No cambia permisos vigentes: el Asistente solo puede AGREGAR (una Novedad nueva con sus Pacientes en la misma
--    transaccion); no edita ni borra lo persistido. Cuentas inactivas sin acceso (tiene_acceso_establecimiento).
--  * Fallecimiento (BIT-19-02, requisitos aprobados): Pacientes obligatorios (>=1), mismo establecimiento; fecha y descripcion
--    obligatorias (campos existentes); `causa` opcional del hecho y `causa` opcional POR Paciente cuando difiere (sin diagnostico
--    obligatorio); actor automatico (created_by). No cambia el estado operativo ni el conteo de animales (BIT-38/BIT-72).
--  * Conserva funciones y policies existentes. Sustituye el CHECK de tipo validado (seis por ocho valores) y agrega
--    2 columnas (novedades), 1 tabla, 4 policies, 7 funciones y 5 triggers.
--  * Backfill: un vinculo por cada animal_id historico (activas y en Papelera), sin validar establecimiento.

BEGIN;

DO $g$
DECLARE v_check text;
BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'BIT-19: ejecutar como postgres sin JWT';
  END IF;
  IF to_regclass('public.novedades_establecimiento') IS NULL OR to_regclass('public.animales') IS NULL
     OR to_regclass('public.establecimientos') IS NULL THEN
    RAISE EXCEPTION 'BIT-19: faltan tablas base';
  END IF;
  IF to_regclass('public.novedades_animales') IS NOT NULL THEN
    RAISE EXCEPTION 'BIT-19: public.novedades_animales ya existe; nada que aplicar';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
             AND table_name='novedades_establecimiento' AND column_name IN ('client_request_id','causa')) THEN
    RAISE EXCEPTION 'BIT-19: client_request_id o causa ya existe';
  END IF;
  IF to_regprocedure('public.get_mi_rol()') IS NULL
     OR to_regprocedure('public.tiene_acceso_establecimiento(uuid)') IS NULL THEN
    RAISE EXCEPTION 'BIT-19: faltan get_mi_rol() o tiene_acceso_establecimiento(uuid)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace
             AND proname IN ('crear_novedad_multi','actualizar_novedad_multi','bit19_vinculo_validar',
                             'bit19_vinculo_sincronizar','bit19_novedad_legacy_sync','bit19_exigir_pacientes_evento','bit19_validar_causas')) THEN
    RAISE EXCEPTION 'BIT-19: ya existen funciones bit19/multi';
  END IF;
  IF EXISTS (SELECT 1 FROM public.novedades_establecimiento n WHERE n.tipo IN ('robo','fallecimiento') AND n.deleted_at IS NULL AND n.animal_id IS NULL) THEN
    RAISE EXCEPTION 'BIT-19: hay Novedades robo/fallecimiento activas sin Paciente; escalar antes de aplicar';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='novedades_establecimiento'
        AND column_name IN ('id','establecimiento_id','fecha','hora','tipo','descripcion','precipitacion_mm','visita_id',
                            'animal_id','lote_id','created_by','created_at','updated_at','updated_by','deleted_at','deleted_by')) <> 16
  THEN RAISE EXCEPTION 'BIT-19: columnas de novedades_establecimiento distintas de las esperadas'; END IF;
  SELECT regexp_replace(lower(pg_get_constraintdef(c.oid)), '::text|[[:space:]()]', '', 'g') INTO v_check
    FROM pg_constraint c
   WHERE c.conrelid = 'public.novedades_establecimiento'::regclass
     AND c.conname = 'novedades_establecimiento_tipo_check' AND c.contype = 'c' AND c.convalidated;
  IF v_check IS DISTINCT FROM
     'checktipo=anyarray[''clima'',''infraestructura'',''movimiento'',''productivo'',''trabajo'',''otro'']' THEN
    RAISE EXCEPTION 'BIT-19: definicion de novedades_establecimiento_tipo_check distinta de los seis tipos acreditados';
  END IF;
END $g$;

-- La restriccion productiva de seis tipos (literal acreditado por el ejecutor, BIT-19 — 05) se sustituye en la MISMA transaccion
-- por otra de ocho tipos con LA MISMA FORMA (sin `IS NULL OR`): un CHECK pasa cuando la expresion da NULL, asi que el tipo nulo
-- (3 Novedades productivas sin tipo) sigue admitido por semantica SQL, como hoy.
ALTER TABLE public.novedades_establecimiento DROP CONSTRAINT novedades_establecimiento_tipo_check;
ALTER TABLE public.novedades_establecimiento ADD CONSTRAINT novedades_establecimiento_tipo_check
  CHECK (tipo = ANY (ARRAY['clima'::text,'infraestructura'::text,'movimiento'::text,'productivo'::text,'trabajo'::text,'otro'::text,'robo'::text,'fallecimiento'::text]));

-- 1) Columna de idempotencia (aditiva, nullable). Una clave por autor.
ALTER TABLE public.novedades_establecimiento ADD COLUMN client_request_id uuid;
-- BIT-19-02: causa del hecho (opcional; solo se usa en Fallecimiento). Texto libre acotado: no exige diagnostico.
ALTER TABLE public.novedades_establecimiento ADD COLUMN causa text;
ALTER TABLE public.novedades_establecimiento ADD CONSTRAINT novedades_causa_largo CHECK (causa IS NULL OR char_length(causa) <= 500);
CREATE UNIQUE INDEX novedades_client_request_uk
  ON public.novedades_establecimiento (created_by, client_request_id) WHERE client_request_id IS NOT NULL;

-- 2) Tabla puente.
-- PK sustituta A PROPOSITO: con PK compuesta (novedad_id, animal_id) PostgREST la trata como tabla de union N:M y el embed
-- animales(...) de novedades_establecimiento pasa a ser AMBIGUO (rompe el frontend actual, Informes incluidos). Con PK sustituta
-- el embed existente sigue igual y la unicidad evento-paciente la da UNIQUE (novedad_id, animal_id).
CREATE TABLE public.novedades_animales (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  novedad_id         uuid        NOT NULL REFERENCES public.novedades_establecimiento(id) ON DELETE CASCADE,
  animal_id          uuid        NOT NULL REFERENCES public.animales(id),
  establecimiento_id uuid        NOT NULL REFERENCES public.establecimientos(id),
  orden              integer     NOT NULL,
  causa              text        CHECK (causa IS NULL OR char_length(causa) <= 500),  -- BIT-19-02: causa propia de este Paciente si difiere
  created_by         uuid        DEFAULT auth.uid(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (novedad_id, animal_id),
  UNIQUE (novedad_id, orden)
);
CREATE INDEX novedades_animales_animal_idx ON public.novedades_animales (animal_id);
COMMENT ON TABLE public.novedades_animales IS
  'BIT-19: Pacientes vinculados a una Novedad (0..N, mismo establecimiento al vincular). animal_id de la Novedad es espejo del primero.';

-- 3) Backfill ANTES de crear los triggers (no se valida establecimiento: se preserva la historia tal cual).
INSERT INTO public.novedades_animales (novedad_id, animal_id, establecimiento_id, orden, created_by, created_at)
SELECT n.id, n.animal_id, n.establecimiento_id, 1, n.created_by, coalesce(n.created_at, now())
  FROM public.novedades_establecimiento n
 WHERE n.animal_id IS NOT NULL;

-- 4) Funciones de trigger.
-- 4a) Validacion/normalizacion del vinculo. La identidad y el establecimiento se acreditan
--     ANTES de tomar bloqueos; referencias ajenas, inexistentes o borradas responden igual.
CREATE FUNCTION public.bit19_vinculo_validar() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $f$
DECLARE v_est uuid; v_actor uuid := auth.uid(); v_rol text := public.get_mi_rol();
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Los vinculos se agregan o se quitan; lo unico editable es la causa propia del Paciente.
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.novedad_id IS DISTINCT FROM OLD.novedad_id OR NEW.animal_id IS DISTINCT FROM OLD.animal_id
       OR NEW.establecimiento_id IS DISTINCT FROM OLD.establecimiento_id OR NEW.orden IS DISTINCT FROM OLD.orden
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Los vinculos Novedad-Paciente no se modifican; se agregan o se quitan (solo la causa es editable)' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF v_actor IS NULL OR NEW.establecimiento_id IS NULL
     OR NOT public.tiene_acceso_establecimiento(NEW.establecimiento_id) THEN
    RAISE EXCEPTION 'Vinculo no autorizado o no disponible' USING ERRCODE = '42501';
  END IF;
  SELECT n.establecimiento_id INTO v_est
    FROM public.novedades_establecimiento n
   WHERE n.id = NEW.novedad_id AND n.establecimiento_id = NEW.establecimiento_id
     AND n.deleted_at IS NULL
     AND public.tiene_acceso_establecimiento(n.establecimiento_id)
     AND (n.created_by = v_actor OR v_rol IN ('ADMINISTRADOR','PROFESIONAL'))
     AND (v_rol <> 'ASISTENTE_VETERINARIO' OR (n.created_by = v_actor AND n.created_at = now()))
   FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vinculo no autorizado o no disponible' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.animales a
   WHERE a.id = NEW.animal_id AND a.establecimiento_actual_id = v_est
     AND public.tiene_acceso_establecimiento(a.establecimiento_actual_id)
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vinculo no autorizado o no disponible' USING ERRCODE = '42501';
  END IF;
  NEW.establecimiento_id := v_est;
  NEW.created_by := auth.uid();
  NEW.orden := coalesce((SELECT max(v.orden) FROM public.novedades_animales v WHERE v.novedad_id = NEW.novedad_id), 0) + 1;
  RETURN NEW;
END $f$;

-- 4b) Mantiene el espejo novedades.animal_id = primer Paciente. No emite UPDATE si ya coincide (asi el Asistente,
--     que no puede actualizar, puede crear una Novedad nueva con varios Pacientes).
CREATE FUNCTION public.bit19_vinculo_sincronizar() RETURNS trigger
 LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'pg_temp' AS $f$
DECLARE v_nid uuid := coalesce(NEW.novedad_id, OLD.novedad_id); v_primero uuid;
BEGIN
  SELECT v.animal_id INTO v_primero FROM public.novedades_animales v WHERE v.novedad_id = v_nid ORDER BY v.orden LIMIT 1;
  UPDATE public.novedades_establecimiento n SET animal_id = v_primero
   WHERE n.id = v_nid AND n.animal_id IS DISTINCT FROM v_primero;
  RETURN NULL;
END $f$;

-- 4c) Escritores antiguos: INSERT/UPDATE directo de animal_id. Las RPC activan la bandera bit19.rpc y no pasan por aca.
CREATE FUNCTION public.bit19_novedad_legacy_sync() RETURNS trigger
 LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'pg_temp' AS $f$
DECLARE v_n integer;
BEGIN
  IF pg_trigger_depth() > 1 OR coalesce(current_setting('bit19.rpc', true), '') = 'on' THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.animal_id IS NOT NULL THEN
      INSERT INTO public.novedades_animales (novedad_id, animal_id, establecimiento_id, orden)
        VALUES (NEW.id, NEW.animal_id, NEW.establecimiento_id, 1);
    END IF;
  ELSIF NEW.animal_id IS DISTINCT FROM OLD.animal_id THEN
    SELECT count(*) INTO v_n FROM public.novedades_animales v WHERE v.novedad_id = NEW.id;
    IF v_n > 1 THEN
      RAISE EXCEPTION 'La Novedad tiene varios Pacientes: editarla con la version actual de la aplicacion'
        USING ERRCODE = '22023';
    END IF;
    DELETE FROM public.novedades_animales v WHERE v.novedad_id = NEW.id;
    IF NEW.animal_id IS NOT NULL THEN
      INSERT INTO public.novedades_animales (novedad_id, animal_id, establecimiento_id, orden)
        VALUES (NEW.id, NEW.animal_id, NEW.establecimiento_id, 1);
    END IF;
  END IF;
  RETURN NULL;
END $f$;

-- 4d) Un Robo o un Fallecimiento activo exige al menos un Paciente (se comprueba al COMMIT, para permitir la escritura atomica).
CREATE FUNCTION public.bit19_exigir_pacientes_evento() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $f$
DECLARE v_id uuid; v_tipo text; v_del timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'novedades_animales' THEN v_id := OLD.novedad_id; ELSE v_id := NEW.id; END IF;
  SELECT n.tipo, n.deleted_at INTO v_tipo, v_del FROM public.novedades_establecimiento n WHERE n.id = v_id;
  IF FOUND AND v_tipo IN ('robo','fallecimiento') AND v_del IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.novedades_animales v WHERE v.novedad_id = v_id) THEN
    RAISE EXCEPTION 'Un % requiere al menos un Paciente', CASE v_tipo WHEN 'robo' THEN 'Robo' ELSE 'Fallecimiento' END USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $f$;

-- 5) Triggers.
CREATE TRIGGER bit19_vinculo_validar BEFORE INSERT OR UPDATE ON public.novedades_animales
  FOR EACH ROW EXECUTE FUNCTION public.bit19_vinculo_validar();
CREATE TRIGGER bit19_vinculo_sincronizar AFTER INSERT OR DELETE ON public.novedades_animales
  FOR EACH ROW EXECUTE FUNCTION public.bit19_vinculo_sincronizar();
CREATE TRIGGER bit19_novedad_legacy_sync AFTER INSERT OR UPDATE OF animal_id ON public.novedades_establecimiento
  FOR EACH ROW EXECUTE FUNCTION public.bit19_novedad_legacy_sync();
CREATE CONSTRAINT TRIGGER bit19_evento_requiere_pacientes AFTER INSERT OR UPDATE OF tipo, deleted_at ON public.novedades_establecimiento
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.bit19_exigir_pacientes_evento();
CREATE CONSTRAINT TRIGGER bit19_evento_requiere_pacientes_del AFTER DELETE ON public.novedades_animales
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.bit19_exigir_pacientes_evento();

-- 6) RLS y permisos (convencion BIT-59: GRANT explicitos minimos; anon sin acceso).
ALTER TABLE public.novedades_animales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.novedades_animales FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON public.novedades_animales TO authenticated;
GRANT UPDATE (causa) ON public.novedades_animales TO authenticated;   -- BIT-19-02: unica columna editable

CREATE POLICY novedades_animales_select ON public.novedades_animales FOR SELECT TO authenticated
  USING (public.tiene_acceso_establecimiento(establecimiento_id)
         AND EXISTS (SELECT 1 FROM public.novedades_establecimiento n WHERE n.id = novedad_id));

CREATE POLICY novedades_animales_insert ON public.novedades_animales FOR INSERT TO authenticated
  WITH CHECK (
    public.tiene_acceso_establecimiento(establecimiento_id)
    AND EXISTS (SELECT 1 FROM public.novedades_establecimiento n
                 WHERE n.id = novedad_id AND n.deleted_at IS NULL
                   AND ( (public.get_mi_rol() <> 'ASISTENTE_VETERINARIO'
                          AND (n.created_by = auth.uid() OR public.get_mi_rol() IN ('ADMINISTRADOR','PROFESIONAL')))
                      OR (public.get_mi_rol() = 'ASISTENTE_VETERINARIO'
                          AND n.created_by = auth.uid() AND n.created_at = now()) )));

CREATE POLICY novedades_animales_delete ON public.novedades_animales FOR DELETE TO authenticated
  USING (
    public.tiene_acceso_establecimiento(establecimiento_id)
    AND public.get_mi_rol() <> 'ASISTENTE_VETERINARIO'
    AND EXISTS (SELECT 1 FROM public.novedades_establecimiento n
                 WHERE n.id = novedad_id AND n.deleted_at IS NULL
                   AND (n.created_by = auth.uid() OR public.get_mi_rol() IN ('ADMINISTRADOR','PROFESIONAL'))));

CREATE POLICY novedades_animales_update ON public.novedades_animales FOR UPDATE TO authenticated
  USING (
    public.tiene_acceso_establecimiento(establecimiento_id)
    AND public.get_mi_rol() <> 'ASISTENTE_VETERINARIO'
    AND EXISTS (SELECT 1 FROM public.novedades_establecimiento n
                 WHERE n.id = novedad_id AND n.deleted_at IS NULL
                   AND (n.created_by = auth.uid() OR public.get_mi_rol() IN ('ADMINISTRADOR','PROFESIONAL'))))
  WITH CHECK (
    public.tiene_acceso_establecimiento(establecimiento_id)
    AND public.get_mi_rol() <> 'ASISTENTE_VETERINARIO'
    AND EXISTS (SELECT 1 FROM public.novedades_establecimiento n
                 WHERE n.id = novedad_id AND n.deleted_at IS NULL
                   AND (n.created_by = auth.uid() OR public.get_mi_rol() IN ('ADMINISTRADOR','PROFESIONAL'))));

-- 7) RPC atomicas (SECURITY INVOKER: las policies vigentes de novedades siguen siendo la autoridad).
-- Validacion comun de la causa por Paciente: jsonb objeto { "<uuid del Paciente>": "texto" } con claves dentro de la seleccion.
CREATE FUNCTION public.bit19_validar_causas(p_tipo text, p_animales uuid[], p_causa text, p_causas jsonb) RETURNS void
 LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $f$
DECLARE v_k text;
BEGIN
  IF p_causa IS NOT NULL AND char_length(btrim(p_causa)) > 500 THEN
    RAISE EXCEPTION 'La causa admite hasta 500 caracteres' USING ERRCODE = '22023'; END IF;
  IF p_causas IS NULL OR p_causas = '{}'::jsonb THEN RETURN; END IF;
  IF jsonb_typeof(p_causas) <> 'object' THEN
    RAISE EXCEPTION 'Las causas por Paciente deben enviarse como objeto' USING ERRCODE = '22023'; END IF;
  IF p_tipo IS DISTINCT FROM 'fallecimiento' THEN
    RAISE EXCEPTION 'La causa por Paciente solo aplica a Fallecimiento' USING ERRCODE = '22023'; END IF;
  FOR v_k IN SELECT jsonb_object_keys(p_causas) LOOP
    IF v_k !~ '^[0-9a-fA-F-]{36}$' OR NOT (v_k::uuid = ANY (coalesce(p_animales, '{}'::uuid[]))) THEN
      RAISE EXCEPTION 'Causa para un Paciente que no esta en la seleccion' USING ERRCODE = '22023'; END IF;
    IF jsonb_typeof(p_causas -> v_k) NOT IN ('string','null') OR char_length(btrim(coalesce(p_causas ->> v_k, ''))) > 500 THEN
      RAISE EXCEPTION 'La causa admite hasta 500 caracteres de texto' USING ERRCODE = '22023'; END IF;
  END LOOP;
END $f$;

CREATE FUNCTION public.crear_novedad_multi(
  p_establecimiento_id uuid, p_fecha date, p_hora time, p_tipo text, p_descripcion text,
  p_precipitacion_mm numeric, p_visita_id uuid, p_lote_id uuid, p_animales uuid[],
  p_client_request_id uuid DEFAULT NULL, p_causa text DEFAULT NULL, p_causas jsonb DEFAULT NULL) RETURNS uuid
 LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'pg_temp' AS $f$
DECLARE v_animales uuid[] := coalesce(p_animales, '{}'::uuid[]); v_id uuid; v_a uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sesion requerida' USING ERRCODE = '42501'; END IF;
  IF p_establecimiento_id IS NULL OR p_fecha IS NULL THEN
    RAISE EXCEPTION 'Establecimiento y fecha son obligatorios' USING ERRCODE = '22023'; END IF;
  IF p_descripcion IS NULL OR btrim(p_descripcion) = '' THEN
    RAISE EXCEPTION 'La descripcion es obligatoria' USING ERRCODE = '22023'; END IF;
  IF array_position(v_animales, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Paciente nulo en la seleccion' USING ERRCODE = '22023'; END IF;
  IF coalesce(array_length(v_animales, 1), 0) > 100 THEN
    RAISE EXCEPTION 'Maximo 100 Pacientes por Novedad' USING ERRCODE = '22023'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(v_animales) x) <> coalesce(array_length(v_animales, 1), 0) THEN
    RAISE EXCEPTION 'Paciente duplicado en la seleccion' USING ERRCODE = '23505'; END IF;
  IF p_tipo IN ('robo', 'fallecimiento') AND coalesce(array_length(v_animales, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Un % requiere al menos un Paciente', CASE p_tipo WHEN 'robo' THEN 'Robo' ELSE 'Fallecimiento' END
      USING ERRCODE = '23514'; END IF;
  PERFORM public.bit19_validar_causas(p_tipo, v_animales, p_causa, p_causas);

  PERFORM set_config('bit19.rpc', 'on', true);
  INSERT INTO public.novedades_establecimiento
    (establecimiento_id, fecha, hora, tipo, descripcion, precipitacion_mm, visita_id, animal_id, lote_id, client_request_id, causa)
  VALUES (p_establecimiento_id, p_fecha, p_hora, nullif(p_tipo, ''), btrim(p_descripcion),
          CASE WHEN p_tipo = 'clima' THEN p_precipitacion_mm END, p_visita_id, v_animales[1], p_lote_id, p_client_request_id,
          CASE WHEN p_tipo = 'fallecimiento' THEN nullif(btrim(p_causa), '') END)
  ON CONFLICT (created_by, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN  -- reintento con la misma clave: se devuelve la Novedad ya creada, sin duplicar nada
    SELECT n.id INTO v_id FROM public.novedades_establecimiento n
      WHERE n.created_by = auth.uid() AND n.client_request_id = p_client_request_id;
    PERFORM set_config('bit19.rpc', 'off', true);
    IF v_id IS NULL THEN RAISE EXCEPTION 'Clave de reintento no disponible' USING ERRCODE = '23505'; END IF;
    RETURN v_id;
  END IF;
  FOREACH v_a IN ARRAY v_animales LOOP
    INSERT INTO public.novedades_animales (novedad_id, animal_id, establecimiento_id, orden, causa)
      VALUES (v_id, v_a, p_establecimiento_id, 0, nullif(btrim(p_causas ->> v_a::text), ''));
  END LOOP;
  PERFORM set_config('bit19.rpc', 'off', true);
  RETURN v_id;
END $f$;

CREATE FUNCTION public.actualizar_novedad_multi(
  p_id uuid, p_fecha date, p_hora time, p_tipo text, p_descripcion text,
  p_precipitacion_mm numeric, p_visita_id uuid, p_lote_id uuid, p_animales uuid[],
  p_causa text DEFAULT NULL, p_causas jsonb DEFAULT NULL) RETURNS void
 LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'pg_temp' AS $f$
DECLARE v_animales uuid[] := coalesce(p_animales, '{}'::uuid[]); v_est uuid; v_rows integer; v_a uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sesion requerida' USING ERRCODE = '42501'; END IF;
  IF p_fecha IS NULL THEN RAISE EXCEPTION 'La fecha es obligatoria' USING ERRCODE = '22023'; END IF;
  IF p_descripcion IS NULL OR btrim(p_descripcion) = '' THEN
    RAISE EXCEPTION 'La descripcion es obligatoria' USING ERRCODE = '22023'; END IF;
  IF array_position(v_animales, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Paciente nulo en la seleccion' USING ERRCODE = '22023'; END IF;
  IF coalesce(array_length(v_animales, 1), 0) > 100 THEN
    RAISE EXCEPTION 'Maximo 100 Pacientes por Novedad' USING ERRCODE = '22023'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(v_animales) x) <> coalesce(array_length(v_animales, 1), 0) THEN
    RAISE EXCEPTION 'Paciente duplicado en la seleccion' USING ERRCODE = '23505'; END IF;
  IF p_tipo IN ('robo', 'fallecimiento') AND coalesce(array_length(v_animales, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Un % requiere al menos un Paciente', CASE p_tipo WHEN 'robo' THEN 'Robo' ELSE 'Fallecimiento' END
      USING ERRCODE = '23514'; END IF;
  PERFORM public.bit19_validar_causas(p_tipo, v_animales, p_causa, p_causas);

  PERFORM set_config('bit19.rpc', 'on', true);
  UPDATE public.novedades_establecimiento n
     SET fecha = p_fecha, hora = p_hora, tipo = nullif(p_tipo, ''), descripcion = btrim(p_descripcion),
         precipitacion_mm = CASE WHEN p_tipo = 'clima' THEN p_precipitacion_mm END,
         visita_id = p_visita_id, lote_id = p_lote_id,
         causa = CASE WHEN p_tipo = 'fallecimiento' THEN nullif(btrim(p_causa), '') END,
         updated_at = now(), updated_by = auth.uid()
   WHERE n.id = p_id AND n.deleted_at IS NULL
   RETURNING n.establecimiento_id INTO v_est;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'Novedad no encontrada o sin acceso para editarla' USING ERRCODE = '42501'; END IF;

  DELETE FROM public.novedades_animales v WHERE v.novedad_id = p_id AND NOT (v.animal_id = ANY (v_animales));
  FOREACH v_a IN ARRAY v_animales LOOP
    IF NOT EXISTS (SELECT 1 FROM public.novedades_animales v WHERE v.novedad_id = p_id AND v.animal_id = v_a) THEN
      INSERT INTO public.novedades_animales (novedad_id, animal_id, establecimiento_id, orden, causa)
        VALUES (p_id, v_a, v_est, 0, nullif(btrim(p_causas ->> v_a::text), ''));
    ELSE
      UPDATE public.novedades_animales v SET causa = nullif(btrim(p_causas ->> v_a::text), '')
       WHERE v.novedad_id = p_id AND v.animal_id = v_a AND v.causa IS DISTINCT FROM nullif(btrim(p_causas ->> v_a::text), '');
    END IF;
  END LOOP;
  PERFORM set_config('bit19.rpc', 'off', true);
END $f$;

REVOKE ALL ON FUNCTION public.crear_novedad_multi(uuid,date,time,text,text,numeric,uuid,uuid,uuid[],uuid,text,jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bit19_validar_causas(text,uuid[],text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bit19_validar_causas(text,uuid[],text,jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.actualizar_novedad_multi(uuid,date,time,text,text,numeric,uuid,uuid,uuid[],text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_novedad_multi(uuid,date,time,text,text,numeric,uuid,uuid,uuid[],uuid,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.actualizar_novedad_multi(uuid,date,time,text,text,numeric,uuid,uuid,uuid[],text,jsonb) TO authenticated;
-- Funciones de trigger: sin EXECUTE para clientes.
REVOKE ALL ON FUNCTION public.bit19_vinculo_validar() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bit19_vinculo_sincronizar() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bit19_novedad_legacy_sync() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bit19_exigir_pacientes_evento() FROM PUBLIC, anon, authenticated;

-- 8) Verificacion interna posterior.
DO $v$
DECLARE v_hist integer; v_puente integer;
BEGIN
  IF (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid='public.novedades_establecimiento'::regclass
        AND c.conname='novedades_establecimiento_tipo_check' AND c.contype='c' AND c.convalidated)
     IS DISTINCT FROM 'CHECK ((tipo = ANY (ARRAY[''clima''::text, ''infraestructura''::text, ''movimiento''::text, ''productivo''::text, ''trabajo''::text, ''otro''::text, ''robo''::text, ''fallecimiento''::text])))' THEN
    RAISE EXCEPTION 'BIT-19: el CHECK de ocho tipos no quedo con la forma esperada'; END IF;
  SELECT count(*) INTO v_hist FROM public.novedades_establecimiento WHERE animal_id IS NOT NULL;
  SELECT count(*) INTO v_puente FROM public.novedades_animales;
  IF v_hist <> v_puente THEN RAISE EXCEPTION 'BIT-19: backfill incompleto (% vs %)', v_hist, v_puente; END IF;
  IF EXISTS (SELECT 1 FROM public.novedades_establecimiento n
              WHERE n.animal_id IS DISTINCT FROM
                    (SELECT v.animal_id FROM public.novedades_animales v WHERE v.novedad_id = n.id ORDER BY v.orden LIMIT 1))
  THEN RAISE EXCEPTION 'BIT-19: el espejo animal_id no coincide con la tabla puente'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.novedades_animales'::regclass) THEN
    RAISE EXCEPTION 'BIT-19: RLS no activa en la tabla puente'; END IF;
END $v$;

COMMIT;
