#!/usr/bin/env bash
# BIT-81 — 05: concurrencia FOCAL de H1 (traslado de pacientes vs Papelera). Laboratorio, datos ficticios "T81K", se limpian al final.
# Dos sesiones reales que se superponen. No repite concurrencia.sh. Requiere la migración BIT-81 (revisión 05) aplicada.
set -u
DB="docker exec -i rio74-db psql -U postgres -d postgres -q -A -t -v ON_ERROR_STOP=1"
A=11111111-1111-4111-8111-111111111111; B=22222222-2222-4222-8222-222222222222
ADMIN=$($DB -c "select id from public.perfiles where nombre = 'Admin Ficticio'")
K1=81000000-0000-4000-8000-0000000000e1; K2=81000000-0000-4000-8000-0000000000e2; K3=81000000-0000-4000-8000-0000000000e3
fail=0; total=0
ok() { total=$((total+1)); if [ "$2" = "1" ]; then echo "PASS | $1"; else echo "FAIL | $1 | $3"; fail=$((fail+1)); fi; }
as() { echo "BEGIN; SELECT set_config('request.jwt.claim.sub','$1',true), set_config('request.jwt.claims','{\"sub\":\"$1\",\"role\":\"authenticated\"}',true); SET LOCAL ROLE authenticated;"; }
TR() { echo "SELECT public.bit70_trasladar_paciente('$1','$A','$B',NULL,NULL);"; }
limpiar() { $DB -c "DELETE FROM public.lotes_animales WHERE animal_id IN ('$K1','$K2','$K3'); DELETE FROM public.animales WHERE id IN ('$K1','$K2','$K3');" >/dev/null 2>&1; }
limpiar
$DB -c "SELECT set_config('request.jwt.claim.sub','$ADMIN',false);
  INSERT INTO public.animales (id, establecimiento_actual_id, nombre, especie) VALUES ('$K1','$A','T81K uno','equino'),('$K2','$A','T81K dos','equino'),('$K3','$A','T81K tres','equino');" >/dev/null
est() { $DB -c "select establecimiento_actual_id || '/' || (deleted_at is not null) from public.animales where id='$1'"; }

# K1: el envío a la Papelera está en curso; el traslado concurrente espera y, cuando el envío termina, se rechaza.
( $DB -c "$(as $ADMIN) SELECT public.soft_delete_animal('$K1'); SELECT pg_sleep(4); COMMIT;" >/dev/null 2>/tmp/t81k1a.err ) &
sleep 1; t0=$(date +%s)
$DB -c "$(as $ADMIN) $(TR $K1) COMMIT;" >/dev/null 2>/tmp/t81k1b.err
t1=$(date +%s); wait
ok "K1 el traslado concurrente espera al envío y se rechaza (la Papelera no se traslada)" "$(grep -q 'no se puede trasladar' /tmp/t81k1b.err && echo 1 || echo 0)" "$(cat /tmp/t81k1a.err /tmp/t81k1b.err)"
ok "K1b esperó a que terminara el envío (>=2 s)" "$([ $((t1-t0)) -ge 2 ] && echo 1 || echo 0)" "esperó $((t1-t0)) s"
ok "K1c el paciente quedó en la Papelera de su establecimiento de origen" "$([ "$(est $K1)" = "$A/true" ] && echo 1 || echo 0)" "$(est $K1)"

# K2: el traslado está en curso; el envío concurrente espera y luego envía al paciente YA trasladado (orden legítimo: traslado, después Papelera).
( $DB -c "$(as $ADMIN) $(TR $K2) SELECT pg_sleep(4); COMMIT;" >/dev/null 2>/tmp/t81k2a.err ) &
sleep 1; t0=$(date +%s)
$DB -c "$(as $ADMIN) SELECT public.soft_delete_animal('$K2'); COMMIT;" >/dev/null 2>/tmp/t81k2b.err
t1=$(date +%s); wait
ok "K2 el envío concurrente espera al traslado y prospera sobre el paciente ya trasladado" "$([ ! -s /tmp/t81k2a.err ] && [ ! -s /tmp/t81k2b.err ] && echo 1 || echo 0)" "$(cat /tmp/t81k2a.err /tmp/t81k2b.err)"
ok "K2b esperó (>=2 s)" "$([ $((t1-t0)) -ge 2 ] && echo 1 || echo 0)" "esperó $((t1-t0)) s"
ok "K2c quedó en la Papelera del destino (nunca 'eliminado en origen y trasladado después')" "$([ "$(est $K2)" = "$B/true" ] && echo 1 || echo 0)" "$(est $K2)"

# K3: la restauración está en curso; el traslado concurrente espera, el paciente ya está activo y se traslada.
$DB -c "$(as $ADMIN) SELECT public.soft_delete_animal('$K3'); COMMIT;" >/dev/null 2>&1
( $DB -c "$(as $ADMIN) SELECT public.restore_animal('$K3'); SELECT pg_sleep(4); COMMIT;" >/dev/null 2>/tmp/t81k3a.err ) &
sleep 1; t0=$(date +%s)
$DB -c "$(as $ADMIN) $(TR $K3) COMMIT;" >/dev/null 2>/tmp/t81k3b.err
t1=$(date +%s); wait
ok "K3 el traslado que llega durante la restauración espera y prospera cuando ya está activo" "$([ ! -s /tmp/t81k3a.err ] && [ ! -s /tmp/t81k3b.err ] && echo 1 || echo 0)" "$(cat /tmp/t81k3a.err /tmp/t81k3b.err)"
ok "K3b quedó activo en el destino" "$([ "$(est $K3)" = "$B/false" ] && echo 1 || echo 0)" "$(est $K3)"

limpiar
resto=$($DB -c "select count(*) from public.animales where nombre like 'T81K%'")
ok "limpieza: sin datos de prueba" "$([ "$resto" = "0" ] && echo 1 || echo 0)" "restan $resto"
echo "TOTAL: $((total-fail)) PASS / $fail FAIL de $total"
exit $fail
