# BIT-72 — Procedimiento de publicación: Informe de Fallecimiento

**Versión 14-A — propuesta para revisión, SIN autorización productiva.** Producción no tocada; sin push, PR, Preview ni despliegue. Ninguna etapa queda autorizada por la existencia de este documento.

## Qué se publica
- **Base:** `migration-BIT-72-informe-fallecimiento.sql`, una sola transacción:
  - reemplaza las dos restricciones CHECK de `emisiones_informe` por `emisiones_informe_tipo_formato_check`, que admite los pares `robo`/`robo-1` y `fallecimiento`/`fallecimiento-1`;
  - amplía `bit72_firmantes_elegibles` a Novedades de tipo Fallecimiento (mismo resto de reglas);
  - crea `bit72_registrar_emision_fallecimiento` (EXECUTE solo `authenticated`);
  - no toca la tabla, sus columnas, policy, privilegios, filas ni la función de emisión de Robo.
- **Frontend:** nuevos `informes/evento/flujo.js` e `informes/fallecimiento/{modelo,services,vista}.js`; modificados `informes/index.js`, `informes/robo/{maquetacion,modelo,pdf,services,vista}.js`, `novedades/{detail,list}.js`.
- Sin cambios de configuración, Storage, Edge Functions, dependencias ni costos.

## Dependencias
- Informe de Robo (BIT-72) y BIT-19 ya aplicados. BIT-38 no es requisito; las pruebas de interfaz se corrieron con BIT-38 aplicado.
- Base de la rama: `main` `345cda0`.

## Condición previa: paridad
Las pruebas usan el esquema reducido del Laboratorio. Antes de autorizar F2 el ejecutor corre el preflight en Producción. P6 compara la huella de `bit72_firmantes_elegibles` con la versión publicada y P7 comprueba que el CHECK productivo de tipos admite `fallecimiento`. Cualquier STOP detiene y vuelve a revisión; la migración repite las guardas principales y aborta sin mutar.

## Etapas
| Etapa | Acción | Criterio |
|---|---|---|
| F0 | Verificar commit y huellas SHA-256 del paquete SQL; `main` sin deriva en los archivos tocados | Huellas iguales |
| F1 | `preflight-BIT-72-informe-fallecimiento.sql` (solo lectura) | P1–P7 OK |
| F2 | Migración, `postgres` sin JWT | Sin errores; si falla, no queda nada aplicado |
| F3 | `postflight-BIT-72-informe-fallecimiento.sql` (la migración emite `NOTIFY pgrst`) | Q1–Q7 OK |
| F4 | Roles con ROLLBACK garantizado: ADMINISTRADOR y PROFESIONAL permitidos; OPERADOR_CAMPO, ASISTENTE_VETERINARIO, anon, inactivo y ajeno denegados; Robo sigue emitiendo | Sin filas persistidas; no presentar simulaciones como uso real |
| F5 | Frontend: PR y merge único, solo después de F3 | Archivos servidos = repositorio |
| F6 | Interfaz con un Fallecimiento **sintético** autorizado: dos entradas, destinatario, vista previa, emisión, descarga, compartir donde exista; control de Robo, Diario y Mensual | Ver notas |

**Orden obligatorio: SQL → frontend.** Con el frontend nuevo sin la migración, el Informe de Fallecimiento no se prepara («No tenés autorización…») y no emite. El frontend publicado `345cda0` funciona sobre la base migrada (prueba de Robo en Laboratorio).

**Preview:** las ramas nuevas no están excluidas de Cloudflare Preview y el Preview opera contra el backend productivo. El push de la rama requiere autorización expresa y decidir antes esa guarda.

**F6 deja rastros:** cada emisión de prueba deja una fila en `emisiones_informe` que la aplicación no puede borrar, y registrar un Fallecimiento sintético cambia el estado de su Paciente (BIT-38). La autorización debe decidir el Paciente sintético, la conservación de la traza y la restitución.

## Contingencias
- **C1 (preferida):** revertir solo el frontend. La función nueva queda sin uso.
- **C2:** `rollback-BIT-72-informe-fallecimiento.sql`, únicamente después de C1. Restituye la función y las restricciones previas. **Aborta sin mutar si existe alguna emisión de Fallecimiento.**
- **C3 (con emisiones registradas):** contención comentada al final del rollback: `REVOKE EXECUTE` de la función nueva a `authenticated`. Conserva la traza y el Informe de Robo.
- Si alguna vez se revirtiera el Informe de Robo, esta reversa debe ejecutarse antes.

## Límites declarados
- El servidor autoriza y registra la emisión formal; no puede impedir que quien ya lee los datos arme un documento fuera de la aplicación.
- No se guarda PDF, huella, destinatario ni complementos: la aplicación no puede reconstruir el archivo emitido. La copia la conserva quien la descarga.
- La traza no registra firmante, destinatario ni entrega.
- El servidor no recibe las causas. Corregir una causa directamente en la tabla puente no actualiza la marca de la Novedad; la aplicación relee causas, Pacientes y hecho antes de emitir y obliga a revisar si cambiaron. Queda una ventana mínima entre esa relectura y el registro; el archivo contiene siempre lo revisado en la vista previa.
