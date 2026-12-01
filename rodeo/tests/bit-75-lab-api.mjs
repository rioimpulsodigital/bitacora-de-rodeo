// BIT-75 — Pruebas del backend de administracion de usuarios contra RiO Local Lab (datos sinteticos).
// Ejecuta el handler REAL en proceso; Auth/PostgREST/Postgres son los del Lab. No toca Produccion.
// Uso: node bit-75-lab-api.mjs   (lee C:/Desarrollo_Lab/bitacora-de-rodeo/.local-credentials.env; no imprime secretos)
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { crearHandler } from '../../supabase/functions/admin-usuarios/handler.mjs';

const root = process.env.LAB_ROOT ?? 'C:/Desarrollo_Lab/bitacora-de-rodeo';
const env = Object.fromEntries((await readFile(join(root, '.local-credentials.env'), 'utf8'))
  .split(/\r?\n/).filter((x) => x.includes('=')).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1).replace(/^"|"$/g, '')]; }));
if (env.API_URL !== 'http://127.0.0.1:25421' || !env.ANON_KEY || !env.SERVICE_ROLE_KEY) throw Error('Endpoint no local: abortado');
const labPass = (await readFile(join(root, '.lab-user-password'), 'utf8')).trim();
const ORIGEN = 'http://127.0.0.1:25430';
const REDIRECT = `${ORIGEN}/restablecer.html`;
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
let fallarCorreo = false; // simula caida del envio de correo (el Lab no tiene SMTP real)
const fetchLab = (u, o) => (fallarCorreo && String(u).includes('/auth/v1/recover') ? Promise.resolve(new Response('{}', { status: 500 })) : fetch(u, o));
const handler = crearHandler({ supabaseUrl: env.API_URL, serviceKey: env.SERVICE_ROLE_KEY, anonKey: env.ANON_KEY, origenesPermitidos: [ORIGEN], redirectTo: REDIRECT, fetchFn: fetchLab });
const FIN = Date.now();
const pausa = () => new Promise((r) => setTimeout(r, 1600)); // frecuencia minima de envios de Auth en el Lab: 1 s
const FN = process.env.FUNCTION_URL;      // si se define: se prueba la Edge Function REAL (Deno) por HTTP
const MAILPIT = process.env.MAILPIT_URL;  // si se define: correo real capturado por Mailpit (SMTP del Lab)
const dock = (...a) => execFileSync('docker', a, { encoding: 'utf8' });
const correos = async (para) => (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent('to:' + para)}`)).json()).messages ?? [];
console.log(FN ? `MODO: Edge Function real en ${FN}` : 'MODO: handler en proceso', MAILPIT ? '| SMTP: Mailpit' : '| sin SMTP');
let pass = 0, fail = 0;
const check = (ok, label, det = '') => { if (ok) { pass++; console.log('PASS', label); } else { fail++; console.log('FAIL', label, det); } };

const psql = (sql) => execFileSync('docker', ['exec', '-i', 'rio74-db', 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
async function raw(path, { method = 'GET', body, token, key = env.ANON_KEY } = {}) {
  const r = await fetch(env.API_URL + path, { method, headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { ok: r.ok, status: r.status, json: j, text: t };
}
const svc = (p, o = {}) => raw(p, { ...o, key: env.SERVICE_ROLE_KEY });
async function login(email, password = labPass) {
  const r = await raw('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  return r.ok ? { id: r.json.user.id, token: r.json.access_token, refresh: r.json.refresh_token } : { error: r.status, text: r.text };
}
async function api(token, body, { method = 'POST', origin, rawBody, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (origin) h.Origin = origin;
  const res = await (FN ? (u, i) => fetch(FN, i) : (u, i) => handler(new Request(u, i)))('http://function.local/admin-usuarios', { method, headers: h, body: method === 'POST' ? (rawBody ?? JSON.stringify(body)) : undefined });
  const t = await res.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { status: res.status, json: j, text: t, headers: res.headers };
}
// BIT-56-52: la reactivacion revoca sesiones previas y exige una ventana (vida del JWT + margen) desde el bloqueo acreditado. El Lab no adelanta el reloj: se retroceden marcas de tiempo.
// El Lab no permite adelantar el reloj de Auth: se envejecen las marcas de tiempo de sesiones/tokens de la cuenta.
const envejecer = (id, h = 2) => psql(`begin; alter table public.usuarios_auditoria disable trigger bit75_auditoria_inmutable; update public.usuarios_auditoria set creado_en=creado_en - interval '${h} hours' where destino_id='${id}'; alter table public.usuarios_auditoria enable trigger bit75_auditoria_inmutable; update auth.sessions set created_at=created_at - interval '${h} hours', updated_at=updated_at - interval '${h} hours', refreshed_at=refreshed_at - interval '${h} hours' where user_id='${id}'; update auth.refresh_tokens set created_at=created_at - interval '${h} hours', updated_at=updated_at - interval '${h} hours' where user_id='${id}'::text; update auth.users set last_sign_in_at=last_sign_in_at - interval '${h} hours', banned_until=banned_until - interval '${h} hours' where id='${id}'; commit`);
const creados = [];
async function sintetico(nombre, rol, ests = [A], { activo = true } = {}) {
  const email = `bit75-${nombre}-${FIN}@lab.invalid`;
  const r = await svc('/auth/v1/admin/users', { method: 'POST', body: { email, password: labPass, email_confirm: true } });
  creados.push(r.json.id);
  await svc('/rest/v1/perfiles', { method: 'POST', body: { id: r.json.id, nombre, rol, activo } });
  for (const e of ests) await svc('/rest/v1/establecimientos_usuarios', { method: 'POST', body: { perfil_id: r.json.id, establecimiento_id: e } });
  return { id: r.json.id, email, ...(await login(email)) };
}

const admin = await login('admin@lab.invalid');
const prof = await login('profesional@lab.invalid');
const oper = await login('operador@lab.invalid');
check(admin.token && prof.token && oper.token, 'sesiones de Lab disponibles');

// ── 1. Autenticacion y autorizacion en cada peticion ─────────────────────────
let r = await api(null, { accion: 'listar' });
check(r.status === 401, '1.1 sin token -> 401', r.text);
r = await api('aaa.bbb.ccc', { accion: 'listar' });
check(r.status === 401, '1.2 token invalido -> 401');
r = await api(env.ANON_KEY, { accion: 'listar' });
check(r.status === 401, '1.3 anon key como token -> 401');
for (const [n, u] of [['PROFESIONAL', prof], ['OPERADOR_CAMPO', oper]]) {
  r = await api(u.token, { accion: 'listar' });
  check(r.status === 403, `1.4 ${n} no puede listar -> 403`);
  r = await api(u.token, { accion: 'crear', email: `x${FIN}@lab.invalid`, nombre: 'Intruso', rol: 'ADMINISTRADOR', establecimientos: [A] });
  check(r.status === 403, `1.5 ${n} no puede crear (autoescalamiento) -> 403`);
}
check(psql(`select count(*) from auth.users where email like 'x${FIN}@%'`) === '0', '1.6 el intento denegado no creo cuenta');
const asisInact = await sintetico('asis-inactivo', 'ASISTENTE_VETERINARIO', [A], { activo: false });
r = await api(asisInact.token, { accion: 'listar' });
check(r.status === 403, '1.7 ASISTENTE inactivo -> 403');
const adminInact = await sintetico('admin-inactivo', 'ADMINISTRADOR', [A], { activo: false });
r = await api(adminInact.token, { accion: 'listar' });
check(r.status === 403, '1.8 ADMINISTRADOR inactivo (JWT vigente) -> 403');
const sinPerfil = (await (async () => {
  const email = `bit75-sinperfil-${FIN}@lab.invalid`;
  const u = await svc('/auth/v1/admin/users', { method: 'POST', body: { email, password: labPass, email_confirm: true } }); creados.push(u.json.id);
  return login(email);
})());
r = await api(sinPerfil.token, { accion: 'listar' });
check(r.status === 403, '1.9 JWT sin perfil -> 403');
check(Number(psql(`select count(*) from usuarios_auditoria where accion='denegado' and actor_id in ('${prof.id}','${oper.id}','${asisInact.id}','${adminInact.id}','${sinPerfil.id}')`)) >= 7, '1.10 denegaciones auditadas');
r = await api(admin.token, { accion: 'borrar_todo' });
check(r.status === 400, '1.11 accion desconocida -> 400');
r = await api(admin.token, null, { rawBody: '{"accion":' });
check(r.status === 400, '1.12 JSON invalido -> 400');
r = await api(admin.token, null, { rawBody: JSON.stringify({ accion: 'listar', pad: 'x'.repeat(9000) }) });
check(r.status === 413, '1.13 cuerpo excesivo -> 413');
r = await api(admin.token, null, { method: 'GET' });
check(r.status === 405, '1.14 GET -> 405');
r = await api(admin.token, { accion: 'listar' }, { origin: 'https://evil.example' });
check(r.headers.get('access-control-allow-origin') === 'null', '1.15 CORS no refleja origen ajeno');
r = await api(admin.token, { accion: 'listar' }, { origin: ORIGEN });
check(r.headers.get('access-control-allow-origin') === ORIGEN, '1.16 CORS acepta origen propio');

// ── 2. Listado ───────────────────────────────────────────────────────────────
r = await api(admin.token, { accion: 'listar' });
check(r.status === 200 && Array.isArray(r.json.usuarios) && r.json.usuarios.some((u) => u.id === admin.id), '2.1 ADMINISTRADOR lista usuarios');
check(!/password|encrypted|token|secret/i.test(JSON.stringify(Object.keys(r.json.usuarios[0]))), '2.2 el listado no expone campos sensibles');
check(r.json.usuarios.find((u) => u.id === asisInact.id)?.estado === 'INACTIVO', '2.3 estado INACTIVO visible');
check(r.json.usuarios.find((u) => u.id === sinPerfil.id)?.estado === 'SIN_PERFIL', '2.4 estado SIN_PERFIL visible');

// ── 3. Alta (Auth + perfil + vinculos), idempotencia y estados parciales ─────
const emailNuevo = `bit75-nuevo-${FIN}@lab.invalid`;
r = await api(admin.token, { accion: 'crear', email: emailNuevo, nombre: 'Asistente Alta Lab', rol: 'ASISTENTE_VETERINARIO', establecimientos: [A] });
check(r.status === 200 && r.json.id, '3.1 alta completa Auth+perfil+vinculo', r.text);
const nuevoId = r.json.id; creados.push(nuevoId);
check(psql(`select rol||'/'||activo from perfiles where id='${nuevoId}'`) === 'ASISTENTE_VETERINARIO/true', '3.2 perfil con rol e inactividad correctos');
check(psql(`select count(*) from establecimientos_usuarios where perfil_id='${nuevoId}' and establecimiento_id='${A}'`) === '1', '3.3 vinculo creado');
console.log('INFO estado de entrega del correo en Lab (sin SMTP):', r.json.estado, '| correo_aceptado=', r.json.correo_aceptado);
check(r.json.correo_aceptado === true && r.json.estado === 'PENDIENTE_PRIMER_INGRESO', '3.4 Auth acepta el envio (aceptado != entregado: el Lab no tiene SMTP, entrega NO acreditada)');
check(psql(`select resultado from usuarios_auditoria where destino_id='${nuevoId}' and accion='crear' order by id desc limit 1`) === 'ok', '3.5 auditoria registra el alta');
const caer = () => { if (FN) dock('network', 'disconnect', '-f', 'rio-local-lab-bitacora-de-rodeo', 'rio75-mailpit'); else fallarCorreo = true; };
const subir = async () => { if (FN) { dock('network', 'connect', '--alias', 'rio75-mailpit', 'rio-local-lab-bitacora-de-rodeo', 'rio75-mailpit'); await new Promise((r) => setTimeout(r, 1500)); } else fallarCorreo = false; };
caer();
const emailSinCorreo = `bit75-sincorreo-${FIN}@lab.invalid`;
r = await api(admin.token, { accion: 'crear', email: emailSinCorreo, nombre: 'Alta Sin Correo', rol: 'OPERADOR_CAMPO', establecimientos: [A] });
check(r.status === 200 && r.json.correo_aceptado === false && r.json.estado === 'CREADO_SIN_CORREO', '3.5b envio caido: el alta queda CREADO_SIN_CORREO (parcial declarado)', r.text);
creados.push(r.json.id);
check(psql(`select resultado from usuarios_auditoria where destino_id='${r.json.id}' and accion='crear' order by id desc limit 1`) === 'parcial', '3.5c auditoria registra resultado parcial');
await subir();
r = await api(admin.token, { accion: 'crear', email: emailNuevo, nombre: 'Asistente Alta Lab', rol: 'ASISTENTE_VETERINARIO', establecimientos: [A] });
check(r.status === 409 && r.json.error === 'ya_existe', '3.6 reintento no duplica (409 ya_existe)');
check(psql(`select count(*) from auth.users where lower(email)='${emailNuevo}'`) === '1', '3.7 una sola cuenta Auth');
r = await api(admin.token, { accion: 'crear', email: emailNuevo.toUpperCase(), nombre: 'Otro', rol: 'OPERADOR_CAMPO', establecimientos: [A] });
check(r.status === 409, '3.8 email en otra capitalizacion tampoco duplica');
for (const [lbl, body] of [
  ['email invalido', { email: 'no-es-email', nombre: 'Ana', rol: 'OPERADOR_CAMPO', establecimientos: [A] }],
  ['rol inexistente', { email: `r${FIN}@lab.invalid`, nombre: 'Ana', rol: 'SUPERADMIN', establecimientos: [A] }],
  ['sin establecimientos', { email: `s${FIN}@lab.invalid`, nombre: 'Ana', rol: 'OPERADOR_CAMPO', establecimientos: [] }],
  ['establecimiento inexistente', { email: `t${FIN}@lab.invalid`, nombre: 'Ana', rol: 'OPERADOR_CAMPO', establecimientos: ['99999999-9999-4999-8999-999999999999'] }],
  ['nombre con HTML', { email: `u${FIN}@lab.invalid`, nombre: '<img src=x onerror=alert(1)>', rol: 'OPERADOR_CAMPO', establecimientos: [A] }],
]) {
  r = await api(admin.token, { accion: 'crear', ...body });
  check(r.status === 400, `3.9 validacion rechaza: ${lbl}`);
  check(psql(`select count(*) from auth.users where email like '%${FIN}@lab.invalid' and email not like 'bit75-%'`) === '0', `3.9b ${lbl}: no dejo cuenta residual`);
}
// Estado parcial real: fallo del perfil tras crear la cuenta Auth (trigger de Lab que simula la falla).
psql(`create or replace function public.lab75_falla() returns trigger language plpgsql as $$ begin if new.nombre='FALLO_SIMULADO' then raise exception 'falla simulada' using errcode='XX000'; end if; return new; end $$`);
psql(`create trigger lab75_falla before insert on public.perfiles for each row execute function public.lab75_falla()`);
const emailParcial = `bit75-parcial-${FIN}@lab.invalid`;
r = await api(admin.token, { accion: 'crear', email: emailParcial, nombre: 'FALLO_SIMULADO', rol: 'OPERADOR_CAMPO', establecimientos: [A] });
check(r.status === 500 && r.json.error === 'alta_parcial', '3.10 falla de perfil -> alta_parcial recuperable', r.text);
const parcialId = psql(`select id from auth.users where email='${emailParcial}'`); creados.push(parcialId);
check(parcialId && psql(`select count(*) from perfiles where id='${parcialId}'`) === '0', '3.11 queda cuenta Auth SIN perfil (sin acceso) y NO se borra nada');
r = await login(emailParcial);
check(r.error, '3.12 la cuenta parcial no puede iniciar sesion (sin credencial)');
const hashAntesReanudar = psql(`select encrypted_password from auth.users where id='${parcialId}'`);
psql('drop trigger lab75_falla on public.perfiles; drop function public.lab75_falla()');
r = await api(admin.token, { accion: 'crear', email: emailParcial, nombre: 'Operador Completado', rol: 'OPERADOR_CAMPO', establecimientos: [A, B] });
check(r.status === 200 && r.json.id === parcialId, '3.13 reintento completa la misma cuenta (idempotente)', r.text);
check(psql(`select count(*) from establecimientos_usuarios where perfil_id='${parcialId}'`) === '2', '3.14 vinculos completados');
check(psql(`select count(*) from auth.users where email='${emailParcial}'`) === '1', '3.15 sin cuentas duplicadas tras compensacion');

// ── 3b. Reserva de seguridad (BIT-75 — 03): cuentas Auth preexistentes sin perfil NO se adoptan ni se resetean ──
check(psql(`select raw_app_meta_data->>'bit75_alta' from auth.users where id='${parcialId}'`) === 'admin-usuarios', '3.16 la cuenta de alta propia lleva marca de origen en app_metadata');
check(Number(psql(`select count(*) from usuarios_auditoria where destino_id='${parcialId}' and accion='crear' and resultado in ('parcial','error') and actor_id='${admin.id}'`)) >= 1, '3.17 la alta en curso quedo trazada (actor ADMINISTRADOR, destino, resultado parcial/error)');
const estadoCuenta = (email) => psql(`select coalesce(encrypted_password,'')||'|'||coalesce(last_sign_in_at::text,'')||'|'||coalesce(raw_app_meta_data::text,'') from auth.users where email='${email}'`);
const intento = async (etq, email, esperado) => {
  const antes = estadoCuenta(email);
  const rr = await api(admin.token, { accion: 'crear', email, nombre: 'Intento Ajeno', rol: 'OPERADOR_CAMPO', establecimientos: [A] });
  const despues = estadoCuenta(email);
  check(rr.status === esperado.status && rr.json.error === esperado.error, `3b ${etq}: HTTP ${rr.status}`, rr.text);
  check(antes === despues, `3b ${etq}: la cuenta ajena NO fue modificada (hash de credencial, ingreso y metadatos intactos)`);
  check(psql(`select count(*) from perfiles p join auth.users u on u.id=p.id where u.email='${email}'`) === '0', `3b ${etq}: no se creo perfil`);
  check(psql(`select count(*) from establecimientos_usuarios eu join auth.users u on u.id=eu.perfil_id where u.email='${email}'`) === '0', `3b ${etq}: sin vinculos`);
  return rr;
};
const mk = async (etq, body) => { const e = `bit75-${etq}-${FIN}@lab.invalid`; const u = await svc('/auth/v1/admin/users', { method: 'POST', body: { email: e, email_confirm: true, ...body } }); creados.push(u.json.id); return { email: e, id: u.json.id }; };
const traza = (id, actor) => svc('/rest/v1/usuarios_auditoria', { method: 'POST', body: { actor_id: actor, destino_id: id, accion: 'crear', resultado: 'parcial', detalle: {} } });
const RECHAZO = { status: 409, error: 'cuenta_preexistente' };
const claveAjena = `Ajena-${FIN}-propia!`;
const ca = await mk('ajena-clave', { password: claveAjena });
await intento('a) preexistente con contrasena propia', ca.email, RECHAZO);
check((await login(ca.email, claveAjena)).token, '3b a) su titular sigue pudiendo ingresar con SU contrasena (no se reseteo)');
const cb = await mk('ajena-sinclave', {});
await intento('b) preexistente sin credencial y sin marca', cb.email, RECHAZO);
const cc = await mk('marca-falsa-usermeta', { user_metadata: { bit75_alta: 'admin-usuarios' } });
await traza(cc.id, admin.id);
await intento('c) marca falsa en user_metadata (+traza)', cc.email, RECHAZO);
const ce = await mk('marca-con-ingreso', { app_metadata: { bit75_alta: 'admin-usuarios' } });
await traza(ce.id, admin.id);
psql(`update auth.users set last_sign_in_at=now() where id='${ce.id}'`);
await intento('e) marca + traza pero con ingreso previo', ce.email, RECHAZO);
const cf = await mk('marca-sin-traza', { app_metadata: { bit75_alta: 'admin-usuarios' } });
await intento('f) marca sin traza de auditoria', cf.email, RECHAZO);
const cg = await mk('marca-traza-ajena', { app_metadata: { bit75_alta: 'admin-usuarios' } });
await traza(cg.id, prof.id);
await intento('g) traza de un actor que no es ADMINISTRADOR', cg.email, RECHAZO);
const ch = await mk('marca-con-sesion', { app_metadata: { bit75_alta: 'admin-usuarios' } });
await traza(ch.id, admin.id);
const gl2 = await svc('/auth/v1/admin/generate_link', { method: 'POST', body: { type: 'magiclink', email: ch.email } });
const ver2 = await fetch(gl2.json.action_link, { redirect: 'manual' });
const jwtPrevio = new URLSearchParams((ver2.headers.get('location') ?? '').split('#')[1] ?? '').get('access_token');
check(!!jwtPrevio && Number(psql(`select count(*) from auth.sessions where user_id='${ch.id}'`)) >= 1, '3b h) (previo) la cuenta tiene sesion/JWT emitidos antes del intento');
await intento('h) marca + traza pero con sesion previa', ch.email, RECHAZO);
check((await api(jwtPrevio, { accion: 'listar' })).status === 403, '3b h) el JWT previo no obtiene acceso al servicio (sin perfil) -> 403');
check(((await raw('/rest/v1/establecimientos?select=id', { token: jwtPrevio })).json ?? []).length === 0, '3b h) el JWT previo no ve datos');
check(Number(psql(`select count(*) from usuarios_auditoria where accion='crear' and resultado='denegado' and detalle->>'motivo'='cuenta_preexistente_no_acreditada'`)) >= 7, '3b las 7 denegaciones quedaron auditadas con motivo');
check(psql(`select encrypted_password from auth.users where id='${parcialId}'`) === hashAntesReanudar && psql(`select count(*) from perfiles where id='${parcialId}'`) === '1', '3b i) la reanudacion de la alta PROPIA interrumpida si ocurre y no toca ninguna credencial (hash identico)');

// ── 4. Recuperacion de contrasena: la credencial la elige el usuario ─────────
let gl;
if (MAILPIT) {
  await new Promise((r) => setTimeout(r, 1500));
  const msgs = await correos(emailNuevo);
  check(msgs.length >= 1, '4.0 el correo de acceso LLEGO al buzon (SMTP real del Lab)', String(msgs.length));
  const m = await (await fetch(`${MAILPIT}/api/v1/message/${msgs[0].ID}`)).json();
  const cuerpo = `${m.Text}
