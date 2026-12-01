-- BIT-19 — REVERSION de la migracion de Novedades multi-animal. PROPUESTA: NO AUTORIZADA en Produccion.
-- Ejecutor: editor SQL sin JWT (rol postgres), UNA transaccion, solo con autorizacion expresa y separada.
--
-- GUARDA: si existen Robo/Fallecimiento, vinculos multiples, causas o claves de reintento, ABORTA antes de mutar.
-- En ese caso conservar el CHECK de ocho tipos, tabla puente y datos; la contingencia parcial es revertir solo frontend.
-- QUE HACE solo sin datos nuevos: respalda los vinculos, elimina objetos BIT-19 y restituye el CHECK validado de seis tipos con su LITERAL ORIGINAL (se verifica byte a byte).
-- QUE CONSERVA: todas las Novedades historicas y su animal_id. Los respaldos quedan hasta instruccion expresa.
-- ANTES DE EJECUTAR: la aplicacion nueva (formulario multi-Paciente) debe estar retirada o ser compatible; con la base
-- revertida, la version anterior del frontend funciona sin cambios porque solo usa animal_id.
-- REAPLICAR: volver a correr la migracion; el backfill recrea un vinculo por animal_id. Para recuperar los Pacientes
-- adicionales: SECCION B (insertar desde el respaldo).

BEGIN;
DO $g$ BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'BIT-19 rollback: ejecutar como postgres sin JWT'; END IF;
  IF to_regclass('public.novedades_animales') IS NULL THEN RAISE EXCEPTION 'BIT-19 rollback: no hay nada que revertir'; END IF;
  IF to_regclass('public.bit19_respaldo_vinculos') IS NOT NULL OR to_regclass('public.bit19_respaldo_novedades') IS NOT NULL THEN RAISE EXCEPTION 'BIT-19 rollback: ya existe el respaldo; revisarlo antes de repetir'; END IF;
  IF EXISTS (SELECT 1 FROM public.novedades_establecimiento WHERE tipo IN ('robo','fallecimiento'))
     OR EXISTS (SELECT 1 FROM public.novedades_animales GROUP BY novedad_id HAVING count(*) > 1)
     OR EXISTS (SELECT 1 FROM public.novedades_establecimiento WHERE causa IS NOT NULL OR client_request_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.novedades_animales WHERE causa IS NOT NULL) THEN
    RAISE EXCEPTION 'BIT-19 rollback: datos nuevos presentes; conservar CHECK de ocho tipos y tabla puente, revertir solo frontend; otra decision requerida';
  END IF;
END $g$;

CREATE TABLE public.bit19_respaldo_vinculos AS TABLE public.novedades_animales;
REVOKE ALL ON public.bit19_respaldo_vinculos FROM PUBLIC, anon, authenticated, service_role;
-- La causa del hecho y las claves de reintento viven en columnas de novedades_establecimiento que se eliminan: se respaldan.
CREATE TABLE public.bit19_respaldo_novedades AS
  SELECT id, causa, client_request_id FROM public.novedades_establecimiento WHERE causa IS NOT NULL OR client_request_id IS NOT NULL;
REVOKE ALL ON public.bit19_respaldo_novedades FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER bit19_evento_requiere_pacientes_del ON public.novedades_animales;
DROP TRIGGER bit19_evento_requiere_pacientes ON public.novedades_establecimiento;
DROP TRIGGER bit19_novedad_legacy_sync ON public.novedades_establecimiento;
DROP TABLE public.novedades_animales;   -- elimina tambien sus triggers, indices y policies
DROP FUNCTION public.crear_novedad_multi(uuid,date,time,text,text,numeric,uuid,uuid,uuid[],uuid,text,jsonb);
DROP FUNCTION public.actualizar_novedad_multi(uuid,date,time,text,text,numeric,uuid,uuid,uuid[],text,jsonb);
DROP FUNCTION public.bit19_validar_causas(text,uuid[],text,jsonb);
DROP FUNCTION public.bit19_vinculo_validar();
DROP FUNCTION public.bit19_vinculo_sincronizar();
DROP FUNCTION public.bit19_novedad_legacy_sync();
DROP FUNCTION public.bit19_exigir_pacientes_evento();
DROP INDEX public.novedades_client_request_uk;
ALTER TABLE public.novedades_establecimiento DROP COLUMN client_request_id;
ALTER TABLE public.novedades_establecimiento DROP COLUMN causa;   -- (su CHECK se elimina con la columna)
-- Solo se llega aqui si no hay eventos ni datos nuevos que requieran los ocho tipos.
DO $c$
BEGIN
  IF (SELECT regexp_replace(lower(pg_get_constraintdef(c.oid)), '::text|[[:space:]()]', '', 'g')
        FROM pg_constraint c WHERE c.conrelid='public.novedades_establecimiento'::regclass
          AND c.conname='novedades_establecimiento_tipo_check' AND c.contype='c' AND c.convalidated)
      IS DISTINCT FROM 'checktipo=anyarray[''clima'',''infraestructura'',''movimiento'',''productivo'',''trabajo'',''otro'',''robo'',''fallecimiento'']' THEN
    RAISE EXCEPTION 'BIT-19 rollback: CHECK de ocho tipos distinto; conservar sin cambios';
  END IF;
