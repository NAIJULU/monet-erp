-- =============================================================================
-- Contabilidad, fase 6: impuestos de lo que se vende e informe de impuestos
-- (docs/PLAN-CONTABILIDAD.md, CA 6.1 a 6.6).
--
-- Impuesto de venta por producto, por canal y con vigencia; ICA por municipio;
-- informe mensual de retenciones, IVA, otros impuestos e ICA.
--
-- El impuesto va incluido en el precio: el cliente paga lo mismo y la
-- contabilidad lo separa hacia atrás. Ninguna tarifa ni regla legal queda en
-- código: todo se siembra "por confirmar". Mientras nadie confirme un impuesto
-- y lo asigne a un producto, las ventas se contabilizan igual que antes.
-- Aditiva: no cambia ventas ni comprobantes existentes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Guardas: cuentas que esta migración necesita encontrar
-- -----------------------------------------------------------------------------
insert into public.cuentas_contables (codigo, nombre, naturaleza, exige_tercero, cuenta_padre_id) values
  ('240805', 'IVA generado', 'credito', false, (select id from public.cuentas_contables where codigo = '2')),
  ('249505', 'Impuesto a ultraprocesados por pagar', 'credito', false, (select id from public.cuentas_contables where codigo = '2'))
on conflict (codigo) do nothing;

do $$
begin
  if exists (
    select 1 from public.cuentas_contables
    where codigo in ('240805', '249505') and not (activo and acepta_movimiento)
  ) then
    raise exception 'Las cuentas 240805 y 249505 deben estar activas y recibir movimientos antes de aplicar la migración.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Impuestos de lo que se vende (datos con estado "por confirmar")
-- -----------------------------------------------------------------------------
create table public.impuestos_venta (
  id bigint generated always as identity primary key,
  nombre text not null check (length(trim(nombre)) > 0),
  -- "iva": se calcula sobre la base. "otro": cualquier otro impuesto que va dentro del precio.
  tipo text not null check (tipo in ('iva', 'otro')),
  -- En porcentaje: 19 es 19 %.
  tarifa numeric(6, 3) not null check (tarifa > 0 and tarifa < 100),
  cuenta_id bigint not null references public.cuentas_contables (id) on delete restrict,
  -- Solo para "otro": si ese impuesto hace parte de la base del IVA. Nulo: por definir.
  suma_a_base_iva boolean check (tipo = 'otro' or suma_a_base_iva is null),
  confirmado boolean not null default false,
  activo boolean not null default true,
  actualizado_en timestamptz not null default now()
);
create unique index impuestos_venta_nombre_unico on public.impuestos_venta (lower(nombre));
create index impuestos_venta_cuenta_id_idx on public.impuestos_venta (cuenta_id);

-- T-1 y T-3 del plan, sin confirmar: no se usan hasta que alguien los confirme.
insert into public.impuestos_venta (nombre, tipo, tarifa, cuenta_id)
select v.nombre, v.tipo, v.tarifa, c.id
from (values
  ('IVA', 'iva', 19, '240805'),
  ('Impuesto a ultraprocesados', 'otro', 20, '249505')
) as v (nombre, tipo, tarifa, codigo)
join public.cuentas_contables c on c.codigo = v.codigo;

-- Qué impuesto lleva cada producto, por canal y desde cuándo. La respuesta que
-- vale para una venta es la de fecha más reciente que no pase de la fecha de la
-- venta. Sin respuesta: "sin definir", y la venta se contabiliza sin impuesto.
create table public.producto_impuestos (
  id bigint generated always as identity primary key,
  producto_id bigint not null references public.productos (id) on delete cascade,
  -- De dónde sale la venta: un pedido o una feria.
  canal text not null check (canal in ('pedido', 'feria')),
  impuesto_id bigint not null references public.impuestos_venta (id) on delete restrict,
  desde date not null,
  aplica boolean not null,
  creado_por uuid references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  unique (producto_id, canal, impuesto_id, desde)
);
create index producto_impuestos_impuesto_id_idx on public.producto_impuestos (impuesto_id);
create index producto_impuestos_creado_por_idx on public.producto_impuestos (creado_por);

-- ICA: en qué municipios se declara y sobre qué.
create table public.ica_municipios (
  id bigint generated always as identity primary key,
  municipio text not null check (length(trim(municipio)) > 0),
  departamento text not null check (length(trim(departamento)) > 0),
  -- "ingresos": la base son los ingresos del periodo. "cero": se declara sin base.
  base text not null check (base in ('ingresos', 'cero')),
  tarifa_por_mil numeric(7, 3) check (tarifa_por_mil >= 0),
  confirmado boolean not null default false,
  activo boolean not null default true,
  nota text,
  actualizado_en timestamptz not null default now(),
  unique (municipio, departamento)
);
-- Los ingresos van a un solo municipio: con dos, la base quedaría dos veces.
create unique index ica_un_municipio_con_ingresos on public.ica_municipios ((true)) where base = 'ingresos' and activo;

