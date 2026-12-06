import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPages } from './build-pages.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'dist', 'pages-public');
const excludedDirectoryNames = new Set([
  '.git', '.github', '.vscode', '__fixtures__', '__mocks__', '__tests__', 'captures',
  'capturas', 'coverage', 'e2e', 'evidence', 'evidencia', 'evidencias', 'fixture',
  'fixtures', 'mock', 'mocks', 'node_modules', 'results', 'resultados', 'test', 'tests',
]);
const forbiddenExtensions = new Set(['.csv', '.json', '.md', '.pdf', '.py', '.sh', '.sql', '.txt', '.yaml', '.yml']);

async function listFiles(directory, prefix = '') {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) result.push(...await listFiles(path.join(directory, entry.name), relative));
    else if (entry.isFile()) result.push(relative);
  }
  return result;
}

async function assertLocalReferenceExists(fromFile, reference) {
  if (!reference || reference.startsWith('#') || /^(?:[a-z]+:|\/\/)/i.test(reference)) return;
  const pathname = decodeURIComponent(reference.split(/[?#]/, 1)[0]);
  if (!pathname) return;
  const resolved = pathname.startsWith('/')
    ? path.resolve(output, `.${pathname}`)
    : path.resolve(path.dirname(fromFile), pathname);
  assert.ok(resolved.startsWith(`${output}${path.sep}`) || resolved === output, `Referencia sale del artefacto: ${reference}`);
  const candidates = pathname.endsWith('/') ? [path.join(resolved, 'index.html')] : [resolved, path.join(resolved, 'index.html')];
  let found = false;
  for (const candidate of candidates) {
    try { await stat(candidate); found = true; break; } catch { /* probar siguiente ruta */ }
  }
  assert.ok(found, `Recurso local ausente (${path.relative(output, fromFile)}): ${reference}`);
}

test('build Pages contiene solo páginas runtime y recursos locales resolubles', async () => {
  const files = await buildPages();
  for (const required of [
    'index.html', 'login.html', 'restablecer.html', '404.html', 'rodeo/index.html',
    'js/main.js', 'js/login.js', 'js/restablecer.js', 'rodeo/js/main.js',
    'rodeo/js/modules/informes/robo/pdf.js', 'rodeo/js/modules/informes/fallecimiento/vista.js',
    'rodeo/js/modules/informes/diario.js', 'rodeo/js/modules/informes/mensual.js',
    'rodeo/js/modules/novedades/list.js', 'rodeo/js/modules/novedades/form.js',
    'js/core/auth.js', 'js/core/supabase-client.js',
    'css/tokens.css', 'css/components.css', 'rodeo/css/app.css',
    'img/branding/BIT-favicon.png', 'rodeo/vendor/jspdf/jspdf.umd.min.js', 'rodeo/vendor/jspdf/LICENSE',
  ]) assert.ok(files.includes(required), `Recurso runtime esperado ausente: ${required}`);

  for (const file of files) {
    const segments = file.toLowerCase().split('/');
    assert.ok(!segments.some((segment) => excludedDirectoryNames.has(segment)), `Ruta interna incluida: ${file}`);
    assert.ok(!forbiddenExtensions.has(path.extname(file).toLowerCase()), `Archivo auxiliar incluido: ${file}`);
    if (file !== '404.html') {
      const source = await readFile(path.join(root, file));
      const built = await readFile(path.join(output, file));
      assert.deepEqual(built, source, `El recurso público fue alterado durante el empaquetado: ${file}`);
    }
  }

  for (const htmlFile of files.filter((file) => file.endsWith('.html'))) {
    const fullPath = path.join(output, htmlFile);
    const html = await readFile(fullPath, 'utf8');
    for (const [, reference] of html.matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/gi)) {
      await assertLocalReferenceExists(fullPath, reference);
    }
  }

  for (const jsFile of files.filter((file) => file.endsWith('.js'))) {
    const fullPath = path.join(output, jsFile);
    const source = await readFile(fullPath, 'utf8');
    for (const [, reference] of source.matchAll(/\b(?:from\s*|import\s*)["']([^"']+)["']/g)) {
      if (!reference.startsWith('.')) continue;
      await assertLocalReferenceExists(fullPath, reference);
    }
  }

  for (const cssFile of files.filter((file) => file.endsWith('.css'))) {
    const fullPath = path.join(output, cssFile);
    const source = await readFile(fullPath, 'utf8');
    for (const [, reference] of source.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
      await assertLocalReferenceExists(fullPath, reference.trim());
    }
  }
});

test('el artefacto distingue rutas desconocidas de recursos runtime y deja fuentes versionadas', async () => {
  const server = http.createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const safePath = path.resolve(output, `.${pathname}`);
    if (!safePath.startsWith(`${output}${path.sep}`) && safePath !== output) {
      response.writeHead(400).end();
      return;
    }
    let target = safePath;
    try {
      let targetStat;
      try { targetStat = await stat(target); } catch (error) {
        if (path.extname(target)) throw error;
        target = `${target}.html`;
        targetStat = await stat(target);
      }
      if (targetStat.isDirectory()) target = path.join(target, 'index.html');
      const body = await readFile(target);
      const contentType = target.endsWith('.html') ? 'text/html; charset=utf-8'
        : target.endsWith('.js') ? 'application/javascript; charset=utf-8'
          : target.endsWith('.css') ? 'text/css; charset=utf-8'
            : target.endsWith('.png') ? 'image/png' : 'application/octet-stream';
      response.writeHead(200, { 'content-type': contentType }).end(body);
    } catch {
      const body = await readFile(path.join(output, '404.html'));
      response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }).end(body);
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    const base = `http://127.0.0.1:${address.port}`;
    for (const route of ['/index.html', '/login.html', '/login', '/restablecer.html', '/rodeo/', '/rodeo/index.html']) {
      const page = await fetch(`${base}${route}`);
      assert.equal(page.status, 200, `Entrada pública no disponible: ${route}`);
      assert.match(page.headers.get('content-type'), /text\/html/);
    }
    for (const [route, type] of [
      ['/css/tokens.css', /text\/css/],
      ['/js/main.js', /javascript/],
      ['/rodeo/js/modules/novedades/list.js', /javascript/],
      ['/rodeo/vendor/jspdf/jspdf.umd.min.js', /javascript/],
      ['/img/branding/BIT-favicon.png', /image\/png/],
    ]) {
      const resource = await fetch(`${base}${route}`);
      assert.equal(resource.status, 200, `Recurso runtime no disponible: ${route}`);
      assert.match(resource.headers.get('content-type'), type);
      assert.ok((await resource.arrayBuffer()).byteLength > 0, `Recurso runtime vacío: ${route}`);
    }
    const missingSql = await fetch(`${base}/rodeo/js/modules/informes/fallecimiento/migration-BIT-72-informe-fallecimiento.sql`);
    assert.equal(missingSql.status, 404);
    assert.match(await missingSql.text(), /Página no encontrada/);
    const missingRoute = await fetch(`${base}/una-ruta-que-no-existe`);
    assert.equal(missingRoute.status, 404);
    assert.match(await missingRoute.text(), /Página no encontrada/);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }

  for (const source of [
    'rodeo/js/modules/informes/fallecimiento/migration-BIT-72-informe-fallecimiento.sql',
    'rodeo/tests/bit-72/e2e-fallecimiento-seed.sql',
    'rodeo/js/modules/informes/fallecimiento/PROCEDIMIENTO-PRODUCCION-BIT-72-FALLECIMIENTO.md',
  ]) {
    const sourcePath = path.join(root, source);
    assert.ok((await stat(sourcePath)).isFile(), `Se perdió la fuente interna: ${source}`);
    const tracked = spawnSync('git', ['ls-files', '--error-unmatch', '--', source], { cwd: root, encoding: 'utf8' });
    assert.equal(tracked.status, 0, `La fuente debe seguir versionada: ${source}`);
  }
});
