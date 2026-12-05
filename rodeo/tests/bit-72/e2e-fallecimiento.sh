#!/bin/sh
# BIT-72 Fallecimiento — Prepara el Laboratorio local, corre las pruebas de navegador y lo devuelve a su estado previo.
# Uso (Git Bash, raiz del repo, Laboratorio iniciado): sh rodeo/tests/bit-72/e2e-fallecimiento.sh <carpeta-de-capturas>
# Fases: (A) frontend nuevo SIN la migracion de Fallecimiento; (B) frontend publicado (BASE) sobre la base ya
# migrada, con la prueba de Robo; (C) frontend nuevo: regresion de Robo; (D) Informe de Fallecimiento.
# Solo la base sintetica 'postgres' del Laboratorio. Nunca Produccion.
set -u
export MSYS_NO_PATHCONV=1
SALIDA=${1:?indicar carpeta de salida}
BASE=${BIT72_FRONT_BASE:-345cda0}
LAB=C:/Desarrollo_Lab/bitacora-de-rodeo
A=rodeo/js/modules/animales
N=rodeo/js/modules/novedades
I=rodeo/js/modules/informes/robo
M=rodeo/js/modules/informes/fallecimiento
T=rodeo/tests/bit-72
P="docker exec -i rio74-db psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1"
TMP=$(mktemp -d) || exit 1
fallos=0
foto_lab() {
  docker exec rio74-db pg_dump -U postgres -d postgres -s -n public | grep -v '^\\\(un\)\?restrict'
  $P -At -c "select md5(coalesce(string_agg(x,'|' order by x),'')) from (select 'a'||a::text x from public.animales a union all select 'e'||e::text from public.establecimientos e union all select 'u'||u::text from public.establecimientos_usuarios u union all select 'p'||p::text from public.perfiles p union all select 'n'||n::text from public.novedades_establecimiento n union all select 's'||name from storage.objects) t"
}
[ "$($P -At -c "select to_regclass('public.novedades_animales') is null and to_regclass('public.paciente_estado') is null and to_regclass('public.emisiones_informe') is null")" = t ] \
  || { echo "ABORTA: la base del Laboratorio no esta en su estado previo"; exit 1; }
foto_lab > "$TMP/antes.sql"
cp -r "$LAB/frontend" "$TMP/frontend"
SERVIDOR=

vaciar_datos() {
  $P <<'SQL'
DELETE FROM public.paciente_estado_historial;
DELETE FROM public.paciente_estado;
UPDATE public.perfiles SET rol='OPERADOR_CAMPO' WHERE nombre='Operador Ficticio';
SQL
  $P < $T/e2e-limpieza.sql
}
restaurar() {
  trap - EXIT INT TERM
  [ -n "$SERVIDOR" ] && kill "$SERVIDOR" 2>/dev/null
  echo "### restauracion"
  vaciar_datos
  [ "$($P -At -c "select to_regprocedure('public.bit72_registrar_emision_fallecimiento(uuid,uuid,uuid,text,uuid[],timestamptz)') is not null")" = t ] && $P < $M/rollback-BIT-72-informe-fallecimiento.sql
  $P < $A/rollback-BIT-38-estado-paciente.sql
  $P < $I/rollback-BIT-72-emisiones-informe.sql
  $P < $N/rollback-BIT-19-novedades-multi-animal.sql
  $P <<'SQL'
DROP TABLE IF EXISTS public.bit19_respaldo_vinculos, public.bit19_respaldo_novedades;
ALTER TABLE public.novedades_establecimiento DROP CONSTRAINT IF EXISTS novedades_establecimiento_tipo_check;
ALTER TABLE public.observaciones_campo DROP COLUMN IF EXISTS created_at;
ALTER TABLE public.observaciones_campo DROP COLUMN IF EXISTS created_by;
ALTER TABLE public.jornadas DROP COLUMN IF EXISTS hora_llegada, DROP COLUMN IF EXISTS hora_salida, DROP COLUMN IF EXISTS notas, DROP COLUMN IF EXISTS deleted_at;
ALTER TABLE public.visitas DROP COLUMN IF EXISTS notas, DROP COLUMN IF EXISTS alcance, DROP COLUMN IF EXISTS categoria, DROP COLUMN IF EXISTS acciones_realizadas, DROP COLUMN IF EXISTS created_by;
ALTER TABLE public.animales ALTER COLUMN nombre SET NOT NULL;
NOTIFY pgrst, 'reload schema';
SQL
  powershell -NoProfile -Command "robocopy '$(cygpath -w "$TMP/frontend")' '$(cygpath -w "$LAB/frontend")' /MIR /NJH /NJS /NFL /NDL | Out-Null; exit 0"
  foto_lab > "$TMP/despues.sql"
  if diff "$TMP/antes.sql" "$TMP/despues.sql"; then echo "PASS Laboratorio restaurado (esquema public, datos base y objetos de Storage iguales)"; else echo "FAIL diferencias tras restaurar; foto previa en $TMP"; fi
  diff -r "$TMP/frontend" "$LAB/frontend" >/dev/null && echo "PASS copia web del Laboratorio restaurada"
}
trap restaurar EXIT INT TERM
pausa() { node -e "setTimeout(()=>{},${1:-3000})"; }
frontend_nuevo() { powershell -NoProfile -ExecutionPolicy Bypass -File "$LAB/scripts/sync-frontend.ps1" || exit 1; }

