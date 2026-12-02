// BIT-72 — Vista previa fiel: dibuja en SVG las mismas operaciones que el PDF
// (mismas páginas, líneas y posiciones). Se usa SVG y no un visor embebido porque
// los navegadores móviles no muestran PDF dentro de la página.

import { PAGINA } from './maquetacion.js';

const escapar = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const rgb = (c) => `rgb(${c.join(',')})`;
const n = (v) => Number(v.toFixed(3));

export function paginaSVG(ops, imagenes, { indice, total, marcaAgua = true } = {}) {
  const partes = ops.map((op) => {
    if (op.tipo === 'texto') {
      return `<text x="${n(op.x)}" y="${n(op.y)}" font-size="${n(op.tam * 0.3528)}" font-weight="${op.negrita ? 700 : 400}" fill="${rgb(op.color)}" textLength="${n(op.ancho)}" lengthAdjust="spacingAndGlyphs" xml:space="preserve">${escapar(op.texto)}</text>`;
    }
    if (op.tipo === 'linea') return `<line x1="${n(op.x1)}" y1="${n(op.y1)}" x2="${n(op.x2)}" y2="${n(op.y2)}" stroke="${rgb(op.color)}" stroke-width="${op.grosor}"/>`;
    if (op.tipo === 'rect') return `<rect x="${n(op.x)}" y="${n(op.y)}" width="${n(op.w)}" height="${n(op.h)}" fill="${op.relleno ? rgb(op.relleno) : 'none'}"${op.borde ? ` stroke="${rgb(op.borde)}" stroke-width="0.2"` : ''}/>`;
    const imagen = imagenes.get(op.ref);
    return imagen ? `<image x="${n(op.x)}" y="${n(op.y)}" width="${n(op.w)}" height="${n(op.h)}" preserveAspectRatio="none" href="${escapar(imagen.dataUrl)}"/>` : '';
  }).join('');
  const agua = marcaAgua
    ? `<text x="105" y="160" text-anchor="middle" transform="rotate(-35 105 150)" font-size="22" font-weight="700" fill="rgb(140,26,26)" fill-opacity="0.12" aria-hidden="true">VISTA PREVIA</text>`
    : '';
  return `<svg class="ir-pagina" viewBox="0 0 ${PAGINA.ancho} ${PAGINA.alto}" role="img" aria-label="Página ${indice} de ${total}" font-family="Helvetica, Arial, 'Liberation Sans', sans-serif"><rect width="${PAGINA.ancho}" height="${PAGINA.alto}" fill="#fff"/>${partes}${agua}</svg>`;
}
