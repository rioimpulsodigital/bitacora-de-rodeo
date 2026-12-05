-- BIT-38: estado operativo explícito de Pacientes. Aplicar solo en Lab hasta
-- que exista autorización independiente para Producción. No clasifica filas
-- históricas: la ausencia de estado significa «Por confirmar».
BEGIN;

DO $preflight$
BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL
     OR to_regclass('public.paciente_estado') IS NOT NULL
     OR to_regclass('public.paciente_estado_historial') IS NOT NULL
     OR to_regclass('public.novedades_animales') IS NULL
     OR to_regprocedure('public.tiene_acceso_establecimiento(uuid)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='perfiles' AND column_name='activo') THEN
    RAISE EXCEPTION 'BIT-38: esquema, identidad de ejecución o migración previa no compatibles';
  END IF;
END;
$preflight$;

CREATE TABLE public.paciente_estado (
  animal_id uuid PRIMARY KEY REFERENCES public.animales(id),
  vital text NOT NULL CHECK (vital IN ('vivo','fallecido','desconocido')),
  presencia text NOT NULL CHECK (presencia IN ('presente','robado','no_determinada')),
  version integer NOT NULL CHECK (version > 0),
  fecha_efectiva date NOT NULL,
  -- BIT-38-02: procedencia funcional mínima del estado vigente. Acompaña al
  -- Paciente tras un traslado sin abrir el historial del establecimiento de origen.
  ultima_accion text NOT NULL CHECK (ultima_accion IN
    ('verificar_presencia','confirmar_robo','confirmar_fallecimiento','confirmar_retorno','rectificar')),
  actualizado_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((vital = 'fallecido' AND presencia = 'no_determinada')
      OR (vital <> 'fallecido' AND presencia = 'robado')
      OR (vital = 'vivo' AND presencia = 'presente')
      OR (vital = 'vivo' AND presencia = 'no_determinada')
      OR (vital = 'desconocido' AND presencia = 'no_determinada'))
);

CREATE TABLE public.paciente_estado_historial (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  animal_id uuid NOT NULL REFERENCES public.animales(id),
  establecimiento_id uuid NOT NULL REFERENCES public.establecimientos(id),
  version integer NOT NULL,
  accion text NOT NULL CHECK (accion IN
    ('verificar_presencia','confirmar_robo','confirmar_fallecimiento','confirmar_retorno','rectificar')),
  vital_anterior text NOT NULL,
  presencia_anterior text NOT NULL,
  vital_nuevo text NOT NULL,
  presencia_nueva text NOT NULL,
  fecha_efectiva date NOT NULL,
  registrado_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid NOT NULL REFERENCES public.perfiles(id),
  motivo text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 500),
  novedad_id uuid REFERENCES public.novedades_establecimiento(id) ON DELETE SET NULL,
  novedad_referencia_id uuid,
  UNIQUE (animal_id, version)
);
CREATE UNIQUE INDEX paciente_estado_evento_unico
  ON public.paciente_estado_historial(novedad_referencia_id, animal_id, accion)
  WHERE novedad_referencia_id IS NOT NULL;
CREATE INDEX paciente_estado_historial_animal_idx
  ON public.paciente_estado_historial(animal_id, version DESC);

ALTER TABLE public.paciente_estado ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paciente_estado_historial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.paciente_estado, public.paciente_estado_historial
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.paciente_estado, public.paciente_estado_historial TO authenticated;
CREATE POLICY paciente_estado_lectura ON public.paciente_estado FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.animales a WHERE a.id=animal_id
    AND public.tiene_acceso_establecimiento(a.establecimiento_actual_id)));
CREATE POLICY paciente_estado_historial_lectura ON public.paciente_estado_historial FOR SELECT TO authenticated
  USING (public.tiene_acceso_establecimiento(establecimiento_id));