echo "### preparacion"
$P <<'SQL' || exit 1
-- El esquema reducido del Laboratorio no trae el CHECK productivo de tipos, observaciones_campo.created_at ni nombre opcional.
ALTER TABLE public.novedades_establecimiento ADD CONSTRAINT novedades_establecimiento_tipo_check
  CHECK (tipo = ANY (ARRAY['clima'::text,'infraestructura'::text,'movimiento'::text,'productivo'::text,'trabajo'::text,'otro'::text]));
ALTER TABLE public.observaciones_campo ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.animales ALTER COLUMN nombre DROP NOT NULL;
SQL
$P < $N/migration-BIT-19-novedades-multi-animal.sql || exit 1
$P < $I/migration-BIT-72-emisiones-informe.sql || exit 1
$P < $A/migration-BIT-38-estado-paciente.sql || exit 1
# Columnas que consultan los Informes Diario y Mensual y que el esquema reducido no trae (se retiran al final).
$P <<'SQL' || exit 1
ALTER TABLE public.jornadas ADD COLUMN hora_llegada time, ADD COLUMN hora_salida time, ADD COLUMN notas text, ADD COLUMN deleted_at timestamptz;
ALTER TABLE public.visitas ADD COLUMN notas text, ADD COLUMN alcance text, ADD COLUMN categoria text, ADD COLUMN acciones_realizadas text, ADD COLUMN created_by uuid;
ALTER TABLE public.observaciones_campo ADD COLUMN created_by uuid;
NOTIFY pgrst, 'reload schema';
SQL
frontend_nuevo
node "$LAB/scripts/serve.mjs" > "$TMP/serve.log" 2>&1 &
SERVIDOR=$!
pausa

echo "### A. frontend nuevo sin la migracion de Fallecimiento"
$P < $T/e2e-fallecimiento-seed.sql || exit 1
node $T/e2e-fallecimiento.mjs "$SALIDA/a-sin-sql" sin-sql || fallos=$((fallos+1))
vaciar_datos

echo "### migracion de Fallecimiento"
$P -At -F ' | ' < $M/preflight-BIT-72-informe-fallecimiento.sql
$P < $M/migration-BIT-72-informe-fallecimiento.sql || exit 1
$P -At -F ' | ' < $M/postflight-BIT-72-informe-fallecimiento.sql
pausa

echo "### B. frontend publicado $BASE sobre la base migrada: prueba de Robo"
mkdir "$TMP/base" && git archive "$BASE" rodeo js css img index.html login.html | tar -x -C "$TMP/base" || exit 1
rm -rf "$LAB/frontend/rodeo/js/modules/informes/evento" "$LAB/frontend/rodeo/js/modules/informes/fallecimiento"
cp -r "$TMP/base/." "$LAB/frontend/" || exit 1
node "$LAB/scripts/build-client.mjs" || exit 1
grep -q '127.0.0.1:25421' "$LAB/frontend/js/core/supabase-client.js" || exit 1
cmp -s "$TMP/base/rodeo/js/modules/informes/robo/vista.js" "$LAB/frontend/rodeo/js/modules/informes/robo/vista.js" || exit 1
$P < $T/e2e-seed.sql || exit 1
node $T/e2e-lab-browser.mjs "$SALIDA/b-robo-frontend-publicado" || fallos=$((fallos+1))
vaciar_datos

echo "### C. frontend nuevo: regresion de Robo"
frontend_nuevo
$P < $T/e2e-seed.sql || exit 1
node $T/e2e-lab-browser.mjs "$SALIDA/c-robo-frontend-nuevo" || fallos=$((fallos+1))
vaciar_datos

echo "### D. Informe de Fallecimiento"
$P < $T/e2e-fallecimiento-seed.sql || exit 1
node $T/e2e-fallecimiento.mjs "$SALIDA/d-fallecimiento" || fallos=$((fallos+1))

echo "FASES_CON_FALLOS=$fallos"
[ "$fallos" = 0 ]
