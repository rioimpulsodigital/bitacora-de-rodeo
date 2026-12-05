// BIT-72 — Modelo PURO del Informe de Sustracción de Equinos (sin DOM ni red).
// Todo lo que se imprime sale de acá: la vista previa y el PDF consumen el mismo
// modelo y la misma maquetación (maquetacion.js). Nada se inventa: un dato que no
// existe se declara como no informado. Este módulo no persiste ni registra nada.

import { etiquetaPaciente } from '../../../services/paciente-label.js';

export const VERSION_FORMATO = 'robo-1';

export const LIMITES = {
  lugar: 200, observaciones: 1500, descripcionEquino: 400, nombre: 120, vinculo: 120,
  dni: 20, telefono: 40, dependencia: 120, numeroDenuncia: 60, matricula: 60,
};

const NO_INFORMADO = 'No informado';
const SEXO = { macho: 'Macho', hembra: 'Hembra' };

// Las fuentes estándar de PDF usan WinAnsi: lo que quede fuera se reemplaza por «?»
// (y se avisa en pantalla) en vez de imprimir basura.
const FUERA_DE_WINANSI = /[^\n\x20-\x7E\xA0-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/gu;

export function limpiarTexto(valor, contador) {
  const base = String(valor ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  return base.replace(FUERA_DE_WINANSI, () => { if (contador) contador.n += 1; return '?'; }).trim();
}

export function formatearFecha(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : NO_INFORMADO;
}

// Pacientes de la tabla puente canónica, en orden. NUNCA se degrada al espejo animal_id.
export function vinculosOrdenados(novedad) {
  return [...(novedad?.novedades_animales ?? [])].sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
}

// Motivo por el que una Novedad no admite el informe, o null si es válida.
export function motivoNoElegible(novedad) {
  if (!novedad) return 'La Novedad no existe, está en la Papelera o no tenés acceso a ella.';
  if (novedad.tipo !== 'robo') return 'El informe solo se genera a partir de una Novedad de tipo Robo.';
  const vinculos = vinculosOrdenados(novedad);
  if (!vinculos.length) return 'El Robo no tiene Pacientes vinculados. Completá la Novedad antes de generar el informe.';
  if (vinculos.some((v) => !v.animales?.id)) {
    return 'Hay Pacientes del hecho a los que no tenés acceso (por ejemplo, trasladados). El informe no se genera incompleto.';
  }
  const ajenos = vinculos.filter((v) => v.animales.especie && v.animales.especie !== 'equino');
  if (ajenos.length) return 'El Informe de sustracción de equinos no admite Pacientes de otra especie.';
  return null;
}

export function descripcionSugerida(animal) {
  const partes = [];
  if (animal?.sexo) partes.push(SEXO[animal.sexo] ?? animal.sexo);
  if (animal?.pelaje) partes.push(`pelaje ${animal.pelaje}`);
  return partes.join(', ');
}

export function datosIniciales(novedad) {
  const descripciones = {};
  for (const v of vinculosOrdenados(novedad)) descripciones[v.animal_id] = descripcionSugerida(v.animales);
  return {
    lugar: '', observaciones: '', descripciones,
    denunciante: { nombre: '', vinculo: '', dni: '', telefono: '', dependencia: '', numeroDenuncia: '' },
    firmanteId: '', matricula: '',
  };
}

// Devuelve { campo: mensaje }. DNI, teléfono, dependencia y número de denuncia son opcionales.
export function validarDatos(datos) {
  const errores = {};
  const d = datos?.denunciante ?? {};
  const exigir = (clave, valor, mensaje) => { if (!String(valor ?? '').trim()) errores[clave] = mensaje; };
  const tope = (clave, valor, max) => { if (String(valor ?? '').trim().length > max) errores[clave] = `Máximo ${max} caracteres.`; };
  exigir('nombre', d.nombre, 'Ingresá nombre y apellido de quien realizará la denuncia.');
  exigir('vinculo', d.vinculo, 'Ingresá su cargo o vínculo con la institución.');
  exigir('firmanteId', datos?.firmanteId, 'Elegí el profesional responsable del informe.');
  for (const c of ['nombre', 'vinculo', 'dni', 'telefono', 'dependencia', 'numeroDenuncia']) tope(c, d[c], LIMITES[c]);
  tope('lugar', datos?.lugar, LIMITES.lugar);
  tope('observaciones', datos?.observaciones, LIMITES.observaciones);
  tope('matricula', datos?.matricula, LIMITES.matricula);
  for (const [id, texto] of Object.entries(datos?.descripciones ?? {})) tope(`descripcion:${id}`, texto, LIMITES.descripcionEquino);
  return errores;
}

// Firma de los datos de origen que se muestran: si cambia entre la vista previa y la
// emisión, se obliga a revisar de nuevo. Vive solo en memoria.
export function firmaOrigen(novedad, establecimientoNombre) {
  return JSON.stringify([
    establecimientoNombre, novedad.id, novedad.updated_at ?? null, novedad.fecha, novedad.hora ?? null, novedad.descripcion,
    vinculosOrdenados(novedad).map((v) => {
      const a = v.animales ?? {};
      return [v.animal_id, a.nombre, a.numero_identificacion, a.especie, a.sexo, a.pelaje, a.edad_aproximada_anios, a.foto_path];
    }),
  ]);
}

export const plural = (n, uno, varios) => (n === 1 ? uno : varios);

// Declara cuántas fotografías se incorporaron y cuáles faltan, por número de ficha.
export function lineasDocumentacion(fichas, uno, varios) {
  const lineas = [`Fotografías incorporadas a este informe: ${fichas.filter((e) => e.foto === 'ok').length} de ${fichas.length}.`];
  const sinRegistro = fichas.filter((e) => e.foto === 'sin_foto').map((e) => e.numero);
  const noDisponibles = fichas.filter((e) => e.foto !== 'ok' && e.foto !== 'sin_foto').map((e) => e.numero);
  if (sinRegistro.length) lineas.push(`Sin fotografía registrada: ${plural(sinRegistro.length, uno, varios)} ${sinRegistro.join(', ')}.`);
  if (noDisponibles.length) lineas.push(`Fotografía registrada que no pudo incorporarse: ${plural(noDisponibles.length, uno, varios)} ${noDisponibles.join(', ')}.`);
  return lineas;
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
  const equinosTxt = `${cantidad} ${plural(cantidad, 'equino', 'equinos')}`;

  const equinos = vinculos.map((v, i) => {
    const a = v.animales;
    const foto = fotos?.get(v.animal_id) ?? { estado: a.foto_path ? 'no_disponible' : 'sin_foto' };
    const edad = a.edad_aproximada_anios === null || a.edad_aproximada_anios === undefined
      ? NO_INFORMADO : `${a.edad_aproximada_anios} ${plural(a.edad_aproximada_anios, 'año', 'años')} (aproximada)`;
    return {
      numero: i + 1,
      animalId: v.animal_id,
      titulo: t(`Equino ${i + 1} — ${etiquetaPaciente(a)}`),
      campos: [
        ['Nombre', o(a.nombre)],
        ['Identificación', o(a.numero_identificacion)],
        ['Sexo', o(SEXO[a.sexo] ?? a.sexo)],
        ['Pelaje', o(a.pelaje)],
        ['Edad', edad],
        ['Descripción visual', o(datos.descripciones?.[v.animal_id], 'No informada')],
      ],
      foto: foto.estado,
      fotoAncho: foto.ancho ?? 0,
      fotoAlto: foto.alto ?? 0,
    };
  });

  const incorporadas = equinos.filter((e) => e.foto === 'ok').length;
  const documentacion = lineasDocumentacion(equinos, 'equino', 'equinos');

  const d = datos.denunciante;
  const establecimiento = o(establecimientoNombre, 'Establecimiento');
  const fechaHecho = formatearFecha(novedad.fecha);
  const hora = novedad.hora ? novedad.hora.slice(0, 5) : 'No informada';
  const lugar = o(datos.lugar);
  const matricula = t(datos.matricula);

  const modelo = {
    version: VERSION_FORMATO,
    establecimiento,
    titulo: 'Informe de sustracción de equinos',
    cantidad,
    subtitulo: `Cantidad: ${equinosTxt} · Documentación complementaria de denuncia policial`,
    fechaEmision: formatearFecha(emision?.fecha ?? hoy),
    resumen: [['Establecimiento', establecimiento], ['Fecha del hecho', fechaHecho], ['Hora del hecho', hora], ['Lugar del hecho', lugar], ['Hecho informado', `Sustracción de ${equinosTxt}`]],
    objeto: `El presente informe reúne la información registrada en ${establecimiento} sobre la sustracción de ${equinosTxt}, para su identificación y como documentación complementaria de la denuncia policial.`,
    descripcion: o(novedad.descripcion, 'No informada'),
    observaciones: t(datos.observaciones),
    equinos,
    fotosIncorporadas: incorporadas,
    documentacion,
    solicitud: `Se solicita recibir este informe como documentación complementaria de la denuncia policial por sustracción de ${equinosTxt}, investigar el hecho y disponer las diligencias pertinentes para procurar su identificación, localización y recuperación.`,
    denunciante: [
      ['Nombre y apellido', o(d.nombre)], ['Cargo o vínculo', o(d.vinculo)], ['DNI', o(d.dni)], ['Teléfono', o(d.telefono)],
      ['Dependencia policial', o(d.dependencia, 'No informada')], ['Número de denuncia', o(d.numeroDenuncia)],
    ],
    firmante: [['Profesional responsable', o(firmante?.nombre)], ...(matricula ? [['Matrícula', matricula]] : [])],
    pie: emision
      ? `Emisión ${emision.id.slice(0, 8)} · formato ${VERSION_FORMATO}`
      : `Vista previa sin emisión registrada · formato ${VERSION_FORMATO}`,
    vistaPrevia: !emision,
    caracteresReemplazados: 0,
  };
  modelo.caracteresReemplazados = contador.n;
  modelo.estructura = {
    antes: [
      { numero: '01', titulo: 'Objeto', parrafos: [[modelo.objeto]] },
      {
        numero: '02', titulo: 'Descripción del hecho',
        parrafos: [[modelo.descripcion], ...(modelo.observaciones ? [['Observaciones complementarias', { tam: 10, negrita: true, despues: 0.5 }], [modelo.observaciones]] : [])],
      },
    ],
    identificacion: { numero: '03', titulo: 'Identificación de los animales' },
    despues: [
      { numero: '04', titulo: 'Documentación acompañada', parrafos: modelo.documentacion.map((linea) => [linea]) },
      { numero: '05', titulo: 'Solicitud a la autoridad policial', minimo: 18, parrafos: [[modelo.solicitud]] },
    ],
    responsables: [
      { numero: '', titulo: 'Responsable de realizar la denuncia', pares: modelo.denunciante, nota: 'Persona indicada para presentar la denuncia. Este informe no acredita que haya sido presentada.' },
      { numero: '06', titulo: 'Responsable del informe', pares: modelo.firmante },
    ],
  };
  return modelo;
}

// Nombre de archivo sin datos personales.
export function nombreArchivo(novedad, emision) {
  return `informe-sustraccion-equinos-${(novedad.fecha ?? '').slice(0, 10)}-${emision.id.slice(0, 8)}.pdf`;
}
