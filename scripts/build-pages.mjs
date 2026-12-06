import { cp, lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'dist', 'pages-public');
const excludedDirectoryNames = new Set([
  '.git', '.github', '.vscode', '__fixtures__', '__mocks__', '__tests__', 'captures',
  'capturas', 'coverage', 'e2e', 'evidence', 'evidencia', 'evidencias', 'fixture',
  'fixtures', 'mock', 'mocks', 'node_modules', 'results', 'resultados', 'test', 'tests',
]);

const publicTrees = [
  ['css', new Set(['.css']), new Set()],
  ['img', new Set(['.avif', '.gif', '.ico', '.jpeg', '.jpg', '.png', '.svg', '.webp']), new Set()],
  ['js', new Set(['.js']), new Set()],
  ['rodeo/css', new Set(['.css']), new Set()],
  ['rodeo/js', new Set(['.js']), new Set()],
  ['rodeo/vendor', new Set(['.js']), new Set(['LICENSE'])],
];
const publicPages = ['index.html', 'login.html', 'restablecer.html', 'rodeo/index.html'];
const customNotFoundPage = `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>No encontrado | Bitácora de Rodeo</title></head>
<body><main><h1>Página no encontrada</h1><p>La dirección solicitada no existe.</p><p><a href="/">Volver al inicio</a></p></main></body>
</html>
`;

async function copyFilteredTree(relativeDirectory, allowedExtensions, allowedNames) {
  const source = path.join(root, relativeDirectory);
  const destination = path.join(output, relativeDirectory);
  const entries = await readdir(source, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      throw new Error(`No se permiten enlaces simbólicos en el artefacto: ${relativeDirectory}/${entry.name}`);
    }

    const relativePath = path.posix.join(relativeDirectory.replaceAll(path.sep, '/'), entry.name);
    const sourcePath = path.join(source, entry.name);

    if (entry.isDirectory()) {
      if (excludedDirectoryNames.has(entry.name.toLowerCase())) continue;
      await copyFilteredTree(relativePath, allowedExtensions, allowedNames);
      continue;
    }

    if (!entry.isFile() || (!allowedExtensions.has(path.extname(entry.name).toLowerCase()) && !allowedNames.has(entry.name))) continue;
    const destinationPath = path.join(output, relativePath);
    await mkdir(path.dirname(destinationPath), { recursive: true });
    await cp(sourcePath, destinationPath);
  }
}

async function assertArtifactIsSafe() {
  const forbiddenExtensions = new Set(['.csv', '.json', '.md', '.pdf', '.py', '.sh', '.sql', '.txt', '.yaml', '.yml']);
  const files = [];

  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const filePath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`El artefacto contiene un enlace simbólico: ${filePath}`);
      if (entry.isDirectory()) {
        if (excludedDirectoryNames.has(entry.name.toLowerCase())) {
          throw new Error(`El artefacto contiene una carpeta excluida: ${filePath}`);
        }
        await walk(filePath);
      } else if (entry.isFile()) {
        files.push(filePath);
        if (forbiddenExtensions.has(path.extname(entry.name).toLowerCase())) {
          throw new Error(`Extensión auxiliar dentro del artefacto: ${path.relative(output, filePath)}`);
        }
      }
    }
  }

  await walk(output);
  for (const requiredPage of publicPages) {
    if (!files.includes(path.join(output, requiredPage))) {
      throw new Error(`Falta una página pública requerida: ${requiredPage}`);
    }
  }
  if (files.length === 0) throw new Error('El artefacto está vacío.');
  return files.map((filePath) => path.relative(output, filePath).replaceAll(path.sep, '/')).sort();
}

export async function buildPages() {
  if (path.dirname(path.dirname(output)) !== root || path.basename(output) !== 'pages-public' || path.basename(path.dirname(output)) !== 'dist') {
    throw new Error('La salida debe ser únicamente dist/pages-public/ dentro del repositorio.');
  }

  try {
    const parent = await lstat(path.dirname(output));
    if (parent.isSymbolicLink() || !parent.isDirectory()) {
      throw new Error('dist/ existe y no es un directorio normal; no se modificó.');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  try {
    const existing = await lstat(output);
    if (existing.isSymbolicLink() || !existing.isDirectory()) {
      throw new Error('dist/ existe y no es un directorio normal; no se modificó.');
    }
    await rm(output, { recursive: true, force: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  await mkdir(output, { recursive: true });
  for (const page of publicPages) {
    const source = path.join(root, page);
    const sourceStat = await lstat(source);
    if (sourceStat.isSymbolicLink() || !sourceStat.isFile()) throw new Error(`La página pública no es un archivo normal: ${page}`);
    const destination = path.join(output, page);
    await mkdir(path.dirname(destination), { recursive: true });
    await cp(source, destination);
  }
  await writeFile(path.join(output, '404.html'), customNotFoundPage, 'utf8');
  for (const [directory, extensions, names] of publicTrees) {
    await copyFilteredTree(directory, extensions, names);
  }

  const files = await assertArtifactIsSafe();
  const manifest = [];
  for (const relativePath of files) {
    const bytes = await readFile(path.join(output, relativePath));
    const digest = createHash('sha256').update(bytes).digest('hex');
    manifest.push(`${digest}  ${relativePath}`);
  }
  const treeDigest = createHash('sha256').update(`${manifest.join('\n')}\n`, 'utf8').digest('hex');
  await writeFile(path.join(root, 'dist', 'pages-public.sha256'), `tree-sha256  ${treeDigest}\n${manifest.join('\n')}\n`, 'utf8');
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const files = await buildPages();
    console.log(`Artefacto Cloudflare Pages local: ${files.length} archivos en dist/pages-public/`);
    console.log(`Salida: ${output}`);
  } catch (error) {
    console.error(`Error al construir Pages: ${error.message}`);
    process.exitCode = 1;
  }
}
