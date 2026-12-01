-- BIT-56-52 contingencia (SQL): retira solo las 2 funciones agregadas. Sin efecto sobre datos, sesiones, perfiles ni auditoria.
-- ATENCION: ejecutar SOLO despues de neutralizar la reactivacion en el backend (REACTIVACION_HABILITADA=0 en la funcion
-- admin-usuarios). Volver al handler anterior a BIT-56-52 NO es neutro: su 'activar' levanta el bloqueo SIN revocar sesiones.
-- Con el handler nuevo y sin estas funciones, 'activar' falla cerrado (500 revocacion_fallida): tampoco reactiva de forma insegura.
BEGIN;
DROP FUNCTION IF EXISTS public.bit75_revocar_sesiones(uuid);
DROP FUNCTION IF EXISTS public.bit75_sesiones_estado(uuid);
COMMIT;
