-- =============================================================================
-- Monet · MiniERP — Contabilidad, fase 3a: proveedores y compras
--
--  * Una compra se captura una sola vez: proveedor, soporte, lo comprado y si
--    ya se pagó. Crea la entrada de inventario, el comprobante y el egreso.
--  * Puede quedar por pagar; los pagos (parciales o no) se registran después.
--  * Se anula con motivo: reversa los comprobantes y saca el inventario.
--  * Insumos y empaques dejan de registrarse como gasto suelto.
--  * La "entrada" suelta de inventario queda solo para la administración.
--
-- Sin impuestos: el valor de cada ítem es lo pagado, con IVA incluido. El IVA,
-- la retención y los avisos tributarios llegan en la fase 3b.
-- Aditiva: no cambia compras, gastos ni comprobantes existentes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Guardas: cuentas que esta migración necesita encontrar
-- -----------------------------------------------------------------------------
insert into public.cuentas_contables (codigo, nombre, naturaleza, exige_tercero, cuenta_padre_id) values
  ('140505', 'Materias primas', 'debito', false, (select id from public.cuentas_contables where codigo = '1')),
  ('145505', 'Empaques y materiales', 'debito', false, (select id from public.cuentas_contables where codigo = '1')),
  ('220505', 'Proveedores', 'credito', true, (select id from public.cuentas_contables where codigo = '2'))
on conflict (codigo) do nothing;

do $$
begin
  if exists (
    select 1 from public.cuentas_contables
    where codigo in ('140505', '145505', '220505') and not (activo and acepta_movimiento)
  ) then
    raise exception 'Las cuentas 140505, 145505 y 220505 deben estar activas y recibir movimientos antes de aplicar la migración.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Permiso "compras"
-- -----------------------------------------------------------------------------
alter table public.perfiles add column perm_compras boolean not null default false;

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
              when 'contabilidad' then pf.perm_contabilidad
              when 'compras' then pf.perm_compras
              else false
            end)
      )
  );
$$;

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
  if v_rol not in ('admin', 'operador', 'mayorista', 'contador') then
    v_rol := 'operador';
  end if;

  insert into public.perfiles (
    id, correo, nombre, rol, activo, cliente_id,
    perm_produccion, perm_inventario, perm_pedidos, perm_finanzas, perm_ferias, perm_contabilidad, perm_compras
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
    coalesce((v_app -> 'permisos' ->> 'ferias')::boolean, false),
    coalesce((v_app -> 'permisos' ->> 'contabilidad')::boolean, false),
    coalesce((v_app -> 'permisos' ->> 'compras')::boolean, false)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- Quién ve las compras: quien las registra y quien lleva la contabilidad.
create function privado.ve_compras()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select privado.ve_contabilidad() or privado.tiene_permiso('compras');
$$;

-- -----------------------------------------------------------------------------
-- A qué cuenta de inventario entra lo comprado
-- -----------------------------------------------------------------------------
alter table public.ajustes_contables
  add column cuenta_inventario_insumos_id bigint references public.cuentas_contables (id) on delete restrict,
  add column cuenta_inventario_empaques_id bigint references public.cuentas_contables (id) on delete restrict;
create index ajustes_contables_inv_insumos_idx on public.ajustes_contables (cuenta_inventario_insumos_id);
create index ajustes_contables_inv_empaques_idx on public.ajustes_contables (cuenta_inventario_empaques_id);

update public.ajustes_contables
set cuenta_inventario_insumos_id = (select id from public.cuentas_contables where codigo = '140505'),
    cuenta_inventario_empaques_id = (select id from public.cuentas_contables where codigo = '145505');

-- Excepción opcional: un insumo que va a una cuenta distinta de la de su tipo.
alter table public.insumos
  add column cuenta_inventario_id bigint references public.cuentas_contables (id) on delete restrict;
create index insumos_cuenta_inventario_id_idx on public.insumos (cuenta_inventario_id);

-- Categorías que ya no se anotan como gasto suelto: se compran por Compras.
alter table public.categorias_finanzas drop constraint categorias_finanzas_uso_check;
alter table public.categorias_finanzas
  add constraint categorias_finanzas_uso_check check (uso in ('libre', 'cobro_pedido', 'venta_feria', 'compra'));
update public.categorias_finanzas set uso = 'compra' where tipo = 'gasto' and nombre in ('Insumos', 'Empaques');

-- -----------------------------------------------------------------------------
-- Tablas
-- -----------------------------------------------------------------------------
create table public.compras (
  id bigint generated always as identity primary key,
  tercero_id bigint not null references public.terceros (id) on delete restrict,
  fecha date not null default privado.hoy_bogota(),
  tipo_soporte text not null default 'otro'
    check (tipo_soporte in ('factura_electronica', 'documento_soporte', 'cuenta_cobro', 'tiquete', 'otro')),
  numero_soporte text,
  soporte_path text,
  nota text,
  -- Lo pagado por todo, con IVA incluido. Lo calcula la base al sumar las líneas.
  total numeric(14, 2) not null check (total > 0),
  estado text not null default 'registrada' check (estado in ('registrada', 'anulada')),
  anulada_en timestamptz,
  -- Sin llave foránea a propósito: borrar un usuario no debe tocar la compra.
  anulada_por uuid,
  motivo_anulacion text,
  client_uuid uuid not null unique,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  check ((estado = 'anulada') = (anulada_en is not null)),
  check (estado <> 'anulada' or length(trim(coalesce(motivo_anulacion, ''))) > 0)
);
create index compras_fecha_idx on public.compras (fecha);
create index compras_tercero_id_idx on public.compras (tercero_id);
create index compras_creado_por_idx on public.compras (creado_por);

alter table public.movimientos_inventario
  add column compra_id bigint references public.compras (id) on delete restrict;
create index movimientos_inventario_compra_id_idx on public.movimientos_inventario (compra_id);

-- Lo comprado: un insumo (entra al inventario) o un gasto (va a su categoría).
create table public.compra_lineas (
  id bigint generated always as identity primary key,
  compra_id bigint not null references public.compras (id) on delete restrict,
  orden smallint not null default 0,
  destino text not null check (destino in ('insumo', 'gasto')),
  insumo_id bigint references public.insumos (id) on delete restrict,
  categoria_id bigint references public.categorias_finanzas (id) on delete restrict,
  descripcion text,
  cantidad numeric(14, 4) check (cantidad > 0),
  unidad text check (unidad in ('g', 'kg', 'ml', 'l', 'und')),
  -- La cantidad en la unidad en que se lleva la existencia del insumo.
  cantidad_base numeric(14, 4) check (cantidad_base > 0),
  valor numeric(14, 2) not null check (valor > 0),
  -- Lo que costó cada unidad base (el "último precio").
  costo_unitario numeric(14, 4) generated always as (round(valor / cantidad_base, 4)) stored,
  movimiento_inventario_id bigint references public.movimientos_inventario (id) on delete restrict,
  check (
    (destino = 'insumo' and insumo_id is not null and categoria_id is null
      and cantidad is not null and unidad is not null and cantidad_base is not null)
    or (destino = 'gasto' and categoria_id is not null and insumo_id is null
      and cantidad is null and unidad is null and cantidad_base is null)
  )
);
create index compra_lineas_compra_id_idx on public.compra_lineas (compra_id);
create index compra_lineas_insumo_id_idx on public.compra_lineas (insumo_id);
create index compra_lineas_categoria_id_idx on public.compra_lineas (categoria_id);
create index compra_lineas_movimiento_idx on public.compra_lineas (movimiento_inventario_id);

create table public.compra_pagos (
  id bigint generated always as identity primary key,
  compra_id bigint not null references public.compras (id) on delete restrict,
  fecha date not null default privado.hoy_bogota(),
  valor numeric(14, 2) not null check (valor > 0),
  metodo_pago_id bigint not null references public.metodos_pago (id) on delete restrict,
  nota text,
  estado text not null default 'registrado' check (estado in ('registrado', 'anulado')),
  anulado_en timestamptz,
  anulado_por uuid,
  motivo_anulacion text,
  client_uuid uuid not null unique,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  check ((estado = 'anulado') = (anulado_en is not null)),
  check (estado <> 'anulado' or length(trim(coalesce(motivo_anulacion, ''))) > 0)
);
create index compra_pagos_compra_id_idx on public.compra_pagos (compra_id);
create index compra_pagos_fecha_idx on public.compra_pagos (fecha);
create index compra_pagos_metodo_pago_id_idx on public.compra_pagos (metodo_pago_id);
create index compra_pagos_creado_por_idx on public.compra_pagos (creado_por);

create trigger bitacora_compras after insert or update or delete on public.compras for each row execute function privado.registrar_bitacora();
create trigger bitacora_compra_lineas after insert or update or delete on public.compra_lineas for each row execute function privado.registrar_bitacora();
create trigger bitacora_compra_pagos after insert or update or delete on public.compra_pagos for each row execute function privado.registrar_bitacora();

-- -----------------------------------------------------------------------------
-- Hechos contables nuevos
-- -----------------------------------------------------------------------------
insert into public.tipos_comprobante (codigo, nombre) values ('CO', 'Compra')
on conflict (codigo) do nothing;

insert into public.eventos_contables (codigo, nombre, descripcion, tipo_comprobante, orden) values
  ('compra', 'Compra', 'Se compra a un proveedor: entra al inventario o al gasto y se le queda debiendo.', 'CO', 100),
  ('pago_compra', 'Pago de una compra', 'Se le paga al proveedor: baja lo que se le debe.', 'CE', 110);

alter table public.reglas_contables drop constraint reglas_contables_origen_cuenta_check;
alter table public.reglas_contables
  add constraint reglas_contables_origen_cuenta_check
  check (origen_cuenta in ('fija', 'categoria', 'tesoreria', 'producto_ingreso', 'insumo_inventario'));

insert into public.reglas_contables (evento, orden, lado, origen_cuenta, cuenta_id, importe, con_tercero) values
  ('compra', 10, 'debito', 'insumo_inventario', null, 'insumo', false),
  ('compra', 20, 'debito', 'categoria', null, 'gasto', false),
  ('compra', 30, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '220505'), 'total', true),
  ('pago_compra', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '220505'), 'total', true),
  ('pago_compra', 20, 'credito', 'tesoreria', null, 'total', false);

