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
    'asignación(es) histórica(s) de paciente', 'registro(s) de estado del paciente (robo / fallecimiento)',
    'registro(s) de historial de tutores', 'registro(s) de historial de ubicación o traslado']) {
    assert.ok(sql.includes(frase), `el SQL no contiene "${frase}"`);
  }
  // Paridad exacta clave por clave: cada WHEN 'clave' THEN 'texto' del SQL produce el mismo texto en el cliente.
  const bloque = sql.slice(sql.indexOf('bit81_texto_bloqueos(p jsonb)'), sql.indexOf('-- 2.4'));
  const pares = [...bloque.matchAll(/WHEN '(\w+)' THEN '([^']+)'/g)];
  assert.ok(pares.length >= 9, `se esperaban ≥9 etiquetas en el SQL, hay ${pares.length}`);
  for (const [, clave, texto] of pares) assert.equal(textoBloqueos({ [clave]: 2 }), `2 ${texto}`, `la clave ${clave} difiere entre SQL y cliente`);
});

test('los historiales del Paciente bloquean con motivo visible y no tienen salida de borrado', () => {
  const sql = leer('js', 'modules', 'papelera', 'migration-BIT-81-papelera-transversal.sql');
  for (const tabla of ['animales_tutores_historial', 'animales_ubicaciones_historial']) {
    assert.ok(sql.includes(`'animales<-${tabla}.animal_id'`), `${tabla}: falta en la lista de FKs conocidas de la migración`);
    assert.ok(sql.includes(`bit81_contar('${tabla}', 'animal_id', p_id)`), `${tabla}: no cuenta como bloqueo`);
    for (const f of ['preflight-BIT-81-papelera.sql']) assert.ok(leer('js', 'modules', 'papelera', f).includes(`animales<-${tabla}.animal_id`), `${tabla}: falta en ${f}`);
    assert.doesNotMatch(sql, new RegExp(`DELETE FROM public\\.${tabla}`), `${tabla}: la Papelera no borra historia`);
  }
  assert.equal(textoBloqueos({ historial_tutores: 1, historial_ubicaciones: 3 }),
    '1 registro(s) de historial de tutores, 3 registro(s) de historial de ubicación o traslado');
  assert.equal(tieneBloqueos({ historial_tutores: 1 }), true);
});

test('el DELETE directo se cierra, se conserva la baseline y el rollback no la reconstruye de memoria', () => {
  const mig = leer('js', 'modules', 'papelera', 'migration-BIT-81-papelera-transversal.sql');
  const rb = leer('js', 'modules', 'papelera', 'rollback-BIT-81-papelera-transversal.sql');
  assert.match(mig, /REVOKE DELETE, TRUNCATE ON public\.%I FROM PUBLIC, anon, authenticated/);
  assert.match(mig, /DROP POLICY %I ON public\.%I/);
  for (const t of ['animales', 'lotes', 'visitas', 'observaciones_campo', 'novedades_establecimiento']) assert.ok(mig.includes(`'${t}'`), t);
  assert.doesNotMatch(mig, /REVOKE[^;]*lotes_animales/i, 'la desvinculación Paciente↔Lote no se cierra');
  assert.match(mig, /CREATE TABLE public\.bit81_baseline/);
  assert.match(mig, /REVOKE ALL ON public\.bit81_baseline FROM PUBLIC, anon, authenticated/);
  assert.match(rb, /falta public\.bit81_baseline/, 'el rollback debe negarse si falta la baseline');
  assert.match(rb, /FROM public\.bit81_baseline b ORDER BY b\.orden/);
  assert.match(rb, /DROP TABLE public\.bit81_baseline/);
  // Storage: policy aditiva para la foto de un paciente en la Papelera.
  assert.match(mig, /CREATE POLICY bit81_fotos_delete_restrictiva ON storage\.objects AS RESTRICTIVE FOR DELETE/);
  assert.match(rb, /DROP POLICY IF EXISTS bit81_fotos_delete_restrictiva ON storage\.objects/);
});

test('el borrado definitivo de un paciente informa la foto: compartida, pendiente o retirada de verdad', () => {
  const svc = leer('js', 'modules', 'papelera', 'services.js');
  assert.match(svc, /foto_compartida/);
  assert.match(svc, /retirados\.length === 0/, 'Storage puede responder sin error y sin retirar nada: debe contarse como pendiente');
  assert.match(avisoFoto('compartida'), /otro paciente/);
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
  assert.match(avisoFoto('compartida'), /conserv/);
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

// BIT-81 — 05 (H1): la guardia de traslado vive en el trigger existente y no reescribe bit70_trasladar_paciente.
test('H1: bit81_proteger_papelera impide trasladar un registro en la Papelera (cualquier rol) y no toca la función de BIT-70', () => {
  const mig = leer('js', 'modules', 'papelera', 'migration-BIT-81-papelera-transversal.sql');
  const f = mig.slice(mig.indexOf('CREATE OR REPLACE FUNCTION public.bit81_proteger_papelera()'), mig.indexOf('-- 3.2'));
  assert.match(f, /TG_OP = 'UPDATE' AND OLD\.deleted_at IS NOT NULL/, 'la guardia solo actúa sobre registros que YA estaban en la Papelera');
  assert.match(f, /establecimiento_actual_id/); assert.match(f, /'establecimiento_id'/);
  assert.match(f, /no se puede trasladar/);
  // La guardia va ANTES del bloque que depende del rol: no la evita ningún rol ni función SECURITY DEFINER.
  assert.ok(f.indexOf('no se puede trasladar') < f.indexOf("current_user IN ('authenticated', 'anon')"));
  assert.doesNotMatch(mig, /CREATE (OR REPLACE )?FUNCTION public\.bit70_trasladar_paciente/, 'no se reescribe la función de BIT-70');
  assert.match(leer('js', 'modules', 'papelera', 'postflight-BIT-81-papelera.sql'), /no se puede trasladar/, 'el postflight verifica la guardia');
});

// BIT-81 — 05 (H2): la extracción de definiciones es solo lectura, por secciones acotadas y con control de completitud.
test('H2: definiciones-produccion-BIT-81-solo-lectura.sql tiene 10 secciones de solo lectura, con control y sin leer datos de la aplicación', () => {
  const t = leer('js', 'modules', 'papelera', 'definiciones-produccion-BIT-81-solo-lectura.sql');
  const partes = t.split(/^-- >>> SECCIÓN (S\d\d) — /m);
  const secciones = new Map(); for (let i = 1; i < partes.length; i += 2) secciones.set(partes[i], partes[i + 1].split('\n').slice(1).join('\n'));
  assert.deepEqual([...secciones.keys()], ['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10']);
  for (const [s, sql] of secciones) {
    const sinLiterales = sql.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");
    assert.match(sinLiterales, /^\s*(WITH|SELECT)\b/i, `${s}: debe empezar con WITH/SELECT`);
    assert.doesNotMatch(sinLiterales, /\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|GRANT|REVOKE|CREATE|ALTER)\b/i, `${s}: sin DML/DDL`);
    assert.doesNotMatch(sinLiterales, /\bFROM\s+public\.(animales|lotes|visitas|observaciones_campo|novedades_establecimiento|lotes_animales|jornadas|atenciones_clinicas)\b/i, `${s}: no lee datos de la aplicación`);
    assert.match(sql, /'#CONTROL'/, `${s}: fila de control`);
    assert.match(sql, /length\(definicion\) AS largo/, `${s}: columna largo`);
    assert.equal((sql.match(/;/g) || []).filter((_, i, a) => i === a.length - 1).length, 1);
  }
});
