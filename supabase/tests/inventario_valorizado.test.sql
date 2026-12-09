-- =============================================================================
-- Pruebas del inventario valorizado por capas (docs/PLAN-CONTABILIDAD.md, fases 4a y 4b).
-- Corre después de rls, contabilidad, tesorería y compras, que dejan el esquema
-- "pruebas", los usuarios y los atajos (ser, afirmar, cuenta, vigente, linea,
-- saldo, compra, de_insumo, insumo, feria, metodo, caja).
--
-- Usa insumos y un producto propios para no depender de lo que dejaron las
-- demás. Cada caso corre en su transacción y se deshace al final.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Libros vacíos. Las capas que dejaron las otras pruebas valen cero.
truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
delete from public.periodos_contables;
update public.tipos_comprobante set ultimo_numero = 0;

insert into public.insumos (nombre, tipo, unidad_base) values
  ('Crema de prueba', 'ingrediente', 'ml'),
  ('Vaso de prueba', 'empaque', 'und'),
  ('Hechura de prueba', 'proceso', null);
insert into public.productos (nombre, cuenta_ingreso_id, cuenta_costo_id)
values ('Paleta de prueba', pruebas.cuenta('412001'), pruebas.cuenta('612001'));
insert into public.presentaciones (producto_id, nombre)
select id, 'Unidad' from public.productos where nombre = 'Paleta de prueba';

create function pruebas.paleta() returns bigint
language sql stable security definer as $$
  select r.id from public.presentaciones r join public.productos p on p.id = r.producto_id where p.nombre = 'Paleta de prueba';
$$;

-- Una tanda rinde 10 paletas: 1.000 ml de crema, 10 vasos y la hechura ($200 por paleta) que a veces hace un tercero.
insert into public.recetas (presentacion_id, rendimiento_cantidad) values (pruebas.paleta(), 10);
insert into public.receta_lineas (receta_id, insumo_id, orden, cantidad, unidad, valor_registrado, base_valor, delegable)
select r.id, i.id, x.orden, x.cantidad, x.unidad, x.valor, x.base, x.delegable
from public.recetas r
join (values
  ('Crema de prueba', 1, 1000::numeric, 'ml', null::numeric, 'pendiente', false),
  ('Vaso de prueba', 2, 10, 'und', null, 'pendiente', false),
  ('Hechura de prueba', 3, null, null, 200, 'por_helado', true)
) as x (insumo, orden, cantidad, unidad, valor, base, delegable) on true
join public.insumos i on i.nombre = x.insumo
where r.presentacion_id = pruebas.paleta();
insert into public.evento_productos (evento_id, presentacion_id, precio_unitario)
values (pruebas.feria(), pruebas.paleta(), 8000);

-- Atajos. Quien registra no lee capas ni libros: estos los consultan por ella.
-- Valor que queda en las capas de una cuenta de inventario.
create function pruebas.valor_capas(p_codigo text) returns numeric
language sql stable security definer as $$
  select coalesce(sum(c.costo_saldo), 0) from public.inventario_capas c
  join public.cuentas_contables k on k.id = c.cuenta_id where k.codigo = p_codigo;
$$;
-- La regla de la fase: capas = libros en cada cuenta, nada sin valorizar y nada sin contabilizar.
create function pruebas.cuadra() returns boolean
language sql stable security definer as $$
  select pruebas.valor_capas('140505') = pruebas.saldo('140505')
     and pruebas.valor_capas('145505') = pruebas.saldo('145505')
     and pruebas.valor_capas('143005') = pruebas.saldo('143005')
     and not exists (select 1 from public.inventario_pendientes)
     and not exists (select 1 from public.cola_contable where estado in ('pendiente', 'error'))
     and (select coalesce(sum(debito), 0) = coalesce(sum(credito), 0) from public.comprobante_lineas);
$$;
-- Capas de un insumo (o de la paleta, si no se indica), de la más antigua a la más nueva, sin el descubierto.
create function pruebas.capas(p_insumo text default null) returns setof public.inventario_capas
language sql stable security definer as $$
  select c.* from public.inventario_capas c
  where c.origen <> 'descubierto'
    and case when p_insumo is null then c.presentacion_id = pruebas.paleta() else c.insumo_id = pruebas.insumo(p_insumo) end
  order by c.fecha, c.id;
$$;
create function pruebas.descubierto(p_insumo text default null) returns public.inventario_capas
language sql stable security definer as $$
  select c.* from public.inventario_capas c
  where c.origen = 'descubierto'
    and case when p_insumo is null then c.presentacion_id = pruebas.paleta() else c.insumo_id = pruebas.insumo(p_insumo) end;
$$;
create function pruebas.merma(p_insumo text, p_cantidad numeric, p_fecha date default null) returns bigint
language sql as $$
  insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo, fecha)
  values ('merma', pruebas.insumo(p_insumo), -p_cantidad, 'Se dañó', coalesce(p_fecha, privado.hoy_bogota()))
  returning id;
$$;
create function pruebas.conteo(p_insumo text, p_diferencia numeric) returns bigint
language sql as $$
  insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo)
  values ('ajuste', pruebas.insumo(p_insumo), p_diferencia, 'Conteo') returning id;
$$;
create function pruebas.producir(p_cantidad numeric, p_procesos text default 'propios') returns bigint
language sql as $$
  select (public.registrar_produccion(pruebas.paleta(), p_cantidad, p_procesos, null, null, gen_random_uuid()) ->> 'produccion_id')::bigint;
$$;
-- Compra a crédito de un solo insumo.
create function pruebas.comprar(p_insumo text, p_cantidad numeric, p_valor numeric, p_fecha date default null) returns bigint
language sql as $$
  select (pruebas.compra(jsonb_build_array(pruebas.de_insumo(p_insumo, p_cantidad,
    (select unidad_base from public.insumos where id = pruebas.insumo(p_insumo)), p_valor)), null, p_fecha) ->> 'compra_id')::bigint;
$$;
-- Lo que hay para hacer 20 paletas: crema a $10 el ml y vasos a $300.
create function pruebas.surtir() returns void
language sql as $$
  select pruebas.comprar('Crema de prueba', 2000, 20000);
  select pruebas.comprar('Vaso de prueba', 100, 30000);
$$;
create function pruebas.pedido(p_lineas jsonb) returns bigint
language sql as $$ select public.crear_pedido(1, p_lineas); $$;
create function pruebas.estado_cola(p_tabla text, p_id bigint) returns text
language sql stable security definer as $$
  select q.estado from public.cola_contable q where q.origen_tabla = p_tabla and q.origen_id = p_id order by q.id desc limit 1;
$$;
create function pruebas.reglas_activas() returns setof bigint
language sql stable security definer as $$
  select r.id from public.reglas_precio r where r.estado = 'activa' and r.precio_unitario is not null;
$$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== Inventario valorizado: estructura y datos de partida'
select pruebas.afirmar((
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relrowsecurity
    and c.relname in ('inventario_capas', 'inventario_consumos', 'inventario_regularizaciones', 'inventario_pendientes')) = 4,
  'las cuatro tablas de capas tienen RLS');
select pruebas.afirmar((select count(*) from public.tipos_comprobante where codigo in ('PR', 'IN')) = 2,
  'existen los comprobantes de producción y de inventario');
select pruebas.afirmar((select count(*) from (
  select evento from public.reglas_contables
  where evento in ('produccion', 'costo_venta', 'merma_inventario', 'faltante_inventario', 'sobrante_inventario', 'ajuste_costo_inventario')
  group by evento having count(*) filter (where lado = 'debito') >= 1 and count(*) filter (where lado = 'credito') >= 1) x) = 6,
  'cada hecho nuevo tiene sus reglas de débito y de crédito');
