-- BIT-19 — Ayudantes de prueba (esquema t19): simulan JWT + rol authenticated/anon y devuelven el resultado como texto.
CREATE SCHEMA IF NOT EXISTS t19;
CREATE TABLE IF NOT EXISTS t19.res(n serial PRIMARY KEY, nombre text, ok boolean, obtenido text, esperado text);
-- run: ejecuta un comando (DML/RPC) como usuario; confirma restricciones diferidas (como un COMMIT); devuelve 'OK' o 'ERR:SQLSTATE:mensaje'.
CREATE OR REPLACE FUNCTION t19.run(uid uuid, cmd text, rol text DEFAULT 'authenticated') RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text; n int;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(uid::text,''), true);
    PERFORM set_config('request.jwt.claims', CASE WHEN uid IS NULL THEN '{}' ELSE json_build_object('sub',uid,'role',rol)::text END, true);
    EXECUTE 'SET LOCAL ROLE ' || rol;
    EXECUTE cmd;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claim.sub','',true); PERFORM set_config('request.jwt.claims','{}',true);
    RETURN 'OK:' || n;
  EXCEPTION WHEN OTHERS THEN
    r := 'ERR:' || SQLSTATE || ':' || SQLERRM;
    RETURN r;
  END;
END $$;
-- q: consulta como usuario; devuelve las filas (primera columna) concatenadas y ordenadas, o 'ERR:...'.
CREATE OR REPLACE FUNCTION t19.q(uid uuid, qry text, rol text DEFAULT 'authenticated') RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(uid::text,''), true);
    PERFORM set_config('request.jwt.claims', CASE WHEN uid IS NULL THEN '{}' ELSE json_build_object('sub',uid,'role',rol)::text END, true);
    EXECUTE 'SET LOCAL ROLE ' || rol;
    EXECUTE 'SELECT coalesce(string_agg(x::text, '','' ORDER BY x::text), '''') FROM (' || qry || ') t(x)' INTO r;
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claim.sub','',true); PERFORM set_config('request.jwt.claims','{}',true);
    RETURN r;
  EXCEPTION WHEN OTHERS THEN
    RETURN 'ERR:' || SQLSTATE || ':' || SQLERRM;
  END;
END $$;
-- t: registra un caso. 'esperado' admite prefijo '~' = el obtenido debe EMPEZAR con ese texto.
CREATE OR REPLACE FUNCTION t19.t(nombre text, obtenido text, esperado text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO t19.res(nombre, ok, obtenido, esperado) VALUES (nombre,
    coalesce(CASE WHEN left(esperado,1)='~' THEN left(obtenido, length(esperado)-1) = substr(esperado,2) ELSE obtenido = esperado END, false),
    obtenido, esperado);
$$;
-- ids de usuario
CREATE OR REPLACE FUNCTION t19.u(k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('a0000000-0000-0000-0000-00000000000' || CASE k WHEN 'admin' THEN 1 WHEN 'prof' THEN 2 WHEN 'op1' THEN 3 WHEN 'op2' THEN 4
     WHEN 'asis' THEN 5 WHEN 'inact' THEN 6 WHEN 'profE2' THEN 7 END)::uuid $$;
CREATE OR REPLACE FUNCTION t19.a(i int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('c0000000-0000-0000-0000-00000000000' || i)::uuid $$;
CREATE OR REPLACE FUNCTION t19.e(i int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('e0000000-0000-0000-0000-00000000000' || i)::uuid $$;
CREATE OR REPLACE FUNCTION t19.b(i int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('d0000000-0000-0000-0000-00000000000' || i)::uuid $$;
GRANT USAGE ON SCHEMA t19 TO authenticated, anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t19 TO authenticated, anon;
