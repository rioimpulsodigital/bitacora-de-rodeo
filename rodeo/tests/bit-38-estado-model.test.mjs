import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { contarEstados, etiquetaEstado, etiquetaAccion, sustentoInactivo } from '../js/modules/animales/estado-model.js';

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
  const cambios = [{ version: 2, novedad_referencia_id: 'n1' }, { version: 1 }];
  assert.equal(sustentoInactivo(estado, cambios, [{ id: 'n1' }]), false);
  assert.equal(sustentoInactivo(estado, cambios, []), true);
  assert.equal(sustentoInactivo(estado, [], []), false);
  assert.equal(sustentoInactivo({ version: 3 }, cambios, []), false);
});
