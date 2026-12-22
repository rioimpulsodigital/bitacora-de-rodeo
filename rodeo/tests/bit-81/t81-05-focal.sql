-- BIT-81 — 05 · PRUEBAS FOCALES DEL DELTA (H1 traslado de la Papelera, historiales reales, Jornada con Visita). No repite la batería completa.
-- (cabecera heredada) Pruebas de servidor de la Papelera transversal (Laboratorio, datos ficticios, TODO dentro de una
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

-- ── Fixtures ───────────────────────────────────────────────────────────
SELECT set_config('request.jwt.claim.sub', pg_temp.u('admin')::text, true);
\set A '''11111111-1111-4111-8111-111111111111'''
\set B '''22222222-2222-4222-8222-222222222222'''
\set P1 '''81500000-0000-4000-8000-0000000000b1'''
\set P2 '''81500000-0000-4000-8000-0000000000b2'''
\set P3 '''81500000-0000-4000-8000-0000000000b3'''
\set L1 '''81500000-0000-4000-8000-0000000000a1'''
\set V1 '''81500000-0000-4000-8000-0000000000d1'''
\set O1 '''81500000-0000-4000-8000-0000000000e1'''
\set N1 '''81500000-0000-4000-8000-0000000000f1'''
INSERT INTO public.animales (id, establecimiento_actual_id, nombre, especie) VALUES
  (:P1, :A, 'T81-05 en la Papelera', 'equino'), (:P2, :A, 'T81-05 activo', 'equino'), (:P3, :A, 'T81-05 restaurable', 'equino');
INSERT INTO public.lotes (id, establecimiento_id, nombre) VALUES (:L1, :A, 'T81-05 lote');
INSERT INTO public.novedades_establecimiento (id, establecimiento_id, fecha, tipo, descripcion, created_by) VALUES (:N1, :A, '2026-12-15', 'otro', 'T81-05 novedad', pg_temp.u('prof'));

-- ══ H1 · UN REGISTRO EN LA PAPELERA NO SE TRASLADA ══════════════════════
SELECT pg_temp.t('TR00 prerrequisito: la función de traslado es SECURITY DEFINER (la que elude RLS)', (SELECT prosecdef::text FROM pg_proc WHERE oid = 'public.bit70_trasladar_paciente(uuid,uuid,uuid,text,text)'::regprocedure), 'true');
SELECT pg_temp.t('TR01 el administrador envía el paciente a la Papelera', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P1)), 'OK:1');
SELECT pg_temp.t('TR02 bit70_trasladar_paciente rechaza al paciente en la Papelera (administrador con acceso a ambos establecimientos)',
  pg_temp.run(pg_temp.u('admin'), format('SELECT public.bit70_trasladar_paciente(%L, %L, %L, NULL, NULL)', :P1, :A, :B)), '~ERR:22023:.*Papelera.*no se puede trasladar');
SELECT pg_temp.t('TR03 el paciente sigue en la Papelera de su establecimiento de origen',
  pg_temp.q(pg_temp.u('admin'), format('SELECT nombre FROM public.listar_animales_papelera(%L) WHERE id = %L', :A, :P1)), 'T81-05 en la Papelera');
SELECT pg_temp.t('TR04 y no apareció en la Papelera del destino',
  pg_temp.q(pg_temp.u('admin'), format('SELECT nombre FROM public.listar_animales_papelera(%L) WHERE id = %L', :B, :P1)), '');
SELECT pg_temp.t('TR05 su establecimiento no cambió', (SELECT establecimiento_actual_id::text FROM public.animales WHERE id = :P1), '11111111-1111-4111-8111-111111111111');
SELECT pg_temp.t('TR06 tampoco por SQL directo con el rol dueño (la guardia no depende del rol)',
  pg_temp.run(NULL, format('UPDATE public.animales SET establecimiento_actual_id = %L WHERE id = %L', '22222222-2222-4222-8222-222222222222', :P1), 'postgres'), '~ERR:22023:.*no se puede trasladar');
SELECT pg_temp.t('TR07 ni cambiando el establecimiento en el mismo UPDATE que lo restaura',
  pg_temp.run(NULL, format('UPDATE public.animales SET deleted_at = NULL, deleted_by = NULL, establecimiento_actual_id = %L WHERE id = %L', '22222222-2222-4222-8222-222222222222', :P1), 'postgres'), '~ERR:22023');
