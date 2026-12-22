#!/usr/bin/env bash
# BIT-81 — 03: reproduce en el Laboratorio SINTÉTICO la paridad con Producción necesaria para validar BIT-81.
# Aplica, en orden, texto del propio repositorio (el mismo que corre Producción) más lab-paridad-bit81-03.sql.
# Idempotente. Solo Lab (contenedor rio74-db). No toca datos de aplicación.
set -euo pipefail
cd "$(dirname "$0")/../.."          # rodeo/
M=js/modules
PSQL() { docker exec -i rio74-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
echo "[1/6] paridad previa (BIT-81 / 48)";       PSQL < tests/bit-81/lab-paridad-produccion.sql >/dev/null
echo "[2/6] historiales, jornadas base, delete";  PSQL < tests/bit-81/lab-paridad-bit81-03.sql
echo "[3/6] BIT-49 / 49b / 49c (Jornadas)"
for f in $M/jornadas/migration-BIT-49-papelera-jornadas.sql $M/jornadas/migration-BIT-49b-cerrar-jornadas-delete.sql \
         $M/jornadas/migration-BIT-49c-proteger-columnas-soft-delete-jornadas.sql; do
  # Los archivos de BIT-49 no traen transacción propia (sus BEGIN son cuerpos de función): se envuelven para todo-o-nada.
  { echo "BEGIN;"; cat "$f"; echo "COMMIT;"; } | PSQL >/dev/null
done
echo "[4/6] BIT-61: Jornadas con establecimiento inmutable, jornada_habilitada, policy INSERT y GRANT INSERT por columna (sin la semilla real de 2g)"
python -I -X utf8 - "$M/jornadas/migration-BIT-61-final.sql" <<'PY' | PSQL >/dev/null
import sys,re
t=open(sys.argv[1],encoding='utf-8').read().replace('\r\n','\n')
a=t.index('ALTER TABLE public.jornadas\n  ADD COLUMN IF NOT EXISTS establecimiento_id')
b=t.index('-- ── 2g) Habilitar a Etel')
print(t[a:b])
PY
echo "[5/6] BIT-63: created_by y establecimiento inmutables (Observaciones / Visitas)"
python -I -X utf8 - "$M/observaciones/migration-BIT-63-observaciones-visitas.sql" <<'PY' | PSQL >/dev/null
import sys
t=open(sys.argv[1],encoding='utf-8').read()
a=t.index('-- ── 2d) Triggers BEFORE INSERT')
b=t.index('-- ── 2g) Trigger BEFORE INSERT OR UPDATE')
print(t[a:b])
PY
echo "[6/6] verificación"
PSQL -At -c "select 'jornadas.deleted_at', count(*) from information_schema.columns where table_name='jornadas' and column_name='deleted_at'
 union all select 'soft_delete_jornada', count(*) from pg_proc where proname='soft_delete_jornada'
 union all select 'trg_jornadas_establecimiento_inmutable', count(*) from pg_trigger where tgname='trg_jornadas_establecimiento_inmutable'
 union all select 'visitas_set_created_by', count(*) from pg_trigger where tgname='visitas_set_created_by'
 union all select 'historiales', count(*) from pg_tables where tablename in ('animales_tutores_historial','animales_ubicaciones_historial')"
