-- =============================================================================
-- Devuelve la migración 20270101200000_descuentos.sql
--
-- No es una migración: `supabase db push` no la corre. Se usa solo si los
-- descuentos salen mal y mientras esa sea la última migración aplicada.
-- Pasos en docs/SUPABASE.md.
--
-- Deja las funciones, los permisos y las columnas como estaban. Si ya hay alguna
-- venta con descuento, se niega: sin él, esa venta volvería a valer completa y
-- no cuadraría con lo cobrado ni con los libros.
-- =============================================================================
do $$
begin
  if exists (select 1 from public.pedidos where descuento_tipo is not null)
     or exists (select 1 from public.pedido_lineas where descuento <> 0)
     or exists (select 1 from public.evento_ventas where descuento <> 0) then
    raise exception 'Ya hay ventas con descuento: no se puede devolver sin descuadrar las cuentas. Devuelve solo la app y deja la base como está.';
  end if;
end;
$$;

drop trigger descuento_pedido on public.pedidos;
drop function privado.descuento_pedido();

-- Las funciones, como estaban antes.
create or replace function privado.preparar_pedido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado text;
begin
  if tg_op = 'INSERT' then
    new.total := 0;
    new.precio_pendiente := false;
    new.creado_por := (select auth.uid());
    if new.fecha_pedido is null or new.fecha_pedido >= now() or not privado.tiene_permiso('pedidos') then
      new.fecha_pedido := now();
    end if;
    if not privado.tiene_permiso('pedidos') then
      new.facturar_a := null;
      new.creado_en := now();
    end if;
  else
    -- total y precio_pendiente solo los mantiene el trigger de líneas.
    if pg_trigger_depth() <= 1 then
      if not privado.tiene_permiso('pedidos') then
        v_estado := new.estado;
        new := old;
        new.estado := v_estado;
      end if;
      new.total := old.total;
      new.precio_pendiente := old.precio_pendiente;
    end if;
    new.creado_por := old.creado_por;
    new.origen := old.origen;
  end if;
  return new;
end;
$$;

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