CREATE FUNCTION public.bit38_cambiar_estado(
  p_animal_id uuid, p_establecimiento_id uuid, p_accion text,
  p_nuevo_vital text, p_nueva_presencia text, p_novedad_id uuid,
  p_fecha_efectiva date, p_motivo text, p_version_esperada integer
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_rol text;
  v_est uuid;
  v_estado public.paciente_estado%ROWTYPE;
  v_vital text;
  v_presencia text;
  v_version integer;
  v_tipo text;
  v_fecha date;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Sesión requerida' USING ERRCODE='42501'; END IF;
  SELECT rol INTO v_rol FROM public.perfiles WHERE id=v_actor AND activo=true;
  IF v_rol NOT IN ('ADMINISTRADOR','PROFESIONAL') OR v_rol IS NULL THEN
    RAISE EXCEPTION 'Rol sin permiso para confirmar estado' USING ERRCODE='42501';
  END IF;
  -- BIT-38-04: acceso antes de tocar filas; solo se bloquea un Paciente del establecimiento autorizado.
  IF public.tiene_acceso_establecimiento(p_establecimiento_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Paciente o establecimiento no disponible' USING ERRCODE='42501';
  END IF;
  SELECT establecimiento_actual_id INTO v_est
    FROM public.animales WHERE id=p_animal_id AND establecimiento_actual_id=p_establecimiento_id
    FOR UPDATE;
  -- Revalidación bajo bloqueo: rol, acceso y pertenencia pueden haber cambiado durante la espera.
  IF NOT FOUND OR public.tiene_acceso_establecimiento(v_est) IS DISTINCT FROM true
     OR NOT EXISTS (SELECT 1 FROM public.perfiles WHERE id=v_actor AND activo=true
       AND rol IN ('ADMINISTRADOR','PROFESIONAL')) THEN
    RAISE EXCEPTION 'Paciente o establecimiento no disponible' USING ERRCODE='42501';
  END IF;
  IF p_fecha_efectiva IS NULL OR p_fecha_efectiva > current_date
     OR length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Fecha efectiva o motivo inválido' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_estado FROM public.paciente_estado WHERE animal_id=p_animal_id;
  v_vital := coalesce(v_estado.vital,'desconocido');
  v_presencia := coalesce(v_estado.presencia,'no_determinada');
  v_version := coalesce(v_estado.version,0);
  IF p_version_esperada IS DISTINCT FROM v_version THEN
    RAISE EXCEPTION 'El estado cambió; recargá la ficha antes de confirmar' USING ERRCODE='40001';
  END IF;
  IF p_accion<>'rectificar' AND v_version>0 AND p_fecha_efectiva<v_estado.fecha_efectiva THEN
    RAISE EXCEPTION 'La fecha efectiva antecede el estado vigente' USING ERRCODE='22023';
  END IF;
  IF p_nuevo_vital NOT IN ('vivo','fallecido','desconocido')
     OR p_nueva_presencia NOT IN ('presente','robado','no_determinada')
     OR NOT ((p_nuevo_vital='fallecido' AND p_nueva_presencia='no_determinada')
       OR (p_nuevo_vital<>'fallecido' AND p_nueva_presencia='robado')
       OR (p_nuevo_vital='vivo' AND p_nueva_presencia='presente')
       OR (p_nuevo_vital='vivo' AND p_nueva_presencia='no_determinada')
       OR (p_nuevo_vital='desconocido' AND p_nueva_presencia='no_determinada')) THEN
    RAISE EXCEPTION 'Combinación de estado inválida' USING ERRCODE='22023';
  END IF;
  IF (v_vital,v_presencia)=(p_nuevo_vital,p_nueva_presencia) THEN
    RAISE EXCEPTION 'El Paciente ya tiene ese estado' USING ERRCODE='23505';
  END IF;
  IF p_accion IN ('confirmar_robo','confirmar_fallecimiento') THEN
    SELECT n.tipo,n.fecha INTO v_tipo,v_fecha
      FROM public.novedades_establecimiento n
      JOIN public.novedades_animales na ON na.novedad_id=n.id
      WHERE n.id=p_novedad_id AND na.animal_id=p_animal_id
        AND n.establecimiento_id=v_est AND n.deleted_at IS NULL;
    IF NOT FOUND OR v_tipo IS DISTINCT FROM (CASE p_accion
        WHEN 'confirmar_robo' THEN 'robo' ELSE 'fallecimiento' END)
       OR p_fecha_efectiva < v_fecha THEN
      RAISE EXCEPTION 'Novedad activa vinculada y fecha válida requeridas' USING ERRCODE='22023';
    END IF;
    IF p_accion='confirmar_robo' AND (v_vital='fallecido' OR v_presencia='robado'
       OR p_nuevo_vital IS DISTINCT FROM v_vital OR p_nueva_presencia<>'robado') THEN
      RAISE EXCEPTION 'Robo incompatible con el estado actual' USING ERRCODE='22023';
    END IF;
    -- BIT-38-03: un Robado hallado fallecido se confirma directo, sin retorno previo;
    -- queda sin presencia actual y el Robo se conserva en el historial.
    IF p_accion='confirmar_fallecimiento' AND (v_vital='fallecido'
       OR p_nuevo_vital<>'fallecido' OR p_nueva_presencia<>'no_determinada') THEN
      RAISE EXCEPTION 'Fallecimiento incompatible con el estado actual' USING ERRCODE='22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.paciente_estado_historial h
      WHERE h.novedad_referencia_id=p_novedad_id AND h.animal_id=p_animal_id
        AND h.accion=p_accion) THEN
      RAISE EXCEPTION 'Esta Novedad ya fue confirmada para el Paciente' USING ERRCODE='23505';
    END IF;
  ELSIF p_novedad_id IS NOT NULL THEN
    RAISE EXCEPTION 'Esta acción no admite Novedad' USING ERRCODE='22023';
  ELSIF p_accion='verificar_presencia' THEN
    IF v_version<>0 OR p_nuevo_vital<>'vivo' OR p_nueva_presencia<>'presente' THEN
      RAISE EXCEPTION 'Solo se verifica presencia inicial sin clasificar' USING ERRCODE='22023';
    END IF;
  ELSIF p_accion='confirmar_retorno' THEN
    IF v_presencia<>'robado' OR p_nuevo_vital<>'vivo' OR p_nueva_presencia<>'presente' THEN
      RAISE EXCEPTION 'Retorno requiere Robo confirmado' USING ERRCODE='22023';
    END IF;
  ELSIF p_accion='rectificar' THEN
    -- BIT-38-04: única vuelta a Robado sin Novedad nueva: deshacer el Fallecimiento vigente
    -- cuando ese mismo cambio, hecho en este establecimiento, acredita que antes estaba Robado.
    IF p_nueva_presencia='robado' AND v_presencia<>'robado' THEN
      IF NOT EXISTS (SELECT 1 FROM public.paciente_estado_historial h
        WHERE h.animal_id=p_animal_id AND h.version=v_version AND h.accion='confirmar_fallecimiento'
          AND h.establecimiento_id=v_est AND h.presencia_anterior='robado'
          AND h.vital_anterior=p_nuevo_vital AND p_fecha_efectiva>=h.fecha_efectiva) THEN
        RAISE EXCEPTION 'Robo nuevo requiere Novedad confirmada' USING ERRCODE='22023';
      END IF;
    ELSIF p_nuevo_vital='fallecido' AND v_vital<>'fallecido' THEN
      RAISE EXCEPTION 'Robo o Fallecimiento nuevo requiere Novedad confirmada' USING ERRCODE='22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'Acción no disponible' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.paciente_estado(animal_id,vital,presencia,version,fecha_efectiva,ultima_accion)
    VALUES(p_animal_id,p_nuevo_vital,p_nueva_presencia,v_version+1,p_fecha_efectiva,p_accion)
    ON CONFLICT(animal_id) DO UPDATE SET vital=excluded.vital,
      presencia=excluded.presencia,version=excluded.version,
      fecha_efectiva=excluded.fecha_efectiva,ultima_accion=excluded.ultima_accion,
      actualizado_at=now();
  INSERT INTO public.paciente_estado_historial
    (animal_id,establecimiento_id,version,accion,vital_anterior,presencia_anterior,
     vital_nuevo,presencia_nueva,fecha_efectiva,actor_id,motivo,novedad_id,novedad_referencia_id)
    VALUES(p_animal_id,v_est,v_version+1,p_accion,v_vital,v_presencia,
      p_nuevo_vital,p_nueva_presencia,p_fecha_efectiva,v_actor,btrim(p_motivo),
      p_novedad_id,p_novedad_id);
  RETURN v_version+1;
END;
$function$;
REVOKE ALL ON FUNCTION public.bit38_cambiar_estado(uuid,uuid,text,text,text,uuid,date,text,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bit38_cambiar_estado(uuid,uuid,text,text,text,uuid,date,text,integer)
  TO authenticated;

CREATE FUNCTION public.bit38_confirmar_evento(
  p_novedad_id uuid, p_establecimiento_id uuid, p_animales uuid[],
  p_versiones integer[], p_fecha_efectiva date, p_motivo text
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $function$
DECLARE
  v_tipo text;
  v_i integer;
  v_vital text;
  v_bloqueados integer;
BEGIN
  -- BIT-38-04: sesión, rol y acceso antes de leer la Novedad o bloquear Pacientes.
  IF auth.uid() IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.perfiles WHERE id=auth.uid() AND activo=true
       AND rol IN ('ADMINISTRADOR','PROFESIONAL'))
     OR public.tiene_acceso_establecimiento(p_establecimiento_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Paciente o establecimiento no disponible' USING ERRCODE='42501';
  END IF;
  IF coalesce(array_length(p_animales,1),0)=0
     OR array_length(p_animales,1)>100
     OR array_length(p_animales,1) IS DISTINCT FROM array_length(p_versiones,1)
     OR array_position(p_animales,NULL) IS NOT NULL
     OR (SELECT count(DISTINCT x) FROM unnest(p_animales) x)<>array_length(p_animales,1) THEN
    RAISE EXCEPTION 'Selección de Pacientes inválida' USING ERRCODE='22023';
  END IF;
  IF (SELECT count(*) FROM public.animales WHERE id=ANY(p_animales)
        AND establecimiento_actual_id=p_establecimiento_id)<>array_length(p_animales,1) THEN
    RAISE EXCEPTION 'Paciente o establecimiento no disponible' USING ERRCODE='42501';
  END IF;
  SELECT tipo INTO v_tipo FROM public.novedades_establecimiento
    WHERE id=p_novedad_id AND establecimiento_id=p_establecimiento_id
      AND deleted_at IS NULL;
  IF v_tipo NOT IN ('robo','fallecimiento') OR v_tipo IS NULL THEN
    RAISE EXCEPTION 'Novedad no disponible para confirmar' USING ERRCODE='22023';
  END IF;
  -- Orden fijo de bloqueos para dos confirmaciones concurrentes; solo filas del establecimiento.
  SELECT count(*) INTO v_bloqueados FROM (SELECT id FROM public.animales
    WHERE id=ANY(p_animales) AND establecimiento_actual_id=p_establecimiento_id
    ORDER BY id FOR UPDATE) b;
  IF v_bloqueados<>array_length(p_animales,1) THEN
    RAISE EXCEPTION 'Paciente o establecimiento no disponible' USING ERRCODE='42501';
  END IF;
  FOR v_i IN 1..array_length(p_animales,1) LOOP
    IF v_tipo='robo' THEN
      SELECT coalesce(e.vital,'desconocido') INTO v_vital
        FROM public.animales a LEFT JOIN public.paciente_estado e ON e.animal_id=a.id
        WHERE a.id=p_animales[v_i];
    ELSE
      v_vital := 'fallecido';
    END IF;
    PERFORM public.bit38_cambiar_estado(p_animales[v_i],p_establecimiento_id,
      CASE v_tipo WHEN 'robo' THEN 'confirmar_robo' ELSE 'confirmar_fallecimiento' END,
      v_vital,CASE v_tipo WHEN 'robo' THEN 'robado' ELSE 'no_determinada' END,
      p_novedad_id,p_fecha_efectiva,p_motivo,p_versiones[v_i]);
  END LOOP;
  RETURN array_length(p_animales,1);
END;
$function$;
REVOKE ALL ON FUNCTION public.bit38_confirmar_evento(uuid,uuid,uuid[],integer[],date,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.bit38_confirmar_evento(uuid,uuid,uuid[],integer[],date,text)
  TO authenticated;
COMMIT;
