-- BIT-81 — 03 / 05: paridad ADICIONAL del Laboratorio sintético con Producción. SOLO LABORATORIO. Idempotente.
-- Se aplica ANTES de la migración de BIT-81 (forma parte del estado base de la prueba), después de lab-paridad-produccion.sql.
-- No contiene datos reales ni credenciales. Las definiciones de BIT-49 / BIT-61 / BIT-63 se aplican desde el propio repositorio
-- (aplicar-paridad-lab.sh), no se reescriben acá, para que el Lab ejecute el mismo texto que Producción.
--
-- LO QUE ESTE ARCHIVO REPRODUCE (y su fuente):
--  * Tablas animales_tutores_historial / animales_ubicaciones_historial: existen en Producción (0 filas, FK NO ACTION) pero NO están
--    definidas en ningún archivo del repositorio. Revisión 05: se reproducen con las columnas, FKs y policies (SELECT/INSERT) que leyó
--    la validación independiente en Producción (informe 04). Tipos/nulabilidad accesorios: presunciones hasta la extracción completa (H2).
--  * Jornadas (BIT-46/49/49b/49c/61): columnas base y policies previas a BIT-49; luego se aplican las migraciones reales.
--  * observaciones_campo_delete (is_admin()), vigente en Producción según la validación independiente.
--  * visitas.jornada_id → jornadas(id) NO ACTION (BIT-46).

-- ── Historiales del Paciente (BIT-81 — 05: estructura REAL informada por la validación independiente, informe 04) ──
-- Columnas, FK (NO ACTION) y policies (solo SELECT e INSERT, por acceso al establecimiento del animal; sin UPDATE/DELETE ni triggers)
-- tal como las leyó Lucio en Producción. Tipos y nulabilidad distintos de animal_id (NOT NULL, confirmado por el preflight) son
-- presunciones hasta contrastar con la extracción completa (H2). La regla de BIT-81 solo usa animal_id.
DO $$ BEGIN
  -- Estructura sintética de la revisión 03 (columnas ilustrativas): se reemplaza solo si está vacía.
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='animales_tutores_historial' AND column_name='tutor_anterior_id') THEN
    IF EXISTS (SELECT 1 FROM public.animales_tutores_historial) THEN RAISE EXCEPTION 'animales_tutores_historial tiene filas: no se reemplaza su estructura sintética'; END IF;
    DROP TABLE public.animales_tutores_historial;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='animales_ubicaciones_historial' AND column_name='establecimiento_origen_id') THEN
    IF EXISTS (SELECT 1 FROM public.animales_ubicaciones_historial) THEN RAISE EXCEPTION 'animales_ubicaciones_historial tiene filas: no se reemplaza su estructura sintética'; END IF;
    DROP TABLE public.animales_ubicaciones_historial;
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.animales_tutores_historial (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  animal_id uuid NOT NULL REFERENCES public.animales(id),
  persona_id uuid REFERENCES public.personas(id),
  fecha_inicio timestamptz NOT NULL DEFAULT now(),
  fecha_fin timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.animales_ubicaciones_historial (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  animal_id uuid NOT NULL REFERENCES public.animales(id),
  establecimiento_id uuid REFERENCES public.establecimientos(id),
  fecha_inicio timestamptz NOT NULL DEFAULT now(),
  fecha_fin timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.animales_tutores_historial      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.animales_ubicaciones_historial  ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS animales_tutores_historial_select ON public.animales_tutores_historial;
CREATE POLICY animales_tutores_historial_select ON public.animales_tutores_historial FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.animales a WHERE a.id = animal_id AND public.tiene_acceso_establecimiento(a.establecimiento_actual_id)));
DROP POLICY IF EXISTS animales_tutores_historial_insert ON public.animales_tutores_historial;
CREATE POLICY animales_tutores_historial_insert ON public.animales_tutores_historial FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.animales a WHERE a.id = animal_id AND public.tiene_acceso_establecimiento(a.establecimiento_actual_id)));
DROP POLICY IF EXISTS animales_ubicaciones_historial_select ON public.animales_ubicaciones_historial;
CREATE POLICY animales_ubicaciones_historial_select ON public.animales_ubicaciones_historial FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.animales a WHERE a.id = animal_id AND public.tiene_acceso_establecimiento(a.establecimiento_actual_id)));
DROP POLICY IF EXISTS animales_ubicaciones_historial_insert ON public.animales_ubicaciones_historial;
CREATE POLICY animales_ubicaciones_historial_insert ON public.animales_ubicaciones_historial FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.animales a WHERE a.id = animal_id AND public.tiene_acceso_establecimiento(a.establecimiento_actual_id)));

-- ── Observaciones: policy DELETE vigente en Producción ─────────────────────
DROP POLICY IF EXISTS observaciones_campo_delete ON public.observaciones_campo;
CREATE POLICY observaciones_campo_delete ON public.observaciones_campo FOR DELETE TO authenticated USING (public.is_admin());

-- ── Jornadas: estado previo a BIT-49 ───────────────────────────────────────
-- BIT-81 — 05: el frontend inserta la Jornada sin id (el GRANT de columnas de BIT-61 no incluye id): en Producción id tiene DEFAULT.
ALTER TABLE public.jornadas ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE public.jornadas
  ADD COLUMN IF NOT EXISTS hora_llegada time,
  ADD COLUMN IF NOT EXISTS hora_salida  time,
  ADD COLUMN IF NOT EXISTS notas        text;
ALTER TABLE public.jornadas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS jornadas_select ON public.jornadas;
CREATE POLICY jornadas_select ON public.jornadas AS PERMISSIVE FOR SELECT TO public USING ((auth.uid() = profesional_id) OR public.is_admin());
DROP POLICY IF EXISTS jornadas_update ON public.jornadas;
CREATE POLICY jornadas_update ON public.jornadas AS PERMISSIVE FOR UPDATE TO public
  USING ((auth.uid() = profesional_id) OR public.is_admin()) WITH CHECK ((auth.uid() = profesional_id) OR public.is_admin());
-- jornadas_delete la cierra BIT-49b; se deja creada para que 49b parta del estado real.
DROP POLICY IF EXISTS jornadas_delete ON public.jornadas;
CREATE POLICY jornadas_delete ON public.jornadas AS PERMISSIVE FOR DELETE TO public USING ((auth.uid() = profesional_id) OR public.is_admin());

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.visitas'::regclass AND contype = 'f'
                  AND confrelid = 'public.jornadas'::regclass) THEN
    ALTER TABLE public.visitas ADD CONSTRAINT visitas_jornada_id_fkey FOREIGN KEY (jornada_id) REFERENCES public.jornadas(id);
  END IF;
END $$;
