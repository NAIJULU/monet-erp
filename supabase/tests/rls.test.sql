-- =============================================================================
-- Pruebas de permisos (RLS) por rol. Se ejecutan con scripts/probar-db.sh
-- sobre un Postgres local con supabase/tests/stub_supabase.sql.
-- Cada bloque falla con "FALLO: ..." si una regla no se cumple.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create schema pruebas;
grant usage on schema pruebas to authenticated, anon;

create function pruebas.ser(p_uid uuid) returns void
language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;
grant execute on function pruebas.ser(uuid) to authenticated, anon;

create function pruebas.afirmar(p_condicion boolean, p_mensaje text) returns void
language plpgsql as $$
begin
  if p_condicion is distinct from true then
    raise exception 'FALLO: %', p_mensaje;
  end if;
  raise notice 'ok  %', p_mensaje;
end;
$$;
grant execute on function pruebas.afirmar(boolean, text) to authenticated, anon;

-- -----------------------------------------------------------------------------
-- Usuarios de prueba (como lo haría la Edge Function con app_metadata)
-- -----------------------------------------------------------------------------
insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@monet.test', '{"rol":"admin","activo":true,"nombre":"Dueña"}'),
  ('00000000-0000-0000-0000-0000000000f1', 'feria@monet.test', '{"rol":"operador","activo":true,"permisos":{"ferias":true}}'),
  ('00000000-0000-0000-0000-0000000000b1', 'bodega@monet.test', '{"rol":"operador","activo":true,"permisos":{"inventario":true,"produccion":true}}'),
  ('00000000-0000-0000-0000-0000000000c1', 'pargo@monet.test',
     json_build_object('rol','mayorista','activo',true,'cliente_id',(select id from public.clientes where nombre = 'Restaurante Pargo Rojo'))::jsonb),
  ('00000000-0000-0000-0000-0000000000c2', 'arrayanes@monet.test',
     json_build_object('rol','mayorista','activo',true,'cliente_id',(select id from public.clientes where nombre = 'Los Arrayanes'))::jsonb),
  -- Alguien intenta darse rol admin con user_metadata: debe ignorarse.
  ('00000000-0000-0000-0000-0000000000e1', 'colado@monet.test', '{}');
update auth.users set raw_user_meta_data = '{"rol":"admin"}' where email = 'colado@monet.test';

-- Preparación como superusuario: un evento y unidades para dos insumos.
insert into public.eventos (nombre, fecha_inicio) values ('Feria de prueba', '2026-12-05');
insert into public.evento_productos (evento_id, presentacion_id, precio_unitario)
select e.id, pr.id, 8000 from public.eventos e, public.presentaciones pr where e.nombre = 'Feria de prueba';
update public.insumos set unidad_base = 'g' where nombre = 'Arequipe';

select pruebas.afirmar((
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'privado') and p.proname not like 'afirmar' and has_function_privilege('anon', p.oid, 'execute')
) = 0, 'anon no ejecuta funciones de public ni de privado');

\echo '== Datos iniciales'
\echo '== Estructura'
select pruebas.afirmar((
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
) = 0, 'todas las tablas de public tienen RLS');
select pruebas.afirmar((
  select count(*)
  from pg_constraint c
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
  where c.contype = 'f' and c.connamespace = 'public'::regnamespace
    and not exists (
      select 1 from pg_index i where i.indrelid = c.conrelid and a.attnum = i.indkey[0]
    )
) = 0, 'todas las llaves foráneas tienen índice');
select pruebas.afirmar((
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef
) = 0, 'ninguna función expuesta es SECURITY DEFINER');
select pruebas.afirmar((
  select count(*) from information_schema.role_table_grants
  where grantee = 'anon' and table_schema = 'public'
) = 0, 'anon no tiene privilegios en tablas');

\echo '== Datos iniciales'
select pruebas.afirmar((select count(*) from public.productos) = 2, 'dos productos');
select pruebas.afirmar((select count(*) from public.insumos) = 18, '18 insumos');
select pruebas.afirmar((select count(*) from public.receta_lineas) = 19, '19 líneas de receta');
select pruebas.afirmar((select count(*) from public.receta_lineas where base_valor <> 'pendiente') = 0, 'ningún valor de receta confirmado como por helado o por lote');
select pruebas.afirmar((select count(*) from public.receta_lineas where cantidad is not null or unidad is not null) = 0, 'no se inventaron cantidades ni unidades');
select pruebas.afirmar((select count(*) from public.recetas where rendimiento_cantidad is not null) = 0, 'no se inventaron rendimientos');
select pruebas.afirmar((select sum(valor_registrado) from public.receta_lineas l join public.recetas r on r.id = l.receta_id join public.presentaciones pr on pr.id = r.presentacion_id join public.productos p on p.id = pr.producto_id where p.nombre = 'Envuelto') = 2246.67, 'valores del Envuelto suman 2.246,67');
select pruebas.afirmar((select count(*) from public.reglas_precio where estado = 'pendiente_confirmar' and not aplica_automaticamente) = 1, 'regla de 30 semanales pendiente y no automática');
select pruebas.afirmar((select count(*) from public.perfiles where activo) = 5, 'perfiles creados por el trigger');
select pruebas.afirmar((select rol = 'operador' and not activo from public.perfiles where correo = 'colado@monet.test'), 'user_metadata no otorga rol; cuenta queda inactiva');
select pruebas.afirmar((select precio from privado.precio_para(null, (select id from public.presentaciones limit 1), 1, 'feria')) = 8000, 'precio de feria 8.000');

