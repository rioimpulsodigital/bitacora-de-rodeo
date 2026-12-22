-- BIT-81 — Retira los datos ficticios del e2e (prefijo T81E) sin importar en qué estado hayan quedado.
SET client_min_messages = warning;
DELETE FROM public.novedades_animales WHERE novedad_id IN (SELECT id FROM public.novedades_establecimiento WHERE descripcion LIKE 'T81E%');
DELETE FROM public.novedades_adjuntos WHERE novedad_id IN (SELECT id FROM public.novedades_establecimiento WHERE descripcion LIKE 'T81E%');
DELETE FROM public.novedades_establecimiento WHERE descripcion LIKE 'T81E%';
DELETE FROM public.observaciones_campo WHERE descripcion LIKE 'T81E%';
DELETE FROM public.animales_tutores_historial WHERE animal_id IN (SELECT id FROM public.animales WHERE nombre LIKE 'T81E%');
DELETE FROM public.animales_ubicaciones_historial WHERE animal_id IN (SELECT id FROM public.animales WHERE nombre LIKE 'T81E%');
DELETE FROM public.atenciones_clinicas WHERE animal_id IN (SELECT id FROM public.animales WHERE nombre LIKE 'T81E%');
DELETE FROM public.lotes_animales WHERE animal_id IN (SELECT id FROM public.animales WHERE nombre LIKE 'T81E%');
DELETE FROM public.animales WHERE nombre LIKE 'T81E%';
DELETE FROM public.visitas WHERE fecha = '2031-02-02';
DELETE FROM public.lotes WHERE nombre LIKE 'T81E%';
DELETE FROM public.jornadas WHERE notas LIKE 'T81E%';
SELECT (SELECT count(*) FROM public.animales WHERE nombre LIKE 'T81E%') + (SELECT count(*) FROM public.novedades_establecimiento WHERE descripcion LIKE 'T81E%')
     + (SELECT count(*) FROM public.observaciones_campo WHERE descripcion LIKE 'T81E%') + (SELECT count(*) FROM public.lotes WHERE nombre LIKE 'T81E%')
     + (SELECT count(*) FROM public.visitas WHERE fecha = '2031-02-02') + (SELECT count(*) FROM public.jornadas WHERE notas LIKE 'T81E%')
     + (SELECT count(*) FROM public.animales_ubicaciones_historial) + (SELECT count(*) FROM public.animales_tutores_historial);