${m.HTML}`;
  const enl = /http:\/\/127\.0\.0\.1:25421\/auth\/v1\/verify\?[^\s"'<>]+/.exec(cuerpo.replace(/&amp;/g, '&'))?.[0];
  check(!!enl && enl.includes('type=recovery'), '4.0b el correo trae el enlace de recuperacion de Auth', String(enl).slice(0, 40));
  check(!/contrase(n|ñ)a:|password:|clave:/i.test(m.Text) && !cuerpo.includes(labPass), '4.0c el correo no contiene ninguna contrasena');
  check((m.To ?? []).every((x) => x.Address === emailNuevo) && m.To.length === 1, '4.0d el correo va solo al destinatario');
  gl = { ok: !!enl, json: { action_link: enl } };
} else gl = await svc('/auth/v1/admin/generate_link', { method: 'POST', body: { type: 'recovery', email: emailNuevo, redirect_to: REDIRECT } });
check(gl.ok && gl.json?.action_link, '4.1 la plataforma emite enlace de recuperacion (instrumental de prueba, no expuesto por el handler)');
check(!/action_link|hashed_token|verification_token/.test(JSON.stringify(r.json)), '4.2 la respuesta del alta no contiene enlaces ni tokens');
const ver = await fetch(gl.json.action_link, { redirect: 'manual' });
const loc = ver.headers.get('location') ?? '';
check(loc.startsWith(REDIRECT) && /access_token=/.test(loc), '4.3 el enlace redirige a la URL de la app permitida con sesion en el fragmento', loc.slice(0, 60));
check(loc.startsWith(REDIRECT), '4.3b redirect_to respeta la lista permitida', JSON.stringify([loc.slice(0,45), REDIRECT]));
const tok = new URLSearchParams(loc.split('#')[1] ?? '').get('access_token');
const pw = `Lab-${FIN}-clave-propia!`;
let up = await raw('/auth/v1/user', { method: 'PUT', token: tok, body: { password: pw } });
check(up.ok, '4.4 el usuario fija su propia contrasena con la sesion del enlace', up.text.slice(0, 80));
const lg = await login(emailNuevo, pw);
check(lg.token, '4.5 ingresa con la contrasena que eligio');
check(!(await login(emailNuevo, labPass)).token, '4.6 la contrasena del administrador/Lab no sirve');
const rec2 = await raw('/auth/v1/user', { method: 'PUT', token: tok, body: { password: 'x' } });
check(!rec2.ok, '4.7 contrasena debil rechazada por la plataforma', String(rec2.status));
const reusa = await fetch(gl.json.action_link, { redirect: 'manual' });
check(!/access_token=/.test(reusa.headers.get('location') ?? ''), '4.8 el enlace de un solo uso no se reutiliza');
await pausa(); r = await api(admin.token, { accion: 'reenviar', usuario_id: nuevoId });
check(r.status === 200 && r.json.correo_aceptado === true, '4.9 reenviar: Auth acepta el pedido');
caer(); await pausa();
r = await api(admin.token, { accion: 'reenviar', usuario_id: nuevoId });
check(r.status === 502 && r.json.error === 'correo_fallido', '4.10 reenviar con envio caido falla de forma explicita (no finge exito)');
await subir();

// Limite de envios de Auth: pedidos seguidos al mismo destino se traducen en un mensaje util (no 'fallo' generico).
await pausa();
const seg = [await api(admin.token, { accion: 'reenviar', usuario_id: nuevoId }), await api(admin.token, { accion: 'reenviar', usuario_id: nuevoId })];
check(seg.some((x) => x.status === 429 && x.json.error === 'limite_de_envios') || seg.every((x) => x.status === 200), `4.11 reenvios seguidos: 429 con mensaje claro o aceptados (${seg.map((x) => x.status)})`);

// ── 5. Roles, establecimientos, designacion, auto-proteccion ─────────────────
r = await api(admin.token, { accion: 'actualizar', usuario_id: nuevoId, rol: 'PROFESIONAL' });
check(r.status === 200 && psql(`select rol from perfiles where id='${nuevoId}'`) === 'PROFESIONAL', '5.1 cambio de rol');
r = await api(admin.token, { accion: 'actualizar', usuario_id: nuevoId, nombre: 'Profesional Renombrado' });
check(r.status === 200, '5.2 cambio de nombre');
r = await api(admin.token, { accion: 'actualizar', usuario_id: admin.id, rol: 'OPERADOR_CAMPO' });
check(r.status === 409 && r.json.error === 'autocambio', '5.3 no se degrada a si mismo');
r = await api(admin.token, { accion: 'actualizar', usuario_id: nuevoId, rol: 'DIOS' });
check(r.status === 400, '5.4 rol fuera de matriz rechazado');
r = await api(admin.token, { accion: 'actualizar', usuario_id: '11111111', rol: 'OPERADOR_CAMPO' });
check(r.status === 400, '5.5 uuid invalido rechazado');
r = await api(admin.token, { accion: 'establecimientos', usuario_id: nuevoId, establecimientos: [B, C] });
check(r.status === 200 && r.json.agregados === 2 && r.json.quitados === 1, '5.6 reemplazo de establecimientos (diff)', r.text);
check(psql(`select string_agg(establecimiento_id::text, ',' order by establecimiento_id) from establecimientos_usuarios where perfil_id='${nuevoId}'`) === `${B},${C}`, '5.7 vinculos resultantes exactos');
r = await api(admin.token, { accion: 'establecimientos', usuario_id: nuevoId, establecimientos: [] });
check(r.status === 400, '5.8 no se deja sin establecimientos');
// jornada_habilitada no se pisa
psql(`update establecimientos_usuarios set jornada_habilitada=true where perfil_id='${nuevoId}' and establecimiento_id='${B}'`);
await api(admin.token, { accion: 'establecimientos', usuario_id: nuevoId, establecimientos: [B, C, A] });
check(psql(`select jornada_habilitada from establecimientos_usuarios where perfil_id='${nuevoId}' and establecimiento_id='${B}'`) === 't', '5.9 reasignar conserva capacidades existentes (jornada_habilitada)');
// designacion de validador vigente protege rol y vinculo
psql(`insert into bit56_validadores (establecimiento_id, perfil_id, habilitada) values ('${B}','${nuevoId}',true)`);
r = await api(admin.token, { accion: 'actualizar', usuario_id: nuevoId, rol: 'OPERADOR_CAMPO' });
check(r.status === 409 && r.json.error === 'designacion_vigente', '5.10 no degrada a PROFESIONAL validador designado');
r = await api(admin.token, { accion: 'establecimientos', usuario_id: nuevoId, establecimientos: [A, C] });
check(r.status === 409 && r.json.error === 'designacion_vigente', '5.11 no quita establecimiento donde es validador');
psql(`delete from bit56_validadores where perfil_id='${nuevoId}'`);

// ── 6. Desactivacion, contencion con JWT vigente y bloqueo de reingreso ──────
const victima = await sintetico('victima', 'ASISTENTE_VETERINARIO', [A]);
const visibles = async (t) => (await raw('/rest/v1/establecimientos?select=id', { token: t })).json?.length;
check(await visibles(victima.token) === 1, '6.1 antes: la cuenta ve su establecimiento');
r = await api(admin.token, { accion: 'desactivar', usuario_id: victima.id });
check(r.status === 200 && r.json.bloqueo_auth === true, '6.2 desactivar (perfil + bloqueo Auth)', r.text);
check(await visibles(victima.token) === 0, '6.3 JWT vigente ya no ve datos (RLS)');
const ins = await raw('/rest/v1/atenciones_clinicas', { method: 'POST', token: victima.token, body: { establecimiento_id: A, motivo: 'x' } });
check(!ins.ok, '6.4 JWT vigente no puede escribir');
check(!(await raw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: victima.refresh } })).ok, '6.5 no renueva el token (bloqueo Auth)');
check(!(await login(victima.email)).token, '6.6 no puede volver a ingresar');
check(psql(`select count(*) from perfiles where id='${victima.id}'`) === '1', '6.7 no se elimino usuario ni historial');
r = await api(admin.token, { accion: 'desactivar', usuario_id: admin.id });
check(r.status === 409 && r.json.error === 'autodesactivacion', '6.8 no se desactiva a si mismo');
r = await api(admin.token, { accion: 'activar', usuario_id: victima.id });
check(r.status === 409 && r.json.error === 'espera_sesiones_previas', '6.8b (BIT-56-52) la reactivacion inmediata exige esperar la ventana de sesiones previas');
envejecer(victima.id);
r = await api(admin.token, { accion: 'activar', usuario_id: victima.id });
check(r.status === 200, '6.9 reactivacion (tras la ventana)');
check((await login(victima.email)).token && await visibles((await login(victima.email)).token) === 1, '6.10 reingresa y recupera su alcance');

// ── 7. Ultimo ADMINISTRADOR (tambien por rutas que no pasan por el servicio) ─
const admin2 = await sintetico('admin2', 'ADMINISTRADOR', [A]);
r = await api(admin2.token, { accion: 'desactivar', usuario_id: admin.id });
check(r.status === 200, '7.1 con dos administradores se puede desactivar uno');
r = await api(admin2.token, { accion: 'desactivar', usuario_id: admin.id });
check(r.status === 200, '7.1b desactivar es idempotente');
const adminActivos = () => Number(psql(`select count(*) from perfiles where rol='ADMINISTRADOR' and activo`));
r = await api(admin.token, { accion: 'listar' });
check([401, 403].includes(r.status), '7.2 el administrador desactivado queda sin acceso al servicio');
let d = await raw(`/rest/v1/perfiles?id=eq.${admin2.id}`, { method: 'PATCH', token: admin2.token, body: { activo: false } });
check(!d.ok && /ultimo ADMINISTRADOR/.test(d.text), '7.3 el ultimo administrador no se desactiva ni por la Data API', d.text.slice(0, 100));
d = await raw(`/rest/v1/perfiles?id=eq.${admin2.id}`, { method: 'PATCH', token: admin2.token, body: { rol: 'OPERADOR_CAMPO' } });
check(!d.ok, '7.4 ni se degrada por la Data API');
d = await svc(`/rest/v1/perfiles?id=eq.${admin2.id}`, { method: 'PATCH', body: { activo: false } });
check(!d.ok, '7.5 ni con service_role');
let sqlErr = ''; try { psql(`delete from perfiles where id='${admin2.id}'`); } catch (e) { sqlErr = String(e.stderr ?? e); }
check(/ultimo ADMINISTRADOR|foreign key|violates/i.test(sqlErr), '7.6 ni borrando el perfil (SQL directo)');
envejecer(admin.id);
r = await api(admin2.token, { accion: 'activar', usuario_id: admin.id });
check(r.status === 200 && (await login('admin@lab.invalid')).token, '7.7 reactivacion restablece al administrador de Lab');
// carrera: dos administradores se desactivan mutuamente a la vez -> al menos uno queda activo
const [x1, x2] = await Promise.all([
  api(admin.token, { accion: 'desactivar', usuario_id: admin2.id }),
  api(admin2.token, { accion: 'desactivar', usuario_id: admin.id }),
]);
check(adminActivos() >= 1, `7.8 carrera de desactivacion mutua: queda >=1 administrador activo (${x1.status}/${x2.status}, activos=${adminActivos()})`);
psql(`update perfiles set activo=true where id in ('${admin.id}','${admin2.id}')`);
await svc(`/auth/v1/admin/users/${admin.id}`, { method: 'PUT', body: { ban_duration: 'none' } }); // restaura el administrador de Lab (la carrera pudo bloquearlo)
check((await login('admin@lab.invalid')).token, '7.9 el administrador de Lab queda operativo tras la prueba de carrera');

// ── 8. Escalamiento y acceso cruzado por la Data API ─────────────────────────
const asis = await sintetico('asis-activo', 'ASISTENTE_VETERINARIO', [A]);
d = await raw(`/rest/v1/perfiles?id=eq.${asis.id}`, { method: 'PATCH', token: asis.token, body: { rol: 'ADMINISTRADOR' } });
check(!d.ok, '8.1 usuario no se auto-eleva por la Data API');
d = await raw('/rest/v1/usuarios_auditoria?select=id', { token: asis.token });
check(d.ok && d.json.length === 0, '8.2 no-admin no lee la auditoria');
d = await raw('/rest/v1/usuarios_auditoria?select=id&limit=1', { token: admin.token });
check(d.ok && d.json.length === 1, '8.3 ADMINISTRADOR lee la auditoria');
d = await raw('/rest/v1/usuarios_auditoria', { method: 'POST', token: admin.token, body: { accion: 'crear', resultado: 'ok' } });
check(!d.ok, '8.4 ni ADMINISTRADOR escribe auditoria desde la Data API');
d = await svc('/rest/v1/usuarios_auditoria?id=gt.0', { method: 'DELETE' });
check(!d.ok, '8.5 la auditoria no se puede borrar ni con service_role');
d = await svc('/rest/v1/usuarios_auditoria?id=gt.0', { method: 'PATCH', body: { resultado: 'ok' } });
check(!d.ok, '8.6 ni modificar');
for (const fn of ['bit75_listar_usuarios', 'bit75_buscar_usuario']) {
  d = await raw(`/rest/v1/rpc/${fn}`, { method: 'POST', token: admin.token, body: fn.endsWith('usuario') ? { p_email: 'a@b.co' } : {} });
  check(!d.ok, `8.7 ${fn} no invocable por authenticated (solo servicio)`);
  d = await raw(`/rest/v1/rpc/${fn}`, { method: 'POST', body: fn.endsWith('usuario') ? { p_email: 'a@b.co' } : {} });
  check(!d.ok, `8.8 ${fn} no invocable por anon`);
}
d = await raw('/auth/v1/admin/users', { token: admin.token });
check(!d.ok, '8.9 el JWT de un administrador de la app no abre la API admin de Auth');

// ── 9. Sin secretos en respuestas, auditoria ni registros ────────────────────
const aud = psql(`select string_agg(detalle::text, ' ') from usuarios_auditoria`);
check(!/eyJ|password|token(?!s_revocados)|secret|service_role|action_link/i.test(aud ?? ''), '9.1 la auditoria no contiene secretos');
check(!/password|encrypted_password|service_role|SERVICE_ROLE|eyJ/.test(r.text), '9.2 respuestas sin secretos');
const todo = JSON.stringify((await api(admin.token, { accion: 'listar' })).json);
check(!todo.includes(env.SERVICE_ROLE_KEY) && !todo.includes(env.JWT_SECRET) && !todo.includes(labPass), '9.3 ni claves ni contrasenas en el listado');
check(Number(psql(`select count(*) from usuarios_auditoria where actor_id='${admin.id}' and accion in ('crear','actualizar','establecimientos','desactivar','activar')`)) >= 8, '9.4 acciones del actor auditadas con actor/destino/resultado');

// ── 10. Limpieza de datos sinteticos (el registro de auditoria es de solo agregado y se conserva) ──
psql(`delete from bit56_validadores where perfil_id = any (array[${creados.map((x) => `'${x}'`).join(',')}]::uuid[])`);
psql(`delete from establecimientos_usuarios where perfil_id = any (array[${creados.map((x) => `'${x}'`).join(',')}]::uuid[])`);
psql(`alter table perfiles disable trigger bit75_proteger_ultimo_admin; delete from perfiles where id = any (array[${creados.map((x) => `'${x}'`).join(',')}]::uuid[]); alter table perfiles enable always trigger bit75_proteger_ultimo_admin`);
psql(`delete from auth.users where id = any (array[${creados.map((x) => `'${x}'`).join(',')}]::uuid[])`);
check(psql(`select count(*) from auth.users where email like 'bit75-%'`) === '0', '10.1 sin cuentas sinteticas residuales');
check(psql(`select count(*) from perfiles`) === '3', '10.2 perfiles de Lab intactos (3)');
console.log(`RESULTADO: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