\echo '== anon (sin sesión)'
begin;
set local role anon;
do $$
begin
  begin
    perform count(*) from public.clientes;
    raise exception 'FALLO: anon pudo leer clientes';
  exception when insufficient_privilege then raise notice 'ok  anon no lee clientes';
  end;
  begin
    perform count(*) from public.productos;
    raise exception 'FALLO: anon pudo leer productos';
  exception when insufficient_privilege then raise notice 'ok  anon no lee productos';
  end;
end $$;
rollback;

\echo '== Cuenta sin rol asignado (inactiva)'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000e1');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.productos) = 0, 'inactivo no ve productos');
select pruebas.afirmar((select count(*) from public.clientes) = 0, 'inactivo no ve clientes');
select pruebas.afirmar((select count(*) from public.perfiles) = 1, 'inactivo ve solo su perfil');
select pruebas.afirmar((select count(*) from public.ajustes_negocio) = 0, 'inactivo no ve ajustes');
update public.perfiles set rol = 'admin', activo = true where id = '00000000-0000-0000-0000-0000000000e1';
rollback;
select pruebas.afirmar((select not activo from public.perfiles where correo = 'colado@monet.test'), 'no puede activarse a sí mismo');

\echo '== Administradora'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.receta_lineas) = 19, 'admin ve recetas y costos');
select pruebas.afirmar((select count(*) from public.notas_internas) = 5, 'admin ve notas internas');
select pruebas.afirmar((select count(*) from public.reglas_precio) = 7, 'admin ve todas las reglas, incluso pendientes');
select pruebas.afirmar((select count(*) from public.perfiles) = 6, 'admin ve todos los perfiles');
select pruebas.afirmar((select count(*) from public.bitacora) > 0, 'admin ve la bitácora');
do $$
begin
  begin
    update public.perfiles set activo = false where id = '00000000-0000-0000-0000-00000000000a';
    raise exception 'FALLO: se desactivó el único admin';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  no se puede desactivar el último admin';
  end;
end $$;
-- Pedido interno para un cliente sin reglas: la regla pendiente no se aplica.
insert into public.clientes (nombre) values ('Cliente sin reglas');
insert into public.pedidos (cliente_id, origen) select id, 'interno' from public.clientes where nombre = 'Cliente sin reglas';
insert into public.pedido_lineas (pedido_id, presentacion_id, cantidad)
select (select max(id) from public.pedidos), (select min(id) from public.presentaciones), 40;
select pruebas.afirmar((select precio_pendiente and total = 0 from public.pedidos order by id desc limit 1), 'regla pendiente (30 semanales) no fija precio');
-- Precio manual del personal.
insert into public.pedido_lineas (pedido_id, presentacion_id, cantidad, precio_unitario, precio_manual)
select (select max(id) from public.pedidos), (select max(id) from public.presentaciones), 2, 7000, true;
select pruebas.afirmar((select total = 14000 from public.pedidos order by id desc limit 1), 'precio manual del personal se respeta');
update public.pedidos set total = 1 where id = (select max(id) from public.pedidos);
select pruebas.afirmar((select total = 14000 from public.pedidos order by id desc limit 1), 'el total no se puede editar a mano');
update public.pedidos set estado = 'confirmado' where id = (select max(id) from public.pedidos);
select pruebas.afirmar((select count(*) = 2 from public.pedido_historial where pedido_id = (select max(id) from public.pedidos)), 'historial registra creación y cambio de estado');
rollback;

\echo '== Operador de ferias'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.receta_lineas) = 0, 'no ve recetas');
select pruebas.afirmar((select count(*) from public.insumo_costos) = 0, 'no ve costos');
select pruebas.afirmar((select count(*) from public.notas_internas) = 0, 'no ve notas internas');
select pruebas.afirmar((select count(*) from public.clientes) = 0, 'no ve clientes');
select pruebas.afirmar((select count(*) from public.pedidos) = 0, 'no ve pedidos');
select pruebas.afirmar((select count(*) from public.eventos) = 1, 've eventos');
insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid)
select (select id from public.eventos limit 1), (select min(id) from public.presentaciones), 3, 8000, gen_random_uuid();
select pruebas.afirmar((select total from public.evento_ventas limit 1) = 24000, 'registra venta de feria');
insert into public.movimientos_financieros (tipo, concepto, valor, evento_id)
select 'gasto', 'Hielo', 12000, (select id from public.eventos limit 1);
select pruebas.afirmar((select count(*) from public.movimientos_financieros) = 1, 'registra gasto del evento y lo ve');
do $$
begin
  begin
    insert into public.movimientos_financieros (tipo, concepto, valor) values ('gasto', 'Sin evento', 1000);
    raise exception 'FALLO: operador de ferias registró gasto general';
  exception when insufficient_privilege then raise notice 'ok  no registra gastos fuera de un evento';
  end;
  begin
    insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid, creado_por)
    select (select id from public.eventos limit 1), (select min(id) from public.presentaciones), 1, 8000, gen_random_uuid(), '00000000-0000-0000-0000-00000000000a';
    raise exception 'FALLO: registró una venta a nombre de otra persona';
  exception when insufficient_privilege then raise notice 'ok  no suplanta al autor de la venta';
  end;
