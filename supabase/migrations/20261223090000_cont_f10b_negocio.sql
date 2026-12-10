-- =============================================================================
-- Contabilidad, fase 10b: paquete por negocio (R24).
-- (docs/PLAN-CONTABILIDAD.md, CA 10.3; guía en docs/NUEVO-NEGOCIO.md)
--
-- Las migraciones siembran lo de Monet. Un negocio nuevo corre, después de
-- ellas, supabase/semillas/heladeria/quitar.sql y su propia semilla. Esta
-- migración deja lo que esas semillas necesitan:
--   * La propuesta de cuentas de la exógena como función, para volver a
--     correrla sobre el catálogo del negocio nuevo.
--   * La categoría de gasto de los procesos que se hacen por fuera, como un
--     ajuste: la app ya no la busca por su nombre.
-- Para Monet no cambia nada.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Categoría de los procesos hechos por fuera
-- -----------------------------------------------------------------------------
-- Al registrar una producción con procesos delegados, la app propone registrar
-- su pago en esta categoría. Vacía: lo propone sin categoría.
alter table public.ajustes_negocio
  add column categoria_procesos_id bigint references public.categorias_finanzas (id) on delete set null;
create index ajustes_negocio_categoria_procesos_idx on public.ajustes_negocio (categoria_procesos_id);

update public.ajustes_negocio
set categoria_procesos_id = (
  select c.id from public.categorias_finanzas c
  where c.tipo = 'gasto' and c.nombre like 'Procesos delegados%' order by c.id limit 1)
where id = 1;

-- -----------------------------------------------------------------------------
-- Propuesta de cuentas de la exógena
-- -----------------------------------------------------------------------------
-- La misma propuesta por código PUC con que la fase 10a sembró el catálogo de
-- Monet. Solo agrega lo que falta, todo por confirmar; lo que ya está, confirmado
-- o no, no se toca. Devuelve cuántas cuentas agregó.
create function privado.proponer_cuentas_exogena()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_filas integer;
begin
  insert into public.exogena_cuentas (formato, cuenta_id, columna, concepto)
  select q.formato, q.id, q.columna, q.concepto
  from (
    select c.id, '1001' as formato,
           case when c.codigo like '2365%' then 'retencion' when c.codigo = '531520' then 'asumida' else 'valor' end as columna,
           case
             when c.codigo like '2365%' or c.codigo = '531520' then null
             when c.codigo like '5110%' then '5002'
             when c.codigo like '5120%' then '5005'
             when c.codigo like '5135%' or c.codigo like '7405%' then '5004'
             when c.codigo like '5155%' then '5055'
             when c.codigo like '5115%' then '5015'
             when c.codigo like '1405%' or c.codigo like '1455%' then '5007'
             when c.codigo like '15%' then '5008'
             else '5016'
           end as concepto
    from public.cuentas_contables c
    where c.activo and c.acepta_movimiento and (
      c.codigo like '2365%' or c.codigo = '531520'
      or (c.clase = 5 and c.codigo not like '5160%' and c.codigo not like '5260%' and c.codigo not like '54%' and c.codigo not like '539%')
      or (c.clase = 7 and c.codigo not like '7105%' and c.codigo not like '7305%')
      or c.codigo like '1405%' or c.codigo like '1455%'
      or (c.codigo like '15%' and c.codigo not like '1592%'))
    union all
    select c.id, '1003', 'valor', '1302' from public.cuentas_contables c
    where c.activo and c.acepta_movimiento and c.codigo like '1355%'
    union all
    select c.id, '1005', 'valor', null from public.cuentas_contables c
    where c.activo and c.acepta_movimiento
      and c.id in (select r.cuenta_id from public.reglas_contables r where r.importe = 'iva_descontable' and r.cuenta_id is not null)
    union all
    select distinct c.id, '1006', 'valor', null from public.cuentas_contables c
    join public.impuestos_venta i on i.cuenta_id = c.id and i.tipo = 'iva'
    where c.activo and c.acepta_movimiento
    union all
    select c.id, '1007', 'valor',
           case when c.codigo like '41%' then '4001' when c.codigo like '4210%' then '4003'
                when c.codigo like '4250%' then '4017' else '4002' end
    from public.cuentas_contables c
    where c.activo and c.acepta_movimiento and c.clase = 4
      and c.id not in (select i.cuenta_id from public.impuestos_venta i where i.cuenta_id is not null)
    union all
    select c.id, '1008', 'valor',
           case when c.codigo like '1305%' then '1315' when c.codigo like '1325%' then '1316' else '1317' end
    from public.cuentas_contables c
    where c.activo and c.acepta_movimiento and c.exige_tercero and c.codigo like '13%' and c.codigo not like '1355%'
    union all
    select c.id, '1009', 'valor',
           case when c.codigo like '22%' then '2201' when c.codigo like '21%' then '2203'
                when c.codigo like '25%' then '2215' when c.codigo like '237%' then '2214' else '2206' end
    from public.cuentas_contables c
    where c.activo and c.acepta_movimiento and c.exige_tercero and c.clase = 2
      and c.codigo not like '2365%' and c.codigo not like '2367%' and c.codigo not like '2368%'
    union all
    select c.id, '1010', 'valor', null from public.cuentas_contables c
    where c.activo and c.acepta_movimiento and c.codigo like '31%'
  ) q
  on conflict (formato, cuenta_id) do nothing;
  get diagnostics v_filas = row_count;
  return v_filas;
end;
$$;

-- Solo la corren las semillas (como dueño de la base). Nadie más.
revoke all on function privado.proponer_cuentas_exogena() from public, anon, authenticated;
