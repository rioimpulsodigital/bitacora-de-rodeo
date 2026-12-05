// BIT-72 — Acceso a datos del Informe de Robo. Reutiliza la Novedad canónica y su tabla
// puente (BIT-19). Al servidor NUNCA viajan datos del denunciante, complementarios ni el PDF.

import { supabase } from '../../../../../js/core/supabase-client.js';
import { VERSION_FORMATO } from './modelo.js';

export { getFotosFirmadas } from '../../novedades/services.js';

const CAMPOS_ROBO = 'id, fecha, hora, tipo, descripcion, establecimiento_id, updated_at, novedades_animales(orden, animal_id, animales(id, nombre, numero_identificacion, especie, sexo, pelaje, edad_aproximada_anios, foto_path))';

export const listarRobos = () => listarEventos('robo');

export async function listarEventos(tipo) {
  const { data, error } = await supabase
    .from('novedades_establecimiento')
    .select('id, fecha, hora, descripcion, establecimiento_id, novedades_animales(animal_id)')
    .eq('tipo', tipo)
    .is('deleted_at', null)
    .order('fecha', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function obtenerRobo(id) {
  const { data, error } = await supabase
    .from('novedades_establecimiento')
    .select(CAMPOS_ROBO)
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function listarFirmantes(novedadId) {
  const { data, error } = await supabase.rpc('bit72_firmantes_elegibles', { p_novedad_id: novedadId });
  if (error) throw error;
  return data ?? [];
}

// Autorización y traza mínima de la emisión formal, en el servidor. Idempotente por `claveSolicitud`.
export async function registrarEmision({ novedad, firmanteId, claveSolicitud, animalesIds }) {
  const { data, error } = await supabase.rpc('bit72_registrar_emision_robo', {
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

export function mensajeDeError(error) {
  if (error?.code === 'PGRST202' || error?.code === '42883') return 'El registro de emisiones todavía no está habilitado en el servidor.';
  if (error?.code === 'P0001' && /^BIT72:/.test(error.message)) return error.message.replace(/^BIT72:\s*/, '');
  if (error?.code === '42501') return 'No tenés autorización para emitir este informe o la Novedad ya no está disponible.';
  return 'No se pudo completar la operación. Revisá la conexión y volvé a intentar.';
}
