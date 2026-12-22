import { listLotes } from './services.js';
import { escapeHtml } from '../../dashboard.js';
import { puedeGestionarLotes } from '../../services/permisos.js';
import { botonEnviarAPapelera, activarEnvioAPapelera, avisoOk } from '../papelera/acciones.js';

export async function mountLotesList(contenedor, ctx) {
  const puedeGestionar = puedeGestionarLotes(ctx.perfil);
  contenedor.innerHTML = '<p class="rodeo-loading">Cargando lotes…</p>';

  let lotes;
  try {
    lotes = await listLotes(ctx.establecimientoActivoId);
  } catch (e) {
    contenedor.innerHTML = `<div class="rodeo-card"><p class="rodeo-error">Error al cargar lotes: ${escapeHtml(e.message)}</p></div>`;
    return;
  }

  const filas = lotes.map((l) => `
    <tr>
      <td>${escapeHtml(l.nombre)}</td>
      <td>${escapeHtml(l.notas ?? '—')}</td>
      <td class="rodeo-table-acciones">
        ${puedeGestionar ? `<a href="#animales/lotes/editar/${l.id}">Editar</a>` : ''}
        ${botonEnviarAPapelera('lote', l.id, { perfil: ctx.perfil })}
      </td>
    </tr>`).join('');

  contenedor.innerHTML = `
    <div class="rodeo-card">
      <div class="rodeo-card-header">
        <h2>Lotes</h2>
        <div style="display:flex;align-items:center;gap:10px">
          ${puedeGestionar ? '<a class="rodeo-btn" href="#animales/lotes/nuevo">+ Nuevo Lote</a>' : ''}
          <a href="#animales" class="rodeo-link-btn">← Pacientes</a>
        </div>
      </div>
      ${lotes.length === 0
        ? '<p>No hay lotes registrados todavía.</p>'
        : `<table class="rodeo-table">
             <thead><tr><th>Nombre</th><th>Notas</th><th></th></tr></thead>
             <tbody>${filas}</tbody>
           </table>`
      }
    </div>`;

  activarEnvioAPapelera(contenedor, {
    alEnviar: async (mensaje) => {
      await mountLotesList(contenedor, ctx);
      avisoOk(contenedor, mensaje);
    },
  });
}
