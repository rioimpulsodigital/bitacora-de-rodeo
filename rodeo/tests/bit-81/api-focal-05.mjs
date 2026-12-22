// BIT-81 — 05: pruebas FOCALES del delta a través de la API REAL del Laboratorio (PostgREST + GoTrue): H1 (traslado de pacientes en la Papelera),
// historiales con la estructura real y Jornada con Visita. No repite la batería completa (api-negativos-lab.mjs).
// Solo cuentas y datos ficticios ("T81A"). Nada sale de 127.0.0.1. Las claves y la contraseña se leen del propio Lab en memoria
// y nunca se imprimen. Uso (con el Lab levantado): node rodeo/tests/bit-81/api-focal-05.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

const LAB = 'C:/Desarrollo_Lab/bitacora-de-rodeo';
const API = 'http://127.0.0.1:25421';
const env = Object.fromEntries((await readFile(`${LAB}/.local-credentials.env`, 'utf8')).split(/\r?\n/)
  .filter((l) => l.includes('=')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '')]; }));
const password = (await readFile(`${LAB}/.lab-user-password`, 'utf8')).trim();
if (!API.startsWith('http://127.0.0.1')) throw Error('Solo Laboratorio local');

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` :: ${detail}`}\n`); };
const psql = (sql) => {
  const r = spawnSync('docker', ['exec', '-i', 'rio74-db', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At', '-q'], { input: sql, encoding: 'utf8' });
  if (r.status !== 0) throw Error(`psql: ${r.stderr.slice(0, 300)}`);
  return r.stdout.trim();
};

async function login(email) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: env.ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const j = await r.json();
  if (!j.access_token) throw Error(`login ${email}: ${r.status}`);
  return j.access_token;
}
async function call(method, path, token, body, extra = {}) {
  const r = await fetch(`${API}${path}`, { method, headers: { apikey: env.ANON_KEY, Authorization: `Bearer ${token ?? env.ANON_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...extra }, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
  const txt = await r.text();
  let json = null; try { json = JSON.parse(txt); } catch { /* binario o vacío */ }
  return { status: r.status, json, code: json?.code, msg: json?.message ?? txt.slice(0, 160) };
}
const rpc = (name, args, token) => call('POST', `/rest/v1/rpc/${name}`, token, args);
const denied = (r) => r.status === 401 || r.status === 403 || r.code === '42501';
const ALFA = '11111111-1111-4111-8111-111111111111';
const ID = (n) => `81b00000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BETA = '22222222-2222-4222-8222-222222222222';
const T = { pEl: ID(1), pAct: ID(2), pHist: ID(3), pFoto: ID(4), vis: ID(5), pRest: ID(6) };
const SOLO_ALFA = (id) => psql(`SELECT establecimiento_actual_id FROM public.animales WHERE id = '${id}'`);

const limpiar = () => psql(`
  DELETE FROM public.animales_tutores_historial WHERE animal_id IN (SELECT id FROM public.animales WHERE nombre LIKE 'T81B%');
  DELETE FROM public.animales_ubicaciones_historial WHERE animal_id IN (SELECT id FROM public.animales WHERE nombre LIKE 'T81B%');
  DELETE FROM public.visitas WHERE notas LIKE 'T81B%';
  DELETE FROM public.jornadas WHERE notas LIKE 'T81B%';
  DELETE FROM public.lotes_animales WHERE animal_id IN (SELECT id FROM public.animales WHERE nombre LIKE 'T81B%');
  DELETE FROM public.animales WHERE nombre LIKE 'T81B%';
  SELECT (SELECT count(*) FROM public.animales WHERE nombre LIKE 'T81B%') + (SELECT count(*) FROM public.visitas WHERE notas LIKE 'T81B%')
       + (SELECT count(*) FROM public.jornadas WHERE notas LIKE 'T81B%');`).split('\n').pop();
const uid = (email) => psql(`SELECT id FROM auth.users WHERE email = '${email}'`);

const tokens = {};
let habilitada = null;
try {
  limpiar();
  for (const [k, e] of Object.entries({ admin: 'admin@lab.invalid', prof: 'profesional@lab.invalid', op: 'operador@lab.invalid', profB: 'profesional-beta@lab.invalid', opB: 'operador-beta@lab.invalid' })) tokens[k] = await login(e);
  const U = { admin: uid('admin@lab.invalid'), prof: uid('profesional@lab.invalid') };
  psql(`
    SELECT set_config('request.jwt.claim.sub','${U.admin}',false);
    INSERT INTO public.animales (id, establecimiento_actual_id, nombre, especie) VALUES
      ('${T.pEl}','${ALFA}','T81B paciente a eliminar','equino'),('${T.pAct}','${ALFA}','T81B paciente activo','equino'),
      ('${T.pHist}','${ALFA}','T81B paciente con historial','equino'),('${T.pRest}','${ALFA}','T81B paciente a restaurar','equino');`);

  // ═ 1. H1 · bit70_trasladar_paciente sobre un paciente en la Papelera ═
  const traslado = (id, token) => rpc('bit70_trasladar_paciente', { p_animal_id: id, p_origen_id: ALFA, p_destino_id: BETA, p_foto_origen_path: null, p_foto_destino_path: null }, token);
  let r = await rpc('soft_delete_animal', { p_animal_id: T.pEl }, tokens.admin);
  check('H1 · el administrador envía el paciente a la Papelera', r.status < 300, `${r.status} ${r.msg}`);
  r = await traslado(T.pEl, tokens.admin);
  check('H1 · el traslado del paciente en la Papelera se rechaza (el administrador accede a ambos establecimientos)', r.status >= 400 && /Papelera/.test(r.msg || ''), `${r.status} ${r.msg}`);
  check('H1 · el paciente sigue en el establecimiento de origen', SOLO_ALFA(T.pEl) === ALFA);
  r = await rpc('listar_animales_papelera', { p_establecimiento_id: ALFA }, tokens.admin);
  check('H1 · y sigue apareciendo en la Papelera de origen', Array.isArray(r.json) && r.json.some((x) => x.id === T.pEl), `${r.status}`);
  r = await rpc('listar_animales_papelera', { p_establecimiento_id: BETA }, tokens.admin);
  check('H1 · y no apareció en la Papelera del destino', Array.isArray(r.json) && !r.json.some((x) => x.id === T.pEl), `${r.status}`);
  r = await traslado(T.pEl, tokens.prof);
  check('H1 · un profesional sin acceso al destino tampoco lo traslada', r.status >= 400, `${r.status} ${r.msg}`);
  r = await rpc('restore_animal', { p_animal_id: T.pEl }, tokens.admin);
  check('H1 · la restauración sigue funcionando', r.status < 300 && SOLO_ALFA(T.pEl) === ALFA, `${r.status} ${r.msg}`);
  r = await traslado(T.pAct, tokens.admin);
  check('H1 · un paciente activo se traslada como siempre', r.status < 300 && SOLO_ALFA(T.pAct) === BETA, `${r.status} ${r.msg}`);
  r = await traslado(T.pEl, tokens.admin);
  check('H1 · y el recién restaurado también se traslada (ya está activo)', r.status < 300 && SOLO_ALFA(T.pEl) === BETA, `${r.status} ${r.msg}`);

  // ═ 2. Historiales con la estructura real, escritos por la API (policy INSERT por establecimiento) ═
  r = await call('POST', '/rest/v1/animales_tutores_historial', tokens.prof, { animal_id: T.pHist, fecha_inicio: new Date().toISOString() });
  check('Historial · el profesional inserta historial de tutores por la API', r.status === 201, `${r.status} ${r.msg}`);
  r = await call('POST', '/rest/v1/animales_ubicaciones_historial', tokens.prof, { animal_id: T.pHist, establecimiento_id: ALFA, fecha_inicio: new Date().toISOString() });
  check('Historial · y de ubicaciones, con establecimiento', r.status === 201, `${r.status} ${r.msg}`);
  r = await call('POST', '/rest/v1/animales_tutores_historial', tokens.opB, { animal_id: T.pHist });
  check('Historial · un operador de otro establecimiento no puede escribirlo', denied(r), `${r.status} ${r.msg}`);
  r = await call('POST', '/rest/v1/animales_tutores_historial', null, { animal_id: T.pHist });
  check('Historial · anónimo tampoco', denied(r), `${r.status} ${r.msg}`);
  r = await call('PATCH', `/rest/v1/animales_tutores_historial?animal_id=eq.${T.pHist}`, tokens.admin, { fecha_fin: new Date().toISOString() });
  check('Historial · no se puede editar (ninguna fila afectada o denegado)', denied(r) || (Array.isArray(r.json) && r.json.length === 0), `${r.status}`);
  r = await call('DELETE', `/rest/v1/animales_ubicaciones_historial?animal_id=eq.${T.pHist}`, tokens.admin);
  check('Historial · no se puede borrar', denied(r) || (Array.isArray(r.json) && r.json.length === 0), `${r.status}`);
  r = await rpc('soft_delete_animal', { p_animal_id: T.pHist }, tokens.admin);
  check('Historial · con historia, el paciente no va a la Papelera y el motivo es visible', r.status >= 400 && /historial de tutores/.test(r.msg || '') && /historial de ubicaci/.test(r.msg || ''), `${r.status} ${r.msg}`);
  r = await rpc('hard_delete_animal', { p_animal_id: T.pHist }, tokens.admin);
  check('Historial · la eliminación definitiva se rechaza', r.status >= 400, `${r.status} ${r.msg}`);
  check('Historial · la historia y el paciente siguen intactos', psql(`SELECT (SELECT count(*) FROM public.animales WHERE id='${T.pHist}' AND deleted_at IS NULL) || '/' || (SELECT count(*) FROM public.animales_tutores_historial WHERE animal_id='${T.pHist}') || '/' || (SELECT count(*) FROM public.animales_ubicaciones_historial WHERE animal_id='${T.pHist}')`) === '1/1/1');

  // ═ 3. Jornada con Visita (regla BIT-49 sin cambios) ═
  habilitada = psql(`SELECT jornada_habilitada FROM public.establecimientos_usuarios WHERE perfil_id='${U.prof}' AND establecimiento_id='${ALFA}'`);
  psql(`UPDATE public.establecimientos_usuarios SET jornada_habilitada = true WHERE perfil_id='${U.prof}' AND establecimiento_id='${ALFA}'`);
  r = await call('POST', '/rest/v1/jornadas', tokens.prof, { profesional_id: U.prof, establecimiento_id: ALFA, fecha: '2031-05-05', hora_llegada: '09:00', notas: 'T81B jornada' });
  const jornadaId = r.json?.[0]?.id;
  check('Jornada · el profesional la crea por la API (GRANT INSERT por columna + policy BIT-61)', r.status === 201 && !!jornadaId, `${r.status} ${r.msg}`);
  r = await call('POST', '/rest/v1/jornadas', tokens.prof, { profesional_id: U.prof, establecimiento_id: BETA, fecha: '2031-05-06', hora_llegada: '09:00', notas: 'T81B ajena' });
  check('Jornada · no la crea en un establecimiento sin acceso', denied(r), `${r.status} ${r.msg}`);
  r = await call('PATCH', `/rest/v1/jornadas?id=eq.${jornadaId}`, tokens.prof, { establecimiento_id: BETA });
  check('Jornada · el establecimiento no se puede cambiar (GRANT por columna)', denied(r), `${r.status} ${r.msg}`);
  r = await call('POST', '/rest/v1/visitas', tokens.prof, { id: T.vis, establecimiento_id: ALFA, jornada_id: jornadaId, fecha: '2031-05-05', tipo: 'sanitaria', estado: 'programada', notas: 'T81B visita' });
  check('Jornada · la Visita se crea apuntando a la Jornada por la API', r.status === 201, `${r.status} ${r.msg}`);
  r = await rpc('soft_delete_jornada', { p_jornada_id: jornadaId }, tokens.prof);
  check('Jornada · con Visita activa la Jornada se envía a la Papelera (regla BIT-49 vigente, sin cambios)', r.status < 300, `${r.status} ${r.msg}`);
  r = await call('GET', `/rest/v1/visitas?id=eq.${T.vis}&select=id,jornada_id,jornadas(id,fecha)`, tokens.prof);
  check('Jornada · la Visita sigue activa; el embed de la Jornada eliminada vuelve vacío (no rompe la consulta)', r.status === 200 && r.json?.length === 1 && (r.json[0].jornadas === null || r.json[0].jornadas === undefined), `${r.status} ${JSON.stringify(r.json)?.slice(0, 160)}`);
  r = await call('GET', `/rest/v1/jornadas?id=eq.${jornadaId}&select=id`, tokens.prof);
  check('Jornada · la lista de Jornadas ya no la muestra', r.status === 200 && r.json?.length === 0, `${r.status}`);
  r = await rpc('hard_delete_jornada', { p_jornada_id: jornadaId }, tokens.admin);
  check('Jornada · la eliminación definitiva sigue bloqueada por la Visita (BIT-49)', r.status >= 400, `${r.status} ${r.msg}`);
  // Consultas de informes (BIT-12): cada fuente por separado; la Visita sigue contando y la Jornada eliminada no.
  r = await call('GET', `/rest/v1/visitas?select=id,fecha,tipo,estado,notas,establecimiento_id,lote_id,alcance,categoria,acciones_realizadas&created_by=eq.${U.prof}&fecha=gte.2031-05-05&fecha=lte.2031-05-05`, tokens.prof);
  const visInf = r.json?.length;
  r = await call('GET', `/rest/v1/jornadas?select=id,fecha&profesional_id=eq.${U.prof}&deleted_at=is.null&fecha=gte.2031-05-05&fecha=lte.2031-05-05`, tokens.prof);
  check('Informes · la consulta de Visitas del informe sigue devolviendo la Visita y la de Jornadas ya no devuelve la eliminada', visInf === 1 && r.status === 200 && r.json?.length === 0, `visitas=${visInf} jornadas=${r.json?.length}`);
} catch (e) {
  check('excepción integrada', false, String(e.message).slice(0, 300));
} finally {
  let resto = '?';
  try {
    if (habilitada !== null) psql(`UPDATE public.establecimientos_usuarios SET jornada_habilitada = ${habilitada === 't'} WHERE perfil_id=(SELECT id FROM auth.users WHERE email='profesional@lab.invalid') AND establecimiento_id='${ALFA}'`);
    resto = limpiar();
  } catch (e) { resto = `error: ${e.message}`; }
  check('datos ficticios de la corrida retirados (0 residuos)', resto === '0', resto);
  check('jornada_habilitada del profesional como antes', habilitada === null || psql(`SELECT jornada_habilitada FROM public.establecimientos_usuarios WHERE perfil_id=(SELECT id FROM auth.users WHERE email='profesional@lab.invalid') AND establecimiento_id='${ALFA}'`) === habilitada);
  const ok = results.every((x) => x.ok);
  await mkdir('.bit81-01/evidence', { recursive: true });
  await writeFile('.bit81-01/evidence/api-focal-05-result.json', JSON.stringify({ total: results.length, pass: results.filter((x) => x.ok).length, checks: results }, null, 2));
  process.stdout.write(`TOTAL: ${results.filter((x) => x.ok).length}/${results.length}\nRESULTADO: ${ok ? 'PASS' : 'FAIL'}\n`);
  process.exit(ok ? 0 : 1);
}