select pruebas.afirmar((select count(*) = 0 from public.productos p
  join public.cuentas_contables i on i.id = p.cuenta_ingreso_id
  left join public.cuentas_contables k on k.id = p.cuenta_costo_id
  where i.codigo like '41%' and k.codigo is distinct from '61' || substr(i.codigo, 3)),
  'cada producto tiene su cuenta de costo, espejo de la de ingresos');
select pruebas.afirmar((select cuenta_inventario_productos_id = pruebas.cuenta('143005') from public.ajustes_contables),
  'el producto terminado entra a 143005');
select pruebas.afirmar(pruebas.cuadra(), 'de partida las capas y los libros cuadran');

\echo '== db:inv-01 Sale primero lo más antiguo (CA 4.1)'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_m bigint;
  v_c bigint;
  v_capas public.inventario_capas[];
begin
  perform pruebas.comprar('Vaso de prueba', 100, 32500);
  perform pruebas.comprar('Vaso de prueba', 100, 35000);
  select array_agg(c) into v_capas from pruebas.capas('Vaso de prueba') c;
  perform pruebas.afirmar(array_length(v_capas, 1) = 2 and v_capas[1].costo_total = 32500 and v_capas[2].costo_total = 35000
    and v_capas[1].origen = 'compra' and not v_capas[1].estimado and v_capas[1].cuenta_id = pruebas.cuenta('145505'),
    'cada compra crea su capa, con su costo y la cuenta de empaques');

  v_m := pruebas.merma('Vaso de prueba', 130);
  select array_agg(c) into v_capas from pruebas.capas('Vaso de prueba') c;
  perform pruebas.afirmar(v_capas[1].saldo = 0 and v_capas[1].costo_saldo = 0 and v_capas[1].agotada_en = pruebas.hoy(),
    'la capa de $325 se acaba primero y queda con la fecha en que se acabó');
  perform pruebas.afirmar(v_capas[2].saldo = 70 and v_capas[2].costo_saldo = 24500 and v_capas[2].agotada_en is null,
    'de la de $350 solo salen 30');
  v_c := pruebas.vigente('movimientos_inventario', v_m);
  perform pruebas.afirmar(pruebas.linea(v_c, '612095', 'debito', 43000) and pruebas.linea(v_c, '145505', 'credito', 43000),
    'la salida vale 100 × $325 + 30 × $350');
  perform pruebas.afirmar((select array_agg(costo_unitario order by fecha, id) = array[325, 350]::numeric[]
      and (array_agg(agotada_en order by fecha, id))[1] = pruebas.hoy() and (array_agg(proveedor))[1] = 'Lácteos del Valle'
    from public.capas_de_item(pruebas.insumo('Vaso de prueba'))),
    'el historial de costo muestra las dos compras, su costo por unidad y cuándo se acabó la primera');

  -- 3 ml por $100: $33,33 cada uno. Al gastar todo no sobra ni falta un centavo.
  perform pruebas.comprar('Crema de prueba', 3, 100);
  perform pruebas.merma('Crema de prueba', 1);
  perform pruebas.merma('Crema de prueba', 1);
  perform pruebas.afirmar((select saldo = 1 and costo_saldo = 33.33 from pruebas.capas('Crema de prueba')),
    'el costo se reparte a dos decimales');
  perform pruebas.merma('Crema de prueba', 1);
  perform pruebas.afirmar((select saldo = 0 and costo_saldo = 0 from pruebas.capas('Crema de prueba'))
    and (select sum(s.costo) = 100 from public.inventario_consumos s join public.inventario_capas c on c.id = s.capa_id
         where c.insumo_id = pruebas.insumo('Crema de prueba')),
    'y al acabarse la capa sale exactamente lo que costó');
  perform pruebas.afirmar(pruebas.cuadra(), 'capas y libros cuadran');
end $$;
rollback;

\echo '== db:inv-02 El lote cuesta lo que gastó (CA 4.2)'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_p bigint;
  v_c bigint;
  v_capa public.inventario_capas;
begin
  perform pruebas.surtir();
  v_p := pruebas.producir(10, 'delegados');
  select * into v_capa from public.inventario_capas where produccion_id = v_p;
  perform pruebas.afirmar(v_capa.cantidad = 10 and v_capa.costo_total = 15000 and v_capa.cuenta_id = pruebas.cuenta('143005')
    and not v_capa.estimado and not v_capa.incompleto,
    'el lote vale la crema ($10.000), los vasos ($3.000) y la hechura que hizo un tercero ($2.000)');
  v_c := pruebas.vigente('producciones', v_p);
  perform pruebas.afirmar((select tipo = 'PR' and fecha = pruebas.hoy() from public.comprobantes where id = v_c),
    'la producción tiene su comprobante');
  perform pruebas.afirmar(pruebas.linea(v_c, '710505', 'debito', 13000) and pruebas.linea(v_c, '140505', 'credito', 10000)
    and pruebas.linea(v_c, '145505', 'credito', 3000),
    'los insumos salen de su inventario al costo de producción');
  perform pruebas.afirmar(pruebas.linea(v_c, '143005', 'debito', 15000) and pruebas.linea(v_c, '710505', 'credito', 13000)
    and pruebas.linea(v_c, '740505', 'credito', 2000),
    'y el lote entra al producto terminado con los procesos aplicados');
  perform pruebas.afirmar((select saldo = 1000 and costo_saldo = 10000 from pruebas.capas('Crema de prueba'))
    and (select saldo = 90 and costo_saldo = 27000 from pruebas.capas('Vaso de prueba')),
    'las capas de los insumos bajan en lo gastado');

  v_p := pruebas.producir(10, 'propios');
  select * into v_capa from public.inventario_capas where produccion_id = v_p;
  v_c := pruebas.vigente('producciones', v_p);
  perform pruebas.afirmar(v_capa.costo_total = 13000
    and not exists (select 1 from public.comprobante_lineas l where l.comprobante_id = v_c and l.cuenta_id = pruebas.cuenta('740505')),
    'si los procesos los hizo Monet, el lote solo lleva los insumos');
  perform pruebas.afirmar((select ultimo_costo = 1300 and ultimo_fecha = pruebas.hoy() and not ultimo_estimado and not ultimo_incompleto
      and en_uso_costo = 1500 and existencia_valor = 28000
    from public.costo_real_productos() where presentacion_id = pruebas.paleta()),
    'el producto muestra el costo real de su último lote y el de la capa que se está vendiendo');
  perform pruebas.afirmar(pruebas.cuadra(), 'capas y libros cuadran');

  -- Una línea de la receta sin cantidad no se descuenta: el lote queda marcado.
  reset role;
  insert into public.receta_lineas (receta_id, insumo_id, orden)
  select r.id, pruebas.insumo('Leche'), 9 from public.recetas r where r.presentacion_id = pruebas.paleta();
  set local role authenticated;
  perform pruebas.comprar('Crema de prueba', 1000, 10000);
  v_p := pruebas.producir(10, 'propios');
  perform pruebas.afirmar((select incompleto and costo_total = 13000 from public.inventario_capas where produccion_id = v_p),
    'si la receta deja algo sin descontar, el costo del lote queda marcado como incompleto');
  perform pruebas.afirmar((select ultimo_incompleto from public.costo_real_productos() where presentacion_id = pruebas.paleta()),
    'y el producto lo avisa');
end $$;
rollback;

\echo '== db:inv-03 Vender saca el costo; devolver lo repone igual (CA 4.3)'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_pedido bigint;
  v_m bigint;
  v_c bigint;
  v_venta bigint;
  v_capas public.inventario_capas[];
