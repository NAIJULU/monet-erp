-- =============================================================================
-- Monet · MiniERP — Fase 14: revisión antes del arranque (seguridad)
-- Cierra cuatro rendijas que encontró la revisión, sin cambiar lo que cada rol
-- hace en la app:
--   B1  consultar_precio con cliente vacío ya no deja ver precios a cualquiera.
--   B2  el mayorista, al cancelar su pedido, solo cambia el estado; al crearlo,
--       no elige a nombre de quién va la factura ni la fecha de creación.
--   B3  la nota interna de costos (ajustes del negocio) no la ve el portal.
--   B4  los documentos electrónicos los ve quien los usa: la administración,
--       pedidos, compras, ferias o contabilidad (no cualquier operadora).
-- =============================================================================

-- B1 --------------------------------------------------------------------------
create or replace function public.consultar_precio(
  p_cliente_id bigint,
  p_presentacion_id bigint,
  p_cantidad integer
)
returns table (precio numeric, regla_id bigint)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  -- Con cliente vacío la comparación da nulo: por eso el coalesce.
  if p_cliente_id is null
     or not coalesce(privado.tiene_permiso('pedidos') or p_cliente_id = privado.mi_cliente_id(), false) then
    raise exception 'No tienes acceso a los precios de este cliente.' using errcode = '42501';
  end if;
  return query select * from privado.precio_para(p_cliente_id, p_presentacion_id, p_cantidad, 'mayorista');
end;
$$;

-- B2 --------------------------------------------------------------------------
-- Igual que en 20261208150000_fechas_anteriores.sql, más: quien no tiene el
-- permiso de pedidos (el portal) no fija facturar_a ni creado_en al crear, y al
-- cambiar su pedido directamente solo puede tocar el estado (las políticas ya
-- dicen a qué estado). Lo que mantienen los disparadores (total, precio
-- pendiente) sigue igual.
create or replace function privado.preparar_pedido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado text;
begin
  if tg_op = 'INSERT' then
    new.total := 0;
    new.precio_pendiente := false;
    new.creado_por := (select auth.uid());
    if new.fecha_pedido is null or new.fecha_pedido >= now() or not privado.tiene_permiso('pedidos') then
      new.fecha_pedido := now();
    end if;
    if not privado.tiene_permiso('pedidos') then
      new.facturar_a := null;
      new.creado_en := now();
    end if;
  else
    -- total y precio_pendiente solo los mantiene el trigger de líneas.
    if pg_trigger_depth() <= 1 then
      if not privado.tiene_permiso('pedidos') then
        v_estado := new.estado;
        new := old;
        new.estado := v_estado;
      end if;
      new.total := old.total;
      new.precio_pendiente := old.precio_pendiente;
    end if;
    new.creado_por := old.creado_por;
    new.origen := old.origen;
  end if;
  return new;
end;
$$;

-- B3 --------------------------------------------------------------------------
drop policy "ajustes: ver" on public.ajustes_negocio;
create policy "ajustes: ver" on public.ajustes_negocio for select to authenticated
  using ((select privado.es_personal()) or (select privado.ve_contabilidad()));

-- B4 --------------------------------------------------------------------------
-- Quién ve la facturación electrónica: lo mismo que la función «facturar»
-- (puedeFacturar en supabase/functions/facturar/nucleo.ts) más quien lee la
-- contabilidad.
create function privado.ve_facturacion()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select privado.ve_contabilidad()
    or privado.tiene_permiso('pedidos')
    or privado.tiene_permiso('compras')
    or privado.tiene_permiso('ferias');
$$;
revoke all on function privado.ve_facturacion() from public, anon;
grant execute on function privado.ve_facturacion() to authenticated;

drop policy "ajustes_facturacion: ver" on public.ajustes_facturacion;
create policy "ajustes_facturacion: ver" on public.ajustes_facturacion for select to authenticated
  using ((select privado.ve_facturacion()));
drop policy "documentos_electronicos: ver" on public.documentos_electronicos;
create policy "documentos_electronicos: ver" on public.documentos_electronicos for select to authenticated
  using ((select privado.ve_facturacion()));

create or replace function public.control_facturacion(p_anio integer default null, p_mes integer default null)
returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if not privado.ve_facturacion() then
    raise exception 'No tienes acceso a la facturación.' using errcode = '42501';
  end if;
  return privado.control_facturacion(p_anio, p_mes);
end;
$$;
