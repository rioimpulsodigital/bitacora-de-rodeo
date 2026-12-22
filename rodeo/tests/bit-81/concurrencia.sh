#!/usr/bin/env bash
# BIT-81 — Pruebas de concurrencia de la Papelera (Laboratorio, datos ficticios "T81C", se limpian al final).
# Dos sesiones reales (transacciones que se superponen) contra la base del Lab. Requiere la migración BIT-81 aplicada.
set -u
DB="docker exec -i rio74-db psql -U postgres -d postgres -q -A -t -v ON_ERROR_STOP=1"
A=11111111-1111-4111-8111-111111111111
uid() { $DB -c "select id from public.perfiles where nombre = '$1'"; }
ADMIN=$(uid 'Admin Ficticio'); PROF=$(uid 'Profesional Ficticio')
C1=81000000-0000-4000-8000-00000000c001; C2=81000000-0000-4000-8000-00000000c002; C3=81000000-0000-4000-8000-00000000c003
C4=81000000-0000-4000-8000-00000000c004; C5=81000000-0000-4000-8000-00000000c005; C6=81000000-0000-4000-8000-00000000c006
NC=81000000-0000-4000-8000-00000000cf01
fail=0; total=0
ok() { total=$((total+1)); if [ "$2" = "1" ]; then echo "PASS | $1"; else echo "FAIL | $1 | $3"; fail=$((fail+1)); fi; }
as() { echo "BEGIN; SELECT set_config('request.jwt.claim.sub','$1',true), set_config('request.jwt.claims','{\"sub\":\"$1\",\"role\":\"authenticated\"}',true); SET LOCAL ROLE authenticated;"; }

limpiar() {
  $DB -c "DELETE FROM public.animales_tutores_historial WHERE animal_id IN ('$C4','$C5','$C6'); DELETE FROM public.animales_ubicaciones_historial WHERE animal_id IN ('$C4','$C5','$C6');
          DELETE FROM public.novedades_animales WHERE novedad_id = '$NC'; DELETE FROM public.novedades_establecimiento WHERE id = '$NC';
          DELETE FROM public.lotes_animales WHERE animal_id IN ('$C1','$C2','$C3'); DELETE FROM public.animales WHERE id IN ('$C1','$C2','$C3','$C4','$C5','$C6');" >/dev/null 2>&1
}
limpiar
$DB -c "SELECT set_config('request.jwt.claim.sub','$ADMIN',false);
  INSERT INTO public.animales (id, establecimiento_actual_id, nombre, especie) VALUES ('$C1','$A','T81C uno','equino'),('$C2','$A','T81C dos','equino'),('$C3','$A','T81C tres','equino'),('$C4','$A','T81C cuatro','equino'),('$C5','$A','T81C cinco','equino'),('$C6','$A','T81C seis','equino');
  INSERT INTO public.novedades_establecimiento (id, establecimiento_id, fecha, tipo, descripcion, created_by) VALUES ('$NC','$A','2026-12-15','otro','T81C novedad','$PROF');" >/dev/null

# C1: el envío a la Papelera retiene el paciente; un vínculo concurrente espera y luego se rechaza.
( $DB -c "$(as $ADMIN) SELECT public.soft_delete_animal('$C1'); SELECT pg_sleep(4); COMMIT;" >/dev/null 2>/tmp/t81c1a.err ) &
sleep 1; t0=$(date +%s)
$DB -c "$(as $PROF) INSERT INTO public.novedades_animales (id, novedad_id, animal_id, establecimiento_id, orden) VALUES (gen_random_uuid(), '$NC', '$C1', '$A', 1); COMMIT;" >/dev/null 2>/tmp/t81c1b.err
t1=$(date +%s); wait
ok "C1 el vínculo concurrente espera y se rechaza (22023)" "$(grep -q 'Papelera' /tmp/t81c1b.err && echo 1 || echo 0)" "$(cat /tmp/t81c1b.err)"
ok "C1b esperó a que terminara el envío (>=2 s)" "$([ $((t1-t0)) -ge 2 ] && echo 1 || echo 0)" "esperó $((t1-t0)) s"
ok "C1c no quedó ningún vínculo" "$([ "$($DB -c "select count(*) from public.novedades_animales where novedad_id='$NC'")" = "0" ] && echo 1 || echo 0)" ""

