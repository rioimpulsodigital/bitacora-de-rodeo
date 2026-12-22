-- BIT-81 — REVERSIÓN de migration-BIT-81-papelera-transversal.sql
-- Requiere autorización. Una sola transacción.
--
-- SEGURIDAD DE DATOS: se niega a continuar si hay registros en la Papelera de Pacientes, Lotes, Visitas u
-- Observaciones (borrar las columnas los haría reaparecer como activos, o perder su marca). Restauralos o
-- eliminalos definitivamente desde la aplicación antes de revertir.
-- Las eliminaciones definitivas ya realizadas NO son reversibles por esta reversión (solo un respaldo las recupera).
-- BASELINE EXACTA (BIT-81 — 03): restaura, desde public.bit81_baseline (guardada por la migración dentro de su transacción),
-- las policies DELETE que se quitaron, los privilegios DELETE/TRUNCATE que se revocaron y la definición y los permisos de
-- restore_novedad / hard_delete_novedad tal como estaban antes. Si public.bit81_baseline no existe, el rollback se niega a
-- continuar (no reconstruye nada "de memoria"); la segunda vía es el export de definiciones del procedimiento de respaldo.
-- Si solo falla el comportamiento de la aplicación, la primera contingencia es volver al despliegue anterior del
-- frontend: la base migrada es compatible con él.

BEGIN;

DO $pre$
DECLARE v_t text; v_n bigint;
BEGIN
  IF to_regclass('public.bit81_baseline') IS NULL THEN
    RAISE EXCEPTION 'BIT-81 rollback: falta public.bit81_baseline. No se puede restaurar la baseline exacta. Detenerse y reportar.';
  END IF;
  IF (SELECT count(*) FROM public.bit81_baseline WHERE tipo = 'funcion') <> 2 THEN
    RAISE EXCEPTION 'BIT-81 rollback: la baseline de funciones está incompleta. Detenerse y reportar.';
  END IF;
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

DROP POLICY IF EXISTS bit81_fotos_delete_restrictiva ON storage.objects;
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

DROP FUNCTION IF EXISTS public.bit81_foto_referenciada(text);
DROP FUNCTION IF EXISTS public.bit81_bloqueos_visita(uuid, boolean);
DROP FUNCTION IF EXISTS public.bit81_bloqueos_lote(uuid, boolean);
DROP FUNCTION IF EXISTS public.bit81_bloqueos_animal(uuid, boolean);
DROP FUNCTION IF EXISTS public.bit81_texto_bloqueos(jsonb);
DROP FUNCTION IF EXISTS public.bit81_contar(text, text, uuid, boolean);
DROP FUNCTION IF EXISTS public.bit81_bloquear_vinculo_eliminado();
DROP FUNCTION IF EXISTS public.bit81_novedad_estado_guard();
DROP FUNCTION IF EXISTS public.bit81_proteger_papelera();

-- Baseline exacta: policies DELETE, privilegios y funciones de Novedades, en el orden en que se guardaron.
-- (Las funciones de Novedades vuelven a su definición previa antes de eliminar bit81_exigir_rol, que la versión de BIT-81 usaba.)
DO $restaurar$
DECLARE r record;
BEGIN
  FOR r IN SELECT b.sentencia FROM public.bit81_baseline b ORDER BY b.orden LOOP
    EXECUTE r.sentencia;
  END LOOP;
END
$restaurar$;

DROP FUNCTION IF EXISTS public.bit81_exigir_rol(text[]);
DROP TABLE public.bit81_baseline;

COMMIT;