begin
  perform pruebas.surtir();
  perform pruebas.producir(10, 'propios');    -- lote A: $1.300 cada paleta
  perform pruebas.producir(10, 'delegados');  -- lote B: $1.500 cada paleta

  v_pedido := pruebas.pedido(jsonb_build_array(jsonb_build_object('presentacion_id', pruebas.paleta(), 'cantidad', 12, 'precio_unitario', 5000)));
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  select id into v_m from public.movimientos_inventario where pedido_id = v_pedido and tipo = 'venta';
  v_c := pruebas.vigente('movimientos_inventario', v_m);
  perform pruebas.afirmar((select tipo = 'IN' from public.comprobantes where id = v_c)
    and pruebas.linea(v_c, '612001', 'debito', 16000) and pruebas.linea(v_c, '143005', 'credito', 16000),
    'al entregar sale el costo: 10 del lote más antiguo y 2 del siguiente');
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('pedidos', v_pedido), '412001', 'credito', 60000),
    'la venta sigue en su propio comprobante');
  select array_agg(c) into v_capas from pruebas.capas() c;
  perform pruebas.afirmar(v_capas[1].saldo = 0 and v_capas[1].agotada_en = pruebas.hoy() and v_capas[2].saldo = 8 and v_capas[2].costo_saldo = 12000,
    'el lote A se acaba y del B quedan 8');

  perform public.cambiar_estado_pedido(v_pedido, 'listo');
  select id into v_m from public.movimientos_inventario where pedido_id = v_pedido and tipo = 'ajuste';
  v_c := pruebas.vigente('movimientos_inventario', v_m);
  perform pruebas.afirmar(pruebas.linea(v_c, '143005', 'debito', 16000) and pruebas.linea(v_c, '612001', 'credito', 16000),
    'reabrir el pedido devuelve el mismo costo');
  select array_agg(c) into v_capas from pruebas.capas() c;
  perform pruebas.afirmar(array_length(v_capas, 1) = 2
    and v_capas[1].saldo = 10 and v_capas[1].costo_saldo = 13000 and v_capas[1].agotada_en is null
    and v_capas[2].saldo = 10 and v_capas[2].costo_saldo = 15000,
    'y las paletas vuelven a sus mismas capas');
  perform pruebas.afirmar(pruebas.saldo('612001') = 0 and pruebas.saldo('143005') = 28000, 'los saldos quedan como antes de entregar');

  -- Entregar y reabrir otra vez: no se devuelve dos veces lo de la primera entrega.
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  perform pruebas.afirmar(pruebas.saldo('612001') = 16000 and pruebas.saldo('143005') = 12000, 'volver a entregar saca el costo otra vez');
  perform public.cambiar_estado_pedido(v_pedido, 'listo');
  select array_agg(c) into v_capas from pruebas.capas() c;
  perform pruebas.afirmar(array_length(v_capas, 1) = 2 and v_capas[1].costo_saldo = 13000 and v_capas[2].costo_saldo = 15000
    and pruebas.saldo('612001') = 0,
    'y reabrirlo de nuevo devuelve solo lo de esa entrega');

  -- Feria: vender y borrar la venta.
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid)
  values (pruebas.feria(), pruebas.paleta(), 3, 8000, gen_random_uuid()) returning id into v_venta;
  select id into v_m from public.movimientos_inventario where evento_venta_id = v_venta and tipo = 'venta';
  perform pruebas.afirmar(v_m is not null, 'la venta de feria deja dicho en el inventario de qué venta viene');
  v_c := pruebas.vigente('movimientos_inventario', v_m);
  perform pruebas.afirmar(pruebas.linea(v_c, '612001', 'debito', 3900) and pruebas.linea(v_c, '143005', 'credito', 3900),
    'la venta de feria saca el costo del lote más antiguo');
  delete from public.evento_ventas where id = v_venta;
  select array_agg(c) into v_capas from pruebas.capas() c;
  perform pruebas.afirmar(array_length(v_capas, 1) = 2 and v_capas[1].saldo = 10 and v_capas[1].costo_saldo = 13000
    and pruebas.saldo('612001') = 0,
    'borrar la venta de feria devuelve las paletas a su capa');

  -- Un pedido con el mismo producto en dos renglones.
  v_pedido := pruebas.pedido(jsonb_build_array(
    jsonb_build_object('presentacion_id', pruebas.paleta(), 'cantidad', 7, 'precio_unitario', 5000),
    jsonb_build_object('presentacion_id', pruebas.paleta(), 'cantidad', 6, 'precio_unitario', 4500)));
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  perform pruebas.afirmar(pruebas.saldo('612001') = 17500 and pruebas.valor_capas('143005') = 10500,
    'un pedido con el producto repetido saca el costo de los dos renglones');
  perform public.cambiar_estado_pedido(v_pedido, 'listo');
  select array_agg(c) into v_capas from pruebas.capas() c;
  perform pruebas.afirmar(array_length(v_capas, 1) = 2 and v_capas[1].saldo = 10 and v_capas[1].costo_saldo = 13000
    and v_capas[2].saldo = 10 and v_capas[2].costo_saldo = 15000 and pruebas.saldo('612001') = 0,
    'y al reabrirlo todo vuelve a su capa');
  perform pruebas.afirmar(pruebas.cuadra(), 'capas y libros cuadran');
end $$;
rollback;

\echo '== db:inv-04 El inventario valorizado es igual a la contabilidad (CA 4.4)'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_pedido bigint;
  v_compra bigint;
  v_i jsonb;
  v_vasos numeric;
begin
  perform pruebas.surtir();
  perform pruebas.producir(10, 'delegados');
  perform pruebas.comprar('Vaso de prueba', 50, 20000);
  perform pruebas.producir(5, 'propios');
  v_pedido := pruebas.pedido(jsonb_build_array(jsonb_build_object('presentacion_id', pruebas.paleta(), 'cantidad', 4, 'precio_unitario', 5000)));
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid)
  values (pruebas.feria(), pruebas.paleta(), 2, 8000, gen_random_uuid());
  perform pruebas.merma('Crema de prueba', 120);
  perform pruebas.conteo('Vaso de prueba', -7);
  perform pruebas.conteo('Vaso de prueba', 3);
  v_compra := pruebas.comprar('Crema de prueba', 500, 6000);
  perform public.anular_compra(v_compra, 'Se registró dos veces');
  perform pruebas.merma('Crema de prueba', 900);  -- se gasta más crema de la que hay

  perform pruebas.afirmar(pruebas.valor_capas('140505') = pruebas.saldo('140505') and pruebas.saldo('140505') <> 0,
    'insumos: lo que valen las capas es el saldo de 140505');
  perform pruebas.afirmar(pruebas.valor_capas('145505') = pruebas.saldo('145505') and pruebas.saldo('145505') > 0,
    'empaques: lo que valen las capas es el saldo de 145505');
  perform pruebas.afirmar(pruebas.valor_capas('143005') = pruebas.saldo('143005') and pruebas.saldo('143005') > 0,
    'producto terminado: lo que valen las capas es el saldo de 143005');
  perform pruebas.afirmar(pruebas.cuadra(), 'no queda nada sin valorizar ni sin contabilizar');

  v_i := public.inventario_valorizado();
  perform pruebas.afirmar((v_i ->> 'por_contabilizar')::int = 0 and (v_i ->> 'sin_valorizar')::int = 0
    and (select count(*) >= 3 and bool_and((c ->> 'diferencia')::numeric = 0 and (c ->> 'capas')::numeric = (c ->> 'libros')::numeric)
         from jsonb_array_elements(v_i -> 'cuentas') c),
    'el informe compara cada cuenta con los libros y no encuentra diferencias');
  perform pruebas.afirmar((select (i ->> 'cantidad')::numeric = 9 and (i ->> 'valor')::numeric = pruebas.valor_capas('143005')
      and i ->> 'tipo' = 'producto' and not (i ->> 'descubierto')::boolean
    from jsonb_array_elements(v_i -> 'items') i where i ->> 'nombre' like 'Paleta de prueba%'),
    'y dice cuánto hay y cuánto vale cada producto');
  perform pruebas.afirmar((select (i ->> 'descubierto')::boolean and (i ->> 'cantidad')::numeric < 0
    from jsonb_array_elements(v_i -> 'items') i where i ->> 'nombre' = 'Crema de prueba'),
    'lo que se gastó de más aparece en descubierto');

  select coalesce(sum(costo_saldo), 0) into v_vasos from pruebas.capas('Vaso de prueba');
  perform pruebas.afirmar((select saldo_valor = v_vasos and saldo_cantidad = 131
    from public.kardex_valorizado(pruebas.insumo('Vaso de prueba')) order by fecha desc, movimiento_id desc limit 1),
    'el kardex del insumo termina en la cantidad y el valor que tienen sus capas');
  perform pruebas.afirmar(not exists (select 1 from jsonb_array_elements(
      (public.inventario_valorizado(pruebas.hoy() - 1)) -> 'items') i where i ->> 'nombre' = 'Vaso de prueba'),
    'a una fecha anterior el informe no cuenta lo que entró después');
