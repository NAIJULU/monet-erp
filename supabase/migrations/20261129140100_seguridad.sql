-- =============================================================================
-- Monet · MiniERP — 2/4 Seguridad: roles, permisos, RLS y reglas en el servidor
--
-- Principios:
--  * La autorización se lee de public.perfiles (no de claims del JWT), así un
--    cambio de rol o una desactivación aplica de inmediato.
--  * Nunca se usa user_metadata (lo puede editar el usuario).
--  * Las funciones con privilegios (SECURITY DEFINER) viven en el esquema
--    "privado", que no se expone por la API, con search_path vacío.
--  * anon no tiene acceso a ninguna tabla. authenticated tiene GRANT explícito
--    y la RLS decide qué filas ve cada quien.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Funciones de autorización
-- -----------------------------------------------------------------------------
create or replace function privado.usuario_activo()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.perfiles pf
    where pf.id = (select auth.uid()) and pf.activo
  );
$$;

create or replace function privado.es_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.perfiles pf
    where pf.id = (select auth.uid()) and pf.activo and pf.rol = 'admin'
  );
$$;

-- Admin u operador activo (personal interno, no clientes).
create or replace function privado.es_personal()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.perfiles pf
    where pf.id = (select auth.uid()) and pf.activo and pf.rol in ('admin', 'operador')
  );
$$;

-- El admin tiene todos los permisos; el operador solo los que se le activen.
create or replace function privado.tiene_permiso(p_permiso text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.perfiles pf
    where pf.id = (select auth.uid())
      and pf.activo
      and (
        pf.rol = 'admin'
        or (pf.rol = 'operador' and case p_permiso
              when 'produccion' then pf.perm_produccion
              when 'inventario' then pf.perm_inventario
              when 'pedidos' then pf.perm_pedidos
              when 'finanzas' then pf.perm_finanzas
              when 'ferias' then pf.perm_ferias
              else false
            end)
      )
  );
$$;

-- Cliente vinculado a la cuenta mayorista activa (null para cualquier otro).
create or replace function privado.mi_cliente_id()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select pf.cliente_id from public.perfiles pf
  where pf.id = (select auth.uid()) and pf.activo and pf.rol = 'mayorista';
$$;

