-- =============================================================================
-- Contabilidad, fase 4b: merma normal o por accidente, costos indirectos por
-- categoría, costo de referencia del insumo que se actualiza solo y precios
-- activos para avisar de lo que se vende por debajo del costo.
--
-- Aditiva: columnas, una tabla, un hecho contable y funciones nuevas o
-- reemplazadas. No toca comprobantes ni capas existentes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Guardas: cuentas que esta migración necesita encontrar
-- -----------------------------------------------------------------------------
-- Provisional, por confirmar con la contadora: el desperdicio fuera de lo normal
-- no es costo del inventario (NIIF para pymes 13.13); va a un gasto aparte.
insert into public.cuentas_contables (codigo, nombre, naturaleza, exige_tercero, cuenta_padre_id) values
  ('539599', 'Mermas por accidente', 'debito', false, (select id from public.cuentas_contables where codigo = '5'))
on conflict (codigo) do nothing;

do $$
begin
  if (
    select count(*) from public.cuentas_contables
    where codigo in ('539599', '612095') and activo and acepta_movimiento
  ) <> 2 then
    raise exception 'Las cuentas 539599 y 612095 deben existir, estar activas y recibir movimientos antes de aplicar la migración.';
  end if;
end $$;

-- =============================================================================
-- A. Merma normal o por accidente
-- =============================================================================
-- Vacío es "normal": así quedan las mermas anteriores y las que lleguen de una
-- versión vieja de la app guardadas sin conexión.
alter table public.movimientos_inventario
  add column clase_merma text,
  add constraint movimientos_inventario_clase_merma_check
    check (clase_merma in ('normal', 'accidente')),
  add constraint movimientos_inventario_clase_merma_solo_merma_check
    check (clase_merma is null or tipo = 'merma');

insert into public.eventos_contables (codigo, nombre, descripcion, tipo_comprobante, orden) values
  ('merma_accidente', 'Merma por accidente',
   'Producto o insumo que se perdió por algo fuera de lo común. No es costo de lo vendido: va a un gasto aparte.', 'IN', 145);

insert into public.reglas_contables (evento, orden, lado, origen_cuenta, cuenta_id, importe, con_tercero) values
  ('merma_accidente', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '539599'), 'costo', false),
  ('merma_accidente', 20, 'credito', 'cuenta_del_item', null, 'salida', false);

-- La anterior, más la merma por accidente.
create or replace function privado.evento_de_movimiento(p_m public.movimientos_inventario)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_m.tipo in ('produccion', 'consumo_produccion') then null
    when p_m.compra_id is not null then case when p_m.tipo = 'ajuste' then 'ajuste_costo_inventario' end
    when p_m.tipo = 'venta' then 'costo_venta'
    when p_m.tipo = 'merma' then case when p_m.clase_merma = 'accidente' then 'merma_accidente' else 'merma_inventario' end
    when p_m.cantidad < 0 then 'faltante_inventario'
    when p_m.tipo = 'ajuste' and (p_m.pedido_id is not null or p_m.evento_venta_id is not null) then 'costo_venta'
    else 'sobrante_inventario'
  end;
$$;

-- =============================================================================
-- B. Tratamiento por categoría y costos indirectos
-- =============================================================================
-- "gasto": lo de siempre. "costo_indirecto": lo pagado entra a una cuenta de
-- costos de producción y se reparte entre lo producido con una cifra por unidad
-- que fija la contadora. Sin cifra no se reparte nada.
alter table public.categorias_finanzas
  add column tratamiento text not null default 'gasto',
  add column tasa_por_unidad numeric(14, 4),
  add constraint categorias_finanzas_tratamiento_check
    check (tratamiento in ('gasto', 'costo_indirecto')),
  add constraint categorias_finanzas_tasa_por_unidad_check
    check (tasa_por_unidad > 0),
  add constraint categorias_finanzas_tasa_solo_indirecto_check
    check (tratamiento = 'costo_indirecto' or tasa_por_unidad is null),
  add constraint categorias_finanzas_indirecto_solo_gasto_check
    check (tratamiento = 'gasto' or tipo = 'gasto');

