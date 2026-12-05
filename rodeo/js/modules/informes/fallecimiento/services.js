// BIT-72 — Acceso a datos del Informe de Fallecimiento. Reutiliza la Novedad canónica, su tabla puente y las
// causas ya registradas (BIT-19). Al servidor NUNCA viajan el destinatario, los complementos ni el PDF.

import { supabase } from '../../../../../js/core/supabase-client.js';
import { listarEventos } from '../robo/services.js';
import { VERSION_FORMATO } from './modelo.js';

const CAMPOS = 'id, fecha, hora, tipo, descripcion, causa, establecimiento_id, updated_at, novedades_animales(orden, animal_id, causa, animales(id, nombre, numero_identificacion, especie, sexo, pelaje, edad_aproximada_anios, foto_path))';

export const listarFallecimientos = () => listarEventos('fallecimiento');

export async function obtenerFallecimiento(id) {
  const { data, error } = await supabase
    .from('novedades_establecimiento')
    .select(CAMPOS)
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Autorización y traza mínima de la emisión formal, en el servidor. Idempotente por `claveSolicitud`.
export async function registrarEmision({ novedad, firmanteId, claveSolicitud, animalesIds }) {
  const { data, error } = await supabase.rpc('bit72_registrar_emision_fallecimiento', {
    p_novedad_id: novedad.id,
    p_firmante_id: firmanteId,
    p_client_request_id: claveSolicitud,
    p_version_formato: VERSION_FORMATO,
    p_animales: animalesIds,
    p_novedad_actualizada: novedad.updated_at ?? null,
  });
  if (error) throw error;
  return data;
}