-- -----------------------------------------------------------------------------
-- Precio acordado (reglas activas y automáticas). Devuelve 0 filas si no hay regla.
-- -----------------------------------------------------------------------------
create or replace function privado.precio_para(
  p_cliente_id bigint,
  p_presentacion_id bigint,
  p_cantidad integer,
  p_canal text default 'mayorista'
)
returns table (precio numeric, regla_id bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select r.precio_unitario, r.id
  from public.reglas_precio r
  where r.estado = 'activa'
    and r.aplica_automaticamente
    and r.periodo = 'pedido'
    and r.canal = p_canal
    and (r.cliente_id = p_cliente_id or r.cliente_id is null)
    and (r.presentacion_id = p_presentacion_id or r.presentacion_id is null)
    and (r.cantidad_min is null or p_cantidad >= r.cantidad_min)
    and (r.cantidad_max is null or p_cantidad <= r.cantidad_max)
  -- Lo más específico gana: cliente, luego producto, luego el tramo de cantidad más alto.
  order by (r.cliente_id is null), (r.presentacion_id is null), r.cantidad_min desc nulls last, r.id
  limit 1;
$$;

-- -----------------------------------------------------------------------------
-- Perfil automático al crear un usuario en Auth.
-- Solo app_metadata (lo fija el servidor) define rol, cliente y permisos.
-- -----------------------------------------------------------------------------
create or replace function privado.crear_perfil()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app jsonb := coalesce(new.raw_app_meta_data, '{}'::jsonb);
  v_rol text := coalesce(v_app ->> 'rol', 'operador');
begin
  if v_rol not in ('admin', 'operador', 'mayorista') then
    v_rol := 'operador';
  end if;

  insert into public.perfiles (
    id, correo, nombre, rol, activo, cliente_id,
    perm_produccion, perm_inventario, perm_pedidos, perm_finanzas, perm_ferias
  ) values (
    new.id,
    new.email,
    coalesce(v_app ->> 'nombre', ''),
    v_rol,
    coalesce((v_app ->> 'activo')::boolean, false),
    nullif(v_app ->> 'cliente_id', '')::bigint,
    coalesce((v_app -> 'permisos' ->> 'produccion')::boolean, false),
    coalesce((v_app -> 'permisos' ->> 'inventario')::boolean, false),
    coalesce((v_app -> 'permisos' ->> 'pedidos')::boolean, false),
    coalesce((v_app -> 'permisos' ->> 'finanzas')::boolean, false),
    coalesce((v_app -> 'permisos' ->> 'ferias')::boolean, false)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger crear_perfil_al_registrar
after insert on auth.users
for each row execute function privado.crear_perfil();

-- Siempre debe quedar al menos un admin activo.
create or replace function privado.proteger_ultimo_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.rol = 'admin' and old.activo
     and (tg_op = 'DELETE' or new.rol <> 'admin' or not new.activo)
     and not exists (
       select 1 from public.perfiles
       where id <> old.id and rol = 'admin' and activo
     ) then
    raise exception 'Debe quedar al menos un administrador activo.'
      using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger proteger_ultimo_admin
before update or delete on public.perfiles
for each row execute function privado.proteger_ultimo_admin();

-- -----------------------------------------------------------------------------
-- Pedidos: el precio lo decide el servidor
-- -----------------------------------------------------------------------------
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
    new.fecha_pedido := now();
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

create trigger preparar_pedido
before insert or update on public.pedidos
for each row execute function privado.preparar_pedido();

create or replace function privado.fijar_precio_linea()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cliente_id bigint;
  v_puede_fijar boolean := privado.tiene_permiso('pedidos');
  v_precio numeric;
  v_regla bigint;
begin
  select p.cliente_id into v_cliente_id from public.pedidos p where p.id = new.pedido_id;

  -- Un cliente mayorista nunca fija el precio; el personal puede marcar precio manual.
  if not v_puede_fijar or not new.precio_manual then
    select pp.precio, pp.regla_id into v_precio, v_regla
    from privado.precio_para(v_cliente_id, new.presentacion_id, new.cantidad, 'mayorista') pp;

    new.precio_manual := false;
    new.precio_unitario := v_precio; -- null = "precio por confirmar"
    new.regla_precio_id := v_regla;
  else
    if new.precio_unitario is null then
      raise exception 'Escribe el precio manual de la línea.' using errcode = 'P0001';
    end if;
    new.regla_precio_id := null;
  end if;
  return new;
end;
$$;

create trigger fijar_precio_linea
before insert or update on public.pedido_lineas
for each row execute function privado.fijar_precio_linea();

create or replace function privado.recalcular_total_pedido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pedido_id bigint := coalesce(new.pedido_id, old.pedido_id);
begin
  update public.pedidos p
  set total = coalesce((select sum(l.subtotal) from public.pedido_lineas l where l.pedido_id = v_pedido_id), 0),
      precio_pendiente = exists (
        select 1 from public.pedido_lineas l
        where l.pedido_id = v_pedido_id and l.precio_unitario is null
      )
  where p.id = v_pedido_id;
  return null;
end;
$$;

create trigger recalcular_total_pedido
after insert or update or delete on public.pedido_lineas
for each row execute function privado.recalcular_total_pedido();

create or replace function privado.registrar_estado_pedido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.pedido_historial (pedido_id, estado_anterior, estado_nuevo, usuario)
    values (new.id, null, new.estado, (select auth.uid()));
  elsif new.estado is distinct from old.estado then
    insert into public.pedido_historial (pedido_id, estado_anterior, estado_nuevo, usuario)
    values (new.id, old.estado, new.estado, (select auth.uid()));
  end if;
  return null;
end;
$$;

create trigger registrar_estado_pedido
after insert or update of estado on public.pedidos
for each row execute function privado.registrar_estado_pedido();

-- -----------------------------------------------------------------------------
-- Inventario: validaciones del libro de movimientos
-- -----------------------------------------------------------------------------
create or replace function privado.validar_movimiento_inventario()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_insumo public.insumos;
begin
  if new.insumo_id is not null then
    select * into v_insumo from public.insumos where id = new.insumo_id;
    if v_insumo.tipo = 'proceso' then
      raise exception 'Los procesos no llevan inventario.' using errcode = 'P0001';
    end if;
    if v_insumo.unidad_base is null then
      raise exception 'Define la unidad de "%" antes de registrar movimientos.', v_insumo.nombre
        using errcode = 'P0001';
    end if;
  end if;
  new.creado_por := (select auth.uid());
  return new;
end;
$$;

create trigger validar_movimiento_inventario
before insert on public.movimientos_inventario
for each row execute function privado.validar_movimiento_inventario();

-- -----------------------------------------------------------------------------
-- Bitácora (solo la escriben los triggers)
-- -----------------------------------------------------------------------------
create or replace function privado.registrar_bitacora()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fila jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  insert into public.bitacora (tabla, registro_id, accion, usuario, datos)
  values (tg_table_name, coalesce(v_fila ->> 'id', v_fila ->> 'insumo_id'), lower(tg_op), (select auth.uid()), v_fila);
  return null;
end;
$$;

create trigger bitacora_perfiles after insert or update or delete on public.perfiles for each row execute function privado.registrar_bitacora();
create trigger bitacora_reglas_precio after insert or update or delete on public.reglas_precio for each row execute function privado.registrar_bitacora();
create trigger bitacora_insumo_costos after insert or update or delete on public.insumo_costos for each row execute function privado.registrar_bitacora();
create trigger bitacora_receta_lineas after insert or update or delete on public.receta_lineas for each row execute function privado.registrar_bitacora();
create trigger bitacora_pedidos after insert or update or delete on public.pedidos for each row execute function privado.registrar_bitacora();
create trigger bitacora_producciones after insert or update or delete on public.producciones for each row execute function privado.registrar_bitacora();
create trigger bitacora_mov_inventario after insert or update or delete on public.movimientos_inventario for each row execute function privado.registrar_bitacora();
create trigger bitacora_mov_financieros after insert or update or delete on public.movimientos_financieros for each row execute function privado.registrar_bitacora();
create trigger bitacora_evento_ventas after insert or update or delete on public.evento_ventas for each row execute function privado.registrar_bitacora();

-- -----------------------------------------------------------------------------
-- Funciones expuestas (SECURITY INVOKER: la RLS sigue aplicando)
-- -----------------------------------------------------------------------------

-- Precio aplicable para un cliente. El personal con permiso de pedidos consulta
-- cualquier cliente; un mayorista solo el suyo.
create or replace function public.consultar_precio(
  p_cliente_id bigint,
  p_presentacion_id bigint,
  p_cantidad integer
)
returns table (precio numeric, regla_id bigint)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not (privado.tiene_permiso('pedidos') or p_cliente_id = privado.mi_cliente_id()) then
    raise exception 'No tienes acceso a los precios de este cliente.' using errcode = '42501';
  end if;
  return query select * from privado.precio_para(p_cliente_id, p_presentacion_id, p_cantidad, 'mayorista');
end;
$$;

-- Pedido desde el portal mayorista, en una sola transacción.
-- p_lineas: [{"presentacion_id": 1, "cantidad": 30}, ...]
create or replace function public.crear_pedido_portal(
  p_lineas jsonb,
  p_fecha_solicitada date default null,
  p_notas text default null
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cliente_id bigint := privado.mi_cliente_id();
  v_pedido_id bigint;
begin
  if v_cliente_id is null then
    raise exception 'Tu cuenta no está vinculada a un cliente activo.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then
    raise exception 'Agrega al menos un producto al pedido.' using errcode = 'P0001';
  end if;

  insert into public.pedidos (cliente_id, fecha_solicitada, notas, origen, estado)
  values (v_cliente_id, p_fecha_solicitada, nullif(trim(p_notas), ''), 'portal', 'recibido')
  returning id into v_pedido_id;

  insert into public.pedido_lineas (pedido_id, presentacion_id, cantidad)
  select v_pedido_id, l.presentacion_id, l.cantidad
  from jsonb_to_recordset(p_lineas) as l (presentacion_id bigint, cantidad integer);

  return v_pedido_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
grant usage on schema privado to authenticated, service_role;
revoke all on all functions in schema privado from public, anon;
grant execute on all functions in schema privado to authenticated, service_role;

revoke all on function public.consultar_precio(bigint, bigint, integer) from public, anon;
revoke all on function public.crear_pedido_portal(jsonb, date, text) from public, anon;
grant execute on function public.consultar_precio(bigint, bigint, integer) to authenticated;
grant execute on function public.crear_pedido_portal(jsonb, date, text) to authenticated;

revoke all on all tables in schema public from anon, authenticated;
grant all on all tables in schema public to service_role;

grant select, update on public.ajustes_negocio to authenticated;
grant select, update on public.perfiles to authenticated;
grant select, insert, update, delete on
  public.clientes, public.productos, public.presentaciones, public.insumos, public.insumo_costos,
  public.recetas, public.receta_lineas, public.reglas_precio, public.estados_pedido,
  public.pedidos, public.pedido_lineas, public.eventos, public.metodos_pago,
  public.categorias_finanzas, public.movimientos_financieros, public.evento_ventas,
  public.producciones, public.notas_internas
to authenticated;
grant select, insert on public.movimientos_inventario to authenticated;
grant select on public.pedido_historial, public.bitacora to authenticated;
grant select on public.existencias_insumos, public.existencias_productos to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.ajustes_negocio enable row level security;
alter table public.clientes enable row level security;
alter table public.perfiles enable row level security;
alter table public.productos enable row level security;
alter table public.presentaciones enable row level security;
alter table public.insumos enable row level security;
alter table public.insumo_costos enable row level security;
alter table public.recetas enable row level security;
alter table public.receta_lineas enable row level security;
alter table public.reglas_precio enable row level security;
alter table public.estados_pedido enable row level security;
alter table public.pedidos enable row level security;
alter table public.pedido_lineas enable row level security;
alter table public.pedido_historial enable row level security;
alter table public.eventos enable row level security;
alter table public.metodos_pago enable row level security;
alter table public.categorias_finanzas enable row level security;
alter table public.movimientos_financieros enable row level security;
alter table public.evento_ventas enable row level security;
alter table public.producciones enable row level security;
alter table public.movimientos_inventario enable row level security;
alter table public.notas_internas enable row level security;
alter table public.bitacora enable row level security;

-- Ajustes del negocio: lo ve cualquier usuario activo; lo cambia el admin.
create policy "ajustes: ver" on public.ajustes_negocio for select to authenticated
  using ((select privado.usuario_activo()));
create policy "ajustes: editar admin" on public.ajustes_negocio for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));

-- Perfiles: cada quien ve el suyo; el admin ve y edita todos.
create policy "perfiles: ver propio o admin" on public.perfiles for select to authenticated
  using (id = (select auth.uid()) or (select privado.es_admin()));
create policy "perfiles: editar admin" on public.perfiles for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));

