-- BIT-38 — REVERSIÓN. PROPUESTA: no autorizada en Producción.
-- Ejecutor: rol postgres sin JWT, una transacción. Retirar antes el frontend BIT-38.
-- GUARDA: si ya hay estados o cambios confirmados, ABORTA sin mutar. En ese caso la
-- contingencia es volver al frontend anterior (ignora estas tablas) y, si hace falta
-- impedir nuevos cambios, la CONTENCIÓN reversible del final.
BEGIN;
DO $g$ BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'BIT-38 rollback: ejecutar como postgres sin JWT';
  END IF;
  IF to_regclass('public.paciente_estado') IS NULL OR to_regclass('public.paciente_estado_historial') IS NULL THEN
    RAISE EXCEPTION 'BIT-38 rollback: no hay nada que revertir';
  END IF;
  LOCK TABLE public.paciente_estado, public.paciente_estado_historial IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.paciente_estado) OR EXISTS (SELECT 1 FROM public.paciente_estado_historial) THEN
    RAISE EXCEPTION 'BIT-38 rollback: hay estados confirmados; conservar datos y revertir solo frontend';
  END IF;
END $g$;
DROP FUNCTION public.bit38_confirmar_evento(uuid,uuid,uuid[],integer[],date,text);
DROP FUNCTION public.bit38_cambiar_estado(uuid,uuid,text,text,text,uuid,date,text,integer);
DROP TABLE public.paciente_estado_historial;
DROP TABLE public.paciente_estado;
COMMIT;

-- CONTENCIÓN (opcional, conserva datos y lectura):
-- REVOKE EXECUTE ON FUNCTION public.bit38_confirmar_evento(uuid,uuid,uuid[],integer[],date,text) FROM authenticated;
-- REVOKE EXECUTE ON FUNCTION public.bit38_cambiar_estado(uuid,uuid,text,text,text,uuid,date,text,integer) FROM authenticated;
-- Para restituir: los mismos dos objetos con GRANT EXECUTE ... TO authenticated.
