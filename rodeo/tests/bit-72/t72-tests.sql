-- BIT-72 — Pruebas de servidor sobre la base descartable lab72 (datos ficticios). Requiere fixture y ayudantes de BIT-19.
\set ON_ERROR_STOP on
SET client_min_messages = warning;
TRUNCATE t19.res;
-- Robos sinteticos (via RPC de BIT-19): R1 en E1 con a3,a1; R2 en E2 con b1,b2.
SELECT t19.t('S0 robo E1', t19.run(t19.u('prof'), format($c$SELECT public.crear_novedad_multi(%L,'2026-11-20','06:30','robo','Robo sintetico T1',NULL,NULL,NULL,ARRAY[%L,%L]::uuid[],'11111111-0000-0000-0000-000000000001')$c$, t19.e(1), t19.a(3), t19.a(1))), 'OK:1');
SELECT t19.t('S0 robo E2', t19.run(t19.u('prof'), format($c$SELECT public.crear_novedad_multi(%L,'2026-11-21',NULL,'robo','Robo sintetico T2',NULL,NULL,NULL,ARRAY[%L,%L]::uuid[],'11111111-0000-0000-0000-000000000002')$c$, t19.e(2), t19.b(1), t19.b(2))), 'OK:1');
CREATE OR REPLACE FUNCTION t19.nov(d text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT id FROM public.novedades_establecimiento WHERE descripcion = d $$;
CREATE OR REPLACE FUNCTION t19.act(d text) RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT updated_at FROM public.novedades_establecimiento WHERE descripcion = d $$;
CREATE OR REPLACE FUNCTION t19.vinc(d text) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT array_agg(animal_id ORDER BY orden) FROM public.novedades_animales WHERE novedad_id = t19.nov(d) $$;
-- em: sentencia de emision con los datos vigentes (o forzados).
CREATE OR REPLACE FUNCTION t19.em(d text, firmante uuid, clave text, animales uuid[] DEFAULT NULL, ver text DEFAULT 'robo-1') RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT format('SELECT public.bit72_registrar_emision_robo(%L,%L,%L,%L,%L::uuid[],%L::timestamptz)', t19.nov(d), firmante,
    ('22222222-0000-0000-0000-' || lpad(clave,12,'0')), ver, coalesce(animales, t19.vinc(d)), t19.act(d)) $$;
CREATE OR REPLACE FUNCTION t19.n() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT count(*)::text FROM public.emisiones_informe $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t19 TO authenticated, anon;

-- Permisos por rol
SELECT t19.t('P1 profesional emite por si', t19.run(t19.u('prof'), t19.em('Robo sintetico T1', t19.u('prof'), '1')), 'OK:1');
SELECT t19.t('P2 admin emite eligiendo profesional', t19.run(t19.u('admin'), t19.em('Robo sintetico T1', t19.u('prof'), '2')), 'OK:1');
SELECT t19.t('P3 operador denegado', t19.run(t19.u('op1'), t19.em('Robo sintetico T1', t19.u('prof'), '3')), '~ERR:42501');
SELECT t19.t('P4 asistente denegado', t19.run(t19.u('asis'), t19.em('Robo sintetico T1', t19.u('prof'), '4')), '~ERR:42501');
SELECT t19.t('P5 profesional inactiva denegada', t19.run(t19.u('inact'), t19.em('Robo sintetico T1', t19.u('inact'), '5')), '~ERR:42501');
SELECT t19.t('P6 profesional de otro establecimiento', t19.run(t19.u('profE2'), t19.em('Robo sintetico T1', t19.u('profE2'), '6')), '~ERR:42501');
SELECT t19.t('P7 anon sin execute', t19.run(NULL, t19.em('Robo sintetico T1', t19.u('prof'), '7'), 'anon'), '~ERR:42501');
SELECT t19.t('P8 authenticated sin identidad', t19.run(NULL, t19.em('Robo sintetico T1', t19.u('prof'), '8')), '~ERR:42501');
-- Firmante
SELECT t19.t('F1 profesional no firma por otra persona', t19.run(t19.u('prof'), t19.em('Robo sintetico T2', t19.u('profE2'), '11')), '~ERR:P0001:BIT72: responsable');
SELECT t19.t('F2 admin: firmante admin no elegible', t19.run(t19.u('admin'), t19.em('Robo sintetico T1', t19.u('admin'), '12')), '~ERR:P0001:BIT72: responsable');
SELECT t19.t('F3 admin: firmante inactiva', t19.run(t19.u('admin'), t19.em('Robo sintetico T1', t19.u('inact'), '13')), '~ERR:P0001:BIT72: responsable');
SELECT t19.t('F4 admin: firmante sin el establecimiento', t19.run(t19.u('admin'), t19.em('Robo sintetico T1', t19.u('profE2'), '14')), '~ERR:P0001:BIT72: responsable');
SELECT t19.t('F5 admin: firmante operador', t19.run(t19.u('admin'), t19.em('Robo sintetico T1', t19.u('op1'), '15')), '~ERR:P0001:BIT72: responsable');
SELECT t19.t('F6 admin lista elegibles E1 (solo profesional activa asignada)', t19.q(t19.u('admin'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov('Robo sintetico T1'))), 'Prof T');
SELECT t19.t('F7 admin lista elegibles E2', t19.q(t19.u('admin'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov('Robo sintetico T2'))), 'Prof Solo E2 T,Prof T');
SELECT t19.t('F8 profesional solo se ve a si', t19.q(t19.u('prof'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov('Robo sintetico T2'))), 'Prof T');
SELECT t19.t('F9 operador no lista', t19.q(t19.u('op1'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov('Robo sintetico T1'))), '~ERR:42501');
SELECT t19.t('F10 ajena no lista', t19.q(t19.u('profE2'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov('Robo sintetico T1'))), '~ERR:42501');
SELECT t19.t('F11 anon no lista', t19.q(NULL, format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov('Robo sintetico T1')), 'anon'), '~ERR:42501');
-- Contrato
SELECT t19.t('C1 no es robo', t19.run(t19.u('prof'), t19.em('Legacy sin paciente', t19.u('prof'), '21', ARRAY[t19.a(1)])), '~ERR:P0001:BIT72: la Novedad no es un Robo');
SELECT t19.t('C2 formato desconocido', t19.run(t19.u('prof'), t19.em('Robo sintetico T1', t19.u('prof'), '22', NULL, 'robo-2')), '~ERR:P0001');
SELECT t19.t('C3 lista incompleta de Pacientes', t19.run(t19.u('prof'), t19.em('Robo sintetico T1', t19.u('prof'), '23', ARRAY[t19.a(3)])), '~ERR:40001');
SELECT t19.t('C4 Paciente de mas', t19.run(t19.u('prof'), t19.em('Robo sintetico T1', t19.u('prof'), '24', ARRAY[t19.a(1),t19.a(3),t19.a(4)])), '~ERR:40001');
SELECT t19.t('C5 orden distinto es el mismo conjunto', t19.run(t19.u('prof'), t19.em('Robo sintetico T1', t19.u('prof'), '25', ARRAY[t19.a(1),t19.a(3)])), 'OK:1');
SELECT t19.t('C6 marca de actualizacion distinta', t19.run(t19.u('prof'), format($c$SELECT public.bit72_registrar_emision_robo(%L,%L,'22222222-0000-0000-0000-000000000026','robo-1',%L::uuid[],'2000-01-01')$c$, t19.nov('Robo sintetico T1'), t19.u('prof'), t19.vinc('Robo sintetico T1'))), '~ERR:40001');
SELECT t19.t('C7 inexistente responde como ajena', t19.run(t19.u('prof'), format($c$SELECT public.bit72_registrar_emision_robo('99999999-9999-9999-9999-999999999999',%L,'22222222-0000-0000-0000-000000000027','robo-1',ARRAY[%L]::uuid[],NULL)$c$, t19.u('prof'), t19.a(1))), '~ERR:42501:No autorizado');
-- Idempotencia
SELECT t19.t('I0 base', t19.n(), '3');
SELECT t19.t('I1 reintento con la misma clave', t19.run(t19.u('prof'), t19.em('Robo sintetico T1', t19.u('prof'), '1')), 'OK:1');
SELECT t19.t('I2 no duplica', t19.n(), '3');
SELECT t19.t('I3 reintento devuelve el mismo id y nueva=false', t19.q(t19.u('prof'), format($c$SELECT (r->>'nueva') || ':' || ((r->>'id')::uuid = (SELECT id FROM public.emisiones_informe WHERE client_request_id='22222222-0000-0000-0000-000000000001'))::text FROM (%s AS r) s$c$, t19.em('Robo sintetico T1', t19.u('prof'), '1'))), 'false:true');
SELECT t19.t('I4 misma clave para otra Novedad', t19.run(t19.u('prof'), t19.em('Robo sintetico T2', t19.u('prof'), '1')), '~ERR:P0001:BIT72: la clave');
SELECT t19.t('I5 misma clave de otro actor es otra emision', t19.run(t19.u('admin'), t19.em('Robo sintetico T1', t19.u('prof'), '1')), 'OK:1');
-- Lectura y escritura directa
SELECT t19.t('R1 admin lee todas', t19.q(t19.u('admin'), 'SELECT count(*) FROM public.emisiones_informe'), '4');
SELECT t19.t('R2 profesional E2 no lee las de E1', t19.q(t19.u('profE2'), 'SELECT count(*) FROM public.emisiones_informe'), '0');
SELECT t19.t('R3 operador no lee', t19.q(t19.u('op1'), 'SELECT count(*) FROM public.emisiones_informe'), '0');
SELECT t19.t('R4 asistente no lee', t19.q(t19.u('asis'), 'SELECT count(*) FROM public.emisiones_informe'), '0');
SELECT t19.t('R5 anon sin privilegio', t19.q(NULL, 'SELECT count(*) FROM public.emisiones_informe', 'anon'), '~ERR:42501');
SELECT t19.t('W1 admin sin INSERT directo', t19.run(t19.u('admin'), format($c$INSERT INTO public.emisiones_informe(tipo_informe,novedad_id,establecimiento_id,emitido_por,client_request_id,version_formato) VALUES ('robo',%L,%L,%L,gen_random_uuid(),'robo-1')$c$, t19.nov('Robo sintetico T1'), t19.e(1), t19.u('admin'))), '~ERR:42501');
SELECT t19.t('W2 admin sin UPDATE', t19.run(t19.u('admin'), 'UPDATE public.emisiones_informe SET version_formato=''robo-1'''), '~ERR:42501');
SELECT t19.t('W3 admin sin DELETE', t19.run(t19.u('admin'), 'DELETE FROM public.emisiones_informe'), '~ERR:42501');
SELECT t19.t('W4 service_role sin lectura', t19.q(NULL, 'SELECT count(*) FROM public.emisiones_informe', 'service_role'), '~ERR:42501');
-- Traslado de un Paciente a un establecimiento sin acceso
UPDATE public.animales SET establecimiento_actual_id = t19.e(2) WHERE id = t19.a(3);
INSERT INTO public.perfiles(id,nombre,rol,activo) SELECT 'a0000000-0000-0000-0000-000000000008','Prof Solo E1 T','PROFESIONAL',true WHERE false;
DELETE FROM public.establecimientos_usuarios WHERE perfil_id = t19.u('prof') AND establecimiento_id = t19.e(2);
SELECT t19.t('T1 Paciente trasladado sin acceso: no se emite incompleto', t19.run(t19.u('prof'), t19.em('Robo sintetico T1', t19.u('prof'), '31')), '~ERR:P0001:BIT72: hay Pacientes');
SELECT t19.t('T2 admin (con acceso) si puede', t19.run(t19.u('admin'), t19.em('Robo sintetico T1', t19.u('prof'), '32')), 'OK:1');
UPDATE public.animales SET establecimiento_actual_id = t19.e(1), especie='bovino' WHERE id = t19.a(3);
SELECT t19.t('T3 otra especie', t19.run(t19.u('prof'), t19.em('Robo sintetico T1', t19.u('prof'), '33')), '~ERR:P0001:BIT72: el informe');
UPDATE public.animales SET especie = NULL WHERE id = t19.a(3);
SELECT t19.t('T4 especie no informada se admite', t19.run(t19.u('prof'), t19.em('Robo sintetico T1', t19.u('prof'), '34')), 'OK:1');
-- Revocacion posterior
UPDATE public.perfiles SET activo = false WHERE id = t19.u('prof');
SELECT t19.t('V1 desactivada: ni reintento', t19.run(t19.u('prof'), t19.em('Robo sintetico T1', t19.u('prof'), '1')), '~ERR:42501');
SELECT t19.t('V2 desactivada no lee', t19.q(t19.u('prof'), 'SELECT count(*) FROM public.emisiones_informe'), '0');
UPDATE public.perfiles SET activo = true WHERE id = t19.u('prof');
-- Papelera y eliminacion definitiva
UPDATE public.novedades_establecimiento SET deleted_at = now(), deleted_by = t19.u('admin') WHERE descripcion = 'Robo sintetico T1';
SELECT t19.t('D1 en Papelera no se emite', t19.run(t19.u('admin'), t19.em('Robo sintetico T1', t19.u('prof'), '41')), '~ERR:42501');
SELECT t19.t('D2 la traza se conserva', t19.n(), '6');
DELETE FROM public.novedades_establecimiento WHERE descripcion = 'Robo sintetico T1';
SELECT t19.t('D3 eliminacion definitiva no bloqueada y traza intacta', t19.n(), '6');
-- Nada sensible en el registro
SELECT t19.t('N1 columnas sin datos personales', (SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema='public' AND table_name='emisiones_informe'),
  'id,tipo_informe,novedad_id,establecimiento_id,emitido_por,emitido_at,client_request_id,version_formato');
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || nombre || CASE WHEN ok THEN '' ELSE ' => obtenido ' || coalesce(obtenido,'NULL') || ' | esperado ' || esperado END FROM t19.res ORDER BY n;
SELECT 'RESUMEN pass=' || count(*) FILTER (WHERE ok) || ' fail=' || count(*) FILTER (WHERE NOT ok) FROM t19.res;
