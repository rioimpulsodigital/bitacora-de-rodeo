// BIT-72 — Pruebas del modelo, la maquetación A4, el PDF real (jsPDF incluido en el repo),
// la vista previa, las fotos, los permisos y la no persistencia. Datos ficticios.
// Uso: node --test rodeo/tests/bit-72-informe.test.mjs   (pdftotext opcional para el texto del PDF)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { construirModelo, datosIniciales, validarDatos, motivoNoElegible, firmaOrigen, limpiarTexto, nombreArchivo, descripcionSugerida } from '../js/modules/informes/robo/modelo.js';
import { maquetar, PAGINA, FOTO, altoLinea } from '../js/modules/informes/robo/maquetacion.js';
import { crearMedidor, generarPDF } from '../js/modules/informes/robo/pdf.js';
import { paginaSVG } from '../js/modules/informes/robo/vista-previa.js';
import { cargarFotos, dimensionesReducidas } from '../js/modules/informes/robo/fotos.js';
import { puedeGenerarInformeFormal } from '../js/services/permisos.js';

const require = createRequire(import.meta.url);
const { jsPDF } = require('../vendor/jspdf/jspdf.umd.min.js');
const medir = crearMedidor(jsPDF);
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const raiz = fileURLToPath(new URL('..', import.meta.url));
const EMISION = { id: 'abcdef12-3456-4789-8abc-def012345678', fecha: '2026-12-02' };

const animal = (i, extra = {}) => ({ id: `a${i}`, nombre: `Caballo ${i}`, numero_identificacion: `FD-${100 + i}`, especie: 'equino', sexo: i % 2 ? 'macho' : 'hembra', pelaje: 'alazán', edad_aproximada_anios: 6, foto_path: `est/a${i}.jpg`, ...extra });
const robo = (n, extra = {}) => ({
  id: 'n1', fecha: '2026-11-10', hora: '03:15:00', tipo: 'robo', establecimiento_id: 'e1', updated_at: null,
  descripcion: 'Durante la madrugada se constató el faltante de animales en el potrero norte.',
  novedades_animales: Array.from({ length: n }, (_, i) => ({ orden: i + 1, animal_id: `a${i + 1}`, animales: animal(i + 1) })),
  ...extra,
});
const completos = (nov) => {
  const d = datosIniciales(nov);
  Object.assign(d.denunciante, { nombre: 'Persona Ficticia', vinculo: 'Presidencia de la fundación' });
  d.firmanteId = 'p1';
  return d;
};
const fotosOk = (n) => new Map(Array.from({ length: n }, (_, i) => [`a${i + 1}`, { estado: 'ok', ancho: 900, alto: i % 3 === 0 ? 1200 : 600 }]));
const imagenes = (n) => new Map(Array.from({ length: n }, (_, i) => [`a${i + 1}`, { dataUrl: JPEG }]));
const armar = (n, { nov = robo(n), datos, fotos = fotosOk(n), emision = EMISION } = {}) => {
  const modelo = construirModelo({ novedad: nov, establecimientoNombre: 'Fundación Ficticia', datos: datos ?? completos(nov), firmante: { nombre: 'Dra. Ficticia' }, fotos, emision, hoy: '2026-12-02' });
  return { modelo, ...maquetar(modelo, medir) };
};
const textos = (paginas) => paginas.flat().filter((o) => o.tipo === 'texto').map((o) => o.texto);
const todoTexto = (paginas) => textos(paginas).join(' ').replace(/\s+/g, ' ');

test('elegibilidad: Robo con todos sus vínculos; nunca degrada al espejo animal_id', () => {
  assert.equal(motivoNoElegible(robo(2)), null);
  assert.match(motivoNoElegible(null), /Papelera/);
  assert.match(motivoNoElegible(robo(2, { tipo: 'fallecimiento' })), /Robo/);
  assert.match(motivoNoElegible(robo(0, { animal_id: 'a1', animales: animal(1) })), /no tiene Pacientes/);
  const oculto = robo(2); oculto.novedades_animales[1].animales = null;
  assert.match(motivoNoElegible(oculto), /no tenés acceso/);
  const bovino = robo(2); bovino.novedades_animales[0].animales.especie = 'bovino';
  assert.match(motivoNoElegible(bovino), /otra especie/);
  const sinEspecie = robo(2); sinEspecie.novedades_animales[0].animales.especie = null;
  assert.equal(motivoNoElegible(sinEspecie), null);
});

