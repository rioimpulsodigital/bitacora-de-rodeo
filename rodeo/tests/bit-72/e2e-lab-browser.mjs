// BIT-72 — Prueba integral en NAVEGADOR (Edge headless) contra el RiO Local Lab (solo local, datos ficticios).
// Prerrequisitos: Laboratorio iniciado, BIT-19 y BIT-72 aplicadas en el Laboratorio, copia web con esta rama,
// semilla e2e-seed.sql y servidor del frontend local (scripts/serve.mjs, 25430).
// Uso: node rodeo/tests/bit-72/e2e-lab-browser.mjs <carpeta-de-salida>
import { readFile, mkdtemp, rm, writeFile, mkdir, readdir } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import os from 'node:os';

const salida = resolve(process.argv[2] ?? 'evidencia-bit72');
const descargas = join(salida, 'descargas');
await mkdir(descargas, { recursive: true });
const LAB = 'C:/Desarrollo_Lab/bitacora-de-rodeo';
const password = (await readFile(`${LAB}/.lab-user-password`, 'utf8')).trim();
const profile = await mkdtemp(join(os.tmpdir(), 'bit72-browser-'));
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

const SENTINELA = { nombre: 'Zzsentinela Denunciante', vinculo: 'Zzsentinela Vinculo', dni: '99999931', telefono: '3790000731', dependencia: 'Zzsentinela Comisaria', numeroDenuncia: 'ZZ-731/26' };
const LUGAR = 'Zzsentinela potrero norte';
async function completar({ firmante = null } = {}) {
  await pulsar('#ir-seguir');
  await waitFor("!!document.getElementById('ir-form')");
  for (const [k, v] of Object.entries(SENTINELA)) await escribir(k, v);
  await escribir('lugar', LUGAR);
  if (firmante) await ev(`(()=>{const s=document.querySelector('[name=firmanteId]');s.value=[...s.options].find(o=>o.textContent===${JSON.stringify(firmante)}).value;return true})()`);
  await ev("document.getElementById('ir-form').requestSubmit()");
  await waitFor("!!document.querySelector('.ir-pagina')");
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
const palabras = (t) => t.split(' ').filter((p) => p && !/^(Vista|previa|sin|emisión|registrada|Emisión|[0-9a-f]{8}|·|formato|robo-1)$/.test(p)).sort().join(' ');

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

  // ---- Fotos sinteticas en el bucket privado (generadas en el navegador), una con orientacion EXIF 6
  const subida = await ev(`(async()=>{
    const {supabase}=await import('/js/core/supabase-client.js');
    const hacer=(w,h,i)=>new Promise(r=>{const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');
      const gr=g.createLinearGradient(0,0,w,h);gr.addColorStop(0,'hsl('+(i*47%360)+',45%,45%)');gr.addColorStop(1,'hsl('+(i*47+90)%360+',40%,75%)');g.fillStyle=gr;g.fillRect(0,0,w,h);
      for(let k=0;k<2500;k++){g.fillStyle='hsla('+(k*13%360)+',30%,'+(30+k%40)+'%,.35)';g.fillRect((k*97)%w,(k*53)%h,18,12);}
      g.fillStyle='#fff';g.font='bold '+Math.round(h/5)+'px sans-serif';g.fillText('FOTO '+i,w*0.08,h*0.55);g.fillStyle='#c00';g.fillRect(0,0,w,h*0.08);c.toBlob(r,'image/jpeg',0.9)});
    const est='11111111-1111-4111-8111-111111111111';const errores=[];
    for(let i=1;i<=6;i++){
      let blob=await hacer(i===3?900:1600,i===3?1600:1200,i);
      if(i===4){ // EXIF Orientation=6 (girar 90 grados): 1600x1200 debe verse 1200x1600
        const b=new Uint8Array(await blob.arrayBuffer());
        const exif=new Uint8Array([0xFF,0xE1,0x00,0x22,0x45,0x78,0x69,0x66,0,0,0x4D,0x4D,0,0x2A,0,0,0,8,0,1,0x01,0x12,0,3,0,0,0,1,0,6,0,0,0,0,0,0]);
        blob=new Blob([b.slice(0,2),exif,b.slice(2)],{type:'image/jpeg'});
      }
      const r=await supabase.storage.from('paciente-fotos').upload(est+'/e2e72/foto-'+i+'.jpg',blob,{contentType:'image/jpeg'});
      if(r.error&&!/exists/i.test(r.error.message))errores.push(r.error.message);
    }
    // La base exige una ruta de foto distinta por Paciente: 100 objetos para el caso grande.
    const muestras=await Promise.all([1,2,3,4,5,6].map(i=>hacer(1600,1200,i)));
    for(let i=1;i<=100;i+=5){await Promise.all([0,1,2,3,4].map(async k=>{const r=await supabase.storage.from('paciente-fotos').upload(est+'/e2e72/b-'+(i+k)+'.jpg',muestras[(i+k)%6],{contentType:'image/jpeg'});if(r.error&&!/exists/i.test(r.error.message))errores.push(r.error.message)}))}
    return errores.join('|')||'ok'})()`);
  check('106 fotos sinteticas en Storage privado', subida === 'ok', subida);
  const exif = await ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const {prepararImagen}=await import('/rodeo/js/modules/informes/robo/fotos.js');const r=await supabase.storage.from('paciente-fotos').download('11111111-1111-4111-8111-111111111111/e2e72/foto-4.jpg');const i=await prepararImagen(r.data);return i.ancho+'x'+i.alto})()`);
  check('foto con orientacion EXIF 6 se endereza y reduce', exif === '675x900', exif);

  // ---- Robos sinteticos creados por la RPC canonica de BIT-19
  const crear = (desc, patron, clave) => ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');
    const a=await supabase.from('animales').select('id,nombre').like('nombre','${patron}').order('nombre');
    const r=await supabase.rpc('crear_novedad_multi',{p_establecimiento_id:'11111111-1111-4111-8111-111111111111',p_fecha:'2026-11-10',p_hora:'03:15',p_tipo:'robo',p_descripcion:${JSON.stringify(desc)},p_precipitacion_mm:null,p_visita_id:null,p_lote_id:null,p_animales:a.data.map(x=>x.id),p_client_request_id:'${clave}',p_causa:null,p_causas:null});
    return r.error?'ERR '+r.error.message:r.data})()`);
  const HECHO = 'Durante la madrugada se constató el faltante de equinos del potrero norte. Se observó el alambrado cortado — relato ficticio E2E72.';
  const r12 = await crear(HECHO, 'E2E72 A%', '72000000-0000-4000-8000-000000000012');
  const r100 = await crear('Robo ficticio E2E72 de cien equinos', 'E2E72 B%', '72000000-0000-4000-8000-000000000100');
  check('Robos sinteticos de 12 y 100 Pacientes', !String(r12).startsWith('ERR') && !String(r100).startsWith('ERR'), `${r12} ${r100}`);

  // ---- Entrada A: ficha y listado de la Novedad
  await irA(`#novedades/ver/${r12}`);
  await waitFor("!!document.querySelector('.rodeo-ficha')");
  check('entrada A: la ficha del Robo ofrece «Crear informe»', await ev(`!!document.querySelector('a[href="#informes/robo/${r12}"]')`));
  await foto('01-ficha-robo-crear-informe');
  await irA('#novedades');
  await waitFor("!!document.querySelector('#nv-cuerpo table')");
  check('entrada A: el listado ofrece «Crear informe» en cada Robo', (await ev("document.querySelectorAll('a[href^=\"#informes/robo/\"]').length")) === 2);
  await irA(`#informes/robo/${r12}`);
  await waitFor("!!document.getElementById('ir-seguir')");
  const revisar = await contenido();
  check('revision: 12 Pacientes, fotos y faltantes declarados', /Pacientes \(12\)/.test(revisar) && /Sin fotografía registrada/.test(revisar) && /Fotografía no disponible/.test(revisar), revisar.slice(0, 300));
  await foto('02-paso-revisar');
  await pulsar('#ir-seguir');
  await waitFor("!!document.getElementById('ir-form')");
  await ev("document.getElementById('ir-form').requestSubmit()");
  await sleep(300);
  check('validacion: exige nombre y vinculo; DNI opcional', await ev("document.querySelector('[data-error=nombre]').textContent!=='' && document.querySelector('[data-error=vinculo]').textContent!=='' && document.querySelector('[data-error=dni]').textContent===''"));
  check('no se recolecta domicilio ni datos del Tutor', await ev("!/domicilio|tutor/i.test(document.getElementById('ir-form').innerHTML)"));
  check('PROFESIONAL: responsable fijo en si mismo', await ev("(()=>{const s=document.querySelector('[name=firmanteId]');return s.disabled && s.selectedOptions[0].textContent==='Profesional Ficticio'})()"));
  check('campos sin autocompletado del navegador', await ev("[...document.querySelectorAll('#ir-form input,#ir-form textarea')].every(e=>e.getAttribute('autocomplete')==='off')"));
  check('sin desborde horizontal en movil', await ev('document.documentElement.scrollWidth<=window.innerWidth+1'));
  await foto('03-paso-completar');
  await ev("document.getElementById('ir-atras').click();true");
  await completar();
  const paginas = await ev("document.querySelectorAll('.ir-pagina').length");
  const previaA = await textoPrevia();
  check('vista previa: varias paginas A4 con los 12 equinos', paginas >= 4 && /Equino 12 —/.test(previaA) && /Fotografías incorporadas a este informe: 6 de 12\./.test(previaA), `${paginas} ${previaA.slice(-400)}`);
  check('vista previa: datos del denunciante y sin registrar emision', previaA.includes(SENTINELA.nombre) && previaA.includes('Vista previa sin emisión registrada') && emisiones() === 0);
  check('emitir deshabilitado hasta confirmar la revision', await ev("document.getElementById('ir-emitir').disabled"));
  await foto('04-vista-previa');

  // ---- Entrada B: Informes -> selector -> misma ruta; descarta lo anterior
  await irA('#informes');
  await waitFor("!!document.querySelector('a[href=\"#informes/robo\"]')");
  check('al salir se libera: no quedan datos del denunciante en pantalla', !(await ev("document.body.innerHTML")).includes('Zzsentinela'));
  await foto('05-informes-landing');
  await irA('#informes/robo');
  await waitFor("document.querySelectorAll('.ir-item').length===2");
  await foto('06-selector-robos');
  await pulsar(`a[href="#informes/robo/${r12}"]`);
  await waitFor("!!document.getElementById('ir-seguir')");
  await pulsar('#ir-seguir');
  await waitFor("!!document.getElementById('ir-form')");
  check('al volver, el formulario esta vacio (nada persistido)', await ev("[...document.querySelectorAll('#ir-form input')].every(e=>e.value==='')"));
  await ev("document.getElementById('ir-atras').click();true");
  await completar();
  check('entrada B produce el mismo documento que la entrada A', (await textoPrevia()) === previaA);

  // ---- Emision, descarga y fidelidad
  await emitir();
  check('emision registrada en el servidor (1)', emisiones() === 1, await contenido());
  const fila = psql('select tipo_informe||\' \'||version_formato||\' \'||(emitido_por=(select id from auth.users where email=\'profesional@lab.invalid\')) from public.emisiones_informe');
  check('traza minima: tipo, formato y actor', fila === 'robo robo-1 true', fila);
  await foto('07-pdf-generado');
  const d1 = await descargar('informe-12-pacientes.pdf');
  check('PDF descargado con nombre sin datos personales', /^informe-sustraccion-equinos-2026-11-10-[0-9a-f]{8}\.pdf$/.test(d1.nombre), d1.nombre);
  const t1 = textoPdf(d1.ruta);
  check('PDF: contenido y datos del denunciante', t1.includes(SENTINELA.nombre) && t1.includes(SENTINELA.dni) && t1.includes('Profesional Ficticio') && /Equino 12 —/.test(t1) && /Estancia Alfa Ficticia/.test(t1));
  check('PDF = vista previa (mismas palabras, salvo identificacion de emision)', palabras(t1) === palabras(previaA), `${palabras(t1).length} vs ${palabras(previaA).length}`);
  check('PDF: mismas paginas que la vista previa', (d1.bytes.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length === paginas);
  console.log(`INFO PDF 12 pacientes: ${paginas} paginas, ${Math.round(d1.bytes.length / 1024)} KB`);

  // ---- Reintento sin cambios: misma emision. Cambio de datos: nueva emision.
  await pulsar('#ir-editar');
  await waitFor("!!document.getElementById('ir-emitir')");
  await emitir();
  check('reemitir sin cambios no duplica la emision', emisiones() === 1, String(emisiones()));

  // ---- Compartir: solo el archivo, sin texto; y respaldo sin Web Share
  await pulsar('#ir-editar'); await waitFor("!!document.getElementById('ir-editar') && !!document.getElementById('ir-emitir')");
  await ev("window.__comp=[];Object.defineProperty(navigator,'canShare',{value:()=>true,configurable:true});Object.defineProperty(navigator,'share',{value:async(d)=>{window.__comp.push({claves:Object.keys(d).join(','),n:d.files.length,tipo:d.files[0].type,nombre:d.files[0].name})},configurable:true});true");
  await emitir();
  await pulsar('#ir-compartir'); await sleep(300);
  check('compartir: solo el archivo PDF, sin texto ni datos aparte', (await ev('JSON.stringify(window.__comp)')) === JSON.stringify([{ claves: 'files', n: 1, tipo: 'application/pdf', nombre: d1.nombre }]), await ev('JSON.stringify(window.__comp)'));
  check('compartir no registra otra emision ni entrega', emisiones() === 1);
  await pulsar('#ir-editar'); await waitFor("!!document.getElementById('ir-emitir')");
  await ev("Object.defineProperty(navigator,'canShare',{value:undefined,configurable:true});true");
  await emitir();
  check('sin Web Share: solo descarga y explicacion', await ev("!document.getElementById('ir-compartir') && /no permite compartir/.test(document.getElementById('rodeo-content').innerText)"));

  // ---- Cambio concurrente del origen entre vista previa y emision
  await pulsar('#ir-editar'); await waitFor("!!document.getElementById('ir-emitir')");
  psql(`update public.novedades_establecimiento set descripcion=descripcion||' Actualizado.', updated_at=now() where id='${r12}'`);
  await pulsar('#ir-revisado'); await pulsar('#ir-emitir');
  await waitFor("/cambiaron/.test(document.getElementById('rodeo-content').innerText)");
  check('cambio del hecho tras la vista previa: no emite y obliga a revisar', emisiones() === 1 && (await textoPrevia()).includes('Actualizado.'));
  await emitir();
  check('tras revisar, el contenido nuevo es una nueva emision (2)', emisiones() === 2, String(emisiones()));

  // ---- Novedad enviada a Papelera tras la vista previa
  await pulsar('#ir-editar'); await waitFor("!!document.getElementById('ir-emitir')");
  psql(`update public.novedades_establecimiento set deleted_at=now() where id='${r12}'`);
  await pulsar('#ir-revisado'); await pulsar('#ir-emitir');
  await waitFor("!!document.getElementById('ir-error')?.textContent");
  check('Novedad eliminada: no emite y lo explica', emisiones() === 2 && /Papelera/.test(await contenido()), await ev("document.getElementById('ir-error').textContent"));
  psql(`update public.novedades_establecimiento set deleted_at=null where id='${r12}'`);

  // ---- No persistencia
  const almacen = await ev("(async()=>JSON.stringify([JSON.stringify(localStorage),JSON.stringify(sessionStorage),(await indexedDB.databases()).map(d=>d.name),(await caches.keys()),document.cookie,location.href]))()");
  check('navegador: nada del denunciante en almacenamiento, cookies ni URL', !/Zzsentinela|99999931|ZZ-731/.test(almacen), almacen.slice(0, 300));
  const fuga = solicitudes.filter((s) => /Zzsentinela|99999931|3790000731|ZZ-731/.test(decodeURIComponent(s.url.replace(/%(?![0-9a-f]{2})/gi, '%25')) + s.cuerpo) && !s.url.startsWith('data:'));
  check('red: ninguna solicitud (URL o cuerpo) lleva datos del denunciante ni el lugar', fuga.length === 0, fuga.map((s) => s.url).join(' '));
  const rpc = solicitudes.filter((s) => s.url.includes('/rpc/bit72_registrar_emision_robo') && s.cuerpo);
  check('red: el registro solo envia referencias', rpc.length > 0 && rpc.every((s) => Object.keys(JSON.parse(s.cuerpo)).sort().join(',') === 'p_animales,p_client_request_id,p_firmante_id,p_novedad_actualizada,p_novedad_id,p_version_formato'), rpc[0]?.cuerpo);
  check('red: no se sube ningun PDF ni informe a Storage o tablas', !solicitudes.some((s) => /storage\/v1\/object\/(?!sign|authenticated).*\.pdf/i.test(s.url)) && psql("select count(*) from storage.objects where name ilike '%.pdf' or name ilike '%informe%'") === '0');
  // Ajenos al informe y previos: la CSP estricta del Laboratorio bloquea las fuentes de Google, el login pide un logo externo
  // y el portal heredado de la raiz (/index.html, js/core/app.js) usa manejadores en linea.
  const propias = consola.filter((c) => !/fonts\.googleapis\.com|rio-logo-primary|raw\.githubusercontent|en http:\/\/127\.0\.0\.1:25430\/(index|login)\.html\]/.test(c));
  check('consola: sin datos personales, enlaces firmados, excepciones ni violaciones CSP propias', !propias.some((c) => /Zzsentinela|99999931|token=|Content Security Policy|EXCEPCION/i.test(c)), propias.join(' | ').slice(0, 600));
  check('sin solicitudes fuera del Laboratorio local', solicitudes.every((s) => /^(http:\/\/127\.0\.0\.1:|data:|blob:|https:\/\/fonts\.(googleapis|gstatic)\.com|https:\/\/raw\.githubusercontent\.com\/.*rio-logo-primary\.png$)/.test(s.url)), solicitudes.map((s) => s.url).filter((u) => !/127\.0\.0\.1|^data|^blob|fonts\./.test(u)).join(' '));

  // ---- 100 Pacientes
  const t0 = Date.now();
  await irA(`#informes/robo/${r100}`);
  await waitFor("!!document.getElementById('ir-seguir')", 90000);
  await completar();
  const p100 = await ev("document.querySelectorAll('.ir-pagina').length");
  await emitir();
  const d100 = await descargar('informe-100-pacientes.pdf');
  const t100 = textoPdf(d100.ruta);
  check('100 Pacientes: todos presentes, fotos embebidas y paginas coherentes', /Equino 100 —/.test(t100) && /Fotografías incorporadas a este informe: 100 de 100\./.test(t100) && (d100.bytes.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length === p100, t100.slice(-500));
  console.log(`INFO PDF 100 pacientes: ${p100} paginas, ${(d100.bytes.length / 1048576).toFixed(1)} MB, flujo completo ${((Date.now() - t0) / 1000).toFixed(1)} s (equipo de escritorio)`);

  // ---- Regresion Diario / Mensual
  await irA('#informes/diario');
  await waitFor("!!document.querySelector('#rodeo-content input[type=date]')");
  await ev("(()=>{const i=document.querySelector('#rodeo-content input[type=date]');i.value='2026-11-10';i.dispatchEvent(new Event('change'));return true})()");
  await sleep(2500);
  const diario = await contenido();
  check('Informe Diario operativo con la base migrada', !/Error|No se pudo/i.test(diario), diario.slice(0, 400));
  await irA('#informes/mensual');
  await sleep(2500);
  check('Informe Mensual operativo', !/Error|No se pudo/i.test(await contenido()));

  // ---- ADMINISTRADOR elige responsable
  await entrar('admin@lab.invalid');
  await irA(`#informes/robo/${r12}`);
  await waitFor("!!document.getElementById('ir-seguir')");
  await pulsar('#ir-seguir'); await waitFor("!!document.getElementById('ir-form')");
  check('ADMINISTRADOR elige entre profesionales elegibles (no figura el propio admin)', await ev("(()=>{const s=document.querySelector('[name=firmanteId]');const n=[...s.options].map(o=>o.textContent);return !s.disabled && n.includes('Profesional Ficticio') && !n.includes('Admin Ficticio')})()"));
  await ev("document.getElementById('ir-atras').click();true");
  await completar({ firmante: 'Profesional Ficticio' });
  const antes = emisiones();
  await emitir();
  check('ADMINISTRADOR emite', emisiones() === antes + 1, await contenido());

  // ---- OPERADOR: sin acceso por ninguna entrada
  await entrar('operador@lab.invalid');
  await irA('#informes');
  await waitFor("/Informe Diario/.test(document.getElementById('rodeo-content').innerText)");
  check('OPERADOR: Informes sin tarjeta de Robo; Diario/Mensual como antes', await ev("!document.querySelector('a[href=\"#informes/robo\"]') && !!document.querySelector('a[href=\"#informes/mensual\"]')"));
  await irA(`#novedades/ver/${r12}`); await waitFor("!!document.querySelector('.rodeo-ficha')");
  check('OPERADOR: la ficha no ofrece «Crear informe»', await ev("!document.querySelector('a[href^=\"#informes/robo\"]')"));
  await irA(`#informes/robo/${r12}`); await sleep(800);
  check('OPERADOR: ruta directa bloqueada', /no genera informes formales/.test(await contenido()));
  const directo = await ev(`(async()=>{const {supabase}=await import('/js/core/supabase-client.js');const a=await supabase.rpc('bit72_firmantes_elegibles',{p_novedad_id:'${r12}'});const b=await supabase.from('emisiones_informe').select('id');return (a.error?.code??'sin error')+' '+(b.data?.length??b.error?.code)})()`);
  check('OPERADOR: el servidor deniega la RPC y no lee emisiones', directo === '42501 0', directo);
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
