-- =============================================================================
-- En producción, Supabase carga la extensión safeupdate en las conexiones de la
-- app: todo UPDATE o DELETE sin WHERE se rechaza ("UPDATE requires a WHERE
-- clause"), también dentro de las funciones. El Postgres de estas pruebas no la
-- tiene, así que aquí se revisa el texto de las funciones vigentes.
--
-- Para cambiar una tabla de una sola fila: "where id = 1". Para cambiar o
-- vaciar una tabla completa a propósito: "where true".
--
-- Corre después de rls.test.sql, que deja el esquema "pruebas" y pruebas.afirmar.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Las sentencias UPDATE o DELETE de un cuerpo de función que no traen WHERE.
create function pruebas.sentencias_sin_where(p_cuerpo text) returns setof text
language sql immutable as $$
  select trim(regexp_replace(x.desde, '\s+', ' ', 'g'))
  from regexp_split_to_table(regexp_replace(p_cuerpo, '--[^\n]*', '', 'g'), ';') as s(sentencia)
  cross join lateral (
    -- Desde el UPDATE o el DELETE hasta el final de la sentencia. "on conflict …
    -- do update set" y "for update" no cuentan: no nombran una tabla antes de SET.
    select substring(s.sentencia from '(?i)(\m(?:update\s+[a-z_."]+\s+set|delete\s+from\s+[a-z_."]+)\M.*)$') as desde
  ) x
  where x.desde is not null and x.desde !~* '\mwhere\M';
$$;

\echo '== El revisor distingue lo que falla en producción'
do $$
begin
  perform pruebas.afirmar(
    (select array_agg(s) from pruebas.sentencias_sin_where($f$
      begin
        -- update public.a set x = 1;  (un comentario no cuenta)
        update public.ajustes set regimen = 'ordinario';
        if exists (select 1 from public.t where id = 1) then
          delete from public.periodos;
        end if;
      end;
    $f$) s) = array['update public.ajustes set regimen = ''ordinario''', 'delete from public.periodos'],
    'marca el UPDATE y el DELETE sin WHERE, aunque antes haya otro WHERE');
  perform pruebas.afirmar(
    not exists (select 1 from pruebas.sentencias_sin_where($f$
      begin
        update public.ajustes
        set regimen = 'ordinario'
        where id = 1;
        delete from public.periodos where true;
        insert into public.uvt (anio, valor) values (2026, 1)
        on conflict (anio) do update set valor = excluded.valor;
        select estado into v from public.ajustes for update;
        truncate public.cola;
      end;
    $f$)),
    'y deja pasar el WHERE en otra línea, "where true", "on conflict do update", "for update" y "truncate"');
end $$;

\echo '== Ninguna función de la app cambia o borra sin WHERE'
do $$
declare
  v_lista text;
  v_cuantas integer;
begin
  select count(*), string_agg('  ' || p.oid::regprocedure::text || ': ' || left(s.sentencia, 90), E'\n' order by p.oid::regprocedure::text)
  into v_cuantas, v_lista
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  join pg_language l on l.oid = p.prolang
  cross join lateral pruebas.sentencias_sin_where(p.prosrc) as s(sentencia)
  where n.nspname in ('public', 'privado') and l.lanname in ('plpgsql', 'sql');

  if v_cuantas > 0 then
    raise exception E'FALLO: % sentencia(s) sin WHERE; en producción fallan con "UPDATE requires a WHERE clause":\n%', v_cuantas, v_lista;
  end if;
  raise notice 'ok  todo UPDATE y DELETE de las funciones lleva WHERE';
end $$;

\echo '== Todas las pruebas de WHERE pasaron'
