-- BIT-81 — Pruebas de servidor de la Papelera transversal (Laboratorio, datos ficticios, TODO dentro de una
-- transacción que termina en ROLLBACK: no deja datos). Sesiones reales por rol con SET LOCAL ROLE + claims JWT.
-- Requiere: lab-paridad-produccion.sql + migration-BIT-81-papelera-transversal.sql ya aplicadas.
\set ON_ERROR_STOP on
SET client_min_messages = warning;
BEGIN;
CREATE TEMP TABLE us(k text PRIMARY KEY, id uuid);
INSERT INTO us SELECT 'admin', id FROM public.perfiles WHERE nombre = 'Admin Ficticio'
  UNION ALL SELECT 'prof', id FROM public.perfiles WHERE nombre = 'Profesional Ficticio'
  UNION ALL SELECT 'op', id FROM public.perfiles WHERE nombre = 'Operador Ficticio'
  UNION ALL SELECT 'profB', id FROM public.perfiles WHERE nombre = 'Profesional Beta Ficticio'
  UNION ALL SELECT 'opB', id FROM public.perfiles WHERE nombre = 'Operador Beta Ficticio';
CREATE TEMP TABLE res(n text, got text, esp text, ok boolean);
GRANT ALL ON us, res TO PUBLIC;

CREATE FUNCTION pg_temp.u(k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM us WHERE k = $1 $$;
-- Ejecuta una sentencia como `rol` con identidad `uid`; devuelve OK:<filas> o ERR:<sqlstate>:<mensaje>.
CREATE FUNCTION pg_temp.run(uid uuid, q text, r text DEFAULT 'authenticated') RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', r)::text, true);
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', r);
    EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT;
    RESET ROLE; RETURN 'OK:' || n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE; RETURN 'ERR:' || SQLSTATE || ':' || SQLERRM;
  END;
END $$;
-- Devuelve la primera columna de la consulta, ordenada y separada por comas.
CREATE FUNCTION pg_temp.q(uid uuid, q text, r text DEFAULT 'authenticated') RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', r)::text, true);
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', r);
    EXECUTE 'SELECT coalesce(string_agg(x::text, '','' ORDER BY x::text), '''') FROM (' || q || ') s(x)' INTO v;
    RESET ROLE; RETURN v;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE; RETURN 'ERR:' || SQLSTATE || ':' || SQLERRM;
  END;
END $$;
CREATE FUNCTION pg_temp.t(n text, got text, esp text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO res VALUES (n, got, esp, CASE WHEN esp LIKE '~%' THEN got ~ substr(esp, 2) ELSE got IS NOT DISTINCT FROM esp END);
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO PUBLIC;

-- ── Fixtures (como postgres; se descartan con el ROLLBACK) ───────────────
-- Con la identidad del administrador cargada para que los triggers de coherencia vean el acceso.
SELECT set_config('request.jwt.claim.sub', pg_temp.u('admin')::text, true);
\set A '''11111111-1111-4111-8111-111111111111'''
\set B '''22222222-2222-4222-8222-222222222222'''
INSERT INTO public.lotes (id, establecimiento_id, nombre) VALUES
  ('81000000-0000-4000-8000-0000000000a1', :A, 'T81 Lote vacio'),
  ('81000000-0000-4000-8000-0000000000a2', :A, 'T81 Lote con paciente'),
  ('81000000-0000-4000-8000-0000000000a3', :A, 'T81 Lote historico');
-- BIT-70 mantiene un índice ÚNICO sobre animales.foto_path: dos pacientes no pueden compartir foto. La protección de foto compartida
-- de hard_delete_animal es defensa en profundidad; para probarla se suspende ese índice SOLO dentro de esta transacción descartable.
DROP INDEX IF EXISTS public.bit70_animales_foto_path_unica;
INSERT INTO public.animales (id, establecimiento_actual_id, nombre, especie, foto_path) VALUES
  ('81000000-0000-4000-8000-0000000000b1', :A, 'T81 duplicado simple', 'equino', 'x/foto-b1.jpg'),
  ('81000000-0000-4000-8000-0000000000b2', :A, 'T81 con atencion', 'equino', NULL),
  ('81000000-0000-4000-8000-0000000000b3', :A, 'T81 con novedad', 'equino', NULL),
  ('81000000-0000-4000-8000-0000000000b4', :A, 'T81 con observacion', 'equino', NULL),
  ('81000000-0000-4000-8000-0000000000b5', :A, 'T81 en lote', 'equino', NULL),
  ('81000000-0000-4000-8000-0000000000b6', :A, 'T81 otro duplicado', 'equino', NULL),
  ('81000000-0000-4000-8000-0000000000b7', :B, 'T81 de Beta', 'equino', NULL),
  ('81000000-0000-4000-8000-0000000000b8', :A, 'T81 foto compartida 1', 'equino', 'x/compartida.jpg'),
  ('81000000-0000-4000-8000-0000000000b9', :A, 'T81 foto compartida 2', 'equino', 'x/compartida.jpg'),
  ('81000000-0000-4000-8000-0000000000ba', :A, 'T81 con historial de tutores', 'equino', NULL),
  ('81000000-0000-4000-8000-0000000000bb', :A, 'T81 con historial de ubicaciones', 'equino', NULL),
  ('81000000-0000-4000-8000-0000000000bc', :A, 'T81 historial ya en papelera', 'equino', NULL);
INSERT INTO public.animales_tutores_historial (animal_id) VALUES ('81000000-0000-4000-8000-0000000000ba');
INSERT INTO public.animales_ubicaciones_historial (animal_id) VALUES ('81000000-0000-4000-8000-0000000000bb');
INSERT INTO public.atenciones_clinicas (id, establecimiento_id, animal_id, profesional_responsable_id, es_preliminar, estado)
  VALUES ('81000000-0000-4000-8000-0000000000c1', :A, '81000000-0000-4000-8000-0000000000b2', pg_temp.u('prof'), false, 'abierta');
INSERT INTO public.lotes_animales (id, animal_id, lote_id) VALUES (gen_random_uuid(), '81000000-0000-4000-8000-0000000000b5', '81000000-0000-4000-8000-0000000000a2');
INSERT INTO public.lotes_animales (id, animal_id, lote_id, fecha_fin) VALUES (gen_random_uuid(), '81000000-0000-4000-8000-0000000000b6', '81000000-0000-4000-8000-0000000000a3', '2026-12-01');
INSERT INTO public.visitas (id, establecimiento_id, fecha, tipo, estado) VALUES
  ('81000000-0000-4000-8000-0000000000d1', :A, '2026-12-10', 'sanitaria', 'programada'),
  ('81000000-0000-4000-8000-0000000000d2', :A, '2026-12-11', 'sanitaria', 'programada'),
  ('81000000-0000-4000-8000-0000000000d3', :A, '2026-12-12', 'sanitaria', 'programada');
INSERT INTO public.atenciones_clinicas (id, establecimiento_id, animal_id, visita_id, profesional_responsable_id, es_preliminar, estado)
  VALUES ('81000000-0000-4000-8000-0000000000c2', :A, '81000000-0000-4000-8000-0000000000b2', '81000000-0000-4000-8000-0000000000d3', pg_temp.u('prof'), false, 'abierta');
-- BIT-63: created_by lo fija un trigger con auth.uid(); cada observación se carga con la identidad de su autor.
SELECT set_config('request.jwt.claim.sub', pg_temp.u('prof')::text, true);
INSERT INTO public.observaciones_campo (id, establecimiento_id, visita_id, animal_id, descripcion) VALUES
  ('81000000-0000-4000-8000-0000000000e1', :A, '81000000-0000-4000-8000-0000000000d2', NULL, 'T81 obs en visita');
SELECT set_config('request.jwt.claim.sub', pg_temp.u('op')::text, true);
INSERT INTO public.observaciones_campo (id, establecimiento_id, visita_id, animal_id, descripcion) VALUES
  ('81000000-0000-4000-8000-0000000000e2', :A, NULL, '81000000-0000-4000-8000-0000000000b4', 'T81 obs del operador');
SELECT set_config('request.jwt.claim.sub', pg_temp.u('prof')::text, true);
INSERT INTO public.observaciones_campo (id, establecimiento_id, visita_id, animal_id, descripcion) VALUES
  ('81000000-0000-4000-8000-0000000000e3', :A, NULL, NULL, 'T81 obs del profesional');
SELECT set_config('request.jwt.claim.sub', pg_temp.u('admin')::text, true);
INSERT INTO public.novedades_establecimiento (id, establecimiento_id, fecha, tipo, descripcion, created_by) VALUES
  ('81000000-0000-4000-8000-0000000000f1', :A, '2026-12-15', 'otro', 'T81 novedad simple', pg_temp.u('prof')),
  ('81000000-0000-4000-8000-0000000000f2', :A, '2026-12-15', 'otro', 'T81 novedad con paciente', pg_temp.u('prof')),
  ('81000000-0000-4000-8000-0000000000f3', :A, '2026-12-15', 'otro', 'T81 novedad con adjunto', pg_temp.u('prof')),
  ('81000000-0000-4000-8000-0000000000f4', :A, '2026-12-15', 'otro', 'T81 novedad del operador', pg_temp.u('op')),
  ('81000000-0000-4000-8000-0000000000f5', :A, '2026-12-15', 'otro', 'T81 novedad con estado', pg_temp.u('prof'));
INSERT INTO public.novedades_animales (novedad_id, animal_id, establecimiento_id, orden) VALUES
  ('81000000-0000-4000-8000-0000000000f2', '81000000-0000-4000-8000-0000000000b3', :A, 1);
INSERT INTO public.novedades_adjuntos (novedad_id, storage_path, created_by)
  VALUES ('81000000-0000-4000-8000-0000000000f3', 'x/adjunto.jpg', pg_temp.u('prof'));
INSERT INTO public.paciente_estado_historial (animal_id, establecimiento_id, version, accion, vital_anterior, presencia_anterior,
    vital_nuevo, presencia_nueva, fecha_efectiva, actor_id, novedad_id, motivo)
  SELECT '81000000-0000-4000-8000-0000000000b7', :B, 1, 'verificar_presencia', 'vivo', 'presente', 'vivo', 'presente', '2026-12-15', pg_temp.u('admin'), NULL, 'T81 ficticio';
-- El historial de estado que respalda la novedad f5 (se inserta tras crear el paciente de Beta).
INSERT INTO public.paciente_estado_historial (animal_id, establecimiento_id, version, accion, vital_anterior, presencia_anterior,
    vital_nuevo, presencia_nueva, fecha_efectiva, actor_id, novedad_id, novedad_referencia_id, motivo)
  SELECT '81000000-0000-4000-8000-0000000000b7', :B, 2, 'confirmar_fallecimiento', 'vivo', 'presente', 'fallecido', 'presente', '2026-12-15', pg_temp.u('admin'),
         NULL, '81000000-0000-4000-8000-0000000000f5', 'T81 ficticio';
-- Las pruebas parten del invariante: el estado ya existe y f5 está activa.
\set P1 '''81000000-0000-4000-8000-0000000000b1'''
\set P2 '''81000000-0000-4000-8000-0000000000b2'''
\set P3 '''81000000-0000-4000-8000-0000000000b3'''
\set P4 '''81000000-0000-4000-8000-0000000000b4'''
\set P5 '''81000000-0000-4000-8000-0000000000b5'''
\set P6 '''81000000-0000-4000-8000-0000000000b6'''
\set P7 '''81000000-0000-4000-8000-0000000000b7'''
\set P8 '''81000000-0000-4000-8000-0000000000b8'''
\set P9 '''81000000-0000-4000-8000-0000000000b9'''
\set PHT '''81000000-0000-4000-8000-0000000000ba'''
\set PHU '''81000000-0000-4000-8000-0000000000bb'''
\set PHP '''81000000-0000-4000-8000-0000000000bc'''
\set L1 '''81000000-0000-4000-8000-0000000000a1'''
\set L2 '''81000000-0000-4000-8000-0000000000a2'''
\set L3 '''81000000-0000-4000-8000-0000000000a3'''
\set L4 '''81000000-0000-4000-8000-0000000000a4'''
\set L5 '''81000000-0000-4000-8000-0000000000a5'''
\set PDV '''81000000-0000-4000-8000-0000000000bd'''
\set V1 '''81000000-0000-4000-8000-0000000000d1'''
\set V2 '''81000000-0000-4000-8000-0000000000d2'''
\set V3 '''81000000-0000-4000-8000-0000000000d3'''
\set O1 '''81000000-0000-4000-8000-0000000000e1'''
\set O2 '''81000000-0000-4000-8000-0000000000e2'''
\set O3 '''81000000-0000-4000-8000-0000000000e3'''
\set N1 '''81000000-0000-4000-8000-0000000000f1'''
\set N2 '''81000000-0000-4000-8000-0000000000f2'''
\set N3 '''81000000-0000-4000-8000-0000000000f3'''
\set N4 '''81000000-0000-4000-8000-0000000000f4'''
\set N5 '''81000000-0000-4000-8000-0000000000f5'''

SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
-- Perfiles auxiliares: Asistente, profesional inactivo y administrador inactivo (se cambian y se descartan).
UPDATE public.perfiles SET rol = 'ASISTENTE_VETERINARIO' WHERE id = pg_temp.u('opB');
INSERT INTO public.establecimientos_usuarios (perfil_id, establecimiento_id) VALUES (pg_temp.u('opB'), :A) ON CONFLICT DO NOTHING;
INSERT INTO us VALUES ('asis', pg_temp.u('opB'));

-- ══ NOVEDADES ═══════════════════════════════════════════════════════════
SELECT pg_temp.t('N01 admin envía novedad a la Papelera', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_novedad(%L)', :N1)), 'OK:1');
SELECT pg_temp.t('N02 el profesional ya no la ve', pg_temp.q(pg_temp.u('prof'), format('SELECT id FROM public.novedades_establecimiento WHERE id = %L', :N1)), '');
SELECT pg_temp.t('N03 ni el administrador la ve en la vista normal', pg_temp.q(pg_temp.u('admin'), format('SELECT id FROM public.novedades_establecimiento WHERE id = %L', :N1)), '');
SELECT pg_temp.t('N04 la Papelera la lista', pg_temp.q(pg_temp.u('admin'), format('SELECT descripcion FROM public.listar_novedades_papelera(%L)', :A)), 'T81 novedad simple');
SELECT pg_temp.t('N05 profesional no lista la Papelera', pg_temp.q(pg_temp.u('prof'), format('SELECT descripcion FROM public.listar_novedades_papelera(%L)', :A)), '~ERR:42501');
SELECT pg_temp.t('N06 profesional no restaura', pg_temp.run(pg_temp.u('prof'), format('SELECT public.restore_novedad(%L)', :N1)), '~ERR:42501');
SELECT pg_temp.t('N07 profesional no elimina definitivamente', pg_temp.run(pg_temp.u('prof'), format('SELECT public.hard_delete_novedad(%L)', :N1)), '~ERR:42501');
SELECT pg_temp.t('N08 asistente no restaura', pg_temp.run(pg_temp.u('asis'), format('SELECT public.restore_novedad(%L)', :N1)), '~ERR:42501');
SELECT pg_temp.t('N09 admin restaura', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_novedad(%L)', :N1)), 'OK:1');
SELECT pg_temp.t('N10 vuelve a verse', pg_temp.q(pg_temp.u('prof'), format('SELECT descripcion FROM public.novedades_establecimiento WHERE id = %L', :N1)), 'T81 novedad simple');
SELECT pg_temp.t('N11 profesional no envía a la Papelera', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_novedad(%L)', :N1)), '~ERR:42501');
SELECT pg_temp.t('N12 operador autor no envía a la Papelera', pg_temp.run(pg_temp.u('op'), format('SELECT public.soft_delete_novedad(%L)', :N4)), '~ERR:42501');
SELECT pg_temp.t('N13 escritura directa de deleted_at por el cliente (admin)', pg_temp.run(pg_temp.u('admin'), format('UPDATE public.novedades_establecimiento SET deleted_at = now() WHERE id = %L', :N1)), '~ERR:42501');
SELECT pg_temp.t('N14 escritura directa de deleted_at por el cliente (profesional)', pg_temp.run(pg_temp.u('prof'), format('UPDATE public.novedades_establecimiento SET deleted_at = now() WHERE id = %L', :N1)), '~ERR:42501');
SELECT pg_temp.t('N15 alta directa en la Papelera', pg_temp.run(pg_temp.u('prof'), format($c$INSERT INTO public.novedades_establecimiento (establecimiento_id, fecha, tipo, descripcion, created_by, deleted_at) VALUES (%L, '2026-12-16', 'otro', 'T81 alta eliminada', %L, now())$c$, :A, pg_temp.u('prof'))), '~ERR:42501');
SELECT pg_temp.t('N16 eliminar definitivamente una activa', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_novedad(%L)', :N1)), '~ERR:22023');
SELECT pg_temp.t('N17 la novedad que respalda un estado no va a la Papelera', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_novedad(%L)', :N5)), '~ERR:22023:.*cambio de estado');
SELECT pg_temp.t('N18 admin envía y elimina definitivamente', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_novedad(%L)', :N1)) || '/' || pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_novedad(%L)', :N1)), 'OK:1/OK:1');
SELECT pg_temp.t('N19 la fila ya no existe', (SELECT count(*)::text FROM public.novedades_establecimiento WHERE id = :N1), '0');
SELECT pg_temp.t('N20 adjuntos exigen confirmación', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_novedad(%L)', :N3)) || '/' || pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_novedad(%L)', :N3)), '~^OK:1/ERR:22023:.*adjunto');
SELECT pg_temp.t('N21 con confirmación elimina la novedad', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_novedad(%L, true)', :N3)), 'OK:1');
SELECT pg_temp.t('N21b y su adjunto', (SELECT count(*)::text FROM public.novedades_adjuntos WHERE novedad_id = :N3), '0');

-- ══ PACIENTES (Catastro) ════════════════════════════════════════════════
SELECT pg_temp.t('P01 profesional envía un duplicado sin dependencias', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_animal(%L)', :P1)), 'OK:1');
SELECT pg_temp.t('P02 deja de verse (profesional)', pg_temp.q(pg_temp.u('prof'), format('SELECT id FROM public.animales WHERE id = %L', :P1)), '');
SELECT pg_temp.t('P03 deja de verse (administrador)', pg_temp.q(pg_temp.u('admin'), format('SELECT id FROM public.animales WHERE id = %L', :P1)), '');
SELECT pg_temp.t('P04 deja de contarse', pg_temp.q(pg_temp.u('prof'), format($c$SELECT count(*) FROM public.animales WHERE establecimiento_actual_id = %L AND nombre = 'T81 duplicado simple'$c$, :A)), '0');
SELECT pg_temp.t('P05 la Papelera lo lista con quién y cuándo', pg_temp.q(pg_temp.u('admin'), format('SELECT nombre || ''|'' || deleted_by_nombre FROM public.listar_animales_papelera(%L)', :A)), 'T81 duplicado simple|Profesional Ficticio');
SELECT pg_temp.t('P06 la Papelera de Alfa no muestra Beta', pg_temp.q(pg_temp.u('admin'), format('SELECT nombre FROM public.listar_animales_papelera(%L)', :B)), '');
SELECT pg_temp.t('P07 profesional no lista la Papelera', pg_temp.q(pg_temp.u('prof'), format('SELECT nombre FROM public.listar_animales_papelera(%L)', :A)), '~ERR:42501');
SELECT pg_temp.t('P08 profesional no restaura', pg_temp.run(pg_temp.u('prof'), format('SELECT public.restore_animal(%L)', :P1)), '~ERR:42501');
SELECT pg_temp.t('P09 profesional no elimina definitivamente', pg_temp.run(pg_temp.u('prof'), format('SELECT public.hard_delete_animal(%L)', :P1)), '~ERR:42501');
SELECT pg_temp.t('P10 operador no envía a la Papelera', pg_temp.run(pg_temp.u('op'), format('SELECT public.soft_delete_animal(%L)', :P6)), '~ERR:42501');
SELECT pg_temp.t('P11 asistente no envía a la Papelera', pg_temp.run(pg_temp.u('asis'), format('SELECT public.soft_delete_animal(%L)', :P6)), '~ERR:42501');
SELECT pg_temp.t('P12 profesional de otro establecimiento', pg_temp.run(pg_temp.u('profB'), format('SELECT public.soft_delete_animal(%L)', :P6)), '~ERR:42501');
SELECT pg_temp.t('P13 anon sin permiso de ejecución', pg_temp.run(NULL, format('SELECT public.soft_delete_animal(%L)', :P6), 'anon'), '~ERR:42501');
SELECT pg_temp.t('P14 sin identidad', pg_temp.run(NULL, format('SELECT public.soft_delete_animal(%L)', :P6)), '~ERR:42501');
SELECT pg_temp.t('P15 escritura directa por el cliente', pg_temp.run(pg_temp.u('prof'), format('UPDATE public.animales SET deleted_at = now() WHERE id = %L', :P6)), '~ERR:42501');
SELECT pg_temp.t('P16 con atención clínica no se envía', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P2)), '~ERR:22023:.*atención');
SELECT pg_temp.t('P17 con novedad activa no se envía', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P3)), '~ERR:22023:.*novedad');
SELECT pg_temp.t('P18 con observación activa no se envía', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P4)), '~ERR:22023:.*observación');
SELECT pg_temp.t('P19 con historial de estado no se envía', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P7)), '~ERR:22023:.*estado');
SELECT pg_temp.t('P20 doble envío', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P1)), '~ERR:(22023|42501)');
SELECT pg_temp.t('P21 no se crean vínculos contra un paciente en la Papelera (novedad)', pg_temp.run(pg_temp.u('admin'), format($c$INSERT INTO public.novedades_animales (novedad_id, animal_id, establecimiento_id, orden) VALUES (%L, %L, %L, 2)$c$, :N4, :P1, :A)), '~ERR:22023');
SELECT pg_temp.t('P22 ni asignaciones a lote', pg_temp.run(pg_temp.u('admin'), format($c$INSERT INTO public.lotes_animales (id, animal_id, lote_id) VALUES (gen_random_uuid(), %L, %L)$c$, :P1, :L1)), '~ERR:22023');
SELECT pg_temp.t('P23 ni observaciones', pg_temp.run(pg_temp.u('admin'), format($c$INSERT INTO public.observaciones_campo (establecimiento_id, animal_id, descripcion) VALUES (%L, %L, 'T81 sobre eliminado')$c$, :A, :P1)), '~ERR:22023');
SELECT pg_temp.t('P24 ni cambios de estado', pg_temp.run(NULL, format($c$INSERT INTO public.paciente_estado (animal_id, vital, presencia, version, fecha_efectiva, ultima_accion) VALUES (%L, 'vivo', 'presente', 1, '2026-12-15', 'verificar_presencia')$c$, :P1), 'postgres'), '~ERR:22023');
SELECT pg_temp.t('P25 eliminar definitivamente uno activo', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_animal(%L)', :P6)), '~ERR:22023');
SELECT pg_temp.t('P26 admin restaura', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_animal(%L)', :P1)), 'OK:1');
SELECT pg_temp.t('P27 vuelve a verse y a contarse', pg_temp.q(pg_temp.u('prof'), format('SELECT nombre FROM public.animales WHERE id = %L', :P1)), 'T81 duplicado simple');
SELECT pg_temp.t('P28 restaurar uno que no está en la Papelera', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_animal(%L)', :P1)), '~ERR:22023');
SELECT pg_temp.t('P29 duplicado sin dependencias: admin envía y elimina; devuelve la foto', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P1)) || '/' || pg_temp.q(pg_temp.u('admin'), format('SELECT public.hard_delete_animal(%L)', :P1)), '~OK:1/.*"foto_path": "x/foto-b1.jpg".*"foto_compartida": false');
SELECT pg_temp.t('P30 la fila ya no existe', (SELECT count(*)::text FROM public.animales WHERE id = :P1), '0');
SELECT pg_temp.t('P30b lote con pacientes asignados no se envía', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_lote(%L)', :L2)), '~ERR:22023:.*paciente');
-- Paciente en lote: la membresía abierta no bloquea el envío; sí exige confirmación al eliminar.
SELECT pg_temp.t('P31 paciente con asignación a lote se envía', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_animal(%L)', :P5)), 'OK:1');
SELECT pg_temp.t('P32 eliminar sin confirmar la membresía', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_animal(%L)', :P5)), '~ERR:22023:.*asignación');
SELECT pg_temp.t('P33 con confirmación elimina el paciente', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_animal(%L, true)', :P5)), 'OK:1');
SELECT pg_temp.t('P33b y su membresía', (SELECT count(*)::text FROM public.lotes_animales WHERE animal_id = :P5), '0');
-- Dependencias en la Papelera también bloquean la eliminación definitiva.
SELECT pg_temp.t('P34 novedad vinculada en la Papelera: el paciente se puede enviar', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_novedad(%L)', :N2)) || '/' || pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P3)), 'OK:1/OK:1');
SELECT pg_temp.t('P35 pero no se elimina definitivamente', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_animal(%L)', :P3)), '~ERR:22023:.*novedad');
SELECT pg_temp.t('P36 la novedad no se restaura mientras su paciente esté en la Papelera', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_novedad(%L)', :N2)), '~ERR:22023:.*Papelera');
SELECT pg_temp.t('P37 restaurando primero el paciente, sí', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_animal(%L)', :P3)) || '/' || pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_novedad(%L)', :N2)), 'OK:1/OK:1');
SELECT pg_temp.t('P38 la atención clínica sigue viendo a su paciente', pg_temp.q(pg_temp.u('admin'), format('SELECT a.nombre FROM public.atenciones_clinicas c JOIN public.animales a ON a.id = c.animal_id WHERE c.id = %L', '81000000-0000-4000-8000-0000000000c1')), 'T81 con atencion');

-- ══ LOTES ═══════════════════════════════════════════════════════════════
SELECT pg_temp.t('L02 lote vacío: el profesional lo envía', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_lote(%L)', :L1)), 'OK:1');
SELECT pg_temp.t('L03 deja de verse', pg_temp.q(pg_temp.u('prof'), format('SELECT id FROM public.lotes WHERE id = %L', :L1)), '');
SELECT pg_temp.t('L04 operador no envía', pg_temp.run(pg_temp.u('op'), format('SELECT public.soft_delete_lote(%L)', :L3)), '~ERR:42501');
SELECT pg_temp.t('L05 la Papelera lo lista', pg_temp.q(pg_temp.u('admin'), format('SELECT nombre FROM public.listar_lotes_papelera(%L)', :A)), 'T81 Lote vacio');
SELECT pg_temp.t('L06 no se asigna un paciente a un lote en la Papelera', pg_temp.run(pg_temp.u('admin'), format($c$INSERT INTO public.lotes_animales (id, animal_id, lote_id) VALUES (gen_random_uuid(), %L, %L)$c$, :P3, :L1)), '~ERR:22023');
SELECT pg_temp.t('L07 no se crea una visita en un lote en la Papelera', pg_temp.run(pg_temp.u('admin'), format($c$INSERT INTO public.visitas (establecimiento_id, lote_id, fecha, tipo, estado) VALUES (%L, %L, '2026-12-20', 'sanitaria', 'programada')$c$, :A, :L1)), '~ERR:22023');
SELECT pg_temp.t('L08 escritura directa', pg_temp.run(pg_temp.u('prof'), format('UPDATE public.lotes SET deleted_at = now() WHERE id = %L', :L3)), '~ERR:42501');
SELECT pg_temp.t('L09 lote con historia: se envía pero no se elimina definitivamente', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_lote(%L)', :L3)) || '/' || pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_lote(%L)', :L3)), '~^OK:1/ERR:22023:.*asignación');
SELECT pg_temp.t('L10 profesional no restaura ni elimina', pg_temp.run(pg_temp.u('prof'), format('SELECT public.restore_lote(%L)', :L1)) || '/' || pg_temp.run(pg_temp.u('prof'), format('SELECT public.hard_delete_lote(%L)', :L1)), '~^ERR:42501.*/ERR:42501');
SELECT pg_temp.t('L11 admin restaura', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_lote(%L)', :L1)), 'OK:1');
SELECT pg_temp.t('L12 admin envía y elimina un lote sin historia', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_lote(%L)', :L1)) || '/' || pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_lote(%L)', :L1)), 'OK:1/OK:1');

-- ══ VISITAS ═════════════════════════════════════════════════════════════
SELECT pg_temp.t('V01 visita con atención no se envía', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_visita(%L)', :V3)), '~ERR:22023:.*atención');
SELECT pg_temp.t('V02 visita con observación activa no se envía', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_visita(%L)', :V2)), '~ERR:22023:.*observación');
SELECT pg_temp.t('V03 visita sin dependencias: profesional la envía', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_visita(%L)', :V1)), 'OK:1');
SELECT pg_temp.t('V04 deja de verse', pg_temp.q(pg_temp.u('prof'), format('SELECT id FROM public.visitas WHERE id = %L', :V1)), '');
SELECT pg_temp.t('V05 no admite observaciones nuevas', pg_temp.run(pg_temp.u('admin'), format($c$INSERT INTO public.observaciones_campo (establecimiento_id, visita_id, descripcion) VALUES (%L, %L, 'T81 sobre visita eliminada')$c$, :A, :V1)), '~ERR:22023');
SELECT pg_temp.t('V06 operador no envía', pg_temp.run(pg_temp.u('op'), format('SELECT public.soft_delete_visita(%L)', :V1)), '~ERR:42501');
SELECT pg_temp.t('V07 escritura directa', pg_temp.run(pg_temp.u('prof'), format('UPDATE public.visitas SET deleted_at = now() WHERE id = %L', :V2)), '~ERR:42501');
SELECT pg_temp.t('V08 la Papelera la lista', pg_temp.q(pg_temp.u('admin'), format('SELECT estado FROM public.listar_visitas_papelera(%L)', :A)), 'programada');
SELECT pg_temp.t('V09 admin restaura y la visita reaparece', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_visita(%L)', :V1)) || '/' || pg_temp.q(pg_temp.u('prof'), format('SELECT id FROM public.visitas WHERE id = %L', :V1)), 'OK:1/' || '81000000-0000-4000-8000-0000000000d1');
SELECT pg_temp.t('V10 admin envía y elimina definitivamente', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_visita(%L)', :V1)) || '/' || pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_visita(%L)', :V1)), 'OK:1/OK:1');

-- ══ OBSERVACIONES ═══════════════════════════════════════════════════════
SELECT pg_temp.t('O01 el operador envía la suya', pg_temp.run(pg_temp.u('op'), format('SELECT public.soft_delete_observacion(%L)', :O2)), 'OK:1');
SELECT pg_temp.t('O02 el operador no envía la ajena', pg_temp.run(pg_temp.u('op'), format('SELECT public.soft_delete_observacion(%L)', :O3)), '~ERR:42501');
SELECT pg_temp.t('O03 el asistente no envía', pg_temp.run(pg_temp.u('asis'), format('SELECT public.soft_delete_observacion(%L)', :O3)), '~ERR:42501');
SELECT pg_temp.t('O04 el profesional envía cualquiera', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_observacion(%L)', :O3)), 'OK:1');
SELECT pg_temp.t('O05 dejan de verse', pg_temp.q(pg_temp.u('admin'), format('SELECT id FROM public.observaciones_campo WHERE id IN (%L, %L)', :O2, :O3)), '');
SELECT pg_temp.t('O06 el operador no restaura ni elimina', pg_temp.run(pg_temp.u('op'), format('SELECT public.restore_observacion(%L)', :O2)) || '/' || pg_temp.run(pg_temp.u('op'), format('SELECT public.hard_delete_observacion(%L)', :O2)), '~^ERR:42501.*/ERR:42501');
SELECT pg_temp.t('O07 escritura directa', pg_temp.run(pg_temp.u('prof'), format('UPDATE public.observaciones_campo SET deleted_at = now() WHERE id = %L', :O1)), '~ERR:42501');
SELECT pg_temp.t('O08 la Papelera las lista', pg_temp.q(pg_temp.u('admin'), format('SELECT descripcion FROM public.listar_observaciones_papelera(%L)', :A)), 'T81 obs del operador,T81 obs del profesional');
SELECT pg_temp.t('O09 el paciente ya no tiene observación activa: ahora se envía', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P4)), 'OK:1');
SELECT pg_temp.t('O10 la observación no se restaura con su paciente en la Papelera', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_observacion(%L)', :O2)), '~ERR:22023:.*Papelera');
SELECT pg_temp.t('O11 admin restaura la otra', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_observacion(%L)', :O3)), 'OK:1');
SELECT pg_temp.t('O12 admin elimina definitivamente la de la Papelera', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_observacion(%L)', :O2)), 'OK:1');
SELECT pg_temp.t('O13 eliminar definitivamente una activa', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_observacion(%L)', :O3)), '~ERR:22023');

-- ══ BIT-81 — 03 · HISTORIALES DEL PACIENTE ══════════════════════════════
SELECT pg_temp.t('HI01 el historial de tutores impide enviar al paciente a la Papelera', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :PHT)), '~ERR:22023:.*historial de tutores');
SELECT pg_temp.t('HI02 el historial de ubicaciones también', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_animal(%L)', :PHU)), '~ERR:22023:.*historial de ubicación o traslado');
SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
-- Un paciente que YA estaba en la Papelera y luego recibe historial (carga posterior): la eliminación definitiva se bloquea con motivo.
UPDATE public.animales SET deleted_at = now(), deleted_by = pg_temp.u('admin') WHERE id = :PHP;
INSERT INTO public.animales_tutores_historial (animal_id) VALUES (:PHP);
INSERT INTO public.animales_ubicaciones_historial (animal_id) VALUES (:PHP);
SELECT pg_temp.t('HI03 la eliminación definitiva se bloquea con ambos motivos', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_animal(%L)', :PHP)), '~ERR:22023:.*historial de tutores.*historial de ubicación o traslado');
SELECT pg_temp.t('HI04 la Papelera muestra los bloqueos para la interfaz', pg_temp.q(pg_temp.u('admin'), format('SELECT bloqueos::text FROM public.listar_animales_papelera(%L) WHERE id = %L', :A, :PHP)), '~historial_tutores.*historial_ubicaciones|historial_ubicaciones.*historial_tutores');
SELECT pg_temp.t('HI05 la historia no se borró ni se fusionó', (SELECT (SELECT count(*) FROM public.animales_tutores_historial WHERE animal_id IN (:PHT, :PHP))::text || '/' || (SELECT count(*) FROM public.animales_ubicaciones_historial WHERE animal_id IN (:PHU, :PHP))::text), '2/2');
SELECT pg_temp.t('HI06 restaurar al paciente con historial sí se puede (no se pierde nada)', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_animal(%L)', :PHP)), 'OK:1');

-- ══ BIT-81 — 03 · FOTO COMPARTIDA ═══════════════════════════════════════
SELECT pg_temp.t('FO01 envía el paciente con foto compartida', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P8)), 'OK:1');
SELECT pg_temp.t('FO02 al eliminarlo no se ofrece retirar la foto: otro paciente la usa', pg_temp.q(pg_temp.u('admin'), format('SELECT public.hard_delete_animal(%L)', :P8)), '~"foto_path": null.*"foto_compartida": true');
SELECT pg_temp.t('FO03 el otro paciente conserva su foto', (SELECT foto_path FROM public.animales WHERE id = :P9), 'x/compartida.jpg');
SELECT pg_temp.t('FO04 sin compartir, la foto se ofrece para retirarla', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P9)) || '/' || pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_animal(%L)', :P9)), '~OK:1/OK:1');

-- ══ BIT-81 — 03 · DELETE DIRECTO CERRADO PARA TODOS LOS ROLES DE APLICACIÓN ═══
SELECT set_config('request.jwt.claim.sub', pg_temp.u('admin')::text, true);
INSERT INTO public.lotes (id, establecimiento_id, nombre) VALUES
  ('81000000-0000-4000-8000-0000000000a4', :A, 'T81 lote para borrado directo'),
  ('81000000-0000-4000-8000-0000000000a5', :A, 'T81 lote para desvincular');
INSERT INTO public.animales (id, establecimiento_actual_id, nombre, especie) VALUES ('81000000-0000-4000-8000-0000000000bd', :A, 'T81 desvinculable', 'equino');
INSERT INTO public.lotes_animales (id, animal_id, lote_id) VALUES (gen_random_uuid(), '81000000-0000-4000-8000-0000000000bd', '81000000-0000-4000-8000-0000000000a5');
SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
SELECT pg_temp.t(format('DEL %s como %s: sin privilegio', x.tabla, x.rol),
       pg_temp.run(CASE WHEN x.rol = 'anon' THEN NULL ELSE pg_temp.u(x.rol) END, format('DELETE FROM public.%I WHERE id = gen_random_uuid()', x.tabla),
                   CASE WHEN x.rol = 'anon' THEN 'anon' ELSE 'authenticated' END), '~ERR:42501')
  FROM (VALUES ('lotes'), ('visitas'), ('observaciones_campo'), ('animales'), ('novedades_establecimiento')) AS t(tabla)
  CROSS JOIN (VALUES ('admin'), ('prof'), ('op'), ('profB'), ('anon')) AS r(rol) CROSS JOIN LATERAL (SELECT t.tabla, r.rol) AS x;
SELECT pg_temp.t(format('TRUNC %s: authenticated y anon sin privilegio', tabla),
       (has_table_privilege('authenticated', 'public.' || tabla, 'TRUNCATE') OR has_table_privilege('anon', 'public.' || tabla, 'TRUNCATE'))::text, 'false')
  FROM unnest(ARRAY['lotes','visitas','observaciones_campo','animales','novedades_establecimiento']) AS tabla;
SELECT pg_temp.t('DEL ninguna policy DELETE queda sobre las 5 tablas', (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public' AND cmd IN ('DELETE', 'ALL')
        AND tablename IN ('lotes','visitas','observaciones_campo','animales','novedades_establecimiento')), '0');
-- Una fila real tampoco se puede borrar por la API: se cuenta antes y después.
SELECT pg_temp.t('DEL01 profesional intenta borrar un lote real', pg_temp.run(pg_temp.u('prof'), format('DELETE FROM public.lotes WHERE id = %L', :L4)), '~ERR:42501');
SELECT pg_temp.t('DEL02 administrador intenta borrar una observación real', pg_temp.run(pg_temp.u('admin'), format('DELETE FROM public.observaciones_campo WHERE id = %L', :O1)), '~ERR:42501');
SELECT pg_temp.t('DEL03 los registros siguen ahí', (SELECT (SELECT count(*) FROM public.lotes WHERE id = :L4)::text || '/' || (SELECT count(*) FROM public.observaciones_campo WHERE id = :O1)::text), '1/1');
-- Desvinculación legítima (tabla de unión) y escritura de deleted_* siguen como estaban.
SELECT pg_temp.t('LA01 la desvinculación Paciente↔Lote sigue permitida a admin/profesional (no es eliminar un registro)',
       pg_temp.run(pg_temp.u('prof'), format('DELETE FROM public.lotes_animales WHERE animal_id = %L', :PDV)), 'OK:1');
SELECT pg_temp.t('LA02 el operador de campo no desvincula', pg_temp.run(pg_temp.u('op'), format('DELETE FROM public.lotes_animales WHERE animal_id = %L', :PDV)), '~OK:0|ERR:42501');
SELECT pg_temp.t('LA03 ni siquiera un perfil de otro establecimiento', pg_temp.run(pg_temp.u('profB'), format('DELETE FROM public.lotes_animales WHERE animal_id = %L', :PDV)), '~OK:0|ERR:42501');
SELECT pg_temp.t('LA04 el paciente desvinculado sigue existiendo', (SELECT count(*)::text FROM public.animales WHERE id = :PDV), '1');
SELECT pg_temp.t('BL01 las funciones de la Papelera siguen pudiendo borrar (SECURITY DEFINER)',
       pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_lote(%L)', :L4)) || '/' || pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_lote(%L)', :L4)), 'OK:1/OK:1');
SELECT pg_temp.t('BL02 la baseline para el rollback está guardada y no es legible por la aplicación',
       (SELECT count(*)::text FROM public.bit81_baseline) || '/' || pg_temp.run(pg_temp.u('admin'), 'SELECT * FROM public.bit81_baseline'), '~^[1-9][0-9]*/ERR:42501');

-- ══ PERFIL DESACTIVADO ══════════════════════════════════════════════════
SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
UPDATE public.perfiles SET activo = false WHERE id = pg_temp.u('prof');
SELECT pg_temp.t('D01 profesional desactivado no envía', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_lote(%L)', :L2)), '~ERR:42501');
SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
UPDATE public.perfiles SET activo = true WHERE id = pg_temp.u('prof');
SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
-- El Lab protege al último administrador (BIT-75): se suspende SOLO dentro de esta transacción descartable.
ALTER TABLE public.perfiles DISABLE TRIGGER bit75_proteger_ultimo_admin;
UPDATE public.perfiles SET activo = false WHERE id = pg_temp.u('admin');
SELECT pg_temp.t('D02 administrador desactivado no restaura', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_animal(%L)', :P4)), '~ERR:42501');
SELECT pg_temp.t('D03 ni elimina definitivamente', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_animal(%L)', :P4)), '~ERR:42501');
SELECT pg_temp.t('D04 ni lista la Papelera', pg_temp.q(pg_temp.u('admin'), format('SELECT nombre FROM public.listar_animales_papelera(%L)', :A)), '~ERR:42501');
SELECT pg_temp.t('D05 ni las funciones de novedades', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_novedad(%L)', :N2)), '~ERR:42501');
SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
UPDATE public.perfiles SET activo = true WHERE id = pg_temp.u('admin');

-- ══ HELPERS NO EXPUESTOS ════════════════════════════════════════════════
SELECT pg_temp.t('H01 el cliente no ejecuta el contador interno', pg_temp.run(pg_temp.u('admin'), $c$SELECT public.bit81_contar('animales', 'id', gen_random_uuid())$c$), '~ERR:42501');
SELECT pg_temp.t('H02 ni los bloqueos', pg_temp.run(pg_temp.u('admin'), format('SELECT public.bit81_bloqueos_animal(%L, true)', :P2)), '~ERR:42501');
SELECT pg_temp.t('H03 anon tampoco', pg_temp.run(NULL, format('SELECT public.bit81_exigir_rol(ARRAY[%L])', 'ADMINISTRADOR'), 'anon'), '~ERR:42501');

SELECT CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS r, n, CASE WHEN ok THEN '' ELSE 'got=' || coalesce(got, 'NULL') || ' esperado=' || esp END AS detalle FROM res ORDER BY n;
SELECT count(*) FILTER (WHERE ok) AS pass, count(*) FILTER (WHERE NOT ok) AS fail, count(*) AS total FROM res;
ROLLBACK;