-- Clientes: admin todo; personal con pedidos los ve; el mayorista solo su ficha.
create policy "clientes: ver" on public.clientes for select to authenticated
  using (
    (select privado.tiene_permiso('pedidos'))
    or id = (select privado.mi_cliente_id())
  );
create policy "clientes: crear admin" on public.clientes for insert to authenticated
  with check ((select privado.es_admin()));
create policy "clientes: editar admin" on public.clientes for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "clientes: borrar admin" on public.clientes for delete to authenticated
  using ((select privado.es_admin()));

-- Catálogo: lo ve cualquier usuario activo (los mayoristas solo lo activo); lo edita el admin.
create policy "productos: ver" on public.productos for select to authenticated
  using ((select privado.es_personal()) or (activo and (select privado.mi_cliente_id()) is not null));
create policy "productos: crear admin" on public.productos for insert to authenticated
  with check ((select privado.es_admin()));
create policy "productos: editar admin" on public.productos for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "productos: borrar admin" on public.productos for delete to authenticated
  using ((select privado.es_admin()));

create policy "presentaciones: ver" on public.presentaciones for select to authenticated
  using ((select privado.es_personal()) or (activo and (select privado.mi_cliente_id()) is not null));
create policy "presentaciones: crear admin" on public.presentaciones for insert to authenticated
  with check ((select privado.es_admin()));
