// BIT-72 — Pantalla del Informe de Sustracción de Equinos. Una sola ruta
// (#informes/robo/<novedad>) para las dos entradas (Novedad e Informes).
//
// Datos del denunciante, complementarios, fotos y PDF viven SOLO en memoria: no se
// guardan en el servidor ni en el navegador, no van en la URL ni en la consola, y se
// liberan al salir de la pantalla.

import { escapeHtml } from '../../../dashboard.js';
import { etiquetaPaciente } from '../../../services/paciente-label.js';
import { hoyLocal, diaLocalDe } from '../../../services/fecha-argentina.js';
import { puedeGenerarInformeFormal } from '../../../services/permisos.js';
import {
  construirModelo, datosIniciales, validarDatos, motivoNoElegible, vinculosOrdenados,
  firmaOrigen, formatearFecha, nombreArchivo, LIMITES,
} from './modelo.js';
import { maquetar } from './maquetacion.js';
import { cargarJsPDF, crearMedidor, generarPDF } from './pdf.js';
import { paginaSVG } from './vista-previa.js';
import { cargarFotos } from './fotos.js';
import { listarRobos, obtenerRobo, listarFirmantes, registrarEmision, getFotosFirmadas, mensajeDeError } from './services.js';

const volver = (href, texto) => `<a href="${href}" class="rodeo-link-btn" style="margin-left:0">${texto}</a>`;
const aviso = (contenedor, mensaje, href = '#informes', texto = 'Volver a Informes') => {
  contenedor.innerHTML = `<div class="rodeo-card"><p class="rodeo-error" role="alert">${escapeHtml(mensaje)}</p>${volver(href, texto)}</div>`;
};
const nombreEstablecimiento = (ctx, id) => ctx.establecimientos.find((e) => e.id === id)?.nombre ?? '';

export async function mountSeleccionRobo(contenedor, ctx) {
  if (!puedeGenerarInformeFormal(ctx.perfil)) return aviso(contenedor, 'Tu rol no genera informes formales.');
  const ruta = location.hash;
  contenedor.innerHTML = '<p class="rodeo-loading">Cargando…</p>';
  let robos;
  try {
    robos = await listarRobos();
  } catch (e) {
    if (location.hash === ruta) aviso(contenedor, mensajeDeError(e));
    return;
  }
  if (location.hash !== ruta) return;
  const filas = robos.map((n) => {
    const cantidad = n.novedades_animales?.length ?? 0;
    return `<li class="ir-item">
      <div><strong>${escapeHtml(formatearFecha(n.fecha))}</strong> · ${escapeHtml(nombreEstablecimiento(ctx, n.establecimiento_id))}
        <div class="rodeo-hint">${cantidad} ${cantidad === 1 ? 'Paciente' : 'Pacientes'} — ${escapeHtml((n.descripcion ?? '').slice(0, 120))}</div></div>
      ${cantidad ? `<a class="rodeo-btn" href="#informes/robo/${escapeHtml(n.id)}">Crear informe</a>` : '<span class="rodeo-hint">Sin Pacientes vinculados</span>'}
    </li>`;
  }).join('');
  contenedor.innerHTML = `
    <div class="rodeo-card">
      <h2>Informe de sustracción de equinos</h2>
      <p class="rodeo-hint">Elegí el Robo ya registrado. No hace falta volver a cargar el hecho ni los Pacientes.</p>
      ${robos.length ? `<ul class="ir-lista">${filas}</ul>` : '<p>No hay Novedades de Robo disponibles.</p>'}
      <div class="rodeo-form-acciones">${volver('#informes', 'Volver a Informes')}</div>
    </div>`;
}

