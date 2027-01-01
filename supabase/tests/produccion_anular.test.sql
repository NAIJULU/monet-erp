-- =============================================================================
-- Anular una producción: el inventario, el costo y los libros quedan como antes.
-- Corre después de inventario_valorizado, que deja la «Paleta de prueba», sus
-- insumos y los atajos (surtir, producir, capas, descubierto, cuadra, pedido).
-- Cada caso corre en su transacción y se deshace al final.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Todo lo que una producción puede mover: existencias, capas con saldo y cuentas.
create function pruebas.foto() returns text
language sql stable security definer as $$
  select jsonb_build_object(
    'existencias', (select jsonb_object_agg(x.clave, x.n) from (
      select coalesce('i' || m.insumo_id, 'p' || m.presentacion_id) as clave, sum(m.cantidad) as n
      from public.movimientos_inventario m group by 1 having sum(m.cantidad) <> 0) x),
    'capas', (select jsonb_agg(jsonb_build_array(c.id, c.saldo, c.costo_saldo, c.agotada_en) order by c.id)
      from public.inventario_capas c where c.saldo <> 0 or c.costo_saldo <> 0),
    'libros', (select jsonb_object_agg(y.codigo, y.v) from (
      select k.codigo, sum(l.debito - l.credito) as v
      from public.comprobante_lineas l join public.cuentas_contables k on k.id = l.cuenta_id
      group by 1 having sum(l.debito - l.credito) <> 0) y),
    'valor_hoy', (select sum(c.costo_saldo) from public.inventario_capas c))::text;
$$;
create function pruebas.hay(p_insumo text default null) returns numeric
language sql stable security definer as $$
  select coalesce(sum(m.cantidad), 0) from public.movimientos_inventario m
  where case when p_insumo is null then m.presentacion_id = pruebas.paleta() else m.insumo_id = pruebas.insumo(p_insumo) end;
$$;
-- El movimiento contrario que dejó la anulación (del producto, o de un insumo).
create function pruebas.contrario(p_produccion bigint, p_insumo text default null) returns bigint
language sql stable security definer as $$
  select m.id from public.movimientos_inventario m
  where m.produccion_id = p_produccion and m.tipo = 'ajuste'
    and case when p_insumo is null then m.presentacion_id is not null else m.insumo_id = pruebas.insumo(p_insumo) end;
$$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== db:anu-01 Anular deja todo como antes y se puede crear de nuevo'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_antes text;
  v_otra bigint;
  v_p bigint;
  v_c bigint;
  v_r jsonb;
  v_d jsonb;
  v_ayer date := pruebas.hoy() - 1;
  v_dia jsonb := public.seguimiento_dias(pruebas.hoy(), pruebas.hoy()) -> 'dias' -> 0;
