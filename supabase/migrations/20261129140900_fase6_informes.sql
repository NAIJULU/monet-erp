-- =============================================================================
-- Monet · MiniERP — Fase 6: informes
-- "Ventas" = pedidos que hoy están en un estado que descuenta inventario
-- (entregado), fechados el día de la entrega, + ventas de ferias.
-- Un pedido reabierto deja de contar; una venta de feria anulada también.
-- =============================================================================

create or replace function public.informe_ventas(p_desde date, p_hasta date)
returns table (
  fecha date,
  canal text,
  pedido_id bigint,
  cliente_id bigint,
  cliente text,
  evento_id bigint,
  evento text,
  presentacion_id bigint,
  producto text,
  unidades numeric,
  total numeric,
  sin_precio boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not privado.es_admin() then
    raise exception 'Los informes son solo para la administración.' using errcode = '42501';
  end if;

  return query
  with entregas as (
    select distinct on (h.pedido_id) h.pedido_id, (h.creado_en at time zone 'America/Bogota')::date as fecha
    from public.pedido_historial h
    join public.estados_pedido e on e.codigo = h.estado_nuevo and e.descuenta_inventario
    order by h.pedido_id, h.id desc
  )
  select
    en.fecha,
    'mayorista'::text,
    p.id,
    p.cliente_id,
    c.nombre,
    null::bigint,
    null::text,
    l.presentacion_id,
    prod.nombre || ' · ' || pr.nombre,
    l.cantidad::numeric,
    coalesce(l.subtotal, 0),
    l.precio_unitario is null
  from public.pedidos p
  join public.estados_pedido ep on ep.codigo = p.estado and ep.descuenta_inventario
  join entregas en on en.pedido_id = p.id
  join public.clientes c on c.id = p.cliente_id
  join public.pedido_lineas l on l.pedido_id = p.id
  join public.presentaciones pr on pr.id = l.presentacion_id
  join public.productos prod on prod.id = pr.producto_id
  where en.fecha between p_desde and p_hasta

  union all

  select
    (v.vendido_en at time zone 'America/Bogota')::date,
    'feria'::text,
    null::bigint,
    null::bigint,
    null::text,
    v.evento_id,
    ev.nombre,
    v.presentacion_id,
    prod.nombre || ' · ' || pr.nombre,
    v.cantidad::numeric,
    v.total,
    false
  from public.evento_ventas v
  join public.eventos ev on ev.id = v.evento_id
  join public.presentaciones pr on pr.id = v.presentacion_id
  join public.productos prod on prod.id = pr.producto_id
  where (v.vendido_en at time zone 'America/Bogota')::date between p_desde and p_hasta;
end;
$$;

revoke all on function public.informe_ventas(date, date) from public, anon;
grant execute on function public.informe_ventas(date, date) to authenticated;

-- Índice para leer la bitácora por fecha (pantalla de actividad).
create index if not exists pedido_historial_estado_nuevo_idx on public.pedido_historial (estado_nuevo);
