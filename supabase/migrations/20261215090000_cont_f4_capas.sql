-- =============================================================================
-- Contabilidad, fase 4a: inventario valorizado por capas (PEPS) y costos
--
-- Hasta aquí el inventario se llevaba solo en cantidades. Desde esta migración
-- cada entrada crea una capa con su costo y cada salida gasta primero la capa
-- más antigua. Con eso salen el costo de cada lote producido, el costo de lo
-- vendido y el valor del inventario a una fecha.
--
-- Regla que todo respeta: cada cambio en las capas tiene un comprobante del
-- mismo valor, así que la suma de lo que queda en las capas de una cuenta es
-- el saldo de esa cuenta en los libros (salvo lo que esté por contabilizar).
--
-- Nada de esto puede bloquear a quien registra: si la valorización falla, el
-- movimiento se guarda igual y queda anotado en inventario_pendientes.
--
-- Ojo: en producción todo UPDATE o DELETE necesita WHERE (extensión safeupdate).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Guardas: cuentas que esta migración necesita encontrar
-- -----------------------------------------------------------------------------
-- Provisional, por confirmar con la contadora: recibe la diferencia cuando algo
-- se gastó sin existencias a un costo estimado y después llegó el costo real.
insert into public.cuentas_contables (codigo, nombre, naturaleza, exige_tercero, cuenta_padre_id) values
  ('612099', 'Ajustes de costo de inventario', 'debito', false, (select id from public.cuentas_contables where codigo = '6'))
on conflict (codigo) do nothing;

do $$
begin
  if (
    select count(*) from public.cuentas_contables
    where codigo in ('143005', '429505', '539595', '612095', '612099', '710505', '740505') and activo and acepta_movimiento
  ) <> 7 then
    raise exception 'Las cuentas 143005, 429505, 539595, 612095, 612099, 710505 y 740505 deben existir, estar activas y recibir movimientos antes de aplicar la migración.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Columnas nuevas
-- -----------------------------------------------------------------------------
-- A qué cuenta va el costo de lo vendido de cada producto.
alter table public.productos
  add column cuenta_costo_id bigint references public.cuentas_contables (id) on delete restrict;
create index productos_cuenta_costo_id_idx on public.productos (cuenta_costo_id);

-- A qué cuenta entra el producto terminado.
alter table public.ajustes_contables
  add column cuenta_inventario_productos_id bigint references public.cuentas_contables (id) on delete restrict;
create index ajustes_contables_cuenta_inventario_productos_id_idx
  on public.ajustes_contables (cuenta_inventario_productos_id);

-- Qué venta de feria originó (o deshizo) el movimiento. Sin llave foránea: la
-- venta puede borrarse y el libro de inventario no se toca.
alter table public.movimientos_inventario add column evento_venta_id bigint;
create index movimientos_inventario_evento_venta_id_idx on public.movimientos_inventario (evento_venta_id);

update public.ajustes_contables
set cuenta_inventario_productos_id = (select id from public.cuentas_contables where codigo = '143005')
where id = 1;

-- El costo de cada producto, espejo de su cuenta de ingresos (4120xx → 6120xx).
update public.productos p
set cuenta_costo_id = k.id
from public.cuentas_contables i
join public.cuentas_contables k on k.codigo = '61' || substr(i.codigo, 3) and k.activo and k.acepta_movimiento
where i.id = p.cuenta_ingreso_id and i.codigo like '41%' and p.cuenta_costo_id is null;

-- -----------------------------------------------------------------------------
-- Tablas
-- -----------------------------------------------------------------------------
-- Una capa por cada entrada con costo. El costo se lleva en totales a dos
-- decimales (no en unitarios) para que cuadre al centavo con los libros.
-- "descubierto": una por ítem, con saldo negativo, cuando se gasta más de lo
-- que hay; su costo es estimado hasta que llega la entrada que lo cubre.
create table public.inventario_capas (
  id bigint generated always as identity primary key,
  insumo_id bigint references public.insumos (id) on delete restrict,
  presentacion_id bigint references public.presentaciones (id) on delete restrict,
  fecha date not null,
  origen text not null check (origen in ('compra', 'produccion', 'ajuste', 'descubierto')),
  -- Cuenta de inventario del ítem cuando nació la capa: por ahí entra y por ahí sale.
  cuenta_id bigint references public.cuentas_contables (id) on delete restrict,
  movimiento_id bigint references public.movimientos_inventario (id) on delete restrict,
  compra_linea_id bigint references public.compra_lineas (id) on delete restrict,
  produccion_id bigint references public.producciones (id) on delete restrict,
  cantidad numeric(14, 4) not null check (cantidad >= 0),
  saldo numeric(14, 4) not null,
  costo_total numeric(14, 2) not null check (costo_total >= 0),
  costo_saldo numeric(14, 2) not null,
  -- El costo no viene de un documento (último costo conocido).
  estimado boolean not null default false,
  -- Lote al que le faltó costo de la receta (líneas sin descontar o sin valor).
  incompleto boolean not null default false,
  agotada_en date,
  creado_en timestamptz not null default now(),
  check (num_nonnulls(insumo_id, presentacion_id) = 1),
  check ((origen = 'descubierto' and saldo <= 0 and cantidad = 0) or (origen <> 'descubierto' and saldo >= 0 and saldo <= cantidad))
);
create index inventario_capas_insumo_id_idx on public.inventario_capas (insumo_id, fecha, id);
create index inventario_capas_presentacion_id_idx on public.inventario_capas (presentacion_id, fecha, id);
create index inventario_capas_cuenta_id_idx on public.inventario_capas (cuenta_id);
create index inventario_capas_movimiento_id_idx on public.inventario_capas (movimiento_id);
create index inventario_capas_compra_linea_id_idx on public.inventario_capas (compra_linea_id);
create index inventario_capas_produccion_id_idx on public.inventario_capas (produccion_id);
create unique index inventario_capas_descubierto_insumo on public.inventario_capas (insumo_id)
  where origen = 'descubierto' and insumo_id is not null;
create unique index inventario_capas_descubierto_presentacion on public.inventario_capas (presentacion_id)
  where origen = 'descubierto' and presentacion_id is not null;

-- Cuando una entrada cubre lo que se había gastado sin existencias.
create table public.inventario_regularizaciones (
  id bigint generated always as identity primary key,
  fecha date not null,
  capa_descubierto_id bigint not null references public.inventario_capas (id) on delete restrict,
  capa_id bigint not null references public.inventario_capas (id) on delete restrict,
  cantidad numeric(14, 4) not null check (cantidad > 0),
  costo_estimado numeric(14, 2) not null,
  costo_real numeric(14, 2) not null,
  creado_en timestamptz not null default now()
);
create index inventario_regularizaciones_capa_descubierto_id_idx on public.inventario_regularizaciones (capa_descubierto_id);
create index inventario_regularizaciones_capa_id_idx on public.inventario_regularizaciones (capa_id);

-- De qué capa salió cada salida. Libro con signo: una devolución es una fila
-- negativa contra la misma capa. Valor del inventario a una fecha =
-- suma de costo_total de las capas − suma de costo de los consumos, hasta esa fecha.
create table public.inventario_consumos (
  id bigint generated always as identity primary key,
  capa_id bigint not null references public.inventario_capas (id) on delete restrict,
  -- Nulo en las dos filas con que una entrada cubre un descubierto.
  movimiento_id bigint references public.movimientos_inventario (id) on delete restrict,
  fecha date not null,
  cantidad numeric(14, 4) not null check (cantidad <> 0),
  costo numeric(14, 2) not null,
  revierte_consumo_id bigint references public.inventario_consumos (id) on delete restrict,
  regularizacion_id bigint references public.inventario_regularizaciones (id) on delete restrict,
  creado_en timestamptz not null default now()
);
create index inventario_consumos_capa_id_idx on public.inventario_consumos (capa_id);
create index inventario_consumos_movimiento_id_idx on public.inventario_consumos (movimiento_id);
create index inventario_consumos_revierte_consumo_id_idx on public.inventario_consumos (revierte_consumo_id);
create index inventario_consumos_regularizacion_id_idx on public.inventario_consumos (regularizacion_id);

