-- =============================================================================
-- Descuentos en las ventas: por porcentaje o por un valor en pesos
--
-- El descuento se guarda en pesos en cada renglón y el total del renglón ya sale
-- con él restado. Todo lo que lee ese total (caja, cobros, contabilidad, IVA,
-- facturas e informes) queda con lo que de verdad se cobró.
--   * Pedidos: el descuento es del pedido completo. La base lo reparte entre los
--     renglones y lo vuelve a repartir si cambian los productos.
--   * Ferias: la app lo reparte al cobrar, también sin conexión. Solo la
--     administración puede darlo, igual que con los precios de la feria.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Columnas. El total es una columna calculada: para restarle el descuento hay
-- que volver a crearla. Con descuento en cero da lo mismo que antes.
-- -----------------------------------------------------------------------------
alter table public.pedidos
  add column descuento_tipo text check (descuento_tipo in ('porcentaje', 'valor')),
  add column descuento_valor numeric(14, 2),
  add constraint pedidos_descuento_check check (
    (descuento_tipo is null) = (descuento_valor is null)
    and (descuento_valor is null or (descuento_valor > 0 and (descuento_tipo = 'valor' or descuento_valor <= 100)))
  );

alter table public.pedido_lineas drop column subtotal;
alter table public.pedido_lineas
  add column descuento numeric(14, 2) not null default 0,
  add constraint pedido_lineas_descuento_check
    check (descuento >= 0 and descuento <= coalesce(cantidad * precio_unitario, 0)),
  add column subtotal numeric(14, 2) generated always as (cantidad * precio_unitario - descuento) stored;

alter table public.evento_ventas drop column total;
alter table public.evento_ventas
  add column descuento numeric(14, 2) not null default 0,
  add constraint evento_ventas_descuento_check
    check (descuento >= 0 and descuento <= cantidad * precio_unitario),
  add column total numeric(14, 2) generated always as (cantidad * precio_unitario - descuento) stored;