end $$;
-- Idempotencia de la cola sin conexión.
insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid)
select (select id from public.eventos limit 1), (select min(id) from public.presentaciones), 1, 8000, '11111111-1111-1111-1111-111111111111';
insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid)
select (select id from public.eventos limit 1), (select min(id) from public.presentaciones), 1, 8000, '11111111-1111-1111-1111-111111111111'
on conflict (client_uuid) do nothing;
select pruebas.afirmar((select count(*) from public.evento_ventas where client_uuid = '11111111-1111-1111-1111-111111111111') = 1, 'reenvío de la cola no duplica la venta');
-- Comprobantes.
insert into storage.objects (bucket_id, name) values ('comprobantes', '00000000-0000-0000-0000-0000000000f1/recibo.jpg');
select pruebas.afirmar((select count(*) from storage.objects) = 1, 'sube comprobante a su carpeta');
do $$
begin
  begin
    insert into storage.objects (bucket_id, name) values ('comprobantes', '00000000-0000-0000-0000-00000000000a/ajeno.jpg');
    raise exception 'FALLO: subió a la carpeta de otro usuario';
  exception when insufficient_privilege then raise notice 'ok  no sube a carpetas ajenas';
  end;
end $$;
commit;

\echo '== Operador de bodega (inventario y producción)'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.insumos) = 18, 've insumos');
select pruebas.afirmar((select count(*) from public.insumo_costos) = 0, 'no ve costos de insumos');
select pruebas.afirmar((select count(*) from public.receta_lineas) = 0, 'no ve recetas');
select pruebas.afirmar((select count(*) from public.movimientos_financieros) = 0, 'no ve finanzas');
select pruebas.afirmar((select count(*) from storage.objects) = 0, 'no ve comprobantes');
do $$
begin
  begin
    insert into public.movimientos_inventario (tipo, insumo_id, cantidad)
    select 'entrada', id, 5000 from public.insumos where nombre = 'Arequipe';
    raise exception 'FALLO: bodega registró una entrada suelta';
  exception when insufficient_privilege then raise notice 'ok  la entrada suelta es solo de la administración (lo comprado entra por Compras)';
  end;
end $$;
-- La administración sí puede; bodega ve la existencia.
reset role;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
insert into public.movimientos_inventario (tipo, insumo_id, cantidad)
select 'entrada', id, 5000 from public.insumos where nombre = 'Arequipe';
reset role;
select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
set local role authenticated;
select pruebas.afirmar((select existencia from public.existencias_insumos where nombre = 'Arequipe') = 5000, 'entrada suma existencia');
do $$
begin
  begin
    insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo)
    select 'ajuste', id, 10, 'Conteo' from public.insumos where nombre = 'Leche';
    raise exception 'FALLO: aceptó movimiento de insumo sin unidad';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  exige unidad antes de inventariar (%)', sqlerrm;
  end;
  begin
    insert into public.movimientos_inventario (tipo, insumo_id, cantidad)
    select 'merma', id, -10 from public.insumos where nombre = 'Arequipe';
    raise exception 'FALLO: merma sin motivo';
  exception when check_violation then raise notice 'ok  merma exige motivo';
  end;
  begin
    update public.movimientos_inventario set cantidad = 1;
    raise exception 'FALLO: editó el libro de inventario';
  exception when insufficient_privilege then raise notice 'ok  el libro de inventario no se edita';
  end;
end $$;
commit;

\echo '== Mayorista: Restaurante Pargo Rojo'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.clientes) = 1, 've solo su ficha de cliente');
select pruebas.afirmar((select count(*) from public.reglas_precio) = 1, 've solo su precio');
select pruebas.afirmar((select count(*) from public.notas_internas) = 0, 'no ve notas internas');
select pruebas.afirmar((select count(*) from public.receta_lineas) = 0, 'no ve recetas ni costos');
select pruebas.afirmar((select count(*) from public.insumos) = 0, 'no ve insumos');
select pruebas.afirmar((select count(*) from public.movimientos_financieros) = 0, 'no ve finanzas');
select pruebas.afirmar((select count(*) from public.evento_ventas) = 0, 'no ve ventas de ferias');
select pruebas.afirmar((select count(*) from public.bitacora) = 0, 'no ve la bitácora');
select pruebas.afirmar((select count(*) from public.productos) = 2, 've el catálogo activo');
select pruebas.afirmar((select count(*) from storage.objects) = 0, 'no ve comprobantes');
select public.crear_pedido_portal(
  jsonb_build_array(jsonb_build_object('presentacion_id', (select min(id) from public.presentaciones), 'cantidad', 10)),
  '2026-12-10', 'Entregar en la mañana');
select pruebas.afirmar((select total = 50000 and not precio_pendiente from public.pedidos), 'pedido del portal a $5.000 = $50.000');
insert into public.pedido_lineas (pedido_id, presentacion_id, cantidad, precio_unitario, precio_manual)
select (select id from public.pedidos), (select max(id) from public.presentaciones), 2, 1, true;
select pruebas.afirmar((select precio_unitario = 5000 and not precio_manual from public.pedido_lineas order by id desc limit 1), 'el precio enviado por el cliente se ignora');
do $$
begin
  begin
    update public.pedidos set estado = 'entregado';
    raise exception 'FALLO: el cliente cambió el estado de su pedido';
  exception when insufficient_privilege then raise notice 'ok  el cliente no avanza el estado de su pedido';
  end;
end $$;
select pruebas.afirmar((select estado = 'recibido' from public.pedidos), 'el estado sigue en recibido');
select pruebas.afirmar((select count(*) from public.pedido_historial) = 1, 've el historial de su pedido');
do $$
begin
  begin
    insert into public.pedidos (cliente_id, origen) values (3, 'portal');
    raise exception 'FALLO: creó pedido para otro cliente';
  exception when insufficient_privilege then raise notice 'ok  no crea pedidos para otros clientes';
  end;
  begin
    perform * from public.consultar_precio(3, 1, 10);
    raise exception 'FALLO: consultó precios de otro cliente';
  exception when insufficient_privilege then raise notice 'ok  no consulta precios de otros clientes';
  end;
