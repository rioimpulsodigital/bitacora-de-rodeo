// BIT-81: cierre completo del Edge sin ventana que lanza un guion de prueba.
// `child.kill()` solo alcanza al lanzador: Edge deja un árbol de procesos vivo.
// Se cierra por CDP y, además, se detienen los procesos que usan el perfil
// temporal PROPIO de la corrida (nunca otro Edge). Devuelve cuántos quedaron.
import { spawnSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { basename, resolve, sep } from 'node:path';
import os from 'node:os';

export async function cerrarEdge({ cdp, ws, browser, profile, prefijo }) {
  const marca = basename(profile);
  const base = resolve(os.tmpdir()) + sep;
  if (!marca.startsWith(prefijo) || !/^[\w-]+$/.test(marca) || !resolve(profile).startsWith(base)) {
    throw Error(`Perfil temporal inesperado: ${marca}`);
  }
  try { await cdp?.('Browser.close'); } catch { /* se fuerza debajo */ }
  try { ws?.close(); } catch { /* best-effort */ }
  try { browser.kill(); } catch { /* proceso propio */ }
  const propios = `@(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${marca}*' })`;
  const salida = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Start-Sleep -Milliseconds 800; ${propios} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 1200; ${propios}.Count`,
  ], { encoding: 'utf8', timeout: 60000 });
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
  return salida.status === 0 ? Number(salida.stdout.trim()) : NaN;
}