-- -----------------------------------------------------------------------------
-- Pedidos
-- -----------------------------------------------------------------------------
-- Reparte el descuento del pedido entre sus renglones con precio, en proporción
-- a lo que vale cada uno. Va redondeando sobre el acumulado: la suma siempre da
-- el descuento exacto y ningún renglón queda en negativo.
-- Lo mismo que hace repartirDescuento en src/lib/descuentos.ts.
create function privado.repartir_descuento_pedido(p_pedido_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tipo text;
  v_valor numeric;
  v_bruto numeric;
  v_enteros boolean;
  v_descuento numeric := 0;
  v_decimales integer;
begin
  select p.descuento_tipo, p.descuento_valor into v_tipo, v_valor from public.pedidos p where p.id = p_pedido_id;
  if not found then
    return;
  end if;
  select coalesce(sum(l.cantidad * l.precio_unitario), 0),
         coalesce(bool_and(l.precio_unitario = trunc(l.precio_unitario)), true)
  into v_bruto, v_enteros
  from public.pedido_lineas l where l.pedido_id = p_pedido_id and l.precio_unitario is not null;

  if v_tipo = 'porcentaje' then
    v_descuento := least(round(v_bruto * v_valor / 100), v_bruto);
  elsif v_tipo = 'valor' then
    v_descuento := least(v_valor, v_bruto);
  end if;
  -- En pesos enteros, salvo que algún precio o el descuento traigan centavos.
  v_decimales := case when v_enteros and v_descuento = trunc(v_descuento) then 0 else 2 end;

  update public.pedido_lineas t
  set descuento = x.descuento
  from (
    select b.id,
           case when v_bruto = 0 then 0
                else round(v_descuento * b.acumulado / v_bruto, v_decimales)
                     - round(v_descuento * (b.acumulado - b.bruto) / v_bruto, v_decimales) end as descuento
    from (
      select l.id, l.cantidad * l.precio_unitario as bruto,
             sum(l.cantidad * l.precio_unitario) over (order by l.id) as acumulado
      from public.pedido_lineas l
      where l.pedido_id = p_pedido_id and l.precio_unitario is not null
    ) b
  ) x
  where t.id = x.id and t.descuento <> x.descuento;
end;
$$;

-- El cliente del portal no se pone descuentos, y un pedido cerrado no cambia el suyo.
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
      new.descuento_tipo := null;
      new.descuento_valor := null;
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
      if (new.descuento_tipo, new.descuento_valor) is distinct from (old.descuento_tipo, old.descuento_valor)
         and exists (select 1 from public.estados_pedido e where e.codigo = old.estado and e.es_final) then
        raise exception 'Este pedido ya está cerrado (entregado o cancelado); su descuento no se puede cambiar.'
          using errcode = 'P0001';
      end if;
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
  -- Lo que llegue aquí no cuenta: el descuento lo reparte recalcular_total_pedido.
  new.descuento := 0;
  return new;
end;
$$;

-- Repartir el descuento no vuelve a buscar el precio: solo lo hace un cambio del renglón.
drop trigger fijar_precio_linea on public.pedido_lineas;
create trigger fijar_precio_linea
before insert or update of pedido_id, presentacion_id, cantidad, precio_unitario, precio_manual, regla_precio_id
on public.pedido_lineas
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
  perform privado.repartir_descuento_pedido(v_pedido_id);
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

create function privado.descuento_pedido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Los renglones que cambien vuelven a sumar el total del pedido.
  perform privado.repartir_descuento_pedido(new.id);
  return null;
end;
$$;

create trigger descuento_pedido
after update of descuento_tipo, descuento_valor on public.pedidos
for each row
when ((old.descuento_tipo, old.descuento_valor) is distinct from (new.descuento_tipo, new.descuento_valor))
execute function privado.descuento_pedido();

-- El mismo crear_pedido, que ahora también recibe el descuento.
drop function public.crear_pedido(bigint, jsonb, date, text, text, date);

create function public.crear_pedido(
  p_cliente_id bigint,
  p_lineas jsonb,
  p_fecha_solicitada date default null,
  p_notas text default null,
  p_nota_interna text default null,
  p_fecha_pedido date default null,
  p_descuento_tipo text default null,
  p_descuento_valor numeric default null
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

  insert into public.pedidos (cliente_id, fecha_pedido, fecha_solicitada, notas, origen, descuento_tipo, descuento_valor)
  values (p_cliente_id, v_cuando, p_fecha_solicitada, nullif(trim(p_notas), ''), 'interno', p_descuento_tipo, p_descuento_valor)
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
-- Ferias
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
    if new.descuento <> 0 then
      raise exception 'Solo la administración puede dar descuentos en una feria.' using errcode = 'P0001';
    end if;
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
     and (new.cantidad, new.precio_unitario, new.descuento, new.metodo_pago_id, new.presentacion_id, new.vendido_en)
         is not distinct from (old.cantidad, old.precio_unitario, old.descuento, old.metodo_pago_id, old.presentacion_id, old.vendido_en) then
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

-- -----------------------------------------------------------------------------
-- Facturación electrónica: InstaPOS recibe cantidad y precio, sin descuento
-- aparte. El renglón va con el precio ya rebajado; si al dividirlo no da exacto
-- al centavo, va como una sola unidad por lo cobrado.
-- -----------------------------------------------------------------------------
create function privado.renglon_con_descuento(
  p_descripcion text, p_cantidad integer, p_precio numeric, p_valor numeric, p_descuento numeric
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_descuento = 0 then
      jsonb_build_object('descripcion', p_descripcion, 'cantidad', p_cantidad, 'precio_unitario', p_precio, 'valor', p_valor)
    when round(p_valor / p_cantidad, 2) * p_cantidad = p_valor then
      jsonb_build_object('descripcion', p_descripcion, 'cantidad', p_cantidad,
                         'precio_unitario', round(p_valor / p_cantidad, 2), 'valor', p_valor)
    else
      jsonb_build_object('descripcion', p_descripcion || ' (' || p_cantidad || ' und, con descuento)', 'cantidad', 1,
                         'precio_unitario', p_valor, 'valor', p_valor)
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

    select coalesce(jsonb_agg(privado.renglon_con_descuento(
             prod.nombre || case when lower(pr.nombre) = lower(prod.nombre) then '' else ' · ' || pr.nombre end,
             l.cantidad, l.precio_unitario, l.subtotal, l.descuento)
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

    select coalesce(jsonb_agg(privado.renglon_con_descuento(
             prod.nombre || case when lower(pr.nombre) = lower(prod.nombre) then '' else ' · ' || pr.nombre end,
             v.cantidad, v.precio_unitario, v.total, v.descuento)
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

-- -----------------------------------------------------------------------------
-- Permisos
-- -----------------------------------------------------------------------------
revoke all on function public.crear_pedido(bigint, jsonb, date, text, text, date, text, numeric) from public, anon;
grant execute on function public.crear_pedido(bigint, jsonb, date, text, text, date, text, numeric) to authenticated;
revoke all on function
  privado.repartir_descuento_pedido(bigint), privado.descuento_pedido(),
  privado.renglon_con_descuento(text, integer, numeric, numeric, numeric)
from public, anon, authenticated;
