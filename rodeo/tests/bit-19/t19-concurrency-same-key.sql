BEGIN;
SELECT t19.run(t19.u('prof'), $cmd$
  SELECT public.crear_novedad_multi(
    'e0000000-0000-0000-0000-000000000001', '2026-12-01', NULL,
    'robo', 'Concurrencia misma clave', NULL, NULL, NULL,
    ARRAY['c0000000-0000-0000-0000-000000000004'::uuid,
          'c0000000-0000-0000-0000-000000000005'::uuid],
    'b0000000-0000-0000-0000-000000000099'::uuid)
$cmd$);
SELECT pg_sleep(2);
COMMIT;
