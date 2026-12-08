-- =============================================================================
-- Monet · MiniERP — Cargar información de días anteriores
-- Un pedido se puede registrar con la fecha en que realmente se hizo, y un
-- cambio de estado (por ejemplo la entrega) con la fecha en que realmente pasó.
-- Los informes y el inventario usan esas fechas. Solo el equipo con permiso de
-- pedidos puede hacerlo; nunca se aceptan fechas futuras.
-- =============================================================================

-- El pedido conserva la fecha anterior que le pone el equipo; en cualquier otro
-- caso (portal mayorista, fecha futura) sigue siendo el momento de creación.
create or replace function privado.preparar_pedido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.total := 0;
    new.precio_pendiente := false;
    new.creado_por := (select auth.uid());
    if new.fecha_pedido is null or new.fecha_pedido >= now() or not privado.tiene_permiso('pedidos') then
      new.fecha_pedido := now();
    end if;
  else
    -- total y precio_pendiente solo los mantiene el trigger de líneas.
    if pg_trigger_depth() <= 1 then
      new.total := old.total;
      new.precio_pendiente := old.precio_pendiente;
    end if;
    new.creado_por := old.creado_por;
    new.origen := old.origen;
  end if;
  return new;
end;
$$;

-- El historial queda con la fecha del pedido (al crearlo) o con la fecha
-- indicada para el cambio de estado.
create or replace function privado.registrar_estado_pedido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nota text := nullif(current_setting('monet.nota_estado', true), '');
  v_fecha date := nullif(current_setting('monet.fecha_estado', true), '')::date;
begin
  if tg_op = 'INSERT' then
    insert into public.pedido_historial (pedido_id, estado_anterior, estado_nuevo, usuario, nota, creado_en)
    values (new.id, null, new.estado, (select auth.uid()), v_nota, new.fecha_pedido);
  elsif new.estado is distinct from old.estado then
    insert into public.pedido_historial (pedido_id, estado_anterior, estado_nuevo, usuario, nota, creado_en)
    values (new.id, old.estado, new.estado, (select auth.uid()), v_nota,
            coalesce((v_fecha + time '12:00') at time zone 'America/Bogota', now()));
  end if;
  return null;
end;
$$;

-- El movimiento de inventario de la entrega queda con esa misma fecha.
create or replace function privado.inventario_por_entrega()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_antes boolean;
  v_despues boolean;
  v_fecha date := coalesce(nullif(current_setting('monet.fecha_estado', true), '')::date, privado.hoy_bogota());
begin
  select descuenta_inventario into v_antes from public.estados_pedido where codigo = old.estado;
  select descuenta_inventario into v_despues from public.estados_pedido where codigo = new.estado;

  if coalesce(v_despues, false) and not coalesce(v_antes, false) then
    insert into public.movimientos_inventario (fecha, tipo, presentacion_id, cantidad, pedido_id, motivo)
    select v_fecha, 'venta', l.presentacion_id, -l.cantidad, new.id, 'Entrega del pedido #' || new.id
    from public.pedido_lineas l where l.pedido_id = new.id;
  elsif coalesce(v_antes, false) and not coalesce(v_despues, false) then
    insert into public.movimientos_inventario (fecha, tipo, presentacion_id, cantidad, pedido_id, motivo)
    select v_fecha, 'ajuste', l.presentacion_id, l.cantidad, new.id, 'Pedido #' || new.id || ' ya no está entregado: se devuelve al inventario'
    from public.pedido_lineas l where l.pedido_id = new.id;
  end if;
  return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- Pedido interno, ahora con fecha del pedido opcional (hoy si no se indica).
-- -----------------------------------------------------------------------------
drop function public.crear_pedido(bigint, jsonb, date, text, text);

