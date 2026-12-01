#!/bin/sh
# BIT-19 — Ejecuta la suite completa sobre la base DESCARTABLE lab19 (nunca sobre la base principal del Laboratorio ni Produccion).
# Uso (Git Bash, desde la raiz del repo):  sh rodeo/tests/bit-19/run-t19.sh > resultados.txt 2>&1
export MSYS_NO_PATHCONV=1
D=rodeo/tests/bit-19
S=rodeo/js/modules/novedades
M=$S/migration-BIT-19-novedades-multi-animal.sql
R=$S/rollback-BIT-19-novedades-multi-animal.sql
P="docker exec -i rio74-db psql -U postgres -d lab19 -X -q"
Q="docker exec -i rio74-db psql -U postgres -d lab19 -X -q -At"
EXP() { # EXP "nombre" "salida obtenida" "texto esperado (subcadena)"
  case "$2" in *"$3"*) echo "PASS $1";; *) echo "FAIL $1 -> obtenido: $2";; esac; }

sh $D/mk-lab19.sh
echo "### 0. fixture sintetico (estado legacy)";  $P -v ON_ERROR_STOP=1 < $D/t19-0-setup.sql && echo ok || exit 1
EXP "S1 el CHECK sembrado es el LITERAL productivo exacto (seis tipos, sin IS NULL OR)" "$($Q -c "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.novedades_establecimiento'::regclass AND conname='novedades_establecimiento_tipo_check'")" "CHECK ((tipo = ANY (ARRAY['clima'::text, 'infraestructura'::text, 'movimiento'::text, 'productivo'::text, 'trabajo'::text, 'otro'::text])))"
echo "### 0b. ayudantes";                          $P -v ON_ERROR_STOP=1 < $D/t19-helpers.sql && echo ok
echo "### 1. linea base previa";                   $P < $D/t19-1-pre.sql
echo "### 1b. PREFLIGHT (solo lectura)";           $P -A -F ' | ' < $S/preflight-BIT-19-novedades-multi-animal.sql
echo "### 2. migracion";                           $P -v ON_ERROR_STOP=1 < $M && echo "migracion OK"
echo "### 2b. POSTFLIGHT inmediato";               $P -A -F ' | ' < $S/postflight-BIT-19-novedades-multi-animal.sql
echo "### 3. pruebas funcionales";                 $P -A -F ' | ' < $D/t19-2-tests.sql
FAILS=$($Q -c "SELECT count(*) FROM t19.res WHERE ok IS NOT TRUE")
[ "$FAILS" = 0 ] || { echo "FAIL suite funcional: $FAILS casos"; exit 1; }
echo "### 3b. POSTFLIGHT tras las pruebas";        $P -A -F ' | ' < $S/postflight-BIT-19-novedades-multi-animal.sql

echo "### 3c. reversion protegida cuando hay eventos nuevos"
OUT=$($P -v ON_ERROR_STOP=1 < $R 2>&1)
EXP "RB0 con eventos y causas la reversion se detiene sin perder datos" "$OUT" "datos nuevos presentes"
EXP "RB0b tabla puente y CHECK de ocho tipos intactos" "$($Q -c "SELECT (to_regclass('public.novedades_animales') IS NOT NULL)::text||'/'||(SELECT count(*) FROM pg_constraint WHERE conrelid='public.novedades_establecimiento'::regclass AND conname='novedades_establecimiento_tipo_check' AND pg_get_constraintdef(oid) LIKE '%fallecimiento%')")" "true/1"

# La reversion completa se ensaya aparte, desde una linea base sin eventos nuevos.
sh $D/mk-lab19.sh
$P -v ON_ERROR_STOP=1 < $D/t19-0-setup.sql && echo "fixture limpio OK" || exit 1
$P -v ON_ERROR_STOP=1 < $D/t19-helpers.sql && echo "ayudantes OK" || exit 1
$P -v ON_ERROR_STOP=1 < $M && echo "migracion limpia OK" || exit 1

echo "### 4. compuertas de la migracion"
OUT=$(docker exec -i -e PGOPTIONS="-c request.jwt.claim.sub=a0000000-0000-0000-0000-000000000002" rio74-db psql -U postgres -d lab19 -X -q -v ON_ERROR_STOP=1 < $M 2>&1)
EXP "G1 con JWT la migracion aborta" "$OUT" "ejecutar como postgres sin JWT"
OUT=$($P -v ON_ERROR_STOP=1 < $M 2>&1)
EXP "G2 reaplicar sobre una base ya migrada aborta sin cambios" "$OUT" "ya existe; nada que aplicar"

