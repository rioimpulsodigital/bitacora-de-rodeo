// Ficha de Paciente: estado confirmado e historial vinculado (BIT-38).

import { getAnimal, getHistorialPaciente, cambiarEstadoPaciente, getFotoUrlFirmada, trasladarPaciente } from './services.js';
import { estadoDe, etiquetaEstado, etiquetaAccion, sustentoInactivo, restauracionTrasFallecimiento } from './estado-model.js';
import { LABEL_ESPECIE, LABEL_SEXO, tituloPaciente } from './labels.js';
import { escapeHtml } from '../../dashboard.js';
import { puedeEditarPaciente, puedeAccederModulo } from '../../services/permisos.js';
import { botonEnviarAPapelera, activarEnvioAPapelera, guardarAvisoPendiente } from '../papelera/acciones.js';
import { bloquearSiEsAjeno, capturarContexto, contextoSigueVigente, MENSAJE_CONTEXTO_CAMBIO } from '../../services/contexto.js';
import { puedeGestionarLotes } from '../../services/permisos.js';

const NO_INFORMADO = 'No informado';

function campo(etiqueta, valor, { vacio = NO_INFORMADO } = {}) {
  const hayValor = valor !== null && valor !== undefined && String(valor).trim() !== '';
  return `
    <div class="rodeo-ficha-campo">
      <span class="form-label">${escapeHtml(etiqueta)}</span>
      <div class="${hayValor ? '' : 'rodeo-ficha-vacio'}">${escapeHtml(hayValor ? valor : vacio)}</div>
    </div>`;
}

function hoyLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function listaHistorial(titulo, filas, href, texto) {
  return `<section class="rodeo-ficha-campo"><h3>${escapeHtml(titulo)} (${filas.length})</h3>
    ${filas.length ? `<ul class="rodeo-historial-lista">${filas.map((f) => `<li>
      <a href="${href(f)}">${escapeHtml(texto(f))}</a></li>`).join('')}</ul>` : '<p class="rodeo-ficha-vacio">Sin registros vinculados.</p>'}
  </section>`;
}

function seccionEstado(animal, historial, novedades, puedeConfirmar) {
  const estado = estadoDe(animal);
  const restaurar = restauracionTrasFallecimiento(estado, historial, animal.establecimiento_actual_id);
  const opciones = [
    ...(estado.version === 0 ? ['<option value="verificar_presencia">Verificar vivo y presente</option>'] : []),
    ...(estado.presencia === 'robado' ? ['<option value="confirmar_retorno">Confirmar retorno</option>'] : []),
    ...(estado.version > 0 ? ['<option value="rectificar">Rectificar estado</option>'] : []),
  ].join('');
  return `<section class="rodeo-ficha-campo">
    <h3>Estado operativo</h3>
    <p><strong>${escapeHtml(etiquetaEstado(estado))}</strong> · Vital: ${escapeHtml(estado.vital)} · Presencia: ${escapeHtml(estado.presencia)}</p>
    ${estado.version > 0 ? `<p>Último cambio confirmado: ${escapeHtml(etiquetaAccion(estado.ultima_accion))} · efectivo ${escapeHtml(estado.fecha_efectiva)}</p>` : '<p class="rodeo-ficha-vacio">Sin confirmación registrada.</p>'}
    ${sustentoInactivo(estado, historial, novedades) ? '<p class="rodeo-error" role="status">La Novedad que sustentó este estado ya no lo respalda: fue retirada, desvinculada o cambió de tipo. El estado no cambió: revisalo y rectificalo si corresponde.</p>' : ''}
    ${puedeConfirmar ? `<form id="rodeo-estado-form" class="rodeo-estado-form">
      <label>Acción<select class="form-field" name="accion">${opciones}</select></label>
      <label data-solo-rectificar>Estado al rectificar<select class="form-field" name="rectificacion">
        <option value="vivo|presente">Vivo / presente</option>
        <option value="vivo|no_determinada">Vivo / presencia no determinada</option>
        <option value="desconocido|no_determinada">Por confirmar</option>
        ${restaurar ? `<option value="${escapeHtml(restaurar.vital)}|robado" data-desde="${escapeHtml(restaurar.fechaMinima)}">Volver a Robado (anterior al Fallecimiento)</option>` : ''}
      </select></label>
      <label>Fecha efectiva<input class="form-field" name="fecha" type="date" max="${hoyLocal()}" value="${hoyLocal()}" required></label>
      <label>Motivo<input class="form-field" name="motivo" maxlength="500" minlength="3" required placeholder="Qué se verificó o corrigió"></label>
      <button type="submit" class="rodeo-btn">Confirmar estado</button>
      <p class="rodeo-error" id="rodeo-estado-error" role="alert"></p>
    </form>` : ''}
    <h3>Cambios de estado (${historial.length})</h3>
    ${historial.length < estado.version ? '<p class="rodeo-hint">Solo se muestran los cambios registrados en establecimientos a los que tenés acceso.</p>' : ''}
    ${historial.length ? `<ul class="rodeo-historial-lista">${historial.map((h) => `<li>
      ${escapeHtml(etiquetaEstado({ vital: h.vital_anterior, presencia: h.presencia_anterior }))}
      → <strong>${escapeHtml(etiquetaEstado({ vital: h.vital_nuevo, presencia: h.presencia_nueva }))}</strong>
      · efectivo ${escapeHtml(h.fecha_efectiva)} · registrado ${escapeHtml(h.registrado_at)}
      · ${escapeHtml(h.perfiles?.nombre ?? `Usuario ${h.actor_id}`)}<br>
      ${escapeHtml(h.motivo)}${h.novedad_id ? ` · <a href="#novedades/ver/${h.novedad_id}">Novedad</a>` : ''}
    </li>`).join('')}</ul>` : estado.version === 0 ? '<p class="rodeo-ficha-vacio">Aún no hay cambios confirmados.</p>' : ''}
  </section>`;
}

