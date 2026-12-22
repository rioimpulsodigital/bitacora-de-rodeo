// Ficha de solo lectura de Novedad (BIT-57). Antes de esta tarea, quien no
// calificaba para "Editar" (no admin/profesional/autor) no tenía forma de
// abrir la descripción completa -- solo la fila truncada del listado. `Ver`
// reutiliza getNovedad() ya existente y queda disponible para cualquiera
// que ya ve la fila (mismo alcance que listNovedades, sin ampliar nada).

import { getNovedad, tipoLabel, soportaMultiPaciente, getFotosFirmadas, confirmarEstadoDesdeNovedad } from './services.js';
import { estadoDe, etiquetaEstado, elegibleParaEvento } from '../animales/estado-model.js';
import { escapeHtml } from '../../dashboard.js';
import { etiquetaPaciente } from '../../services/paciente-label.js';
import { pacientesDeNovedad, detalleSecundario, causasDeNovedad } from './seleccion.js';
import { bloquearSiEsAjeno, capturarContexto, contextoSigueVigente, MENSAJE_CONTEXTO_CAMBIO } from '../../services/contexto.js';
import { puedeEditarNovedad, puedeGenerarInformeFormal } from '../../services/permisos.js';
import { botonEnviarAPapelera, activarEnvioAPapelera } from '../papelera/acciones.js';

function campo(etiqueta, valor, { vacio = 'No informado' } = {}) {
  const hayValor = valor !== null && valor !== undefined && String(valor).trim() !== '';
  return `
    <div class="rodeo-ficha-campo">
      <span class="form-label">${escapeHtml(etiqueta)}</span>
      <div class="${hayValor ? '' : 'rodeo-ficha-vacio'}">${escapeHtml(hayValor ? valor : vacio)}</div>
    </div>`;
}

// BIT-19: Pacientes de la Novedad (0..N), con foto principal cuando existe.
function seccionPacientes(pacientes, causas = {}) {
  if (!pacientes.length) {
    return `<div class="rodeo-ficha-campo"><span class="form-label">Pacientes</span><div class="rodeo-ficha-vacio">Sin Pacientes asociados</div></div>`;
  }
  const items = pacientes.map((a) => `<a class="nv-paciente nv-paciente-lectura" href="#animales/ver/${escapeHtml(a.id)}">
      <span class="nv-paciente-foto" data-foto="${escapeHtml(a.foto_path ?? '')}"><span class="nv-paciente-sinfoto" aria-hidden="true">🐴</span></span>
      <span class="nv-paciente-nombre">${escapeHtml(etiquetaPaciente(a))}</span>
      ${detalleSecundario(a) ? `<span class="nv-paciente-detalle">${escapeHtml(detalleSecundario(a))}</span>` : ''}
      ${causas[a.id] ? `<span class="nv-paciente-detalle">Causa: ${escapeHtml(causas[a.id])}</span>` : ''}
    </a>`).join('');
  return `<div class="rodeo-ficha-campo"><span class="form-label">Pacientes (${pacientes.length})</span><div class="nv-sel-grid">${items}</div></div>`;
}

async function cargarFotosDetalle(contenedor, pacientes) {
  const urls = await getFotosFirmadas(pacientes.map((a) => a.foto_path));
  contenedor.querySelectorAll('[data-foto]').forEach((el) => {
    const url = urls[el.dataset.foto];
    if (url) el.innerHTML = `<img src="${escapeHtml(url)}" alt="" loading="lazy">`;
  });
}

function hoyLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function seccionConfirmacion(novedad, pacientes) {
  const elegibles = pacientes.filter((a) => a.establecimiento_actual_id === novedad.establecimiento_id
    && elegibleParaEvento(novedad.tipo, estadoDe(a)));
  if (!elegibles.length) return '<p class="rodeo-ficha-vacio">No hay Pacientes vinculados elegibles para confirmar.</p>';
  return `<section class="rodeo-ficha-campo"><h3>Confirmar ${escapeHtml(tipoLabel(novedad.tipo))} en el estado operativo</h3>
    <p>El registro de la Novedad no cambia el estado. Seleccioná solo los Pacientes verificados.</p>
    <form id="rodeo-confirmar-evento" class="rodeo-estado-form">
      <fieldset><legend>Pacientes</legend>${elegibles.map((a) => `<label class="rodeo-estado-opcion">
        <input type="checkbox" name="paciente" value="${escapeHtml(a.id)}">
        ${escapeHtml(etiquetaPaciente(a))} · ${escapeHtml(etiquetaEstado(estadoDe(a)))}
      </label>`).join('')}</fieldset>
      <label>Fecha efectiva<input class="form-field" type="date" name="fecha" min="${escapeHtml(novedad.fecha)}" max="${hoyLocal()}" value="${hoyLocal()}" required></label>
      <label>Motivo<input class="form-field" name="motivo" minlength="3" maxlength="500" required placeholder="Qué se verificó"></label>
      <button type="submit" class="rodeo-btn">Confirmar seleccionados</button>
      <p id="rodeo-confirmar-error" class="rodeo-error" role="alert"></p>
    </form></section>`;
}

