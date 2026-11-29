-- =============================================================================
-- Monet · MiniERP — Fase 3: inventario y producción
-- Regla central: los ingredientes se descuentan SOLO si la línea de receta
-- tiene cantidad y unidad convertibles y la receta tiene rendimiento.
-- =============================================================================

-- Mínimo de producto terminado para alertas.
alter table public.presentaciones
  add column if not exists stock_minimo numeric(14, 3) check (stock_minimo >= 0);

-- Qué estado de pedido descuenta el producto entregado (editable en Ajustes).
alter table public.estados_pedido
  add column if not exists descuenta_inventario boolean not null default false;
update public.estados_pedido set descuenta_inventario = true where codigo = 'entregado';

drop view if exists public.existencias_productos;
create view public.existencias_productos with (security_invoker = true) as
select
  pr.id as presentacion_id,
  p.nombre as producto,
  pr.nombre as presentacion,
  pr.stock_minimo,
  coalesce(sum(m.cantidad), 0)::numeric(14, 4) as existencia,
  (pr.stock_minimo is not null and coalesce(sum(m.cantidad), 0) < pr.stock_minimo) as bajo_minimo
from public.presentaciones pr
join public.productos p on p.id = pr.producto_id
left join public.movimientos_inventario m on m.presentacion_id = pr.id
where pr.activo
group by pr.id, p.nombre;
-- Supabase concede todo a anon por defecto en objetos nuevos de public: se revoca.
revoke all on public.existencias_productos from anon, authenticated;
grant select on public.existencias_productos to authenticated;

-- -----------------------------------------------------------------------------
-- Conversión entre unidades de la misma familia (null si no se puede).
-- -----------------------------------------------------------------------------
create or replace function privado.convertir_unidad(p_cantidad numeric, p_de text, p_a text)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when p_de = p_a then p_cantidad
    when p_de = 'kg' and p_a = 'g' then p_cantidad * 1000
    when p_de = 'g' and p_a = 'kg' then p_cantidad / 1000
    when p_de = 'l' and p_a = 'ml' then p_cantidad * 1000
    when p_de = 'ml' and p_a = 'l' then p_cantidad / 1000
    else null
  end;
$$;

-- -----------------------------------------------------------------------------
-- Plan de consumo para producir N unidades. Lee la receta (solo admin puede
-- leerla directamente), por eso es SECURITY DEFINER y vive en "privado".
-- Devuelve cantidades, nunca costos.
-- -----------------------------------------------------------------------------
create or replace function privado.plan_produccion(p_presentacion_id bigint, p_cantidad numeric)
returns table (insumo_id bigint, insumo text, tipo text, cantidad numeric, unidad text, motivo text)
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select
      i.id, i.nombre, i.tipo, i.unidad_base, l.cantidad, l.unidad, l.delegable, l.orden, l.id as linea_id,
      r.rendimiento_cantidad,
      case
        when i.tipo = 'proceso' then case when l.delegable then 'proceso_delegable' else 'proceso' end
        when r.rendimiento_cantidad is null then 'sin_rendimiento'
        when l.cantidad is null or l.unidad is null then 'sin_cantidad'
        when i.unidad_base is null then 'insumo_sin_unidad'
        when privado.convertir_unidad(1, l.unidad, i.unidad_base) is null then 'unidad_incompatible'
      end as motivo
    from public.recetas r
    join public.receta_lineas l on l.receta_id = r.id
    join public.insumos i on i.id = l.insumo_id
    where r.presentacion_id = p_presentacion_id
  )
  select
    id, nombre, tipo,
    case when motivo is null
      then round(privado.convertir_unidad(cantidad, unidad, unidad_base) * p_cantidad / rendimiento_cantidad, 4)
    end,
    unidad_base,
    motivo
  from base
  order by orden, linea_id;
$$;

