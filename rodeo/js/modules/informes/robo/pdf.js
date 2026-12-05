// BIT-72 — Dibujo del PDF con jsPDF 4.2.1 incluido en el repositorio (rodeo/vendor/jspdf,
// MIT, sin CDN). Todo ocurre en el dispositivo: nada se envía ni se guarda.

const RUTA_LIBRERIA = new URL('../../../../vendor/jspdf/jspdf.umd.min.js', import.meta.url).href;

let carga = null;
// Carga diferida: la librería solo se descarga cuando se usa el informe.
export function cargarJsPDF(documento = globalThis.document) {
  if (globalThis.jspdf?.jsPDF) return Promise.resolve(globalThis.jspdf.jsPDF);
  carga ??= new Promise((resolver, rechazar) => {
    const script = documento.createElement('script');
    script.src = RUTA_LIBRERIA;
    script.onload = () => (globalThis.jspdf?.jsPDF ? resolver(globalThis.jspdf.jsPDF) : rechazar(new Error('Librería PDF incompleta')));
    script.onerror = () => { script.remove(); carga = null; rechazar(new Error('No se pudo cargar la librería PDF')); };
    documento.head.appendChild(script);
  });
  return carga;
}

const nuevoDocumento = (JsPDF, opciones = {}) => new JsPDF({ unit: 'mm', format: 'a4', compress: true, putOnlyUsedFonts: true, ...opciones });

export function crearMedidor(JsPDF) {
  const doc = nuevoDocumento(JsPDF);
  return (texto, tam, negrita) => {
    doc.setFont('helvetica', negrita ? 'bold' : 'normal');
    doc.setFontSize(tam);
    return doc.getTextWidth(texto);
  };
}

/** @param imagenes Map animal_id -> { dataUrl } (JPEG ya orientado y reducido). */
export function generarPDF(JsPDF, paginas, imagenes, { comprimir = true, titulo = 'Informe de sustracción de equinos' } = {}) {
  const doc = nuevoDocumento(JsPDF, { compress: comprimir });
  // Metadatos sin datos personales.
  doc.setProperties({ title: titulo, creator: 'Bitácora de Rodeo' });
  paginas.forEach((ops, i) => {
    if (i > 0) doc.addPage('a4', 'portrait');
    for (const op of ops) {
      if (op.tipo === 'texto') {
        doc.setFont('helvetica', op.negrita ? 'bold' : 'normal');
        doc.setFontSize(op.tam);
        doc.setTextColor(...op.color);
        doc.text(op.texto, op.x, op.y);
      } else if (op.tipo === 'linea') {
        doc.setDrawColor(...op.color);
        doc.setLineWidth(op.grosor);
        doc.line(op.x1, op.y1, op.x2, op.y2);
      } else if (op.tipo === 'rect') {
        if (op.relleno) { doc.setFillColor(...op.relleno); doc.rect(op.x, op.y, op.w, op.h, 'F'); }
        if (op.borde) { doc.setDrawColor(...op.borde); doc.setLineWidth(0.2); doc.rect(op.x, op.y, op.w, op.h, 'S'); }
      } else if (op.tipo === 'imagen') {
        const imagen = imagenes.get(op.ref);
        if (!imagen) throw new Error('Falta una fotografía incorporada en la vista previa');
        doc.addImage(imagen.dataUrl, 'JPEG', op.x, op.y, op.w, op.h, op.ref, 'FAST');
      }
    }
  });
  return doc.output('arraybuffer');
}
