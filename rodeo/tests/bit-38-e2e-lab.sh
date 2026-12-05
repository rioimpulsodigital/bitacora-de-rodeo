#!/bin/sh
# BIT-38 — Prepara el Laboratorio local, corre la prueba de interfaz y lo devuelve a su estado previo.
# Uso (Git Bash, raiz del repo, Laboratorio iniciado): sh rodeo/tests/bit-38-e2e-lab.sh [carpeta-de-capturas]
# Con BIT38_FRONT_BASE=<commit> sirve ese frontend anterior sobre la base migrada y prueba compatibilidad.
# Solo la base sintetica 'postgres' del Laboratorio. Nunca Produccion.
set -u
export MSYS_NO_PATHCONV=1
LAB=C:/Desarrollo_Lab/bitacora-de-rodeo
A=rodeo/js/modules/animales
N=rodeo/js/modules/novedades
I=rodeo/js/modules/informes/robo
P="docker exec -i rio74-db psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1"
TMP=$(mktemp -d) || exit 1
foto_lab() {
  docker exec rio74-db pg_dump -U postgres -d postgres -s -n public | grep -v '^\\\(un\)\?restrict'
  $P -At -c "select md5(coalesce(string_agg(x,'|' order by x),'')) from (select 'a'||a::text x from public.animales a union all select 'e'||e::text from public.establecimientos e union all select 'u'||u::text from public.establecimientos_usuarios u union all select 'p'||p::text from public.perfiles p union all select 'n'||n::text from public.novedades_establecimiento n) t"
}
[ "$($P -At -c "select to_regclass('public.novedades_animales') is null and to_regclass('public.paciente_estado') is null and to_regclass('public.emisiones_informe') is null")" = t ] \
  || { echo "ABORTA: la base del Laboratorio no esta en su estado previo"; exit 1; }
foto_lab > "$TMP/antes.sql"
cp -r "$LAB/frontend" "$TMP/frontend"
SERVIDOR=

restaurar() {
  trap - EXIT INT TERM
  [ -n "$SERVIDOR" ] && kill "$SERVIDOR" 2>/dev/null
  echo "### restauracion"
  $P <<'SQL'
DELETE FROM public.paciente_estado_historial;
DELETE FROM public.paciente_estado;
SQL
  $P < $A/rollback-BIT-38-estado-paciente.sql
  $P < $I/rollback-BIT-72-emisiones-informe.sql
  $P <<'SQL'
DELETE FROM public.novedades_establecimiento WHERE descripcion LIKE '%E2E38%';
SQL
  $P < $N/rollback-BIT-19-novedades-multi-animal.sql
  $P <<'SQL'
UPDATE public.perfiles SET rol='OPERADOR_CAMPO' WHERE nombre='Operador Ficticio';
DROP TABLE IF EXISTS public.bit19_respaldo_vinculos, public.bit19_respaldo_novedades;
ALTER TABLE public.novedades_establecimiento DROP CONSTRAINT IF EXISTS novedades_establecimiento_tipo_check;
ALTER TABLE public.observaciones_campo DROP COLUMN IF EXISTS created_at;
UPDATE public.establecimientos_usuarios SET establecimiento_id='11111111-1111-4111-8111-111111111111'
 WHERE perfil_id=(SELECT id FROM public.perfiles WHERE nombre='Profesional Ficticio');
DELETE FROM public.animales WHERE nombre LIKE 'E2E38 %' OR numero_identificacion='E2E38-CAT';
UPDATE public.establecimientos SET catastro_equino_habilitado=false WHERE id='11111111-1111-4111-8111-111111111111';
ALTER TABLE public.animales ALTER COLUMN nombre SET NOT NULL;
NOTIFY pgrst, 'reload schema';
SQL
  # Copia web del Laboratorio: se repone la anterior.
  powershell -NoProfile -Command "robocopy '$(cygpath -w "$TMP/frontend")' '$(cygpath -w "$LAB/frontend")' /MIR /NJH /NJS /NFL /NDL | Out-Null; exit 0"
  foto_lab > "$TMP/despues.sql"
  if diff "$TMP/antes.sql" "$TMP/despues.sql"; then echo "PASS Laboratorio restaurado (esquema public y datos base iguales)"; else echo "FAIL diferencias tras restaurar; foto previa en $TMP"; fi
  diff -r "$TMP/frontend" "$LAB/frontend" >/dev/null && echo "PASS copia web del Laboratorio restaurada"
}
trap restaurar EXIT INT TERM