begin
  perform pruebas.surtir();
  v_otra := pruebas.producir(3, 'propios');
  v_antes := pruebas.foto();

  -- Gasta insumos, paga hechura por fuera: el lote lleva materiales y servicios.
  v_p := pruebas.producir(10, 'delegados');
  v_c := pruebas.vigente('producciones', v_p);
  perform pruebas.afirmar(pruebas.foto() <> v_antes and v_c is not null, 'la producción mueve existencias, costo y libros');

  v_d := public.detalle_produccion(v_p);
  perform pruebas.afirmar((v_d ->> 'cantidad')::numeric = 10 and (v_d ->> 'existencia')::numeric = 13
    and jsonb_array_length(v_d -> 'insumos') = 2 and v_d ->> 'creado_por' = 'Dueña'
    and not (v_d ->> 'mes_cerrado')::boolean and v_d -> 'contados_despues' = '[]'::jsonb and v_d ->> 'anulada_en' is null,
    'el detalle dice qué se registró, quién y qué insumos vuelven');

  begin
    perform public.anular_produccion(v_p, '  ');
    raise exception 'FALLO: anuló sin motivo';
  exception when sqlstate 'P0001' then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  sin motivo no se anula';
  end;

  v_r := public.anular_produccion(v_p, 'Fecha equivocada');
  perform pruebas.afirmar(not (v_r ->> 'repetido')::boolean and (v_r ->> 'insumos')::int = 2 and (v_r ->> 'existencia')::numeric = 3,
    'anular dice cuántos insumos volvieron y cuántas paletas quedan');
  perform pruebas.afirmar(pruebas.foto() = v_antes,
    'existencias, capas, costo y cuentas quedan exactamente como antes de registrarla');
  perform pruebas.afirmar(pruebas.cuadra(), 'capas y libros cuadran');
  perform pruebas.afirmar(pruebas.vigente('producciones', v_p) is null
    and (select count(*) = 1 from public.comprobantes where reversa_de = v_c),
    'el comprobante queda con su reversa');
  perform pruebas.afirmar((select anulada_en is not null and anulada_por = '00000000-0000-0000-0000-00000000000a'
      and motivo_anulacion = 'Fecha equivocada' from public.producciones where id = v_p)
    and (select count(*) = 3 and bool_and(motivo = 'Producción #' || v_p || ' anulada: Fecha equivocada')
         from public.movimientos_inventario where produccion_id = v_p and tipo = 'ajuste')
    and (select count(*) = 3 from public.movimientos_inventario where produccion_id = v_p and tipo <> 'ajuste'),
    'queda el rastro: quién, cuándo, por qué, y los movimientos originales con sus contrarios');
  perform pruebas.afirmar((public.detalle_produccion(v_p) ->> 'anulada_por') = 'Dueña', 'y el detalle lo muestra');
  perform pruebas.afirmar((select ultimo_costo = 1300 from public.costo_real_productos() where presentacion_id = pruebas.paleta()),
    'el costo del último lote vuelve a ser el del lote que sigue en pie');
  perform pruebas.afirmar((select count(*) = 1 and min(produccion_id) = v_otra from public.capas_de_item(null, pruebas.paleta())),
    'y el lote anulado no aparece en el historial de costo');

  v_r := public.anular_produccion(v_p, 'Otra vez');
  perform pruebas.afirmar((v_r ->> 'repetido')::boolean and pruebas.foto() = v_antes
    and (select motivo_anulacion = 'Fecha equivocada' from public.producciones where id = v_p),
    'tocar dos veces no la anula dos veces');

  -- La correcta, con otra fecha.
  v_r := public.registrar_produccion(pruebas.paleta(), 10, 'delegados', v_ayer, null, gen_random_uuid());
  perform pruebas.afirmar(pruebas.hay() = 13 and (select fecha = v_ayer from public.producciones where id = (v_r ->> 'produccion_id')::bigint)
    and (select costo_total = 15000 from public.inventario_capas where produccion_id = (v_r ->> 'produccion_id')::bigint),
    'se registra de nuevo con la fecha correcta y cuesta lo mismo');
  perform pruebas.afirmar((select (d ->> 'producciones')::int = (v_dia ->> 'producciones')::int + 1 and d ->> 'conteos' = v_dia ->> 'conteos'
    from jsonb_array_elements(public.seguimiento_dias(pruebas.hoy(), pruebas.hoy()) -> 'dias') d),
    'el seguimiento del día no cuenta la anulada, ni sus contrarios como conteos');
end $$;
rollback;

\echo '== db:anu-02 Permisos: la administración anula; quien registra solo la ve'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000b1');
set local role authenticated;
do $$
declare
  v_p bigint := pruebas.producir(2, 'propios');
begin
  perform pruebas.afirmar((public.detalle_produccion(v_p) ->> 'cantidad')::numeric = 2, 'quien registra producción ve el detalle');
  begin
    perform public.anular_produccion(v_p, 'Fecha equivocada');
    raise exception 'FALLO: bodega anuló una producción';
  exception when insufficient_privilege then raise notice 'ok  pero no puede anularla';
  end;
  begin
    insert into public.movimientos_inventario (tipo, presentacion_id, cantidad, motivo, produccion_id)
    values ('ajuste', pruebas.paleta(), -2, 'A mano', v_p);
    raise exception 'FALLO: escribió a mano el contrario de una producción';
  exception when insufficient_privilege then raise notice 'ok  ni escribir a mano el movimiento contrario';
  end;
  perform set_config('pruebas.p', v_p::text, true);
