// BIT-72 — Informe de Fallecimiento: prueba integral en NAVEGADOR (Edge headless) contra el RiO Local Lab.
// La prepara y restaura e2e-fallecimiento.sh. Uso: node e2e-fallecimiento.mjs <carpeta-de-salida> [sin-sql]
import { readFile, mkdtemp, rm, writeFile, mkdir, readdir } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import os from 'node:os';

const salida = resolve(process.argv[2] ?? 'evidencia-bit72-fallecimiento');
const descargas = join(salida, 'descargas');
await mkdir(descargas, { recursive: true });
const LAB = 'C:/Desarrollo_Lab/bitacora-de-rodeo';
const password = (await readFile(`${LAB}/.lab-user-password`, 'utf8')).trim();
const profile = await mkdtemp(join(os.tmpdir(), 'bit72f-browser-'));
const browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-sandbox',
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--no-proxy-server',
  '--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1', '--remote-debugging-port=0',
  '--user-data-dir=' + profile, 'http://127.0.0.1:25430/login.html'], { stdio: 'ignore', windowsHide: true });

let ws, seq = 0, fallos = 0, pasadas = 0;
const pending = new Map(), solicitudes = [], consola = [];
let pagina = 'about:blank';
const ok = (n) => { pasadas++; console.log('PASS ' + n); };
const check = (n, cond, d = '') => (cond ? ok(n) : (fallos++, console.log('FAIL ' + n + ' -> ' + d)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const psql = (sql) => execFileSync('docker', ['exec', 'rio74-db', 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-At', '-c', sql], { env: { ...process.env, MSYS_NO_PATHCONV: '1' } }).toString().trim();
const emisiones = () => Number(psql('select count(*) from public.emisiones_informe'));

function cd(method, params = {}) {
  const id = ++seq;
  return new Promise((res, rej) => {
    const t = setTimeout(() => { pending.delete(id); rej(Error('CDP timeout ' + method)); }, 120000);
    pending.set(id, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function ev(expression) {
  const r = await cd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}
async function waitFor(expr, limit = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < limit) { try { if (await ev(expr)) return true; } catch { /* reintento */ } await sleep(150); }
  throw Error('Timeout esperando: ' + expr + ' | hash=' + await ev('location.hash') + ' | texto=' + String(await ev("document.getElementById('rodeo-content')?.innerText")).slice(0, 400));
}
async function foto(nombre) {
  const r = await cd('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(salida, nombre + '.png'), Buffer.from(r.data, 'base64'));
}
const irA = async (hash) => { await ev(`location.hash='${hash}'`); await sleep(300); };
const contenido = () => ev("document.getElementById('rodeo-content').innerText");
const textoPrevia = () => ev("[...document.querySelectorAll('.ir-pagina text')].filter(t=>!t.hasAttribute('aria-hidden')).map(t=>t.textContent).join(' ').replace(/\\s+/g,' ')");
const escribir = (nombre, valor) => ev(`(()=>{const e=document.querySelector('#ir-form [name=${JSON.stringify(nombre).slice(1, -1)}]');e.value=${JSON.stringify(valor)};return true})()`);
const pulsar = (sel) => ev(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});if(!b)throw new Error('no existe '+${JSON.stringify(sel)});b.click();return true})()`);

async function entrar(email) {
  // Cierra la sesion anterior (vive en localStorage) antes de volver al login.
  await ev('(()=>{try{localStorage.clear();sessionStorage.clear()}catch{}return true})()');
  await cd('Page.navigate', { url: 'http://127.0.0.1:25430/login.html' });
  await waitFor("document.readyState==='complete' && !!document.getElementById('login-form')");
  await sleep(800);
  await ev(`document.getElementById('login-email').value='${email}';document.getElementById('login-password').value=${JSON.stringify(password)};document.getElementById('login-form').requestSubmit();true`);
  await waitFor("location.pathname.endsWith('/index.html')", 30000);
  await cd('Page.navigate', { url: 'http://127.0.0.1:25430/rodeo/' });
  await waitFor("document.getElementById('rodeo-content')?.textContent.includes('Perfil cargado')", 30000);
}

async function emitir() {
  await pulsar('#ir-revisado');
  await pulsar('#ir-emitir');
  await waitFor("!!document.getElementById('ir-descargar') || !!document.getElementById('ir-error')?.textContent", 90000);
}
async function descargar(destino) {
  const antes = new Set(await readdir(descargas));
  await pulsar('#ir-descargar');
  for (let i = 0; i < 100; i++) {
    const nuevos = (await readdir(descargas)).filter((f) => !antes.has(f) && f.endsWith('.pdf'));
    if (nuevos.length) { await sleep(500); const bytes = await readFile(join(descargas, nuevos[0])); await writeFile(join(salida, destino), bytes); return { nombre: nuevos[0], bytes, ruta: join(salida, destino) }; }
    await sleep(200);
  }
  throw Error('no se descargo el PDF');
}
const textoPdf = (ruta) => execFileSync('pdftotext', ['-enc', 'UTF-8', ruta, '-']).toString('utf8').replace(/\s+/g, ' ');
const palabras = (t) => t.split(' ').filter((p) => p && !/^(Vista|previa|sin|emisión|registrada|Emisión|[0-9a-f]{8}|·|formato|fallecimiento-1)$/.test(p)).sort().join(' ');

const SOLO_SIN_SQL = process.argv[3] === 'sin-sql';
const DEST = 'Zzdestino Aseguradora Ficticia — Área de Siniestros';
const COMPL = { lugar: 'Zzlugar potrero del bajo', antecedentes: 'Zzantecedente: decaimiento ficticio previo.', observaciones: 'Zzobservacion profesional ficticia.' };
const MATRICULA = 'ZZMP-4455';
const SENTINELAS = /Zzdestino|Zzlugar|Zzantecedente|Zzobservacion|ZZMP-4455/;
const E1 = '11111111-1111-4111-8111-111111111111', E2 = '22222222-2222-4222-8222-222222222222';
async function aFormulario() { await pulsar('#ir-seguir'); await waitFor("!!document.getElementById('ir-form')"); }
const enviar = () => ev("document.getElementById('ir-form').requestSubmit();true");
const error = (n) => ev(`document.querySelector('[data-error="${n}"]').textContent`);
async function completar({ firmante = null, destinatario = DEST, complementos = true } = {}) {
  await aFormulario();
  await escribir('destinatario', destinatario);
  for (const [k, v] of Object.entries(complementos ? COMPL : {})) await escribir(k, v);
  if (complementos) await escribir('matricula', MATRICULA);
  if (firmante) await ev(`(()=>{const s=document.querySelector('[name=firmanteId]');s.value=[...s.options].find(o=>o.textContent===${JSON.stringify(firmante)}).value;return true})()`);
  await enviar();
  await waitFor("!!document.querySelector('.ir-pagina')");
}
const crear = (est, patron, desc, clave, causa = null, causas = {}) => ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');
  const a=await supabase.from('animales').select('id,nombre').in('nombre',${JSON.stringify(patron)}).order('nombre');
  const causas=${JSON.stringify(causas)};const m=Object.fromEntries(a.data.filter(x=>causas[x.nombre]).map(x=>[x.id,causas[x.nombre]]));
  const r=await supabase.rpc('crear_novedad_multi',{p_establecimiento_id:'${est}',p_fecha:'2026-11-20',p_hora:'06:30',p_tipo:'fallecimiento',p_descripcion:${JSON.stringify(desc)},p_precipitacion_mm:null,p_visita_id:null,p_lote_id:null,p_animales:a.data.map(x=>x.id),p_client_request_id:'${clave}',p_causa:${JSON.stringify(causa)},p_causas:Object.keys(m).length?m:null});
  return r.error?'ERR '+r.error.message:r.data})()`);
const rpcDirecta = (nov) => ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');
  const a=await supabase.rpc('bit72_firmantes_elegibles',{p_novedad_id:'${nov}'});
  const {data:{user}}=await supabase.auth.getUser();
  const b=await supabase.rpc('bit72_registrar_emision_fallecimiento',{p_novedad_id:'${nov}',p_firmante_id:user.id,p_client_request_id:crypto.randomUUID(),p_version_formato:'fallecimiento-1',p_animales:[user.id],p_novedad_actualizada:null});
  return (a.error?.code??'sin error')+' '+(b.error?.code??'sin error')})()`);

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
    if (m.method === 'Network.requestWillBeSent') solicitudes.push({ url: m.params.request.url, cuerpo: m.params.request.postData ?? '', conCuerpo: m.params.request.hasPostData });
    if (m.method === 'Runtime.consoleAPICalled') consola.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    if (m.method === 'Runtime.exceptionThrown') consola.push('EXCEPCION ' + m.params.exceptionDetails.text);
    if (m.method === 'Log.entryAdded') consola.push(`${m.params.entry.text} [origen ${m.params.entry.url ?? '?'}:${m.params.entry.lineNumber ?? '?'} en ${pagina}]`);
    if (m.method === 'Page.frameNavigated' && !m.params.frame.parentId) pagina = m.params.frame.url;
    if (!m.id) return;
    const p = pending.get(m.id); pending.delete(m.id);
    if (p) { if (m.error) p.reject(Error(m.error.message)); else p.resolve(m.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  await cd('Runtime.enable'); await cd('Page.enable'); await cd('Network.enable', { maxPostDataSize: 20000000 }); await cd('Log.enable');
  await cd('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: descargas });
  await cd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  await entrar('profesional@lab.invalid');
  ok('login PROFESIONAL (viewport movil 390x844)');
  const subida = await ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const errores=[];
    for(const i of [1,3]){const c=document.createElement('canvas');c.width=1600;c.height=1200;const g=c.getContext('2d');g.fillStyle=i===1?'#586':'#865';g.fillRect(0,0,1600,1200);g.fillStyle='#fff';g.font='bold 240px sans-serif';g.fillText('FOTO F'+i,150,650);
      const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));const r=await supabase.storage.from('paciente-fotos').upload('${E1}/e2e72/fall-'+i+'.jpg',blob,{contentType:'image/jpeg'});if(r.error&&!/exists/i.test(r.error.message))errores.push(r.error.message)}
    return errores.join('|')||'ok'})()`);
  check('fotos sinteticas en Storage privado', subida === 'ok', subida);

  if (SOLO_SIN_SQL) {
    const n = await crear(E1, ['E2E72 F01'], 'Fallecimiento ficticio E2E72 sin SQL', '72f00000-0000-4000-8000-000000000001');
    await irA(`#informes/fallecimiento/${n}`);
    await waitFor("!!document.querySelector('.rodeo-card [role=alert]')");
    const msj = await contenido();
    console.log('INFO frontend nuevo sin la migracion de Fallecimiento: ' + msj.replace(/\s+/g, ' '));
    check('sin la migracion: el informe no se prepara ni emite y no rompe la pantalla', !(await ev("!!document.getElementById('ir-seguir')")) && emisiones() === 0, msj);
    await irA('#informes/diario'); await waitFor("!!document.querySelector('#rodeo-content input[type=date]')");
    check('sin la migracion: Informe Diario operativo', true);
  } else {
    const HECHO = 'Se constató el fallecimiento durante la recorrida de la mañana — relato ficticio E2E72.';
    const f1 = await crear(E1, ['E2E72 F01'], 'Fallecimiento ficticio E2E72 individual', '72f00000-0000-4000-8000-000000000011');
    const f3 = await crear(E1, ['E2E72 F02', 'E2E72 F03', 'E2E72 F04'], HECHO, '72f00000-0000-4000-8000-000000000013', 'Descarga eléctrica ficticia', { 'E2E72 F03': 'Traumatismo ficticio' });
    await entrar('admin@lab.invalid');
    const fb = await crear(E2, ['E2E72 F05'], 'Fallecimiento ficticio E2E72 en Beta', '72f00000-0000-4000-8000-000000000015');
    check('Novedades de Fallecimiento sinteticas creadas', [f1, f3, fb].every((x) => !String(x).startsWith('ERR')), `${f1} ${f3} ${fb}`);
    await entrar('profesional@lab.invalid');

    // ---- Entrada A
    await irA(`#novedades/ver/${f3}`); await waitFor("!!document.querySelector('.rodeo-ficha')");
    check('entrada A: la ficha del Fallecimiento ofrece «Crear informe»', await ev(`!!document.querySelector('a[href="#informes/fallecimiento/${f3}"]')`));
    await foto('01-ficha-fallecimiento');
    await irA('#novedades'); await waitFor("!!document.querySelector('#nv-cuerpo table')");
    check('entrada A: el listado ofrece «Crear informe» en los Fallecimientos propios', (await ev("document.querySelectorAll('a[href^=\"#informes/fallecimiento/\"]').length")) === 2);
    await irA(`#informes/fallecimiento/${f3}`); await waitFor("!!document.getElementById('ir-seguir')");
    const rev = await contenido();
    check('revision: 3 Pacientes, causas registradas y fotos/faltantes', /Pacientes \(3\)/.test(rev) && /Descarga eléctrica ficticia/.test(rev) && /Traumatismo ficticio/.test(rev) && /Sin fotografía registrada/.test(rev), rev);
    await foto('02-paso-revisar');
    await aFormulario();
    await enviar(); await sleep(300);
    check('destinatario vacio: no avanza y lo explica', (await error('destinatario')) !== '' && !(await ev("!!document.querySelector('.ir-pagina')")));
    await escribir('destinatario', '    \u00a0  '); await enviar(); await sleep(300);
    check('destinatario solo con espacios: no avanza', (await error('destinatario')) !== '' && !(await ev("!!document.querySelector('.ir-pagina')")));
    check('un solo formulario: destinatario, hecho, responsable y descripciones juntos', await ev("(()=>{const f=document.getElementById('ir-form');return ['destinatario','lugar','antecedentes','observaciones','firmanteId','matricula'].every(n=>f.elements.namedItem(n)) && f.querySelectorAll('[data-descripcion]').length===3 && !f.elements.namedItem('causa') && !f.elements.namedItem('nombre')})()"));
    check('PROFESIONAL: responsable fijo en si mismo', await ev("(()=>{const s=document.querySelector('[name=firmanteId]');return s.disabled && s.selectedOptions[0].textContent==='Profesional Ficticio'})()"));
    check('campos sin autocompletado', await ev("[...document.querySelectorAll('#ir-form input,#ir-form textarea')].every(e=>e.getAttribute('autocomplete')==='off')"));
    check('sin desborde horizontal en movil', await ev('document.documentElement.scrollWidth<=window.innerWidth+1'));
    await foto('03-paso-completar');
    await ev("document.getElementById('ir-atras').click();true");
    await completar();
    const paginas = await ev("document.querySelectorAll('.ir-pagina').length");
    const previaA = await textoPrevia();
    check('vista previa: destinatario, 3 Pacientes, causas diferenciadas', previaA.includes(DEST) && /Paciente 3 —/.test(previaA) && /Traumatismo ficticio/.test(previaA) && (previaA.match(/Sin causa individual registrada/g) ?? []).length === 2 && /no se atribuye individualmente/.test(previaA) && /Fotografías incorporadas a este informe: 1 de 3\./.test(previaA), previaA);
    check('vista previa: sin texto policial; aclara que no es necropsia', !/policial|denuncia|sustracción/i.test(previaA) && /No constituye un certificado de necropsia/.test(previaA));
    check('vista previa sin emision; emitir deshabilitado hasta confirmar', emisiones() === 0 && await ev("document.getElementById('ir-emitir').disabled"));
    await foto('04-vista-previa');

    // ---- Entrada B
    await irA('#informes'); await waitFor("!!document.querySelector('a[href=\"#informes/fallecimiento\"]')");
    check('al salir se libera: no quedan datos del formulario en pantalla', !SENTINELAS.test(await ev('document.body.innerHTML')));
    await foto('05-informes-landing');
    await irA('#informes/fallecimiento'); await waitFor("document.querySelectorAll('.ir-item').length>0");
    check('entrada B: el selector lista solo los Fallecimientos accesibles', (await ev("document.querySelectorAll('.ir-item').length")) === 2 && !(await contenido()).includes('en Beta'), await contenido());
    await foto('06-selector');
    await pulsar(`a[href="#informes/fallecimiento/${f3}"]`); await waitFor("!!document.getElementById('ir-seguir')");
    await aFormulario();
    check('al volver, el destinatario esta vacio (nada persistido)', await ev("[...document.querySelectorAll('#ir-form input')].every(e=>e.value==='')"));
    await ev("document.getElementById('ir-atras').click();true");
    await completar();
    check('entrada B produce el mismo documento que la entrada A', (await textoPrevia()) === previaA);

    // ---- Emision y PDF
    await emitir();
    check('emision registrada (1)', emisiones() === 1, await contenido());
    const fila = psql("select tipo_informe||' '||version_formato||' '||(emitido_por=(select id from auth.users where email='profesional@lab.invalid'))||' '||(novedad_id='" + f3 + "') from public.emisiones_informe");
    check('traza minima: tipo, formato, actor y Novedad', fila === 'fallecimiento fallecimiento-1 true true', fila);
    const d1 = await descargar('informe-fallecimiento-3.pdf');
    check('PDF descargado con nombre sin datos personales', /^informe-fallecimiento-2026-11-20-[0-9a-f]{8}\.pdf$/.test(d1.nombre), d1.nombre);
    const t1 = textoPdf(d1.ruta);
    check('PDF: destinatario, complementos, causas, tildes y firmante', [DEST, ...Object.values(COMPL), MATRICULA, 'Profesional Ficticio', 'Traumatismo ficticio', 'Estancia Alfa Ficticia'].every((x) => t1.includes(x)), t1);
    check('PDF = vista previa (mismas palabras, salvo identificacion de emision)', palabras(t1) === palabras(previaA), `${palabras(t1).length} vs ${palabras(previaA).length}`);
    check('PDF: mismas paginas que la vista previa', (d1.bytes.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length === paginas);
    console.log(`INFO PDF 3 Pacientes: ${paginas} paginas, ${Math.round(d1.bytes.length / 1024)} KB`);

    await pulsar('#ir-editar'); await waitFor("!!document.getElementById('ir-emitir')"); await emitir();
    check('reemitir sin cambios no duplica', emisiones() === 1, String(emisiones()));
    await pulsar('#ir-editar'); await waitFor("!!document.getElementById('ir-emitir')");
    await ev("window.__comp=[];Object.defineProperty(navigator,'canShare',{value:()=>true,configurable:true});Object.defineProperty(navigator,'share',{value:async(d)=>{window.__comp.push(Object.keys(d).join(',')+':'+d.files.length+':'+d.files[0].type)},configurable:true});true");
    await emitir(); await pulsar('#ir-compartir'); await sleep(300);
    check('compartir: solo el archivo, sin otra emision', (await ev('window.__comp.join()')) === 'files:1:application/pdf' && emisiones() === 1, await ev('window.__comp.join()'));

    // ---- Cambio de una causa individual SIN tocar la marca de la Novedad, entre vista previa y emision
    await pulsar('#ir-editar'); await waitFor("!!document.getElementById('ir-emitir')");
    const marca = () => psql(`select updated_at::text from public.novedades_establecimiento where id='${f3}'`);
    const m0 = marca();
    psql(`update public.novedades_animales set causa='Traumatismo ficticio corregido' where novedad_id='${f3}' and causa is not null`);
    console.log(`INFO cambio directo de causa individual: marca de la Novedad ${marca() === m0 ? 'sin cambios' : 'actualizada'}`);
    await pulsar('#ir-revisado'); await pulsar('#ir-emitir');
    await waitFor("/cambiaron/.test(document.getElementById('rodeo-content').innerText)");
    check('causa modificada tras la vista previa: no emite y obliga a revisar', emisiones() === 1 && /Traumatismo ficticio corregido/.test(await textoPrevia()));
    await emitir();
    check('tras revisar, el contenido nuevo es otra emision (2)', emisiones() === 2, String(emisiones()));

    // ---- Papelera tras la vista previa
    await pulsar('#ir-editar'); await waitFor("!!document.getElementById('ir-emitir')");
    psql(`update public.novedades_establecimiento set deleted_at=now() where id='${f3}'`);
    await pulsar('#ir-revisado'); await pulsar('#ir-emitir');
    await waitFor("!!document.getElementById('ir-error')?.textContent");
    check('Novedad en Papelera: no emite y lo explica', emisiones() === 2 && /Papelera/.test(await contenido()));
    psql(`update public.novedades_establecimiento set deleted_at=null where id='${f3}'`);

    // ---- Un solo Paciente, causa desconocida, sin complementos
    await irA(`#informes/fallecimiento/${f1}`); await waitFor("!!document.getElementById('ir-seguir')");
    check('causa desconocida visible en la revision', /Causa registrada para el hecho: No informada/.test((await contenido()).replace(/\s+/g, ' ')));
    await completar({ complementos: false, destinatario: 'Entidad Ficticia Dos' });
    const previa1 = await textoPrevia();
    await emitir();
    const d2 = await descargar('informe-fallecimiento-1.pdf');
    const t2 = textoPdf(d2.ruta);
    check('un Paciente: causa y lugar declarados como no informados, sin antecedentes ni matricula', previa1.includes('Entidad Ficticia Dos') && /Causa: No informada/.test(previa1) && /Lugar del hecho: No informado/.test(previa1) && !/Antecedentes complementarios|Matrícula|Zz/.test(previa1), previa1);
    check('un Paciente: PDF = vista previa', palabras(t2) === palabras(previa1), t2);

    // ---- No persistencia
    const almacen = await ev("(async()=>JSON.stringify([JSON.stringify(localStorage),JSON.stringify(sessionStorage),(await indexedDB.databases()).map(d=>d.name),(await caches.keys()),document.cookie,location.href]))()");
    check('navegador: nada del formulario en almacenamiento, cookies ni URL', !SENTINELAS.test(almacen), almacen.slice(0, 300));
    const fuga = solicitudes.filter((s) => !s.url.startsWith('data:') && SENTINELAS.test(decodeURIComponent(s.url.replace(/%(?![0-9a-f]{2})/gi, '%25')) + s.cuerpo));
    check('red: ninguna solicitud lleva destinatario ni complementos', fuga.length === 0, fuga.map((s) => s.url).join(' '));
    const rpc = solicitudes.filter((s) => s.url.includes('/rpc/bit72_registrar_emision_fallecimiento') && s.cuerpo);
    check('red: el registro solo envia referencias', rpc.length > 0 && rpc.every((s) => Object.keys(JSON.parse(s.cuerpo)).sort().join(',') === 'p_animales,p_client_request_id,p_firmante_id,p_novedad_actualizada,p_novedad_id,p_version_formato'), rpc[0]?.cuerpo);
    check('no se sube ningun PDF a Storage', psql("select count(*) from storage.objects where name ilike '%.pdf' or name ilike '%informe%'") === '0');
    const propias = consola.filter((c) => !/fonts\.googleapis\.com|rio-logo-primary|raw\.githubusercontent|en http:\/\/127\.0\.0\.1:25430\/(index|login)\.html\]/.test(c));
    check('consola: sin datos del formulario, enlaces firmados, excepciones ni violaciones CSP propias', !propias.some((c) => SENTINELAS.test(c) || /token=|Content Security Policy|EXCEPCION/i.test(c)), propias.join(' | ').slice(0, 600));
    check('sin solicitudes fuera del Laboratorio local', solicitudes.every((s) => /^(http:\/\/127\.0\.0\.1:|data:|blob:|https:\/\/fonts\.(googleapis|gstatic)\.com|https:\/\/raw\.githubusercontent\.com\/.*rio-logo-primary\.png$)/.test(s.url)));

    // ---- El historial de Pacientes no cambia al emitir
    const estados = () => psql("select md5(coalesce((select string_agg(e::text,';' order by e::text) from public.paciente_estado e),'')||coalesce((select count(*)::text from public.paciente_estado_historial),''))");
    const antesEstados = estados();
    await irA('#informes'); await irA(`#informes/fallecimiento/${f1}`); await waitFor("!!document.getElementById('ir-seguir')");
    await completar({ complementos: false, destinatario: 'Entidad Ficticia Tres' }); await emitir();
    check('emitir no modifica estado ni historial de Pacientes', estados() === antesEstados);

    // ---- Aislamiento
    await irA(`#informes/fallecimiento/${fb}`); await waitFor("!!document.querySelector('.rodeo-card [role=alert]')");
    check('PROFESIONAL sin acceso a Beta: ruta directa no prepara nada', !(await ev("!!document.getElementById('ir-seguir')")) && !(await contenido()).includes('E2E72 F05'), await contenido());
    check('PROFESIONAL sin acceso a Beta: el servidor deniega ambas RPC', (await rpcDirecta(fb)) === '42501 42501', await rpcDirecta(fb));

    // ---- Diario / Mensual (se generan de verdad, con la actividad propia)
    async function informe(ruta, campoId, valor) {
      await irA('#informes'); await irA(ruta); await waitFor(`!!document.getElementById('${campoId}')`);
      await ev(`document.getElementById('${campoId}').value='${valor}';document.getElementById('informe-buscar').click();true`);
      await waitFor("!!document.getElementById('informe-generar') || /No hay actividad|Error al/.test(document.getElementById('informe-resultado').innerText)");
      if (await ev("!!document.getElementById('informe-generar')")) { await pulsar('#informe-generar'); await sleep(500); }
      return (await contenido()).replace(/\s+/g, ' ');
    }
    const diario = await informe('#informes/diario', 'informe-fecha', '2026-11-20');
    check('Informe Diario se genera e incluye los Fallecimientos', !/Error al|No hay actividad/.test(diario) && /E2E72/.test(diario), diario.slice(0, 600));
    const mensual = await informe('#informes/mensual', 'informe-mes', '2026-11');
    check('Informe Mensual se genera con el periodo del hecho', !/Error al|No hay actividad/.test(mensual) && /Estancia Alfa Ficticia/.test(mensual), mensual.slice(0, 600));
    console.log('INFO Diario: ' + diario.slice(0, 420));

    // ---- ADMINISTRADOR
    await entrar('admin@lab.invalid');
    await irA('#informes/fallecimiento'); await waitFor("document.querySelectorAll('.ir-item').length>0");
    check('ADMINISTRADOR ve los Fallecimientos de ambos establecimientos', (await ev("document.querySelectorAll('.ir-item').length")) === 3, await contenido());
    await irA(`#informes/fallecimiento/${fb}`); await waitFor("!!document.getElementById('ir-seguir')");
    check('sin profesional elegible en Beta: no permite continuar y lo explica', await ev("document.getElementById('ir-seguir').disabled") && /No hay un profesional activo/.test(await contenido()));
    await irA(`#informes/fallecimiento/${f3}`); await waitFor("!!document.getElementById('ir-seguir')");
    await aFormulario();
    check('ADMINISTRADOR elige profesional elegible (no figura el admin)', await ev("(()=>{const s=document.querySelector('[name=firmanteId]');const n=[...s.options].map(o=>o.textContent);return !s.disabled && n.includes('Profesional Ficticio') && !n.includes('Admin Ficticio')})()"));
    await ev("document.getElementById('ir-atras').click();true");
    await completar({ firmante: 'Profesional Ficticio' });
    const antes = emisiones(); await emitir();
    check('ADMINISTRADOR emite', emisiones() === antes + 1, await contenido());

    // ---- Roles sin informes formales
    for (const rol of ['OPERADOR_CAMPO', 'ASISTENTE_VETERINARIO']) {
      psql(`update public.perfiles set rol='${rol}' where nombre='Operador Ficticio'`);
      await entrar('operador@lab.invalid');
      await irA('#informes'); await sleep(1200);
      check(`${rol}: sin tarjeta de Fallecimiento`, !(await ev("!!document.querySelector('a[href^=\"#informes/fallecimiento\"]')")), await contenido());
      await irA(`#novedades/ver/${f3}`); await waitFor("!!document.querySelector('.rodeo-ficha')");
      check(`${rol}: la ficha no ofrece «Crear informe»`, !(await ev("!!document.querySelector('a[href^=\"#informes/fallecimiento\"]')")));
      await irA(`#informes/fallecimiento/${f3}`); await sleep(1000);
      check(`${rol}: ruta directa bloqueada`, !(await ev("!!document.getElementById('ir-seguir')||!!document.getElementById('ir-form')")), await contenido());
      console.log(`INFO ${rol} en la ruta directa: ${(await contenido()).replace(/\s+/g, ' ').slice(0, 160)}`);
      const r = await rpcDirecta(f3);
      const leidas = await ev("(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const b=await supabase.from('emisiones_informe').select('id');return String(b.data?.length??b.error?.code)})()");
      check(`${rol}: el servidor deniega las RPC y no lee emisiones`, r === '42501 42501' && leidas === '0', `${r} ${leidas}`);
    }
    psql("update public.perfiles set rol='OPERADOR_CAMPO' where nombre='Operador Ficticio'");
  }
} catch (e) {
  fallos++;
  console.log('FAIL ejecucion -> ' + e.message);
  try { await foto('zz-fallo'); } catch { /* sin captura */ }
} finally {
  console.log(`RESUMEN pass=${pasadas} fail=${fallos}`);
  ws?.close();
  browser.kill();
  await sleep(800);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
  process.exit(fallos ? 1 : 0);
}