export async function mountAnimalDetail(contenedor, ctx, id) {
  contenedor.innerHTML = '<p class="rodeo-loading">Cargando…</p>';
  const contextoAlMontar = capturarContexto(ctx);

  let animal;
  try {
    animal = await getAnimal(id);
  } catch (e) {
    contenedor.innerHTML = `<div class="rodeo-card"><p class="rodeo-error">No se pudo cargar el Paciente: ${escapeHtml(e.message)}</p><a href="#animales" class="rodeo-link-btn" style="margin-left:0">Volver al listado</a></div>`;
    return;
  }
  if (!animal) {
    contenedor.innerHTML = `<div class="rodeo-card"><p class="rodeo-error">Paciente no encontrado.</p><a href="#animales" class="rodeo-link-btn" style="margin-left:0">Volver al listado</a></div>`;
    return;
  }

  // BIT-70/F-02: un Paciente de otro establecimiento no se muestra desde el
  // contexto activo (ni siquiera para quien tiene acceso legítimo a ambos).
  if (bloquearSiEsAjeno(contenedor, ctx, animal.establecimiento_actual_id, { entidad: 'Paciente', hrefVolver: '#animales' })) return;

  let historial;
  try {
    historial = await getHistorialPaciente(animal.id);
  } catch (e) {
    contenedor.innerHTML = `<div class="rodeo-card"><p class="rodeo-error">No se pudo cargar el historial: ${escapeHtml(e.message)}</p><a href="#animales" class="rodeo-link-btn">Volver al listado</a></div>`;
    return;
  }
  if (!contextoSigueVigente(ctx, contextoAlMontar)) return;

  const puedeEditar = puedeEditarPaciente(ctx.perfil);
  // Mismo origen que el selector del header (ya filtrado por RLS): no se
  // agrega una consulta ni un join extra sobre `establecimientos`.
  const establecimiento = ctx.establecimientos.find((e) => e.id === animal.establecimiento_actual_id);
  const destinos = puedeGestionarLotes(ctx.perfil)
    ? ctx.establecimientos.filter((e) => e.id !== animal.establecimiento_actual_id)
    : [];

  contenedor.innerHTML = `
    <div class="rodeo-card rodeo-ficha">
      <div class="rodeo-card-header">
        <h2>${escapeHtml(tituloPaciente(animal))}</h2>
        <div class="nv-acciones-cabecera">
          ${puedeEditar ? `<a class="rodeo-btn" href="#animales/editar/${animal.id}">Editar</a>` : ''}
          ${botonEnviarAPapelera('paciente', animal.id, { perfil: ctx.perfil })}
        </div>
      </div>

      <div class="rodeo-ficha-foto" id="ficha-foto">
        ${animal.foto_path ? '<p class="rodeo-loading">Cargando fotografía…</p>' : '<p class="rodeo-ficha-vacio">Sin fotografía</p>'}
      </div>

      <div class="rodeo-ficha-grid">
        ${campo('Número de identificación', animal.numero_identificacion, { vacio: 'Sin identificación visible' })}
        ${campo('Nombre', animal.nombre)}
        ${campo('Especie', LABEL_ESPECIE[animal.especie] ?? animal.especie)}
        ${campo('Sexo', LABEL_SEXO[animal.sexo] ?? animal.sexo)}
        ${campo('Pelaje', animal.pelaje)}
        ${campo('Edad aproximada', animal.edad_aproximada_anios !== null && animal.edad_aproximada_anios !== undefined
          ? `${animal.edad_aproximada_anios} ${animal.edad_aproximada_anios === 1 ? 'año' : 'años'}`
          : null, { vacio: 'No informada' })}
        ${campo('Fecha de nacimiento', animal.fecha_nacimiento)}
        ${campo('Establecimiento actual', establecimiento?.nombre)}
        ${campo('Tutor Responsable', animal.personas?.nombre)}
      </div>
      ${animal.notas ? `<div class="rodeo-ficha-campo"><span class="form-label">Notas</span><div style="white-space:pre-wrap">${escapeHtml(animal.notas)}</div></div>` : ''}

      ${seccionEstado(animal, historial.estados, historial.novedades, puedeEditar)}
      ${listaHistorial('Novedades', historial.novedades,
        (n) => `#novedades/ver/${n.id}`, (n) => `${n.fecha} · ${n.tipo} · ${n.descripcion}`)}
      ${puedeAccederModulo(ctx.perfil, 'atenciones') ? listaHistorial('Atenciones Clínicas', historial.atenciones,
        (a) => `#atenciones/ver/${a.id}`, (a) => `${a.fecha} · ${a.motivo}`) : ''}
      ${puedeAccederModulo(ctx.perfil, 'observaciones') ? listaHistorial('Observaciones de Campo', historial.observaciones,
        (o) => `#observaciones/ver/${o.id}`, (o) => `${o.created_at} · ${o.descripcion}`) : ''}

      ${destinos.length ? `<div class="rodeo-ficha-campo" style="margin-top:16px">
        <label class="form-label" for="rodeo-traslado-destino">Trasladar a otro establecimiento</label>
        <select class="form-field" id="rodeo-traslado-destino">
          <option value="">Seleccionar destino…</option>
          ${destinos.map((e) => `<option value="${e.id}">${escapeHtml(e.nombre)}</option>`).join('')}
        </select>
        <p class="rodeo-hint">Se cierra el Lote activo. El Tutor se conserva si ya está vinculado al destino.</p>
        <button type="button" class="rodeo-btn" id="rodeo-trasladar-paciente">Trasladar Paciente</button>
        <div class="rodeo-error" id="rodeo-traslado-error"></div>
      </div>` : ''}

      <div class="rodeo-form-acciones" style="margin-top:16px">
        <a href="#animales" class="rodeo-link-btn" style="margin-left:0">Volver al listado</a>
      </div>
    </div>`;
  activarEnvioAPapelera(contenedor, {
    alEnviar: (mensaje) => {
      guardarAvisoPendiente(mensaje);
      location.hash = '#animales';
    },
  });

  const estadoForm = contenedor.querySelector('#rodeo-estado-form');
  if (estadoForm) {
    const selectorAccion = estadoForm.querySelector('select[name="accion"]');
    const campoRectificar = estadoForm.querySelector('[data-solo-rectificar]');
    const selectorRectificar = estadoForm.querySelector('select[name="rectificacion"]');
    const campoFecha = estadoForm.querySelector('input[name="fecha"]');
    const alternar = () => {
      campoRectificar.hidden = selectorAccion.value !== 'rectificar';
      // Volver a Robado no puede fecharse antes del Fallecimiento que se rectifica.
      campoFecha.min = campoRectificar.hidden ? '' : selectorRectificar.selectedOptions[0]?.dataset.desde ?? '';
    };
    selectorAccion.addEventListener('change', alternar);
    selectorRectificar.addEventListener('change', alternar);
    alternar();
  }
  estadoForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorEl = estadoForm.querySelector('#rodeo-estado-error');
    errorEl.textContent = '';
    if (!contextoSigueVigente(ctx, contextoAlMontar)) {
      errorEl.textContent = MENSAJE_CONTEXTO_CAMBIO;
      return;
    }
    const datos = new FormData(estadoForm);
    const accion = datos.get('accion');
    const [vital, presencia] = accion === 'rectificar'
      ? String(datos.get('rectificacion')).split('|')
      : ['vivo', 'presente'];
    if (!window.confirm(`¿Registrar ${accion.replaceAll('_', ' ')} para este Paciente?`)) return;
    const boton = estadoForm.querySelector('button[type="submit"]');
    boton.disabled = true;
    try {
      await cambiarEstadoPaciente({
        animalId: animal.id,
        establecimientoId: animal.establecimiento_actual_id,
        accion, vital, presencia,
        fechaEfectiva: datos.get('fecha'),
        motivo: String(datos.get('motivo')).trim(),
        versionEsperada: estadoDe(animal).version,
      });
      if (contextoSigueVigente(ctx, contextoAlMontar)) mountAnimalDetail(contenedor, ctx, animal.id);
    } catch (e) {
      errorEl.textContent = e.message;
      boton.disabled = false;
    }
  });

  if (destinos.length) {
    const boton = document.getElementById('rodeo-trasladar-paciente');
    const selector = document.getElementById('rodeo-traslado-destino');
    const errorEl = document.getElementById('rodeo-traslado-error');
    boton.addEventListener('click', async () => {
      errorEl.textContent = '';
      if (!contextoSigueVigente(ctx, contextoAlMontar)) {
        errorEl.textContent = MENSAJE_CONTEXTO_CAMBIO;
        return;
      }
      const destino = destinos.find((e) => e.id === selector.value);
      if (!destino) { errorEl.textContent = 'Elegí un destino.'; return; }
      if (!window.confirm(`¿Trasladar este Paciente a ${destino.nombre}? Se cerrará su Lote activo.`)) return;
      boton.disabled = true;
      boton.textContent = 'Trasladando…';
      try {
        await trasladarPaciente(animal, destino.id);
        contenedor.innerHTML = `<div class="rodeo-card"><p>Paciente trasladado a ${escapeHtml(destino.nombre)}.</p><p>Seleccioná el establecimiento destino en el encabezado para verlo.</p><a href="#animales" class="rodeo-link-btn">Volver al listado</a></div>`;
      } catch (err) {
        errorEl.textContent = 'No se pudo trasladar: ' + err.message;
        boton.disabled = false;
        boton.textContent = 'Trasladar Paciente';
      }
    });
  }

  // La foto se resuelve DESPUÉS de dibujar la ficha: si Storage tarda o
  // falla, el resto de los datos ya está visible.
  if (animal.foto_path) {
    const fotoEl = document.getElementById('ficha-foto');
    const url = await getFotoUrlFirmada(animal.foto_path);
    if (!fotoEl.isConnected) return; // el usuario ya navegó a otra vista
    if (!url) {
      fotoEl.innerHTML = '<p class="rodeo-error">No se pudo cargar la fotografía.</p>';
      return;
    }
    const img = document.createElement('img');
    img.className = 'rodeo-ficha-img';
    img.alt = `Fotografía de ${tituloPaciente(animal)}`;
    img.addEventListener('error', () => {
      fotoEl.innerHTML = '<p class="rodeo-error">No se pudo cargar la fotografía.</p>';
    });
    img.src = url;
    fotoEl.replaceChildren(img);
  }
}
