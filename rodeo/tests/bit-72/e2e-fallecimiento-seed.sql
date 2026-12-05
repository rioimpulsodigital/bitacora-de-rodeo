-- BIT-72 Fallecimiento — Semilla E2E (solo Laboratorio, datos ficticios). F01..F04 en Alfa (F02 y F04 sin foto) y F05 en Beta.
INSERT INTO public.animales(establecimiento_actual_id, nombre, numero_identificacion, especie, sexo, pelaje, edad_aproximada_anios, foto_path)
SELECT CASE WHEN i=5 THEN '22222222-2222-4222-8222-222222222222'::uuid ELSE '11111111-1111-4111-8111-111111111111'::uuid END,
       'E2E72 F0' || i, 'FF-' || (900+i), CASE WHEN i=4 THEN 'bovino' ELSE 'equino' END, CASE WHEN i%2=0 THEN 'hembra' ELSE 'macho' END, 'zaino', 4+i,
       CASE WHEN i IN (1,3) THEN '11111111-1111-4111-8111-111111111111/e2e72/fall-'||i||'.jpg' END
  FROM generate_series(1,5) i;