create policy "presentaciones: editar admin" on public.presentaciones for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "presentaciones: borrar admin" on public.presentaciones for delete to authenticated
  using ((select privado.es_admin()));

-- Insumos: personal de inventario o producción los ve; el admin los edita.
create policy "insumos: ver" on public.insumos for select to authenticated
  using ((select privado.tiene_permiso('inventario')) or (select privado.tiene_permiso('produccion')));
create policy "insumos: crear admin" on public.insumos for insert to authenticated
  with check ((select privado.es_admin()));
create policy "insumos: editar admin" on public.insumos for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "insumos: borrar admin" on public.insumos for delete to authenticated
  using ((select privado.es_admin()));

-- Costos y recetas: solo admin.
create policy "insumo_costos: admin" on public.insumo_costos for all to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "recetas: admin" on public.recetas for all to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "receta_lineas: admin" on public.receta_lineas for all to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));

-- Reglas de precio: admin todo; personal de pedidos ve las activas; el mayorista solo las suyas activas.
create policy "reglas_precio: ver" on public.reglas_precio for select to authenticated
  using (
    (select privado.es_admin())
    or (estado = 'activa' and (select privado.tiene_permiso('pedidos')))
    or (estado = 'activa' and cliente_id = (select privado.mi_cliente_id()))
  );
