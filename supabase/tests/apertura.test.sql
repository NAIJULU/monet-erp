-- =============================================================================
-- Apertura guiada (docs/PLAN-CONTABILIDAD.md, fase 13).
-- Corre después de rls, contabilidad y tesorería, que dejan los usuarios y las
-- cajas. Trae su propio insumo, equipo y socios. Cada caso se deshace al final.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create function pruebas.ap_cuenta(p_codigo text) returns bigint
language sql stable security definer as $$ select id from public.cuentas_contables where codigo = p_codigo; $$;
create function pruebas.ap_caja(p_nombre text) returns bigint
language sql stable security definer as $$ select id from public.cuentas_tesoreria where nombre = p_nombre; $$;
create function pruebas.ap_tercero(p_nombre text) returns bigint
language sql stable security definer as $$ select id from public.terceros where nombre = p_nombre; $$;
-- Valor de las líneas de un comprobante en una cuenta y un lado (y, si se da, un tercero).
create function pruebas.ap_linea(p_comprobante bigint, p_codigo text, p_lado text, p_tercero bigint default null) returns numeric
language sql stable security definer as $$
  select coalesce(sum(case when p_lado = 'debito' then l.debito else l.credito end), 0)
  from public.comprobante_lineas l join public.cuentas_contables c on c.id = l.cuenta_id
  where l.comprobante_id = p_comprobante and c.codigo = p_codigo
    and (p_tercero is null or l.tercero_id = p_tercero);
$$;
create function pruebas.ap_sumar(p_lista jsonb, p_campo text) returns numeric
language sql immutable as $$ select coalesce(sum((x ->> p_campo)::numeric), 0) from jsonb_array_elements(p_lista) x; $$;
create function pruebas.ap_vigentes() returns bigint
language sql stable security definer as $$
  select count(*) from public.comprobantes k
  where k.origen_tabla = 'aperturas' and k.reversa_de is null
    and not exists (select 1 from public.comprobantes r where r.reversa_de = k.id);
$$;
-- Dentro de una sola transacción de prueba, reiniciar otra vez necesita que las
-- verificaciones diferidas de los comprobantes ya hechos se corran primero.
create function pruebas.ap_reiniciar(p_fecha date) returns void
language plpgsql as $$
begin
  set constraints all immediate;
  set constraints all deferred;
  perform public.reiniciar_contabilidad(p_fecha, false);
