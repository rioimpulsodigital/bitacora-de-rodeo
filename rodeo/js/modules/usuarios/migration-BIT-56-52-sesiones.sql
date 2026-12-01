-- BIT-56-52 — Revocacion segura de sesiones/refresh tokens ANTES de reactivar una cuenta (version consolidada).
-- PAQUETE PARA REVISION. Validado solo en Laboratorio. NO aplicado en Produccion. Aditiva: 2 funciones, sin tablas, sin triggers,
-- sin cambios de RLS ni de privilegios de tablas. Una sola transaccion. Requiere BIT-75-01 (tabla usuarios_auditoria) ya aplicada.
--
-- Por que (medido en Lab, GoTrue 2.198): el bloqueo de Auth (ban) impide RENOVAR un refresh token mientras dura, pero no lo revoca:
-- al levantar el bloqueo, el refresh token anterior vuelve a emitir tokens nuevos. La API admin de Auth no tiene endpoint
-- de sesiones por usuario (404) y el cierre global exige el JWT vigente de la propia persona. Borrar auth.sessions (cascada a
-- auth.refresh_tokens) es la via determinista disponible para el administrador. NO se usa cambio de contrasena.
--
-- Limite que la revocacion NO resuelve: un JWT de acceso ya emitido sigue aceptado por la Data API hasta su vencimiento aunque su
-- sesion se haya borrado. Por eso el servidor impone ademas una ventana de espera. Desde el instante en que el bloqueo esta
-- EFECTIVO, Auth no puede emitir JWT nuevos para la cuenta; la ventana se cuenta desde ese instante (ancla), NO desde la ultima
-- emision visible (que se pierde si las sesiones se borraron). El ancla se acredita asi, en orden:
--   a) bloqueo_auditado: ultimo 'desactivar' con resultado 'ok' (el servidor lo registra DESPUES de que Auth confirmo el bloqueo)
--      posterior a la ultima reactivacion completa;
--   b) bloqueo_observado: primera fila 'activar'/'denegado' con motivo 'bloqueo_sin_evidencia', que el servidor registra al aplicar el
--      bloqueo ella misma (cuenta inactiva sin bloqueo) o al encontrar la cuenta bloqueada sin auditoria previa (bloqueo hecho fuera del
--      sistema): sin evidencia, la espera parte de la primera comprobacion.
-- bloqueo_desde (banned_until - 876000h) y ultima_emision solo pueden EXTENDER la ventana (maximo), nunca acortarla ni anclarla.
BEGIN;

DO $pre$ BEGIN
  IF to_regclass('public.usuarios_auditoria') IS NULL THEN RAISE EXCEPTION 'BIT-56-52: falta BIT-75-01 (usuarios_auditoria)'; END IF;
  IF to_regprocedure('public.bit75_sesiones_estado(uuid)') IS NOT NULL OR to_regprocedure('public.bit75_revocar_sesiones(uuid)') IS NOT NULL
  THEN RAISE EXCEPTION 'BIT-56-52: funciones ya existentes (migracion ya aplicada)'; END IF;
END $pre$;

-- Estado de sesiones de una cuenta (solo lectura). Todas las horas son del reloj de la base (ahora).
CREATE FUNCTION public.bit75_sesiones_estado(p_usuario uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
  WITH u AS (
    SELECT id, banned_until, last_sign_in_at FROM auth.users WHERE id = p_usuario AND deleted_at IS NULL
  ), corte AS (  -- ultima reactivacion COMPLETA ('parcial' = perfil activo pero bloqueo no levantado: la evidencia sigue vigente)
    SELECT coalesce(max(a.creado_en), '-infinity'::timestamptz) AS t
    FROM public.usuarios_auditoria a WHERE a.destino_id = p_usuario AND a.accion = 'activar' AND a.resultado = 'ok'
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM u) THEN jsonb_build_object('existe', false) ELSE jsonb_build_object(
    'existe', true,
    'ahora', now(),
    'bloqueado', (SELECT banned_until IS NOT NULL AND banned_until > now() FROM u),
    'sesiones', (SELECT count(*) FROM auth.sessions s WHERE s.user_id = p_usuario),
    'tokens', (SELECT count(*) FROM auth.refresh_tokens r WHERE r.user_id = p_usuario::text),
    'ultima_emision', (SELECT greatest(
        (SELECT last_sign_in_at FROM u),
        (SELECT max(greatest(s.created_at, s.updated_at, s.refreshed_at)) FROM auth.sessions s WHERE s.user_id = p_usuario),
        (SELECT max(greatest(r.created_at, r.updated_at)) FROM auth.refresh_tokens r WHERE r.user_id = p_usuario::text))),
    'bloqueo_desde', (SELECT CASE WHEN banned_until > now() AND banned_until - interval '876000 hours' <= now() + interval '1 minute'
                                  THEN banned_until - interval '876000 hours' END FROM u),
    'bloqueo_auditado', (SELECT max(a.creado_en) FROM public.usuarios_auditoria a, corte
                         WHERE a.destino_id = p_usuario AND a.accion = 'desactivar' AND a.resultado = 'ok' AND a.creado_en > corte.t),
    'bloqueo_observado', (SELECT min(a.creado_en) FROM public.usuarios_auditoria a, corte
                          WHERE a.destino_id = p_usuario AND a.accion = 'activar' AND a.resultado = 'denegado'
                            AND a.detalle->>'motivo' = 'bloqueo_sin_evidencia' AND a.creado_en > corte.t)
  ) END
$f$;

-- Revoca TODAS las sesiones y refresh tokens de UNA cuenta. Falla cerrado: solo si la cuenta existe en Auth, tiene perfil y esta
-- BLOQUEADA (asi no puede usarse contra una cuenta activa ni cerrar sesiones ajenas). Serializa por cuenta (bloqueo consultivo)
-- y revalida el bloqueo dentro de la misma transaccion. No toca datos, perfiles, vinculos ni credenciales.
CREATE FUNCTION public.bit75_revocar_sesiones(p_usuario uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_ses int; v_tok int; v_huerf int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('bit75_sesiones:' || p_usuario::text));
  IF NOT EXISTS (SELECT 1 FROM public.perfiles p WHERE p.id = p_usuario) THEN
    RAISE EXCEPTION 'BIT75: la cuenta no tiene perfil' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_usuario AND u.deleted_at IS NULL AND u.banned_until IS NOT NULL AND u.banned_until > now()) THEN
    RAISE EXCEPTION 'BIT75: la cuenta no existe o no esta bloqueada en Auth' USING ERRCODE = 'P0001';
  END IF;
  SELECT count(*) INTO v_tok FROM auth.refresh_tokens r WHERE r.user_id = p_usuario::text;
  DELETE FROM auth.sessions WHERE user_id = p_usuario;               -- cascada a auth.refresh_tokens (FK ON DELETE CASCADE)
  GET DIAGNOSTICS v_ses = ROW_COUNT;
  DELETE FROM auth.refresh_tokens WHERE user_id = p_usuario::text;   -- tokens sin sesion (heredados), si los hubiera
  GET DIAGNOSTICS v_huerf = ROW_COUNT;
  RETURN jsonb_build_object('sesiones_revocadas', v_ses, 'tokens_revocados', v_tok, 'tokens_huerfanos', v_huerf);
END
$f$;

REVOKE ALL ON FUNCTION public.bit75_sesiones_estado(uuid), public.bit75_revocar_sesiones(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bit75_sesiones_estado(uuid), public.bit75_revocar_sesiones(uuid) TO service_role;

COMMIT;
