-- BIT-81 — Papelera transversal: Pacientes (Catastro), Lotes, Visitas y Observaciones + refuerzos de Novedades
-- ESTADO: PREPARADA PARA LABORATORIO (revisión BIT-81 — 05). NO APLICADA EN PRODUCCIÓN. Requiere autorización expresa de liberación.
-- Ejecutar como postgres en el editor SQL, DESPUÉS de correr preflight-BIT-81-papelera.sql sin ningún STOP.
-- Una sola transacción: si algo no coincide con lo esperado, aborta sin dejar cambios.
--
-- ─── QUÉ HACE ────────────────────────────────────────────────────────────
-- Reutiliza el patrón de BIT-35/48/49 (funciones específicas por entidad, SECURITY DEFINER, actor y fecha
-- seteados por el servidor, eliminación definitiva solo desde la Papelera y solo ADMINISTRADOR activo).
--  1. animales, lotes, visitas, observaciones_campo: columnas deleted_at / deleted_by (nulables).
--  2. Por entidad: soft_delete_*, restore_*, hard_delete_*, listar_*_papelera (16 funciones).
--  3. Novedades: restore_novedad / hard_delete_novedad se reemplazan (misma firma) agregando bloqueo por
--     historial de estado del Paciente; trigger que impide enviar a la Papelera una Novedad que sostiene un
--     cambio de estado (robo / fallecimiento).
--  4. Escritura directa de deleted_at / deleted_by desde el cliente: bloqueada por trigger en las 5 tablas
--     (solo las funciones de la Papelera pueden escribirlas; el cliente conectado como authenticated, no).
--  5. Exclusión en el servidor: una policy RESTRICTIVA de SELECT (deleted_at IS NULL) sobre las 4 tablas nuevas.
--     Es aditiva: no reemplaza ninguna policy productiva, se compone con ellas por AND.
--  6. Invariante "ningún registro activo apunta a uno de la Papelera": enviar a la Papelera se bloquea si hay
--     dependientes activos, y vincular o restaurar un dependiente contra un padre en la Papelera se rechaza.
--     Por eso la policy restrictiva no deja en blanco nombres de documentos históricos.
--  7. BIT-81 — 03: se CIERRA el DELETE directo (policies DELETE + privilegios DELETE/TRUNCATE de anon y authenticated) sobre
--     animales, lotes, visitas, observaciones_campo y novedades_establecimiento. Solo las funciones SECURITY DEFINER de la
--     Papelera pueden borrar esas filas, y solo ADMINISTRADOR desde la Papelera. lotes_animales conserva su DELETE: es la
--     desvinculación legítima de un Paciente de un Lote (tabla de unión), no la eliminación de un registro.
--  8. BIT-81 — 03: los historiales del Paciente (animales_tutores_historial, animales_ubicaciones_historial) bloquean tanto el
--     envío a la Papelera como la eliminación definitiva, con motivo visible. No se borra ni se fusiona historia.
--  9a. BIT-81 — 03 (hallazgo propio de las pruebas por API): las policies de Storage que protegen la foto ("no referenciado") consultan
--     animales con el rol del usuario; la exclusión de eliminados las hace ver un paciente en la Papelera como "sin foto" y
--     permitirían retirar su archivo. Se agrega una policy RESTRICTIVE de DELETE sobre storage.objects (mismo patrón que
--     bit56_fotos_delete_restrictiva) que consulta, con una función SECURITY DEFINER, si ALGÚN paciente (activo o en la Papelera)
--     referencia el archivo. Es aditiva: no modifica ninguna policy existente de Storage.
--  9. BIT-81 — 03: el estado PREVIO exacto de lo que esta migración quita o reemplaza (policies DELETE, privilegios, definición y
--     permisos de restore_novedad / hard_delete_novedad) se guarda dentro de la misma transacción en public.bit81_baseline;
--     el rollback lo restaura sentencia por sentencia (baseline exacta, no una reconstrucción desde texto del repositorio).
-- 10. BIT-81 — 05 (H1): un registro en la Papelera no puede cambiar de establecimiento. Lo garantiza el mismo trigger
--     bit81_proteger_papelera (guardia existente, sin reescribir bit70_trasladar_paciente): bit70_trasladar_paciente es SECURITY DEFINER
--     y lee la fila sin RLS, así que trasladaba un Paciente de la Papelera de un establecimiento a la de otro. Los traslados de registros
--     activos y la restauración no se afectan.
-- No toca policies de SELECT/INSERT/UPDATE existentes, datos, ni Atenciones Clínicas (la anulación clínica de BIT-35 no se modifica).
--
-- ─── DECISIONES ──────────────────────────────────────────────────────────
-- * Enviar a la Papelera: Pacientes, Lotes y Visitas → ADMINISTRADOR y PROFESIONAL; Observaciones → además su
--   autor; Novedades → solo ADMINISTRADOR (regla vigente de BIT-48). Restaurar, ver la Papelera y eliminar
--   definitivamente: solo ADMINISTRADOR activo, con acceso al establecimiento del registro.
-- * Eliminación definitiva bloqueada ante cualquier fila relacionada (activa o en la Papelera). La única baja
--   automática es la membresía de lote del propio Paciente (tabla de unión), y exige confirmación explícita.
-- * Sin cascadas indiscriminadas, sin fusión de Pacientes. Un Paciente con Atenciones Clínicas nunca sale.
-- * Los helpers bit81_* usan SQL dinámico SOLO con nombres de tabla constantes escritos en este archivo; no se
--   exponen al cliente (EXECUTE revocado) ni reciben nombres de tabla del cliente.
-- * No se elimina el archivo de foto del Paciente en Storage (SQL no puede hacerlo de forma segura): la función
--   devuelve {foto_path, foto_compartida}. Si OTRO Paciente referencia la misma foto, foto_path es NULL y foto_compartida es true:
--   la aplicación no intenta retirar nada. Si no, intenta retirarla y, si Storage no la retira, lo informa de forma explícita.
-- * Service role (Edge / BIT-75-02) no es un rol de aplicación y no se modifica.

BEGIN;

