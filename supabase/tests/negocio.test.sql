-- =============================================================================
-- Paquete por negocio (docs/PLAN-CONTABILIDAD.md, fase 10b, CA 10.3).
--
-- NO corre con las demás: scripts/probar-db.sh la corre en una SEGUNDA base,
-- recién migrada y sembrada con supabase/semillas/panaderia-ejemplo (después
-- de supabase/semillas/heladeria/quitar.sql). Por eso trae sus propias ayudas
-- y usuarios.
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
create function pruebas.afirmar(p_condicion boolean, p_mensaje text) returns void
language plpgsql as $$
begin
  if p_condicion is distinct from true then
    raise exception 'FALLO: %', p_mensaje;
  end if;
  raise notice 'ok  %', p_mensaje;
end;
$$;
create function pruebas.cuenta(p_codigo text) returns bigint
language sql stable security definer as $$ select id from public.cuentas_contables where codigo = p_codigo; $$;
create function pruebas.vigente(p_tabla text, p_id bigint) returns bigint
language sql stable security definer as $$ select privado.comprobante_vigente(p_tabla, p_id); $$;
-- Valor de una cuenta, al débito o al crédito, en un comprobante.
create function pruebas.valor(p_comprobante bigint, p_codigo text, p_lado text) returns numeric
language sql stable security definer as $$
  select coalesce(sum(case p_lado when 'debito' then l.debito else l.credito end), 0) from public.comprobante_lineas l
  join public.cuentas_contables c on c.id = l.cuenta_id
  where l.comprobante_id = p_comprobante and c.codigo = p_codigo;
$$;
create function pruebas.saldo(p_codigo text) returns numeric
language sql stable security definer as $$
  select coalesce(sum(l.debito - l.credito), 0) from public.comprobante_lineas l
  join public.cuentas_contables c on c.id = l.cuenta_id where c.codigo = p_codigo;
$$;
create function pruebas.pan() returns bigint
language sql stable security definer as $$
  select r.id from public.presentaciones r join public.productos p on p.id = r.producto_id where p.nombre = 'Pan de ejemplo';
$$;
create function pruebas.insumo(p_nombre text) returns bigint
language sql stable security definer as $$ select id from public.insumos where nombre = p_nombre; $$;
create function pruebas.categoria(p_nombre text) returns bigint
language sql stable security definer as $$ select id from public.categorias_finanzas where nombre = p_nombre; $$;
create function pruebas.metodo(p_nombre text) returns bigint
language sql stable security definer as $$ select id from public.metodos_pago where nombre = p_nombre; $$;
create function pruebas.de_insumo(p_nombre text, p_cantidad numeric, p_unidad text, p_valor numeric) returns jsonb
language sql stable as $$
  select jsonb_build_object('destino', 'insumo', 'insumo_id', pruebas.insumo(p_nombre),
    'cantidad', p_cantidad, 'unidad', p_unidad, 'valor', p_valor);
$$;
-- Todo cuadra: débitos = créditos y nada quedó por contabilizar.
create function pruebas.libros_al_dia() returns boolean
language sql stable security definer as $$
  select (select coalesce(sum(debito), 0) = coalesce(sum(credito), 0) from public.comprobante_lineas)
     and not exists (select 1 from public.cola_contable where estado in ('pendiente', 'error'));
$$;
grant execute on all functions in schema pruebas to authenticated;

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@ejemplo.test', '{"rol":"admin","activo":true,"nombre":"Dueña"}');

-- Un proveedor y una feria, como los crearía la administración.
insert into public.terceros (nombre, es_proveedor) values ('Molino de ejemplo', true);
insert into public.eventos (nombre, fecha_inicio) values ('Feria de ejemplo', privado.hoy_bogota());
insert into public.evento_productos (evento_id, presentacion_id, precio_unitario)
select e.id, pruebas.pan(), 2000 from public.eventos e where e.nombre = 'Feria de ejemplo';

\echo '== db:gen-01 La base quedó con la panadería y sin nada de la heladería'
select pruebas.afirmar((select nombre = 'Panadería de ejemplo' and nit is null and nota_costos like 'Datos de ejemplo%'
  from public.ajustes_negocio), 'los datos de la empresa son los de la semilla');
