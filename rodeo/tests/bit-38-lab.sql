-- Ejecutar solo en una base lab38*, aislada y sintética, después de la migración.
BEGIN;
DO $$ BEGIN
  IF current_database() NOT LIKE 'lab38%' OR (SELECT count(*) FROM public.animales)<>0 THEN
    RAISE EXCEPTION 'Solo en lab38 vacía';
  END IF;
END $$;

INSERT INTO auth.users(id) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000001'),
 ('aaaaaaaa-0000-0000-0000-000000000002'),
 ('aaaaaaaa-0000-0000-0000-000000000003'),
 ('aaaaaaaa-0000-0000-0000-000000000004'),
 ('aaaaaaaa-0000-0000-0000-000000000005');
INSERT INTO public.perfiles(id,nombre,rol,activo) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000001','Admin sintético','ADMINISTRADOR',true),
 ('aaaaaaaa-0000-0000-0000-000000000002','Profesional sintético','PROFESIONAL',true),
 ('aaaaaaaa-0000-0000-0000-000000000003','Operador sintético','OPERADOR_CAMPO',true),
 ('aaaaaaaa-0000-0000-0000-000000000004','Asistente sintético','ASISTENTE_VETERINARIO',true),
 ('aaaaaaaa-0000-0000-0000-000000000005','Profesional inactivo','PROFESIONAL',false);
INSERT INTO public.establecimientos(id,nombre) VALUES
 ('bbbbbbbb-0000-0000-0000-000000000001','Campo ficticio A'),
 ('bbbbbbbb-0000-0000-0000-000000000002','Campo ficticio B');
INSERT INTO public.establecimientos_usuarios(perfil_id,establecimiento_id)
SELECT p.id,'bbbbbbbb-0000-0000-0000-000000000001'::uuid
  FROM public.perfiles p WHERE p.rol<>'ADMINISTRADOR';
INSERT INTO public.animales(id,establecimiento_actual_id,nombre)
SELECT ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,
       'bbbbbbbb-0000-0000-0000-000000000001','Paciente ficticio '||i
  FROM generate_series(1,20) i;
INSERT INTO public.animales(id,establecimiento_actual_id,nombre) VALUES
 ('00000000-0000-0000-0000-000000000021','bbbbbbbb-0000-0000-0000-000000000002','Paciente ajeno');
INSERT INTO public.novedades_establecimiento(id,establecimiento_id,fecha,tipo,descripcion)
VALUES
 ('cccccccc-0000-0000-0000-000000000501','bbbbbbbb-0000-0000-0000-000000000001',current_date,'robo','Robo ficticio'),
 ('cccccccc-0000-0000-0000-000000000502','bbbbbbbb-0000-0000-0000-000000000001',current_date,'fallecimiento','Fallecimiento ficticio');
INSERT INTO public.novedades_animales(novedad_id,animal_id,establecimiento_id,orden)
VALUES
 ('cccccccc-0000-0000-0000-000000000501','00000000-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000001',1),
 ('cccccccc-0000-0000-0000-000000000501','00000000-0000-0000-0000-000000000002','bbbbbbbb-0000-0000-0000-000000000001',2),
 ('cccccccc-0000-0000-0000-000000000502','00000000-0000-0000-0000-000000000003','bbbbbbbb-0000-0000-0000-000000000001',1);

DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.paciente_estado) THEN
    RAISE EXCEPTION 'Guardar Novedad no debe clasificar Pacientes';
  END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',true);
DO $$ DECLARE i integer; BEGIN
  FOR i IN 1..20 LOOP
    PERFORM public.bit38_cambiar_estado(
      ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,
      'bbbbbbbb-0000-0000-0000-000000000001','verificar_presencia',
      'vivo','presente',NULL,current_date,'Verificado en campo',0);
  END LOOP;
END $$;
SELECT public.bit38_confirmar_evento(
 'cccccccc-0000-0000-0000-000000000501','bbbbbbbb-0000-0000-0000-000000000001',
 ARRAY['00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002']::uuid[],
 ARRAY[1,1],current_date,'Robo verificado');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.paciente_estado WHERE vital='vivo' AND presencia='presente')<>18
     OR (SELECT count(*) FROM public.paciente_estado WHERE presencia='robado')<>2
     OR (SELECT count(*) FROM public.animales WHERE establecimiento_actual_id='bbbbbbbb-0000-0000-0000-000000000001')<>20 THEN
    RAISE EXCEPTION 'Conteo 20 -> 18 presentes / 2 robados falló';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT public.bit38_cambiar_estado(
 '00000000-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000001',
 'confirmar_retorno','vivo','presente',NULL,current_date,'Regresó y se verificó vivo',2);
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.paciente_estado WHERE vital='vivo' AND presencia='presente')<>19
     OR (SELECT count(*) FROM public.paciente_estado WHERE presencia='robado')<>1 THEN
    RAISE EXCEPTION 'Conteo de retorno falló';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT public.bit38_confirmar_evento(
 'cccccccc-0000-0000-0000-000000000502','bbbbbbbb-0000-0000-0000-000000000001',
 ARRAY['00000000-0000-0000-0000-000000000003']::uuid[],ARRAY[1],current_date,'Fallecimiento verificado');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.paciente_estado WHERE vital='vivo' AND presencia='presente')<>18
     OR (SELECT count(*) FROM public.paciente_estado WHERE vital='fallecido')<>1
     OR (SELECT count(*) FROM public.paciente_estado_historial WHERE animal_id='00000000-0000-0000-0000-000000000003')<>2 THEN
    RAISE EXCEPTION 'Fallecimiento o historial falló';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT public.bit38_cambiar_estado(
 '00000000-0000-0000-0000-000000000003','bbbbbbbb-0000-0000-0000-000000000001',
 'rectificar','vivo','presente',NULL,current_date,'Se corrigió el fallecimiento erróneo',2);
