-- =============================================================================
-- Contabilidad · Fase 9: documentos electrónicos con InstaPOS
-- (docs/PLAN-CONTABILIDAD.md, CA 9.1 a 9.5)
--
-- Al entregar un pedido o sincronizar un cobro de feria nace un registro en
-- documentos_electronicos; la función "facturar" lo toma, pide el documento a
-- InstaPOS y guarda el resultado. El documento soporte de una compra se pide
-- con un botón. Nada de esto frena la venta: si la factura no sale, la venta
-- queda guardada y contabilizada, y el documento espera con su motivo.
--
-- Todo nace apagado (ajustes_facturacion.activa = false): mientras tanto no se
-- crea ningún documento y el cierre de mes no exige nada nuevo.
--
-- Ningún código de InstaPOS ni tope viene sembrado: se llenan en Configuración.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Parámetros
-- -----------------------------------------------------------------------------
create table public.ajustes_facturacion (
  id smallint primary key default 1 check (id = 1),
  activa boolean not null default false,
  -- Solo las ventas de esta fecha en adelante piden documento.
  desde date,
  -- Hasta este número de UVT una venta a consumidor final va con POS electrónico;
  -- por encima, con factura (CA 9.5).
  tope_pos_uvt numeric(10, 2) check (tope_pos_uvt > 0),
  -- Plazo de las ventas a crédito cuando el cliente no tiene el suyo.
  plazo_credito_dias smallint check (plazo_credito_dias between 0 and 365),
  -- Nombre, en InstaPOS, del medio de pago con que se informa una venta a crédito.
  medio_pago_credito text,
  -- Tipo de documento de Monet (NIT, CC…) → abreviatura en InstaPOS.
  tipos_documento jsonb not null default '{}'::jsonb check (jsonb_typeof(tipos_documento) = 'object'),
  actualizado_en timestamptz not null default now(),
  check (not activa or (desde is not null and tope_pos_uvt is not null))
);
insert into public.ajustes_facturacion (id) values (1);
create trigger tocar_ajustes_facturacion before update on public.ajustes_facturacion
for each row execute function privado.tocar_actualizado_en();
create trigger bitacora_ajustes_facturacion after insert or update on public.ajustes_facturacion
for each row execute function privado.registrar_bitacora();

-- A nombre de quién va la factura del pedido. Se elige al entregar.
alter table public.pedidos
  add column facturar_a text check (facturar_a in ('cliente', 'consumidor_final'));
-- Días de plazo de las ventas a crédito de este cliente. Nulo: el general.
alter table public.clientes
  add column plazo_dias smallint check (plazo_dias between 0 and 365);
-- Código del municipio (DANE, cinco dígitos) para la factura.
alter table public.terceros
  add column municipio_codigo text check (municipio_codigo ~ '^[0-9]{5}$');
-- Correspondencias con los catálogos de InstaPOS.
alter table public.impuestos_venta add column codigo_instapos text;
alter table public.metodos_pago add column nombre_instapos text;
-- Cuántos renglones tiene el cobro: el documento espera a que lleguen todos.
alter table public.evento_ventas
  add column renglones_grupo smallint check (renglones_grupo > 0);

-- -----------------------------------------------------------------------------
-- Documentos
-- -----------------------------------------------------------------------------
-- Sin llaves foráneas al origen a propósito: un documento aceptado por la DIAN
-- no desaparece porque se borre o se reinicie lo que lo originó.
create table public.documentos_electronicos (
  id bigint generated always as identity primary key,
  -- Es el source_id que recibe InstaPOS: un documento por valor.
  client_uuid uuid not null unique default gen_random_uuid(),
  origen text not null check (origen in ('pedido', 'cobro_feria', 'compra')),
  pedido_id bigint,
  evento_id bigint,
  grupo uuid,
  compra_id bigint,
  referencia text not null,
  -- Se decide al armar la solicitud.
  tipo text check (tipo in ('pos', 'factura', 'documento_soporte')),
  estado text not null default 'por_solicitar'
    check (estado in ('por_solicitar', 'pendiente', 'aceptado', 'rechazado', 'falta_dato', 'descartado')),
  motivo text,
  errores jsonb,
  -- Lo que se envió, congelado: un reintento manda exactamente lo mismo.
  solicitud jsonb,
  intentos integer not null default 0,
  proximo_intento timestamptz,
  -- Candado de quien lo está enviando.
  tomado_en timestamptz,
  instapos_id bigint,
  numero text,
  -- CUFE de la factura o del POS; CUDS del documento soporte.
  cufe text,
  qr text,
  total numeric(14, 2),
  fecha_venta date not null,
  -- Compra sin pagar del todo: hasta cuándo se paga.
  pago_hasta date,
  emitido_en timestamptz,
  -- Anulado con una nota hecha en InstaPOS.
  nota_numero text,
  anulado_en timestamptz,
  anulado_por uuid,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check (
    (origen = 'pedido' and pedido_id is not null and evento_id is null and grupo is null and compra_id is null)
    or (origen = 'cobro_feria' and evento_id is not null and grupo is not null and pedido_id is null and compra_id is null)
    or (origen = 'compra' and compra_id is not null and pedido_id is null and evento_id is null and grupo is null)
  ),
  check ((anulado_en is null) = (nota_numero is null)),
  check (anulado_en is null or estado = 'aceptado')
);
-- Un solo documento vivo por venta o compra.
create unique index documentos_electronicos_pedido_vivo on public.documentos_electronicos (pedido_id)
  where origen = 'pedido' and estado <> 'descartado' and anulado_en is null;
create unique index documentos_electronicos_cobro_vivo on public.documentos_electronicos (evento_id, grupo)
  where origen = 'cobro_feria' and estado <> 'descartado' and anulado_en is null;
create unique index documentos_electronicos_compra_viva on public.documentos_electronicos (compra_id)
  where origen = 'compra' and estado <> 'descartado' and anulado_en is null;
create index documentos_electronicos_estado_idx on public.documentos_electronicos (estado);
create index documentos_electronicos_fecha_idx on public.documentos_electronicos (fecha_venta);
create index documentos_electronicos_creado_por_idx on public.documentos_electronicos (creado_por);
create trigger tocar_documentos_electronicos before update on public.documentos_electronicos
for each row execute function privado.tocar_actualizado_en();

