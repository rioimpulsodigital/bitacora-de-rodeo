// Ficha de solo lectura de Observación de Campo (BIT-57). Reutiliza
// getObservacion() ya existente -- sin tocar services.js ni RLS.

import { getObservacion } from './services.js';
import { escapeHtml } from '../../dashboard.js';
import { etiquetaPaciente } from '../../services/paciente-label.js';
import { bloquearSiEsAjeno } from '../../services/contexto.js';
import { botonEnviarAPapelera, activarEnvioAPapelera, guardarAvisoPendiente } from '../papelera/acciones.js';

function formatFecha(str) {
  if (!str) return '—';
  const [y, m, d] = str.split('-');
  return `${d}/${m}/${y}`;
}

// Misma conversión que list.js -- ver esa nota para el porqué de la zona
// explícita de Argentina en vez de toISOString()/zona del dispositivo.
function formatFechaCreacion(createdAt) {
  if (!createdAt) return '—';
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(createdAt));
  const valor = (tipo) => partes.find((p) => p.type === tipo).value;
  return `${valor('day')}/${valor('month')}/${valor('year')}`;
}

function campo(etiqueta, valor, { vacio = 'No informado' } = {}) {
  const hayValor = valor !== null && valor !== undefined && String(valor).trim() !== '';
  return `
    <div class="rodeo-ficha-campo">
      <span class="form-label">${escapeHtml(etiqueta)}</span>
      <div class="${hayValor ? '' : 'rodeo-ficha-vacio'}">${escapeHtml(hayValor ? valor : vacio)}</div>
    </div>`;
}

export async function mountObservacionDetail(contenedor, ctx, id) {
  contenedor.innerHTML = '<p class="rodeo-loading">Cargando…</p>';

  let observacion;
  try {
    observacion = await getObservacion(id);
  } catch (e) {
    contenedor.innerHTML = `<div class="rodeo-card"><p class="rodeo-error">No se pudo cargar la Observación: ${escapeHtml(e.message)}</p><a href="#observaciones" class="rodeo-link-btn" style="margin-left:0">Volver al listado</a></div>`;
    return;
  }
  if (!observacion) {
    contenedor.innerHTML = `<div class="rodeo-card"><p class="rodeo-error">Observación no encontrada.</p><a href="#observaciones" class="rodeo-link-btn" style="margin-left:0">Volver al listado</a></div>`;
    return;
  }

  // BIT-70/F-02: una Observación de otro establecimiento no se muestra desde
  // el contexto activo.
  if (bloquearSiEsAjeno(contenedor, ctx, observacion.establecimiento_id, { entidad: 'Observación de Campo', hrefVolver: '#observaciones' })) return;

  contenedor.innerHTML = `
    <div class="rodeo-card rodeo-ficha">
      <div class="rodeo-card-header">
        <h2>Observación de Campo</h2>
        <div class="nv-acciones-cabecera">
          <a class="rodeo-btn" href="#observaciones/editar/${observacion.id}">Editar</a>
          ${botonEnviarAPapelera('observacion', observacion.id, { perfil: ctx.perfil, registro: observacion })}
        </div>
      </div>

      <div class="rodeo-ficha-grid">
        ${campo('Fecha', formatFechaCreacion(observacion.created_at))}
        ${campo('Establecimiento', observacion.establecimientos?.nombre)}
        ${campo('Paciente Animal', observacion.animales ? etiquetaPaciente(observacion.animales) : null, { vacio: 'Sin sujeto asociado' })}
        ${campo('Visita relacionada', observacion.visitas ? `${formatFecha(observacion.visitas.fecha)} — ${observacion.visitas.tipo ?? ''}` : null, { vacio: 'Sin visita asociada' })}
      </div>
      <div class="rodeo-ficha-campo"><span class="form-label">Descripción</span><div style="white-space:pre-wrap">${escapeHtml(observacion.descripcion)}</div></div>

      <div class="rodeo-form-acciones" style="margin-top:16px">
        <a href="#observaciones" class="rodeo-link-btn" style="margin-left:0">Volver al listado</a>
      </div>
    </div>`;
  activarEnvioAPapelera(contenedor, {
    alEnviar: (mensaje) => {
      guardarAvisoPendiente(mensaje);
      location.hash = '#observaciones';
    },
  });
}