-- A-4 del plan, sin confirmar.
insert into public.ica_municipios (municipio, departamento, base, tarifa_por_mil, nota) values
  ('Restrepo', 'Meta', 'ingresos', 4, 'Donde se fabrica. Tarifa por confirmar con el acuerdo municipal vigente.'),
  ('Medellín', 'Antioquia', 'cero', null, 'Donde se vende lo fabricado en otro municipio. Por confirmar.');

-- Qué cuentas de ingresos entran a la base del ICA. Nulo: por definir (no suma).
alter table public.cuentas_contables add column suma_ica boolean;

create trigger tocar_impuestos_venta before update on public.impuestos_venta for each row execute function privado.tocar_actualizado_en();
create trigger tocar_ica_municipios before update on public.ica_municipios for each row execute function privado.tocar_actualizado_en();
create trigger bitacora_impuestos_venta after insert or update or delete on public.impuestos_venta for each row execute function privado.registrar_bitacora();
create trigger bitacora_producto_impuestos after insert or update or delete on public.producto_impuestos for each row execute function privado.registrar_bitacora();
create trigger bitacora_ica_municipios after insert or update or delete on public.ica_municipios for each row execute function privado.registrar_bitacora();

-- -----------------------------------------------------------------------------
-- Contabilidad: la venta separa el impuesto
-- -----------------------------------------------------------------------------
-- El ingreso de la venta en feria deja de ser el total: es lo que queda después
-- del impuesto. Si la regla no está como se espera, no se aplica nada.
do $$
declare
  v_n integer;
begin
  update public.reglas_contables set importe = 'venta'
  where evento = 'venta_feria' and lado = 'credito' and origen_cuenta = 'producto_ingreso' and importe = 'total';
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'Esperaba una sola regla de ingreso para la venta en feria y encontré %. Revisa las reglas antes de aplicar la migración.', v_n;
  end if;
end $$;

insert into public.reglas_contables (evento, orden, lado, origen_cuenta, cuenta_id, importe, con_tercero) values
  ('venta_pedido', 30, 'credito', 'cuenta_del_item', null, 'impuesto_venta', false),
  ('venta_feria', 30, 'credito', 'cuenta_del_item', null, 'impuesto_venta', false);

-- Separa de un valor con impuestos incluidos lo que es de cada impuesto.
--   p_impuestos: [{impuesto_id, nombre, tipo, tarifa, cuenta_id, suma_a_base_iva}]
--   devuelve {ingreso, impuestos: [{impuesto_id, nombre, tipo, tarifa, cuenta_id, valor}]}
-- Con O = suma de las tarifas de los "otros", Ob = la de los que hacen parte de
-- la base del IVA y t = la del IVA:  base = total / (1 + O + t × (1 + Ob)).
-- Cada impuesto se redondea al centavo y el ingreso es lo que queda, así la
-- suma siempre da el total. Se calcula con enteros para que dé lo mismo en la
-- base, en la aplicación y en las pruebas.
create function privado.liquidar_venta(p_total numeric, p_impuestos jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_centavos numeric := round(coalesce(p_total, 0) * 100);
  v_otros numeric := 0;
  v_en_base numeric := 0;
  v_iva numeric := 0;
  v_ivas integer := 0;
  v_sin_definir text;
  v_den numeric;
  v_i jsonb;
  v_milesimas numeric;
  v_num numeric;
  v_valor numeric;
  v_suma numeric := 0;
  v_salida jsonb := '[]'::jsonb;
begin
  for v_i in select * from jsonb_array_elements(coalesce(p_impuestos, '[]'::jsonb)) loop
    v_milesimas := round((v_i ->> 'tarifa')::numeric * 1000);
    if v_i ->> 'tipo' = 'iva' then
      v_ivas := v_ivas + 1;
      v_iva := v_iva + v_milesimas;
    else
      v_otros := v_otros + v_milesimas;
      if v_i ->> 'suma_a_base_iva' is null then
        v_sin_definir := coalesce(v_sin_definir, v_i ->> 'nombre');
      elsif (v_i ->> 'suma_a_base_iva')::boolean then
        v_en_base := v_en_base + v_milesimas;
      end if;
    end if;
  end loop;

  if v_ivas > 1 then
    raise exception 'Un producto no puede llevar dos IVA a la vez. Deja uno solo en Contabilidad › Configuración › Impuestos.'
      using errcode = 'P0001';
  end if;
  if v_ivas = 1 and v_sin_definir is not null then
    raise exception 'Falta decir si «%» hace parte de la base del IVA. Complétalo en Contabilidad › Configuración › Impuestos.',
      v_sin_definir using errcode = 'P0001';
  end if;

  v_den := 10000000000 + v_otros * 100000 + v_iva * (100000 + v_en_base);
  for v_i in select * from jsonb_array_elements(coalesce(p_impuestos, '[]'::jsonb)) loop
    v_num := v_centavos * round((v_i ->> 'tarifa')::numeric * 1000)
             * case when v_i ->> 'tipo' = 'iva' then 100000 + v_en_base else 100000 end;
    v_valor := div(2 * v_num + v_den, 2 * v_den) / 100;
    v_suma := v_suma + v_valor;
    v_salida := v_salida || jsonb_build_object(
      'impuesto_id', (v_i ->> 'impuesto_id')::bigint, 'nombre', v_i ->> 'nombre', 'tipo', v_i ->> 'tipo',
      'tarifa', (v_i ->> 'tarifa')::numeric, 'cuenta_id', (v_i ->> 'cuenta_id')::bigint, 'valor', round(v_valor, 2));
  end loop;

  return jsonb_build_object('ingreso', round(v_centavos / 100 - v_suma, 2), 'impuestos', v_salida);
end;
$$;

-- Los impuestos que lleva un producto en un canal y una fecha. No mira si el
-- impuesto sigue activo: desactivarlo solo lo saca de las respuestas nuevas.
create function privado.impuestos_de_producto(p_producto_id bigint, p_canal text, p_fecha date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'impuesto_id', i.id, 'nombre', i.nombre, 'tipo', i.tipo, 'tarifa', i.tarifa,
    'cuenta_id', i.cuenta_id, 'suma_a_base_iva', i.suma_a_base_iva
  ) order by (i.tipo = 'iva') desc, i.id), '[]'::jsonb)
  from (
    select distinct on (pi.impuesto_id) pi.impuesto_id, pi.aplica
    from public.producto_impuestos pi
    where pi.producto_id = p_producto_id and pi.canal = p_canal and pi.desde <= p_fecha
    order by pi.impuesto_id, pi.desde desc
  ) v
  join public.impuestos_venta i on i.id = v.impuesto_id
  where v.aplica;