end $$;
commit;

\echo '== Mayorista: Los Arrayanes (tramos)'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c2');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.pedidos) = 0, 'no ve pedidos de Pargo Rojo');
select pruebas.afirmar((select count(*) from public.reglas_precio) = 2, 've sus dos tramos');
select pruebas.afirmar((select precio from public.consultar_precio((select cliente_id from public.perfiles), 1, 10)) is null, '10 unidades: sin precio acordado');
select pruebas.afirmar((select precio from public.consultar_precio((select cliente_id from public.perfiles), 1, 20)) = 6000, '20 unidades: $6.000');
select pruebas.afirmar((select precio from public.consultar_precio((select cliente_id from public.perfiles), 1, 50)) = 6000, '50 unidades: $6.000');
select pruebas.afirmar((select precio from public.consultar_precio((select cliente_id from public.perfiles), 1, 51)) = 5500, '51 unidades: $5.500');
select public.crear_pedido_portal(jsonb_build_array(jsonb_build_object('presentacion_id', 1, 'cantidad', 10)));
select pruebas.afirmar((select precio_pendiente from public.pedidos), 'pedido sin tramo queda con precio por confirmar');
rollback;

\echo '== Administradora: comprobantes de otros'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select pruebas.afirmar((select count(*) from storage.objects) = 1, 'admin ve todos los comprobantes');
select pruebas.afirmar((select count(*) from public.movimientos_financieros) = 1, 'admin ve gastos de operadores');
rollback;

\echo '== Desactivar una cuenta corta el acceso de inmediato'
update public.perfiles set activo = false where correo = 'pargo@monet.test';
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.pedidos) = 0, 'mayorista desactivado ya no ve sus pedidos');
select pruebas.afirmar((select count(*) from public.productos) = 0, 'mayorista desactivado ya no ve el catálogo');
rollback;

\echo '== Fase 1: costos y productos'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
set local role authenticated;
do $$
begin
  begin
    perform public.confirmar_base_receta(1, 'por_helado');
    raise exception 'FALLO: un operador confirmó costos';
  exception when insufficient_privilege then raise notice 'ok  un operador no confirma costos';
  end;
  begin
    perform public.crear_producto('Producto colado');
    raise exception 'FALLO: un operador creó productos';
  exception when insufficient_privilege then raise notice 'ok  un operador no crea productos';
  end;
end $$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_envuelto bigint := (select r.id from public.recetas r join public.presentaciones pr on pr.id = r.presentacion_id join public.productos p on p.id = pr.producto_id where p.nombre = 'Envuelto');
  v_quesadillo bigint := (select r.id from public.recetas r join public.presentaciones pr on pr.id = r.presentacion_id join public.productos p on p.id = pr.producto_id where p.nombre = 'Quesadillo');
  v_filas integer;
begin
  begin
    perform public.confirmar_base_receta(v_envuelto, 'por_lote');
    raise exception 'FALLO: confirmó por tanda sin rendimiento';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  por tanda exige rendimiento (%)', sqlerrm;
  end;
  v_filas := public.confirmar_base_receta(v_envuelto, 'por_helado');
  perform pruebas.afirmar(v_filas = 12, 'confirma las 12 líneas del Envuelto');
  perform pruebas.afirmar((select bool_and(base_valor = 'por_helado' and estado_dato = 'confirmado') from public.receta_lineas where receta_id = v_envuelto), 'Envuelto queda por helado y confirmado');
  v_filas := public.confirmar_base_receta(v_quesadillo, 'por_helado');
  perform pruebas.afirmar((select bool_and(base_valor = 'por_helado' and estado_dato = 'aproximado') from public.receta_lineas where receta_id = v_quesadillo), 'Quesadillo sigue marcado como aproximado');
  perform pruebas.afirmar(public.confirmar_base_receta(v_envuelto, 'por_helado') = 0, 'confirmar dos veces no cambia nada');
end $$;
select public.crear_producto('Paleta de prueba', 'Solo para pruebas');
select pruebas.afirmar((select count(*) = 1 from public.recetas r join public.presentaciones pr on pr.id = r.presentacion_id join public.productos p on p.id = pr.producto_id where p.nombre = 'Paleta de prueba' and pr.nombre = 'Unidad'), 'crear producto crea presentación y receta');
do $$
begin
  begin
    update public.reglas_precio set estado = 'activa', precio_unitario = 5000, aplica_automaticamente = true
    where nombre = 'Mínimo 30 helados semanales';
    raise exception 'FALLO: una condición semanal quedó automática';
  exception when check_violation then raise notice 'ok  las condiciones semanales nunca se aplican solas';
  end;
end $$;
insert into public.receta_lineas (receta_id, insumo_id, base_valor, cantidad, unidad)
select r.id, i.id, 'desde_insumo', 50, 'g'
from public.recetas r, public.insumos i
where r.presentacion_id = (select max(id) from public.presentaciones) and i.nombre = 'Arequipe';
select pruebas.afirmar((select count(*) = 1 from public.receta_lineas where base_valor = 'desde_insumo'), 'acepta líneas costeadas desde el insumo');
rollback;

\echo '== Fase 2: pedidos'
update public.perfiles set activo = true where correo = 'pargo@monet.test';
insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'ventas@monet.test', '{"rol":"operador","activo":true,"permisos":{"pedidos":true}}');

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
do $$
begin
  begin
    perform public.crear_pedido(3, '[{"presentacion_id":1,"cantidad":10}]'::jsonb);
    raise exception 'FALLO: operador de ferias creó un pedido';
  exception when insufficient_privilege then raise notice 'ok  sin permiso de pedidos no crea pedidos';
  end;
