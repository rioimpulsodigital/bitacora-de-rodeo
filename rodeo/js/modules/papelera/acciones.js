// Acciones de "Enviar a la Papelera" compartidas por los módulos (BIT-81). Un único botón y un único flujo:
// confirmar → función del servidor → aviso. La UI solo decide qué mostrar; la autorización real es del servidor.
import { eliminarNovedad } from '../novedades/services.js';
import {
  enviarPacienteAPapelera, enviarLoteAPapelera, enviarVisitaAPapelera, enviarObservacionAPapelera,
} from './services.js';
import { puedeEnviarAPapelera, mensajeConfirmarEnvio, TEXTOS_ENVIO } from './modelo.js';
import { escapeHtml } from '../../dashboard.js';

const ENVIAR = {
  novedad: eliminarNovedad,
  paciente: enviarPacienteAPapelera,
  lote: enviarLoteAPapelera,
  visita: enviarVisitaAPapelera,
  observacion: enviarObservacionAPapelera,
};

const CLAVE_AVISO = '_papelera_msg';

export function botonEnviarAPapelera(entidad, id, { perfil, registro, clase = 'rodeo-link-btn' } = {}) {
  if (!puedeEnviarAPapelera(perfil, entidad, registro)) return '';
  return `<button type="button" class="${clase} rodeo-papelera-enviar" data-papelera-entidad="${entidad}" data-id="${escapeHtml(id)}">Enviar a la Papelera</button>`;
}

function tarjeta(contenedor) {
  return contenedor.querySelector('.rodeo-card') ?? contenedor;
}

export function avisoOk(contenedor, mensaje) {
  const caja = document.createElement('div');
  caja.className = 'rodeo-msg-ok';
  caja.setAttribute('role', 'status');
  caja.textContent = mensaje;
  const t = tarjeta(contenedor);
  t.insertBefore(caja, t.querySelector('.rodeo-card-header, .rodeo-view-header')?.nextSibling ?? t.firstChild);
}

// Para las vistas que reciben el aviso de otra (p. ej. el detalle navega al listado).
export function guardarAvisoPendiente(mensaje) {
  try { sessionStorage.setItem(CLAVE_AVISO, mensaje); } catch { /* sin storage: solo se pierde el aviso */ }
}
export function mostrarAvisoPendiente(contenedor) {
  let m = null;
  try { m = sessionStorage.getItem(CLAVE_AVISO); sessionStorage.removeItem(CLAVE_AVISO); } catch { /* idem */ }
  if (m) avisoOk(contenedor, m);
}

function mostrarError(contenedor, mensaje) {
  let caja = contenedor.querySelector('#papelera-envio-error');
  if (!caja) {
    caja = document.createElement('div');
    caja.id = 'papelera-envio-error';
    caja.className = 'rodeo-error';
    caja.setAttribute('role', 'alert');
    const t = tarjeta(contenedor);
    t.insertBefore(caja, t.querySelector('.rodeo-card-header, .rodeo-view-header')?.nextSibling ?? t.firstChild);
  }
  caja.textContent = mensaje;
}

// Un solo listener por contenedor (delegado): sobrevive a los re-render del listado.
export function activarEnvioAPapelera(contenedor, { alEnviar }) {
  if (contenedor._papeleraManejador) contenedor.removeEventListener('click', contenedor._papeleraManejador);
  const manejador = async (ev) => {
    const btn = ev.target.closest?.('.rodeo-papelera-enviar');
    if (!btn || !contenedor.contains(btn)) return;
    const entidad = btn.dataset.papeleraEntidad;
    if (!ENVIAR[entidad] || btn.disabled) return;
    if (!confirm(mensajeConfirmarEnvio(entidad))) return;
    btn.disabled = true;
    contenedor.querySelector('#papelera-envio-error')?.remove();
    try {
      await ENVIAR[entidad](btn.dataset.id);
    } catch (e) {
      mostrarError(contenedor, 'No se pudo enviar a la Papelera: ' + (e?.message ?? e));
      btn.disabled = false;
      return;
    }
    await alEnviar(TEXTOS_ENVIO[entidad].ok);
  };
  contenedor._papeleraManejador = manejador;
  contenedor.addEventListener('click', manejador);
}
