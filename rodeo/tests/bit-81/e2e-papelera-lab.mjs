// BIT-81 — Verificación integrada en navegador (Edge sin ventana) contra el Laboratorio local.
// Solo cuentas y datos ficticios. Ninguna solicitud puede salir de 127.0.0.1. La contraseña queda en el archivo del Lab.
// Uso (desde la raíz del repo, con el Lab y su servidor web levantados): node rodeo/tests/bit-81/e2e-papelera-lab.mjs
import { readFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { existsSync } from 'node:fs';
import { cerrarEdge } from './cerrar-edge.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const lab = 'C:/Desarrollo_Lab/bitacora-de-rodeo';
const password = (await readFile(`${lab}/.lab-user-password`, 'utf8')).trim();
const evidence = resolve('.bit81-01/evidence');
await mkdir(evidence, { recursive: true });
const profile = await mkdtemp(join(os.tmpdir(), 'bit81-papelera-edge-'));
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--no-proxy-server',
  '--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1', '--remote-debugging-port=0',
  '--user-data-dir=' + profile, 'http://127.0.0.1:25430/login.html'], { stdio: 'ignore', windowsHide: true });

let ws, seq = 0;
const pending = new Map();
const failures = [];
const remotes = [];
const denials = [];
const dialogos = [];
const results = [];
const pass = (name) => { results.push({ name, ok: true }); process.stdout.write(`PASS ${name}\n`); };
const fail = (name, detail = '') => { results.push({ name, ok: false }); process.stdout.write(`FAIL ${name}${detail ? `: ${detail}` : ''}\n`); };
const check = (name, ok, detail = '') => (ok ? pass(name) : fail(name, detail));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function cd(method, params = {}) {
  const id = ++seq;
  return new Promise((res, rej) => {
    const timer = setTimeout(() => { pending.delete(id); rej(Error(`CDP timeout: ${method}`)); }, 20000);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); res(v); }, reject: (e) => { clearTimeout(timer); rej(e); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function ev(expression) {
  const r = await cd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}
async function waitFor(expression, limit = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < limit) {
    try { if (await ev(expression)) return; } catch { /* la app todavía monta */ }
    await sleep(120);
  }
  throw Error(`Timeout esperando: ${expression}; hash=${await ev('location.hash')}; contenido=${String(await ev("document.getElementById('rodeo-content')?.innerText")).slice(0, 300)}`);
}
const existe = (expression) => waitFor(expression, 6000).then(() => true, () => false);
async function captura(nombre) {
  const img = await cd('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(evidence, `${nombre}.png`), Buffer.from(img.data, 'base64'));
}
const psql = (sql) => spawnSync('docker', ['exec', '-i', 'rio74-db', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At', '-q'],
  { input: sql, encoding: 'utf8' });
const db = (sql) => { const r = psql(sql); if (r.status !== 0) throw Error(r.stderr.slice(0, 300)); return r.stdout.trim(); };
const sqlArchivo = async (n) => psql(await readFile(join(aqui, n), 'utf8'));

const ALFA = '11111111-1111-4111-8111-111111111111';
const contenido = () => ev("document.getElementById('rodeo-content').innerText");
async function alfaActivo() {
  await ev(`(()=>{const s=document.getElementById('rodeo-establecimiento');if(s&&s.value!==${JSON.stringify(ALFA)}){s.value=${JSON.stringify(ALFA)};s.dispatchEvent(new Event('change',{bubbles:true}))}return true})()`);
  await sleep(500);
}
async function login(email) {
  await cd('Page.navigate', { url: 'http://127.0.0.1:25430/login.html' });
  await waitFor("document.readyState==='complete' && !!document.getElementById('login-form')");
  await ev(`document.getElementById('login-email').value=${JSON.stringify(email)};document.getElementById('login-password').value=${JSON.stringify(password)};document.getElementById('login-form').requestSubmit();true`);
  await waitFor("location.pathname.endsWith('/index.html')", 30000);
  await cd('Page.navigate', { url: 'http://127.0.0.1:25430/rodeo/' });
  await waitFor("!!document.getElementById('rodeo-sidebar') && document.getElementById('rodeo-content').innerText.length > 10", 30000);
  await alfaActivo();
}
async function signOut() {
  await ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');await supabase.auth.signOut();return true})()`);
}
async function ir(hash, esperado) {
  await ev(`location.hash=${JSON.stringify(hash)};true`);
  await waitFor(`document.getElementById('rodeo-content').innerText.includes(${JSON.stringify(esperado)})`, 20000);
  await alfaActivo();
  await waitFor(`document.getElementById('rodeo-content').innerText.includes(${JSON.stringify(esperado)})`, 20000);
}
// Pulsa un botón dentro de la fila que contiene `texto`. En móvil usa el ratón real sobre el centro del botón.
async function pulsarEnFila(texto, selector, { real = false, sin = 'T81E novedad en papelera' } = {}) {
  const filtro = `t=>t.innerText.includes(${JSON.stringify(texto)}) && !(${JSON.stringify(sin)} && ${JSON.stringify(texto)}!==${JSON.stringify(sin)} && t.innerText.includes(${JSON.stringify(sin)}))`;
  const centro = await ev(`(()=>{const tr=[...document.querySelectorAll('#rodeo-content tr')].find(${filtro});
    const b=tr?.querySelector(${JSON.stringify(selector)});if(!b||b.disabled)return null;b.scrollIntoView({block:'center',inline:'center'});
    const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,h:r.height,top:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===b||b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()`);
  if (!centro) return null;
  if (real) {
    if (!centro.top) return { ...centro, clic: false };
    for (const type of ['mousePressed', 'mouseReleased']) await cd('Input.dispatchMouseEvent', { type, x: centro.x, y: centro.y, button: 'left', clickCount: 1 });
  } else {
    await ev(`(()=>{const tr=[...document.querySelectorAll('#rodeo-content tr')].find(${filtro});tr.querySelector(${JSON.stringify(selector)}).click();return true})()`);
  }
  return { ...centro, clic: true };
}
const hayFila = (texto) => ev(`[...document.querySelectorAll('#rodeo-content tr')].some(t=>t.innerText.includes(${JSON.stringify(texto)}))`);
const hayFilaConBoton = (texto, sel) => ev(`[...document.querySelectorAll('#rodeo-content tr')].some(t=>t.innerText.includes(${JSON.stringify(texto)}) && !!t.querySelector(${JSON.stringify(sel)}))`);
const aviso = (texto) => existe(`!![...document.querySelectorAll('#rodeo-content .rodeo-msg-ok')].find(e=>e.innerText.includes(${JSON.stringify(texto)}))`);
const errorVisible = (texto) => existe(`!![...document.querySelectorAll('#rodeo-content .rodeo-error')].find(e=>e.innerText.includes(${JSON.stringify(texto)}))`);
const sinDesbordeHorizontal = () => ev('document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1');
const SEND = '.rodeo-papelera-enviar';

try {
  const limpio = await sqlArchivo('cleanup-e2e.sql');
  if (limpio.status !== 0) throw Error('limpieza inicial: ' + limpio.stderr.slice(0, 200));
  const sembrado = await sqlArchivo('seed-e2e.sql');
  if (sembrado.status !== 0) throw Error('siembra: ' + sembrado.stderr.slice(0, 300));

  let port;
  for (let i = 0; i < 120; i++) {
    try { port = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); break; } catch { await sleep(100); }
  }
  if (!port) throw Error('Edge no abrió el puerto de DevTools');
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  ws.addEventListener('message', (event) => {
    const m = JSON.parse(event.data);
    if (m.method === 'Network.requestWillBeSent' && /\.supabase\.co/i.test(m.params?.request?.url || '')) remotes.push(m.params.request.url);
    if (m.method === 'Network.responseReceived') {
      const { url, status } = m.params.response;
      if (url.startsWith('http://127.0.0.1:25421') && status >= 400) {
        if (/\/rpc\/(soft_delete|restore|hard_delete|listar)_/.test(url)) denials.push(`${status} ${new URL(url).pathname.split('/').pop()}`);
        else failures.push(`${status} ${url.split('?')[0]}`);
      }
    }
    if (m.method === 'Runtime.exceptionThrown') failures.push('excepción JS');
    if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') {
      const t = (m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      if (!/status of 4\d\d/.test(t)) failures.push(`console.error: ${t.slice(0, 160)}`);
    }
    if (m.method === 'Page.javascriptDialogOpening') {
      dialogos.push(m.params.message);
      cd('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    }
    if (!m.id) return;
    const call = pending.get(m.id); pending.delete(m.id);
    if (call) m.error ? call.reject(Error(m.error.message)) : call.resolve(m.result);
  });
  await new Promise((ok, ko) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', ko, { once: true }); });
  await cd('Runtime.enable'); await cd('Page.enable'); await cd('Network.enable');
  await cd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

  // ══ ADMINISTRADOR · escritorio ═══════════════════════════════════════════
  await login('admin@lab.invalid');
  check('admin: la entrada Papelera es visible', await ev("getComputedStyle(document.getElementById('rodeo-nav-papelera')).display !== 'none'"));

  // Novedades
  await ir('#novedades', 'T81E novedad uno');
  check('N · cada novedad ofrece "Enviar a la Papelera"', await hayFilaConBoton('T81E novedad uno', SEND) && await hayFilaConBoton('T81E novedad dos', SEND));
  await captura('01-novedades-escritorio');
  const nLong = dialogos.length;
  await pulsarEnFila('T81E novedad uno', SEND);
  check('N · aparece el aviso y la novedad deja de verse', await aviso('Novedad enviada a la Papelera') && !(await hayFila('T81E novedad uno')));
  check('N · se pidió confirmación antes de enviar', dialogos.length === nLong + 1 && /Papelera/.test(dialogos.at(-1)));
  check('N · en la base: deleted_at y deleted_by del administrador',
    db("SELECT (deleted_at IS NOT NULL AND deleted_by = (SELECT id FROM perfiles WHERE nombre='Admin Ficticio'))::text FROM novedades_establecimiento WHERE descripcion='T81E novedad uno'") === 'true');
  await ir('#papelera', 'T81E novedad uno');
  await captura('02-papelera-escritorio');
  check('N · la Papelera la lista con el actor', await ev("[...document.querySelectorAll('#rodeo-content tr')].some(t=>t.innerText.includes('T81E novedad uno') && t.innerText.includes('Admin Ficticio'))"));
  await pulsarEnFila('T81E novedad uno', '.papelera-restaurar');
  check('N · restaurar la devuelve', await aviso('Novedad restaurada') && !(await hayFila('T81E novedad uno')));
  await ir('#novedades', 'T81E novedad uno');
  check('N · vuelve al listado de Novedades', await hayFila('T81E novedad uno'));
  // Detalle
  const idDos = db("SELECT id FROM novedades_establecimiento WHERE descripcion='T81E novedad dos'");
  await ir(`#novedades/ver/${idDos}`, 'T81E novedad dos');
  check('N · el detalle ofrece "Enviar a la Papelera"', await existe(`!!document.querySelector('#rodeo-content ${SEND}')`));
  await ev(`document.querySelector('#rodeo-content ${SEND}').click();true`);
  await waitFor("location.hash === '#novedades'");
  check('N · desde el detalle vuelve al listado con aviso', await aviso('Novedad enviada a la Papelera') && !(await hayFila('T81E novedad dos')));
  // Definitiva
  await ir('#papelera', 'T81E novedad dos');
  const nDef = dialogos.length;
  await pulsarEnFila('T81E novedad dos', '.papelera-eliminar');
  check('N · eliminar definitivamente exige confirmación reforzada', await aviso('eliminada definitivamente') && /IRREVERSIBLE/.test(dialogos[nDef] ?? ''));
  check('N · la fila ya no existe en la base', db("SELECT count(*) FROM novedades_establecimiento WHERE descripcion='T81E novedad dos'") === '0');

  // Pacientes / Catastro
  await ir('#animales', 'T81E caballo duplicado');
  const registros = async () => Number((await ev("document.querySelector('.rodeo-estado-resumen')?.innerText.match(/Registros:\\s*(\\d+)/)?.[1] ?? '-1'")));
  const antes = await registros();
  check('P · duplicado y original comparten identificación y se ven los dos', await hayFila('T81E caballo catastro') && await hayFila('T81E caballo duplicado'));
  await captura('03-pacientes-escritorio');
  await pulsarEnFila('T81E caballo duplicado', SEND);
  check('P · el duplicado se envía y deja de verse; el original queda', await aviso('Paciente enviado a la Papelera') && !(await hayFila('T81E caballo duplicado')) && await hayFila('T81E caballo catastro'));
  check('P · el conteo de registros baja en uno', (await registros()) === antes - 1, `antes=${antes} ahora=${await registros()}`);
  check('P · fuera de la Papelera sigue consultable solo por el servidor: el cliente no lo lee', await ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const r=await supabase.from('animales').select('id').eq('nombre','T81E caballo duplicado');return !r.error && r.data.length===0})()`));
  await pulsarEnFila('T81E paciente con atencion', SEND);
  check('P · un paciente con atención clínica no se envía y se explica por qué', await errorVisible('atención') && await hayFila('T81E paciente con atencion'));
  await ir('#papelera', 'T81E caballo duplicado');
  check('P · la Papelera lista el duplicado y el bloqueado muestra su motivo', await hayFila('T81E caballo duplicado')
    && await ev("[...document.querySelectorAll('#rodeo-content tr')].some(t=>t.innerText.includes('T81E paciente bloqueado') && /No se puede eliminar: tiene 1 novedad/.test(t.innerText) && t.querySelector('.rodeo-btn-danger')?.disabled)"));
  const nPac = dialogos.length;
  await pulsarEnFila('T81E caballo duplicado', '.papelera-eliminar');
  check('P · eliminar definitivamente el duplicado', await aviso('Paciente eliminado definitivamente') && /IRREVERSIBLE/.test(dialogos[nPac] ?? '')
    && db("SELECT count(*) FROM animales WHERE nombre='T81E caballo duplicado'") === '0');
  check('P · el original del Catastro permanece intacto', db("SELECT count(*) FROM animales WHERE nombre='T81E caballo catastro' AND deleted_at IS NULL") === '1');
  // Restaurar el bloqueado: primero la novedad no se puede (su paciente está en la Papelera) y luego el paciente sí.
  await pulsarEnFila('T81E novedad en papelera', '.papelera-restaurar');
  check('P · restaurar la novedad con su paciente en la Papelera se rechaza con motivo', await errorVisible('Papelera'));
  await pulsarEnFila('T81E paciente bloqueado', '.papelera-restaurar');
  check('P · restaurar el paciente', await aviso('Paciente restaurado') && db("SELECT (deleted_at IS NULL)::text FROM animales WHERE nombre='T81E paciente bloqueado'") === 'true');
  await pulsarEnFila('T81E novedad en papelera', '.papelera-restaurar');
  check('P · y después la novedad', await aviso('Novedad restaurada'));

  // Lotes
  await ir('#animales/lotes', 'T81E lote de prueba');
  await pulsarEnFila('T81E lote de prueba', SEND);
  check('L · el lote se envía y deja de verse', await aviso('Lote enviado a la Papelera') && !(await hayFila('T81E lote de prueba')));
  await ir('#papelera', 'T81E lote de prueba');
  await pulsarEnFila('T81E lote de prueba', '.papelera-restaurar');
  check('L · restaurar el lote', await aviso('Lote restaurado'));
  // Visitas
  await ir('#visitas', '02/02/2031');
  await pulsarEnFila('02/02/2031', SEND);
  check('V · la visita se envía y deja de verse', await aviso('Visita enviada a la Papelera') && !(await hayFila('02/02/2031')));
  await ir('#papelera', '02/02/2031');
  check('V · aparece en la Papelera', await hayFila('02/02/2031'));
  await pulsarEnFila('02/02/2031', '.papelera-restaurar');
  check('V · restaurar la visita', await aviso('Visita restaurada'));
  // Observaciones
  await ir('#observaciones', 'T81E obs del operador');
  await pulsarEnFila('T81E obs del profesional', SEND);
  check('O · la observación se envía', await aviso('Observación enviada a la Papelera') && !(await hayFila('T81E obs del profesional')));
  await ir('#papelera', 'T81E obs del profesional');
  await pulsarEnFila('T81E obs del profesional', '.papelera-eliminar');
  check('O · eliminarla definitivamente', await aviso('Observación eliminada definitivamente')
    && db("SELECT count(*) FROM observaciones_campo WHERE descripcion='T81E obs del profesional'") === '0');

  // ══ ADMINISTRADOR · móvil ═══════════════════════════════════════════════
  await cd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await ir('#animales', 'T81E caballo catastro');
  const movil = await pulsarEnFila('T81E caballo catastro', SEND, { real: true });
  check('móvil · el botón es alcanzable y de tamaño táctil (≥ 40 px) y recibe el toque', !!movil && movil.clic && movil.h >= 40, JSON.stringify(movil));
  await captura('04-pacientes-movil');
  check('móvil · el toque real envía a la Papelera', await aviso('Paciente enviado a la Papelera') && !(await hayFila('T81E caballo catastro')));
  await ir('#papelera', 'T81E caballo catastro');
  await captura('05-papelera-movil');
  check('móvil · la Papelera no desborda horizontalmente la página', await sinDesbordeHorizontal());
  const restM = await pulsarEnFila('T81E caballo catastro', '.papelera-restaurar', { real: true });
  check('móvil · restaurar con toque real', !!restM && restM.clic && restM.h >= 40 && await aviso('Paciente restaurado'), JSON.stringify(restM));
  await cd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await signOut();

  // ══ PROFESIONAL ═════════════════════════════════════════════════════════
  await login('profesional@lab.invalid');
  check('profesional: no ve la entrada Papelera', await ev("getComputedStyle(document.getElementById('rodeo-nav-papelera')).display === 'none'"));
  await ir('#novedades', 'T81E novedad tres');
  check('profesional: en Novedades no hay "Enviar a la Papelera" (regla vigente: solo administración)', !(await hayFilaConBoton('T81E novedad tres', SEND)));
  await ir('#animales', 'T81E paciente del profesional');
  check('profesional: sí puede enviar un paciente', await hayFilaConBoton('T81E paciente del profesional', SEND));
  await pulsarEnFila('T81E paciente del profesional', SEND);
  check('profesional: el paciente se envía', await aviso('Paciente enviado a la Papelera') && !(await hayFila('T81E paciente del profesional')));
  await ir('#papelera', 'No tenés acceso');
  check('profesional: la ruta Papelera lo rechaza', /No tenés acceso/.test(await contenido()));
  const denegado = await ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const id=${JSON.stringify(db("SELECT id FROM animales WHERE nombre='T81E paciente del profesional'"))};
    const a=await supabase.rpc('restore_animal',{p_animal_id:id});const b=await supabase.rpc('hard_delete_animal',{p_animal_id:id});const c=await supabase.rpc('listar_animales_papelera',{p_establecimiento_id:${JSON.stringify(ALFA)}});
    const d=await supabase.from('animales').update({deleted_at:null}).eq('id',id).select();return [a.error?.code,b.error?.code,c.error?.code,d.data?.length ?? 0]})()`);
  check('profesional: restaurar, eliminar definitivamente y listar la Papelera son rechazados por el servidor', denegado[0] === '42501' && denegado[1] === '42501' && denegado[2] === '42501' && denegado[3] === 0, JSON.stringify(denegado));
  await signOut();

  // ══ OPERADOR DE CAMPO ═══════════════════════════════════════════════════
  await login('operador@lab.invalid');
  await ir('#animales', 'T81E paciente con atencion');
  check('operador: sin "Enviar a la Papelera" en Pacientes', !(await existe(`!!document.querySelector('#rodeo-content ${SEND}')`)));
  await ir('#observaciones', 'T81E obs del operador');
  check('operador: solo su observación ofrece el botón', await hayFilaConBoton('T81E obs del operador', SEND));
  const op = await ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');
    const a=await supabase.rpc('soft_delete_animal',{p_animal_id:'81e00000-0000-4000-8000-0000000000b3'});
    const b=await supabase.rpc('soft_delete_lote',{p_lote_id:'81e00000-0000-4000-8000-0000000000a1'});
    const c=await supabase.rpc('soft_delete_novedad',{novedad_id:'81e00000-0000-4000-8000-0000000000f3'});return [a.error?.code,b.error?.code,c.error?.code]})()`);
  check('operador: el servidor rechaza enviar paciente, lote o novedad', op.every((c) => c === '42501'), JSON.stringify(op));
  await pulsarEnFila('T81E obs del operador', SEND);
  check('operador: puede enviar la suya', await aviso('Observación enviada a la Papelera') && !(await hayFila('T81E obs del operador')));
  await signOut();

  // ══ Resumen ══════════════════════════════════════════════════════════════
  // El Lab no tiene la función de Jornadas (BIT-49 vive en Producción): su 404 es una limitación conocida del Lab y se informa aparte.
  const jornadasLab = denials.filter((d) => d === '404 listar_jornadas_papelera').length;
  const resto = denials.filter((d) => d !== '404 listar_jornadas_papelera');
  const por = (prefijo) => resto.filter((d) => d.startsWith(prefijo)).length;
  check('rechazos del servidor esperados: 2 por dependencia/estado (400) y 6 por rol (403), ninguno más',
    por('400') === 2 && por('403') === 6 && resto.length === 8, JSON.stringify(resto));
  check('Jornadas: la sección degrada sin romper la Papelera (Lab sin BIT-49: ' + jornadasLab + ' consultas 404)', jornadasLab > 0 && results.find((r) => r.name.startsWith('N · la Papelera la lista'))?.ok === true);
  check('todo quedó en local y sin errores de red ni de JavaScript', remotes.length === 0 && failures.length === 0,
    `remotas=${remotes.length}; errores=${failures.slice(0, 5).join(' | ')}`);
} catch (error) {
  fail('excepción integrada', String(error.message).slice(0, 300));
} finally {
  const r = psql(await readFile(join(aqui, 'cleanup-e2e.sql'), 'utf8'));
  check('datos ficticios de la corrida retirados', r.status === 0 && r.stdout.trim().split('\n').pop() === '0', String(r.stderr).slice(0, 200));
  const vivos = await cerrarEdge({ cdp: ws ? cd : null, ws, browser, profile, prefijo: 'bit81-papelera-edge-' });
  check('el navegador de la corrida quedó cerrado y sin perfil temporal', vivos === 0 && !existsSync(profile), String(vivos));
  await writeFile(join(evidence, 'e2e-result.json'), JSON.stringify({ checks: results, failures, denials, dialogos: dialogos.length, remotas: remotes.length }, null, 2));
}
process.stdout.write(`Rechazos del servidor registrados: ${JSON.stringify(denials)}\n`);
process.stdout.write(results.some((r) => !r.ok) ? 'RESULTADO: FAIL\n' : 'RESULTADO: PASS\n');
process.exit(results.some((r) => !r.ok) ? 1 : 0);