export async function mountNovedadDetail(contenedor, ctx, id) {
  contenedor.innerHTML = '<p class="rodeo-loading">Cargando…</p>';
  const contextoAlMontar = capturarContexto(ctx);

  let novedad;
  let multi = false;
  try {
    multi = await soportaMultiPaciente();
    novedad = await getNovedad(id, { multi });
  } catch (e) {
    contenedor.innerHTML = `<div class="rodeo-card"><p class="rodeo-error">No se pudo cargar la Novedad: ${escapeHtml(e.message)}</p><a href="#novedades" class="rodeo-link-btn" style="margin-left:0">Volver al listado</a></div>`;
    return;
  }
  if (!novedad) {
    contenedor.innerHTML = `<div class="rodeo-card"><p class="rodeo-error">Novedad no encontrada.</p><a href="#novedades" class="rodeo-link-btn" style="margin-left:0">Volver al listado</a></div>`;
    return;
  }

  // BIT-70/F-02: una Novedad de otro establecimiento no se muestra desde el
  // contexto activo.
  if (bloquearSiEsAjeno(contenedor, ctx, novedad.establecimiento_id, { entidad: 'Novedad', hrefVolver: '#novedades' })) return;
  if (!contextoSigueVigente(ctx, contextoAlMontar)) return;

  // Mismo criterio de permiso de edición que novedades/list.js -- Ver no
  // amplía quién puede editar, solo quién puede consultar. Regla única en
  // services/permisos.js (BIT-70).
  const puedeEditar = puedeEditarNovedad(ctx.perfil, novedad);

  contenedor.innerHTML = `
    <div class="rodeo-card rodeo-ficha">
      <div class="rodeo-card-header">
        <h2>Novedad — ${escapeHtml(novedad.fecha)}</h2>
        <div class="nv-acciones-cabecera">
          ${multi && ['robo', 'fallecimiento'].includes(novedad.tipo) && puedeGenerarInformeFormal(ctx.perfil) ? `<a class="rodeo-btn" href="#informes/${novedad.tipo}/${novedad.id}">Crear informe</a>` : ''}
          ${puedeEditar ? `<a class="rodeo-btn" href="#novedades/editar/${novedad.id}">Editar</a>` : ''}
          ${botonEnviarAPapelera('novedad', novedad.id, { perfil: ctx.perfil })}
        </div>
      </div>

      <div class="rodeo-ficha-grid">
        ${campo('Fecha', novedad.fecha)}
        ${campo('Hora', novedad.hora)}
        ${campo('Tipo', novedad.tipo ? tipoLabel(novedad.tipo) : null, { vacio: 'Sin tipo' })}
        ${novedad.tipo === 'clima' ? campo('Lluvia (mm)', novedad.precipitacion_mm) : ''}
        ${multi ? '' : campo('Paciente Animal', novedad.animales ? etiquetaPaciente(novedad.animales) : null, { vacio: 'Sin animal asociado' })}
        ${campo('Lote', novedad.lotes?.nombre, { vacio: 'Sin lote asociado' })}
        ${campo('Visita relacionada', novedad.visitas ? `${novedad.visitas.fecha} — ${novedad.visitas.tipo}` : null, { vacio: 'Sin visita asociada' })}
      </div>
      <div class="rodeo-ficha-campo"><span class="form-label">Descripción</span><div style="white-space:pre-wrap">${escapeHtml(novedad.descripcion)}</div></div>
      ${multi && novedad.tipo === 'fallecimiento' ? campo('Causa', novedad.causa, { vacio: 'No informada' }) : ''}
      ${multi ? seccionPacientes(pacientesDeNovedad(novedad), causasDeNovedad(novedad)) : ''}
      ${multi && ['robo', 'fallecimiento'].includes(novedad.tipo) && puedeGenerarInformeFormal(ctx.perfil)
        ? seccionConfirmacion(novedad, pacientesDeNovedad(novedad)) : ''}

      <div class="rodeo-form-acciones" style="margin-top:16px">
        <a href="#novedades" class="rodeo-link-btn" style="margin-left:0">Volver al listado</a>
      </div>
    </div>`;
  activarEnvioAPapelera(contenedor, {
    alEnviar: (mensaje) => {
      sessionStorage.setItem('_novedades_msg', mensaje);
      location.hash = '#novedades';
    },
  });

  const form = contenedor.querySelector('#rodeo-confirmar-evento');
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorEl = form.querySelector('#rodeo-confirmar-error');
    errorEl.textContent = '';
    if (!contextoSigueVigente(ctx, contextoAlMontar)) {
      errorEl.textContent = MENSAJE_CONTEXTO_CAMBIO;
      return;
    }
    const datos = new FormData(form);
    const ids = datos.getAll('paciente');
    const pacientes = pacientesDeNovedad(novedad).filter((a) => ids.includes(a.id));
    if (!pacientes.length) { errorEl.textContent = 'Seleccioná al menos un Paciente.'; return; }
    if (!window.confirm(`¿Confirmar ${tipoLabel(novedad.tipo)} para ${pacientes.length} Paciente(s)?`)) return;
    const boton = form.querySelector('button[type="submit"]');
    boton.disabled = true;
    try {
      await confirmarEstadoDesdeNovedad(novedad, pacientes, datos.get('fecha'), String(datos.get('motivo')).trim());
      if (contextoSigueVigente(ctx, contextoAlMontar)) mountNovedadDetail(contenedor, ctx, id);
    } catch (e) {
      errorEl.textContent = e.message;
      boton.disabled = false;
    }
  });

  if (multi) cargarFotosDetalle(contenedor, pacientesDeNovedad(novedad));
}