test('datos: denunciante obligatorio solo nombre y vínculo; DNI y resto opcionales', () => {
  const vacio = validarDatos(datosIniciales(robo(1)));
  assert.deepEqual(Object.keys(vacio).sort(), ['firmanteId', 'nombre', 'vinculo']);
  assert.deepEqual(validarDatos(completos(robo(1))), {});
  const largo = completos(robo(1)); largo.denunciante.dni = '9'.repeat(40); largo.descripciones.a1 = 'x'.repeat(401);
  assert.deepEqual(Object.keys(validarDatos(largo)).sort(), ['descripcion:a1', 'dni']);
  assert.deepEqual(Object.keys(datosIniciales(robo(1)).denunciante).sort(), ['dependencia', 'dni', 'nombre', 'numeroDenuncia', 'telefono', 'vinculo']);
});

test('descripción visual: solo sexo y pelaje registrados', () => {
  assert.equal(descripcionSugerida({ sexo: 'hembra', pelaje: 'zaino', notas: 'dato interno' }), 'Hembra, pelaje zaino');
  assert.equal(descripcionSugerida({ nombre: 'X', notas: 'dato interno' }), '');
});

test('modelo: todos los Pacientes en orden, faltantes explícitos y sin datos de Tutor ni domicilio', () => {
  const nov = robo(3, { hora: null });
  nov.novedades_animales.reverse();
  Object.assign(nov.novedades_animales[0].animales, { notas: 'NOTA-INTERNA', personas: { nombre: 'TUTOR-X', telefono: '111' } });
  const { modelo, paginas } = armar(3, { nov, fotos: new Map([['a1', { estado: 'ok', ancho: 10, alto: 10 }], ['a2', { estado: 'sin_foto' }], ['a3', { estado: 'no_disponible' }]]) });
  assert.deepEqual(modelo.equinos.map((e) => e.animalId), ['a1', 'a2', 'a3']);
  assert.equal(modelo.cantidad, 3);
  assert.equal(modelo.fotosIncorporadas, 1);
  const t = todoTexto(paginas);
  assert.match(t, /Fotografías incorporadas a este informe: 1 de 3\./);
  assert.match(t, /Sin fotografía registrada: equino 2\./);
  assert.match(t, /no pudo incorporarse: equino 3\./);
  assert.match(t, /Hora del hecho: No informada/);
  assert.match(t, /Lugar del hecho: No informado/);
  assert.match(t, /DNI: No informado/);
  assert.match(t, /Fecha del hecho: 10\/11\/2026/);
  assert.match(t, /Fecha de emisión: 02\/12\/2026/);
  assert.doesNotMatch(t, /NOTA-INTERNA|TUTOR-X|[Dd]omicilio|Matrícula/);
});

test('redacción: no afirma denuncia presentada, separa denunciante y firmante y no simula firma', () => {
  const { modelo, paginas } = armar(2);
  assert.equal(modelo.solicitud, 'Se solicita recibir este informe como documentación complementaria de la denuncia policial por sustracción de 2 equinos, investigar el hecho y disponer las diligencias pertinentes para procurar su identificación, localización y recuperación.');
  const t = todoTexto(paginas);
  assert.match(t, /Responsable de realizar la denuncia .*no acredita que haya sido presentada/);
  assert.match(t, /06 Responsable del informe Profesional responsable: Dra\. Ficticia/);
  assert.match(t, /Firma Aclaración Fecha/);
  assert.doesNotMatch(t, /denuncia (fue |ya )?(presentada|radicada)(?! )/);
  assert.match(armar(1).modelo.solicitud, /sustracción de 1 equino,/);
  const d = completos(robo(1)); d.matricula = 'MP-0000'; d.denunciante.dni = '00.000.000';
  const con = todoTexto(armar(1, { datos: d }).paginas);
  assert.match(con, /Matrícula: MP-0000/);
  assert.match(con, /DNI: 00\.000\.000/);
});

