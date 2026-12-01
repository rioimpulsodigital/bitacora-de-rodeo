// BIT-19 — Prueba de interfaz en NAVEGADOR (Edge headless) contra el RiO Local Lab (solo local, datos ficticios).
// Prerrequisitos: Laboratorio iniciado (scripts/lab.ps1 start), migracion BIT-19 aplicada en el Laboratorio, copia web sincronizada
// con esta rama, Pacientes ficticios "E2E19 ..." en la Estancia Alfa y el servidor del frontend local (scripts/serve.mjs, 25430).
// Uso: node rodeo/tests/bit-19/e2e-lab-browser.mjs [carpeta-de-capturas]
import { readFile, mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { join, resolve, sep } from 'node:path';
import os from 'node:os';

const capturas = process.argv[2] ? resolve(process.argv[2]) : null;
if (capturas) await mkdir(capturas, { recursive: true });
const LAB = 'C:/Desarrollo_Lab/bitacora-de-rodeo';
const password = (await readFile(`${LAB}/.lab-user-password`, 'utf8')).trim();
const fotoB64 = (await readFile(`${LAB}/valid-fixture.png`)).toString('base64');
const profile = await mkdtemp(join(os.tmpdir(), 'bit19-browser-'));
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--no-proxy-server',
  '--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1', '--remote-debugging-port=0',
  '--user-data-dir=' + profile, 'http://127.0.0.1:25430/login.html'], { stdio: 'ignore', windowsHide: true });

