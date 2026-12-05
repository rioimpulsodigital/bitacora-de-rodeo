// BIT-38 — Prueba de interfaz en navegador (Edge headless, 390x844) contra el RiO Local Lab.
// Solo local y datos ficticios. Ejecutar con rodeo/tests/bit-38-e2e-lab.sh, que prepara y revierte el Laboratorio.
import { ALFA, BETA, PROF, check, sleep, psql, idDe, hoy, sesion, crearNovedad, terminar } from './bit-38-e2e-comun.mjs';

async function confirmarEnNovedad(s, nid, ids, motivo) {
  await s.ir(`#novedades/ver/${nid}`, "!!document.querySelector('#rodeo-confirmar-evento')");
  await s.ev(`(()=>{const f=document.getElementById('rodeo-confirmar-evento');${JSON.stringify(ids)}.forEach(i=>{f.querySelector('input[value="'+i+'"]').checked=true});f.motivo.value=${JSON.stringify(motivo)};window.__form=f;f.requestSubmit();return true})()`);
  await s.waitFor("window.__form && !window.__form.isConnected && !document.querySelector('#rodeo-content .rodeo-loading')");
  await sleep(300);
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
  check('Novedad en Papelera: el estado no cambia y la ficha advierte', t.includes('Robado') && t.includes('ya no lo respalda'), t);
  await s.foto('04-aviso-papelera');
  psql(`update public.novedades_establecimiento set deleted_at=null where id='${robo}'`);
  await s.ficha(p2);
  check('Novedad restaurada: sin advertencia', !(await s.texto()).includes('ya no lo respalda'));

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
  check('destino: sin historial, motivo, autor ni Novedad de origen', t.includes('Cambios de estado (0)') && t.includes('Novedades (0)') && !t.includes('MOTIVO-PRIVADO-E2E38') && !t.includes('Robo E2E38') && !t.includes('Alfa') && !t.includes('ya no lo respalda') && await s.ev("!document.querySelector('a[href^=\"#novedades/ver/\"]')"), t);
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

  // ── BIT-38-03: Robado hallado fallecido, confirmado directo desde la Novedad
  const p5 = idDe('E2E38 05'), p6 = idDe('E2E38 06');
  await s.lista();
  check('03 inicio: conteos de origen', await s.resumen() === '19/0/0/2/21', await s.resumen());
  const r5 = await crearNovedad(s, 'robo', 'Robo E2E38 quinto', ['E2E38 05']);
  await confirmarEnNovedad(s, r5, [p5], 'Faltante comprobado');
  await s.ir(`#novedades/ver/${r5}`, "!!document.querySelector('.rodeo-ficha-campo')");
  check('un Robado no se ofrece para un nuevo Robo', await s.ev("!document.getElementById('rodeo-confirmar-evento')"));
  const d5 = await crearNovedad(s, 'fallecimiento', 'Hallazgo E2E38 quinto', ['E2E38 05']);
  await s.lista();
  check('guardar el Fallecimiento de un Robado no cambia el estado', await s.resumen() === '18/1/0/2/21', await s.resumen());
  await s.ir(`#novedades/ver/${d5}`, "!!document.querySelector('#rodeo-confirmar-evento')");
  check('Fallecimiento ofrece al Robado, identificado como tal', /E2E38 05[^\n]*Robado/.test(await s.ev("document.querySelector('#rodeo-confirmar-evento fieldset').innerText")), await s.texto());
  await s.sinDesborde('confirmar Fallecimiento de un Robado');
  await s.foto('06-confirmar-fallecimiento-robado');
  await confirmarEnNovedad(s, d5, [p5], 'Hallado sin vida');
  await s.lista();
  check('Robado hallado fallecido: sale de robados y de presentes', await s.resumen() === '18/0/1/2/21', await s.resumen());
  await s.ficha(p5);
  t = await s.texto();
  check('ficha: Fallecido sin presencia actual, Robo conservado en el historial',
    t.includes('Presencia: no_determinada') && t.includes('Cambios de estado (3)') && /Robado\s*→\s*Fallecido/.test(t) && t.includes('Novedades (2)') && !t.includes('ya no lo respalda'), t);
  check('sin retorno ficticio en el historial ni ofrecido',
    psql(`select count(*) from public.paciente_estado_historial where animal_id='${p5}' and accion='confirmar_retorno'`) === '0'
    && await s.ev("!document.querySelector('option[value=\"confirmar_retorno\"]')"));
  await s.foto('07-ficha-fallecido-tras-robo');
  await s.ir(`#novedades/ver/${r5}`, "!!document.querySelector('.rodeo-ficha-campo')");
  check('un Fallecido no se ofrece para Robo', await s.ev("!document.getElementById('rodeo-confirmar-evento')"));

  const r6 = await crearNovedad(s, 'robo', 'Robo E2E38 sexto', ['E2E38 06']);
  await confirmarEnNovedad(s, r6, [p6], 'Faltante comprobado');
  const d6 = await crearNovedad(s, 'fallecimiento', 'Hallazgo E2E38 sexto', ['E2E38 06']);
  await s.cerrar();

  // ── ASISTENTE_VETERINARIO por interfaz (el Laboratorio no trae uno: se cambia temporalmente el rol del operador)
  const rolOperador = (rol) => psql(`update public.perfiles set rol='${rol}' where nombre='Operador Ficticio'`);
  rolOperador('ASISTENTE_VETERINARIO');
  try {
    s = await sesion('operador@lab.invalid');
    await s.ficha(p6);
    check('asistente: ve el estado y no tiene formulario', (await s.texto()).includes('Robado') && await s.ev("!document.getElementById('rodeo-estado-form')"), await s.texto());
    await s.ir(`#novedades/ver/${d6}`, "!!document.querySelector('.rodeo-ficha-campo')");
    check('asistente: sin confirmación desde la Novedad', await s.ev("!document.getElementById('rodeo-confirmar-evento')"));
    const no = await s.rpc('bit38_confirmar_evento', { p_novedad_id: d6, p_establecimiento_id: ALFA, p_animales: [p6], p_versiones: [2], p_fecha_efectiva: hoy, p_motivo: 'Intento sin permiso' });
    check('asistente: la base rechaza la confirmación', no.startsWith('42501'), no);
    await s.cerrar();
  } finally {
    rolOperador('OPERADOR_CAMPO');
  }

  // ── BIT-38-03: la Novedad que sustenta el estado cambia a un tipo incompatible
  s = await sesion('profesional@lab.invalid');
  await s.ficha(p6);
  check('tipo compatible: sin advertencia', !(await s.texto()).includes('ya no lo respalda'));
  const cambiarTipo = async (nid, tipo) => {
    await s.ir(`#novedades/editar/${nid}`, "!!document.getElementById('form-novedad')");
    await s.ev(`(()=>{const t=document.getElementById('novedad-tipo');t.value='${tipo}';t.dispatchEvent(new Event('change'));document.getElementById('form-novedad').requestSubmit();return true})()`);
    await s.waitFor("location.hash==='#novedades'");
  };
  await cambiarTipo(r6, 'otro');
  check('edición de tipo conserva el vínculo con el Paciente',
    psql(`select n.tipo||'/'||(select count(*) from public.novedades_animales v where v.novedad_id=n.id and v.animal_id='${p6}') from public.novedades_establecimiento n where n.id='${r6}'`) === 'otro/1');
  await s.ficha(p6);
  t = await s.texto();
  check('tipo incompatible: la ficha advierte y el estado no cambia', t.includes('ya no lo respalda') && /Estado operativo\s*Robado/.test(t) && t.includes('Cambios de estado (2)'), t);
  check('tipo incompatible: rectificación explícita disponible', await s.ev("!!document.querySelector('option[value=\"rectificar\"]')"));
  await s.sinDesborde('ficha con advertencia');
  await s.foto('08-aviso-tipo-incompatible');
  await cambiarTipo(r6, 'robo');
  await s.ficha(p6);
  check('tipo restituido: sin advertencia', !(await s.texto()).includes('ya no lo respalda'));
  await cambiarTipo(r6, 'otro');
  await s.ficha(p6);
  await cambiarEnFicha(s, 'rectificar', 'Robo cargado por error', 'vivo|presente');
  t = await s.texto();
  check('rectificación explícita resuelve la advertencia', t.includes('Rectificación') && !t.includes('ya no lo respalda'), t);
  await s.lista();
  check('03 conteos finales', await s.resumen() === '18/0/1/2/21', await s.resumen());

  // ── BIT-38-04: rectificar un Fallecimiento confirmado por error
  await s.ficha(p5);
  const opcionRobado = "document.querySelector('option[value$=\\\"|robado\\\"]')";
  check('Fallecido que estaba Robado: ofrece volver a Robado al rectificar', await s.ev(`!!${opcionRobado}`), await s.texto());
  await s.ev("(()=>{const f=document.getElementById('rodeo-estado-form');f.accion.value='rectificar';f.accion.dispatchEvent(new Event('change'));f.rectificacion.value='vivo|robado';f.rectificacion.dispatchEvent(new Event('change'));return true})()");
  check('la fecha mínima es la del Fallecimiento rectificado', await s.ev("document.querySelector('#rodeo-estado-form input[name=fecha]').min") === hoy);
  await s.sinDesborde('rectificación a Robado');
  await s.foto('09-rectificar-a-robado');
  await cambiarEnFicha(s, 'rectificar', 'Fallecimiento confirmado por error', 'vivo|robado');
  t = await s.texto();
  check('vuelve a Robado con traza de rectificación y sin retorno ficticio',
    /Estado operativo\s*Robado/.test(t) && t.includes('Último cambio confirmado: Rectificación') && t.includes('Cambios de estado (4)') && t.includes('Novedades (2)')
    && psql(`select string_agg(accion,',' order by version) from public.paciente_estado_historial where animal_id='${p5}'`) === 'verificar_presencia,confirmar_robo,confirmar_fallecimiento,rectificar', t);
  check('ya Robado no ofrece volver a Robado', await s.ev(`!${opcionRobado}`));
  await s.lista();
  check('rectificado: vuelve a contar robado, no presente', await s.resumen() === '18/1/0/2/21', await s.resumen());
  const p4 = idDe('E2E38 04');
  const d4 = await crearNovedad(s, 'fallecimiento', 'Fallecimiento E2E38 cuarto', ['E2E38 04']);
  await confirmarEnNovedad(s, d4, [p4], 'Comprobado');
  await s.ficha(p4);
  check('Fallecido que estaba presente: no ofrece volver a Robado', await s.ev(`!!document.querySelector('option[value="rectificar"]') && !${opcionRobado}`));
  const sinAntecedente = await s.rpc('bit38_cambiar_estado', { p_animal_id: p4, p_establecimiento_id: ALFA, p_accion: 'rectificar', p_nuevo_vital: 'vivo', p_nueva_presencia: 'robado', p_novedad_id: null, p_fecha_efectiva: hoy, p_motivo: 'Sin antecedente', p_version_esperada: 2 });
  check('la base rechaza Robado sin antecedente', sinAntecedente.startsWith('22023'), sinAntecedente);
  await s.lista();
  check('04 conteos finales', await s.resumen() === '17/1/1/2/21', await s.resumen());
  await s.cerrar();
} catch (e) {
  check('excepción no esperada', false, e.message);
}
terminar();
