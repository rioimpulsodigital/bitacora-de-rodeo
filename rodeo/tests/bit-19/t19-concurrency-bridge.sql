BEGIN;
SELECT t19.run(t19.u('prof'), $cmd$
  INSERT INTO public.novedades_animales(novedad_id,animal_id,establecimiento_id,orden)
  VALUES ('90000000-0000-0000-0000-000000000001',
          'c0000000-0000-0000-0000-000000000002',
          'e0000000-0000-0000-0000-000000000001',0)
$cmd$);
SELECT pg_sleep(2);
COMMIT;
