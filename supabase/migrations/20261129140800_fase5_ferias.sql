-- =============================================================================
-- Monet · MiniERP — Fase 5: ferias y eventos (con ventas registradas sin conexión)
-- =============================================================================

-- Lista de precios de cada evento. El personal de ferias no lee las reglas de
-- precio; vende con esta lista, que prepara la administración.
create table public.evento_productos (
  evento_id bigint not null references public.eventos (id) on delete cascade,
  presentacion_id bigint not null references public.presentaciones (id) on delete cascade,
  precio_unitario numeric(14, 2) not null check (precio_unitario >= 0),
  primary key (evento_id, presentacion_id)
);
create index evento_productos_presentacion_id_idx on public.evento_productos (presentacion_id);

alter table public.evento_productos enable row level security;
revoke all on public.evento_productos from anon, authenticated;
grant select, insert, update, delete on public.evento_productos to authenticated;
grant all on public.evento_productos to service_role;

create policy "evento_productos: ver" on public.evento_productos for select to authenticated
  using ((select privado.tiene_permiso('ferias')));
create policy "evento_productos: crear admin" on public.evento_productos for insert to authenticated
  with check ((select privado.es_admin()));
create policy "evento_productos: editar admin" on public.evento_productos for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "evento_productos: borrar admin" on public.evento_productos for delete to authenticated
  using ((select privado.es_admin()));

-- Las ventas de un mismo cobro comparten "grupo".
alter table public.evento_ventas add column if not exists grupo uuid;
create index if not exists evento_ventas_grupo_idx on public.evento_ventas (grupo);
create index if not exists evento_ventas_vendido_en_idx on public.evento_ventas (vendido_en);

-- -----------------------------------------------------------------------------
-- Validación de cada venta (también las que llegan tarde desde la cola sin conexión):
--  * el evento no puede estar cerrado;
--  * el precio cobrado debe ser el de la lista del evento (el admin puede ajustarlo);
--  * la hora de venta no puede estar en el futuro.
-- Si algo no cuadra, se rechaza con un mensaje claro y la venta queda "fallida"
-- en el dispositivo para que una persona decida qué hacer.
-- -----------------------------------------------------------------------------
create or replace function privado.validar_venta_evento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado text;
  v_precio numeric;
  v_producto text;
begin
  select estado into v_estado from public.eventos where id = new.evento_id;
  if v_estado = 'cerrado' then
    raise exception 'El evento ya está cerrado; esta venta no se puede registrar.' using errcode = 'P0001';
  end if;

  if not privado.es_admin() then
    select ep.precio_unitario into v_precio
    from public.evento_productos ep
    where ep.evento_id = new.evento_id and ep.presentacion_id = new.presentacion_id;
    select p.nombre into v_producto
    from public.presentaciones pr join public.productos p on p.id = pr.producto_id
    where pr.id = new.presentacion_id;
    if v_precio is null then
      raise exception '% no está en la lista de precios de este evento.', coalesce(v_producto, 'El producto')
        using errcode = 'P0001';
    end if;
    if v_precio <> new.precio_unitario then
      raise exception 'El precio de % en el evento cambió (ahora $%); revisa esta venta.',
        coalesce(v_producto, 'el producto'), replace(to_char(v_precio, 'FM999,999,990'), ',', '.')
        using errcode = 'P0001';
    end if;
  end if;

  if new.vendido_en > now() + interval '10 minutes' then
    new.vendido_en := now();
  end if;
  return new;
end;
$$;

create trigger validar_venta_evento
before insert on public.evento_ventas
for each row execute function privado.validar_venta_evento();

-- Cada venta descuenta el producto; borrarla (solo admin) lo devuelve con un ajuste.
create or replace function privado.inventario_por_venta_evento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.movimientos_inventario (fecha, tipo, presentacion_id, cantidad, evento_id, motivo)
    values ((new.vendido_en at time zone 'America/Bogota')::date, 'venta', new.presentacion_id, -new.cantidad, new.evento_id,
            'Venta en evento #' || new.evento_id);
  else
    insert into public.movimientos_inventario (tipo, presentacion_id, cantidad, evento_id, motivo)
    values ('ajuste', old.presentacion_id, old.cantidad, old.evento_id,
            'Venta anulada en evento #' || old.evento_id || ': se devuelve al inventario');
  end if;
  return null;
end;
$$;

create trigger inventario_por_venta_evento
after insert or delete on public.evento_ventas
for each row execute function privado.inventario_por_venta_evento();

-- -----------------------------------------------------------------------------
-- Crear un evento con la lista de precios tomada del precio de feria vigente.
-- -----------------------------------------------------------------------------
create or replace function public.crear_evento(
  p_nombre text,
  p_fecha_inicio date,
  p_fecha_fin date default null,
  p_lugar text default null,
  p_nota text default null
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración puede crear eventos.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_nombre, ''))) = 0 then
    raise exception 'Escribe el nombre del evento.' using errcode = 'P0001';
  end if;

  insert into public.eventos (nombre, lugar, fecha_inicio, fecha_fin, nota)
  values (trim(p_nombre), nullif(trim(p_lugar), ''), p_fecha_inicio, p_fecha_fin, nullif(trim(p_nota), ''))
  returning id into v_id;

  insert into public.evento_productos (evento_id, presentacion_id, precio_unitario)
  select v_id, pr.id, pp.precio
  from public.presentaciones pr
  join public.productos p on p.id = pr.producto_id
  cross join lateral privado.precio_para(null, pr.id, 1, 'feria') pp
  where pr.activo and p.activo and pp.precio is not null;

  return v_id;
end;
$$;

revoke all on function privado.validar_venta_evento() from public, anon;
revoke all on function privado.inventario_por_venta_evento() from public, anon;
revoke all on function public.crear_evento(text, date, date, text, text) from public, anon;
grant execute on function public.crear_evento(text, date, date, text, text) to authenticated;
