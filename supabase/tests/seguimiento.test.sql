-- =============================================================================
-- Seguimiento diario, conteo completo y lista de arranque
-- (docs/PLAN-CONTABILIDAD.md, fase 12).
-- Corre después de rls, contabilidad, tesorería, compras e inventario
-- valorizado, que dejan los usuarios, los atajos y el insumo «Vaso de prueba».
-- Cada caso corre en su transacción y se deshace al final.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- El día que devuelve el tablero para una fecha.
create function pruebas.seg_dia(p_fecha date) returns jsonb
language sql as $$
  select d from jsonb_array_elements(public.seguimiento_dias(p_fecha, p_fecha) -> 'dias') d;
$$;
create function pruebas.seg_item(p_lista jsonb, p_clave text) returns jsonb
language sql immutable as $$
  select i from jsonb_array_elements(p_lista -> 'items') i where i ->> 'clave' = p_clave;
$$;
create function pruebas.seg_existencia(p_insumo text) returns numeric
language sql stable security definer as $$
  select coalesce(sum(m.cantidad), 0) from public.movimientos_inventario m
  join public.insumos i on i.id = m.insumo_id where i.nombre = p_insumo;
$$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== db:seg-01 El tablero cuenta lo de cada día y solo la administración marca'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_dia date := privado.hoy_bogota() - 200;
  v_d jsonb;
  v_lista jsonb;
begin
  v_d := pruebas.seg_dia(v_dia);
  perform pruebas.afirmar((v_d -> 'gastos' ->> 'n')::int = 0 and (v_d -> 'ingresos' ->> 'n')::int = 0
    and (v_d ->> 'mermas')::int = 0 and v_d -> 'marca' = 'null'::jsonb, 'un día sin nada sale en ceros y sin marca');

  insert into public.movimientos_financieros (fecha, tipo, categoria_id, concepto, valor, metodo_pago_id) values
    (v_dia, 'gasto', pruebas.categoria('Servicios'), 'Recibo del agua', 120000, pruebas.metodo('Efectivo')),
    (v_dia, 'gasto', pruebas.categoria('Servicios'), 'Internet', 80000, pruebas.metodo('Transferencia')),
    (v_dia, 'ingreso', pruebas.categoria('Otros ingresos'), 'Venta de cartón', 5000, pruebas.metodo('Efectivo')),
    (v_dia + 1, 'gasto', pruebas.categoria('Servicios'), 'Gas', 30000, pruebas.metodo('Efectivo'));
  insert into public.movimientos_inventario (fecha, tipo, insumo_id, cantidad, motivo) values
    (v_dia, 'merma', pruebas.insumo('Vaso de prueba'), -1, 'Dañado o roto'),
    (v_dia, 'ajuste', pruebas.insumo('Vaso de prueba'), 2, 'Conteo físico');

  v_d := pruebas.seg_dia(v_dia);
  perform pruebas.afirmar((v_d -> 'gastos' ->> 'n')::int = 2 and (v_d -> 'gastos' ->> 'total')::numeric = 200000,
    'suma los gastos del día');
  perform pruebas.afirmar((v_d -> 'ingresos' ->> 'n')::int = 1 and (v_d -> 'ingresos' ->> 'total')::numeric = 5000,
    'y los ingresos aparte');
  perform pruebas.afirmar((v_d ->> 'mermas')::int = 1 and (v_d ->> 'conteos')::int = 1, 'cuenta mermas y conteos');
  perform pruebas.afirmar((pruebas.seg_dia(v_dia + 1) -> 'gastos' ->> 'total')::numeric = 30000, 'lo del día siguiente va en su día');
  perform pruebas.afirmar(jsonb_array_length(public.seguimiento_dias(v_dia, v_dia + 6) -> 'dias') = 7
    and (public.seguimiento_dias(v_dia, v_dia + 6) -> 'dias' -> 0 ->> 'fecha')::date = v_dia + 6,
    'trae un renglón por día, del más reciente al más antiguo');

  perform public.marcar_dia(v_dia, 'revisado', '  Todo cuadra  ');
  v_d := pruebas.seg_dia(v_dia);
  perform pruebas.afirmar(v_d -> 'marca' ->> 'estado' = 'revisado' and v_d -> 'marca' ->> 'nota' = 'Todo cuadra'
    and v_d -> 'marca' ->> 'por' = 'Dueña', 'la administración marca el día revisado con su nota');
  perform public.marcar_dia(v_dia, 'sin_movimiento');
  perform pruebas.afirmar(pruebas.seg_dia(v_dia) -> 'marca' ->> 'estado' = 'sin_movimiento'
    and pruebas.seg_dia(v_dia) -> 'marca' ->> 'nota' is null, 'y puede cambiar la marca');
  perform public.marcar_dia(v_dia);
  perform pruebas.afirmar(pruebas.seg_dia(v_dia) -> 'marca' = 'null'::jsonb, 'o quitarla');

  begin
    perform public.marcar_dia(privado.hoy_bogota() + 1, 'revisado');
    raise exception 'FALLO: marcó un día futuro';
  exception when invalid_parameter_value then raise notice 'ok  no marca días que no han llegado';
  end;
  begin
    perform public.seguimiento_dias(v_dia, v_dia - 1);
    raise exception 'FALLO: aceptó fechas al revés';
  exception when invalid_parameter_value then raise notice 'ok  rechaza fechas al revés';
  end;
