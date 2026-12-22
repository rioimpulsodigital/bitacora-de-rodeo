// BIT-81 — 03: pruebas NEGATIVAS y de dependencias a través de la API REAL del Laboratorio (PostgREST + GoTrue + Storage).
// Solo cuentas y datos ficticios ("T81A"). Nada sale de 127.0.0.1. Las claves y la contraseña se leen del propio Lab en memoria
// y nunca se imprimen. Uso (con el Lab levantado): node rodeo/tests/bit-81/api-negativos-lab.mjs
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
const ID = (n) => `81a00000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = { lote: ID(1), loteDep: ID(2), visita: ID(3), obsOp: ID(4), obsPr: ID(5), pac: ID(6), pacFoto: ID(7), pacHist: ID(8), nov: ID(9), pacLote: ID(10) };

const limpiar = () => psql(`
  DELETE FROM public.animales_tutores_historial WHERE animal_id IN (SELECT id FROM public.animales WHERE nombre LIKE 'T81A%');
  DELETE FROM public.animales_ubicaciones_historial WHERE animal_id IN (SELECT id FROM public.animales WHERE nombre LIKE 'T81A%');
  DELETE FROM public.novedades_animales WHERE novedad_id IN (SELECT id FROM public.novedades_establecimiento WHERE descripcion LIKE 'T81A%');
  DELETE FROM public.novedades_establecimiento WHERE descripcion LIKE 'T81A%';
  DELETE FROM public.observaciones_campo WHERE descripcion LIKE 'T81A%';
  DELETE FROM public.visitas WHERE notas LIKE 'T81A%';
  DELETE FROM public.lotes_animales WHERE animal_id IN (SELECT id FROM public.animales WHERE nombre LIKE 'T81A%');
  DELETE FROM public.animales WHERE nombre LIKE 'T81A%';
  DELETE FROM public.lotes WHERE nombre LIKE 'T81A%';
  SELECT (SELECT count(*) FROM public.animales WHERE nombre LIKE 'T81A%') + (SELECT count(*) FROM public.lotes WHERE nombre LIKE 'T81A%')
       + (SELECT count(*) FROM public.visitas WHERE notas LIKE 'T81A%') + (SELECT count(*) FROM public.observaciones_campo WHERE descripcion LIKE 'T81A%')
       + (SELECT count(*) FROM public.novedades_establecimiento WHERE descripcion LIKE 'T81A%');`).split('\n').pop();
const uid = (email) => psql(`SELECT id FROM auth.users WHERE email = '${email}'`);
const setActivo = (nombre, activo) => psql(`SELECT set_config('request.jwt.claim.sub','',false); UPDATE public.perfiles SET activo = ${activo} WHERE nombre = '${nombre}'`);

const tokens = {};
let fotoPath = null;
try {
  limpiar();
  for (const [k, e] of Object.entries({ admin: 'admin@lab.invalid', prof: 'profesional@lab.invalid', op: 'operador@lab.invalid', profB: 'profesional-beta@lab.invalid', opB: 'operador-beta@lab.invalid' })) tokens[k] = await login(e);
  tokens.anon = null;
  const U = { admin: uid('admin@lab.invalid'), prof: uid('profesional@lab.invalid'), op: uid('operador@lab.invalid') };

  // ── Siembra (como postgres; las observaciones con la identidad de su autor por el trigger de BIT-63) ──
  psql(`
    SELECT set_config('request.jwt.claim.sub','${U.admin}',false);
    INSERT INTO public.lotes (id, establecimiento_id, nombre) VALUES ('${T.lote}','${ALFA}','T81A lote libre'),('${T.loteDep}','${ALFA}','T81A lote con paciente');
    INSERT INTO public.animales (id, establecimiento_actual_id, nombre, especie) VALUES
      ('${T.pac}','${ALFA}','T81A paciente limpio','equino'),('${T.pacFoto}','${ALFA}','T81A paciente con foto','equino'),
      ('${T.pacHist}','${ALFA}','T81A con historial','equino'),('${T.pacLote}','${ALFA}','T81A en lote','equino');
    INSERT INTO public.lotes_animales (id, animal_id, lote_id) VALUES (gen_random_uuid(),'${T.pacLote}','${T.loteDep}');
    INSERT INTO public.animales_ubicaciones_historial (animal_id) VALUES ('${T.pacHist}');
    INSERT INTO public.visitas (id, establecimiento_id, fecha, tipo, estado, notas) VALUES ('${T.visita}','${ALFA}','2031-03-03','sanitaria','programada','T81A visita');
    INSERT INTO public.novedades_establecimiento (id, establecimiento_id, fecha, tipo, descripcion, created_by) VALUES ('${T.nov}','${ALFA}','2031-03-04','otro','T81A novedad','${U.prof}');
    SELECT set_config('request.jwt.claim.sub','${U.op}',false);
    INSERT INTO public.observaciones_campo (id, establecimiento_id, descripcion) VALUES ('${T.obsOp}','${ALFA}','T81A obs del operador');
    SELECT set_config('request.jwt.claim.sub','${U.prof}',false);
    INSERT INTO public.observaciones_campo (id, establecimiento_id, descripcion) VALUES ('${T.obsPr}','${ALFA}','T81A obs del profesional');`);
  const existe = (tabla, id) => psql(`SELECT count(*) FROM public.${tabla} WHERE id = '${id}'`) === '1';

  // ═ A. DELETE directo denegado a TODOS los roles de aplicación (incl. ADMINISTRADOR y anon) ═
  const tablas = [['lotes', T.lote], ['visitas', T.visita], ['observaciones_campo', T.obsPr], ['animales', T.pac], ['novedades_establecimiento', T.nov]];
  for (const rol of ['admin', 'prof', 'op', 'profB', 'opB', 'anon']) {
    let todas = true; const det = [];
    for (const [tabla, id] of tablas) {
      const r = await call('DELETE', `/rest/v1/${tabla}?id=eq.${id}`, tokens[rol]);
      const r2 = await call('DELETE', `/rest/v1/${tabla}?id=not.is.null`, tokens[rol]);
      if (!denied(r) || !denied(r2)) { todas = false; det.push(`${tabla}:${r.status}/${r2.status}`); }
    }
    check(`A · ${rol}: DELETE directo (por id y masivo) en las 5 tablas → denegado`, todas, det.join(' '));
  }
  check('A · ningún registro se perdió por esos intentos', tablas.every(([t, id]) => existe(t, id)));

  // ═ B. Escritura directa de deleted_at / deleted_by denegada ═
  for (const rol of ['admin', 'prof']) {
    const r = await call('PATCH', `/rest/v1/lotes?id=eq.${T.lote}`, tokens[rol], { deleted_at: new Date().toISOString() });
    check(`B · ${rol}: marcar deleted_at por la API → rechazado`, r.status >= 400 && psql(`SELECT deleted_at IS NULL FROM public.lotes WHERE id='${T.lote}'`) === 't', `${r.status} ${r.msg}`);
  }
  const ins = await call('POST', '/rest/v1/lotes', tokens.admin, { establecimiento_id: ALFA, nombre: 'T81A nace eliminado', deleted_at: new Date().toISOString() });
  check('B · crear un registro ya "eliminado" por la API → rechazado', ins.status >= 400 && psql(`SELECT count(*) FROM public.lotes WHERE nombre='T81A nace eliminado'`) === '0', `${ins.status} ${ins.msg}`);

  // ═ C. Matriz de funciones de la Papelera por rol (denegaciones) ═
  const casos = [
    ['prof', 'restore_lote', { p_lote_id: T.lote }], ['prof', 'hard_delete_lote', { p_lote_id: T.lote }],
    ['prof', 'listar_lotes_papelera', { p_establecimiento_id: ALFA }], ['op', 'soft_delete_lote', { p_lote_id: T.lote }],
    ['op', 'soft_delete_animal', { p_animal_id: T.pac }], ['op', 'soft_delete_visita', { p_visita_id: T.visita }],
    ['op', 'listar_animales_papelera', { p_establecimiento_id: ALFA }], ['prof', 'soft_delete_novedad', { novedad_id: T.nov }],
    ['op', 'soft_delete_observacion', { p_observacion_id: T.obsPr }], ['profB', 'soft_delete_lote', { p_lote_id: T.lote }],
    ['profB', 'soft_delete_animal', { p_animal_id: T.pac }], ['opB', 'soft_delete_observacion', { p_observacion_id: T.obsOp }],
    ['anon', 'soft_delete_lote', { p_lote_id: T.lote }], ['anon', 'hard_delete_animal', { p_animal_id: T.pac }],
  ];
  for (const [rol, fn, args] of casos) {
    const r = await rpc(fn, args, tokens[rol]);
    check(`C · ${rol} no puede ${fn}`, denied(r), `${r.status} ${r.code} ${r.msg}`);
  }
  check('C · tras todas las denegaciones nada quedó en la Papelera', psql(`SELECT (SELECT count(*) FROM public.lotes WHERE deleted_at IS NOT NULL)+(SELECT count(*) FROM public.animales WHERE deleted_at IS NOT NULL)+(SELECT count(*) FROM public.visitas WHERE deleted_at IS NOT NULL)+(SELECT count(*) FROM public.observaciones_campo WHERE deleted_at IS NOT NULL)`) === '0');

  // ═ D. Perfil INACTIVO: ningún rol envía, restaura ni elimina aunque su sesión siga vigente ═
  setActivo('Profesional Ficticio', 'false');
  for (const [fn, args] of [['soft_delete_lote', { p_lote_id: T.lote }], ['soft_delete_animal', { p_animal_id: T.pac }], ['soft_delete_visita', { p_visita_id: T.visita }]]) {
    const r = await rpc(fn, args, tokens.prof);
    check(`D · profesional INACTIVO no puede ${fn}`, denied(r), `${r.status} ${r.code} ${r.msg}`);
  }
  setActivo('Profesional Ficticio', 'true');
  const okProf = await rpc('soft_delete_lote', { p_lote_id: T.lote }, tokens.prof);
  check('D · reactivado, el mismo profesional sí puede (el rechazo era por el estado del perfil)', okProf.status < 300, `${okProf.status} ${okProf.msg}`);
  const rest0 = await rpc('restore_lote', { p_lote_id: T.lote }, tokens.admin);
  check('D · el administrador restaura', rest0.status < 300, `${rest0.status} ${rest0.msg}`);

  // ═ E. Dependencias con filas reales ═
  let r = await rpc('soft_delete_lote', { p_lote_id: T.loteDep }, tokens.admin);
  check('E · un lote con paciente asignado no se envía (motivo visible)', r.status === 400 && /paciente/.test(r.msg), `${r.status} ${r.msg}`);
  r = await rpc('soft_delete_animal', { p_animal_id: T.pacHist }, tokens.admin);
  check('E · un paciente con historial de ubicación no se envía (motivo visible)', r.status === 400 && /historial de ubicación/.test(r.msg), `${r.status} ${r.msg}`);
  r = await rpc('soft_delete_animal', { p_animal_id: T.pacLote }, tokens.admin);
  check('E · un paciente asignado a un lote sí se envía (la membresía no es historia clínica)', r.status < 300, `${r.status} ${r.msg}`);
  r = await rpc('hard_delete_animal', { p_animal_id: T.pacLote }, tokens.admin);
  check('E · eliminarlo exige confirmar las asignaciones a lotes', r.status === 400 && /Confirm/.test(r.msg), `${r.status} ${r.msg}`);
  r = await rpc('hard_delete_animal', { p_animal_id: T.pacLote, p_confirmar_membresias: true }, tokens.admin);
  check('E · confirmado, se elimina solo el paciente y su asignación; el lote permanece', r.status < 300 && existe('lotes', T.loteDep) && !existe('animales', T.pacLote), `${r.status} ${r.msg}`);
  r = await rpc('hard_delete_animal', { p_animal_id: T.pac }, tokens.admin);
  check('E · eliminar definitivamente un paciente que no está en la Papelera → rechazado', r.status === 400, `${r.status} ${r.msg}`);

  // ═ F. Exclusión de eliminados en la API y restauración ═
  r = await rpc('soft_delete_novedad', { novedad_id: T.nov }, tokens.admin);
  check('F · el administrador envía una novedad', r.status < 300, `${r.status} ${r.msg}`);
  const vis = await call('GET', `/rest/v1/novedades_establecimiento?id=eq.${T.nov}&select=id`, tokens.admin);
  check('F · la lectura normal ya no la devuelve (ni al administrador)', vis.status === 200 && vis.json.length === 0, `${vis.status} ${JSON.stringify(vis.json)}`);
  const pap = await rpc('listar_novedades_papelera', { p_establecimiento_id: ALFA }, tokens.admin);
  check('F · la Papelera sí la lista', pap.status === 200 && JSON.stringify(pap.json).includes('T81A novedad'), `${pap.status} ${pap.msg}`);
  r = await rpc('restore_novedad', { p_novedad_id: T.nov }, tokens.prof);
  check('F · el profesional no puede restaurarla', denied(r), `${r.status} ${r.msg}`);
  r = await rpc('restore_novedad', { p_novedad_id: T.nov }, tokens.admin);
  const vis2 = await call('GET', `/rest/v1/novedades_establecimiento?id=eq.${T.nov}&select=id`, tokens.admin);
  check('F · el administrador la restaura y reaparece', r.status < 300 && vis2.json.length === 1, `${r.status} ${r.msg}`);
  for (const [tabla, fn, arg, id] of [['visitas', 'soft_delete_visita', 'p_visita_id', T.visita], ['observaciones_campo', 'soft_delete_observacion', 'p_observacion_id', T.obsPr], ['lotes', 'soft_delete_lote', 'p_lote_id', T.lote]]) {
    const e = await rpc(fn, { [arg]: id }, tokens.admin);
    const v = await call('GET', `/rest/v1/${tabla}?id=eq.${id}&select=id`, tokens.admin);
    check(`F · ${tabla}: enviada, no se ve por la API`, e.status < 300 && v.json.length === 0, `${e.status} ${e.msg} ${JSON.stringify(v.json)}`);
  }
  r = await rpc('soft_delete_observacion', { p_observacion_id: T.obsOp }, tokens.op);
  check('F · el operador de campo envía SU observación', r.status < 300, `${r.status} ${r.msg}`);

  // ═ G. Storage real: la foto referenciada está protegida; si no se puede retirar, queda explícito ═
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  fotoPath = `${ALFA}/t81a-${Date.now()}.png`;
  const up = await fetch(`${API}/storage/v1/object/paciente-fotos/${fotoPath}`, { method: 'POST', headers: { apikey: env.ANON_KEY, Authorization: `Bearer ${tokens.admin}`, 'Content-Type': 'image/png' }, body: png });
  check('G · el administrador sube una foto sintética', up.status === 200, `${up.status} ${(await up.text()).slice(0, 120)}`);
  psql(`SELECT set_config('request.jwt.claim.sub','${U.admin}',false); UPDATE public.animales SET foto_path = '${fotoPath}' WHERE id = '${T.pacFoto}'`);
  const quitar = async (token) => { const x = await fetch(`${API}/storage/v1/object/paciente-fotos`, { method: 'DELETE', headers: { apikey: env.ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [fotoPath] }) }); const t = await x.text(); let j = []; try { j = JSON.parse(t); } catch { /* vacío */ } return { status: x.status, retirados: Array.isArray(j) ? j.length : -1, t }; };
  let q = await quitar(tokens.admin);
  check('G · mientras el paciente la referencia, Storage NO la retira (policy "no referenciado")', q.status === 200 && q.retirados === 0, `${q.status} ${q.t.slice(0, 120)}`);
  r = await rpc('soft_delete_animal', { p_animal_id: T.pacFoto }, tokens.admin);
  check('G · se envía el paciente con foto', r.status < 300, `${r.status} ${r.msg}`);
  q = await quitar(tokens.admin);
  check('G · enviado a la Papelera sigue referenciando la foto: Storage no la retira', q.retirados === 0, `${q.status} ${q.t.slice(0, 120)}`);
  r = await rpc('hard_delete_animal', { p_animal_id: T.pacFoto }, tokens.admin);
  check('G · la eliminación definitiva devuelve la ruta de la foto y que no es compartida', r.status < 300 && r.json?.foto_path === fotoPath && r.json?.foto_compartida === false, `${r.status} ${JSON.stringify(r.json)}`);
  q = await quitar(tokens.op);
  check('G · un operador de campo no puede retirar la foto: Storage responde sin error pero retira 0 (la app lo informa como "pendiente")', q.status === 200 && q.retirados === 0, `${q.status} ${q.t.slice(0, 120)}`);
  q = await quitar(tokens.profB);
  check('G · un profesional de OTRO establecimiento tampoco (retira 0)', q.status === 200 && q.retirados === 0, `${q.status} ${q.t.slice(0, 120)}`);
  q = await quitar(tokens.admin);
  check('G · con el paciente ya eliminado, el dueño del archivo sí lo retira (retira 1)', q.status === 200 && q.retirados === 1, `${q.status} ${q.t.slice(0, 120)}`);
  fotoPath = null;

  // ═ H. Eliminación definitiva real, solo ADMINISTRADOR, solo desde la Papelera ═
  r = await rpc('hard_delete_visita', { p_visita_id: T.visita }, tokens.prof);
  check('H · un profesional no elimina definitivamente', denied(r), `${r.status} ${r.msg}`);
  r = await rpc('hard_delete_visita', { p_visita_id: T.visita }, tokens.admin);
  check('H · el administrador elimina definitivamente la visita de la Papelera', r.status < 300 && !existe('visitas', T.visita), `${r.status} ${r.msg}`);
  r = await rpc('hard_delete_observacion', { p_observacion_id: T.obsOp }, tokens.admin);
  check('H · y la observación del operador', r.status < 300 && !existe('observaciones_campo', T.obsOp), `${r.status} ${r.msg}`);
} catch (e) {
  check('excepción integrada', false, String(e.message).slice(0, 300));
} finally {
  try { setActivo('Profesional Ficticio', 'true'); } catch { /* ya activo */ }
  if (fotoPath && tokens.admin) await fetch(`${API}/storage/v1/object/paciente-fotos`, { method: 'DELETE', headers: { apikey: env.ANON_KEY, Authorization: `Bearer ${tokens.admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [fotoPath] }) }).catch(() => {});
  let resto = '?';
  try { psql(`UPDATE public.animales SET foto_path = NULL WHERE nombre LIKE 'T81A%'`); resto = limpiar(); } catch (e) { resto = `error: ${e.message}`; }
  check('datos ficticios de la corrida retirados (0 residuos)', resto === '0', resto);
  check('perfiles ficticios activos como antes', psql(`SELECT count(*) FROM public.perfiles WHERE NOT activo`) === '0');
  const ok = results.every((x) => x.ok);
  await mkdir('.bit81-01/evidence', { recursive: true });
  await writeFile('.bit81-01/evidence/api-negativos-result.json', JSON.stringify({ total: results.length, pass: results.filter((x) => x.ok).length, checks: results }, null, 2));
  process.stdout.write(`TOTAL: ${results.filter((x) => x.ok).length}/${results.length}\nRESULTADO: ${ok ? 'PASS' : 'FAIL'}\n`);
  process.exit(ok ? 0 : 1);
}