-- ── 0. PRECONDICIONES (aborta si el esquema no es el esperado) ─────────────
DO $pre$
DECLARE
  v_t text;
  v_ref text;
  v_conocidas text[] := ARRAY[
    'animales<-atenciones_clinicas.animal_id','animales<-lotes_animales.animal_id','animales<-novedades_animales.animal_id',
    'animales<-novedades_establecimiento.animal_id','animales<-observaciones_campo.animal_id',
    'animales<-paciente_estado.animal_id','animales<-paciente_estado_historial.animal_id',
    'animales<-animales_tutores_historial.animal_id','animales<-animales_ubicaciones_historial.animal_id',
    'lotes<-atenciones_clinicas.lote_id','lotes<-lotes_animales.lote_id','lotes<-novedades_establecimiento.lote_id',
    'lotes<-observaciones_campo.lote_id','lotes<-visitas.lote_id',
    'visitas<-atenciones_clinicas.visita_id','visitas<-novedades_establecimiento.visita_id',
    'visitas<-observaciones_campo.visita_id'];
BEGIN
  FOREACH v_t IN ARRAY ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento',
    'novedades_animales','lotes_animales','atenciones_clinicas','paciente_estado','paciente_estado_historial','perfiles'] LOOP
    IF to_regclass('public.' || v_t) IS NULL THEN
      RAISE EXCEPTION 'BIT-81: falta la tabla public.%. Detenerse y reportar.', v_t;
    END IF;
  END LOOP;
  FOREACH v_t IN ARRAY ARRAY['is_admin()','get_mi_rol()','tiene_acceso_establecimiento(uuid)'] LOOP
    IF to_regprocedure('public.' || v_t) IS NULL THEN
      RAISE EXCEPTION 'BIT-81: falta la función public.%. Detenerse y reportar.', v_t;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
                 AND table_name='novedades_establecimiento' AND column_name='deleted_at') THEN
    RAISE EXCEPTION 'BIT-81: novedades_establecimiento no tiene deleted_at (BIT-48 no aplicada).';
  END IF;
  IF to_regprocedure('public.hard_delete_novedad(uuid,boolean)') IS NULL OR to_regprocedure('public.restore_novedad(uuid)') IS NULL THEN
    RAISE EXCEPTION 'BIT-81: faltan restore_novedad / hard_delete_novedad (BIT-48 no aplicada).';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
             AND table_name IN ('animales','lotes','visitas','observaciones_campo') AND column_name IN ('deleted_at','deleted_by')) THEN
    RAISE EXCEPTION 'BIT-81: ya existen deleted_at/deleted_by en alguna tabla destino. No reaplicar sin revisar.';
  END IF;
  IF to_regclass('storage.objects') IS NULL THEN
    RAISE EXCEPTION 'BIT-81: falta storage.objects (la protección de fotos no se puede instalar). Detenerse y reportar.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='bit81_fotos_delete_restrictiva') THEN
    RAISE EXCEPTION 'BIT-81: ya existe la policy bit81_fotos_delete_restrictiva en storage.objects. No reaplicar sin revisar.';
  END IF;
  IF to_regclass('public.bit81_baseline') IS NOT NULL THEN
    RAISE EXCEPTION 'BIT-81: ya existe public.bit81_baseline (¿migración aplicada, total o parcialmente?). No reaplicar sin revisar.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND cmd='ALL'
             AND tablename IN ('animales','lotes','visitas','observaciones_campo','novedades_establecimiento')) THEN
    RAISE EXCEPTION 'BIT-81: hay una policy FOR ALL en una tabla de la Papelera; el cierre del DELETE exige revisarla. Detenerse y reportar.';
  END IF;
  -- Los historiales del Paciente (si existen) deben exponer animal_id: la regla de bloqueo depende de esa columna.
  FOREACH v_t IN ARRAY ARRAY['animales_tutores_historial','animales_ubicaciones_historial'] LOOP
    IF to_regclass('public.' || v_t) IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=v_t AND column_name='animal_id') THEN
      RAISE EXCEPTION 'BIT-81: public.% existe pero no tiene animal_id. Detenerse y reportar.', v_t;
    END IF;
  END LOOP;
  -- Toda FK que apunte a una tabla destino debe estar contemplada: una dependencia desconocida no se ignora.
  FOR v_ref IN
    SELECT c.confrelid::regclass::text || '<-' || c.conrelid::regclass::text || '.' || a.attname
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.contype = 'f' AND c.confrelid IN ('public.animales'::regclass, 'public.lotes'::regclass,
           'public.visitas'::regclass, 'public.observaciones_campo'::regclass)
  LOOP
    v_ref := replace(v_ref, 'public.', '');
    IF NOT (v_ref = ANY (v_conocidas)) THEN
      RAISE EXCEPTION 'BIT-81: FK no contemplada hacia una tabla de la Papelera: %. Detenerse y reportar.', v_ref;
    END IF;
  END LOOP;
END
$pre$;

-- ── 0b. BASELINE: estado previo exacto de lo que esta migración quita o reemplaza ─────────────────────────
-- Se guarda ANTES de cualquier cambio, en la misma transacción. Sin acceso para roles de aplicación (RLS sin policies + REVOKE).
-- El rollback lo ejecuta en orden. Conservar esta tabla hasta que Dirección autorice el cierre de BIT-81.
CREATE TABLE public.bit81_baseline (
  orden integer PRIMARY KEY, tipo text NOT NULL, objeto text NOT NULL, sentencia text NOT NULL);
ALTER TABLE public.bit81_baseline ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bit81_baseline FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.bit81_baseline IS 'BIT-81: estado previo (policies DELETE, privilegios y funciones de Novedades) para el rollback exacto. No es de aplicación.';

DO $snap$
DECLARE
  r record; g record; v_n integer := 0; v_firma text;
  v_tablas text[] := ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento'];