end $$;

-- La contadora lee, pero no marca.
select pruebas.ser('00000000-0000-0000-0000-0000000000a7');
do $$
begin
  perform pruebas.afirmar(jsonb_array_length(public.seguimiento_dias(privado.hoy_bogota() - 1, privado.hoy_bogota()) -> 'dias') = 2,
    'la contadora ve el tablero');
  begin
    perform public.marcar_dia(privado.hoy_bogota(), 'revisado');
    raise exception 'FALLO: la contadora marcó un día';
  exception when insufficient_privilege then raise notice 'ok  la contadora no marca días';
  end;
end $$;

-- La operadora de bodega no ve el tablero ni escribe la tabla.
select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
do $$
begin
  begin
    perform public.seguimiento_dias(privado.hoy_bogota(), privado.hoy_bogota());
    raise exception 'FALLO: la bodega vio el tablero';
  exception when insufficient_privilege then raise notice 'ok  sin permiso de contabilidad no ve el tablero';
  end;
  begin
    insert into public.seguimiento_dias (fecha, estado) values (privado.hoy_bogota(), 'revisado');
    raise exception 'FALLO: escribió la tabla directo';
  exception when insufficient_privilege then raise notice 'ok  nadie escribe la tabla directo';
  end;
end $$;
rollback;

\echo '== db:seg-02 El conteo completo ajusta solo las diferencias, todo o nada'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_antes numeric;
  v_r jsonb;
  v_toma bigint;
  v_uuid uuid := gen_random_uuid();