end $$;
rollback;

\echo '== db:inv-05 Gastar sin existencias: costo estimado y ajuste al llegar la compra (CA 4.5)'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_m bigint;
  v_c bigint;
  v_compra bigint;
  v_reg bigint;
  v_d public.inventario_capas;
  v_p bigint;
begin
  -- El vaso tiene un costo de referencia: es lo único que se sabe de él.
  insert into public.insumo_costos (insumo_id, costo_unitario, estado_dato) values (pruebas.insumo('Vaso de prueba'), 300, 'aproximado');

  v_m := pruebas.merma('Vaso de prueba', 20);
  v_d := pruebas.descubierto('Vaso de prueba');
  perform pruebas.afirmar(v_d.saldo = -20 and v_d.costo_saldo = -6000 and v_d.estimado,
    'lo que se gasta sin existencias queda en descubierto, al último costo conocido y marcado como estimado');
  v_c := pruebas.vigente('movimientos_inventario', v_m);
  perform pruebas.afirmar(pruebas.linea(v_c, '612095', 'debito', 6000) and pruebas.linea(v_c, '145505', 'credito', 6000),
    'y se contabiliza con ese costo estimado');

  -- Llega una compra pequeña: cubre parte, al mismo costo, sin ajuste.
  perform pruebas.comprar('Vaso de prueba', 5, 1500);
  v_d := pruebas.descubierto('Vaso de prueba');
  perform pruebas.afirmar(v_d.saldo = -15 and v_d.costo_saldo = -4500
    and (select saldo = 0 and agotada_en = pruebas.hoy() from pruebas.capas('Vaso de prueba')),
    'una compra que no alcanza cubre solo una parte del descubierto');
  perform pruebas.afirmar((select count(*) = 1 and bool_and(r.cantidad = 5 and r.costo_estimado = 1500 and r.costo_real = 1500)
      from public.inventario_regularizaciones r join pruebas.capas('Vaso de prueba') c on c.id = r.capa_id)
    and not exists (select 1 from public.comprobantes k join public.cola_contable q on q.comprobante_id = k.id
                    where q.evento = 'ajuste_costo_inventario'),
    'si el costo real es igual al estimado no hay ajuste');

  -- Llega la compra grande, más cara: la diferencia va a ajustes de costo.
  v_compra := pruebas.comprar('Vaso de prueba', 50, 20000);
  select id into v_reg from public.inventario_regularizaciones order by id desc limit 1;
  perform pruebas.afirmar((select cantidad = 15 and costo_estimado = 4500 and costo_real = 6000 from public.inventario_regularizaciones where id = v_reg),
    'la compra cubre el resto del descubierto y deja anotado lo estimado y lo real');
  v_c := pruebas.vigente('inventario_regularizaciones', v_reg);
  perform pruebas.afirmar((select tipo = 'IN' from public.comprobantes where id = v_c)
    and pruebas.linea(v_c, '612099', 'debito', 1500) and pruebas.linea(v_c, '145505', 'credito', 1500),
    'la diferencia entre lo real y lo estimado se contabiliza como ajuste de costo');
  v_d := pruebas.descubierto('Vaso de prueba');
  perform pruebas.afirmar(v_d.saldo = 0 and v_d.costo_saldo = 0
    and (select saldo = 35 and costo_saldo = 14000 from pruebas.capas('Vaso de prueba') where saldo > 0),
    'el descubierto queda en cero y la capa nueva con lo que sobró');
  perform pruebas.afirmar((select count(*) = 1 and bool_and(valor = -1500 and cantidad = 0)
    from public.kardex_valorizado(pruebas.insumo('Vaso de prueba')) where tipo = 'ajuste_costo'),
    'el kardex muestra el ajuste');
  perform pruebas.afirmar(pruebas.cuadra(), 'capas y libros cuadran');

  -- Sin costo conocido: sale en cero, no queda error, y la compra trae el costo.
  v_m := pruebas.merma('Crema de prueba', 5);
  perform pruebas.afirmar(pruebas.estado_cola('movimientos_inventario', v_m) = 'omitido' and pruebas.vigente('movimientos_inventario', v_m) is null,
    'una salida sin costo conocido no deja error: no hay nada que contabilizar');
  perform pruebas.comprar('Crema de prueba', 100, 1000);
  select id into v_reg from public.inventario_regularizaciones order by id desc limit 1;
  v_c := pruebas.vigente('inventario_regularizaciones', v_reg);
  perform pruebas.afirmar(pruebas.linea(v_c, '612099', 'debito', 50) and pruebas.linea(v_c, '140505', 'credito', 50)
    and (select saldo = 95 and costo_saldo = 950 from pruebas.capas('Crema de prueba')),
    'al llegar la compra se reconoce el costo de lo que ya se había gastado');

  -- Producir sin crema suficiente: el lote sale, con costo estimado.
  v_p := pruebas.producir(1, 'propios');
  perform pruebas.afirmar((select estimado and costo_total = 1400 from public.inventario_capas where produccion_id = v_p),
    'un lote hecho con insumos en descubierto queda con costo estimado');
  perform pruebas.afirmar((select ultimo_estimado from public.costo_real_productos() where presentacion_id = pruebas.paleta()),
    'y el producto lo avisa');
  perform pruebas.afirmar(pruebas.cuadra(), 'capas y libros siguen cuadrando');
end $$;
rollback;

\echo '== db:inv-06 Mermas y conteos con su costo (CA 4.6)'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_m bigint;
  v_c bigint;
