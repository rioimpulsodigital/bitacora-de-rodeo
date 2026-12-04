// BIT-38 — Prueba de interfaz en navegador (Edge headless, 390x844) contra el RiO Local Lab.
// Solo local y datos ficticios. Ejecutar con rodeo/tests/bit-38-e2e-lab.sh, que prepara y revierte el Laboratorio.
import { readFile, mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { join, resolve, sep } from 'node:path';
import os from 'node:os';

const capturas = process.argv[2] ? resolve(process.argv[2]) : null;
if (capturas) await mkdir(capturas, { recursive: true });
const LAB = 'C:/Desarrollo_Lab/bitacora-de-rodeo';
const password = (await readFile(`${LAB}/.lab-user-password`, 'utf8')).trim();
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ALFA = '11111111-1111-4111-8111-111111111111';
const BETA = '22222222-2222-4222-8222-222222222222';
const PROF = "(select id from public.perfiles where nombre='Profesional Ficticio')";

let fallos = 0;
const check = (n, cond, d = '') => { if (cond) console.log('PASS ' + n); else { fallos++; console.log('FAIL ' + n + ' -> ' + d); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const psql = (sql) => execFileSync('docker', ['exec', 'rio74-db', 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql]).toString().trim();
const idDe = (nombre) => psql(`select id from public.animales where nombre='${nombre}'`);
const hoy = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();

async function sesion(email) {
  const profile = await mkdtemp(join(os.tmpdir(), 'bit38-browser-'));
  const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--no-proxy-server',
    '--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'http://127.0.0.1:25430/login.html'], { stdio: 'ignore', windowsHide: true });
  let seq = 0; const pending = new Map(), remotas = [];
  let port;
  for (let i = 0; i < 100; i++) {
    try { port = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); break; } catch { await sleep(100); }
  }
  if (!port) throw Error('Edge no abrio CDP');
  let tab;
  for (let i = 0; i < 50 && !tab; i++) { tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); if (!tab) await sleep(100); }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  const cd = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    const t = setTimeout(() => { pending.delete(id); rej(Error('CDP timeout ' + method)); }, 20000);
    pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Network.requestWillBeSent' && m.params?.request?.url?.includes('supabase.co')) remotas.push(m.params.request.url);
    // Los window.confirm de la app se aceptan.
    if (m.method === 'Page.javascriptDialogOpening') cd('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    if (!m.id) return;
    const p = pending.get(m.id); pending.delete(m.id);
    if (p) { if (m.error) p.rej(Error(m.error.message)); else p.res(m.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  await cd('Runtime.enable'); await cd('Page.enable'); await cd('Network.enable');
  await cd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const ev = async (expression) => {
    const r = await cd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const waitFor = async (expr, limit = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < limit) { try { if (await ev(expr)) return; } catch { /* reintento */ } await sleep(150); }
    throw Error('Timeout: ' + expr + ' | ' + await ev('location.hash') + ' | ' + String(await ev("document.getElementById('rodeo-content')?.innerText")).slice(0, 400));
  };
  await waitFor("document.readyState==='complete' && !!document.getElementById('login-form')");
  await sleep(800);
  await ev(`document.getElementById('login-email').value=${JSON.stringify(email)};document.getElementById('login-password').value=${JSON.stringify(password)};document.getElementById('login-form').requestSubmit();true`);
  await waitFor("location.pathname.endsWith('/index.html')", 30000);
  await cd('Page.navigate', { url: 'http://127.0.0.1:25430/rodeo/' });
  await waitFor("document.getElementById('rodeo-content')?.textContent.includes('Perfil cargado')", 30000);
  const texto = () => ev("document.getElementById('rodeo-content').innerText");
  const ir = async (hash, listo) => {
    await ev("location.hash='#dashboard'"); await sleep(250);
    await ev(`location.hash='${hash}'`); await sleep(250);
    await waitFor(`!document.querySelector('#rodeo-content .rodeo-loading') && (${listo})`);
    await sleep(200);
  };
  return {
    ev, waitFor, texto, ir, remotas,
    lista: () => ir('#animales', "!!document.querySelector('.rodeo-estado-resumen')"),
    ficha: (id) => ir(`#animales/ver/${id}`, "!!document.querySelector('.rodeo-ficha h3, .rodeo-error')"),
    resumen: () => ev("[...document.querySelectorAll('.rodeo-estado-resumen strong')].map(e=>e.textContent).join('/')"),
    rpc: (fn, args) => ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const r=await supabase.rpc(${JSON.stringify(fn)},${JSON.stringify(args)});return r.error?r.error.code+' '+r.error.message:'ok'})()`),
    sinDesborde: async (n) => check(`${n}: sin desborde horizontal a 390 px`, await ev('document.documentElement.scrollWidth<=390'), String(await ev('document.documentElement.scrollWidth'))),
    cambiarEstablecimiento: async (id) => {
      if (await ev("document.getElementById('rodeo-establecimiento-select').value") === id) return;
      await ev(`(()=>{window.__previo=true;const s=document.getElementById('rodeo-establecimiento-select');s.value='${id}';s.dispatchEvent(new Event('change'));return true})()`);
      await waitFor(`!window.__previo && document.getElementById('rodeo-establecimiento-select')?.value==='${id}' && document.getElementById('rodeo-content')?.textContent.includes('Perfil cargado')`, 30000);
    },
    foto: async (nombre) => {
      if (!capturas) return;
      const r = await cd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      await writeFile(join(capturas, nombre + '.png'), Buffer.from(r.data, 'base64'));
    },
    cerrar: async () => {
      check(`${email}: sin solicitudes a Supabase remoto`, remotas.length === 0, remotas.join(','));
      ws.close(); browser.kill();
      await sleep(1200);
      if (resolve(profile).startsWith(resolve(os.tmpdir()) + sep)) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }).catch(() => {});
    },
  };
}

async function confirmarEnNovedad(s, nid, ids, motivo) {
  await s.ir(`#novedades/ver/${nid}`, "!!document.querySelector('#rodeo-confirmar-evento')");
  await s.ev(`(()=>{const f=document.getElementById('rodeo-confirmar-evento');${JSON.stringify(ids)}.forEach(i=>{f.querySelector('input[value="'+i+'"]').checked=true});f.motivo.value=${JSON.stringify(motivo)};window.__form=f;f.requestSubmit();return true})()`);
  await s.waitFor("window.__form && !window.__form.isConnected && !document.querySelector('#rodeo-content .rodeo-loading')");
  await sleep(300);
}

async function crearNovedad(s, tipo, descripcion, nombres) {
  await s.ir('#novedades/nueva', `document.querySelectorAll('.nv-paciente').length>=${nombres.length}`);
  await s.ev(`(()=>{const t=document.getElementById('novedad-tipo');t.value='${tipo}';t.dispatchEvent(new Event('change'));document.querySelector('textarea[name=descripcion]').value=${JSON.stringify(descripcion)};${JSON.stringify(nombres)}.forEach(n=>[...document.querySelectorAll('.nv-paciente')].find(b=>b.textContent.includes(n)).click());document.getElementById('form-novedad').requestSubmit();return true})()`);
  await s.waitFor("location.hash==='#novedades'");
  return psql(`select id from public.novedades_establecimiento where descripcion='${descripcion}'`);
}

async function cambiarEnFicha(s, accion, motivo, rectificacion) {
  await s.ev(`(()=>{const f=document.getElementById('rodeo-estado-form');f.accion.value='${accion}';f.accion.dispatchEvent(new Event('change'));${rectificacion ? `f.rectificacion.value='${rectificacion}';` : ''}f.motivo.value=${JSON.stringify(motivo)};window.__form=f;f.requestSubmit();return true})()`);
  await s.waitFor("window.__form && !window.__form.isConnected && !!document.querySelector('.rodeo-ficha h3')");
  await sleep(300);
}

try {
  const p1 = idDe('E2E38 01'), p2 = idDe('E2E38 02'), p3 = idDe('E2E38 03');

  // ── PROFESIONAL con acceso solo al origen (Alfa)
  let s = await sesion('profesional@lab.invalid');
  await s.lista();
  check('inicio: 21 registros, todos Por confirmar (sin inferir presencia)', await s.resumen() === '0/0/0/21/21', await s.resumen());
  await s.sinDesborde('listado');
  await s.ficha(p1);
  check('ficha sin confirmar: Por confirmar y selector de rectificación oculto',
    /Sin confirmación registrada/.test(await s.texto()) && await s.ev("document.querySelector('[data-solo-rectificar]').hidden"));
  await cambiarEnFicha(s, 'verificar_presencia', 'Visto en el potrero E2E38');
  check('ficha: verificación registrada con tipo y fecha', (await s.texto()).includes(`Último cambio confirmado: Verificación de presencia · efectivo ${hoy}`), await s.texto());
  for (const id of psql("select id from public.animales where nombre like 'E2E38 %' order by nombre offset 1").split('\n')) {
    const r = await s.rpc('bit38_cambiar_estado', { p_animal_id: id, p_establecimiento_id: ALFA, p_accion: 'verificar_presencia', p_nuevo_vital: 'vivo', p_nueva_presencia: 'presente', p_novedad_id: null, p_fecha_efectiva: hoy, p_motivo: 'Verificación sintética E2E38', p_version_esperada: 0 });
    if (r !== 'ok') throw Error('verificación: ' + r);
  }
  await s.lista();
  check('20 presentes verificados + 1 Por confirmar', await s.resumen() === '20/0/0/1/21', await s.resumen());

  const robo = await crearNovedad(s, 'robo', 'Robo E2E38 dos equinos', ['E2E38 01', 'E2E38 02']);
  await s.lista();
  check('guardar la Novedad de Robo no cambia estados', await s.resumen() === '20/0/0/1/21', await s.resumen());
  await s.ir(`#novedades/ver/${robo}`, "!!document.querySelector('#rodeo-confirmar-evento')");
  await s.sinDesborde('detalle de Novedad');
  await s.foto('01-confirmar-robo');
  await confirmarEnNovedad(s, robo, [p1, p2], 'Faltante comprobado MOTIVO-PRIVADO-E2E38');
  await s.lista();
  check('Robo confirmado de 2: 18 presentes, 2 robados, 21 fichas', await s.resumen() === '18/2/0/1/21', await s.resumen());
  await s.foto('02-listado-robo');
  check('listado: estado visible por Paciente y acciones sin recorte a 390 px',
    await s.ev("document.querySelectorAll('.rodeo-celda-estado').length===21 && (()=>{const w=document.querySelector('.rodeo-table-wrap');return w.scrollWidth<=w.clientWidth+1})()"),
    await s.ev("(()=>{const w=document.querySelector('.rodeo-table-wrap');return w.scrollWidth+'/'+w.clientWidth})()"));
  await s.ir(`#informes/robo/${robo}`, "document.getElementById('rodeo-content').innerText.length>40");
  const informe = await s.texto();
  check('regresión: la pantalla del informe de Robo abre desde la Novedad', /robo|sustracci/i.test(informe) && !/No se pudo|Error al/i.test(informe), informe.slice(0, 200));

  await s.ficha(p1);
  let t = await s.texto();
  check('ficha robada: tipo de cambio, historial (2) y Novedad (1) sin duplicar', t.includes('Confirmación de Robo') && t.includes('Cambios de estado (2)') && t.includes('Novedades (1)'), t);
  await s.sinDesborde('ficha');
  await s.foto('03-ficha-robado');
  await cambiarEnFicha(s, 'confirmar_retorno', 'Regresó al establecimiento');
  await s.lista();
  check('retorno de 1: 19 presentes, 1 robado', await s.resumen() === '19/1/0/1/21', await s.resumen());

  const muerte = await crearNovedad(s, 'fallecimiento', 'Fallecimiento E2E38 un equino', ['E2E38 03']);
  await confirmarEnNovedad(s, muerte, [p3], 'Comprobado en el lugar');
  await s.lista();
  check('Fallecimiento confirmado excluye del conteo sin borrar la ficha', await s.resumen() === '18/1/1/1/21', await s.resumen());
  await s.ficha(p3);
  check('ficha fallecida conserva Novedad e historial', /Fallecido/.test(await s.texto()) && (await s.texto()).includes('Cambios de estado (2)'));
  await s.ev("(()=>{const a=document.querySelector('#rodeo-estado-form select[name=accion]');a.value='rectificar';a.dispatchEvent(new Event('change'));return true})()");
  check('al rectificar se ofrece el estado de destino', await s.ev("!document.querySelector('[data-solo-rectificar]').hidden"));
  await cambiarEnFicha(s, 'rectificar', 'Fallecimiento cargado por error', 'vivo|presente');
  await s.lista();
  check('rectificación documentada vuelve a contar presente', await s.resumen() === '19/1/0/1/21', await s.resumen());

  // Papelera (el Laboratorio no tiene las funciones de BIT-48: se simula marcando deleted_at)
  psql(`update public.novedades_establecimiento set deleted_at=now() where id='${robo}'`);
  await s.ficha(p2);
  t = await s.texto();
  check('Novedad en Papelera: el estado no cambia y la ficha advierte', t.includes('Robado') && t.includes('ya no está activa'), t);
  await s.foto('04-aviso-papelera');
  psql(`update public.novedades_establecimiento set deleted_at=null where id='${robo}'`);
  await s.ficha(p2);
  check('Novedad restaurada: sin advertencia', !(await s.texto()).includes('ya no está activa'));

  // Catastro: alta nueva queda Por confirmar
  await s.ir('#catastro', "!!document.getElementById('catastro-form')");
  await s.ev("(()=>{const i=document.getElementById('cat-numero-id');i.value='E2E38-CAT';i.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('catastro-form').requestSubmit();return true})()");
  await s.waitFor("/✓ Guardado/.test(document.getElementById('catastro-submit')?.textContent) || document.getElementById('catastro-error')?.textContent");
  const errCat = await s.ev("document.getElementById('catastro-error').textContent");
  check('regresión Catastro: alta de equino', errCat === '', errCat);
  await s.lista();
  check('alta de Catastro queda Por confirmar y no suma presentes', await s.resumen() === '19/1/0/2/22', await s.resumen());
  await s.cerrar();

  // ── OPERADOR_CAMPO: ve, captura, no confirma
  s = await sesion('operador@lab.invalid');
  await s.ficha(p2);
  check('operador: ve el estado y no tiene formulario de confirmación', (await s.texto()).includes('Robado') && await s.ev("!document.getElementById('rodeo-estado-form')"));
  await s.ir(`#novedades/ver/${robo}`, "!!document.querySelector('.rodeo-ficha-campo')");
  check('operador: sin confirmación desde la Novedad', await s.ev("!document.getElementById('rodeo-confirmar-evento')"));
  const negado = await s.rpc('bit38_cambiar_estado', { p_animal_id: p2, p_establecimiento_id: ALFA, p_accion: 'confirmar_retorno', p_nuevo_vital: 'vivo', p_nueva_presencia: 'presente', p_novedad_id: null, p_fecha_efectiva: hoy, p_motivo: 'Intento sin permiso', p_version_esperada: 2 });
  check('operador: la base rechaza el cambio directo', negado.startsWith('42501'), negado);
  const captura = await crearNovedad(s, 'robo', 'Captura de operador E2E38', ['E2E38 04']);
  check('regresión: el operador sigue pudiendo registrar la Novedad', captura.length === 36, captura);
  await s.cerrar();

  // ── ADMINISTRADOR con acceso a origen y destino: traslado por la interfaz
  s = await sesion('admin@lab.invalid');
  await s.cambiarEstablecimiento(ALFA);
  await s.ficha(p2);
  await s.ev(`(()=>{const d=document.getElementById('rodeo-traslado-destino');d.value='${BETA}';document.getElementById('rodeo-trasladar-paciente').click();return true})()`);
  await s.waitFor("/Paciente trasladado/.test(document.getElementById('rodeo-content').innerText)");
  check('regresión: traslado de un Paciente robado', psql(`select establecimiento_actual_id from public.animales where id='${p2}'`) === BETA);
  await s.lista();
  check('origen tras traslado: deja de contarlo', await s.resumen() === '19/0/0/2/21', await s.resumen());
  await s.cambiarEstablecimiento(BETA);
  await s.lista();
  check('destino tras traslado: cuenta 1 robado', await s.resumen() === '0/1/0/1/2', await s.resumen());
  await s.ficha(p2);
  t = await s.texto();
  check('acceso a ambos: ve estado e historial completo según sus permisos', t.includes('Confirmación de Robo') && t.includes('Cambios de estado (2)') && t.includes('MOTIVO-PRIVADO-E2E38'), t);
  await s.cerrar();

  // ── PROFESIONAL con acceso solo al destino
  psql(`update public.establecimientos_usuarios set establecimiento_id='${BETA}' where perfil_id=${PROF}`);
  s = await sesion('profesional@lab.invalid');
  await s.ficha(p2);
  t = await s.texto();
  check('destino: estado vigente, tipo y fecha efectiva', t.includes('Robado') && t.includes(`Confirmación de Robo · efectivo ${hoy}`), t);
  check('destino: sin historial, motivo, autor ni Novedad de origen', t.includes('Cambios de estado (0)') && t.includes('Novedades (0)') && !t.includes('MOTIVO-PRIVADO-E2E38') && !t.includes('Robo E2E38') && !t.includes('Alfa') && !t.includes('ya no está activa') && await s.ev("!document.querySelector('a[href^=\"#novedades/ver/\"]')"), t);
  check('destino: aclara que el historial se limita a sus accesos', t.includes('Solo se muestran los cambios registrados en establecimientos a los que tenés acceso'), t);
  const api = await s.ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const a=await supabase.from('paciente_estado_historial').select('id').eq('animal_id','${p2}');const b=await supabase.from('novedades_establecimiento').select('id').eq('id','${robo}');const c=await supabase.from('paciente_estado').select('animal_id');return [a.data.length,b.data.length,c.data.length].join('/')})()`);
  check('destino por API: 0 historial, 0 Novedad de origen y solo el estado propio', api === '0/0/1', api);
  await s.sinDesborde('ficha en destino');
  await s.foto('05-ficha-destino');
  await cambiarEnFicha(s, 'confirmar_retorno', 'Apareció en el destino');
  t = await s.texto();
  check('destino: confirma retorno y ve solo su propio cambio', t.includes('Confirmación de retorno') && t.includes('Cambios de estado (1)') && !t.includes('MOTIVO-PRIVADO-E2E38'), t);
  await s.cerrar();

  // ── De vuelta solo en origen: el Paciente trasladado ya no es visible
  psql(`update public.establecimientos_usuarios set establecimiento_id='${ALFA}' where perfil_id=${PROF}`);
  s = await sesion('profesional@lab.invalid');
  await s.ficha(p2);
  check('solo origen: no accede a la ficha trasladada', /Paciente no encontrado/.test(await s.texto()), await s.texto());
  await s.cerrar();
} catch (e) {
  check('excepción no esperada', false, e.message);
}
console.log(fallos ? `RESULTADO: ${fallos} fallo(s)` : 'RESULTADO: todo PASS');
process.exit(fallos ? 1 : 0);