$$;

-- Lo que la liquidación de un renglón le entrega a la matriz: el ingreso y cada impuesto a su cuenta.
create function privado.importes_de_venta(p_total numeric, p_producto_id bigint, p_canal text, p_fecha date, p_detalle text, p_nombre text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_array(jsonb_build_object(
           'clave', 'venta', 'valor', l.liq -> 'ingreso', 'producto_id', p_producto_id, 'detalle', p_detalle))
         || coalesce((
           select jsonb_agg(jsonb_build_object(
             'clave', 'impuesto_venta', 'valor', i -> 'valor', 'cuenta_id', i -> 'cuenta_id',
             'detalle', (i ->> 'nombre') || ' ' || replace(trim_scale((i ->> 'tarifa')::numeric)::text, '.', ',') || ' % de ' || p_nombre))
           from jsonb_array_elements(l.liq -> 'impuestos') i), '[]'::jsonb)
  from (select privado.liquidar_venta(p_total, privado.impuestos_de_producto(p_producto_id, p_canal, p_fecha)) as liq) l;
$$;

-- La venta de un pedido, con el impuesto de cada renglón separado.
create function privado.armar_venta_pedido(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pedido public.pedidos;
  v_tercero bigint;
  v_cliente text;
  v_fecha date;
  v_importes jsonb;
begin
  select p.* into v_pedido
  from public.pedidos p join public.estados_pedido e on e.codigo = p.estado and e.descuenta_inventario
  where p.id = p_id;
  if not found or v_pedido.total = 0 then
    return null;
  end if;
  if v_pedido.precio_pendiente then
    raise exception 'El pedido #% tiene productos sin precio. Ponles precio para poder contabilizar la venta.', p_id
      using errcode = 'P0001';
  end if;
  select cl.tercero_id, cl.nombre into v_tercero, v_cliente from public.clientes cl where cl.id = v_pedido.cliente_id;
  select (h.creado_en at time zone 'America/Bogota')::date into v_fecha
  from public.pedido_historial h
  where h.pedido_id = p_id and h.estado_nuevo = v_pedido.estado
  order by h.id desc limit 1;
  v_fecha := coalesce(v_fecha, privado.hoy_bogota());

  select coalesce(jsonb_agg(x.item order by x.linea, x.n), '[]'::jsonb) into v_importes
  from (
    select l.id as linea, e.n, e.item
    from public.pedido_lineas l
    join public.presentaciones pr on pr.id = l.presentacion_id
    join public.productos prod on prod.id = pr.producto_id
    cross join lateral jsonb_array_elements(privado.importes_de_venta(
      l.subtotal, pr.producto_id, 'pedido', v_fecha, l.cantidad || ' × ' || prod.nombre, prod.nombre
    )) with ordinality as e (item, n)
    where l.pedido_id = p_id
  ) x;

  return jsonb_build_object(
    'evento', 'venta_pedido', 'fecha', v_fecha,
    'descripcion', 'Venta del pedido #' || p_id || ' · ' || v_cliente, 'tercero_id', v_tercero,
    'importes', v_importes || jsonb_build_object('clave', 'total', 'valor', v_pedido.total)
  );
end;
$$;

-- La venta en feria, con su impuesto separado.
create function privado.armar_venta_feria(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_venta public.evento_ventas;
  v_producto bigint;
  v_nombre text;
  v_texto text;
  v_fecha date;
begin
  select * into v_venta from public.evento_ventas where id = p_id;
  if not found or v_venta.total = 0 then
    return null;
  end if;
  select v_venta.cantidad || ' × ' || prod.nombre, pr.producto_id, prod.nombre into v_texto, v_producto, v_nombre
  from public.presentaciones pr join public.productos prod on prod.id = pr.producto_id
  where pr.id = v_venta.presentacion_id;
  v_fecha := (v_venta.vendido_en at time zone 'America/Bogota')::date;

  return jsonb_build_object(
    'evento', 'venta_feria', 'fecha', v_fecha,
    'descripcion', 'Venta en feria #' || v_venta.evento_id || ' · ' || v_texto, 'tercero_id', null,
    'importes', jsonb_build_array(jsonb_build_object(
        'clave', 'total', 'valor', v_venta.total, 'metodo_pago_id', v_venta.metodo_pago_id, 'detalle', v_texto))
      || privado.importes_de_venta(v_venta.total, v_producto, 'feria', v_fecha, v_texto, v_nombre)
  );
end;
$$;

-- El despachador de antes, con las ventas pasando por la liquidación.
create or replace function privado.armar_evento(p_evento text, p_tabla text, p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_tabla = 'pedidos' then
    return privado.armar_venta_pedido(p_id);
  elsif p_tabla = 'evento_ventas' then
    return privado.armar_venta_feria(p_id);
  elsif p_tabla = 'traslados_tesoreria' then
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

-- La de antes, más los impuestos de venta.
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
    union all
    select 'el impuesto «' || v.nombre || '»' from public.impuestos_venta v where v.cuenta_id = new.id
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

-- -----------------------------------------------------------------------------
-- Guardar los parámetros
-- -----------------------------------------------------------------------------
-- p_id nulo: crea. Lo que ya llevan los productos no se cambia: así volver a
-- contabilizar una venta vieja da siempre lo mismo.
create function privado.guardar_impuesto_venta(p_id bigint, p_datos jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.impuestos_venta;
  v_nombre text;
  v_tipo text;
  v_tarifa numeric;
  v_cuenta bigint;
  v_suma boolean;
  v_confirmado boolean;
  v_activo boolean;
  v_id bigint;
begin
  perform privado.exigir_edicion_contable();
  if p_id is not null then
    select * into v_a from public.impuestos_venta where id = p_id for update;
    if not found then
      raise exception 'Ese impuesto no existe.' using errcode = 'P0001';
    end if;
  end if;

  v_nombre := nullif(trim(coalesce(p_datos ->> 'nombre', v_a.nombre)), '');
  v_tipo := coalesce(p_datos ->> 'tipo', v_a.tipo);
  v_tarifa := coalesce((p_datos ->> 'tarifa')::numeric, v_a.tarifa);
  v_cuenta := coalesce((p_datos ->> 'cuenta_id')::bigint, v_a.cuenta_id);
  v_suma := case when p_datos ? 'suma_a_base_iva' then (p_datos ->> 'suma_a_base_iva')::boolean else v_a.suma_a_base_iva end;
  v_confirmado := coalesce((p_datos ->> 'confirmado')::boolean, v_a.confirmado, false);
  v_activo := coalesce((p_datos ->> 'activo')::boolean, v_a.activo, true);

  if v_nombre is null then
    raise exception 'Escribe el nombre del impuesto.' using errcode = 'P0001';
  end if;
  if v_tipo is null or v_tipo not in ('iva', 'otro') then
    raise exception 'Di si es IVA u otro impuesto.' using errcode = 'P0001';
  end if;
  if v_tarifa is null or v_tarifa <= 0 or v_tarifa >= 100 then
    raise exception 'Escribe la tarifa en porcentaje (por ejemplo 19).' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.cuentas_contables c where c.id = v_cuenta and c.activo and c.acepta_movimiento) then
    raise exception 'Elige una cuenta activa que reciba movimientos.' using errcode = 'P0001';
  end if;
  if v_tipo = 'iva' then
    v_suma := null;
  end if;
  -- El informe separa el IVA de los demás por su cuenta.
  if exists (
    select 1 from public.impuestos_venta o
    where o.cuenta_id = v_cuenta and o.tipo <> v_tipo and o.id is distinct from p_id
  ) then
    raise exception 'Esa cuenta ya la usa un impuesto de otra clase. Elige otra cuenta.' using errcode = 'P0001';
  end if;

  if p_id is not null and exists (select 1 from public.producto_impuestos pi where pi.impuesto_id = p_id and pi.aplica)
     and (v_tipo <> v_a.tipo or v_tarifa <> v_a.tarifa or v_cuenta <> v_a.cuenta_id or not v_confirmado
          or (v_a.suma_a_base_iva is not null and v_suma is distinct from v_a.suma_a_base_iva)) then
    raise exception 'Hay productos que ya llevan «%»: su tarifa y su cuenta no se cambian. Crea otro impuesto con el dato nuevo y asígnalo desde la fecha en que cambia.',
      v_a.nombre using errcode = 'P0001';
  end if;
  if p_id is not null and v_a.activo and not v_activo and exists (
    select 1 from (
      select distinct on (pi.producto_id, pi.canal) pi.aplica
      from public.producto_impuestos pi where pi.impuesto_id = p_id
      order by pi.producto_id, pi.canal, pi.desde desc
    ) u where u.aplica
  ) then
    raise exception 'Hay productos que todavía llevan «%». Responde «No» en cada uno desde la fecha en que deja de aplicar y después lo desactivas.',
      v_a.nombre using errcode = 'P0001';
  end if;

  if p_id is null then
    insert into public.impuestos_venta (nombre, tipo, tarifa, cuenta_id, suma_a_base_iva, confirmado, activo)
    values (v_nombre, v_tipo, v_tarifa, v_cuenta, v_suma, v_confirmado, v_activo)
    returning id into v_id;
  else
    update public.impuestos_venta
    set nombre = v_nombre, tipo = v_tipo, tarifa = v_tarifa, cuenta_id = v_cuenta,
        suma_a_base_iva = v_suma, confirmado = v_confirmado, activo = v_activo
    where id = p_id;
    v_id := p_id;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'Ya hay un impuesto con ese nombre.' using errcode = 'P0001';
end;
$$;

-- Responde, para varios productos a la vez, si llevan un impuesto desde una fecha.
create function privado.definir_impuesto_producto(
  p_producto_ids bigint[], p_impuesto_id bigint, p_canales text[], p_desde date, p_aplica boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.impuestos_venta;
  v_p bigint;
  v_c text;
  v_fecha date;
  v_filas integer := 0;
  v_ventas integer;
begin
  perform privado.exigir_edicion_contable();
  select * into v_i from public.impuestos_venta where id = p_impuesto_id;
  if not found then
    raise exception 'Ese impuesto no existe.' using errcode = 'P0001';
  end if;
  if p_aplica is null then
    raise exception 'Di si el producto lleva o no ese impuesto.' using errcode = 'P0001';
  end if;
  if p_desde is null then
    raise exception 'Escribe desde qué fecha.' using errcode = 'P0001';
  end if;
  if coalesce(cardinality(p_producto_ids), 0) = 0
     or exists (select 1 from unnest(p_producto_ids) as x (id)
                where not exists (select 1 from public.productos p where p.id = x.id)) then
    raise exception 'Elige al menos un producto.' using errcode = 'P0001';
  end if;
  if coalesce(cardinality(p_canales), 0) = 0
     or exists (select 1 from unnest(p_canales) as x (canal) where x.canal is null or x.canal not in ('pedido', 'feria')) then
    raise exception 'Di dónde aplica: en pedidos, en ferias o en los dos.' using errcode = 'P0001';
  end if;
  if p_aplica and not (v_i.confirmado and v_i.activo) then
    raise exception 'Antes de asignar «%» confirma su tarifa.', v_i.nombre using errcode = 'P0001';
  end if;
  perform privado.exigir_mes_abierto(p_desde);

  for v_p in select distinct x.id from unnest(p_producto_ids) as x (id) order by 1 loop
    for v_c in select distinct x.canal from unnest(p_canales) as x (canal) order by 1 loop
      -- Un producto lleva un solo IVA: el nuevo reemplaza al que tenía desde esa fecha.
      if p_aplica and v_i.tipo = 'iva' then
        insert into public.producto_impuestos (producto_id, canal, impuesto_id, desde, aplica, creado_por)
        select v_p, v_c, (o ->> 'impuesto_id')::bigint, p_desde, false, (select auth.uid())
        from jsonb_array_elements(privado.impuestos_de_producto(v_p, v_c, p_desde)) o
        where o ->> 'tipo' = 'iva' and (o ->> 'impuesto_id')::bigint <> p_impuesto_id
        on conflict (producto_id, canal, impuesto_id, desde)
        do update set aplica = false, creado_por = excluded.creado_por, creado_en = now();
      end if;

      insert into public.producto_impuestos (producto_id, canal, impuesto_id, desde, aplica, creado_por)
      values (v_p, v_c, p_impuesto_id, p_desde, p_aplica, (select auth.uid()))
      on conflict (producto_id, canal, impuesto_id, desde)
      do update set aplica = excluded.aplica, creado_por = excluded.creado_por, creado_en = now();
      v_filas := v_filas + 1;

      -- La combinación tiene que poderse liquidar desde esa fecha en adelante.
      for v_fecha in
        select distinct pi.desde from public.producto_impuestos pi
        where pi.producto_id = v_p and pi.canal = v_c and pi.desde >= p_desde order by 1
      loop
        perform privado.liquidar_venta(0, privado.impuestos_de_producto(v_p, v_c, v_fecha));
      end loop;
    end loop;
  end loop;

  -- Lo ya contabilizado desde esa fecha no cambia solo: se avisa.
  select count(*) into v_ventas from (
    select k.id
    from public.comprobantes k
    join public.evento_ventas v on v.id = k.origen_id
    join public.presentaciones pr on pr.id = v.presentacion_id
    where 'feria' = any (p_canales) and k.origen_tabla = 'evento_ventas' and k.evento = 'venta_feria'
      and k.reversa_de is null and k.fecha >= p_desde and pr.producto_id = any (p_producto_ids)
      and not exists (select 1 from public.comprobantes r where r.reversa_de = k.id)
    union all
    select k.id
    from public.comprobantes k
    where 'pedido' = any (p_canales) and k.origen_tabla = 'pedidos' and k.evento = 'venta_pedido'
      and k.reversa_de is null and k.fecha >= p_desde
      and not exists (select 1 from public.comprobantes r where r.reversa_de = k.id)
      and exists (
        select 1 from public.pedido_lineas l join public.presentaciones pr on pr.id = l.presentacion_id
        where l.pedido_id = k.origen_id and pr.producto_id = any (p_producto_ids))
  ) x;

  return jsonb_build_object('filas', v_filas, 'ventas_ya_contabilizadas', v_ventas);
end;
$$;

create function privado.guardar_ica_municipio(p_id bigint, p_datos jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.ica_municipios;
  v_municipio text;
  v_departamento text;
  v_base text;
  v_tarifa numeric;
  v_confirmado boolean;
  v_activo boolean;
  v_nota text;
  v_id bigint;
  v_restriccion text;
begin
  perform privado.exigir_edicion_contable();
  if p_id is not null then
    select * into v_a from public.ica_municipios where id = p_id for update;
    if not found then
      raise exception 'Ese municipio no existe.' using errcode = 'P0001';
    end if;
  end if;

  v_municipio := nullif(trim(coalesce(p_datos ->> 'municipio', v_a.municipio)), '');
  v_departamento := nullif(trim(coalesce(p_datos ->> 'departamento', v_a.departamento)), '');
  v_base := coalesce(p_datos ->> 'base', v_a.base);
  v_tarifa := case when p_datos ? 'tarifa_por_mil' then (p_datos ->> 'tarifa_por_mil')::numeric else v_a.tarifa_por_mil end;
  v_confirmado := coalesce((p_datos ->> 'confirmado')::boolean, v_a.confirmado, false);
  v_activo := coalesce((p_datos ->> 'activo')::boolean, v_a.activo, true);
  v_nota := case when p_datos ? 'nota' then nullif(trim(p_datos ->> 'nota'), '') else v_a.nota end;

  if v_municipio is null or v_departamento is null then
    raise exception 'Escribe el municipio y el departamento.' using errcode = 'P0001';
  end if;
  if v_base is null or v_base not in ('ingresos', 'cero') then
    raise exception 'Di sobre qué se declara allí: los ingresos o sin base.' using errcode = 'P0001';
  end if;
  if v_tarifa is not null and v_tarifa < 0 then
    raise exception 'La tarifa no puede ser negativa.' using errcode = 'P0001';
  end if;
  if v_base = 'cero' then
    v_tarifa := null;
  end if;
  if v_confirmado and v_base = 'ingresos' and v_tarifa is null then
    raise exception 'Para confirmar escribe la tarifa por mil.' using errcode = 'P0001';
  end if;

  if p_id is null then
    insert into public.ica_municipios (municipio, departamento, base, tarifa_por_mil, confirmado, activo, nota)
    values (v_municipio, v_departamento, v_base, v_tarifa, v_confirmado, v_activo, v_nota)
    returning id into v_id;
  else
    update public.ica_municipios
    set municipio = v_municipio, departamento = v_departamento, base = v_base, tarifa_por_mil = v_tarifa,
        confirmado = v_confirmado, activo = v_activo, nota = v_nota
    where id = p_id;
    v_id := p_id;
  end if;
  return v_id;
exception when unique_violation then
  get stacked diagnostics v_restriccion = constraint_name;
  if v_restriccion = 'ica_un_municipio_con_ingresos' then
    raise exception 'Los ingresos ya se declaran en otro municipio. Solo uno puede llevarlos: cambia primero el otro.'
      using errcode = 'P0001';
  end if;
  raise exception 'Ese municipio ya está en la lista.' using errcode = 'P0001';
end;
$$;

-- p_suma nulo: la cuenta vuelve a "por definir".
create function privado.marcar_cuenta_ica(p_cuenta_id bigint, p_suma boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  update public.cuentas_contables set suma_ica = p_suma
  where id = p_cuenta_id and clase = 4 and acepta_movimiento;
  if not found then
    raise exception 'Elige una cuenta de ingresos que reciba movimientos.' using errcode = 'P0001';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Consultas
-- -----------------------------------------------------------------------------
-- La última respuesta de cada producto por canal e impuesto, y cuáles productos
-- en venta tienen todavía algún impuesto sin definir.
create function privado.impuestos_por_producto()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_productos jsonb;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'nombre', p.nombre, 'activo', p.activo,
    'respuestas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'canal', u.canal, 'impuesto_id', u.impuesto_id, 'aplica', u.aplica, 'desde', u.desde
      ) order by u.canal, u.impuesto_id)
      from (
        select distinct on (pi.canal, pi.impuesto_id) pi.canal, pi.impuesto_id, pi.aplica, pi.desde
        from public.producto_impuestos pi where pi.producto_id = p.id
        order by pi.canal, pi.impuesto_id, pi.desde desc
      ) u), '[]'::jsonb),
    'pendiente', p.activo and exists (
      select 1 from public.impuestos_venta i cross join unnest(array['pedido', 'feria']) as c (canal)
      where i.activo and not exists (
        select 1 from public.producto_impuestos pi
        where pi.producto_id = p.id and pi.canal = c.canal and pi.impuesto_id = i.id))
  ) order by lower(p.nombre)), '[]'::jsonb)
  into v_productos
  from public.productos p;

  return jsonb_build_object(
    'hoy', privado.hoy_bogota(),
    'productos', v_productos,
    'pendientes', (select count(*) from jsonb_array_elements(v_productos) x where (x ->> 'pendiente')::boolean),
    'en_uso', (select coalesce(jsonb_agg(distinct pi.impuesto_id), '[]'::jsonb)
               from public.producto_impuestos pi where pi.aplica)
  );
