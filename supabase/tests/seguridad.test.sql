-- =============================================================================
-- Fase 14: revisión antes del arranque (20261227090000_seguridad_f14.sql).
-- Usa los usuarios de rls.test.sql (d1 pedidos, a1 caja, c1 mayorista) y de
-- contabilidad.test.sql (a7 contadora), y pruebas.ser / pruebas.afirmar.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000c9', 'apagado@monet.test',
     json_build_object('rol','mayorista','activo',false,'cliente_id',(select id from public.clientes where nombre = 'Restaurante Pargo Rojo'))::jsonb);

-- db:sec-01 -------------------------------------------------------------------
\echo '== db:sec-01 consultar_precio con cliente vacío'
create function pruebas.precio_negado(p_uid uuid) returns boolean
language plpgsql as $$
begin
  perform pruebas.ser(p_uid);
  set local role authenticated;
  perform * from public.consultar_precio(null, 1, 30);
  reset role;
  return false;
exception when insufficient_privilege then
  reset role;
  return true;
end;
$$;
begin;
select pruebas.afirmar(pruebas.precio_negado('00000000-0000-0000-0000-0000000000a1'), 'db:sec-01 la operadora sin pedidos no consulta precios con cliente vacío');
select pruebas.afirmar(pruebas.precio_negado('00000000-0000-0000-0000-0000000000a7'), 'db:sec-01 la contadora tampoco');
select pruebas.afirmar(pruebas.precio_negado('00000000-0000-0000-0000-0000000000c9'), 'db:sec-01 ni un mayorista desactivado');
select pruebas.afirmar(pruebas.precio_negado('00000000-0000-0000-0000-0000000000c1'), 'db:sec-01 ni el mayorista activo con cliente vacío');
select pruebas.afirmar(pruebas.precio_negado('00000000-0000-0000-0000-0000000000d1'), 'db:sec-01 con cliente vacío no hay precio ni para pedidos');
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
do $$
begin
  perform * from public.consultar_precio(privado.mi_cliente_id(), 1, 30);
  raise notice 'ok  db:sec-01 el mayorista sigue consultando sus propios precios';
end $$;
rollback;

-- db:sec-02 -------------------------------------------------------------------
\echo '== db:sec-02 el mayorista solo cambia el estado de su pedido'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
do $$
declare
  v_id bigint;
  v_antes public.pedidos;
  v_despues public.pedidos;
begin
  v_id := public.crear_pedido_portal('[{"presentacion_id":1,"cantidad":12}]'::jsonb, null, 'Para el viernes');
  select * into v_antes from public.pedidos where id = v_id;
  perform pruebas.afirmar(v_antes.facturar_a is null, 'db:sec-02 el portal no elige a nombre de quién va la factura');
  update public.pedidos
     set estado = 'cancelado', fecha_pedido = '2020-01-01', notas = 'cambiada', facturar_a = 'consumidor_final',
         creado_en = '2020-01-01', fecha_solicitada = '2020-01-02'
   where id = v_id;
  select * into v_despues from public.pedidos where id = v_id;
  perform pruebas.afirmar(v_despues.estado = 'cancelado', 'db:sec-02 el mayorista cancela su pedido directamente');
  perform pruebas.afirmar(
    v_despues.fecha_pedido = v_antes.fecha_pedido and v_despues.notas is not distinct from v_antes.notas
      and v_despues.facturar_a is null and v_despues.creado_en = v_antes.creado_en
      and v_despues.fecha_solicitada is not distinct from v_antes.fecha_solicitada,
    'db:sec-02 al cancelar no cambia la fecha, las notas, la factura ni la creación');
end $$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
do $$
declare
  v_id bigint;
begin
  insert into public.pedidos (cliente_id, origen, facturar_a, creado_en)
  values (privado.mi_cliente_id(), 'portal', 'consumidor_final', '2020-01-01')
  returning id into v_id;
  perform pruebas.afirmar((select facturar_a is null and creado_en > now() - interval '1 minute' from public.pedidos where id = v_id),
    'db:sec-02 al crear directamente, facturar_a y creado_en los pone el sistema');
exception when insufficient_privilege then
  raise notice 'ok  db:sec-02 el mayorista ni siquiera crea pedidos directamente';
end $$;
rollback;

-- Quien tiene pedidos sigue cambiando lo demás.
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d1');
set local role authenticated;
do $$
declare
  v_id bigint;
begin
  v_id := public.crear_pedido((select id from public.clientes where nombre = 'Restaurante Pargo Rojo'), '[{"presentacion_id":1,"cantidad":3}]'::jsonb);
  update public.pedidos set notas = 'Llamar antes' where id = v_id;
  perform pruebas.afirmar((select notas = 'Llamar antes' from public.pedidos where id = v_id), 'db:sec-02 ventas sigue editando las notas del pedido');
end $$;
rollback;

-- db:sec-03 -------------------------------------------------------------------
\echo '== db:sec-03 lecturas restringidas'
select pruebas.afirmar((select count(*) from public.ajustes_negocio) = 1, 'hay ajustes del negocio');

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.ajustes_negocio) = 0, 'db:sec-03 el mayorista no lee los ajustes del negocio (ni la nota de costos)');
select pruebas.afirmar((select count(*) from public.ajustes_facturacion) = 0 and (select count(*) from public.documentos_electronicos) = 0,
  'db:sec-03 el mayorista no ve la facturación electrónica');
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a7');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.ajustes_negocio) = 1, 'db:sec-03 la contadora sí lee los ajustes del negocio');
select pruebas.afirmar((select count(*) from public.ajustes_facturacion) = 1, 'db:sec-03 la contadora ve la facturación electrónica');
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a1');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.ajustes_negocio) = 1, 'db:sec-03 el equipo sigue leyendo los ajustes del negocio');
select pruebas.afirmar((select count(*) from public.ajustes_facturacion) = 0 and (select count(*) from public.documentos_electronicos) = 0,
  'db:sec-03 la operadora sin pedidos, compras, ferias ni contabilidad no ve la facturación electrónica');
do $$
begin
  perform public.control_facturacion();
  raise exception 'FALLO: la operadora sin permiso leyó el control de facturación';
exception when insufficient_privilege then
  raise notice 'ok  db:sec-03 ni el control de facturación';
end $$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d1');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.ajustes_facturacion) = 1, 'db:sec-03 ventas (pedidos) ve la facturación electrónica');
select pruebas.afirmar(public.control_facturacion() is not null, 'db:sec-03 y su control');
rollback;

drop function pruebas.precio_negado(uuid);
