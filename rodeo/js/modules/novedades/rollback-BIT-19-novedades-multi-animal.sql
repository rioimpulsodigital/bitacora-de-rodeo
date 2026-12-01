-- BIT-19 — REVERSION de la migracion de Novedades multi-animal. PROPUESTA: NO AUTORIZADA en Produccion.
-- Ejecutor: editor SQL sin JWT (rol postgres), UNA transaccion, solo con autorizacion expresa y separada.
--
-- QUE HACE: guarda una COPIA de los vinculos (public.bit19_respaldo_vinculos) y elimina todo lo que agrego BIT-19
-- (triggers, funciones, policies, tabla puente, indice y columna client_request_id).
-- QUE CONSERVA: todas las Novedades, incluidas las de tipo robo/fallecimiento, y su columna animal_id (espejo del PRIMER
-- Paciente). Lo unico que deja de existir en la base viva son los Pacientes ADICIONALES al primero, que quedan en el respaldo.
-- ANTES DE EJECUTAR: la aplicacion nueva (formulario multi-Paciente) debe estar retirada o ser compatible; con la base
-- revertida, la version anterior del frontend funciona sin cambios porque solo usa animal_id.
-- REAPLICAR: volver a correr la migracion; el backfill recrea un vinculo por animal_id. Para recuperar los Pacientes
-- adicionales: SECCION B (insertar desde el respaldo).

BEGIN;
DO $g$ BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'BIT-19 rollback: ejecutar como postgres sin JWT'; END IF;
  IF to_regclass('public.novedades_animales') IS NULL THEN RAISE EXCEPTION 'BIT-19 rollback: no hay nada que revertir'; END IF;
  IF to_regclass('public.bit19_respaldo_vinculos') IS NOT NULL THEN RAISE EXCEPTION 'BIT-19 rollback: ya existe el respaldo; revisarlo antes de repetir'; END IF;
END $g$;

CREATE TABLE public.bit19_respaldo_vinculos AS TABLE public.novedades_animales;
REVOKE ALL ON public.bit19_respaldo_vinculos FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER bit19_robo_requiere_pacientes_del ON public.novedades_animales;
DROP TRIGGER bit19_robo_requiere_pacientes ON public.novedades_establecimiento;
DROP TRIGGER bit19_novedad_legacy_sync ON public.novedades_establecimiento;
DROP TABLE public.novedades_animales;   -- elimina tambien sus triggers, indices y policies
DROP FUNCTION public.crear_novedad_multi(uuid,date,time,text,text,numeric,uuid,uuid,uuid[],uuid);
DROP FUNCTION public.actualizar_novedad_multi(uuid,date,time,text,text,numeric,uuid,uuid,uuid[]);
DROP FUNCTION public.bit19_vinculo_validar();
DROP FUNCTION public.bit19_vinculo_sincronizar();
DROP FUNCTION public.bit19_novedad_legacy_sync();
DROP FUNCTION public.bit19_exigir_pacientes_robo();
DROP INDEX public.novedades_client_request_uk;
ALTER TABLE public.novedades_establecimiento DROP COLUMN client_request_id;

DO $v$ BEGIN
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
-- COMMIT;
-- (El respaldo se elimina solo con instruccion expresa: DROP TABLE public.bit19_respaldo_vinculos;)