begin
  -- Inicio de la práctica hace 10 días: lo de antes es el inventario con que se arranca.
  perform public.reiniciar_contabilidad(privado.hoy_bogota() - 10, false);
  v_antes := pruebas.seg_existencia('Vaso de prueba');

  v_r := public.registrar_toma_fisica(privado.hoy_bogota() - 12,
    jsonb_build_array(jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', v_antes + 5)), v_uuid);
  v_toma := (v_r ->> 'toma_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'ajustes')::int = 1 and pruebas.seg_existencia('Vaso de prueba') = v_antes + 5,
    'la diferencia queda como un ajuste y la existencia es lo contado');
  perform pruebas.afirmar((select tipo = 'ajuste' and motivo = 'Conteo físico completo' and cantidad = 5
    from public.movimientos_inventario where toma_id = v_toma), 'el ajuste es un conteo físico con su toma');
  perform pruebas.afirmar(pruebas.vigente('movimientos_inventario',
    (select id from public.movimientos_inventario where toma_id = v_toma)) is null,
    'un conteo anterior al inicio no se contabiliza');
  perform pruebas.afirmar(not exists (select 1 from public.cola_contable q where q.origen_tabla = 'movimientos_inventario'
    and q.origen_id = (select id from public.movimientos_inventario where toma_id = v_toma) and q.estado <> 'omitido'),
    'ni queda pendiente por contabilizar');
  perform pruebas.afirmar((public.registrar_toma_fisica(privado.hoy_bogota() - 12,
    jsonb_build_array(jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', 0)), v_uuid) ->> 'repetido')::boolean
    and pruebas.seg_existencia('Vaso de prueba') = v_antes + 5, 'un reintento no cuenta dos veces');

  v_r := public.registrar_toma_fisica(privado.hoy_bogota(),
    jsonb_build_array(jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', v_antes + 5)), null);
  perform pruebas.afirmar((v_r ->> 'ajustes')::int = 0 and (select items_contados = 1 and ajustes = 0
    from public.tomas_fisicas where id = (v_r ->> 'toma_id')::bigint), 'si lo contado es lo que hay, no ajusta nada');

  v_r := public.registrar_toma_fisica(privado.hoy_bogota(),
    jsonb_build_array(jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', v_antes + 3)), null);
  -- Lo valoriza y lo contabiliza el mismo camino de cualquier conteo (db:inv-06).
  perform pruebas.afirmar(exists (select 1 from public.cola_contable q
    where q.origen_tabla = 'movimientos_inventario' and q.evento = 'faltante_inventario'
      and q.origen_id = (select id from public.movimientos_inventario where toma_id = (v_r ->> 'toma_id')::bigint)),
    'un faltante después del inicio va a contabilizarse como cualquier conteo');

  begin
    perform public.registrar_toma_fisica(privado.hoy_bogota(), jsonb_build_array(
      jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', 1),
      jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', -2)), null);
    raise exception 'FALLO: aceptó una cantidad negativa';
  exception when invalid_parameter_value then raise notice 'ok  rechaza lo contado negativo';
  end;
  perform pruebas.afirmar(pruebas.seg_existencia('Vaso de prueba') = v_antes + 3, 'y no deja nada a medias');
  begin
    perform public.registrar_toma_fisica(privado.hoy_bogota(), jsonb_build_array(
      jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', 1),
      jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', 2)), null);
    raise exception 'FALLO: aceptó un insumo repetido';
  exception when invalid_parameter_value then raise notice 'ok  rechaza un insumo repetido';
  end;
  begin
    perform public.registrar_toma_fisica(privado.hoy_bogota() + 1,
      jsonb_build_array(jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', 1)), null);
    raise exception 'FALLO: aceptó un conteo futuro';
  exception when invalid_parameter_value then raise notice 'ok  rechaza un conteo con fecha futura';
  end;
  begin
    insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo, toma_id)
    values ('ajuste', pruebas.insumo('Vaso de prueba'), 1, 'Conteo', (select max(id) from public.tomas_fisicas));
    raise exception 'FALLO: escribió un ajuste con toma a mano';
  exception when insufficient_privilege then raise notice 'ok  un ajuste con toma solo lo escribe el conteo completo';
  end;
end $$;

-- La bodega (permiso de inventario) cuenta; la de ferias no.
select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
select pruebas.afirmar((public.registrar_toma_fisica(privado.hoy_bogota(),
  jsonb_build_array(jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', 0)), null) ->> 'ajustes')::int = 1,
  'la operadora con Inventario hace el conteo completo');
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
do $$
begin
  perform public.registrar_toma_fisica(privado.hoy_bogota(),
    jsonb_build_array(jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', 0)), null);
  raise exception 'FALLO: la de ferias contó el inventario';
exception when insufficient_privilege then raise notice 'ok  sin permiso de inventario no cuenta';
end $$;
rollback;

\echo '== db:seg-03 La lista de arranque refleja los datos; las marcas son de la administración'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_l jsonb;
  v_faltan integer;
begin
  v_l := public.lista_arranque(privado.hoy_bogota());
  v_faltan := (v_l ->> 'faltan')::int;
  perform pruebas.afirmar(jsonb_array_length(v_l -> 'items') = 14, 'la lista tiene sus 14 puntos');
  perform pruebas.afirmar(not (pruebas.seg_item(v_l, 'conteo') ->> 'hecho')::boolean, 'sin conteo reciente, falta el conteo');
  perform pruebas.afirmar(not (pruebas.seg_item(v_l, 'usuarios') ->> 'hecho')::boolean
    and (pruebas.seg_item(v_l, 'usuarios') ->> 'manual')::boolean, 'revisar usuarios lo marca la administración');

  perform public.registrar_toma_fisica(privado.hoy_bogota() - 1,
    jsonb_build_array(jsonb_build_object('insumo_id', pruebas.insumo('Vaso de prueba'), 'contado', 0)), null);
  perform public.marcar_arranque('usuarios', true);
  v_l := public.lista_arranque(privado.hoy_bogota());
  perform pruebas.afirmar((pruebas.seg_item(v_l, 'conteo') ->> 'hecho')::boolean
    and (pruebas.seg_item(v_l, 'usuarios') ->> 'hecho')::boolean and (v_l ->> 'faltan')::int = v_faltan - 2,
    'un conteo de ayer y la marca cuentan como hechos');
  perform pruebas.afirmar(not (pruebas.seg_item(public.lista_arranque(privado.hoy_bogota() + 10), 'conteo') ->> 'hecho')::boolean,
    'para una fecha 10 días después, ese conteo ya no sirve');
  perform public.marcar_arranque('usuarios', false);
  perform pruebas.afirmar(not (pruebas.seg_item(public.lista_arranque(privado.hoy_bogota()), 'usuarios') ->> 'hecho')::boolean,
    'la marca se puede quitar');

  -- Los datos de la empresa y la UVT del año.
  perform pruebas.afirmar((pruebas.seg_item(v_l, 'uvt') ->> 'anio')::int = extract(year from privado.hoy_bogota())::int,
    'la UVT que pide es la del año de la fecha');
  reset role;
  update public.ajustes_negocio set nit = '901234567';
  set local role authenticated;
  perform pruebas.afirmar((pruebas.seg_item(public.lista_arranque(privado.hoy_bogota()), 'nit') ->> 'hecho')::boolean,
    'con el NIT puesto, ese punto está hecho');

  perform pruebas.afirmar((v_l ->> 'manuales')::int = (select count(*) from public.comprobantes
    where origen_tabla is null and reversa_de is null), 'cuenta los asientos hechos a mano que se borrarían');

  begin
    perform public.marcar_arranque('nit', true);
    raise exception 'FALLO: marcó a mano un punto automático';
  exception when invalid_parameter_value then raise notice 'ok  los puntos automáticos no se marcan a mano';
  end;
end $$;

select pruebas.ser('00000000-0000-0000-0000-0000000000a7');
do $$
begin
  perform pruebas.afirmar(jsonb_array_length(public.lista_arranque() -> 'items') = 14, 'la contadora ve la lista');
  perform public.marcar_arranque('catalogo', true);
  raise exception 'FALLO: la contadora marcó la lista';
exception when insufficient_privilege then raise notice 'ok  la contadora no marca la lista';
end $$;

select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
do $$
begin
  perform public.lista_arranque();
  raise exception 'FALLO: la bodega vio la lista';
exception when insufficient_privilege then raise notice 'ok  sin permiso de contabilidad no ve la lista';
end $$;
rollback;

\echo '== db:seg Tablas nuevas con RLS y sin permisos para anon'
select pruebas.afirmar((
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in ('seguimiento_dias', 'tomas_fisicas', 'arranque_marcas') and c.relrowsecurity) = 3,
  'las tablas nuevas tienen RLS');
select pruebas.afirmar(not has_function_privilege('anon', 'public.registrar_toma_fisica(date, jsonb, uuid)', 'execute')
  and not has_table_privilege('anon', 'public.tomas_fisicas', 'select'), 'anon no cuenta ni lee');