DO $$ DECLARE rechazado boolean:=false; BEGIN
  BEGIN
    PERFORM public.bit38_cambiar_estado(
      '00000000-0000-0000-0000-000000000002','bbbbbbbb-0000-0000-0000-000000000001',
      'confirmar_retorno','vivo','presente',NULL,current_date-1,'Fecha anterior al Robo',2);
  EXCEPTION WHEN invalid_parameter_value THEN rechazado:=true; END;
  IF NOT rechazado THEN RAISE EXCEPTION 'Fecha efectiva anterior al estado aceptada'; END IF;
END $$;
DO $$ DECLARE rechazado boolean:=false; BEGIN
  BEGIN
    PERFORM public.bit38_cambiar_estado(
      '00000000-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000001',
      'confirmar_retorno','vivo','presente',NULL,current_date,'Retorno duplicado',1);
  EXCEPTION WHEN SQLSTATE '40001' THEN rechazado:=true; END;
  IF NOT rechazado THEN RAISE EXCEPTION 'Versión obsoleta aceptada'; END IF;
END $$;
DO $$ DECLARE rechazado boolean:=false; BEGIN
  BEGIN
    PERFORM public.bit38_confirmar_evento(
      'cccccccc-0000-0000-0000-000000000501','bbbbbbbb-0000-0000-0000-000000000001',
      ARRAY['00000000-0000-0000-0000-000000000001']::uuid[],ARRAY[3],current_date,'Repetición del Robo');
  EXCEPTION WHEN unique_violation THEN rechazado:=true; END;
  IF NOT rechazado THEN RAISE EXCEPTION 'Evento duplicado aceptado'; END IF;
END $$;
DO $$ DECLARE rechazado boolean:=false; BEGIN
  BEGIN
    PERFORM public.bit38_confirmar_evento(
      'cccccccc-0000-0000-0000-000000000501','bbbbbbbb-0000-0000-0000-000000000001',
      ARRAY['00000000-0000-0000-0000-000000000004']::uuid[],ARRAY[1],current_date,'Paciente no vinculado');
  EXCEPTION WHEN invalid_parameter_value THEN rechazado:=true; END;
  IF NOT rechazado THEN RAISE EXCEPTION 'Paciente no vinculado aceptado'; END IF;
END $$;

SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000003',true);
DO $$ DECLARE rechazado boolean:=false; BEGIN
  BEGIN
    PERFORM public.bit38_cambiar_estado(
      '00000000-0000-0000-0000-000000000004','bbbbbbbb-0000-0000-0000-000000000001',
      'rectificar','desconocido','no_determinada',NULL,current_date,'Operador intenta cambiar',1);
  EXCEPTION WHEN insufficient_privilege THEN rechazado:=true; END;
  IF NOT rechazado THEN RAISE EXCEPTION 'Operador pudo cambiar estado'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000004',true);
DO $$ DECLARE rechazado boolean:=false; BEGIN
  BEGIN
    PERFORM public.bit38_cambiar_estado(
      '00000000-0000-0000-0000-000000000004','bbbbbbbb-0000-0000-0000-000000000001',
      'rectificar','desconocido','no_determinada',NULL,current_date,'Asistente intenta cambiar',1);
  EXCEPTION WHEN insufficient_privilege THEN rechazado:=true; END;
  IF NOT rechazado THEN RAISE EXCEPTION 'Asistente pudo cambiar estado'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000002',true);
DO $$ DECLARE rechazado boolean:=false; BEGIN
  BEGIN
    PERFORM public.bit38_cambiar_estado(
      '00000000-0000-0000-0000-000000000021','bbbbbbbb-0000-0000-0000-000000000002',
      'verificar_presencia','vivo','presente',NULL,current_date,'Profesional ajeno',0);
  EXCEPTION WHEN insufficient_privilege THEN rechazado:=true; END;
  IF NOT rechazado THEN RAISE EXCEPTION 'Profesional de otro establecimiento pudo cambiar estado'; END IF;
  IF (SELECT count(*) FROM public.paciente_estado)<>20 THEN
    RAISE EXCEPTION 'RLS reveló estado de otro establecimiento';
  END IF;
