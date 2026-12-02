// BIT-72 — Fotografías principales para el informe. Se leen del bucket PRIVADO con URL
// firmada, se orientan según EXIF, se reducen y quedan solo en memoria.

export const LADO_MAXIMO = 900;
const CALIDAD = 0.76;

export function dimensionesReducidas(ancho, alto, maximo = LADO_MAXIMO) {
  const escala = Math.min(1, maximo / Math.max(ancho, alto));
  return { ancho: Math.max(1, Math.round(ancho * escala)), alto: Math.max(1, Math.round(alto * escala)) };
}

export async function prepararImagen(blob) {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  try {
    const { ancho, alto } = dimensionesReducidas(bitmap.width, bitmap.height);
    const lienzo = document.createElement('canvas');
    lienzo.width = ancho;
    lienzo.height = alto;
    const g = lienzo.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, ancho, alto);
    g.drawImage(bitmap, 0, 0, ancho, alto);
    const dataUrl = lienzo.toDataURL('image/jpeg', CALIDAD);
    lienzo.width = 0;
    lienzo.height = 0;
    return { dataUrl, ancho, alto };
  } finally {
    bitmap.close();
  }
}

/**
 * @returns { estados: Map animal_id -> {estado, ancho, alto}, imagenes: Map animal_id -> {dataUrl} }
 * Una foto que falla no detiene el informe: queda declarada como no disponible.
 */
export async function cargarFotos(animales, firmar, { preparar = prepararImagen, descargar = (u) => fetch(u, { cache: 'no-store', credentials: 'omit' }), simultaneas = 4, sigueVivo = () => true, avance } = {}) {
  const estados = new Map();
  const imagenes = new Map();
  const conFoto = animales.filter((a) => a.foto_path);
  for (const a of animales) estados.set(a.id, { estado: a.foto_path ? 'no_disponible' : 'sin_foto' });
  const urls = conFoto.length ? await firmar(conFoto.map((a) => a.foto_path)) : {};
  let hechas = 0;
  const cola = [...conFoto];
  const trabajar = async () => {
    while (cola.length && sigueVivo()) {
      const a = cola.shift();
      try {
        const url = urls[a.foto_path];
        if (!url) throw new Error('sin enlace');
        const respuesta = await descargar(url);
        if (!respuesta.ok) throw new Error('descarga fallida');
        const img = await preparar(await respuesta.blob());
        imagenes.set(a.id, { dataUrl: img.dataUrl });
        estados.set(a.id, { estado: 'ok', ancho: img.ancho, alto: img.alto });
      } catch {
        // Sin registrar rutas ni enlaces firmados.
      }
      hechas += 1;
      avance?.(hechas, conFoto.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(simultaneas, conFoto.length) }, trabajar));
  return { estados, imagenes };
}