echo "### 5. reversion y reaplicacion"
CAUSAS_ANTES=$($Q -c "SELECT md5(coalesce((SELECT string_agg(id||':'||causa, ',' ORDER BY id) FROM public.novedades_establecimiento WHERE causa IS NOT NULL),'')||'|'||coalesce((SELECT string_agg(novedad_id||':'||animal_id||':'||causa, ',' ORDER BY novedad_id, animal_id) FROM public.novedades_animales WHERE causa IS NOT NULL),''))")
N_CAUSAS=$($Q -c "SELECT (SELECT count(*) FROM public.novedades_establecimiento WHERE causa IS NOT NULL)||'/'||(SELECT count(*) FROM public.novedades_animales WHERE causa IS NOT NULL)")
PARES_ANTES=$($Q -c "SELECT md5(string_agg(novedad_id||':'||animal_id||':'||orden, ',' ORDER BY novedad_id, animal_id)) FROM public.novedades_animales")
N_ANTES=$($Q -c "SELECT count(*) FROM public.novedades_animales")
ESPEJO_ANTES=$($Q -c "SELECT md5(string_agg(id||':'||coalesce(animal_id::text,'-'), ',' ORDER BY id)) FROM public.novedades_establecimiento")
TOT_ANTES=$($Q -c "SELECT count(*) FROM public.novedades_establecimiento")
OUT=$($P -v ON_ERROR_STOP=1 < $R 2>&1); echo "rollback: ${OUT:-sin salida}"
EXP "RB1 la tabla puente y las funciones ya no existen" "$($Q -c "SELECT (to_regclass('public.novedades_animales') IS NULL)::text||'/'||(SELECT count(*) FROM pg_proc WHERE proname LIKE 'bit19%' OR proname IN ('crear_novedad_multi','actualizar_novedad_multi'))||'/'||(SELECT count(*) FROM information_schema.columns WHERE table_name='novedades_establecimiento' AND column_name='client_request_id')")" "true/0/0"
EXP "RB2 el respaldo conserva TODOS los vinculos ($N_ANTES)" "$($Q -c "SELECT count(*) FROM public.bit19_respaldo_vinculos")" "$N_ANTES"
EXP "RB2b el respaldo conserva las causas del hecho y las claves de reintento (Novedades con causa o clave)" "$($Q -c "SELECT count(*) FROM public.bit19_respaldo_novedades WHERE causa IS NOT NULL")" "${N_CAUSAS%%/*}"
EXP "RB3 las Novedades y el espejo animal_id quedan intactos" "$($Q -c "SELECT md5(string_agg(id||':'||coalesce(animal_id::text,'-'), ',' ORDER BY id)) FROM public.novedades_establecimiento")" "$ESPEJO_ANTES"
EXP "RB4 mismo total de Novedades ($TOT_ANTES)" "$($Q -c "SELECT count(*) FROM public.novedades_establecimiento")" "$TOT_ANTES"
EXP "RB5 triggers previos de novedades siguen (solo bit56 y bit70)" "$($Q -c "SELECT string_agg(tgname, ',' ORDER BY tgname) FROM pg_trigger WHERE tgrelid='public.novedades_establecimiento'::regclass AND NOT tgisinternal")" "bit56_guard_novedad,bit70_novedades_bloquear_traslado"
EXP "RB5b el CHECK restituido es el LITERAL original byte a byte y las 3 Novedades sin tipo siguen" "$($Q -c "SELECT (pg_get_constraintdef(oid)='CHECK ((tipo = ANY (ARRAY[''clima''::text, ''infraestructura''::text, ''movimiento''::text, ''productivo''::text, ''trabajo''::text, ''otro''::text])))')::text||'/'||(SELECT count(*) FROM public.novedades_establecimiento WHERE tipo IS NULL AND descripcion LIKE 'Legacy sin tipo %') FROM pg_constraint WHERE conrelid='public.novedades_establecimiento'::regclass AND conname='novedades_establecimiento_tipo_check'")" "true/3"
EXP "RB6 el frontend antiguo sigue pudiendo escribir (INSERT con animal_id)" "$($Q -c "INSERT INTO public.novedades_establecimiento(establecimiento_id,fecha,tipo,descripcion,animal_id) VALUES ('e0000000-0000-0000-0000-000000000001','2026-12-06','otro','RB6 legacy','c0000000-0000-0000-0000-000000000002') RETURNING 'ok'")" "ok"
$Q -c "DELETE FROM public.novedades_establecimiento WHERE descripcion='RB6 legacy'" >/dev/null
OUT=$($P -v ON_ERROR_STOP=1 < $R 2>&1)
EXP "RB7 repetir la reversion aborta (nada que revertir)" "$OUT" "no hay nada que revertir"

echo "# G3: con una columna distinta de la esperada la migracion aborta sin crear nada"
$Q -c "ALTER TABLE public.novedades_establecimiento RENAME COLUMN lote_id TO lote_x" >/dev/null
OUT=$($P -v ON_ERROR_STOP=1 < $M 2>&1)
EXP "G3 columnas distintas: aborta" "$OUT" "columnas de novedades_establecimiento distintas"
EXP "G3b no creo nada" "$($Q -c "SELECT (to_regclass('public.novedades_animales') IS NULL)::text||'/'||(SELECT count(*) FROM pg_proc WHERE proname LIKE 'bit19%')")" "true/0"
$Q -c "ALTER TABLE public.novedades_establecimiento RENAME COLUMN lote_x TO lote_id" >/dev/null