end $$;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
do $$
begin
  begin
    perform public.detalle_produccion(current_setting('pruebas.p')::bigint);
    raise exception 'FALLO: operador de ferias vio el detalle';
  exception when insufficient_privilege then raise notice 'ok  sin permiso de producción ni inventario no se ve el detalle';
  end;
end $$;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
do $$
begin
  begin
    update public.producciones set anulada_en = now(), motivo_anulacion = 'x' where id = current_setting('pruebas.p')::bigint;
    raise exception 'FALLO: la producción se editó suelta';
  exception when insufficient_privilege then raise notice 'ok  ni la administración la marca por fuera de la función';
  end;
  begin
    delete from public.producciones where id = current_setting('pruebas.p')::bigint;
    raise exception 'FALLO: la producción se borró';
  exception when insufficient_privilege then raise notice 'ok  ni la borra';
  end;
  begin
    perform public.anular_produccion(-1, 'No existe');
    raise exception 'FALLO: anuló una que no existe';
  exception when sqlstate 'P0001' then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  una que no existe da un error claro';
  end;
end $$;
rollback;

\echo '== db:anu-03 Un mes cerrado no se toca'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
begin
  perform pruebas.surtir();
  perform set_config('pruebas.p', pruebas.producir(5, 'propios')::text, true);
  perform set_config('pruebas.antes', pruebas.foto(), true);
end $$;
reset role;
update public.periodos_contables set estado = 'cerrado'
where anio = extract(year from pruebas.hoy()) and mes = extract(month from pruebas.hoy());
set local role authenticated;
do $$
begin
  perform pruebas.afirmar((public.detalle_produccion(current_setting('pruebas.p')::bigint) ->> 'mes_cerrado')::boolean,
    'el detalle avisa que el mes está cerrado');
  begin
    perform public.anular_produccion(current_setting('pruebas.p')::bigint, 'Fecha equivocada');
    raise exception 'FALLO: anuló en un mes cerrado';
  exception when sqlstate 'P0001' then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%ya está cerrado%', 'y anularla no se puede');
  end;
  perform pruebas.afirmar(pruebas.foto() = current_setting('pruebas.antes')
    and (select anulada_en is null from public.producciones where id = current_setting('pruebas.p')::bigint),
    'no cambia nada');
end $$;
rollback;

\echo '== db:anu-04 Ya se vendió una parte'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_p bigint;
  v_pedido bigint;
  v_m bigint;
  v_venta bigint;
begin
  perform pruebas.surtir();
  v_p := pruebas.producir(10, 'propios');  -- $1.300 cada paleta
  v_pedido := pruebas.pedido(jsonb_build_array(jsonb_build_object('presentacion_id', pruebas.paleta(), 'cantidad', 4, 'precio_unitario', 5000)));
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  select id into v_venta from public.movimientos_inventario where pedido_id = v_pedido and tipo = 'venta';

  perform public.anular_produccion(v_p, 'Fecha equivocada');
  perform pruebas.afirmar(pruebas.hay() = -4 and pruebas.hay('Crema de prueba') = 2000
    and pruebas.hay('Vaso de prueba') = 100,
    'lo vendido queda en negativo y los insumos vuelven completos');
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('movimientos_inventario', v_venta), '612001', 'debito', 5200),
    'el costo de la venta no cambia');
  perform pruebas.afirmar(pruebas.vigente('movimientos_inventario', pruebas.contrario(v_p)) is null and pruebas.saldo('612099') = 0
    and (select saldo = -4 and costo_saldo = -5200 from pruebas.descubierto()) and pruebas.cuadra(),
    'capas y libros cuadran sin diferencia de costo');

  perform public.registrar_produccion(pruebas.paleta(), 10, 'propios', pruebas.hoy() - 1, null, gen_random_uuid());
  perform pruebas.afirmar(pruebas.hay() = 6 and pruebas.valor_capas('143005') = 7800 and pruebas.saldo('612099') = 0,
    'al registrar la correcta, cubre lo vendido y quedan 6, al mismo costo');

  -- Si el pedido se reabre, las paletas vuelven.
  perform public.cambiar_estado_pedido(v_pedido, 'confirmado', 'Prueba');
  perform pruebas.afirmar(pruebas.hay() = 10 and pruebas.valor_capas('143005') = 13000,
    'y si después se reabre el pedido, vuelven las 4');