end;
$$;
create function pruebas.ap_item(p_lista jsonb, p_clave text) returns jsonb
language sql immutable as $$ select i from jsonb_array_elements(p_lista -> 'items') i where i ->> 'clave' = p_clave; $$;
create function pruebas.ap_falla(p_sql text, p_patron text, p_mensaje text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm like '%' || p_patron || '%' then
      raise notice 'ok  %', p_mensaje;
      return;
    end if;
    raise exception 'FALLO: % (dijo: %)', p_mensaje, sqlerrm;
  end;
  raise exception 'FALLO: % (no falló)', p_mensaje;
end;
$$;
grant execute on all functions in schema pruebas to authenticated;

-- Lo que la apertura toma del negocio: un insumo con costo, un equipo y dos socios.
-- Se crea dentro de cada caso para que se deshaga con él.
create function pruebas.ap_preparar() returns void
language sql security definer as $$
  insert into public.insumos (nombre, tipo, unidad_base) values ('Harina de apertura', 'ingrediente', 'g');
  insert into public.insumo_costos (insumo_id, costo_unitario, estado_dato)
    values ((select id from public.insumos where nombre = 'Harina de apertura'), 2, 'confirmado');
  insert into public.terceros (nombre, es_socio) values ('Socia A de apertura', true), ('Socio B de apertura', true);
  insert into public.terceros (nombre, es_proveedor) values ('Proveedor de apertura', true);
  insert into public.activos_fijos (descripcion, fecha_compra, costo, depreciacion_inicial)
    values ('Nevera de apertura', privado.hoy_bogota() - 400, 2000000, 500000);
$$;

\echo '== db:ap-01 La apertura cuadra: dinero, inventario y equipos contra el aporte de cada socio'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
select pruebas.ap_preparar();
set local role authenticated;
do $$
declare
  v_ini date := privado.hoy_bogota() - 5;
  v_a jsonb;
  v_inv_antes numeric;
  v_inv numeric;
  v_equipos numeric;
  v_desgaste numeric;
  v_neto numeric;
  v_comp bigint;
  v_uuid uuid := gen_random_uuid();
  v_tes jsonb;
  v_socios jsonb;
  v_a_socia numeric;
begin
  perform public.reiniciar_contabilidad(v_ini, false);
  v_a := public.apertura(v_ini);
  perform pruebas.afirmar(v_a ->> 'estado' = 'sin_preparar' and (v_a ->> 'fecha')::date = v_ini,
    'sin guardar, la apertura del día de inicio está sin preparar');
  v_inv_antes := pruebas.ap_sumar(v_a -> 'valores' -> 'inventario', 'valor');

  -- El conteo del día anterior al inicio es el inventario con que se arranca.
  perform public.registrar_toma_fisica(v_ini - 1, jsonb_build_array(jsonb_build_object(
    'insumo_id', (select id from public.insumos where nombre = 'Harina de apertura'), 'contado', 5000)), null);
  v_a := public.apertura(v_ini);
  v_inv := pruebas.ap_sumar(v_a -> 'valores' -> 'inventario', 'valor');
  perform pruebas.afirmar(v_inv = v_inv_antes + 10000, 'el inventario contado entra a su costo (5.000 g a $2)');
  perform pruebas.afirmar(exists (select 1 from jsonb_array_elements(v_a -> 'valores' -> 'equipos') e
    where e ->> 'descripcion' = 'Nevera de apertura' and (e ->> 'costo')::numeric = 2000000 and (e ->> 'desgaste')::numeric = 500000),
    'trae los equipos que ya tenía el negocio, con lo ya desgastado');
  perform pruebas.afirmar(jsonb_array_length(v_a -> 'tesoreria') >= 2 and jsonb_array_length(v_a -> 'socios_disponibles') >= 2,
    'ofrece las cajas y los socios');
  v_equipos := pruebas.ap_sumar(v_a -> 'valores' -> 'equipos', 'costo');
  v_desgaste := pruebas.ap_sumar(v_a -> 'valores' -> 'equipos', 'desgaste');

  v_tes := jsonb_build_array(
    jsonb_build_object('cuenta_tesoreria_id', pruebas.ap_caja('Caja menor (efectivo)'), 'valor', 300000),
    jsonb_build_object('cuenta_tesoreria_id', pruebas.ap_caja('Banco'), 'valor', 1200000));
  v_socios := jsonb_build_array(
    jsonb_build_object('tercero_id', pruebas.ap_tercero('Socia A de apertura'), 'porcentaje', 60),
    jsonb_build_object('tercero_id', pruebas.ap_tercero('Socio B de apertura'), 'porcentaje', 40));

  -- Lo que no se deja guardar.
  perform pruebas.ap_falla(format('select public.guardar_apertura(%L, %L, %L)', v_ini, v_tes,
    jsonb_build_array(jsonb_build_object('tercero_id', pruebas.ap_tercero('Socia A de apertura'), 'porcentaje', 90))),
    'deben sumar 100', 'los porcentajes de los socios deben sumar 100');
  perform pruebas.ap_falla(format('select public.guardar_apertura(%L, %L, %L)', v_ini, v_tes,
    jsonb_build_array(jsonb_build_object('tercero_id', pruebas.ap_tercero('Proveedor de apertura'), 'porcentaje', 100))),
    'no está registrado como socio', 'solo entran socios');
  perform pruebas.ap_falla(format('select public.guardar_apertura(%L, %L, %L)', v_ini, v_tes, '[]'),
    'Elige a los socios', 'sin socios no guarda');
  perform pruebas.ap_falla(format('select public.guardar_apertura(%L, %L, %L)', v_ini - 1, v_tes, v_socios),
    'anterior al inicio', 'no se abre antes del inicio de la contabilidad');
  perform pruebas.ap_falla(format('select public.guardar_apertura(%L, %L, %L)', v_ini,
    jsonb_build_array(jsonb_build_object('cuenta_tesoreria_id', pruebas.ap_caja('Banco'), 'valor', -1)), v_socios),
    'cero o más', 'el dinero no va negativo');
  perform pruebas.afirmar(not exists (select 1 from public.aperturas), 'lo rechazado no deja nada guardado');

  v_a := public.guardar_apertura(v_ini, v_tes, v_socios, 'Saldos del día de inicio', v_uuid);
  perform pruebas.afirmar(v_a ->> 'estado' = 'registrada' and v_a -> 'comprobante' ->> 'tipo' = 'AP',
    'en el día de inicio se registra de una vez como AP');
  v_comp := (v_a -> 'comprobante' ->> 'id')::bigint;
  v_neto := 300000 + 1200000 + v_inv + v_equipos - v_desgaste;
  perform pruebas.afirmar(pruebas.ap_linea(v_comp, '110505', 'debito') = 300000
    and pruebas.ap_linea(v_comp, '111005', 'debito') = 1200000, 'el dinero de cada caja y banco entra a su cuenta');
  perform pruebas.afirmar(pruebas.ap_linea(v_comp, '152005', 'debito') = v_equipos
    and pruebas.ap_linea(v_comp, '159205', 'credito') = v_desgaste, 'los equipos entran a su costo y lo desgastado aparte');
  perform pruebas.afirmar((select sum(l.debito) from public.comprobante_lineas l join public.cuentas_contables c on c.id = l.cuenta_id
    where l.comprobante_id = v_comp and c.codigo like '14%') = v_inv, 'el inventario entra por sus cuentas');
  v_a_socia := round(v_neto * 0.6, 2);
  perform pruebas.afirmar(pruebas.ap_linea(v_comp, '310505', 'credito', pruebas.ap_tercero('Socia A de apertura')) = v_a_socia
    and pruebas.ap_linea(v_comp, '310505', 'credito', pruebas.ap_tercero('Socio B de apertura')) = v_neto - v_a_socia,
    'cada socio aporta su parte y al último le toca el redondeo');
  perform pruebas.afirmar((select origen_tabla = 'aperturas' from public.comprobantes where id = v_comp),
    'el comprobante sabe que salió de la apertura');

  perform pruebas.afirmar((public.guardar_apertura(v_ini, v_tes, v_socios, null, v_uuid) ->> 'repetido')::boolean
    and pruebas.ap_vigentes() = 1, 'un reintento no registra dos veces');

  v_a := public.guardar_apertura(v_ini, v_tes, jsonb_build_array(
    jsonb_build_object('tercero_id', pruebas.ap_tercero('Socia A de apertura'), 'porcentaje', 50),
    jsonb_build_object('tercero_id', pruebas.ap_tercero('Socio B de apertura'), 'porcentaje', 50)), null, gen_random_uuid());
  perform pruebas.afirmar(pruebas.ap_vigentes() = 1 and (v_a -> 'comprobante' ->> 'id')::bigint <> v_comp
    and exists (select 1 from public.comprobantes where reversa_de = v_comp),
    'al corregirla se reversa la anterior y queda una sola vigente');
  perform pruebas.afirmar(pruebas.ap_linea((v_a -> 'comprobante' ->> 'id')::bigint, '310505', 'credito',
    pruebas.ap_tercero('Socio B de apertura')) = v_neto - round(v_neto * 0.5, 2), 'con el nuevo reparto');
end
$$;
rollback;

\echo '== db:ap-02 Preparada para otro día, se registra sola como AP-1 al reiniciar con esa fecha'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
select pruebas.ap_preparar();
set local role authenticated;
do $$
declare
  v_ini date := privado.hoy_bogota() - 5;
  v_dia date := privado.hoy_bogota() + 10;
  v_a jsonb;
  v_socios jsonb := jsonb_build_array(jsonb_build_object('tercero_id', pruebas.ap_tercero('Socia A de apertura'), 'porcentaje', 100));
begin
  perform pruebas.ap_reiniciar(v_ini);
  v_a := public.guardar_apertura(v_dia, jsonb_build_array(
    jsonb_build_object('cuenta_tesoreria_id', pruebas.ap_caja('Caja menor (efectivo)'), 'valor', 50000)), v_socios, null, null);
  perform pruebas.afirmar(v_a ->> 'estado' = 'preparada' and v_a -> 'comprobante' = 'null'::jsonb
    and not exists (select 1 from public.comprobantes where origen_tabla = 'aperturas'),
    'para un día posterior al inicio queda preparada, sin comprobante');
  perform pruebas.afirmar((public.apertura(null) ->> 'fecha')::date = v_dia, 'sin fecha, muestra la preparada');

  perform pruebas.ap_reiniciar(v_ini);
  perform pruebas.afirmar(not exists (select 1 from public.comprobantes where origen_tabla = 'aperturas'),
    'reiniciar con otra fecha no la registra');

  perform pruebas.ap_reiniciar(v_dia);
  perform pruebas.afirmar((select tipo = 'AP' and numero = 1 from public.comprobantes where origen_tabla = 'aperturas'),
    'reiniciar con su fecha la registra como AP-1');
  perform pruebas.afirmar(public.apertura(v_dia) ->> 'estado' = 'registrada', 'y queda registrada');
  perform pruebas.afirmar(pruebas.ap_linea((select id from public.comprobantes where origen_tabla = 'aperturas'), '110505', 'debito') = 50000,
    'con lo que se escribió');

  perform pruebas.ap_reiniciar(v_dia);
  perform pruebas.afirmar(pruebas.ap_vigentes() = 1 and (select numero from public.comprobantes where origen_tabla = 'aperturas') = 1,
    'reiniciar otra vez la vuelve a registrar como AP-1, una sola');
end
$$;
rollback;

\echo '== db:ap-03 La lista de arranque revisa sola la apertura; solo edita quien tiene permiso'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
select pruebas.ap_preparar();
set local role authenticated;
do $$
declare
  v_ini date := privado.hoy_bogota() - 5;
begin
  perform public.reiniciar_contabilidad(v_ini, false);
  perform pruebas.afirmar(not (pruebas.ap_item(public.lista_arranque(v_ini), 'apertura') ->> 'hecho')::boolean
    and not (pruebas.ap_item(public.lista_arranque(v_ini), 'apertura') ->> 'manual')::boolean,
    'sin apertura el punto está pendiente y no se marca a mano');
  perform public.guardar_apertura(v_ini, '[]', jsonb_build_array(
    jsonb_build_object('tercero_id', pruebas.ap_tercero('Socia A de apertura'), 'porcentaje', 100)), null, null);
  perform pruebas.afirmar((pruebas.ap_item(public.lista_arranque(v_ini), 'apertura') ->> 'hecho')::boolean,
    'con la apertura guardada queda hecho');
  perform pruebas.afirmar((public.lista_arranque(v_ini) ->> 'manuales')::int = 0, 'la apertura no cuenta como asiento a mano');
  perform pruebas.afirmar(jsonb_array_length(public.lista_arranque(v_ini) -> 'items') = 14, 'la lista sigue con 14 puntos');
  begin
    perform public.marcar_arranque('apertura', true);
    raise exception 'FALLO: marcó la apertura a mano';
  exception when invalid_parameter_value then raise notice 'ok  la apertura ya no se marca a mano';
  end;
  perform pruebas.ap_falla(format('select privado.reversar_manual(%s, %L, null)',
    (select id from public.comprobantes where origen_tabla = 'aperturas'), 'prueba'),
    'salió de la operación', 'el AP de la apertura no se reversa a mano: se corrige la apertura');
end
$$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a7');
select pruebas.ap_preparar();
set local role authenticated;
do $$
begin
  perform pruebas.afirmar(public.apertura(null) ->> 'estado' is not null, 'la contadora ve la apertura');
  begin
    perform public.guardar_apertura(privado.hoy_bogota(), '[]', jsonb_build_array(
      jsonb_build_object('tercero_id', pruebas.ap_tercero('Socia A de apertura'), 'porcentaje', 100)), null, null);
    raise exception 'FALLO: la contadora guardó la apertura';
  exception when insufficient_privilege then raise notice 'ok  la contadora no la cambia';
  end;
end
$$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
select pruebas.ap_preparar();
set local role authenticated;
do $$
begin
  begin
    perform public.apertura(null);
    raise exception 'FALLO: bodega vio la apertura';
  exception when insufficient_privilege then raise notice 'ok  quien no ve contabilidad no ve la apertura';
  end;
  perform pruebas.afirmar(not exists (select 1 from public.aperturas) and not exists (select 1 from public.apertura_socios),
    'ni sus tablas');
  begin
    insert into public.aperturas (fecha) values (privado.hoy_bogota());
    raise exception 'FALLO: escribió la tabla a mano';
  exception when insufficient_privilege then raise notice 'ok  las tablas no se escriben a mano';
  end;
end
$$;
rollback;

begin;
set local role anon;
do $$
begin
  begin
    perform public.apertura(null);
    raise exception 'FALLO: anon vio la apertura';
  exception when insufficient_privilege then raise notice 'ok  anon no la ve';
  end;
end
$$;
rollback;