end $$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d1');
set local role authenticated;
do $$
declare
  v_id bigint;
begin
  v_id := public.crear_pedido(
    (select id from public.clientes where nombre = 'Los Arrayanes'),
    '[{"presentacion_id":1,"cantidad":10,"precio_unitario":6500},{"presentacion_id":2,"cantidad":30}]'::jsonb,
    '2026-12-12', 'Entregar antes de las 10', 'Cliente nuevo en la zona'
  );
  perform pruebas.afirmar((select total from public.pedidos where id = v_id) = 245000, 'pedido interno: 10 × $6.500 manual + 30 × $6.000 = $245.000');
  perform pruebas.afirmar((select precio_manual from public.pedido_lineas where pedido_id = v_id and presentacion_id = 1), 'la línea con precio escrito queda como manual');
  perform pruebas.afirmar((select count(*) = 1 from public.notas_internas where entidad = 'pedido' and entidad_id = v_id), 'la nota interna del pedido se guarda aparte');
  perform public.cambiar_estado_pedido(v_id, 'confirmado', 'Confirmado por WhatsApp');
  perform pruebas.afirmar((select nota = 'Confirmado por WhatsApp' from public.pedido_historial where pedido_id = v_id and estado_nuevo = 'confirmado'), 'el historial guarda el motivo del cambio');
  perform public.cambiar_estado_pedido(v_id, 'entregado');
  begin
    update public.pedido_lineas set cantidad = 99 where pedido_id = v_id;
    raise exception 'FALLO: se modificó un pedido entregado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  un pedido entregado no cambia sus productos';
  end;
  begin
    perform public.cambiar_estado_pedido(v_id, 'inventado');
    raise exception 'FALLO: aceptó un estado inexistente';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  rechaza estados que no existen';
  end;
end $$;
commit;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
do $$
declare
  v_id bigint;
  v_otro bigint;
begin
  v_id := public.crear_pedido_portal('[{"presentacion_id":1,"cantidad":12}]'::jsonb);
  perform public.cambiar_estado_pedido(v_id, 'cancelado', 'Ya no lo necesito');
  perform pruebas.afirmar((select estado = 'cancelado' from public.pedidos where id = v_id), 'el mayorista cancela su pedido recibido');
  perform pruebas.afirmar((select nota = 'Ya no lo necesito' from public.pedido_historial where pedido_id = v_id and estado_nuevo = 'cancelado'), 'queda el motivo de la cancelación');
  v_otro := public.crear_pedido_portal('[{"presentacion_id":2,"cantidad":5}]'::jsonb);
  begin
    perform public.cambiar_estado_pedido(v_otro, 'entregado');
    raise exception 'FALLO: el mayorista marcó su pedido como entregado';
  exception when insufficient_privilege then raise notice 'ok  el mayorista solo puede cancelar, no avanzar estados';
  end;
  begin
    perform public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":1,"precio_unitario":1}]'::jsonb);
    raise exception 'FALLO: el mayorista usó la función interna con precio manual';
  exception when insufficient_privilege then raise notice 'ok  el mayorista no puede crear pedidos internos con precio propio';
  end;
end $$;
commit;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d1');
set local role authenticated;
select public.cambiar_estado_pedido((select max(id) from public.pedidos where origen = 'portal'), 'confirmado');
commit;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
do $$
begin
  begin
    perform public.cambiar_estado_pedido((select max(id) from public.pedidos where origen = 'portal'), 'cancelado');
    raise exception 'FALLO: canceló un pedido ya confirmado';
  exception when insufficient_privilege then raise notice 'ok  después de confirmado, el mayorista ya no lo cancela';
  end;
end $$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c2');
set local role authenticated;
do $$
begin
  begin
    perform public.cambiar_estado_pedido((select max(id) from public.pedidos), 'cancelado');
    raise exception 'FALLO: canceló un pedido de otro cliente';
  exception when insufficient_privilege then raise notice 'ok  un mayorista no toca pedidos de otro cliente';
  end;
  perform pruebas.afirmar((select count(*) from public.notas_internas) = 0, 'el mayorista no ve notas internas de pedidos');
end $$;
rollback;

\echo '== Fase 3: inventario y producción'
-- Receta del Envuelto con algunos datos de inventario (como superusuario).
update public.recetas set rendimiento_cantidad = 40
where presentacion_id = (select pr.id from public.presentaciones pr join public.productos p on p.id = pr.producto_id where p.nombre = 'Envuelto');
update public.receta_lineas set cantidad = 2, unidad = 'kg' where insumo_id = (select id from public.insumos where nombre = 'Arequipe') and receta_id = 1;
update public.receta_lineas set cantidad = 1, unidad = 'l' where insumo_id = (select id from public.insumos where nombre = 'Leche') and receta_id = 1;
update public.insumos set unidad_base = 'ml' where nombre = 'Trocitos';
update public.receta_lineas set cantidad = 500, unidad = 'g' where insumo_id = (select id from public.insumos where nombre = 'Trocitos') and receta_id = 1;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
do $$
begin
  begin
    perform public.registrar_produccion(1, 10);
    raise exception 'FALLO: operador de ferias registró producción';
  exception when insufficient_privilege then raise notice 'ok  sin permiso de producción no registra producción';
  end;
  begin
    perform * from public.vista_previa_produccion(1, 10);
    raise exception 'FALLO: operador de ferias vio la receta';
  exception when insufficient_privilege then raise notice 'ok  sin permiso de producción no ve cantidades de receta';
  end;
