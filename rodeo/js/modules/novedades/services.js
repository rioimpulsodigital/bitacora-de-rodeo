import { supabase } from '../../../../js/core/supabase-client.js';

const TIPOS_LABELS = {
  clima:           'Clima',
  infraestructura: 'Infraestructura',
  movimiento:      'Movimiento',
  productivo:      'Productivo',
  trabajo:         'Trabajo',
  otro:            'Otro',
  robo:            'Robo',          // BIT-19: exige >= 1 Paciente
  fallecimiento:   'Fallecimiento', // BIT-19: 0..N Pacientes; campos propios pendientes de definición de negocio
};

// Tipos que solo existen con la base migrada (BIT-19). Sin migración se ocultan para no ofrecer algo que no se puede guardar.
const TIPOS_MULTI = ['robo', 'fallecimiento'];

export const TIPOS = Object.keys(TIPOS_LABELS);
export const tipoLabel = (t) => TIPOS_LABELS[t] ?? t ?? '—';
export const tiposDisponibles = (multi) => TIPOS.filter((t) => multi || !TIPOS_MULTI.includes(t));

// BIT-19: ¿la base ya tiene la tabla puente novedades_animales? Se consulta una vez por sesión. Orden seguro de despliegue:
// aplicar primero la migración y luego publicar este frontend; si el frontend llega antes, la pantalla degrada al modo anterior
// (un solo Paciente) en vez de romperse.
let _soportaMulti = null;
export function soportaMultiPaciente() {
  if (_soportaMulti === null) {
    _soportaMulti = supabase.from('novedades_animales').select('novedad_id').limit(1)
      .then(({ error }) => !error, () => false);
  }
  return _soportaMulti;
}

const CAMPOS_LISTA = 'id, fecha, tipo, descripcion, precipitacion_mm, animal_id, lote_id, created_by, animales(nombre, numero_identificacion, especie), lotes(nombre)';
const EMBED_VINCULOS_LISTA = ', novedades_animales(orden, animal_id, animales(id, nombre, numero_identificacion, especie))';

