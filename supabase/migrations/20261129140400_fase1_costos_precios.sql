-- =============================================================================
-- Monet · MiniERP — Fase 1: recetas, costos y reglas de precio
-- =============================================================================

-- Una línea puede costearse también como cantidad × costo del insumo.
alter table public.receta_lineas drop constraint if exists receta_lineas_base_valor_check;
alter table public.receta_lineas
  add constraint receta_lineas_base_valor_check
  check (base_valor in ('por_helado', 'por_lote', 'desde_insumo', 'pendiente'));

comment on column public.receta_lineas.cantidad is
  'Cantidad del insumo por TANDA de la receta (ver recetas.rendimiento_cantidad). Si la receta rinde 1, es por unidad.';
comment on column public.receta_lineas.base_valor is
  'Cómo se interpreta el costo: por_helado (valor_registrado por unidad), por_lote (valor_registrado por tanda), '
  'desde_insumo (cantidad × costo del insumo) o pendiente (no se usa en cálculos).';

-- Las condiciones semanales se verifican a mano: nunca se aplican solas en un pedido.
alter table public.reglas_precio
  add constraint reglas_precio_semanal_manual check (periodo <> 'semanal' or not aplica_automaticamente);

-- -----------------------------------------------------------------------------
-- Crear producto con su presentación y receta en una sola operación.
-- -----------------------------------------------------------------------------
create or replace function public.crear_producto(
  p_nombre text,
  p_descripcion text default null,
  p_presentacion text default 'Unidad'
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_producto_id bigint;
  v_presentacion_id bigint;
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración puede crear productos.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_nombre, ''))) = 0 then
    raise exception 'Escribe el nombre del producto.' using errcode = 'P0001';
  end if;

  insert into public.productos (nombre, descripcion)
  values (trim(p_nombre), nullif(trim(p_descripcion), ''))
  returning id into v_producto_id;

  insert into public.presentaciones (producto_id, nombre)
  values (v_producto_id, coalesce(nullif(trim(p_presentacion), ''), 'Unidad'))
  returning id into v_presentacion_id;

  insert into public.recetas (presentacion_id) values (v_presentacion_id);
  return v_presentacion_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Confirmar qué representan los valores pendientes de una receta.
-- Los valores aproximados siguen marcados como aproximados.
-- -----------------------------------------------------------------------------
create or replace function public.confirmar_base_receta(p_receta_id bigint, p_base text)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_rendimiento numeric;
  v_filas integer;
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración puede confirmar costos.' using errcode = '42501';
  end if;
  if p_base not in ('por_helado', 'por_lote') then
    raise exception 'Elige si los valores son por helado o por tanda.' using errcode = 'P0001';
  end if;

  select rendimiento_cantidad into v_rendimiento from public.recetas where id = p_receta_id;
  if not found then
    raise exception 'La receta no existe.' using errcode = 'P0001';
  end if;
  if p_base = 'por_lote' and v_rendimiento is null then
    raise exception 'Primero define cuántas unidades rinde una tanda.' using errcode = 'P0001';
  end if;

  update public.receta_lineas
  set base_valor = p_base,
      estado_dato = case when estado_dato = 'pendiente' then 'confirmado' else estado_dato end
  where receta_id = p_receta_id
    and base_valor = 'pendiente'
    and valor_registrado is not null;
  get diagnostics v_filas = row_count;
  return v_filas;
end;
$$;

revoke all on function public.crear_producto(text, text, text) from public, anon;
revoke all on function public.confirmar_base_receta(bigint, text) from public, anon;
grant execute on function public.crear_producto(text, text, text) to authenticated;
grant execute on function public.confirmar_base_receta(bigint, text) to authenticated;
