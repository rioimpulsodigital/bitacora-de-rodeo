#!/bin/sh
# Ejecutar despues de run-t19.sh; solo usa la base descartable lab19.
set -eu
export MSYS_NO_PATHCONV=1
D=rodeo/tests/bit-19
P='docker exec -i rio74-db psql -U postgres -d lab19 -X -q -At -v ON_ERROR_STOP=1'
$P < "$D/t19-concurrency-same-key.sql" > "$D/.conc-key-a.txt" 2>&1 & a=$!
$P < "$D/t19-concurrency-same-key.sql" > "$D/.conc-key-b.txt" 2>&1 & b=$!
wait "$a"; wait "$b"
cat "$D/.conc-key-a.txt" "$D/.conc-key-b.txt" | grep -q 'OK:1'
key_count=$($P -c "SELECT count(*)::text||'/'||(SELECT count(*) FROM public.novedades_animales v JOIN public.novedades_establecimiento n ON n.id=v.novedad_id WHERE n.client_request_id='b0000000-0000-0000-0000-000000000099') FROM public.novedades_establecimiento WHERE client_request_id='b0000000-0000-0000-0000-000000000099'")
[ "$key_count" = '1/2' ] || { echo "FAIL misma clave: $key_count"; exit 1; }
echo "PASS misma clave concurrente: una Novedad y dos vinculos"

$P < "$D/t19-concurrency-bridge.sql" > "$D/.conc-bridge.txt" 2>&1 & a=$!
$P < "$D/t19-concurrency-legacy.sql" > "$D/.conc-legacy.txt" 2>&1 & b=$!
wait "$a"; wait "$b"
invariant=$($P -c "SELECT (n.animal_id IS NOT DISTINCT FROM (SELECT v.animal_id FROM public.novedades_animales v WHERE v.novedad_id=n.id ORDER BY v.orden LIMIT 1))::text||'/'||(SELECT count(*) FROM public.novedades_animales v WHERE v.novedad_id=n.id)::text||'/'||(SELECT count(DISTINCT animal_id) FROM public.novedades_animales v WHERE v.novedad_id=n.id)::text FROM public.novedades_establecimiento n WHERE n.id='90000000-0000-0000-0000-000000000001'")
case "$invariant" in true/2/2) echo "PASS escrituras directas concurrentes: espejo y puente coherentes";; *) echo "FAIL espejo/puente: $invariant"; exit 1;; esac
rm -f "$D/.conc-key-a.txt" "$D/.conc-key-b.txt" "$D/.conc-bridge.txt" "$D/.conc-legacy.txt"