-- La de la fase 1, más el origen "insumo_inventario": la cuenta propia del
-- insumo o, si no tiene, la de su tipo (insumos o empaques).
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
  end if;

  raise exception 'La regla tiene un origen de cuenta desconocido (%).', p_origen using errcode = 'P0001';
end;
$$;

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
    select 'el producto «' || p.nombre || '»' from public.productos p where p.cuenta_ingreso_id = new.id
    union all
    select '«' || t.nombre || '» en caja y bancos' from public.cuentas_tesoreria t where t.cuenta_id = new.id and t.activo
    union all
    select 'el inventario de insumos o de empaques' from public.ajustes_contables a
      where new.id in (a.cuenta_inventario_insumos_id, a.cuenta_inventario_empaques_id)
    union all
    select 'el insumo «' || i.nombre || '»' from public.insumos i where i.cuenta_inventario_id = new.id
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
-- De registro a hecho contable
-- -----------------------------------------------------------------------------
create function privado.armar_compra(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.compras;
  v_proveedor text;
  v_importes jsonb;
begin
  select * into v_c from public.compras where id = p_id;
  if not found or v_c.estado = 'anulada' then
    return null;
  end if;
  select t.nombre into v_proveedor from public.terceros t where t.id = v_c.tercero_id;

  select jsonb_agg(
    case when l.destino = 'insumo' then jsonb_build_object(
      'clave', 'insumo', 'valor', l.valor, 'insumo_id', l.insumo_id,
      'detalle', rtrim(rtrim(l.cantidad::text, '0'), '.') || ' ' || l.unidad || ' de ' || i.nombre)
    else jsonb_build_object(
      'clave', 'gasto', 'valor', l.valor, 'categoria_id', l.categoria_id,
      'detalle', coalesce(l.descripcion, k.nombre))
    end order by l.orden, l.id)
  into v_importes
  from public.compra_lineas l
  left join public.insumos i on i.id = l.insumo_id
  left join public.categorias_finanzas k on k.id = l.categoria_id
  where l.compra_id = p_id;

  return jsonb_build_object(
    'evento', 'compra', 'fecha', v_c.fecha, 'tercero_id', v_c.tercero_id,
    'descripcion', 'Compra #' || p_id || ' · ' || v_proveedor
      || coalesce(' · ' || nullif(trim(v_c.numero_soporte), ''), ''),
    'importes', coalesce(v_importes, '[]'::jsonb) || jsonb_build_object('clave', 'total', 'valor', v_c.total)
  );
end;
$$;

create function privado.armar_pago_compra(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_p public.compra_pagos;
  v_tercero bigint;
  v_proveedor text;
begin
  select * into v_p from public.compra_pagos where id = p_id;
  if not found or v_p.estado = 'anulado' then
    return null;
  end if;
  select c.tercero_id, t.nombre into v_tercero, v_proveedor
  from public.compras c join public.terceros t on t.id = c.tercero_id where c.id = v_p.compra_id;

  return jsonb_build_object(
    'evento', 'pago_compra', 'fecha', v_p.fecha, 'tercero_id', v_tercero,
    'descripcion', 'Pago de la compra #' || v_p.compra_id || ' · ' || v_proveedor,
    'importes', jsonb_build_array(jsonb_build_object(
      'clave', 'total', 'valor', v_p.valor, 'metodo_pago_id', v_p.metodo_pago_id))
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
  end if;
  return privado.armar_evento_f1(p_evento, p_tabla, p_id);
end;
$$;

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
  ) hechos
  where hechos.fecha >= p_fecha;
$$;

-- -----------------------------------------------------------------------------
-- Reglas que cambian
-- -----------------------------------------------------------------------------
-- Categorías que no se registran a mano, que exigen pedido o que van por Compras.
create or replace function privado.validar_uso_categoria()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uso text;
begin
  -- Cambios que hace la propia base (p. ej. al borrar un pedido) no se validan.
  if pg_trigger_depth() > 1 or new.categoria_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.categoria_id = old.categoria_id and new.pedido_id is not distinct from old.pedido_id then
    return new;
  end if;

  select uso into v_uso from public.categorias_finanzas where id = new.categoria_id;
  if new.tipo = 'gasto' then
    -- En una feria se acepta: el gasto cuenta para el cuadre del efectivo.
    if v_uso = 'compra' and new.evento_id is null then
      raise exception 'Los insumos y empaques se registran en Compras, para que entren al inventario.'
        using errcode = 'P0001';
    end if;
    return new;
  end if;
  if v_uso = 'venta_feria' then
    raise exception 'Las ventas de ferias se registran desde la feria y ya se suman solas; no las anotes aquí.'
      using errcode = 'P0001';
  end if;
  if v_uso = 'cobro_pedido' and new.pedido_id is null then
    raise exception 'Elige el pedido que te están pagando. Si la venta no tiene pedido, créalo primero en Pedidos.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- La "entrada" suelta queda para la administración: lo que se compra entra por Compras.
drop policy "mov_inventario: registrar" on public.movimientos_inventario;
create policy "mov_inventario: registrar" on public.movimientos_inventario for insert to authenticated
  with check (
    ((select privado.tiene_permiso('inventario'))
      and (tipo in ('ajuste', 'merma') or (tipo = 'entrada' and (select privado.es_admin()))))
    or ((select privado.tiene_permiso('produccion')) and tipo in ('produccion', 'consumo_produccion'))
  );

-- -----------------------------------------------------------------------------
-- Ayudas internas
-- -----------------------------------------------------------------------------
create function privado.exigir_mes_abierto(p_fecha date)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.periodos_contables p
    where p.anio = extract(year from p_fecha) and p.mes = extract(month from p_fecha) and p.estado = 'cerrado'
  ) then
    raise exception 'El mes de esa fecha ya está cerrado en contabilidad. Usa una fecha de un mes abierto o pide que lo reabran.'
      using errcode = 'P0001';
  end if;
end;
$$;

create function privado.pesos(p_valor numeric)
returns text
language sql
immutable
set search_path = ''
as $$
  select '$ ' || replace(to_char(round(p_valor), 'FM999,999,999,990'), ',', '.');
$$;

-- Lo pagado y lo que falta de una compra, y si algo suyo quedó por contabilizar.
create function privado.resultado_compra(p_id bigint, p_repetido boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'compra_id', c.id, 'total', c.total, 'pagado', g.pagado, 'saldo', c.total - g.pagado,
    'repetido', p_repetido,
    'contabilizada', not exists (
      select 1 from public.cola_contable q
      where q.estado in ('pendiente', 'error')
        and ((q.origen_tabla = 'compras' and q.origen_id = c.id)
          or (q.origen_tabla = 'compra_pagos'
              and q.origen_id in (select p.id from public.compra_pagos p where p.compra_id = c.id)))))
  from public.compras c
  cross join lateral (
    select coalesce(sum(p.valor), 0) as pagado from public.compra_pagos p
    where p.compra_id = c.id and p.estado = 'registrado'
  ) g
  where c.id = p_id;
$$;

-- Registra un pago. No verifica permisos: lo llaman las funciones que sí lo hacen.
create function privado.pagar_compra(
  p_compra_id bigint, p_valor numeric, p_metodo_pago_id bigint, p_fecha date, p_nota text, p_client_uuid uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.compras;
  v_pagado numeric;
  v_valor numeric := round(p_valor, 2);
  v_fecha date := coalesce(p_fecha, privado.hoy_bogota());
  v_id bigint;
begin
  select * into v_c from public.compras where id = p_compra_id for update;
  if not found then
    raise exception 'La compra no existe.' using errcode = 'P0001';
  end if;
  if v_c.estado = 'anulada' then
    raise exception 'Esa compra está anulada; no recibe pagos.' using errcode = 'P0001';
  end if;
  if v_valor is null or v_valor <= 0 then
    raise exception 'Escribe cuánto pagaste.' using errcode = 'P0001';
  end if;
  select coalesce(sum(p.valor), 0) into v_pagado
  from public.compra_pagos p where p.compra_id = p_compra_id and p.estado = 'registrado';
  if v_valor > v_c.total - v_pagado then
    raise exception 'El pago (%) es más de lo que se debe de esta compra (%).',
      privado.pesos(v_valor), privado.pesos(v_c.total - v_pagado) using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.metodos_pago m where m.id = p_metodo_pago_id and m.activo) then
    raise exception 'Elige con qué pagaste.' using errcode = 'P0001';
  end if;
  if v_fecha > privado.hoy_bogota() then
    raise exception 'La fecha del pago no puede ser futura.' using errcode = 'P0001';
  end if;
  if v_fecha < v_c.fecha then
    raise exception 'El pago no puede tener una fecha anterior a la de la compra.' using errcode = 'P0001';
  end if;
  perform privado.exigir_mes_abierto(v_fecha);

  insert into public.compra_pagos (compra_id, fecha, valor, metodo_pago_id, nota, client_uuid, creado_por)
  values (p_compra_id, v_fecha, v_valor, p_metodo_pago_id, nullif(trim(p_nota), ''), p_client_uuid, (select auth.uid()))
  returning id into v_id;

  perform privado.encolar_contable('pago_compra', 'compra_pagos', v_id, 'contabilizar',
    'Pago de la compra #' || p_compra_id);
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Registrar una compra
-- p_datos: {"tercero_id": 1, "fecha": "2026-12-11"?, "tipo_soporte": "tiquete"?,
--           "numero_soporte": "…"?, "nota": "…"?,
--           "lineas": [{"destino": "insumo", "insumo_id": 3, "cantidad": 5, "unidad": "kg", "valor": 90000},
--                      {"destino": "gasto", "categoria_id": 7, "descripcion": "Domicilio"?, "valor": 8000}],
--           "pago": {"valor": 98000, "metodo_pago_id": 1, "fecha": …?, "nota": …?}?}
-- -----------------------------------------------------------------------------
create function privado.registrar_compra(p_datos jsonb, p_client_uuid uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.compras;
  v_id bigint;
  v_tercero bigint := (p_datos ->> 'tercero_id')::bigint;
  v_proveedor text;
  v_fecha date := coalesce((p_datos ->> 'fecha')::date, privado.hoy_bogota());
  v_soporte text := coalesce(nullif(p_datos ->> 'tipo_soporte', ''), 'otro');
  v_total numeric;
  v_linea jsonb;
  v_orden integer := 0;
  v_valor numeric;
  v_cantidad numeric;
  v_unidad text;
  v_base numeric;
  v_mov bigint;
  v_insumo public.insumos;
  v_categoria bigint;
  v_pago jsonb := p_datos -> 'pago';
begin
  if not privado.tiene_permiso('compras') then
    raise exception 'No tienes permiso para registrar compras.' using errcode = '42501';
  end if;
  if p_client_uuid is null then
    raise exception 'Falta el identificador del registro.' using errcode = 'P0001';
  end if;
  select c.id into v_id from public.compras c where c.client_uuid = p_client_uuid;
  if found then
    return privado.resultado_compra(v_id, true);
  end if;

  select t.nombre into v_proveedor from public.terceros t where t.id = v_tercero and t.activo;
  if not found then
    raise exception 'Elige a quién le compraste.' using errcode = 'P0001';
  end if;
  if v_fecha > privado.hoy_bogota() then
    raise exception 'La fecha no puede ser futura.' using errcode = 'P0001';
  end if;
  perform privado.exigir_mes_abierto(v_fecha);
  if v_soporte not in ('factura_electronica', 'documento_soporte', 'cuenta_cobro', 'tiquete', 'otro') then
    raise exception 'Elige qué papel te dieron por la compra.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_datos -> 'lineas') is distinct from 'array' or jsonb_array_length(p_datos -> 'lineas') = 0 then
    raise exception 'Agrega al menos una cosa comprada.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_datos -> 'lineas') l
    where coalesce(round((l ->> 'valor')::numeric, 2), 0) <= 0
  ) then
    raise exception 'Escribe cuánto pagaste por cada cosa.' using errcode = 'P0001';
  end if;
  select sum(round((l ->> 'valor')::numeric, 2)) into v_total from jsonb_array_elements(p_datos -> 'lineas') l;

  insert into public.compras (tercero_id, fecha, tipo_soporte, numero_soporte, nota, total, client_uuid, creado_por)
  values (v_tercero, v_fecha, v_soporte, nullif(trim(p_datos ->> 'numero_soporte'), ''),
          nullif(trim(p_datos ->> 'nota'), ''), v_total, p_client_uuid, (select auth.uid()))
  on conflict (client_uuid) do nothing
  returning * into v_c;
  if v_c.id is null then
    select c.id into v_id from public.compras c where c.client_uuid = p_client_uuid;
    return privado.resultado_compra(v_id, true);
  end if;
  update public.terceros set es_proveedor = true where id = v_tercero and not es_proveedor;

  for v_linea in select * from jsonb_array_elements(p_datos -> 'lineas') loop
    v_orden := v_orden + 1;
    v_valor := round((v_linea ->> 'valor')::numeric, 2);

    if v_linea ->> 'destino' = 'insumo' then
      select * into v_insumo from public.insumos where id = (v_linea ->> 'insumo_id')::bigint for update;
      if not found or not v_insumo.activo or v_insumo.tipo = 'proceso' then
        raise exception 'Elige el insumo o empaque que compraste.' using errcode = 'P0001';
      end if;
      v_cantidad := (v_linea ->> 'cantidad')::numeric;
      v_unidad := v_linea ->> 'unidad';
      if v_cantidad is null or v_cantidad <= 0 then
        raise exception 'Escribe cuánto compraste de «%».', v_insumo.nombre using errcode = 'P0001';
      end if;
      if v_unidad is null or v_unidad not in ('g', 'kg', 'ml', 'l', 'und') then
        raise exception 'Elige la unidad de «%».', v_insumo.nombre using errcode = 'P0001';
      end if;
      -- La primera compra define en qué se lleva la existencia; después ya no cambia.
      if v_insumo.unidad_base is null then
        update public.insumos set unidad_base = v_unidad where id = v_insumo.id;
        v_insumo.unidad_base := v_unidad;
      end if;
      v_base := privado.convertir_unidad(v_cantidad, v_unidad, v_insumo.unidad_base);
      if v_base is null then
        raise exception '«%» se lleva en %; no se puede comprar en %.', v_insumo.nombre, v_insumo.unidad_base, v_unidad
          using errcode = 'P0001';
      end if;
      if round(v_base, 4) <= 0 then
        raise exception 'La cantidad de «%» es demasiado pequeña.', v_insumo.nombre using errcode = 'P0001';
      end if;

      insert into public.movimientos_inventario (fecha, tipo, insumo_id, cantidad, motivo, compra_id)
      values (v_fecha, 'entrada', v_insumo.id, v_base, 'Compra #' || v_c.id || ' · ' || v_proveedor, v_c.id)
      returning id into v_mov;
      insert into public.compra_lineas (compra_id, orden, destino, insumo_id, cantidad, unidad, cantidad_base, valor, movimiento_inventario_id)
      values (v_c.id, v_orden, 'insumo', v_insumo.id, v_cantidad, v_unidad, v_base, v_valor, v_mov);

    elsif v_linea ->> 'destino' = 'gasto' then
      select k.id into v_categoria from public.categorias_finanzas k
      where k.id = (v_linea ->> 'categoria_id')::bigint and k.tipo = 'gasto' and k.activo and k.uso = 'libre';
      if not found then
        raise exception 'Elige en qué se gastó.' using errcode = 'P0001';
      end if;
      insert into public.compra_lineas (compra_id, orden, destino, categoria_id, descripcion, valor)
      values (v_c.id, v_orden, 'gasto', v_categoria, nullif(trim(v_linea ->> 'descripcion'), ''), v_valor);

    else
      raise exception 'Cada cosa comprada debe ser un insumo o un gasto.' using errcode = 'P0001';
    end if;
  end loop;

  -- Con las líneas ya guardadas: si falta una cuenta queda "por contabilizar".
  perform privado.encolar_contable('compra', 'compras', v_c.id, 'contabilizar', 'Compra #' || v_c.id || ' · ' || v_proveedor);

  if jsonb_typeof(v_pago) = 'object' and coalesce((v_pago ->> 'valor')::numeric, 0) > 0 then
    perform privado.pagar_compra(
      v_c.id, (v_pago ->> 'valor')::numeric, (v_pago ->> 'metodo_pago_id')::bigint,
      coalesce((v_pago ->> 'fecha')::date, v_fecha), v_pago ->> 'nota', gen_random_uuid());
  end if;

  return privado.resultado_compra(v_c.id, false);
end;
$$;

create function privado.registrar_pago_compra(
  p_compra_id bigint, p_valor numeric, p_metodo_pago_id bigint, p_fecha date, p_nota text, p_client_uuid uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_compra bigint;
begin
  if not privado.tiene_permiso('compras') then
    raise exception 'No tienes permiso para registrar pagos de compras.' using errcode = '42501';
  end if;
  if p_client_uuid is null then
    raise exception 'Falta el identificador del registro.' using errcode = 'P0001';
  end if;
  select p.compra_id into v_compra from public.compra_pagos p where p.client_uuid = p_client_uuid;
  if found then
    return privado.resultado_compra(v_compra, true);
  end if;
  perform privado.pagar_compra(p_compra_id, p_valor, p_metodo_pago_id, p_fecha, p_nota, p_client_uuid);
  return privado.resultado_compra(p_compra_id, false);
end;
$$;

-- -----------------------------------------------------------------------------
-- Anular
-- -----------------------------------------------------------------------------
-- Deja sin efecto lo contable de un registro: lo pendiente se descarta y el
-- comprobante vigente se reversa. Si no se puede, falla todo.
create function privado.deshacer_contable(p_tabla text, p_id bigint, p_motivo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comprobante bigint;
begin
  perform privado.exigir_periodo_abierto(p_tabla, p_id);
  update public.cola_contable
  set estado = 'omitido', motivo = 'El registro se anuló.', procesado_en = now()
  where origen_tabla = p_tabla and origen_id = p_id and estado in ('pendiente', 'error');
  v_comprobante := privado.comprobante_vigente(p_tabla, p_id);
  if v_comprobante is not null then
    perform privado.reversar(v_comprobante, p_motivo);
  end if;
end;
$$;

create function privado.anular_pago_compra(p_pago_id bigint, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.compra_pagos;
  v_motivo text := nullif(trim(p_motivo), '');
begin
  if not (privado.es_admin() or privado.tiene_permiso('contabilidad')) then
    raise exception 'Solo la administración puede anular un pago.' using errcode = '42501';
  end if;
  if v_motivo is null then
    raise exception 'Escribe por qué se anula.' using errcode = 'P0001';
  end if;
  select * into v_p from public.compra_pagos where id = p_pago_id for update;
  if not found then
    raise exception 'El pago no existe.' using errcode = 'P0001';
  end if;
  if v_p.estado = 'anulado' then
    return privado.resultado_compra(v_p.compra_id, true);
  end if;

  perform privado.deshacer_contable('compra_pagos', v_p.id, 'pago anulado: ' || v_motivo);
  update public.compra_pagos
  set estado = 'anulado', anulado_en = now(), anulado_por = (select auth.uid()), motivo_anulacion = v_motivo
  where id = v_p.id;
  return privado.resultado_compra(v_p.compra_id, false);
end;
$$;

create function privado.anular_compra(p_id bigint, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.compras;
  v_motivo text := nullif(trim(p_motivo), '');
  v_pago record;
  v_pagos integer := 0;
  v_negativos jsonb;
begin
  if not (privado.es_admin() or privado.tiene_permiso('contabilidad')) then
    raise exception 'Solo la administración puede anular una compra.' using errcode = '42501';
  end if;
  if v_motivo is null then
    raise exception 'Escribe por qué se anula.' using errcode = 'P0001';
  end if;
  select * into v_c from public.compras where id = p_id for update;
  if not found then
    raise exception 'La compra no existe.' using errcode = 'P0001';
  end if;
  if v_c.estado = 'anulada' then
    return jsonb_build_object('compra_id', v_c.id, 'pagos_anulados', 0, 'quedaron_en_negativo', '[]'::jsonb, 'repetido', true);
  end if;

  -- Primero los pagos (vuelve la plata), después la compra.
  for v_pago in select p.id from public.compra_pagos p where p.compra_id = p_id and p.estado = 'registrado' order by p.id loop
    perform privado.deshacer_contable('compra_pagos', v_pago.id, 'compra anulada: ' || v_motivo);
    update public.compra_pagos
    set estado = 'anulado', anulado_en = now(), anulado_por = (select auth.uid()),
        motivo_anulacion = 'Compra anulada: ' || v_motivo
    where id = v_pago.id;
    v_pagos := v_pagos + 1;
  end loop;
  perform privado.deshacer_contable('compras', p_id, 'compra anulada: ' || v_motivo);

  -- El libro de inventario no se borra: lo comprado sale con un ajuste.
  insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo, compra_id)
  select 'ajuste', l.insumo_id, -l.cantidad_base, 'Compra #' || p_id || ' anulada: ' || v_motivo, p_id
  from public.compra_lineas l where l.compra_id = p_id and l.destino = 'insumo' order by l.orden, l.id;

  update public.compras
  set estado = 'anulada', anulada_en = now(), anulada_por = (select auth.uid()), motivo_anulacion = v_motivo
  where id = p_id;

  select coalesce(jsonb_agg(x.nombre order by x.nombre), '[]'::jsonb) into v_negativos from (
    select i.nombre from public.insumos i
    where i.id in (select l.insumo_id from public.compra_lineas l where l.compra_id = p_id and l.destino = 'insumo')
      and (select coalesce(sum(m.cantidad), 0) from public.movimientos_inventario m where m.insumo_id = i.id) < 0
  ) x;

  return jsonb_build_object('compra_id', p_id, 'pagos_anulados', v_pagos, 'quedaron_en_negativo', v_negativos, 'repetido', false);
end;
$$;

create function privado.adjuntar_soporte_compra(p_id bigint, p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not privado.tiene_permiso('compras') then
    raise exception 'No tienes permiso para adjuntar el soporte de una compra.' using errcode = '42501';
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> (select auth.uid())::text then
    raise exception 'El soporte debe estar en tu carpeta.' using errcode = 'P0001';
  end if;
  update public.compras set soporte_path = p_path where id = p_id;
  if not found then
    raise exception 'La compra no existe.' using errcode = 'P0001';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Proveedores e insumos creados en plena compra
-- -----------------------------------------------------------------------------
create function privado.crear_proveedor(p_nombre text, p_tipo_documento text, p_numero_documento text, p_telefono text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_nombre text := nullif(trim(regexp_replace(coalesce(p_nombre, ''), '\s+', ' ', 'g')), '');
  v_numero text := nullif(regexp_replace(coalesce(p_numero_documento, ''), '[^0-9A-Za-z]', '', 'g'), '');
  v_tipo text := case when v_numero is null then null else coalesce(nullif(p_tipo_documento, ''), 'NIT') end;
begin
  if not (privado.tiene_permiso('compras') or privado.tiene_permiso('contabilidad')) then
    raise exception 'No tienes permiso para crear proveedores.' using errcode = '42501';
  end if;
  if v_nombre is null then
    raise exception 'Escribe el nombre del proveedor.' using errcode = 'P0001';
  end if;
  if v_tipo is not null and v_tipo not in ('NIT', 'CC', 'CE', 'PAS', 'OTRO') then
    raise exception 'El tipo de documento no es válido.' using errcode = 'P0001';
  end if;

  -- Si ya existe (por documento o por nombre), se usa ese: no se duplica.
  if v_numero is not null then
    select t.id into v_id from public.terceros t where t.tipo_documento = v_tipo and t.numero_documento = v_numero;
  end if;
  if v_id is null then
    select t.id into v_id from public.terceros t
    where lower(t.nombre) = lower(v_nombre) and t.activo
      and (v_numero is null or t.numero_documento is null)
    order by t.id limit 1;
  end if;

  if v_id is not null then
    update public.terceros
    set es_proveedor = true,
        tipo_documento = coalesce(tipo_documento, v_tipo),
        numero_documento = coalesce(numero_documento, v_numero),
        telefono = coalesce(telefono, nullif(trim(p_telefono), ''))
    where id = v_id;
    return v_id;
  end if;

  insert into public.terceros (nombre, tipo_documento, numero_documento, telefono, es_proveedor)
  values (v_nombre, v_tipo, v_numero, nullif(trim(p_telefono), ''), true)
  returning id into v_id;
  return v_id;
end;
$$;

create function privado.crear_insumo_compra(p_nombre text, p_tipo text, p_unidad_base text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.insumos;
  v_id bigint;
  v_nombre text := nullif(trim(regexp_replace(coalesce(p_nombre, ''), '\s+', ' ', 'g')), '');
begin
  if not privado.tiene_permiso('compras') then
    raise exception 'No tienes permiso para crear insumos.' using errcode = '42501';
  end if;
  if v_nombre is null then
    raise exception 'Escribe el nombre de lo que compraste.' using errcode = 'P0001';
  end if;
  if p_tipo is null or p_tipo not in ('ingrediente', 'empaque', 'otro') then
    raise exception 'Elige si es un ingrediente, un empaque u otra cosa.' using errcode = 'P0001';
  end if;
  if p_unidad_base is null or p_unidad_base not in ('g', 'kg', 'ml', 'l', 'und') then
    raise exception 'Elige en qué se mide.' using errcode = 'P0001';
  end if;

  select * into v_i from public.insumos i where lower(i.nombre) = lower(v_nombre);
  if found then
    if v_i.tipo = 'proceso' then
      raise exception '«%» ya existe como un proceso; usa otro nombre.', v_i.nombre using errcode = 'P0001';
    end if;
    if not v_i.activo then
      raise exception '«%» existe pero está desactivado. Pide a la administración que lo active.', v_i.nombre
        using errcode = 'P0001';
    end if;
    return v_i.id;
  end if;

  insert into public.insumos (nombre, tipo, unidad_base) values (v_nombre, p_tipo, p_unidad_base)
  returning id into v_id;
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Consultas
-- -----------------------------------------------------------------------------
create function privado.exigir_ver_compras()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not privado.ve_compras() then
    raise exception 'No tienes acceso a las compras.' using errcode = '42501';
  end if;
end;
$$;

-- Con p_por_pagar = true devuelve todas las que tienen saldo, sin mirar fechas.
create function privado.lista_compras(p_desde date, p_hasta date, p_por_pagar boolean)
returns table (
  id bigint, fecha date, tercero_id bigint, proveedor text, tipo_soporte text, numero_soporte text,
  tiene_soporte boolean, total numeric, pagado numeric, saldo numeric, estado text, resumen text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform privado.exigir_ver_compras();
  return query
  select c.id, c.fecha, c.tercero_id, t.nombre, c.tipo_soporte, c.numero_soporte,
         c.soporte_path is not null, c.total, g.pagado, c.total - g.pagado, c.estado,
         (select string_agg(x.nombre, ', ' order by x.orden) from (
            select coalesce(i.nombre, l.descripcion, k.nombre) as nombre, l.orden
            from public.compra_lineas l
            left join public.insumos i on i.id = l.insumo_id
            left join public.categorias_finanzas k on k.id = l.categoria_id
            where l.compra_id = c.id order by l.orden, l.id limit 4) x)
  from public.compras c
  join public.terceros t on t.id = c.tercero_id
  cross join lateral (
    select coalesce(sum(p.valor), 0) as pagado from public.compra_pagos p
    where p.compra_id = c.id and p.estado = 'registrado'
  ) g
  where case when coalesce(p_por_pagar, false)
             then c.estado = 'registrada' and c.total - g.pagado > 0
             else c.fecha between p_desde and p_hasta end
  order by c.fecha desc, c.id desc;
end;
$$;

-- Los comprobantes solo se le muestran a quien ve la contabilidad.
create function privado.detalle_compra(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_contable boolean := privado.ve_contabilidad();
  v_resultado jsonb;
begin
  perform privado.exigir_ver_compras();
  select jsonb_build_object(
    'id', c.id, 'fecha', c.fecha, 'tercero_id', c.tercero_id, 'proveedor', t.nombre,
    'tipo_soporte', c.tipo_soporte, 'numero_soporte', c.numero_soporte, 'soporte_path', c.soporte_path,
    'nota', c.nota, 'total', c.total, 'estado', c.estado, 'anulada_en', c.anulada_en,
    'motivo_anulacion', c.motivo_anulacion, 'creado_en', c.creado_en,
    'registrada_por', (select nullif(pf.nombre, '') from public.perfiles pf where pf.id = c.creado_por),
    'pagado', g.pagado, 'saldo', case when c.estado = 'anulada' then 0 else c.total - g.pagado end,
    'comprobante_id', case when v_contable then k.id end,
    'comprobante', case when v_contable then k.tipo || '-' || k.numero end,
    'por_contabilizar', v_contable and exists (
      select 1 from public.cola_contable q
      where q.estado in ('pendiente', 'error')
        and ((q.origen_tabla = 'compras' and q.origen_id = c.id)
          or (q.origen_tabla = 'compra_pagos'
              and q.origen_id in (select p.id from public.compra_pagos p where p.compra_id = c.id)))),
    'lineas', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'destino', l.destino, 'insumo_id', l.insumo_id, 'categoria_id', l.categoria_id,
        'nombre', coalesce(i.nombre, cat.nombre), 'descripcion', l.descripcion,
        'cantidad', l.cantidad, 'unidad', l.unidad, 'cantidad_base', l.cantidad_base, 'unidad_base', i.unidad_base,
        'valor', l.valor, 'costo_unitario', l.costo_unitario
      ) order by l.orden, l.id), '[]'::jsonb)
      from public.compra_lineas l
      left join public.insumos i on i.id = l.insumo_id
      left join public.categorias_finanzas cat on cat.id = l.categoria_id
      where l.compra_id = c.id),
    'pagos', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'fecha', p.fecha, 'valor', p.valor, 'metodo_pago_id', p.metodo_pago_id, 'metodo', m.nombre,
        'nota', p.nota, 'estado', p.estado, 'motivo_anulacion', p.motivo_anulacion,
        'comprobante_id', case when v_contable then kp.id end,
        'comprobante', case when v_contable then kp.tipo || '-' || kp.numero end
      ) order by p.fecha, p.id), '[]'::jsonb)
      from public.compra_pagos p
      join public.metodos_pago m on m.id = p.metodo_pago_id
      left join public.comprobantes kp on kp.id = privado.comprobante_vigente('compra_pagos', p.id)
      where p.compra_id = c.id)
  ) into v_resultado
  from public.compras c
  join public.terceros t on t.id = c.tercero_id
  left join public.comprobantes k on k.id = privado.comprobante_vigente('compras', c.id)
  cross join lateral (
    select coalesce(sum(p.valor), 0) as pagado from public.compra_pagos p
    where p.compra_id = c.id and p.estado = 'registrado'
  ) g
  where c.id = p_id;

  if v_resultado is null then
    raise exception 'La compra no existe.' using errcode = 'P0001';
  end if;
  return v_resultado;
end;
$$;

-- Lo que se le debe a cada proveedor. Sale de las compras y sus pagos, no del
-- mayor, para incluir lo que aún esté por contabilizar.
create function privado.saldos_proveedores()
returns table (tercero_id bigint, nombre text, compras numeric, pagado numeric, saldo numeric, compras_abiertas integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform privado.exigir_ver_compras();
  return query
  select t.id, t.nombre, sum(c.total), sum(g.pagado), sum(c.total - g.pagado),
         count(*) filter (where c.total - g.pagado > 0)::integer
  from public.compras c
  join public.terceros t on t.id = c.tercero_id
  cross join lateral (
    select coalesce(sum(p.valor), 0) as pagado from public.compra_pagos p
    where p.compra_id = c.id and p.estado = 'registrado'
  ) g
  where c.estado = 'registrada'
  group by t.id
  having sum(c.total - g.pagado) > 0
  order by sum(c.total - g.pagado) desc, t.nombre;
end;
$$;

-- Lo que ya se le ha comprado a un proveedor, con lo último que se pagó.
create function privado.items_de_proveedor(p_tercero_id bigint)
returns table (
  destino text, insumo_id bigint, categoria_id bigint, nombre text, descripcion text,
  unidad text, cantidad numeric, valor numeric, costo_unitario numeric, unidad_base text, fecha date
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform privado.exigir_ver_compras();
  return query
  select u.destino, u.insumo_id, u.categoria_id, u.nombre, u.descripcion, u.unidad, u.cantidad, u.valor,
         u.costo_unitario, u.unidad_base, u.fecha
  from (
    select distinct on (l.destino, l.insumo_id, l.categoria_id)
           l.destino, l.insumo_id, l.categoria_id, coalesce(i.nombre, k.nombre) as nombre, l.descripcion,
           l.unidad, l.cantidad, l.valor, l.costo_unitario, i.unidad_base, c.fecha, l.id
    from public.compra_lineas l
    join public.compras c on c.id = l.compra_id and c.estado = 'registrada' and c.tercero_id = p_tercero_id
    left join public.insumos i on i.id = l.insumo_id
    left join public.categorias_finanzas k on k.id = l.categoria_id
    where (l.destino = 'insumo' and i.activo and i.tipo <> 'proceso')
       or (l.destino = 'gasto' and k.activo and k.uso = 'libre')
    order by l.destino, l.insumo_id, l.categoria_id, c.fecha desc, l.id desc
  ) u
  order by u.fecha desc, u.id desc;
end;
$$;

-- Último precio pagado por cada insumo, a cualquier proveedor.
create function privado.ultimos_precios_insumos()
returns table (insumo_id bigint, costo_unitario numeric, unidad_base text, fecha date, proveedor text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform privado.exigir_ver_compras();
  return query
  select distinct on (l.insumo_id) l.insumo_id, l.costo_unitario, i.unidad_base, c.fecha, t.nombre
  from public.compra_lineas l
  join public.compras c on c.id = l.compra_id and c.estado = 'registrada'
  join public.insumos i on i.id = l.insumo_id
  join public.terceros t on t.id = c.tercero_id
  where l.destino = 'insumo'
  order by l.insumo_id, c.fecha desc, l.id desc;
end;
$$;

-- Pagos de compras de un rango: se muestran junto a los gastos.
create function privado.pagos_compras(p_desde date, p_hasta date)
returns table (
  id bigint, compra_id bigint, fecha date, valor numeric, metodo_pago_id bigint, metodo text,
  proveedor text, resumen text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform privado.exigir_ver_compras();
  return query
  select p.id, p.compra_id, p.fecha, p.valor, p.metodo_pago_id, m.nombre, t.nombre,
         (select string_agg(x.nombre, ', ' order by x.orden) from (
            select coalesce(i.nombre, l.descripcion, k.nombre) as nombre, l.orden
            from public.compra_lineas l
            left join public.insumos i on i.id = l.insumo_id
            left join public.categorias_finanzas k on k.id = l.categoria_id
            where l.compra_id = c.id order by l.orden, l.id limit 4) x)
  from public.compra_pagos p
  join public.compras c on c.id = p.compra_id
  join public.terceros t on t.id = c.tercero_id
  join public.metodos_pago m on m.id = p.metodo_pago_id
  where p.estado = 'registrado' and p.fecha between p_desde and p_hasta
  order by p.fecha desc, p.id desc;
end;
$$;

-- -----------------------------------------------------------------------------
-- Contabilidad: asignar cuentas y mapa, ahora con el inventario
-- -----------------------------------------------------------------------------
create or replace function privado.asignar_cuenta(p_que text, p_id bigint, p_destino bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  if p_que in ('categoria', 'producto', 'inventario_insumos', 'inventario_empaques', 'insumo') and p_destino is not null
     and not exists (select 1 from public.cuentas_contables where id = p_destino and activo and acepta_movimiento) then
    raise exception 'Elige una cuenta activa que reciba movimientos.' using errcode = 'P0001';
  end if;

  if p_que = 'categoria' then
    update public.categorias_finanzas set cuenta_id = p_destino where id = p_id;
  elsif p_que = 'producto' then
    update public.productos set cuenta_ingreso_id = p_destino where id = p_id;
  elsif p_que = 'metodo_pago' then
    update public.metodos_pago set cuenta_tesoreria_id = p_destino where id = p_id;
  elsif p_que = 'inventario_insumos' then
    update public.ajustes_contables set cuenta_inventario_insumos_id = p_destino;
  elsif p_que = 'inventario_empaques' then
    update public.ajustes_contables set cuenta_inventario_empaques_id = p_destino;
  elsif p_que = 'insumo' then
    -- Sin cuenta propia vuelve a la de su tipo.
    update public.insumos set cuenta_inventario_id = p_destino where id = p_id;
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
        'id', c.id, 'nombre', c.nombre, 'tipo', c.tipo, 'uso', c.uso, 'activo', c.activo, 'cuenta_id', c.cuenta_id
      ) order by c.tipo, c.nombre), '[]'::jsonb) from public.categorias_finanzas c),
    'metodos_pago', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'nombre', m.nombre, 'activo', m.activo, 'cuenta_tesoreria_id', m.cuenta_tesoreria_id
      ) order by m.orden, m.nombre), '[]'::jsonb) from public.metodos_pago m),
    'productos', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'nombre', p.nombre, 'activo', p.activo, 'cuenta_id', p.cuenta_ingreso_id
      ) order by p.nombre), '[]'::jsonb) from public.productos p),
    'inventario', (
      select jsonb_build_object(
        'insumos_cuenta_id', a.cuenta_inventario_insumos_id,
        'empaques_cuenta_id', a.cuenta_inventario_empaques_id,
        'insumos', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', i.id, 'nombre', i.nombre, 'tipo', i.tipo, 'activo', i.activo, 'cuenta_id', i.cuenta_inventario_id
          ) order by i.nombre), '[]'::jsonb) from public.insumos i where i.tipo <> 'proceso'))
      from public.ajustes_contables a)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Caja y bancos: el pago de una compra se abre hacia la compra