export async function listNovedades(establecimientoId, { multi = false } = {}) {
  let q = supabase
    .from('novedades_establecimiento')
    .select(CAMPOS_LISTA + (multi ? EMBED_VINCULOS_LISTA : ''))
    .is('deleted_at', null);
  if (establecimientoId) q = q.eq('establecimiento_id', establecimientoId);
  const { data, error } = await q
    .order('fecha', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

const CAMPOS_DETALLE = 'id, fecha, hora, tipo, descripcion, precipitacion_mm, visita_id, animal_id, lote_id, establecimiento_id, created_by, animales(id, nombre, numero_identificacion, especie), lotes(id, nombre), visitas(id, fecha, tipo)';
// `causa` (BIT-19-02) solo existe con la base migrada: se pide junto con la tabla puente.
const EMBED_VINCULOS_DETALLE = ', causa, novedades_animales(orden, animal_id, causa, animales(id, nombre, numero_identificacion, especie, sexo, pelaje, foto_path, establecimiento_actual_id, paciente_estado(vital, presencia, version)))';

export async function getNovedad(id, { multi = false } = {}) {
  const { data, error } = await supabase
    .from('novedades_establecimiento')
    .select(CAMPOS_DETALLE + (multi ? EMBED_VINCULOS_DETALLE : ''))
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function confirmarEstadoDesdeNovedad(novedad, pacientes, fechaEfectiva, motivo) {
  const { data, error } = await supabase.rpc('bit38_confirmar_evento', {
    p_novedad_id: novedad.id,
    p_establecimiento_id: novedad.establecimiento_id,
    p_animales: pacientes.map((a) => a.id),
    p_versiones: pacientes.map((a) => a.paciente_estado?.version ?? 0),
    p_fecha_efectiva: fechaEfectiva,
    p_motivo: motivo,
  });
  if (error) throw error;
  return data;
}

export async function listVisitasParaSelector(establecimientoId) {
  let q = supabase.from('visitas').select('id, fecha, tipo, estado');
  if (establecimientoId) q = q.eq('establecimiento_id', establecimientoId);
  const { data, error } = await q.order('fecha', { ascending: false });
  if (error) throw error;
  return data;
}

export async function listAnimalesParaSelector(establecimientoId) {
  let q = supabase.from('animales').select('id, nombre, numero_identificacion, especie, sexo, pelaje, foto_path');
  if (establecimientoId) q = q.eq('establecimiento_actual_id', establecimientoId);
  const { data, error } = await q.order('nombre', { ascending: true });
  if (error) throw error;
  return data;
}

export async function listLotesParaSelector(establecimientoId) {
  let q = supabase.from('lotes').select('id, nombre');
  if (establecimientoId) q = q.eq('establecimiento_id', establecimientoId);
  const { data, error } = await q.order('nombre', { ascending: true });
  if (error) throw error;
  return data;
}

// Fotos principales de los Pacientes (bucket privado): una sola llamada por lote. Devuelve { path: signedUrl }.
// Si Storage falla, devuelve lo que haya: la selección nunca depende de que la foto cargue.
const FOTO_URL_TTL_SEGUNDOS = 600;
export async function getFotosFirmadas(paths) {
  const unicos = [...new Set((paths ?? []).filter(Boolean))];
  if (!unicos.length) return {};
  try {
    const { data, error } = await supabase.storage.from('paciente-fotos').createSignedUrls(unicos, FOTO_URL_TTL_SEGUNDOS);
    if (error) throw error;
    const salida = {};
    for (const f of data ?? []) if (f.signedUrl && !f.error) salida[f.path] = f.signedUrl;
    return salida;
  } catch (e) {
    console.error('[Novedades] no se pudieron firmar las fotos:', e);
    return {};
  }
}

// ── Escritura multi-Paciente (BIT-19): UNA llamada atómica; la base valida mismo establecimiento, duplicados y la regla del Robo.
export async function crearNovedadMulti(campos, animalesIds, requestId, { causa = '', causas = {} } = {}) {
  const { data, error } = await supabase.rpc('crear_novedad_multi', {
    p_establecimiento_id: campos.establecimiento_id,
    p_fecha: campos.fecha,
    p_hora: campos.hora || null,
    p_tipo: campos.tipo || null,
    p_descripcion: campos.descripcion,
    p_precipitacion_mm: campos.tipo === 'clima' && campos.precipitacion_mm !== '' ? Number(campos.precipitacion_mm) : null,
    p_visita_id: campos.visita_id || null,
    p_lote_id: campos.lote_id || null,
    p_animales: animalesIds,
    p_client_request_id: requestId || null,
    p_causa: causa || null,
    p_causas: Object.keys(causas).length ? causas : null,
  });
  if (error) throw error;
  return { id: data };
}

export async function actualizarNovedadMulti(id, campos, animalesIds, { causa = '', causas = {} } = {}) {
  const { error } = await supabase.rpc('actualizar_novedad_multi', {
    p_id: id,
    p_fecha: campos.fecha,
    p_hora: campos.hora || null,
    p_tipo: campos.tipo || null,
    p_descripcion: campos.descripcion,
    p_precipitacion_mm: campos.tipo === 'clima' && campos.precipitacion_mm !== '' ? Number(campos.precipitacion_mm) : null,
    p_visita_id: campos.visita_id || null,
    p_lote_id: campos.lote_id || null,
    p_animales: animalesIds,
    p_causa: causa || null,
    p_causas: Object.keys(causas).length ? causas : null,
  });
  if (error) throw error;
}

// ── Escritura de un solo Paciente (modo anterior; se usa solo si la base aún no está migrada).
export async function crearNovedad(campos) {
  const { data, error } = await supabase
    .from('novedades_establecimiento')
    .insert({
      establecimiento_id: campos.establecimiento_id,
      fecha: campos.fecha,
      hora: campos.hora || null,
      tipo: campos.tipo || null,
      descripcion: campos.descripcion.trim(),
      precipitacion_mm:
        campos.tipo === 'clima' && campos.precipitacion_mm !== ''
          ? Number(campos.precipitacion_mm)
          : null,
      visita_id: campos.visita_id || null,
      animal_id: campos.animal_id || null,
      lote_id: campos.lote_id || null,
    })
    .select('id')
    .single();
  if (error) throw error;
  return data;
}

export async function actualizarNovedad(id, campos) {
  const { data, error } = await supabase
    .from('novedades_establecimiento')
    .update({
      fecha: campos.fecha,
      hora: campos.hora || null,
      tipo: campos.tipo || null,
      descripcion: campos.descripcion.trim(),
      precipitacion_mm:
        campos.tipo === 'clima' && campos.precipitacion_mm !== ''
          ? Number(campos.precipitacion_mm)
          : null,
      visita_id: campos.visita_id || null,
      animal_id: campos.animal_id || null,
      lote_id: campos.lote_id || null,
    })
    .eq('id', id)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('Sin acceso para editar esta novedad.');
}

export async function eliminarNovedad(id) {
  const { error } = await supabase.rpc('soft_delete_novedad', { novedad_id: id });
  if (error) throw error;
}
