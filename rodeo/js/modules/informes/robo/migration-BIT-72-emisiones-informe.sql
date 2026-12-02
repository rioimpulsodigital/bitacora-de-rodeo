-- BIT-72 — Registro MINIMO de emisiones formales del Informe de sustraccion de equinos.
-- PREPARADA Y PROBADA SOLO EN LOCAL. NO aplicar en Produccion sin autorizacion expresa.
--
-- Que agrega: 1 tabla (public.emisiones_informe), 1 policy de lectura y 2 funciones. No altera tablas, policies,
-- funciones ni datos existentes. Una sola transaccion. Requiere BIT-19 (public.novedades_animales) ya aplicada.
--
-- Que se guarda por emision: identificador, tipo de informe, referencia de la Novedad y su establecimiento, actor,
-- fecha/hora, clave de solicitud (idempotencia) y version de formato.
-- Que NO se guarda: PDF, huella del archivo, datos del denunciante, datos complementarios, firmante, Pacientes ni fotos.
--  * Sin huella a proposito: el archivo contiene datos personales y se genera DESPUES de registrar (lleva el identificador);
--    guardarla exigiria una segunda escritura y no permitiria reproducir ni probar una entrega.
--  * novedad_id SIN clave foranea a proposito: la traza sobrevive a la Papelera y a la eliminacion definitiva de la Novedad
--    y no la bloquea.
--
-- Limite: el servidor autoriza y registra la emision formal; no puede impedir que quien ya lee los datos arme un
-- documento fuera de la aplicacion.

BEGIN;

DO $g$
BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'BIT-72: ejecutar como postgres sin JWT';
  END IF;
  IF to_regclass('public.novedades_establecimiento') IS NULL OR to_regclass('public.novedades_animales') IS NULL
     OR to_regclass('public.animales') IS NULL OR to_regclass('public.perfiles') IS NULL
     OR to_regclass('public.establecimientos_usuarios') IS NULL THEN
    RAISE EXCEPTION 'BIT-72: faltan tablas base (incluida BIT-19)';
  END IF;
  IF to_regprocedure('public.get_mi_rol()') IS NULL OR to_regprocedure('public.tiene_acceso_establecimiento(uuid)') IS NULL THEN
    RAISE EXCEPTION 'BIT-72: faltan get_mi_rol() o tiene_acceso_establecimiento(uuid)';
  END IF;
  IF to_regclass('public.emisiones_informe') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'bit72%') THEN
    RAISE EXCEPTION 'BIT-72: los objetos ya existen; nada que aplicar';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND (table_name, column_name) IN (
        ('perfiles','id'),('perfiles','nombre'),('perfiles','rol'),('perfiles','activo'),
        ('establecimientos_usuarios','perfil_id'),('establecimientos_usuarios','establecimiento_id'),
        ('animales','id'),('animales','especie'),('animales','establecimiento_actual_id'),
        ('novedades_establecimiento','id'),('novedades_establecimiento','establecimiento_id'),('novedades_establecimiento','tipo'),
        ('novedades_establecimiento','updated_at'),('novedades_establecimiento','deleted_at'),
        ('novedades_animales','novedad_id'),('novedades_animales','animal_id'))) <> 16 THEN
    RAISE EXCEPTION 'BIT-72: el catalogo difiere del esperado (columnas)';
  END IF;
END $g$;

CREATE TABLE public.emisiones_informe (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo_informe       text        NOT NULL CHECK (tipo_informe = 'robo'),
  novedad_id         uuid        NOT NULL,
  establecimiento_id uuid        NOT NULL,
  emitido_por        uuid        NOT NULL,
  emitido_at         timestamptz NOT NULL DEFAULT now(),
  client_request_id  uuid        NOT NULL,
  version_formato    text        NOT NULL CHECK (version_formato = 'robo-1'),
  UNIQUE (emitido_por, client_request_id)
);
CREATE INDEX emisiones_informe_novedad_idx ON public.emisiones_informe (novedad_id);
COMMENT ON TABLE public.emisiones_informe IS
  'BIT-72: traza minima de emisiones formales. Sin PDF ni datos del denunciante. Solo escribe bit72_registrar_emision_robo.';

