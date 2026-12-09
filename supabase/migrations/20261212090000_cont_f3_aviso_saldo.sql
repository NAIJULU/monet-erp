-- =============================================================================
-- Contabilidad, fase 3a (ajuste): avisar cuando un pago deja una caja o un
-- banco en negativo.
--
-- La app pregunta antes de guardar un gasto o el pago de una compra. Es solo un
-- aviso: casi siempre significa que falta registrar plata que entró. No bloquea.
-- Quien no puede ver los saldos recibe únicamente el sí o el no, nunca la cifra.
-- Aditiva: no cambia datos ni funciones existentes.
-- =============================================================================

create function privado.aviso_saldo_pago(p_metodo_pago_id bigint, p_valor numeric)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_nombre text;
  v_tipo text;
  v_saldo numeric;
begin
  if not (privado.ve_contabilidad() or privado.tiene_permiso('finanzas') or privado.tiene_permiso('compras')) then
    return null;
  end if;
  if p_valor is null or p_valor <= 0 then
    return null;
  end if;

  select t.id, t.nombre, t.tipo into v_id, v_nombre, v_tipo
  from public.metodos_pago m
  join public.cuentas_tesoreria t on t.id = m.cuenta_tesoreria_id
  where m.id = p_metodo_pago_id;
  if v_id is null then
    return null;
  end if;

  v_saldo := privado.saldo_tesoreria(v_id);
  return jsonb_build_object(
    'cuenta', v_nombre,
    'queda_negativo', v_saldo - p_valor < 0,
    'saldo', case when privado.ve_tesoreria(v_tipo) then v_saldo end
  );
end;
$$;

create function public.aviso_saldo_pago(p_metodo_pago_id bigint, p_valor numeric)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.aviso_saldo_pago(p_metodo_pago_id, p_valor); $$;

revoke all on function privado.aviso_saldo_pago(bigint, numeric) from public, anon;
grant execute on function privado.aviso_saldo_pago(bigint, numeric) to authenticated, service_role;
revoke all on function public.aviso_saldo_pago(bigint, numeric) from public, anon;
grant execute on function public.aviso_saldo_pago(bigint, numeric) to authenticated;