END $$;
SELECT public.bit38_cambiar_estado(
  '00000000-0000-0000-0000-000000000004','bbbbbbbb-0000-0000-0000-000000000001',
  'rectificar','desconocido','no_determinada',NULL,current_date,'Profesional corrigió dato',1);
DO $$ DECLARE rechazado boolean:=false; BEGIN
  BEGIN
    INSERT INTO public.paciente_estado(animal_id,vital,presencia,version,fecha_efectiva,ultima_accion)
      VALUES('00000000-0000-0000-0000-000000000021','vivo','presente',1,current_date,'verificar_presencia');
  EXCEPTION WHEN insufficient_privilege THEN rechazado:=true; END;
  IF NOT rechazado THEN RAISE EXCEPTION 'Escritura directa de estado aceptada'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.paciente_estado_historial)<>26 THEN
    RAISE EXCEPTION 'Cambios rechazados alteraron historial';
  END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000005',true);
DO $$ DECLARE rechazado boolean:=false; BEGIN
  BEGIN
    PERFORM public.bit38_cambiar_estado(
      '00000000-0000-0000-0000-000000000005','bbbbbbbb-0000-0000-0000-000000000001',
      'rectificar','desconocido','no_determinada',NULL,current_date,'Cuenta inactiva',1);
  EXCEPTION WHEN insufficient_privilege THEN rechazado:=true; END;
  IF NOT rechazado THEN RAISE EXCEPTION 'Cuenta inactiva pudo cambiar estado'; END IF;
END $$;
RESET ROLE;
-- Casos complementarios: transiciones, atomicidad y privilegios.
INSERT INTO public.novedades_establecimiento(id,establecimiento_id,fecha,tipo,descripcion)
VALUES ('cccccccc-0000-0000-0000-000000000601','bbbbbbbb-0000-0000-0000-000000000001',current_date,'robo','Segundo Robo ficticio');
INSERT INTO public.novedades_animales(novedad_id,animal_id,establecimiento_id,orden)
VALUES
 ('cccccccc-0000-0000-0000-000000000601','00000000-0000-0000-0000-000000000008','bbbbbbbb-0000-0000-0000-000000000001',1),
 ('cccccccc-0000-0000-0000-000000000601','00000000-0000-0000-0000-000000000009','bbbbbbbb-0000-0000-0000-000000000001',2);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',true);
DO $$
DECLARE
  est constant uuid := 'bbbbbbbb-0000-0000-0000-000000000001';
  a6 constant uuid := '00000000-0000-0000-0000-000000000006';
  a7 constant uuid := '00000000-0000-0000-0000-000000000007';
  a8 constant uuid := '00000000-0000-0000-0000-000000000008';
  a9 constant uuid := '00000000-0000-0000-0000-000000000009';
  rechazado boolean;
  caso record;
BEGIN
  PERFORM public.bit38_cambiar_estado(a6,est,'rectificar','vivo','no_determinada',NULL,current_date,'Presencia sin verificar',1);
  FOR caso IN SELECT * FROM (VALUES
      ('fallecido','no_determinada'),('vivo','robado'),('desconocido','presente')) t(vital,presencia)
  LOOP
    rechazado := false;
    BEGIN
      PERFORM public.bit38_cambiar_estado(a7,est,'rectificar',caso.vital,caso.presencia,NULL,current_date,'Intento no permitido',1);
    EXCEPTION WHEN invalid_parameter_value THEN rechazado := true; END;
    IF NOT rechazado THEN RAISE EXCEPTION 'Rectificación no permitida aceptada: %/%',caso.vital,caso.presencia; END IF;
  END LOOP;
  rechazado := false;
  BEGIN
    PERFORM public.bit38_confirmar_evento('cccccccc-0000-0000-0000-000000000601',est,
      ARRAY[a8,a9],ARRAY[1,99],current_date,'Lote con versión obsoleta');
  EXCEPTION WHEN SQLSTATE '40001' THEN rechazado := true; END;
  IF NOT rechazado OR (SELECT count(*) FROM public.paciente_estado
       WHERE animal_id IN (a8,a9) AND version=1 AND presencia='presente')<>2 THEN
    RAISE EXCEPTION 'Confirmación múltiple no atómica';
  END IF;
  PERFORM public.bit38_cambiar_estado(a8,est,'rectificar','desconocido','no_determinada',NULL,current_date,'Sin datos vitales',1);
  PERFORM public.bit38_confirmar_evento('cccccccc-0000-0000-0000-000000000601',est,
    ARRAY[a8],ARRAY[2],current_date,'Robo con vital desconocido');
  IF (SELECT vital||'/'||presencia||'/'||ultima_accion FROM public.paciente_estado WHERE animal_id=a8)
       <>'desconocido/robado/confirmar_robo' THEN
    RAISE EXCEPTION 'Robo no conservó el estado vital';
  END IF;
  PERFORM public.bit38_cambiar_estado(a8,est,'confirmar_retorno','vivo','presente',NULL,current_date,'Regresó',3);
