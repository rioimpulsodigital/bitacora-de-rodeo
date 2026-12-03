# jsPDF incluido en el repositorio (BIT-72)

- Paquete: `jspdf` **4.2.1** (publicado 2026-03-17), archivo `dist/jspdf.umd.min.js` **sin modificar** (420165 bytes).
- SHA-256: `e6551fcdc32f09d6853b2c5126d18d01d9447e0da618a41a11ebeee0f6c20d54`
- Integridad del tarball (registro npm, verificada): `sha512-YyAXyvnmjTbR4bHQRLzex3CuINCDlQnBqoSYyjJwTP2x9jDLuKDzy7aKUl0hgx3uhcl7xzg32agn5vlie6HIlQ==`
- Licencia: MIT (`LICENSE` incluido).
- Seguridad (2026-12-02): `npm audit` sobre `jspdf@4.2.1` y sus dependencias: 0 vulnerabilidades conocidas. El archivo no usa `eval`.
  Solo se usan texto, líneas, rectángulos e imágenes JPEG generadas por la propia aplicación; no se usan `html()`, plugins ni fuentes externas.
- Compatibilidad: probado en Edge (Chromium) con CSP `script-src 'self'` y en Node 24. Se carga solo al abrir el informe, desde el mismo origen (sin CDN).
- Para actualizar: reemplazar archivo y licencia, repetir `npm audit`, actualizar este registro y el hash en `rodeo/tests/bit-72-informe.test.mjs`.
