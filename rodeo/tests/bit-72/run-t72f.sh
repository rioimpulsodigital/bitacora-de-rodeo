#!/bin/sh
# BIT-72 Fallecimiento — Preflight, migracion, postflight, pruebas y reversa sobre la base descartable lab72.
export MSYS_NO_PATHCONV=1
D=$(cd "$(dirname "$0")" && pwd); I="$D/../../js/modules/informes"; R="$I/robo"; M="$I/fallecimiento"; N="$D/../../js/modules/novedades"; B="$D/../bit-19"
Q() { docker exec -i rio74-db psql -U postgres -d lab72 -X -At "$@"; }
F() { Q -v ON_ERROR_STOP=1 -q < "$1"; }
fail=0
chk() { if [ "$2" = 1 ]; then echo "PASS $1"; else echo "FAIL $1 $3"; fail=$((fail+1)); fi; }
sh "$D/mk-lab72.sh" || exit 1
F "$B/t19-0-setup.sql" >/dev/null || exit 1
Q -q -c "insert into storage.buckets(id,name,public) values ('paciente-fotos','paciente-fotos',false) on conflict do nothing" >/dev/null
F "$B/t19-helpers.sql" >/dev/null || exit 1
F "$N/migration-BIT-19-novedades-multi-animal.sql" >/dev/null || exit 1
# S0: sin la base de Robo aborta sin crear nada
out=$(F "$M/migration-BIT-72-informe-fallecimiento.sql" 2>&1); echo "$out" | grep -q "falta la base del Informe de Robo" && chk "S0 sin Informe de Robo aborta" 1 || chk "S0 sin Informe de Robo aborta" 0 "$out"
F "$R/migration-BIT-72-emisiones-informe.sql" >/dev/null || exit 1
snap() { Q -c "select md5(string_agg(x,';' order by x)) from (select proname||md5(replace(pg_get_functiondef(oid),chr(13),''))||coalesce(proacl::text,'') x from pg_proc where pronamespace='public'::regnamespace union all select tablename||policyname||cmd||coalesce(qual,'')||coalesce(with_check,'') from pg_policies where schemaname='public' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' union all select conname||pg_get_constraintdef(oid) from pg_constraint where connamespace='public'::regnamespace) s"; }
otros() { Q -c "select md5(string_agg(x,';' order by x)) from (select proname||md5(pg_get_functiondef(oid))||coalesce(proacl::text,'') x from pg_proc where pronamespace='public'::regnamespace and proname not in ('bit72_firmantes_elegibles','bit72_registrar_emision_fallecimiento') union all select tablename||policyname||cmd||coalesce(qual,'') from pg_policies where schemaname='public' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r') s"; }
antes=$(snap); otros_antes=$(otros)
pre=$(F "$M/preflight-BIT-72-informe-fallecimiento.sql"); echo "$pre"; { [ "$(echo "$pre" | grep -c '|OK')" = 7 ] && ! echo "$pre" | grep -q STOP; } && chk "G1 preflight 7/7" 1 || chk "G1 preflight" 0
# G1b: si la funcion que se reemplaza difiere, aborta sin mutar
alterada=$( { echo "BEGIN;"; Q -c "select replace(pg_get_functiondef('public.bit72_firmantes_elegibles(uuid)'::regprocedure), 'No autorizado', 'No autorizada')"; echo ";"; sed 's/^BEGIN;$//' "$M/migration-BIT-72-informe-fallecimiento.sql"; } | Q -q -v ON_ERROR_STOP=1 2>&1 )
{ echo "$alterada" | grep -q "difiere de la version esperada" && [ "$(snap)" = "$antes" ]; } && chk "G1b funcion distinta: aborta sin mutar" 1 || chk "G1b funcion distinta" 0 "$alterada"
F "$M/migration-BIT-72-informe-fallecimiento.sql" >/dev/null && chk "G2 migracion aplica" 1 || chk "G2 migracion aplica" 0
out=$(F "$M/migration-BIT-72-informe-fallecimiento.sql" 2>&1); echo "$out" | grep -q "ya aplicada" && chk "G3 reaplicar aborta" 1 || chk "G3 reaplicar aborta" 0 "$out"
post=$(F "$M/postflight-BIT-72-informe-fallecimiento.sql"); echo "$post"; { [ "$(echo "$post" | grep -c '|OK')" = 7 ] && ! echo "$post" | grep -q FALLA; } && chk "G4 postflight 7/7" 1 || chk "G4 postflight" 0
[ "$(otros)" = "$otros_antes" ] && chk "G5 resto de funciones, policies y ACL intactos (incluida la emision de Robo)" 1 || chk "G5 objetos previos" 0
F "$M/rollback-BIT-72-informe-fallecimiento.sql" >/dev/null && [ "$(snap)" = "$antes" ] && chk "RB1 reversa sin emisiones deja el estado previo exacto" 1 || chk "RB1 reversa" 0
F "$M/migration-BIT-72-informe-fallecimiento.sql" >/dev/null && chk "RB2 reaplicar tras reversa" 1 || chk "RB2 reaplicar" 0
t=$(F "$D/t72f-tests.sql" 2>&1); echo "$t"; echo "$t" | grep -q "RESUMEN pass=[0-9]* fail=0" && chk "T suite SQL" 1 || chk "T suite SQL" 0
conF=$(snap); total=$(Q -c "select count(*) from public.emisiones_informe")
out=$(F "$M/rollback-BIT-72-informe-fallecimiento.sql" 2>&1); { echo "$out" | grep -q "hay emisiones registradas" && [ "$(snap)" = "$conF" ] && [ "$(Q -c "select count(*) from public.emisiones_informe")" = "$total" ]; } && chk "RB3 con emisiones aborta sin mutar" 1 || chk "RB3 con emisiones" 0 "$out"
# CC1: dos sesiones concurrentes con la misma clave registran UNA sola emision
llamada="SELECT public.bit72_registrar_emision_fallecimiento(n.id,'a0000000-0000-0000-0000-000000000007','55555555-0000-0000-0000-000000000099','fallecimiento-1',(select array_agg(animal_id) from public.novedades_animales v where v.novedad_id=n.id),n.updated_at)->>'id' FROM (select id,updated_at from public.novedades_establecimiento where descripcion='Fallecimiento sintetico F2') n;"
sesion() { printf "BEGIN;\nSELECT set_config('request.jwt.claim.sub','a0000000-0000-0000-0000-000000000001',true) \\\\g /dev/null\nSET LOCAL ROLE authenticated;\n%s\nSELECT pg_sleep($1) \\\\g /dev/null\nCOMMIT;\n" "$llamada" | Q -q -v ON_ERROR_STOP=1; }
sesion 3 > "$D/.cc-a" 2>&1 & sleep 1; sesion 0 > "$D/.cc-b" 2>&1; wait
a=$(grep -E '^[0-9a-f-]{36}$' "$D/.cc-a"); b=$(grep -E '^[0-9a-f-]{36}$' "$D/.cc-b")
{ [ -n "$a" ] && [ "$a" = "$b" ] && [ "$(Q -c "select count(*) from public.emisiones_informe where client_request_id='55555555-0000-0000-0000-000000000099'")" = 1 ]; } && chk "CC1 reintento concurrente: una emision, mismo id" 1 || chk "CC1 concurrencia" 0 "$(cat "$D/.cc-a" "$D/.cc-b")"
rm -f "$D/.cc-a" "$D/.cc-b"
echo "FALLOS_DEL_CORREDOR=$fail"
docker exec rio74-db dropdb -U postgres lab72
[ "$fail" = 0 ]