END $$;
RESET ROLE;
DO $$ BEGIN
  IF has_function_privilege('anon','public.bit38_cambiar_estado(uuid,uuid,text,text,text,uuid,date,text,integer)','EXECUTE')
     OR has_function_privilege('anon','public.bit38_confirmar_evento(uuid,uuid,uuid[],integer[],date,text)','EXECUTE')
     OR has_table_privilege('anon','public.paciente_estado','SELECT')
     OR has_table_privilege('anon','public.paciente_estado_historial','SELECT')
     OR has_table_privilege('authenticated','public.paciente_estado','INSERT,UPDATE,DELETE')
     OR has_table_privilege('authenticated','public.paciente_estado_historial','INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Privilegios de más';
  END IF;
END $$;

-- BIT-38-03: Robado hallado fallecido. Confirmación directa y casos negativos.
INSERT INTO public.novedades_establecimiento(id,establecimiento_id,fecha,tipo,descripcion) VALUES
 ('cccccccc-0000-0000-0000-000000000701','bbbbbbbb-0000-0000-0000-000000000001',current_date-5,'robo','Robo previo ficticio'),
 ('cccccccc-0000-0000-0000-000000000702','bbbbbbbb-0000-0000-0000-000000000001',current_date-5,'fallecimiento','Hallazgo ficticio'),
 ('cccccccc-0000-0000-0000-000000000703','bbbbbbbb-0000-0000-0000-000000000001',current_date,'fallecimiento','Segundo hallazgo ficticio');
INSERT INTO public.novedades_animales(novedad_id,animal_id,establecimiento_id,orden) VALUES
 ('cccccccc-0000-0000-0000-000000000701','00000000-0000-0000-0000-000000000010','bbbbbbbb-0000-0000-0000-000000000001',1),
 ('cccccccc-0000-0000-0000-000000000701','00000000-0000-0000-0000-000000000011','bbbbbbbb-0000-0000-0000-000000000001',2),
 ('cccccccc-0000-0000-0000-000000000702','00000000-0000-0000-0000-000000000010','bbbbbbbb-0000-0000-0000-000000000001',1),
 ('cccccccc-0000-0000-0000-000000000702','00000000-0000-0000-0000-000000000011','bbbbbbbb-0000-0000-0000-000000000001',2),
 ('cccccccc-0000-0000-0000-000000000703','00000000-0000-0000-0000-000000000010','bbbbbbbb-0000-0000-0000-000000000001',1);
INSERT INTO auth.users(id) VALUES ('aaaaaaaa-0000-0000-0000-000000000009');
INSERT INTO public.perfiles(id,nombre,rol,activo) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000009','Profesional sin este campo','PROFESIONAL',true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000002',true);
SELECT public.bit38_confirmar_evento('cccccccc-0000-0000-0000-000000000701','bbbbbbbb-0000-0000-0000-000000000001',
 ARRAY['00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000011']::uuid[],ARRAY[1,1],current_date,'Robo comprobado');
DO $$
DECLARE
  est constant uuid := 'bbbbbbbb-0000-0000-0000-000000000001';
  nov constant uuid := 'cccccccc-0000-0000-0000-000000000702';
  a10 constant uuid := '00000000-0000-0000-0000-000000000010';
  a11 constant uuid := '00000000-0000-0000-0000-000000000011';
  caso record;
  codigo text;
