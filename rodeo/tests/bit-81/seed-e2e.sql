-- BIT-81 — Datos ficticios del e2e (prefijo T81E). Se cargan como postgres con la identidad del administrador.
\set ON_ERROR_STOP on
SET client_min_messages = warning;
SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM public.perfiles WHERE nombre = 'Admin Ficticio'), false);
\set A '''11111111-1111-4111-8111-111111111111'''
INSERT INTO public.novedades_establecimiento (id, establecimiento_id, fecha, tipo, descripcion, created_by) VALUES
  ('81e00000-0000-4000-8000-0000000000f1', :A, '2031-01-11', 'otro', 'T81E novedad uno', (SELECT id FROM public.perfiles WHERE nombre = 'Profesional Ficticio')),
  ('81e00000-0000-4000-8000-0000000000f2', :A, '2031-01-12', 'otro', 'T81E novedad dos', (SELECT id FROM public.perfiles WHERE nombre = 'Profesional Ficticio')),
  ('81e00000-0000-4000-8000-0000000000f3', :A, '2031-01-13', 'otro', 'T81E novedad tres', (SELECT id FROM public.perfiles WHERE nombre = 'Profesional Ficticio'));
INSERT INTO public.animales (id, establecimiento_actual_id, nombre, numero_identificacion, especie) VALUES
  ('81e00000-0000-4000-8000-0000000000b1', :A, 'T81E caballo catastro', 'T81E-ID-1', 'equino'),
  ('81e00000-0000-4000-8000-0000000000b2', :A, 'T81E caballo duplicado', 'T81E-ID-1', 'equino'),
  ('81e00000-0000-4000-8000-0000000000b3', :A, 'T81E paciente con atencion', 'T81E-ID-3', 'equino'),
  ('81e00000-0000-4000-8000-0000000000b4', :A, 'T81E paciente bloqueado', 'T81E-ID-4', 'equino'),
  ('81e00000-0000-4000-8000-0000000000b5', :A, 'T81E paciente del profesional', 'T81E-ID-5', 'equino');
INSERT INTO public.atenciones_clinicas (id, establecimiento_id, animal_id, profesional_responsable_id, es_preliminar, estado)
  VALUES ('81e00000-0000-4000-8000-0000000000c1', :A, '81e00000-0000-4000-8000-0000000000b3', (SELECT id FROM public.perfiles WHERE nombre = 'Profesional Ficticio'), false, 'abierta');
INSERT INTO public.lotes (id, establecimiento_id, nombre) VALUES ('81e00000-0000-4000-8000-0000000000a1', :A, 'T81E lote de prueba');
INSERT INTO public.visitas (id, establecimiento_id, fecha, tipo, estado) VALUES ('81e00000-0000-4000-8000-0000000000d1', :A, '2031-02-02', 'sanitaria', 'cerrada');
-- BIT-63: created_by lo fija un trigger con auth.uid(): cada observación se carga con la identidad de su autor.
SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM public.perfiles WHERE nombre = 'Operador Ficticio'), false);
INSERT INTO public.observaciones_campo (id, establecimiento_id, descripcion) VALUES ('81e00000-0000-4000-8000-0000000000e1', :A, 'T81E obs del operador');
SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM public.perfiles WHERE nombre = 'Profesional Ficticio'), false);
INSERT INTO public.observaciones_campo (id, establecimiento_id, descripcion) VALUES ('81e00000-0000-4000-8000-0000000000e2', :A, 'T81E obs del profesional');
SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM public.perfiles WHERE nombre = 'Admin Ficticio'), false);
-- Un paciente ya en la Papelera con una novedad vinculada que también está en la Papelera: su borrado definitivo queda bloqueado.
INSERT INTO public.novedades_establecimiento (id, establecimiento_id, fecha, tipo, descripcion, created_by)
  VALUES ('81e00000-0000-4000-8000-0000000000f4', :A, '2031-01-14', 'otro', 'T81E novedad en papelera', (SELECT id FROM public.perfiles WHERE nombre = 'Profesional Ficticio'));
INSERT INTO public.novedades_animales (novedad_id, animal_id, establecimiento_id, orden) VALUES ('81e00000-0000-4000-8000-0000000000f4', '81e00000-0000-4000-8000-0000000000b4', :A, 1);
UPDATE public.novedades_establecimiento SET deleted_at = now(), deleted_by = (SELECT id FROM public.perfiles WHERE nombre = 'Admin Ficticio') WHERE id = '81e00000-0000-4000-8000-0000000000f4';
UPDATE public.animales SET deleted_at = now(), deleted_by = (SELECT id FROM public.perfiles WHERE nombre = 'Admin Ficticio') WHERE id = '81e00000-0000-4000-8000-0000000000b4';

-- BIT-81 — 03: paciente con historial (no se puede enviar), paciente con foto que Storage no tiene (retiro pendiente explícito) y una Jornada real (BIT-49).
INSERT INTO public.animales (id, establecimiento_actual_id, nombre, numero_identificacion, especie, foto_path) VALUES
  ('81e00000-0000-4000-8000-0000000000b6', :A, 'T81E paciente con historial', 'T81E-ID-6', 'equino', NULL),
  ('81e00000-0000-4000-8000-0000000000b7', :A, 'T81E paciente con foto', 'T81E-ID-7', 'equino', '11111111-1111-4111-8111-111111111111/t81e-inexistente.png');
INSERT INTO public.animales_ubicaciones_historial (animal_id) VALUES ('81e00000-0000-4000-8000-0000000000b6');
INSERT INTO public.jornadas (id, establecimiento_id, profesional_id, fecha, notas)
  VALUES ('81e00000-0000-4000-8000-0000000000aa', :A, (SELECT id FROM public.perfiles WHERE nombre = 'Profesional Ficticio'), '2031-04-04', 'T81E jornada');