begin
  perform pruebas.comprar('Vaso de prueba', 100, 30000);

  v_m := pruebas.merma('Vaso de prueba', 10);
  v_c := pruebas.vigente('movimientos_inventario', v_m);
  perform pruebas.afirmar((select tipo = 'IN' from public.comprobantes where id = v_c)
    and pruebas.linea(v_c, '612095', 'debito', 3000) and pruebas.linea(v_c, '145505', 'credito', 3000),
    'la merma va al costo, por lo que costaron los vasos');

  v_m := pruebas.conteo('Vaso de prueba', -5);
  v_c := pruebas.vigente('movimientos_inventario', v_m);
  perform pruebas.afirmar(pruebas.linea(v_c, '539595', 'debito', 1500) and pruebas.linea(v_c, '145505', 'credito', 1500),
    'lo que falta en un conteo va a pérdidas');

  v_m := pruebas.conteo('Vaso de prueba', 4);
  v_c := pruebas.vigente('movimientos_inventario', v_m);
  perform pruebas.afirmar(pruebas.linea(v_c, '145505', 'debito', 1200) and pruebas.linea(v_c, '429505', 'credito', 1200),
    'lo que sobra entra al último costo conocido, contra aprovechamientos');
  perform pruebas.afirmar((select origen = 'ajuste' and estimado and cantidad = 4 and costo_total = 1200
    from public.inventario_capas where movimiento_id = v_m),
    'y queda como capa estimada');

  insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo)
  values ('entrada', pruebas.insumo('Vaso de prueba'), 10, 'Regalo del proveedor') returning id into v_m;
  perform pruebas.afirmar((select estimado and costo_total = 3000 from public.inventario_capas where movimiento_id = v_m)
    and pruebas.linea(pruebas.vigente('movimientos_inventario', v_m), '429505', 'credito', 3000),
    'una entrada suelta, sin compra, entra igual: estimada');
  perform pruebas.afirmar(pruebas.cuadra(), 'capas y libros cuadran');
end $$;
rollback;

\echo '== db:inv-07 Anular una compra saca su capa'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_a bigint;
  v_b bigint;
  v_m bigint[];
begin
  -- Intacta: sale completa y no hay más comprobantes que la reversa.
  v_a := pruebas.comprar('Vaso de prueba', 100, 30000);
  perform public.anular_compra(v_a, 'Se registró dos veces');
  select array_agg(id order by id) into v_m from public.movimientos_inventario where compra_id = v_a and tipo = 'ajuste';
  perform pruebas.afirmar((select saldo = 0 and costo_saldo = 0 from pruebas.capas('Vaso de prueba'))
    and pruebas.saldo('145505') = 0 and pruebas.vigente('movimientos_inventario', v_m[1]) is null
    and pruebas.estado_cola('movimientos_inventario', v_m[1]) = 'omitido',
    'anular una compra intacta vacía su capa y no necesita más que la reversa');
  perform pruebas.afirmar(pruebas.cuadra(), 'capas y libros cuadran');

  -- Ya consumida, con dos renglones del mismo insumo.
  v_a := pruebas.comprar('Vaso de prueba', 100, 30000);
  v_b := (pruebas.compra(jsonb_build_array(
    pruebas.de_insumo('Vaso de prueba', 50, 'und', 20000), pruebas.de_insumo('Vaso de prueba', 50, 'und', 25000))) ->> 'compra_id')::bigint;
  perform pruebas.merma('Vaso de prueba', 120);  -- 100 de la primera compra y 20 del primer renglón de la segunda
  perform public.anular_compra(v_b, 'El proveedor no entregó');
  select array_agg(id order by id) into v_m from public.movimientos_inventario where compra_id = v_b and tipo = 'ajuste';
  perform pruebas.afirmar(array_length(v_m, 1) = 2
    and pruebas.linea(pruebas.vigente('movimientos_inventario', v_m[1]), '612099', 'debito', 2000)
    and pruebas.linea(pruebas.vigente('movimientos_inventario', v_m[1]), '145505', 'credito', 2000),
    'si parte ya se había gastado, sale lo que hay de esa compra y el resto de las demás: la diferencia es un ajuste de costo');
  perform pruebas.afirmar(pruebas.vigente('movimientos_inventario', v_m[2]) is null,
    'el renglón que sale por lo mismo que costó no necesita ajuste');
  perform pruebas.afirmar((select saldo = -20 and costo_saldo = -10000 from pruebas.descubierto('Vaso de prueba'))
    and (select bool_and(saldo = 0 and costo_saldo = 0) from pruebas.capas('Vaso de prueba')),
    'lo que ya no estaba queda en descubierto');
  perform pruebas.afirmar(pruebas.saldo('145505') = -10000 and pruebas.cuadra(), 'capas y libros cuadran');
end $$;
rollback;

\echo '== db:inv-08 El costo no estorba a la venta ni a la caja'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_pedido bigint;
  v_m bigint;
  v_venta bigint;
  v_r jsonb;
begin
  perform pruebas.surtir();
  perform pruebas.producir(20, 'propios');  -- $1.300 cada paleta

  -- Un pedido regalado: no hay venta que contabilizar, pero el costo sí sale.
  v_pedido := pruebas.pedido(jsonb_build_array(jsonb_build_object('presentacion_id', pruebas.paleta(), 'cantidad', 2, 'precio_unitario', 0)));
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  select id into v_m from public.movimientos_inventario where pedido_id = v_pedido and tipo = 'venta';
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('movimientos_inventario', v_m), '612001', 'debito', 2600),
    'un pedido de total cero también lleva su costo');

  -- Un pedido entregado que la administración borra: el costo ya salió y ahí se queda.
  v_pedido := pruebas.pedido(jsonb_build_array(jsonb_build_object('presentacion_id', pruebas.paleta(), 'cantidad', 3, 'precio_unitario', 5000)));
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  select id into v_m from public.movimientos_inventario where pedido_id = v_pedido and tipo = 'venta';
  delete from public.pedidos where id = v_pedido;
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('movimientos_inventario', v_m), '612001', 'debito', 3900)
    and pruebas.valor_capas('143005') = 19500,
    'borrar un pedido entregado no rompe el costo que ya había salido');
  perform pruebas.afirmar(pruebas.cuadra(), 'capas y libros cuadran');

  -- Producto sin cuenta de costo: la venta entra, el costo espera y la caja se puede contar.
  reset role;
  update public.productos set cuenta_costo_id = null where nombre = 'Paleta de prueba';
  set local role authenticated;
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, metodo_pago_id, client_uuid)
  values (pruebas.feria(), pruebas.paleta(), 1, 8000, pruebas.metodo('Efectivo'), gen_random_uuid()) returning id into v_venta;
  select id into v_m from public.movimientos_inventario where evento_venta_id = v_venta;
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('evento_ventas', v_venta), '110505', 'debito', 8000),
    'si al producto le falta la cuenta de costo, la venta y la caja se contabilizan igual');
  perform pruebas.afirmar(pruebas.estado_cola('movimientos_inventario', v_m) = 'error'
    and (select saldo = 14 and costo_saldo = 18200 from pruebas.capas()),
    'el costo queda por contabilizar, con el inventario ya descontado');
  v_r := public.registrar_arqueo(pruebas.caja(), pruebas.saldo('110505'), null, gen_random_uuid());
  perform pruebas.afirmar((v_r ->> 'diferencia')::numeric = 0, 'y «Contar la caja» no se detiene por un costo pendiente');
  perform pruebas.afirmar(((public.inventario_valorizado()) ->> 'por_contabilizar')::int = 1,
    'el informe de inventario avisa que hay un costo por contabilizar');

  perform public.asignar_cuenta_contable('producto_costo', (select id from public.productos where nombre = 'Paleta de prueba'), pruebas.cuenta('612001'));
  perform public.procesar_cola_contable();
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('movimientos_inventario', v_m), '612001', 'debito', 1300) and pruebas.cuadra(),
    'al ponerle la cuenta y reintentar, el costo se contabiliza y todo cuadra');
end $$;
rollback;

