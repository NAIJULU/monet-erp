-- =============================================================================
-- Anular una producción registrada por error
--
--   · anular_produccion(id, motivo): saca los helados del lote, devuelve los
--     ingredientes a las mismas capas y al mismo costo, y reversa su
--     comprobante. Todo junto: si algo falla, no cambia nada.
--   · detalle_produccion(id): lo que se registró y qué pasaría al anularla.
--
-- Sigue las reglas de anular_compra: solo la administración (o quien lleva la
-- contabilidad), con motivo, y nunca en un mes cerrado. No se borra nada: la
-- producción queda marcada con quién, cuándo y por qué, y el libro de
-- inventario recibe los movimientos contrarios, con la fecha de la producción.
--
-- Lo que ya se vendió del lote no se recalcula hacia atrás (decisión D9): esas
-- unidades salen de otros lotes o quedan en negativo hasta que se registre la
-- producción correcta. Si su costo no coincide, la diferencia va a «Ajustes de
-- costo de inventario», igual que en una compra anulada.
--
-- El pago de la hechura o la envoltura es un gasto aparte: no se toca.
--
-- Aditiva: columnas y funciones nuevas o reemplazadas. No toca comprobantes,
-- capas ni movimientos existentes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- El rastro
-- -----------------------------------------------------------------------------
alter table public.producciones
  add column anulada_en timestamptz,
  -- Sin llave foránea a propósito, como en compras.anulada_por.
  add column anulada_por uuid,
  add column motivo_anulacion text,
  add constraint producciones_anulacion_con_motivo_check
    check ((anulada_en is null) = (motivo_anulacion is null)
      and (motivo_anulacion is null or length(trim(motivo_anulacion)) > 0));

-- Una producción se registra y se anula con sus funciones, que mueven juntos el
-- inventario, el costo y los libros. Editarla o borrarla suelta los descuadraría.
drop policy "producciones: registrar" on public.producciones;
drop policy "producciones: editar admin" on public.producciones;
drop policy "producciones: borrar admin" on public.producciones;
revoke insert, update, delete on public.producciones from authenticated;

-- -----------------------------------------------------------------------------
-- Lo que ya existía aprende que una producción puede estar anulada
-- -----------------------------------------------------------------------------
create function privado.lote_anulado(p_produccion_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.producciones p where p.id = p_produccion_id and p.anulada_en is not null);
$$;

-- La anterior, más los movimientos contrarios de una producción anulada.
create or replace function privado.evento_de_movimiento(p_m public.movimientos_inventario)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_m.tipo in ('produccion', 'consumo_produccion') then null
    when p_m.produccion_id is not null then 'ajuste_costo_inventario'
    when p_m.compra_id is not null then case when p_m.tipo = 'ajuste' then 'ajuste_costo_inventario' end
    when p_m.tipo = 'venta' then 'costo_venta'
    when p_m.tipo = 'merma' then case when p_m.clase_merma = 'accidente' then 'merma_accidente' else 'merma_inventario' end
    when p_m.cantidad < 0 then 'faltante_inventario'
    when p_m.tipo = 'ajuste' and (p_m.pedido_id is not null or p_m.evento_venta_id is not null) then 'costo_venta'
    else 'sobrante_inventario'
  end;
$$;

-- La anterior; el costo de un lote anulado solo se usa si no hay otro.
create or replace function privado.ultimo_costo(p_insumo_id bigint, p_presentacion_id bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select c.costo_total / c.cantidad from public.inventario_capas c
     where c.insumo_id is not distinct from p_insumo_id and c.presentacion_id is not distinct from p_presentacion_id
       and c.origen <> 'descubierto' and c.cantidad > 0 and c.costo_total > 0
     order by privado.lote_anulado(c.produccion_id), c.fecha desc, c.id desc limit 1),
    (select k.costo_unitario from public.insumo_costos k where k.insumo_id = p_insumo_id),
    0);
$$;

