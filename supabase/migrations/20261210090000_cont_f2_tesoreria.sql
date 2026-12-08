-- =============================================================================
-- Monet · MiniERP — Contabilidad, fase 2: caja y bancos
--
--  * Saldos y movimientos de la caja y del banco, tomados del mayor.
--  * Consignaciones y traslados entre caja y banco, con soporte.
--  * Conteo de caja (arqueo): la diferencia queda como sobrante o faltante.
--  * Cerrar una feria exige contar el efectivo cuando lo hubo.
--  * Alerta de efectivo guardado de más (días y fondo de caja, editables).
--
-- Aditiva: no cambia tablas ni comprobantes existentes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Guardas: lo que esta migración necesita encontrar
-- -----------------------------------------------------------------------------
-- El catálogo se puede reemplazar; las cuentas de sobrantes y faltantes deben existir.
insert into public.cuentas_contables (codigo, nombre, naturaleza, exige_tercero, cuenta_padre_id) values
  ('429505', 'Ingresos diversos', 'credito', false, (select id from public.cuentas_contables where codigo = '4')),
  ('539595', 'Faltantes de caja e inventario', 'debito', false, (select id from public.cuentas_contables where codigo = '5'))
on conflict (codigo) do nothing;

do $$
begin
  if exists (select 1 from public.cuentas_tesoreria group by cuenta_id having count(*) > 1) then
    raise exception 'Hay dos cajas o bancos con la misma cuenta contable. Dale a cada uno su propia cuenta (Contabilidad › Configuración › Caja y bancos) y vuelve a aplicar la migración.';
  end if;
end $$;

-- Cada caja o banco con su propia cuenta: así su saldo sale limpio del mayor.
drop index public.cuentas_tesoreria_cuenta_id_idx;
create unique index cuentas_tesoreria_cuenta_unica on public.cuentas_tesoreria (cuenta_id);

create function privado.validar_cuenta_tesoreria()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.cuentas_tesoreria t where t.cuenta_id = new.cuenta_id and t.id <> new.id) then
    raise exception 'Esa cuenta contable ya la usa otra caja o banco. Cada uno necesita su propia cuenta.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger validar_cuenta_tesoreria before insert or update of cuenta_id on public.cuentas_tesoreria
for each row execute function privado.validar_cuenta_tesoreria();

-- -----------------------------------------------------------------------------
-- Ajustes: cuándo avisar por efectivo guardado
-- -----------------------------------------------------------------------------
alter table public.ajustes_contables
  -- Días que el efectivo puede estar en caja antes de avisar.
  add column dias_max_efectivo smallint not null default 3 check (dias_max_efectivo between 1 and 60),
  -- Plata que siempre se deja en la caja (vueltas, gastos pequeños); no cuenta para el aviso.
  add column fondo_caja numeric(14, 2) not null default 0 check (fondo_caja >= 0);

-- -----------------------------------------------------------------------------
-- Tablas
-- -----------------------------------------------------------------------------
-- Plata que pasa de una caja o banco a otro (consignación, retiro).
create table public.traslados_tesoreria (
  id bigint generated always as identity primary key,
  fecha date not null default privado.hoy_bogota(),
  origen_id bigint not null references public.cuentas_tesoreria (id) on delete restrict,
  destino_id bigint not null references public.cuentas_tesoreria (id) on delete restrict,
  valor numeric(14, 2) not null check (valor > 0),
  nota text,
  soporte_path text,
  client_uuid uuid not null unique,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  check (origen_id <> destino_id)
);
create index traslados_tesoreria_fecha_idx on public.traslados_tesoreria (fecha);
create index traslados_tesoreria_origen_id_idx on public.traslados_tesoreria (origen_id);
create index traslados_tesoreria_destino_id_idx on public.traslados_tesoreria (destino_id);
create index traslados_tesoreria_creado_por_idx on public.traslados_tesoreria (creado_por);