BEGIN
  -- Policies DELETE que se van a quitar.
  FOR r IN SELECT p.tablename, p.policyname, p.permissive, p.roles, p.qual, p.with_check
             FROM pg_policies p WHERE p.schemaname = 'public' AND p.cmd = 'DELETE' AND p.tablename = ANY (v_tablas)
            ORDER BY p.tablename, p.policyname LOOP
    v_n := v_n + 1;
    INSERT INTO public.bit81_baseline VALUES (v_n, 'policy', r.tablename || '.' || r.policyname,
      format('CREATE POLICY %I ON public.%I AS %s FOR DELETE TO %s%s%s', r.policyname, r.tablename, r.permissive,
        (SELECT string_agg(CASE WHEN x = 'public' THEN 'PUBLIC' ELSE quote_ident(x) END, ', ') FROM unnest(r.roles) AS x),
        CASE WHEN r.qual IS NOT NULL THEN ' USING (' || r.qual || ')' ELSE '' END,
        CASE WHEN r.with_check IS NOT NULL THEN ' WITH CHECK (' || r.with_check || ')' ELSE '' END));
  END LOOP;
  -- Privilegios DELETE / TRUNCATE explícitos (ACL real de cada tabla) que se van a revocar.
  FOR r IN SELECT c.relname AS tabla, a.privilege_type AS priv, a.is_grantable AS gr,
                  CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END AS quien
             FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
            WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (v_tablas)
              AND a.privilege_type IN ('DELETE', 'TRUNCATE')
              AND (a.grantee = 0 OR pg_get_userbyid(a.grantee) IN ('anon', 'authenticated'))
            ORDER BY c.relname, a.privilege_type, 4 LOOP
    v_n := v_n + 1;
    INSERT INTO public.bit81_baseline VALUES (v_n, 'grant', r.tabla || ':' || r.priv || ':' || r.quien,
      format('GRANT %s ON public.%I TO %s%s', r.priv, r.tabla, r.quien, CASE WHEN r.gr THEN ' WITH GRANT OPTION' ELSE '' END));
  END LOOP;
  -- Definición y permisos de EXECUTE de las dos funciones de Novedades que se reemplazan.
  FOR r IN SELECT p.oid, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS firma
             FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('restore_novedad', 'hard_delete_novedad')
            ORDER BY 2 LOOP
    v_n := v_n + 1;
    INSERT INTO public.bit81_baseline VALUES (v_n, 'funcion', r.firma, pg_get_functiondef(r.oid));
    v_n := v_n + 1;
    INSERT INTO public.bit81_baseline VALUES (v_n, 'funcion_acl', r.firma,
      format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', r.firma));
    FOR g IN SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END AS quien, a.is_grantable AS gr
               FROM pg_proc p2 CROSS JOIN LATERAL aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a
              WHERE p2.oid = r.oid AND a.privilege_type = 'EXECUTE'
                AND (a.grantee = 0 OR pg_get_userbyid(a.grantee) IN ('anon', 'authenticated'))
              ORDER BY 1 LOOP
      v_n := v_n + 1;
      INSERT INTO public.bit81_baseline VALUES (v_n, 'funcion_acl', r.firma || ':' || g.quien,
        format('GRANT EXECUTE ON FUNCTION public.%s TO %s%s', r.firma, g.quien, CASE WHEN g.gr THEN ' WITH GRANT OPTION' ELSE '' END));
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.bit81_baseline WHERE tipo = 'funcion' AND objeto LIKE 'restore_novedad%')
     OR NOT EXISTS (SELECT 1 FROM public.bit81_baseline WHERE tipo = 'funcion' AND objeto LIKE 'hard_delete_novedad%') THEN
    RAISE EXCEPTION 'BIT-81: no se pudo guardar la baseline de las funciones de Novedades. Detenerse y reportar.';
  END IF;
END
$snap$;

-- ── 1. COLUMNAS ───────────────────────────────────────────────────────────
ALTER TABLE public.animales            ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid REFERENCES auth.users(id);
ALTER TABLE public.lotes               ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid REFERENCES auth.users(id);
ALTER TABLE public.visitas             ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid REFERENCES auth.users(id);
ALTER TABLE public.observaciones_campo ADD COLUMN deleted_at timestamptz, ADD COLUMN deleted_by uuid REFERENCES auth.users(id);

CREATE INDEX animales_papelera_idx            ON public.animales (establecimiento_actual_id, deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX lotes_papelera_idx               ON public.lotes (establecimiento_id, deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX visitas_papelera_idx             ON public.visitas (establecimiento_id, deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX observaciones_campo_papelera_idx ON public.observaciones_campo (establecimiento_id, deleted_at) WHERE deleted_at IS NOT NULL;

-- ── 2. HELPERS INTERNOS (no se exponen al cliente) ────────────────────────
-- 2.1 Exige perfil activo con uno de los roles; devuelve auth.uid().
CREATE OR REPLACE FUNCTION public.bit81_exigir_rol(p_roles text[])
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_rol text;
BEGIN
  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.id = auth.uid() AND p.activo;
  IF v_rol IS NULL OR NOT (v_rol = ANY (p_roles)) THEN
    RAISE EXCEPTION 'No tenés permiso para realizar esta acción.' USING ERRCODE = '42501';
  END IF;
  RETURN auth.uid();
END $f$;

-- 2.2 Cuenta filas relacionadas. Tolera columnas ausentes (devuelve 0): el preflight exige las conocidas.
CREATE OR REPLACE FUNCTION public.bit81_contar(p_tabla text, p_columna text, p_id uuid, p_solo_activos boolean DEFAULT false)
RETURNS bigint LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_rel regclass; v_n bigint; v_filtro text := '';
BEGIN
  v_rel := to_regclass(format('public.%I', p_tabla));
  IF v_rel IS NULL THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = v_rel AND attname = p_columna AND NOT attisdropped) THEN RETURN 0; END IF;
  IF p_solo_activos AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = v_rel AND attname = 'deleted_at' AND NOT attisdropped) THEN
    v_filtro := ' AND deleted_at IS NULL';
  END IF;
  EXECUTE format('SELECT count(*) FROM %s WHERE %I = $1%s', v_rel, p_columna, v_filtro) INTO v_n USING p_id;
  RETURN v_n;
END $f$;

-- 2.3 Texto legible de un objeto de bloqueos {clave: cantidad}.
CREATE OR REPLACE FUNCTION public.bit81_texto_bloqueos(p jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $f$
  SELECT string_agg(v.value || ' ' || CASE v.key
      WHEN 'atenciones' THEN 'atención(es) clínica(s)' WHEN 'novedades' THEN 'novedad(es)'
      WHEN 'observaciones' THEN 'observación(es)' WHEN 'visitas' THEN 'visita(s)'
      WHEN 'pacientes' THEN 'paciente(s) asignado(s)' WHEN 'membresias_historicas' THEN 'asignación(es) histórica(s) de paciente'
      WHEN 'estado' THEN 'registro(s) de estado del paciente (robo / fallecimiento)'
      WHEN 'historial_tutores' THEN 'registro(s) de historial de tutores'
      WHEN 'historial_ubicaciones' THEN 'registro(s) de historial de ubicación o traslado' ELSE v.key END, ', ')
  FROM jsonb_each_text(coalesce(p, '{}'::jsonb)) AS v
$f$;

-- 2.4 Bloqueos por entidad. p_definitivo = false: dependientes ACTIVOS que impiden enviar a la Papelera.
--     p_definitivo = true: CUALQUIER fila relacionada (activa o en la Papelera) que impide borrar de verdad.
CREATE OR REPLACE FUNCTION public.bit81_bloqueos_animal(p_id uuid, p_definitivo boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'atenciones',    NULLIF(public.bit81_contar('atenciones_clinicas', 'animal_id', p_id), 0),
    'novedades',     NULLIF((SELECT count(DISTINCT n.id) FROM public.novedades_establecimiento n
                              WHERE (n.animal_id = p_id OR EXISTS (SELECT 1 FROM public.novedades_animales na WHERE na.novedad_id = n.id AND na.animal_id = p_id))
                                AND (p_definitivo OR n.deleted_at IS NULL)), 0),
    'observaciones', NULLIF(public.bit81_contar('observaciones_campo', 'animal_id', p_id, NOT p_definitivo), 0),
    'estado',        NULLIF(public.bit81_contar('paciente_estado_historial', 'animal_id', p_id)
                          + public.bit81_contar('paciente_estado', 'animal_id', p_id), 0),
    -- Historiales del Paciente (BIT-81 — 03): historia que no se borra ni se fusiona. Bloquean envío y eliminación definitiva.
    'historial_tutores',      NULLIF(public.bit81_contar('animales_tutores_historial', 'animal_id', p_id), 0),
    'historial_ubicaciones',  NULLIF(public.bit81_contar('animales_ubicaciones_historial', 'animal_id', p_id), 0)))
$f$;

CREATE OR REPLACE FUNCTION public.bit81_bloqueos_lote(p_id uuid, p_definitivo boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'pacientes',             NULLIF((SELECT count(*) FROM public.lotes_animales la WHERE la.lote_id = p_id AND la.fecha_fin IS NULL), 0),
    'membresias_historicas', CASE WHEN p_definitivo THEN NULLIF((SELECT count(*) FROM public.lotes_animales la WHERE la.lote_id = p_id AND la.fecha_fin IS NOT NULL), 0) END,
    'atenciones',            NULLIF(public.bit81_contar('atenciones_clinicas', 'lote_id', p_id), 0),
    'visitas',               NULLIF(public.bit81_contar('visitas', 'lote_id', p_id, NOT p_definitivo), 0),
    'novedades',             NULLIF(public.bit81_contar('novedades_establecimiento', 'lote_id', p_id, NOT p_definitivo), 0),
    'observaciones',         NULLIF(public.bit81_contar('observaciones_campo', 'lote_id', p_id, NOT p_definitivo), 0)))