-- Red de seguridad: movimientos que no se pudieron valorizar y por qué.
create table public.inventario_pendientes (
  movimiento_id bigint primary key references public.movimientos_inventario (id) on delete cascade,
  motivo text not null,
  creado_en timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Ayudas
-- -----------------------------------------------------------------------------
-- Un solo candado para todo el costeo: el volumen es pequeño y así no hay
-- interbloqueos entre recetas y compras que tocan los mismos insumos.
create function privado.bloquear_capas()
returns void
language sql
security definer
set search_path = ''
as $$ select pg_advisory_xact_lock(hashtextextended('inventario_capas', 0)); $$;

-- Mientras se reconstruyen las capas no se encola nada: los libros se rehacen aparte.
create function privado.capas_sin_contabilizar()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce(current_setting('monet.capas_sin_contabilizar', true), '') = '1'; $$;

create function privado.encolar_inventario(p_evento text, p_tabla text, p_id bigint, p_resumen text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_evento is null or privado.capas_sin_contabilizar() then
    return;
  end if;
  perform privado.encolar_contable(p_evento, p_tabla, p_id, 'contabilizar', p_resumen);
end;
$$;

create function privado.nombre_item(p_insumo_id bigint, p_presentacion_id bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select i.nombre from public.insumos i where i.id = p_insumo_id),
    (select p.nombre || case when (select count(*) from public.presentaciones x where x.producto_id = p.id) > 1
                             then ' · ' || r.nombre else '' end
     from public.presentaciones r join public.productos p on p.id = r.producto_id where r.id = p_presentacion_id),
    '?');
$$;

-- Cuenta de inventario de un ítem: la propia del insumo, la de su tipo o la de producto terminado.
create function privado.cuenta_inventario_item(p_insumo_id bigint, p_presentacion_id bigint)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_insumo_id is not null then (
      select coalesce(i.cuenta_inventario_id,
                      case when i.tipo = 'empaque' then a.cuenta_inventario_empaques_id else a.cuenta_inventario_insumos_id end)
      from public.insumos i cross join public.ajustes_contables a where i.id = p_insumo_id)
    else (select a.cuenta_inventario_productos_id from public.ajustes_contables a)
  end;
$$;

-- Último costo por unidad que se conoce de un ítem: el de su capa más reciente
-- con costo; si no hay, el de referencia del insumo; si no hay, cero.
create function privado.ultimo_costo(p_insumo_id bigint, p_presentacion_id bigint)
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
     order by c.fecha desc, c.id desc limit 1),
    (select k.costo_unitario from public.insumo_costos k where k.insumo_id = p_insumo_id),
    0);
$$;

-- Hecho contable que le corresponde a un movimiento de inventario (nulo: ninguno,
-- porque va con su producción o con su compra).
create function privado.evento_de_movimiento(p_m public.movimientos_inventario)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_m.tipo in ('produccion', 'consumo_produccion') then null
    when p_m.compra_id is not null then case when p_m.tipo = 'ajuste' then 'ajuste_costo_inventario' end
    when p_m.tipo = 'venta' then 'costo_venta'
    when p_m.tipo = 'merma' then 'merma_inventario'
    when p_m.cantidad < 0 then 'faltante_inventario'
    when p_m.tipo = 'ajuste' and (p_m.pedido_id is not null or p_m.evento_venta_id is not null) then 'costo_venta'
    else 'sobrante_inventario'
  end;
$$;

