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
