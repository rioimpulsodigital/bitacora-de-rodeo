// BIT-56 — 52: valida en Lab la revocacion de sesiones/refresh tokens antes de reactivar una cuenta (version consolidada).
// Handler REAL (en proceso, o el envoltorio Deno real servido desde un contenedor si se define HANDLER_URL); Auth/PostgREST/Postgres
// reales del Lab; usuarios sinteticos. No toca Produccion. No imprime secretos.
// Uso: node rodeo/tests/bit-56-52-sesiones-lab.mjs
//      HANDLER_URL=http://127.0.0.1:25440 HANDLER_URL_SUSPENDIDO=http://127.0.0.1:25441 node rodeo/tests/bit-56-52-sesiones-lab.mjs   (modo Deno)
// Requiere migration-BIT-56-52-sesiones.sql aplicada en el Lab.
// El Lab no permite adelantar el reloj de Auth: "envejecer" retrocede las marcas de tiempo (sesiones, tokens, ultimo ingreso,
// bloqueo y auditoria de la cuenta sintetica) para simular el paso de horas. La auditoria es de solo agregado; el helper desactiva
// su trigger SOLO en el Lab, dentro de una transaccion, y lo restablece.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { crearHandler } from '../../supabase/functions/admin-usuarios/handler.mjs';

