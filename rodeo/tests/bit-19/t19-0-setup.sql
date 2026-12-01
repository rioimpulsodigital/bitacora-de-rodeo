-- BIT-19 — Fixture SINTETICO previo a la migracion (estado "legacy"): Novedades con animal_id unico.
\set ON_ERROR_STOP on
SET client_min_messages = warning;
-- Reproduce el CHECK productivo con su LITERAL ORIGINAL (evidencia del ejecutor, BIT-19 — 05):
--   CHECK ((tipo = ANY (ARRAY['clima'::text, ..., 'otro'::text])))   -- sin `IS NULL OR`; NULL pasa por semantica SQL.
-- La base lab19 es descartable; este DDL nunca se ejecuta en la base principal.
ALTER TABLE public.novedades_establecimiento DROP CONSTRAINT IF EXISTS novedades_establecimiento_tipo_check;
ALTER TABLE public.novedades_establecimiento ADD CONSTRAINT novedades_establecimiento_tipo_check
  CHECK (tipo = ANY (ARRAY['clima'::text,'infraestructura'::text,'movimiento'::text,'productivo'::text,'trabajo'::text,'otro'::text]));
-- Usuarios de auth ficticios (.invalid)
INSERT INTO auth.users(id, email) SELECT u, 'u'||right(u::text,2)||'@lab.invalid' FROM (VALUES
 ('a0000000-0000-0000-0000-000000000001'::uuid),('a0000000-0000-0000-0000-000000000002'),('a0000000-0000-0000-0000-000000000003'),
 ('a0000000-0000-0000-0000-000000000004'),('a0000000-0000-0000-0000-000000000005'),('a0000000-0000-0000-0000-000000000006'),
 ('a0000000-0000-0000-0000-000000000007')) v(u);
INSERT INTO public.perfiles(id, nombre, rol, activo) VALUES
 ('a0000000-0000-0000-0000-000000000001','Admin T','ADMINISTRADOR',true),
 ('a0000000-0000-0000-0000-000000000002','Prof T','PROFESIONAL',true),
 ('a0000000-0000-0000-0000-000000000003','Operador 1 T','OPERADOR_CAMPO',true),
 ('a0000000-0000-0000-0000-000000000004','Operador 2 T','OPERADOR_CAMPO',true),
 ('a0000000-0000-0000-0000-000000000005','Asistente T','ASISTENTE_VETERINARIO',true),
 ('a0000000-0000-0000-0000-000000000006','Prof Inactiva T','PROFESIONAL',false),
 ('a0000000-0000-0000-0000-000000000007','Prof Solo E2 T','PROFESIONAL',true);
INSERT INTO public.establecimientos(id, nombre) VALUES
 ('e0000000-0000-0000-0000-000000000001','Establecimiento T1'),('e0000000-0000-0000-0000-000000000002','Establecimiento T2');
INSERT INTO public.establecimientos_usuarios(perfil_id, establecimiento_id) VALUES
 ('a0000000-0000-0000-0000-000000000002','e0000000-0000-0000-0000-000000000001'),
 ('a0000000-0000-0000-0000-000000000002','e0000000-0000-0000-0000-000000000002'),
 ('a0000000-0000-0000-0000-000000000003','e0000000-0000-0000-0000-000000000001'),
 ('a0000000-0000-0000-0000-000000000004','e0000000-0000-0000-0000-000000000001'),
 ('a0000000-0000-0000-0000-000000000005','e0000000-0000-0000-0000-000000000001'),
 ('a0000000-0000-0000-0000-000000000006','e0000000-0000-0000-0000-000000000001'),
 ('a0000000-0000-0000-0000-000000000007','e0000000-0000-0000-0000-000000000002');
-- Pacientes: 8 en E1 (a1..a8), 2 en E2 (b1,b2)
INSERT INTO public.animales(id, establecimiento_actual_id, nombre, especie, sexo, pelaje) 
SELECT ('c0000000-0000-0000-0000-00000000000'||i)::uuid, 'e0000000-0000-0000-0000-000000000001', 'Equino '||i, 'equino', CASE WHEN i%2=0 THEN 'hembra' ELSE 'macho' END, 'alazan' FROM generate_series(1,8) i;
INSERT INTO public.animales(id, establecimiento_actual_id, nombre, especie) VALUES
 ('d0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000002','Otro B1','equino'),
 ('d0000000-0000-0000-0000-000000000002','e0000000-0000-0000-0000-000000000002','Otro B2','equino');
INSERT INTO public.lotes(id, establecimiento_id, nombre) VALUES ('f0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001','Lote T1');
-- Novedades historicas (estado legacy)
INSERT INTO public.novedades_establecimiento(id, establecimiento_id, fecha, tipo, descripcion, animal_id, created_by, deleted_at, deleted_by) VALUES
 ('90000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001','2026-11-01','otro','Legacy con paciente a1','c0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000003',NULL,NULL),
 ('90000000-0000-0000-0000-000000000002','e0000000-0000-0000-0000-000000000001','2026-11-02','clima','Legacy sin paciente',NULL,'a0000000-0000-0000-0000-000000000002',NULL,NULL),
 ('90000000-0000-0000-0000-000000000003','e0000000-0000-0000-0000-000000000001','2026-11-03','otro','Legacy en Papelera con a2','c0000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000002',now(),'a0000000-0000-0000-0000-000000000001'),
 ('90000000-0000-0000-0000-000000000004','e0000000-0000-0000-0000-000000000001','2026-11-04','otro','Legacy cuyo paciente hoy esta en otro establecimiento','d0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000002',NULL,NULL);
UPDATE public.novedades_establecimiento SET precipitacion_mm = 12.5 WHERE id='90000000-0000-0000-0000-000000000002';
-- Tres Novedades SIN tipo (como en Produccion: el CHECK las admite porque la expresion da NULL); deben preservarse.
INSERT INTO public.novedades_establecimiento(id, establecimiento_id, fecha, tipo, descripcion, created_by) VALUES
 ('90000000-0000-0000-0000-000000000005','e0000000-0000-0000-0000-000000000001','2026-11-05',NULL,'Legacy sin tipo 1','a0000000-0000-0000-0000-000000000002'),
 ('90000000-0000-0000-0000-000000000006','e0000000-0000-0000-0000-000000000001','2026-11-06',NULL,'Legacy sin tipo 2','a0000000-0000-0000-0000-000000000003'),
 ('90000000-0000-0000-0000-000000000007','e0000000-0000-0000-0000-000000000001','2026-11-07',NULL,'Legacy sin tipo 3','a0000000-0000-0000-0000-000000000002');