BEGIN
  FOR caso IN SELECT * FROM (VALUES
     ('fecha anterior al Robo','aaaaaaaa-0000-0000-0000-000000000002',nov,ARRAY[a10],ARRAY[2],current_date-1,'22023'),
     ('versión obsoleta','aaaaaaaa-0000-0000-0000-000000000002',nov,ARRAY[a10],ARRAY[1],current_date,'40001'),
     ('lote con una versión obsoleta','aaaaaaaa-0000-0000-0000-000000000002',nov,ARRAY[a10,a11],ARRAY[2,9],current_date,'40001'),
     ('Paciente no vinculado','aaaaaaaa-0000-0000-0000-000000000002','cccccccc-0000-0000-0000-000000000703'::uuid,ARRAY[a11],ARRAY[2],current_date,'22023'),
     ('operador','aaaaaaaa-0000-0000-0000-000000000003',nov,ARRAY[a10],ARRAY[2],current_date,'42501'),
     ('asistente','aaaaaaaa-0000-0000-0000-000000000004',nov,ARRAY[a10],ARRAY[2],current_date,'42501'),
     ('profesional ajeno','aaaaaaaa-0000-0000-0000-000000000009',nov,ARRAY[a10],ARRAY[2],current_date,'42501')
   ) t(nombre,sub,novedad,animales,versiones,fecha,esperado)
  LOOP
    PERFORM set_config('request.jwt.claim.sub',caso.sub,true);
    codigo := 'aceptado';
    BEGIN
      PERFORM public.bit38_confirmar_evento(caso.novedad,est,caso.animales,caso.versiones,caso.fecha,'Intento no válido');
    EXCEPTION WHEN OTHERS THEN codigo := SQLSTATE; END;
    IF codigo = 'aceptado' OR codigo <> caso.esperado THEN
      RAISE EXCEPTION 'BIT-38-03 %: esperado %, obtenido %',caso.nombre,caso.esperado,codigo;
    END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000002',true);
  IF (SELECT count(*) FROM public.paciente_estado WHERE animal_id IN (a10,a11) AND presencia='robado' AND version=2)<>2 THEN
    RAISE EXCEPTION 'BIT-38-03: un intento rechazado cambió el estado';
  END IF;
  PERFORM public.bit38_confirmar_evento(nov,est,ARRAY[a10],ARRAY[2],current_date,'Hallado fallecido');
  IF (SELECT vital||'/'||presencia||'/'||version||'/'||ultima_accion FROM public.paciente_estado WHERE animal_id=a10)
       <>'fallecido/no_determinada/3/confirmar_fallecimiento' THEN
    RAISE EXCEPTION 'BIT-38-03: estado final incorrecto';
  END IF;
  IF (SELECT string_agg(accion||':'||vital_anterior||'/'||presencia_anterior||'>'||vital_nuevo||'/'||presencia_nueva,' ' ORDER BY version)
        FROM public.paciente_estado_historial WHERE animal_id=a10)
     <>'verificar_presencia:desconocido/no_determinada>vivo/presente confirmar_robo:vivo/presente>vivo/robado confirmar_fallecimiento:vivo/robado>fallecido/no_determinada' THEN
    RAISE EXCEPTION 'BIT-38-03: historial alterado o retorno ficticio';
  END IF;
  FOR caso IN SELECT * FROM (VALUES
     ('repetición','confirmar_fallecimiento','fallecido','no_determinada','cccccccc-0000-0000-0000-000000000702'::uuid),
     ('segunda Novedad sobre fallecido','confirmar_fallecimiento','fallecido','no_determinada','cccccccc-0000-0000-0000-000000000703'::uuid),
     ('retorno de fallecido','confirmar_retorno','vivo','presente',NULL),
     ('Robo sobre fallecido','confirmar_robo','desconocido','robado','cccccccc-0000-0000-0000-000000000701'::uuid)
   ) t(nombre,accion,vital,presencia,novedad)
  LOOP
    codigo := 'aceptado';
    BEGIN
      PERFORM public.bit38_cambiar_estado(a10,est,caso.accion,caso.vital,caso.presencia,caso.novedad,current_date,'Transición contradictoria',3);
    EXCEPTION WHEN invalid_parameter_value OR unique_violation THEN codigo := SQLSTATE; END;
    IF codigo='aceptado' THEN RAISE EXCEPTION 'BIT-38-03 % aceptada',caso.nombre; END IF;
  END LOOP;
  -- Fallecimiento no puede dejar al Paciente robado ni presente.
  FOR caso IN SELECT * FROM (VALUES ('robado'),('presente')) t(presencia) LOOP
    codigo := 'aceptado';
    BEGIN
      PERFORM public.bit38_cambiar_estado(a11,est,'confirmar_fallecimiento','fallecido',caso.presencia,nov,current_date,'Presencia inventada',2);
    EXCEPTION WHEN invalid_parameter_value THEN codigo := SQLSTATE; END;
    IF codigo='aceptado' THEN RAISE EXCEPTION 'BIT-38-03 presencia % aceptada',caso.presencia; END IF;
  END LOOP;
END $$;
-- BIT-38-04: rectificar el Fallecimiento erróneo de un Robado (a10, versión 3).
DO $$
DECLARE
  est constant uuid := 'bbbbbbbb-0000-0000-0000-000000000001';
  a10 constant uuid := '00000000-0000-0000-0000-000000000010';
  a12 constant uuid := '00000000-0000-0000-0000-000000000012';
  prof constant text := 'aaaaaaaa-0000-0000-0000-000000000002';
  caso record;
  codigo text;