-- Una categoría que se reparte entre lo producido debe ir a una cuenta de costos
-- de producción: por el débito entra lo pagado y por el crédito sale lo
-- repartido; el saldo es la diferencia que revisa la contadora.
create function privado.validar_tratamiento_categoria()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (new.tratamiento, new.tasa_por_unidad) is distinct from (old.tratamiento, old.tasa_por_unidad)
     and (select auth.uid()) is not null then
    perform privado.exigir_edicion_contable();
  end if;
  if tg_op = 'INSERT' and new.tratamiento <> 'gasto' and (select auth.uid()) is not null then
    perform privado.exigir_edicion_contable();
  end if;
  if new.tratamiento = 'costo_indirecto' and not exists (
    select 1 from public.cuentas_contables k where k.id = new.cuenta_id and k.codigo like '7%'
  ) then
    raise exception 'La categoría «%» se reparte entre lo producido: su cuenta debe ser de costos de producción (las que empiezan por 7).',
      new.nombre using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger validar_tratamiento
before insert or update of tratamiento, tasa_por_unidad, cuenta_id, tipo on public.categorias_finanzas
for each row execute function privado.validar_tratamiento_categoria();

-- Lo que cada lote absorbió, fijo: cambiar la cifra después, o rehacer las
-- capas, no cambia lotes pasados.
create table public.produccion_indirectos (
  id bigint generated always as identity primary key,
  produccion_id bigint not null references public.producciones (id) on delete restrict,
  categoria_id bigint not null references public.categorias_finanzas (id) on delete restrict,
  cuenta_id bigint not null references public.cuentas_contables (id) on delete restrict,
  tasa numeric(14, 4) not null check (tasa > 0),
  unidades numeric(14, 3) not null check (unidades > 0),
  valor numeric(14, 2) not null check (valor >= 0),
  creado_en timestamptz not null default now(),
  unique (produccion_id, categoria_id)
);
create index produccion_indirectos_categoria_id_idx on public.produccion_indirectos (categoria_id);
create index produccion_indirectos_cuenta_id_idx on public.produccion_indirectos (cuenta_id);

-- Se fija al registrar la producción, antes de que entren sus movimientos.
create function privado.fijar_indirectos_de_produccion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.produccion_indirectos (produccion_id, categoria_id, cuenta_id, tasa, unidades, valor)
  select new.id, c.id, c.cuenta_id, c.tasa_por_unidad, new.cantidad, round(c.tasa_por_unidad * new.cantidad, 2)
  from public.categorias_finanzas c
  where c.tratamiento = 'costo_indirecto' and c.activo and c.tasa_por_unidad is not null and c.cuenta_id is not null
  order by c.id;
  return null;
end;
$$;

create trigger fijar_indirectos
after insert on public.producciones
for each row execute function privado.fijar_indirectos_de_produccion();