-- Conteo de una caja. "esperado" es lo que debía haber; "base" es la plata con
-- la que se empezó una feria (no hace parte de lo vendido).
create table public.arqueos_caja (
  id bigint generated always as identity primary key,
  cuenta_tesoreria_id bigint not null references public.cuentas_tesoreria (id) on delete restrict,
  evento_id bigint references public.eventos (id) on delete restrict,
  fecha date not null default privado.hoy_bogota(),
  base numeric(14, 2) not null default 0 check (base >= 0),
  esperado numeric(14, 2) not null,
  contado numeric(14, 2) not null check (contado >= 0),
  diferencia numeric(14, 2) generated always as (contado - base - esperado) stored,
  nota text,
  client_uuid uuid not null unique,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now()
);
create unique index arqueos_caja_evento_unico on public.arqueos_caja (evento_id) where evento_id is not null;
create index arqueos_caja_cuenta_tesoreria_id_idx on public.arqueos_caja (cuenta_tesoreria_id);
create index arqueos_caja_fecha_idx on public.arqueos_caja (fecha);
create index arqueos_caja_creado_por_idx on public.arqueos_caja (creado_por);

create trigger bitacora_traslados_tesoreria after insert or update or delete on public.traslados_tesoreria for each row execute function privado.registrar_bitacora();
create trigger bitacora_arqueos_caja after insert or update or delete on public.arqueos_caja for each row execute function privado.registrar_bitacora();

-- -----------------------------------------------------------------------------
-- Hechos contables nuevos
-- -----------------------------------------------------------------------------
insert into public.tipos_comprobante (codigo, nombre) values
  ('TR', 'Traslado entre caja y bancos'),
  ('AJ', 'Ajuste de caja')
on conflict (codigo) do nothing;

insert into public.eventos_contables (codigo, nombre, descripcion, tipo_comprobante, orden) values
  ('traslado_tesoreria', 'Consignación o traslado', 'Pasar plata entre la caja y el banco.', 'TR', 70),
  ('sobrante_caja', 'Sobrante de caja', 'Al contar la caja hay más plata de la que debería.', 'AJ', 80),
  ('faltante_caja', 'Faltante de caja', 'Al contar la caja hay menos plata de la que debería.', 'AJ', 90);

insert into public.reglas_contables (evento, orden, lado, origen_cuenta, cuenta_id, importe, con_tercero) values
  ('traslado_tesoreria', 10, 'debito', 'tesoreria', null, 'entra', false),
  ('traslado_tesoreria', 20, 'credito', 'tesoreria', null, 'sale', false),
  ('sobrante_caja', 10, 'debito', 'tesoreria', null, 'total', false),
  ('sobrante_caja', 20, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '429505'), 'total', false),
  ('faltante_caja', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '539595'), 'total', false),
  ('faltante_caja', 20, 'credito', 'tesoreria', null, 'total', false);

