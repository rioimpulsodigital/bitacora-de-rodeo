// BIT-72 — Informe de Fallecimiento: modelo, destinatario, causas, maquetación A4, PDF real, vista previa,
// permisos de acceso desde la Novedad, contrato con el servidor y no persistencia. Datos ficticios.
// Uso: node --test rodeo/tests/bit-72-fallecimiento.test.mjs   (pdftotext opcional para el texto del PDF)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { construirModelo, datosIniciales, validarDatos, motivoNoElegible, firmaOrigen, causaDePaciente, nombreArchivo, LIMITES } from '../js/modules/informes/fallecimiento/modelo.js';
import { maquetar, PAGINA, FOTO } from '../js/modules/informes/robo/maquetacion.js';
import { crearMedidor, generarPDF } from '../js/modules/informes/robo/pdf.js';
import { paginaSVG } from '../js/modules/informes/robo/vista-previa.js';
import { diaLocalDe } from '../js/services/fecha-argentina.js';

const require = createRequire(import.meta.url);
const { jsPDF } = require('../vendor/jspdf/jspdf.umd.min.js');
const medir = crearMedidor(jsPDF);
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const raiz = fileURLToPath(new URL('..', import.meta.url));
const EMISION = { id: 'abcdef12-3456-4789-8abc-def012345678', fecha: '2026-12-05' };
const DESTINATARIO = 'Aseguradora Ficticia — Área de Siniestros';

const animal = (i, extra = {}) => ({ id: `a${i}`, nombre: `Paciente ficticio ${i}`, numero_identificacion: `FD-${200 + i}`, especie: i % 4 === 0 ? 'bovino' : 'equino', sexo: i % 2 ? 'macho' : 'hembra', pelaje: 'tordillo', edad_aproximada_anios: 7, foto_path: `est/a${i}.jpg`, ...extra });
const hecho = (n, extra = {}, causas = []) => ({
  id: 'n1', fecha: '2026-11-20', hora: '06:30:00', tipo: 'fallecimiento', establecimiento_id: 'e1', updated_at: null, causa: null,
  descripcion: 'Se constató el fallecimiento durante la recorrida de la mañana.',
  novedades_animales: Array.from({ length: n }, (_, i) => ({ orden: i + 1, animal_id: `a${i + 1}`, causa: causas[i] ?? null, animales: animal(i + 1) })),
  ...extra,
});
const completos = (nov) => Object.assign(datosIniciales(nov), { destinatario: DESTINATARIO, firmanteId: 'p1' });
const fotosOk = (n) => new Map(Array.from({ length: n }, (_, i) => [`a${i + 1}`, { estado: 'ok', ancho: 900, alto: i % 3 === 0 ? 1200 : 600 }]));
const imagenes = (n) => new Map(Array.from({ length: n }, (_, i) => [`a${i + 1}`, { dataUrl: JPEG }]));
const armar = (n, { nov = hecho(n), datos, fotos = fotosOk(n), emision = EMISION, hoy = '2026-12-05' } = {}) => {
  const modelo = construirModelo({ novedad: nov, establecimientoNombre: 'Fundación Ficticia', datos: datos ?? completos(nov), firmante: { nombre: 'Dra. Ficticia' }, fotos, emision, hoy });
  return { modelo, ...maquetar(modelo, medir) };
};
const textos = (paginas) => paginas.flat().filter((o) => o.tipo === 'texto').map((o) => o.texto);
const todoTexto = (paginas) => textos(paginas).join(' ').replace(/\s+/g, ' ');

test('elegibilidad: solo Fallecimiento con todos sus vínculos accesibles, de cualquier especie', () => {
  assert.equal(motivoNoElegible(hecho(5)), null);
  assert.match(motivoNoElegible(null), /Papelera/);
  assert.match(motivoNoElegible(hecho(2, { tipo: 'robo' })), /Fallecimiento/);
  assert.match(motivoNoElegible(hecho(0, { animal_id: 'a1', animales: animal(1) })), /no tiene Pacientes/);
  const oculto = hecho(2); oculto.novedades_animales[1].animales = null;
  assert.match(motivoNoElegible(oculto), /no tenés acceso/);
});

test('destinatario y firmante obligatorios; vacío, espacios e invisibles se rechazan', () => {
  const vacio = datosIniciales(hecho(1));
  assert.equal(vacio.destinatario, '');
  assert.deepEqual(Object.keys(validarDatos(vacio)).sort(), ['destinatario', 'firmanteId']);
  for (const d of ['   ', '\t\n ', '  ', '​​', ' ⁠ ﻿ ']) {
    assert.ok(validarDatos({ ...completos(hecho(1)), destinatario: d }).destinatario, JSON.stringify(d));
  }
  assert.deepEqual(validarDatos(completos(hecho(1))), {});
  const largo = completos(hecho(1));
  largo.destinatario = 'x'.repeat(LIMITES.destinatario + 1); largo.antecedentes = 'x'.repeat(LIMITES.antecedentes + 1); largo.descripciones.a1 = 'x'.repeat(401);
  assert.deepEqual(Object.keys(validarDatos(largo)).sort(), ['antecedentes', 'descripcion:a1', 'destinatario']);
});