\echo '== db:inv-09 Reiniciar la práctica rehace los costos'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
create function pg_temp.saldos() returns text
language sql stable as $$
  select array[pruebas.saldo('140505'), pruebas.saldo('145505'), pruebas.saldo('143005'), pruebas.saldo('612001'),
               pruebas.saldo('612095'), pruebas.saldo('429505'), pruebas.saldo('710505'), pruebas.saldo('740505'),
               pruebas.valor_capas('140505'), pruebas.valor_capas('145505'), pruebas.valor_capas('143005')]::text;
$$;
do $$
declare
  v_pedido bigint;
begin
  -- Había vasos comprados antes de empezar la contabilidad.
  perform pruebas.comprar('Vaso de prueba', 40, 10000, pruebas.hoy() - 5);
  perform pruebas.afirmar(pruebas.valor_capas('145505') = 10000 and pruebas.saldo('145505') = 0,
    'lo comprado antes de la fecha de inicio tiene capa pero no asiento');
  perform pruebas.surtir();
  perform pruebas.producir(10, 'delegados');
  v_pedido := pruebas.pedido(jsonb_build_array(jsonb_build_object('presentacion_id', pruebas.paleta(), 'cantidad', 4, 'precio_unitario', 5000)));
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  perform pruebas.merma('Crema de prueba', 100);
  perform pruebas.conteo('Vaso de prueba', 2);
  perform pruebas.afirmar(pruebas.saldo('612001') > 0 and pruebas.saldo('143005') > 0, 'hay costos en los libros antes de reiniciar');
  perform set_config('pruebas.antes', pg_temp.saldos(), true);
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
declare
  v_r jsonb;
begin
  v_r := public.reiniciar_contabilidad(pruebas.hoy(), false);
  perform pruebas.afirmar((v_r ->> 'contabilizados')::int > 0 and not exists (
      select 1 from public.cola_contable q where q.estado in ('error', 'pendiente')
        and q.origen_tabla in ('compras', 'producciones', 'pedidos', 'movimientos_inventario', 'inventario_regularizaciones')),
    'reiniciar la práctica no deja errores en compras, producción ni inventario');
  perform pruebas.afirmar(pg_temp.saldos() = current_setting('pruebas.antes'),
    'los saldos y las capas quedan iguales: los costos se rehacen con los mismos valores');
  perform pruebas.afirmar(not exists (select 1 from public.inventario_pendientes), 'y no queda nada sin valorizar');
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
declare
  v_i jsonb;
begin
  perform public.reiniciar_contabilidad(pruebas.hoy(), false);
  perform pruebas.afirmar(pg_temp.saldos() = current_setting('pruebas.antes')
    and (select count(*) = 0 from public.comprobantes where reversa_de is not null),
    'reiniciar otra vez da lo mismo, sin reversas');

  v_i := public.inventario_valorizado();
  perform pruebas.afirmar((select (c ->> 'inicial')::numeric = 10000 and (c ->> 'diferencia')::numeric = -10000
    from jsonb_array_elements(v_i -> 'cuentas') c where c ->> 'codigo' = '145505'),
    'el informe muestra el inventario inicial: lo que había antes de empezar y aún no está en libros');
  perform pruebas.afirmar((select bool_and((c ->> 'diferencia')::numeric = 0)
    from jsonb_array_elements(v_i -> 'cuentas') c where c ->> 'codigo' <> '145505'),
    'las demás cuentas cuadran');
end $$;
rollback;

\echo '== db:inv-10 Fechas anteriores, cambio de cuenta y fallos que no bloquean'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_m bigint;
  v_c bigint;
  v_compra bigint;
begin
  -- Un movimiento con fecha anterior al inicio se valoriza pero no se contabiliza.
  perform pruebas.comprar('Vaso de prueba', 100, 30000);
  v_m := pruebas.merma('Vaso de prueba', 10, pruebas.hoy() - 3);
  perform pruebas.afirmar(pruebas.estado_cola('movimientos_inventario', v_m) = 'omitido'
    and (select sum(costo) = 3000 from public.inventario_consumos where movimiento_id = v_m),
    'una merma con fecha anterior al inicio saca su capa sin asiento');

  -- Cambiar la cuenta de un insumo con existencias: lo viejo sale por la cuenta vieja.
  perform public.asignar_cuenta_contable('insumo', pruebas.insumo('Crema de prueba'), pruebas.cuenta('145505'));
  perform pruebas.comprar('Crema de prueba', 100, 1000);
  perform public.asignar_cuenta_contable('insumo', pruebas.insumo('Crema de prueba'), pruebas.cuenta('140505'));
  v_compra := pruebas.comprar('Crema de prueba', 100, 2000);
  v_m := pruebas.merma('Crema de prueba', 150);
  v_c := pruebas.vigente('movimientos_inventario', v_m);
  perform pruebas.afirmar(pruebas.linea(v_c, '145505', 'credito', 1000) and pruebas.linea(v_c, '140505', 'credito', 1000)
    and pruebas.linea(v_c, '612095', 'debito', 2000),
    'al cambiar la cuenta de un insumo, lo que ya había sale por la cuenta en la que entró');
  perform pruebas.afirmar(pruebas.valor_capas('140505') = pruebas.saldo('140505') and pruebas.saldo('140505') = 1000,
    'y cada cuenta sigue igual a sus capas');

  -- Un fallo al valorizar no detiene a quien registra.
  reset role;
  alter table public.inventario_consumos add constraint fallo_de_prueba check (cantidad <> 7);
  set local role authenticated;
  v_m := pruebas.merma('Vaso de prueba', 7);
  perform pruebas.afirmar((select count(*) = 1 from public.inventario_pendientes where movimiento_id = v_m)
    and not exists (select 1 from public.inventario_consumos where movimiento_id = v_m),
    'si la valorización falla, la merma se guarda igual y queda anotada como pendiente');
  perform pruebas.afirmar(((public.inventario_valorizado()) ->> 'sin_valorizar')::int = 1, 'el informe lo avisa');
  reset role;
  alter table public.inventario_consumos drop constraint fallo_de_prueba;
  set local role authenticated;
  perform public.procesar_cola_contable();
  perform pruebas.afirmar(not exists (select 1 from public.inventario_pendientes)
    and pruebas.linea(pruebas.vigente('movimientos_inventario', v_m), '612095', 'debito', 2100),
    'al reintentar se valoriza y se contabiliza');
end $$;
rollback;

\echo '== db:inv-11 Quién ve los costos y quién escribe las capas'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select pruebas.surtir();
reset role;
select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
set local role authenticated;
do $$
declare
  v_p bigint;