test('vista previa y emitido comparten maquetación; cambia solo la identificación', () => {
  const previa = armar(4, { emision: null });
  const final = armar(4);
  assert.equal(previa.paginas.length, final.paginas.length);
  const quitar = (p) => textos(p).filter((x) => !/^(Vista previa sin|Emisión )/.test(x));
  assert.deepEqual(quitar(previa.paginas), quitar(final.paginas));
  assert.deepEqual(previa.tarjetas, final.tarjetas);
  assert.match(todoTexto(final.paginas), /Emisión abcdef12 · formato robo-1/);
  assert.equal(nombreArchivo(robo(1), EMISION), 'informe-sustraccion-equinos-2026-11-10-abcdef12.pdf');
});

function revisarGeometria(r, n, conFoto = n) {
  assert.equal(r.tarjetas.length, n);
  assert.deepEqual(r.tarjetas.map((t) => t.numero), Array.from({ length: n }, (_, i) => i + 1));
  for (const t of r.tarjetas) assert.ok(t.y >= PAGINA.margen && t.y + t.alto <= PAGINA.alto - 19.9, `tarjeta ${t.numero} se corta`);
  for (let i = 1; i < r.tarjetas.length; i++) {
    const a = r.tarjetas[i - 1]; const b = r.tarjetas[i];
    assert.ok(b.pagina > a.pagina || b.y >= a.y + a.alto, 'tarjetas superpuestas');
  }
  const imgs = r.paginas.flatMap((ops, p) => ops.filter((o) => o.tipo === 'imagen').map((o) => ({ ...o, pagina: p + 1 })));
  assert.equal(imgs.length, conFoto);
  for (const img of imgs) {
    const t = r.tarjetas.find((x) => `a${x.numero}` === img.ref);
    assert.equal(img.pagina, t.pagina, 'foto separada de su tarjeta');
    assert.ok(img.y >= t.y && img.y + img.h <= t.y + t.alto + 0.01);
    assert.ok(img.w <= FOTO.ancho + 0.01 && img.h <= FOTO.alto + 0.01);
  }
  r.paginas.forEach((ops, i) => {
    assert.ok(textos([ops]).includes(`Página ${i + 1} de ${r.paginas.length}`));
    for (const o of ops.filter((x) => x.tipo === 'texto')) {
      assert.ok(o.x >= PAGINA.margen - 0.01 && o.x + o.ancho <= PAGINA.ancho - PAGINA.margen + 0.05, `texto fuera del ancho: ${o.texto}`);
      assert.ok(o.y > 0 && o.y <= PAGINA.alto - 9, `texto fuera de la hoja: ${o.texto}`);
    }
  });
}

for (const n of [1, 2, 6, 12, 100]) {
  test(`paginación A4 con ${n} Pacientes: tarjetas y fotos enteras, numeración correcta`, () => {
    const r = armar(n);
    revisarGeometria(r, n);
    assert.ok(r.paginas.length <= Math.ceil(n / 2) + 3, `demasiadas páginas: ${r.paginas.length}`);
  });
}

test('fotos faltantes y proporciones extremas conservan la maquetación', () => {
  const fotos = new Map([['a1', { estado: 'sin_foto' }], ['a2', { estado: 'ok', ancho: 2000, alto: 100 }], ['a3', { estado: 'ok', ancho: 100, alto: 2000 }], ['a4', { estado: 'no_disponible' }]]);
  const r = armar(6, { fotos: new Map([...fotosOk(6), ...fotos]) });
  revisarGeometria(r, 6, 4);
  assert.match(todoTexto(r.paginas), /Sin fotografía registrada Equino|Sin fotografía registrada/);
  assert.match(todoTexto(r.paginas), /Fotografía no disponible/);
});

