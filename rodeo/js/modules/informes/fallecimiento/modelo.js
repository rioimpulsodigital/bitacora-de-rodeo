// BIT-72 — Modelo PURO del Informe de Fallecimiento (sin DOM ni red). Comparte maquetación, PDF y vista previa
// con el Informe de Robo. Nada se inventa: la causa se imprime solo si está registrada en la Novedad, la causa
// general del hecho nunca se atribuye a cada Paciente cuando hay varios, y lo que falta se declara.
// Este módulo no persiste ni registra nada.

import { etiquetaPaciente } from '../../../services/paciente-label.js';
import { limpiarTexto, formatearFecha, vinculosOrdenados, descripcionSugerida, firmaOrigen as firmaBase, lineasDocumentacion, plural } from '../robo/modelo.js';

export const VERSION_FORMATO = 'fallecimiento-1';

export const LIMITES = { destinatario: 200, lugar: 200, antecedentes: 1500, observaciones: 1500, descripcionPaciente: 400, matricula: 60 };

const NO_INFORMADO = 'No informado';
const SEXO = { macho: 'Macho', hembra: 'Hembra' };
const TITULO = 'Informe de fallecimiento';

// Espacios y caracteres invisibles de formato no cuentan como contenido.
const sinContenido = (v) => !String(v ?? '').replace(/\p{Cf}/gu, '').trim();

export function motivoNoElegible(novedad) {
  if (!novedad) return 'La Novedad no existe, está en la Papelera o no tenés acceso a ella.';
  if (novedad.tipo !== 'fallecimiento') return 'El informe solo se genera a partir de una Novedad de tipo Fallecimiento.';
  const vinculos = vinculosOrdenados(novedad);
  if (!vinculos.length) return 'El Fallecimiento no tiene Pacientes vinculados. Completá la Novedad antes de generar el informe.';
  if (vinculos.some((v) => !v.animales?.id)) {
    return 'Hay Pacientes del hecho a los que no tenés acceso (por ejemplo, trasladados). El informe no se genera incompleto.';
  }
  return null;
}

export function datosIniciales(novedad) {
  const descripciones = {};
  for (const v of vinculosOrdenados(novedad)) descripciones[v.animal_id] = descripcionSugerida(v.animales);
  return { destinatario: '', lugar: '', antecedentes: '', observaciones: '', descripciones, firmanteId: '', matricula: '' };
}

// Devuelve { campo: mensaje }. Solo son obligatorios el destinatario y el profesional responsable.
export function validarDatos(datos) {
  const errores = {};
  if (sinContenido(datos?.destinatario)) errores.destinatario = 'Ingresá a quién está dirigido el informe.';
  if (sinContenido(datos?.firmanteId)) errores.firmanteId = 'Elegí el profesional responsable del informe.';
  for (const c of ['destinatario', 'lugar', 'antecedentes', 'observaciones', 'matricula']) {
    if (String(datos?.[c] ?? '').trim().length > LIMITES[c]) errores[c] = `Máximo ${LIMITES[c]} caracteres.`;
  }
  for (const [id, texto] of Object.entries(datos?.descripciones ?? {})) {
    if (String(texto ?? '').trim().length > LIMITES.descripcionPaciente) errores[`descripcion:${id}`] = `Máximo ${LIMITES.descripcionPaciente} caracteres.`;
  }
  return errores;
}

// La firma del origen incluye las causas registradas: si cambian, se vuelve a revisar.
export function firmaOrigen(novedad, establecimientoNombre) {
  return JSON.stringify([firmaBase(novedad, establecimientoNombre), novedad.causa ?? null, vinculosOrdenados(novedad).map((v) => v.causa ?? null)]);
}

// Causa que corresponde imprimir en la ficha de un Paciente.
export function causaDePaciente(vinculo, novedad, cantidad) {
  const propia = String(vinculo?.causa ?? '').trim();
  if (propia) return propia;
  if (cantidad > 1) return 'Sin causa individual registrada';
  return String(novedad?.causa ?? '').trim() || 'No informada';
}

/**
 * @param fotos Map animal_id -> { estado: 'ok'|'sin_foto'|'no_disponible', ancho, alto }
 * @param emision null en la vista previa; { id, fecha: 'YYYY-MM-DD' } una vez registrada.
 */