end;
$$;

-- Lo que un grupo de cuentas se movió por el crédito, menos el débito.
-- p_desde nulo: desde el comienzo.
create function privado.movimiento_cuentas(p_cuentas bigint[], p_desde date, p_hasta date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(l.credito - l.debito), 0)
  from public.comprobante_lineas l
  join public.comprobantes k on k.id = l.comprobante_id
  where l.cuenta_id = any (p_cuentas) and (p_desde is null or k.fecha >= p_desde) and k.fecha <= p_hasta;
$$;

-- Informe de impuestos de un periodo. Todo sale de los libros; de las compras
-- solo toma el concepto, la base y la tarifa de cada retención.
create function privado.informe_impuestos(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ret bigint[];
  v_iva bigint[];
  v_desc bigint[];
  v_filas jsonb;
  v_explicado numeric;
  v_ret_periodo numeric;
  v_ret_antes numeric;
  v_generado numeric;
  v_descontable numeric;
  v_otros jsonb;
  v_cuentas jsonb;
  v_base numeric;
  v_municipios jsonb;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'Elige un periodo válido.' using errcode = 'P0001';
  end if;

  -- Retenciones: lo que cada compra del periodo le sumó (o su anulación le restó) a las cuentas de retención.
  select coalesce(array_agg(distinct x.cuenta_id), '{}') into v_ret from (
    select t.cuenta_id from public.tarifas_retencion t
    union
    select r.cuenta_id from public.compra_retenciones r
  ) x;

  select coalesce(jsonb_agg(to_jsonb(f) order by f.concepto, f.tercero, f.tarifa), '[]'::jsonb), coalesce(sum(f.valor), 0)
  into v_filas, v_explicado
  from (
    select r.concepto, r.tarifa, cu.codigo as cuenta_codigo, cu.nombre as cuenta,
           c.tercero_id, t.nombre as tercero, t.numero_documento as documento,
           sum(case when k.reversa_de is null then r.base else -r.base end) as base,
           sum(case when k.reversa_de is null then r.valor else -r.valor end) as valor
    from public.comprobantes k
    join public.compras c on c.id = k.origen_id
    join public.compra_retenciones r on r.compra_id = c.id
    join public.cuentas_contables cu on cu.id = r.cuenta_id
    join public.terceros t on t.id = c.tercero_id
    where k.origen_tabla = 'compras' and k.evento = 'compra' and k.fecha between p_desde and p_hasta
    group by r.concepto, r.tarifa, cu.codigo, cu.nombre, c.tercero_id, t.nombre, t.numero_documento
    having sum(case when k.reversa_de is null then r.valor else -r.valor end) <> 0
  ) f;
  v_ret_periodo := privado.movimiento_cuentas(v_ret, p_desde, p_hasta);
  v_ret_antes := privado.movimiento_cuentas(v_ret, null, p_desde - 1);

  -- IVA: el generado sale de las cuentas de los impuestos tipo IVA; el
  -- descontable, de la cuenta a la que la regla de la compra manda el IVA.
  select coalesce(array_agg(distinct i.cuenta_id), '{}') into v_iva from public.impuestos_venta i where i.tipo = 'iva';
  select coalesce(array_agg(distinct r.cuenta_id), '{}') into v_desc
  from public.reglas_contables r
  where r.evento = 'compra' and r.importe = 'iva_descontable' and r.cuenta_id is not null;
  v_generado := privado.movimiento_cuentas(v_iva, p_desde, p_hasta);
  v_descontable := -privado.movimiento_cuentas(v_desc, p_desde, p_hasta);

  select coalesce(jsonb_agg(jsonb_build_object(
    'cuenta_codigo', cu.codigo, 'cuenta', cu.nombre, 'nombre', x.nombres,
    'valor', privado.movimiento_cuentas(array[x.cuenta_id], p_desde, p_hasta),
    'saldo', privado.movimiento_cuentas(array[x.cuenta_id], null, p_hasta)
  ) order by cu.codigo), '[]'::jsonb)
  into v_otros
  from (
    select i.cuenta_id, string_agg(i.nombre, ', ' order by i.id) as nombres
    from public.impuestos_venta i where i.tipo = 'otro' group by i.cuenta_id
  ) x
  join public.cuentas_contables cu on cu.id = x.cuenta_id;

  -- ICA: la base son las cuentas de ingresos marcadas, ya sin los impuestos de la venta.
  select coalesce(jsonb_agg(to_jsonb(q) order by q.codigo), '[]'::jsonb),
         coalesce(sum(q.valor) filter (where q.suma_ica), 0)
  into v_cuentas, v_base
  from (
    select cu.id, cu.codigo, cu.nombre, cu.suma_ica,
           privado.movimiento_cuentas(array[cu.id], p_desde, p_hasta) as valor
    from public.cuentas_contables cu
    where cu.clase = 4 and cu.acepta_movimiento
  ) q
  where q.valor <> 0 or q.suma_ica is not null;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'municipio', m.municipio, 'departamento', m.departamento, 'base', m.base,
    'tarifa_por_mil', m.tarifa_por_mil, 'confirmado', m.confirmado, 'nota', m.nota,
    'base_gravable', case when m.base = 'ingresos' then v_base else 0 end,
    'valor', case when m.base = 'cero' then 0
                  when m.confirmado and m.tarifa_por_mil is not null then round(v_base * m.tarifa_por_mil / 1000, 2) end
  ) order by (m.base = 'ingresos') desc, m.municipio), '[]'::jsonb)
  into v_municipios
  from public.ica_municipios m where m.activo;

  return jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'retenciones', jsonb_build_object(
      'filas', v_filas,
      'otros_movimientos', v_ret_periodo - v_explicado,
      'total_periodo', v_ret_periodo,
      'saldo_anterior', v_ret_antes,
      'saldo_final', v_ret_antes + v_ret_periodo),
    'iva', jsonb_build_object(
      'generado', v_generado, 'descontable', v_descontable, 'diferencia', v_generado - v_descontable,
      'saldo', privado.movimiento_cuentas(
        (select coalesce(array_agg(distinct u.id), '{}') from unnest(v_iva || v_desc) as u (id)), null, p_hasta)),
    'otros', v_otros,
    'ica', jsonb_build_object(
      'base', v_base,
      'cuentas', v_cuentas,
      'por_definir', (select coalesce(sum((x ->> 'valor')::numeric), 0) from jsonb_array_elements(v_cuentas) x
                      where x ->> 'suma_ica' is null),
      'municipios', v_municipios,
      'regimen_empresa', (select a.regimen_empresa from public.ajustes_tributarios a))
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- RPC públicas
-- -----------------------------------------------------------------------------
create function public.guardar_impuesto_venta(p_id bigint, p_datos jsonb)
returns bigint
language sql security invoker set search_path = ''
as $$ select privado.guardar_impuesto_venta(p_id, p_datos); $$;

