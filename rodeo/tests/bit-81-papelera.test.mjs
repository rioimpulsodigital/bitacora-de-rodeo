// BIT-81 — Papelera transversal: modelo de permisos/bloqueos y contrato frontend↔SQL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  textoBloqueos, tieneBloqueos, puedeEnviarAPapelera, mensajeConfirmarEnvio, avisoFoto, TEXTOS_ENVIO,
} from '../js/modules/papelera/modelo.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (...p) => readFileSync(join(RAIZ, ...p), 'utf8').replace(/\r\n/g, '\n');
const perfil = (rol, extra = {}) => ({ id: 'u1', rol, activo: true, ...extra });

test('textoBloqueos describe las dependencias en español y omite las nulas', () => {
  assert.equal(textoBloqueos({ atenciones: 2, novedades: 1 }), '2 atención(es) clínica(s), 1 novedad(es)');
  assert.equal(textoBloqueos({ pacientes: 3, observaciones: 0 }), '3 paciente(s) asignado(s)');
  assert.equal(textoBloqueos({}), '');
  assert.equal(textoBloqueos(null), '');
  assert.equal(textoBloqueos({ otra_cosa: 4 }), '4 otra_cosa');
  assert.equal(tieneBloqueos({ estado: 1 }), true);
  assert.equal(tieneBloqueos({ estado: 0 }), false);
});

test('las etiquetas de bloqueo coinciden con las del servidor', () => {
  const sql = leer('js', 'modules', 'papelera', 'migration-BIT-81-papelera-transversal.sql');
  for (const frase of ['atención(es) clínica(s)', 'novedad(es)', 'observación(es)', 'visita(s)', 'paciente(s) asignado(s)',
    'asignación(es) histórica(s) de paciente', 'registro(s) de estado del paciente (robo / fallecimiento)']) {
    assert.ok(sql.includes(frase), `el SQL no contiene "${frase}"`);
  }
});

test('quién ve "Enviar a la Papelera" por entidad y rol', () => {
  const quien = (entidad, rol, reg) => puedeEnviarAPapelera(perfil(rol), entidad, reg);
  // Novedades: solo ADMINISTRADOR (regla vigente de BIT-48).
  assert.deepEqual(['ADMINISTRADOR', 'PROFESIONAL', 'OPERADOR_CAMPO', 'ASISTENTE_VETERINARIO'].map((r) => quien('novedad', r)), [true, false, false, false]);
  // Pacientes, Lotes y Visitas: ADMINISTRADOR y PROFESIONAL.
  for (const e of ['paciente', 'lote', 'visita']) {
    assert.deepEqual(['ADMINISTRADOR', 'PROFESIONAL', 'OPERADOR_CAMPO', 'ASISTENTE_VETERINARIO'].map((r) => quien(e, r)), [true, true, false, false], e);
  }
  // Observaciones: además, su autor.
  assert.equal(quien('observacion', 'ADMINISTRADOR'), true);
  assert.equal(quien('observacion', 'PROFESIONAL'), true);
  assert.equal(quien('observacion', 'OPERADOR_CAMPO', { created_by: 'u1' }), true);
  assert.equal(quien('observacion', 'OPERADOR_CAMPO', { created_by: 'otro' }), false);
  assert.equal(quien('observacion', 'OPERADOR_CAMPO', {}), false);
  assert.equal(quien('observacion', 'ASISTENTE_VETERINARIO', { created_by: 'u1' }), false);
});

test('un perfil inactivo, ausente o sin id no ve la acción; una entidad desconocida tampoco', () => {
  assert.equal(puedeEnviarAPapelera(perfil('ADMINISTRADOR', { activo: false }), 'paciente'), false);
  assert.equal(puedeEnviarAPapelera({ rol: 'ADMINISTRADOR' }, 'paciente'), false);
  assert.equal(puedeEnviarAPapelera(null, 'paciente'), false);
  assert.equal(puedeEnviarAPapelera(perfil('OPERADOR_CAMPO', { id: undefined }), 'observacion', { created_by: undefined }), false);
  assert.equal(puedeEnviarAPapelera(perfil('ADMINISTRADOR'), 'atencion'), false, 'las Atenciones Clínicas se anulan, no van a la Papelera');
  assert.equal(puedeEnviarAPapelera(perfil('ADMINISTRADOR'), 'jornada'), false, 'las Jornadas conservan su flujo propio');
});

test('textos de confirmación y aviso de foto', () => {
  for (const e of Object.keys(TEXTOS_ENVIO)) {
    assert.match(mensajeConfirmarEnvio(e), /Papelera/);
    assert.match(TEXTOS_ENVIO[e].ok, /enviad[oa] a la Papelera/);
  }
  assert.equal(avisoFoto('retirada'), '');
  assert.equal(avisoFoto('sin-foto'), '');
  assert.match(avisoFoto('pendiente'), /foto/);
});

// Contrato: cada RPC que invoca el frontend existe en el SQL versionado, con los mismos nombres de parámetro.
test('las RPC del frontend existen en el SQL con sus parámetros', () => {
  const sqlTodo = ['novedades/migration-BIT-48-papelera-novedades.sql', 'jornadas/migration-BIT-49-papelera-jornadas.sql',
    'papelera/migration-BIT-81-papelera-transversal.sql'].map((f) => leer('js', 'modules', ...f.split('/'))).join('\n');
  const firmas = new Map();
  for (const m of sqlTodo.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(([^)]*)\)/g)) {
    firmas.set(m[1], [...m[2].matchAll(/\b(p_\w+|novedad_id)\b\s+\w+/g)].map((x) => x[1]));
  }
  const fuente = leer('js', 'modules', 'papelera', 'services.js') + leer('js', 'modules', 'novedades', 'services.js');
  let vistas = 0;
  for (const m of fuente.matchAll(/rpc\('(\w+)'(?:,\s*\{([^}]*)\})?/g)) {
    if (!firmas.has(m[1])) continue; // otras RPC (BIT-19, BIT-38…) se validan en sus propias pruebas
    vistas++;
    const usados = [...(m[2] ?? '').matchAll(/(\w+):/g)].map((x) => x[1]);
    for (const u of usados) assert.ok(firmas.get(m[1]).includes(u), `${m[1]}: el parámetro ${u} no existe en el SQL (${firmas.get(m[1])})`);
  }
  assert.ok(vistas >= 20, `se esperaban ≥20 RPC de Papelera, hay ${vistas}`);
});

// Contrato: el cliente nunca borra ni escribe deleted_at por su cuenta.
function archivosJs(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? archivosJs(p) : p.endsWith('.js') ? [p] : [];
  });
}
test('el frontend no hace DELETE físico ni escribe deleted_at / deleted_by', () => {
  const protegidas = /\.from\('(animales|lotes|visitas|observaciones_campo|novedades_establecimiento|jornadas)'\)\s*\.delete\(/;
  for (const f of archivosJs(join(RAIZ, 'js'))) {
    const t = readFileSync(f, 'utf8');
    assert.doesNotMatch(t, protegidas, `${f}: DELETE físico sobre una entidad de la Papelera`);
    assert.doesNotMatch(t, /\b(deleted_at|deleted_by)\s*:/, `${f}: escribe deleted_at/deleted_by`);
  }
});