-- La anterior, sin los lotes anulados.
create or replace function privado.valorizar(p_movimiento_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.movimientos_inventario;
begin
  select * into v_m from public.movimientos_inventario where id = p_movimiento_id;
  if not found or v_m.tipo = 'consumo_produccion' then
    return; -- los consumos van con su producción
  end if;
  if v_m.produccion_id is not null and (v_m.tipo = 'ajuste' or privado.lote_anulado(v_m.produccion_id)) then
    return; -- producción anulada: sus capas las deshace anular_produccion; al reconstruir no cuenta
  end if;
  perform privado.bloquear_capas();
  if exists (select 1 from public.inventario_capas c where c.movimiento_id = p_movimiento_id)
     or exists (select 1 from public.inventario_consumos s where s.movimiento_id = p_movimiento_id) then
    return; -- ya está valorizado
  end if;
  if v_m.tipo = 'produccion' then
    perform privado.valorizar_produccion(v_m.produccion_id);
  elsif v_m.compra_id is not null and v_m.tipo = 'entrada' then
    perform privado.valorizar_compra(v_m.id);
  elsif v_m.compra_id is not null then
    perform privado.valorizar_anulacion_compra(v_m.id);
  else
    perform privado.valorizar_movimiento(v_m.id);
  end if;
end;
$$;

-- La anterior, más la diferencia de costo al anular una producción.
create or replace function privado.armar_movimiento_inventario(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_m public.movimientos_inventario;
  v_evento text;
  v_nombre text;
  v_producto bigint;
  v_salidas jsonb;
  v_entradas jsonb;
  v_sale numeric;
  v_entra numeric;
  v_costo_linea numeric;
  v_cuenta bigint;
  v_diferencia numeric;
  v_importes jsonb := '[]'::jsonb;
begin
  select * into v_m from public.movimientos_inventario where id = p_id;
  if not found then
    return null;
  end if;
  v_evento := privado.evento_de_movimiento(v_m);
  if v_evento is null then
    return null;
  end if;
  v_nombre := privado.nombre_item(v_m.insumo_id, v_m.presentacion_id);
  select r.producto_id into v_producto from public.presentaciones r where r.id = v_m.presentacion_id;

  -- Lo que salió, por la cuenta de cada capa.
  select coalesce(jsonb_agg(jsonb_build_object('clave', 'salida', 'valor', x.valor, 'cuenta_id', x.cuenta_id, 'detalle', v_nombre)), '[]'::jsonb),
         coalesce(sum(x.valor), 0)
  into v_salidas, v_sale
  from (
    select coalesce(c.cuenta_id, privado.cuenta_inventario_item(c.insumo_id, c.presentacion_id)) as cuenta_id, sum(s.costo) as valor
    from public.inventario_consumos s join public.inventario_capas c on c.id = s.capa_id
    where s.movimiento_id = p_id and s.cantidad > 0
    group by 1
  ) x;

  -- Lo que volvió a sus capas y lo que entró como capa nueva.
  select coalesce(jsonb_agg(jsonb_build_object('clave', 'entrada', 'valor', x.valor, 'cuenta_id', x.cuenta_id, 'detalle', v_nombre)), '[]'::jsonb),
         coalesce(sum(x.valor), 0)
  into v_entradas, v_entra
  from (
    select y.cuenta_id, sum(y.valor) as valor from (
      select coalesce(c.cuenta_id, privado.cuenta_inventario_item(c.insumo_id, c.presentacion_id)) as cuenta_id, -s.costo as valor
      from public.inventario_consumos s join public.inventario_capas c on c.id = s.capa_id
      where s.movimiento_id = p_id and s.cantidad < 0
      union all
      select coalesce(c.cuenta_id, privado.cuenta_inventario_item(c.insumo_id, c.presentacion_id)), c.costo_total
      from public.inventario_capas c where c.movimiento_id = p_id
    ) y group by 1
  ) x;

  if v_evento = 'ajuste_costo_inventario' and v_m.produccion_id is not null then
    -- Producción anulada: su comprobante ya se reversó por lo que valió. Aquí va
    -- solo lo que las capas movieron de más o de menos.
    if v_m.presentacion_id is not null then
      select v_sale - coalesce(sum(c.costo_total), 0) into v_diferencia
      from public.inventario_capas c where c.produccion_id = v_m.produccion_id;
    else
      select coalesce(sum(s.costo), 0) - v_entra into v_diferencia
      from public.inventario_consumos s join public.movimientos_inventario g on g.id = s.movimiento_id
      where g.produccion_id = v_m.produccion_id and g.tipo = 'consumo_produccion' and g.insumo_id = v_m.insumo_id;
    end if;
    if v_diferencia = 0 then
      return null;
    end if;
    v_importes := jsonb_build_array(jsonb_build_object(
      'clave', case when v_diferencia > 0 then 'mas' else 'menos' end,
      'valor', abs(v_diferencia), 'cuenta_id', privado.cuenta_inventario_item(v_m.insumo_id, v_m.presentacion_id), 'detalle', v_nombre));
  elsif v_evento = 'ajuste_costo_inventario' then
    -- Compra anulada: los libros ya sacaron el costo de la línea; las capas, lo que de verdad salió.
    select l.costo into v_costo_linea from public.compra_lineas l where l.id = privado.linea_de_anulacion(p_id);
    if v_costo_linea is null or v_sale = v_costo_linea then
      return null;
    end if;
    v_cuenta := privado.cuenta_inventario_item(v_m.insumo_id, null);
    v_importes := jsonb_build_array(jsonb_build_object(
      'clave', case when v_sale > v_costo_linea then 'mas' else 'menos' end,
      'valor', abs(v_sale - v_costo_linea), 'cuenta_id', v_cuenta, 'detalle', v_nombre));
  elsif v_evento = 'sobrante_inventario' then
    v_importes := v_entradas || jsonb_build_object('clave', 'valor', 'valor', v_entra, 'detalle', v_nombre);
    v_sale := 0;
  else
    if v_sale > 0 then
      v_importes := v_importes || v_salidas
        || jsonb_build_object('clave', 'costo', 'valor', v_sale, 'producto_id', v_producto, 'detalle', v_nombre);
    end if;
    if v_entra > 0 and v_evento = 'costo_venta' then
      v_importes := v_importes || v_entradas
        || jsonb_build_object('clave', 'costo_devuelto', 'valor', v_entra, 'producto_id', v_producto, 'detalle', v_nombre);
    end if;
  end if;

  if jsonb_array_length(v_importes) = 0 or (v_sale = 0 and v_entra = 0 and v_diferencia is null) then
    return null;
  end if;
  return jsonb_build_object(
    'evento', v_evento,
    'fecha', v_m.fecha,
    'descripcion', coalesce(v_m.motivo, initcap(v_m.tipo)) || ' · ' || v_nombre,
    'tercero_id', null,
    'importes', v_importes
  );
end;
$$;

-- La anterior, sin las producciones anuladas.
create or replace function privado.hechos_contables(p_fecha date)
returns table (fecha date, prioridad integer, id bigint, evento text, tabla text, resumen text)
language sql
stable
security definer
set search_path = ''
as $$
  select hechos.fecha, hechos.prioridad, hechos.id, hechos.evento, hechos.tabla, hechos.resumen
  from (
    select m.fecha, 1 as prioridad, m.id,
           case when m.tipo = 'gasto' then 'gasto' when m.pedido_id is not null then 'cobro_pedido' else 'ingreso' end as evento,
           'movimientos_financieros' as tabla, m.concepto as resumen
    from public.movimientos_financieros m
    union all
    select coalesce((
             select (h.creado_en at time zone 'America/Bogota')::date from public.pedido_historial h
             where h.pedido_id = p.id and h.estado_nuevo = p.estado order by h.id desc limit 1), p_fecha),
           0, p.id, 'venta_pedido', 'pedidos', 'Pedido #' || p.id
    from public.pedidos p join public.estados_pedido e on e.codigo = p.estado and e.descuenta_inventario
    union all
    select (v.vendido_en at time zone 'America/Bogota')::date, 0, v.id, 'venta_feria', 'evento_ventas',
           'Venta en feria #' || v.evento_id
    from public.evento_ventas v
    union all
    select t.fecha, 2, t.id, 'traslado_tesoreria', 'traslados_tesoreria', 'Traslado entre caja y bancos'
    from public.traslados_tesoreria t
    union all
    select a.fecha, 3, a.id, case when a.diferencia > 0 then 'sobrante_caja' else 'faltante_caja' end,
           'arqueos_caja', 'Conteo de caja'
    from public.arqueos_caja a where a.diferencia <> 0
    union all
    select c.fecha, 1, c.id, 'compra', 'compras', 'Compra #' || c.id
    from public.compras c where c.estado = 'registrada'
    union all
    -- El pago va después de su compra aunque sean del mismo día.
    select g.fecha, 2, g.id, 'pago_compra', 'compra_pagos', 'Pago de la compra #' || g.compra_id
    from public.compra_pagos g where g.estado = 'registrado'
    union all
    -- El inventario va después de la compra del mismo día: primero entra, después sale.
    select o.fecha, 2, o.id, 'produccion', 'producciones', 'Producción #' || o.id
    from public.producciones o where o.anulada_en is null
    union all
    select i.fecha, 3, i.id, privado.evento_de_movimiento(i), 'movimientos_inventario',
           coalesce(i.motivo, 'Movimiento de inventario')
    from public.movimientos_inventario i where privado.evento_de_movimiento(i) is not null and i.produccion_id is null
    union all
    select r.fecha, 3, r.id, 'ajuste_costo_inventario', 'inventario_regularizaciones', 'Ajuste de costo de inventario'
    from public.inventario_regularizaciones r where r.costo_real <> r.costo_estimado
  ) hechos
  where hechos.fecha >= p_fecha;
$$;

-- La anterior, sin los lotes anulados.
create or replace function privado.capas_de_item(p_insumo_id bigint, p_presentacion_id bigint)
returns table (
  id bigint, fecha date, origen text, cantidad numeric, saldo numeric, costo_total numeric,
  costo_unitario numeric, estimado boolean, incompleto boolean, agotada_en date,
  proveedor text, compra_id bigint, produccion_id bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_ver_costos();
  return query
  select c.id, c.fecha, c.origen, c.cantidad, c.saldo, c.costo_total,
         case when c.cantidad > 0 then round(c.costo_total / c.cantidad, 4) end,
         c.estimado, c.incompleto, c.agotada_en,
         t.nombre, l.compra_id, c.produccion_id
  from public.inventario_capas c
  left join public.compra_lineas l on l.id = c.compra_linea_id
  left join public.compras o on o.id = l.compra_id
  left join public.terceros t on t.id = o.tercero_id
  where c.insumo_id is not distinct from p_insumo_id and c.presentacion_id is not distinct from p_presentacion_id
    and (c.origen <> 'descubierto' or c.saldo < 0)
    -- El lote de una producción anulada solo se muestra si algo volvió a él (un pedido reabierto).
    and (c.saldo <> 0 or not privado.lote_anulado(c.produccion_id))
  order by c.fecha, c.id;
end;
$$;

-- La anterior: el último lote es el último que sigue en pie.
create or replace function privado.costo_real_productos()
returns table (
  presentacion_id bigint,
  ultimo_costo numeric, ultimo_fecha date, ultimo_estimado boolean, ultimo_incompleto boolean,
  en_uso_costo numeric, en_uso_fecha date, existencia_valor numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_ver_costos();
  return query
  select r.id,
         u.costo, u.fecha, u.estimado, u.incompleto,
         e.costo, e.fecha,
         (select coalesce(sum(c.costo_saldo), 0) from public.inventario_capas c where c.presentacion_id = r.id)
  from public.presentaciones r
  left join lateral (
    select round(c.costo_total / c.cantidad, 4) as costo, c.fecha, c.estimado, c.incompleto
    from public.inventario_capas c
    where c.presentacion_id = r.id and c.origen = 'produccion' and c.cantidad > 0
      and not privado.lote_anulado(c.produccion_id)
    order by c.fecha desc, c.id desc limit 1
  ) u on true
  left join lateral (
    select round(c.costo_saldo / c.saldo, 4) as costo, c.fecha
    from public.inventario_capas c
    where c.presentacion_id = r.id and c.origen <> 'descubierto' and c.saldo > 0
    order by c.fecha, c.id limit 1
  ) e on true
  where u.fecha is not null or e.fecha is not null;
end;
$$;

-- La anterior: una producción anulada no cuenta, ni sus movimientos contrarios son conteos.
create or replace function privado.seguimiento_dias(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_dias jsonb;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'Revisa las fechas: la final no puede ser anterior a la inicial.' using errcode = '22023';
  end if;
  if p_hasta - p_desde > 366 then
    raise exception 'Se puede ver hasta un año a la vez.' using errcode = '22023';
  end if;

  with dias as (
    select d::date as fecha from generate_series(p_desde, p_hasta, interval '1 day') d
  ),
  pedidos as (
    select privado.fecha_venta_pedido(p.id) as fecha, count(*) as n, sum(p.total) as total
    from public.pedidos p join public.estados_pedido e on e.codigo = p.estado
    where e.descuenta_inventario
    group by 1
  ),
  feria as (
    select (v.vendido_en at time zone 'America/Bogota')::date as fecha,
           count(distinct coalesce(v.grupo::text, v.id::text)) as n, sum(v.total) as total
    from public.evento_ventas v
    where (v.vendido_en at time zone 'America/Bogota')::date between p_desde and p_hasta
    group by 1
  ),
  dinero as (
    select m.fecha, m.tipo, count(*) as n, sum(m.valor) as total
    from public.movimientos_financieros m
    where m.fecha between p_desde and p_hasta
    group by 1, 2
  ),
  compras as (
    select c.fecha, count(*) as n, sum(c.total) as total
    from public.compras c
    where c.estado = 'registrada' and c.fecha between p_desde and p_hasta
    group by 1
  ),
  producciones as (
    select p.fecha, count(*) as n from public.producciones p
    where p.anulada_en is null and p.fecha between p_desde and p_hasta group by 1
  ),
  inventario as (
    select m.fecha,
           count(*) filter (where m.tipo = 'merma') as mermas,
           count(*) filter (where m.tipo = 'ajuste') as conteos
    from public.movimientos_inventario m
    where m.fecha between p_desde and p_hasta and m.tipo in ('merma', 'ajuste') and m.produccion_id is null
    group by 1
  ),
  arqueos as (
    select a.fecha, count(*) as n from public.arqueos_caja a
    where a.fecha between p_desde and p_hasta group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'fecha', d.fecha,
    'ventas_pedidos', jsonb_build_object('n', coalesce(pe.n, 0), 'total', coalesce(pe.total, 0)),
    'ventas_feria', jsonb_build_object('n', coalesce(fe.n, 0), 'total', coalesce(fe.total, 0)),
    'ingresos', jsonb_build_object('n', coalesce(di.n, 0), 'total', coalesce(di.total, 0)),
    'gastos', jsonb_build_object('n', coalesce(dg.n, 0), 'total', coalesce(dg.total, 0)),
    'compras', jsonb_build_object('n', coalesce(co.n, 0), 'total', coalesce(co.total, 0)),
    'producciones', coalesce(pr.n, 0),
    'mermas', coalesce(iv.mermas, 0),
    'conteos', coalesce(iv.conteos, 0),
    'arqueos', coalesce(aq.n, 0),
    'marca', case when s.fecha is null then null else jsonb_build_object(
      'estado', s.estado, 'nota', s.nota, 'en', s.marcado_en,
      'por', (select nullif(pf.nombre, '') from public.perfiles pf where pf.id = s.marcado_por)) end
  ) order by d.fecha desc), '[]'::jsonb)
  into v_dias
  from dias d
  left join pedidos pe on pe.fecha = d.fecha
  left join feria fe on fe.fecha = d.fecha
  left join dinero di on di.fecha = d.fecha and di.tipo = 'ingreso'
  left join dinero dg on dg.fecha = d.fecha and dg.tipo = 'gasto'
  left join compras co on co.fecha = d.fecha
  left join producciones pr on pr.fecha = d.fecha
  left join inventario iv on iv.fecha = d.fecha
  left join arqueos aq on aq.fecha = d.fecha
  left join public.seguimiento_dias s on s.fecha = d.fecha;

  return jsonb_build_object(
    'hoy', privado.hoy_bogota(),
    'inicio', (select a.fecha_inicio_contable from public.ajustes_contables a),
    'dias', v_dias
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Deshacer las capas de una producción
-- -----------------------------------------------------------------------------
-- Devuelve a sus capas lo que la producción gastó de un insumo, al mismo costo.
create function privado.devolver_insumo(p_produccion_id bigint, p_movimiento_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.movimientos_inventario;
  v_c record;
  v_capa public.inventario_capas;
  v_q numeric;
  v_costo numeric;
  v_vuelve numeric;
begin
  select * into v_m from public.movimientos_inventario where id = p_movimiento_id;
  for v_c in
    select s.id, s.capa_id, s.cantidad, s.costo
    from public.inventario_consumos s join public.movimientos_inventario g on g.id = s.movimiento_id
    where g.produccion_id = p_produccion_id and g.tipo = 'consumo_produccion' and g.insumo_id = v_m.insumo_id
    order by s.id desc
  loop
    select * into v_capa from public.inventario_capas where id = v_c.capa_id for update;
    -- Al descubierto solo vuelve lo que siga abierto; lo demás ya lo cubrió una entrada posterior.
    v_q := case when v_capa.origen = 'descubierto' then least(v_c.cantidad, -v_capa.saldo) else v_c.cantidad end;
    v_vuelve := case when v_q = v_c.cantidad then v_c.costo else round(v_c.costo * v_q / v_c.cantidad, 2) end;
    if v_q > 0 then
      -- Si el descubierto se cierra, sale con todo su costo: no puede quedar valor sin cantidad.
      v_costo := case when v_capa.origen = 'descubierto' and v_q = -v_capa.saldo then -v_capa.costo_saldo else v_vuelve end;
      update public.inventario_capas
      set saldo = saldo + v_q, costo_saldo = costo_saldo + v_costo, agotada_en = null
      where id = v_capa.id;
      insert into public.inventario_consumos (capa_id, movimiento_id, fecha, cantidad, costo, revierte_consumo_id)
      values (v_capa.id, v_m.id, v_m.fecha, -v_q, -v_costo, v_c.id);
    end if;
    if v_c.cantidad > v_q then
      perform privado.crear_capa(v_m.insumo_id, null, v_m.fecha, 'ajuste', v_c.cantidad - v_q, v_c.costo - v_vuelve, true, false, v_m.id);
    end if;
  end loop;
end;
$$;

-- Saca el lote: primero de su propia capa; lo ya vendido, de los demás lotes o del descubierto.
create function privado.sacar_lote(p_produccion_id bigint, p_movimiento_id bigint, p_motivo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.movimientos_inventario;
  v_capa bigint;
  v_r public.inventario_regularizaciones;
begin
  select * into v_m from public.movimientos_inventario where id = p_movimiento_id;
  select c.id into v_capa from public.inventario_capas c where c.produccion_id = p_produccion_id;
  if not found then
    return; -- nunca se valorizó
  end if;

  -- Si al nacer el lote cubrió ventas hechas sin existencias, esas vuelven a quedar descubiertas.
  for v_r in select * from public.inventario_regularizaciones r where r.capa_id = v_capa order by r.id loop
    perform privado.deshacer_contable('inventario_regularizaciones', v_r.id, p_motivo);
    update public.inventario_capas
    set saldo = saldo + v_r.cantidad, costo_saldo = costo_saldo + v_r.costo_real, agotada_en = null
    where id = v_capa;
    update public.inventario_capas
    set saldo = saldo - v_r.cantidad, costo_saldo = costo_saldo - v_r.costo_estimado
    where id = v_r.capa_descubierto_id;
    delete from public.inventario_consumos where regularizacion_id = v_r.id;
    delete from public.inventario_regularizaciones where id = v_r.id;
  end loop;

  perform privado.consumir_capas(null, v_m.presentacion_id, -v_m.cantidad, v_m.id, v_m.fecha, v_capa);
end;
$$;

-- -----------------------------------------------------------------------------
-- Anular
-- -----------------------------------------------------------------------------
create function privado.anular_produccion(p_id bigint, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.producciones;
  v_motivo text := nullif(trim(p_motivo), '');
  v_texto text;
  v_valorizada boolean;
  v_mov record;
  v_id bigint;
  v_nuevos bigint[] := '{}';
  v_insumos integer := 0;
begin
  if not (privado.es_admin() or privado.tiene_permiso('contabilidad')) then
    raise exception 'Solo la administración puede anular una producción.' using errcode = '42501';
  end if;
  if v_motivo is null then
    raise exception 'Escribe por qué se anula.' using errcode = 'P0001';
  end if;
  perform privado.bloquear_capas();
  select * into v_p from public.producciones where id = p_id for update;
  if not found then
    raise exception 'La producción no existe.' using errcode = 'P0001';
  end if;
  if v_p.anulada_en is not null then
    return jsonb_build_object('produccion_id', p_id, 'insumos', 0, 'repetido', true,
      'existencia', privado.existencia_producto(v_p.presentacion_id));
  end if;
  perform privado.exigir_mes_abierto(v_p.fecha);

  v_texto := 'Producción #' || p_id || ' anulada: ' || v_motivo;
  v_valorizada := exists (select 1 from public.inventario_capas c where c.produccion_id = p_id);

  -- Primero los libros, por lo que el lote valió.
  perform privado.deshacer_contable('producciones', p_id, 'producción anulada: ' || v_motivo);

  -- El libro de inventario no se borra: entra lo contrario de cada movimiento.
  for v_mov in
    select m.insumo_id, m.presentacion_id, sum(m.cantidad) as cantidad
    from public.movimientos_inventario m
    where m.produccion_id = p_id and m.tipo in ('produccion', 'consumo_produccion')
    group by m.insumo_id, m.presentacion_id
    order by min(m.id)
  loop
    insert into public.movimientos_inventario (fecha, tipo, insumo_id, presentacion_id, cantidad, produccion_id, motivo)
    values (v_p.fecha, 'ajuste', v_mov.insumo_id, v_mov.presentacion_id, -v_mov.cantidad, p_id, v_texto)
    returning id into v_id;
    v_nuevos := v_nuevos || v_id;
    if v_mov.insumo_id is not null then
      v_insumos := v_insumos + 1;
    end if;
    if v_valorizada and v_mov.insumo_id is not null then
      perform privado.devolver_insumo(p_id, v_id);
    elsif v_valorizada then
      perform privado.sacar_lote(p_id, v_id, 'producción anulada: ' || v_motivo);
    end if;
  end loop;
  delete from public.inventario_pendientes
  where movimiento_id in (select m.id from public.movimientos_inventario m where m.produccion_id = p_id);

  -- Solo si las capas movieron algo distinto de lo que se reversó.
  foreach v_id in array v_nuevos loop
    if privado.armar_movimiento_inventario(v_id) is not null then
      perform privado.encolar_inventario('ajuste_costo_inventario', 'movimientos_inventario', v_id, v_texto);
    end if;
  end loop;

  update public.producciones
  set anulada_en = now(), anulada_por = (select auth.uid()), motivo_anulacion = v_motivo
  where id = p_id;

  return jsonb_build_object('produccion_id', p_id, 'insumos', v_insumos, 'repetido', false,
    'existencia', privado.existencia_producto(v_p.presentacion_id));
end;
$$;

create function privado.existencia_producto(p_presentacion_id bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(m.cantidad), 0) from public.movimientos_inventario m where m.presentacion_id = p_presentacion_id;
$$;

-- -----------------------------------------------------------------------------
-- Ver una producción, y qué pasaría al anularla. Cantidades, nunca costos.
-- -----------------------------------------------------------------------------
create function privado.detalle_produccion(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_p public.producciones;
  v_ultimo bigint;
begin
  if not (privado.tiene_permiso('produccion') or privado.tiene_permiso('inventario')) then
    raise exception 'No tienes permiso para ver la producción.' using errcode = '42501';
  end if;
  select * into v_p from public.producciones where id = p_id;
  if not found then
    return null;
  end if;
  select max(m.id) into v_ultimo from public.movimientos_inventario m
  where m.produccion_id = p_id and m.tipo in ('produccion', 'consumo_produccion');

  return jsonb_build_object(
    'id', v_p.id,
    'fecha', v_p.fecha,
    'presentacion_id', v_p.presentacion_id,
    'producto', privado.nombre_item(null, v_p.presentacion_id),
    'cantidad', v_p.cantidad,
    'procesos_por', v_p.procesos_por,
    'nota', v_p.nota,
    'creado_en', v_p.creado_en,
    'creado_por', (select nullif(f.nombre, '') from public.perfiles f where f.id = v_p.creado_por),
    'anulada_en', v_p.anulada_en,
    'anulada_por', (select nullif(f.nombre, '') from public.perfiles f where f.id = v_p.anulada_por),
    'motivo_anulacion', v_p.motivo_anulacion,
    'insumos', (
      select coalesce(jsonb_agg(jsonb_build_object('insumo_id', x.insumo_id, 'nombre', x.nombre, 'cantidad', x.cantidad, 'unidad', x.unidad)
        order by x.orden), '[]'::jsonb)
      from (
        select m.insumo_id, i.nombre, i.unidad_base as unidad, -sum(m.cantidad) as cantidad, min(m.id) as orden
        from public.movimientos_inventario m join public.insumos i on i.id = m.insumo_id
        where m.produccion_id = p_id and m.tipo = 'consumo_produccion'
        group by m.insumo_id, i.nombre, i.unidad_base
      ) x),
    'existencia', privado.existencia_producto(v_p.presentacion_id),
    'mes_cerrado', exists (
      select 1 from public.periodos_contables k
      where k.anio = extract(year from v_p.fecha) and k.mes = extract(month from v_p.fecha) and k.estado = 'cerrado'),
    -- Lo que se contó a mano después de registrarla: el conteo ya pudo corregir el error.
    'contados_despues', (
      select coalesce(jsonb_agg(distinct privado.nombre_item(m.insumo_id, m.presentacion_id)), '[]'::jsonb)
      from public.movimientos_inventario m
      where m.id > v_ultimo and m.tipo = 'ajuste'
        and num_nonnulls(m.produccion_id, m.pedido_id, m.compra_id, m.evento_venta_id) = 0
        and exists (
          select 1 from public.movimientos_inventario g
          where g.produccion_id = p_id
            and g.insumo_id is not distinct from m.insumo_id and g.presentacion_id is not distinct from m.presentacion_id))
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- RPC públicas y privilegios
-- -----------------------------------------------------------------------------
create function public.anular_produccion(p_id bigint, p_motivo text)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.anular_produccion(p_id, p_motivo); $$;

create function public.detalle_produccion(p_id bigint)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.detalle_produccion(p_id); $$;

revoke all on function
  privado.lote_anulado(bigint), privado.devolver_insumo(bigint, bigint), privado.sacar_lote(bigint, bigint, text),
  privado.existencia_producto(bigint), privado.anular_produccion(bigint, text), privado.detalle_produccion(bigint)
from public, anon;
grant execute on function privado.anular_produccion(bigint, text), privado.detalle_produccion(bigint)
to authenticated, service_role;

revoke all on function public.anular_produccion(bigint, text), public.detalle_produccion(bigint) from public, anon;
grant execute on function public.anular_produccion(bigint, text), public.detalle_produccion(bigint) to authenticated;
