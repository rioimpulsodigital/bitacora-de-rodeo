-- BIT-72 — Habilita en servidor la emision formal del Informe de Fallecimiento.
-- PREPARADA Y PROBADA SOLO EN LOCAL. NO aplicar en Produccion sin autorizacion expresa.
--
-- Requiere aplicadas BIT-19 (causas y public.novedades_animales) y BIT-72 Robo (public.emisiones_informe).
-- Cambios, en una sola transaccion:
--  1. La traza admite ademas el par (fallecimiento, fallecimiento-1). El par (robo, robo-1) no cambia.
--  2. bit72_firmantes_elegibles admite tambien Novedades de Fallecimiento (misma firma, mismos permisos).
--  3. Funcion nueva bit72_registrar_emision_fallecimiento. La funcion de Robo NO se toca.
-- No crea tablas ni columnas, no altera datos ni policies. No recibe ni guarda destinatario, complementos ni PDF.

BEGIN;

DO $g$
BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'BIT-72 fallecimiento: ejecutar como postgres sin JWT';
  END IF;
  IF to_regclass('public.emisiones_informe') IS NULL
     OR to_regprocedure('public.bit72_firmantes_elegibles(uuid)') IS NULL
     OR to_regprocedure('public.bit72_registrar_emision_robo(uuid,uuid,uuid,text,uuid[],timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'BIT-72 fallecimiento: falta la base del Informe de Robo';
  END IF;
  IF to_regprocedure('public.bit72_registrar_emision_fallecimiento(uuid,uuid,uuid,text,uuid[],timestamptz)') IS NOT NULL THEN
    RAISE EXCEPTION 'BIT-72 fallecimiento: ya aplicada; nada que hacer';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns WHERE table_schema='public'
        AND (table_name, column_name) IN (('novedades_establecimiento','causa'),('novedades_animales','causa'))) <> 2 THEN
    RAISE EXCEPTION 'BIT-72 fallecimiento: faltan las columnas de causa (BIT-19)';
  END IF;
  IF (SELECT string_agg(conname, ',' ORDER BY conname) FROM pg_constraint
       WHERE conrelid = 'public.emisiones_informe'::regclass AND contype = 'c')
     IS DISTINCT FROM 'emisiones_informe_tipo_informe_check,emisiones_informe_version_formato_check' THEN
    RAISE EXCEPTION 'BIT-72 fallecimiento: las restricciones de la traza difieren de lo esperado';
  END IF;
  -- La funcion que se reemplaza debe ser exactamente la publicada con el Informe de Robo (sin distinguir fin de linea).
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = 'public.bit72_firmantes_elegibles(uuid)'::regprocedure)
     <> 'c38eb1d43c3ac4ea45dafb9354f84527' THEN
    RAISE EXCEPTION 'BIT-72 fallecimiento: bit72_firmantes_elegibles difiere de la version esperada';
  END IF;
END $g$;

ALTER TABLE public.emisiones_informe
  DROP CONSTRAINT emisiones_informe_tipo_informe_check,
  DROP CONSTRAINT emisiones_informe_version_formato_check,
  ADD CONSTRAINT emisiones_informe_tipo_formato_check CHECK (
    (tipo_informe = 'robo' AND version_formato = 'robo-1')
    OR (tipo_informe = 'fallecimiento' AND version_formato = 'fallecimiento-1'));