$f$;

CREATE OR REPLACE FUNCTION public.bit81_bloqueos_visita(p_id uuid, p_definitivo boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'atenciones',    NULLIF(public.bit81_contar('atenciones_clinicas', 'visita_id', p_id), 0),
    'novedades',     NULLIF(public.bit81_contar('novedades_establecimiento', 'visita_id', p_id, NOT p_definitivo), 0),
    'observaciones', NULLIF(public.bit81_contar('observaciones_campo', 'visita_id', p_id, NOT p_definitivo), 0)))
$f$;

REVOKE ALL ON FUNCTION public.bit81_exigir_rol(text[]), public.bit81_contar(text, text, uuid, boolean),
  public.bit81_texto_bloqueos(jsonb), public.bit81_bloqueos_animal(uuid, boolean),
  public.bit81_bloqueos_lote(uuid, boolean), public.bit81_bloqueos_visita(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- ── 3. TRIGGERS DE PROTECCIÓN ─────────────────────────────────────────────
-- 3.1 deleted_at / deleted_by solo los escriben las funciones de la Papelera (current_user = dueño de la función).
CREATE OR REPLACE FUNCTION public.bit81_proteger_papelera()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  -- BIT-81 — 05 (H1): un registro que está en la Papelera NO cambia de establecimiento, sea cual sea el rol o la función que lo intente
  -- (incluidas las SECURITY DEFINER existentes, p. ej. bit70_trasladar_paciente, que leen la fila sin pasar por RLS).
  -- Restaurar solo limpia deleted_at/deleted_by (nunca toca el establecimiento), así que la restauración no se ve afectada;
  -- el traslado de un registro activo tampoco (OLD.deleted_at es NULL).
  IF TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT NULL
     AND ((to_jsonb(NEW) -> 'establecimiento_actual_id') IS DISTINCT FROM (to_jsonb(OLD) -> 'establecimiento_actual_id')
          OR (to_jsonb(NEW) -> 'establecimiento_id') IS DISTINCT FROM (to_jsonb(OLD) -> 'establecimiento_id')) THEN
    RAISE EXCEPTION 'El registro está en la Papelera: no se puede trasladar. Restauralo primero.' USING ERRCODE = '22023';
  END IF;
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' AND (NEW.deleted_at IS NOT NULL OR NEW.deleted_by IS NOT NULL) THEN
      RAISE EXCEPTION 'Un registro no puede crearse en la Papelera.' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by) THEN
      RAISE EXCEPTION 'La Papelera solo se administra con sus funciones.' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $f$;

-- 3.2 Un registro activo no puede apuntar a otro que está en la Papelera (alta, cambio de vínculo o restauración).
CREATE OR REPLACE FUNCTION public.bit81_bloquear_vinculo_eliminado()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE
  i integer := 0; v_col text; v_padre text; v_del timestamptz;
  v_nuevo jsonb := to_jsonb(NEW); v_viejo jsonb; v_restaura boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_viejo := to_jsonb(OLD);
    v_restaura := (v_viejo ->> 'deleted_at') IS NOT NULL AND (v_nuevo ->> 'deleted_at') IS NULL;
  END IF;
  WHILE i < TG_NARGS LOOP
    v_col := TG_ARGV[i]; v_padre := TG_ARGV[i + 1]; i := i + 2;
    IF (v_nuevo ->> v_col) IS NULL THEN CONTINUE; END IF;
    IF TG_OP = 'UPDATE' AND NOT v_restaura AND (v_viejo ->> v_col) IS NOT DISTINCT FROM (v_nuevo ->> v_col) THEN CONTINUE; END IF;
    EXECUTE format('SELECT deleted_at FROM public.%I WHERE id = $1 FOR SHARE', v_padre) INTO v_del USING (v_nuevo ->> v_col)::uuid;
    IF v_del IS NOT NULL THEN
      RAISE EXCEPTION 'Está vinculado a un registro (%) que está en la Papelera. Restauralo primero.', v_padre USING ERRCODE = '22023';
    END IF;
  END LOOP;
  RETURN NEW;
