-- =============================================================================
-- Devuelve la migración 20261231200000_anular_produccion.sql
--
-- No es una migración: `supabase db push` no la corre. Se usa solo si la
-- anulación de producciones sale mal y mientras esa sea la última migración
-- aplicada. Pasos en docs/SUPABASE.md.
--
-- Deja las funciones, los permisos y las columnas como estaban. No borra
-- producciones ni movimientos. Si ya se anuló alguna, se niega: sin la marca,
-- esa producción volvería a contar en el costo y en los libros.
-- =============================================================================
do $$
begin
  if exists (select 1 from public.producciones where anulada_en is not null) then
    raise exception 'Ya hay producciones anuladas: no se puede devolver sin descuadrar el costo. Devuelve solo la app y deja la base como está.';
  end if;
end;
$$;

-- Las funciones, como estaban antes.
create or replace function privado.evento_de_movimiento(p_m movimientos_inventario)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_m.tipo in ('produccion', 'consumo_produccion') then null
    when p_m.compra_id is not null then case when p_m.tipo = 'ajuste' then 'ajuste_costo_inventario' end
    when p_m.tipo = 'venta' then 'costo_venta'
    when p_m.tipo = 'merma' then case when p_m.clase_merma = 'accidente' then 'merma_accidente' else 'merma_inventario' end
    when p_m.cantidad < 0 then 'faltante_inventario'
    when p_m.tipo = 'ajuste' and (p_m.pedido_id is not null or p_m.evento_venta_id is not null) then 'costo_venta'
    else 'sobrante_inventario'
  end;
$function$
;

create or replace function privado.ultimo_costo(p_insumo_id bigint, p_presentacion_id bigint)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select c.costo_total / c.cantidad from public.inventario_capas c
     where c.insumo_id is not distinct from p_insumo_id and c.presentacion_id is not distinct from p_presentacion_id
       and c.origen <> 'descubierto' and c.cantidad > 0 and c.costo_total > 0
     order by c.fecha desc, c.id desc limit 1),
    (select k.costo_unitario from public.insumo_costos k where k.insumo_id = p_insumo_id),
    0);
$function$
;

create or replace function privado.valorizar(p_movimiento_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_m public.movimientos_inventario;
begin
  select * into v_m from public.movimientos_inventario where id = p_movimiento_id;
  if not found or v_m.tipo = 'consumo_produccion' then
    return; -- los consumos van con su producción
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
$function$
;

create or replace function privado.armar_movimiento_inventario(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  if v_evento = 'ajuste_costo_inventario' then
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

  if jsonb_array_length(v_importes) = 0 or (v_sale = 0 and v_entra = 0) then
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
$function$
;

create or replace function privado.hechos_contables(p_fecha date)
 RETURNS TABLE(fecha date, prioridad integer, id bigint, evento text, tabla text, resumen text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    from public.producciones o
    union all
    select i.fecha, 3, i.id, privado.evento_de_movimiento(i), 'movimientos_inventario',
           coalesce(i.motivo, 'Movimiento de inventario')
    from public.movimientos_inventario i where privado.evento_de_movimiento(i) is not null
    union all
    select r.fecha, 3, r.id, 'ajuste_costo_inventario', 'inventario_regularizaciones', 'Ajuste de costo de inventario'
    from public.inventario_regularizaciones r where r.costo_real <> r.costo_estimado
  ) hechos
  where hechos.fecha >= p_fecha;
$function$
;

create or replace function privado.capas_de_item(p_insumo_id bigint, p_presentacion_id bigint)
 RETURNS TABLE(id bigint, fecha date, origen text, cantidad numeric, saldo numeric, costo_total numeric, costo_unitario numeric, estimado boolean, incompleto boolean, agotada_en date, proveedor text, compra_id bigint, produccion_id bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  order by c.fecha, c.id;
end;
$function$
;

create or replace function privado.costo_real_productos()
 RETURNS TABLE(presentacion_id bigint, ultimo_costo numeric, ultimo_fecha date, ultimo_estimado boolean, ultimo_incompleto boolean, en_uso_costo numeric, en_uso_fecha date, existencia_valor numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;

create or replace function privado.seguimiento_dias(p_desde date, p_hasta date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    where p.fecha between p_desde and p_hasta group by 1
  ),
  inventario as (
    select m.fecha,
           count(*) filter (where m.tipo = 'merma') as mermas,
           count(*) filter (where m.tipo = 'ajuste') as conteos
    from public.movimientos_inventario m
    where m.fecha between p_desde and p_hasta and m.tipo in ('merma', 'ajuste')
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
$function$
;

-- Lo que agregó la migración.
drop function public.anular_produccion(bigint, text), public.detalle_produccion(bigint);
drop function privado.anular_produccion(bigint, text), privado.detalle_produccion(bigint),
  privado.devolver_insumo(bigint, bigint), privado.sacar_lote(bigint, bigint, text),
  privado.existencia_producto(bigint), privado.lote_anulado(bigint);

alter table public.producciones
  drop constraint producciones_anulacion_con_motivo_check,
  drop column anulada_en,
  drop column anulada_por,
  drop column motivo_anulacion;

grant insert, update, delete on public.producciones to authenticated;
create policy "producciones: registrar" on public.producciones for insert to authenticated
  with check ((select privado.tiene_permiso('produccion')) and creado_por = (select auth.uid()));
create policy "producciones: editar admin" on public.producciones for update to authenticated
  using ((select privado.es_admin())) with check ((select privado.es_admin()));
create policy "producciones: borrar admin" on public.producciones for delete to authenticated
  using ((select privado.es_admin()));