-- -----------------------------------------------------------------------------
-- Ayudas
-- -----------------------------------------------------------------------------
create function privado.facturacion_aplica(p_fecha date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select a.activa and p_fecha >= a.desde from public.ajustes_facturacion a where a.id = 1), false);
$$;

-- El día en que se entregó el pedido (el mismo que usa la contabilidad).
create function privado.fecha_venta_pedido(p_id bigint)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select (h.creado_en at time zone 'America/Bogota')::date
    from public.pedido_historial h join public.pedidos p on p.id = h.pedido_id
    where h.pedido_id = p_id and h.estado_nuevo = p.estado
    order by h.id desc limit 1), privado.hoy_bogota());
$$;

-- El documento vivo de una venta o una compra.
create function privado.documento_vivo(p_origen text, p_pedido_id bigint, p_evento_id bigint, p_grupo uuid, p_compra_id bigint)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select d.id from public.documentos_electronicos d
  where d.origen = p_origen and d.estado <> 'descartado' and d.anulado_en is null
    and case p_origen
          when 'pedido' then d.pedido_id = p_pedido_id
          when 'cobro_feria' then d.evento_id = p_evento_id and d.grupo = p_grupo
          else d.compra_id = p_compra_id
        end;
$$;

-- Crea el documento de una venta o una compra, o deja listo para volver a
-- armarse el que todavía no se ha enviado. Uno ya enviado no se toca.
create function privado.abrir_documento(
  p_origen text, p_pedido_id bigint, p_evento_id bigint, p_grupo uuid, p_compra_id bigint,
  p_fecha date, p_total numeric, p_referencia text, p_pago_hasta date default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_estado text;
begin
  select d.id, d.estado into v_id, v_estado
  from public.documentos_electronicos d
  where d.id = privado.documento_vivo(p_origen, p_pedido_id, p_evento_id, p_grupo, p_compra_id)
  for update;
  if found then
    if v_estado in ('por_solicitar', 'falta_dato', 'rechazado') then
      update public.documentos_electronicos
      set estado = 'por_solicitar', motivo = null, errores = null, solicitud = null, tipo = null,
          proximo_intento = null, fecha_venta = p_fecha, total = p_total, referencia = p_referencia,
          pago_hasta = coalesce(p_pago_hasta, pago_hasta), actualizado_en = now()
      where id = v_id;
    end if;
    return v_id;
  end if;

  insert into public.documentos_electronicos
    (origen, pedido_id, evento_id, grupo, compra_id, referencia, fecha_venta, total, pago_hasta)
  values (p_origen, p_pedido_id, p_evento_id, p_grupo, p_compra_id, p_referencia, p_fecha, p_total, p_pago_hasta)
  returning id into v_id;
  return v_id;
end;
$$;

-- La venta o la compra dejó de existir: lo que no se alcanzó a enviar se descarta.
-- Lo enviado se queda: si la DIAN lo aceptó, sale en "documentos sin venta".
create function privado.soltar_documento(p_origen text, p_pedido_id bigint, p_evento_id bigint, p_grupo uuid, p_compra_id bigint)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.documentos_electronicos
  set estado = 'descartado', motivo = 'La venta o la compra ya no está vigente.', proximo_intento = null
  where id = privado.documento_vivo(p_origen, p_pedido_id, p_evento_id, p_grupo, p_compra_id)
    and estado in ('por_solicitar', 'falta_dato', 'rechazado');
$$;

-- Un cobro de feria con lo que hay guardado de él.
create function privado.refrescar_cobro_feria(p_evento_id bigint, p_grupo uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total numeric;
  v_fecha date;
  v_nombre text;
begin
  select sum(v.total), (min(v.vendido_en) at time zone 'America/Bogota')::date into v_total, v_fecha
  from public.evento_ventas v
  where v.evento_id = p_evento_id and coalesce(v.grupo, v.client_uuid) = p_grupo;

  if coalesce(v_total, 0) <= 0 then
    perform privado.soltar_documento('cobro_feria', null, p_evento_id, p_grupo, null);
  elsif privado.facturacion_aplica(v_fecha) then
    select e.nombre into v_nombre from public.eventos e where e.id = p_evento_id;
    perform privado.abrir_documento('cobro_feria', null, p_evento_id, p_grupo, null, v_fecha, v_total,
                                    'Venta en ' || coalesce(v_nombre, 'feria #' || p_evento_id));
  end if;
end;
$$;

-- ¿Ya llegaron todos los renglones del cobro? Si la app no dijo cuántos son,
-- se espera a que pasen dos minutos sin que llegue otro.
create function privado.cobro_feria_completo(p_evento_id bigint, p_grupo uuid, p_tocado timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select count(*) >= max(v.renglones_grupo)
    from public.evento_ventas v
    where v.evento_id = p_evento_id and coalesce(v.grupo, v.client_uuid) = p_grupo
    having max(v.renglones_grupo) is not null
  ), p_tocado < now() - interval '2 minutes');
$$;

-- -----------------------------------------------------------------------------
-- Disparadores sobre la operación. Nunca frenan la venta: si algo falla aquí,
-- el control de "ventas sin factura" la muestra de todos modos.
-- -----------------------------------------------------------------------------
create function privado.fact_pedido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_antes boolean;
  v_despues boolean := false;
  v_fecha date;
begin
  begin
    select descuenta_inventario into v_antes from public.estados_pedido where codigo = old.estado;
    if tg_op = 'UPDATE' then
      select descuenta_inventario into v_despues from public.estados_pedido where codigo = new.estado;
    end if;

    if coalesce(v_despues, false) and not coalesce(v_antes, false) then
      v_fecha := privado.fecha_venta_pedido(new.id);
      if new.total > 0 and privado.facturacion_aplica(v_fecha) then
        perform privado.abrir_documento('pedido', new.id, null, null, null, v_fecha, new.total, 'Pedido #' || new.id);
      end if;
    elsif coalesce(v_antes, false) and not coalesce(v_despues, false) then
      perform privado.soltar_documento('pedido', old.id, null, null, null);
    end if;
  exception when others then
    raise warning 'Facturación del pedido #%: %', old.id, sqlerrm;
  end;
  return null;
end;
$$;

-- "zzz_": después del historial y de la contabilidad.
create trigger zzz_facturacion after update of estado or delete on public.pedidos
for each row execute function privado.fact_pedido();

create function privado.fact_evento_venta()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if tg_op in ('UPDATE', 'DELETE') then
      perform privado.refrescar_cobro_feria(old.evento_id, coalesce(old.grupo, old.client_uuid));
    end if;
    if tg_op in ('INSERT', 'UPDATE') then
      perform privado.refrescar_cobro_feria(new.evento_id, coalesce(new.grupo, new.client_uuid));
    end if;
  exception when others then
    raise warning 'Facturación de la venta en feria: %', sqlerrm;
  end;
  return null;
end;
$$;

create trigger zzz_facturacion after insert or update or delete on public.evento_ventas
for each row execute function privado.fact_evento_venta();

create function privado.fact_compra()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if new.estado = 'anulada' and old.estado <> 'anulada' then
      perform privado.soltar_documento('compra', null, null, null, new.id);
    end if;
  exception when others then
    raise warning 'Documento soporte de la compra #%: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

create trigger zzz_facturacion after update of estado on public.compras
for each row execute function privado.fact_compra();

-- -----------------------------------------------------------------------------
-- Lo que hace el equipo
-- -----------------------------------------------------------------------------
-- A nombre de quién va la factura del pedido. Se puede cambiar mientras la
-- factura no se haya enviado.
create function privado.elegir_destinatario_factura(p_pedido_id bigint, p_facturar_a text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pedido public.pedidos;
  v_doc bigint;
  v_estado text;
begin
  if not privado.tiene_permiso('pedidos') then
    raise exception 'No tienes permiso para cambiar pedidos.' using errcode = '42501';
  end if;
  if p_facturar_a is null or p_facturar_a not in ('cliente', 'consumidor_final') then
    raise exception 'Elige a nombre de quién va la factura.' using errcode = 'P0001';
  end if;
  select * into v_pedido from public.pedidos where id = p_pedido_id for update;
  if not found then
    raise exception 'El pedido no existe.' using errcode = 'P0001';
  end if;

  v_doc := privado.documento_vivo('pedido', p_pedido_id, null, null, null);
  select d.estado into v_estado from public.documentos_electronicos d where d.id = v_doc;
  if v_estado in ('pendiente', 'aceptado') and v_pedido.facturar_a is distinct from p_facturar_a then
    raise exception 'La factura de este pedido ya se envió. Para cambiarla hay que anularla con una nota crédito.'
      using errcode = 'P0001';
  end if;

  update public.pedidos set facturar_a = p_facturar_a where id = p_pedido_id;
  if v_estado in ('por_solicitar', 'falta_dato', 'rechazado') then
    perform privado.abrir_documento('pedido', p_pedido_id, null, null, null,
                                    privado.fecha_venta_pedido(p_pedido_id), v_pedido.total, 'Pedido #' || p_pedido_id);
  end if;
end;
$$;

-- El documento soporte de una compra a quien no factura. Lo pide quien lleva
-- la contabilidad, después de revisar la compra.
create function privado.pedir_documento_soporte(p_compra_id bigint, p_pago_hasta date default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_compra public.compras;
  v_pagado numeric;
begin
  perform privado.exigir_edicion_contable();
  if not coalesce((select a.activa from public.ajustes_facturacion a where a.id = 1), false) then
    raise exception 'La facturación electrónica está apagada. Enciéndela en Contabilidad › Configuración.'
      using errcode = 'P0001';
  end if;
  select * into v_compra from public.compras where id = p_compra_id for update;
  if not found or v_compra.estado <> 'registrada' then
    raise exception 'La compra no existe o está anulada.' using errcode = 'P0001';
  end if;
  if v_compra.documento_soporte_numero is not null then
    raise exception 'Esta compra ya tiene su documento soporte.' using errcode = 'P0001';
  end if;
  if v_compra.avisos && array['falta_rut', 'datos_proveedor_pendientes'] then
    raise exception 'Completa primero los datos del proveedor.' using errcode = 'P0001';
  end if;
  if not ('pendiente_documento_soporte' = any (v_compra.avisos)) then
    raise exception 'A esta compra no le falta documento soporte.' using errcode = 'P0001';
  end if;

  select coalesce(sum(g.valor), 0) into v_pagado
  from public.compra_pagos g where g.compra_id = p_compra_id and g.estado = 'registrado';
  if v_pagado < v_compra.total - v_compra.retenido then
    if p_pago_hasta is null then
      raise exception 'La compra no está pagada del todo: indica hasta cuándo se paga.' using errcode = 'P0001';
    end if;
    if p_pago_hasta < privado.hoy_bogota() then
      raise exception 'La fecha de pago no puede ser anterior a hoy.' using errcode = 'P0001';
    end if;
  end if;

  return privado.abrir_documento('compra', null, null, null, p_compra_id, v_compra.fecha, v_compra.total,
                                 'Compra #' || p_compra_id, p_pago_hasta);
end;
$$;

-- Volver a intentar un documento: lo rechazado o lo que esperaba un dato se
-- arma de nuevo; lo que estaba en camino se consulta ya.
create function privado.reintentar_documento(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documentos_electronicos;
begin
  select * into v_doc from public.documentos_electronicos where id = p_id for update;
  if not found then
    raise exception 'El documento no existe.' using errcode = 'P0001';
  end if;
  if not (privado.tiene_permiso('contabilidad')
          or privado.tiene_permiso(case v_doc.origen when 'pedido' then 'pedidos' when 'cobro_feria' then 'ferias' else 'compras' end)) then
    raise exception 'No tienes permiso para esto.' using errcode = '42501';
  end if;

  if v_doc.estado in ('rechazado', 'falta_dato') then
    update public.documentos_electronicos
    set estado = 'por_solicitar', motivo = null, errores = null, solicitud = null, tipo = null, proximo_intento = null
    where id = p_id;
  elsif v_doc.estado in ('por_solicitar', 'pendiente') then
    update public.documentos_electronicos set proximo_intento = null where id = p_id;
  end if;
end;
$$;

-- Una venta que quedó sin documento (por ejemplo, una de los días entre la
-- fecha «desde» y el momento en que se encendió la facturación). Nunca se piden
-- solas: quien lleva la contabilidad decide una por una.
create function privado.pedir_factura_venta(p_origen text, p_pedido_id bigint, p_evento_id bigint, p_grupo uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pedido public.pedidos;
  v_fecha date;
  v_id bigint;
begin
  perform privado.exigir_edicion_contable();
  if p_origen = 'pedido' then
    select p.* into v_pedido
    from public.pedidos p join public.estados_pedido e on e.codigo = p.estado and e.descuenta_inventario
    where p.id = p_pedido_id
    for update of p;
    if not found or v_pedido.total <= 0 then
      raise exception 'El pedido no está entregado.' using errcode = 'P0001';
    end if;
    v_fecha := privado.fecha_venta_pedido(p_pedido_id);
    if not privado.facturacion_aplica(v_fecha) then
      raise exception 'A esta venta no le toca documento electrónico.' using errcode = 'P0001';
    end if;
    return privado.abrir_documento('pedido', p_pedido_id, null, null, null, v_fecha, v_pedido.total, 'Pedido #' || p_pedido_id);
  elsif p_origen = 'cobro_feria' then
    perform privado.refrescar_cobro_feria(p_evento_id, p_grupo);
    v_id := privado.documento_vivo('cobro_feria', null, p_evento_id, p_grupo, null);
    if v_id is null then
      raise exception 'A esta venta no le toca documento electrónico.' using errcode = 'P0001';
    end if;
    return v_id;
  end if;
  raise exception 'Solo las ventas se piden así.' using errcode = 'P0001';
end;
$$;

-- El documento se anuló con una nota hecha en InstaPOS (Monet no las emite).
-- Si la venta sigue en pie, queda lista para pedir un documento nuevo.
create function privado.marcar_documento_anulado(p_id bigint, p_nota text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documentos_electronicos;
  v_nota text := nullif(trim(p_nota), '');
  v_pedido public.pedidos;
begin
  perform privado.exigir_edicion_contable();
  if v_nota is null then
    raise exception 'Escribe el número de la nota con que se anuló.' using errcode = 'P0001';
  end if;
  select * into v_doc from public.documentos_electronicos where id = p_id for update;
  if not found or v_doc.estado <> 'aceptado' or v_doc.anulado_en is not null then
    raise exception 'Solo se anula un documento aceptado que no esté anulado.' using errcode = 'P0001';
  end if;

  update public.documentos_electronicos
  set nota_numero = v_nota, anulado_en = now(), anulado_por = (select auth.uid())
  where id = p_id;

  if v_doc.origen = 'pedido' then
    select p.* into v_pedido
    from public.pedidos p join public.estados_pedido e on e.codigo = p.estado and e.descuenta_inventario
    where p.id = v_doc.pedido_id;
    if found and v_pedido.total > 0 and privado.facturacion_aplica(privado.fecha_venta_pedido(v_pedido.id)) then
      perform privado.abrir_documento('pedido', v_pedido.id, null, null, null,
                                      privado.fecha_venta_pedido(v_pedido.id), v_pedido.total, 'Pedido #' || v_pedido.id);
    end if;
  elsif v_doc.origen = 'cobro_feria' then
    perform privado.refrescar_cobro_feria(v_doc.evento_id, v_doc.grupo);
  else
    -- La compra vuelve a quedar marcada: le falta el documento soporte.
    update public.compras c
    set documento_soporte_numero = null,
        avisos = (select coalesce(array_agg(distinct a), '{}')
                  from unnest(c.avisos || privado.avisos_soporte(c.tercero_id, c.tipo_soporte)) a)
    where c.id = v_doc.compra_id and c.estado = 'registrada';
  end if;
end;
$$;

-- Encender, apagar y llenar las correspondencias con InstaPOS.
create function privado.guardar_ajustes_facturacion(p_datos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.ajustes_facturacion;
  v_tipos jsonb;
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración cambia la facturación electrónica.' using errcode = '42501';
  end if;

  if p_datos ? 'tipos_documento' then
    if jsonb_typeof(p_datos -> 'tipos_documento') is distinct from 'object' then
      raise exception 'Alguno de los valores no es válido.' using errcode = 'P0001';
    end if;
    select coalesce(jsonb_object_agg(t.key, trim(t.value)), '{}'::jsonb) into v_tipos
    from jsonb_each_text(p_datos -> 'tipos_documento') t
    where t.key in ('NIT', 'CC', 'CE', 'PAS', 'OTRO') and length(trim(t.value)) > 0;
  end if;

  if jsonb_typeof(p_datos -> 'impuestos') = 'array' then
    update public.impuestos_venta i
    set codigo_instapos = nullif(trim(x ->> 'codigo'), '')
    from jsonb_array_elements(p_datos -> 'impuestos') x
    where i.id = (x ->> 'id')::bigint;
  end if;
  if jsonb_typeof(p_datos -> 'metodos') = 'array' then
    update public.metodos_pago m
    set nombre_instapos = nullif(trim(x ->> 'nombre'), '')
    from jsonb_array_elements(p_datos -> 'metodos') x
    where m.id = (x ->> 'id')::bigint;
  end if;

  -- Primero los datos y después el interruptor: así se valida con lo recién guardado.
  update public.ajustes_facturacion
  set desde = case when p_datos ? 'desde' then (p_datos ->> 'desde')::date else desde end,
      tope_pos_uvt = case when p_datos ? 'tope_pos_uvt' then (p_datos ->> 'tope_pos_uvt')::numeric else tope_pos_uvt end,
      plazo_credito_dias = case when p_datos ? 'plazo_credito_dias' then (p_datos ->> 'plazo_credito_dias')::smallint
                                else plazo_credito_dias end,
      medio_pago_credito = case when p_datos ? 'medio_pago_credito' then nullif(trim(p_datos ->> 'medio_pago_credito'), '')
                                else medio_pago_credito end,
      tipos_documento = coalesce(v_tipos, tipos_documento),
      activa = case when (p_datos ->> 'activa')::boolean is false then false else activa end
  where id = 1
  returning * into v_a;

  if (p_datos ->> 'activa')::boolean and not v_a.activa then
    if v_a.desde is null then
      raise exception 'Indica desde qué fecha se piden los documentos.' using errcode = 'P0001';
    end if;
    if v_a.tope_pos_uvt is null then
      raise exception 'Indica hasta cuántas UVT una venta va con POS electrónico.' using errcode = 'P0001';
    end if;
    if privado.uvt_confirmada(privado.hoy_bogota()) is null then
      raise exception 'Confirma primero la UVT de este año (Configuración › Impuestos).' using errcode = 'P0001';
    end if;
    if v_a.tipos_documento = '{}'::jsonb then
      raise exception 'Indica cómo se llaman en InstaPOS los tipos de documento.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.metodos_pago m where m.activo and m.nombre_instapos is not null) then
      raise exception 'Indica cómo se llaman en InstaPOS los medios de pago.' using errcode = 'P0001';
    end if;
    update public.ajustes_facturacion set activa = true where id = 1;
  end if;
exception when check_violation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow
               or invalid_text_representation then
  raise exception 'Alguno de los valores no es válido.' using errcode = 'P0001';
end;
$$;

-- -----------------------------------------------------------------------------
-- Lo que usa la función "facturar" (solo con la llave de servicio)
-- -----------------------------------------------------------------------------
-- Toma documentos para enviarlos. Quien los toma tiene tres minutos; después
-- otro puede retomarlos. Con p_ids se toman esos sin esperar su turno.
create function privado.tomar_documentos(p_ids bigint[] default null, p_max integer default 5)
returns setof bigint
language sql
security definer
set search_path = ''
as $$
  with candidatos as (
    select d.id
    from public.documentos_electronicos d
    where d.estado in ('por_solicitar', 'pendiente')
      and (d.tomado_en is null or d.tomado_en < now() - interval '3 minutes')
      and (p_ids is null or d.id = any (p_ids))
      and (p_ids is not null or d.proximo_intento is null or d.proximo_intento <= now())
      -- Lo que ya se envió se sigue consultando aunque la facturación se apague.
      and (d.estado = 'pendiente'
           or coalesce((select a.activa from public.ajustes_facturacion a where a.id = 1), false))
      and (d.origen <> 'cobro_feria' or d.estado = 'pendiente'
           or privado.cobro_feria_completo(d.evento_id, d.grupo, d.actualizado_en))
    order by d.id
    limit greatest(1, least(coalesce(p_max, 5), 20))
    for update skip locked
  )
  update public.documentos_electronicos d
  set tomado_en = now()
  from candidatos c
  where d.id = c.id
  returning d.id;
$$;

-- Los impuestos de un producto, con lo que hace falta para la factura.
create function privado.impuestos_para_factura(p_producto_id bigint, p_canal text, p_fecha date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'impuestos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'nombre', i.nombre, 'tarifa', i.tarifa, 'codigo_instapos', i.codigo_instapos, 'confirmado', i.confirmado
      ) order by i.id)
      from jsonb_array_elements(privado.impuestos_de_producto(p_producto_id, p_canal, p_fecha)) x
      join public.impuestos_venta i on i.id = (x ->> 'impuesto_id')::bigint), '[]'::jsonb),
    -- Algún impuesto activo todavía no tiene respuesta para este producto y canal.
    'sin_definir', exists (
      select 1 from public.impuestos_venta i
      where i.activo and not exists (
        select 1 from public.producto_impuestos pi
        where pi.producto_id = p_producto_id and pi.canal = p_canal and pi.impuesto_id = i.id)));
$$;

-- Los hechos de un documento: qué se vendió, a quién y cómo se pagó. Con esto
-- la función arma la solicitud; aquí no se decide nada.
create function privado.datos_documento(p_id bigint)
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

-- Guarda lo que respondió InstaPOS y suelta el candado. Un documento aceptado
-- nunca retrocede; uno en camino se vuelve a consultar con espera creciente.
create function privado.guardar_resultado_documento(p_id bigint, p_resultado jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documentos_electronicos;
  v_estado text := p_resultado ->> 'estado';
  v_enviado integer := case when coalesce((p_resultado ->> 'enviado')::boolean, false) then 1 else 0 end;
  v_tipo text := p_resultado ->> 'tipo';
  v_solicitud jsonb := case when jsonb_typeof(p_resultado -> 'solicitud') = 'object' then p_resultado -> 'solicitud' end;
begin
  if v_estado is null or v_estado not in ('aceptado', 'pendiente', 'rechazado', 'falta_dato', 'por_solicitar') then
    raise exception 'Resultado no válido.' using errcode = 'P0001';
  end if;
  select * into v_doc from public.documentos_electronicos where id = p_id for update;
  if not found then
    raise exception 'El documento no existe.' using errcode = 'P0001';
  end if;

  if v_doc.estado = 'aceptado' then
    update public.documentos_electronicos set tomado_en = null where id = p_id;
    return 'aceptado';
  end if;

  if v_estado = 'aceptado' then
    update public.documentos_electronicos
    set estado = 'aceptado', tipo = coalesce(v_tipo, tipo), solicitud = coalesce(v_solicitud, solicitud),
        instapos_id = (p_resultado ->> 'instapos_id')::bigint, numero = p_resultado ->> 'numero',
        cufe = p_resultado ->> 'cufe', qr = p_resultado ->> 'qr',
        total = coalesce((p_resultado ->> 'total')::numeric, total),
        motivo = null, errores = null, emitido_en = now(), tomado_en = null, proximo_intento = null,
        intentos = intentos + v_enviado
    where id = p_id;

    if v_doc.origen = 'compra' then
      update public.compras
      set documento_soporte_numero = coalesce(p_resultado ->> 'numero', 'Documento soporte'),
          avisos = (select coalesce(array_agg(a), '{}') from unnest(avisos) a
                    where a not in ('falta_rut', 'pendiente_documento_soporte', 'datos_proveedor_pendientes'))
      where id = v_doc.compra_id and estado = 'registrada';
    end if;
    return 'aceptado';
  end if;

  -- La venta se echó atrás mientras se enviaba: solo importa si quedó en camino.
  if v_doc.estado = 'descartado' and v_estado <> 'pendiente' then
    update public.documentos_electronicos set tomado_en = null where id = p_id;
    return 'descartado';
  end if;

  -- No se pudo ni intentar (sin llave, sin configuración): queda como estaba.
  if v_estado = 'por_solicitar' then
    update public.documentos_electronicos
    set tomado_en = null, motivo = p_resultado ->> 'motivo',
        proximo_intento = now() + interval '5 minutes'
    where id = p_id;
    return v_doc.estado;
  end if;

  update public.documentos_electronicos
  set estado = v_estado, tipo = coalesce(v_tipo, tipo), solicitud = coalesce(v_solicitud, solicitud),
      motivo = p_resultado ->> 'motivo',
      errores = case when jsonb_typeof(p_resultado -> 'errores') in ('object', 'array') then p_resultado -> 'errores' end,
      total = coalesce((p_resultado ->> 'total')::numeric, total),
      tomado_en = null, intentos = intentos + v_enviado,
      -- 1, 2, 4… minutos, hasta una hora.
      proximo_intento = case when v_estado = 'pendiente'
                             then now() + make_interval(mins => least(60, power(2, least(intentos, 6))::integer)) end
  where id = p_id;
  return v_estado;
end;
$$;

-- -----------------------------------------------------------------------------
-- Controles (CA 9.3)
-- -----------------------------------------------------------------------------
-- Ventas de un rango que todavía no tienen su documento aceptado.
create function privado.ventas_sin_factura(p_inicio date, p_fin date)
returns table (origen text, pedido_id bigint, evento_id bigint, grupo uuid, referencia text, fecha date,
               total numeric, documento_id bigint, estado text, motivo text)
language sql
stable
security definer
set search_path = ''
as $$
  with a as (
    select f.desde from public.ajustes_facturacion f where f.id = 1 and f.activa
  ),
  ped as (
    select p.id, p.total, privado.fecha_venta_pedido(p.id) as fecha
    from public.pedidos p
    join public.estados_pedido e on e.codigo = p.estado and e.descuenta_inventario
    where p.total > 0
  ),
  cob as (
    select v.evento_id, coalesce(v.grupo, v.client_uuid) as grupo, sum(v.total) as total,
           (min(v.vendido_en) at time zone 'America/Bogota')::date as fecha
    from public.evento_ventas v
    group by v.evento_id, coalesce(v.grupo, v.client_uuid)
    having sum(v.total) > 0
  )
  select 'pedido'::text, ped.id, null::bigint, null::uuid, 'Pedido #' || ped.id, ped.fecha, ped.total,
         d.id, d.estado, d.motivo
  from a
  join ped on ped.fecha between greatest(p_inicio, a.desde) and p_fin
  left join public.documentos_electronicos d
    on d.id = privado.documento_vivo('pedido', ped.id, null, null, null)
  where d.estado is distinct from 'aceptado'
  union all
  select 'cobro_feria'::text, null::bigint, cob.evento_id, cob.grupo,
         'Venta en ' || coalesce(ev.nombre, 'feria #' || cob.evento_id), cob.fecha, cob.total,
         d.id, d.estado, d.motivo
  from a
  join cob on cob.fecha between greatest(p_inicio, a.desde) and p_fin
  left join public.eventos ev on ev.id = cob.evento_id
  left join public.documentos_electronicos d
    on d.id = privado.documento_vivo('cobro_feria', null, cob.evento_id, cob.grupo, null)
  where d.estado is distinct from 'aceptado';
$$;

-- Documentos aceptados, sin anular, cuya venta o compra ya no está o cambió.
create function privado.facturas_sin_venta(p_fin date)
returns table (documento_id bigint, origen text, referencia text, numero text, fecha date, total numeric, motivo text)
language sql
stable
security definer
set search_path = ''
as $$
  select x.id, x.origen, x.referencia, x.numero, x.fecha_venta, x.total, x.motivo
  from (
    select d.id, d.origen, d.referencia, d.numero, d.fecha_venta, d.total,
           case d.origen
             when 'pedido' then (
               select case when p.id is null then 'El pedido ya no está entregado.'
                           when p.total <> d.total then 'El pedido cambió después de facturarlo.' end
               from (select 1) uno
               left join (
                 select q.id, q.total from public.pedidos q
                 join public.estados_pedido e on e.codigo = q.estado and e.descuenta_inventario
                 where q.id = d.pedido_id) p on true)
             when 'cobro_feria' then (
               select case when sum(v.total) is null then 'La venta se eliminó.'
                           when sum(v.total) <> d.total then 'La venta cambió después de facturarla.' end
               from public.evento_ventas v
               where v.evento_id = d.evento_id and coalesce(v.grupo, v.client_uuid) = d.grupo)
             else (
               select case when coalesce(max(c.estado), 'anulada') <> 'registrada' then 'La compra se anuló.' end
               from public.compras c where c.id = d.compra_id)
           end as motivo
    from public.documentos_electronicos d
    where d.estado = 'aceptado' and d.anulado_en is null and d.fecha_venta <= p_fin
  ) x
  where x.motivo is not null;
$$;

-- Las dos listas. Sin mes: desde que se encendió la facturación hasta hoy.
create function privado.control_facturacion(p_anio integer default null, p_mes integer default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inicio date;
  v_fin date;
begin
  if not (privado.ve_contabilidad() or privado.es_personal()) then
    raise exception 'No tienes acceso a esto.' using errcode = '42501';
  end if;
  if p_anio is null or p_mes is null then
    v_inicio := date '2000-01-01';
    v_fin := privado.hoy_bogota();
  elsif p_mes not between 1 and 12 or p_anio not between 2000 and 2200 then
    raise exception 'Elige un mes válido.' using errcode = 'P0001';
  else
    v_inicio := make_date(p_anio, p_mes, 1);
    v_fin := privado.fin_de_mes(p_anio, p_mes);
  end if;

  return jsonb_build_object(
    'activa', coalesce((select a.activa from public.ajustes_facturacion a where a.id = 1), false),
    'ventas_sin_factura', (
      select coalesce(jsonb_agg(to_jsonb(v) order by v.fecha, v.referencia), '[]'::jsonb)
      from privado.ventas_sin_factura(v_inicio, v_fin) v),
    'facturas_sin_venta', (
      select coalesce(jsonb_agg(to_jsonb(f) order by f.fecha, f.documento_id), '[]'::jsonb)
      from privado.facturas_sin_venta(v_fin) f)
  );
end;
$$;

-- El documento de la venta o la compra que originó un comprobante (CA 9.1).
create function privado.documento_de_comprobante(p_comprobante_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tabla text;
  v_id bigint;
  v_doc bigint;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  select c.origen_tabla, c.origen_id into v_tabla, v_id from public.comprobantes c where c.id = p_comprobante_id;

  if v_tabla = 'pedidos' then
    v_doc := privado.documento_vivo('pedido', v_id, null, null, null);
  elsif v_tabla = 'evento_ventas' then
    select privado.documento_vivo('cobro_feria', null, v.evento_id, coalesce(v.grupo, v.client_uuid), null) into v_doc
    from public.evento_ventas v where v.id = v_id;
  elsif v_tabla = 'compras' then
    v_doc := privado.documento_vivo('compra', null, null, null, v_id);
  end if;

  return (
    select jsonb_build_object('id', d.id, 'tipo', d.tipo, 'estado', d.estado, 'numero', d.numero,
                              'cufe', d.cufe, 'qr', d.qr, 'referencia', d.referencia)
    from public.documentos_electronicos d where d.id = v_doc);
end;
$$;

-- -----------------------------------------------------------------------------
-- Cierre de mes
-- -----------------------------------------------------------------------------
-- La de la fase 8, más las ventas sin factura del mes y los documentos sin
-- venta. Estas dos sí impiden cerrar (CA 9.3). Con la facturación apagada las
-- ventas sin factura valen cero.
create or replace function privado.revision_cierre(p_anio integer, p_mes integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_estado text;
  v_filas jsonb;
  v_total numeric;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  if p_anio is null or p_mes is null or p_mes not between 1 and 12 or p_anio not between 2000 and 2200 then
    raise exception 'Elige un mes válido.' using errcode = 'P0001';
  end if;

  select p.estado into v_estado from public.periodos_contables p where p.anio = p_anio and p.mes = p_mes;

  if v_estado = 'cerrado' then
    -- Lo que se registró al cerrarlo.
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', f.id, 'descripcion', f.descripcion, 'uso', f.uso, 'valor', d.valor) order by f.id), '[]'::jsonb),
           coalesce(sum(d.valor), 0)
    into v_filas, v_total
    from public.depreciaciones_mes m
    join public.depreciacion_activos d on d.depreciacion_id = m.id
    join public.activos_fijos f on f.id = d.activo_id
    where m.anio = p_anio and m.mes = p_mes and m.estado = 'vigente';
  else
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', c.activo_id, 'descripcion', c.descripcion, 'uso', c.uso, 'valor', c.valor) order by c.activo_id), '[]'::jsonb),
           coalesce(sum(c.valor), 0)
    into v_filas, v_total
    from privado.calcular_depreciacion(p_anio, p_mes) c;
  end if;

  return jsonb_build_object(
    'anio', p_anio, 'mes', p_mes,
    'estado', coalesce(v_estado, 'sin_movimientos'),
    'mes_en_curso', privado.fin_de_mes(p_anio, p_mes) >= privado.hoy_bogota(),
    'por_contabilizar', (select count(*) from public.cola_contable where estado in ('pendiente', 'error')),
    'anteriores_abiertos', (select count(*) from public.periodos_contables
                            where estado = 'abierto' and (anio, mes) < (p_anio, p_mes)),
    'anio_cerrado', exists (select 1 from public.cierres_anuales where anio = p_anio and estado = 'vigente'),
    'depreciacion', jsonb_build_object('total', v_total, 'equipos', v_filas),
    'equipos_sin_datos', (
      select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'descripcion', f.descripcion) order by f.id), '[]'::jsonb)
      from public.activos_fijos f
      where f.estado = 'activo' and f.vida_util_meses is null and f.fecha_compra <= privado.fin_de_mes(p_anio, p_mes)),
    'bancos_sin_conciliar', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', b.id, 'nombre', b.nombre, 'conciliado_hasta', b.conciliado_hasta) order by b.orden, b.id), '[]'::jsonb)
      from (
        select t.id, t.nombre, t.orden,
               (select max(e.hasta) from public.extractos_bancarios e
                where e.cuenta_tesoreria_id = t.id and e.estado = 'cerrada') as conciliado_hasta
        from public.cuentas_tesoreria t
        where t.activo
          and (t.tipo = 'banco' or exists (select 1 from public.extractos_bancarios e where e.cuenta_tesoreria_id = t.id))
          and exists (
            select 1 from public.comprobante_lineas l join public.comprobantes k on k.id = l.comprobante_id
            where l.cuenta_id = t.cuenta_id and k.fecha <= privado.fin_de_mes(p_anio, p_mes))
      ) b
      where b.conciliado_hasta is null or b.conciliado_hasta < privado.fin_de_mes(p_anio, p_mes)),
    'ventas_sin_factura', case when v_estado = 'cerrado' then 0 else (
      select count(*) from privado.ventas_sin_factura(make_date(p_anio, p_mes, 1), privado.fin_de_mes(p_anio, p_mes))) end,
    'facturas_sin_venta', case when v_estado = 'cerrado' then 0 else (
      select count(*) from privado.facturas_sin_venta(privado.fin_de_mes(p_anio, p_mes))) end
  );
end;
$$;

-- La de la fase 7, que además exige las ventas del mes con su documento y
-- ningún documento sin venta.
create or replace function privado.cambiar_periodo(p_anio integer, p_mes integer, p_cerrar boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_periodo public.periodos_contables;
  v_existe boolean;
  v_dep bigint;
  v_comprobante bigint;
begin
  if p_cerrar then
    perform privado.exigir_edicion_contable();
  elsif not privado.es_admin() then
    raise exception 'Solo la administración puede reabrir un mes.' using errcode = '42501';
  end if;

  select * into v_periodo from public.periodos_contables where anio = p_anio and mes = p_mes for update;
  v_existe := found;

  if p_cerrar then
    -- Un mes sin movimientos se cierra solo si tiene depreciación que registrar.
    if not v_existe then
      if p_mes is null or p_mes not between 1 and 12 or p_anio is null or p_anio not between 2000 and 2200 then
        raise exception 'Ese mes no tiene movimientos.' using errcode = 'P0001';
      end if;
      if not exists (select 1 from privado.calcular_depreciacion(p_anio, p_mes)) then
        raise exception 'Ese mes no tiene movimientos.' using errcode = 'P0001';
      end if;
    end if;
    if v_existe and v_periodo.estado = 'cerrado' then
      return;
    end if;
    if exists (select 1 from public.cola_contable where estado in ('pendiente', 'error')) then
      raise exception 'Hay registros por contabilizar. Resuélvelos antes de cerrar el mes.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.periodos_contables
               where estado = 'abierto' and (anio, mes) < (p_anio, p_mes)) then
      raise exception 'Cierra primero los meses anteriores.' using errcode = 'P0001';
    end if;
    if exists (select 1 from privado.ventas_sin_factura(make_date(p_anio, p_mes, 1), privado.fin_de_mes(p_anio, p_mes))) then
      raise exception 'Hay ventas de este mes sin su factura. Resuélvelas antes de cerrar el mes.' using errcode = 'P0001';
    end if;
    if exists (select 1 from privado.facturas_sin_venta(privado.fin_de_mes(p_anio, p_mes))) then
      raise exception 'Hay documentos electrónicos sin su venta o su compra. Anúlalos antes de cerrar el mes.'
        using errcode = 'P0001';
    end if;

    perform privado.depreciar_mes(p_anio, p_mes);

    update public.periodos_contables
    set estado = 'cerrado', cerrado_en = now(), cerrado_por = (select auth.uid())
    where anio = p_anio and mes = p_mes;
  else
    if not v_existe then
      raise exception 'Ese mes no tiene movimientos.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.cierres_anuales where anio = p_anio and estado = 'vigente') then
      raise exception 'El año % ya está cerrado. Reabre primero el año.', p_anio using errcode = 'P0001';
    end if;
    if exists (select 1 from public.periodos_contables
               where estado = 'cerrado' and (anio, mes) > (p_anio, p_mes)) then
      raise exception 'Reabre primero los meses posteriores.' using errcode = 'P0001';
    end if;
    update public.periodos_contables set estado = 'abierto', cerrado_en = null, cerrado_por = null where id = v_periodo.id;

    -- La depreciación de ese mes se deshace: al volver a cerrar se calcula de nuevo.
    select m.id into v_dep from public.depreciaciones_mes m
    where m.anio = p_anio and m.mes = p_mes and m.estado = 'vigente';
    if found then
      v_comprobante := privado.comprobante_vigente('depreciaciones_mes', v_dep);
      if v_comprobante is not null then
        perform privado.reversar(v_comprobante, 'se reabrió el mes');
      end if;
      update public.depreciaciones_mes set estado = 'reversada' where id = v_dep;
    end if;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- RPC públicas
-- -----------------------------------------------------------------------------
create function public.elegir_destinatario_factura(p_pedido_id bigint, p_facturar_a text)
returns void
language sql security invoker set search_path = ''
as $$ select privado.elegir_destinatario_factura(p_pedido_id, p_facturar_a); $$;

create function public.pedir_documento_soporte(p_compra_id bigint, p_pago_hasta date default null)
returns bigint
language sql security invoker set search_path = ''
as $$ select privado.pedir_documento_soporte(p_compra_id, p_pago_hasta); $$;

create function public.reintentar_documento(p_id bigint)
returns void
language sql security invoker set search_path = ''
as $$ select privado.reintentar_documento(p_id); $$;

create function public.marcar_documento_anulado(p_id bigint, p_nota text)
returns void
language sql security invoker set search_path = ''
as $$ select privado.marcar_documento_anulado(p_id, p_nota); $$;

create function public.pedir_factura_venta(p_origen text, p_pedido_id bigint default null, p_evento_id bigint default null, p_grupo uuid default null)
returns bigint
language sql security invoker set search_path = ''
as $$ select privado.pedir_factura_venta(p_origen, p_pedido_id, p_evento_id, p_grupo); $$;

create function public.guardar_ajustes_facturacion(p_datos jsonb)
returns void
language sql security invoker set search_path = ''
as $$ select privado.guardar_ajustes_facturacion(p_datos); $$;

create function public.control_facturacion(p_anio integer default null, p_mes integer default null)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.control_facturacion(p_anio, p_mes); $$;

create function public.documento_de_comprobante(p_comprobante_id bigint)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.documento_de_comprobante(p_comprobante_id); $$;

-- Solo para la función "facturar", con la llave de servicio.
create function public.facturacion_tomar(p_ids bigint[] default null, p_max integer default 5)
returns setof bigint
language sql security invoker set search_path = ''
as $$ select privado.tomar_documentos(p_ids, p_max); $$;

create function public.facturacion_datos(p_id bigint)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.datos_documento(p_id); $$;

create function public.facturacion_guardar(p_id bigint, p_resultado jsonb)
returns text
language sql security invoker set search_path = ''
as $$ select privado.guardar_resultado_documento(p_id, p_resultado); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function
  privado.elegir_destinatario_factura(bigint, text), privado.pedir_documento_soporte(bigint, date),
  privado.reintentar_documento(bigint), privado.marcar_documento_anulado(bigint, text),
  privado.pedir_factura_venta(text, bigint, bigint, uuid),
  privado.guardar_ajustes_facturacion(jsonb), privado.control_facturacion(integer, integer),
  privado.documento_de_comprobante(bigint)
to authenticated, service_role;
grant execute on function
  privado.tomar_documentos(bigint[], integer), privado.datos_documento(bigint),
  privado.guardar_resultado_documento(bigint, jsonb)
to service_role;

revoke all on function
  public.elegir_destinatario_factura(bigint, text), public.pedir_documento_soporte(bigint, date),
  public.reintentar_documento(bigint), public.marcar_documento_anulado(bigint, text),
  public.pedir_factura_venta(text, bigint, bigint, uuid),
  public.guardar_ajustes_facturacion(jsonb), public.control_facturacion(integer, integer),
  public.documento_de_comprobante(bigint)
from public, anon;
grant execute on function
  public.elegir_destinatario_factura(bigint, text), public.pedir_documento_soporte(bigint, date),
  public.reintentar_documento(bigint), public.marcar_documento_anulado(bigint, text),
  public.pedir_factura_venta(text, bigint, bigint, uuid),
  public.guardar_ajustes_facturacion(jsonb), public.control_facturacion(integer, integer),
  public.documento_de_comprobante(bigint)
to authenticated;

revoke all on function
  public.facturacion_tomar(bigint[], integer), public.facturacion_datos(bigint),
  public.facturacion_guardar(bigint, jsonb)
from public, anon, authenticated;
grant execute on function
  public.facturacion_tomar(bigint[], integer), public.facturacion_datos(bigint),
  public.facturacion_guardar(bigint, jsonb)
to service_role;

-- Solo lectura: se escribe únicamente por las funciones de arriba.
revoke all on public.ajustes_facturacion, public.documentos_electronicos from anon, authenticated;
grant all on public.ajustes_facturacion, public.documentos_electronicos to service_role;
grant select on public.ajustes_facturacion, public.documentos_electronicos to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.ajustes_facturacion enable row level security;
alter table public.documentos_electronicos enable row level security;

-- El equipo y quien ve la contabilidad; nunca el portal de mayoristas.
create policy "ajustes_facturacion: ver" on public.ajustes_facturacion for select to authenticated
  using ((select privado.es_personal()) or (select privado.ve_contabilidad()));
create policy "documentos_electronicos: ver" on public.documentos_electronicos for select to authenticated
  using ((select privado.es_personal()) or (select privado.ve_contabilidad()));
