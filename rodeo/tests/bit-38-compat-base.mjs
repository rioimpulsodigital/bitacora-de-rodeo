// BIT-38-03 — Frontend anterior (91086ce) contra la base ya migrada: ventana «SQL antes que frontend»
// y reversa de frontend con estados confirmados. Ejecutar con:
//   BIT38_FRONT_BASE=91086ce sh rodeo/tests/bit-38-e2e-lab.sh
import { ALFA, BETA, check, psql, idDe, hoy, sesion, crearNovedad, terminar } from './bit-38-e2e-comun.mjs';

const sinError = "!!document.querySelector('#rodeo-content') && !document.querySelector('#rodeo-content .rodeo-error:not(:empty)')";
const listo = "document.getElementById('rodeo-content').innerText.trim().length>20";

async function abre(s, nombre, hash, contiene) {
  await s.ir(hash, listo);
  const t = await s.texto();
  check(nombre, await s.ev(sinError) && (!contiene || t.includes(contiene)), t.slice(0, 250));
}

async function trasladar(s, id) {
  await s.ir(`#animales/ver/${id}`, "!!document.getElementById('rodeo-trasladar-paciente')");
  await s.ev(`(()=>{document.getElementById('rodeo-traslado-destino').value='${BETA}';document.getElementById('rodeo-trasladar-paciente').click();return true})()`);
  await s.waitFor("/Paciente trasladado/.test(document.getElementById('rodeo-content').innerText)");
}

async function recorrido(s, fase, paciente, descripcion) {
  const id = idDe(paciente);
  await abre(s, `${fase}: listado de Pacientes`, '#animales', paciente);
  await abre(s, `${fase}: ficha de Paciente`, `#animales/ver/${id}`, paciente);
  check(`${fase}: se está sirviendo el frontend anterior`, !(await s.texto()).includes('Estado operativo'));
  const robo = await crearNovedad(s, 'robo', descripcion, [paciente]);
  check(`${fase}: alta de Novedad de Robo`, robo.length === 36, robo);
  await abre(s, `${fase}: listado de Novedades`, '#novedades', descripcion);
  await abre(s, `${fase}: detalle de Novedad`, `#novedades/ver/${robo}`, paciente);
  await s.ir(`#novedades/editar/${robo}`, "!!document.getElementById('form-novedad')");
  await s.ev("(()=>{document.querySelector('textarea[name=descripcion]').value+=' editada';document.getElementById('form-novedad').requestSubmit();return true})()");
  await s.waitFor("location.hash==='#novedades'");
  check(`${fase}: edición de Novedad`, psql(`select descripcion from public.novedades_establecimiento where id='${robo}'`).endsWith('editada'));
  await s.ir(`#informes/robo/${robo}`, "document.getElementById('rodeo-content').innerText.length>40");
  const informe = await s.texto();
  check(`${fase}: informe de Robo abre`, /robo|sustracci/i.test(informe) && !/No se pudo|Error al/i.test(informe), informe.slice(0, 200));
  return robo;
}

try {
  let s = await sesion('profesional@lab.invalid');
  await recorrido(s, 'sin estados', 'E2E38 01', 'Compat E2E38 ventana');
  await s.ir('#catastro', "!!document.getElementById('catastro-form')");
  await s.ev("(()=>{const i=document.getElementById('cat-numero-id');i.value='E2E38-CAT';i.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('catastro-form').requestSubmit();return true})()");
  await s.waitFor("/✓ Guardado/.test(document.getElementById('catastro-submit')?.textContent) || document.getElementById('catastro-error')?.textContent");
  check('sin estados: alta de Catastro', await s.ev("document.getElementById('catastro-error').textContent") === '');
  check('sin estados: sin errores de API', s.errores.length === 0, s.errores.join(' | '));
  check('sin estados: el frontend anterior no crea estados', psql('select count(*) from public.paciente_estado') === '0');
  await s.cerrar();

  s = await sesion('admin@lab.invalid');
  await s.cambiarEstablecimiento(ALFA);
  await trasladar(s, idDe('E2E38 02'));
  check('sin estados: traslado', psql("select establecimiento_actual_id from public.animales where nombre='E2E38 02'") === BETA);
  check('sin estados: traslado sin errores de API', s.errores.length === 0, s.errores.join(' | '));
  await s.cerrar();

  // Reversa de frontend con estados ya confirmados (se crean por API).
  const p3 = idDe('E2E38 03');
  s = await sesion('profesional@lab.invalid');
  const robo = await crearNovedad(s, 'robo', 'Compat E2E38 con estado', ['E2E38 03']);
  const r = await s.rpc('bit38_confirmar_evento', { p_novedad_id: robo, p_establecimiento_id: ALFA, p_animales: [p3], p_versiones: [0], p_fecha_efectiva: hoy, p_motivo: 'Estado sintético para reversa' });
  check('con estados: estado sintético confirmado', r === 'ok', r);
  const foto = () => psql('select md5(coalesce(string_agg(e::text,$$|$$ order by e.animal_id),$$$$))||(select count(*) from public.paciente_estado_historial) from public.paciente_estado e');
  const antes = foto();
  await recorrido(s, 'con estados', 'E2E38 03', 'Compat E2E38 reversa');
  check('con estados: sin errores de API', s.errores.length === 0, s.errores.join(' | '));
  await s.cerrar();

  s = await sesion('admin@lab.invalid');
  await s.cambiarEstablecimiento(ALFA);
  await trasladar(s, p3);
  check('con estados: traslado de un Paciente con estado', psql(`select establecimiento_actual_id from public.animales where id='${p3}'`) === BETA);
  check('con estados: el frontend anterior no altera estados ni historial', foto() === antes);
  check('con estados: traslado sin errores de API', s.errores.length === 0, s.errores.join(' | '));
  await s.cerrar();
} catch (e) {
  check('excepción no esperada', false, e.message);
}
terminar();