end $$;
rollback;

\echo '== db:anu-05 Otro lote con otro costo cubre lo vendido: la diferencia es un ajuste de costo'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_a bigint;
  v_pedido bigint;
  v_m bigint;
begin
  perform pruebas.surtir();
  v_a := pruebas.producir(10, 'propios');     -- $1.300
  perform pruebas.producir(10, 'delegados');  -- $1.500
  v_pedido := pruebas.pedido(jsonb_build_array(jsonb_build_object('presentacion_id', pruebas.paleta(), 'cantidad', 4, 'precio_unitario', 5000)));
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');

  perform public.anular_produccion(v_a, 'Se registró dos veces');
  v_m := pruebas.vigente('movimientos_inventario', pruebas.contrario(v_a));
  perform pruebas.afirmar(pruebas.linea(v_m, '612099', 'debito', 800) and pruebas.linea(v_m, '143005', 'credito', 800),
    'las 4 vendidas salen ahora del lote de $1.500: $200 más cada una');
  perform pruebas.afirmar(pruebas.hay() = 6 and pruebas.valor_capas('143005') = 9000 and pruebas.cuadra(),
    'quedan 6 paletas de $1.500 y todo cuadra');
end $$;
rollback;

\echo '== db:anu-06 Se había vendido antes de producir'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_p bigint;
  v_antes text;
  v_reg bigint;
begin
  perform pruebas.surtir();
  perform pruebas.producir(2, 'propios');  -- $1.300
  insert into public.movimientos_inventario (tipo, presentacion_id, cantidad, motivo) values ('merma', pruebas.paleta(), -5, 'Se dañó');
  v_antes := pruebas.foto();
  perform pruebas.afirmar((select saldo = -3 and costo_saldo = -3900 from pruebas.descubierto()), 'faltan 3 paletas por registrar');

  v_p := pruebas.producir(10, 'delegados');  -- $1.500: cubre las 3 y reconoce $200 más por cada una
  select id into v_reg from public.inventario_regularizaciones order by id desc limit 1;
  perform pruebas.afirmar(pruebas.vigente('inventario_regularizaciones', v_reg) is not null and pruebas.saldo('612099') = 600,
    'el lote nuevo las cubre y ajusta su costo');
  perform public.anular_produccion(v_p, 'Cantidad equivocada');
  perform pruebas.afirmar(pruebas.foto() = v_antes and pruebas.cuadra(),
    'al anularlo vuelven a faltar, al costo de antes, y el ajuste también se deshace');
end $$;
rollback;

\echo '== db:anu-07 Insumos gastados sin existencias'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_antes text;
  v_p bigint;
  v_q bigint;
begin
  perform pruebas.comprar('Crema de prueba', 500, 5000);
  perform pruebas.comprar('Vaso de prueba', 100, 30000);
  v_antes := pruebas.foto();
  v_p := pruebas.producir(10, 'propios');  -- pide 1.000 ml: 500 quedan en descubierto
  perform pruebas.afirmar(pruebas.hay('Crema de prueba') = -500, 'la crema queda en negativo');
  perform public.anular_produccion(v_p, 'Producto equivocado');
  perform pruebas.afirmar(pruebas.foto() = v_antes and pruebas.cuadra(), 'al anular, el negativo desaparece y todo queda como antes');

  -- Con la compra registrada después, a otro precio.
  v_p := pruebas.producir(10, 'propios');
  perform pruebas.comprar('Crema de prueba', 1000, 12000);
  perform public.anular_produccion(v_p, 'Producto equivocado');
  perform pruebas.afirmar(pruebas.hay('Crema de prueba') = 1500 and pruebas.hay() = 0 and pruebas.valor_capas('143005') = 0,
    'si la compra llegó después, la crema también vuelve completa');
  perform pruebas.afirmar(pruebas.cuadra() and pruebas.saldo('612099') = 1000 and pruebas.saldo('140505') = 16000,
    'vuelve al costo con que salió; el ajuste que dejó la compra se queda y todo cuadra');
