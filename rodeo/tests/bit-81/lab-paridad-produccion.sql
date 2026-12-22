-- BIT-81 — SOLO LABORATORIO. Acerca el Lab al estado productivo que la migración BIT-81 supone:
-- BIT-48 aplicada (funciones + cierre de DELETE), policies y trigger de novedades con deleted_at (texto real de
-- Producción, BIT-48 complementación §2 y §5), y columnas de BIT-63 (created_by) y observaciones_campo.lote_id.
-- Idempotente. NO es una migración y NO se ejecuta en Producción.
BEGIN;
ALTER TABLE public.observaciones_campo ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id);
ALTER TABLE public.observaciones_campo ADD COLUMN IF NOT EXISTS lote_id uuid REFERENCES public.lotes(id);
ALTER TABLE public.visitas ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id);
-- Columnas de Visitas que la interfaz consulta y que el Lab reducido no tiene (nullable, sin restricciones).
ALTER TABLE public.visitas ADD COLUMN IF NOT EXISTS notas text, ADD COLUMN IF NOT EXISTS jornada_id uuid, ADD COLUMN IF NOT EXISTS alcance text, ADD COLUMN IF NOT EXISTS categoria text, ADD COLUMN IF NOT EXISTS acciones_realizadas text;

CREATE OR REPLACE FUNCTION public.novedades_set_updated_by() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  NEW.updated_by = auth.uid();
  NEW.updated_at = now();
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM perfiles WHERE id = auth.uid() AND rol = 'ADMINISTRADOR') THEN
      RAISE EXCEPTION 'Solo ADMINISTRADOR puede eliminar novedades';
    END IF;
    NEW.deleted_by = auth.uid();
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS novedades_updated_by_trigger ON public.novedades_establecimiento;
CREATE TRIGGER novedades_updated_by_trigger BEFORE UPDATE ON public.novedades_establecimiento
  FOR EACH ROW EXECUTE FUNCTION public.novedades_set_updated_by();

DROP POLICY IF EXISTS novedades_update ON public.novedades_establecimiento;
CREATE POLICY novedades_update ON public.novedades_establecimiento FOR UPDATE
  USING (tiene_acceso_establecimiento(establecimiento_id) AND (deleted_at IS NULL) AND ((created_by = auth.uid()) OR (get_mi_rol() IN ('PROFESIONAL','ADMINISTRADOR'))))
  WITH CHECK (tiene_acceso_establecimiento(establecimiento_id) AND ( ((deleted_at IS NULL) AND ((created_by = auth.uid()) OR (get_mi_rol() IN ('PROFESIONAL','ADMINISTRADOR')))) OR ((deleted_at IS NOT NULL) AND (get_mi_rol() = 'ADMINISTRADOR')) ));

CREATE OR REPLACE FUNCTION public.soft_delete_novedad(novedad_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Solo ADMINISTRADOR puede eliminar novedades' USING ERRCODE = '42501'; END IF;
  UPDATE novedades_establecimiento SET deleted_at = now()
   WHERE id = novedad_id AND deleted_at IS NULL AND tiene_acceso_establecimiento(establecimiento_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Novedad no encontrada o sin acceso'; END IF;
END $f$;
REVOKE ALL ON FUNCTION public.soft_delete_novedad(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soft_delete_novedad(uuid) TO authenticated;
COMMIT;

-- Observaciones: la interfaz consulta sujeto_tipo (BIT-63); el Lab reducido no la tiene.
ALTER TABLE public.observaciones_campo ADD COLUMN IF NOT EXISTS sujeto_tipo text;