SELECT pg_temp.t('TR08 el rechazo no dejó cerradas las membresías de lote (la transacción de la función se revirtió)',
  (SELECT count(*)::text FROM public.lotes_animales WHERE animal_id = :P1 AND fecha_fin IS NOT NULL), '0');
SELECT pg_temp.t('TR09 el rechazo es el mismo para un profesional con acceso solo al origen (sin filtrar información)',
  pg_temp.run(pg_temp.u('prof'), format('SELECT public.bit70_trasladar_paciente(%L, %L, %L, NULL, NULL)', :P1, :A, :B)), '~ERR:(42501|22023)');
-- Restauración intacta: sigue siendo posible y no toca el establecimiento.
SELECT pg_temp.t('TR10 la restauración del paciente en la Papelera sigue funcionando', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_animal(%L)', :P1)), 'OK:1');
SELECT pg_temp.t('TR11 restaurado, vuelve a estar activo en su establecimiento', (SELECT (deleted_at IS NULL)::text || '/' || establecimiento_actual_id::text FROM public.animales WHERE id = :P1), 'true/11111111-1111-4111-8111-111111111111');
-- Traslado de activos intacto.
SELECT pg_temp.t('TR12 un paciente activo se traslada como siempre', pg_temp.run(pg_temp.u('admin'), format('SELECT public.bit70_trasladar_paciente(%L, %L, %L, NULL, NULL)', :P2, :A, :B)), 'OK:1');
SELECT pg_temp.t('TR13 el activo quedó en el destino', (SELECT establecimiento_actual_id::text FROM public.animales WHERE id = :P2), '22222222-2222-4222-8222-222222222222');
SELECT pg_temp.t('TR14 el paciente restaurado también se traslada después', pg_temp.run(pg_temp.u('admin'), format('SELECT public.bit70_trasladar_paciente(%L, %L, %L, NULL, NULL)', :P1, :A, :B)), 'OK:1');
SELECT pg_temp.t('TR15 y puede enviarse a la Papelera ya en el destino (orden legítimo: primero traslado, luego Papelera)', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P1)), 'OK:1');
-- Otras entidades: la guardia es genérica.
SELECT pg_temp.t('TR20 lote en la Papelera no cambia de establecimiento', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_lote(%L)', :L1)), 'OK:1');
SELECT pg_temp.t('TR21 …ni por SQL directo', pg_temp.run(NULL, format('UPDATE public.lotes SET establecimiento_id = %L WHERE id = %L', '22222222-2222-4222-8222-222222222222', :L1), 'postgres'), '~ERR:22023:.*no se puede trasladar');
SELECT pg_temp.t('TR22 novedad en la Papelera tampoco', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_novedad(%L)', :N1)), 'OK:1');
SELECT pg_temp.t('TR23 …ni por SQL directo', pg_temp.run(NULL, format('UPDATE public.novedades_establecimiento SET establecimiento_id = %L WHERE id = %L', '22222222-2222-4222-8222-222222222222', :N1), 'postgres'), '~ERR:22023:.*no se puede trasladar');
SELECT pg_temp.t('TR24 una edición que no cambia el establecimiento sobre un registro en la Papelera no se confunde con traslado',
  pg_temp.run(NULL, format('UPDATE public.lotes SET nombre = nombre WHERE id = %L', :L1), 'postgres'), 'OK:1');
SELECT pg_temp.t('TR25 restaurar lote y novedad siguen funcionando', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_lote(%L)', :L1)) || '/' || pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_novedad(%L)', :N1)), 'OK:1/OK:1');

-- ══ AUDITORÍA DE FUNCIONES SECURITY DEFINER QUE ESCRIBEN LAS 5 TABLAS ═══
-- Toda función SECURITY DEFINER ajena a BIT-81 que escribe en las 5 tablas y sea ejecutable por la aplicación debe quedar cubierta por
-- la guardia o respetar la Papelera. Si aparece otra, esta prueba falla y obliga a revisarla.
SELECT pg_temp.t('AU01 única función SECURITY DEFINER ajena a BIT-81 que escribe en las tablas de la Papelera: bit70_trasladar_paciente',
  (SELECT coalesce(string_agg(p.proname, ',' ORDER BY p.proname), '') FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND p.proname !~ '^(soft_delete|restore|hard_delete|listar)_' AND p.prosrc !~* 'deleted_at'
      AND p.prosrc ~* '(update|insert into|delete from)\s+(public\.)?(animales|lotes|visitas|observaciones_campo|novedades_establecimiento)\M'),
  'bit70_trasladar_paciente');