end $$;
rollback;
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_a bigint;
  v_b bigint;
begin
  -- Dos producciones en descubierto a distinto costo y una compra que cubre la mitad.
  perform pruebas.comprar('Crema de prueba', 1, 10);
  perform pruebas.merma('Crema de prueba', 1);
  v_a := pruebas.producir(4, 'propios');                -- 400 ml a $10
  update public.insumo_costos set costo_unitario = 20 where insumo_id = pruebas.insumo('Crema de prueba');
  perform pruebas.comprar('Crema de prueba', 1, 20);    -- cubre 1 ml; el último costo pasa a $20
  v_b := pruebas.producir(4, 'propios');                -- 400 ml a $20
  perform pruebas.comprar('Crema de prueba', 400, 8000);
  perform pruebas.afirmar(pruebas.hay('Crema de prueba') = -399, 'faltan 399 ml de dos producciones');
  perform public.anular_produccion(v_a, 'Se registró dos veces');
  perform pruebas.afirmar(pruebas.hay('Crema de prueba') = 1 and pruebas.cuadra(), 'anular la primera cierra el faltante y cuadra');
  perform pruebas.afirmar((select saldo = 0 and costo_saldo = 0 from pruebas.descubierto('Crema de prueba')),
    'el descubierto cerrado no guarda valor');
  perform public.anular_produccion(v_b, 'Se registró dos veces');
  perform pruebas.afirmar(pruebas.hay('Crema de prueba') = 401 and pruebas.hay() = 0
    and pruebas.valor_capas('143005') = 0 and pruebas.cuadra(), 'y anular la otra también');
end $$;
rollback;

\echo '== db:anu-08 Conteo después, hechura pagada y costos indirectos'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_antes text;
  v_p bigint;
  v_gasto bigint;
  v_capas numeric;
begin
  perform public.asignar_cuenta_contable('categoria', pruebas.categoria('Servicios'), pruebas.cuenta('730505'));
  perform public.fijar_tratamiento(pruebas.categoria('Servicios'), 'costo_indirecto', 50);
  perform pruebas.surtir();
  v_antes := pruebas.foto();
  v_p := pruebas.producir(10, 'delegados');
  perform pruebas.afirmar((select costo_total = 15500 from public.inventario_capas where produccion_id = v_p), 'el lote lleva $50 de indirectos por paleta');
  perform public.anular_produccion(v_p, 'Fecha equivocada');
  perform pruebas.afirmar(pruebas.foto() = v_antes and pruebas.cuadra(), 'los indirectos también se devuelven');

  v_p := pruebas.producir(10, 'delegados');
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', pruebas.categoria('Procesos delegados (cucuruchos, envoltura)'), 'Hechura y envoltura · producción #' || v_p, 2000, pruebas.metodo('Efectivo'))
  returning id into v_gasto;
  insert into public.movimientos_inventario (tipo, presentacion_id, cantidad, motivo) values ('ajuste', pruebas.paleta(), -1, 'Conteo físico');
  perform pruebas.afirmar(public.detalle_produccion(v_p) -> 'contados_despues' = '["Paleta de prueba"]'::jsonb,
    'el detalle avisa que esa paleta se contó después');
  perform public.anular_produccion(v_p, 'Fecha equivocada');
  perform pruebas.afirmar(pruebas.hay() = -1 and pruebas.cuadra(), 'se puede anular: el conteo se queda y todo cuadra');
  perform pruebas.afirmar((select valor = 2000 from public.movimientos_financieros where id = v_gasto)
    and pruebas.vigente('movimientos_financieros', v_gasto) is not null,
    'el pago de la hechura no se toca');