BEGIN
  FOR caso IN SELECT * FROM (VALUES
     ('operador','aaaaaaaa-0000-0000-0000-000000000003','vivo',current_date,'Motivo válido',3,NULL::uuid,'42501'),
     ('asistente','aaaaaaaa-0000-0000-0000-000000000004','vivo',current_date,'Motivo válido',3,NULL,'42501'),
     ('cuenta inactiva','aaaaaaaa-0000-0000-0000-000000000005','vivo',current_date,'Motivo válido',3,NULL,'42501'),
     ('profesional sin acceso','aaaaaaaa-0000-0000-0000-000000000009','vivo',current_date,'Motivo válido',3,NULL,'42501'),
     ('versión obsoleta',prof,'vivo',current_date,'Motivo válido',2,NULL,'40001'),
     ('vital distinto del anterior',prof,'desconocido',current_date,'Motivo válido',3,NULL,'22023'),
     ('fecha anterior al Fallecimiento',prof,'vivo',current_date-1,'Motivo válido',3,NULL,'22023'),
     ('sin motivo',prof,'vivo',current_date,' ',3,NULL,'22023'),
     ('con Novedad',prof,'vivo',current_date,'Motivo válido',3,'cccccccc-0000-0000-0000-000000000701'::uuid,'22023')
   ) t(nombre,sub,vital,fecha,motivo,version,novedad,esperado)
  LOOP
    PERFORM set_config('request.jwt.claim.sub',caso.sub,true);
    codigo := 'aceptado';
    BEGIN
      PERFORM public.bit38_cambiar_estado(a10,est,'rectificar',caso.vital,'robado',caso.novedad,caso.fecha,caso.motivo,caso.version);
    EXCEPTION WHEN OTHERS THEN codigo := SQLSTATE; END;
    IF codigo<>caso.esperado THEN RAISE EXCEPTION 'BIT-38-04 %: esperado %, obtenido %',caso.nombre,caso.esperado,codigo; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub',prof,true);
  PERFORM public.bit38_cambiar_estado(a10,est,'rectificar','vivo','robado',NULL,current_date,'Fallecimiento confirmado por error',3);
  IF (SELECT vital||'/'||presencia||'/'||version||'/'||ultima_accion FROM public.paciente_estado WHERE animal_id=a10)
       <>'vivo/robado/4/rectificar' THEN
    RAISE EXCEPTION 'BIT-38-04: estado restaurado incorrecto';
  END IF;
  IF (SELECT string_agg(accion||':'||(novedad_referencia_id IS NULL),' ' ORDER BY version)
        FROM public.paciente_estado_historial WHERE animal_id=a10)
     <>'verificar_presencia:true confirmar_robo:false confirmar_fallecimiento:false rectificar:true' THEN
    RAISE EXCEPTION 'BIT-38-04: historial alterado, duplicado o retorno ficticio';
  END IF;
  codigo := 'aceptado';
  BEGIN
    PERFORM public.bit38_confirmar_evento('cccccccc-0000-0000-0000-000000000702',est,ARRAY[a10],ARRAY[4],current_date,'Reutilizar el evento');
  EXCEPTION WHEN unique_violation THEN codigo := SQLSTATE; END;
  IF codigo<>'23505' THEN RAISE EXCEPTION 'BIT-38-04: se reutilizó la confirmación del evento'; END IF;
  -- Rectificado a Por confirmar, el último cambio ya no es el Fallecimiento: no se vuelve a Robado.
  PERFORM public.bit38_cambiar_estado(a10,est,'rectificar','desconocido','no_determinada',NULL,current_date,'Sin certeza',4);
  codigo := 'aceptado';
  BEGIN
    PERFORM public.bit38_cambiar_estado(a10,est,'rectificar','vivo','robado',NULL,current_date,'Robado sin Novedad',5);
  EXCEPTION WHEN invalid_parameter_value THEN codigo := SQLSTATE; END;
  IF codigo<>'22023' THEN RAISE EXCEPTION 'BIT-38-04: Robado marcado sin Novedad ni Fallecimiento vigente'; END IF;
END $$;
RESET ROLE;
-- Fallecimiento sobre un Paciente que no estaba Robado: no admite pasar a Robado.
INSERT INTO public.novedades_establecimiento(id,establecimiento_id,fecha,tipo,descripcion)
VALUES ('cccccccc-0000-0000-0000-000000000704','bbbbbbbb-0000-0000-0000-000000000001',current_date,'fallecimiento','Fallecimiento de presente');
INSERT INTO public.novedades_animales(novedad_id,animal_id,establecimiento_id,orden)
VALUES ('cccccccc-0000-0000-0000-000000000704','00000000-0000-0000-0000-000000000012','bbbbbbbb-0000-0000-0000-000000000001',1);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  est constant uuid := 'bbbbbbbb-0000-0000-0000-000000000001';
  a12 constant uuid := '00000000-0000-0000-0000-000000000012';
  ajeno constant uuid := '00000000-0000-0000-0000-000000000021';
  est_ajeno constant uuid := 'bbbbbbbb-0000-0000-0000-000000000002';
  nov constant uuid := 'cccccccc-0000-0000-0000-000000000704';
  vital text;
  codigo text;
  mensaje text;
  referencia text;
  caso record;