-- ══ HISTORIALES REALES (estructura de Producción) ═══════════════════════
SELECT pg_temp.t('HR01 estructura: tutores = id, animal_id, persona_id, fecha_inicio, fecha_fin, created_at',
  (SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'animales_tutores_historial'),
  'id,animal_id,persona_id,fecha_inicio,fecha_fin,created_at');
SELECT pg_temp.t('HR02 estructura: ubicaciones = id, animal_id, establecimiento_id, fecha_inicio, fecha_fin, created_at',
  (SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'animales_ubicaciones_historial'),
  'id,animal_id,establecimiento_id,fecha_inicio,fecha_fin,created_at');
SELECT pg_temp.t('HR03 policies reales: solo SELECT e INSERT en ambos historiales',
  (SELECT string_agg(tablename || ':' || cmd, ',' ORDER BY tablename, cmd) FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE 'animales\_%\_historial'),
  'animales_tutores_historial:INSERT,animales_tutores_historial:SELECT,animales_ubicaciones_historial:INSERT,animales_ubicaciones_historial:SELECT');
-- Un profesional con acceso inserta historial por la API (rol authenticated) y eso bloquea al paciente.
SELECT pg_temp.t('HR04 el profesional inserta historial de tutores (rol authenticated, policy INSERT real)', pg_temp.run(pg_temp.u('prof'), format('INSERT INTO public.animales_tutores_historial (animal_id) VALUES (%L)', :P3)), 'OK:1');
SELECT pg_temp.t('HR05 con ese historial, el paciente no puede ir a la Papelera', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_animal(%L)', :P3)), '~ERR:22023:.*historial de tutores');
SELECT pg_temp.t('HR06 el profesional inserta historial de ubicaciones con establecimiento y fechas', pg_temp.run(pg_temp.u('prof'), format('INSERT INTO public.animales_ubicaciones_historial (animal_id, establecimiento_id, fecha_inicio) VALUES (%L, %L, now())', :P3, :A)), 'OK:1');
SELECT pg_temp.t('HR07 ahora ambos motivos son visibles', pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_animal(%L)', :P3)), '~ERR:22023:.*historial de tutores.*historial de ubicación o traslado');
SELECT pg_temp.t('HR08 el operador no inserta historial de un paciente de otro establecimiento (policy por establecimiento)', pg_temp.run(pg_temp.u('opB'), format('INSERT INTO public.animales_tutores_historial (animal_id) VALUES (%L)', :P3)), '~ERR:42501');
SELECT pg_temp.t('HR09 el historial no se puede editar ni borrar con el rol de la aplicación (sin policy UPDATE/DELETE)',
  pg_temp.run(pg_temp.u('prof'), format('UPDATE public.animales_tutores_historial SET fecha_fin = now() WHERE animal_id = %L', :P3)) || '/' || pg_temp.run(pg_temp.u('admin'), format('DELETE FROM public.animales_tutores_historial WHERE animal_id = %L', :P3)), 'OK:0/OK:0');
SELECT pg_temp.t('HR10 la historia sigue ahí', (SELECT (SELECT count(*) FROM public.animales_tutores_historial WHERE animal_id = :P3)::text || '/' || (SELECT count(*) FROM public.animales_ubicaciones_historial WHERE animal_id = :P3)::text), '1/1');
SELECT pg_temp.t('HR11 la FK de persona_id y establecimiento_id es NO ACTION, como en Producción',
  (SELECT string_agg(conname || ':' || confdeltype::text, ',' ORDER BY conname) FROM pg_constraint WHERE contype = 'f' AND conrelid IN ('public.animales_tutores_historial'::regclass, 'public.animales_ubicaciones_historial'::regclass)),
  'animales_tutores_historial_animal_id_fkey:a,animales_tutores_historial_persona_id_fkey:a,animales_ubicaciones_historial_animal_id_fkey:a,animales_ubicaciones_historial_establecimiento_id_fkey:a');

-- ══ JORNADA CON VISITA (BIT-49 sin cambios) ═════════════════════════════
SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
UPDATE public.establecimientos_usuarios SET jornada_habilitada = true WHERE perfil_id = pg_temp.u('prof') AND establecimiento_id = '11111111-1111-4111-8111-111111111111';
SELECT pg_temp.t('JO01 el profesional crea su Jornada por el rol authenticated (GRANT INSERT por columna de BIT-61, sin id ni establecimiento ajeno + policy BIT-61)',
  pg_temp.run(pg_temp.u('prof'), format('INSERT INTO public.jornadas (profesional_id, establecimiento_id, fecha, hora_llegada) VALUES (%L, %L, %L, %L)', pg_temp.u('prof'), '11111111-1111-4111-8111-111111111111', '2031-05-05', '09:00')), 'OK:1');
SELECT id AS jid FROM public.jornadas WHERE fecha = '2031-05-05' AND profesional_id = pg_temp.u('prof') \gset
SELECT pg_temp.t('JO02 sin jornada_habilitada (el operador) se rechaza (policy BIT-61)',
  pg_temp.run(pg_temp.u('op'), format('INSERT INTO public.jornadas (profesional_id, establecimiento_id, fecha, hora_llegada) VALUES (%L, %L, %L, %L)', pg_temp.u('op'), '11111111-1111-4111-8111-111111111111', '2031-05-06', '09:00')), '~ERR:42501');
SELECT pg_temp.t('JO03 establecimiento_id no se puede cambiar (GRANT por columna)',
  pg_temp.run(pg_temp.u('prof'), format('UPDATE public.jornadas SET establecimiento_id = %L WHERE id = %L', '22222222-2222-4222-8222-222222222222', :'jid')), '~ERR:42501');
INSERT INTO public.visitas (id, establecimiento_id, jornada_id, fecha, created_by) VALUES (:V1, :A, :'jid', '2031-05-05', pg_temp.u('prof'));
SELECT pg_temp.t('JO04 la Jornada con Visita activa se envía a la Papelera (regla BIT-49 vigente: no bloquea por Visitas)', pg_temp.run(pg_temp.u('prof'), format('SELECT public.soft_delete_jornada(%L)', :'jid')), 'OK:1');
SELECT pg_temp.t('JO05 la Visita sigue activa y visible', pg_temp.q(pg_temp.u('prof'), format('SELECT id::text FROM public.visitas WHERE id = %L', :V1)), '81500000-0000-4000-8000-0000000000d1');
SELECT pg_temp.t('JO06 la Jornada deja de verse en las consultas (la unión devuelve vacío)', pg_temp.q(pg_temp.u('prof'), format('SELECT v.id::text FROM public.visitas v JOIN public.jornadas j ON j.id = v.jornada_id WHERE v.id = %L', :V1)), '');
SELECT pg_temp.t('JO07 el embed por clave foránea devuelve la Visita con jornada nula',
  pg_temp.q(pg_temp.u('prof'), format('SELECT coalesce((SELECT j.fecha::text FROM public.jornadas j WHERE j.id = v.jornada_id), %L) FROM public.visitas v WHERE v.id = %L', 'sin-jornada', :V1)), 'sin-jornada');
SELECT pg_temp.t('JO08 la eliminación definitiva de la Jornada sí se bloquea por la Visita (BIT-49)', pg_temp.run(pg_temp.u('admin'), format('SELECT public.hard_delete_jornada(%L)', :'jid')), '~ERR');
SELECT pg_temp.t('JO09 la Visita con Jornada activa se puede enviar a la Papelera', pg_temp.run(pg_temp.u('admin'), format('SELECT public.restore_jornada(%L)', :'jid')) || '/' || pg_temp.run(pg_temp.u('admin'), format('SELECT public.soft_delete_visita(%L)', :V1)), 'OK:1/OK:1');

SELECT CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS r, n, CASE WHEN ok THEN '' ELSE 'got=' || coalesce(got, 'NULL') || ' esperado=' || esp END AS detalle FROM res ORDER BY n;
SELECT count(*) FILTER (WHERE ok) AS pass, count(*) FILTER (WHERE NOT ok) AS fail, count(*) AS total FROM res;
ROLLBACK;