END $c$;
ALTER TABLE public.novedades_establecimiento DROP CONSTRAINT novedades_establecimiento_tipo_check;
ALTER TABLE public.novedades_establecimiento ADD CONSTRAINT novedades_establecimiento_tipo_check
  CHECK (tipo = ANY (ARRAY['clima'::text,'infraestructura'::text,'movimiento'::text,'productivo'::text,'trabajo'::text,'otro'::text]));

DO $v$ BEGIN
  IF (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.conrelid='public.novedades_establecimiento'::regclass
        AND c.conname='novedades_establecimiento_tipo_check' AND c.contype='c' AND c.convalidated)
     IS DISTINCT FROM 'CHECK ((tipo = ANY (ARRAY[''clima''::text, ''infraestructura''::text, ''movimiento''::text, ''productivo''::text, ''trabajo''::text, ''otro''::text])))' THEN
    RAISE EXCEPTION 'BIT-19 rollback: el CHECK restituido no coincide con el literal original'; END IF;
  IF to_regclass('public.novedades_animales') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE 'bit19%')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace AND (proname LIKE 'bit19%' OR proname IN ('crear_novedad_multi','actualizar_novedad_multi')))
  THEN RAISE EXCEPTION 'BIT-19 rollback: quedaron objetos'; END IF;
  IF (SELECT count(*) FROM public.bit19_respaldo_vinculos) = 0 AND EXISTS (SELECT 1 FROM public.novedades_establecimiento WHERE animal_id IS NOT NULL) THEN
    RAISE EXCEPTION 'BIT-19 rollback: respaldo vacio'; END IF;
END $v$;
COMMIT;

-- ═══ SECCION B (opcional, tras REAPLICAR la migracion) — recuperar los Pacientes adicionales desde el respaldo ═══
-- BEGIN;
-- ALTER TABLE public.novedades_animales DISABLE TRIGGER bit19_vinculo_validar;   -- conserva orden y autoria originales
-- INSERT INTO public.novedades_animales (novedad_id, animal_id, establecimiento_id, orden, created_by, created_at)
--   SELECT r.novedad_id, r.animal_id, r.establecimiento_id, r.orden, r.created_by, r.created_at
--     FROM public.bit19_respaldo_vinculos r
--    WHERE EXISTS (SELECT 1 FROM public.novedades_establecimiento n WHERE n.id = r.novedad_id)
--      AND NOT EXISTS (SELECT 1 FROM public.novedades_animales v WHERE v.novedad_id = r.novedad_id AND v.animal_id = r.animal_id)
--      AND r.orden > 1;
-- ALTER TABLE public.novedades_animales ENABLE TRIGGER bit19_vinculo_validar;
-- -- Causas: por Paciente (vinculos ya presentes) y del hecho (columna recreada por la migracion).
-- UPDATE public.novedades_animales v SET causa = r.causa FROM public.bit19_respaldo_vinculos r
--  WHERE v.novedad_id = r.novedad_id AND v.animal_id = r.animal_id AND r.causa IS NOT NULL AND v.causa IS DISTINCT FROM r.causa;
-- UPDATE public.novedades_establecimiento n SET causa = r.causa FROM public.bit19_respaldo_novedades r WHERE n.id = r.id AND r.causa IS NOT NULL;
-- COMMIT;
-- (Los respaldos se eliminan solo con instruccion expresa: DROP TABLE public.bit19_respaldo_vinculos, public.bit19_respaldo_novedades;)
