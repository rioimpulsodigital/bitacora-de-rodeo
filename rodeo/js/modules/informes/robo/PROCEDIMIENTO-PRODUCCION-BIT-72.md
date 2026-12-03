# BIT-72 — Procedimiento de publicación: Informe de sustracción de equinos

**Versión 03-A — propuesta para revisión, SIN autorización productiva.** Producción no tocada; sin push, PR, merge ni despliegue. Ninguna etapa queda autorizada por la existencia de este documento.

## Qué se publica
- **Base:** `migration-BIT-72-emisiones-informe.sql`: 1 tabla (`emisiones_informe`), 1 policy de lectura, 2 funciones `bit72_*`. No altera nada existente. Requiere BIT-19.
- **Frontend:** `rodeo/js/modules/informes/robo/`, 5 archivos existentes con cambios (`informes/index.js`, `novedades/detail.js`, `novedades/list.js`, `services/permisos.js`, `css/app.css`) y `rodeo/vendor/jspdf/` (jsPDF 4.2.1, MIT).
- Sin cambios de configuración, Storage, Edge Functions ni costos.

## Condición previa obligatoria: paridad de catálogo
El desarrollo y las pruebas usan el esquema del Laboratorio. Antes de autorizar P2, el ejecutor entrega el resultado de `consulta-BIT-72-catalogo-solo-lectura.sql` y se contrasta con el Laboratorio: columnas y tipos usados (P6/P7/P9 del preflight), `tiene_acceso_establecimiento` y `get_mi_rol` literales, policies de lectura de `novedades_establecimiento`, `novedades_animales`, `animales`, `establecimientos` y de `storage.objects` para `paciente-fotos`, ACL y privilegios por defecto, nombres libres. Una diferencia material = STOP y revisión.

## Etapas
| Etapa | Acción | Criterio |
|---|---|---|
| P0 | Verificar ZIP, manifiesto y parche; base `main` `dd0b454` | Huellas iguales, sin deriva material |
| P1 | `preflight-BIT-72-emisiones-informe.sql` + contraste de catálogo | Sin filas STOP |
| P2 | Migración, una sola transacción, `postgres` sin JWT | Sin errores; si falla, no queda nada aplicado |
| P3 | `postflight-BIT-72-emisiones-informe.sql`; recarga de esquema (la migración emite `NOTIFY pgrst`) | Q1–Q8 OK |
| P4 | Roles con ROLLBACK garantizado: ADMINISTRADOR/PROFESIONAL permitidos; OPERADOR_CAMPO, ASISTENTE, anon, inactivo y ajeno denegados | Sin filas persistidas; no presentar simulaciones como uso real |
| P5 | Frontend: PR y merge único, solo después de P3. Rama excluida de Preview si se mantiene esa guarda | Archivos servidos = repositorio, incluido `vendor/jspdf` |
| P6 | Interfaz con un Robo **sintético** autorizado: dos entradas, vista previa, emisión, descarga, compartir donde exista, Diario/Mensual | Ver nota sobre la traza |

**Nota sobre P6:** cada emisión de prueba deja una fila en `emisiones_informe` que la aplicación no puede borrar. La autorización productiva debe decidir si esas filas sintéticas se conservan (recomendado: conservarlas identificadas) o se eliminan por `postgres`. El Robo sintético y su eliminación también requieren autorización expresa.

## Contingencias
- **C1 (preferida):** revertir solo el frontend. La tabla y las funciones quedan inertes.
- **C2:** `rollback-BIT-72-emisiones-informe.sql`, únicamente después de C1. Aborta sin mutar si existe alguna emisión.
- Orden adverso (frontend antes que SQL): la pantalla avisa que el registro no está habilitado; no genera PDF.

## Límites declarados
- El servidor autoriza y registra la emisión formal. No puede impedir que quien ya lee los datos arme un documento fuera de la aplicación.
- No se guarda PDF ni huella: la aplicación no puede reconstruir ni probar el archivo emitido. La copia la conserva quien la descarga.
- La traza no registra firmante ni entrega: solo actor, fecha/hora, Novedad, establecimiento, identificador y versión de formato.
