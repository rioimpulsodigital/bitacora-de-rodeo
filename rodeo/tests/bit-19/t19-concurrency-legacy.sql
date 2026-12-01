BEGIN;
SELECT t19.run(t19.u('prof'), $cmd$
  UPDATE public.novedades_establecimiento
     SET animal_id='c0000000-0000-0000-0000-000000000003'
   WHERE id='90000000-0000-0000-0000-000000000001'
$cmd$);
SELECT pg_sleep(2);
COMMIT;