end $$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
set local role authenticated;
do $$
declare
  v_arequipe_antes numeric := (select existencia from public.existencias_insumos where nombre = 'Arequipe');
  v_envuelto_antes numeric := (select existencia from public.existencias_productos where presentacion_id = 1);
  v_res jsonb;
begin
  perform pruebas.afirmar((select cantidad = 1000 and unidad = 'g' from public.vista_previa_produccion(1, 20) where insumo = 'Arequipe'), 'vista previa: 20 helados usan 1.000 g de arequipe (2 kg ÷ 40 × 20)');
  perform pruebas.afirmar((select motivo = 'insumo_sin_unidad' from public.vista_previa_produccion(1, 20) where insumo = 'Leche'), 'leche sin unidad de inventario no se descuenta');
  perform pruebas.afirmar((select motivo = 'unidad_incompatible' from public.vista_previa_produccion(1, 20) where insumo = 'Trocitos'), 'gramos contra mililitros no se descuenta');
  perform pruebas.afirmar((select motivo = 'sin_cantidad' from public.vista_previa_produccion(1, 20) where insumo = 'Sticker'), 'líneas sin cantidad no se descuentan');
  perform pruebas.afirmar((select motivo = 'proceso_delegable' from public.vista_previa_produccion(1, 20) where insumo = 'Proceso de envoltura'), 'los procesos no son inventario');
  perform pruebas.afirmar((select count(*) = 0 from public.vista_previa_produccion(1, 20) where cantidad is not null and motivo is not null), 'nunca hay cantidad para lo que no se descuenta');

  v_res := public.registrar_produccion(1, 20, 'propios', null, 'Tanda de la mañana', '22222222-2222-2222-2222-222222222222');
  perform pruebas.afirmar((v_res ->> 'descontados')::int = 1, 'producción descuenta solo el arequipe');
  perform pruebas.afirmar((select existencia from public.existencias_productos where presentacion_id = 1) = v_envuelto_antes + 20, 'suma 20 Envueltos al inventario');
  perform pruebas.afirmar((select existencia from public.existencias_insumos where nombre = 'Arequipe') = v_arequipe_antes - 1000, 'resta 1.000 g de arequipe');
  perform pruebas.afirmar((select procesos_por = 'propios' from public.producciones where id = (v_res ->> 'produccion_id')::bigint), 'guarda quién hizo los procesos');

  v_res := public.registrar_produccion(1, 20, 'propios', null, 'Tanda de la mañana', '22222222-2222-2222-2222-222222222222');
  perform pruebas.afirmar((v_res ->> 'repetido')::boolean, 'reintentar con el mismo identificador no duplica');
  perform pruebas.afirmar((select existencia from public.existencias_productos where presentacion_id = 1) = v_envuelto_antes + 20, 'la existencia no cambia con el reintento');

  v_res := public.registrar_produccion(2, 15);
  perform pruebas.afirmar((v_res ->> 'descontados')::int = 0 and (v_res ->> 'omitidos')::int = 7, 'Quesadillo sin rendimiento: suma producto y no descuenta nada');
end $$;
commit;

\echo '-- entrega de pedidos'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d1');
set local role authenticated;
do $$
declare
  v_id bigint;
  v_antes numeric;
begin
  v_id := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":8}]'::jsonb);
  perform public.cambiar_estado_pedido(v_id, 'listo');
  perform set_config('pruebas.pedido', v_id::text, true);
end $$;
commit;

begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_id bigint := (select max(id) from public.pedidos where origen = 'interno');
  v_antes numeric := (select existencia from public.existencias_productos where presentacion_id = 1);
begin
  perform public.cambiar_estado_pedido(v_id, 'entregado');
  perform pruebas.afirmar((select existencia from public.existencias_productos where presentacion_id = 1) = v_antes - 8, 'entregar el pedido descuenta 8 Envueltos');
  perform pruebas.afirmar((select count(*) = 1 from public.movimientos_inventario where pedido_id = v_id and tipo = 'venta'), 'queda el movimiento de venta ligado al pedido');
  perform public.cambiar_estado_pedido(v_id, 'listo', 'Se devolvió al congelador');
  perform pruebas.afirmar((select existencia from public.existencias_productos where presentacion_id = 1) = v_antes, 'reabrir el pedido devuelve los 8 Envueltos con un ajuste');
  perform public.cambiar_estado_pedido(v_id, 'entregado');
  perform pruebas.afirmar((select existencia from public.existencias_productos where presentacion_id = 1) = v_antes - 8, 'volver a entregar descuenta una sola vez');
end $$;
commit;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d1');
set local role authenticated;
select pruebas.afirmar((select count(*) from public.movimientos_inventario) = 0, 'quien solo gestiona pedidos no ve el inventario');
rollback;

\echo '== Fase 4: ingresos, gastos y comprobantes'
insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'caja@monet.test', '{"rol":"operador","activo":true,"permisos":{"finanzas":true}}');

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a1');
set local role authenticated;
do $$
declare
  v_id bigint;
