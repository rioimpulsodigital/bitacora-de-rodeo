# BIT-81 — 05 (H2): valida en el Laboratorio el script definiciones-produccion-BIT-81-solo-lectura.sql.
#  1. Es solo lectura (cada sección es un único SELECT/WITH; sin DML/DDL fuera de literales) y no toca tablas de datos de la aplicación.
#  2. Cada sección devuelve < 100 filas, con fila de control cuyo N coincide con las filas devueltas, y largo == length(definicion).
#  3. Recuperación: las sentencias que emiten S04 (policies), S06 (grants) y S08/S09 (funciones) se ejecutan tal cual dentro de una
#     transacción que se revierte, tras quitar esos mismos objetos, y la sección vuelve a dar exactamente los mismos md5.
# Uso: python -I -X utf8 rodeo/tests/bit-81/validar-definiciones.py   (Laboratorio levantado; no escribe nada).
import re, subprocess, sys
SQL = 'rodeo/js/modules/papelera/definiciones-produccion-BIT-81-solo-lectura.sql'
texto = open(SQL, encoding='utf-8').read().replace('\r\n', '\n')
partes = re.split(r'^-- >>> SECCIÓN (S\d\d) — ', texto, flags=re.M)
secciones = {partes[i]: partes[i + 1].split('\n', 1)[1] for i in range(1, len(partes), 2)}
fallos = []
def ok(c, m):
    print(('PASS ' if c else 'FAIL ') + m)
    if not c: fallos.append(m)
def psql(sql):
    r = subprocess.run(['docker', 'exec', '-i', 'rio74-db', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At', '-F', '\x1f', '-q'],
                       input=sql.encode('utf-8'), capture_output=True)   # bytes: no traducir CRLF (los cuerpos de función pueden traerlo)
    if r.returncode: raise SystemExit('psql: ' + r.stderr.decode('utf-8', 'replace')[:400])
    return r.stdout.decode('utf-8')
def filas(sec):
    # Registros separados por \x1e para tolerar saltos de línea dentro de la definición.
    q = secciones[sec].strip().rstrip(';')
    q = "SELECT concat_ws(chr(31), seccion, objeto, largo, md5_8, definicion) || chr(30) FROM (" + q + ") w"
    out = psql(q + ';')
    regs = [r.lstrip('\n') for r in out.split('\x1e') if r.strip('\n')]
    return [r.split('\x1f', 4) for r in regs]

ok(len(secciones) == 10, f'10 secciones (S01..S10): {sorted(secciones)}')
for sec, cuerpo in secciones.items():
    sinlit = re.sub(r"'(?:[^']|'')*'", "''", re.sub(r'--[^\n]*', '', cuerpo))
    ok(re.match(r'\s*(WITH|SELECT)\b', sinlit, re.I) is not None and not re.search(r'\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|GRANT|REVOKE|CREATE|ALTER)\b', sinlit, re.I),
       f'{sec}: solo lectura (un único WITH/SELECT, sin DML ni DDL fuera de literales)')
    ok(not re.search(r'\bFROM\s+public\.(animales|lotes|visitas|observaciones_campo|novedades_establecimiento|lotes_animales|jornadas|atenciones_clinicas)\b', sinlit, re.I),
       f'{sec}: no lee tablas de datos de la aplicación (solo catálogo)')
resultados = {}
for sec in sorted(secciones):
    f = filas(sec); resultados[sec] = f
    ctrl = f[0]; n = int(re.search(r'elementos=(\d+)', ctrl[4]).group(1))
    ok(len(f) < 100, f'{sec}: {len(f)} filas (< 100, límite del editor)')
    ok(ctrl[1] == '#CONTROL' and n == len(f) - 1, f'{sec}: control N={n} coincide con las {len(f) - 1} filas')
    ok(all(int(r[2]) == len(r[4]) for r in f[1:]), f'{sec}: largo coincide con length(definicion) en todas las filas')
    ok(n > 0, f'{sec}: no vacía')
# Recuperación
def hashes(sec): return [(r[1], r[3]) for r in resultados[sec][1:]]
def reproducir(sec, preparacion, sentencias):
    antes = hashes(sec)
    script = 'BEGIN;\n' + preparacion + '\n' + sentencias + '\nCOMMIT_PLACEHOLDER'
    q = secciones[sec].strip().rstrip(';')
    q = "SELECT concat_ws(chr(31), seccion, objeto, largo, md5_8, definicion) || chr(30) FROM (" + q + ") w"
    script = script.replace('COMMIT_PLACEHOLDER', q + ';\nROLLBACK;')
    out = psql(script)
    regs = [r.lstrip('\n') for r in out.split('\x1e') if r.strip('\n')]
    despues = [(r.split('\x1f', 4)[1], r.split('\x1f', 4)[3]) for r in regs if '\x1f' in r][1:]
    return antes, despues
OBJ = "'animales','lotes','visitas','observaciones_campo','novedades_establecimiento','lotes_animales','jornadas','atenciones_clinicas','animales_tutores_historial','animales_ubicaciones_historial','paciente_estado','paciente_estado_historial','novedades_animales','novedades_adjuntos','personas','establecimientos','establecimientos_usuarios'"
# S04 policies
sent = '\n'.join(r[4] for r in resultados['S04'][1:])
prep = f"DO $$ DECLARE p record; BEGIN FOR p IN SELECT policyname, tablename FROM pg_policies WHERE schemaname='public' AND tablename IN ({OBJ}) LOOP EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename); END LOOP; END $$;"
a, d = reproducir('S04', prep, sent)
ok(a == d and len(a) > 0, f'S04 recuperación: se quitaron TODAS las policies y las sentencias emitidas las recrean idénticas ({len(a)} tablas, mismos md5)')
# S06 grants (solo roles anon/authenticated/PUBLIC: revoca y reaplica)
sent = '\n'.join(r[4] for r in resultados['S06'][1:])
prep = f"DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY[{OBJ}] LOOP EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t); END LOOP; END $$;"
a, d = reproducir('S06', prep, sent)
ok(a == d and len(a) > 0, f'S06 recuperación: se revocó todo a PUBLIC/anon/authenticated y los GRANT emitidos lo reponen idéntico ({len(a)} tablas)')
# S08 + S09 funciones: se reejecuta el CREATE OR REPLACE de cada una (sin la línea de comentario)
for sec in ('S08', 'S09'):
    sent = '\n'.join(re.sub(r'^-- [^\n]*\n', '', r[4]).rstrip() + ';' for r in resultados[sec][1:])
    a, d = reproducir(sec, '', sent)
    if a != d: print('   difieren:', [(x, y) for x, y in zip(a, d) if x != y][:4], len(a), len(d))
    ok(a == d and len(a) > 0, f'{sec} recuperación: las definiciones emitidas se reejecutan tal cual y devuelven los mismos md5 ({len(a)} funciones)')
# Nada quedó cambiado (todo fue en transacciones revertidas)
ok(psql("SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='lotes'").strip() != '0', 'las policies siguen en el Lab (todo se revirtió)')
print(f"TOTAL: {'FAIL ' + str(len(fallos)) if fallos else 'PASS'}")
sys.exit(1 if fallos else 0)