-- La anterior, más los indirectos que el lote absorbió.
create or replace function privado.valorizar_produccion(p_produccion_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.producciones;
  v_m public.movimientos_inventario;
  v_entrada bigint;
  v_insumos numeric := 0;
  v_procesos numeric;
  v_indirectos numeric;
  v_sin_valor boolean;
  v_omitidos integer;
  v_estimado boolean;
begin
  select * into v_p from public.producciones where id = p_produccion_id;
  if not found then
    raise exception 'La producción no existe.' using errcode = 'P0001';
  end if;
  select m.id into v_entrada from public.movimientos_inventario m
  where m.produccion_id = p_produccion_id and m.tipo = 'produccion' order by m.id limit 1;

  for v_m in
    select * from public.movimientos_inventario m
    where m.produccion_id = p_produccion_id and m.tipo = 'consumo_produccion' order by m.id
  loop
    v_insumos := v_insumos + privado.consumir_capas(v_m.insumo_id, null, -v_m.cantidad, v_m.id, v_m.fecha);
  end loop;

  select x.valor, x.sin_valor into v_procesos, v_sin_valor from privado.procesos_de_produccion(p_produccion_id) x;
  select coalesce(sum(x.valor), 0) into v_indirectos
  from public.produccion_indirectos x where x.produccion_id = p_produccion_id;
  select count(*) into v_omitidos
  from privado.plan_produccion(v_p.presentacion_id, v_p.cantidad) pl
  where pl.motivo is not null and pl.motivo not in ('proceso', 'proceso_delegable');
  select exists (
    select 1 from public.inventario_consumos s
    join public.movimientos_inventario m on m.id = s.movimiento_id
    join public.inventario_capas c on c.id = s.capa_id
    where m.produccion_id = p_produccion_id and (c.estimado or c.origen = 'descubierto')
  ) into v_estimado;

  -- "Incompleto" se decide con lo de la receta: un lote que solo lleva indirectos sigue sin su costo.
  perform privado.crear_capa(null, v_p.presentacion_id, v_p.fecha, 'produccion', v_p.cantidad,
    v_insumos + v_procesos + v_indirectos, v_estimado, v_omitidos > 0 or v_sin_valor or v_insumos + v_procesos = 0,
    v_entrada, null, p_produccion_id);
  perform privado.encolar_inventario('produccion', 'producciones', p_produccion_id,
    'Producción #' || p_produccion_id || ' · ' || privado.nombre_item(null, v_p.presentacion_id));
end;
$$;

insert into public.reglas_contables (evento, orden, lado, origen_cuenta, cuenta_id, importe, con_tercero) values
  ('produccion', 60, 'credito', 'cuenta_del_item', null, 'indirecto', false);

-- La anterior, más lo repartido de cada categoría de costo indirecto.
create or replace function privado.armar_produccion(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_p public.producciones;
  v_capa public.inventario_capas;
  v_insumos jsonb;
  v_materiales numeric;
  v_indirectos jsonb;
  v_repartido numeric;
begin
  select * into v_p from public.producciones where id = p_id;
  if not found then
    return null;
  end if;
  select * into v_capa from public.inventario_capas c where c.produccion_id = p_id;
  if not found or v_capa.costo_total = 0 then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('clave', 'insumo', 'valor', x.valor, 'cuenta_id', x.cuenta_id, 'detalle', x.nombre) order by x.nombre), '[]'::jsonb),
         coalesce(sum(x.valor), 0)
  into v_insumos, v_materiales
  from (
    select coalesce(c.cuenta_id, privado.cuenta_inventario_item(c.insumo_id, null)) as cuenta_id, i.nombre, sum(s.costo) as valor
    from public.inventario_consumos s
    join public.movimientos_inventario m on m.id = s.movimiento_id
    join public.inventario_capas c on c.id = s.capa_id
    join public.insumos i on i.id = c.insumo_id
    where m.produccion_id = p_id and m.tipo = 'consumo_produccion'
    group by 1, 2
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object('clave', 'indirecto', 'valor', x.valor, 'cuenta_id', x.cuenta_id, 'detalle', k.nombre) order by k.nombre), '[]'::jsonb),
         coalesce(sum(x.valor), 0)
  into v_indirectos, v_repartido
  from public.produccion_indirectos x join public.categorias_finanzas k on k.id = x.categoria_id
  where x.produccion_id = p_id and x.valor > 0;

  return jsonb_build_object(
    'evento', 'produccion',
    'fecha', v_p.fecha,
    'descripcion', 'Producción #' || p_id || ' · ' || rtrim(rtrim(v_p.cantidad::text, '0'), '.') || ' de '
      || privado.nombre_item(null, v_p.presentacion_id),
    'tercero_id', null,
    'importes', v_insumos || v_indirectos || jsonb_build_array(
      jsonb_build_object('clave', 'lote', 'valor', v_capa.costo_total,
        'cuenta_id', coalesce(v_capa.cuenta_id, privado.cuenta_inventario_item(null, v_p.presentacion_id)),
        'detalle', privado.nombre_item(null, v_p.presentacion_id)),
      jsonb_build_object('clave', 'materiales', 'valor', v_materiales, 'detalle', 'Insumos del lote'),
      jsonb_build_object('clave', 'servicios', 'valor', v_capa.costo_total - v_materiales - v_repartido,
        'detalle', 'Procesos hechos por terceros'))
  );