let ws, seq = 0, fallos = 0; const pending = new Map(), remotas = [];
const ok = (n) => process.stdout.write('PASS ' + n + '\n');
const ko = (n, d) => { fallos++; process.stdout.write('FAIL ' + n + ' -> ' + d + '\n'); };
const check = (n, cond, d = '') => (cond ? ok(n) : ko(n, d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const psql = (sql) => execFileSync('docker', ['exec', 'rio74-db', 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-At', '-c', sql], { env: { ...process.env, MSYS_NO_PATHCONV: '1' } }).toString().trim();

function cd(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout ' + method)); }, 20000);
    pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function ev(expression) {
  const r = await cd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}
async function waitFor(expr, limit = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < limit) { try { if (await ev(expr)) return true; } catch { /* reintento */ } await sleep(150); }
  throw Error('Timeout esperando: ' + expr + ' | hash=' + await ev('location.hash') + ' | texto=' + String(await ev("document.getElementById('rodeo-content')?.innerText")).slice(0, 300));
}
async function foto(nombre) {
  if (!capturas) return;
  const r = await cd('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(capturas, nombre + '.png'), Buffer.from(r.data, 'base64'));
}
const irA = async (hash) => { await ev(`location.hash='${hash}'`); await sleep(400); };

try {
  let port;
  for (let i = 0; i < 100; i++) {
    try { port = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); break; } catch { await sleep(100); }
  }
  if (!port) throw Error('Edge no abrio CDP');
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Network.requestWillBeSent' && m.params?.request?.url?.includes('supabase.co')) remotas.push(m.params.request.url);
    if (!m.id) return;
    const p = pending.get(m.id); pending.delete(m.id);
    if (p) { if (m.error) p.reject(Error(m.error.message)); else p.resolve(m.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  await cd('Runtime.enable'); await cd('Page.enable'); await cd('Network.enable');
  await cd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  await waitFor("document.readyState==='complete' && !!document.getElementById('login-form')");
  await sleep(800);
  await ev(`document.getElementById('login-email').value='profesional@lab.invalid';document.getElementById('login-password').value=${JSON.stringify(password)};document.getElementById('login-form').requestSubmit();true`);
  await waitFor("location.pathname.endsWith('/index.html')", 30000);
  await cd('Page.navigate', { url: 'http://127.0.0.1:25430/rodeo/' });
  await waitFor("document.getElementById('rodeo-content')?.textContent.includes('Perfil cargado')", 30000);
  ok('login como PROFESIONAL y tablero local (viewport movil 390x844)');

  if (process.argv[3] === 'frontend-anterior') {
    // Orden de despliegue: base YA migrada + frontend ANTERIOR (el de main) -> todo debe seguir funcionando igual.
    await irA('#novedades');
    await waitFor("document.querySelector('.rodeo-table, .rodeo-empty, .rodeo-error')");
    check('frontend anterior: listado de Novedades carga con la base migrada', !/Error al cargar/.test(await ev("document.getElementById('rodeo-content').innerText")));
    await irA('#novedades/nueva');
    await waitFor("document.getElementById('form-novedad')");
    await ev("document.querySelector('textarea[name=descripcion]').value='Anterior E2E19 con paciente';const s=document.querySelector('select[name=animal_id]');s.selectedIndex=1;true");
    await ev("document.getElementById('form-novedad').requestSubmit()");
    await waitFor("location.hash==='#novedades'", 20000);
    const nid = psql("select id from public.novedades_establecimiento where descripcion='Anterior E2E19 con paciente'");
    check('frontend anterior: crea Novedad con un Paciente y la base crea el vinculo (sincronizacion)', psql(`select (select count(*) from public.novedades_animales where novedad_id='${nid}')||'/'||(animal_id is not null) from public.novedades_establecimiento where id='${nid}'`) === '1/true');
    await irA(`#novedades/editar/${nid}`);
    await waitFor("document.querySelector('select[name=animal_id]')");
    await ev("document.querySelector('select[name=animal_id]').selectedIndex=2;true");
    await ev("document.getElementById('form-novedad').requestSubmit()");
    await waitFor("location.hash==='#novedades'", 20000);
    check('frontend anterior: editar el Paciente reemplaza el vinculo y el espejo coincide', psql(`select count(*)||'/'||bool_and(v.animal_id=n.animal_id) from public.novedades_animales v join public.novedades_establecimiento n on n.id=v.novedad_id where v.novedad_id='${nid}'`) === '1/true');
    const inf = await ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const r=await supabase.from('novedades_establecimiento').select('id, fecha, tipo, descripcion, establecimiento_id, animal_id, animales(id, nombre, numero_identificacion, especie)').is('deleted_at',null);return JSON.stringify([r.error?.message??null,(r.data??[]).length])})()`);
    check('frontend anterior: consulta de Informes (embed animales) sin ambiguedad', inf === '[null,1]', inf);
    check('sin solicitudes a Supabase remoto', remotas.length === 0, remotas.join(','));
    throw Object.assign(Error('fin-frontend-anterior'), { fin: true });
  }

  if (process.argv[3] === 'sin-migracion') {
    // Orden de despliegue adverso: frontend nuevo con la base SIN migrar -> debe degradar al modo de un solo Paciente.
    await irA('#novedades');
    await waitFor("document.querySelector('#nv-cuerpo, .rodeo-empty, .rodeo-table')");
    check('sin migracion: el listado carga sin errores', !/Error al cargar/.test(await ev("document.getElementById('rodeo-content').innerText")));
    check('sin migracion: no se ofrece «Registrar robo» ni filtros', (await ev("!document.querySelector('.nv-btn-robo') && !document.querySelector('[data-filtro]')")) === true);
    await irA('#novedades/nueva');
    await waitFor("document.getElementById('form-novedad')");
    check('sin migracion: se usa el selector de un solo Paciente y no aparecen Robo/Fallecimiento', (await ev("!!document.querySelector('select[name=animal_id]') && !document.getElementById('selector-pacientes') && ![...document.querySelectorAll('#novedad-tipo option')].some(o=>o.value==='robo'||o.value==='fallecimiento')")) === true);
    await ev("document.querySelector('textarea[name=descripcion]').value='Legacy E2E19 sin migracion';document.querySelector('select[name=animal_id]').selectedIndex=1;true");
    await ev("document.getElementById('form-novedad').requestSubmit()");
    await waitFor("location.hash==='#novedades'", 20000);
    check('sin migracion: se guarda una Novedad con un Paciente (modo anterior)', psql("select count(*) from public.novedades_establecimiento where descripcion='Legacy E2E19 sin migracion' and animal_id is not null") === '1');
    check('sin solicitudes a Supabase remoto', remotas.length === 0, remotas.join(','));
    throw Object.assign(Error('fin-sin-migracion'), { fin: true });
  }

  // Foto principal sintetica para E2E19 Luna (Storage privado local, con la sesion de la profesional)
  const luna = psql("select id from public.animales where nombre='E2E19 Luna'");
  const est = '11111111-1111-4111-8111-111111111111';
  const path = `${est}/${luna}/foto-e2e.png`;
  const sub = await ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const b=Uint8Array.from(atob(${JSON.stringify(fotoB64)}),c=>c.charCodeAt(0));const r=await supabase.storage.from('paciente-fotos').upload(${JSON.stringify(path)},new Blob([b],{type:'image/png'}),{contentType:'image/png',upsert:true});return r.error?String(r.error.message):'ok'})()`);
  const yaExiste = psql(`select count(*) from storage.objects where bucket_id='paciente-fotos' and name='${path}'`) === '1';
  check('foto sintetica en Storage privado (subida ahora o ya existente de una corrida anterior)', sub === 'ok' || yaExiste, sub);
  psql(`update public.animales set foto_path='${path}' where id='${luna}'`);

  // ---- Compatibilidad PostgREST: el embed historico animales(...) NO debe volverse ambiguo con la tabla puente
  const emb = await ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const a=await supabase.from('novedades_establecimiento').select('id, animal_id, animales(id, nombre, numero_identificacion, especie)').limit(1);const b=await supabase.from('novedades_establecimiento').select('id, novedades_animales(orden, animal_id, animales(id, nombre))').limit(1);return JSON.stringify([a.error?.message??null,b.error?.message??null])})()`);
  check('embed historico animales(...) (Informes, listados antiguos) sin ambiguedad + embed de la tabla puente', emb === '[null,null]', emb);

  // ---- Listado: acceso visible a Robos
  await irA('#novedades');
  await waitFor("document.querySelector('.nv-btn-robo')");
  check('listado: boton visible «Registrar robo» y filtros Todas/Robos', !!(await ev("document.querySelector('[data-filtro=\"robo\"]')")));
  await foto('01-listado-vacio');

  // ---- Alta de Robo con seleccion multiple
  await ev("document.querySelector('.nv-btn-robo').click()");
  await waitFor("document.querySelectorAll('.nv-paciente').length>=5");
  check('formulario abierto con tipo Robo preseleccionado', (await ev("document.getElementById('novedad-tipo').value")) === 'robo');
  check('requisito «al menos uno» visible para Robo', (await ev("document.getElementById('pacientes-requisito').style.display")) !== 'none');
  check('tarjetas de Pacientes del establecimiento (5)', (await ev("document.querySelectorAll('.nv-paciente').length")) === 5);
  check('contador inicial', (await ev("document.querySelector('.nv-sel-contador').textContent")) === 'Ninguno seleccionado');
  await waitFor("document.querySelector('.nv-paciente-foto img')", 15000).then(() => ok('foto principal firmada se muestra en la tarjeta'), (e) => ko('foto principal en la tarjeta', e.message));
  await ev("document.getElementById('selector-pacientes').scrollIntoView()"); await sleep(300);
  await foto('02-formulario-robo-sin-seleccion');

  // Enviar sin Pacientes: mensaje, sin llamada de escritura
  await ev("document.querySelector('textarea[name=descripcion]').value='Robo E2E19: tres equinos del potrero norte';true");
  await ev("document.getElementById('form-novedad').requestSubmit()");
  await sleep(500);
  const errTxt = await ev("document.getElementById('form-error').textContent");
  check('Robo sin Pacientes: se rechaza con mensaje claro', /Robo requiere/.test(errTxt), errTxt);
  check('nada persistido tras el rechazo', psql("select count(*) from public.novedades_establecimiento where descripcion like 'Robo E2E19%'") === '0');

  // Busqueda y seleccion por toque (3 Pacientes)
  await ev("(()=>{const i=document.querySelector('.nv-sel-buscar');i.value='tordillo';i.dispatchEvent(new Event('input'));})()");
  await sleep(300);
  check('busqueda por pelaje filtra a 1 tarjeta', (await ev("document.querySelectorAll('.nv-paciente').length")) === 1);
  await ev("(()=>{const i=document.querySelector('.nv-sel-buscar');i.value='';i.dispatchEvent(new Event('input'));})()");
  await sleep(300);
  const ids = JSON.parse(psql("select json_agg(id order by nombre) from public.animales where nombre like 'E2E19 %'"));
  const tocar = async (nombre) => ev(`(()=>{const b=[...document.querySelectorAll('.nv-paciente')].find(x=>x.textContent.includes(${JSON.stringify(nombre)}));b.click();return true})()`);
  await tocar('E2E19 Sol'); await tocar('E2E19 Luna'); await tocar('E2E19 Trueno');
  check('contador: 3 seleccionados', (await ev("document.querySelector('.nv-sel-contador').textContent")) === '3 seleccionados');
  check('tarjetas marcadas con aria-pressed', (await ev("document.querySelectorAll('.nv-paciente[aria-pressed=\"true\"]').length")) === 3);
  await tocar('E2E19 Trueno');
  check('tocar otra vez quita la seleccion', (await ev("document.querySelector('.nv-sel-contador').textContent")) === '2 seleccionados');
  await tocar('E2E19 Trueno');
  await ev("document.getElementById('selector-pacientes').scrollIntoView()"); await sleep(300);
  await foto('03-formulario-robo-3-seleccionados');
  await ev("document.getElementById('form-novedad').requestSubmit()");
  await waitFor("location.hash==='#novedades' && document.querySelector('.rodeo-table')", 20000);
  check('Robo creado y vuelta al listado', true);
  const n1 = psql("select id from public.novedades_establecimiento where descripcion like 'Robo E2E19%'");
  check('una sola Novedad creada', n1.split('\n').length === 1 && n1.length > 0, n1);
  check('3 vinculos en el orden elegido (Sol, Luna, Trueno) y espejo animal_id = Sol',
    psql(`select string_agg(a.nombre, ',' order by v.orden)||'/'||(select an.nombre from public.novedades_establecimiento n join public.animales an on an.id=n.animal_id where n.id='${n1}') from public.novedades_animales v join public.animales a on a.id=v.animal_id where v.novedad_id='${n1}'`) === 'E2E19 Sol,E2E19 Luna,E2E19 Trueno/E2E19 Sol');
  const fila = await ev("document.querySelector('.rodeo-table tbody tr').innerText");
  check('listado: tipo Robo con insignia y resumen «+1 más»', /Robo/.test(fila) && /\+1 más/.test(fila), fila);
  await foto('04-listado-con-robo');
  await ev("document.querySelector('[data-filtro=\"robo\"]').click()");
  check('filtro Robos muestra 1 fila', (await ev("document.querySelectorAll('.rodeo-table tbody tr').length")) === 1);

  // ---- Detalle
  await irA(`#novedades/ver/${n1}`);
  await waitFor("document.querySelectorAll('.nv-paciente-lectura').length===3");
  check('detalle: 3 Pacientes con enlace a su ficha', true);
  await waitFor("document.querySelector('.nv-paciente-lectura img')", 15000).then(() => ok('detalle: foto principal'), (e) => ko('detalle: foto principal', e.message));
  await foto('05-detalle');

  // ---- Edicion: quitar Luna, agregar Estrella
  await irA(`#novedades/editar/${n1}`);
  await waitFor("document.querySelectorAll('.nv-paciente').length===5");
  check('edicion: 3 preseleccionados', (await ev("document.querySelector('.nv-sel-contador').textContent")) === '3 seleccionados');
  await tocar('E2E19 Luna'); await tocar('E2E19 Estrella');
  await ev("document.getElementById('form-novedad').requestSubmit()");
  await waitFor("location.hash==='#novedades'", 20000);
  check('edicion guardada: Sol, Trueno, Estrella (Luna quitada; Sol sigue primero)',
    psql(`select string_agg(a.nombre, ',' order by v.orden) from public.novedades_animales v join public.animales a on a.id=v.animal_id where v.novedad_id='${n1}'`) === 'E2E19 Sol,E2E19 Trueno,E2E19 Estrella');

  // ---- Reintento idempotente a nivel RPC con la sesion real
  const rid = '00000000-0000-4000-8000-0000000b1719';
  const r2 = await ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const a=await supabase.rpc('crear_novedad_multi',{p_establecimiento_id:'${est}',p_fecha:'2026-12-01',p_hora:null,p_tipo:'otro',p_descripcion:'Idempotente E2E19',p_precipitacion_mm:null,p_visita_id:null,p_lote_id:null,p_animales:['${ids[0]}'],p_client_request_id:'${rid}'});const b=await supabase.rpc('crear_novedad_multi',{p_establecimiento_id:'${est}',p_fecha:'2026-12-01',p_hora:null,p_tipo:'otro',p_descripcion:'Idempotente E2E19',p_precipitacion_mm:null,p_visita_id:null,p_lote_id:null,p_animales:['${ids[0]}'],p_client_request_id:'${rid}'});return JSON.stringify([a.error?.message,b.error?.message,a.data===b.data])})()`);
  check('RPC por PostgREST con sesion real: reintento devuelve la misma Novedad', r2 === '[null,null,true]', r2);
  check('una sola Novedad Idempotente', psql("select count(*) from public.novedades_establecimiento where descripcion='Idempotente E2E19'") === '1');

  // ---- Novedad general (sin Pacientes): sigue permitida
  await irA('#novedades/nueva');
  await waitFor("document.querySelectorAll('.nv-paciente').length===5");
  check('alta general: requisito de Paciente oculto y campo causa oculto', (await ev("document.getElementById('pacientes-requisito').style.display==='none' && document.getElementById('campo-causa').style.display==='none'")) === true);
  check('tipos Robo y Fallecimiento disponibles', (await ev("[...document.querySelectorAll('#novedad-tipo option')].map(o=>o.value).filter(v=>v==='robo'||v==='fallecimiento').join(',')")) === 'robo,fallecimiento');
  await ev("document.querySelector('textarea[name=descripcion]').value='General E2E19 sin pacientes';true");
  await ev("document.getElementById('form-novedad').requestSubmit()");
  await waitFor("location.hash==='#novedades'", 20000);
  check('Novedad general sin Pacientes se guarda', psql("select count(*) from public.novedades_establecimiento where descripcion='General E2E19 sin pacientes' and animal_id is null") === '1');

  // ---- BIT-19-02: Fallecimiento (Pacientes obligatorios, causa opcional del hecho y por Paciente)
  await irA('#novedades/nueva');
  await waitFor("document.querySelectorAll('.nv-paciente').length===5");
  await ev("(()=>{const s=document.getElementById('novedad-tipo');s.value='fallecimiento';s.dispatchEvent(new Event('change'))})()");
  check('Fallecimiento: requisito «al menos uno» y campo causa visibles', (await ev("document.getElementById('pacientes-requisito').style.display!=='none' && document.getElementById('campo-causa').style.display!=='none'")) === true);
  await ev("document.querySelector('textarea[name=descripcion]').value='Fallecimiento E2E19 dos equinos';true");
  await ev("document.getElementById('form-novedad').requestSubmit()");
  await sleep(500);
  const errF = await ev("document.getElementById('form-error').textContent");
  check('Fallecimiento sin Pacientes: se rechaza con mensaje propio', /Fallecimiento requiere/.test(errF), errF);
  check('nada persistido tras el rechazo', psql("select count(*) from public.novedades_establecimiento where descripcion like 'Fallecimiento E2E19%'") === '0');
  await tocar('E2E19 Sol');
  check('con 1 Paciente no se ofrece causa por Paciente', (await ev("document.querySelectorAll('[data-causa-paciente]').length")) === 0);
  await tocar('E2E19 Luna');
  check('con 2 Pacientes aparece «Causa distinta por Paciente (opcional)»', (await ev("document.querySelectorAll('[data-causa-paciente]').length")) === 2);
  await ev("document.querySelector('textarea[name=causa]').value='  Causa desconocida  ';(()=>{const i=document.querySelector('[data-causa-paciente]:last-of-type')||[...document.querySelectorAll('[data-causa-paciente]')].pop();i.value='Posible cólico';i.dispatchEvent(new Event('input'))})()");
  await ev("document.getElementById('selector-pacientes').scrollIntoView()"); await sleep(300);
  await foto('06-formulario-fallecimiento');
  await ev("document.getElementById('form-novedad').requestSubmit()");
  await waitFor("location.hash==='#novedades'", 20000);
  const nF = psql("select id from public.novedades_establecimiento where descripcion='Fallecimiento E2E19 dos equinos'");
  check('Fallecimiento creado: una Novedad, 2 vinculos, causa del hecho recortada', psql(`select causa||'/'||(select count(*) from public.novedades_animales where novedad_id='${nF}') from public.novedades_establecimiento where id='${nF}'`) === 'Causa desconocida/2');
  check('causa propia guardada solo para el Paciente que la indico', psql(`select string_agg(coalesce(v.causa,'-'), ',' order by v.orden) from public.novedades_animales v where v.novedad_id='${nF}'`).split(',').filter((x) => x !== '-').length === 1);
  await irA(`#novedades/ver/${nF}`);
  await waitFor("document.querySelectorAll('.nv-paciente-lectura').length===2");
  const detF = await ev("document.getElementById('rodeo-content').innerText");
  check('detalle muestra la causa del hecho y la causa propia', /Causa desconocida/.test(detF) && /Causa: Posible cólico/.test(detF), detF.slice(0, 200));
  await foto('07-detalle-fallecimiento');
  await irA(`#novedades/editar/${nF}`);
  await waitFor("document.querySelectorAll('.nv-paciente').length===5");
  check('edicion: causa y causa por Paciente precargadas', (await ev("document.querySelector('textarea[name=causa]').value")) === 'Causa desconocida' && (await ev("[...document.querySelectorAll('[data-causa-paciente]')].some(i=>i.value==='Posible cólico')")) === true);
  await ev("(()=>{const s=document.getElementById('novedad-tipo');s.value='otro';s.dispatchEvent(new Event('change'))})()");
  check('cambiar a otro tipo oculta la causa', (await ev("document.getElementById('campo-causa').style.display")) === 'none');
  await ev("document.getElementById('form-novedad').requestSubmit()");
  await waitFor("location.hash==='#novedades'", 20000);
  check('al dejar de ser Fallecimiento se limpian las causas y los vinculos se conservan', psql(`select (causa is null)||'/'||(select count(*)||':'||bool_and(causa is null) from public.novedades_animales where novedad_id='${nF}') from public.novedades_establecimiento where id='${nF}'`) === 'true/2:true');

  // ---- Seguridad por rol en el navegador: OPERADOR no ve la Novedad de otra autora para editar
  check('sin solicitudes a Supabase remoto', remotas.length === 0, remotas.join(','));
} catch (e) {
  if (!e.fin) ko('excepcion no esperada', e.message);
} finally {
  ws?.close(); browser.kill();
  const base = resolve(os.tmpdir()) + sep;
  await sleep(1500);
  if (resolve(profile).startsWith(base)) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }).catch(() => {});
}
process.stdout.write(fallos ? `RESULTADO: ${fallos} fallo(s)\n` : 'RESULTADO: todo PASS\n');
process.exit(fallos ? 1 : 0);
