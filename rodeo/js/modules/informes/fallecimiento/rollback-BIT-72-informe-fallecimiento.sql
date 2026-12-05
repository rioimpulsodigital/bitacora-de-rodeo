-- BIT-72 Fallecimiento — ROLLBACK. Revertir PRIMERO el frontend. Una sola transaccion.
-- Aborta SIN MUTAR si ya hay emisiones de Fallecimiento: la traza no se descarta. En ese caso la contingencia es
-- revertir solo el frontend y, si hay que impedir nuevas emisiones, la contencion comentada al final.
-- Debe ejecutarse ANTES que cualquier reversa del Informe de Robo.
BEGIN;
DO $g$
BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'BIT-72 fallecimiento rollback: ejecutar como postgres sin JWT'; END IF;
  IF to_regprocedure('public.bit72_registrar_emision_fallecimiento(uuid,uuid,uuid,text,uuid[],timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'BIT-72 fallecimiento rollback: nada que revertir';
  END IF;
  LOCK TABLE public.emisiones_informe IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.emisiones_informe WHERE tipo_informe = 'fallecimiento') THEN
    RAISE EXCEPTION 'BIT-72 fallecimiento rollback: hay emisiones registradas; no se descarta la traza (revertir solo el frontend)';
  END IF;
END $g$;

DROP FUNCTION public.bit72_registrar_emision_fallecimiento(uuid,uuid,uuid,text,uuid[],timestamptz);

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
   WHERE n.id = p_novedad_id AND n.tipo = 'robo' AND n.deleted_at IS NULL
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

ALTER TABLE public.emisiones_informe
  DROP CONSTRAINT emisiones_informe_tipo_formato_check,
  ADD CONSTRAINT emisiones_informe_tipo_informe_check CHECK (tipo_informe = 'robo'),
  ADD CONSTRAINT emisiones_informe_version_formato_check CHECK (version_formato = 'robo-1');

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Contencion con emisiones registradas (reversible, conserva la traza y el Informe de Robo):
--   REVOKE EXECUTE ON FUNCTION public.bit72_registrar_emision_fallecimiento(uuid,uuid,uuid,text,uuid[],timestamptz) FROM authenticated;
-- Restitucion, solo con autorizacion: GRANT EXECUTE sobre la misma funcion TO authenticated.
