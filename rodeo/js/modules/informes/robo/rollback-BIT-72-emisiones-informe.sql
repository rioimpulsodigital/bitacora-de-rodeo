-- BIT-72 — ROLLBACK. Revertir PRIMERO el frontend. Una sola transaccion.
-- Aborta SIN MUTAR si ya hay emisiones registradas: la traza no se descarta de forma automatica. En ese caso la
-- contingencia es revertir solo el frontend y conservar la base (la tabla y las funciones son inertes sin pantalla).
BEGIN;
DO $g$
BEGIN
  IF current_user <> 'postgres' OR auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'BIT-72 rollback: ejecutar como postgres sin JWT'; END IF;
  IF to_regclass('public.emisiones_informe') IS NULL THEN RAISE EXCEPTION 'BIT-72 rollback: nada que revertir'; END IF;
  LOCK TABLE public.emisiones_informe IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.emisiones_informe) THEN
    RAISE EXCEPTION 'BIT-72 rollback: hay emisiones registradas; no se descarta la traza (revertir solo el frontend)';
  END IF;
END $g$;
DROP FUNCTION public.bit72_registrar_emision_robo(uuid,uuid,uuid,text,uuid[],timestamptz);
DROP FUNCTION public.bit72_firmantes_elegibles(uuid);
DROP TABLE public.emisiones_informe;
NOTIFY pgrst, 'reload schema';
COMMIT;