begin
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', (select id from public.categorias_finanzas where nombre = 'Servicios'), 'Recibo de la energía', 90000,
          (select id from public.metodos_pago where nombre = 'Efectivo'))
  returning id into v_id;
  perform pruebas.afirmar((select count(*) = 1 from public.movimientos_financieros), 'caja registra un gasto y solo ve lo suyo');
  begin
    insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor)
    values ('ingreso', (select id from public.categorias_finanzas where nombre = 'Insumos'), 'Mal clasificado', 1000);
    raise exception 'FALLO: aceptó un ingreso con categoría de gasto';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la categoría debe coincidir con el tipo (%)', sqlerrm;
  end;
  begin
    update public.movimientos_financieros set comprobante_path = '00000000-0000-0000-0000-00000000000a/ajeno.pdf' where id = v_id;
    raise exception 'FALLO: apuntó el comprobante a un archivo ajeno';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el comprobante debe estar en la carpeta de quien lo adjunta';
  end;
  update public.movimientos_financieros set comprobante_path = '00000000-0000-0000-0000-0000000000a1/factura.pdf' where id = v_id;
  perform pruebas.afirmar((select comprobante_path like '00000000-0000-0000-0000-0000000000a1/%' from public.movimientos_financieros where id = v_id), 'adjunta su propio comprobante');
  update public.movimientos_financieros set creado_por = '00000000-0000-0000-0000-00000000000a' where id = v_id;
  perform pruebas.afirmar((select creado_por = '00000000-0000-0000-0000-0000000000a1' from public.movimientos_financieros where id = v_id), 'el autor no se puede cambiar');
  insert into public.movimientos_financieros (tipo, concepto, valor, comprobante_path)
  values ('ingreso', 'Con comprobante desde el inicio', 5000, '00000000-0000-0000-0000-0000000000a1/recibo.jpg');
  perform pruebas.afirmar((select count(*) = 2 from public.movimientos_financieros), 'se puede crear un registro ya con su comprobante');
  insert into storage.objects (bucket_id, name) values ('comprobantes', '00000000-0000-0000-0000-0000000000a1/factura.pdf');
  perform pruebas.afirmar((select count(*) = 1 from storage.objects), 'caja sube y ve solo sus comprobantes');
  begin
    delete from public.movimientos_financieros where id = v_id;
    perform pruebas.afirmar((select count(*) = 1 from public.movimientos_financieros where id = v_id), 'caja no puede borrar registros');
  end;
end $$;
commit;

begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select pruebas.afirmar((select count(*) >= 3 from public.movimientos_financieros), 'la administración ve los registros de todos');
select pruebas.afirmar((select count(*) = 2 from storage.objects), 'la administración ve todos los comprobantes');
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
select pruebas.afirmar((select count(*) = 0 from public.movimientos_financieros), 'un mayorista no ve ingresos ni gastos');
rollback;

\echo '== Fase 5: ferias y eventos'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select public.crear_evento('Feria navideña', '2026-12-20', '2026-12-21', 'Parque principal');
select pruebas.afirmar((select count(*) = 2 and bool_and(precio_unitario = 8000) from public.evento_productos ep join public.eventos e on e.id = ep.evento_id where e.nombre = 'Feria navideña'), 'crear evento copia el precio de feria ($8.000) a su lista');
commit;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
do $$
declare
  v_evento bigint := (select id from public.eventos where nombre = 'Feria navideña');
  v_antes numeric;
begin
  perform pruebas.afirmar((select count(*) = 2 from public.evento_productos where evento_id = v_evento), 'el personal de ferias ve la lista de precios del evento');
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid, grupo, vendido_en)
  values (v_evento, 1, 2, 8000, '33333333-3333-3333-3333-333333333331', '44444444-4444-4444-4444-444444444444', '2026-11-29 10:00-05');
  perform pruebas.afirmar((select total = 16000 from public.evento_ventas where client_uuid = '33333333-3333-3333-3333-333333333331'), 'venta de 2 a $8.000 registrada');
  begin
    insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid)
    values (v_evento, 1, 1, 7000, gen_random_uuid());
    raise exception 'FALLO: aceptó un precio distinto al del evento';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  rechaza precios distintos a la lista (%)', sqlerrm;
  end;
  begin
    insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid)
    values (v_evento, 1, 1, 8000, '33333333-3333-3333-3333-333333333331');
    raise exception 'FALLO: duplicó una venta reenviada';
  exception when unique_violation then raise notice 'ok  una venta reenviada no se duplica (la cola lo toma como ya guardada)';
  end;
  begin
    insert into public.evento_productos (evento_id, presentacion_id, precio_unitario) values (v_evento, 1, 1) on conflict do nothing;
    update public.evento_productos set precio_unitario = 1 where evento_id = v_evento;
    perform pruebas.afirmar((select bool_and(precio_unitario = 8000) from public.evento_productos where evento_id = v_evento), 'el personal de ferias no cambia precios del evento');
  exception when insufficient_privilege then raise notice 'ok  el personal de ferias no cambia precios del evento';
  end;
end $$;
commit;

begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_evento bigint := (select id from public.eventos where nombre = 'Feria navideña');
  v_venta bigint := (select id from public.evento_ventas where client_uuid = '33333333-3333-3333-3333-333333333331');
  v_antes numeric := (select existencia from public.existencias_productos where presentacion_id = 1);
begin
  perform pruebas.afirmar((select count(*) = 1 and sum(cantidad) = -2 from public.movimientos_inventario where evento_id = v_evento and tipo = 'venta'), 'la venta en el evento descuenta 2 unidades del inventario');
  perform pruebas.afirmar((select fecha = '2026-11-29' from public.movimientos_inventario where evento_id = v_evento and tipo = 'venta'), 'el descuento queda con la fecha de la venta (hora de Bogotá)');
  delete from public.evento_ventas where id = v_venta;
  perform pruebas.afirmar((select existencia from public.existencias_productos where presentacion_id = 1) = v_antes + 2, 'anular la venta devuelve las unidades con un ajuste');
  update public.eventos set estado = 'cerrado' where id = v_evento;
