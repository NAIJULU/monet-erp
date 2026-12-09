-- =============================================================================
-- Pruebas de impuestos de venta e informe de impuestos
-- (docs/PLAN-CONTABILIDAD.md, fase 6: db:imp-01 a db:imp-05).
-- Corre después de rls, contabilidad, tesorería y compras, que dejan el esquema
-- "pruebas", los usuarios y los atajos (cuenta, vigente, linea, saldo, compra,
-- de_insumo, confirmar_tarifas, feria, metodo, categoria, hoy, anio).
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Libros vacíos.
truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
delete from public.periodos_contables;
update public.tipos_comprobante set ultimo_numero = 0;

insert into public.terceros (nombre, es_proveedor, declarante, facturador_electronico)
values ('Envolturas Doña Rosa', true, false, true);

create function pruebas.imp_id(p_nombre text) returns bigint
language sql stable security definer as $$ select id from public.impuestos_venta where nombre = p_nombre; $$;
create function pruebas.imp_municipio(p_nombre text) returns bigint
language sql stable security definer as $$ select id from public.ica_municipios where municipio = p_nombre; $$;
create function pruebas.imp_rosa() returns bigint
language sql stable security definer as $$ select id from public.terceros where nombre = 'Envolturas Doña Rosa'; $$;
-- Vende en la feria de caja al precio de la lista.
create function pruebas.imp_vender(p_cantidad integer, p_presentacion bigint default 1, p_vendido timestamptz default now())
returns bigint
language sql as $$
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, metodo_pago_id, vendido_en, client_uuid)
  select pruebas.feria(), p_presentacion, p_cantidad, ep.precio_unitario, pruebas.metodo('Efectivo'), p_vendido, gen_random_uuid()
  from public.evento_productos ep where ep.evento_id = pruebas.feria() and ep.presentacion_id = p_presentacion
  returning id;
$$;
create function pruebas.imp_lineas(p_comprobante bigint) returns integer
language sql stable security definer as $$
  select count(*)::integer from public.comprobante_lineas where comprobante_id = p_comprobante;
$$;
-- Las líneas de un comprobante, para comparar una reversa con su original.
create function pruebas.imp_foto(p_comprobante bigint, p_al_reves boolean default false) returns jsonb
language sql stable security definer as $$
  select jsonb_agg(jsonb_build_array(l.cuenta_id, l.tercero_id,
    case when p_al_reves then l.credito else l.debito end, case when p_al_reves then l.debito else l.credito end)
    order by l.cuenta_id, l.debito, l.credito)
  from public.comprobante_lineas l where l.comprobante_id = p_comprobante;
$$;
create function pruebas.imp_cola(p_tabla text, p_id bigint) returns public.cola_contable
language sql stable security definer as $$
  select q from public.cola_contable q where q.origen_tabla = p_tabla and q.origen_id = p_id order by q.id desc limit 1;
$$;
-- Los impuestos que lleva un producto en un canal y una fecha.
create function pruebas.imp_de(p_producto bigint, p_canal text, p_fecha date) returns jsonb
language sql stable security definer as $$ select privado.impuestos_de_producto(p_producto, p_canal, p_fecha); $$;
-- La administración confirma un impuesto tal como está.
create function pruebas.imp_confirmar(p_nombre text, p_extra jsonb default '{}') returns void
language sql as $$
  select public.guardar_impuesto_venta(pruebas.imp_id(p_nombre), '{"confirmado": true}'::jsonb || p_extra);
$$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== Impuestos de venta: estructura y datos de partida'
select pruebas.afirmar((
  select count(*) = 2 and bool_and(not confirmado and activo)
     and count(*) filter (where nombre = 'IVA' and tipo = 'iva' and tarifa = 19 and cuenta_id = pruebas.cuenta('240805')) = 1
     and count(*) filter (where tipo = 'otro' and tarifa = 20 and cuenta_id = pruebas.cuenta('249505') and suma_a_base_iva is null) = 1
  from public.impuestos_venta), 'el IVA y el impuesto a ultraprocesados están sembrados sin confirmar');
select pruebas.afirmar((
  select count(*) = 2 and bool_and(not confirmado)
     and count(*) filter (where municipio = 'Restrepo' and base = 'ingresos' and tarifa_por_mil = 4) = 1
     and count(*) filter (where municipio = 'Medellín' and base = 'cero' and tarifa_por_mil is null) = 1
  from public.ica_municipios), 'Restrepo y Medellín están sembrados sin confirmar');
select pruebas.afirmar((select count(*) = 0 from public.producto_impuestos)
  and (select count(*) = 0 from public.cuentas_contables where suma_ica is not null),
  'ningún producto tiene impuesto y ninguna cuenta está marcada para el ICA');
select pruebas.afirmar((
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relrowsecurity and c.relname in ('impuestos_venta', 'producto_impuestos', 'ica_municipios')) = 3,
  'las tablas nuevas tienen RLS');
select pruebas.afirmar(
  not has_table_privilege('authenticated', 'public.impuestos_venta', 'update')
  and not has_table_privilege('authenticated', 'public.producto_impuestos', 'insert')
  and not has_table_privilege('authenticated', 'public.ica_municipios', 'update'),
  'nadie escribe directo en los parámetros');
