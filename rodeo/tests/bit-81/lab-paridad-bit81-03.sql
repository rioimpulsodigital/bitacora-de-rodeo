-- BIT-81 — 03: paridad ADICIONAL del Laboratorio sintético con Producción. SOLO LABORATORIO. Idempotente.
-- Se aplica ANTES de la migración de BIT-81 (forma parte del estado base de la prueba), después de lab-paridad-produccion.sql.
-- No contiene datos reales ni credenciales. Las definiciones de BIT-49 / BIT-61 / BIT-63 se aplican desde el propio repositorio
-- (aplicar-paridad-lab.sh), no se reescriben acá, para que el Lab ejecute el mismo texto que Producción.
--
-- LO QUE ESTE ARCHIVO REPRODUCE (y su fuente):
--  * Tablas animales_tutores_historial / animales_ubicaciones_historial: existen en Producción (0 filas, FK NO ACTION hacia animales)
--    pero NO están definidas en ningún archivo del repositorio. Se crea una estructura MÍNIMA SINTÉTICA con la FK que confirmó la
--    validación independiente (animal_id → animales(id), NO ACTION). Las demás columnas son ilustrativas: la regla de BIT-81 solo
--    depende de animal_id. Pendiente de contraste con el esquema real vía definiciones-produccion-BIT-81-solo-lectura.sql.
--  * Jornadas (BIT-46/49/49b/49c/61): columnas base y policies previas a BIT-49; luego se aplican las migraciones reales.
--  * observaciones_campo_delete (is_admin()), vigente en Producción según la validación independiente.
--  * visitas.jornada_id → jornadas(id) NO ACTION (BIT-46).

-- ── Historiales del Paciente ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.animales_tutores_historial (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  animal_id uuid NOT NULL REFERENCES public.animales(id),
  tutor_anterior_id uuid,
  tutor_nuevo_id uuid,
  cambiado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.animales_ubicaciones_historial (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  animal_id uuid NOT NULL REFERENCES public.animales(id),
  establecimiento_origen_id uuid,
  establecimiento_destino_id uuid,
  motivo text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.animales_tutores_historial      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.animales_ubicaciones_historial  ENABLE ROW LEVEL SECURITY;
-- Sin policies de escritura (se escriben por funciones del servidor en Producción); lectura por acceso al establecimiento.
DROP POLICY IF EXISTS animales_tutores_historial_select ON public.animales_tutores_historial;
CREATE POLICY animales_tutores_historial_select ON public.animales_tutores_historial FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.animales a WHERE a.id = animal_id AND public.tiene_acceso_establecimiento(a.establecimiento_actual_id)));
DROP POLICY IF EXISTS animales_ubicaciones_historial_select ON public.animales_ubicaciones_historial;
CREATE POLICY animales_ubicaciones_historial_select ON public.animales_ubicaciones_historial FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.animales a WHERE a.id = animal_id AND public.tiene_acceso_establecimiento(a.establecimiento_actual_id)));

-- ── Observaciones: policy DELETE vigente en Producción ─────────────────────
DROP POLICY IF EXISTS observaciones_campo_delete ON public.observaciones_campo;
CREATE POLICY observaciones_campo_delete ON public.observaciones_campo FOR DELETE TO authenticated USING (public.is_admin());

-- ── Jornadas: estado previo a BIT-49 ───────────────────────────────────────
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