ALTER TABLE public.emisiones_informe ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.emisiones_informe FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.emisiones_informe TO authenticated;
CREATE POLICY emisiones_informe_select ON public.emisiones_informe FOR SELECT TO authenticated
  USING (public.get_mi_rol() IN ('ADMINISTRADOR','PROFESIONAL') AND public.tiene_acceso_establecimiento(establecimiento_id));

-- Profesionales que pueden figurar como responsables del informe de ESA Novedad. El PROFESIONAL solo se ve a si mismo.
CREATE FUNCTION public.bit72_firmantes_elegibles(p_novedad_id uuid)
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

-- Autoriza y registra UNA emision formal. Idempotente por (actor, clave de solicitud).
CREATE FUNCTION public.bit72_registrar_emision_robo(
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
     OR p_version_formato IS DISTINCT FROM 'robo-1' OR p_animales IS NULL THEN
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
  IF v_tipo IS DISTINCT FROM 'robo' THEN
    RAISE EXCEPTION 'BIT72: la Novedad no es un Robo' USING ERRCODE = 'P0001';
  END IF;
  SELECT array_agg(v.animal_id ORDER BY v.animal_id) INTO v_vinculos
    FROM public.novedades_animales v WHERE v.novedad_id = p_novedad_id;
  IF v_vinculos IS NULL THEN
    RAISE EXCEPTION 'BIT72: el Robo no tiene Pacientes vinculados' USING ERRCODE = 'P0001';
  END IF;
  IF v_act IS DISTINCT FROM p_novedad_actualizada
     OR v_vinculos IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(p_animales) x) THEN
    RAISE EXCEPTION 'BIT72: la Novedad cambio desde la vista previa' USING ERRCODE = '40001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.animales a WHERE a.id = ANY (v_vinculos)
              AND NOT public.tiene_acceso_establecimiento(a.establecimiento_actual_id)) THEN
    RAISE EXCEPTION 'BIT72: hay Pacientes del hecho sin acceso; el informe no se emite incompleto' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.animales a WHERE a.id = ANY (v_vinculos) AND a.especie IS NOT NULL AND a.especie <> 'equino') THEN
    RAISE EXCEPTION 'BIT72: el informe de sustraccion de equinos no admite otras especies' USING ERRCODE = 'P0001';
  END IF;
  -- Firmante: PROFESIONAL activo asignado al establecimiento. Un PROFESIONAL solo puede ser responsable de si mismo.
  IF (v_rol = 'PROFESIONAL' AND p_firmante_id <> v_actor)
     OR NOT EXISTS (SELECT 1 FROM public.perfiles p
                     JOIN public.establecimientos_usuarios eu ON eu.perfil_id = p.id AND eu.establecimiento_id = v_est
                    WHERE p.id = p_firmante_id AND p.activo AND p.rol = 'PROFESIONAL') THEN
    RAISE EXCEPTION 'BIT72: responsable del informe no elegible' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.emisiones_informe (tipo_informe, novedad_id, establecimiento_id, emitido_por, client_request_id, version_formato)
  VALUES ('robo', p_novedad_id, v_est, v_actor, p_client_request_id, p_version_formato)
  ON CONFLICT (emitido_por, client_request_id) DO NOTHING
  RETURNING * INTO v_reg;
  IF FOUND THEN
    v_nueva := true;
  ELSE
    SELECT * INTO v_reg FROM public.emisiones_informe e WHERE e.emitido_por = v_actor AND e.client_request_id = p_client_request_id;
    IF v_reg.novedad_id <> p_novedad_id THEN
      RAISE EXCEPTION 'BIT72: la clave de solicitud ya se uso para otra Novedad' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN jsonb_build_object('id', v_reg.id, 'emitido_at', v_reg.emitido_at, 'nueva', v_nueva);
END $f$;

REVOKE ALL ON FUNCTION public.bit72_firmantes_elegibles(uuid),
  public.bit72_registrar_emision_robo(uuid,uuid,uuid,text,uuid[],timestamptz) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bit72_firmantes_elegibles(uuid),
  public.bit72_registrar_emision_robo(uuid,uuid,uuid,text,uuid[],timestamptz) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
