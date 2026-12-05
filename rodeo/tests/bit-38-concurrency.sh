#!/bin/sh
# En rio74-db, base lab38 con bit-38-lab.sql confirmado temporalmente.
set -u
psql -U postgres -d lab38 -X -v ON_ERROR_STOP=1 -c "
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',true);
SELECT public.bit38_cambiar_estado(
 '00000000-0000-0000-0000-000000000005','bbbbbbbb-0000-0000-0000-000000000001',
 'rectificar','desconocido','no_determinada',NULL,current_date,'Primera corrección simultánea',1);
SELECT pg_sleep(3);
COMMIT;" >/tmp/bit38-first.log 2>&1 &
first=$!
sleep 1
psql -U postgres -d lab38 -X -v ON_ERROR_STOP=1 -c "
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',true);
SELECT public.bit38_cambiar_estado(
 '00000000-0000-0000-0000-000000000005','bbbbbbbb-0000-0000-0000-000000000001',
 'rectificar','desconocido','no_determinada',NULL,current_date,'Segunda corrección simultánea',1);
COMMIT;" >/tmp/bit38-second.log 2>&1 &
second=$!
wait "$first"; first_status=$?
wait "$second"; second_status=$?
[ "$first_status" -eq 0 ] && [ "$second_status" -ne 0 ] \
  && grep -q 'El estado cambió' /tmp/bit38-second.log \
  && [ "$(psql -U postgres -d lab38 -X -At -c "SELECT count(*)::text||'|'||max(version)::text FROM public.paciente_estado_historial WHERE animal_id='00000000-0000-0000-0000-000000000005'")" = '2|2' ] \
  && echo 'PASS: una transición, segundo escritor rechazado por versión' \
  || { echo 'FAIL: concurrencia'; cat /tmp/bit38-first.log /tmp/bit38-second.log; exit 1; }

# BIT-38-04: un llamado sin autorización no espera ni toma bloqueos sobre filas ajenas.
psql -U postgres -d lab38 -X -q -v ON_ERROR_STOP=1 -c "
BEGIN;
SELECT id FROM public.animales WHERE id IN ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000006') FOR UPDATE;
SELECT pg_sleep(5);
COMMIT;" >/tmp/bit38-lock.log 2>&1 &
lock=$!
sleep 1
psql -U postgres -d lab38 -X -q -v ON_ERROR_STOP=1 >/tmp/bit38-guard.log 2>&1 <<'SQL'
BEGIN;
SET LOCAL lock_timeout='1s';
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  a constant uuid := 'bbbbbbbb-0000-0000-0000-000000000001';
  b constant uuid := 'bbbbbbbb-0000-0000-0000-000000000002';
  ajeno constant uuid := '00000000-0000-0000-0000-000000000021';
  propio constant uuid := '00000000-0000-0000-0000-000000000006';
  nov constant uuid := 'cccccccc-0000-0000-0000-000000000501';
  prof constant text := 'aaaaaaaa-0000-0000-0000-000000000002';
  oper constant text := 'aaaaaaaa-0000-0000-0000-000000000003';
  caso record;
  codigo text;
BEGIN
  FOR caso IN SELECT * FROM (VALUES
     ('estado, establecimiento ajeno',prof,'estado',ajeno,b),
     ('estado, Paciente ajeno declarado propio',prof,'estado',ajeno,a),
     ('evento, establecimiento ajeno',prof,'evento',ajeno,b),
     ('evento, Paciente ajeno declarado propio',prof,'evento',ajeno,a),
     ('estado, rol sin permiso',oper,'estado',propio,a),
     ('evento, rol sin permiso',oper,'evento',propio,a)) t(nombre,sub,funcion,animal,est)
  LOOP
    PERFORM set_config('request.jwt.claim.sub',caso.sub,true);
    codigo := 'aceptado';
    BEGIN
      IF caso.funcion='estado' THEN
        PERFORM public.bit38_cambiar_estado(caso.animal,caso.est,'rectificar','desconocido','no_determinada',NULL,current_date,'Sin permiso',0);
      ELSE
        PERFORM public.bit38_confirmar_evento(nov,caso.est,ARRAY[caso.animal],ARRAY[0],current_date,'Sin permiso');
      END IF;
    EXCEPTION WHEN OTHERS THEN codigo := SQLSTATE; END;
    IF codigo<>'42501' THEN RAISE EXCEPTION 'guarda %: %',caso.nombre,codigo; END IF;
  END LOOP;
END $$;
ROLLBACK;
SQL
guard=$?
wait "$lock"
[ "$guard" -eq 0 ] && echo 'PASS: llamados no autorizados rechazados sin esperar bloqueos ajenos' \
  || { echo 'FAIL: guarda temprana'; cat /tmp/bit38-guard.log /tmp/bit38-lock.log; exit 1; }
