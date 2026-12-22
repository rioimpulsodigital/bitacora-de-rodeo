import { listNovedades, tipoLabel, soportaMultiPaciente } from './services.js';
import { escapeHtml } from '../../dashboard.js';
import { etiquetaPaciente } from '../../services/paciente-label.js';
import { puedeEditarNovedad, puedeGenerarInformeFormal } from '../../services/permisos.js';
import { pacientesDeNovedad, resumenPacientes } from './seleccion.js';
import { botonEnviarAPapelera, activarEnvioAPapelera } from '../papelera/acciones.js';

function fmt(isoDate) {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

function truncar(s, max = 80) {
  if (!s) return '—';
  return s.length > max ? s.slice(0, max) + '…' : s;
}

export async function mountNovedadesList(contenedor, ctx) {
  contenedor.innerHTML = '<p class="rodeo-loading">Cargando…</p>';
  try {
    const multi = await soportaMultiPaciente();
    const todas = await listNovedades(ctx.establecimientoActivoId, { multi });
    // BIT-19: acceso visible a Robos (filtro propio del listado; no cambia qué Novedades puede ver cada rol).
    const nRobos = todas.filter((n) => n.tipo === 'robo').length;
    let filtro = 'todas';

    const filaHtml = (n) => {
      const puedeEditar = puedeEditarNovedad(ctx.perfil, n);
      const pacientes = pacientesDeNovedad(n);
      const paciente = pacientes.length
        ? escapeHtml(resumenPacientes(pacientes, etiquetaPaciente))
        : n.lotes?.nombre
        ? `Lote: ${escapeHtml(n.lotes.nombre)}`
        : '—';
      const lluviaHtml =
        n.tipo === 'clima' && n.precipitacion_mm !== null
          ? ` <small>(${n.precipitacion_mm} mm)</small>`
          : '';
      const insignia = n.tipo === 'robo' ? ' <span class="nv-insignia nv-insignia-robo">🚨</span>' : '';
      return `<tr>
            <td>${fmt(n.fecha)}</td>
            <td>${escapeHtml(tipoLabel(n.tipo))}${insignia}${lluviaHtml}</td>
            <td>${escapeHtml(truncar(n.descripcion))}</td>
            <td>${paciente}</td>
            <td class="rodeo-table-acciones">
              <a href="#novedades/ver/${n.id}">Ver</a>
              ${puedeEditar ? ` <a href="#novedades/editar/${n.id}">Editar</a>` : ''}
              ${multi && ['robo', 'fallecimiento'].includes(n.tipo) && puedeGenerarInformeFormal(ctx.perfil) ? ` <a href="#informes/${n.tipo}/${n.id}">Crear informe</a>` : ''}
              ${botonEnviarAPapelera('novedad', n.id, { perfil: ctx.perfil })}
            </td>
          </tr>`;
    };

    const cuerpoHtml = () => {
      const lista = filtro === 'robo' ? todas.filter((n) => n.tipo === 'robo') : todas;
      if (lista.length === 0) {
        return `<p class="rodeo-empty">${filtro === 'robo' ? 'Sin robos registrados.' : 'Sin novedades registradas.'}</p>`;
      }
      return `<div class="rodeo-table-wrapper nv-tabla">
        <table class="rodeo-table">
          <thead><tr>
            <th>Fecha</th><th>Tipo</th><th>Descripción</th><th>Paciente${multi ? 's' : ''} / Lote</th><th></th>
          </tr></thead>
          <tbody>${lista.map(filaHtml).join('')}</tbody>
        </table>
      </div>`;
    };

    const mensaje = sessionStorage.getItem('_novedades_msg');
    if (mensaje) sessionStorage.removeItem('_novedades_msg');
    const mensajeHtml = mensaje ? `<div class="rodeo-msg-ok">${escapeHtml(mensaje)}</div>` : '';

    contenedor.innerHTML = `
      <div class="rodeo-card">
        <div class="rodeo-view-header">
          <h2>📰 Novedades del Establecimiento</h2>
          <div class="nv-acciones-cabecera">
            ${multi ? '<a href="#novedades/nueva/robo" class="rodeo-btn nv-btn-robo">🚨 Registrar robo</a>' : ''}
            <a href="#novedades/nueva" class="rodeo-btn rodeo-btn-primary">+ Nueva Novedad</a>
          </div>
        </div>
        ${mensajeHtml}
        ${multi ? `<div class="nv-filtros" role="group" aria-label="Filtrar Novedades">
          <button type="button" class="nv-filtro nv-filtro-activo" data-filtro="todas" aria-pressed="true">Todas (${todas.length})</button>
          <button type="button" class="nv-filtro" data-filtro="robo" aria-pressed="false">🚨 Robos (${nRobos})</button>
        </div>` : ''}
        <div id="nv-cuerpo">${cuerpoHtml()}</div>
      </div>`;

    activarEnvioAPapelera(contenedor, {
      alEnviar: (mensaje) => {
        sessionStorage.setItem('_novedades_msg', mensaje);
        return mountNovedadesList(contenedor, ctx);
      },
    });

    if (multi) {
      contenedor.querySelectorAll('[data-filtro]').forEach((b) => {
        b.addEventListener('click', () => {
          filtro = b.dataset.filtro;
          contenedor.querySelectorAll('[data-filtro]').forEach((x) => {
            const activo = x.dataset.filtro === filtro;
            x.classList.toggle('nv-filtro-activo', activo);
            x.setAttribute('aria-pressed', String(activo));
          });
          contenedor.querySelector('#nv-cuerpo').innerHTML = cuerpoHtml();
        });
      });
    }
  } catch (err) {
    contenedor.innerHTML = `<p class="rodeo-error">Error al cargar novedades: ${escapeHtml(err.message)}</p>`;
  }
}