begin
  v_p := pruebas.producir(10, 'propios');
  reset role;
  perform pruebas.afirmar((select costo_total = 13000 from public.inventario_capas where produccion_id = v_p)
    and pruebas.vigente('producciones', v_p) is not null,
    'quien produce no ve costos, pero su lote queda costeado y contabilizado');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) from public.inventario_capas) = 0 and (select count(*) from public.inventario_consumos) = 0
    and (select count(*) from public.inventario_regularizaciones) = 0 and (select count(*) from public.inventario_pendientes) = 0,
    'quien maneja la bodega no lee capas ni consumos');

  begin
    perform public.inventario_valorizado();
    raise exception 'FALLO: la bodega vio el inventario valorizado';
  exception when insufficient_privilege then raise notice 'ok  el inventario valorizado exige permiso';
  end;
  begin
    perform * from public.kardex_valorizado(pruebas.insumo('Vaso de prueba'));
    raise exception 'FALLO: la bodega vio el kardex valorizado';
  exception when insufficient_privilege then raise notice 'ok  el kardex valorizado exige permiso';
  end;
  begin
    perform * from public.capas_de_item(pruebas.insumo('Vaso de prueba'));
    raise exception 'FALLO: la bodega vio el historial de costo';
  exception when insufficient_privilege then raise notice 'ok  el historial de costo exige permiso';
  end;
  begin
    perform * from public.costo_real_productos();
    raise exception 'FALLO: la bodega vio el costo real de los productos';
  exception when insufficient_privilege then raise notice 'ok  el costo real de los productos exige permiso';
  end;

  begin
    insert into public.movimientos_inventario (tipo, presentacion_id, cantidad) values ('produccion', pruebas.paleta(), 5);
    raise exception 'FALLO: registró producción sin pasar por la función';
  exception when insufficient_privilege then raise notice 'ok  la producción solo entra por su función';
  end;
  begin
    insert into public.movimientos_inventario (tipo, insumo_id, cantidad) values ('consumo_produccion', pruebas.insumo('Vaso de prueba'), -5);
    raise exception 'FALLO: registró un consumo de producción a mano';
  exception when insufficient_privilege then raise notice 'ok  los consumos de producción tampoco se registran a mano';
  end;
  begin
    insert into public.movimientos_inventario (tipo, presentacion_id, cantidad, pedido_id) values ('ajuste', pruebas.paleta(), 5, 1);
    raise exception 'FALLO: registró a mano una devolución de pedido';
  exception when insufficient_privilege then raise notice 'ok  nadie registra a mano la devolución de una venta';
  end;
  begin
    insert into public.inventario_capas (insumo_id, fecha, origen, cantidad, saldo, costo_total, costo_saldo)
    values (pruebas.insumo('Vaso de prueba'), pruebas.hoy(), 'ajuste', 1, 1, 1, 1);
    raise exception 'FALLO: escribió una capa a mano';
  exception when insufficient_privilege then raise notice 'ok  las capas no se escriben a mano';
  end;
  begin
    update public.inventario_capas set costo_saldo = 0 where true;
    raise exception 'FALLO: cambió una capa a mano';
  exception when insufficient_privilege then raise notice 'ok  ni se cambian';
  end;

  -- La merma sí la registra la bodega, y queda costeada.
  perform pruebas.merma('Vaso de prueba', 2);
  reset role;
  perform pruebas.afirmar(pruebas.saldo('612095') = 600 and pruebas.cuadra(), 'la merma de la bodega queda con su costo');
end $$;

select pruebas.ser('00000000-0000-0000-0000-0000000000a7');
set local role authenticated;
do $$
begin
  perform pruebas.afirmar((select count(*) from public.inventario_capas) > 0 and (select count(*) from public.inventario_consumos) > 0,
    'la contadora lee las capas y los consumos');
  perform pruebas.afirmar(jsonb_array_length((public.inventario_valorizado()) -> 'items') > 0
    and (select count(*) > 0 from public.capas_de_item(null, pruebas.paleta()))
    and (select count(*) > 0 from public.kardex_valorizado(null, pruebas.paleta()))
    and (select count(*) > 0 from public.costo_real_productos()),
    'y los cuatro informes de costo');
  perform pruebas.afirmar((select count(*) > 0 and bool_and(precio_unitario > 0) from public.precios_activos())
    and (select count(*) from public.precios_activos()) =
        (select count(*) from pruebas.reglas_activas()),
    'y los precios activos, para compararlos con el costo, aunque no vea las reglas de precio');
  begin
    perform * from public.kardex_valorizado();
    raise exception 'FALLO: el kardex corrió sin decir de qué';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el kardex pide un insumo o un producto';
  end;
end $$;
select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
do $$
begin
  perform * from public.precios_activos();
  raise exception 'FALLO: la bodega leyó los precios';
exception when insufficient_privilege then raise notice 'ok  quien no ve costos tampoco lee los precios por aquí';
end $$;
rollback;

-- =============================================================================
-- Fase 4b: merma por accidente, costos indirectos y costo de referencia
-- =============================================================================
\echo '== db:inv-12 La merma por accidente no va al costo de lo vendido (CA 4.6, N16)'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_m bigint;
  v_c bigint;
begin
  perform pruebas.afirmar((select count(*) = 2 and count(*) filter (where lado = 'debito') = 1
    from public.reglas_contables where evento = 'merma_accidente' and activo),
    'la merma por accidente tiene su regla de débito y de crédito');
  perform pruebas.comprar('Vaso de prueba', 100, 30000);

  insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo, clase_merma)
  values ('merma', pruebas.insumo('Vaso de prueba'), -10, 'Vencido', 'normal') returning id into v_m;
  v_c := pruebas.vigente('movimientos_inventario', v_m);
  perform pruebas.afirmar(pruebas.linea(v_c, '612095', 'debito', 3000) and pruebas.linea(v_c, '145505', 'credito', 3000),
    'la merma normal sigue yendo al costo');

  insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo, clase_merma)
  values ('merma', pruebas.insumo('Vaso de prueba'), -4, 'Dañado o roto: se cayó la caja', 'accidente') returning id into v_m;
  v_c := pruebas.vigente('movimientos_inventario', v_m);
  perform pruebas.afirmar((select tipo = 'IN' from public.comprobantes where id = v_c)
    and pruebas.linea(v_c, '539599', 'debito', 1200) and pruebas.linea(v_c, '145505', 'credito', 1200)
    and not exists (select 1 from public.comprobante_lineas l where l.comprobante_id = v_c and l.cuenta_id = pruebas.cuenta('612095')),
    'la merma por accidente va a su gasto aparte, por lo que costaron los vasos');
  perform pruebas.afirmar(pruebas.saldo('612095') = 3000 and pruebas.saldo('539599') = 1200 and pruebas.cuadra(),
    'cada una en su cuenta, y capas y libros cuadran');

  begin
    insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo, clase_merma)
    values ('ajuste', pruebas.insumo('Vaso de prueba'), -1, 'Conteo', 'accidente');
    raise exception 'FALLO: un conteo quedó clasificado como merma';
  exception when check_violation then raise notice 'ok  solo la merma se clasifica como normal o accidente';
  end;
  begin
    insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo, clase_merma)
    values ('merma', pruebas.insumo('Vaso de prueba'), -1, 'Vencido', 'robo');
    raise exception 'FALLO: aceptó una clase de merma que no existe';
  exception when check_violation then raise notice 'ok  y solo con esas dos respuestas';
  end;
end $$;
rollback;

\echo '== db:inv-13 Costos indirectos: el lote absorbe la cifra por unidad (CA 4.7, T1)'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_cat bigint := (select id from public.categorias_finanzas where nombre = 'Servicios');
  v_p bigint;
  v_g bigint;
  v_c bigint;
