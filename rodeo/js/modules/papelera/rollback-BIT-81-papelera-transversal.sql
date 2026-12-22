-- BIT-81 — REVERSIÓN de migration-BIT-81-papelera-transversal.sql
-- Requiere autorización. Una sola transacción.
--
-- SEGURIDAD DE DATOS: se niega a continuar si hay registros en la Papelera de Pacientes, Lotes, Visitas u
-- Observaciones (borrar las columnas los haría reaparecer como activos, o perder su marca). Restauralos o
-- eliminalos definitivamente desde la aplicación antes de revertir.
-- Las eliminaciones definitivas ya realizadas NO son reversibles por esta reversión (solo un respaldo las recupera).
-- Restablece restore_novedad / hard_delete_novedad a la definición de BIT-48 (migration-BIT-48-papelera-novedades.sql).
-- Si solo falla el comportamiento de la aplicación, la primera contingencia es volver al despliegue anterior del
-- frontend: la base migrada es compatible con él.

BEGIN;

DO $pre$
DECLARE v_t text; v_n bigint;
BEGIN
  FOREACH v_t IN ARRAY ARRAY['animales','lotes','visitas','observaciones_campo'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=v_t AND column_name='deleted_at') THEN
      EXECUTE format('SELECT count(*) FROM public.%I WHERE deleted_at IS NOT NULL', v_t) INTO v_n;
      IF v_n > 0 THEN
        RAISE EXCEPTION 'BIT-81 rollback: % registro(s) en la Papelera de %. Restauralos o eliminalos antes de revertir.', v_n, v_t;
      END IF;
    END IF;
  END LOOP;
END
$pre$;

DROP TRIGGER IF EXISTS bit81_vinculo_eliminado   ON public.atenciones_clinicas;
DROP TRIGGER IF EXISTS bit81_vinculo_eliminado   ON public.novedades_animales;
DROP TRIGGER IF EXISTS bit81_vinculo_eliminado   ON public.novedades_establecimiento;
DROP TRIGGER IF EXISTS bit81_vinculo_eliminado   ON public.observaciones_campo;
DROP TRIGGER IF EXISTS bit81_vinculo_eliminado   ON public.lotes_animales;
DROP TRIGGER IF EXISTS bit81_vinculo_eliminado   ON public.visitas;
DROP TRIGGER IF EXISTS bit81_vinculo_eliminado   ON public.paciente_estado;
DROP TRIGGER IF EXISTS bit81_novedad_estado_guard ON public.novedades_establecimiento;
DROP TRIGGER IF EXISTS bit81_proteger_papelera   ON public.animales;
DROP TRIGGER IF EXISTS bit81_proteger_papelera   ON public.lotes;
DROP TRIGGER IF EXISTS bit81_proteger_papelera   ON public.visitas;
DROP TRIGGER IF EXISTS bit81_proteger_papelera   ON public.observaciones_campo;
DROP TRIGGER IF EXISTS bit81_proteger_papelera   ON public.novedades_establecimiento;

DROP POLICY IF EXISTS bit81_excluir_eliminados ON public.animales;
DROP POLICY IF EXISTS bit81_excluir_eliminados ON public.lotes;
DROP POLICY IF EXISTS bit81_excluir_eliminados ON public.visitas;
DROP POLICY IF EXISTS bit81_excluir_eliminados ON public.observaciones_campo;

DROP FUNCTION IF EXISTS public.listar_observaciones_papelera(uuid);
DROP FUNCTION IF EXISTS public.hard_delete_observacion(uuid);
DROP FUNCTION IF EXISTS public.restore_observacion(uuid);
DROP FUNCTION IF EXISTS public.soft_delete_observacion(uuid);
DROP FUNCTION IF EXISTS public.listar_visitas_papelera(uuid);
DROP FUNCTION IF EXISTS public.hard_delete_visita(uuid);
DROP FUNCTION IF EXISTS public.restore_visita(uuid);
DROP FUNCTION IF EXISTS public.soft_delete_visita(uuid);
DROP FUNCTION IF EXISTS public.listar_lotes_papelera(uuid);
DROP FUNCTION IF EXISTS public.hard_delete_lote(uuid);
DROP FUNCTION IF EXISTS public.restore_lote(uuid);
DROP FUNCTION IF EXISTS public.soft_delete_lote(uuid);
DROP FUNCTION IF EXISTS public.listar_animales_papelera(uuid);
DROP FUNCTION IF EXISTS public.hard_delete_animal(uuid, boolean);
DROP FUNCTION IF EXISTS public.restore_animal(uuid);
DROP FUNCTION IF EXISTS public.soft_delete_animal(uuid);