test('causas: sin registro se declara; con un Paciente vale la del hecho; con varios no se atribuye a cada uno', () => {
  const v = (causa) => ({ causa });
  assert.equal(causaDePaciente(v(null), { causa: null }, 1), 'No informada');
  assert.equal(causaDePaciente(v(null), { causa: 'Causa del hecho' }, 1), 'Causa del hecho');
  assert.equal(causaDePaciente(v('  '), { causa: 'Causa del hecho' }, 2), 'Sin causa individual registrada');
  assert.equal(causaDePaciente(v('Propia'), { causa: 'Causa del hecho' }, 2), 'Propia');

  const sin = armar(1);
  assert.match(todoTexto(sin.paginas), /Causa registrada para el hecho No informada\./);
  assert.match(todoTexto(sin.paginas), /Causa: No informada/);

  const varios = armar(3, { nov: hecho(3, { causa: 'Descarga eléctrica' }, ['Traumatismo']) });
  assert.deepEqual(varios.modelo.equinos.map((f) => f.campos.at(-1)[1]), ['Traumatismo', 'Sin causa individual registrada', 'Sin causa individual registrada']);
  const t = todoTexto(varios.paginas);
  assert.equal(t.split('Descarga eléctrica').length - 1, 1);
  assert.match(t, /no se atribuye individualmente a cada Paciente/);
  assert.doesNotMatch(todoTexto(armar(1, { nov: hecho(1, { causa: 'Descarga eléctrica' }) }).paginas), /no se atribuye individualmente/);
});

test('documento: destinatario visible, todos los Pacientes, ausencias explícitas y sin texto policial ni datos de Tutor', () => {
  const nov = hecho(4, { hora: null });
  nov.novedades_animales.reverse();
  Object.assign(nov.novedades_animales[0].animales, { nombre: null, numero_identificacion: null, especie: null, pelaje: null, edad_aproximada_anios: null, notas: 'NOTA-INTERNA', personas: { nombre: 'TUTOR-X', telefono: '111' } });
  const { modelo, paginas } = armar(4, { nov, fotos: new Map([['a1', { estado: 'ok', ancho: 10, alto: 10 }], ['a2', { estado: 'sin_foto' }], ['a3', { estado: 'no_disponible' }], ['a4', { estado: 'sin_foto' }]]) });
  assert.deepEqual(modelo.equinos.map((e) => e.animalId), ['a1', 'a2', 'a3', 'a4']);
  const t = todoTexto(paginas);
  assert.match(t, /Informe de fallecimiento/);
  assert.match(t, /Destinatario: Aseguradora Ficticia — Área de Siniestros/);
  assert.match(t, /fallecimiento de 4 Pacientes/);
  assert.match(t, /Fecha del hecho: 20\/11\/2026/);
  assert.match(t, /Hora del hecho: No informada/);
  assert.match(t, /Lugar del hecho: No informado/);
  assert.match(t, /No constituye un certificado de necropsia/);
  assert.match(t, /Fotografías incorporadas a este informe: 1 de 4\./);
  assert.match(t, /Sin fotografía registrada: Paciente 2, Paciente 4\.|Sin fotografía registrada: [^.]*2[^.]*4\./);
  assert.match(t, /Sin observaciones consignadas\./);
  assert.match(t, /Profesional responsable: Dra\. Ficticia/);
  assert.match(t, /Firma Aclaración Fecha/);
  assert.doesNotMatch(t, /policial|denuncia|sustracción|robo|equino\(s\)|TUTOR-X|NOTA-INTERNA|Matrícula|Antecedentes complementarios|undefined|null/i);
});

test('complementos: lugar, antecedentes, observaciones, descripción y matrícula aparecen solo en el documento', () => {
  const d = completos(hecho(1));
  Object.assign(d, { lugar: 'Potrero norte', antecedentes: 'Antecedente ficticio: decaimiento previo.', observaciones: 'Observación ficticia.', matricula: 'MP-0000' });
  d.descripciones.a1 = 'Lucero en la frente';
  const t = todoTexto(armar(1, { datos: d }).paginas);
  for (const x of [/Lugar del hecho: Potrero norte/, /Antecedentes complementarios Antecedente ficticio/, /Observación ficticia\./, /Descripción visual: Lucero en la frente/, /Matrícula: MP-0000/]) assert.match(t, x);
});

