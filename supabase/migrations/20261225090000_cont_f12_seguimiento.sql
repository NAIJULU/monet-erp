-- =============================================================================
-- Contabilidad, fase 12: práctica con seguimiento diario y preparación del
-- arranque (docs/PLAN-CONTABILIDAD.md, fase 12).
--
--   · seguimiento_dias(desde, hasta): qué se registró cada día (ventas, cobros,
--     gastos, compras, producción, mermas, conteos y arqueos) y si alguien lo
--     revisó. marcar_dia() lo marca «revisado» o «sin movimiento».
--   · registrar_toma_fisica(fecha, líneas): el conteo de todo el inventario de
--     una vez. Cada diferencia es un ajuste por conteo, como los de siempre.
--   · lista_arranque(fecha): lo que conviene tener listo antes de iniciar la
--     contabilidad oficial. La app revisa unas cosas sola; otras las marca la
--     administración (marcar_arranque).
--
-- Aditiva: tablas nuevas, una columna nueva y funciones nuevas.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Tablas
-- -----------------------------------------------------------------------------

-- La marca de la administración sobre un día. Sin fila, el día no se ha revisado.
create table public.seguimiento_dias (
  fecha date primary key,
  estado text not null check (estado in ('revisado', 'sin_movimiento')),
  nota text check (nota is null or length(nota) <= 500),
  marcado_por uuid default auth.uid(),
  marcado_en timestamptz not null default now()
);

-- Un conteo completo del inventario. Sus ajustes llevan toma_id.
create table public.tomas_fisicas (
  id bigint generated always as identity primary key,
  fecha date not null,
  items_contados integer not null check (items_contados > 0),
  ajustes integer not null check (ajustes >= 0),
  client_uuid uuid unique,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now()
);
create index tomas_fisicas_fecha_idx on public.tomas_fisicas (fecha);
create index tomas_fisicas_creado_por_idx on public.tomas_fisicas (creado_por);

alter table public.movimientos_inventario
  add column toma_id bigint references public.tomas_fisicas (id) on delete restrict;
create index movimientos_inventario_toma_id_idx on public.movimientos_inventario (toma_id);

