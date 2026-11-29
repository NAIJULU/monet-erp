-- =============================================================================
-- Monet · MiniERP — Fase 4: ingresos, gastos y comprobantes
-- =============================================================================

-- Reglas de cada registro financiero:
--  * la categoría debe ser del mismo tipo (no se puede poner "Insumos" a un ingreso);
--  * el comprobante solo puede apuntar a un archivo de la carpeta de quien lo adjunta;
--  * el autor y la fecha de creación no se cambian.
create or replace function privado.validar_movimiento_financiero()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tipo_categoria text;
  v_cambia boolean;
begin
  if new.categoria_id is not null then
    select tipo into v_tipo_categoria from public.categorias_finanzas where id = new.categoria_id;
    if v_tipo_categoria is distinct from new.tipo then
      raise exception 'Esa categoría es para %; elige una de %.',
        case v_tipo_categoria when 'gasto' then 'gastos' else 'ingresos' end,
        case new.tipo when 'gasto' then 'gastos' else 'ingresos' end
        using errcode = 'P0001';
    end if;
  end if;

  if new.comprobante_path is not null then
    if tg_op = 'INSERT' then
      v_cambia := true;
    else
      v_cambia := new.comprobante_path is distinct from old.comprobante_path;
    end if;
    if v_cambia and split_part(new.comprobante_path, '/', 1) <> coalesce((select auth.uid())::text, '') then
      raise exception 'El comprobante debe ser un archivo que subiste tú.' using errcode = 'P0001';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    new.creado_por := old.creado_por;
    new.creado_en := old.creado_en;
    new.client_uuid := old.client_uuid;
  end if;
  return new;
end;
$$;

create trigger validar_movimiento_financiero
before insert or update on public.movimientos_financieros
for each row execute function privado.validar_movimiento_financiero();

revoke all on function privado.validar_movimiento_financiero() from public, anon;