export function construirModelo({ novedad, establecimientoNombre, datos, firmante, fotos, emision, hoy }) {
  const contador = { n: 0 };
  const t = (v) => limpiarTexto(v, contador);
  const o = (v, falta = NO_INFORMADO) => t(v) || falta;
  const vinculos = vinculosOrdenados(novedad);
  const cantidad = vinculos.length;
  const pacientesTxt = `${cantidad} ${plural(cantidad, 'Paciente', 'Pacientes')}`;

  const fichas = vinculos.map((v, i) => {
    const a = v.animales;
    const foto = fotos?.get(v.animal_id) ?? { estado: a.foto_path ? 'no_disponible' : 'sin_foto' };
    const edad = a.edad_aproximada_anios === null || a.edad_aproximada_anios === undefined
      ? NO_INFORMADO : `${a.edad_aproximada_anios} ${plural(a.edad_aproximada_anios, 'año', 'años')} (aproximada)`;
    const especie = a.especie ? a.especie.charAt(0).toUpperCase() + a.especie.slice(1) : '';
    return {
      numero: i + 1,
      animalId: v.animal_id,
      titulo: t(`Paciente ${i + 1} — ${etiquetaPaciente(a)}`),
      campos: [
        ['Nombre', o(a.nombre)],
        ['Identificación', o(a.numero_identificacion)],
        ['Especie', o(especie, 'No informada')],
        ['Sexo', o(SEXO[a.sexo] ?? a.sexo)],
        ['Pelaje', o(a.pelaje)],
        ['Edad', edad],
        ['Descripción visual', o(datos.descripciones?.[v.animal_id], 'No informada')],
        ['Causa', t(causaDePaciente(v, novedad, cantidad))],
      ],
      foto: foto.estado,
      fotoAncho: foto.ancho ?? 0,
      fotoAlto: foto.alto ?? 0,
    };
  });

  const establecimiento = o(establecimientoNombre, 'Establecimiento');
  const destinatario = t(datos.destinatario);
  const fechaHecho = formatearFecha(novedad.fecha);
  const hora = novedad.hora ? novedad.hora.slice(0, 5) : 'No informada';
  const lugar = o(datos.lugar);
  const matricula = t(datos.matricula);
  const antecedentes = t(datos.antecedentes);
  const causaHecho = t(novedad.causa);
  const descripcion = o(novedad.descripcion, 'No informada');
  const observaciones = t(datos.observaciones);
  const objeto = `El presente informe reúne la información registrada en ${establecimiento} sobre el fallecimiento de ${pacientesTxt}, para su constancia clínica y administrativa. No constituye un certificado de necropsia ni acredita causas que no estén consignadas.`;
  const documentacion = lineasDocumentacion(fichas, 'Paciente', 'Pacientes');
  const firmanteFilas = [['Profesional responsable', o(firmante?.nombre)], ...(matricula ? [['Matrícula', matricula]] : [])];

  const subtitulo = (texto) => [texto, { tam: 10, negrita: true, despues: 0.5 }];
  const circunstancias = [[descripcion]];
  if (antecedentes) circunstancias.push(subtitulo('Antecedentes complementarios'), [antecedentes]);
  circunstancias.push(subtitulo('Causa registrada para el hecho'), [causaHecho || 'No informada.']);
  if (causaHecho && cantidad > 1) {
    circunstancias.push(['Registrada para el hecho en su conjunto: no se atribuye individualmente a cada Paciente.', { tam: 8.5 }]);
  }

  const modelo = {
    version: VERSION_FORMATO,
    establecimiento,
    titulo: TITULO,
    cantidad,
    destinatario,
    subtitulo: `Cantidad: ${pacientesTxt}`,
    fechaEmision: formatearFecha(emision?.fecha ?? hoy),
    resumen: [['Destinatario', destinatario], ['Establecimiento', establecimiento], ['Fecha del hecho', fechaHecho], ['Hora del hecho', hora], ['Lugar del hecho', lugar], ['Hecho informado', `Fallecimiento de ${pacientesTxt}`]],
    objeto,
    descripcion,
    causaHecho,
    equinos: fichas, // nombre que espera la maquetación compartida
    fotosIncorporadas: fichas.filter((e) => e.foto === 'ok').length,
    documentacion,
    firmante: firmanteFilas,
    estructura: {
      antes: [
        { numero: '01', titulo: 'Objeto', parrafos: [[objeto]] },
        { numero: '02', titulo: 'Circunstancias y antecedentes', parrafos: circunstancias },
      ],
      identificacion: { numero: '03', titulo: 'Identificación de los Pacientes' },
      despues: [
        { numero: '04', titulo: 'Observaciones profesionales', parrafos: [[observaciones || 'Sin observaciones consignadas.']] },
        { numero: '05', titulo: 'Documentación acompañada', parrafos: documentacion.map((linea) => [linea]) },
      ],
      responsables: [{ numero: '06', titulo: 'Responsable del informe', pares: firmanteFilas }],
    },
    pie: emision
      ? `Emisión ${emision.id.slice(0, 8)} · formato ${VERSION_FORMATO}`
      : `Vista previa sin emisión registrada · formato ${VERSION_FORMATO}`,
    vistaPrevia: !emision,
    caracteresReemplazados: 0,
  };
  modelo.caracteresReemplazados = contador.n;
  return modelo;
}

// Nombre de archivo sin datos personales.
export function nombreArchivo(novedad, emision) {
  return `informe-fallecimiento-${(novedad.fecha ?? '').slice(0, 10)}-${emision.id.slice(0, 8)}.pdf`;
}