ALTER TABLE public.animales            DROP COLUMN IF EXISTS deleted_by, DROP COLUMN IF EXISTS deleted_at;
ALTER TABLE public.lotes               DROP COLUMN IF EXISTS deleted_by, DROP COLUMN IF EXISTS deleted_at;
ALTER TABLE public.visitas             DROP COLUMN IF EXISTS deleted_by, DROP COLUMN IF EXISTS deleted_at;
ALTER TABLE public.observaciones_campo DROP COLUMN IF EXISTS deleted_by, DROP COLUMN IF EXISTS deleted_at;

DROP FUNCTION IF EXISTS public.bit81_bloqueos_visita(uuid, boolean);
DROP FUNCTION IF EXISTS public.bit81_bloqueos_lote(uuid, boolean);
DROP FUNCTION IF EXISTS public.bit81_bloqueos_animal(uuid, boolean);
DROP FUNCTION IF EXISTS public.bit81_texto_bloqueos(jsonb);
DROP FUNCTION IF EXISTS public.bit81_contar(text, text, uuid, boolean);
DROP FUNCTION IF EXISTS public.bit81_bloquear_vinculo_eliminado();
DROP FUNCTION IF EXISTS public.bit81_novedad_estado_guard();
DROP FUNCTION IF EXISTS public.bit81_proteger_papelera();

-- restore_novedad / hard_delete_novedad vuelven a la definición de BIT-48 (antes de depender de bit81_exigir_rol).
CREATE OR REPLACE FUNCTION public.restore_novedad(p_novedad_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_rows integer;
BEGIN
  IF NOT is_admin() THEN
    RAISE EXCEPTION 'Solo ADMINISTRADOR puede restaurar novedades.' USING ERRCODE = '42501';
  END IF;
  UPDATE novedades_establecimiento
     SET deleted_at = NULL, deleted_by = NULL, updated_at = now(), updated_by = auth.uid()
   WHERE id = p_novedad_id AND deleted_at IS NOT NULL AND tiene_acceso_establecimiento(establecimiento_id);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'Novedad no encontrada, no está en la Papelera, o sin acceso.' USING ERRCODE = '22023';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.hard_delete_novedad(p_novedad_id uuid, p_confirmar_adjuntos boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_establecimiento uuid; v_deleted_at timestamptz; v_adjuntos integer;
BEGIN
  IF NOT is_admin() THEN
    RAISE EXCEPTION 'Solo ADMINISTRADOR puede eliminar definitivamente novedades.' USING ERRCODE = '42501';
  END IF;
  SELECT n.establecimiento_id, n.deleted_at INTO v_establecimiento, v_deleted_at
    FROM novedades_establecimiento n WHERE n.id = p_novedad_id FOR UPDATE;
  IF NOT FOUND OR NOT tiene_acceso_establecimiento(v_establecimiento) THEN
    RAISE EXCEPTION 'Novedad no encontrada o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_deleted_at IS NULL THEN
    RAISE EXCEPTION 'Solo se puede eliminar definitivamente una novedad que ya está en la Papelera.' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_adjuntos FROM novedades_adjuntos a WHERE a.novedad_id = p_novedad_id;
  IF v_adjuntos > 0 AND NOT COALESCE(p_confirmar_adjuntos, false) THEN
    RAISE EXCEPTION 'La novedad tiene % adjunto(s) que se eliminarían en cascada. Confirmá explícitamente para continuar.', v_adjuntos
      USING ERRCODE = '22023';
  END IF;
  DELETE FROM novedades_establecimiento WHERE id = p_novedad_id AND deleted_at IS NOT NULL;
END;
$function$;

DROP FUNCTION IF EXISTS public.bit81_exigir_rol(text[]);

COMMIT;