create function public.crear_pedido(
  p_cliente_id bigint,
  p_lineas jsonb,
  p_fecha_solicitada date default null,
  p_notas text default null,
  p_nota_interna text default null,
  p_fecha_pedido date default null
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pedido_id bigint;
  v_cuando timestamptz := now();
begin
  if not privado.tiene_permiso('pedidos') then
    raise exception 'No tienes permiso para registrar pedidos.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then
    raise exception 'Agrega al menos un producto al pedido.' using errcode = 'P0001';
  end if;
  if p_fecha_pedido > privado.hoy_bogota() then
    raise exception 'La fecha del pedido no puede ser futura.' using errcode = 'P0001';
  end if;
  if p_fecha_pedido < privado.hoy_bogota() then
    v_cuando := (p_fecha_pedido + time '12:00') at time zone 'America/Bogota';
  end if;

  insert into public.pedidos (cliente_id, fecha_pedido, fecha_solicitada, notas, origen)
  values (p_cliente_id, v_cuando, p_fecha_solicitada, nullif(trim(p_notas), ''), 'interno')
  returning id into v_pedido_id;

  insert into public.pedido_lineas (pedido_id, presentacion_id, cantidad, precio_unitario, precio_manual)
  select v_pedido_id, l.presentacion_id, l.cantidad, l.precio_unitario, l.precio_unitario is not null
  from jsonb_to_recordset(p_lineas) as l (presentacion_id bigint, cantidad integer, precio_unitario numeric);

  if nullif(trim(p_nota_interna), '') is not null then
    insert into public.notas_internas (entidad, entidad_id, texto)
    values ('pedido', v_pedido_id, trim(p_nota_interna));
  end if;

  return v_pedido_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Cambio de estado, ahora con la fecha en que pasó (hoy si no se indica).
-- -----------------------------------------------------------------------------
drop function public.cambiar_estado_pedido(bigint, text, text);

create function public.cambiar_estado_pedido(
  p_pedido_id bigint,
  p_estado text,
  p_nota text default null,
  p_fecha date default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fecha_pedido date;
begin
  if not exists (select 1 from public.estados_pedido where codigo = p_estado and activo) then
    raise exception 'Ese estado no existe o está inactivo.' using errcode = 'P0001';
  end if;

  perform set_config('monet.fecha_estado', '', true);
  if p_fecha is not null and p_fecha <> privado.hoy_bogota() then
    if not privado.tiene_permiso('pedidos') then
      raise exception 'Solo el equipo de Monet puede registrar un cambio con otra fecha.' using errcode = '42501';
    end if;
    if p_fecha > privado.hoy_bogota() then
      raise exception 'La fecha del cambio no puede ser futura.' using errcode = 'P0001';
    end if;
    select (fecha_pedido at time zone 'America/Bogota')::date into v_fecha_pedido
    from public.pedidos where id = p_pedido_id;
    if p_fecha < v_fecha_pedido then
      raise exception 'La fecha del cambio no puede ser anterior a la del pedido (%).', to_char(v_fecha_pedido, 'DD/MM/YYYY')
        using errcode = 'P0001';
    end if;
    perform set_config('monet.fecha_estado', p_fecha::text, true);
  end if;

  perform set_config('monet.nota_estado', coalesce(nullif(trim(p_nota), ''), ''), true);
  update public.pedidos set estado = p_estado where id = p_pedido_id;
  if not found then
    raise exception 'No se encontró el pedido o no puedes cambiar su estado.' using errcode = '42501';
  end if;
  perform set_config('monet.nota_estado', '', true);
  perform set_config('monet.fecha_estado', '', true);
end;
$$;

revoke all on function public.crear_pedido(bigint, jsonb, date, text, text, date) from public, anon;
revoke all on function public.cambiar_estado_pedido(bigint, text, text, date) from public, anon;
grant execute on function public.crear_pedido(bigint, jsonb, date, text, text, date) to authenticated;
grant execute on function public.cambiar_estado_pedido(bigint, text, text, date) to authenticated;
