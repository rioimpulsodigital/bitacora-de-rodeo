import {
  listNovedadesPapelera, restaurarNovedad, eliminarNovedadDefinitivamente,
  listJornadasPapelera, restaurarJornada, eliminarJornadaDefinitivamente,
  listPacientesPapelera, restaurarPaciente, eliminarPacienteDefinitivamente,
  listLotesPapelera, restaurarLote, eliminarLoteDefinitivamente,
  listVisitasPapelera, restaurarVisita, eliminarVisitaDefinitivamente,
  listObservacionesPapelera, restaurarObservacion, eliminarObservacionDefinitivamente,
} from './services.js';
import { textoBloqueos, tieneBloqueos, avisoFoto } from './modelo.js';
import { escapeHtml } from '../../dashboard.js';

function fmtFecha(iso) {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function fmtHora(t) {
  return t ? t.slice(0, 5) : '—';
}

function fmtFechaHora(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
}

function truncar(s, max = 60) {
  if (!s) return '—';
  return s.length > max ? s.slice(0, max) + '…' : s;
}

const LABEL_TIPO = {
  clima: 'Clima', infraestructura: 'Infraestructura', movimiento: 'Movimiento',
  productivo: 'Productivo', trabajo: 'Trabajo', otro: 'Otro',
};

const LABEL_ESPECIE = { equino: 'Equino', bovino: 'Bovino', ovino: 'Ovino', porcino: 'Porcino', canino: 'Canino', felino: 'Felino', otro: 'Otro' };

// Botones de una fila. Si el servidor informa dependencias que impiden el borrado definitivo, el botón queda
// deshabilitado con el motivo a la vista (no solo en un tooltip: en el celular no hay hover).
function accionesFila(entidad, id, { bloqueos = null, datos = '' } = {}) {
  const bloqueado = tieneBloqueos(bloqueos);
  const eliminar = bloqueado
    ? `<button type="button" class="rodeo-btn-danger" disabled title="${escapeHtml(textoBloqueos(bloqueos))}">Eliminar definitivamente</button>
       <small class="papelera-bloqueo">No se puede eliminar: tiene ${escapeHtml(textoBloqueos(bloqueos))}.</small>`
    : `<button type="button" class="rodeo-btn-danger papelera-eliminar" data-entidad="${entidad}" data-id="${id}" ${datos}>Eliminar definitivamente</button>`;
  return `<td class="rodeo-table-acciones">
    <button type="button" class="rodeo-link-btn papelera-restaurar" data-entidad="${entidad}" data-id="${id}">Restaurar</button>
    ${eliminar}
  </td>`;
}

// Cada sección recibe el resultado de Promise.allSettled: si una entidad falla (p. ej. una función todavía no
// aplicada), las demás secciones siguen operativas.
function seccion({ titulo, vacio, res, cabeceras, fila, ayuda = '' }) {
  const t = `<h3 style="margin:24px 0 8px">${titulo}</h3>${ayuda}`;
  if (res.status === 'rejected') {
    return `${t}<p class="rodeo-error">Error al cargar la Papelera de ${escapeHtml(titulo.replace(/^\S+\s/, '').toLowerCase())}: ${escapeHtml(res.reason?.message ?? String(res.reason))}</p>`;
  }
  const items = res.value;
  if (items.length === 0) return `${t}<p class="rodeo-empty">${vacio}</p>`;
  return `${t}<div class="rodeo-table-wrapper"><table class="rodeo-table">
    <thead><tr>${cabeceras.map((c) => `<th>${c}</th>`).join('')}<th></th></tr></thead>
    <tbody>${items.map(fila).join('')}</tbody></table></div>`;
}

const SECCIONES = [
  (res) => seccion({
    titulo: '📰 Novedades', vacio: 'No hay novedades en la Papelera.', res,
    cabeceras: ['Fecha', 'Tipo', 'Descripción', 'Paciente / Lote', 'Eliminada', 'Eliminada por', 'Adjuntos'],
    fila: (n) => `<tr>
      <td>${fmtFecha(n.fecha)}</td>
      <td>${escapeHtml(LABEL_TIPO[n.tipo] ?? n.tipo ?? '—')}</td>
      <td>${escapeHtml(truncar(n.descripcion))}</td>
      <td>${escapeHtml(n.animal_nombre ? n.animal_nombre : n.lote_nombre ? `Lote: ${n.lote_nombre}` : '—')}</td>
      <td>${fmtFechaHora(n.deleted_at)}</td>
      <td>${escapeHtml(n.deleted_by_nombre ?? '—')}</td>
      <td>${n.adjuntos_count > 0 ? n.adjuntos_count : '—'}</td>
      ${accionesFila('novedad', n.id, { datos: `data-adjuntos="${n.adjuntos_count}"` })}
    </tr>`,
  }),
  (res) => seccion({
    titulo: '🐴 Pacientes (incluye Catastro Equino)', vacio: 'No hay pacientes en la Papelera.', res,
    ayuda: '<p class="rodeo-hint">Un paciente con atenciones clínicas, novedades, observaciones o historial de estado no puede enviarse a la Papelera. Para eliminarlo definitivamente no debe tener ningún registro relacionado, ni siquiera en la Papelera.</p>',
    cabeceras: ['Paciente', 'Especie', 'Tutor', 'Lotes', 'Eliminado', 'Eliminado por'],
    fila: (p) => `<tr>
      <td>${escapeHtml(p.nombre?.trim() || p.numero_identificacion || 'Sin nombre')}${p.nombre?.trim() && p.numero_identificacion ? `<div class="rodeo-celda-secundaria">ID: ${escapeHtml(p.numero_identificacion)}</div>` : ''}</td>
      <td>${escapeHtml(LABEL_ESPECIE[p.especie] ?? p.especie ?? '—')}</td>
      <td>${escapeHtml(p.tutor_nombre ?? '—')}</td>
      <td>${p.membresias > 0 ? p.membresias : '—'}</td>
      <td>${fmtFechaHora(p.deleted_at)}</td>
      <td>${escapeHtml(p.deleted_by_nombre ?? '—')}</td>
      ${accionesFila('paciente', p.id, { bloqueos: p.bloqueos, datos: `data-membresias="${p.membresias}"` })}
    </tr>`,
  }),
  (res) => seccion({
    titulo: '📦 Lotes', vacio: 'No hay lotes en la Papelera.', res,
    cabeceras: ['Nombre', 'Notas', 'Eliminado', 'Eliminado por'],
    fila: (l) => `<tr>
      <td>${escapeHtml(l.nombre)}</td>
      <td>${escapeHtml(truncar(l.notas))}</td>
      <td>${fmtFechaHora(l.deleted_at)}</td>
      <td>${escapeHtml(l.deleted_by_nombre ?? '—')}</td>
      ${accionesFila('lote', l.id, { bloqueos: l.bloqueos })}
    </tr>`,
  }),
  (res) => seccion({
    titulo: '📋 Visitas', vacio: 'No hay visitas en la Papelera.', res,
    cabeceras: ['Fecha', 'Tipo', 'Estado', 'Eliminada', 'Eliminada por'],
    fila: (v) => `<tr>
      <td>${fmtFecha(v.fecha)}</td>
      <td>${escapeHtml(v.tipo ?? '—')}</td>
      <td>${escapeHtml(v.estado ?? '—')}</td>
      <td>${fmtFechaHora(v.deleted_at)}</td>
      <td>${escapeHtml(v.deleted_by_nombre ?? '—')}</td>
      ${accionesFila('visita', v.id, { bloqueos: v.bloqueos })}
    </tr>`,
  }),
  (res) => seccion({
    titulo: '🔎 Observaciones de Campo', vacio: 'No hay observaciones en la Papelera.', res,
    cabeceras: ['Creada', 'Descripción', 'Eliminada', 'Eliminada por'],
    fila: (o) => `<tr>
      <td>${fmtFechaHora(o.creada)}</td>
      <td>${escapeHtml(truncar(o.descripcion, 90))}</td>
      <td>${fmtFechaHora(o.deleted_at)}</td>
      <td>${escapeHtml(o.deleted_by_nombre ?? '—')}</td>
      ${accionesFila('observacion', o.id)}
    </tr>`,
  }),
  (res) => seccion({
    titulo: '🕒 Jornadas', vacio: 'No hay jornadas en la Papelera.', res,
    ayuda: '<p class="rodeo-hint">Las jornadas son personales (no pertenecen a un establecimiento): acá se ven las eliminadas de todos los profesionales.</p>',
    cabeceras: ['Fecha', 'Llegada', 'Salida', 'Profesional', 'Notas', 'Eliminada', 'Eliminada por', 'Visitas'],
    fila: (j) => {
      const conVisitas = j.visitas_count > 0;
      return `<tr>
      <td>${fmtFecha(j.fecha)}</td>
      <td>${fmtHora(j.hora_llegada)}</td>
      <td>${fmtHora(j.hora_salida)}</td>
      <td>${escapeHtml(j.profesional_nombre ?? '—')}</td>
      <td>${escapeHtml(truncar(j.notas))}</td>
      <td>${fmtFechaHora(j.deleted_at)}</td>
      <td>${escapeHtml(j.deleted_by_nombre ?? '—')}</td>
      <td>${conVisitas ? `${j.visitas_count} <small>(bloquea la eliminación definitiva)</small>` : '—'}</td>
      ${accionesFila('jornada', j.id, { bloqueos: conVisitas ? { visitas: j.visitas_count } : null })}
    </tr>`;
    },
  }),
];

const DEFINITIVA = '⚠️ ELIMINAR DEFINITIVAMENTE\n\nEsta acción es IRREVERSIBLE: el registro se borrará para siempre y no podrá recuperarse.';

const ENTIDADES = {
  novedad: {
    restaurar: (btn) => restaurarNovedad(btn.dataset.id),
    eliminar: (btn) => eliminarNovedadDefinitivamente(btn.dataset.id, Number(btn.dataset.adjuntos) > 0),
    mensajeEliminar: (btn) => {
      const adjuntos = Number(btn.dataset.adjuntos) || 0;
      return `${DEFINITIVA}${adjuntos > 0 ? `\n\nAdemás se eliminarán ${adjuntos} adjunto(s) asociado(s) a esta novedad.` : ''}\n\n¿Confirmás que querés eliminarla definitivamente?`;
    },
    confirmarRestaurar: '¿Restaurar esta novedad?\n\nVolverá a verse en el listado de Novedades.',
    okRestaurada: 'Novedad restaurada.',
    okEliminada: 'Novedad eliminada definitivamente.',
  },
  paciente: {
    restaurar: (btn) => restaurarPaciente(btn.dataset.id),
    eliminar: (btn) => eliminarPacienteDefinitivamente(btn.dataset.id, Number(btn.dataset.membresias) > 0),
    mensajeEliminar: (btn) => {
      const m = Number(btn.dataset.membresias) || 0;
      return `${DEFINITIVA}${m > 0 ? `\n\nTambién se eliminarán ${m} asignación(es) a lotes de este paciente.` : ''}\n\n¿Confirmás que querés eliminarlo definitivamente?`;
    },
    confirmarRestaurar: '¿Restaurar este paciente?\n\nVolverá a verse en Pacientes y a poder usarse en nuevos registros.',
    okRestaurada: 'Paciente restaurado.',
    okEliminada: 'Paciente eliminado definitivamente.',
  },
  lote: {
    restaurar: (btn) => restaurarLote(btn.dataset.id),
    eliminar: (btn) => eliminarLoteDefinitivamente(btn.dataset.id),
    mensajeEliminar: () => `${DEFINITIVA}\n\n¿Confirmás que querés eliminarlo definitivamente?`,
    confirmarRestaurar: '¿Restaurar este lote?\n\nVolverá a verse en Lotes.',
    okRestaurada: 'Lote restaurado.',
    okEliminada: 'Lote eliminado definitivamente.',
  },
  visita: {
    restaurar: (btn) => restaurarVisita(btn.dataset.id),
    eliminar: (btn) => eliminarVisitaDefinitivamente(btn.dataset.id),
    mensajeEliminar: () => `${DEFINITIVA}\n\n¿Confirmás que querés eliminarla definitivamente?`,
    confirmarRestaurar: '¿Restaurar esta visita?\n\nVolverá a verse en Visitas.',
    okRestaurada: 'Visita restaurada.',
    okEliminada: 'Visita eliminada definitivamente.',
  },
  observacion: {
    restaurar: (btn) => restaurarObservacion(btn.dataset.id),
    eliminar: (btn) => eliminarObservacionDefinitivamente(btn.dataset.id),
    mensajeEliminar: () => `${DEFINITIVA}\n\n¿Confirmás que querés eliminarla definitivamente?`,
    confirmarRestaurar: '¿Restaurar esta observación?\n\nVolverá a verse en Observaciones.',
    okRestaurada: 'Observación restaurada.',
    okEliminada: 'Observación eliminada definitivamente.',
  },
  jornada: {
    restaurar: (btn) => restaurarJornada(btn.dataset.id),
    eliminar: (btn) => eliminarJornadaDefinitivamente(btn.dataset.id),
    mensajeEliminar: () => `${DEFINITIVA}\n\n¿Confirmás que querés eliminarla definitivamente?`,
    confirmarRestaurar: '¿Restaurar esta jornada?\n\nVolverá a verse en el listado de Jornadas de su profesional.',
    okRestaurada: 'Jornada restaurada.',
    okEliminada: 'Jornada eliminada definitivamente.',
  },
};

export async function mountPapelera(contenedor, ctx, mensajeInicial = '') {
  // La restricción real es server-side (cada función valida rol y perfil activo); esto solo evita mostrar una
  // pantalla que igual fallaría.
  if (ctx.perfil.rol !== 'ADMINISTRADOR') {
    contenedor.innerHTML = '<div class="rodeo-card"><p class="rodeo-error">Solo un ADMINISTRADOR puede ver la Papelera.</p></div>';
    return;
  }

  contenedor.innerHTML = '<p class="rodeo-loading">Cargando papelera…</p>';

  const est = ctx.establecimientoActivoId;
  const resultados = await Promise.allSettled([
    listNovedadesPapelera(est),
    listPacientesPapelera(est),
    listLotesPapelera(est),
    listVisitasPapelera(est),
    listObservacionesPapelera(est),
    listJornadasPapelera(),
  ]);

  contenedor.innerHTML = `
    <div class="rodeo-card">
      <div class="rodeo-view-header"><h2>🗑️ Papelera</h2></div>
      <p class="rodeo-hint">Lo que se envía a la Papelera se puede restaurar. "Eliminar definitivamente" no se puede deshacer. Se muestra lo del establecimiento activo.</p>
      <div id="papelera-msg">${mensajeInicial ? `<div class="rodeo-msg-ok" role="status">${escapeHtml(mensajeInicial)}</div>` : ''}</div>
      <div id="papelera-error" class="rodeo-error" role="alert" style="display:none"></div>
      ${SECCIONES.map((s, i) => s(resultados[i])).join('')}
    </div>`;

  const errEl = document.getElementById('papelera-error');
  const mostrarError = (msg) => { errEl.textContent = msg; errEl.style.display = ''; };

  contenedor.querySelectorAll('.papelera-restaurar').forEach((btn) => {
    const ent = ENTIDADES[btn.dataset.entidad];
    btn.addEventListener('click', async () => {
      if (!confirm(ent.confirmarRestaurar)) return;
      btn.disabled = true;
      errEl.style.display = 'none';
      try {
        await ent.restaurar(btn);
        mountPapelera(contenedor, ctx, ent.okRestaurada);
      } catch (e) {
        mostrarError('Error al restaurar: ' + e.message);
        btn.disabled = false;
      }
    });
  });

  contenedor.querySelectorAll('.papelera-eliminar').forEach((btn) => {
    const ent = ENTIDADES[btn.dataset.entidad];
    btn.addEventListener('click', async () => {
      if (!confirm(ent.mensajeEliminar(btn))) return;
      btn.disabled = true;
      errEl.style.display = 'none';
      try {
        const resultado = await ent.eliminar(btn);
        mountPapelera(contenedor, ctx, ent.okEliminada + (typeof resultado === 'string' ? avisoFoto(resultado) : ''));
      } catch (e) {
        mostrarError('Error al eliminar definitivamente: ' + e.message);
        btn.disabled = false;
      }
    });
  });
}