end $$;
commit;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
do $$
begin
  begin
    insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid)
    values ((select id from public.eventos where nombre = 'Feria navideña'), 1, 1, 8000, gen_random_uuid());
    raise exception 'FALLO: vendió en un evento cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  no se vende en un evento cerrado';
  end;
end $$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
select pruebas.afirmar((select count(*) = 0 from public.evento_productos), 'un mayorista no ve precios de eventos');
rollback;

\echo '== Fase 6: informes'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d1');
set local role authenticated;
do $$
begin
  begin
    perform * from public.informe_ventas('2026-01-01', privado.hoy_bogota());
    raise exception 'FALLO: un operador vio el informe de ventas';
  exception when insufficient_privilege then raise notice 'ok  los informes son solo para la administración';
  end;
end $$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_entregado bigint := (
    select p.id from public.pedidos p where p.estado = 'entregado' and p.origen = 'interno' and p.cliente_id = 1 order by p.id desc limit 1
  );
  v_hoy date := privado.hoy_bogota();
begin
  perform pruebas.afirmar((select count(*) > 0 from public.informe_ventas('2026-01-01', privado.hoy_bogota()) where canal = 'mayorista'), 'el informe incluye pedidos entregados');
  perform pruebas.afirmar((select count(*) > 0 from public.informe_ventas('2026-01-01', privado.hoy_bogota()) where canal = 'feria'), 'el informe incluye ventas de ferias');
  perform pruebas.afirmar((select sum(unidades) = 8 and bool_and(fecha = v_hoy) from public.informe_ventas('2026-01-01', privado.hoy_bogota()) where pedido_id = v_entregado), 'el pedido entregado cuenta sus 8 unidades el día de la entrega');
  perform pruebas.afirmar((select count(*) = 0 from public.informe_ventas('2026-01-01', privado.hoy_bogota()) where canal = 'mayorista' and pedido_id in (select id from public.pedidos where estado <> 'entregado')), 'pedidos no entregados no cuentan como venta');
  perform public.cambiar_estado_pedido(v_entregado, 'listo', 'Prueba de informe');
  perform pruebas.afirmar((select count(*) = 0 from public.informe_ventas('2026-01-01', privado.hoy_bogota()) where pedido_id = v_entregado), 'un pedido reabierto deja de contar como venta');
  perform pruebas.afirmar((select count(*) = 0 from public.informe_ventas('2030-01-01', '2030-01-31')), 'un periodo sin movimiento no devuelve ventas');
end $$;
rollback;

\echo '== Información de días anteriores'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_id bigint;
  v_hoy date := privado.hoy_bogota();
  v_pedido date := v_hoy - 20;
  v_entrega date := v_hoy - 18;
begin
  v_id := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":5}]'::jsonb, p_fecha_pedido => v_pedido);
  perform pruebas.afirmar((select (fecha_pedido at time zone 'America/Bogota')::date = v_pedido from public.pedidos where id = v_id), 'el pedido queda con la fecha anterior indicada');
  perform pruebas.afirmar((select (creado_en at time zone 'America/Bogota')::date = v_pedido from public.pedido_historial where pedido_id = v_id), 'el historial empieza en la fecha del pedido');
  begin
    perform public.cambiar_estado_pedido(v_id, 'entregado', null, v_pedido - 1);
    raise exception 'FALLO: aceptó una entrega anterior al pedido';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la entrega no puede ser anterior al pedido';
  end;
  begin
    perform public.cambiar_estado_pedido(v_id, 'entregado', null, v_hoy + 1);
    raise exception 'FALLO: aceptó una entrega con fecha futura';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la entrega no puede tener fecha futura';
  end;
  perform public.cambiar_estado_pedido(v_id, 'entregado', 'Entregado en la tienda', v_entrega);
  perform pruebas.afirmar((select sum(unidades) = 5 and bool_and(fecha = v_entrega) from public.informe_ventas(v_hoy - 30, v_hoy) where pedido_id = v_id), 'el informe cuenta la venta el día real de la entrega');
  perform pruebas.afirmar((select bool_and(fecha = v_entrega) from public.movimientos_inventario where pedido_id = v_id and tipo = 'venta'), 'el inventario se descuenta con la fecha real de la entrega');
  perform pruebas.afirmar(nullif(current_setting('monet.fecha_estado', true), '') is null, 'la fecha indicada no se queda pegada para el siguiente cambio');

  v_id := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":2}]'::jsonb);
  perform public.cambiar_estado_pedido(v_id, 'entregado');
  perform pruebas.afirmar((select (fecha_pedido at time zone 'America/Bogota')::date = v_hoy from public.pedidos where id = v_id), 'sin fecha, el pedido queda con la de hoy');
  perform pruebas.afirmar((select bool_and(fecha = v_hoy) from public.informe_ventas(v_hoy - 30, v_hoy) where pedido_id = v_id), 'sin fecha, la entrega cuenta hoy');
  begin
    perform public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":2}]'::jsonb, p_fecha_pedido => v_hoy + 1);
    raise exception 'FALLO: aceptó un pedido con fecha futura';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  un pedido no puede tener fecha futura';
  end;
end $$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000c1');
set local role authenticated;
do $$
declare
  v_id bigint;
begin
  v_id := public.crear_pedido_portal('[{"presentacion_id":1,"cantidad":12}]'::jsonb);
  begin
    perform public.cambiar_estado_pedido(v_id, 'cancelado', 'Ya no lo necesito', privado.hoy_bogota() - 1);
    raise exception 'FALLO: un mayorista cambió un estado con otra fecha';
  exception when insufficient_privilege then raise notice 'ok  el mayorista no puede cambiar estados con otra fecha';
  end;
end $$;
rollback;

\echo '== Todas las pruebas pasaron'