END $f$;

-- 3.3 Una Novedad que sostiene un cambio de estado del Paciente no puede ir a la Papelera.
CREATE OR REPLACE FUNCTION public.bit81_novedad_estado_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL AND EXISTS (
       SELECT 1 FROM public.paciente_estado_historial h WHERE h.novedad_id = NEW.id OR h.novedad_referencia_id = NEW.id) THEN
    RAISE EXCEPTION 'La novedad respalda un cambio de estado de un paciente (robo / fallecimiento) y no puede enviarse a la Papelera.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $f$;

CREATE TRIGGER bit81_proteger_papelera BEFORE INSERT OR UPDATE ON public.animales            FOR EACH ROW EXECUTE FUNCTION public.bit81_proteger_papelera();
CREATE TRIGGER bit81_proteger_papelera BEFORE INSERT OR UPDATE ON public.lotes               FOR EACH ROW EXECUTE FUNCTION public.bit81_proteger_papelera();
CREATE TRIGGER bit81_proteger_papelera BEFORE INSERT OR UPDATE ON public.visitas             FOR EACH ROW EXECUTE FUNCTION public.bit81_proteger_papelera();
CREATE TRIGGER bit81_proteger_papelera BEFORE INSERT OR UPDATE ON public.observaciones_campo FOR EACH ROW EXECUTE FUNCTION public.bit81_proteger_papelera();
CREATE TRIGGER bit81_proteger_papelera BEFORE INSERT OR UPDATE ON public.novedades_establecimiento FOR EACH ROW EXECUTE FUNCTION public.bit81_proteger_papelera();

CREATE TRIGGER bit81_vinculo_eliminado BEFORE INSERT OR UPDATE ON public.atenciones_clinicas
  FOR EACH ROW EXECUTE FUNCTION public.bit81_bloquear_vinculo_eliminado('animal_id', 'animales', 'lote_id', 'lotes', 'visita_id', 'visitas');
CREATE TRIGGER bit81_vinculo_eliminado BEFORE INSERT OR UPDATE ON public.novedades_animales
  FOR EACH ROW EXECUTE FUNCTION public.bit81_bloquear_vinculo_eliminado('animal_id', 'animales');
CREATE TRIGGER bit81_vinculo_eliminado BEFORE INSERT OR UPDATE ON public.novedades_establecimiento
  FOR EACH ROW EXECUTE FUNCTION public.bit81_bloquear_vinculo_eliminado('animal_id', 'animales', 'lote_id', 'lotes', 'visita_id', 'visitas');
CREATE TRIGGER bit81_vinculo_eliminado BEFORE INSERT OR UPDATE ON public.observaciones_campo
  FOR EACH ROW EXECUTE FUNCTION public.bit81_bloquear_vinculo_eliminado('animal_id', 'animales', 'visita_id', 'visitas', 'lote_id', 'lotes');
CREATE TRIGGER bit81_vinculo_eliminado BEFORE INSERT OR UPDATE ON public.lotes_animales
  FOR EACH ROW EXECUTE FUNCTION public.bit81_bloquear_vinculo_eliminado('animal_id', 'animales', 'lote_id', 'lotes');
CREATE TRIGGER bit81_vinculo_eliminado BEFORE INSERT OR UPDATE ON public.visitas
  FOR EACH ROW EXECUTE FUNCTION public.bit81_bloquear_vinculo_eliminado('lote_id', 'lotes');
CREATE TRIGGER bit81_vinculo_eliminado BEFORE INSERT OR UPDATE ON public.paciente_estado
  FOR EACH ROW EXECUTE FUNCTION public.bit81_bloquear_vinculo_eliminado('animal_id', 'animales');
CREATE TRIGGER bit81_novedad_estado_guard BEFORE UPDATE ON public.novedades_establecimiento
  FOR EACH ROW EXECUTE FUNCTION public.bit81_novedad_estado_guard();

-- ── 4. EXCLUSIÓN EN EL SERVIDOR (policies RESTRICTIVAS, aditivas) ──────────
CREATE POLICY bit81_excluir_eliminados ON public.animales            AS RESTRICTIVE FOR SELECT TO authenticated USING (deleted_at IS NULL);
CREATE POLICY bit81_excluir_eliminados ON public.lotes               AS RESTRICTIVE FOR SELECT TO authenticated USING (deleted_at IS NULL);
CREATE POLICY bit81_excluir_eliminados ON public.visitas             AS RESTRICTIVE FOR SELECT TO authenticated USING (deleted_at IS NULL);
CREATE POLICY bit81_excluir_eliminados ON public.observaciones_campo AS RESTRICTIVE FOR SELECT TO authenticated USING (deleted_at IS NULL);

-- ── 4b. CIERRE DEL DELETE DIRECTO (BIT-81 — 03) ───────────────────────────
-- Antes: lotes_delete / visitas_delete (ADMINISTRADOR o PROFESIONAL) y observaciones_campo_delete (is_admin()) permitían borrar
-- de forma definitiva por la API sin pasar por la Papelera; animales y novedades_establecimiento conservaban el privilegio.
-- Ahora ningún rol de aplicación (anon, authenticated, ni ADMINISTRADOR) borra esas filas: solo las funciones SECURITY DEFINER
-- de la Papelera (ejecutan como su dueño). lotes_animales NO se toca (desvinculación legítima Paciente ↔ Lote).
DO $cierre$
DECLARE r record; v_t text;
BEGIN
  FOR r IN SELECT p.tablename, p.policyname FROM pg_policies p
            WHERE p.schemaname = 'public' AND p.cmd = 'DELETE'
              AND p.tablename IN ('animales','lotes','visitas','observaciones_campo','novedades_establecimiento') LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
  FOREACH v_t IN ARRAY ARRAY['animales','lotes','visitas','observaciones_campo','novedades_establecimiento'] LOOP
    EXECUTE format('REVOKE DELETE, TRUNCATE ON public.%I FROM PUBLIC, anon, authenticated', v_t);
  END LOOP;
END
$cierre$;