begin
  perform pruebas.surtir();

  -- Como gasto (lo de siempre): el lote cuesta solo lo de la receta.
  v_p := pruebas.producir(10);
  perform pruebas.afirmar((select costo_total = 13000 from public.inventario_capas where produccion_id = v_p)
    and not exists (select 1 from public.produccion_indirectos where produccion_id = v_p),
    'con la categoría como gasto, el lote no absorbe nada');

  begin
    perform public.fijar_tratamiento(v_cat, 'costo_indirecto', 150);
    raise exception 'FALLO: llevó al costo una categoría con cuenta de gasto';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  para repartirla hay que darle primero una cuenta de costos de producción';
  end;
  begin
    update public.categorias_finanzas set tratamiento = 'costo_indirecto' where id = v_cat;
    raise exception 'FALLO: lo aceptó escribiendo la tabla a mano';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  tampoco escribiendo la tabla a mano';
  end;

  perform public.asignar_cuenta_contable('categoria', v_cat, pruebas.cuenta('730505'));
  perform public.fijar_tratamiento(v_cat, 'costo_indirecto', null);
  v_p := pruebas.producir(5);
  perform pruebas.afirmar((select costo_total = 6500 from public.inventario_capas where produccion_id = v_p)
    and not exists (select 1 from public.produccion_indirectos where produccion_id = v_p),
    'sin cifra todavía no se reparte nada');

  perform public.fijar_tratamiento(v_cat, 'costo_indirecto', 150);
  perform pruebas.afirmar((select (c ->> 'tratamiento') = 'costo_indirecto' and (c ->> 'tasa_por_unidad')::numeric = 150
    from jsonb_array_elements(public.mapa_contable() -> 'categorias') c where (c ->> 'id')::bigint = v_cat),
    'el mapa muestra el tratamiento y la cifra');

  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', v_cat, 'Recibo de energía', 180000, pruebas.metodo('Efectivo')) returning id into v_g;
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('movimientos_financieros', v_g), '730505', 'debito', 180000),
    'lo pagado entra a la cuenta de costos de producción');

  -- 5 paletas con la hechura por fuera: 5.000 de crema, 1.500 de vasos, 1.000 de hechura y 750 de energía.
  v_p := pruebas.producir(5, 'delegados');
  v_c := pruebas.vigente('producciones', v_p);
  perform pruebas.afirmar((select costo_total = 8250 and not incompleto from public.inventario_capas where produccion_id = v_p)
    and (select tasa = 150 and unidades = 5 and valor = 750 and cuenta_id = pruebas.cuenta('730505')
         from public.produccion_indirectos where produccion_id = v_p),
    'con cifra, el lote absorbe la cifra por cada unidad producida');
  perform pruebas.afirmar(pruebas.linea(v_c, '143005', 'debito', 8250) and pruebas.linea(v_c, '730505', 'credito', 750)
    and pruebas.linea(v_c, '740505', 'credito', 1000) and pruebas.linea(v_c, '710505', 'credito', 6500),
    'y el comprobante lo saca de la cuenta de costos, aparte de los insumos y de la hechura');
  perform pruebas.afirmar(pruebas.saldo('730505') = 179250, 'el saldo de la cuenta es lo pagado menos lo repartido');

  begin
    perform public.asignar_cuenta_contable('categoria', v_cat, pruebas.cuenta('513595'));
    raise exception 'FALLO: dejó una categoría de costo indirecto con cuenta de gasto';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  mientras se reparta, su cuenta no puede volver a ser de gasto';
  end;

  -- Cambiar la cifra es de aquí en adelante.
  perform public.fijar_tratamiento(v_cat, 'costo_indirecto', 400);
  perform pruebas.afirmar((select valor = 750 from public.produccion_indirectos where produccion_id = v_p)
    and (select costo_total = 8250 from public.inventario_capas where produccion_id = v_p),
    'cambiar la cifra no cambia los lotes ya producidos');
  perform pruebas.afirmar(pruebas.cuadra(), 'capas y libros cuadran');
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
begin
  perform public.reiniciar_contabilidad(pruebas.hoy(), false);
  perform pruebas.afirmar((select array_agg(c.costo_total order by c.id) from pruebas.capas() c) = array[13000, 6500, 8250]::numeric[]
    and pruebas.saldo('143005') = 27750 and pruebas.valor_capas('143005') = 27750
    and (select sum(l.credito) = 750 from public.comprobante_lineas l where l.cuenta_id = pruebas.cuenta('730505')),
    'reiniciar la práctica rehace los lotes con lo que cada uno absorbió, no con la cifra de hoy');
  perform pruebas.afirmar(not exists (select 1 from public.inventario_pendientes) and not exists (
      select 1 from public.cola_contable q where q.estado in ('error', 'pendiente')
        and q.origen_tabla in ('compras', 'producciones', 'movimientos_inventario', 'inventario_regularizaciones')),
    'y no deja nada sin valorizar ni errores en producción o inventario');
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
declare
  v_cat bigint := (select id from public.categorias_finanzas where nombre = 'Servicios');
begin
  perform public.fijar_tratamiento(v_cat, 'gasto', 400);
  perform pruebas.afirmar((select tratamiento = 'gasto' and tasa_por_unidad is null from public.categorias_finanzas where id = v_cat),
    'al volver a gasto se quita la cifra');
  begin
    perform public.fijar_tratamiento(pruebas.categoria('Ventas mayoristas'), 'costo_indirecto', 10);
    raise exception 'FALLO: llevó al costo una categoría de ingreso';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  solo las categorías de gasto';
  end;
end $$;
select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
do $$
begin
  perform public.fijar_tratamiento((select id from public.categorias_finanzas where nombre = 'Servicios'), 'gasto', null);
  raise exception 'FALLO: la bodega cambió el tratamiento de una categoría';
exception when insufficient_privilege then raise notice 'ok  solo quien lleva la contabilidad cambia el tratamiento';
end $$;
rollback;

\echo '== db:inv-14 El costo de referencia del insumo es el de su última compra (D8)'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
create function pg_temp.referencia(p_insumo text) returns text
language sql stable as $$
  select k.costo_unitario::float8 || ' ' || k.estado_dato from public.insumo_costos k where k.insumo_id = pruebas.insumo(p_insumo);
$$;
do $$
declare
  v_a bigint;
begin
  perform pruebas.comprar('Crema de prueba', 1000, 10000, pruebas.hoy() - 2);
  perform pruebas.afirmar(pg_temp.referencia('Crema de prueba') = '10 confirmado', 'la primera compra deja su costo como referencia');
  perform pruebas.comprar('Crema de prueba', 1000, 14000);
  perform pruebas.afirmar(pg_temp.referencia('Crema de prueba') = '14 confirmado', 'una compra nueva lo reemplaza');
  perform pruebas.comprar('Crema de prueba', 500, 4000, pruebas.hoy() - 10);
  perform pruebas.afirmar(pg_temp.referencia('Crema de prueba') = '14 confirmado', 'una compra con fecha anterior no manda sobre la más reciente');

  update public.insumo_costos set costo_unitario = 99, estado_dato = 'aproximado' where insumo_id = pruebas.insumo('Crema de prueba');
  v_a := pruebas.comprar('Crema de prueba', 1000, 12000);
  perform pruebas.afirmar(pg_temp.referencia('Crema de prueba') = '12 confirmado', 'la compra reemplaza el costo escrito a mano');

  perform public.anular_compra(v_a, 'Se registró dos veces');
  perform pruebas.afirmar(pg_temp.referencia('Crema de prueba') = '14 confirmado', 'al anular la compra vuelve al costo de la anterior');

  v_a := pruebas.comprar('Vaso de prueba', 100, 30000);
  perform public.anular_compra(v_a, 'El proveedor no entregó');
  perform pruebas.afirmar(pg_temp.referencia('Vaso de prueba') = '300 confirmado', 'si no queda ninguna compra, se queda con el último que tenía');
  perform pruebas.afirmar(not exists (select 1 from public.inventario_pendientes)
    and not exists (select 1 from public.cola_contable where estado in ('pendiente', 'error')),
    'y nada queda sin valorizar ni sin contabilizar');
end $$;
rollback;

\echo '== Inventario valorizado: nada quedó a medias'
select pruebas.afirmar(not exists (select 1 from public.inventario_pendientes), 'no hay movimientos sin valorizar');
select pruebas.afirmar(pruebas.cuadra(), 'capas y libros cuadran al terminar');

\o
\echo 'Inventario valorizado: todas las pruebas pasaron.'
