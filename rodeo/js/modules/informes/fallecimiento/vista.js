// BIT-72 — Informe de Fallecimiento: textos, formulario y servicios propios. El flujo (pasos, emisión,
// privacidad y descarga) es el compartido de ../evento/flujo.js. Ruta #informes/fallecimiento/<novedad>.
// El destinatario y los complementos viven SOLO en memoria.

import { escapeHtml } from '../../../dashboard.js';
import { mountSeleccion, mountInforme } from '../evento/flujo.js';
import { construirModelo, datosIniciales, validarDatos, motivoNoElegible, firmaOrigen, nombreArchivo, LIMITES } from './modelo.js';
import { listarFallecimientos, obtenerFallecimiento, registrarEmision } from './services.js';

const INFORME_FALLECIMIENTO = {
  ruta: 'fallecimiento',
  titulo: 'Informe de fallecimiento',
  textoSeleccion: 'Elegí el Fallecimiento ya registrado. No hace falta volver a cargar el hecho, los Pacientes ni las causas.',
  textoSinEventos: 'No hay Novedades de Fallecimiento disponibles.',
  tituloDescripciones: 'Descripción visual de cada Paciente',
  datosNoGuardados: 'el destinatario y los datos agregados aquí',
  maxDescripcion: LIMITES.descripcionPaciente,
  maxMatricula: LIMITES.matricula,
  listar: listarFallecimientos,
  obtener: obtenerFallecimiento,
  registrarEmision,
  motivoNoElegible, datosIniciales, validarDatos, construirModelo, firmaOrigen, nombreArchivo,
  detalleRevision: (v) => (v.causa ? `Causa: ${v.causa}` : ''),
  extraRevision: (novedad) => `<p><strong>Causa registrada para el hecho:</strong> ${escapeHtml(novedad.causa || 'No informada')}<br>
      <span class="rodeo-hint">Las causas se toman de la Novedad. Para corregirlas, editá la Novedad.</span></p>`,
  formulario({ datos, campo, area, responsable, identificacion }) {
    return `<fieldset><legend>Destinatario</legend>
          <p class="rodeo-hint">El destinatario y los datos de este formulario se usan solo para armar el archivo. No se guardan.</p>
          ${campo('destinatario', 'Dirigido a', datos.destinatario, { max: LIMITES.destinatario, obligatorio: true })}
        </fieldset>
        <fieldset><legend>Datos del hecho</legend>
          ${campo('lugar', 'Lugar del hecho', datos.lugar, { max: LIMITES.lugar })}
          ${area('antecedentes', 'Antecedentes complementarios', datos.antecedentes, { max: LIMITES.antecedentes })}
          ${area('observaciones', 'Observaciones profesionales', datos.observaciones, { max: LIMITES.observaciones })}
        </fieldset>
        ${responsable}
        ${identificacion}`;
  },
  leer(datos, valor) {
    for (const c of ['destinatario', 'lugar', 'antecedentes', 'observaciones']) datos[c] = valor(c);
  },
};

export const mountSeleccionFallecimiento = (contenedor, ctx) => mountSeleccion(INFORME_FALLECIMIENTO, contenedor, ctx);
export const mountInformeFallecimiento = (contenedor, ctx, novedadId) => mountInforme(INFORME_FALLECIMIENTO, contenedor, ctx, novedadId);