-- -----------------------------------------------------------------------------
create or replace function privado.movimientos_tesoreria(p_cuenta_tesoreria_id bigint, p_desde date, p_hasta date)
returns table (
  fecha date, descripcion text, entra numeric, sale numeric, saldo numeric,
  origen_tabla text, origen_id bigint, comprobante_id bigint, comprobante text, puede_abrir boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_cuenta bigint;
  v_tipo text;
  v_anterior numeric;
  v_uid uuid := (select auth.uid());
  v_admin boolean := privado.es_admin();
  v_finanzas boolean := privado.tiene_permiso('finanzas');
  v_ferias boolean := privado.tiene_permiso('ferias');
  v_compras boolean := privado.ve_compras();
begin
  select t.cuenta_id, t.tipo into v_cuenta, v_tipo from public.cuentas_tesoreria t where t.id = p_cuenta_tesoreria_id;
  if v_cuenta is null then
    raise exception 'Esa caja o banco no existe.' using errcode = 'P0001';
  end if;
  if not privado.ve_tesoreria(v_tipo) then
    raise exception 'No tienes acceso a esa cuenta.' using errcode = '42501';
  end if;

  select coalesce(sum(l.debito - l.credito), 0) into v_anterior
  from public.comprobante_lineas l join public.comprobantes k on k.id = l.comprobante_id
  where l.cuenta_id = v_cuenta and k.fecha < p_desde;

  return query
  with lineas as (
    select k.fecha, k.id as comprobante_id, k.tipo || '-' || k.numero as comprobante, k.descripcion,
           k.origen_tabla, k.origen_id, l.debito, l.credito,
           case when k.origen_tabla = 'evento_ventas' and k.reversa_de is null
                then (select v.evento_id from public.evento_ventas v where v.id = k.origen_id) end as feria_id
    from public.comprobante_lineas l join public.comprobantes k on k.id = l.comprobante_id
    where l.cuenta_id = v_cuenta and k.fecha between p_desde and p_hasta
  ),
  grupos as (
    select x.fecha, x.feria_id,
           case when x.feria_id is null then x.comprobante_id end as comprobante_id,
           min(x.comprobante_id) as orden,
           min(x.comprobante) as comprobante, min(x.descripcion) as descripcion,
           min(x.origen_tabla) as origen_tabla, min(x.origen_id) as origen_id,
           sum(x.debito) as entra, sum(x.credito) as sale
    from lineas x
    group by x.fecha, x.feria_id, case when x.feria_id is null then x.comprobante_id end
  )
  select y.fecha, y.descripcion, y.entra, y.sale, y.saldo, y.origen_tabla, y.origen_id,
         y.comprobante_id, y.comprobante, y.puede_abrir
  from (
    select 0 as bloque, 0::bigint as orden, null::date as fecha, 'Saldo anterior'::text as descripcion,
           null::numeric as entra, null::numeric as sale, v_anterior as saldo,
           null::text as origen_tabla, null::bigint as origen_id,
           null::bigint as comprobante_id, null::text as comprobante, false as puede_abrir
    union all
    select 1, g.orden, g.fecha,
           case when g.feria_id is not null
                then 'Ventas en feria · ' || coalesce((select e.nombre from public.eventos e where e.id = g.feria_id), '#' || g.feria_id)
                else g.descripcion end,
           g.entra, g.sale,
           v_anterior + sum(g.entra - g.sale) over (order by g.fecha, g.orden),
           case when g.feria_id is not null then 'eventos'
                when g.origen_tabla = 'compra_pagos' then 'compras'
                else g.origen_tabla end,
           case when g.feria_id is not null then g.feria_id
                when g.origen_tabla = 'compra_pagos'
                  then (select p.compra_id from public.compra_pagos p where p.id = g.origen_id)
                else g.origen_id end,
           g.comprobante_id,
           case when g.feria_id is null then g.comprobante end,
           case
             when g.feria_id is not null then v_ferias
             when g.origen_tabla = 'movimientos_financieros' then
               v_admin or (v_finanzas and exists (
                 select 1 from public.movimientos_financieros m where m.id = g.origen_id and m.creado_por = v_uid))
             when g.origen_tabla in ('traslados_tesoreria', 'arqueos_caja') then true
             when g.origen_tabla = 'compra_pagos' then v_compras
             else false
           end
    from grupos g
  ) y
  order by y.bloque, y.fecha, y.orden;
end;
$$;

-- -----------------------------------------------------------------------------
-- Funciones expuestas (SECURITY INVOKER; el permiso se verifica adentro)
-- -----------------------------------------------------------------------------
create function public.registrar_compra(p_datos jsonb, p_client_uuid uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select privado.registrar_compra(p_datos, p_client_uuid); $$;

create function public.registrar_pago_compra(
  p_compra_id bigint, p_valor numeric, p_metodo_pago_id bigint, p_fecha date default null,
  p_nota text default null, p_client_uuid uuid default null
)
returns jsonb language sql security invoker set search_path = ''
as $$ select privado.registrar_pago_compra(p_compra_id, p_valor, p_metodo_pago_id, p_fecha, p_nota, p_client_uuid); $$;

create function public.anular_compra(p_id bigint, p_motivo text)
returns jsonb language sql security invoker set search_path = ''
as $$ select privado.anular_compra(p_id, p_motivo); $$;

create function public.anular_pago_compra(p_pago_id bigint, p_motivo text)
returns jsonb language sql security invoker set search_path = ''
as $$ select privado.anular_pago_compra(p_pago_id, p_motivo); $$;

create function public.adjuntar_soporte_compra(p_id bigint, p_path text)
returns void language sql security invoker set search_path = ''
as $$ select privado.adjuntar_soporte_compra(p_id, p_path); $$;

create function public.crear_proveedor(
  p_nombre text, p_tipo_documento text default null, p_numero_documento text default null, p_telefono text default null
)
returns bigint language sql security invoker set search_path = ''
as $$ select privado.crear_proveedor(p_nombre, p_tipo_documento, p_numero_documento, p_telefono); $$;

create function public.crear_insumo_compra(p_nombre text, p_tipo text, p_unidad_base text)
returns bigint language sql security invoker set search_path = ''
as $$ select privado.crear_insumo_compra(p_nombre, p_tipo, p_unidad_base); $$;

create function public.lista_compras(p_desde date default null, p_hasta date default null, p_por_pagar boolean default false)
returns table (
  id bigint, fecha date, tercero_id bigint, proveedor text, tipo_soporte text, numero_soporte text,
  tiene_soporte boolean, total numeric, pagado numeric, saldo numeric, estado text, resumen text
)
language sql stable security invoker set search_path = ''
as $$ select * from privado.lista_compras(p_desde, p_hasta, p_por_pagar); $$;

create function public.detalle_compra(p_id bigint)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select privado.detalle_compra(p_id); $$;

create function public.saldos_proveedores()
returns table (tercero_id bigint, nombre text, compras numeric, pagado numeric, saldo numeric, compras_abiertas integer)
language sql stable security invoker set search_path = ''
as $$ select * from privado.saldos_proveedores(); $$;

create function public.items_de_proveedor(p_tercero_id bigint)
returns table (
  destino text, insumo_id bigint, categoria_id bigint, nombre text, descripcion text,
  unidad text, cantidad numeric, valor numeric, costo_unitario numeric, unidad_base text, fecha date
)
language sql stable security invoker set search_path = ''
as $$ select * from privado.items_de_proveedor(p_tercero_id); $$;

create function public.ultimos_precios_insumos()
returns table (insumo_id bigint, costo_unitario numeric, unidad_base text, fecha date, proveedor text)
language sql stable security invoker set search_path = ''
as $$ select * from privado.ultimos_precios_insumos(); $$;

create function public.pagos_compras(p_desde date, p_hasta date)
returns table (
  id bigint, compra_id bigint, fecha date, valor numeric, metodo_pago_id bigint, metodo text,
  proveedor text, resumen text
)
language sql stable security invoker set search_path = ''
as $$ select * from privado.pagos_compras(p_desde, p_hasta); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function
  privado.ve_compras(), privado.registrar_compra(jsonb, uuid),
  privado.registrar_pago_compra(bigint, numeric, bigint, date, text, uuid),
  privado.anular_compra(bigint, text), privado.anular_pago_compra(bigint, text),
  privado.adjuntar_soporte_compra(bigint, text), privado.crear_proveedor(text, text, text, text),
  privado.crear_insumo_compra(text, text, text), privado.lista_compras(date, date, boolean),
  privado.detalle_compra(bigint), privado.saldos_proveedores(), privado.items_de_proveedor(bigint),
  privado.ultimos_precios_insumos(), privado.pagos_compras(date, date)
to authenticated, service_role;

revoke all on function
  public.registrar_compra(jsonb, uuid), public.registrar_pago_compra(bigint, numeric, bigint, date, text, uuid),
  public.anular_compra(bigint, text), public.anular_pago_compra(bigint, text),
  public.adjuntar_soporte_compra(bigint, text), public.crear_proveedor(text, text, text, text),
  public.crear_insumo_compra(text, text, text), public.lista_compras(date, date, boolean),
  public.detalle_compra(bigint), public.saldos_proveedores(), public.items_de_proveedor(bigint),
  public.ultimos_precios_insumos(), public.pagos_compras(date, date)
from public, anon;
grant execute on function
  public.registrar_compra(jsonb, uuid), public.registrar_pago_compra(bigint, numeric, bigint, date, text, uuid),
  public.anular_compra(bigint, text), public.anular_pago_compra(bigint, text),
  public.adjuntar_soporte_compra(bigint, text), public.crear_proveedor(text, text, text, text),
  public.crear_insumo_compra(text, text, text), public.lista_compras(date, date, boolean),
  public.detalle_compra(bigint), public.saldos_proveedores(), public.items_de_proveedor(bigint),
  public.ultimos_precios_insumos(), public.pagos_compras(date, date)
to authenticated;

-- Solo lectura: se escribe únicamente por las funciones de arriba.
revoke all on public.compras, public.compra_lineas, public.compra_pagos from anon, authenticated;
grant all on public.compras, public.compra_lineas, public.compra_pagos to service_role;
grant select on public.compras, public.compra_lineas, public.compra_pagos to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.compras enable row level security;
alter table public.compra_lineas enable row level security;
alter table public.compra_pagos enable row level security;

create policy "compras: ver" on public.compras for select to authenticated
  using ((select privado.ve_compras()));
create policy "compra_lineas: ver" on public.compra_lineas for select to authenticated
  using ((select privado.ve_compras()));
create policy "compra_pagos: ver" on public.compra_pagos for select to authenticated
  using ((select privado.ve_compras()));

-- Quien registra compras necesita elegir proveedor, insumo y categoría.
create policy "terceros: ver compras" on public.terceros for select to authenticated
  using ((select privado.tiene_permiso('compras')));
create policy "insumos: ver compras" on public.insumos for select to authenticated
  using ((select privado.tiene_permiso('compras')));
create policy "categorias: ver compras" on public.categorias_finanzas for select to authenticated
  using ((select privado.tiene_permiso('compras')));

-- Soportes: quien registra compras sube a su carpeta y ve los de cualquier compra.
create policy "comprobantes: subir compras"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'comprobantes'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and (select privado.tiene_permiso('compras'))
);

create policy "comprobantes: ver compras"
on storage.objects for select to authenticated
using (
  bucket_id = 'comprobantes'
  and (select privado.tiene_permiso('compras'))
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or exists (select 1 from public.compras c where c.soporte_path = name)
  )
);