-- Lo que la administración da por hecho en la lista de arranque.
create table public.arranque_marcas (
  clave text primary key check (clave in ('catalogo', 'regimen', 'usuarios', 'apertura')),
  marcado_por uuid default auth.uid(),
  marcado_en timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Seguimiento diario
-- -----------------------------------------------------------------------------
create function privado.seguimiento_dias(p_desde date, p_hasta date)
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
$$;

-- p_estado nulo quita la marca.
create function privado.marcar_dia(p_fecha date, p_estado text, p_nota text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración marca los días revisados.' using errcode = '42501';
  end if;
  if p_fecha is null or p_fecha > privado.hoy_bogota() then
    raise exception 'No se puede marcar un día que no ha llegado.' using errcode = '22023';
  end if;
  if p_estado is null then
    delete from public.seguimiento_dias where fecha = p_fecha;
    return;
  end if;
  if p_estado not in ('revisado', 'sin_movimiento') then
    raise exception 'Estado de día desconocido: %', p_estado using errcode = '22023';
  end if;
  insert into public.seguimiento_dias (fecha, estado, nota)
  values (p_fecha, p_estado, nullif(trim(coalesce(p_nota, '')), ''))
  on conflict (fecha) do update
    set estado = excluded.estado, nota = excluded.nota, marcado_por = auth.uid(), marcado_en = now();
end;
$$;

-- -----------------------------------------------------------------------------
-- Conteo de todo el inventario
-- -----------------------------------------------------------------------------
-- p_lineas: [{insumo_id | presentacion_id, contado}] con lo contado en la
-- unidad base. Lo que no se contó no viene. Cada diferencia con lo que dice el
-- sistema es un ajuste «Conteo físico completo»; si no hay diferencia, no se
-- escribe nada para ese ítem. Todo o nada.
create function privado.registrar_toma_fisica(p_fecha date, p_lineas jsonb, p_client_uuid uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_toma bigint;
  v_linea jsonb;
  v_insumo bigint;
  v_presentacion bigint;
  v_contado numeric;
  v_existencia numeric;
  v_ajustes integer := 0;
  v_vistos text[] := '{}';
  v_clave text;
begin
  if not privado.tiene_permiso('inventario') then
    raise exception 'No tienes permiso para contar el inventario.' using errcode = '42501';
  end if;
  if p_fecha is null or p_fecha > privado.hoy_bogota() then
    raise exception 'La fecha del conteo no puede ser futura.' using errcode = '22023';
  end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then
    raise exception 'Escribe lo que contaste de al menos un producto.' using errcode = '22023';
  end if;

  if p_client_uuid is not null then
    select t.id into v_toma from public.tomas_fisicas t where t.client_uuid = p_client_uuid;
    if found then
      return jsonb_build_object('toma_id', v_toma,
        'ajustes', (select t.ajustes from public.tomas_fisicas t where t.id = v_toma), 'repetido', true);
    end if;
  end if;

  insert into public.tomas_fisicas (fecha, items_contados, ajustes, client_uuid)
  values (p_fecha, jsonb_array_length(p_lineas), 0, p_client_uuid)
  returning id into v_toma;

  for v_linea in select * from jsonb_array_elements(p_lineas) loop
    v_insumo := (v_linea ->> 'insumo_id')::bigint;
    v_presentacion := (v_linea ->> 'presentacion_id')::bigint;
    v_contado := (v_linea ->> 'contado')::numeric;
    if num_nonnulls(v_insumo, v_presentacion) <> 1 then
      raise exception 'Cada renglón del conteo es de un insumo o de un producto.' using errcode = '22023';
    end if;
    if v_contado is null or v_contado < 0 then
      raise exception 'Lo contado no puede ser negativo.' using errcode = '22023';
    end if;
    v_clave := case when v_insumo is not null then 'i' || v_insumo else 'p' || v_presentacion end;
    if v_clave = any (v_vistos) then
      raise exception 'Un producto aparece dos veces en el conteo.' using errcode = '22023';
    end if;
    v_vistos := v_vistos || v_clave;

    if v_insumo is not null then
      if not exists (select 1 from public.insumos i where i.id = v_insumo and i.activo and i.tipo <> 'proceso') then
        raise exception 'Ese insumo no existe o no se lleva en inventario.' using errcode = '22023';
      end if;
      select coalesce(sum(m.cantidad), 0) into v_existencia from public.movimientos_inventario m where m.insumo_id = v_insumo;
    else
      if not exists (select 1 from public.presentaciones r where r.id = v_presentacion and r.activo) then
        raise exception 'Ese producto no existe o no está activo.' using errcode = '22023';
      end if;
      select coalesce(sum(m.cantidad), 0) into v_existencia from public.movimientos_inventario m where m.presentacion_id = v_presentacion;
    end if;

    if round(v_contado - v_existencia, 4) <> 0 then
      insert into public.movimientos_inventario (tipo, fecha, insumo_id, presentacion_id, cantidad, motivo, toma_id)
      values ('ajuste', p_fecha, v_insumo, v_presentacion, round(v_contado - v_existencia, 4), 'Conteo físico completo', v_toma);
      v_ajustes := v_ajustes + 1;
    end if;
  end loop;

  update public.tomas_fisicas set ajustes = v_ajustes where id = v_toma;
  return jsonb_build_object('toma_id', v_toma, 'ajustes', v_ajustes, 'repetido', false);
end;
$$;

-- -----------------------------------------------------------------------------
-- Lista de arranque
-- -----------------------------------------------------------------------------
-- Cada punto: clave, hecho, si lo marca la administración y un número de
-- apoyo (cuántos faltan). Los textos los pone la app (src/lib/seguimiento.ts).
create function privado.lista_arranque(p_fecha date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_fecha date := coalesce(p_fecha, privado.hoy_bogota());
  v_sin_impuesto integer;
  v_reglas integer;
  v_renglones integer;
  v_cola integer;
  v_items jsonb;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;

  v_sin_impuesto := (privado.impuestos_por_producto() ->> 'pendientes')::integer;
  select count(*) into v_reglas from public.reglas_contables r where r.activo and r.por_confirmar;
  -- Cuentas con movimiento que saldrían en «Otros» en los estados financieros.
  select count(*) into v_renglones
  from public.cuentas_contables c
  left join privado.rubros_de_cuentas() m on m.cuenta_id = c.id
  left join public.rubros_ef r on r.id = m.rubro_id
  where c.activo and c.acepta_movimiento and c.clase <= 7
    and (r.id is null or r.codigo in ('otros_activos', 'otros_pasivos', 'otro_patrimonio'))
    and exists (select 1 from public.comprobante_lineas l where l.cuenta_id = c.id);
  select count(*) into v_cola from public.cola_contable q where q.estado in ('pendiente', 'error');

  v_items := jsonb_build_array(
    jsonb_build_object('clave', 'nit', 'manual', false,
      'hecho', exists (select 1 from public.ajustes_negocio n where length(trim(coalesce(n.nit, ''))) > 0)),
    jsonb_build_object('clave', 'marco', 'manual', false,
      'hecho', exists (select 1 from public.ajustes_contables a where a.marco_contable <> 'por_definir')),
    jsonb_build_object('clave', 'uvt', 'manual', false, 'anio', extract(year from v_fecha)::integer,
      'hecho', exists (select 1 from public.uvt u where u.anio = extract(year from v_fecha) and u.confirmado)),
    jsonb_build_object('clave', 'renta', 'manual', false,
      'hecho', exists (select 1 from public.ajustes_tributarios t where t.tarifa_renta_confirmada)),
    jsonb_build_object('clave', 'iva_descontable', 'manual', false,
      'hecho', exists (select 1 from public.ajustes_tributarios t where t.iva_descontable <> 'por_definir')),
    jsonb_build_object('clave', 'impuestos_productos', 'manual', false, 'faltan', v_sin_impuesto, 'hecho', v_sin_impuesto = 0),
    jsonb_build_object('clave', 'reglas', 'manual', false, 'faltan', v_reglas, 'hecho', v_reglas = 0),
    jsonb_build_object('clave', 'renglones', 'manual', false, 'faltan', v_renglones, 'hecho', v_renglones = 0),
    jsonb_build_object('clave', 'por_contabilizar', 'manual', false, 'faltan', v_cola, 'hecho', v_cola = 0),
    jsonb_build_object('clave', 'conteo', 'manual', false,
      'hecho', exists (select 1 from public.tomas_fisicas t where t.fecha between v_fecha - 3 and v_fecha))
  ) || (
    select jsonb_agg(jsonb_build_object('clave', c.clave, 'manual', true, 'hecho', m.clave is not null,
      'en', m.marcado_en) order by c.orden)
    from (values ('catalogo', 1), ('regimen', 2), ('usuarios', 3), ('apertura', 4)) as c (clave, orden)
    left join public.arranque_marcas m on m.clave = c.clave
  );

  return jsonb_build_object(
    'fecha', v_fecha,
    'estado', (select a.estado from public.ajustes_contables a),
    'items', v_items,
    'faltan', (select count(*) from jsonb_array_elements(v_items) x where not (x ->> 'hecho')::boolean),
    -- Asientos hechos a mano (apertura, notas, aportes) que se borran al iniciar la oficial.
    'manuales', (select count(*) from public.comprobantes k where k.origen_tabla is null and k.reversa_de is null)
  );
end;
$$;

create function privado.marcar_arranque(p_clave text, p_hecho boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración marca la lista de arranque.' using errcode = '42501';
  end if;
  if p_clave is null or p_clave not in ('catalogo', 'regimen', 'usuarios', 'apertura') then
    raise exception 'Ese punto de la lista no se marca a mano.' using errcode = '22023';
  end if;
  if coalesce(p_hecho, false) then
    insert into public.arranque_marcas (clave) values (p_clave)
    on conflict (clave) do update set marcado_por = auth.uid(), marcado_en = now();
  else
    delete from public.arranque_marcas where clave = p_clave;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Envoltorios públicos
-- -----------------------------------------------------------------------------
create function public.seguimiento_dias(p_desde date, p_hasta date)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.seguimiento_dias(p_desde, p_hasta); $$;

create function public.marcar_dia(p_fecha date, p_estado text default null, p_nota text default null)
returns void
language sql security invoker set search_path = ''
as $$ select privado.marcar_dia(p_fecha, p_estado, p_nota); $$;

create function public.registrar_toma_fisica(p_fecha date, p_lineas jsonb, p_client_uuid uuid default null)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.registrar_toma_fisica(p_fecha, p_lineas, p_client_uuid); $$;

create function public.lista_arranque(p_fecha date default null)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.lista_arranque(p_fecha); $$;

create function public.marcar_arranque(p_clave text, p_hecho boolean)
returns void
language sql security invoker set search_path = ''
as $$ select privado.marcar_arranque(p_clave, p_hecho); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on function
  privado.seguimiento_dias(date, date), privado.marcar_dia(date, text, text),
  privado.registrar_toma_fisica(date, jsonb, uuid), privado.lista_arranque(date),
  privado.marcar_arranque(text, boolean)
from public, anon;
grant execute on function
  privado.seguimiento_dias(date, date), privado.marcar_dia(date, text, text),
  privado.registrar_toma_fisica(date, jsonb, uuid), privado.lista_arranque(date),
  privado.marcar_arranque(text, boolean)
to authenticated;

revoke all on function
  public.seguimiento_dias(date, date), public.marcar_dia(date, text, text),
  public.registrar_toma_fisica(date, jsonb, uuid), public.lista_arranque(date),
  public.marcar_arranque(text, boolean)
from public, anon;
grant execute on function
  public.seguimiento_dias(date, date), public.marcar_dia(date, text, text),
  public.registrar_toma_fisica(date, jsonb, uuid), public.lista_arranque(date),
  public.marcar_arranque(text, boolean)
to authenticated;

-- Las tablas solo se leen; se escriben por las funciones de arriba.
revoke all on public.seguimiento_dias, public.tomas_fisicas, public.arranque_marcas from anon, authenticated;
grant select on public.seguimiento_dias, public.tomas_fisicas, public.arranque_marcas to authenticated;

-- Un ajuste con toma_id solo lo escribe registrar_toma_fisica.
drop policy "mov_inventario: registrar" on public.movimientos_inventario;
create policy "mov_inventario: registrar" on public.movimientos_inventario for insert to authenticated
  with check (
    (select privado.tiene_permiso('inventario'))
    and (tipo in ('ajuste', 'merma') or (tipo = 'entrada' and (select privado.es_admin())))
    and num_nonnulls(produccion_id, pedido_id, compra_id, evento_venta_id, toma_id) = 0
  );

alter table public.seguimiento_dias enable row level security;
alter table public.tomas_fisicas enable row level security;
alter table public.arranque_marcas enable row level security;

create policy "seguimiento_dias: ver" on public.seguimiento_dias for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "tomas_fisicas: ver" on public.tomas_fisicas for select to authenticated
  using ((select privado.es_personal()) or (select privado.ve_contabilidad()));
create policy "arranque_marcas: ver" on public.arranque_marcas for select to authenticated
  using ((select privado.ve_contabilidad()));
