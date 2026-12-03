#!/bin/sh
# BIT-72 — Corre preflight, migracion, postflight, pruebas y reversion sobre la base descartable lab72.
export MSYS_NO_PATHCONV=1
D=$(cd "$(dirname "$0")" && pwd); R="$D/../../js/modules/informes/robo"; N="$D/../../js/modules/novedades"; B="$D/../bit-19"
Q() { docker exec -i rio74-db psql -U postgres -d lab72 -X -At "$@"; }
F() { Q -v ON_ERROR_STOP=1 -q < "$1"; }
fail=0
chk() { if [ "$2" = 1 ]; then echo "PASS $1"; else echo "FAIL $1 $3"; fail=$((fail+1)); fi; }
sh "$D/mk-lab72.sh" || exit 1
F "$B/t19-0-setup.sql" >/dev/null || exit 1
Q -q -c "insert into storage.buckets(id,name,public) values ('paciente-fotos','paciente-fotos',false) on conflict do nothing" >/dev/null
F "$B/t19-helpers.sql" >/dev/null || exit 1
# S1: sin BIT-19 la migracion aborta sin crear nada
out=$(F "$R/migration-BIT-72-emisiones-informe.sql" 2>&1); echo "$out" | grep -q "BIT-72: faltan tablas base" && [ "$(Q -c "select to_regclass('public.emisiones_informe') is null")" = t ] && chk "S1 sin BIT-19 aborta sin mutar" 1 || chk "S1 sin BIT-19 aborta sin mutar" 0 "$out"
F "$N/migration-BIT-19-novedades-multi-animal.sql" >/dev/null || exit 1
pre=$(F "$R/preflight-BIT-72-emisiones-informe.sql"); echo "$pre"; echo "$pre" | grep -q STOP && chk "G1 preflight sin STOP" 0 || chk "G1 preflight sin STOP" 1
snap() { Q -c "select md5(string_agg(x,';' order by x)) from (select proname||md5(pg_get_functiondef(oid)) x from pg_proc where pronamespace='public'::regnamespace and proname not like 'bit72%' union all select tablename||policyname||cmd||coalesce(qual,'')||coalesce(with_check,'') from pg_policies where schemaname='public' and tablename<>'emisiones_informe' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname<>'emisiones_informe') s"; }
antes=$(snap)
F "$R/migration-BIT-72-emisiones-informe.sql" >/dev/null && chk "G2 migracion aplica" 1 || chk "G2 migracion aplica" 0
out=$(F "$R/migration-BIT-72-emisiones-informe.sql" 2>&1); echo "$out" | grep -q "ya existen" && chk "G3 reaplicar aborta" 1 || chk "G3 reaplicar aborta" 0 "$out"
post=$(F "$R/postflight-BIT-72-emisiones-informe.sql"); echo "$post"; echo "$post" | grep -q FALLA && chk "G4 postflight" 0 || chk "G4 postflight" 1
[ "$(snap)" = "$antes" ] && chk "G5 funciones, policies y ACL previas intactas" 1 || chk "G5 objetos previos intactos" 0
# Reversion sin emisiones, y reaplicacion
F "$R/rollback-BIT-72-emisiones-informe.sql" >/dev/null && [ "$(Q -c "select to_regclass('public.emisiones_informe') is null and not exists(select 1 from pg_proc where proname like 'bit72%')")" = t ] && [ "$(snap)" = "$antes" ] && chk "RB1 reversion sin emisiones limpia" 1 || chk "RB1 reversion" 0
F "$R/migration-BIT-72-emisiones-informe.sql" >/dev/null && chk "RB2 reaplicar tras reversion" 1 || chk "RB2 reaplicar" 0
t=$(F "$D/t72-tests.sql" 2>&1); echo "$t"; echo "$t" | grep -q "RESUMEN pass=[0-9]* fail=0" && chk "T suite SQL" 1 || chk "T suite SQL" 0
out=$(F "$R/rollback-BIT-72-emisiones-informe.sql" 2>&1); echo "$out" | grep -q "hay emisiones registradas" && [ "$(Q -c "select count(*) from public.emisiones_informe")" = 6 ] && [ "$(Q -c "select count(*) from pg_proc where proname like 'bit72%'")" = 2 ] && chk "RB3 con emisiones aborta sin mutar" 1 || chk "RB3 con emisiones" 0 "$out"
# CC1: dos sesiones concurrentes con la misma clave registran UNA sola emision y ambas reciben el mismo id
llamada="SELECT public.bit72_registrar_emision_robo(n.id,'a0000000-0000-0000-0000-000000000007','33333333-0000-0000-0000-000000000099','robo-1',(select array_agg(animal_id) from public.novedades_animales v where v.novedad_id=n.id),n.updated_at)->>'id' FROM (select id,updated_at from public.novedades_establecimiento where descripcion='Robo sintetico T2') n;"
sesion() { printf "BEGIN;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-0000-0000-000000000001',true) \g /dev/null
SET LOCAL ROLE authenticated;
%s
SELECT pg_sleep($1) \g /dev/null
COMMIT;
" "$llamada" | Q -q -v ON_ERROR_STOP=1; }
sesion 3 > "$D/.cc-a" 2>&1 & sleep 1; sesion 0 > "$D/.cc-b" 2>&1; wait
a=$(grep -E '^[0-9a-f-]{36}$' "$D/.cc-a"); b=$(grep -E '^[0-9a-f-]{36}$' "$D/.cc-b")
[ -n "$a" ] && [ "$a" = "$b" ] && [ "$(Q -c "select count(*) from public.emisiones_informe where client_request_id='33333333-0000-0000-0000-000000000099'")" = 1 ] && chk "CC1 reintento concurrente: una emision, mismo id" 1 || chk "CC1 concurrencia" 0 "$(cat "$D/.cc-a" "$D/.cc-b")"
rm -f "$D/.cc-a" "$D/.cc-b"
echo "FALLOS_DEL_CORREDOR=$fail"
docker exec rio74-db dropdb -U postgres lab72
