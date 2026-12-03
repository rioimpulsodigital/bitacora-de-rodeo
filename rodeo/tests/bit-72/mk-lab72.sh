#!/bin/sh
# BIT-72 — Crea la base DESCARTABLE lab72 a partir del ESQUEMA del Laboratorio local (pg_dump -s, sin datos).
# Solo lectura sobre la base 'postgres' del Laboratorio. Nunca se toca la base principal ni Produccion.
export MSYS_NO_PATHCONV=1
docker exec rio74-db sh -c "dropdb -U postgres --if-exists lab72 && createdb -U postgres lab72 && pg_dump -U postgres -s postgres | psql -U postgres -d lab72 -X -q >/dev/null 2>&1; true"
if docker exec rio74-db psql -U postgres -d lab72 -X -At -c "select to_regclass('public.novedades_animales') is not null or to_regclass('public.emisiones_informe') is not null" | grep -q t; then
  echo "ABORTA: el Laboratorio ya tiene BIT-19 o BIT-72 aplicadas; revertirlas antes de clonar" >&2; exit 1; fi