echo "### preparacion"
$P <<'SQL' || exit 1
-- El esquema reducido del Laboratorio no trae el CHECK productivo de tipos, observaciones_campo.created_at ni nombre opcional.
ALTER TABLE public.novedades_establecimiento ADD CONSTRAINT novedades_establecimiento_tipo_check
  CHECK (tipo = ANY (ARRAY['clima'::text,'infraestructura'::text,'movimiento'::text,'productivo'::text,'trabajo'::text,'otro'::text]));
ALTER TABLE public.observaciones_campo ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
-- Catastro Equino (BIT-50) crea Pacientes sin nombre.
ALTER TABLE public.animales ALTER COLUMN nombre DROP NOT NULL;
SQL
$P < $N/migration-BIT-19-novedades-multi-animal.sql || exit 1
$P < $I/migration-BIT-72-emisiones-informe.sql || exit 1
echo "### paridad BIT-38"; $P -At -F ' | ' < $A/paridad-BIT-38-estado-paciente.sql
echo "### preflight BIT-38"; $P -At -F ' | ' < $A/preflight-BIT-38-estado-paciente.sql
$P < $A/migration-BIT-38-estado-paciente.sql || exit 1
echo "### postflight BIT-38"; $P -At -F ' | ' < $A/postflight-BIT-38-estado-paciente.sql
$P <<'SQL' || exit 1
INSERT INTO public.animales(establecimiento_actual_id,nombre,especie,sexo)
SELECT '11111111-1111-4111-8111-111111111111','E2E38 '||lpad(i::text,2,'0'),'equino','hembra' FROM generate_series(1,20) i;
UPDATE public.establecimientos SET catastro_equino_habilitado=true WHERE id='11111111-1111-4111-8111-111111111111';
NOTIFY pgrst, 'reload schema';
SQL
powershell -NoProfile -ExecutionPolicy Bypass -File "$LAB/scripts/sync-frontend.ps1" || exit 1
# BIT38_PRUEBA elige una prueba focal sobre la misma preparacion.
PRUEBA=${BIT38_PRUEBA:-rodeo/tests/bit-38-e2e-lab.mjs}
if [ -n "${BIT38_FRONT_BASE:-}" ]; then
  echo "### frontend anterior $BIT38_FRONT_BASE"
  mkdir "$TMP/base" && git archive "$BIT38_FRONT_BASE" rodeo js css img index.html login.html | tar -x -C "$TMP/base" || exit 1
  rm -f "$LAB/frontend/rodeo/js/modules/animales/estado-model.js"
  cp -r "$TMP/base/." "$LAB/frontend/" || exit 1
  # El cliente debe volver a apuntar a la API local.
  node "$LAB/scripts/build-client.mjs" || exit 1
  grep -q '127.0.0.1:25421' "$LAB/frontend/js/core/supabase-client.js" || exit 1
  cmp -s "$TMP/base/rodeo/js/modules/animales/detail.js" "$LAB/frontend/rodeo/js/modules/animales/detail.js" || exit 1
  echo "PASS copia web con frontend anterior y cliente local"
  PRUEBA=rodeo/tests/bit-38-compat-base.mjs
fi
node "$LAB/scripts/serve.mjs" > "$TMP/serve.log" 2>&1 &
SERVIDOR=$!
node -e "setTimeout(()=>{},3000)"
echo "### interfaz"
node $PRUEBA "${1:-}"