test('textos largos: el hecho fluye entre páginas sin perder contenido; palabras y nombres desmesurados no desbordan', () => {
  const marcas = Array.from({ length: 900 }, (_, i) => `marca${i}`).join(' ');
  const nov = robo(3, { descripcion: `${marcas}\n\n${'Z'.repeat(400)}` });
  const d = completos(nov);
  d.observaciones = 'obs '.repeat(370); d.descripciones.a1 = 'rasgo '.repeat(60); d.lugar = 'L'.repeat(200);
  d.denunciante.vinculo = 'vinculo '.repeat(14);
  const r = armar(3, { nov, datos: d });
  revisarGeometria(r, 3);
  const t = todoTexto(r.paginas);
  assert.ok(t.includes('marca0 ') && t.includes('marca899'));
  assert.equal(textos(r.paginas).join('').split('Z').length - 1 >= 400, true);
  const enorme = robo(2); enorme.novedades_animales[0].animales.nombre = 'Nombre '.repeat(900);
  const f = armar(2, { nov: enorme });
  assert.equal(f.tarjetas[0].fluida, true);
  assert.equal(f.tarjetas.length, 2);
});

test('bloques de responsables enteros en una página', () => {
  for (let largo = 0; largo < 60; largo += 3) {
    const nov = robo(2, { descripcion: 'linea de relleno\n'.repeat(largo + 1) });
    const { paginas } = armar(2, { nov });
    const de = (re) => paginas.findIndex((ops) => ops.some((o) => o.tipo === 'texto' && re.test(o.texto)));
    assert.equal(de(/^Responsable de realizar la denuncia$/), de(/^Número de denuncia:$/));
    assert.equal(de(/^06 {2}Responsable del informe$/), de(/^Aclaración$/));
  }
});

test('texto fuera de WinAnsi se reemplaza y se cuenta; tildes y comillas se conservan', () => {
  const c = { n: 0 };
  assert.equal(limpiarTexto('Ñandú “fino” — año 🐎 Ω', c), 'Ñandú “fino” — año ? ?');
  assert.equal(c.n, 2);
});

test('cambios de origen: la firma detecta edición del hecho, de un Paciente o de su foto', () => {
  const base = firmaOrigen(robo(2), 'F');
  assert.equal(firmaOrigen(robo(2), 'F'), base);
  const a = robo(2); a.novedades_animales[1].animales.foto_path = 'otra.jpg';
  assert.notEqual(firmaOrigen(a, 'F'), base);
  assert.notEqual(firmaOrigen(robo(3), 'F'), base);
  assert.notEqual(firmaOrigen(robo(2, { descripcion: 'otra' }), 'F'), base);
});