test('fechas: hecho y emisión separadas; la emisión usa el día civil de Argentina', () => {
  assert.equal(diaLocalDe('2026-12-06T01:30:00Z'), '2026-12-05');
  const r = armar(1, { emision: { ...EMISION, fecha: diaLocalDe('2026-12-06T01:30:00Z') }, hoy: '2026-12-06' });
  assert.equal(r.modelo.fechaEmision, '05/12/2026');
  const t = todoTexto(r.paginas);
  assert.match(t, /05\/12\/2026/);
  assert.match(t, /Fecha del hecho: 20\/11\/2026/);
});

test('vista previa y emitido comparten maquetación; cambia solo la identificación; archivo sin datos personales', () => {
  const previa = armar(3, { emision: null });
  const final = armar(3);
  assert.equal(previa.paginas.length, final.paginas.length);
  const quitar = (p) => textos(p).filter((x) => !/^(Vista previa sin|Emisión )/.test(x));
  assert.deepEqual(quitar(previa.paginas), quitar(final.paginas));
  assert.match(todoTexto(final.paginas), /Emisión abcdef12 · formato fallecimiento-1/);
  assert.equal(nombreArchivo(hecho(1), EMISION), 'informe-fallecimiento-2026-11-20-abcdef12.pdf');
});

function revisarGeometria(r, n, conFoto = n) {
  assert.equal(r.tarjetas.length, n);
  for (const t of r.tarjetas) assert.ok(t.y >= PAGINA.margen && t.y + t.alto <= PAGINA.alto - 19.9, `tarjeta ${t.numero} se corta`);
  for (let i = 1; i < r.tarjetas.length; i++) {
    const a = r.tarjetas[i - 1]; const b = r.tarjetas[i];
    assert.ok(b.pagina > a.pagina || b.y >= a.y + a.alto, 'tarjetas superpuestas');
  }
  const imgs = r.paginas.flatMap((ops, p) => ops.filter((o) => o.tipo === 'imagen').map((o) => ({ ...o, pagina: p + 1 })));
  assert.equal(imgs.length, conFoto);
  for (const img of imgs) {
    const t = r.tarjetas.find((x) => `a${x.numero}` === img.ref);
    assert.equal(img.pagina, t.pagina);
    assert.ok(img.w <= FOTO.ancho + 0.01 && img.h <= FOTO.alto + 0.01 && img.y + img.h <= t.y + t.alto + 0.01);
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
  test(`paginación A4 con ${n} Pacientes y causas individuales`, () => {
    const causas = Array.from({ length: n }, (_, i) => (i % 2 ? `Causa individual ${i + 1}` : null));
    const r = armar(n, { nov: hecho(n, { causa: 'Causa general ficticia' }, causas) });
    revisarGeometria(r, n);
    assert.ok(r.paginas.length <= Math.ceil(n / 2) + 3, `demasiadas páginas: ${r.paginas.length}`);
  });
}

test('textos largos: fluyen entre páginas sin perder contenido y el bloque del responsable queda entero', () => {
  const marcas = Array.from({ length: 900 }, (_, i) => `marca${i}`).join(' ');
  const nov = hecho(3, { descripcion: `${marcas}\n\n${'Z'.repeat(400)}`, causa: 'causa '.repeat(150) }, ['propia '.repeat(60)]);
  const d = completos(nov);
  Object.assign(d, { destinatario: 'D'.repeat(200), lugar: 'L'.repeat(200), antecedentes: 'ant '.repeat(370), observaciones: 'obs '.repeat(370) });
  d.descripciones.a1 = 'rasgo '.repeat(60);
  const r = armar(3, { nov, datos: d });
  revisarGeometria(r, 3);
  const t = todoTexto(r.paginas);
  assert.ok(t.includes('marca0 ') && t.includes('marca899'));
  assert.equal(textos(r.paginas).join('').split('D').length - 1 >= 200, true);
  for (let largo = 0; largo < 60; largo += 3) {
    const { paginas } = armar(2, { nov: hecho(2, { descripcion: 'linea de relleno\n'.repeat(largo + 1) }) });
    const de = (re) => paginas.findIndex((ops) => ops.some((o) => o.tipo === 'texto' && re.test(o.texto)));
    assert.equal(de(/^06 {2}Responsable del informe$/), de(/^Aclaración$/));
  }
});

test('cambios de origen: detecta edición del hecho, de la causa general, de una causa individual y de la foto', () => {
  const base = firmaOrigen(hecho(2), 'F');
  assert.equal(firmaOrigen(hecho(2), 'F'), base);
  assert.notEqual(firmaOrigen(hecho(2, { causa: 'x' }), 'F'), base);
  assert.notEqual(firmaOrigen(hecho(2, {}, [null, 'x']), 'F'), base);
  assert.notEqual(firmaOrigen(hecho(2, { descripcion: 'otra' }), 'F'), base);
  const foto = hecho(2); foto.novedades_animales[0].animales.foto_path = 'otra.jpg';
  assert.notEqual(firmaOrigen(foto, 'F'), base);
});

for (const n of [1, 6, 100]) {
  test(`PDF real A4 con ${n} Pacientes: mismas páginas que la vista previa, destinatario y tildes legibles`, () => {
    const r = armar(n);
    const bytes = Buffer.from(generarPDF(jsPDF, r.paginas, imagenes(n), { titulo: 'Informe de fallecimiento' }));
    const crudo = bytes.toString('latin1');
    assert.equal(crudo.slice(0, 5), '%PDF-');
    assert.equal((crudo.match(/\/Type \/Page\b/g) ?? []).length, r.paginas.length);
    assert.match(crudo, /\/MediaBox \[0 0 595\.2\d* 841\.8\d*\]/);
    assert.doesNotMatch(crudo, /\/Subject|\/Keywords|sustracci/);
    assert.doesNotMatch(crudo.match(/\/Title \([^)]*\)/)?.[0] ?? '', /Aseguradora/);
    let extraido;
    const dir = mkdtempSync(join(tmpdir(), 'bit72f-'));
    try {
      writeFileSync(join(dir, 'i.pdf'), bytes);
      extraido = execFileSync('pdftotext', ['-enc', 'UTF-8', join(dir, 'i.pdf'), '-']).toString('utf8').replace(/\s+/g, ' ');
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    assert.match(extraido, /Informe de fallecimiento/);
    assert.match(extraido, /Aseguradora Ficticia — Área de Siniestros/);
    assert.match(extraido, /Fundación Ficticia/);
    assert.match(extraido, new RegExp(`Paciente ficticio ${n} · ID FD-${200 + n}`));
    assert.match(extraido, new RegExp(`Página ${r.paginas.length} de ${r.paginas.length}`));
    assert.match(extraido, /certificado de necropsia/);
  });
}

test('vista previa SVG: muestra el destinatario con texto escapado', () => {
  const d = { ...completos(hecho(1)), destinatario: '<img src=x onerror=alert(1)> & "Entidad"' };
  const r = armar(1, { datos: d, emision: null });
  const svg = r.paginas.map((ops, i) => paginaSVG(ops, imagenes(1), { indice: i + 1, total: r.paginas.length })).join('');
  assert.doesNotMatch(svg, /<img/);
  assert.match(svg, /&lt;img src=x/);
  assert.match(svg, /VISTA PREVIA/);
});

test('no persistencia: sin almacenamiento, consola, URL ni destinos externos; la RPC no recibe datos del documento', () => {
  for (const carpeta of ['evento', 'fallecimiento']) {
    const dir = join(raiz, 'js/modules/informes', carpeta);
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.js'))) {
      const codigo = readFileSync(join(dir, f), 'utf8').replace(/\/\/.*$/gm, '');
      assert.doesNotMatch(codigo, /localStorage|sessionStorage|indexedDB|document\.cookie|console\.|sendBeacon|whatsapp|wa\.me|https?:\/\/|\.upload\(|\.insert\(|\.update\(|\.upsert\(|history\.(push|replace)State/i, `${carpeta}/${f}`);
    }
  }
  const servicios = readFileSync(join(raiz, 'js/modules/informes/fallecimiento/services.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(servicios, /destinatario|antecedentes|observaciones|matricula/);
  assert.match(servicios, /bit72_registrar_emision_fallecimiento/);
  const parametros = [...servicios.matchAll(/\bp_[a-z_]+/g)].map((m) => m[0]);
  assert.deepEqual([...new Set(parametros)].sort(), ['p_animales', 'p_client_request_id', 'p_firmante_id', 'p_novedad_actualizada', 'p_novedad_id', 'p_version_formato']);
});

test('dos entradas, un solo flujo: Novedades e Informes llevan a la misma ruta', () => {
  const leer = (r) => readFileSync(join(raiz, 'js/modules', r), 'utf8');
  assert.match(leer('informes/index.js'), /#informes\/fallecimiento/);
  for (const f of ['novedades/detail.js', 'novedades/list.js']) assert.match(leer(f), /#informes\/\$\{[^}]*tipo\}\//, f);
  assert.match(leer('informes/fallecimiento/vista.js'), /evento\/flujo\.js/);
  assert.match(leer('informes/robo/vista.js'), /evento\/flujo\.js/);
});