select pruebas.afirmar((
  select count(*) filter (where evento = 'venta_pedido' and orden = 30) = 1
     and count(*) filter (where evento = 'venta_feria' and orden = 30) = 1
     and bool_and(lado = 'credito' and origen_cuenta = 'cuenta_del_item') filter (where importe = 'impuesto_venta')
     and count(*) filter (where evento = 'venta_feria' and origen_cuenta = 'producto_ingreso' and importe = 'venta') = 1
     and count(*) filter (where evento = 'venta_feria' and origen_cuenta = 'producto_ingreso' and importe = 'total') = 0
  from public.reglas_contables where evento in ('venta_pedido', 'venta_feria')),
  'cada venta tiene su regla para el impuesto y el ingreso de la feria es lo que queda');

begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_venta bigint;
  v_pedido bigint;
  v_total numeric;
  v_c bigint;
  v_r jsonb;
begin
  v_venta := pruebas.imp_vender(3);
  v_c := pruebas.vigente('evento_ventas', v_venta);
  perform pruebas.afirmar(pruebas.linea(v_c, '110505', 'debito', 24000) and pruebas.linea(v_c, '412001', 'credito', 24000)
    and pruebas.imp_lineas(v_c) = 2, 'sin nada configurado, la venta en feria se asienta igual que antes');
  v_pedido := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":10},{"presentacion_id":2,"cantidad":4}]'::jsonb);
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  select total into v_total from public.pedidos where id = v_pedido;
  v_c := pruebas.vigente('pedidos', v_pedido);
  perform pruebas.afirmar(pruebas.linea(v_c, '130505', 'debito', v_total) and pruebas.imp_lineas(v_c) = 3
    and (select sum(l.credito) = v_total from public.comprobante_lineas l
         where l.comprobante_id = v_c and l.cuenta_id in (pruebas.cuenta('412001'), pruebas.cuenta('412002'))),
    'y la venta de un pedido también');

  v_r := public.impuestos_por_producto();
  perform pruebas.afirmar((v_r ->> 'pendientes')::integer = 2 and jsonb_array_length(v_r -> 'productos') = 2
    and jsonb_array_length(v_r -> 'en_uso') = 0, 'los dos productos en venta están sin definir');

  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');
  set local role authenticated;
  perform pruebas.afirmar(((public.impuestos_por_producto()) ->> 'pendientes')::integer = 2
    and (select count(*) = 2 from public.impuestos_venta) and (select count(*) = 2 from public.ica_municipios),
    'la contadora ve los pendientes y los parámetros');
  begin
    perform public.guardar_impuesto_venta(pruebas.imp_id('IVA'), '{"confirmado": true}');
    raise exception 'FALLO: la contadora de solo lectura confirmó un impuesto';
  exception when insufficient_privilege then raise notice 'ok  pero no los cambia';
  end;

  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) = 0 from public.impuestos_venta) and (select count(*) = 0 from public.ica_municipios)
    and (select count(*) = 0 from public.producto_impuestos), 'quien solo atiende ferias no ve los parámetros');
  begin
    perform public.impuestos_por_producto();
    raise exception 'FALLO: alguien sin contabilidad vio los impuestos por producto';
  exception when insufficient_privilege then raise notice 'ok  ni el estado de los productos';
  end;
  begin
    perform public.informe_impuestos(pruebas.hoy(), pruebas.hoy());
    raise exception 'FALLO: alguien sin contabilidad vio el informe de impuestos';
  exception when insufficient_privilege then raise notice 'ok  ni el informe de impuestos';
  end;
end $$;
rollback;

\echo '== db:imp-01 Retenciones del periodo por concepto y tercero; el total es el saldo de sus cuentas'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_hoy date := pruebas.hoy();
  v_r jsonb;
  v_anulada bigint;
  v_i jsonb;