for (const n of [1, 6, 100]) {
  test(`PDF real A4 con ${n} Pacientes: mismas páginas que la vista previa y texto legible`, () => {
    const r = armar(n);
    const bytes = Buffer.from(generarPDF(jsPDF, r.paginas, imagenes(n)));
    const crudo = bytes.toString('latin1');
    assert.equal(crudo.slice(0, 5), '%PDF-');
    assert.equal((crudo.match(/\/Type \/Page\b/g) ?? []).length, r.paginas.length);
    assert.match(crudo, /\/MediaBox \[0 0 595\.2\d* 841\.8\d*\]/);
    assert.doesNotMatch(crudo, /Persona Ficticia.*\/Title|\/Subject|\/Keywords/);
    let extraido;
    const dir = mkdtempSync(join(tmpdir(), 'bit72-'));
    try {
      writeFileSync(join(dir, 'i.pdf'), bytes);
      extraido = execFileSync('pdftotext', ['-enc', 'UTF-8', join(dir, 'i.pdf'), '-']).toString('utf8').replace(/\s+/g, ' ');
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    assert.match(extraido, /Informe de sustracción de equinos/);
    assert.match(extraido, /Fundación Ficticia/);
    assert.match(extraido, new RegExp(`Caballo ${n} · ID FD-${100 + n}`));
    assert.match(extraido, new RegExp(`Página ${r.paginas.length} de ${r.paginas.length}`));
    assert.match(extraido, /identificación, localización y/);
  });
}

test('PDF: una foto prevista y ausente detiene la generación (no se finge)', () => {
  const r = armar(2);
  assert.throws(() => generarPDF(jsPDF, r.paginas, imagenes(1)), /fotografía/i);
});

test('vista previa SVG: mismas operaciones, marca de agua y texto escapado', () => {
  const nov = robo(1, { descripcion: '<img src=x onerror=alert(1)> "comillas" & más' });
  const r = armar(1, { nov, emision: null });
  const svg = r.paginas.map((ops, i) => paginaSVG(ops, imagenes(1), { indice: i + 1, total: r.paginas.length })).join('');
  assert.doesNotMatch(svg, /<img/);
  assert.match(svg, /&lt;img src=x/);
  assert.match(svg, /VISTA PREVIA/);
  const ops = r.paginas.flat();
  assert.equal((svg.match(/<text /g) ?? []).length, ops.filter((o) => o.tipo === 'texto').length + r.paginas.length);
  assert.equal((svg.match(/<image /g) ?? []).length, 1);
});

test('fotos: ausentes y fallidas se declaran; nunca detienen el informe', async () => {
  const animales = [animal(1), animal(2, { foto_path: null }), animal(3), animal(4), animal(5)];
  const r = await cargarFotos(animales, async () => ({ 'est/a1.jpg': 'u1', 'est/a3.jpg': 'u3', 'est/a4.jpg': 'u4' }), {
    descargar: async (u) => ({ ok: u !== 'u3', blob: async () => u }),
    preparar: async (b) => { if (b === 'u4') throw new Error('formato'); return { dataUrl: JPEG, ancho: 3, alto: 2 }; },
  });
  assert.deepEqual([...r.estados].map(([k, v]) => `${k}:${v.estado}`), ['a1:ok', 'a2:sin_foto', 'a3:no_disponible', 'a4:no_disponible', 'a5:no_disponible']);
  assert.deepEqual([...r.imagenes.keys()], ['a1']);
  assert.deepEqual(dimensionesReducidas(4000, 3000), { ancho: 900, alto: 675 });
  assert.deepEqual(dimensionesReducidas(300, 200), { ancho: 300, alto: 200 });
});

test('permisos: solo ADMINISTRADOR y PROFESIONAL activos', () => {
  for (const [rol, activo, esperado] of [['ADMINISTRADOR', true, true], ['PROFESIONAL', true, true], ['OPERADOR_CAMPO', true, false], ['ASISTENTE_VETERINARIO', true, false], ['PROFESIONAL', false, false], ['ADMINISTRADOR', undefined, false], ['anon', true, false]]) {
    assert.equal(puedeGenerarInformeFormal({ rol, activo }), esperado, rol);
  }
  assert.equal(puedeGenerarInformeFormal(null), false);
});

test('no persistencia: el módulo no usa almacenamiento, consola, URL, WhatsApp ni destinos externos', () => {
  const dir = join(raiz, 'js/modules/informes/robo');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const codigo = readFileSync(join(dir, f), 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(codigo, /localStorage|sessionStorage|indexedDB|document\.cookie|console\.|sendBeacon|whatsapp|wa\.me|https?:\/\/|\.upload\(|history\.(push|replace)State/i, f);
  }
  const servicios = readFileSync(join(dir, 'services.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(servicios, /denunciante\s*[:,]|\.insert\(|\.update\(/);
  const parametros = [...servicios.matchAll(/\bp_[a-z_]+/g)].map((m) => m[0]);
  assert.deepEqual([...new Set(parametros)].sort(), ['p_animales', 'p_client_request_id', 'p_firmante_id', 'p_novedad_actualizada', 'p_novedad_id', 'p_version_formato']);
});

test('librería PDF incluida: versión 4.2.1 sin modificar', () => {
  const bytes = readFileSync(join(raiz, 'vendor/jspdf/jspdf.umd.min.js'));
  assert.equal(createHash('sha256').update(bytes).digest('hex').slice(0, 7), 'e6551fc');
  assert.equal(jsPDF.version, '4.2.1');
  assert.ok(altoLinea(10) > 4);
});