-- -----------------------------------------------------------------------------
-- Núcleo: crear una capa y gastar capas
-- -----------------------------------------------------------------------------
-- Crea una capa. Si el ítem tiene un descubierto abierto, la capa lo cubre
-- primero y la diferencia entre el costo real y el estimado queda como
-- regularización (decisión D9: no se recalcula hacia atrás).
create function privado.crear_capa(
  p_insumo_id bigint,
  p_presentacion_id bigint,
  p_fecha date,
  p_origen text,
  p_cantidad numeric,
  p_costo_total numeric,
  p_estimado boolean,
  p_incompleto boolean,
  p_movimiento_id bigint,
  p_compra_linea_id bigint default null,
  p_produccion_id bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capa public.inventario_capas;
  v_d public.inventario_capas;
  v_q numeric;
  v_real numeric;
  v_estimado numeric;
  v_reg bigint;
begin
  insert into public.inventario_capas (
    insumo_id, presentacion_id, fecha, origen, cuenta_id, movimiento_id, compra_linea_id, produccion_id,
    cantidad, saldo, costo_total, costo_saldo, estimado, incompleto)
  values (
    p_insumo_id, p_presentacion_id, p_fecha, p_origen, privado.cuenta_inventario_item(p_insumo_id, p_presentacion_id),
    p_movimiento_id, p_compra_linea_id, p_produccion_id,
    p_cantidad, p_cantidad, round(p_costo_total, 2), round(p_costo_total, 2), p_estimado, p_incompleto)
  returning * into v_capa;

  select * into v_d from public.inventario_capas c
  where c.origen = 'descubierto' and c.saldo < 0
    and c.insumo_id is not distinct from p_insumo_id and c.presentacion_id is not distinct from p_presentacion_id
  for update;
  if not found then
    return v_capa.id;
  end if;

  v_q := least(-v_d.saldo, v_capa.cantidad);
  v_real := case when v_q = v_capa.cantidad then v_capa.costo_total
                 else round(v_capa.costo_total * v_q / v_capa.cantidad, 2) end;
  v_estimado := case when v_q = -v_d.saldo then -v_d.costo_saldo
                     else round(-v_d.costo_saldo * v_q / -v_d.saldo, 2) end;

  insert into public.inventario_regularizaciones (fecha, capa_descubierto_id, capa_id, cantidad, costo_estimado, costo_real)
  values (p_fecha, v_d.id, v_capa.id, v_q, v_estimado, v_real)
  returning id into v_reg;

  update public.inventario_capas
  set saldo = saldo - v_q, costo_saldo = costo_saldo - v_real,
      agotada_en = case when saldo - v_q = 0 then p_fecha end
  where id = v_capa.id;
  update public.inventario_capas
  set saldo = saldo + v_q, costo_saldo = costo_saldo + v_estimado
  where id = v_d.id;

  insert into public.inventario_consumos (capa_id, fecha, cantidad, costo, regularizacion_id) values
    (v_capa.id, p_fecha, v_q, v_real, v_reg),
    (v_d.id, p_fecha, -v_q, -v_estimado, v_reg);

  if v_real <> v_estimado then
    perform privado.encolar_inventario('ajuste_costo_inventario', 'inventario_regularizaciones', v_reg,
      'Ajuste de costo de ' || privado.nombre_item(p_insumo_id, p_presentacion_id));
  end if;
  return v_capa.id;
end;
$$;

-- Gasta una cantidad de un ítem: primero la capa preferida (si se indica),
-- después las demás de la más antigua a la más nueva. Lo que no alcance va al
-- descubierto, al último costo conocido. Devuelve el costo de lo gastado.
create function privado.consumir_capas(
  p_insumo_id bigint,
  p_presentacion_id bigint,
  p_cantidad numeric,
  p_movimiento_id bigint,
  p_fecha date,
  p_capa_preferida bigint default null
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capa public.inventario_capas;
  v_resta numeric := p_cantidad;
  v_q numeric;
  v_costo numeric;
  v_total numeric := 0;
  v_d bigint;
begin
  for v_capa in
    select * from public.inventario_capas c
    where c.insumo_id is not distinct from p_insumo_id and c.presentacion_id is not distinct from p_presentacion_id
      and c.origen <> 'descubierto' and c.saldo > 0
    order by (c.id is not distinct from p_capa_preferida) desc, c.fecha, c.id
    for update
  loop
    exit when v_resta <= 0;
    v_q := least(v_capa.saldo, v_resta);
    v_costo := case when v_q = v_capa.saldo then v_capa.costo_saldo
                    else round(v_capa.costo_saldo * v_q / v_capa.saldo, 2) end;
    update public.inventario_capas
    set saldo = saldo - v_q, costo_saldo = costo_saldo - v_costo,
        agotada_en = case when saldo - v_q = 0 then greatest(p_fecha, fecha) end
    where id = v_capa.id;
    insert into public.inventario_consumos (capa_id, movimiento_id, fecha, cantidad, costo)
    values (v_capa.id, p_movimiento_id, p_fecha, v_q, v_costo);
    v_total := v_total + v_costo;
    v_resta := v_resta - v_q;
  end loop;

  if v_resta > 0 then
    v_costo := round(v_resta * privado.ultimo_costo(p_insumo_id, p_presentacion_id), 2);
    select c.id into v_d from public.inventario_capas c
    where c.origen = 'descubierto'
      and c.insumo_id is not distinct from p_insumo_id and c.presentacion_id is not distinct from p_presentacion_id
    for update;
    if not found then
      insert into public.inventario_capas (
        insumo_id, presentacion_id, fecha, origen, cuenta_id, cantidad, saldo, costo_total, costo_saldo, estimado)
      values (
        p_insumo_id, p_presentacion_id, p_fecha, 'descubierto',
        privado.cuenta_inventario_item(p_insumo_id, p_presentacion_id), 0, 0, 0, 0, true)
      returning id into v_d;
    end if;
    update public.inventario_capas
    set saldo = saldo - v_resta, costo_saldo = costo_saldo - v_costo
    where id = v_d;
    insert into public.inventario_consumos (capa_id, movimiento_id, fecha, cantidad, costo)
    values (v_d, p_movimiento_id, p_fecha, v_resta, v_costo);
    v_total := v_total + v_costo;
  end if;
  return v_total;
end;
$$;

-- -----------------------------------------------------------------------------
-- Valorizar cada clase de movimiento
-- -----------------------------------------------------------------------------
-- Ventas, mermas, conteos, entradas sueltas y devoluciones de venta.
create function privado.valorizar_movimiento(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.movimientos_inventario;
  v_c record;
  v_resta numeric;
  v_disponible numeric;
  v_costo_disponible numeric;
  v_q numeric;
  v_costo numeric;
begin
  select * into v_m from public.movimientos_inventario where id = p_id;
  if v_m.cantidad < 0 then
    perform privado.consumir_capas(v_m.insumo_id, v_m.presentacion_id, -v_m.cantidad, v_m.id, v_m.fecha);

  elsif v_m.tipo = 'ajuste' and (v_m.pedido_id is not null or v_m.evento_venta_id is not null) then
    -- Pedido reabierto o venta de feria borrada: vuelve a las mismas capas, al mismo costo.
    v_resta := v_m.cantidad;
    for v_c in
      select s.id, s.capa_id,
             s.cantidad + coalesce((select sum(r.cantidad) from public.inventario_consumos r where r.revierte_consumo_id = s.id), 0) as cantidad,
             s.costo + coalesce((select sum(r.costo) from public.inventario_consumos r where r.revierte_consumo_id = s.id), 0) as costo
      from public.inventario_consumos s
      join public.movimientos_inventario v on v.id = s.movimiento_id
      where v.tipo = 'venta' and v.presentacion_id = v_m.presentacion_id and s.cantidad > 0
        and ((v_m.pedido_id is not null and v.pedido_id = v_m.pedido_id)
          or (v_m.evento_venta_id is not null and v.evento_venta_id = v_m.evento_venta_id))
      order by s.id desc
    loop
      exit when v_resta <= 0;
      v_disponible := v_c.cantidad;
      v_costo_disponible := v_c.costo;
      continue when v_disponible <= 0;
      v_q := least(v_disponible, v_resta);
      v_costo := case when v_q = v_disponible then v_costo_disponible
                      else round(v_costo_disponible * v_q / v_disponible, 2) end;
      update public.inventario_capas
      set saldo = saldo + v_q, costo_saldo = costo_saldo + v_costo, agotada_en = null
      where id = v_c.capa_id;
      insert into public.inventario_consumos (capa_id, movimiento_id, fecha, cantidad, costo, revierte_consumo_id)
      values (v_c.capa_id, v_m.id, v_m.fecha, -v_q, -v_costo, v_c.id);
      v_resta := v_resta - v_q;
    end loop;
    if v_resta > 0 then
      -- Se devuelve más de lo que esa venta había gastado: entra al último costo conocido.
      perform privado.crear_capa(v_m.insumo_id, v_m.presentacion_id, v_m.fecha, 'ajuste', v_resta,
        v_resta * privado.ultimo_costo(v_m.insumo_id, v_m.presentacion_id), true, false, v_m.id);
    end if;

  else
    -- Sobrante de un conteo o entrada suelta: no hay documento, entra al último costo conocido.
    perform privado.crear_capa(v_m.insumo_id, v_m.presentacion_id, v_m.fecha, 'ajuste', v_m.cantidad,
      v_m.cantidad * privado.ultimo_costo(v_m.insumo_id, v_m.presentacion_id), true, false, v_m.id);
  end if;

  perform privado.encolar_inventario(privado.evento_de_movimiento(v_m), 'movimientos_inventario', v_m.id,
    coalesce(v_m.motivo, initcap(v_m.tipo) || ' de ' || privado.nombre_item(v_m.insumo_id, v_m.presentacion_id)));
end;
$$;

-- La entrada de una compra: la capa vale lo que la compra llevó al inventario.
create function privado.valorizar_compra(p_movimiento_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l public.compra_lineas;
  v_fecha date;
begin
  select * into v_l from public.compra_lineas l where l.movimiento_inventario_id = p_movimiento_id;
  if not found then
    raise exception 'La entrada no tiene línea de compra.' using errcode = 'P0001';
  end if;
  select m.fecha into v_fecha from public.movimientos_inventario m where m.id = p_movimiento_id;
  perform privado.crear_capa(v_l.insumo_id, null, v_fecha, 'compra', v_l.cantidad_base, v_l.costo, false, false,
    p_movimiento_id, v_l.id);
end;
$$;

-- Línea de compra que deshace un ajuste de anulación: van en el mismo orden.
create function privado.linea_de_anulacion(p_movimiento_id bigint)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select l.id
  from public.movimientos_inventario m
  join lateral (
    select x.id, x.insumo_id, row_number() over (order by x.orden, x.id) as n
    from public.compra_lineas x where x.compra_id = m.compra_id and x.destino = 'insumo'
  ) l on l.insumo_id = m.insumo_id
  where m.id = p_movimiento_id and m.tipo = 'ajuste'
    and l.n = (select count(*) from public.movimientos_inventario a
               where a.compra_id = m.compra_id and a.tipo = 'ajuste' and a.id <= m.id);
$$;

-- Compra anulada: sale primero de su propia capa; lo que ya se había gastado
-- sale de las demás. El comprobante de la compra ya se reversó por su costo:
-- aquí solo se contabiliza la diferencia, si la hay.
create function privado.valorizar_anulacion_compra(p_movimiento_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.movimientos_inventario;
  v_linea bigint;
  v_capa bigint;
begin
  select * into v_m from public.movimientos_inventario where id = p_movimiento_id;
  v_linea := privado.linea_de_anulacion(p_movimiento_id);
  if v_linea is null then
    raise exception 'No se encontró la línea de la compra anulada.' using errcode = 'P0001';
  end if;
  select c.id into v_capa from public.inventario_capas c where c.compra_linea_id = v_linea;
  perform privado.consumir_capas(v_m.insumo_id, null, -v_m.cantidad, v_m.id, v_m.fecha, v_capa);
  perform privado.encolar_inventario('ajuste_costo_inventario', 'movimientos_inventario', v_m.id, v_m.motivo);
end;
$$;

-- Lo que la receta dice que cuestan los procesos hechos por un tercero.
create function privado.procesos_de_produccion(p_produccion_id bigint, out valor numeric, out sin_valor boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(round(sum(case l.base_valor
      when 'por_helado' then l.valor_registrado * p.cantidad
      when 'por_lote' then l.valor_registrado * p.cantidad / r.rendimiento_cantidad
    end), 2), 0),
    coalesce(bool_or(case l.base_valor
      when 'por_helado' then l.valor_registrado is null
      when 'por_lote' then l.valor_registrado is null or r.rendimiento_cantidad is null
      else true
    end), false)
  from public.producciones p
  join public.recetas r on r.presentacion_id = p.presentacion_id
  join public.receta_lineas l on l.receta_id = r.id and l.delegable
  join public.insumos i on i.id = l.insumo_id and i.tipo = 'proceso'
  where p.id = p_produccion_id and p.procesos_por = 'delegados';
$$;

-- Producción: gasta las capas de cada insumo y crea la capa del lote con lo
-- gastado más los procesos delegados de la receta.
create function privado.valorizar_produccion(p_produccion_id bigint)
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
  select count(*) into v_omitidos
  from privado.plan_produccion(v_p.presentacion_id, v_p.cantidad) pl
  where pl.motivo is not null and pl.motivo not in ('proceso', 'proceso_delegable');
  select exists (
    select 1 from public.inventario_consumos s
    join public.movimientos_inventario m on m.id = s.movimiento_id
    join public.inventario_capas c on c.id = s.capa_id
    where m.produccion_id = p_produccion_id and (c.estimado or c.origen = 'descubierto')
  ) into v_estimado;

  perform privado.crear_capa(null, v_p.presentacion_id, v_p.fecha, 'produccion', v_p.cantidad,
    v_insumos + v_procesos, v_estimado, v_omitidos > 0 or v_sin_valor or v_insumos + v_procesos = 0,
    v_entrada, null, p_produccion_id);
  perform privado.encolar_inventario('produccion', 'producciones', p_produccion_id,
    'Producción #' || p_produccion_id || ' · ' || privado.nombre_item(null, v_p.presentacion_id));
end;
$$;

-- Decide cómo se valoriza un movimiento. Falla si algo no cuadra.
create function privado.valorizar(p_movimiento_id bigint)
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

-- Lo mismo, sin interrumpir nunca a quien registra: lo que falle queda anotado.
create function privado.valorizar_seguro(p_movimiento_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_motivo text;
begin
  begin
    perform privado.valorizar(p_movimiento_id);
    delete from public.inventario_pendientes where movimiento_id = p_movimiento_id;
    return true;
  exception when others then
    get stacked diagnostics v_motivo = message_text;
    insert into public.inventario_pendientes (movimiento_id, motivo) values (p_movimiento_id, v_motivo)
    on conflict (movimiento_id) do update set motivo = excluded.motivo, creado_en = now();
    return false;
  end;
end;
$$;

create function privado.valorizar_pendientes()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_ok integer := 0;
begin
  for v_id in select p.movimiento_id from public.inventario_pendientes p order by p.movimiento_id loop
    if privado.valorizar_seguro(v_id) then
      v_ok := v_ok + 1;
    end if;
  end loop;
  return v_ok;
end;
$$;

-- -----------------------------------------------------------------------------
-- Disparadores
-- -----------------------------------------------------------------------------
-- La producción y la compra se valorizan cuando ya está todo lo que necesitan
-- (los consumos, la línea con su costo); lo demás, al registrarse.
create function privado.valorizar_al_registrar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.tipo not in ('produccion', 'consumo_produccion') and not (new.tipo = 'entrada' and new.compra_id is not null) then
    perform privado.valorizar_seguro(new.id);
  end if;
  return null;
end;
$$;

create trigger zz_valorizar
after insert on public.movimientos_inventario
for each row execute function privado.valorizar_al_registrar();

create function privado.capa_por_compra()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.valorizar_seguro(new.movimiento_inventario_id);
  return null;
end;
$$;

create trigger zz_capa_compra
after insert on public.compra_lineas
for each row when (new.destino = 'insumo' and new.movimiento_inventario_id is not null)
execute function privado.capa_por_compra();

-- La venta de feria deja dicho en el movimiento de qué venta viene.
create or replace function privado.inventario_por_venta_evento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.movimientos_inventario (fecha, tipo, presentacion_id, cantidad, evento_id, evento_venta_id, motivo)
    values ((new.vendido_en at time zone 'America/Bogota')::date, 'venta', new.presentacion_id, -new.cantidad, new.evento_id, new.id,
            'Venta en evento #' || new.evento_id);
  else
    insert into public.movimientos_inventario (tipo, presentacion_id, cantidad, evento_id, evento_venta_id, motivo)
    values ('ajuste', old.presentacion_id, old.cantidad, old.evento_id, old.id,
            'Venta anulada en evento #' || old.evento_id || ': se devuelve al inventario');
  end if;
  return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- Producción: pasa a "privado" para poder costear el lote al final
-- -----------------------------------------------------------------------------
create function privado.registrar_produccion(
  p_presentacion_id bigint,
  p_cantidad numeric,
  p_procesos_por text,
  p_fecha date,
  p_nota text,
  p_client_uuid uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_produccion_id bigint;
  v_entrada bigint;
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
  values (v_fecha, p_presentacion_id, p_cantidad, coalesce(p_procesos_por, 'no_aplica'), nullif(trim(p_nota), ''))
  returning id into v_produccion_id;

  insert into public.movimientos_inventario (fecha, tipo, presentacion_id, cantidad, produccion_id, client_uuid)
  values (v_fecha, 'produccion', p_presentacion_id, p_cantidad, v_produccion_id, p_client_uuid)
  returning id into v_entrada;

  insert into public.movimientos_inventario (fecha, tipo, insumo_id, cantidad, produccion_id, motivo)
  select v_fecha, 'consumo_produccion', pl.insumo_id, -pl.cantidad, v_produccion_id, 'Producción #' || v_produccion_id
  from privado.plan_produccion(p_presentacion_id, p_cantidad) pl
  where pl.motivo is null and pl.cantidad > 0;
  get diagnostics v_descontados = row_count;

  select count(*) into v_omitidos
  from privado.plan_produccion(p_presentacion_id, p_cantidad) pl
  where pl.motivo is not null and pl.motivo not in ('proceso', 'proceso_delegable');

  -- Ya están los consumos: se costea el lote.
  perform privado.valorizar_seguro(v_entrada);

  return jsonb_build_object(
    'produccion_id', v_produccion_id,
    'descontados', v_descontados,
    'omitidos', v_omitidos,
    'repetido', false
  );
end;
$$;

create or replace function public.registrar_produccion(
  p_presentacion_id bigint,
  p_cantidad numeric,
  p_procesos_por text default 'no_aplica',
  p_fecha date default null,
  p_nota text default null,
  p_client_uuid uuid default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$ select privado.registrar_produccion(p_presentacion_id, p_cantidad, p_procesos_por, p_fecha, p_nota, p_client_uuid); $$;

-- A mano solo se registran mermas, conteos y (la administración) entradas
-- sueltas. Lo que viene de una producción, un pedido, una venta o una compra lo
-- escriben sus propias funciones.
drop policy "mov_inventario: registrar" on public.movimientos_inventario;
create policy "mov_inventario: registrar" on public.movimientos_inventario for insert to authenticated
  with check (
    (select privado.tiene_permiso('inventario'))
    and (tipo in ('ajuste', 'merma') or (tipo = 'entrada' and (select privado.es_admin())))
    and num_nonnulls(produccion_id, pedido_id, compra_id, evento_venta_id) = 0
  );

-- -----------------------------------------------------------------------------
-- Hechos contables nuevos
-- -----------------------------------------------------------------------------
insert into public.tipos_comprobante (codigo, nombre) values
  ('PR', 'Producción'),
  ('IN', 'Inventario')
on conflict (codigo) do nothing;

insert into public.eventos_contables (codigo, nombre, descripcion, tipo_comprobante, orden) values
  ('produccion', 'Producción', 'Se produce un lote: salen los insumos y entra el producto terminado con su costo.', 'PR', 120),
  ('costo_venta', 'Costo de lo vendido', 'Sale del inventario el producto que se vendió, al costo de su capa más antigua. Si la venta se deshace, vuelve.', 'IN', 130),
  ('merma_inventario', 'Merma', 'Producto o insumo que se dañó o se perdió.', 'IN', 140),
  ('faltante_inventario', 'Faltante de inventario', 'Al contar hay menos de lo que decía el inventario.', 'IN', 150),
  ('sobrante_inventario', 'Sobrante de inventario', 'Al contar hay más de lo que decía el inventario, o entra algo sin compra.', 'IN', 160),
  ('ajuste_costo_inventario', 'Ajuste de costo de inventario', 'Diferencia entre un costo estimado y el real: se gastó algo antes de registrar su compra, o se anuló una compra que ya se había usado.', 'IN', 170);

alter table public.reglas_contables drop constraint reglas_contables_origen_cuenta_check;
alter table public.reglas_contables
  add constraint reglas_contables_origen_cuenta_check
  check (origen_cuenta in ('fija', 'categoria', 'tesoreria', 'producto_ingreso', 'insumo_inventario', 'cuenta_del_item', 'producto_costo'));

insert into public.reglas_contables (evento, orden, lado, origen_cuenta, cuenta_id, importe, con_tercero) values
  ('produccion', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '710505'), 'insumo', false),
  ('produccion', 20, 'credito', 'cuenta_del_item', null, 'insumo', false),
  ('produccion', 30, 'debito', 'cuenta_del_item', null, 'lote', false),
  ('produccion', 40, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '710505'), 'materiales', false),
  ('produccion', 50, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '740505'), 'servicios', false),
  ('costo_venta', 10, 'debito', 'producto_costo', null, 'costo', false),
  ('costo_venta', 20, 'credito', 'cuenta_del_item', null, 'salida', false),
  ('costo_venta', 30, 'debito', 'cuenta_del_item', null, 'entrada', false),
  ('costo_venta', 40, 'credito', 'producto_costo', null, 'costo_devuelto', false),
  ('merma_inventario', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '612095'), 'costo', false),
  ('merma_inventario', 20, 'credito', 'cuenta_del_item', null, 'salida', false),
  ('faltante_inventario', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '539595'), 'costo', false),
  ('faltante_inventario', 20, 'credito', 'cuenta_del_item', null, 'salida', false),
  ('sobrante_inventario', 10, 'debito', 'cuenta_del_item', null, 'entrada', false),
  ('sobrante_inventario', 20, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '429505'), 'valor', false),
  ('ajuste_costo_inventario', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '612099'), 'mas', false),
  ('ajuste_costo_inventario', 20, 'credito', 'cuenta_del_item', null, 'mas', false),
  ('ajuste_costo_inventario', 30, 'debito', 'cuenta_del_item', null, 'menos', false),
  ('ajuste_costo_inventario', 40, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '612099'), 'menos', false);

-- La anterior, más "producto_costo": la cuenta de costo de ventas del producto.
create or replace function privado.resolver_cuenta(p_origen text, p_cuenta_id bigint, p_item jsonb)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cuenta bigint;
  v_nombre text;
  v_tesoreria bigint;
begin
  if p_origen = 'fija' then
    return p_cuenta_id;

  elsif p_origen = 'categoria' then
    select c.cuenta_id, c.nombre into v_cuenta, v_nombre
    from public.categorias_finanzas c where c.id = (p_item ->> 'categoria_id')::bigint;
    if not found then
      raise exception 'El registro no tiene categoría.' using errcode = 'P0001';
    end if;
    if v_cuenta is null then
      raise exception 'La categoría «%» no tiene cuenta contable asignada.', v_nombre using errcode = 'P0001';
    end if;
    return v_cuenta;

  elsif p_origen = 'tesoreria' then
    v_tesoreria := (p_item ->> 'cuenta_tesoreria_id')::bigint;
    if v_tesoreria is null and p_item ->> 'metodo_pago_id' is not null then
      select m.cuenta_tesoreria_id, m.nombre into v_tesoreria, v_nombre
      from public.metodos_pago m where m.id = (p_item ->> 'metodo_pago_id')::bigint;
      if v_tesoreria is null then
        raise exception 'El método de pago «%» no tiene caja o banco asignado.', v_nombre using errcode = 'P0001';
      end if;
    end if;
    if v_tesoreria is null then
      select a.cuenta_tesoreria_defecto_id into v_tesoreria from public.ajustes_contables a;
      if v_tesoreria is null then
        raise exception 'El registro no tiene método de pago y no hay una caja definida para ese caso.' using errcode = 'P0001';
      end if;
    end if;
    select t.cuenta_id into v_cuenta from public.cuentas_tesoreria t where t.id = v_tesoreria;
    return v_cuenta;

  elsif p_origen = 'producto_ingreso' then
    select p.cuenta_ingreso_id, p.nombre into v_cuenta, v_nombre
    from public.productos p where p.id = (p_item ->> 'producto_id')::bigint;
    if v_cuenta is null then
      raise exception 'El producto «%» no tiene cuenta de ingresos asignada.', coalesce(v_nombre, '?') using errcode = 'P0001';
    end if;
    return v_cuenta;

  elsif p_origen = 'producto_costo' then
    select p.cuenta_costo_id, p.nombre into v_cuenta, v_nombre
    from public.productos p where p.id = (p_item ->> 'producto_id')::bigint;
    if v_cuenta is null then
      raise exception 'El producto «%» no tiene cuenta de costo de ventas. Asígnala en Contabilidad › A qué cuenta va cada cosa.',
        coalesce(v_nombre, '?') using errcode = 'P0001';
    end if;
    return v_cuenta;

  elsif p_origen = 'insumo_inventario' then
    select coalesce(i.cuenta_inventario_id,
                    case when i.tipo = 'empaque' then a.cuenta_inventario_empaques_id else a.cuenta_inventario_insumos_id end),
           i.nombre
    into v_cuenta, v_nombre
    from public.insumos i cross join public.ajustes_contables a
    where i.id = (p_item ->> 'insumo_id')::bigint;
    if v_cuenta is null then
      raise exception 'No hay cuenta de inventario para «%». Asígnala en Contabilidad › A qué cuenta va cada cosa.',
        coalesce(v_nombre, '?') using errcode = 'P0001';
    end if;
    return v_cuenta;

  elsif p_origen = 'cuenta_del_item' then
    v_cuenta := (p_item ->> 'cuenta_id')::bigint;
    if v_cuenta is null then
      raise exception 'No hay cuenta para «%». Asígnala en Contabilidad › A qué cuenta va cada cosa.',
        coalesce(p_item ->> 'detalle', '?') using errcode = 'P0001';
    end if;
    return v_cuenta;
  end if;

  raise exception 'La regla tiene un origen de cuenta desconocido (%).', p_origen using errcode = 'P0001';
end;
$$;

-- -----------------------------------------------------------------------------
-- De registro a hecho contable
-- -----------------------------------------------------------------------------
-- Un movimiento de inventario: lo que salió de cada capa, lo que volvió y lo
-- que entró sin documento. Sin valor no hay hecho (nulo).
create function privado.armar_movimiento_inventario(p_id bigint)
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
$$;

create function privado.armar_produccion(p_id bigint)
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

  return jsonb_build_object(
    'evento', 'produccion',
    'fecha', v_p.fecha,
    'descripcion', 'Producción #' || p_id || ' · ' || rtrim(rtrim(v_p.cantidad::text, '0'), '.') || ' de '
      || privado.nombre_item(null, v_p.presentacion_id),
    'tercero_id', null,
    'importes', v_insumos || jsonb_build_array(
      jsonb_build_object('clave', 'lote', 'valor', v_capa.costo_total,
        'cuenta_id', coalesce(v_capa.cuenta_id, privado.cuenta_inventario_item(null, v_p.presentacion_id)),
        'detalle', privado.nombre_item(null, v_p.presentacion_id)),
      jsonb_build_object('clave', 'materiales', 'valor', v_materiales, 'detalle', 'Insumos del lote'),
      jsonb_build_object('clave', 'servicios', 'valor', v_capa.costo_total - v_materiales, 'detalle', 'Procesos hechos por terceros'))
  );
end;
$$;

create function privado.armar_regularizacion(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_r public.inventario_regularizaciones;
  v_c public.inventario_capas;
  v_nombre text;
begin
  select * into v_r from public.inventario_regularizaciones where id = p_id;
  if not found or v_r.costo_real = v_r.costo_estimado then
    return null;
  end if;
  select * into v_c from public.inventario_capas where id = v_r.capa_id;
  v_nombre := privado.nombre_item(v_c.insumo_id, v_c.presentacion_id);
  return jsonb_build_object(
    'evento', 'ajuste_costo_inventario',
    'fecha', v_r.fecha,
    'descripcion', 'Ajuste de costo de ' || v_nombre || ': se había gastado sin existencias',
    'tercero_id', null,
    'importes', jsonb_build_array(jsonb_build_object(
      'clave', case when v_r.costo_real > v_r.costo_estimado then 'mas' else 'menos' end,
      'valor', abs(v_r.costo_real - v_r.costo_estimado),
      'cuenta_id', coalesce(v_c.cuenta_id, privado.cuenta_inventario_item(v_c.insumo_id, v_c.presentacion_id)),
      'detalle', v_nombre))
  );
end;
$$;

create or replace function privado.armar_evento(p_evento text, p_tabla text, p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_tabla = 'traslados_tesoreria' then
    return privado.armar_traslado(p_id);
  elsif p_tabla = 'arqueos_caja' then
    return privado.armar_arqueo(p_id);
  elsif p_tabla = 'compras' then
    return privado.armar_compra(p_id);
  elsif p_tabla = 'compra_pagos' then
    return privado.armar_pago_compra(p_id);
  elsif p_tabla = 'producciones' then
    return privado.armar_produccion(p_id);
  elsif p_tabla = 'movimientos_inventario' then
    return privado.armar_movimiento_inventario(p_id);
  elsif p_tabla = 'inventario_regularizaciones' then
    return privado.armar_regularizacion(p_id);
  end if;
  return privado.armar_evento_f1(p_evento, p_tabla, p_id);
end;
$$;

-- Los hechos de antes, más los del inventario.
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
$$;

-- -----------------------------------------------------------------------------
-- Reconstruir las capas desde el libro de movimientos
-- -----------------------------------------------------------------------------
-- Borra las capas y vuelve a valorizar todos los movimientos por fecha. No toca
-- los libros: quien la llama decide qué se contabiliza. Lo anterior al inicio
-- de la contabilidad queda valorizado sin asiento: es el inventario inicial.
create function privado.reconstruir_capas()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_antes text := coalesce(current_setting('monet.capas_sin_contabilizar', true), '');
begin
  perform privado.bloquear_capas();
  perform set_config('monet.capas_sin_contabilizar', '1', true);
  delete from public.inventario_pendientes where true;
  delete from public.inventario_consumos where true;
  delete from public.inventario_regularizaciones where true;
  delete from public.inventario_capas where true;
  for v_id in select m.id from public.movimientos_inventario m order by m.fecha, m.id loop
    perform privado.valorizar_seguro(v_id);
  end loop;
  perform set_config('monet.capas_sin_contabilizar', v_antes, true);
  return jsonb_build_object(
    'capas', (select count(*) from public.inventario_capas),
    'pendientes', (select count(*) from public.inventario_pendientes)
  );
end;
$$;

-- La del arreglo anterior, más la reconstrucción de las capas antes de volver a contabilizar.
create or replace function privado.reiniciar_contabilidad(p_fecha date, p_oficial boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado text;
  v_fila record;
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración puede reiniciar la contabilidad.' using errcode = '42501';
  end if;
  if p_fecha is null then
    raise exception 'Elige la fecha de inicio.' using errcode = 'P0001';
  end if;
  select estado into v_estado from public.ajustes_contables where id = 1 for update;
  if v_estado = 'oficial' then
    raise exception 'La contabilidad ya es oficial; no se puede reiniciar.' using errcode = 'P0001';
  end if;

  truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
  delete from public.periodos_contables where true;
  update public.tipos_comprobante set ultimo_numero = 0 where true;

  perform set_config('monet.contabilidad_interna', '1', true);
  update public.ajustes_contables
  set fecha_inicio_contable = p_fecha, estado = case when p_oficial then 'oficial' else 'practica' end
  where id = 1;
  perform set_config('monet.contabilidad_interna', '', true);

  perform privado.reconstruir_capas();

  -- En orden de fecha, para que los consecutivos sigan el calendario.
  for v_fila in
    select h.* from privado.hechos_contables(p_fecha) h order by h.fecha, h.prioridad, h.id
  loop
    perform privado.encolar_contable(v_fila.evento, v_fila.tabla, v_fila.id, 'contabilizar', v_fila.resumen);
  end loop;

  return jsonb_build_object(
    'contabilizados', (select count(*) from public.cola_contable where estado = 'contabilizado'),
    'con_error', (select count(*) from public.cola_contable where estado = 'error')
  );
end;
$$;

-- Antes de reintentar la cola se reintenta lo que no se había podido valorizar.
create or replace function privado.procesar_cola()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_ok integer := 0;
  v_error integer := 0;
  v_resultado text;
begin
  perform privado.exigir_edicion_contable();
  perform privado.valorizar_pendientes();
  for v_id in select id from public.cola_contable where estado in ('pendiente', 'error') order by id loop
    v_resultado := privado.procesar_cola_item(v_id);
    if v_resultado = 'contabilizado' then
      v_ok := v_ok + 1;
    elsif v_resultado = 'error' then
      v_error := v_error + 1;
    end if;
  end loop;
  return jsonb_build_object('contabilizados', v_ok, 'con_error', v_error);
end;
$$;

-- -----------------------------------------------------------------------------
-- Contar la caja: solo la detiene lo pendiente que toca caja o bancos
-- -----------------------------------------------------------------------------
-- Antes cualquier registro por contabilizar la detenía. Un costo de inventario
-- sin cuenta no cambia cuánta plata debe haber en la caja.
create or replace function privado.registrar_arqueo(p_cuenta_tesoreria_id bigint, p_contado numeric, p_nota text, p_client_uuid uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caja public.cuentas_tesoreria;
  v_a public.arqueos_caja;
  v_esperado numeric;
  v_motivo text;
begin
  if not (privado.tiene_permiso('finanzas') or privado.tiene_permiso('contabilidad')) then
    raise exception 'No tienes permiso para contar la caja.' using errcode = '42501';
  end if;
  if p_client_uuid is null then
    raise exception 'Falta el identificador del registro.' using errcode = 'P0001';
  end if;
  select * into v_a from public.arqueos_caja a where a.client_uuid = p_client_uuid;
  if found then
    return jsonb_build_object('id', v_a.id, 'esperado', v_a.esperado, 'contado', v_a.contado, 'diferencia', v_a.diferencia);
  end if;

  select * into v_caja from public.cuentas_tesoreria where id = p_cuenta_tesoreria_id and activo;
  if not found or v_caja.tipo <> 'caja' then
    raise exception 'Elige la caja que vas a contar.' using errcode = 'P0001';
  end if;
  if p_contado is null or p_contado < 0 then
    raise exception 'Escribe cuánta plata contaste.' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('arqueo:' || p_cuenta_tesoreria_id, 0));
  if exists (
    select 1 from public.cola_contable q
    where q.estado in ('pendiente', 'error')
      and exists (select 1 from public.reglas_contables r where r.evento = q.evento and r.origen_cuenta = 'tesoreria')
  ) then
    raise exception 'Hay registros sin contabilizar (Contabilidad › Por contabilizar). Hay que resolverlos antes de contar la caja, para que la diferencia sea real.'
      using errcode = 'P0001';
  end if;
  v_esperado := privado.saldo_tesoreria(p_cuenta_tesoreria_id);

  insert into public.arqueos_caja (cuenta_tesoreria_id, esperado, contado, nota, client_uuid)
  values (p_cuenta_tesoreria_id, v_esperado, p_contado, nullif(trim(p_nota), ''), p_client_uuid)
  returning * into v_a;

  if v_a.diferencia <> 0 and privado.comprobante_vigente('arqueos_caja', v_a.id) is null then
    select c.motivo into v_motivo from public.cola_contable c
    where c.origen_tabla = 'arqueos_caja' and c.origen_id = v_a.id order by c.id desc limit 1;
    raise exception '%', coalesce(v_motivo, 'No se pudo registrar la diferencia.') using errcode = 'P0001';
  end if;
  return jsonb_build_object('id', v_a.id, 'esperado', v_a.esperado, 'contado', v_a.contado, 'diferencia', v_a.diferencia);
end;
$$;

-- -----------------------------------------------------------------------------
-- A qué cuenta va cada cosa
-- -----------------------------------------------------------------------------
create or replace function privado.proteger_cuenta_en_uso()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uso text;
begin
  if (new.activo and new.acepta_movimiento) or not (old.activo and old.acepta_movimiento) then
    return new;
  end if;

  select uso into v_uso from (
    select 'la regla de «' || e.nombre || '»' as uso
      from public.reglas_contables r join public.eventos_contables e on e.codigo = r.evento
      where r.cuenta_id = new.id and r.activo
    union all
    select 'la categoría «' || c.nombre || '»' from public.categorias_finanzas c where c.cuenta_id = new.id
    union all
    select 'el producto «' || p.nombre || '»' from public.productos p where new.id in (p.cuenta_ingreso_id, p.cuenta_costo_id)
    union all
    select '«' || t.nombre || '» en caja y bancos' from public.cuentas_tesoreria t where t.cuenta_id = new.id and t.activo
    union all
    select 'el inventario de insumos, de empaques o de producto terminado' from public.ajustes_contables a
      where new.id in (a.cuenta_inventario_insumos_id, a.cuenta_inventario_empaques_id, a.cuenta_inventario_productos_id)
    union all
    select 'el insumo «' || i.nombre || '»' from public.insumos i where i.cuenta_inventario_id = new.id
    union all
    select 'el inventario que todavía hay de «' || privado.nombre_item(k.insumo_id, k.presentacion_id) || '»'
      from public.inventario_capas k where k.cuenta_id = new.id and k.saldo <> 0
    union all
    select 'los equipos comprados' from public.ajustes_contables a where a.cuenta_activos_id = new.id
    union all
    select 'el equipo «' || f.descripcion || '»' from public.activos_fijos f where f.cuenta_id = new.id and f.estado = 'activo'
    union all
    select 'la retención por ' || r.concepto from public.tarifas_retencion r where r.cuenta_id = new.id
  ) usos limit 1;

  if v_uso is not null then
    raise exception 'La cuenta % (%) la usa %. Cámbiala allí antes de desactivarla o volverla agrupadora.',
      new.codigo, new.nombre, v_uso using errcode = 'P0001';
  end if;
  if not new.acepta_movimiento and exists (select 1 from public.comprobante_lineas l where l.cuenta_id = new.id) then
    raise exception 'La cuenta % (%) ya tiene movimientos; no puede volverse agrupadora.', new.codigo, new.nombre
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function privado.asignar_cuenta(p_que text, p_id bigint, p_destino bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  if p_que in ('categoria', 'producto', 'producto_costo', 'inventario_insumos', 'inventario_empaques',
               'inventario_productos', 'insumo', 'activos') and p_destino is not null
     and not exists (select 1 from public.cuentas_contables where id = p_destino and activo and acepta_movimiento) then
    raise exception 'Elige una cuenta activa que reciba movimientos.' using errcode = 'P0001';
  end if;

  if p_que = 'categoria' then
    update public.categorias_finanzas set cuenta_id = p_destino where id = p_id;
  elsif p_que = 'producto' then
    update public.productos set cuenta_ingreso_id = p_destino where id = p_id;
  elsif p_que = 'producto_costo' then
    update public.productos set cuenta_costo_id = p_destino where id = p_id;
  elsif p_que = 'metodo_pago' then
    update public.metodos_pago set cuenta_tesoreria_id = p_destino where id = p_id;
  elsif p_que = 'inventario_insumos' then
    update public.ajustes_contables set cuenta_inventario_insumos_id = p_destino where id = 1;
  elsif p_que = 'inventario_empaques' then
    update public.ajustes_contables set cuenta_inventario_empaques_id = p_destino where id = 1;
  elsif p_que = 'inventario_productos' then
    update public.ajustes_contables set cuenta_inventario_productos_id = p_destino where id = 1;
  elsif p_que = 'insumo' then
    -- Sin cuenta propia vuelve a la de su tipo.
    update public.insumos set cuenta_inventario_id = p_destino where id = p_id;
  elsif p_que = 'activos' then
    update public.ajustes_contables set cuenta_activos_id = p_destino where id = 1;
  else
    raise exception 'No sé asignar cuentas a "%".', p_que using errcode = 'P0001';
  end if;
  if not found then
    raise exception 'No se encontró el registro.' using errcode = 'P0001';
  end if;
  return privado.procesar_cola();
end;
$$;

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
        'concepto_retencion', c.concepto_retencion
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

-- -----------------------------------------------------------------------------
-- Informes
-- -----------------------------------------------------------------------------
create function privado.exigir_ver_costos()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (privado.es_admin() or privado.ve_contabilidad()) then
    raise exception 'No tienes acceso a los costos del inventario.' using errcode = '42501';
  end if;
end;
$$;

-- Cuánto hay y cuánto vale a una fecha, por ítem, y por cuenta contra los libros.
create function privado.inventario_valorizado(p_fecha date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_fecha date := coalesce(p_fecha, privado.hoy_bogota());
  v_inicio date;
begin
  perform privado.exigir_ver_costos();
  select a.fecha_inicio_contable into v_inicio from public.ajustes_contables a;

  return (
    with valores as (
      select c.insumo_id, c.presentacion_id,
             coalesce(c.cuenta_id, privado.cuenta_inventario_item(c.insumo_id, c.presentacion_id)) as cuenta_id,
             c.fecha, c.cantidad, c.costo_total as valor
      from public.inventario_capas c
      union all
      select c.insumo_id, c.presentacion_id,
             coalesce(c.cuenta_id, privado.cuenta_inventario_item(c.insumo_id, c.presentacion_id)),
             s.fecha, -s.cantidad, -s.costo
      from public.inventario_consumos s join public.inventario_capas c on c.id = s.capa_id
    ),
    por_item as (
      select v.insumo_id, v.presentacion_id, sum(v.cantidad) as cantidad, sum(v.valor) as valor
      from valores v where v.fecha <= v_fecha
      group by v.insumo_id, v.presentacion_id
    ),
    marcas as (
      select c.insumo_id, c.presentacion_id,
             bool_or(c.estimado and c.origen <> 'descubierto' and c.saldo > 0) as estimado,
             bool_or(c.incompleto and c.saldo > 0) as incompleto,
             bool_or(c.origen = 'descubierto' and c.saldo < 0) as descubierto
      from public.inventario_capas c group by c.insumo_id, c.presentacion_id
    ),
    cuentas_inventario as (
      select v.cuenta_id from valores v where v.cuenta_id is not null
      union
      select x.cuenta_id from public.ajustes_contables a
      cross join lateral (values (a.cuenta_inventario_insumos_id), (a.cuenta_inventario_empaques_id),
                                 (a.cuenta_inventario_productos_id)) as x (cuenta_id)
      where x.cuenta_id is not null
      union
      select i.cuenta_inventario_id from public.insumos i where i.cuenta_inventario_id is not null
    ),
    por_cuenta as (
      select k.cuenta_id,
             coalesce((select sum(v.valor) from valores v where v.cuenta_id = k.cuenta_id and v.fecha <= v_fecha), 0) as capas,
             coalesce((select sum(v.valor) from valores v
                       where v.cuenta_id = k.cuenta_id and v.fecha < v_inicio and v.fecha <= v_fecha), 0) as inicial,
             coalesce((select sum(l.debito - l.credito) from public.comprobante_lineas l
                       join public.comprobantes o on o.id = l.comprobante_id
                       where l.cuenta_id = k.cuenta_id and o.fecha <= v_fecha), 0) as libros
      from cuentas_inventario k
    )
    select jsonb_build_object(
      'fecha', v_fecha,
      'inicio', v_inicio,
      'items', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'tipo', case when p.insumo_id is not null then 'insumo' else 'producto' end,
          'id', coalesce(p.insumo_id, p.presentacion_id),
          'nombre', privado.nombre_item(p.insumo_id, p.presentacion_id),
          'clase', coalesce(i.tipo, 'producto'),
          'unidad', coalesce(i.unidad_base, 'und'),
          'cantidad', p.cantidad,
          'valor', p.valor,
          'estimado', coalesce(m.estimado, false),
          'incompleto', coalesce(m.incompleto, false),
          'descubierto', coalesce(m.descubierto, false)
        ) order by (p.insumo_id is null) desc, privado.nombre_item(p.insumo_id, p.presentacion_id)), '[]'::jsonb)
        from por_item p
        left join public.insumos i on i.id = p.insumo_id
        left join marcas m on m.insumo_id is not distinct from p.insumo_id
                          and m.presentacion_id is not distinct from p.presentacion_id
        where p.cantidad <> 0 or p.valor <> 0),
      'cuentas', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'cuenta_id', k.cuenta_id, 'codigo', c.codigo, 'nombre', c.nombre,
          'capas', k.capas, 'libros', k.libros, 'inicial', k.inicial, 'diferencia', k.libros - k.capas
        ) order by c.codigo), '[]'::jsonb)
        from por_cuenta k join public.cuentas_contables c on c.id = k.cuenta_id
        where k.capas <> 0 or k.libros <> 0 or k.inicial <> 0),
      'por_contabilizar', (
        select count(*) from public.cola_contable q
        where q.estado in ('pendiente', 'error')
          and q.origen_tabla in ('compras', 'producciones', 'movimientos_inventario', 'inventario_regularizaciones')),
      'sin_valorizar', (select count(*) from public.inventario_pendientes)
    )
  );
