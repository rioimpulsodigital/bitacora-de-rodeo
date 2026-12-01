// BIT-19 — Selector visual multi-Paciente (mobile-first): tarjetas con foto principal + identificación disponible,
// selección por toque y contador. Reutilizable por otros módulos (patrón pedido por la tarea); no conoce Novedades.
import { escapeHtml } from '../../dashboard.js';
import { etiquetaPaciente } from '../../services/paciente-label.js';
import { filtrarPacientes, alternar, detalleSecundario, MAX_PACIENTES } from './seleccion.js';

const FOTOS_POR_TANDA = 60; // se firman solo las fotos de las tarjetas visibles

/**
 * @param {HTMLElement} host            contenedor donde se dibuja el selector
 * @param {object}      opts
 * @param {Array}       opts.pacientes      Pacientes seleccionables (del establecimiento activo)
 * @param {Array}       opts.fuera          vinculados de antes que hoy no están en el establecimiento (se pueden quitar, no re-agregar)
 * @param {string[]}    opts.seleccionados  ids elegidos, en orden
 * @param {Function}    opts.getFotos       async (paths[]) => { path: signedUrl }
 * @param {Function}    [opts.onChange]     (seleccion: string[]) => void
 * @returns {{ getSeleccion: () => string[], setSeleccion: (ids: string[]) => void }}
 */
export function montarSelectorPacientes(host, { pacientes, fuera = [], seleccionados = [], getFotos, onChange = () => {} }) {
  let seleccion = [...seleccionados];
  let texto = '';
  const fotos = new Map(); // path -> url firmada
  const porId = new Map([...pacientes, ...fuera].map((a) => [a.id, a]));

  host.innerHTML = `
    <div class="nv-sel">
      <div class="nv-sel-barra">
        <input class="form-field nv-sel-buscar" type="search" placeholder="Buscar por nombre, ID, sexo o pelaje" aria-label="Buscar Paciente" autocomplete="off">
        <span class="nv-sel-contador" role="status" aria-live="polite"></span>
      </div>
      <div class="nv-sel-fuera" hidden></div>
      <div class="nv-sel-error" role="alert" hidden></div>
      <div class="nv-sel-grid" role="group" aria-label="Pacientes del establecimiento"></div>
      <div class="nv-sel-acciones"><button type="button" class="rodeo-link-btn nv-sel-limpiar" style="margin-left:0">Quitar todos</button></div>
    </div>`;

  const $ = (sel) => host.querySelector(sel);
  const grid = $('.nv-sel-grid');

  function pintarContador() {
    const n = seleccion.length;
    $('.nv-sel-contador').textContent = n === 0 ? 'Ninguno seleccionado' : n === 1 ? '1 seleccionado' : `${n} seleccionados`;
    $('.nv-sel-limpiar').hidden = n === 0;
  }

  function pintarFuera() {
    const el = $('.nv-sel-fuera');
    const ids = seleccion.filter((id) => fuera.some((a) => a.id === id));
    el.hidden = ids.length === 0;
    el.innerHTML = ids.length === 0 ? '' : `
      <p class="form-hint">Vinculados antes y hoy en otro establecimiento (se conservan salvo que los quites):</p>
      ${ids.map((id) => `<button type="button" class="nv-chip" data-quitar="${escapeHtml(id)}">${escapeHtml(etiquetaPaciente(porId.get(id)))} ✕</button>`).join('')}`;
  }

  function tarjeta(a) {
    const activo = seleccion.includes(a.id);
    const url = a.foto_path ? fotos.get(a.foto_path) : null;
    const detalle = detalleSecundario(a);
    return `<button type="button" class="nv-paciente${activo ? ' nv-paciente-activo' : ''}" data-id="${escapeHtml(a.id)}" aria-pressed="${activo}">
      <span class="nv-paciente-foto">${url ? `<img src="${escapeHtml(url)}" alt="" loading="lazy">` : '<span class="nv-paciente-sinfoto" aria-hidden="true">🐴</span>'}${activo ? '<span class="nv-paciente-check" aria-hidden="true">✓</span>' : ''}</span>
      <span class="nv-paciente-nombre">${escapeHtml(etiquetaPaciente(a))}</span>
      ${detalle ? `<span class="nv-paciente-detalle">${escapeHtml(detalle)}</span>` : ''}
    </button>`;
  }

  async function cargarFotos(lista) {
    const faltan = lista.slice(0, FOTOS_POR_TANDA).map((a) => a.foto_path).filter((p) => p && !fotos.has(p));
    if (!faltan.length) return;
    const nuevas = await getFotos(faltan);
    let hubo = false;
    for (const [p, u] of Object.entries(nuevas)) { fotos.set(p, u); hubo = true; }
    if (hubo) pintarGrid(false);
  }

  function pintarGrid(pedirFotos = true) {
    const visibles = filtrarPacientes(pacientes, texto, etiquetaPaciente);
    grid.innerHTML = visibles.length
      ? visibles.map(tarjeta).join('')
      : `<p class="rodeo-empty">${pacientes.length ? 'Ningún Paciente coincide con la búsqueda.' : 'Este establecimiento no tiene Pacientes cargados.'}</p>`;
    pintarContador();
    pintarFuera();
    if (pedirFotos) cargarFotos(visibles);
  }

  function mostrarError(msg) {
    const el = $('.nv-sel-error');
    el.hidden = !msg;
    el.textContent = msg ?? '';
  }

  function cambiar(nueva) {
    seleccion = nueva;
    pintarGrid(false);
    onChange([...seleccion]);
  }

  grid.addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    const r = alternar(seleccion, b.dataset.id, { max: MAX_PACIENTES });
    mostrarError(r.error);
    if (!r.error) cambiar(r.seleccion);
  });
  host.addEventListener('click', (e) => {
    const q = e.target.closest('[data-quitar]');
    if (q) { mostrarError(null); cambiar(seleccion.filter((id) => id !== q.dataset.quitar)); }
  });
  $('.nv-sel-limpiar').addEventListener('click', () => { mostrarError(null); cambiar([]); });
  $('.nv-sel-buscar').addEventListener('input', (e) => { texto = e.target.value; pintarGrid(true); });

  pintarGrid(true);
  return {
    getSeleccion: () => [...seleccion],
    setSeleccion: (ids) => cambiar([...ids]),
  };
}