create or replace function privado.cont_evento_venta()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (new.cantidad, new.precio_unitario, new.metodo_pago_id, new.presentacion_id, new.vendido_en)
         is not distinct from (old.cantidad, old.precio_unitario, old.metodo_pago_id, old.presentacion_id, old.vendido_en) then
    return null;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    perform privado.exigir_periodo_abierto('evento_ventas', old.id);
    perform privado.encolar_contable('venta_feria', 'evento_ventas', old.id, 'reversar', 'Venta en feria #' || old.evento_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform privado.encolar_contable('venta_feria', 'evento_ventas', new.id, 'contabilizar', 'Venta en feria #' || new.evento_id);
  end if;
  return null;
end;
$$;

create or replace function privado.datos_documento(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_doc public.documentos_electronicos;
  v_a public.ajustes_facturacion;
  v_destinatario text;
  v_cliente jsonb;
  v_lineas jsonb;
  v_pagos jsonb;
  v_total numeric;
  v_retenido numeric := 0;
  v_vigente boolean;
begin
  select * into v_doc from public.documentos_electronicos where id = p_id;
  if not found then
    raise exception 'El documento no existe.' using errcode = 'P0001';
  end if;
  select * into v_a from public.ajustes_facturacion where id = 1;

  if v_doc.origen = 'pedido' then
    select p.facturar_a, p.total, e.descuenta_inventario,
           jsonb_build_object(
             'nombre', coalesce(t.nombre, c.nombre), 'tipo_documento', t.tipo_documento,
             'numero_documento', t.numero_documento, 'correo', coalesce(t.correo, c.correo),
             'telefono', coalesce(t.telefono, c.telefono), 'direccion', coalesce(t.direccion, c.direccion),
             'municipio_codigo', t.municipio_codigo, 'plazo_dias', c.plazo_dias)
    into v_destinatario, v_total, v_vigente, v_cliente
    from public.pedidos p
    join public.estados_pedido e on e.codigo = p.estado
    join public.clientes c on c.id = p.cliente_id
    left join public.terceros t on t.id = c.tercero_id
    where p.id = v_doc.pedido_id;

    select coalesce(jsonb_agg(jsonb_build_object(
             'descripcion', prod.nombre || case when lower(pr.nombre) = lower(prod.nombre) then '' else ' · ' || pr.nombre end,
             'cantidad', l.cantidad, 'precio_unitario', l.precio_unitario, 'valor', l.subtotal)
             || privado.impuestos_para_factura(pr.producto_id, 'pedido', v_doc.fecha_venta) order by l.id), '[]'::jsonb)
    into v_lineas
    from public.pedido_lineas l
    join public.presentaciones pr on pr.id = l.presentacion_id
    join public.productos prod on prod.id = pr.producto_id
    where l.pedido_id = v_doc.pedido_id;

    select coalesce(jsonb_agg(jsonb_build_object(
             'metodo', m.nombre, 'nombre_instapos', m.nombre_instapos, 'valor', f.valor) order by f.id), '[]'::jsonb)
    into v_pagos
    from public.movimientos_financieros f
    left join public.metodos_pago m on m.id = f.metodo_pago_id
    where f.pedido_id = v_doc.pedido_id and f.tipo = 'ingreso';

  elsif v_doc.origen = 'cobro_feria' then
    v_destinatario := 'consumidor_final';
    select sum(v.total), count(*) > 0 into v_total, v_vigente
    from public.evento_ventas v
    where v.evento_id = v_doc.evento_id and coalesce(v.grupo, v.client_uuid) = v_doc.grupo;

    select coalesce(jsonb_agg(jsonb_build_object(
             'descripcion', prod.nombre || case when lower(pr.nombre) = lower(prod.nombre) then '' else ' · ' || pr.nombre end,
             'cantidad', v.cantidad, 'precio_unitario', v.precio_unitario, 'valor', v.total)
             || privado.impuestos_para_factura(pr.producto_id, 'feria', v_doc.fecha_venta) order by v.id), '[]'::jsonb)
    into v_lineas
    from public.evento_ventas v
    join public.presentaciones pr on pr.id = v.presentacion_id
    join public.productos prod on prod.id = pr.producto_id
    where v.evento_id = v_doc.evento_id and coalesce(v.grupo, v.client_uuid) = v_doc.grupo;

    select coalesce(jsonb_agg(jsonb_build_object(
             'metodo', g.nombre, 'nombre_instapos', g.nombre_instapos, 'valor', g.valor) order by g.orden), '[]'::jsonb)
    into v_pagos
    from (
      select m.nombre, m.nombre_instapos, sum(v.total) as valor, min(v.id) as orden
      from public.evento_ventas v
      left join public.metodos_pago m on m.id = v.metodo_pago_id
      where v.evento_id = v_doc.evento_id and coalesce(v.grupo, v.client_uuid) = v_doc.grupo
      group by m.id, m.nombre, m.nombre_instapos
    ) g;

  else
    v_destinatario := 'proveedor';
    select c.total, c.retenido, c.estado = 'registrada',
           jsonb_build_object(
             'nombre', t.nombre, 'tipo_documento', t.tipo_documento, 'numero_documento', t.numero_documento,
             'correo', t.correo, 'telefono', t.telefono, 'direccion', t.direccion,
             'municipio_codigo', t.municipio_codigo, 'plazo_dias', null)
    into v_total, v_retenido, v_vigente, v_cliente
    from public.compras c join public.terceros t on t.id = c.tercero_id
    where c.id = v_doc.compra_id;

    -- El documento soporte no lleva impuestos por renglón: cada uno va por lo pagado.
    select coalesce(jsonb_agg(jsonb_build_object(
             'descripcion', coalesce(nullif(trim(l.descripcion), ''), i.nombre, k.nombre, 'Compra'),
             'cantidad', l.cantidad, 'unidad', l.unidad, 'precio_unitario', null, 'valor', l.valor + l.iva,
             'impuestos', '[]'::jsonb, 'sin_definir', false) order by l.orden, l.id), '[]'::jsonb)
    into v_lineas
    from public.compra_lineas l
    left join public.insumos i on i.id = l.insumo_id
    left join public.categorias_finanzas k on k.id = l.categoria_id
    where l.compra_id = v_doc.compra_id;

    select coalesce(jsonb_agg(jsonb_build_object(
             'metodo', m.nombre, 'nombre_instapos', m.nombre_instapos, 'valor', g.valor) order by g.id), '[]'::jsonb)
    into v_pagos
    from public.compra_pagos g
    join public.metodos_pago m on m.id = g.metodo_pago_id
    where g.compra_id = v_doc.compra_id and g.estado = 'registrado';
  end if;

  return jsonb_build_object(
    'documento', jsonb_build_object(
      'id', v_doc.id, 'client_uuid', v_doc.client_uuid, 'origen', v_doc.origen, 'estado', v_doc.estado,
      'tipo', v_doc.tipo, 'referencia', v_doc.referencia, 'fecha_venta', v_doc.fecha_venta,
      'pago_hasta', v_doc.pago_hasta, 'solicitud', v_doc.solicitud, 'intentos', v_doc.intentos),
    'ajustes', jsonb_build_object(
      'tope_pos_uvt', v_a.tope_pos_uvt, 'uvt', privado.uvt_confirmada(v_doc.fecha_venta),
      'plazo_credito_dias', v_a.plazo_credito_dias, 'medio_pago_credito', v_a.medio_pago_credito,
      'tipos_documento', v_a.tipos_documento, 'hoy', privado.hoy_bogota()),
    'vigente', coalesce(v_vigente, false),
    'destinatario', v_destinatario,
    'cliente', v_cliente,
    'lineas', coalesce(v_lineas, '[]'::jsonb),
    'total', coalesce(v_total, 0),
    'retenido', coalesce(v_retenido, 0),
    'pagos', coalesce(v_pagos, '[]'::jsonb)
  );
end;
$$;

drop trigger fijar_precio_linea on public.pedido_lineas;
create trigger fijar_precio_linea
before insert or update on public.pedido_lineas
for each row execute function privado.fijar_precio_linea();

drop function privado.repartir_descuento_pedido(bigint);
drop function privado.renglon_con_descuento(text, integer, numeric, numeric, numeric);

drop function public.crear_pedido(bigint, jsonb, date, text, text, date, text, numeric);

create or replace function public.crear_pedido(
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

revoke all on function public.crear_pedido(bigint, jsonb, date, text, text, date) from public, anon;
grant execute on function public.crear_pedido(bigint, jsonb, date, text, text, date) to authenticated;

-- Las columnas.
alter table public.pedido_lineas drop column subtotal, drop column descuento;
alter table public.pedido_lineas
  add column subtotal numeric(14, 2) generated always as (cantidad * precio_unitario) stored;
alter table public.evento_ventas drop column total, drop column descuento;
alter table public.evento_ventas
  add column total numeric(14, 2) generated always as (cantidad * precio_unitario) stored;
alter table public.pedidos drop column descuento_tipo, drop column descuento_valor;