end;
$$;

-- Cómo se lleva una categoría de gasto y con qué cifra se reparte.
create function privado.fijar_tratamiento(p_categoria_id bigint, p_tratamiento text, p_tasa numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.categorias_finanzas;
  v_tasa numeric := p_tasa;
begin
  perform privado.exigir_edicion_contable();
  if p_tratamiento is null or p_tratamiento not in ('gasto', 'costo_indirecto') then
    raise exception 'Elige si va como gasto o como costo de lo producido.' using errcode = 'P0001';
  end if;
  select * into v_c from public.categorias_finanzas where id = p_categoria_id for update;
  if not found then
    raise exception 'La categoría no existe.' using errcode = 'P0001';
  end if;
  if v_c.tipo <> 'gasto' then
    raise exception 'Solo las categorías de gasto se pueden llevar al costo de lo producido.' using errcode = 'P0001';
  end if;
  if p_tratamiento = 'gasto' then
    v_tasa := null;
  elsif v_tasa is not null and v_tasa <= 0 then
    raise exception 'La cifra por unidad producida debe ser mayor que cero.' using errcode = 'P0001';
  end if;
  if p_tratamiento = 'costo_indirecto' and not exists (
    select 1 from public.cuentas_contables k where k.id = v_c.cuenta_id and k.codigo like '7%'
  ) then
    raise exception 'Primero asígnale a «%» una cuenta de costos de producción (las que empiezan por 7).', v_c.nombre
      using errcode = 'P0001';
  end if;

  update public.categorias_finanzas set tratamiento = p_tratamiento, tasa_por_unidad = v_tasa where id = p_categoria_id;
  return jsonb_build_object('id', p_categoria_id, 'tratamiento', p_tratamiento, 'tasa_por_unidad', v_tasa);
end;
$$;

-- La anterior, más el tratamiento y la cifra de cada categoría.
create or replace function privado.mapa_contable()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'categorias', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'nombre', c.nombre, 'tipo', c.tipo, 'uso', c.uso, 'activo', c.activo, 'cuenta_id', c.cuenta_id,
        'concepto_retencion', c.concepto_retencion, 'tratamiento', c.tratamiento, 'tasa_por_unidad', c.tasa_por_unidad
      ) order by c.tipo, c.nombre), '[]'::jsonb) from public.categorias_finanzas c),
    'metodos_pago', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'nombre', m.nombre, 'activo', m.activo, 'cuenta_tesoreria_id', m.cuenta_tesoreria_id
      ) order by m.orden, m.nombre), '[]'::jsonb) from public.metodos_pago m),
    'productos', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'nombre', p.nombre, 'activo', p.activo, 'cuenta_id', p.cuenta_ingreso_id,
        'cuenta_costo_id', p.cuenta_costo_id
      ) order by p.nombre), '[]'::jsonb) from public.productos p),
    'inventario', (
      select jsonb_build_object(
        'insumos_cuenta_id', a.cuenta_inventario_insumos_id,
        'empaques_cuenta_id', a.cuenta_inventario_empaques_id,
        'productos_cuenta_id', a.cuenta_inventario_productos_id,
        'insumos', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', i.id, 'nombre', i.nombre, 'tipo', i.tipo, 'activo', i.activo, 'cuenta_id', i.cuenta_inventario_id
          ) order by i.nombre), '[]'::jsonb) from public.insumos i where i.tipo <> 'proceso'))
      from public.ajustes_contables a),
    'activos_cuenta_id', (select a.cuenta_activos_id from public.ajustes_contables a)
  );
end;
$$;

