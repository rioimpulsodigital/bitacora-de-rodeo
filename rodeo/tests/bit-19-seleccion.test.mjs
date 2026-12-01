// BIT-19: pruebas de la lógica pura de selección de Pacientes (sin red ni DOM).
// Ejecutar: node --test rodeo/tests/bit-19-seleccion.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizar, detalleSecundario, filtrarPacientes, alternar, validarSeleccion,
  pacientesDeNovedad, resumenPacientes, vinculadosFueraDelPool, MAX_PACIENTES,
  normalizarCausas, causasDeNovedad, MAX_CAUSA, TIPOS_QUE_EXIGEN_PACIENTE,
} from '../js/modules/novedades/seleccion.js';

const etiqueta = (a) => a.nombre ? (a.numero_identificacion ? `${a.nombre} · ID ${a.numero_identificacion}` : a.nombre) : `ID ${a.numero_identificacion}`;
const P = [
  { id: 'a1', nombre: 'Luna', numero_identificacion: '101', sexo: 'hembra', pelaje: 'alazán' },
  { id: 'a2', nombre: 'Sol', numero_identificacion: '102', sexo: 'macho', pelaje: 'tordillo' },
  { id: 'a3', nombre: null, numero_identificacion: '103', sexo: null, pelaje: null },
];

test('normalizar quita tildes y mayúsculas', () => {
  assert.equal(normalizar('  Alazán '), 'alazan');
  assert.equal(normalizar(null), '');
});

test('filtrarPacientes: por nombre, ID, sexo y pelaje (sin tildes); vacío = todos', () => {
  assert.equal(filtrarPacientes(P, '', etiqueta).length, 3);
  assert.deepEqual(filtrarPacientes(P, 'luna', etiqueta).map((a) => a.id), ['a1']);
  assert.deepEqual(filtrarPacientes(P, '102', etiqueta).map((a) => a.id), ['a2']);
  assert.deepEqual(filtrarPacientes(P, 'ALAZAN', etiqueta).map((a) => a.id), ['a1']);
  assert.deepEqual(filtrarPacientes(P, 'macho', etiqueta).map((a) => a.id), ['a2']);
  assert.deepEqual(filtrarPacientes(P, 'zzz', etiqueta), []);
});

test('detalleSecundario muestra solo datos reales', () => {
  assert.equal(detalleSecundario(P[0]), 'Hembra · alazán');
  assert.equal(detalleSecundario(P[2]), '');
});

test('alternar agrega, quita y conserva el orden de elección', () => {
  let s = [];
  s = alternar(s, 'a2').seleccion; s = alternar(s, 'a1').seleccion; s = alternar(s, 'a3').seleccion;
  assert.deepEqual(s, ['a2', 'a1', 'a3']);
  s = alternar(s, 'a1').seleccion;
  assert.deepEqual(s, ['a2', 'a3']);
});

test('alternar respeta el tope y no muta la entrada', () => {
  const lleno = Array.from({ length: MAX_PACIENTES }, (_, i) => `x${i}`);
  const r = alternar(lleno, 'nuevo');
  assert.equal(r.seleccion.length, MAX_PACIENTES);
  assert.match(r.error, /Máximo/);
  const orig = ['a1'];
  alternar(orig, 'a2');
  assert.deepEqual(orig, ['a1']);
});

test('validarSeleccion: Robo exige al menos un Paciente; otros tipos aceptan 0..N', () => {
  assert.match(validarSeleccion({ tipo: 'robo', seleccionados: [] }), /Robo requiere/);
  assert.equal(validarSeleccion({ tipo: 'robo', seleccionados: ['a1'] }), null);
  assert.equal(validarSeleccion({ tipo: 'otro', seleccionados: [] }), null);
  assert.match(validarSeleccion({ tipo: 'fallecimiento', seleccionados: [] }), /Fallecimiento requiere/); // BIT-19-02
  assert.equal(validarSeleccion({ tipo: 'fallecimiento', seleccionados: ['a1', 'a2'] }), null);
  assert.equal(validarSeleccion({ tipo: '', seleccionados: ['a1', 'a2'] }), null);
  assert.match(validarSeleccion({ tipo: 'otro', seleccionados: ['a1', 'a1'] }), /repetidos/);
  assert.match(validarSeleccion({ tipo: 'otro', seleccionados: Array.from({ length: MAX_PACIENTES + 1 }, (_, i) => `x${i}`) }), /Máximo/);
});