select pruebas.afirmar((select array_agg(nombre order by nombre) = array['Pan de ejemplo', 'Torta de ejemplo'] from public.productos),
  'solo están los productos de la panadería');
select pruebas.afirmar((select count(*) = 3 from public.insumos) and pruebas.insumo('Arequipe') is null, 'solo están sus insumos');
select pruebas.afirmar((select array_agg(nombre) = array['Cafetería de ejemplo'] from public.clientes)
  and not exists (select 1 from public.terceros where nombre in ('Restaurante Pargo Rojo', 'Café Amada Mía', 'Los Arrayanes', 'Jerónimo')),
  'solo está su cliente; los de la heladería y sus terceros se fueron');
select pruebas.afirmar(not exists (select 1 from public.categorias_finanzas where nombre like 'Procesos delegados%' or nombre = 'Ventas a mayoristas'),
  'no quedan categorías de la heladería');
select pruebas.afirmar((select count(*) = 1 from public.categorias_finanzas where uso = 'cobro_pedido')
  and (select count(*) = 1 from public.categorias_finanzas where uso = 'venta_feria'),
  'hay una categoría para los cobros de pedidos y otra para las ferias');
select pruebas.afirmar((select categoria_procesos_id = pruebas.categoria('Horneado por fuera') from public.ajustes_negocio),
  'los procesos por fuera se registran en su categoría, elegida en la semilla');
select pruebas.afirmar((select bool_and(not activo) from public.cuentas_contables where codigo in ('412001', '412002', '612001', '612002')),
  'las cuentas de venta y costo de los helados quedan inactivas');
select pruebas.afirmar((select array_agg(municipio) = array['Municipio de ejemplo'] and not bool_or(confirmado) from public.ica_municipios),
  'el ICA es el de la semilla, sin confirmar');
select pruebas.afirmar((select not confirmado from public.impuestos_venta where nombre = 'Impuesto de ejemplo'),
  'el impuesto de la semilla llega sin confirmar');
select pruebas.afirmar((select count(*) = 1 from public.exogena_cuentas e join public.cuentas_contables c on c.id = e.cuenta_id
  where c.codigo = '412020' and e.formato = '1007' and e.concepto = '4001' and not e.confirmado)
  and not exists (select 1 from public.exogena_cuentas e join public.cuentas_contables c on c.id = e.cuenta_id
    where c.codigo in ('412001', '412002')),
  'la exógena propone sus cuentas de venta, por confirmar, y ya no las de la heladería');

\echo '== db:gen-01 La panadería opera con su catálogo, su matriz y sus impuestos'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_imp bigint := (select id from public.impuestos_venta where nombre = 'Impuesto de ejemplo');
  v_compra bigint;
  v_prod bigint;
  v_pedido bigint;
  v_venta bigint;
  v_gasto bigint;
  v_c bigint;
  v_r jsonb;