$Q -c "ALTER TABLE public.novedades_establecimiento DROP CONSTRAINT novedades_establecimiento_tipo_check; ALTER TABLE public.novedades_establecimiento ADD CONSTRAINT novedades_establecimiento_tipo_check CHECK (tipo = ANY (ARRAY['clima'::text,'infraestructura'::text,'movimiento'::text,'productivo'::text,'trabajo'::text,'otro'::text,'intruso'::text]))" >/dev/null
OUT=$($P -v ON_ERROR_STOP=1 < $M 2>&1)
EXP "G4 CHECK distinto aborta antes de crear objetos" "$OUT" "definicion de novedades_establecimiento_tipo_check distinta"
EXP "G4b no creo tabla puente" "$($Q -c "SELECT to_regclass('public.novedades_animales') IS NULL")" "t"
$Q -c "ALTER TABLE public.novedades_establecimiento DROP CONSTRAINT novedades_establecimiento_tipo_check; ALTER TABLE public.novedades_establecimiento ADD CONSTRAINT novedades_establecimiento_tipo_check CHECK (tipo = ANY (ARRAY['clima'::text,'infraestructura'::text,'movimiento'::text,'productivo'::text,'trabajo'::text,'otro'::text]))" >/dev/null

echo "# G5: la PARAFRASIS anterior (IS NULL OR) tampoco se acepta: la compuerta exige la forma literal"
$Q -c "ALTER TABLE public.novedades_establecimiento DROP CONSTRAINT novedades_establecimiento_tipo_check; ALTER TABLE public.novedades_establecimiento ADD CONSTRAINT novedades_establecimiento_tipo_check CHECK (tipo IS NULL OR tipo = ANY (ARRAY['clima'::text,'infraestructura'::text,'movimiento'::text,'productivo'::text,'trabajo'::text,'otro'::text]))" >/dev/null
OUT=$($P -v ON_ERROR_STOP=1 < $M 2>&1)
EXP "G5 la paráfrasis IS NULL OR aborta" "$OUT" "definicion de novedades_establecimiento_tipo_check distinta"
EXP "G5b no creo tabla puente" "$($Q -c "SELECT to_regclass('public.novedades_animales') IS NULL")" "t"
$Q -c "ALTER TABLE public.novedades_establecimiento DROP CONSTRAINT novedades_establecimiento_tipo_check; ALTER TABLE public.novedades_establecimiento ADD CONSTRAINT novedades_establecimiento_tipo_check CHECK (tipo = ANY (ARRAY['clima'::text,'infraestructura'::text,'movimiento'::text,'productivo'::text,'trabajo'::text,'otro'::text]))" >/dev/null

OUT=$($P -v ON_ERROR_STOP=1 < $M 2>&1); EXP "RA1 reaplicar la migracion tras la reversion" "${OUT:-ok}" "ok"
EXP "RA2 backfill: un vinculo por animal_id" "$($Q -c "SELECT (SELECT count(*) FROM public.novedades_animales)=(SELECT count(*) FROM public.novedades_establecimiento WHERE animal_id IS NOT NULL)")" "t"
sed -n '/SECCION B (opcional/,$p' $R | sed -e '1d' -e '/^-- (Los respaldos/d' -e 's/^-- //' > $D/.seccionB.tmp.sql 2>/dev/null || true
if [ -s $D/.seccionB.tmp.sql ]; then OUT=$($P -v ON_ERROR_STOP=1 < $D/.seccionB.tmp.sql 2>&1); echo "seccion B: ${OUT:-ok}"; fi
EXP "RA3 la SECCION B restituye exactamente los vinculos del respaldo (mismos pares y total)" "$($Q -c "SELECT count(*) FROM public.novedades_animales")/$($Q -c "SELECT md5(string_agg(novedad_id||':'||animal_id, ',' ORDER BY novedad_id, animal_id)) FROM public.novedades_animales")" "$N_ANTES/$($Q -c "SELECT md5(string_agg(novedad_id||':'||animal_id, ',' ORDER BY novedad_id, animal_id)) FROM public.bit19_respaldo_vinculos")"
EXP "RA4 la SECCION B restituye TODAS las causas (hecho y por Paciente, $N_CAUSAS)" "$($Q -c "SELECT md5(coalesce((SELECT string_agg(id||':'||causa, ',' ORDER BY id) FROM public.novedades_establecimiento WHERE causa IS NOT NULL),'')||'|'||coalesce((SELECT string_agg(novedad_id||':'||animal_id||':'||causa, ',' ORDER BY novedad_id, animal_id) FROM public.novedades_animales WHERE causa IS NOT NULL),''))")" "$CAUSAS_ANTES"
echo "### 6. POSTFLIGHT final";  $P -A -F ' | ' < $S/postflight-BIT-19-novedades-multi-animal.sql
rm -f $D/.seccionB.tmp.sql