test('pacientesDeNovedad: tabla puente ordenada; sin ella, espejo animal_id; sin nada, vacío', () => {
  const conPuente = { novedades_animales: [
    { orden: 3, animal_id: 'a3', animales: P[2] }, { orden: 1, animal_id: 'a1', animales: P[0] }, { orden: 2, animal_id: 'a2', animales: P[1] }] };
  assert.deepEqual(pacientesDeNovedad(conPuente).map((a) => a.id), ['a1', 'a2', 'a3']);
  assert.deepEqual(pacientesDeNovedad({ animales: P[1] }).map((a) => a.id), ['a2']);
  assert.deepEqual(pacientesDeNovedad({ novedades_animales: [], animales: null }), []);
  assert.deepEqual(pacientesDeNovedad(null), []);
  // vínculo sin embed del Paciente (RLS lo ocultó): se conserva el id
  assert.deepEqual(pacientesDeNovedad({ novedades_animales: [{ orden: 1, animal_id: 'z9', animales: null }] }), [{ id: 'z9' }]);
});

test('resumenPacientes compacta el listado', () => {
  assert.equal(resumenPacientes([], etiqueta), '');
  assert.equal(resumenPacientes([P[0]], etiqueta), 'Luna · ID 101');
  assert.equal(resumenPacientes(P, etiqueta, { max: 2 }), 'Luna · ID 101, Sol · ID 102 +1 más');
});

test('vinculadosFueraDelPool detecta Pacientes de otro establecimiento ya vinculados', () => {
  const pool = [P[0], P[1]];
  assert.deepEqual(vinculadosFueraDelPool(pool, [P[0], P[2]]).map((a) => a.id), ['a3']);
  assert.deepEqual(vinculadosFueraDelPool(pool, [P[0]]), []);
});

test('BIT-19-02: Robo y Fallecimiento exigen Paciente; los demas tipos no', () => {
  assert.deepEqual(TIPOS_QUE_EXIGEN_PACIENTE, ['robo', 'fallecimiento']);
  for (const tipo of ['clima', 'otro', 'trabajo', '']) assert.equal(validarSeleccion({ tipo, seleccionados: [] }), null);
});

test('normalizarCausas: solo aplica a Fallecimiento; recorta; ignora vacios y Pacientes no seleccionados', () => {
  const r = normalizarCausas({ tipo: 'fallecimiento', seleccionados: ['a1', 'a2'], causa: '  Cólico  ',
    causasPorPaciente: { a1: '  ', a2: ' Traumatismo ', a9: 'de otro' } });
  assert.deepEqual(r, { causa: 'Cólico', causas: { a2: 'Traumatismo' }, error: null });
  assert.deepEqual(normalizarCausas({ tipo: 'robo', seleccionados: ['a1'], causa: 'x', causasPorPaciente: { a1: 'y' } }), { causa: '', causas: {}, error: null });
  assert.deepEqual(normalizarCausas({ tipo: 'fallecimiento', seleccionados: ['a1'] }), { causa: '', causas: {}, error: null });
});

test('normalizarCausas: tope de caracteres en el hecho y por Paciente', () => {
  const larga = 'x'.repeat(MAX_CAUSA + 1);
  assert.match(normalizarCausas({ tipo: 'fallecimiento', seleccionados: ['a1'], causa: larga }).error, /500/);
  assert.match(normalizarCausas({ tipo: 'fallecimiento', seleccionados: ['a1'], causasPorPaciente: { a1: larga } }).error, /500/);
  assert.equal(normalizarCausas({ tipo: 'fallecimiento', seleccionados: ['a1'], causa: 'x'.repeat(MAX_CAUSA) }).error, null);
});

test('causasDeNovedad toma las causas propias de los vinculos leidos', () => {
  assert.deepEqual(causasDeNovedad({ novedades_animales: [{ animal_id: 'a1', causa: null }, { animal_id: 'a2', causa: 'Vejez' }] }), { a2: 'Vejez' });
  assert.deepEqual(causasDeNovedad(null), {});
  assert.deepEqual(causasDeNovedad({}), {});
});
