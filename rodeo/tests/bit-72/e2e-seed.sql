-- BIT-72 — Semilla E2E (solo Laboratorio, datos ficticios): 12 Pacientes "A" (6 con foto, 5 sin, 1 con foto inexistente) y 100 "B" con foto.
INSERT INTO public.animales(establecimiento_actual_id, nombre, numero_identificacion, especie, sexo, pelaje, edad_aproximada_anios, foto_path)
SELECT '11111111-1111-4111-8111-111111111111', 'E2E72 A' || lpad(i::text,2,'0'), 'F-' || (700+i), 'equino', CASE WHEN i%2=0 THEN 'hembra' ELSE 'macho' END,
       (ARRAY['alazán','zaino','tordillo','overo'])[1+i%4], 3+i%9,
       CASE WHEN i<=6 THEN '11111111-1111-4111-8111-111111111111/e2e72/foto-'||i||'.jpg' WHEN i=7 THEN '11111111-1111-4111-8111-111111111111/e2e72/no-existe.jpg' END
  FROM generate_series(1,12) i;
INSERT INTO public.animales(establecimiento_actual_id, nombre, numero_identificacion, especie, sexo, pelaje, foto_path)
SELECT '11111111-1111-4111-8111-111111111111', 'E2E72 B' || lpad(i::text,3,'0'), 'G-' || i, 'equino', 'hembra', 'zaino',
       '11111111-1111-4111-8111-111111111111/e2e72/b-'||i||'.jpg' FROM generate_series(1,100) i;
