import { listAnimales } from './services.js';
import { LABEL_ESPECIE, tituloPaciente } from './labels.js';
import { escapeHtml } from '../../dashboard.js';
import { puedeEditarPaciente } from '../../services/permisos.js';
import { estadoDe, etiquetaEstado, contarEstados } from './estado-model.js';
import { botonEnviarAPapelera, activarEnvioAPapelera, avisoOk, mostrarAvisoPendiente } from '../papelera/acciones.js';

export async function mountAnimalesList(contenedor, ctx) {
  contenedor.innerHTML = '<p class="rodeo-loading">Cargando pacientes…</p>';

  let animales;
  try {
    animales = await listAnimales(ctx.establecimientoActivoId);
  } catch (e) {
    contenedor.innerHTML = `<div class="rodeo-card"><p class="rodeo-error">Error al cargar pacientes: ${escapeHtml(e.message)}</p></div>`;
    return;
  }

  const puedeEditar = puedeEditarPaciente(ctx.perfil);
  const conteos = contarEstados(animales);

  // Un Paciente puede no tener Nombre (Catastro Equino): se muestra el
  // nombre si existe, o la identificación, y la identificación como dato
  // secundario cuando hay ambos -- así dos caballos sin nombre se distinguen.
  const filas = animales.map((a) => {
    const tieneNombre = !!a.nombre?.trim();
    const tieneId = !!a.numero_identificacion?.trim();
    const secundario = tieneNombre && tieneId
      ? `<div class="rodeo-celda-secundaria">ID: ${escapeHtml(a.numero_identificacion)}</div>`
      : (!tieneNombre && !tieneId ? '<div class="rodeo-celda-secundaria">Sin identificación visible</div>' : '');
    const titulo = tieneNombre || tieneId ? escapeHtml(tituloPaciente(a)) : 'Sin nombre';
    return `
    <tr>
      <td><a class="rodeo-celda-principal" href="#animales/ver/${a.id}">${titulo}</a>${secundario}<div class="rodeo-celda-secundaria rodeo-celda-estado">${escapeHtml(etiquetaEstado(estadoDe(a)))}</div></td>
      <td>${escapeHtml(LABEL_ESPECIE[a.especie] ?? a.especie)}</td>
      <td>${escapeHtml(a.personas?.nombre ?? '—')}</td>
      <td class="rodeo-table-acciones">
        <a href="#animales/ver/${a.id}">Ver</a>
        ${puedeEditar ? `<a href="#animales/editar/${a.id}">Editar</a>` : ''}
        ${botonEnviarAPapelera('paciente', a.id, { perfil: ctx.perfil })}
      </td>
    </tr>`;
  }).join('');

  contenedor.innerHTML = `
    <div class="rodeo-card">
      <div class="rodeo-card-header">
        <h2>Pacientes Animales</h2>
        <div style="display:flex;align-items:center;gap:10px">
          <a class="rodeo-btn" href="#animales/nuevo">+ Nuevo Paciente</a>
          ${ctx.perfil?.rol === 'ASISTENTE_VETERINARIO' ? '' : '<a href="#animales/lotes" class="rodeo-link-btn">📦 Lotes</a>'}
        </div>
      </div>
      <div class="rodeo-estado-resumen" aria-label="Resumen operativo">
        <span>Presentes: <strong>${conteos.presentes}</strong></span>
        <span>Robados: <strong>${conteos.robados}</strong></span>
        <span>Fallecidos: <strong>${conteos.fallecidos}</strong></span>
        <span>Por confirmar: <strong>${conteos.porConfirmar}</strong></span>
        <span>Registros: <strong>${conteos.registros}</strong></span>
      </div>
      ${animales.length === 0
        ? '<p>No hay pacientes registrados todavía.</p>'
        : `<div class="rodeo-table-wrap"><table class="rodeo-table">
             <thead><tr><th>Paciente</th><th>Especie</th><th>Tutor</th><th></th></tr></thead>
             <tbody>${filas}</tbody>
           </table></div>`
      }
    </div>`;

  mostrarAvisoPendiente(contenedor);
  activarEnvioAPapelera(contenedor, {
    alEnviar: async (mensaje) => {
      await mountAnimalesList(contenedor, ctx);
      avisoOk(contenedor, mensaje);
    },
  });
}
