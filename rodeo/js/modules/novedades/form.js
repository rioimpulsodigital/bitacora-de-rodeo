import { escapeHtml } from '../../dashboard.js';
import { etiquetaPaciente } from '../../services/paciente-label.js';
import {
  getNovedad,
  listVisitasParaSelector,
  listAnimalesParaSelector,
  listLotesParaSelector,
  crearNovedad,
  actualizarNovedad,
  crearNovedadMulti,
  actualizarNovedadMulti,
  soportaMultiPaciente,
  getFotosFirmadas,
  eliminarNovedad,
  tiposDisponibles,
  tipoLabel,
} from './services.js';
import { montarSelectorPacientes } from './selector-pacientes.js';
import { pacientesDeNovedad, vinculadosFueraDelPool, validarSeleccion } from './seleccion.js';
import {
  bloquearSiEsAjeno, capturarContexto, contextoSigueVigente, MENSAJE_CONTEXTO_CAMBIO,
} from '../../services/contexto.js';
import { puedeAccederModulo, puedeEditarNovedad } from '../../services/permisos.js';

function fmtVisita(v) {
  if (!v) return '';
  const [y, m, d] = v.fecha.split('-');
  return `${d}/${m}/${y} — ${v.tipo ?? ''}`;
}

// `tipoInicial`: alta rápida desde el listado (p. ej. «Registrar robo» abre #novedades/nueva/robo).
export async function mountNovedadForm(contenedor, ctx, id, { tipoInicial = '' } = {}) {
  contenedor.innerHTML = '<p class="rodeo-loading">Cargando…</p>';
  const esEdicion = Boolean(id);
  const esAdmin = ctx.perfil.rol === 'ADMINISTRADOR';
  const puedeVerVisitas = puedeAccederModulo(ctx.perfil, 'visitas');
  const contextoAlMontar = capturarContexto(ctx); // BIT-70
  // BIT-19: una sola clave por formulario abierto; si el envío se repite (doble toque, reintento), la base devuelve la misma Novedad.
  const requestId = (globalThis.crypto?.randomUUID?.()) ?? null;

  try {
    const multi = await soportaMultiPaciente();
    const [novedad, visitas, animales, lotes] = await Promise.all([
      esEdicion ? getNovedad(id, { multi }) : Promise.resolve(null),
      puedeVerVisitas ? listVisitasParaSelector(ctx.establecimientoActivoId) : Promise.resolve([]),
      listAnimalesParaSelector(ctx.establecimientoActivoId),
      listLotesParaSelector(ctx.establecimientoActivoId),
    ]);

    if (esEdicion && !novedad) {
      contenedor.innerHTML =
        '<p class="rodeo-error">Novedad no encontrada o sin acceso.</p>' +
        '<p><a href="#novedades">← Volver al listado</a></p>';
      return;
    }

    if (esEdicion) {
      // BIT-70/F-02/F-03: no se edita una Novedad de otro establecimiento ni
      // se arma un formulario con una Novedad de A y relaciones de B.
      if (bloquearSiEsAjeno(contenedor, ctx, novedad.establecimiento_id, { entidad: 'Novedad', hrefVolver: '#novedades' })) return;
      // BIT-70/F-05: la ruta del formulario replica el gate de edición que ya
      // aplican el listado y el detalle (admin/profesional, o autor).
      if (!puedeEditarNovedad(ctx.perfil, novedad)) {
        contenedor.innerHTML =
          '<div class="rodeo-card"><p class="rodeo-error">No tenés permiso para editar esta Novedad.</p>' +
          '<a href="#novedades" class="rodeo-link-btn" style="margin-left:0">Volver al listado</a></div>';
        return;
      }
    }

    const tipoActual = novedad?.tipo ?? (multi && tiposDisponibles(multi).includes(tipoInicial) ? tipoInicial : '');
    const mostrarPrecip = tipoActual === 'clima';
    const vinculadosIniciales = multi ? pacientesDeNovedad(novedad) : [];
    const fueraDelPool = vinculadosFueraDelPool(animales, vinculadosIniciales);

    const opcionesTipo = tiposDisponibles(multi).map(
      (t) => `<option value="${t}" ${tipoActual === t ? 'selected' : ''}>${tipoLabel(t)}</option>`
    ).join('');

    const opcionesVisita = visitas
      .map(
        (v) =>
          `<option value="${v.id}" ${novedad?.visita_id === v.id ? 'selected' : ''}>${escapeHtml(fmtVisita(v))}</option>`
      )
      .join('');

    const opcionesAnimal = animales
      .map(
        (a) =>
          `<option value="${a.id}" ${novedad?.animal_id === a.id ? 'selected' : ''}>${escapeHtml(etiquetaPaciente(a))}</option>`
      )
      .join('');

    const opcionesLote = lotes
      .map(
        (l) =>
          `<option value="${l.id}" ${novedad?.lote_id === l.id ? 'selected' : ''}>${escapeHtml(l.nombre)}</option>`
      )
      .join('');

    const today = new Date().toISOString().split('T')[0];

    contenedor.innerHTML = `
      <div class="rodeo-card">
      <div class="rodeo-view-header">
        <h2>${esEdicion ? 'Editar Novedad' : 'Nueva Novedad'}</h2>
        <a href="#novedades" class="rodeo-btn">← Volver</a>
      </div>
      <form id="form-novedad" class="rodeo-form" novalidate>

        <label class="form-label">Fecha <span class="form-required">*</span></label>
        <input class="form-field" type="date" name="fecha" value="${novedad?.fecha ?? today}" required>

        <label class="form-label">Hora (opcional)</label>
        <input class="form-field" type="time" name="hora" value="${novedad?.hora ?? ''}">

        <label class="form-label">Tipo (opcional)</label>
        <select class="form-field" name="tipo" id="novedad-tipo">
          <option value="">— Sin tipo —</option>
          ${opcionesTipo}
        </select>

        <div id="campo-precipitacion" style="display:${mostrarPrecip ? '' : 'none'}">
          <label class="form-label">Lluvia (mm)</label>
          <input class="form-field" type="number" name="precipitacion_mm"
            value="${novedad?.precipitacion_mm ?? ''}" min="0" step="0.1" placeholder="Ej: 12.5">
        </div>

        <label class="form-label">Descripción <span class="form-required">*</span></label>
        <textarea class="form-field" name="descripcion" rows="4" required>${escapeHtml(novedad?.descripcion ?? '')}</textarea>

        ${puedeVerVisitas ? `<label class="form-label">Visita relacionada (opcional)</label>
        <select class="form-field" name="visita_id">
          <option value="">— Sin visita —</option>
          ${opcionesVisita}
        </select>` : ''}

        ${multi
          ? `<label class="form-label">Pacientes <span id="pacientes-requisito" class="form-required" style="display:${tipoActual === 'robo' ? '' : 'none'}">* al menos uno</span></label>
        <p class="form-hint" style="color:var(--color-text-muted,#888);font-size:.85rem;margin-top:0">Tocá los Pacientes involucrados. Sin selección, la Novedad es general del establecimiento.</p>
        <div id="selector-pacientes"></div>`
          : `<label class="form-label">Paciente Animal (opcional)</label>
        <select class="form-field" name="animal_id">
          <option value="">— Sin animal —</option>
          ${opcionesAnimal}
        </select>`}

        <label class="form-label">Lote (opcional)</label>
        <select class="form-field" name="lote_id">
          <option value="">— Sin lote —</option>
          ${opcionesLote}
        </select>

        <p class="form-hint" style="color:var(--color-text-muted,#888);font-size:.85rem">
          📎 Adjuntos fotográficos: disponibles en una próxima versión.
        </p>

        <div id="form-error" class="rodeo-error" style="display:none"></div>

        <div class="form-actions">
          <button type="submit" class="rodeo-btn rodeo-btn-primary">
            ${esEdicion ? 'Guardar cambios' : 'Crear novedad'}
          </button>
          ${esEdicion && esAdmin
            ? '<button type="button" id="btn-eliminar" class="rodeo-link-btn">Enviar a la Papelera</button>'
            : ''}
        </div>
      </form>
      </div>`;

    // BIT-19: selector visual multi-Paciente (solo con la base migrada).
    const selector = multi
      ? montarSelectorPacientes(document.getElementById('selector-pacientes'), {
          pacientes: animales,
          fuera: fueraDelPool,
          seleccionados: vinculadosIniciales.map((a) => a.id),
          getFotos: getFotosFirmadas,
        })
      : null;

    // Mostrar/ocultar precipitacion_mm según tipo
    document.getElementById('novedad-tipo').addEventListener('change', (e) => {
      document.getElementById('campo-precipitacion').style.display =
        e.target.value === 'clima' ? '' : 'none';
      const req = document.getElementById('pacientes-requisito');
      if (req) req.style.display = e.target.value === 'robo' ? '' : 'none';
    });

    // Enviar a la Papelera (solo ADMINISTRADOR; soft-delete server-side vía
    // soft_delete_novedad(), sin DELETE físico). Reversible desde la Papelera.
    const btnEliminar = document.getElementById('btn-eliminar');
    if (btnEliminar) {
      btnEliminar.addEventListener('click', async () => {
        if (
          !confirm(
            '¿Enviar esta novedad a la Papelera?\n\nDejará de verse en el listado, pero podrás restaurarla desde la Papelera.'
          )
        )
          return;
        btnEliminar.disabled = true;
        const errEl = document.getElementById('form-error');
        errEl.style.display = 'none';
        try {
          await eliminarNovedad(id);
          sessionStorage.setItem('_novedades_msg', 'Novedad enviada a la Papelera.');
          location.hash = '#novedades';
        } catch (err) {
          errEl.textContent = 'Error al eliminar: ' + err.message;
          errEl.style.display = '';
          btnEliminar.disabled = false;
        }
      });
    }

    // Submit
    document.getElementById('form-novedad').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const campos = Object.fromEntries(fd.entries());
      campos.establecimiento_id = ctx.establecimientoActivoId;
      if (!puedeVerVisitas) campos.visita_id = novedad?.visita_id ?? null;

      const errEl = document.getElementById('form-error');
      errEl.style.display = 'none';

      if (!contextoSigueVigente(ctx, contextoAlMontar)) {
        errEl.textContent = MENSAJE_CONTEXTO_CAMBIO;
        errEl.style.display = '';
        return;
      }

      if (!campos.fecha) {
        errEl.textContent = 'La fecha es obligatoria.';
        errEl.style.display = '';
        return;
      }
      if (!campos.descripcion?.trim()) {
        errEl.textContent = 'La descripción es obligatoria.';
        errEl.style.display = '';
        return;
      }

      // BIT-19: la misma regla vive en la base; acá solo se adelanta el mensaje.
      const seleccionados = selector ? selector.getSeleccion() : [];
      const errSel = selector ? validarSeleccion({ tipo: campos.tipo, seleccionados }) : null;
      if (errSel) {
        errEl.textContent = errSel;
        errEl.style.display = '';
        return;
      }

      const btn = e.target.querySelector('[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Guardando…';
      try {
        if (selector) {
          campos.descripcion = campos.descripcion.trim();
          if (esEdicion) await actualizarNovedadMulti(id, campos, seleccionados);
          else await crearNovedadMulti(campos, seleccionados, requestId);
        } else if (esEdicion) {
          await actualizarNovedad(id, campos);
        } else {
          await crearNovedad(campos);
        }
        location.hash = '#novedades';
      } catch (err) {
        errEl.textContent = 'Error al guardar: ' + err.message;
        errEl.style.display = '';
        btn.disabled = false;
        btn.textContent = esEdicion ? 'Guardar cambios' : 'Crear novedad';
      }
    });
  } catch (err) {
    contenedor.innerHTML = `<p class="rodeo-error">Error al cargar el formulario: ${escapeHtml(err.message)}</p>`;
  }
}
