-- BIT-72 Fallecimiento — Pruebas de servidor sobre la base descartable lab72 (datos ficticios).
\set ON_ERROR_STOP on
SET client_min_messages = warning;
TRUNCATE t19.res;
-- F1 en E1 con a3,a1 y causas; F2 en E2 con b1,b2; R1 Robo en E1. Un bovino en E1 integra un tercer Fallecimiento.
UPDATE public.animales SET especie = 'bovino' WHERE id = t19.a(5);
SELECT t19.t('S1 fallecimiento E1', t19.run(t19.u('prof'), format($c$SELECT public.crear_novedad_multi(%L,'2026-11-20','06:30','fallecimiento','Fallecimiento sintetico F1',NULL,NULL,NULL,ARRAY[%L,%L]::uuid[],'11111111-0000-0000-0000-0000000000f1','Causa del hecho ficticia',%L::jsonb)$c$, t19.e(1), t19.a(3), t19.a(1), jsonb_build_object(t19.a(3)::text, 'Causa propia ficticia'))), 'OK:1');
SELECT t19.t('S2 fallecimiento E2', t19.run(t19.u('prof'), format($c$SELECT public.crear_novedad_multi(%L,'2026-11-21',NULL,'fallecimiento','Fallecimiento sintetico F2',NULL,NULL,NULL,ARRAY[%L,%L]::uuid[],'11111111-0000-0000-0000-0000000000f2')$c$, t19.e(2), t19.b(1), t19.b(2))), 'OK:1');
SELECT t19.t('S3 fallecimiento otra especie', t19.run(t19.u('prof'), format($c$SELECT public.crear_novedad_multi(%L,'2026-11-22',NULL,'fallecimiento','Fallecimiento sintetico F3',NULL,NULL,NULL,ARRAY[%L]::uuid[],'11111111-0000-0000-0000-0000000000f3')$c$, t19.e(1), t19.a(5))), 'OK:1');
SELECT t19.t('S4 robo E1', t19.run(t19.u('prof'), format($c$SELECT public.crear_novedad_multi(%L,'2026-11-23',NULL,'robo','Robo sintetico R1',NULL,NULL,NULL,ARRAY[%L]::uuid[],'11111111-0000-0000-0000-0000000000f4')$c$, t19.e(1), t19.a(2))), 'OK:1');
CREATE OR REPLACE FUNCTION t19.nov(d text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT id FROM public.novedades_establecimiento WHERE descripcion = d $$;
CREATE OR REPLACE FUNCTION t19.act(d text) RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT updated_at FROM public.novedades_establecimiento WHERE descripcion = d $$;
CREATE OR REPLACE FUNCTION t19.vinc(d text) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT array_agg(animal_id ORDER BY orden) FROM public.novedades_animales WHERE novedad_id = t19.nov(d) $$;
CREATE OR REPLACE FUNCTION t19.emf(d text, firmante uuid, clave text, animales uuid[] DEFAULT NULL, ver text DEFAULT 'fallecimiento-1') RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT format('SELECT public.bit72_registrar_emision_fallecimiento(%L,%L,%L,%L,%L::uuid[],%L::timestamptz)', t19.nov(d), firmante,
    ('44444444-0000-0000-0000-' || lpad(clave,12,'0')), ver, coalesce(animales, t19.vinc(d)), t19.act(d)) $$;
CREATE OR REPLACE FUNCTION t19.emr(d text, firmante uuid, clave text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT format('SELECT public.bit72_registrar_emision_robo(%L,%L,%L,%L,%L::uuid[],%L::timestamptz)', t19.nov(d), firmante,
    ('44444444-0000-0000-0000-' || lpad(clave,12,'0')), 'robo-1', t19.vinc(d), t19.act(d)) $$;
CREATE OR REPLACE FUNCTION t19.n() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT count(*)::text FROM public.emisiones_informe $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t19 TO authenticated, anon;
\set F1 '''Fallecimiento sintetico F1'''
\set F2 '''Fallecimiento sintetico F2'''

-- Permisos por rol
SELECT t19.t('P1 profesional emite por si', t19.run(t19.u('prof'), t19.emf(:F1, t19.u('prof'), '1')), 'OK:1');
SELECT t19.t('P2 admin emite eligiendo profesional', t19.run(t19.u('admin'), t19.emf(:F1, t19.u('prof'), '2')), 'OK:1');
SELECT t19.t('P3 operador denegado', t19.run(t19.u('op1'), t19.emf(:F1, t19.u('prof'), '3')), '~ERR:42501');
SELECT t19.t('P4 asistente denegado', t19.run(t19.u('asis'), t19.emf(:F1, t19.u('prof'), '4')), '~ERR:42501');
SELECT t19.t('P5 profesional inactiva denegada', t19.run(t19.u('inact'), t19.emf(:F1, t19.u('inact'), '5')), '~ERR:42501');
SELECT t19.t('P6 profesional de otro establecimiento', t19.run(t19.u('profE2'), t19.emf(:F1, t19.u('profE2'), '6')), '~ERR:42501');
SELECT t19.t('P7 anon sin execute', t19.run(NULL, t19.emf(:F1, t19.u('prof'), '7'), 'anon'), '~ERR:42501');
SELECT t19.t('P8 authenticated sin identidad', t19.run(NULL, t19.emf(:F1, t19.u('prof'), '8')), '~ERR:42501');
SELECT t19.t('P9 service_role sin execute', t19.run(NULL, t19.emf(:F1, t19.u('prof'), '9'), 'service_role'), '~ERR:42501');
-- Firmante
SELECT t19.t('F1 profesional no firma por otra persona', t19.run(t19.u('prof'), t19.emf(:F2, t19.u('profE2'), '11')), '~ERR:P0001:BIT72: responsable');
SELECT t19.t('F2 admin: firmante admin no elegible', t19.run(t19.u('admin'), t19.emf(:F1, t19.u('admin'), '12')), '~ERR:P0001:BIT72: responsable');
SELECT t19.t('F3 admin: firmante sin el establecimiento', t19.run(t19.u('admin'), t19.emf(:F1, t19.u('profE2'), '13')), '~ERR:P0001:BIT72: responsable');
SELECT t19.t('F4 admin: firmante asistente', t19.run(t19.u('admin'), t19.emf(:F1, t19.u('asis'), '14')), '~ERR:P0001:BIT72: responsable');
SELECT t19.t('F5 admin lista elegibles del Fallecimiento E2', t19.q(t19.u('admin'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov(:F2))), 'Prof Solo E2 T,Prof T');
SELECT t19.t('F6 profesional solo se ve a si', t19.q(t19.u('prof'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov(:F2))), 'Prof T');
SELECT t19.t('F7 operador no lista', t19.q(t19.u('op1'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov(:F1))), '~ERR:42501');
SELECT t19.t('F8 asistente no lista', t19.q(t19.u('asis'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov(:F1))), '~ERR:42501');
SELECT t19.t('F9 ajena no lista', t19.q(t19.u('profE2'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov(:F1))), '~ERR:42501');
SELECT t19.t('F10 firmantes de Robo sigue igual', t19.q(t19.u('admin'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov('Robo sintetico R1'))), 'Prof T');
SELECT t19.t('F11 otro tipo de Novedad sigue denegado', t19.q(t19.u('admin'), format('SELECT nombre FROM public.bit72_firmantes_elegibles(%L)', t19.nov('Legacy sin paciente'))), '~ERR:42501');
-- Contrato
SELECT t19.t('C1 un Robo no admite informe de Fallecimiento', t19.run(t19.u('prof'), t19.emf('Robo sintetico R1', t19.u('prof'), '21')), '~ERR:P0001:BIT72: la Novedad no es un Fallecimiento');
SELECT t19.t('C2 un Fallecimiento no admite informe de Robo', t19.run(t19.u('prof'), t19.emr(:F1, t19.u('prof'), '22')), '~ERR:P0001:BIT72: la Novedad no es un Robo');
SELECT t19.t('C3 formato desconocido', t19.run(t19.u('prof'), t19.emf(:F1, t19.u('prof'), '23', NULL, 'robo-1')), '~ERR:P0001');
SELECT t19.t('C4 lista incompleta de Pacientes', t19.run(t19.u('prof'), t19.emf(:F1, t19.u('prof'), '24', ARRAY[t19.a(3)])), '~ERR:40001');
SELECT t19.t('C5 marca de actualizacion distinta', t19.run(t19.u('prof'), format($c$SELECT public.bit72_registrar_emision_fallecimiento(%L,%L,'44444444-0000-0000-0000-000000000025','fallecimiento-1',%L::uuid[],'2000-01-01')$c$, t19.nov(:F1), t19.u('prof'), t19.vinc(:F1))), '~ERR:40001');
SELECT t19.t('C6 inexistente responde como ajena', t19.run(t19.u('prof'), format($c$SELECT public.bit72_registrar_emision_fallecimiento('99999999-9999-9999-9999-999999999999',%L,'44444444-0000-0000-0000-000000000026','fallecimiento-1',ARRAY[%L]::uuid[],NULL)$c$, t19.u('prof'), t19.a(1))), '~ERR:42501:No autorizado');
SELECT t19.t('C7 otra especie se admite', t19.run(t19.u('prof'), t19.emf('Fallecimiento sintetico F3', t19.u('prof'), '27')), 'OK:1');
SELECT t19.t('C8 el Robo sigue emitiendo', t19.run(t19.u('prof'), t19.emr('Robo sintetico R1', t19.u('prof'), '28')), 'OK:1');
-- Idempotencia
SELECT t19.t('I0 base', t19.n(), '4');
SELECT t19.t('I1 reintento con la misma clave', t19.q(t19.u('prof'), format($c$SELECT (r->>'nueva') || ':' || ((r->>'id')::uuid = (SELECT id FROM public.emisiones_informe WHERE client_request_id='44444444-0000-0000-0000-000000000001' AND emitido_por=%L))::text FROM (%s AS r) s$c$, t19.u('prof'), t19.emf(:F1, t19.u('prof'), '1'))), 'false:true');
SELECT t19.t('I2 no duplica', t19.n(), '4');
SELECT t19.t('I3 misma clave para otra Novedad', t19.run(t19.u('prof'), t19.emf(:F2, t19.u('prof'), '1')), '~ERR:P0001:BIT72: la clave');
SELECT t19.t('I4 clave usada en Robo no sirve para Fallecimiento', t19.run(t19.u('prof'), t19.emf(:F1, t19.u('prof'), '28')), '~ERR:P0001:BIT72: la clave');
SELECT t19.t('I5 pares tipo/formato cruzados rechazados', t19.run(NULL, format($c$INSERT INTO public.emisiones_informe(tipo_informe,novedad_id,establecimiento_id,emitido_por,client_request_id,version_formato) VALUES ('fallecimiento',%L,%L,%L,gen_random_uuid(),'robo-1')$c$, t19.nov(:F1), t19.e(1), t19.u('admin')), 'postgres'), '~ERR:23514');
-- Lectura y escritura directa
SELECT t19.t('R1 profesional E2 no lee las de E1', t19.q(t19.u('profE2'), 'SELECT count(*) FROM public.emisiones_informe'), '0');
SELECT t19.t('R2 operador no lee', t19.q(t19.u('op1'), 'SELECT count(*) FROM public.emisiones_informe'), '0');
SELECT t19.t('R3 asistente no lee', t19.q(t19.u('asis'), 'SELECT count(*) FROM public.emisiones_informe'), '0');
SELECT t19.t('W1 admin sin INSERT directo', t19.run(t19.u('admin'), format($c$INSERT INTO public.emisiones_informe(tipo_informe,novedad_id,establecimiento_id,emitido_por,client_request_id,version_formato) VALUES ('fallecimiento',%L,%L,%L,gen_random_uuid(),'fallecimiento-1')$c$, t19.nov(:F1), t19.e(1), t19.u('admin'))), '~ERR:42501');
-- Traslado de un Paciente a un establecimiento sin acceso
UPDATE public.animales SET establecimiento_actual_id = t19.e(2) WHERE id = t19.a(3);
DELETE FROM public.establecimientos_usuarios WHERE perfil_id = t19.u('prof') AND establecimiento_id = t19.e(2);
SELECT t19.t('T1 Paciente trasladado sin acceso: no se emite incompleto', t19.run(t19.u('prof'), t19.emf(:F1, t19.u('prof'), '31')), '~ERR:P0001:BIT72: hay Pacientes');
SELECT t19.t('T2 admin (con acceso) si puede', t19.run(t19.u('admin'), t19.emf(:F1, t19.u('prof'), '32')), 'OK:1');
UPDATE public.animales SET establecimiento_actual_id = t19.e(1) WHERE id = t19.a(3);
-- Papelera
UPDATE public.novedades_establecimiento SET deleted_at = now(), deleted_by = t19.u('admin') WHERE descripcion = :F1;
SELECT t19.t('D1 en Papelera no se emite', t19.run(t19.u('admin'), t19.emf(:F1, t19.u('prof'), '41')), '~ERR:42501');
SELECT t19.t('D2 la traza se conserva', t19.n(), '5');
-- Nada sensible en la firma de la funcion
SELECT t19.t('N1 la funcion no recibe datos del documento', (SELECT array_to_string(proargnames, ',') FROM pg_proc WHERE proname='bit72_registrar_emision_fallecimiento'),
  'p_novedad_id,p_firmante_id,p_client_request_id,p_version_formato,p_animales,p_novedad_actualizada');
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || nombre || CASE WHEN ok THEN '' ELSE ' => obtenido ' || coalesce(obtenido,'NULL') || ' | esperado ' || esperado END FROM t19.res ORDER BY n;
SELECT 'RESUMEN pass=' || count(*) FILTER (WHERE ok) || ' fail=' || count(*) FILTER (WHERE NOT ok) FROM t19.res;