-- ── 4c. STORAGE: la foto de un paciente en la Papelera sigue protegida (BIT-81 — 03) ───────────────────
-- true si algún paciente (activo o en la Papelera) referencia la ruta, o si quien pregunta no tiene acceso al establecimiento de la
-- carpeta (ante la duda, "referenciada": se deniega el retiro). Se evalúa con los derechos del dueño, sin RLS.
CREATE OR REPLACE FUNCTION public.bit81_foto_referenciada(p_name text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  IF p_name IS NULL OR NOT public.tiene_acceso_establecimiento((split_part(p_name, '/', 1))::uuid) THEN RETURN true; END IF;
  RETURN EXISTS (SELECT 1 FROM public.animales a WHERE a.foto_path = p_name);
EXCEPTION WHEN invalid_text_representation THEN
  RETURN true;
END $f$;
REVOKE ALL ON FUNCTION public.bit81_foto_referenciada(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bit81_foto_referenciada(text) TO authenticated;

CREATE POLICY bit81_fotos_delete_restrictiva ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'paciente-fotos' OR NOT public.bit81_foto_referenciada(name));

-- ── 5. PACIENTES (animales / Catastro) ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.soft_delete_animal(p_animal_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz; v_bloq jsonb;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR', 'PROFESIONAL']);
  SELECT a.establecimiento_actual_id, a.deleted_at INTO v_est, v_del FROM public.animales a WHERE a.id = p_animal_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Paciente no encontrado o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NOT NULL THEN RAISE EXCEPTION 'El paciente ya está en la Papelera.' USING ERRCODE = '22023'; END IF;
  v_bloq := public.bit81_bloqueos_animal(p_animal_id, false);
  IF v_bloq <> '{}'::jsonb THEN
    RAISE EXCEPTION 'No se puede enviar a la Papelera: el paciente tiene %.', public.bit81_texto_bloqueos(v_bloq) USING ERRCODE = '22023';
  END IF;
  UPDATE public.animales SET deleted_at = now(), deleted_by = auth.uid() WHERE id = p_animal_id;
END $f$;

CREATE OR REPLACE FUNCTION public.restore_animal(p_animal_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  SELECT a.establecimiento_actual_id, a.deleted_at INTO v_est, v_del FROM public.animales a WHERE a.id = p_animal_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Paciente no encontrado o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NULL THEN RAISE EXCEPTION 'El paciente no está en la Papelera.' USING ERRCODE = '22023'; END IF;
  UPDATE public.animales SET deleted_at = NULL, deleted_by = NULL WHERE id = p_animal_id;
END $f$;

-- Devuelve {foto_path, foto_compartida}. foto_path NULL si no tenía foto o si OTRO paciente (activo o en la Papelera)
-- referencia la misma foto: nunca se ofrece retirar un archivo compartido.
CREATE OR REPLACE FUNCTION public.hard_delete_animal(p_animal_id uuid, p_confirmar_membresias boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz; v_foto text; v_bloq jsonb; v_membresias integer; v_comp boolean := false;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  SELECT a.establecimiento_actual_id, a.deleted_at, a.foto_path INTO v_est, v_del, v_foto FROM public.animales a WHERE a.id = p_animal_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Paciente no encontrado o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NULL THEN RAISE EXCEPTION 'Solo se puede eliminar definitivamente un paciente que ya está en la Papelera.' USING ERRCODE = '22023'; END IF;
  v_bloq := public.bit81_bloqueos_animal(p_animal_id, true);
  IF v_bloq <> '{}'::jsonb THEN
    RAISE EXCEPTION 'No se puede eliminar definitivamente: el paciente tiene %.', public.bit81_texto_bloqueos(v_bloq) USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_membresias FROM public.lotes_animales la WHERE la.animal_id = p_animal_id;
  IF v_membresias > 0 AND NOT COALESCE(p_confirmar_membresias, false) THEN
    RAISE EXCEPTION 'El paciente tiene % asignación(es) a lotes que se eliminarán con él. Confirmá explícitamente para continuar.', v_membresias USING ERRCODE = '22023';
  END IF;
  IF v_foto IS NOT NULL THEN
    v_comp := EXISTS (SELECT 1 FROM public.animales o WHERE o.foto_path = v_foto AND o.id <> p_animal_id);
  END IF;
  DELETE FROM public.lotes_animales WHERE animal_id = p_animal_id;
  DELETE FROM public.animales WHERE id = p_animal_id AND deleted_at IS NOT NULL;
  RETURN jsonb_build_object('foto_path', CASE WHEN v_comp THEN NULL ELSE v_foto END, 'foto_compartida', v_comp);
END $f$;

CREATE OR REPLACE FUNCTION public.listar_animales_papelera(p_establecimiento_id uuid)
RETURNS TABLE (id uuid, nombre text, numero_identificacion text, especie text, sexo text, tutor_nombre text,
               deleted_at timestamptz, deleted_by_nombre text, membresias integer, bloqueos jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  IF p_establecimiento_id IS NULL OR NOT public.tiene_acceso_establecimiento(p_establecimiento_id) THEN
    RAISE EXCEPTION 'Sin acceso al establecimiento indicado.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT a.id, a.nombre::text, a.numero_identificacion::text, a.especie::text, a.sexo::text, pe.nombre::text,
         a.deleted_at, p.nombre::text,
         (SELECT count(*)::integer FROM public.lotes_animales la WHERE la.animal_id = a.id),
         public.bit81_bloqueos_animal(a.id, true)
    FROM public.animales a
    LEFT JOIN public.personas pe ON pe.id = a.tutor_responsable_id
    LEFT JOIN public.perfiles p ON p.id = a.deleted_by
   WHERE a.establecimiento_actual_id = p_establecimiento_id AND a.deleted_at IS NOT NULL
   ORDER BY a.deleted_at DESC;
END $f$;

-- ── 6. LOTES ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.soft_delete_lote(p_lote_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz; v_bloq jsonb;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR', 'PROFESIONAL']);
  SELECT l.establecimiento_id, l.deleted_at INTO v_est, v_del FROM public.lotes l WHERE l.id = p_lote_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Lote no encontrado o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NOT NULL THEN RAISE EXCEPTION 'El lote ya está en la Papelera.' USING ERRCODE = '22023'; END IF;
  v_bloq := public.bit81_bloqueos_lote(p_lote_id, false);
  IF v_bloq <> '{}'::jsonb THEN
    RAISE EXCEPTION 'No se puede enviar a la Papelera: el lote tiene %.', public.bit81_texto_bloqueos(v_bloq) USING ERRCODE = '22023';
  END IF;
  UPDATE public.lotes SET deleted_at = now(), deleted_by = auth.uid() WHERE id = p_lote_id;
END $f$;

CREATE OR REPLACE FUNCTION public.restore_lote(p_lote_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  SELECT l.establecimiento_id, l.deleted_at INTO v_est, v_del FROM public.lotes l WHERE l.id = p_lote_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Lote no encontrado o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NULL THEN RAISE EXCEPTION 'El lote no está en la Papelera.' USING ERRCODE = '22023'; END IF;
  UPDATE public.lotes SET deleted_at = NULL, deleted_by = NULL WHERE id = p_lote_id;
END $f$;

CREATE OR REPLACE FUNCTION public.hard_delete_lote(p_lote_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz; v_bloq jsonb;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  SELECT l.establecimiento_id, l.deleted_at INTO v_est, v_del FROM public.lotes l WHERE l.id = p_lote_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Lote no encontrado o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NULL THEN RAISE EXCEPTION 'Solo se puede eliminar definitivamente un lote que ya está en la Papelera.' USING ERRCODE = '22023'; END IF;
  v_bloq := public.bit81_bloqueos_lote(p_lote_id, true);
  IF v_bloq <> '{}'::jsonb THEN
    RAISE EXCEPTION 'No se puede eliminar definitivamente: el lote tiene %.', public.bit81_texto_bloqueos(v_bloq) USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.lotes WHERE id = p_lote_id AND deleted_at IS NOT NULL;
END $f$;

CREATE OR REPLACE FUNCTION public.listar_lotes_papelera(p_establecimiento_id uuid)
RETURNS TABLE (id uuid, nombre text, notas text, deleted_at timestamptz, deleted_by_nombre text, bloqueos jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  IF p_establecimiento_id IS NULL OR NOT public.tiene_acceso_establecimiento(p_establecimiento_id) THEN
    RAISE EXCEPTION 'Sin acceso al establecimiento indicado.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT l.id, l.nombre::text, l.notas::text, l.deleted_at, p.nombre::text, public.bit81_bloqueos_lote(l.id, true)
    FROM public.lotes l LEFT JOIN public.perfiles p ON p.id = l.deleted_by
   WHERE l.establecimiento_id = p_establecimiento_id AND l.deleted_at IS NOT NULL
   ORDER BY l.deleted_at DESC;
END $f$;

-- ── 7. VISITAS ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.soft_delete_visita(p_visita_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz; v_bloq jsonb;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR', 'PROFESIONAL']);
  SELECT v.establecimiento_id, v.deleted_at INTO v_est, v_del FROM public.visitas v WHERE v.id = p_visita_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Visita no encontrada o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NOT NULL THEN RAISE EXCEPTION 'La visita ya está en la Papelera.' USING ERRCODE = '22023'; END IF;
  v_bloq := public.bit81_bloqueos_visita(p_visita_id, false);
  IF v_bloq <> '{}'::jsonb THEN
    RAISE EXCEPTION 'No se puede enviar a la Papelera: la visita tiene %.', public.bit81_texto_bloqueos(v_bloq) USING ERRCODE = '22023';
  END IF;
  UPDATE public.visitas SET deleted_at = now(), deleted_by = auth.uid() WHERE id = p_visita_id;
END $f$;

CREATE OR REPLACE FUNCTION public.restore_visita(p_visita_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  SELECT v.establecimiento_id, v.deleted_at INTO v_est, v_del FROM public.visitas v WHERE v.id = p_visita_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Visita no encontrada o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NULL THEN RAISE EXCEPTION 'La visita no está en la Papelera.' USING ERRCODE = '22023'; END IF;
  UPDATE public.visitas SET deleted_at = NULL, deleted_by = NULL WHERE id = p_visita_id;
END $f$;

CREATE OR REPLACE FUNCTION public.hard_delete_visita(p_visita_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz; v_bloq jsonb;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  SELECT v.establecimiento_id, v.deleted_at INTO v_est, v_del FROM public.visitas v WHERE v.id = p_visita_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Visita no encontrada o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NULL THEN RAISE EXCEPTION 'Solo se puede eliminar definitivamente una visita que ya está en la Papelera.' USING ERRCODE = '22023'; END IF;
  v_bloq := public.bit81_bloqueos_visita(p_visita_id, true);
  IF v_bloq <> '{}'::jsonb THEN
    RAISE EXCEPTION 'No se puede eliminar definitivamente: la visita tiene %.', public.bit81_texto_bloqueos(v_bloq) USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.visitas WHERE id = p_visita_id AND deleted_at IS NOT NULL;
END $f$;

CREATE OR REPLACE FUNCTION public.listar_visitas_papelera(p_establecimiento_id uuid)
RETURNS TABLE (id uuid, fecha date, tipo text, estado text, deleted_at timestamptz, deleted_by_nombre text, bloqueos jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  IF p_establecimiento_id IS NULL OR NOT public.tiene_acceso_establecimiento(p_establecimiento_id) THEN
    RAISE EXCEPTION 'Sin acceso al establecimiento indicado.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT v.id, v.fecha::date, v.tipo::text, v.estado::text, v.deleted_at, p.nombre::text, public.bit81_bloqueos_visita(v.id, true)
    FROM public.visitas v LEFT JOIN public.perfiles p ON p.id = v.deleted_by
   WHERE v.establecimiento_id = p_establecimiento_id AND v.deleted_at IS NOT NULL
   ORDER BY v.deleted_at DESC;
END $f$;

-- ── 8. OBSERVACIONES ──────────────────────────────────────────────────────
-- Autor: created_by existe en Producción desde BIT-63. Se lee de forma tolerante (to_jsonb) por si falta.
CREATE OR REPLACE FUNCTION public.soft_delete_observacion(p_observacion_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz; v_autor text; v_rol text;
BEGIN
  v_rol := (SELECT p.rol FROM public.perfiles p WHERE p.id = auth.uid() AND p.activo);
  IF v_rol IS NULL OR v_rol NOT IN ('ADMINISTRADOR', 'PROFESIONAL', 'OPERADOR_CAMPO') THEN
    RAISE EXCEPTION 'No tenés permiso para realizar esta acción.' USING ERRCODE = '42501';
  END IF;
  SELECT o.establecimiento_id, o.deleted_at, to_jsonb(o) ->> 'created_by' INTO v_est, v_del, v_autor
    FROM public.observaciones_campo o WHERE o.id = p_observacion_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Observación no encontrada o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_rol = 'OPERADOR_CAMPO' AND v_autor IS DISTINCT FROM auth.uid()::text THEN
    RAISE EXCEPTION 'Solo podés enviar a la Papelera tus propias observaciones.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NOT NULL THEN RAISE EXCEPTION 'La observación ya está en la Papelera.' USING ERRCODE = '22023'; END IF;
  UPDATE public.observaciones_campo SET deleted_at = now(), deleted_by = auth.uid() WHERE id = p_observacion_id;
END $f$;

CREATE OR REPLACE FUNCTION public.restore_observacion(p_observacion_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  SELECT o.establecimiento_id, o.deleted_at INTO v_est, v_del FROM public.observaciones_campo o WHERE o.id = p_observacion_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Observación no encontrada o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NULL THEN RAISE EXCEPTION 'La observación no está en la Papelera.' USING ERRCODE = '22023'; END IF;
  UPDATE public.observaciones_campo SET deleted_at = NULL, deleted_by = NULL WHERE id = p_observacion_id;
END $f$;

CREATE OR REPLACE FUNCTION public.hard_delete_observacion(p_observacion_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  SELECT o.establecimiento_id, o.deleted_at INTO v_est, v_del FROM public.observaciones_campo o WHERE o.id = p_observacion_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Observación no encontrada o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NULL THEN RAISE EXCEPTION 'Solo se puede eliminar definitivamente una observación que ya está en la Papelera.' USING ERRCODE = '22023'; END IF;
  DELETE FROM public.observaciones_campo WHERE id = p_observacion_id AND deleted_at IS NOT NULL;
END $f$;

CREATE OR REPLACE FUNCTION public.listar_observaciones_papelera(p_establecimiento_id uuid)
RETURNS TABLE (id uuid, descripcion text, creada timestamptz, deleted_at timestamptz, deleted_by_nombre text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  IF p_establecimiento_id IS NULL OR NOT public.tiene_acceso_establecimiento(p_establecimiento_id) THEN
    RAISE EXCEPTION 'Sin acceso al establecimiento indicado.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT o.id, o.descripcion::text, o.created_at, o.deleted_at, p.nombre::text
    FROM public.observaciones_campo o LEFT JOIN public.perfiles p ON p.id = o.deleted_by
   WHERE o.establecimiento_id = p_establecimiento_id AND o.deleted_at IS NOT NULL
   ORDER BY o.deleted_at DESC;
END $f$;

-- ── 9. NOVEDADES: reemplazo de dos funciones de BIT-48 (misma firma y mismos grants) ─────────
-- Cambios respecto de BIT-48: search_path fijo y calificado; exige perfil activo; bloquea la eliminación
-- definitiva si la Novedad respalda un cambio de estado del Paciente. La restauración se rechaza (trigger de
-- vínculo, o la propia función para los pacientes vinculados) si la Novedad apunta a un Paciente, Lote o Visita
-- que está en la Papelera.
CREATE OR REPLACE FUNCTION public.restore_novedad(p_novedad_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_rows integer;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  IF EXISTS (SELECT 1 FROM public.novedades_animales na JOIN public.animales a ON a.id = na.animal_id
              WHERE na.novedad_id = p_novedad_id AND a.deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'La novedad está vinculada a un paciente que está en la Papelera. Restauralo primero.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.novedades_establecimiento
     SET deleted_at = NULL, deleted_by = NULL, updated_at = now(), updated_by = auth.uid()
   WHERE id = p_novedad_id AND deleted_at IS NOT NULL AND public.tiene_acceso_establecimiento(establecimiento_id);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'Novedad no encontrada, no está en la Papelera, o sin acceso.' USING ERRCODE = '22023';
  END IF;
END $f$;

CREATE OR REPLACE FUNCTION public.hard_delete_novedad(p_novedad_id uuid, p_confirmar_adjuntos boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
DECLARE v_est uuid; v_del timestamptz; v_adjuntos integer;
BEGIN
  PERFORM public.bit81_exigir_rol(ARRAY['ADMINISTRADOR']);
  SELECT n.establecimiento_id, n.deleted_at INTO v_est, v_del FROM public.novedades_establecimiento n WHERE n.id = p_novedad_id FOR UPDATE;
  IF NOT FOUND OR NOT public.tiene_acceso_establecimiento(v_est) THEN
    RAISE EXCEPTION 'Novedad no encontrada o sin acceso.' USING ERRCODE = '42501';
  END IF;
  IF v_del IS NULL THEN
    RAISE EXCEPTION 'Solo se puede eliminar definitivamente una novedad que ya está en la Papelera.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.paciente_estado_historial h WHERE h.novedad_id = p_novedad_id OR h.novedad_referencia_id = p_novedad_id) THEN
    RAISE EXCEPTION 'No se puede eliminar definitivamente: la novedad respalda un cambio de estado de un paciente (robo / fallecimiento).' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_adjuntos FROM public.novedades_adjuntos a WHERE a.novedad_id = p_novedad_id;
  IF v_adjuntos > 0 AND NOT COALESCE(p_confirmar_adjuntos, false) THEN
    RAISE EXCEPTION 'La novedad tiene % adjunto(s) que se eliminarían en cascada. Confirmá explícitamente para continuar.', v_adjuntos USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.novedades_establecimiento WHERE id = p_novedad_id AND deleted_at IS NOT NULL;
END $f$;

-- ── 10. GRANTS (deny by default; la autorización real vive dentro de cada función) ───────────
DO $g$
DECLARE v_sig text;
BEGIN
  FOREACH v_sig IN ARRAY ARRAY[
    'soft_delete_animal(uuid)','restore_animal(uuid)','hard_delete_animal(uuid,boolean)','listar_animales_papelera(uuid)',
    'soft_delete_lote(uuid)','restore_lote(uuid)','hard_delete_lote(uuid)','listar_lotes_papelera(uuid)',
    'soft_delete_visita(uuid)','restore_visita(uuid)','hard_delete_visita(uuid)','listar_visitas_papelera(uuid)',
    'soft_delete_observacion(uuid)','restore_observacion(uuid)','hard_delete_observacion(uuid)','listar_observaciones_papelera(uuid)',
    'restore_novedad(uuid)','hard_delete_novedad(uuid,boolean)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', v_sig);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION public.%s FROM anon', v_sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', v_sig);
  END LOOP;
END
$g$;

COMMIT;