BEGIN
  PERFORM public.bit38_confirmar_evento(nov,est,ARRAY[a12],ARRAY[1],current_date,'Comprobado');
  FOREACH vital IN ARRAY ARRAY['vivo','desconocido'] LOOP
    codigo := 'aceptado';
    BEGIN
      PERFORM public.bit38_cambiar_estado(a12,est,'rectificar',vital,'robado',NULL,current_date,'No estaba robado',2);
    EXCEPTION WHEN invalid_parameter_value THEN codigo := SQLSTATE; END;
    IF codigo<>'22023' THEN RAISE EXCEPTION 'BIT-38-04: Robado aceptado sin antecedente'; END IF;
  END LOOP;
  -- Guarda temprana: la respuesta no distingue Novedades existentes de inexistentes.
  FOR caso IN SELECT * FROM (VALUES
     ('sin acceso, evento real','aaaaaaaa-0000-0000-0000-000000000009',nov,est,a12),
     ('sin acceso, evento inexistente','aaaaaaaa-0000-0000-0000-000000000009',gen_random_uuid(),est,a12),
     ('operador, evento inexistente','aaaaaaaa-0000-0000-0000-000000000003',gen_random_uuid(),est,a12),
     ('establecimiento ajeno','aaaaaaaa-0000-0000-0000-000000000002',nov,est_ajeno,ajeno),
     ('Paciente ajeno en selección propia','aaaaaaaa-0000-0000-0000-000000000002',nov,est,ajeno),
     ('Paciente ajeno y evento inexistente','aaaaaaaa-0000-0000-0000-000000000002',gen_random_uuid(),est,ajeno)
   ) t(nombre,sub,novedad,establecimiento,animal)
  LOOP
    PERFORM set_config('request.jwt.claim.sub',caso.sub,true);
    codigo := 'aceptado'; mensaje := '';
    BEGIN
      PERFORM public.bit38_confirmar_evento(caso.novedad,caso.establecimiento,ARRAY[caso.animal],ARRAY[0],current_date,'Intento ajeno');
    EXCEPTION WHEN OTHERS THEN codigo := SQLSTATE; mensaje := SQLERRM; END;
    referencia := coalesce(referencia,codigo||mensaje);
    IF codigo<>'42501' OR codigo||mensaje<>referencia THEN
      RAISE EXCEPTION 'BIT-38-04 %: respuesta distinguible (% %)',caso.nombre,codigo,mensaje;
    END IF;
  END LOOP;
END $$;
-- El alta de perfiles que sigue la autoriza el actor administrador.
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',true);
RESET ROLE;

-- BIT-38-02: traslado real (BIT-70). El estado vigente y su procedencia mínima
-- acompañan al Paciente; historial y Novedad de origen no se abren al destino.
INSERT INTO auth.users(id) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000006'),
 ('aaaaaaaa-0000-0000-0000-000000000007'),
 ('aaaaaaaa-0000-0000-0000-000000000008');
INSERT INTO public.perfiles(id,nombre,rol,activo) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000006','Profesional solo destino','PROFESIONAL',true),
 ('aaaaaaaa-0000-0000-0000-000000000007','Profesional origen y destino','PROFESIONAL',true),
 ('aaaaaaaa-0000-0000-0000-000000000008','Profesional ajeno','PROFESIONAL',true);
INSERT INTO public.establecimientos(id,nombre) VALUES
 ('bbbbbbbb-0000-0000-0000-000000000003','Campo ficticio C');
INSERT INTO public.establecimientos_usuarios(perfil_id,establecimiento_id) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000006','bbbbbbbb-0000-0000-0000-000000000002'),
 ('aaaaaaaa-0000-0000-0000-000000000007','bbbbbbbb-0000-0000-0000-000000000001'),
 ('aaaaaaaa-0000-0000-0000-000000000007','bbbbbbbb-0000-0000-0000-000000000002'),
 ('aaaaaaaa-0000-0000-0000-000000000008','bbbbbbbb-0000-0000-0000-000000000003');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',true);
SELECT public.bit70_trasladar_paciente('00000000-0000-0000-0000-000000000002',
 'bbbbbbbb-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000002',NULL,NULL);