begin
  perform public.actualizar_proveedor(pruebas.proveedor(), '{"declarante": true, "facturador_electronico": true}');
  perform public.guardar_ajustes_tributarios('{"regimen_empresa": "ordinario"}');
  perform public.guardar_uvt(pruebas.anio(), 50000, true);
  perform pruebas.confirmar_tarifas('compras');
  perform pruebas.confirmar_tarifas('servicios');

  -- Compra de insumos al 2,5 %, cuenta de cobro de un servicio al 6 % y otra compra que luego se anula.
  perform public.registrar_compra(jsonb_build_object(
    'tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica', 'retencion_descontada', true,
    'lineas', jsonb_build_array(pruebas.de_insumo('Arequipe', 50, 'kg', 1000000))), gen_random_uuid());
  perform public.registrar_compra(jsonb_build_object(
    'tercero_id', pruebas.imp_rosa(), 'tipo_soporte', 'cuenta_cobro', 'retencion_descontada', true,
    'lineas', jsonb_build_array(jsonb_build_object('destino', 'gasto',
      'categoria_id', pruebas.categoria('Procesos delegados (cucuruchos, envoltura)'), 'descripcion', 'Envoltura', 'valor', 300000))),
    gen_random_uuid());
  v_r := public.registrar_compra(jsonb_build_object(
    'tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica', 'retencion_descontada', true,
    'lineas', jsonb_build_array(pruebas.de_insumo('Arequipe', 30, 'kg', 600000))), gen_random_uuid());
  v_anulada := (v_r ->> 'compra_id')::bigint;

  v_i := (public.informe_impuestos(v_hoy, v_hoy)) -> 'retenciones';
  perform pruebas.afirmar(jsonb_array_length(v_i -> 'filas') = 2
    and (v_i #>> '{filas,0,concepto}') = 'compras' and (v_i #>> '{filas,0,tercero}') = 'Lácteos del Valle'
    and (v_i #>> '{filas,0,base}')::numeric = 1600000 and (v_i #>> '{filas,0,valor}')::numeric = 40000
    and (v_i #>> '{filas,0,tarifa}')::numeric = 2.5 and (v_i #>> '{filas,0,cuenta_codigo}') = '236540',
    'las dos compras al mismo proveedor salen juntas: base $1.600.000 al 2,5 %');
  perform public.anular_compra(v_anulada, 'Se registró dos veces');

  v_i := (public.informe_impuestos(v_hoy, v_hoy)) -> 'retenciones';
  perform pruebas.afirmar(jsonb_array_length(v_i -> 'filas') = 2
    and (v_i #>> '{filas,0,base}')::numeric = 1000000 and (v_i #>> '{filas,0,valor}')::numeric = 25000,
    'la compra anulada sale del informe: la anulación resta lo que la compra sumó');
  perform pruebas.afirmar(
    (v_i #>> '{filas,1,concepto}') = 'servicios' and (v_i #>> '{filas,1,tercero}') = 'Envolturas Doña Rosa'
    and (v_i #>> '{filas,1,base}')::numeric = 300000 and (v_i #>> '{filas,1,tarifa}')::numeric = 6
    and (v_i #>> '{filas,1,valor}')::numeric = 18000 and (v_i #>> '{filas,1,cuenta_codigo}') = '236525',
    'cada retención sale con su concepto, su tercero, su base y su tarifa');
  perform pruebas.afirmar((v_i ->> 'total_periodo')::numeric = 43000 and (v_i ->> 'otros_movimientos')::numeric = 0
    and (v_i ->> 'saldo_anterior')::numeric = 0
    and (v_i ->> 'saldo_final')::numeric = -(pruebas.saldo('236540') + pruebas.saldo('236525') + pruebas.saldo('236515')),
    'el total del informe es el saldo de las cuentas de retención');

  -- Un movimiento que no viene de una compra (por ejemplo, pagar lo retenido) se muestra aparte.
  reset role;
  perform privado.asentar('AJ', v_hoy, 'Pago de retenciones', jsonb_build_array(
    jsonb_build_object('cuenta_id', pruebas.cuenta('236540'), 'tercero_id', pruebas.proveedor(), 'debito', 10000, 'credito', 0),
    jsonb_build_object('cuenta_id', pruebas.cuenta('111005'), 'debito', 0, 'credito', 10000)));
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');
  set local role authenticated;
  v_i := (public.informe_impuestos(v_hoy, v_hoy)) -> 'retenciones';
  perform pruebas.afirmar((v_i ->> 'otros_movimientos')::numeric = -10000 and (v_i ->> 'total_periodo')::numeric = 33000
    and (v_i ->> 'saldo_final')::numeric = -(pruebas.saldo('236540') + pruebas.saldo('236525') + pruebas.saldo('236515')),
    'lo que no viene de una compra se ve aparte y el total sigue siendo el de los libros (lo lee la contadora)');
  v_i := (public.informe_impuestos(v_hoy + 1, v_hoy + 30)) -> 'retenciones';
  perform pruebas.afirmar(jsonb_array_length(v_i -> 'filas') = 0 and (v_i ->> 'total_periodo')::numeric = 0
    and (v_i ->> 'saldo_anterior')::numeric = 33000 and (v_i ->> 'saldo_final')::numeric = 33000,
    'el periodo siguiente arranca con lo que quedó debiendo');
  begin
    perform public.informe_impuestos(v_hoy, v_hoy - 1);
    raise exception 'FALLO: aceptó un periodo al revés';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el periodo tiene que ser válido';
  end;
end $$;
rollback;

\echo '== db:imp-02 IVA generado, descontable y la diferencia'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_hoy date := pruebas.hoy();
  v_r jsonb;
  v_venta bigint;
  v_otra bigint;
  v_pedido bigint;
  v_sub1 numeric;
  v_sub2 numeric;
  v_iva numeric;
  v_c bigint;
  v_i jsonb;
begin
  begin
    perform public.definir_impuesto_producto(array[1]::bigint[], pruebas.imp_id('IVA'), array['pedido', 'feria'], v_hoy, true);
    raise exception 'FALLO: asignó un impuesto sin confirmar';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%confirma su tarifa%', 'un impuesto sin confirmar no se asigna');
  end;
  perform pruebas.imp_confirmar('IVA');
  v_r := public.definir_impuesto_producto(array[1]::bigint[], pruebas.imp_id('IVA'), array['pedido', 'feria'], v_hoy, true);
  perform pruebas.afirmar((v_r ->> 'filas')::integer = 2 and (v_r ->> 'ventas_ya_contabilizadas')::integer = 0,
    'el IVA queda asignado al producto en pedidos y en ferias');
  v_r := public.impuestos_por_producto();
  perform pruebas.afirmar((v_r ->> 'pendientes')::integer = 2 and (v_r -> 'en_uso') = jsonb_build_array(pruebas.imp_id('IVA')),
    'el producto sigue pendiente por el otro impuesto');

  -- Feria: 3 a $8.000 con el IVA incluido.
  v_venta := pruebas.imp_vender(3);
  v_c := pruebas.vigente('evento_ventas', v_venta);
  perform pruebas.afirmar(pruebas.linea(v_c, '110505', 'debito', 24000) and pruebas.linea(v_c, '240805', 'credito', 3831.93)
    and pruebas.linea(v_c, '412001', 'credito', 20168.07) and pruebas.imp_lineas(v_c) = 3,
    'de $24.000 con IVA incluido, $3.831,93 son IVA y $20.168,07 ingreso');
  perform pruebas.afirmar((select l.detalle = 'IVA 19 % de Envuelto' from public.comprobante_lineas l
    where l.comprobante_id = v_c and l.cuenta_id = pruebas.cuenta('240805')), 'la línea dice de qué impuesto y de qué producto es');
  -- El otro producto no lleva IVA.
  v_otra := pruebas.imp_vender(1, 2);
  v_c := pruebas.vigente('evento_ventas', v_otra);
  perform pruebas.afirmar(pruebas.linea(v_c, '412002', 'credito', 8000) and pruebas.imp_lineas(v_c) = 2,
    'un producto sin impuesto se sigue vendiendo como antes');

  -- Pedido con un producto gravado y otro no: el impuesto sale renglón por renglón.
  v_pedido := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":10},{"presentacion_id":2,"cantidad":4}]'::jsonb);
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  select subtotal into v_sub1 from public.pedido_lineas where pedido_id = v_pedido and presentacion_id = 1;
  select subtotal into v_sub2 from public.pedido_lineas where pedido_id = v_pedido and presentacion_id = 2;
  v_iva := round(v_sub1 * 19 / 119, 2);
  v_c := pruebas.vigente('pedidos', v_pedido);
  perform pruebas.afirmar(v_sub1 > 0 and v_sub2 > 0 and pruebas.linea(v_c, '130505', 'debito', v_sub1 + v_sub2)
    and pruebas.linea(v_c, '240805', 'credito', v_iva) and pruebas.linea(v_c, '412001', 'credito', v_sub1 - v_iva)
    and pruebas.linea(v_c, '412002', 'credito', v_sub2) and pruebas.imp_lineas(v_c) = 4,
    'en el pedido el cliente debe lo mismo y el IVA sale solo del renglón gravado');

  -- Una compra con IVA que se descuenta.
  perform public.guardar_ajustes_tributarios('{"iva_descontable": "si"}');
  perform public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica',
    'lineas', jsonb_build_array(pruebas.de_insumo('Arequipe', 5, 'kg', 119000)), 'iva', 19000), gen_random_uuid());

  v_i := (public.informe_impuestos(v_hoy, v_hoy)) -> 'iva';
  perform pruebas.afirmar((v_i ->> 'generado')::numeric = 3831.93 + v_iva and (v_i ->> 'descontable')::numeric = 19000
    and (v_i ->> 'diferencia')::numeric = 3831.93 + v_iva - 19000,
    'el informe da el IVA generado, el descontable y la diferencia');
  perform pruebas.afirmar((v_i ->> 'generado')::numeric = -pruebas.saldo('240805')
    and (v_i ->> 'descontable')::numeric = pruebas.saldo('240810')
    and (v_i ->> 'saldo')::numeric = -(pruebas.saldo('240805') + pruebas.saldo('240810')),
    'y cada valor es el de su cuenta en los libros');

  -- Anular la venta de feria devuelve su IVA.
  delete from public.evento_ventas where id = v_venta;
  v_i := (public.informe_impuestos(v_hoy, v_hoy)) -> 'iva';
  perform pruebas.afirmar((v_i ->> 'generado')::numeric = v_iva, 'anular una venta le resta su IVA al generado');

  reset role;
  begin
    update public.cuentas_contables set activo = false where codigo = '240805';
    raise exception 'FALLO: desactivó la cuenta de un impuesto';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%la usa el impuesto «IVA»%', 'la cuenta de un impuesto no se desactiva');
  end;
end $$;
rollback;

\echo '== db:imp-03 El impuesto rige desde su fecha: lo anterior no cambia'
begin;
update public.ajustes_contables set fecha_inicio_contable = privado.hoy_bogota() - 90;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_hoy date := pruebas.hoy();
  v_ayer date := pruebas.hoy() - 1;
  v_a_ayer timestamptz := ((pruebas.hoy() - 1)::text || ' 12:00:00-05')::timestamptz;
  v_mes_pasado date := (date_trunc('month', pruebas.hoy() - 1) - interval '1 day')::date;
  v_vieja bigint;
  v_c_vieja bigint;
  v_foto jsonb;
  v_nueva bigint;
  v_tarde bigint;
  v_pedido bigint;
  v_total numeric;
  v_c_pedido bigint;
  v_reversa bigint;
  v_r jsonb;
  v_c bigint;
  v_iva5 bigint;
begin
  -- Antes de definir nada: una venta de ayer y un pedido entregado hoy.
  v_vieja := pruebas.imp_vender(1, 1, v_a_ayer);
  v_c_vieja := pruebas.vigente('evento_ventas', v_vieja);
  v_foto := pruebas.imp_foto(v_c_vieja);
  v_pedido := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":10}]'::jsonb);
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  select total into v_total from public.pedidos where id = v_pedido;
  v_c_pedido := pruebas.vigente('pedidos', v_pedido);
  perform pruebas.afirmar(pruebas.imp_lineas(v_c_vieja) = 2 and pruebas.imp_lineas(v_c_pedido) = 2,
    'antes de definir el impuesto las ventas no lo llevan');

  -- Quién puede definirlo.
  perform pruebas.imp_confirmar('IVA');
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d1');
  set local role authenticated;
  begin
    perform public.definir_impuesto_producto(array[1]::bigint[], pruebas.imp_id('IVA'), array['feria'], v_hoy, true);
    raise exception 'FALLO: alguien sin permiso definió un impuesto';
  exception when insufficient_privilege then raise notice 'ok  quien toma pedidos no define impuestos';
  end;
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');
  set local role authenticated;
  begin
    perform public.definir_impuesto_producto(array[1]::bigint[], pruebas.imp_id('IVA'), array['feria'], v_hoy, true);
    raise exception 'FALLO: la contadora de solo lectura definió un impuesto';
  exception when insufficient_privilege then raise notice 'ok  la contadora de solo lectura tampoco';
  end;
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a8');
  set local role authenticated;

  -- La asesora con permiso lo define desde hoy, sin desplegar nada.
  begin
    perform public.definir_impuesto_producto(array[1]::bigint[], pruebas.imp_id('IVA'), array['tienda'], v_hoy, true);
    raise exception 'FALLO: aceptó un canal que no existe';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el canal es pedidos o ferias';
  end;
  begin
    perform public.definir_impuesto_producto(array[1, 999]::bigint[], pruebas.imp_id('IVA'), array['feria'], v_hoy, true);
    raise exception 'FALLO: aceptó un producto que no existe';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  los productos tienen que existir';
  end;
  v_r := public.definir_impuesto_producto(array[1]::bigint[], pruebas.imp_id('IVA'), array['pedido', 'feria'], v_hoy, true);
  perform pruebas.afirmar((v_r ->> 'filas')::integer = 2 and (v_r ->> 'ventas_ya_contabilizadas')::integer = 1,
    'quien tiene el permiso lo define desde hoy, y se le avisa del pedido de hoy que ya estaba contabilizado');
  perform public.definir_impuesto_producto(array[1, 2]::bigint[], pruebas.imp_id('Impuesto a ultraprocesados'),
    array['pedido', 'feria'], v_hoy, false);
  perform public.definir_impuesto_producto(array[2]::bigint[], pruebas.imp_id('IVA'), array['pedido', 'feria'], v_hoy, false);
  perform pruebas.afirmar(((public.impuestos_por_producto()) ->> 'pendientes')::integer = 0,
    'responder «no» también es definir (y no pide confirmar la tarifa): ya no queda nada pendiente');

  -- Venta de hoy: liquida. Venta de ayer que llega tarde: no.
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  v_nueva := pruebas.imp_vender(1);
  v_c := pruebas.vigente('evento_ventas', v_nueva);
  perform pruebas.afirmar(pruebas.linea(v_c, '240805', 'credito', 1277.31) and pruebas.linea(v_c, '412001', 'credito', 6722.69),
    'la venta de hoy ya separa su IVA');
  v_tarde := pruebas.imp_vender(1, 1, v_a_ayer + interval '2 hours');
  v_c := pruebas.vigente('evento_ventas', v_tarde);
  perform pruebas.afirmar((select fecha = v_ayer from public.comprobantes where id = v_c)
    and pruebas.linea(v_c, '412001', 'credito', 8000) and pruebas.imp_lineas(v_c) = 2,
    'una venta de ayer que llega tarde no lo lleva: manda la fecha de la venta');
  perform pruebas.afirmar(pruebas.vigente('evento_ventas', v_vieja) = v_c_vieja and pruebas.imp_foto(v_c_vieja) = v_foto,
    'y el comprobante de la venta anterior no cambió');

  -- Reabrir el pedido lo reversa tal como se asentó; al entregarlo otra vez ya lleva el impuesto.
  perform public.cambiar_estado_pedido(v_pedido, 'listo');
  select id into v_reversa from public.comprobantes where reversa_de = v_c_pedido;
  perform pruebas.afirmar(v_reversa is not null and pruebas.imp_foto(v_reversa, true) = pruebas.imp_foto(v_c_pedido),
    'reabrir el pedido reversa la venta tal como se asentó, sin impuesto');
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  v_c := pruebas.vigente('pedidos', v_pedido);
  perform pruebas.afirmar(v_c <> v_c_pedido and pruebas.linea(v_c, '130505', 'debito', v_total)
    and pruebas.linea(v_c, '240805', 'credito', round(v_total * 19 / 119, 2))
    and pruebas.linea(v_c, '412001', 'credito', v_total - round(v_total * 19 / 119, 2)),
    'al entregarlo de nuevo la venta ya separa el IVA');

  -- Lo que ya llevan los productos no se cambia: se crea otro y se asigna con fecha.
  begin
    perform public.guardar_impuesto_venta(pruebas.imp_id('IVA'), '{"tarifa": 5}');
    raise exception 'FALLO: cambió la tarifa de un impuesto en uso';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%no se cambian%', 'la tarifa de un impuesto que ya llevan los productos no se cambia');
  end;
  begin
    perform public.guardar_impuesto_venta(pruebas.imp_id('IVA'), '{"confirmado": false}');
    raise exception 'FALLO: le quitó la confirmación a un impuesto en uso';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  ni se le quita la confirmación';
  end;
  begin
    perform public.guardar_impuesto_venta(null, jsonb_build_object('nombre', 'iva', 'tipo', 'iva', 'tarifa', 5,
      'cuenta_id', pruebas.cuenta('240805')));
    raise exception 'FALLO: aceptó dos impuestos con el mismo nombre';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  dos impuestos no se llaman igual';
  end;
  begin
    perform public.guardar_impuesto_venta(null, jsonb_build_object('nombre', 'Otro en la cuenta del IVA', 'tipo', 'otro',
      'tarifa', 8, 'cuenta_id', pruebas.cuenta('240805')));
    raise exception 'FALLO: mezcló el IVA con otro impuesto en la misma cuenta';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el IVA no comparte cuenta con otra clase de impuesto';
  end;
  v_iva5 := public.guardar_impuesto_venta(null, jsonb_build_object('nombre', 'IVA 5 %', 'tipo', 'iva', 'tarifa', 5,
    'cuenta_id', pruebas.cuenta('240805'), 'confirmado', true));
  perform public.definir_impuesto_producto(array[1]::bigint[], v_iva5, array['feria'], v_hoy + 1, true);
  perform pruebas.afirmar(
    jsonb_array_length(pruebas.imp_de(1, 'feria', v_hoy)) = 1
    and (pruebas.imp_de(1, 'feria', v_hoy) #>> '{0,tarifa}')::numeric = 19
    and jsonb_array_length(pruebas.imp_de(1, 'feria', v_hoy + 1)) = 1
    and (pruebas.imp_de(1, 'feria', v_hoy + 1) #>> '{0,tarifa}')::numeric = 5
    and (pruebas.imp_de(1, 'pedido', v_hoy + 1) #>> '{0,tarifa}')::numeric = 19,
    'un IVA nuevo reemplaza al anterior desde su fecha y solo en ese canal');

  -- Un mes cerrado no se toca.
  perform pruebas.imp_vender(1, 2, (v_mes_pasado::text || ' 12:00:00-05')::timestamptz);
  perform public.cerrar_periodo(extract(year from v_mes_pasado)::int, extract(month from v_mes_pasado)::int);
  begin
    perform public.definir_impuesto_producto(array[2]::bigint[], pruebas.imp_id('IVA'), array['feria'], v_mes_pasado, true);
    raise exception 'FALLO: definió un impuesto desde un mes cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%ya está cerrado%', 'un impuesto no se define desde un mes cerrado');
  end;
  perform public.reabrir_periodo(extract(year from v_mes_pasado)::int, extract(month from v_mes_pasado)::int);
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
declare
  v_ayer date := pruebas.hoy() - 1;
begin
  -- Volver a contabilizar la práctica da lo mismo: cada venta con lo que regía en su fecha.
  perform public.reiniciar_contabilidad(v_ayer, false);
  perform pruebas.afirmar((
    select count(*) = 2 and bool_and(pruebas.imp_lineas(k.id) = 2)
    from public.comprobantes k where k.evento = 'venta_feria' and k.fecha = v_ayer),
    'al reiniciar la práctica las ventas de ayer siguen sin impuesto');
  perform pruebas.afirmar((
    select pruebas.linea(pruebas.vigente('evento_ventas', v.id), '240805', 'credito', 1277.31)
       and pruebas.linea(pruebas.vigente('evento_ventas', v.id), '412001', 'credito', 6722.69)
    from public.evento_ventas v
    where (v.vendido_en at time zone 'America/Bogota')::date = pruebas.hoy() order by v.id desc limit 1)
    and (
    select pruebas.imp_lineas(pruebas.vigente('pedidos', p.id)) = 3
       and pruebas.linea(pruebas.vigente('pedidos', p.id), '240805', 'credito', round(p.total * 19 / 119, 2))
    from public.pedidos p order by p.id desc limit 1),
    'y las de hoy, con su IVA');
end $$;
rollback;

\echo '== db:imp-04 ICA: base y valor por municipio; Medellín en base cero'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_hoy date := pruebas.hoy();
  v_antes integer;
  v_i jsonb;
begin
  -- Una venta con IVA (el ingreso ya va sin el impuesto) y un ingreso de otra clase.
  perform pruebas.imp_confirmar('IVA');
  perform public.definir_impuesto_producto(array[1]::bigint[], pruebas.imp_id('IVA'), array['feria'], v_hoy, true);
  perform pruebas.imp_vender(3);
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('ingreso', pruebas.categoria('Otros ingresos'), 'Venta de cajas usadas', 40000, pruebas.metodo('Efectivo'));
  select count(*) into v_antes from public.comprobantes;

  v_i := (public.informe_impuestos(v_hoy, v_hoy)) -> 'ica';
  perform pruebas.afirmar((v_i ->> 'base')::numeric = 0 and (v_i ->> 'por_definir')::numeric = 60168.07
    and jsonb_array_length(v_i -> 'cuentas') = 2 and v_i ->> 'regimen_empresa' = 'por_definir',
    'sin marcar las cuentas, ningún ingreso entra a la base: todo queda por definir');

  begin
    perform public.marcar_cuenta_ica(pruebas.cuenta('110505'), true);
    raise exception 'FALLO: marcó para el ICA una cuenta que no es de ingresos';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  solo se marcan cuentas de ingresos';
  end;
  perform public.marcar_cuenta_ica(pruebas.cuenta('412001'), true);
  perform public.marcar_cuenta_ica(pruebas.cuenta('412002'), true);
  v_i := (public.informe_impuestos(v_hoy, v_hoy)) -> 'ica';
  perform pruebas.afirmar((v_i ->> 'base')::numeric = 20168.07 and (v_i ->> 'por_definir')::numeric = 40000
    and jsonb_array_length(v_i -> 'cuentas') = 3,
    'la base son las cuentas marcadas, sin el IVA de la venta; lo demás sigue por definir');
  perform pruebas.afirmar(
    v_i #>> '{municipios,0,municipio}' = 'Restrepo' and (v_i #>> '{municipios,0,base_gravable}')::numeric = 20168.07
    and v_i #>> '{municipios,0,valor}' is null and not (v_i #>> '{municipios,0,confirmado}')::boolean,
    'con la tarifa sin confirmar, Restrepo muestra la base pero no el valor');
  perform pruebas.afirmar(
    v_i #>> '{municipios,1,municipio}' = 'Medellín' and (v_i #>> '{municipios,1,base_gravable}')::numeric = 0
    and (v_i #>> '{municipios,1,valor}')::numeric = 0, 'Medellín va en base cero');

  begin
    perform public.guardar_ica_municipio(pruebas.imp_municipio('Restrepo'), '{"tarifa_por_mil": null, "confirmado": true}');
    raise exception 'FALLO: confirmó un municipio sin tarifa';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  no se confirma sin la tarifa';
  end;
  perform public.guardar_ica_municipio(pruebas.imp_municipio('Restrepo'), '{"confirmado": true}');
  perform public.marcar_cuenta_ica(pruebas.cuenta('429505'), false);
  v_i := (public.informe_impuestos(v_hoy, v_hoy)) -> 'ica';
  perform pruebas.afirmar((v_i #>> '{municipios,0,valor}')::numeric = 80.67 and (v_i ->> 'por_definir')::numeric = 0
    and (v_i ->> 'base')::numeric = 20168.07,
    'con la tarifa confirmada: $20.168,07 al 4 por mil son $80,67; la cuenta que no suma deja de estar por definir');

  begin
    perform public.guardar_ica_municipio(null, '{"municipio": "Villavicencio", "departamento": "Meta", "base": "ingresos", "tarifa_por_mil": 5}');
    raise exception 'FALLO: dejó los ingresos en dos municipios';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%Solo uno%', 'los ingresos van a un solo municipio');
  end;
  begin
    perform public.guardar_ica_municipio(null, '{"municipio": "Medellín", "departamento": "Antioquia", "base": "cero"}');
    raise exception 'FALLO: repitió un municipio';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%ya está en la lista%', 'un municipio no se repite');
  end;
  perform public.guardar_ica_municipio(null, '{"municipio": "Villavicencio", "departamento": "Meta", "base": "cero", "confirmado": true}');
  v_i := (public.informe_impuestos(v_hoy, v_hoy)) -> 'ica';
  perform pruebas.afirmar(jsonb_array_length(v_i -> 'municipios') = 3, 'se puede agregar otro municipio en base cero');

  perform pruebas.afirmar((select count(*) from public.comprobantes) = v_antes and pruebas.saldo('241205') = 0,
    'el ICA solo se informa: no genera comprobantes');

  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');
  set local role authenticated;
  begin
    perform public.marcar_cuenta_ica(pruebas.cuenta('412001'), false);
    raise exception 'FALLO: la contadora de solo lectura cambió la base del ICA';
  exception when insufficient_privilege then raise notice 'ok  la contadora de solo lectura no cambia la base';
  end;
  begin
    perform public.guardar_ica_municipio(pruebas.imp_municipio('Medellín'), '{"confirmado": true}');
    raise exception 'FALLO: la contadora de solo lectura cambió un municipio';
  exception when insufficient_privilege then raise notice 'ok  ni los municipios';
  end;
end $$;
rollback;

\echo '== db:imp-05 El impuesto a ultraprocesados se liquida a su cuenta, solo o junto con el IVA'
begin;
update public.evento_productos set precio_unitario = 13900 where evento_id = pruebas.feria() and presentacion_id = 1;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_hoy date := pruebas.hoy();
  v_ultra bigint := pruebas.imp_id('Impuesto a ultraprocesados');
  v_en_base bigint;
  v_venta bigint;
  v_c bigint;
  v_i jsonb;
begin
  perform pruebas.imp_confirmar('IVA');
  perform pruebas.imp_confirmar('Impuesto a ultraprocesados');

  -- Solo: no hace falta saber nada del IVA.
  perform public.definir_impuesto_producto(array[1]::bigint[], v_ultra, array['feria'], v_hoy, true);
  v_venta := pruebas.imp_vender(1);
  v_c := pruebas.vigente('evento_ventas', v_venta);
  perform pruebas.afirmar(pruebas.linea(v_c, '249505', 'credito', 2316.67) and pruebas.linea(v_c, '412001', 'credito', 11583.33)
    and pruebas.imp_lineas(v_c) = 3, 'solo, el impuesto a ultraprocesados va a su cuenta: de $13.900, $2.316,67');

  -- Junto con el IVA hay que decir primero si hace parte de su base.
  begin
    perform public.definir_impuesto_producto(array[1]::bigint[], pruebas.imp_id('IVA'), array['feria'], v_hoy, true);
    raise exception 'FALLO: juntó el IVA con un impuesto sin saber si hace parte de su base';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%hace parte de la base del IVA%'
      and jsonb_array_length(pruebas.imp_de(1, 'feria', v_hoy)) = 1,
      'sin ese dato no se pueden juntar, y no queda nada a medias');
  end;
  perform public.guardar_impuesto_venta(v_ultra, '{"suma_a_base_iva": false}');
  perform public.definir_impuesto_producto(array[1]::bigint[], pruebas.imp_id('IVA'), array['feria'], v_hoy, true);
  v_venta := pruebas.imp_vender(1);
  v_c := pruebas.vigente('evento_ventas', v_venta);
  perform pruebas.afirmar(pruebas.linea(v_c, '110505', 'debito', 13900) and pruebas.linea(v_c, '249505', 'credito', 2000)
    and pruebas.linea(v_c, '240805', 'credito', 1900) and pruebas.linea(v_c, '412001', 'credito', 10000),
    'si no hace parte de la base: de $13.900, $2.000 al impuesto, $1.900 de IVA y $10.000 de ingreso');

  -- Ya en uso, no se cambia ni se desactiva.
  begin
    perform public.guardar_impuesto_venta(v_ultra, '{"suma_a_base_iva": true}');
    raise exception 'FALLO: cambió cómo se calcula un impuesto en uso';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  lo ya respondido de un impuesto en uso no se cambia';
  end;
  begin
    perform public.guardar_impuesto_venta(v_ultra, '{"activo": false}');
    raise exception 'FALLO: desactivó un impuesto que todavía llevan los productos';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%todavía llevan%', 'un impuesto que todavía llevan los productos no se desactiva');
  end;

  -- La otra respuesta va en un impuesto nuevo, desde su fecha.
  v_en_base := public.guardar_impuesto_venta(null, jsonb_build_object('nombre', 'Ultraprocesados en la base', 'tipo', 'otro',
    'tarifa', 20, 'cuenta_id', pruebas.cuenta('249505'), 'suma_a_base_iva', true, 'confirmado', true));
  perform public.definir_impuesto_producto(array[1]::bigint[], v_ultra, array['feria'], v_hoy, false);
  perform public.definir_impuesto_producto(array[1]::bigint[], v_en_base, array['feria'], v_hoy, true);
  perform public.guardar_impuesto_venta(v_ultra, '{"activo": false}');
  perform pruebas.afirmar((select not activo from public.impuestos_venta where id = v_ultra),
    'cuando ya nadie lo lleva, sí se desactiva');
  reset role;
  update public.evento_productos set precio_unitario = 14280 where evento_id = pruebas.feria() and presentacion_id = 1;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  v_venta := pruebas.imp_vender(1);
  v_c := pruebas.vigente('evento_ventas', v_venta);
  perform pruebas.afirmar(pruebas.linea(v_c, '110505', 'debito', 14280) and pruebas.linea(v_c, '249505', 'credito', 2000)
    and pruebas.linea(v_c, '240805', 'credito', 2280) and pruebas.linea(v_c, '412001', 'credito', 10000),
    'si hace parte de la base: de $14.280, $2.000 al impuesto, $2.280 de IVA y $10.000 de ingreso');

  v_i := public.informe_impuestos(v_hoy, v_hoy);
  perform pruebas.afirmar(jsonb_array_length(v_i -> 'otros') = 1
    and (v_i #>> '{otros,0,valor}')::numeric = 2316.67 + 2000 + 2000 and v_i #>> '{otros,0,cuenta_codigo}' = '249505'
    and (v_i #>> '{otros,0,valor}')::numeric = -pruebas.saldo('249505')
    and (v_i #>> '{iva,generado}')::numeric = 1900 + 2280,
    'el informe muestra lo liquidado a la cuenta del impuesto, igual que los libros');

  -- Defensa: si la combinación llegara a quedar sin poderse liquidar, la venta se guarda y queda por contabilizar.
  reset role;
  update public.impuestos_venta set suma_a_base_iva = null where id = v_en_base;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  v_venta := pruebas.imp_vender(1);
  perform pruebas.afirmar((select count(*) = 1 from public.evento_ventas where id = v_venta)
    and pruebas.vigente('evento_ventas', v_venta) is null
    and (pruebas.imp_cola('evento_ventas', v_venta)).estado = 'error'
    and (pruebas.imp_cola('evento_ventas', v_venta)).motivo like '%hace parte de la base del IVA%',
    'una venta que no se puede liquidar se guarda igual y queda por contabilizar con el motivo');
end $$;
rollback;

\echo '== La liquidación: cuentas exactas'
select pruebas.afirmar(
  privado.liquidar_venta(4000, '[{"impuesto_id":1,"nombre":"IVA","tipo":"iva","tarifa":19,"cuenta_id":1}]')
    = '{"ingreso": 3361.34, "impuestos": [{"impuesto_id":1,"nombre":"IVA","tipo":"iva","tarifa":19,"cuenta_id":1,"valor":638.66}]}'::jsonb,
  'de $4.000 con IVA incluido: $638,66 de IVA y $3.361,34 de ingreso');
select pruebas.afirmar(
  (privado.liquidar_venta(8000, '[]') ->> 'ingreso')::numeric = 8000
  and jsonb_array_length(privado.liquidar_venta(8000, null) -> 'impuestos') = 0,
  'sin impuestos, todo es ingreso');
select pruebas.afirmar((
  select bool_and((l.liq ->> 'ingreso')::numeric
           + (select coalesce(sum((i ->> 'valor')::numeric), 0) from jsonb_array_elements(l.liq -> 'impuestos') i) = t.total)
  from (select generate_series(1, 30000, 7)::numeric / 100 as total) t
  cross join lateral (select privado.liquidar_venta(t.total,
    '[{"impuesto_id":1,"nombre":"IVA","tipo":"iva","tarifa":19,"cuenta_id":1},
      {"impuesto_id":2,"nombre":"U","tipo":"otro","tarifa":20,"cuenta_id":2,"suma_a_base_iva":true}]') as liq) l),
  'el ingreso más los impuestos siempre suman el total, al centavo');

\echo 'Impuestos de venta e informe: todas las pruebas pasaron.'
