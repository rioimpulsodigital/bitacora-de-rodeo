// BIT-19 — Lógica PURA (sin DOM ni red) de la selección de Pacientes de una Novedad.
// Se separa del selector visual para poder probarla con `node --test` sin navegador.

export const MAX_PACIENTES = 100; // mismo tope que la RPC crear/actualizar_novedad_multi
export const TIPOS_QUE_EXIGEN_PACIENTE = ['robo'];

// Minúsculas y sin tildes: «alazán» se encuentra buscando «alazan».
export function normalizar(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

const SEXO = { macho: 'Macho', hembra: 'Hembra' };

// Segunda línea de la tarjeta: solo datos reales; nunca se inventa un valor faltante.
export function detalleSecundario(a) {
  const partes = [];
  if (a?.sexo) partes.push(SEXO[a.sexo] ?? a.sexo);
  if (a?.pelaje) partes.push(a.pelaje);
  return partes.join(' · ');
}

// Filtra por nombre, identificación, sexo o pelaje. `etiqueta` es la función de presentación del proyecto.
export function filtrarPacientes(pacientes, texto, etiqueta) {
  const q = normalizar(texto);
  if (!q) return pacientes;
  return pacientes.filter((a) =>
    normalizar([etiqueta(a), a.nombre, a.numero_identificacion, a.sexo, a.pelaje].filter(Boolean).join(' ')).includes(q));
}

// Alterna un Paciente en la selección conservando el ORDEN de elección (el primero es el «principal» del espejo animal_id).
export function alternar(seleccionados, id, { max = MAX_PACIENTES } = {}) {
  if (seleccionados.includes(id)) return { seleccion: seleccionados.filter((x) => x !== id), error: null };
  if (seleccionados.length >= max) return { seleccion: seleccionados, error: `Máximo ${max} Pacientes por Novedad.` };
  return { seleccion: [...seleccionados, id], error: null };
}

// Mensaje de error de la selección según el tipo, o null si es válida. La base repite la misma regla.
export function validarSeleccion({ tipo, seleccionados }) {
  if (new Set(seleccionados).size !== seleccionados.length) return 'Hay Pacientes repetidos en la selección.';
  if (seleccionados.length > MAX_PACIENTES) return `Máximo ${MAX_PACIENTES} Pacientes por Novedad.`;
  if (TIPOS_QUE_EXIGEN_PACIENTE.includes(tipo) && seleccionados.length === 0) {
    return 'Un Robo requiere seleccionar al menos un Paciente.';
  }
  return null;
}

// Pacientes vinculados a una Novedad leída de la base, en el orden en que se eligieron.
// Si la lectura no trae la tabla puente (base sin migrar), usa el espejo histórico animal_id.
export function pacientesDeNovedad(novedad) {
  const vinculos = novedad?.novedades_animales;
  if (Array.isArray(vinculos) && vinculos.length) {
    return [...vinculos]
      .sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0))
      .map((v) => v.animales ?? { id: v.animal_id })
      .filter((a) => a?.id);
  }
  return novedad?.animales ? [novedad.animales] : [];
}

// Texto compacto para listados: «Luna · ID 1, Sol +3 más».
export function resumenPacientes(pacientes, etiqueta, { max = 2 } = {}) {
  if (!pacientes.length) return '';
  const visibles = pacientes.slice(0, max).map(etiqueta).join(', ');
  const resto = pacientes.length - max;
  return resto > 0 ? `${visibles} +${resto} más` : visibles;
}

// Pacientes que ya estaban vinculados pero hoy no pertenecen al establecimiento activo (p. ej. trasladados).
export function vinculadosFueraDelPool(pool, vinculados) {
  const ids = new Set(pool.map((a) => a.id));
  return vinculados.filter((a) => !ids.has(a.id));
}