-- =============================================================================
-- C. Costo de referencia del insumo: el de su última compra
-- =============================================================================
-- Es el costo que usan las recetas y los precios. Toma lo que la última compra
-- registrada llevó al inventario (lo mismo que vale su capa). Si al insumo no le
-- queda ninguna compra, no toca lo que haya.
create function privado.refrescar_costo_referencia(p_insumo_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_costo numeric;
begin
  select round(l.costo / l.cantidad_base, 4) into v_costo
  from public.compra_lineas l
  join public.compras c on c.id = l.compra_id and c.estado = 'registrada'
  where l.destino = 'insumo' and l.insumo_id = p_insumo_id
  order by c.fecha desc, l.id desc limit 1;
  if v_costo is null then
    return;
  end if;
  insert into public.insumo_costos as k (insumo_id, costo_unitario, estado_dato)
  values (p_insumo_id, v_costo, 'confirmado')
  on conflict (insumo_id) do update
  set costo_unitario = excluded.costo_unitario, estado_dato = 'confirmado'
  where k.costo_unitario is distinct from excluded.costo_unitario or k.estado_dato <> 'confirmado';
end;
$$;

create function privado.costo_referencia_por_compra()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.refrescar_costo_referencia(new.insumo_id);
  return null;
end;
$$;

create trigger zz_costo_referencia
after insert on public.compra_lineas
for each row when (new.destino = 'insumo')
execute function privado.costo_referencia_por_compra();

-- Al anular una compra, cada insumo vuelve al costo de su compra anterior.
create function privado.costo_referencia_por_anulacion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.refrescar_costo_referencia(l.insumo_id)
  from (select distinct x.insumo_id from public.compra_lineas x where x.compra_id = new.id and x.destino = 'insumo') l;
  return null;
end;
$$;

create trigger zz_costo_referencia
after update of estado on public.compras
for each row when (new.estado is distinct from old.estado)
execute function privado.costo_referencia_por_anulacion();

-- =============================================================================
-- D. Precios activos, para avisar de lo que se vende por debajo del costo
-- =============================================================================
-- Las reglas de precio solo las lee la administración; quien lleva la
-- contabilidad necesita los precios activos para compararlos con el costo real.
create function privado.precios_activos()
returns table (regla_id bigint, presentacion_id bigint, precio_unitario numeric, regla text, cliente text, canal text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_ver_costos();
  return query
  select r.id, r.presentacion_id, r.precio_unitario, r.nombre, c.nombre, r.canal
  from public.reglas_precio r
  left join public.clientes c on c.id = r.cliente_id
  where r.estado = 'activa' and r.precio_unitario is not null
  order by r.id;
end;
$$;

-- =============================================================================
-- RPC públicas
-- =============================================================================
create function public.precios_activos()
returns table (regla_id bigint, presentacion_id bigint, precio_unitario numeric, regla text, cliente text, canal text)
language sql stable security invoker set search_path = ''
as $$ select * from privado.precios_activos(); $$;

create function public.fijar_tratamiento(p_categoria_id bigint, p_tratamiento text, p_tasa numeric default null)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.fijar_tratamiento(p_categoria_id, p_tratamiento, p_tasa); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function privado.fijar_tratamiento(bigint, text, numeric), privado.precios_activos()
to authenticated, service_role;

revoke all on function public.fijar_tratamiento(bigint, text, numeric), public.precios_activos() from public, anon;
grant execute on function public.fijar_tratamiento(bigint, text, numeric), public.precios_activos() to authenticated;

-- Solo lectura: lo escribe el registro de la producción.
revoke all on public.produccion_indirectos from anon, authenticated;
grant all on public.produccion_indirectos to service_role;
grant select on public.produccion_indirectos to authenticated;

alter table public.produccion_indirectos enable row level security;
create policy "produccion_indirectos: ver" on public.produccion_indirectos for select to authenticated
  using ((select privado.ve_contabilidad()));

-- -----------------------------------------------------------------------------
-- Costo de referencia de los insumos que ya tienen compras
-- -----------------------------------------------------------------------------
do $$
begin
  perform privado.refrescar_costo_referencia(i.id)
  from public.insumos i
  where exists (
    select 1 from public.compra_lineas l
    join public.compras c on c.id = l.compra_id and c.estado = 'registrada'
    where l.destino = 'insumo' and l.insumo_id = i.id
  );
end $$;