create function public.definir_impuesto_producto(
  p_producto_ids bigint[], p_impuesto_id bigint, p_canales text[], p_desde date, p_aplica boolean
)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.definir_impuesto_producto(p_producto_ids, p_impuesto_id, p_canales, p_desde, p_aplica); $$;

create function public.guardar_ica_municipio(p_id bigint, p_datos jsonb)
returns bigint
language sql security invoker set search_path = ''
as $$ select privado.guardar_ica_municipio(p_id, p_datos); $$;

create function public.marcar_cuenta_ica(p_cuenta_id bigint, p_suma boolean)
returns void
language sql security invoker set search_path = ''
as $$ select privado.marcar_cuenta_ica(p_cuenta_id, p_suma); $$;

create function public.impuestos_por_producto()
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.impuestos_por_producto(); $$;

create function public.informe_impuestos(p_desde date, p_hasta date)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.informe_impuestos(p_desde, p_hasta); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function
  privado.guardar_impuesto_venta(bigint, jsonb),
  privado.definir_impuesto_producto(bigint[], bigint, text[], date, boolean),
  privado.guardar_ica_municipio(bigint, jsonb), privado.marcar_cuenta_ica(bigint, boolean),
  privado.impuestos_por_producto(), privado.informe_impuestos(date, date)