# C2: un vínculo en curso retiene el paciente; el envío concurrente espera y luego se rechaza por la dependencia.
( $DB -c "$(as $PROF) INSERT INTO public.novedades_animales (id, novedad_id, animal_id, establecimiento_id, orden) VALUES (gen_random_uuid(), '$NC', '$C2', '$A', 1); SELECT pg_sleep(4); COMMIT;" >/dev/null 2>/tmp/t81c2a.err ) &
sleep 1; t0=$(date +%s)
$DB -c "$(as $ADMIN) SELECT public.soft_delete_animal('$C2'); COMMIT;" >/dev/null 2>/tmp/t81c2b.err
t1=$(date +%s); wait
ok "C2 el envío concurrente espera y se rechaza por la novedad" "$(grep -q 'novedad' /tmp/t81c2b.err && echo 1 || echo 0)" "$(cat /tmp/t81c2b.err)"
ok "C2b esperó (>=2 s)" "$([ $((t1-t0)) -ge 2 ] && echo 1 || echo 0)" "esperó $((t1-t0)) s"
ok "C2c el paciente sigue activo" "$([ "$($DB -c "select count(*) from public.animales where id='$C2' and deleted_at is null")" = "1" ] && echo 1 || echo 0)" ""

# C3: dos administradores eliminan definitivamente el mismo paciente: uno lo logra, el otro no lo encuentra.
$DB -c "$(as $ADMIN) SELECT public.soft_delete_animal('$C3'); COMMIT;" >/dev/null 2>&1
( $DB -c "$(as $ADMIN) SELECT public.hard_delete_animal('$C3'); SELECT pg_sleep(3); COMMIT;" >/tmp/t81c3a.out 2>/tmp/t81c3a.err ) &
sleep 1
$DB -c "$(as $ADMIN) SELECT public.hard_delete_animal('$C3'); COMMIT;" >/tmp/t81c3b.out 2>/tmp/t81c3b.err; wait
n_ok=0; [ ! -s /tmp/t81c3a.err ] && n_ok=$((n_ok+1)); [ ! -s /tmp/t81c3b.err ] && n_ok=$((n_ok+1))
ok "C3 exactamente una eliminación definitiva prospera" "$([ $n_ok -eq 1 ] && echo 1 || echo 0)" "exitosas=$n_ok"
ok "C3b el perdedor recibe 'no encontrado'" "$(cat /tmp/t81c3a.err /tmp/t81c3b.err | grep -q 'no encontrado' && echo 1 || echo 0)" "$(cat /tmp/t81c3a.err /tmp/t81c3b.err)"
ok "C3c el paciente ya no existe" "$([ "$($DB -c "select count(*) from public.animales where id='$C3'")" = "0" ] && echo 1 || echo 0)" ""

# C4: restaurar y eliminar definitivamente al mismo tiempo: queda un estado coherente.
$DB -c "SELECT set_config('request.jwt.claim.sub','$ADMIN',false); INSERT INTO public.animales (id, establecimiento_actual_id, nombre, especie) VALUES ('$C3','$A','T81C tres bis','equino');" >/dev/null
$DB -c "$(as $ADMIN) SELECT public.soft_delete_animal('$C3'); COMMIT;" >/dev/null 2>&1
( $DB -c "$(as $ADMIN) SELECT public.restore_animal('$C3'); SELECT pg_sleep(3); COMMIT;" >/dev/null 2>/tmp/t81c4a.err ) &
sleep 1
$DB -c "$(as $ADMIN) SELECT public.hard_delete_animal('$C3'); COMMIT;" >/dev/null 2>/tmp/t81c4b.err; wait
ok "C4 el borrado que llega después de restaurar se rechaza (ya no está en la Papelera)" "$(grep -q 'Papelera' /tmp/t81c4b.err && echo 1 || echo 0)" "$(cat /tmp/t81c4a.err /tmp/t81c4b.err)"
ok "C4b el paciente quedó activo" "$([ "$($DB -c "select count(*) from public.animales where id='$C3' and deleted_at is null")" = "1" ] && echo 1 || echo 0)" ""

