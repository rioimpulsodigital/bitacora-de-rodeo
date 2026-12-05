// BIT-72 — Informe de Sustracción de Equinos: textos, formulario y servicios propios. El flujo (pasos, emisión,
// privacidad y descarga) es el compartido de ../evento/flujo.js. Ruta #informes/robo/<novedad>.
// Los datos del denunciante viven SOLO en memoria.

import { mountSeleccion, mountInforme } from '../evento/flujo.js';
import { construirModelo, datosIniciales, validarDatos, motivoNoElegible, firmaOrigen, nombreArchivo, LIMITES } from './modelo.js';
import { listarRobos, obtenerRobo, registrarEmision } from './services.js';

const INFORME_ROBO = {
  ruta: 'robo',
  titulo: 'Informe de sustracción de equinos',
  textoSeleccion: 'Elegí el Robo ya registrado. No hace falta volver a cargar el hecho ni los Pacientes.',
  textoSinEventos: 'No hay Novedades de Robo disponibles.',
  tituloDescripciones: 'Descripción visual de cada equino',
  datosNoGuardados: 'los datos de la denuncia',
  maxDescripcion: LIMITES.descripcionEquino,
  maxMatricula: LIMITES.matricula,
  listar: listarRobos,
  obtener: obtenerRobo,
  registrarEmision,
  motivoNoElegible, datosIniciales, validarDatos, construirModelo, firmaOrigen, nombreArchivo,
  formulario({ datos, campo, area, responsable, identificacion }) {
    const d = datos.denunciante;
    return `<fieldset><legend>Responsable de realizar la denuncia</legend>
          <p class="rodeo-hint">Estos datos se usan solo para armar el archivo. No se guardan.</p>
          ${campo('nombre', 'Nombre y apellido', d.nombre, { max: LIMITES.nombre, obligatorio: true })}
          ${campo('vinculo', 'Cargo o vínculo', d.vinculo, { max: LIMITES.vinculo, obligatorio: true })}
          ${campo('dni', 'DNI', d.dni, { max: LIMITES.dni })}
          ${campo('telefono', 'Teléfono', d.telefono, { max: LIMITES.telefono, modo: 'tel' })}
          ${campo('dependencia', 'Dependencia policial', d.dependencia, { max: LIMITES.dependencia })}
          ${campo('numeroDenuncia', 'Número de denuncia', d.numeroDenuncia, { max: LIMITES.numeroDenuncia, ayuda: 'Solo si ya existe.' })}
        </fieldset>
        ${responsable}
        <fieldset><legend>Datos del hecho</legend>
          ${campo('lugar', 'Lugar del hecho', datos.lugar, { max: LIMITES.lugar })}
          ${area('observaciones', 'Observaciones complementarias', datos.observaciones, { max: LIMITES.observaciones })}
        </fieldset>
        ${identificacion}`;
  },
  leer(datos, valor) {
    for (const c of Object.keys(datos.denunciante)) datos.denunciante[c] = valor(c);
    datos.lugar = valor('lugar');
    datos.observaciones = valor('observaciones');
  },
};

export const mountSeleccionRobo = (contenedor, ctx) => mountSeleccion(INFORME_ROBO, contenedor, ctx);
export const mountInformeRobo = (contenedor, ctx, novedadId) => mountInforme(INFORME_ROBO, contenedor, ctx, novedadId);