CREATE OR REPLACE FUNCTION public.bit72_firmantes_elegibles(p_novedad_id uuid)
 RETURNS TABLE (id uuid, nombre text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
#variable_conflict use_column
DECLARE v_actor uuid := auth.uid(); v_rol text; v_est uuid;
BEGIN
  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.id = v_actor AND p.activo;
  IF v_rol IS NULL OR v_rol NOT IN ('ADMINISTRADOR','PROFESIONAL') THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  SELECT n.establecimiento_id INTO v_est FROM public.novedades_establecimiento n
   WHERE n.id = p_novedad_id AND n.tipo IN ('robo','fallecimiento') AND n.deleted_at IS NULL
     AND public.tiene_acceso_establecimiento(n.establecimiento_id);
  IF v_est IS NULL THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT p.id, p.nombre FROM public.perfiles p
     WHERE p.activo AND p.rol = 'PROFESIONAL'
       AND (v_rol = 'ADMINISTRADOR' OR p.id = v_actor)
       AND EXISTS (SELECT 1 FROM public.establecimientos_usuarios eu WHERE eu.perfil_id = p.id AND eu.establecimiento_id = v_est)
     ORDER BY p.nombre, p.id;
END $f$;

-- Autoriza y registra UNA emision formal de Fallecimiento. Idempotente por (actor, clave de solicitud).
CREATE FUNCTION public.bit72_registrar_emision_fallecimiento(
  p_novedad_id uuid, p_firmante_id uuid, p_client_request_id uuid, p_version_formato text,
  p_animales uuid[], p_novedad_actualizada timestamptz)
 RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  v_actor uuid := auth.uid(); v_rol text; v_est uuid; v_tipo text; v_act timestamptz;
  v_vinculos uuid[]; v_reg public.emisiones_informe%ROWTYPE; v_nueva boolean := false;
BEGIN
  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.id = v_actor AND p.activo;
  IF v_rol IS NULL OR v_rol NOT IN ('ADMINISTRADOR','PROFESIONAL') THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  IF p_novedad_id IS NULL OR p_firmante_id IS NULL OR p_client_request_id IS NULL
     OR p_version_formato IS DISTINCT FROM 'fallecimiento-1' OR p_animales IS NULL THEN
    RAISE EXCEPTION 'BIT72: solicitud incompleta o formato no admitido' USING ERRCODE = 'P0001';
  END IF;
  -- Inexistente, ajena o en Papelera responden igual. FOR SHARE: no se edita ni se elimina mientras se registra.
  SELECT n.establecimiento_id, n.tipo, n.updated_at INTO v_est, v_tipo, v_act
    FROM public.novedades_establecimiento n
   WHERE n.id = p_novedad_id AND n.deleted_at IS NULL AND public.tiene_acceso_establecimiento(n.establecimiento_id)
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  IF v_tipo IS DISTINCT FROM 'fallecimiento' THEN
    RAISE EXCEPTION 'BIT72: la Novedad no es un Fallecimiento' USING ERRCODE = 'P0001';
  END IF;
  SELECT array_agg(v.animal_id ORDER BY v.animal_id) INTO v_vinculos
    FROM public.novedades_animales v WHERE v.novedad_id = p_novedad_id;
  IF v_vinculos IS NULL THEN
    RAISE EXCEPTION 'BIT72: el Fallecimiento no tiene Pacientes vinculados' USING ERRCODE = 'P0001';
  END IF;
  IF v_act IS DISTINCT FROM p_novedad_actualizada
     OR v_vinculos IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(p_animales) x) THEN
    RAISE EXCEPTION 'BIT72: la Novedad cambio desde la vista previa' USING ERRCODE = '40001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.animales a WHERE a.id = ANY (v_vinculos)
              AND NOT public.tiene_acceso_establecimiento(a.establecimiento_actual_id)) THEN
    RAISE EXCEPTION 'BIT72: hay Pacientes del hecho sin acceso; el informe no se emite incompleto' USING ERRCODE = 'P0001';
  END IF;
  -- Firmante: PROFESIONAL activo asignado al establecimiento. Un PROFESIONAL solo puede ser responsable de si mismo.
  IF (v_rol = 'PROFESIONAL' AND p_firmante_id <> v_actor)
     OR NOT EXISTS (SELECT 1 FROM public.perfiles p
                     JOIN public.establecimientos_usuarios eu ON eu.perfil_id = p.id AND eu.establecimiento_id = v_est
                    WHERE p.id = p_firmante_id AND p.activo AND p.rol = 'PROFESIONAL') THEN
    RAISE EXCEPTION 'BIT72: responsable del informe no elegible' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.emisiones_informe (tipo_informe, novedad_id, establecimiento_id, emitido_por, client_request_id, version_formato)
  VALUES ('fallecimiento', p_novedad_id, v_est, v_actor, p_client_request_id, p_version_formato)
  ON CONFLICT (emitido_por, client_request_id) DO NOTHING
  RETURNING * INTO v_reg;
  IF FOUND THEN
    v_nueva := true;
  ELSE
    SELECT * INTO v_reg FROM public.emisiones_informe e WHERE e.emitido_por = v_actor AND e.client_request_id = p_client_request_id;
    IF v_reg.novedad_id <> p_novedad_id OR v_reg.tipo_informe <> 'fallecimiento' THEN
      RAISE EXCEPTION 'BIT72: la clave de solicitud ya se uso para otro informe' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN jsonb_build_object('id', v_reg.id, 'emitido_at', v_reg.emitido_at, 'nueva', v_nueva);
END $f$;

REVOKE ALL ON FUNCTION public.bit72_registrar_emision_fallecimiento(uuid,uuid,uuid,text,uuid[],timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bit72_registrar_emision_fallecimiento(uuid,uuid,uuid,text,uuid[],timestamptz) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
