-- =============================================================================
-- Monet · MiniERP — Fase 2: pedidos y portal mayorista
-- =============================================================================

-- Motivo opcional de cada cambio de estado (por ejemplo, por qué se canceló).
alter table public.pedido_historial add column if not exists nota text;

create or replace function privado.registrar_estado_pedido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nota text := nullif(current_setting('monet.nota_estado', true), '');
begin
  if tg_op = 'INSERT' then
    insert into public.pedido_historial (pedido_id, estado_anterior, estado_nuevo, usuario, nota)
    values (new.id, null, new.estado, (select auth.uid()), v_nota);
  elsif new.estado is distinct from old.estado then
    insert into public.pedido_historial (pedido_id, estado_anterior, estado_nuevo, usuario, nota)
    values (new.id, old.estado, new.estado, (select auth.uid()), v_nota);
  end if;
  return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- Un pedido entregado o cancelado no cambia sus productos ni precios.
-- -----------------------------------------------------------------------------
create or replace function privado.bloquear_pedido_cerrado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_final boolean;
begin
  select e.es_final into v_final
  from public.pedidos p
  join public.estados_pedido e on e.codigo = p.estado
  where p.id = coalesce(new.pedido_id, old.pedido_id);

  -- Si el pedido ya no existe (se está borrando completo), se deja pasar.
  if coalesce(v_final, false) then
    raise exception 'Este pedido ya está cerrado (entregado o cancelado); sus productos no se pueden cambiar.'
      using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger bloquear_pedido_cerrado
before insert or update or delete on public.pedido_lineas
for each row execute function privado.bloquear_pedido_cerrado();

-- -----------------------------------------------------------------------------
-- El cliente mayorista puede cancelar su pedido mientras siga "recibido".
-- -----------------------------------------------------------------------------
create policy "pedidos: cancelar mayorista" on public.pedidos for update to authenticated
  using (
    cliente_id = (select privado.mi_cliente_id())
    and origen = 'portal'
    and estado = 'recibido'
  )
  with check (
    cliente_id = (select privado.mi_cliente_id())
    and estado = 'cancelado'
  );

-- -----------------------------------------------------------------------------
-- Pedido interno en una sola transacción.
-- p_lineas: [{"presentacion_id": 1, "cantidad": 30, "precio_unitario": 6500?}, ...]
-- Si una línea trae precio_unitario, queda como precio manual; si no, lo fija el servidor.
-- -----------------------------------------------------------------------------
create or replace function public.crear_pedido(
  p_cliente_id bigint,
  p_lineas jsonb,
  p_fecha_solicitada date default null,
  p_notas text default null,
  p_nota_interna text default null
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pedido_id bigint;
begin
  if not privado.tiene_permiso('pedidos') then
    raise exception 'No tienes permiso para registrar pedidos.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then
    raise exception 'Agrega al menos un producto al pedido.' using errcode = 'P0001';
  end if;

  insert into public.pedidos (cliente_id, fecha_solicitada, notas, origen)
  values (p_cliente_id, p_fecha_solicitada, nullif(trim(p_notas), ''), 'interno')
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

-- Cambio de estado con motivo opcional (queda en el historial).
-- Lo usan el personal con permiso de pedidos y el mayorista (solo para cancelar).
create or replace function public.cambiar_estado_pedido(
  p_pedido_id bigint,
  p_estado text,
  p_nota text default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (select 1 from public.estados_pedido where codigo = p_estado and activo) then
    raise exception 'Ese estado no existe o está inactivo.' using errcode = 'P0001';
  end if;

  perform set_config('monet.nota_estado', coalesce(nullif(trim(p_nota), ''), ''), true);
  update public.pedidos set estado = p_estado where id = p_pedido_id;
  if not found then
    raise exception 'No se encontró el pedido o no puedes cambiar su estado.' using errcode = '42501';
  end if;
  perform set_config('monet.nota_estado', '', true);
end;
$$;

revoke all on function public.crear_pedido(bigint, jsonb, date, text, text) from public, anon;
revoke all on function public.cambiar_estado_pedido(bigint, text, text) from public, anon;
grant execute on function public.crear_pedido(bigint, jsonb, date, text, text) to authenticated;
grant execute on function public.cambiar_estado_pedido(bigint, text, text) to authenticated;
revoke all on function privado.bloquear_pedido_cerrado() from public, anon;