# C5 (BIT-81 — 03): un historial del paciente en curso retiene al paciente; el envío concurrente espera y se rechaza por el historial.
( $DB -c "SELECT set_config('request.jwt.claim.sub','$ADMIN',false); BEGIN; INSERT INTO public.animales_tutores_historial (animal_id) VALUES ('$C4'); SELECT pg_sleep(4); COMMIT;" >/dev/null 2>/tmp/t81c5a.err ) &
sleep 1; t0=$(date +%s)
$DB -c "$(as $ADMIN) SELECT public.soft_delete_animal('$C4'); COMMIT;" >/dev/null 2>/tmp/t81c5b.err
t1=$(date +%s); wait
ok "C5 el envío concurrente con un historial en curso se rechaza por el historial" "$(grep -q 'historial de tutores' /tmp/t81c5b.err && echo 1 || echo 0)" "$(cat /tmp/t81c5a.err /tmp/t81c5b.err)"
ok "C5b esperó (>=2 s)" "$([ $((t1-t0)) -ge 2 ] && echo 1 || echo 0)" "esperó $((t1-t0)) s"
ok "C5c el paciente sigue activo y conserva su historial" "$([ "$($DB -c "select (select count(*) from public.animales where id='$C4' and deleted_at is null)||'/'||(select count(*) from public.animales_tutores_historial where animal_id='$C4')")" = "1/1" ] && echo 1 || echo 0)" ""

# C6: el envío en curso retiene al paciente; un historial agregado después queda y bloquea la eliminación definitiva.
( $DB -c "$(as $ADMIN) SELECT public.soft_delete_animal('$C5'); SELECT pg_sleep(3); COMMIT;" >/dev/null 2>/tmp/t81c6a.err ) &
sleep 1
$DB -c "INSERT INTO public.animales_ubicaciones_historial (animal_id) VALUES ('$C5');" >/dev/null 2>/tmp/t81c6b.err; wait
$DB -c "$(as $ADMIN) SELECT public.hard_delete_animal('$C5'); COMMIT;" >/dev/null 2>/tmp/t81c6c.err
ok "C6 con el historial agregado, la eliminación definitiva se rechaza con motivo" "$(grep -q 'historial de ubicación' /tmp/t81c6c.err && echo 1 || echo 0)" "$(cat /tmp/t81c6a.err /tmp/t81c6b.err /tmp/t81c6c.err)"
ok "C6b el paciente y su historial siguen intactos" "$([ "$($DB -c "select (select count(*) from public.animales where id='$C5')||'/'||(select count(*) from public.animales_ubicaciones_historial where animal_id='$C5')")" = "1/1" ] && echo 1 || echo 0)" ""

# C7: la eliminación definitiva en curso retiene al paciente; un historial concurrente falla (el paciente ya no existe) y no queda huérfano.
$DB -c "$(as $ADMIN) SELECT public.soft_delete_animal('$C6'); COMMIT;" >/dev/null 2>&1
( $DB -c "$(as $ADMIN) SELECT public.hard_delete_animal('$C6'); SELECT pg_sleep(3); COMMIT;" >/dev/null 2>/tmp/t81c7a.err ) &
sleep 1
$DB -c "INSERT INTO public.animales_tutores_historial (animal_id) VALUES ('$C6');" >/dev/null 2>/tmp/t81c7b.err; wait
ok "C7 el historial concurrente con la eliminación definitiva falla por clave foránea" "$(grep -q 'foreign key\|clave foránea\|23503' /tmp/t81c7b.err && echo 1 || echo 0)" "$(cat /tmp/t81c7a.err /tmp/t81c7b.err)"
ok "C7b no quedó ningún historial huérfano" "$([ "$($DB -c "select count(*) from public.animales_tutores_historial where animal_id='$C6'")" = "0" ] && echo 1 || echo 0)" ""

limpiar
resto=$($DB -c "select (select count(*) from public.animales where nombre like 'T81C%') + (select count(*) from public.novedades_establecimiento where descripcion like 'T81C%') + (select count(*) from public.animales_tutores_historial) + (select count(*) from public.animales_ubicaciones_historial)")
ok "limpieza: sin datos de prueba" "$([ "$resto" = "0" ] && echo 1 || echo 0)" "restan $resto"
echo "TOTAL: $((total-fail)) PASS / $fail FAIL de $total"
exit $fail