-- -----------------------------------------------------------------------------
-- De registro a hecho contable
-- -----------------------------------------------------------------------------
create function privado.armar_traslado(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_t public.traslados_tesoreria;
  v_origen public.cuentas_tesoreria;
  v_destino public.cuentas_tesoreria;
begin
  select * into v_t from public.traslados_tesoreria where id = p_id;
  if not found then
    return null;
  end if;
  select * into v_origen from public.cuentas_tesoreria where id = v_t.origen_id;
  select * into v_destino from public.cuentas_tesoreria where id = v_t.destino_id;
  return jsonb_build_object(
    'evento', 'traslado_tesoreria', 'fecha', v_t.fecha, 'tercero_id', null,
    'descripcion',
      case when v_origen.tipo = 'caja' and v_destino.tipo <> 'caja' then 'Consignación de ' else 'Traslado de ' end
      || v_origen.nombre || ' a ' || v_destino.nombre
      || coalesce(' · ' || nullif(trim(v_t.nota), ''), ''),
    'importes', jsonb_build_array(
      jsonb_build_object('clave', 'entra', 'valor', v_t.valor, 'cuenta_tesoreria_id', v_t.destino_id),
      jsonb_build_object('clave', 'sale', 'valor', v_t.valor, 'cuenta_tesoreria_id', v_t.origen_id))
  );
end;
$$;

create function privado.armar_arqueo(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_a public.arqueos_caja;
  v_caja text;
  v_feria text;
begin
  select * into v_a from public.arqueos_caja where id = p_id;
  if not found or v_a.diferencia = 0 then
    return null;
  end if;
  select t.nombre into v_caja from public.cuentas_tesoreria t where t.id = v_a.cuenta_tesoreria_id;
  select e.nombre into v_feria from public.eventos e where e.id = v_a.evento_id;
  return jsonb_build_object(
    'evento', case when v_a.diferencia > 0 then 'sobrante_caja' else 'faltante_caja' end,
    'fecha', v_a.fecha, 'tercero_id', null,
    'descripcion',
      case when v_a.diferencia > 0 then 'Sobrante' else 'Faltante' end
      || case when v_feria is null then ' al contar ' || v_caja else ' al contar el efectivo de la feria «' || v_feria || '»' end,
    'importes', jsonb_build_array(jsonb_build_object(
      'clave', 'total', 'valor', abs(v_a.diferencia), 'cuenta_tesoreria_id', v_a.cuenta_tesoreria_id))
  );
end;
$$;

-- La función de la fase 1 queda como está, con otro nombre; la nueva reparte.
-- Cada fase que traiga una tabla nueva agrega aquí su rama.
alter function privado.armar_evento(text, text, bigint) rename to armar_evento_f1;

create function privado.armar_evento(p_evento text, p_tabla text, p_id bigint)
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
  end if;
  return privado.armar_evento_f1(p_evento, p_tabla, p_id);
end;
$$;

-- Todo lo que la operación ha registrado desde una fecha, en el orden en que
-- debe contabilizarse. Lo usa reiniciar_contabilidad; cada fase lo amplía.
create function privado.hechos_contables(p_fecha date)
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
  ) hechos
  where hechos.fecha >= p_fecha;
$$;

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
  select estado into v_estado from public.ajustes_contables for update;
  if v_estado = 'oficial' then
    raise exception 'La contabilidad ya es oficial; no se puede reiniciar.' using errcode = 'P0001';
  end if;

  truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
  delete from public.periodos_contables;
  update public.tipos_comprobante set ultimo_numero = 0;

  perform set_config('monet.contabilidad_interna', '1', true);
  update public.ajustes_contables
  set fecha_inicio_contable = p_fecha, estado = case when p_oficial then 'oficial' else 'practica' end;
  perform set_config('monet.contabilidad_interna', '', true);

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

-- -----------------------------------------------------------------------------
-- Disparadores de contabilización
-- -----------------------------------------------------------------------------
create function privado.cont_traslado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform privado.exigir_periodo_abierto('traslados_tesoreria', old.id);
    perform privado.encolar_contable('traslado_tesoreria', 'traslados_tesoreria', old.id, 'reversar', 'Traslado entre caja y bancos');
  else
    perform privado.encolar_contable('traslado_tesoreria', 'traslados_tesoreria', new.id, 'contabilizar', 'Traslado entre caja y bancos');
  end if;
  return null;
end;
$$;

create trigger zz_contabilidad after insert or delete on public.traslados_tesoreria
for each row execute function privado.cont_traslado();

create function privado.cont_arqueo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform privado.exigir_periodo_abierto('arqueos_caja', old.id);
    perform privado.encolar_contable(
      case when old.diferencia > 0 then 'sobrante_caja' else 'faltante_caja' end,
      'arqueos_caja', old.id, 'reversar', 'Conteo de caja');
  elsif new.diferencia <> 0 then
    perform privado.encolar_contable(
      case when new.diferencia > 0 then 'sobrante_caja' else 'faltante_caja' end,
      'arqueos_caja', new.id, 'contabilizar', 'Conteo de caja');
  end if;
  return null;
end;
$$;

create trigger zz_contabilidad after insert or delete on public.arqueos_caja
for each row execute function privado.cont_arqueo();

-- -----------------------------------------------------------------------------
-- Saldos y movimientos
-- -----------------------------------------------------------------------------
-- La caja la ve también quien registra las finanzas; el banco, solo quien ve la
-- contabilidad (administración, contador, asesora).
create function privado.ve_tesoreria(p_tipo text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select privado.ve_contabilidad() or (p_tipo = 'caja' and privado.tiene_permiso('finanzas'));
$$;

-- Saldo en libros de una caja o banco.
create function privado.saldo_tesoreria(p_cuenta_tesoreria_id bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(l.debito - l.credito), 0)
  from public.cuentas_tesoreria t
  join public.comprobante_lineas l on l.cuenta_id = t.cuenta_id
  where t.id = p_cuenta_tesoreria_id;
$$;

-- saldo_corte: lo que había antes del corte (hoy menos los días permitidos).
-- salidas_despues_corte: lo que ha salido desde entonces. Con eso la app calcula
-- cuánta plata lleva guardada más días de los permitidos.
create function privado.saldos_tesoreria()
returns table (
  id bigint, nombre text, tipo text, activo boolean,
  saldo numeric, saldo_corte numeric, salidas_despues_corte numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_corte date;
begin
  if not (privado.ve_contabilidad() or privado.tiene_permiso('finanzas')) then
    raise exception 'No tienes acceso a caja y bancos.' using errcode = '42501';
  end if;
  v_corte := privado.hoy_bogota() - coalesce((select a.dias_max_efectivo from public.ajustes_contables a), 3);

  return query
  select t.id, t.nombre, t.tipo, t.activo,
         coalesce(s.saldo, 0), coalesce(s.saldo_corte, 0), coalesce(s.salidas, 0)
  from public.cuentas_tesoreria t
  left join lateral (
    select sum(l.debito - l.credito) as saldo,
           sum(l.debito - l.credito) filter (where k.fecha < v_corte) as saldo_corte,
           sum(l.credito) filter (where k.fecha >= v_corte) as salidas
    from public.comprobante_lineas l join public.comprobantes k on k.id = l.comprobante_id
    where l.cuenta_id = t.cuenta_id
  ) s on true
  where privado.ve_tesoreria(t.tipo)
  order by t.orden, t.nombre;
end;
$$;

-- Movimientos de una caja o banco en un rango, con saldo corrido. La primera
-- fila es el saldo anterior. Las ventas de una feria se juntan por día.
create function privado.movimientos_tesoreria(p_cuenta_tesoreria_id bigint, p_desde date, p_hasta date)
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
           case when g.feria_id is not null then 'eventos' else g.origen_tabla end,
           case when g.feria_id is not null then g.feria_id else g.origen_id end,
           g.comprobante_id,
           case when g.feria_id is null then g.comprobante end,
           case
             when g.feria_id is not null then v_ferias
             when g.origen_tabla = 'movimientos_financieros' then
               v_admin or (v_finanzas and exists (
                 select 1 from public.movimientos_financieros m where m.id = g.origen_id and m.creado_por = v_uid))
             when g.origen_tabla in ('traslados_tesoreria', 'arqueos_caja') then true
             else false
           end
    from grupos g
  ) y
  order by y.bloque, y.fecha, y.orden;
end;
$$;

-- -----------------------------------------------------------------------------
-- Consignaciones y traslados
-- -----------------------------------------------------------------------------
create function privado.registrar_traslado(
  p_origen_id bigint, p_destino_id bigint, p_valor numeric, p_fecha date, p_nota text, p_client_uuid uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_origen public.cuentas_tesoreria;
  v_destino public.cuentas_tesoreria;
  v_fecha date := coalesce(p_fecha, privado.hoy_bogota());
  v_id bigint;
  v_motivo text;
  v_todo boolean := privado.es_admin() or privado.tiene_permiso('contabilidad');
begin
  if not (v_todo or privado.tiene_permiso('finanzas')) then
    raise exception 'No tienes permiso para mover plata entre la caja y el banco.' using errcode = '42501';
  end if;
  if p_client_uuid is null then
    raise exception 'Falta el identificador del registro.' using errcode = 'P0001';
  end if;
  select t.id into v_id from public.traslados_tesoreria t where t.client_uuid = p_client_uuid;
  if found then
    return v_id;
  end if;

  if p_valor is null or p_valor <= 0 then
    raise exception 'Escribe el valor.' using errcode = 'P0001';
  end if;
  select * into v_origen from public.cuentas_tesoreria where id = p_origen_id and activo;
  if not found then
    raise exception 'Elige de dónde sale la plata.' using errcode = 'P0001';
  end if;
  select * into v_destino from public.cuentas_tesoreria where id = p_destino_id and activo;
  if not found then
    raise exception 'Elige a dónde entra la plata.' using errcode = 'P0001';
  end if;
  if p_origen_id = p_destino_id then
    raise exception 'La plata debe salir de un lado y entrar a otro distinto.' using errcode = 'P0001';
  end if;
  if not v_todo and v_origen.tipo <> 'caja' then
    raise exception 'Solo puedes registrar plata que sale de la caja. Los retiros del banco los registra la administración.'
      using errcode = 'P0001';
  end if;
  if v_fecha > privado.hoy_bogota() then
    raise exception 'La fecha no puede ser futura.' using errcode = 'P0001';
  end if;
  if v_fecha < (select fecha_inicio_contable from public.ajustes_contables) then
    raise exception 'La fecha es anterior al inicio de la contabilidad.' using errcode = 'P0001';
  end if;

  insert into public.traslados_tesoreria (fecha, origen_id, destino_id, valor, nota, client_uuid)
  values (v_fecha, p_origen_id, p_destino_id, p_valor, nullif(trim(p_nota), ''), p_client_uuid)
  on conflict (client_uuid) do nothing
  returning id into v_id;
  if v_id is null then
    select t.id into v_id from public.traslados_tesoreria t where t.client_uuid = p_client_uuid;
    return v_id;
  end if;

  -- Un traslado sin comprobante dejaría los saldos mal: o entra completo o no entra.
  if privado.comprobante_vigente('traslados_tesoreria', v_id) is null then
    select c.motivo into v_motivo from public.cola_contable c
    where c.origen_tabla = 'traslados_tesoreria' and c.origen_id = v_id order by c.id desc limit 1;
    raise exception '%', coalesce(v_motivo, 'No se pudo contabilizar el traslado.') using errcode = 'P0001';
  end if;
  return v_id;
end;
$$;

create function privado.adjuntar_soporte_traslado(p_id bigint, p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_autor uuid;
begin
  select t.creado_por into v_autor from public.traslados_tesoreria t where t.id = p_id;
  if not found then
    raise exception 'El traslado no existe.' using errcode = 'P0001';
  end if;
  if not (privado.es_admin() or (v_autor = (select auth.uid()) and privado.tiene_permiso('finanzas'))) then
    raise exception 'Solo quien registró el traslado o la administración puede adjuntar el soporte.' using errcode = '42501';
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> (select auth.uid())::text then
    raise exception 'El soporte debe estar en tu carpeta.' using errcode = 'P0001';
  end if;
  update public.traslados_tesoreria set soporte_path = p_path where id = p_id;
end;
$$;

create function privado.anular_traslado(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (privado.es_admin() or privado.tiene_permiso('contabilidad')) then
    raise exception 'Solo la administración puede anular un traslado.' using errcode = '42501';
  end if;
  delete from public.traslados_tesoreria where id = p_id;
  if not found then
    raise exception 'El traslado no existe.' using errcode = 'P0001';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Conteo de caja
-- -----------------------------------------------------------------------------
create function privado.registrar_arqueo(p_cuenta_tesoreria_id bigint, p_contado numeric, p_nota text, p_client_uuid uuid)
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
  if exists (select 1 from public.cola_contable where estado in ('pendiente', 'error')) then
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
-- Efectivo de una feria y cierre con conteo
-- -----------------------------------------------------------------------------
-- A qué caja o banco entra un pago, igual que lo resuelve la contabilidad:
-- sin método de pago va a la caja por defecto; con método, a la suya (o a ninguna).
create function privado.tesoreria_de_pago(p_metodo_pago_id bigint)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_metodo_pago_id is null then (select a.cuenta_tesoreria_defecto_id from public.ajustes_contables a)
    else (select m.cuenta_tesoreria_id from public.metodos_pago m where m.id = p_metodo_pago_id)
  end;
$$;

-- La caja donde se guarda el efectivo de las ferias.
create function privado.caja_de_ferias()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select t.id from public.ajustes_contables a
     join public.cuentas_tesoreria t on t.id = a.cuenta_tesoreria_defecto_id and t.tipo = 'caja'),
    (select t.id from public.cuentas_tesoreria t where t.tipo = 'caja' and t.activo order by t.orden, t.id limit 1));
$$;

-- Efectivo que debería haber por una feria: lo vendido en efectivo menos los
-- gastos pagados en efectivo. Se calcula sobre los registros, no sobre los
-- libros, para incluir lo que aún esté por contabilizar.
create function privado.efectivo_evento(p_evento_id bigint)
returns table (cuenta_tesoreria_id bigint, ventas numeric, gastos numeric, esperado numeric, hubo boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select c.caja, v.total, g.total, v.total - g.total, (v.cuantos + g.cuantos) > 0
  from (select privado.caja_de_ferias() as caja) c
  cross join lateral (
    select coalesce(sum(ev.total), 0) as total, count(*) as cuantos
    from public.evento_ventas ev
    where ev.evento_id = p_evento_id and ev.total > 0 and privado.tesoreria_de_pago(ev.metodo_pago_id) = c.caja
  ) v
  cross join lateral (
    select coalesce(sum(m.valor), 0) as total, count(*) as cuantos
    from public.movimientos_financieros m
    where m.evento_id = p_evento_id and m.tipo = 'gasto' and privado.tesoreria_de_pago(m.metodo_pago_id) = c.caja
  ) g;
$$;

create function privado.consultar_efectivo_evento(p_evento_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_e record;
begin
  if not privado.tiene_permiso('ferias') then
    raise exception 'No tienes acceso a las ferias.' using errcode = '42501';
  end if;
  select * into v_e from privado.efectivo_evento(p_evento_id);
  return jsonb_build_object(
    'cuenta_tesoreria_id', v_e.cuenta_tesoreria_id, 'ventas', v_e.ventas, 'gastos', v_e.gastos,
    'esperado', v_e.esperado, 'hubo', v_e.hubo);
end;
$$;

-- Cerrar una feria. Si hubo efectivo, exige el conteo y deja la diferencia.
-- p_esperado es lo que la persona vio en pantalla: si mientras contaba llegaron
-- ventas, se le pide volver a contar.
create function privado.cerrar_evento(
  p_evento_id bigint, p_contado numeric, p_base numeric, p_nota text, p_esperado numeric, p_client_uuid uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado text;
  v_e record;
  v_a public.arqueos_caja;
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración puede cerrar una feria.' using errcode = '42501';
  end if;
  select e.estado into v_estado from public.eventos e where e.id = p_evento_id for update;
  if not found then
    raise exception 'La feria no existe.' using errcode = 'P0001';
  end if;

  select * into v_a from public.arqueos_caja a where a.evento_id = p_evento_id;
  if v_estado <> 'cerrado' and not found then
    select * into v_e from privado.efectivo_evento(p_evento_id);
    if v_e.hubo then
      if v_e.cuenta_tesoreria_id is null then
        raise exception 'No hay una caja definida para el efectivo (Contabilidad › Configuración › Caja y bancos).' using errcode = 'P0001';
      end if;
      if p_contado is null or p_contado < 0 then
        raise exception 'Esta feria tuvo efectivo. Cuenta la plata para poder cerrarla.' using errcode = 'P0001';
      end if;
      if coalesce(p_base, 0) < 0 then
        raise exception 'La base no puede ser negativa.' using errcode = 'P0001';
      end if;
      if p_esperado is not null and p_esperado <> v_e.esperado then
        raise exception 'Llegaron ventas o gastos mientras contabas. Revisa el valor y vuelve a contar.' using errcode = 'P0001';
      end if;
      insert into public.arqueos_caja (cuenta_tesoreria_id, evento_id, base, esperado, contado, nota, client_uuid)
      values (v_e.cuenta_tesoreria_id, p_evento_id, coalesce(p_base, 0), v_e.esperado, p_contado,
              nullif(trim(p_nota), ''), coalesce(p_client_uuid, gen_random_uuid()))
      returning * into v_a;
    end if;
  end if;

  if v_estado <> 'cerrado' then
    update public.eventos set estado = 'cerrado' where id = p_evento_id;
  end if;
  return jsonb_build_object(
    'arqueo_id', v_a.id, 'esperado', v_a.esperado, 'contado', v_a.contado, 'base', v_a.base, 'diferencia', v_a.diferencia);
end;
$$;

-- Nadie cierra una feria con efectivo sin contarlo, ni siquiera cambiando el
-- estado directamente.
create function privado.validar_cierre_evento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.estado = 'cerrado' and old.estado <> 'cerrado'
     and (select e.hubo from privado.efectivo_evento(new.id) e)
     and not exists (select 1 from public.arqueos_caja a where a.evento_id = new.id) then
    raise exception 'Esta feria tuvo efectivo. Cuenta la plata para poder cerrarla.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger validar_cierre_evento before update of estado on public.eventos
for each row execute function privado.validar_cierre_evento();

-- Al reabrir una feria su conteo deja de valer: se borra y se reversa el ajuste.
create function privado.deshacer_arqueo_evento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.estado = 'cerrado' and new.estado <> 'cerrado' then
    if exists (
      select 1 from public.arqueos_caja a
      join public.comprobantes c on c.id = privado.comprobante_vigente('arqueos_caja', a.id)
      join public.periodos_contables p on p.id = c.periodo_id
      where a.evento_id = new.id and p.estado = 'cerrado'
    ) then
      raise exception 'No se puede reabrir la feria: su conteo de efectivo ya está en un mes cerrado en contabilidad.'
        using errcode = 'P0001';
    end if;
    delete from public.arqueos_caja where evento_id = new.id;
  end if;
  return null;
end;
$$;

create trigger zz_deshacer_arqueo after update of estado on public.eventos
for each row execute function privado.deshacer_arqueo_evento();

-- -----------------------------------------------------------------------------
-- Funciones expuestas (SECURITY INVOKER; el permiso se verifica adentro)
-- -----------------------------------------------------------------------------
create function public.saldos_tesoreria()
returns table (
  id bigint, nombre text, tipo text, activo boolean,
  saldo numeric, saldo_corte numeric, salidas_despues_corte numeric
)
language sql stable security invoker set search_path = ''
as $$ select * from privado.saldos_tesoreria(); $$;

create function public.movimientos_tesoreria(p_cuenta_tesoreria_id bigint, p_desde date, p_hasta date)
returns table (
  fecha date, descripcion text, entra numeric, sale numeric, saldo numeric,
  origen_tabla text, origen_id bigint, comprobante_id bigint, comprobante text, puede_abrir boolean
)
language sql stable security invoker set search_path = ''
as $$ select * from privado.movimientos_tesoreria(p_cuenta_tesoreria_id, p_desde, p_hasta); $$;

create function public.registrar_traslado(
  p_origen_id bigint, p_destino_id bigint, p_valor numeric, p_fecha date default null,
  p_nota text default null, p_client_uuid uuid default null
)
returns bigint language sql security invoker set search_path = ''
as $$ select privado.registrar_traslado(p_origen_id, p_destino_id, p_valor, p_fecha, p_nota, p_client_uuid); $$;

create function public.adjuntar_soporte_traslado(p_id bigint, p_path text)
returns void language sql security invoker set search_path = ''
as $$ select privado.adjuntar_soporte_traslado(p_id, p_path); $$;

create function public.anular_traslado(p_id bigint)
returns void language sql security invoker set search_path = ''
as $$ select privado.anular_traslado(p_id); $$;

create function public.registrar_arqueo(
  p_cuenta_tesoreria_id bigint, p_contado numeric, p_nota text default null, p_client_uuid uuid default null
)
returns jsonb language sql security invoker set search_path = ''
as $$ select privado.registrar_arqueo(p_cuenta_tesoreria_id, p_contado, p_nota, p_client_uuid); $$;

create function public.efectivo_evento(p_evento_id bigint)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select privado.consultar_efectivo_evento(p_evento_id); $$;

create function public.cerrar_evento(
  p_evento_id bigint, p_contado numeric default null, p_base numeric default 0, p_nota text default null,
  p_esperado numeric default null, p_client_uuid uuid default null
)
returns jsonb language sql security invoker set search_path = ''
as $$ select privado.cerrar_evento(p_evento_id, p_contado, p_base, p_nota, p_esperado, p_client_uuid); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function
  privado.ve_tesoreria(text), privado.saldos_tesoreria(), privado.movimientos_tesoreria(bigint, date, date),
  privado.registrar_traslado(bigint, bigint, numeric, date, text, uuid),
  privado.adjuntar_soporte_traslado(bigint, text), privado.anular_traslado(bigint),
  privado.registrar_arqueo(bigint, numeric, text, uuid), privado.consultar_efectivo_evento(bigint),
  privado.cerrar_evento(bigint, numeric, numeric, text, numeric, uuid)
to authenticated, service_role;

revoke all on function
  public.saldos_tesoreria(), public.movimientos_tesoreria(bigint, date, date),
  public.registrar_traslado(bigint, bigint, numeric, date, text, uuid),
  public.adjuntar_soporte_traslado(bigint, text), public.anular_traslado(bigint),
  public.registrar_arqueo(bigint, numeric, text, uuid), public.efectivo_evento(bigint),
  public.cerrar_evento(bigint, numeric, numeric, text, numeric, uuid)
from public, anon;
grant execute on function
  public.saldos_tesoreria(), public.movimientos_tesoreria(bigint, date, date),
  public.registrar_traslado(bigint, bigint, numeric, date, text, uuid),
  public.adjuntar_soporte_traslado(bigint, text), public.anular_traslado(bigint),
  public.registrar_arqueo(bigint, numeric, text, uuid), public.efectivo_evento(bigint),
  public.cerrar_evento(bigint, numeric, numeric, text, numeric, uuid)
to authenticated;

-- Solo lectura: se escribe únicamente por las funciones de arriba.
revoke all on public.traslados_tesoreria, public.arqueos_caja from anon, authenticated;
grant all on public.traslados_tesoreria, public.arqueos_caja to service_role;
grant select on public.traslados_tesoreria, public.arqueos_caja to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.traslados_tesoreria enable row level security;
alter table public.arqueos_caja enable row level security;

create policy "traslados_tesoreria: ver" on public.traslados_tesoreria for select to authenticated
  using ((select privado.ve_contabilidad()) or (select privado.tiene_permiso('finanzas')));

-- El conteo de una feria lo ve quien atiende ferias; el de la caja, quien lleva las finanzas.
create policy "arqueos_caja: ver" on public.arqueos_caja for select to authenticated
  using (
    (select privado.ve_contabilidad())
    or (select privado.tiene_permiso('finanzas'))
    or (evento_id is not null and (select privado.tiene_permiso('ferias')))
  );

-- Quien lleva la contabilidad puede abrir los soportes (fotos y PDF).
create policy "comprobantes: ver contabilidad"
on storage.objects for select to authenticated
using (bucket_id = 'comprobantes' and (select privado.ve_contabilidad()));