export async function mountInformeRobo(contenedor, ctx, novedadId) {
  if (!puedeGenerarInformeFormal(ctx.perfil)) return aviso(contenedor, 'Tu rol no genera informes formales.');

  const rutaPropia = `#informes/robo/${novedadId}`;
  let vivo = true;
  let estado = null;
  const liberar = () => {
    vivo = false;
    estado = null;
    window.removeEventListener('hashchange', alCambiarRuta);
    window.removeEventListener('pagehide', alOcultar);
  };
  function alCambiarRuta() { if (location.hash !== rutaPropia) liberar(); }
  // Si la página se va a la caché de ida y vuelta, no deben quedar datos en pantalla.
  function alOcultar() { contenedor.innerHTML = ''; liberar(); }
  window.addEventListener('hashchange', alCambiarRuta);
  window.addEventListener('pagehide', alOcultar);

  contenedor.innerHTML = '<p class="rodeo-loading" role="status">Preparando el informe…</p>';

  async function leerOrigen() {
    const novedad = await obtenerRobo(novedadId);
    const motivo = motivoNoElegible(novedad);
    if (motivo) throw Object.assign(new Error(motivo), { motivo });
    const establecimiento = nombreEstablecimiento(ctx, novedad.establecimiento_id);
    if (!establecimiento) throw Object.assign(new Error(), { motivo: 'No tenés acceso al establecimiento de esta Novedad.' });
    return { novedad, establecimiento };
  }

  async function leerFotos(novedad) {
    const animales = vinculosOrdenados(novedad).map((v) => v.animales);
    return cargarFotos(animales, getFotosFirmadas, {
      sigueVivo: () => vivo,
      avance: (hechas, total) => {
        const el = contenedor.querySelector('#ir-avance');
        if (vivo && el) el.textContent = `Cargando fotografías ${hechas} de ${total}…`;
      },
    });
  }

  try {
    const [origen, firmantes, JsPDF] = await Promise.all([leerOrigen(), listarFirmantes(novedadId), cargarJsPDF()]);
    if (!vivo) return;
    contenedor.innerHTML = '<p class="rodeo-loading" role="status" id="ir-avance">Cargando fotografías…</p>';
    const fotos = await leerFotos(origen.novedad);
    if (!vivo) return;
    const datos = datosIniciales(origen.novedad);
    if (firmantes.length === 1) datos.firmanteId = firmantes[0].id;
    estado = {
      ...origen, firmantes, JsPDF, fotos, datos,
      medir: crearMedidor(JsPDF),
      clave: null, claveFirma: null, emitido: null,
    };
  } catch (e) {
    if (!vivo) return;
    liberar();
    return aviso(contenedor, e.motivo ?? mensajeDeError(e));
  }
  pasoRevisar();

  function marco(paso, cuerpo) {
    const pasos = ['Revisar', 'Completar', 'Vista previa'];
    contenedor.innerHTML = `
      <div class="rodeo-card ir">
        <h2>Informe de sustracción de equinos</h2>
        <ol class="ir-pasos">${pasos.map((p, i) => `<li${i === paso ? ' aria-current="step"' : ''}>${i + 1}. ${p}</li>`).join('')}</ol>
        ${cuerpo}
      </div>`;
    contenedor.scrollIntoView?.({ block: 'start' });
  }

  function pasoRevisar() {
    const { novedad, establecimiento, fotos, firmantes } = estado;
    const items = vinculosOrdenados(novedad).map((v) => {
      const f = fotos.estados.get(v.animal_id)?.estado;
      const txt = f === 'ok' ? 'Con fotografía' : f === 'sin_foto' ? 'Sin fotografía registrada' : 'Fotografía no disponible';
      return `<li><strong>${escapeHtml(etiquetaPaciente(v.animales))}</strong> <span class="rodeo-hint">${txt}</span></li>`;
    }).join('');
    const fallidas = [...fotos.estados.values()].filter((f) => f.estado === 'no_disponible').length;
    marco(0, `
      <p><strong>Establecimiento:</strong> ${escapeHtml(establecimiento)}<br>
         <strong>Fecha del hecho:</strong> ${escapeHtml(formatearFecha(novedad.fecha))}${novedad.hora ? ` · ${escapeHtml(novedad.hora.slice(0, 5))}` : ' · hora no informada'}</p>
      <p style="white-space:pre-wrap">${escapeHtml(novedad.descripcion ?? '')}</p>
      <h3>Pacientes (${vinculosOrdenados(novedad).length})</h3>
      <ul class="ir-pacientes">${items}</ul>
      ${fallidas ? `<p class="rodeo-error">${fallidas} fotografía(s) no se pudieron cargar. Podés reintentar o continuar: el informe lo indicará.</p><button type="button" class="rodeo-btn" id="ir-reintentar">Reintentar fotografías</button>` : ''}
      ${firmantes.length ? '' : '<p class="rodeo-error" role="alert">No hay un profesional activo asignado a este establecimiento que pueda figurar como responsable del informe.</p>'}
      <div class="rodeo-form-acciones">
        <button type="button" class="rodeo-btn" id="ir-seguir"${firmantes.length ? '' : ' disabled'}>Completar datos</button>
        ${volver(`#novedades/ver/${escapeHtml(novedad.id)}`, 'Ver la Novedad')}
      </div>`);
    contenedor.querySelector('#ir-seguir').addEventListener('click', pasoCompletar);
    contenedor.querySelector('#ir-reintentar')?.addEventListener('click', async (ev) => {
      ev.target.disabled = true;
      try {
        const nuevas = await leerFotos(estado.novedad);
        if (!vivo) return;
        estado.fotos = nuevas;
      } catch { /* se mantiene el estado anterior */ }
      if (vivo) pasoRevisar();
    });
  }

  const campo = (nombre, etiqueta, valor, { max, obligatorio = false, tipo = 'text', modo = '', ayuda = '' } = {}) => `
    <label class="ir-campo"><span class="form-label">${escapeHtml(etiqueta)}${obligatorio ? ' *' : ' (opcional)'}</span>
      <input class="form-field" type="${tipo}" name="${escapeHtml(nombre)}" value="${escapeHtml(valor)}" maxlength="${max}" autocomplete="off"${modo ? ` inputmode="${modo}"` : ''}${obligatorio ? ' aria-required="true"' : ''}>
      ${ayuda ? `<span class="rodeo-hint">${escapeHtml(ayuda)}</span>` : ''}<span class="rodeo-error" data-error="${escapeHtml(nombre)}"></span></label>`;

  function pasoCompletar() {
    const { datos, firmantes, novedad } = estado;
    const d = datos.denunciante;
    const soloPropio = ctx.perfil.rol === 'PROFESIONAL';
    const opciones = firmantes.map((f) => `<option value="${escapeHtml(f.id)}"${f.id === datos.firmanteId ? ' selected' : ''}>${escapeHtml(f.nombre)}</option>`).join('');
    const descripciones = vinculosOrdenados(novedad).map((v) => `
      <label class="ir-campo"><span class="form-label">${escapeHtml(etiquetaPaciente(v.animales))} (opcional)</span>
        <textarea class="form-field" rows="2" maxlength="${LIMITES.descripcionEquino}" data-descripcion="${escapeHtml(v.animal_id)}" autocomplete="off">${escapeHtml(datos.descripciones[v.animal_id] ?? '')}</textarea></label>`).join('');
    marco(1, `
      <form id="ir-form" novalidate autocomplete="off">
        <fieldset><legend>Responsable de realizar la denuncia</legend>
          <p class="rodeo-hint">Estos datos se usan solo para armar el archivo. No se guardan.</p>
          ${campo('nombre', 'Nombre y apellido', d.nombre, { max: LIMITES.nombre, obligatorio: true })}
          ${campo('vinculo', 'Cargo o vínculo', d.vinculo, { max: LIMITES.vinculo, obligatorio: true })}
          ${campo('dni', 'DNI', d.dni, { max: LIMITES.dni })}
          ${campo('telefono', 'Teléfono', d.telefono, { max: LIMITES.telefono, modo: 'tel' })}
          ${campo('dependencia', 'Dependencia policial', d.dependencia, { max: LIMITES.dependencia })}
          ${campo('numeroDenuncia', 'Número de denuncia', d.numeroDenuncia, { max: LIMITES.numeroDenuncia, ayuda: 'Solo si ya existe.' })}
        </fieldset>
        <fieldset><legend>Responsable del informe</legend>
          <label class="ir-campo"><span class="form-label">Profesional *</span>
            <select class="form-field" name="firmanteId" aria-required="true"${soloPropio ? ' disabled' : ''}>${firmantes.length > 1 ? '<option value="">Elegir…</option>' : ''}${opciones}</select>
            ${soloPropio ? '<span class="rodeo-hint">Solo podés figurar como responsable de tus propios informes.</span>' : ''}<span class="rodeo-error" data-error="firmanteId"></span></label>
          ${campo('matricula', 'Matrícula', datos.matricula, { max: LIMITES.matricula })}
        </fieldset>
        <fieldset><legend>Datos del hecho</legend>
          ${campo('lugar', 'Lugar del hecho', datos.lugar, { max: LIMITES.lugar })}
          <label class="ir-campo"><span class="form-label">Observaciones complementarias (opcional)</span>
            <textarea class="form-field" rows="3" name="observaciones" maxlength="${LIMITES.observaciones}" autocomplete="off">${escapeHtml(datos.observaciones)}</textarea></label>
        </fieldset>
        <fieldset><legend>Descripción visual de cada equino</legend>
          <p class="rodeo-hint">Se propone solo con el sexo y el pelaje registrados. Revisá y completá únicamente lo que conste.</p>
          ${descripciones}
        </fieldset>
        <p class="rodeo-error" id="ir-error" role="alert"></p>
        <div class="rodeo-form-acciones">
          <button type="submit" class="rodeo-btn">Ver vista previa</button>
          <button type="button" class="rodeo-link-btn" id="ir-atras">Volver a revisar</button>
        </div>
      </form>`);
    const form = contenedor.querySelector('#ir-form');
    const leer = () => {
      const valor = (nombre) => form.elements.namedItem(nombre).value;
      for (const c of Object.keys(d)) d[c] = valor(c);
      datos.firmanteId = valor('firmanteId');
      datos.matricula = valor('matricula');
      datos.lugar = valor('lugar');
      datos.observaciones = valor('observaciones');
      form.querySelectorAll('[data-descripcion]').forEach((el) => { datos.descripciones[el.dataset.descripcion] = el.value; });
    };
    contenedor.querySelector('#ir-atras').addEventListener('click', () => { leer(); pasoRevisar(); });
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      leer();
      const errores = validarDatos(datos);
      form.querySelectorAll('[data-error]').forEach((el) => { el.textContent = errores[el.dataset.error] ?? ''; });
      const claves = Object.keys(errores);
      form.querySelector('#ir-error').textContent = claves.length ? 'Revisá los campos marcados.' : '';
      if (claves.length) { form.elements.namedItem(claves[0])?.focus(); return; }
      pasoVistaPrevia();
    });
  }

  function componer(emision) {
    const { novedad, establecimiento, datos, firmantes, fotos, medir } = estado;
    const modelo = construirModelo({
      novedad, establecimientoNombre: establecimiento, datos, emision, hoy: hoyLocal(),
      firmante: firmantes.find((f) => f.id === datos.firmanteId), fotos: fotos.estados,
    });
    return { modelo, ...maquetar(modelo, medir) };
  }

  function pasoVistaPrevia(mensaje = '') {
    estado.emitido = null;
    const { modelo, paginas } = componer(null);
    marco(2, `
      ${mensaje ? `<p class="rodeo-error" role="alert">${escapeHtml(mensaje)}</p>` : ''}
      <p>${paginas.length} ${paginas.length === 1 ? 'página' : 'páginas'} A4 · ${modelo.fotosIncorporadas} de ${modelo.cantidad} fotografías incorporadas.</p>
      ${modelo.caracteresReemplazados ? `<p class="rodeo-error">${modelo.caracteresReemplazados} carácter(es) no compatibles se muestran como «?».</p>` : ''}
      <div class="ir-previa">${paginas.map((ops, i) => paginaSVG(ops, estado.fotos.imagenes, { indice: i + 1, total: paginas.length })).join('')}</div>
      <label class="ir-confirmar"><input type="checkbox" id="ir-revisado"> Revisé el contenido y quiero emitir el informe.</label>
      <p class="rodeo-hint">Al emitir se registra quién, cuándo y sobre qué Novedad. El archivo y los datos de la denuncia no se guardan: conservá la copia descargada.</p>
      <p class="rodeo-error" id="ir-error" role="alert"></p>
      <div class="rodeo-form-acciones">
        <button type="button" class="rodeo-btn" id="ir-emitir" disabled>Emitir y generar PDF</button>
        <button type="button" class="rodeo-link-btn" id="ir-editar">Corregir datos</button>
      </div>`);
    const boton = contenedor.querySelector('#ir-emitir');
    contenedor.querySelector('#ir-revisado').addEventListener('change', (ev) => { boton.disabled = !ev.target.checked; });
    contenedor.querySelector('#ir-editar').addEventListener('click', pasoCompletar);
    boton.addEventListener('click', () => emitir(boton));
  }

  async function emitir(boton) {
    if (!estado || estado.emitiendo) return;
    estado.emitiendo = true;
    boton.disabled = true;
    const editar = contenedor.querySelector('#ir-editar');
    editar.disabled = true;
    const error = contenedor.querySelector('#ir-error');
    error.textContent = '';
    try {
      // Los datos de origen deben ser los mismos que se revisaron en la vista previa.
      const actual = await leerOrigen();
      if (!vivo) return;
      if (firmaOrigen(actual.novedad, actual.establecimiento) !== firmaOrigen(estado.novedad, estado.establecimiento)) {
        await recargar(actual);
        return;
      }
      // La clave identifica este contenido: un reintento no crea una segunda emisión.
      const contenido = JSON.stringify([firmaOrigen(estado.novedad, estado.establecimiento), estado.datos]);
      if (contenido !== estado.claveFirma) { estado.clave = crypto.randomUUID(); estado.claveFirma = contenido; }
      const registro = await registrarEmision({
        novedad: estado.novedad, firmanteId: estado.datos.firmanteId, claveSolicitud: estado.clave,
        animalesIds: vinculosOrdenados(estado.novedad).map((v) => v.animal_id),
      });
      if (!vivo) return;
      const emision = { id: registro.id, fecha: diaLocalDe(registro.emitido_at) };
      const { paginas } = componer(emision);
      const bytes = generarPDF(estado.JsPDF, paginas, estado.fotos.imagenes);
      estado.emitido = { archivo: new File([bytes], nombreArchivo(estado.novedad, emision), { type: 'application/pdf' }), emision, paginas: paginas.length };
      pasoEntrega();
    } catch (e) {
      if (!vivo) return;
      if (e.code === '40001') {
        try { await recargar(await leerOrigen()); return; } catch (otro) { e = otro; }
        if (!vivo) return;
      }
      error.textContent = e.motivo ?? mensajeDeError(e);
      boton.disabled = false;
      editar.disabled = false;
    } finally {
      if (estado) estado.emitiendo = false;
    }
  }

  async function recargar(actual) {
    const fotos = await leerFotos(actual.novedad);
    if (!vivo) return;
    const previas = estado.datos.descripciones;
    estado.novedad = actual.novedad;
    estado.establecimiento = actual.establecimiento;
    estado.fotos = fotos;
    estado.datos.descripciones = Object.fromEntries(Object.entries(datosIniciales(actual.novedad).descripciones).map(([id, sugerida]) => [id, previas[id] ?? sugerida]));
    pasoVistaPrevia('La Novedad o sus Pacientes cambiaron. Revisá nuevamente antes de emitir.');
  }

  function pasoEntrega() {
    const { archivo, emision, paginas } = estado.emitido;
    const puedeCompartir = Boolean(navigator.canShare?.({ files: [archivo] }));
    marco(2, `
      <p role="status"><strong>PDF generado.</strong> Emisión ${escapeHtml(emision.id.slice(0, 8))} · ${paginas} ${paginas === 1 ? 'página' : 'páginas'} · ${Math.max(1, Math.round(archivo.size / 1024))} KB.</p>
      <p class="rodeo-hint">El archivo contiene datos personales y fotografías. Descargalo o compartilo solo con quien corresponda. La aplicación no lo guarda ni confirma su entrega.</p>
      <p class="rodeo-error" id="ir-error" role="alert"></p>
      <div class="rodeo-form-acciones">
        <button type="button" class="rodeo-btn" id="ir-descargar">Descargar PDF</button>
        ${puedeCompartir ? '<button type="button" class="rodeo-btn" id="ir-compartir">Compartir archivo</button>' : ''}
        <button type="button" class="rodeo-link-btn" id="ir-editar">Volver a la vista previa</button>
        ${volver('#informes', 'Terminar')}
      </div>
      ${puedeCompartir ? '' : '<p class="rodeo-hint">Este dispositivo no permite compartir el archivo desde la aplicación: descargalo y adjuntalo manualmente.</p>'}`);
    contenedor.querySelector('#ir-descargar').addEventListener('click', () => {
      const url = URL.createObjectURL(archivo);
      const a = document.createElement('a');
      a.href = url;
      a.download = archivo.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
    contenedor.querySelector('#ir-compartir')?.addEventListener('click', async () => {
      try {
        // Solo el archivo: sin texto ni datos personales fuera del PDF.
        await navigator.share({ files: [archivo] });
      } catch (e) {
        if (e.name !== 'AbortError') contenedor.querySelector('#ir-error').textContent = 'No se pudo compartir. Descargá el archivo.';
      }
    });
    contenedor.querySelector('#ir-editar').addEventListener('click', () => {
      // Misma emisión si el contenido no cambia.
      pasoVistaPrevia();
    });
  }
}