create policy "reglas_precio: crear admin" on public.reglas_precio for insert to authenticated
  with check ((select privado.es_admin()));
create policy "reglas_precio: editar admin" on public.reglas_precio for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "reglas_precio: borrar admin" on public.reglas_precio for delete to authenticated
  using ((select privado.es_admin()));

-- Catálogos de configuración.
create policy "estados_pedido: ver" on public.estados_pedido for select to authenticated
  using ((select privado.usuario_activo()));
create policy "estados_pedido: admin" on public.estados_pedido for insert to authenticated
  with check ((select privado.es_admin()));
create policy "estados_pedido: editar admin" on public.estados_pedido for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "estados_pedido: borrar admin" on public.estados_pedido for delete to authenticated
  using ((select privado.es_admin()));

create policy "metodos_pago: ver" on public.metodos_pago for select to authenticated
  using ((select privado.es_personal()));
create policy "metodos_pago: crear admin" on public.metodos_pago for insert to authenticated
  with check ((select privado.es_admin()));
create policy "metodos_pago: editar admin" on public.metodos_pago for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "metodos_pago: borrar admin" on public.metodos_pago for delete to authenticated
  using ((select privado.es_admin()));

create policy "categorias: ver" on public.categorias_finanzas for select to authenticated
  using ((select privado.tiene_permiso('finanzas')) or (select privado.tiene_permiso('ferias')));
create policy "categorias: crear admin" on public.categorias_finanzas for insert to authenticated
  with check ((select privado.es_admin()));
create policy "categorias: editar admin" on public.categorias_finanzas for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "categorias: borrar admin" on public.categorias_finanzas for delete to authenticated
  using ((select privado.es_admin()));

-- Pedidos.
create policy "pedidos: ver" on public.pedidos for select to authenticated
  using (
    (select privado.tiene_permiso('pedidos'))
    or cliente_id = (select privado.mi_cliente_id())
  );
create policy "pedidos: crear personal" on public.pedidos for insert to authenticated
  with check ((select privado.tiene_permiso('pedidos')) and origen = 'interno');
create policy "pedidos: crear mayorista" on public.pedidos for insert to authenticated
  with check (
    cliente_id = (select privado.mi_cliente_id())
    and origen = 'portal'
    and estado = 'recibido'
  );
create policy "pedidos: editar personal" on public.pedidos for update to authenticated
  using ((select privado.tiene_permiso('pedidos')))
  with check ((select privado.tiene_permiso('pedidos')));
create policy "pedidos: borrar admin" on public.pedidos for delete to authenticated
  using ((select privado.es_admin()));

create policy "pedido_lineas: ver" on public.pedido_lineas for select to authenticated
  using (exists (select 1 from public.pedidos p where p.id = pedido_id));
create policy "pedido_lineas: crear personal" on public.pedido_lineas for insert to authenticated
  with check ((select privado.tiene_permiso('pedidos')));
create policy "pedido_lineas: crear mayorista" on public.pedido_lineas for insert to authenticated
  with check (exists (
    select 1 from public.pedidos p
    where p.id = pedido_id
      and p.cliente_id = (select privado.mi_cliente_id())
      and p.origen = 'portal'
      and p.estado = 'recibido'
  ));
create policy "pedido_lineas: editar personal" on public.pedido_lineas for update to authenticated
  using ((select privado.tiene_permiso('pedidos')))
  with check ((select privado.tiene_permiso('pedidos')));
