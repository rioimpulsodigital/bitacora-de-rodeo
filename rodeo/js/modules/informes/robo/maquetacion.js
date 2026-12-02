// BIT-72 — Maquetación A4 PURA: convierte el modelo en páginas de operaciones de dibujo.
// El PDF (pdf.js) y la vista previa (vista-previa.js) dibujan EXACTAMENTE estas
// operaciones: mismos cortes de línea, misma paginación y mismas posiciones.
// `medir(texto, tamPt, negrita)` devuelve el ancho en mm (lo provee la fuente del PDF).

export const PAGINA = { ancho: 210, alto: 297, margen: 16 };
const ANCHO = PAGINA.ancho - PAGINA.margen * 2;
const TOPE_CUERPO = PAGINA.alto - 20;      // debajo va el pie
const INICIO_SIGUIENTES = 26;              // páginas 2+ llevan encabezado corto
export const FOTO = { ancho: 76, alto: 57 };

const TINTA = [33, 37, 41];
const GRIS = [98, 104, 112];
const ACENTO = [31, 78, 84];
const BORDE = [200, 205, 210];
const FONDO = [243, 245, 246];

export const altoLinea = (tam) => tam * 0.3528 * 1.35;

export function partirLineas(texto, ancho, tam, negrita, medir) {
  const salida = [];
  for (const parrafo of String(texto).split('\n')) {
    let linea = '';
    for (let palabra of parrafo.split(/ +/).filter(Boolean)) {
      const candidata = linea ? `${linea} ${palabra}` : palabra;
      if (medir(candidata, tam, negrita) <= ancho) { linea = candidata; continue; }
      if (linea) { salida.push(linea); linea = ''; }
      // Palabra más ancha que la columna: se corta por caracteres.
      while (medir(palabra, tam, negrita) > ancho && palabra.length > 1) {
        let corte = palabra.length - 1;
        while (corte > 1 && medir(palabra.slice(0, corte), tam, negrita) > ancho) corte -= 1;
        salida.push(palabra.slice(0, corte));
        palabra = palabra.slice(corte);
      }
      linea = palabra;
    }
    salida.push(linea);
  }
  return salida;
}

