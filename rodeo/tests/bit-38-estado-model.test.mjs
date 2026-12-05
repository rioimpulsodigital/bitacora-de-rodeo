import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { contarEstados, etiquetaEstado, etiquetaAccion, sustentoInactivo, elegibleParaEvento, restauracionTrasFallecimiento } from '../js/modules/animales/estado-model.js';

test('los conteos derivan de los pacientes sin perder registros', () => {
  const pacientes = Array.from({ length: 20 }, (_, i) => ({
    id: String(i), paciente_estado: { vital: 'vivo', presencia: 'presente', version: 1 },
  }));
  assert.deepEqual(contarEstados(pacientes),
    { presentes: 20, robados: 0, fallecidos: 0, porConfirmar: 0, registros: 20 });
  pacientes[0].paciente_estado = { vital: 'vivo', presencia: 'robado', version: 2 };
  pacientes[1].paciente_estado = { vital: 'vivo', presencia: 'robado', version: 2 };
  assert.deepEqual(contarEstados(pacientes),
    { presentes: 18, robados: 2, fallecidos: 0, porConfirmar: 0, registros: 20 });
  pacientes[0].paciente_estado = { vital: 'vivo', presencia: 'presente', version: 3 };
  pacientes[2].paciente_estado = { vital: 'fallecido', presencia: 'no_determinada', version: 2 };
  assert.deepEqual(contarEstados(pacientes),
    { presentes: 18, robados: 1, fallecidos: 1, porConfirmar: 0, registros: 20 });
});

test('un paciente sin confirmación queda Por confirmar', () => {
  assert.equal(etiquetaEstado(null), 'Por confirmar');
  assert.deepEqual(contarEstados([{ id: 'a' }]),
    { presentes: 0, robados: 0, fallecidos: 0, porConfirmar: 1, registros: 1 });
});

test('el tipo de cambio se muestra sin datos privados', () => {
  assert.equal(etiquetaAccion('confirmar_robo'), 'Confirmación de Robo');
  assert.equal(etiquetaAccion(undefined), 'Cambio confirmado');
});

test('advierte solo si el cambio vigente es visible y su Novedad dejó de estar activa', () => {
  const estado = { version: 2 };
  const cambios = [{ version: 2, accion: 'confirmar_robo', novedad_referencia_id: 'n1' }, { version: 1 }];
  assert.equal(sustentoInactivo(estado, cambios, [{ id: 'n1', tipo: 'robo' }]), false);
  assert.equal(sustentoInactivo(estado, cambios, []), true);
  assert.equal(sustentoInactivo(estado, [], []), false);
  assert.equal(sustentoInactivo({ version: 3 }, cambios, []), false);
});

test('advierte si la Novedad visible cambió a un tipo incompatible', () => {
  const cambio = (accion) => [{ version: 1, accion, novedad_referencia_id: 'n1' }];
  const con = (accion, tipo) => sustentoInactivo({ version: 1 }, cambio(accion), [{ id: 'n1', tipo }]);
  assert.equal(con('confirmar_robo', 'otro'), true);
  assert.equal(con('confirmar_robo', 'fallecimiento'), true);
  assert.equal(con('confirmar_fallecimiento', 'robo'), true);
  assert.equal(con('confirmar_fallecimiento', 'fallecimiento'), false);
});

test('un Robado es elegible para Fallecimiento y no para un nuevo Robo', () => {
  const robado = { vital: 'vivo', presencia: 'robado' };
  assert.equal(elegibleParaEvento('fallecimiento', robado), true);
  assert.equal(elegibleParaEvento('robo', robado), false);
  const fallecido = { vital: 'fallecido', presencia: 'no_determinada' };
  assert.equal(elegibleParaEvento('fallecimiento', fallecido), false);
  assert.equal(elegibleParaEvento('robo', fallecido), false);
  assert.equal(elegibleParaEvento('robo', { vital: 'desconocido', presencia: 'no_determinada' }), true);
});

test('volver a Robado solo al rectificar un Fallecimiento vigente que lo acredita', () => {
  const base = { version: 3, accion: 'confirmar_fallecimiento', establecimiento_id: 'e1', vital_anterior: 'vivo', presencia_anterior: 'robado', fecha_efectiva: '2026-01-02' };
  const ver = (cambio, version = 3, est = 'e1') => restauracionTrasFallecimiento({ version }, [cambio], est);
  assert.deepEqual(ver(base), { vital: 'vivo', presencia: 'robado', fechaMinima: '2026-01-02' });
  assert.equal(ver({ ...base, vital_anterior: 'desconocido' }).vital, 'desconocido');
  assert.equal(ver({ ...base, presencia_anterior: 'presente' }), null);
  assert.equal(ver({ ...base, accion: 'rectificar' }), null);
  assert.equal(ver(base, 4), null);
  assert.equal(ver(base, 3, 'e2'), null);
  assert.equal(restauracionTrasFallecimiento({ version: 3 }, [], 'e1'), null);
});