CREATE TEMP TABLE bit38_vistas(caso text, estado integer, historial integer, novedad integer, vinculo integer) ON COMMIT DROP;
DO $$
DECLARE u record; a2 constant uuid := '00000000-0000-0000-0000-000000000002';
BEGIN
  FOR u IN SELECT * FROM (VALUES
     ('destino','aaaaaaaa-0000-0000-0000-000000000006'),
     ('ambos','aaaaaaaa-0000-0000-0000-000000000007'),
     ('origen','aaaaaaaa-0000-0000-0000-000000000002'),
     ('ajeno','aaaaaaaa-0000-0000-0000-000000000008')) t(caso,sub)
  LOOP
    PERFORM set_config('request.jwt.claim.sub',u.sub,true);
    INSERT INTO bit38_vistas SELECT u.caso,
      (SELECT count(*) FROM public.paciente_estado WHERE animal_id=a2),
      (SELECT count(*) FROM public.paciente_estado_historial WHERE animal_id=a2),
      (SELECT count(*) FROM public.novedades_establecimiento WHERE id='cccccccc-0000-0000-0000-000000000501'),
      (SELECT count(*) FROM public.novedades_animales WHERE animal_id=a2);
  END LOOP;
END $$;
DO $$ BEGIN
  IF (SELECT string_agg(caso||':'||estado||'/'||historial||'/'||novedad||'/'||vinculo,' ' ORDER BY caso) FROM bit38_vistas)
     <> 'ajeno:0/0/0/0 ambos:1/2/1/1 destino:1/0/0/0 origen:0/2/1/1' THEN
    RAISE EXCEPTION 'Visibilidad tras traslado: %',
      (SELECT string_agg(caso||':'||estado||'/'||historial||'/'||novedad||'/'||vinculo,' ' ORDER BY caso) FROM bit38_vistas);
  END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000006',true);
DO $$ BEGIN
  IF (SELECT vital||'/'||presencia||'/'||ultima_accion||'/'||(fecha_efectiva=current_date)
        FROM public.paciente_estado WHERE animal_id='00000000-0000-0000-0000-000000000002')
       <>'vivo/robado/confirmar_robo/true' THEN
    RAISE EXCEPTION 'El destino no ve la procedencia mínima';
  END IF;
  IF (SELECT count(*) FROM public.paciente_estado)<>1 THEN
    RAISE EXCEPTION 'El destino puede enumerar estados ajenos';
  END IF;
END $$;
SELECT public.bit38_cambiar_estado('00000000-0000-0000-0000-000000000002',
 'bbbbbbbb-0000-0000-0000-000000000002','confirmar_retorno','vivo','presente',NULL,current_date,'Regresó en destino',2);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.paciente_estado_historial WHERE animal_id='00000000-0000-0000-0000-000000000002')<>1 THEN
    RAISE EXCEPTION 'El destino debe ver solo su propio cambio';
  END IF;
END $$;
-- BIT-38-04: tras un traslado el cambio a rectificar quedó en otro establecimiento.
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',true);
SELECT public.bit38_confirmar_evento('cccccccc-0000-0000-0000-000000000702','bbbbbbbb-0000-0000-0000-000000000001',
 ARRAY['00000000-0000-0000-0000-000000000011']::uuid[],ARRAY[2],current_date,'Hallado fallecido');
SELECT public.bit70_trasladar_paciente('00000000-0000-0000-0000-000000000011',
 'bbbbbbbb-0000-0000-0000-000000000001','bbbbbbbb-0000-0000-0000-000000000002',NULL,NULL);
DO $$
DECLARE
  destino constant uuid := 'bbbbbbbb-0000-0000-0000-000000000002';
  a11 constant uuid := '00000000-0000-0000-0000-000000000011';
  caso record;
  codigo text;
BEGIN
  FOR caso IN SELECT * FROM (VALUES
     ('solo destino','aaaaaaaa-0000-0000-0000-000000000006'),
     ('origen y destino','aaaaaaaa-0000-0000-0000-000000000007'),
     ('administrador','aaaaaaaa-0000-0000-0000-000000000001')) t(nombre,sub)
  LOOP
    PERFORM set_config('request.jwt.claim.sub',caso.sub,true);
    codigo := 'aceptado';
    BEGIN
      PERFORM public.bit38_cambiar_estado(a11,destino,'rectificar','vivo','robado',NULL,current_date,'Volver a robado',3);
    EXCEPTION WHEN invalid_parameter_value THEN codigo := SQLSTATE; END;
    IF codigo<>'22023' THEN RAISE EXCEPTION 'BIT-38-04 traslado %: aceptado',caso.nombre; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000006',true);
  PERFORM public.bit38_cambiar_estado(a11,destino,'rectificar','desconocido','no_determinada',NULL,current_date,'Queda por confirmar',3);
  IF (SELECT count(*) FROM public.paciente_estado_historial WHERE animal_id=a11)<>1 THEN
    RAISE EXCEPTION 'BIT-38-04: el destino ve historial ajeno';
  END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT string_agg(column_name,',' ORDER BY ordinal_position) FROM information_schema.columns
       WHERE table_schema='public' AND table_name='paciente_estado')
     <>'animal_id,vital,presencia,version,fecha_efectiva,ultima_accion,actualizado_at' THEN
    RAISE EXCEPTION 'El estado vigente expone columnas no previstas';
  END IF;
END $$;
ROLLBACK;
