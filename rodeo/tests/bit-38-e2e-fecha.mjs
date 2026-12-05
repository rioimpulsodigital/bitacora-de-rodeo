// BIT-38-04 — Prueba focal: fecha propuesta al crear una Novedad (día calendario de Argentina) y su confirmación.
// Reloj y huso del navegador controlados. Solo RiO Local Lab y datos ficticios.
// Ejecutar con: BIT38_PRUEBA=rodeo/tests/bit-38-e2e-fecha.mjs sh rodeo/tests/bit-38-e2e-lab.sh [capturas]
import { ALFA, check, sleep, psql, idDe, sesion, terminar } from './bit-38-e2e-comun.mjs';

// Días pasados respecto de la base: el rechazo de fechas futuras del servidor sigue usando su reloj real.
const base = psql('select current_date - 3');
const mas = (f, n) => { const d = new Date(f + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const D = base, D1 = mas(base, 1), HISTORICA = mas(base, -20);
// hora ART -> instante UTC (Argentina = UTC-3)
const instantes = [
  { art: '20:59', utc: `${D}T23:59:00Z`, dia: D, diaUtc: D },
  { art: '21:00', utc: `${D1}T00:00:00Z`, dia: D, diaUtc: D1 },
  { art: '23:59', utc: `${D1}T02:59:00Z`, dia: D, diaUtc: D1 },
  { art: '00:00', utc: `${D1}T03:00:00Z`, dia: D1, diaUtc: D1 },
];

// Desplaza el reloj de la pagina sin detenerlo.
const fijarReloj = (s, iso) => s.ev(`(()=>{const R=window.__Date??(window.__Date=Date);const d=R.parse('${iso}')-R.now();
  window.Date=class extends R{constructor(...a){if(a.length)super(...a);else super(R.now()+d)}static now(){return R.now()+d}};return true})()`);
const valorFecha = (s) => s.ev("document.querySelector('#form-novedad input[name=fecha]').value");
const abrirAlta = (s) => s.ir('#novedades/nueva', "!!document.getElementById('form-novedad') && document.querySelectorAll('.nv-paciente').length>=9");
async function guardarAlta(s, descripcion, paciente, fechaManual) {
  await s.ev(`(()=>{const t=document.getElementById('novedad-tipo');t.value='robo';t.dispatchEvent(new Event('change'));
    ${fechaManual ? `document.querySelector('#form-novedad input[name=fecha]').value='${fechaManual}';` : ''}
    document.querySelector('textarea[name=descripcion]').value=${JSON.stringify(descripcion)};
    [...document.querySelectorAll('.nv-paciente')].find(b=>b.textContent.includes(${JSON.stringify(paciente)})).click();
    document.getElementById('form-novedad').requestSubmit();return true})()`);
  await s.waitFor("location.hash==='#novedades'");
  return psql(`select id from public.novedades_establecimiento where descripcion='${descripcion}'`);
}
const fechaDe = (id) => psql(`select fecha from public.novedades_establecimiento where id='${id}'`);
const estadoDe = (id) => psql(`select coalesce((select presencia||' '||fecha_efectiva from public.paciente_estado where animal_id='${id}'),'sin estado')`);

try {
  console.log(`D=${D} D+1=${D1} (dias de referencia, anteriores al reloj del servidor)`);
  let n = 0;
  for (const [tz, etiqueta] of [['America/Argentina/Buenos_Aires', 'AR'], ['UTC', 'UTC']]) {
    const s = await sesion('profesional@lab.invalid', { tz });
    // Se compara el desfase: el navegador puede devolver un alias del nombre de zona.
    const zona = await s.ev("Intl.DateTimeFormat().resolvedOptions().timeZone+' '+new Date().getTimezoneOffset()");
    check(`${etiqueta}: huso del navegador aplicado (${zona})`, zona.endsWith(etiqueta === 'UTC' ? ' 0' : ' 180'), zona);
    for (const i of instantes) {
      const nombre = `E2E38 ${String(++n).padStart(2, '0')}`, animal = idDe(nombre), p = `${etiqueta} ${i.art} ART`;
      await fijarReloj(s, i.utc);
      await abrirAlta(s);
      const propuesta = await valorFecha(s);
      check(`${p}: el alta propone el día de Argentina (${i.dia})`, propuesta === i.dia, propuesta);
      const nid = await guardarAlta(s, `Fecha E2E38 ${etiqueta} ${i.art}`, nombre);
      check(`${p}: la Novedad se guarda con ese día`, fechaDe(nid) === i.dia, fechaDe(nid));
      await s.ir(`#novedades/ver/${nid}`, "!!document.querySelector('#rodeo-confirmar-evento')");
      const f = await s.ev("(()=>{const i=document.querySelector('#rodeo-confirmar-evento input[name=fecha]');return [i.min,i.max,i.value].join(' ')})()");
      const local = etiqueta === 'UTC' ? i.diaUtc : i.dia;
      check(`${p}: confirmación admite desde la Novedad hasta el día del equipo`, f === `${i.dia} ${local} ${local}`, f);
      // Una fecha posterior al máximo sigue bloqueada por el formulario.
      const futura = await s.ev(`(()=>{const f=document.getElementById('rodeo-confirmar-evento');f.querySelector('input[value="${animal}"]').checked=true;f.motivo.value='Comprobado E2E38';
        const v=f.fecha.value;f.fecha.value='${mas(local, 1)}';const valido=f.checkValidity();f.requestSubmit();f.fecha.value=v;return valido})()`);
      await sleep(600);
      check(`${p}: fecha futura rechazada por el formulario, sin cambiar estado`, futura === false && estadoDe(animal) === 'sin estado', `${futura} ${estadoDe(animal)}`);
      await s.ev("(()=>{const f=document.getElementById('rodeo-confirmar-evento');window.__form=f;f.requestSubmit();return true})()");
      await s.waitFor("window.__form && !window.__form.isConnected && !document.querySelector('#rodeo-content .rodeo-loading')");
      check(`${p}: confirmación con la fecha propuesta registrada`, estadoDe(animal) === `robado ${local}`, estadoDe(animal));
    }

    // Fecha manual histórica: se respeta en el alta y en la edición, aun dentro de la franja 21-24 h.
    await fijarReloj(s, instantes[2].utc);
    await abrirAlta(s);
    const hid = await guardarAlta(s, `Fecha E2E38 historica ${etiqueta}`, 'E2E38 09', HISTORICA);
    check(`${etiqueta}: el alta conserva la fecha manual histórica`, fechaDe(hid) === HISTORICA, fechaDe(hid));
    await s.ir(`#novedades/editar/${hid}`, "!!document.getElementById('form-novedad')");
    check(`${etiqueta}: la edición muestra la fecha guardada, no la del día`, await valorFecha(s) === HISTORICA, await valorFecha(s));
    await s.ev("document.getElementById('form-novedad').requestSubmit();true");
    await s.waitFor("location.hash==='#novedades'");
    check(`${etiqueta}: guardar la edición no cambia la fecha`, fechaDe(hid) === HISTORICA, fechaDe(hid));
    await abrirAlta(s);
    await s.sinDesborde(`${etiqueta} alta de Novedad`);
    if (etiqueta === 'UTC') await s.foto('10-alta-fecha-argentina');

    // El servidor sigue rechazando una fecha futura según su propio reloj.
    const r = await s.rpc('bit38_confirmar_evento', { p_novedad_id: hid, p_establecimiento_id: ALFA, p_animales: [idDe('E2E38 09')], p_versiones: [0], p_fecha_efectiva: psql('select current_date + 1'), p_motivo: 'Fecha futura E2E38' });
    check(`${etiqueta}: el servidor rechaza fecha futura`, r.startsWith('22023') && estadoDe(idDe('E2E38 09')) === 'sin estado', r);
    await s.cerrar();
  }
} catch (e) {
  check('ejecución sin excepciones', false, e.stack);
}
terminar();