-- Vista previa para el formulario de producción.
create or replace function public.vista_previa_produccion(p_presentacion_id bigint, p_cantidad numeric)
returns table (insumo_id bigint, insumo text, tipo text, cantidad numeric, unidad text, motivo text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not privado.tiene_permiso('produccion') then
    raise exception 'No tienes permiso para registrar producción.' using errcode = '42501';
  end if;
  return query select * from privado.plan_produccion(p_presentacion_id, p_cantidad);
end;
$$;

-- Registrar producción: suma producto y descuenta lo que se pueda descontar.
-- Idempotente con p_client_uuid (reintentos no duplican).
create or replace function public.registrar_produccion(
  p_presentacion_id bigint,
  p_cantidad numeric,
  p_procesos_por text default 'no_aplica',
  p_fecha date default null,
  p_nota text default null,
  p_client_uuid uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_produccion_id bigint;
  v_fecha date := coalesce(p_fecha, privado.hoy_bogota());
  v_descontados integer;
  v_omitidos integer;
begin
  if not privado.tiene_permiso('produccion') then
    raise exception 'No tienes permiso para registrar producción.' using errcode = '42501';
  end if;
  if p_cantidad is null or p_cantidad <= 0 then
    raise exception 'La cantidad producida debe ser mayor que cero.' using errcode = 'P0001';
  end if;

  if p_client_uuid is not null then
    select m.produccion_id into v_produccion_id
    from public.movimientos_inventario m where m.client_uuid = p_client_uuid;
    if found then
      return jsonb_build_object('produccion_id', v_produccion_id, 'repetido', true);
    end if;
  end if;

  insert into public.producciones (fecha, presentacion_id, cantidad, procesos_por, nota)
  values (v_fecha, p_presentacion_id, p_cantidad, p_procesos_por, nullif(trim(p_nota), ''))
  returning id into v_produccion_id;

  insert into public.movimientos_inventario (fecha, tipo, presentacion_id, cantidad, produccion_id, client_uuid)
  values (v_fecha, 'produccion', p_presentacion_id, p_cantidad, v_produccion_id, p_client_uuid);

  insert into public.movimientos_inventario (fecha, tipo, insumo_id, cantidad, produccion_id, motivo)
  select v_fecha, 'consumo_produccion', pl.insumo_id, -pl.cantidad, v_produccion_id, 'Producción #' || v_produccion_id
  from privado.plan_produccion(p_presentacion_id, p_cantidad) pl
  where pl.motivo is null and pl.cantidad > 0;
  get diagnostics v_descontados = row_count;

  select count(*) into v_omitidos
  from privado.plan_produccion(p_presentacion_id, p_cantidad) pl
  where pl.motivo is not null and pl.motivo not in ('proceso', 'proceso_delegable');

  return jsonb_build_object(
    'produccion_id', v_produccion_id,
    'descontados', v_descontados,
    'omitidos', v_omitidos,
    'repetido', false
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Entregar un pedido descuenta el producto; reabrirlo lo devuelve.
-- Corre con privilegios para que quien gestiona pedidos no necesite permiso
-- de inventario. El libro sigue sin editarse: la devolución es un ajuste.
-- -----------------------------------------------------------------------------
create or replace function privado.inventario_por_entrega()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_antes boolean;
  v_despues boolean;
begin
  select descuenta_inventario into v_antes from public.estados_pedido where codigo = old.estado;
  select descuenta_inventario into v_despues from public.estados_pedido where codigo = new.estado;

  if coalesce(v_despues, false) and not coalesce(v_antes, false) then
    insert into public.movimientos_inventario (tipo, presentacion_id, cantidad, pedido_id, motivo)
    select 'venta', l.presentacion_id, -l.cantidad, new.id, 'Entrega del pedido #' || new.id
    from public.pedido_lineas l where l.pedido_id = new.id;
  elsif coalesce(v_antes, false) and not coalesce(v_despues, false) then
    insert into public.movimientos_inventario (tipo, presentacion_id, cantidad, pedido_id, motivo)
    select 'ajuste', l.presentacion_id, l.cantidad, new.id, 'Pedido #' || new.id || ' ya no está entregado: se devuelve al inventario'
    from public.pedido_lineas l where l.pedido_id = new.id;
  end if;
  return null;
end;
$$;

create trigger inventario_por_entrega
after update of estado on public.pedidos
for each row execute function privado.inventario_por_entrega();

revoke all on function privado.convertir_unidad(numeric, text, text) from public, anon;
revoke all on function privado.plan_produccion(bigint, numeric) from public, anon;
revoke all on function privado.inventario_por_entrega() from public, anon;
grant execute on function privado.convertir_unidad(numeric, text, text) to authenticated;
grant execute on function privado.plan_produccion(bigint, numeric) to authenticated;

revoke all on function public.vista_previa_produccion(bigint, numeric) from public, anon;
revoke all on function public.registrar_produccion(bigint, numeric, text, date, text, uuid) from public, anon;
grant execute on function public.vista_previa_produccion(bigint, numeric) to authenticated;
grant execute on function public.registrar_produccion(bigint, numeric, text, date, text, uuid) to authenticated;
