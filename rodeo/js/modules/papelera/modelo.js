// Modelo puro de la Papelera (BIT-81): sin red ni DOM, para poder probarlo en Node.

// Etiquetas de los bloqueos que devuelve el servidor ({clave: cantidad}); mismas claves que bit81_texto_bloqueos().
const ETIQUETAS_BLOQUEO = {
  atenciones: 'atención(es) clínica(s)',
  novedades: 'novedad(es)',
  observaciones: 'observación(es)',
  visitas: 'visita(s)',
  pacientes: 'paciente(s) asignado(s)',
  membresias_historicas: 'asignación(es) histórica(s) de paciente',
  estado: 'registro(s) de estado del paciente (robo / fallecimiento)',
  historial_tutores: 'registro(s) de historial de tutores',
  historial_ubicaciones: 'registro(s) de historial de ubicación o traslado',
};

export function textoBloqueos(bloqueos) {
  return Object.entries(bloqueos ?? {})
    .filter(([, n]) => Number(n) > 0)
    .map(([clave, n]) => `${n} ${ETIQUETAS_BLOQUEO[clave] ?? clave}`)
    .join(', ');
}

export function tieneBloqueos(bloqueos) {
  return textoBloqueos(bloqueos) !== '';
}

// Entidades que se envían a la Papelera desde su propio módulo. La UI solo decide qué mostrar; el servidor
// vuelve a validar rol, perfil activo, establecimiento y dependencias en cada operación.
export function puedeEnviarAPapelera(perfil, entidad, registro) {
  if (perfil?.activo !== true) return false;
  const rol = perfil.rol;
  if (entidad === 'novedad') return rol === 'ADMINISTRADOR';
  if (entidad === 'paciente' || entidad === 'lote' || entidad === 'visita') return rol === 'ADMINISTRADOR' || rol === 'PROFESIONAL';
  if (entidad === 'observacion') {
    if (rol === 'ADMINISTRADOR' || rol === 'PROFESIONAL') return true;
    return rol === 'OPERADOR_CAMPO' && Boolean(perfil.id) && registro?.created_by === perfil.id;
  }
  return false;
}

export const TEXTOS_ENVIO = {
  novedad: { singular: 'esta novedad', ok: 'Novedad enviada a la Papelera.' },
  paciente: { singular: 'este paciente', ok: 'Paciente enviado a la Papelera.' },
  lote: { singular: 'este lote', ok: 'Lote enviado a la Papelera.' },
  visita: { singular: 'esta visita', ok: 'Visita enviada a la Papelera.' },
  observacion: { singular: 'esta observación', ok: 'Observación enviada a la Papelera.' },
};

export function mensajeConfirmarEnvio(entidad) {
  const t = TEXTOS_ENVIO[entidad];
  return `¿Enviar ${t.singular} a la Papelera?\n\nDejará de verse en los listados, conteos e informes nuevos. Un ADMINISTRADOR podrá restaurarla desde la Papelera.`;
}

// Resultado del retiro de la foto al eliminar un Paciente definitivamente.
// 'sin-foto' | 'compartida' (otro paciente usa el mismo archivo: no se toca) | 'retirada' | 'pendiente' (no se pudo retirar).
export function avisoFoto(resultado) {
  if (resultado === 'compartida') return ' Su foto la usa otro paciente: se conservó en el almacenamiento.';
  if (resultado === 'pendiente') return ' El registro se eliminó, pero no se pudo retirar su foto del almacenamiento: avisá a Soporte para limpiarla.';
  return '';
}