begin
  -- La contadora confirma el impuesto y lo asigna al pan.
  perform public.guardar_impuesto_venta(v_imp, '{"confirmado": true}');
  perform public.definir_impuesto_producto(array[(select producto_id from public.presentaciones where id = pruebas.pan())],
    v_imp, array['pedido', 'feria'], privado.hoy_bogota(), true);
  perform public.guardar_ajustes_tributarios('{"iva_descontable": "si"}');

  -- Compra de insumos con IVA, a crédito. Cada renglón es lo pagado, con IVA.
  v_r := public.registrar_compra(jsonb_build_object(
    'tercero_id', (select id from public.terceros where nombre = 'Molino de ejemplo'), 'tipo_soporte', 'factura_electronica',
    'iva', 11400, 'lineas', jsonb_build_array(
      pruebas.de_insumo('Harina de ejemplo', 10000, 'g', 35700),
      pruebas.de_insumo('Levadura de ejemplo', 1000, 'g', 23800),
      pruebas.de_insumo('Bolsa de ejemplo', 200, 'und', 11900))), gen_random_uuid());
  v_compra := (v_r ->> 'compra_id')::bigint;
  v_c := pruebas.vigente('compras', v_compra);
  perform pruebas.afirmar(pruebas.valor(v_c, '140505', 'debito') = 50000 and pruebas.valor(v_c, '145505', 'debito') = 10000
    and pruebas.valor(v_c, '240810', 'debito') = 11400 and pruebas.valor(v_c, '220505', 'credito') = 71400,
    'la compra va a inventario, IVA descontable y proveedores');

  -- Producción: una tanda de 20 panes.
  v_prod := (public.registrar_produccion(pruebas.pan(), 20, 'no_aplica', null, null, gen_random_uuid()) ->> 'produccion_id')::bigint;
  v_c := pruebas.vigente('producciones', v_prod);
  perform pruebas.afirmar(pruebas.valor(v_c, '143005', 'debito') = 4400 and pruebas.valor(v_c, '140505', 'credito') = 3400
    and pruebas.valor(v_c, '145505', 'credito') = 1000,
    'la producción lleva al producto terminado lo que costó su receta (harina, levadura y bolsas)');

  -- Pedido entregado: 10 panes a la cafetería, al precio de su regla.
  v_pedido := public.crear_pedido((select id from public.clientes where nombre = 'Cafetería de ejemplo'),
    jsonb_build_array(jsonb_build_object('presentacion_id', pruebas.pan(), 'cantidad', 10)));
  perform pruebas.afirmar((select total = 15000 from public.pedidos where id = v_pedido), 'el pedido toma el precio de la panadería');
  perform public.cambiar_estado_pedido(v_pedido, 'entregado', null, privado.hoy_bogota());
  v_c := pruebas.vigente('pedidos', v_pedido);
  perform pruebas.afirmar(pruebas.valor(v_c, '130505', 'debito') = 15000
    and pruebas.valor(v_c, '249510', 'credito') > 0
    and pruebas.valor(v_c, '412020', 'credito') + pruebas.valor(v_c, '249510', 'credito') = 15000,
    'la entrega va a la venta de pan, con su impuesto aparte');
  perform pruebas.afirmar(pruebas.saldo('612020') = 2200 and pruebas.saldo('143005') = 2200,
    'el costo de los 10 panes va a la cuenta de costo del pan');

  -- Venta en la feria: 5 panes en efectivo.
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, metodo_pago_id, client_uuid, creado_por)
  values ((select id from public.eventos where nombre = 'Feria de ejemplo'), pruebas.pan(), 5, 2000, pruebas.metodo('Efectivo'),
          gen_random_uuid(), (select auth.uid()))
  returning id into v_venta;
  v_c := pruebas.vigente('evento_ventas', v_venta);
  perform pruebas.afirmar(pruebas.valor(v_c, '110505', 'debito') = 10000
    and pruebas.valor(v_c, '412020', 'credito') + pruebas.valor(v_c, '249510', 'credito') = 10000
    and pruebas.valor(v_c, '249510', 'credito') > 0,
    'la venta de feria entra a la caja, contra la venta de pan y su impuesto');
  perform pruebas.afirmar(pruebas.saldo('612020') = 3300, 'y su costo, a la del pan');

  -- Un gasto en una categoría propia.
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', pruebas.categoria('Arriendo del local'), 'Arriendo del mes', 500000, pruebas.metodo('Transferencia'))
  returning id into v_gasto;
  v_c := pruebas.vigente('movimientos_financieros', v_gasto);
  perform pruebas.afirmar(pruebas.valor(v_c, '512010', 'debito') = 500000 and pruebas.valor(v_c, '111005', 'credito') = 500000,
    'el gasto va a la cuenta de su categoría y sale del banco');

  perform pruebas.afirmar(pruebas.libros_al_dia(), 'los libros cuadran y nada quedó por contabilizar');
  perform pruebas.afirmar(pruebas.saldo('143005') = 1100, 'quedan en libros los 5 panes sin vender');

  -- La exógena de ingresos cruza con el mayor.
  v_r := public.exogena(extract(year from privado.hoy_bogota())::integer, '1007');
  perform pruebas.afirmar(exists (select 1 from jsonb_array_elements(v_r -> 'cruce') c where c ->> 'cuenta_codigo' = '412020')
    and (select bool_and((c ->> 'mayor')::numeric = (c ->> 'reportado')::numeric + (c ->> 'sin_identificar')::numeric + (c ->> 'otros')::numeric)
         from jsonb_array_elements(v_r -> 'cruce') c),
    'la exógena de ingresos trae la venta de pan y cruza con el mayor');
end $$;
commit;
