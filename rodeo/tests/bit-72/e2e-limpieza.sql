-- BIT-72 — Limpieza de lo sembrado por la E2E (solo Laboratorio). Previa a revertir BIT-72 y BIT-19.
DELETE FROM public.emisiones_informe;
DELETE FROM public.novedades_establecimiento WHERE descripcion LIKE '%E2E72%';
DELETE FROM public.animales WHERE nombre LIKE 'E2E72 %';
SET storage.allow_delete_query = 'true';
DELETE FROM storage.objects WHERE bucket_id='paciente-fotos' AND name LIKE '%/e2e72/%';