to authenticated, service_role;

revoke all on function
  public.guardar_impuesto_venta(bigint, jsonb),
  public.definir_impuesto_producto(bigint[], bigint, text[], date, boolean),
  public.guardar_ica_municipio(bigint, jsonb), public.marcar_cuenta_ica(bigint, boolean),
  public.impuestos_por_producto(), public.informe_impuestos(date, date)
from public, anon;
grant execute on function
  public.guardar_impuesto_venta(bigint, jsonb),
  public.definir_impuesto_producto(bigint[], bigint, text[], date, boolean),
  public.guardar_ica_municipio(bigint, jsonb), public.marcar_cuenta_ica(bigint, boolean),
  public.impuestos_por_producto(), public.informe_impuestos(date, date)
to authenticated;

-- Solo lectura: se escribe únicamente por las funciones de arriba.
revoke all on public.impuestos_venta, public.producto_impuestos, public.ica_municipios from anon, authenticated;
grant all on public.impuestos_venta, public.producto_impuestos, public.ica_municipios to service_role;
grant select on public.impuestos_venta, public.producto_impuestos, public.ica_municipios to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.impuestos_venta enable row level security;
alter table public.producto_impuestos enable row level security;
alter table public.ica_municipios enable row level security;

create policy "impuestos_venta: ver" on public.impuestos_venta for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "producto_impuestos: ver" on public.producto_impuestos for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "ica_municipios: ver" on public.ica_municipios for select to authenticated
  using ((select privado.ve_contabilidad()));