create policy "pedido_lineas: borrar personal" on public.pedido_lineas for delete to authenticated
  using ((select privado.tiene_permiso('pedidos')));

create policy "pedido_historial: ver" on public.pedido_historial for select to authenticated
  using (exists (select 1 from public.pedidos p where p.id = pedido_id));

-- Eventos y ventas de feria.
create policy "eventos: ver" on public.eventos for select to authenticated
  using ((select privado.tiene_permiso('ferias')));
create policy "eventos: crear admin" on public.eventos for insert to authenticated
  with check ((select privado.es_admin()));
create policy "eventos: editar admin" on public.eventos for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "eventos: borrar admin" on public.eventos for delete to authenticated
  using ((select privado.es_admin()));

create policy "evento_ventas: ver" on public.evento_ventas for select to authenticated
  using ((select privado.tiene_permiso('ferias')));
create policy "evento_ventas: registrar" on public.evento_ventas for insert to authenticated
  with check ((select privado.tiene_permiso('ferias')) and creado_por = (select auth.uid()));
create policy "evento_ventas: editar admin" on public.evento_ventas for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "evento_ventas: borrar admin" on public.evento_ventas for delete to authenticated
  using ((select privado.es_admin()));

-- Ingresos y gastos: el admin ve todo; el operador ve solo lo que registró.
create policy "mov_financieros: ver" on public.movimientos_financieros for select to authenticated
  using (
    (select privado.es_admin())
    or (
      creado_por = (select auth.uid())
      and ((select privado.tiene_permiso('finanzas')) or (select privado.tiene_permiso('ferias')))
    )
  );
create policy "mov_financieros: registrar" on public.movimientos_financieros for insert to authenticated
  with check (
    creado_por = (select auth.uid())
    and (
      (select privado.tiene_permiso('finanzas'))
      or (evento_id is not null and (select privado.tiene_permiso('ferias')))
    )
  );
-- El autor puede adjuntar el comprobante después de crear el registro.
create policy "mov_financieros: editar" on public.movimientos_financieros for update to authenticated
  using ((select privado.es_admin()) or (creado_por = (select auth.uid()) and (select privado.tiene_permiso('finanzas'))))
  with check ((select privado.es_admin()) or (creado_por = (select auth.uid()) and (select privado.tiene_permiso('finanzas'))));
create policy "mov_financieros: borrar admin" on public.movimientos_financieros for delete to authenticated
  using ((select privado.es_admin()));

-- Producción e inventario.
create policy "producciones: ver" on public.producciones for select to authenticated
  using ((select privado.tiene_permiso('produccion')) or (select privado.tiene_permiso('inventario')));
create policy "producciones: registrar" on public.producciones for insert to authenticated
  with check ((select privado.tiene_permiso('produccion')) and creado_por = (select auth.uid()));
create policy "producciones: editar admin" on public.producciones for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "producciones: borrar admin" on public.producciones for delete to authenticated
  using ((select privado.es_admin()));

create policy "mov_inventario: ver" on public.movimientos_inventario for select to authenticated
  using ((select privado.tiene_permiso('inventario')) or (select privado.tiene_permiso('produccion')));
create policy "mov_inventario: registrar" on public.movimientos_inventario for insert to authenticated
  with check (
    ((select privado.tiene_permiso('inventario')) and tipo in ('entrada', 'ajuste', 'merma'))
    or ((select privado.tiene_permiso('produccion')) and tipo in ('produccion', 'consumo_produccion'))
  );

-- Notas internas: admin todo; el personal de pedidos solo las notas de pedidos.
create policy "notas_internas: ver" on public.notas_internas for select to authenticated
  using ((select privado.es_admin()) or (entidad = 'pedido' and (select privado.tiene_permiso('pedidos'))));
create policy "notas_internas: crear" on public.notas_internas for insert to authenticated
  with check (
    creado_por = (select auth.uid())
    and ((select privado.es_admin()) or (entidad = 'pedido' and (select privado.tiene_permiso('pedidos'))))
  );
create policy "notas_internas: editar admin" on public.notas_internas for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "notas_internas: borrar admin" on public.notas_internas for delete to authenticated
  using ((select privado.es_admin()));

-- Bitácora: solo lectura para el admin.
create policy "bitacora: ver admin" on public.bitacora for select to authenticated
  using ((select privado.es_admin()));
