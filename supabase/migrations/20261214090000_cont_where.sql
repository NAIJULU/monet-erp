-- =============================================================================
-- Contabilidad: todo UPDATE o DELETE lleva WHERE
--
-- En producción Supabase carga la extensión safeupdate en las conexiones de la
-- app: rechaza cualquier UPDATE o DELETE sin WHERE, también dentro de funciones
-- ("UPDATE requires a WHERE clause"). Tres funciones cambiaban una tabla de una
-- sola fila, o una tabla completa, sin WHERE, y por eso fallaban al usarlas
-- desde la app:
--   · guardar_ajustes_tributarios  (régimen, IVA, vigencia del RUT, tope de efectivo)
--   · asignar_cuenta               (cuenta general de ingredientes, de empaques y de equipos)
--   · reiniciar_contabilidad       (reiniciar la práctica e iniciar la contabilidad oficial)
--
-- Son las mismas definiciones de antes; solo se agrega el WHERE. No cambian
-- firmas, permisos ni datos. Lo vigila supabase/tests/where.test.sql.
-- =============================================================================

create or replace function privado.guardar_ajustes_tributarios(p_datos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  update public.ajustes_tributarios
  set regimen_empresa = coalesce(p_datos ->> 'regimen_empresa', regimen_empresa),
      iva_descontable = coalesce(p_datos ->> 'iva_descontable', iva_descontable),
      rut_vigencia_meses = coalesce((p_datos ->> 'rut_vigencia_meses')::smallint, rut_vigencia_meses),
      tope_efectivo_uvt = case when p_datos ? 'tope_efectivo_uvt' then (p_datos ->> 'tope_efectivo_uvt')::numeric
                               else tope_efectivo_uvt end
  where id = 1;
exception when check_violation then
  raise exception 'Alguno de los valores no es válido.' using errcode = 'P0001';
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
  if p_que in ('categoria', 'producto', 'inventario_insumos', 'inventario_empaques', 'insumo', 'activos') and p_destino is not null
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
    update public.ajustes_contables set cuenta_inventario_insumos_id = p_destino where id = 1;
  elsif p_que = 'inventario_empaques' then
    update public.ajustes_contables set cuenta_inventario_empaques_id = p_destino where id = 1;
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