end;
$$;

-- Movimientos de un ítem con su valor y el saldo que va quedando.
create function privado.kardex_valorizado(p_insumo_id bigint, p_presentacion_id bigint, p_desde date, p_hasta date)
returns table (
  fecha date, movimiento_id bigint, tipo text, motivo text,
  cantidad numeric, valor numeric, saldo_cantidad numeric, saldo_valor numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_ver_costos();
  if num_nonnulls(p_insumo_id, p_presentacion_id) <> 1 then
    raise exception 'Elige un insumo o un producto.' using errcode = 'P0001';
  end if;
  return query
  with filas as (
    select m.fecha, 0 as clase, m.id as orden, m.id as movimiento_id, m.tipo, m.motivo, m.cantidad,
           coalesce((select sum(c.costo_total) from public.inventario_capas c where c.movimiento_id = m.id), 0)
           - coalesce((select sum(s.costo) from public.inventario_consumos s where s.movimiento_id = m.id), 0) as valor
    from public.movimientos_inventario m
    where m.insumo_id is not distinct from p_insumo_id and m.presentacion_id is not distinct from p_presentacion_id
    union all
    select r.fecha, 1, r.id, null::bigint, 'ajuste_costo', 'Llegó el costo real de lo que se había gastado sin existencias',
           0::numeric, r.costo_estimado - r.costo_real
    from public.inventario_regularizaciones r join public.inventario_capas c on c.id = r.capa_id
    where c.insumo_id is not distinct from p_insumo_id and c.presentacion_id is not distinct from p_presentacion_id
      and r.costo_real <> r.costo_estimado
  ),
  acumulado as (
    select f.*,
           sum(f.cantidad) over (order by f.fecha, f.clase, f.orden) as saldo_cantidad,
           sum(f.valor) over (order by f.fecha, f.clase, f.orden) as saldo_valor
    from filas f
  )
  select a.fecha, a.movimiento_id, a.tipo, a.motivo, a.cantidad, a.valor, a.saldo_cantidad, a.saldo_valor
  from acumulado a
  where (p_desde is null or a.fecha >= p_desde) and (p_hasta is null or a.fecha <= p_hasta)
  order by a.fecha, a.clase, a.orden;
end;
$$;

-- Historial de costo de un ítem: sus capas, cuánto queda de cada una y cuándo se acabó.
create function privado.capas_de_item(p_insumo_id bigint, p_presentacion_id bigint)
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
  order by c.fecha, c.id;
end;
$$;

-- Costo real por unidad de cada producto: el de su último lote y el de la capa que se está vendiendo.
create function privado.costo_real_productos()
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

-- -----------------------------------------------------------------------------
-- RPC públicas
-- -----------------------------------------------------------------------------
create function public.inventario_valorizado(p_fecha date default null)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.inventario_valorizado(p_fecha); $$;

create function public.kardex_valorizado(
  p_insumo_id bigint default null, p_presentacion_id bigint default null, p_desde date default null, p_hasta date default null
)
returns table (
  fecha date, movimiento_id bigint, tipo text, motivo text,
  cantidad numeric, valor numeric, saldo_cantidad numeric, saldo_valor numeric
)
language sql stable security invoker set search_path = ''
as $$ select * from privado.kardex_valorizado(p_insumo_id, p_presentacion_id, p_desde, p_hasta); $$;

create function public.capas_de_item(p_insumo_id bigint default null, p_presentacion_id bigint default null)
returns table (
  id bigint, fecha date, origen text, cantidad numeric, saldo numeric, costo_total numeric,
  costo_unitario numeric, estimado boolean, incompleto boolean, agotada_en date,
  proveedor text, compra_id bigint, produccion_id bigint
)
language sql stable security invoker set search_path = ''
as $$ select * from privado.capas_de_item(p_insumo_id, p_presentacion_id); $$;

create function public.costo_real_productos()
returns table (
  presentacion_id bigint,
  ultimo_costo numeric, ultimo_fecha date, ultimo_estimado boolean, ultimo_incompleto boolean,
  en_uso_costo numeric, en_uso_fecha date, existencia_valor numeric
)
language sql stable security invoker set search_path = ''
as $$ select * from privado.costo_real_productos(); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function
  privado.registrar_produccion(bigint, numeric, text, date, text, uuid),
  privado.inventario_valorizado(date), privado.kardex_valorizado(bigint, bigint, date, date),
  privado.capas_de_item(bigint, bigint), privado.costo_real_productos()
to authenticated, service_role;

revoke all on function
  public.inventario_valorizado(date), public.kardex_valorizado(bigint, bigint, date, date),
  public.capas_de_item(bigint, bigint), public.costo_real_productos()
from public, anon;
grant execute on function
  public.inventario_valorizado(date), public.kardex_valorizado(bigint, bigint, date, date),
  public.capas_de_item(bigint, bigint), public.costo_real_productos()
to authenticated;

-- Solo lectura: las capas las escriben únicamente las funciones de arriba.
revoke all on public.inventario_capas, public.inventario_consumos, public.inventario_regularizaciones,
  public.inventario_pendientes from anon, authenticated;
grant all on public.inventario_capas, public.inventario_consumos, public.inventario_regularizaciones,
  public.inventario_pendientes to service_role;
grant select on public.inventario_capas, public.inventario_consumos, public.inventario_regularizaciones,
  public.inventario_pendientes to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.inventario_capas enable row level security;
alter table public.inventario_consumos enable row level security;
alter table public.inventario_regularizaciones enable row level security;
alter table public.inventario_pendientes enable row level security;

create policy "inventario_capas: ver" on public.inventario_capas for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "inventario_consumos: ver" on public.inventario_consumos for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "inventario_regularizaciones: ver" on public.inventario_regularizaciones for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "inventario_pendientes: ver" on public.inventario_pendientes for select to authenticated
  using ((select privado.ve_contabilidad()));

-- -----------------------------------------------------------------------------
-- Capas de lo que ya hay
-- -----------------------------------------------------------------------------
-- Se valoriza todo el libro de movimientos. No toca los libros contables: en
-- práctica se rehacen con "Reiniciar la práctica".
do $$
begin
  perform privado.reconstruir_capas();
end $$;
