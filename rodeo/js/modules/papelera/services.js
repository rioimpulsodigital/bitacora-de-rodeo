// Servicios de la Papelera (BIT-48, piloto: solo Novedades).
// Todo pasa por funciones server-side específicas (SECURITY DEFINER) que
// validan rol ADMINISTRADOR y acceso al establecimiento -- el frontend nunca
// escribe deleted_at directamente ni hace DELETE. No existe (ni debe existir)
// una función genérica que reciba el nombre de una tabla: cada entidad que se
// sume a la Papelera trae sus propias funciones.

import { supabase } from '../../../../js/core/supabase-client.js';

export async function listNovedadesPapelera(establecimientoId) {
  const { data, error } = await supabase.rpc('listar_novedades_papelera', {
    p_establecimiento_id: establecimientoId,
  });
  if (error) throw error;
  return data ?? [];
}

export async function restaurarNovedad(id) {
  const { error } = await supabase.rpc('restore_novedad', { p_novedad_id: id });
  if (error) throw error;
}

// confirmarAdjuntos = true solo cuando la UI ya le mostró al usuario cuántos
// adjuntos se eliminarán en cascada (novedades_adjuntos.novedad_id ON DELETE CASCADE).
export async function eliminarNovedadDefinitivamente(id, confirmarAdjuntos = false) {
  const { error } = await supabase.rpc('hard_delete_novedad', {
    p_novedad_id: id,
    p_confirmar_adjuntos: confirmarAdjuntos,
  });
  if (error) throw error;
}

// ── Jornadas (BIT-49) ─────────────────────────────────────────────────────
// Jornadas es una entidad personal (sin establecimiento_id): la Papelera de
// Jornadas no se filtra por establecimiento. Mismas garantías: funciones
// específicas, solo ADMINISTRADOR, actor por auth.uid() en el servidor.

export async function listJornadasPapelera() {
  const { data, error } = await supabase.rpc('listar_jornadas_papelera');
  if (error) throw error;
  return data ?? [];
}

export async function restaurarJornada(id) {
  const { error } = await supabase.rpc('restore_jornada', { p_jornada_id: id });
  if (error) throw error;
}

// El servidor BLOQUEA el borrado si la jornada tiene visitas relacionadas
// (no las borra ni las modifica); el error llega con un mensaje claro.
export async function eliminarJornadaDefinitivamente(id) {
  const { error } = await supabase.rpc('hard_delete_jornada', { p_jornada_id: id });
  if (error) throw error;
}

// ── BIT-81: Pacientes (Catastro), Lotes, Visitas y Observaciones ─────────
// Mismo contrato que Novedades/Jornadas: una función específica por entidad y operación, validada en el
// servidor (rol, perfil activo, establecimiento y dependencias). El cliente nunca escribe deleted_at ni borra.

const BUCKET_FOTOS = 'paciente-fotos';

export async function enviarPacienteAPapelera(id) {
  const { error } = await supabase.rpc('soft_delete_animal', { p_animal_id: id });
  if (error) throw error;
}
export async function listPacientesPapelera(establecimientoId) {
  const { data, error } = await supabase.rpc('listar_animales_papelera', { p_establecimiento_id: establecimientoId });
  if (error) throw error;
  return data ?? [];
}
export async function restaurarPaciente(id) {
  const { error } = await supabase.rpc('restore_animal', { p_animal_id: id });
  if (error) throw error;
}
// confirmarMembresias = true solo cuando la UI ya mostró cuántas asignaciones a lotes se eliminan con el
// Paciente. El servidor devuelve {foto_path, foto_compartida}. Resultado del retiro de la foto:
// 'sin-foto' | 'compartida' (otro paciente usa el archivo: no se toca) | 'retirada' | 'pendiente' (no se pudo retirar).
export async function eliminarPacienteDefinitivamente(id, confirmarMembresias = false) {
  const { data, error } = await supabase.rpc('hard_delete_animal', {
    p_animal_id: id,
    p_confirmar_membresias: confirmarMembresias,
  });
  if (error) throw error;
  if (data?.foto_compartida) return 'compartida';
  const fotoPath = data?.foto_path ?? null;
  if (!fotoPath) return 'sin-foto';
  // El servidor no puede borrar el archivo de Storage: se intenta acá. El registro ya fue eliminado. Storage puede
  // negar el retiro sin error (policy: solo el dueño del archivo y sin referencias), por eso también se verifica que
  // realmente haya retirado algo; si no, queda un archivo sin referencia y se informa de forma explícita.
  try {
    const { data: retirados, error: errFoto } = await supabase.storage.from(BUCKET_FOTOS).remove([fotoPath]);
    return errFoto || !Array.isArray(retirados) || retirados.length === 0 ? 'pendiente' : 'retirada';
  } catch {
    return 'pendiente';
  }
}

export async function enviarLoteAPapelera(id) {
  const { error } = await supabase.rpc('soft_delete_lote', { p_lote_id: id });
  if (error) throw error;
}
export async function listLotesPapelera(establecimientoId) {
  const { data, error } = await supabase.rpc('listar_lotes_papelera', { p_establecimiento_id: establecimientoId });
  if (error) throw error;
  return data ?? [];
}
export async function restaurarLote(id) {
  const { error } = await supabase.rpc('restore_lote', { p_lote_id: id });
  if (error) throw error;
}
export async function eliminarLoteDefinitivamente(id) {
  const { error } = await supabase.rpc('hard_delete_lote', { p_lote_id: id });
  if (error) throw error;
}

export async function enviarVisitaAPapelera(id) {
  const { error } = await supabase.rpc('soft_delete_visita', { p_visita_id: id });
  if (error) throw error;
}
export async function listVisitasPapelera(establecimientoId) {
  const { data, error } = await supabase.rpc('listar_visitas_papelera', { p_establecimiento_id: establecimientoId });
  if (error) throw error;
  return data ?? [];
}
export async function restaurarVisita(id) {
  const { error } = await supabase.rpc('restore_visita', { p_visita_id: id });
  if (error) throw error;
}
export async function eliminarVisitaDefinitivamente(id) {
  const { error } = await supabase.rpc('hard_delete_visita', { p_visita_id: id });
  if (error) throw error;
}

export async function enviarObservacionAPapelera(id) {
  const { error } = await supabase.rpc('soft_delete_observacion', { p_observacion_id: id });
  if (error) throw error;
}
export async function listObservacionesPapelera(establecimientoId) {
  const { data, error } = await supabase.rpc('listar_observaciones_papelera', { p_establecimiento_id: establecimientoId });
  if (error) throw error;
  return data ?? [];
}
export async function restaurarObservacion(id) {
  const { error } = await supabase.rpc('restore_observacion', { p_observacion_id: id });
  if (error) throw error;
}
export async function eliminarObservacionDefinitivamente(id) {
  const { error } = await supabase.rpc('hard_delete_observacion', { p_observacion_id: id });
  if (error) throw error;
}