const root = process.env.LAB_ROOT ?? 'C:/Desarrollo_Lab/bitacora-de-rodeo';
const env = Object.fromEntries((await readFile(join(root, '.local-credentials.env'), 'utf8')).split(/\r?\n/).filter((x) => x.includes('=')).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1).replace(/^"|"$/g, '')]; }));
if (env.API_URL !== 'http://127.0.0.1:25421' || !env.ANON_KEY || !env.SERVICE_ROLE_KEY) throw Error('Endpoint no local: abortado');
const labPass = (await readFile(join(root, '.lab-user-password'), 'utf8')).trim();
const ORIGEN = 'http://127.0.0.1:25430';
const A = '11111111-1111-4111-8111-111111111111';
const URL_FN = process.env.HANDLER_URL ?? null;                 // modo Deno: el envoltorio real corriendo en un contenedor
const URL_FN_SUSP = process.env.HANDLER_URL_SUSPENDIDO ?? null; // segunda instancia con REACTIVACION_HABILITADA=0
const mkHandler = (extra = {}) => crearHandler({ supabaseUrl: env.API_URL, serviceKey: env.SERVICE_ROLE_KEY, anonKey: env.ANON_KEY, origenesPermitidos: [ORIGEN], redirectTo: `${ORIGEN}/restablecer.html`, ...extra });
const handler = mkHandler();
console.log(URL_FN ? `MODO: envoltorio Deno real (${URL_FN})` : 'MODO: handler en proceso (Node)');
const FIN = Date.now();
let pass = 0, fail = 0;
const check = (ok, label, det = '') => { if (ok) { pass++; console.log('PASS', label); } else { fail++; console.log('FAIL', label, det); } };
const psql = (sql) => execFileSync('docker', ['exec', '-i', 'rio74-db', 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
async function raw(path, { method = 'GET', body, token, key = env.ANON_KEY } = {}) {
  const r = await fetch(env.API_URL + path, { method, headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { status: r.status, json: j, text: t };
}
const svc = (p, o = {}) => raw(p, { ...o, key: env.SERVICE_ROLE_KEY });
const login = async (email, password = labPass) => { const r = await raw('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }); return r.status === 200 ? { jwt: r.json.access_token, rt: r.json.refresh_token } : { error: r.status, codigo: r.json?.error_code }; };
const refresh = (rt) => raw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: rt } });
async function api(token, body, { h = handler, url = URL_FN } = {}) {
  const init = { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) };
  const res = url ? await fetch(url, init) : await h(new Request('http://function.local/admin-usuarios', init));
  const t = await res.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { status: res.status, json: j ?? {} };
}
const estado = (id) => JSON.parse(psql(`select public.bit75_sesiones_estado('${id}')::text`));
const cuenta = (id) => psql(`select (select count(*) from auth.sessions where user_id='${id}')||'/'||(select count(*) from auth.refresh_tokens where user_id='${id}'::text)`);
const hash = (id) => psql(`select encrypted_password from auth.users where id='${id}'`);
const perfilActivo = (id) => psql(`select activo from perfiles where id='${id}'`) === 't';
const baneada = (id) => psql(`select (banned_until is not null and banned_until > now()) from auth.users where id='${id}'`) === 't';
const envejecer = (id, horas = 2) => psql(`begin; alter table public.usuarios_auditoria disable trigger bit75_auditoria_inmutable;
  update public.usuarios_auditoria set creado_en = creado_en - interval '${horas} hours' where destino_id='${id}';
  alter table public.usuarios_auditoria enable trigger bit75_auditoria_inmutable;
  update auth.sessions set created_at=created_at - interval '${horas} hours', updated_at=updated_at - interval '${horas} hours', refreshed_at=refreshed_at - interval '${horas} hours' where user_id='${id}';
  update auth.refresh_tokens set created_at=created_at - interval '${horas} hours', updated_at=updated_at - interval '${horas} hours' where user_id='${id}'::text;
  update auth.users set last_sign_in_at=last_sign_in_at - interval '${horas} hours', banned_until=banned_until - interval '${horas} hours' where id='${id}'; commit`);
const perderEvidenciaDeSesiones = (id) => psql(`delete from auth.sessions where user_id='${id}'; delete from auth.refresh_tokens where user_id='${id}'::text; update auth.users set last_sign_in_at = now() - interval '5 hours' where id='${id}'`);
const triggerAuditoriaIntacto = () => psql(`select count(*) from pg_trigger where tgrelid='public.usuarios_auditoria'::regclass and tgname='bit75_auditoria_inmutable' and tgenabled='O'`) === '1';
const ids = [];
async function sintetico(n, { sesiones = 2, rol = 'OPERADOR_CAMPO', perfil = true } = {}) {
  const email = `bit56-52-${n}-${FIN}@lab.invalid`;
  const u = await svc('/auth/v1/admin/users', { method: 'POST', body: { email, password: labPass, email_confirm: true } });
  ids.push(u.json.id);
  if (perfil) {
    await svc('/rest/v1/perfiles', { method: 'POST', body: { id: u.json.id, nombre: n, rol, activo: true } });
    await svc('/rest/v1/establecimientos_usuarios', { method: 'POST', body: { perfil_id: u.json.id, establecimiento_id: A } });
  }
  const ses = []; for (let i = 0; i < sesiones; i++) ses.push(await login(email));
  return { id: u.json.id, email, ses };
}
const dif = (a, b) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 1000;
const disponible = (r) => /(\d{4}-\d\d-\d\dT[\d:.]+Z)/.exec(r.json?.mensaje ?? '')?.[1];

const admin = await login('admin@lab.invalid');
if (admin.error) throw Error('login admin del Lab fallo');
const perfilesAntes = psql('select count(*) from perfiles'), vincAntes = psql('select count(*) from establecimientos_usuarios'), usersAntes = psql('select count(*) from auth.users');
try {
  // ── Control: el peligro documentado (bloqueo sin revocacion) ──
  const ctl = await sintetico('control');
  await svc(`/auth/v1/admin/users/${ctl.id}`, { method: 'PUT', body: { ban_duration: '876000h' } });
  check((await refresh(ctl.ses[0].rt)).json?.error_code === 'user_banned', 'C1 con la cuenta bloqueada el refresh token no renueva (user_banned)');
  await svc(`/auth/v1/admin/users/${ctl.id}`, { method: 'PUT', body: { ban_duration: 'none' } });
  check((await refresh(ctl.ses[0].rt)).status === 200, 'C2 CONTROL DEL RIESGO: al levantar el bloqueo, el refresh token anterior vuelve a emitir tokens (el bloqueo no revoca)');

  // ── Caso principal: desactivar -> reactivacion inmediata denegada -> reactivacion tras la ventana revoca ──
  const u = await sintetico('principal'); const otro = await sintetico('otro-no-afectado', { sesiones: 1 });
  const h0 = hash(u.id), perfilData0 = psql(`select nombre||rol from perfiles where id='${u.id}'`);
  check(cuenta(u.id) === '2/2', 'P0 cuenta con 2 sesiones y 2 refresh tokens');
  let r = await api(admin.jwt, { accion: 'desactivar', usuario_id: u.id });
  check(r.status === 200 && !perfilActivo(u.id) && baneada(u.id), 'P1 desactivar: perfil inactivo y cuenta bloqueada');
  check(cuenta(u.id) === '2/2', 'P1b desactivar NO borra sesiones (se conserva la evidencia para la ventana de espera)');
  check((await refresh(u.ses[0].rt)).json?.error_code === 'user_banned', 'P1c con la cuenta desactivada el refresh token no renueva');
  const sinDatos = (await raw('/rest/v1/establecimientos?select=id', { token: u.ses[0].jwt })).json;
  check(Array.isArray(sinDatos) && sinDatos.length === 0, 'P1d con la cuenta inactiva su JWT vigente no ve datos (RLS)');
  const estDes = estado(u.id);
  check(!!estDes.bloqueo_auditado && dif(estDes.bloqueo_auditado, estDes.ahora) < 60, 'P1e el estado acredita el ancla: bloqueo_auditado = momento del desactivar ok');

  r = await api(admin.jwt, { accion: 'activar', usuario_id: u.id });
  check(r.status === 409 && r.json.error === 'espera_sesiones_previas', 'P2 reactivar de inmediato: 409 espera_sesiones_previas (ventana de JWT previo)', JSON.stringify(r.json));
  check(!perfilActivo(u.id) && baneada(u.id) && cuenta(u.id) === '2/2', 'P2b la denegacion no activa, no desbloquea y no borra nada (idempotente)');
  check(/\d{4}-\d\d-\d\dT/.test(r.json.mensaje ?? ''), 'P2c el mensaje informa desde cuando se puede reactivar');
  check(psql(`select count(*) from usuarios_auditoria where destino_id='${u.id}' and accion='activar' and resultado='denegado' and detalle->>'motivo'='espera_sesiones_previas' and detalle ? 'disponible_desde'`) === '1', 'P2d la denegacion queda auditada con motivo y hora');
  check(dif(disponible(r), estDes.bloqueo_auditado) > 3890 && dif(disponible(r), estDes.bloqueo_auditado) < 3910, 'P2e la ventana parte del bloqueo acreditado: ancla + 3600 s de JWT + 300 s de margen', `${disponible(r)} vs ${estDes.bloqueo_auditado}`);

  envejecer(u.id, 2);
  const est = estado(u.id);
  check(est.existe && est.bloqueado && est.sesiones === 2 && est.tokens === 2 && !!est.ultima_emision, 'P3 estado: bloqueada, 2 sesiones, 2 tokens, con ultima emision');
  r = await api(admin.jwt, { accion: 'activar', usuario_id: u.id });
  check(r.status === 200 && r.json.activo === true && r.json.sesiones_revocadas === 2 && r.json.bloqueo_auth === true, 'P4 reactivar tras la ventana: 200, revoca 2 sesiones y levanta el bloqueo', JSON.stringify(r.json));
  check(cuenta(u.id) === '0/0', 'P4b no quedan sesiones ni refresh tokens');
  check(perfilActivo(u.id) && !baneada(u.id), 'P4c perfil activo y sin bloqueo');
  for (const [i, s] of u.ses.entries()) check((await refresh(s.rt)).json?.error_code === 'refresh_token_not_found', `P5.${i + 1} el refresh token ANTERIOR ${i + 1} ya no puede renovar tras levantar el bloqueo`);
  check((await raw('/auth/v1/user', { token: u.ses[0].jwt })).json?.error_code === 'session_not_found', 'P5.3 el JWT anterior ya no es aceptado por Auth (session_not_found)');
  const dataApi = (await raw('/rest/v1/establecimientos?select=id', { token: u.ses[0].jwt })).json;
  console.log(`INFO limite medido: el JWT anterior (sin vencer en este ensayo) en la Data API devuelve ${Array.isArray(dataApi) ? dataApi.length : '?'} fila(s): el servidor de datos no consulta la sesion; por eso existe la ventana de espera (JWT vive 3600 s)`);
  const nuevo = await login(u.email);
  check(!nuevo.error && (await raw('/rest/v1/establecimientos?select=id', { token: nuevo.jwt })).json.length === 1, 'P6 la persona entra con su credencial vigente y ve solo su establecimiento (login nuevo)');
  check(hash(u.id) === h0 && psql(`select nombre||rol from perfiles where id='${u.id}'`) === perfilData0, 'P6b credencial, nombre y rol sin cambios');
  check(cuenta(otro.id) === '1/1' && (await refresh(otro.ses[0].rt)).status === 200, 'P7 otra cuenta no resulto afectada (sesion y refresh intactos)');
  const aud = psql(`select detalle::text from usuarios_auditoria where destino_id='${u.id}' and accion='activar' and resultado='ok'`);
  check(/"sesiones_revocadas": ?2/.test(aud) && !/token|password|jwt|refresh/i.test(aud.replace(/tokens_revocados/g, '').replace(/sesiones_revocadas/g, '')), 'P8 auditoria de la reactivacion: recuentos, sin secretos', aud);

  // ── Reserva material 1: sesiones eliminadas -> la ultima emision visible desaparece; el ancla de bloqueo NO ──
  const e1 = await sintetico('sesion-eliminada', { sesiones: 1 });
  const refrescado = await refresh(e1.ses[0].rt);
  check(refrescado.status === 200, 'E1.0 la persona renueva su token antes de la desactivacion (JWT con emision mas reciente que el ultimo ingreso)');
  await api(admin.jwt, { accion: 'desactivar', usuario_id: e1.id });
  perderEvidenciaDeSesiones(e1.id);
  const eE1 = estado(e1.id);
  check(eE1.sesiones === 0 && eE1.tokens === 0 && dif(eE1.ahora, eE1.ultima_emision) > 3900 + 300, 'E1a sin sesiones y con ultimo ingreso viejo: la regla ANTERIOR (ultima emision visible) habria permitido reactivar de inmediato');
  r = await api(admin.jwt, { accion: 'activar', usuario_id: e1.id });
  check(r.status === 409 && r.json.error === 'espera_sesiones_previas' && !perfilActivo(e1.id) && baneada(e1.id), 'E1b la regla nueva SI espera: la ventana parte del bloqueo auditado, no de la ultima emision', JSON.stringify(r.json));
  envejecer(e1.id, 2);
  r = await api(admin.jwt, { accion: 'activar', usuario_id: e1.id });
  check(r.status === 200 && perfilActivo(e1.id) && !baneada(e1.id), 'E1c tras la ventana desde el bloqueo, reactiva');

  // ── Reserva material 2: ausencia de evidencia = espera desde un bloqueo confirmado ──
  const e2 = await sintetico('bloqueo-externo', { sesiones: 1 });
  await svc(`/auth/v1/admin/users/${e2.id}`, { method: 'PUT', body: { ban_duration: '876000h' } });   // bloqueo hecho FUERA del sistema (sin auditoria)
  psql(`update perfiles set activo=false where id='${e2.id}'`);
  perderEvidenciaDeSesiones(e2.id);
  check(!estado(e2.id).bloqueo_auditado && !estado(e2.id).bloqueo_observado, 'E2.0 sin auditoria ni observacion previas');
  r = await api(admin.jwt, { accion: 'activar', usuario_id: e2.id }); const disp1 = disponible(r);
  check(r.status === 409 && !perfilActivo(e2.id) && baneada(e2.id) && psql(`select count(*) from usuarios_auditoria where destino_id='${e2.id}' and accion='activar' and detalle->>'motivo'='bloqueo_sin_evidencia'`) === '1', 'E2a sin evidencia: 409 y se registra la primera comprobacion del bloqueo', JSON.stringify(r.json));
  r = await api(admin.jwt, { accion: 'activar', usuario_id: e2.id });
  check(r.status === 409 && dif(disponible(r), disp1) < 30 && psql(`select count(*) from usuarios_auditoria where destino_id='${e2.id}' and detalle->>'motivo'='bloqueo_sin_evidencia'`) === '1', 'E2b segundo intento: misma hora de disponibilidad (anclada a la observacion) y sin nueva observacion');
  envejecer(e2.id, 2);
  r = await api(admin.jwt, { accion: 'activar', usuario_id: e2.id });
  check(r.status === 200 && perfilActivo(e2.id) && !baneada(e2.id), 'E2c tras la ventana desde la primera comprobacion, reactiva');
  const e3 = await sintetico('bloqueo-no-estandar', { sesiones: 1 });
  await svc(`/auth/v1/admin/users/${e3.id}`, { method: 'PUT', body: { ban_duration: '800000h' } });   // duracion distinta: banned_until-876000h queda muy en el pasado
  psql(`update perfiles set activo=false where id='${e3.id}'`); perderEvidenciaDeSesiones(e3.id);
  const eE3 = estado(e3.id);
  check(dif(eE3.ahora, eE3.bloqueo_desde) > 3600 * 24 * 365, 'E3.0 con otra duracion de bloqueo, la hora derivada (banned_until - 876000 h) queda en un pasado falso');
  r = await api(admin.jwt, { accion: 'activar', usuario_id: e3.id });
  check(r.status === 409 && baneada(e3.id), 'E3 la hora derivada nunca ancla por si sola: igual se exige la ventana', JSON.stringify(r.json));

  // ── Reserva material 3: renovaciones concurrentes durante la reactivacion ──
  const k1 = await sintetico('renovacion-concurrente', { sesiones: 3 });
  await api(admin.jwt, { accion: 'desactivar', usuario_id: k1.id }); envejecer(k1.id, 2);
  let activo = true; const resultados = [];
  const bombardeo = (async () => { while (activo) { const rs = await Promise.all(k1.ses.map((s) => refresh(s.rt))); resultados.push(...rs.map((x) => x.status)); } })();
  r = await api(admin.jwt, { accion: 'activar', usuario_id: k1.id });
  activo = false; await bombardeo;
  check(r.status === 200 && resultados.length >= 6, `K1.0 reactivacion exitosa durante ${resultados.length} intentos concurrentes de renovacion`, JSON.stringify(r.json));
  check(resultados.every((s) => s !== 200), 'K1 ningun refresh token anterior logro renovar (antes: user_banned; despues: refresh_token_not_found)', JSON.stringify([...new Set(resultados)]));
  check(cuenta(k1.id) === '0/0' && !baneada(k1.id) && perfilActivo(k1.id), 'K1b estado final: 0 sesiones / 0 tokens, activa y sin bloqueo');

  // ── Reserva material 4: activaciones simultaneas ──
  const k2 = await sintetico('activaciones-simultaneas', { sesiones: 2 });
  await api(admin.jwt, { accion: 'desactivar', usuario_id: k2.id }); envejecer(k2.id, 2);
  const rs = await Promise.all([1, 2, 3, 4].map(() => api(admin.jwt, { accion: 'activar', usuario_id: k2.id })));
  check(rs.every((x) => x.status === 200), 'K2 4 activaciones simultaneas: todas responden 200 (idempotentes, sin errores espurios)', JSON.stringify(rs.map((x) => `${x.status}${x.json.error ? ':' + x.json.error : ''}`)));
  check(cuenta(k2.id) === '0/0' && !baneada(k2.id) && perfilActivo(k2.id) && (await refresh(k2.ses[0].rt)).status === 400, 'K2b estado final consistente: 0/0, activa, sin bloqueo, refresh anterior invalido');
  check(psql(`select count(*) from usuarios_auditoria where destino_id='${k2.id}' and accion='activar' and resultado='error'`) === '0', 'K2c sin auditorias de error por la concurrencia');

  // ── Reactivar una cuenta ya activa: no cierra sesiones ──
  const act = await sintetico('ya-activa', { sesiones: 1 });
  r = await api(admin.jwt, { accion: 'activar', usuario_id: act.id });
  check(r.status === 200 && r.json.sin_cambios === true && cuenta(act.id) === '1/1' && (await refresh(act.ses[0].rt)).status === 200, 'A1 activar una cuenta ya activa no cierra sus sesiones');

  // ── Desactivacion parcial: inactiva pero SIN bloqueo ──
  const par = await sintetico('parcial', { sesiones: 1 });
  psql(`update perfiles set activo=false where id='${par.id}'`);
  r = await api(admin.jwt, { accion: 'activar', usuario_id: par.id });
  check(r.status === 409 && r.json.error === 'espera_sesiones_previas' && baneada(par.id) && !perfilActivo(par.id), 'B1 inactiva sin bloqueo: el servidor primero BLOQUEA y luego aplica la ventana (desde el bloqueo aplicado ahora)');
  const eB = estado(par.id);
  check(dif(disponible(r), eB.bloqueo_desde) > 3890 && dif(disponible(r), eB.bloqueo_desde) < 3910, 'B1b la ventana parte del bloqueo recien aplicado');
  envejecer(par.id, 2);
  r = await api(admin.jwt, { accion: 'activar', usuario_id: par.id });
  check(r.status === 200 && r.json.sesiones_revocadas === 1 && cuenta(par.id) === '0/0' && (await refresh(par.ses[0].rt)).status === 400, 'B2 tras la ventana revoca y reactiva', JSON.stringify(r.json) + cuenta(par.id));

  // ── Cuenta que nunca emitio tokens ──
  const nun = await sintetico('nunca-ingreso', { sesiones: 0 });
  await api(admin.jwt, { accion: 'desactivar', usuario_id: nun.id });
  r = await api(admin.jwt, { accion: 'activar', usuario_id: nun.id });
  check(r.status === 409, 'N1 incluso una cuenta que nunca ingreso espera la ventana desde el bloqueo (conservador: ya no se presume ausencia de JWT)', JSON.stringify(r.json));
  envejecer(nun.id, 2);
  r = await api(admin.jwt, { accion: 'activar', usuario_id: nun.id });
  check(r.status === 200 && r.json.sesiones_revocadas === 0, 'N1b tras la ventana se reactiva con 0 revocaciones');

  // ── Fallos parciales ──
  const fc = await sintetico('falla-cerrada', { sesiones: 1 });
  await api(admin.jwt, { accion: 'desactivar', usuario_id: fc.id }); envejecer(fc.id, 2);
  psql('alter function public.bit75_revocar_sesiones(uuid) rename to bit75_revocar_sesiones_off');
  try { r = await api(admin.jwt, { accion: 'activar', usuario_id: fc.id }); }
  finally { psql('alter function public.bit75_revocar_sesiones_off(uuid) rename to bit75_revocar_sesiones'); }
  check(r.status === 500 && r.json.error === 'revocacion_fallida' && !perfilActivo(fc.id) && baneada(fc.id), 'F1 si la funcion de revocacion no existe/falla: 500, cuenta sigue inactiva y bloqueada');
  psql('create or replace function public.lab5652_no_borrar() returns trigger language plpgsql as $f$ begin return null; end $f$; create trigger lab5652_no_borrar before delete on auth.sessions for each row execute function public.lab5652_no_borrar()');
  try { r = await api(admin.jwt, { accion: 'activar', usuario_id: fc.id }); }
  finally { psql('drop trigger lab5652_no_borrar on auth.sessions; drop function public.lab5652_no_borrar()'); }
  check(r.status === 500 && r.json.error === 'revocacion_incompleta' && !perfilActivo(fc.id) && baneada(fc.id), 'F2 si la revocacion no se confirma (quedan sesiones): 500, cuenta sigue inactiva y bloqueada');
  r = await api(admin.jwt, { accion: 'activar', usuario_id: fc.id });
  check(r.status === 200 && cuenta(fc.id) === '0/0', 'F3 reintento tras corregir la causa: reactiva (idempotente)');

  const f4 = await sintetico('falla-perfil', { sesiones: 1 });
  await api(admin.jwt, { accion: 'desactivar', usuario_id: f4.id }); envejecer(f4.id, 2);
  psql('create or replace function public.lab5652_no_activar() returns trigger language plpgsql as $f$ begin raise exception $m$lab5652$m$; end $f$; create trigger lab5652_no_activar before update on public.perfiles for each row when (new.activo is true and old.activo is false) execute function public.lab5652_no_activar()');
  try { r = await api(admin.jwt, { accion: 'activar', usuario_id: f4.id }); }
  finally { psql('drop trigger lab5652_no_activar on public.perfiles; drop function public.lab5652_no_activar()'); }
  check(r.status === 500 && !perfilActivo(f4.id) && baneada(f4.id) && cuenta(f4.id) === '0/0', 'F4 falla la actualizacion del perfil tras revocar: 500, perfil inactivo, cuenta SIGUE bloqueada, sesiones ya revocadas', JSON.stringify(r.json));
  check((await login(f4.email)).codigo === 'user_banned', 'F4b en ese estado la persona no puede iniciar sesion (bloqueada)');
  r = await api(admin.jwt, { accion: 'activar', usuario_id: f4.id });
  check(r.status === 200 && perfilActivo(f4.id) && !baneada(f4.id), 'F4c reintento: completa la reactivacion sin nueva espera');

  const f5 = await sintetico('falla-desbloqueo', { sesiones: 1 });
  await api(admin.jwt, { accion: 'desactivar', usuario_id: f5.id }); envejecer(f5.id, 2);
  psql('create or replace function public.lab5652_no_desbloquear() returns trigger language plpgsql as $f$ begin raise exception $m$lab5652$m$; end $f$; create trigger lab5652_no_desbloquear before update on auth.users for each row when (old.banned_until is not null and new.banned_until is null) execute function public.lab5652_no_desbloquear()');
  try { r = await api(admin.jwt, { accion: 'activar', usuario_id: f5.id }); }
  finally { /* se retira tras verificar el estado intermedio */ }
  check(perfilActivo(f5.id) && baneada(f5.id) && cuenta(f5.id) === '0/0' && r.json.bloqueo_auth === false, 'F5 falla levantar el bloqueo: perfil activo pero cuenta SIGUE bloqueada y sin sesiones (la persona no puede entrar)', JSON.stringify(r.json));
  check((await login(f5.email)).codigo === 'user_banned', 'F5b en ese estado la persona no puede iniciar sesion');
  psql('drop trigger lab5652_no_desbloquear on auth.users; drop function public.lab5652_no_desbloquear()');
  r = await api(admin.jwt, { accion: 'activar', usuario_id: f5.id });
  check(r.status === 200 && r.json.bloqueo_auth === true && !baneada(f5.id) && !(await login(f5.email)).error, 'F5c reintento: levanta el bloqueo sin nueva espera y la persona entra');

  // ── Guardas de la funcion SQL ──
  const viva = await sintetico('viva', { sesiones: 1 });
  const dir = await svc('/rest/v1/rpc/bit75_revocar_sesiones', { method: 'POST', body: { p_usuario: viva.id } });
  check(dir.status >= 400 && /no esta bloqueada/.test(dir.text) && cuenta(viva.id) === '1/1', 'G1 la funcion rechaza una cuenta NO bloqueada (no puede cerrar sesiones de cuentas activas)');
  const an = await raw('/rest/v1/rpc/bit75_revocar_sesiones', { method: 'POST', body: { p_usuario: viva.id } });
  const au = await raw('/rest/v1/rpc/bit75_revocar_sesiones', { method: 'POST', body: { p_usuario: viva.id }, token: admin.jwt });
  const ae = await raw('/rest/v1/rpc/bit75_sesiones_estado', { method: 'POST', body: { p_usuario: viva.id }, token: admin.jwt });
  check([an.status, au.status, ae.status].every((s) => s === 401 || s === 403), `G2 anon y authenticated (incluso ADMINISTRADOR) no pueden ejecutar las funciones (HTTP ${an.status}/${au.status}/${ae.status})`);
  const inex = await svc('/rest/v1/rpc/bit75_revocar_sesiones', { method: 'POST', body: { p_usuario: '99999999-9999-4999-8999-999999999999' } });
  check(inex.status >= 400, 'G3 cuenta inexistente: rechazada');
  const sp = await sintetico('sin-perfil', { sesiones: 1, perfil: false });
  await svc(`/auth/v1/admin/users/${sp.id}`, { method: 'PUT', body: { ban_duration: '876000h' } });
  const rsp = await svc('/rest/v1/rpc/bit75_revocar_sesiones', { method: 'POST', body: { p_usuario: sp.id } });
  check(rsp.status >= 400 && /no tiene perfil/.test(rsp.text) && cuenta(sp.id) === '1/1', 'G4 restriccion de cuenta objetivo: una cuenta de Auth SIN perfil (aunque este bloqueada) no se revoca');
  const aj = await sintetico('ajena-bloqueada', { sesiones: 1 }); const aj2 = await sintetico('ajena-activa', { sesiones: 2 });
  await svc(`/auth/v1/admin/users/${aj.id}`, { method: 'PUT', body: { ban_duration: '876000h' } });
  const rr = await svc('/rest/v1/rpc/bit75_revocar_sesiones', { method: 'POST', body: { p_usuario: aj.id } });
  check(rr.status === 200 && cuenta(aj.id) === '0/0' && cuenta(aj2.id) === '2/2' && (await refresh(aj2.ses[0].rt)).status === 200, 'G5 cuenta ajena: revocar una cuenta bloqueada no afecta a ninguna otra (la otra conserva 2/2 y renueva)');
  check(triggerAuditoriaIntacto(), 'G6 la auditoria sigue de solo agregado (trigger habilitado tras los ensayos)');
  const pf = execFileSync('docker', ['exec', '-i', 'rio74-db', 'psql', '-U', 'postgres', '-At', '-F', '|'], { input: await readFile(new URL('../js/modules/usuarios/postflight-BIT-56-52-sesiones.sql', import.meta.url), 'utf8'), encoding: 'utf8' });
  check(!/\|FALLA|\|REVISAR/.test(pf) && (pf.match(/\|OK/g) ?? []).length === 6, 'S1 postflight del paquete: 6/6 OK (SECURITY DEFINER, search_path fijo, EXECUTE solo service_role, propietario)');

  // ── Interruptor de contingencia (REACTIVACION_HABILITADA=0) ──
  const ks = await sintetico('interruptor', { sesiones: 1 });
  const opcSusp = URL_FN ? { url: URL_FN_SUSP } : { h: mkHandler({ reactivacionHabilitada: false }) };
  if (!URL_FN || URL_FN_SUSP) {
    r = await api(admin.jwt, { accion: 'desactivar', usuario_id: ks.id }, opcSusp);
    check(r.status === 200 && !perfilActivo(ks.id) && baneada(ks.id), 'X1 con la reactivacion suspendida, desactivar sigue funcionando');
    envejecer(ks.id, 2);
    r = await api(admin.jwt, { accion: 'activar', usuario_id: ks.id }, opcSusp);
    check(r.status === 503 && r.json.error === 'reactivacion_suspendida' && !perfilActivo(ks.id) && baneada(ks.id) && cuenta(ks.id) === '1/1', 'X2 con la reactivacion suspendida, activar responde 503 sin tocar nada (cuenta inactiva, bloqueada, sesiones intactas)');
    r = await api(admin.jwt, { accion: 'activar', usuario_id: ks.id });
    check(r.status === 200, 'X3 al reactivar el interruptor (instancia normal) la reactivacion procede y revoca');
  } else console.log('INFO X1-X3 omitidos: sin HANDLER_URL_SUSPENDIDO');
  check((await raw('/auth/v1/user', { token: admin.jwt })).status === 200, 'Z1 la sesion del ADMINISTRADOR de la prueba no resulto afectada por ninguna revocacion');

  // ── No regresion ──
  check(psql('select count(*) from perfiles') === String(Number(perfilesAntes) + ids.length - 1) && psql('select count(*) from establecimientos_usuarios') === String(Number(vincAntes) + ids.length - 1), 'R1 perfiles y vinculos: solo los sinteticos agregados (1 sin perfil)');
} finally {
  const lista = ids.map((x) => `'${x}'`).join(',');
  if (ids.length) psql(`delete from bit56_validadores where perfil_id = any (array[${lista}]::uuid[]); delete from establecimientos_usuarios where perfil_id = any (array[${lista}]::uuid[]); delete from perfiles where id = any (array[${lista}]::uuid[]); delete from auth.users where id = any (array[${lista}]::uuid[])`);
}
check(psql('select count(*) from perfiles') === perfilesAntes && psql('select count(*) from establecimientos_usuarios') === vincAntes && psql('select count(*) from auth.users') === usersAntes, `R2 limpieza: Lab restaurado (${perfilesAntes} perfiles / ${usersAntes} usuarios)`);
console.log(`\nRESULTADO: ${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
