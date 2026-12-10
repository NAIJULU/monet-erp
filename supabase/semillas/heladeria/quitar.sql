-- =============================================================================
-- Quita lo que las migraciones siembran y que solo sirve a la heladería Monet
-- (docs/NUEVO-NEGOCIO.md). Se corre en una base recién migrada, en la misma
-- transacción que la semilla del negocio nuevo: scripts/sembrar-negocio.sh.
--
-- Se queda lo que sirve a cualquier negocio: el PUC y la matriz contable, los
-- tipos de comprobante, los métodos de pago, los estados del pedido, los
-- impuestos y tarifas generales (por confirmar), la UVT y la exógena.
--
-- Se niega si la base ya tiene movimientos: nunca debe tocar a un negocio
-- que ya opera.
-- =============================================================================
\set ON_ERROR_STOP on

do $$
declare
  v_tabla text;
begin
  foreach v_tabla in array array['pedidos', 'comprobantes', 'cola_contable', 'compras', 'movimientos_financieros',
    'movimientos_inventario', 'producciones', 'evento_ventas', 'inventario_capas'] loop
    if exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname = v_tabla)
       and (xpath('/row/n/text()', query_to_xml(format('select exists (select 1 from public.%I) as n', v_tabla), false, true, '')))[1]::text = 'true' then
      raise exception 'Esta base ya tiene movimientos (%): quitar.sql solo corre en una base recién migrada.', v_tabla;
    end if;
  end loop;
  if exists (select 1 from public.perfiles where cliente_id is not null) then
    raise exception 'Esta base ya tiene clientes con acceso al portal: quitar.sql solo corre en una base recién migrada.';
  end if;
end $$;

-- Productos, recetas e insumos (con sus costos de referencia e impuestos por producto).
delete from public.reglas_precio;
delete from public.notas_internas;
delete from public.evento_productos;
delete from public.receta_lineas;
delete from public.recetas;
delete from public.producto_impuestos;
delete from public.presentaciones;
delete from public.productos;
delete from public.proveedor_items;
delete from public.insumos;

-- Clientes y los terceros que se les crearon.
create temporary table quitar_terceros on commit drop as
  select tercero_id as id from public.clientes where tercero_id is not null;
delete from public.clientes;
delete from public.terceros t using quitar_terceros q where t.id = q.id;

-- Categorías de ingresos y gastos: el negocio nuevo trae las suyas.
update public.ajustes_negocio set categoria_procesos_id = null where id = 1;
delete from public.categorias_finanzas;

-- Cuentas de venta y costo de los productos de la heladería.
delete from public.exogena_cuentas e using public.cuentas_contables c
  where c.id = e.cuenta_id and c.codigo in ('412001', '412002', '612001', '612002');
update public.cuentas_contables set activo = false where codigo in ('412001', '412002', '612001', '612002');

-- Municipios de ICA de la heladería (Restrepo y Medellín).
delete from public.ica_municipios;

-- Datos de la empresa: el nombre lo pone la semilla nueva.
update public.ajustes_negocio set nit = null, telefono = null, correo = null, ciudad = null, nota_costos = null where id = 1;
