export function estadoDe(animal) {
  const estado = animal?.paciente_estado;
  if (!estado) return { vital: 'desconocido', presencia: 'no_determinada', version: 0 };
  return estado;
}

export function etiquetaEstado(estado) {
  if (estado?.vital === 'fallecido') return 'Fallecido';
  if (estado?.presencia === 'robado') return 'Robado';
  if (estado?.vital === 'vivo' && estado?.presencia === 'presente') return 'Vivo / presente';
  return 'Por confirmar';
}

const ETIQUETA_ACCION = {
  verificar_presencia: 'Verificación de presencia',
  confirmar_robo: 'Confirmación de Robo',
  confirmar_fallecimiento: 'Confirmación de Fallecimiento',
  confirmar_retorno: 'Confirmación de retorno',
  rectificar: 'Rectificación',
};

export function etiquetaAccion(accion) {
  return ETIQUETA_ACCION[accion] ?? 'Cambio confirmado';
}

// El cambio que sustenta el estado vigente solo puede evaluarse si es visible
// con los permisos actuales (tras un traslado el historial de origen no lo es).
export function sustentoInactivo(estado, cambios, novedadesActivas) {
  const cambio = cambios.find((c) => c.version === estado.version);
  if (!cambio?.novedad_referencia_id) return false;
  return !novedadesActivas.some((n) => n.id === cambio.novedad_referencia_id);
}

export function contarEstados(animales) {
  const conteos = { presentes: 0, robados: 0, fallecidos: 0, porConfirmar: 0, registros: animales.length };
  for (const animal of animales) {
    const estado = estadoDe(animal);
    if (estado.vital === 'fallecido') conteos.fallecidos++;
    else if (estado.presencia === 'robado') conteos.robados++;
    else if (estado.vital === 'vivo' && estado.presencia === 'presente') conteos.presentes++;
    else conteos.porConfirmar++;
  }
  return conteos;
}