export function maquetar(modelo, medir) {
  const paginas = [];
  const tarjetas = [];
  let ops;
  let y;

  const texto = (x, yBase, contenido, { tam = 10, negrita = false, color = TINTA, destino = ops } = {}) => {
    if (!contenido) return;
    destino.push({ tipo: 'texto', x, y: yBase, texto: contenido, tam, negrita, color, ancho: medir(contenido, tam, negrita) });
  };
  const nuevaPagina = () => {
    ops = [];
    paginas.push(ops);
    if (paginas.length === 1) { y = PAGINA.margen; return; }
    texto(PAGINA.margen, 15, partirLineas(`${modelo.establecimiento} — ${modelo.titulo}`, ANCHO, 8.5, false, medir)[0], { tam: 8.5, color: GRIS });
    ops.push({ tipo: 'linea', x1: PAGINA.margen, y1: 18, x2: PAGINA.margen + ANCHO, y2: 18, color: BORDE, grosor: 0.2 });
    y = INICIO_SIGUIENTES;
  };
  const asegurar = (alto) => { if (y + alto > TOPE_CUERPO) nuevaPagina(); };

  // Texto corrido que puede continuar en la página siguiente.
  const parrafo = (contenido, { tam = 10, negrita = false, color = TINTA, x = PAGINA.margen, ancho = ANCHO, despues = 1.5 } = {}) => {
    const h = altoLinea(tam);
    for (const linea of partirLineas(contenido, ancho, tam, negrita, medir)) {
      asegurar(h);
      texto(x, y + h * 0.75, linea, { tam, negrita, color });
      y += h;
    }
    y += despues;
  };

  const ALTO_TITULO = 11;
  const seccion = (numero, titulo, minimoDespues = 12) => {
    asegurar(ALTO_TITULO + minimoDespues);
    y += 3;
    texto(PAGINA.margen, y + 4.5, numero ? `${numero}  ${titulo}` : titulo, { tam: 12, negrita: true, color: ACENTO });
    ops.push({ tipo: 'linea', x1: PAGINA.margen, y1: y + 6.5, x2: PAGINA.margen + ANCHO, y2: y + 6.5, color: ACENTO, grosor: 0.35 });
    y += ALTO_TITULO - 3;
  };

  // Filas «etiqueta: valor» con la etiqueta en columna fija.
  const filas = (pares, { x, ancho, anchoEtiqueta, tam = 9.5 }) => pares.map(([etiqueta, valor]) => ({
    etiqueta, tam, x, anchoEtiqueta, lineas: partirLineas(valor, ancho - anchoEtiqueta, tam, false, medir),
  }));
  const altoFilas = (lista) => lista.reduce((s, f) => s + f.lineas.length * altoLinea(f.tam) + 0.8, 0);
  const dibujarFilas = (lista, yInicio) => {
    let yy = yInicio;
    for (const f of lista) {
      const h = altoLinea(f.tam);
      texto(f.x, yy + h * 0.75, `${f.etiqueta}:`, { tam: f.tam, negrita: true });
      f.lineas.forEach((linea, i) => texto(f.x + f.anchoEtiqueta, yy + h * (i + 0.75), linea, { tam: f.tam }));
      yy += f.lineas.length * h + 0.8;
    }
    return yy;
  };

  // ── Encabezado y resumen ────────────────────────────────────────────────
  nuevaPagina();
  parrafo(modelo.establecimiento, { tam: 13, negrita: true, color: ACENTO, despues: 0.5 });
  parrafo(`Fecha de emisión: ${modelo.fechaEmision}`, { tam: 9, color: GRIS, despues: 4 });
  parrafo(modelo.titulo, { tam: 18, negrita: true, despues: 0.5 });
  parrafo(modelo.subtitulo, { tam: 10, color: GRIS, despues: 3 });

  const resumen = filas(modelo.resumen, { x: PAGINA.margen + 4, ancho: ANCHO - 8, anchoEtiqueta: 38 });
  const altoResumen = altoFilas(resumen) + 6;
  asegurar(altoResumen);
  ops.push({ tipo: 'rect', x: PAGINA.margen, y, w: ANCHO, h: altoResumen, relleno: FONDO });
  dibujarFilas(resumen, y + 3);
  y += altoResumen + 2;

  seccion('01', 'Objeto');
  parrafo(modelo.objeto);
  seccion('02', 'Descripción del hecho');
  parrafo(modelo.descripcion);
  if (modelo.observaciones) {
    parrafo('Observaciones complementarias', { tam: 10, negrita: true, despues: 0.5 });
    parrafo(modelo.observaciones);
  }

  // ── 03 Identificación: una tarjeta por fila; nunca se corta entre páginas ─
  const xTexto = PAGINA.margen + FOTO.ancho + 9;
  const anchoTexto = ANCHO - FOTO.ancho - 12;
  const prepararTarjeta = (e) => {
    const titulo = partirLineas(e.titulo, ANCHO - 8, 10.5, true, medir);
    const cuerpo = filas(e.campos, { x: xTexto, ancho: anchoTexto, anchoEtiqueta: 31, tam: 9 });
    const altoTitulo = titulo.length * altoLinea(10.5) + 2;
    return { e, titulo, cuerpo, altoTitulo, alto: altoTitulo + Math.max(FOTO.alto, altoFilas(cuerpo)) + 6 };
  };
  const preparadas = modelo.equinos.map(prepararTarjeta);
  seccion('03', 'Identificación de los animales', preparadas[0] ? Math.min(preparadas[0].alto, TOPE_CUERPO - INICIO_SIGUIENTES - ALTO_TITULO) : 12);

  for (const p of preparadas) {
    // Una ficha excepcionalmente alta (nombre desmesurado) fluye como texto: no se recorta.
    if (p.alto > TOPE_CUERPO - INICIO_SIGUIENTES) {
      nuevaPagina();
      parrafo(p.e.titulo, { tam: 10.5, negrita: true });
      asegurar(FOTO.alto + 2);
      dibujarFoto(p.e, PAGINA.margen, y);
      tarjetas.push({ numero: p.e.numero, pagina: paginas.length, y, alto: FOTO.alto, fluida: true });
      y += FOTO.alto + 3;
      for (const [etiqueta, valor] of p.e.campos) parrafo(`${etiqueta}: ${valor}`, { tam: 9 });
      continue;
    }
    asegurar(p.alto);
    tarjetas.push({ numero: p.e.numero, pagina: paginas.length, y, alto: p.alto, fluida: false });
    ops.push({ tipo: 'rect', x: PAGINA.margen, y, w: ANCHO, h: p.alto, borde: BORDE });
    p.titulo.forEach((linea, i) => texto(PAGINA.margen + 4, y + 2 + altoLinea(10.5) * (i + 0.75), linea, { tam: 10.5, negrita: true }));
    dibujarFoto(p.e, PAGINA.margen + 3, y + p.altoTitulo + 2);
    dibujarFilas(p.cuerpo, y + p.altoTitulo + 2);
    y += p.alto + 3;
  }

  function dibujarFoto(e, x, yy) {
    ops.push({ tipo: 'rect', x, y: yy, w: FOTO.ancho, h: FOTO.alto, relleno: FONDO });
    if (e.foto === 'ok' && e.fotoAncho > 0 && e.fotoAlto > 0) {
      const escala = Math.min(FOTO.ancho / e.fotoAncho, FOTO.alto / e.fotoAlto);
      const w = e.fotoAncho * escala;
      const h = e.fotoAlto * escala;
      ops.push({ tipo: 'imagen', x: x + (FOTO.ancho - w) / 2, y: yy + (FOTO.alto - h) / 2, w, h, ref: e.animalId });
      return;
    }
    const aviso = e.foto === 'sin_foto' ? 'Sin fotografía registrada' : 'Fotografía no disponible';
    texto(x + (FOTO.ancho - medir(aviso, 9, false)) / 2, yy + FOTO.alto / 2 + 1, aviso, { tam: 9, color: GRIS });
  }

  seccion('04', 'Documentación acompañada');
  modelo.documentacion.forEach((linea) => parrafo(linea));
  seccion('05', 'Solicitud a la autoridad policial', 18);
  parrafo(modelo.solicitud);

  // Bloques de responsables: se mantienen enteros con su título.
  const bloque = (numero, titulo, pares, extra = 0, nota = '') => {
    const lista = filas(pares, { x: PAGINA.margen, ancho: ANCHO, anchoEtiqueta: 46 });
    const alto = altoFilas(lista) + extra + (nota ? altoLinea(8.5) + 1 : 0);
    seccion(numero, titulo, alto + 1);
    if (nota) parrafo(nota, { tam: 8.5, color: GRIS, despues: 1 });
    y = dibujarFilas(lista, y);
  };
  bloque('', 'Responsable de realizar la denuncia', modelo.denunciante, 0,
    'Persona indicada para presentar la denuncia. Este informe no acredita que haya sido presentada.');
  bloque('06', 'Responsable del informe', modelo.firmante, 34);
  y += 16;
  for (const [i, rotulo] of ['Firma', 'Aclaración', 'Fecha'].entries()) {
    const x = PAGINA.margen + i * (ANCHO / 3);
    ops.push({ tipo: 'linea', x1: x, y1: y, x2: x + ANCHO / 3 - 8, y2: y, color: TINTA, grosor: 0.25 });
    texto(x, y + 4.5, rotulo, { tam: 8.5, color: GRIS });
  }

  // ── Pie y numeración ─────────────────────────────────────────────────────
  paginas.forEach((pagina, i) => {
    const num = `Página ${i + 1} de ${paginas.length}`;
    pagina.push({ tipo: 'linea', x1: PAGINA.margen, y1: PAGINA.alto - 15, x2: PAGINA.margen + ANCHO, y2: PAGINA.alto - 15, color: BORDE, grosor: 0.2 });
    texto(PAGINA.margen, PAGINA.alto - 10, modelo.pie, { tam: 8, color: GRIS, destino: pagina });
    texto(PAGINA.margen + ANCHO - medir(num, 8, false), PAGINA.alto - 10, num, { tam: 8, color: GRIS, destino: pagina });
  });

  return { paginas, tarjetas };
}