end $$;
rollback;

\echo '== db:anu-09 Lo que quedó sin valorizar y reiniciar la práctica'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_p bigint;
  v_r bigint;
begin
  perform pruebas.surtir();
  v_p := pruebas.producir(10, 'propios');
  v_r := pruebas.producir(6, 'delegados');
  perform public.cambiar_estado_pedido(pruebas.pedido(jsonb_build_array(
    jsonb_build_object('presentacion_id', pruebas.paleta(), 'cantidad', 4, 'precio_unitario', 5000))), 'entregado');
  perform public.anular_produccion(v_p, 'Se registró dos veces');
  perform pruebas.afirmar(pruebas.hay() = 2 and pruebas.cuadra(), 'antes de reiniciar quedan 2 y cuadra');
  perform set_config('pruebas.p', v_p::text, true);
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
begin
  perform public.reiniciar_contabilidad(pruebas.hoy(), false);
  perform pruebas.afirmar(pruebas.hay() = 2 and pruebas.valor_capas('143005') = 3000 and pruebas.valor_capas('140505') = 14000
    and pruebas.saldo('612001') = 6000 and pruebas.saldo('612099') = 0
    and pruebas.saldo('143005') = 3000 and pruebas.saldo('140505') = 14000 and not exists (
      -- Otras pruebas dejan gastos sin categoría: aquí importa lo del inventario.
      select 1 from public.cola_contable q where q.estado in ('error', 'pendiente')
        and q.origen_tabla in ('compras', 'producciones', 'pedidos', 'movimientos_inventario', 'inventario_regularizaciones')),
    'al reiniciar, la producción anulada es como si no hubiera existido');
  perform pruebas.afirmar(pruebas.vigente('producciones', current_setting('pruebas.p')::bigint) is null
    and not exists (select 1 from public.inventario_capas where produccion_id = current_setting('pruebas.p')::bigint),
    'y no vuelve a los libros');
end $$;
rollback;
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
begin
  perform pruebas.surtir();
  perform set_config('pruebas.antes', pruebas.foto(), true);
  perform set_config('pruebas.p', pruebas.producir(5, 'propios')::text, true);
end $$;
reset role;
-- Como si la valorización hubiera fallado al registrarla: sin capa, sin comprobante y anotada.
select privado.deshacer_contable('producciones', current_setting('pruebas.p')::bigint, 'prueba');
update public.inventario_capas c set saldo = c.saldo + s.costo_q, costo_saldo = c.costo_saldo + s.costo
from (select s.capa_id, sum(s.cantidad) as costo_q, sum(s.costo) as costo from public.inventario_consumos s
      join public.movimientos_inventario m on m.id = s.movimiento_id
      where m.produccion_id = current_setting('pruebas.p')::bigint group by 1) s where s.capa_id = c.id;
delete from public.inventario_consumos where movimiento_id in
  (select id from public.movimientos_inventario where produccion_id = current_setting('pruebas.p')::bigint);
delete from public.inventario_capas where produccion_id = current_setting('pruebas.p')::bigint;
insert into public.inventario_pendientes (movimiento_id, motivo)
select id, 'Prueba' from public.movimientos_inventario where produccion_id = current_setting('pruebas.p')::bigint and tipo = 'produccion';
set local role authenticated;
do $$
begin
  perform public.anular_produccion(current_setting('pruebas.p')::bigint, 'Fecha equivocada');
  perform pruebas.afirmar(pruebas.foto() = current_setting('pruebas.antes') and pruebas.cuadra(),
    'una que no se alcanzó a valorizar también se anula, y deja de estar pendiente');
end $$;
rollback;

\echo '== Anular producción: nada quedó a medias'
select pruebas.afirmar(pruebas.cuadra(), 'capas y libros cuadran al terminar');

\o
\echo 'Anular producción: todas las pruebas pasaron.'
