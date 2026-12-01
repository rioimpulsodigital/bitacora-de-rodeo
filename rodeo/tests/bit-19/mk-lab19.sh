#!/bin/sh
# BIT-19 — Crea la base DESCARTABLE lab19 a partir del ESQUEMA del Laboratorio local (pg_dump -s, sin datos).
# Solo lectura sobre la base 'postgres' del Laboratorio. Los errores de propiedad de roles gestionados por Supabase
# (no pertenecen al esquema public) son esperados. Nunca se toca la base principal del Laboratorio ni Produccion.
export MSYS_NO_PATHCONV=1
docker exec rio74-db sh -c "dropdb -U postgres --if-exists lab19 && createdb -U postgres lab19 && pg_dump -U postgres -s postgres | psql -U postgres -d lab19 -X -q >/dev/null 2>&1; true"
# Aislamiento: el esquema clonado DEBE ser el previo a BIT-19; si el Laboratorio ya tiene la migracion, abortar.
if docker exec rio74-db psql -U postgres -d lab19 -X -At -c "select to_regclass('public.novedades_animales') is not null" | grep -q t; then
  echo "ABORTA: la base del Laboratorio ya tiene BIT-19 aplicada; revertirla antes de clonar el esquema" >&2; exit 1; fi
