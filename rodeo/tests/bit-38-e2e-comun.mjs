// BIT-38 — Utilidades compartidas de las pruebas de navegador contra el RiO Local Lab. Solo local y datos ficticios.
import { readFile, mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { join, resolve, sep } from 'node:path';
import os from 'node:os';

export const capturas = process.argv[2] ? resolve(process.argv[2]) : null;
if (capturas) await mkdir(capturas, { recursive: true });
export const LAB = 'C:/Desarrollo_Lab/bitacora-de-rodeo';
const password = (await readFile(`${LAB}/.lab-user-password`, 'utf8')).trim();
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
export const ALFA = '11111111-1111-4111-8111-111111111111';
export const BETA = '22222222-2222-4222-8222-222222222222';
export const PROF = "(select id from public.perfiles where nombre='Profesional Ficticio')";

export let fallos = 0;
export const check = (n, cond, d = '') => { if (cond) console.log('PASS ' + n); else { fallos++; console.log('FAIL ' + n + ' -> ' + d); } };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const psql = (sql) => execFileSync('docker', ['exec', 'rio74-db', 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql]).toString().trim();
export const idDe = (nombre) => psql(`select id from public.animales where nombre='${nombre}'`);
export const hoy = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();

export async function sesion(email) {
  const profile = await mkdtemp(join(os.tmpdir(), 'bit38-browser-'));
  const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--no-proxy-server',
    '--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'http://127.0.0.1:25430/login.html'], { stdio: 'ignore', windowsHide: true });
  let seq = 0; const pending = new Map(), remotas = [], errores = [];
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
    if (m.method === 'Network.responseReceived' && m.params.response.url.includes('127.0.0.1:25421') && m.params.response.status >= 400) errores.push(`${m.params.response.status} ${m.params.response.url.split('25421')[1].slice(0, 160)}`);
    // Los window.confirm de la app se aceptan.
    if (m.method === 'Page.javascriptDialogOpening') cd('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    if (!m.id) return;
    const p = pending.get(m.id); pending.delete(m.id);
    if (p) { if (m.error) p.rej(Error(m.error.message)); else p.res(m.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  await cd('Runtime.enable'); await cd('Page.enable'); await cd('Network.enable');
  // BIT38_TZ=UTC alinea navegador y base cuando la hora local ya es el dia siguiente en UTC.
  if (process.env.BIT38_TZ) await cd('Emulation.setTimezoneOverride', { timezoneId: process.env.BIT38_TZ });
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
    ev, waitFor, texto, ir, remotas, errores,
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

export async function crearNovedad(s, tipo, descripcion, nombres) {
  await s.ir('#novedades/nueva', `document.querySelectorAll('.nv-paciente').length>=${nombres.length}`);
  await s.ev(`(()=>{const t=document.getElementById('novedad-tipo');t.value='${tipo}';t.dispatchEvent(new Event('change'));document.querySelector('textarea[name=descripcion]').value=${JSON.stringify(descripcion)};${JSON.stringify(nombres)}.forEach(n=>[...document.querySelectorAll('.nv-paciente')].find(b=>b.textContent.includes(n)).click());document.getElementById('form-novedad').requestSubmit();return true})()`);
  await s.waitFor("location.hash==='#novedades'");
  return psql(`select id from public.novedades_establecimiento where descripcion='${descripcion}'`);
}

export function terminar() {
  console.log(fallos ? `RESULTADO: ${fallos} fallo(s)` : 'RESULTADO: todo PASS');
  process.exit(fallos ? 1 : 0);
}
