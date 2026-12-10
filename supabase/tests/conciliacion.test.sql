-- =============================================================================
-- Pruebas de la conciliación bancaria
-- (docs/PLAN-CONTABILIDAD.md, fase 8: db:con-01 y db:con-02).
-- Corre después de rls, contabilidad y tesorería, que dejan el esquema
-- "pruebas", los usuarios y los atajos (ser, afirmar, cuenta, banco, metodo…).
-- Usa meses ya terminados: con_dia(2, n) es el día n de hace dos meses.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Libros vacíos.
truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
delete from public.periodos_contables;
update public.tipos_comprobante set ultimo_numero = 0;

create function pruebas.con_dia(p_meses integer, p_dia integer) returns date
language sql stable as $$
  select (date_trunc('month', privado.hoy_bogota()) - make_interval(months => p_meses))::date + (p_dia - 1);
$$;
create function pruebas.con_fin(p_meses integer) returns date
language sql stable as $$
  select (date_trunc('month', privado.hoy_bogota()) - make_interval(months => p_meses - 1))::date - 1;
$$;
-- La contabilidad de estas pruebas empieza hace tres meses.
create function pruebas.con_empezar() returns void
language sql security definer as $$
  update public.ajustes_contables set fecha_inicio_contable = pruebas.con_dia(3, 1) where id = 1;
$$;
-- Un ingreso o un gasto que pasa por el banco.
create function pruebas.con_mov(p_tipo text, p_fecha date, p_valor numeric, p_concepto text) returns bigint
language sql as $$
  insert into public.movimientos_financieros (fecha, tipo, categoria_id, concepto, valor, metodo_pago_id)
  values (p_fecha, p_tipo, pruebas.categoria(case p_tipo when 'gasto' then 'Servicios' else 'Otros ingresos' end),
          p_concepto, p_valor, pruebas.metodo('Transferencia'))
  returning id;
$$;
create function pruebas.con_vigente(p_tabla text, p_id bigint) returns bigint
language sql stable security definer as $$ select privado.comprobante_vigente(p_tabla, p_id); $$;
-- La línea del banco en el comprobante vigente de un registro.
create function pruebas.con_libro(p_tabla text, p_id bigint) returns bigint
language sql stable security definer as $$
  select l.id from public.comprobante_lineas l
  where l.comprobante_id = privado.comprobante_vigente(p_tabla, p_id)
    and l.cuenta_id = (select cuenta_id from public.cuentas_tesoreria where tipo = 'banco');
$$;
create function pruebas.con_l(p_fecha date, p_valor numeric, p_descripcion text) returns jsonb
language sql immutable as $$ select jsonb_build_object('fecha', p_fecha, 'valor', p_valor, 'descripcion', p_descripcion); $$;
create function pruebas.con_importar(p_desde date, p_hasta date, p_inicial numeric, p_final numeric, p_lineas jsonb) returns jsonb
language sql as $$
  select public.importar_extracto(pruebas.banco(), p_desde, p_hasta, p_inicial, p_final, p_lineas, 'extracto.csv',
                                  '{"fecha": 0, "descripcion": 1, "valor": 2}'::jsonb, gen_random_uuid());
$$;
create function pruebas.con_linea(p_extracto bigint, p_descripcion text) returns bigint
language sql stable security definer as $$
  select id from public.extracto_lineas where extracto_id = p_extracto and descripcion = p_descripcion;
$$;
-- Una línea del banco, como la entrega la pantalla.
create function pruebas.con_ver(p_extracto bigint, p_descripcion text) returns jsonb
language sql stable as $$
  select l from jsonb_array_elements(public.conciliacion(p_extracto) -> 'lineas') l where l ->> 'descripcion' = p_descripcion;
$$;
create function pruebas.con_estado(p_extracto bigint, p_descripcion text) returns text
language sql stable as $$ select pruebas.con_ver(p_extracto, p_descripcion) ->> 'estado'; $$;
-- Con qué movimiento de los libros quedó emparejada una línea del banco.
create function pruebas.con_partida(p_linea bigint) returns bigint
language sql stable security definer as $$
  select min(comprobante_linea_id) from public.conciliacion_partidas where extracto_linea_id = p_linea;
$$;
-- Quien lleva la contabilidad confirma (o cambia) la cuenta de un motivo.
create function pruebas.con_confirmar(p_evento text, p_codigo text default null) returns void
language sql as $$
  update public.reglas_contables
  set por_confirmar = false, cuenta_id = coalesce((select id from public.cuentas_contables where codigo = p_codigo), cuenta_id)
  where evento = p_evento and por_confirmar;
$$;
create function pruebas.con_tiene(p_comprobante bigint, p_codigo text, p_lado text, p_valor numeric) returns boolean
language sql stable security definer as $$
  select exists (
    select 1 from public.comprobante_lineas l join public.cuentas_contables c on c.id = l.cuenta_id
    where l.comprobante_id = p_comprobante and c.codigo = p_codigo
      and case p_lado when 'debito' then l.debito else l.credito end = p_valor);
$$;
-- Lo que se intenta debe fallar con un mensaje que explique por qué.
create function pruebas.con_falla(p_sql text, p_patron text, p_mensaje text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm like p_patron then
      raise notice 'ok  %', p_mensaje;
      return;
    end if;
    raise exception 'FALLO: % (dijo: %)', p_mensaje, sqlerrm;
  end;
  raise exception 'FALLO: % (no falló)', p_mensaje;
end;
$$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== Conciliación: estructura'
select pruebas.afirmar((
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relrowsecurity
    and c.relname in ('extractos_bancarios', 'extracto_lineas', 'extracto_clasificaciones', 'conciliacion_partidas')) = 4,
  'las cuatro tablas nuevas tienen RLS');
select pruebas.afirmar(
  not has_table_privilege('authenticated', 'public.extractos_bancarios', 'insert')
  and not has_table_privilege('authenticated', 'public.extracto_lineas', 'update')
  and not has_table_privilege('authenticated', 'public.extracto_clasificaciones', 'insert')
  and not has_table_privilege('authenticated', 'public.conciliacion_partidas', 'delete'),
  'nadie escribe directo en los extractos ni en la conciliación');
select pruebas.afirmar((select dias_conciliacion = 3 from public.ajustes_contables), 'la fecha «cercana» arranca en tres días');
select pruebas.afirmar((select count(*) from public.tipos_comprobante where codigo = 'NB') = 1, 'existe el comprobante de nota bancaria');
select pruebas.afirmar((
  select count(*) = 3 and count(distinct r.evento) = 3 from public.reglas_contables r
  where r.por_confirmar and r.evento in ('gasto_bancario', 'gmf', 'rendimiento_bancario')),
  'las cuentas de gastos bancarios, 4×1000 e intereses se siembran por confirmar');
select pruebas.afirmar((select count(*) from public.reglas_contables where por_confirmar) = 3, 'ninguna otra regla queda por confirmar');
select pruebas.afirmar((
  select count(*) from pg_constraint c
  where c.contype = 'f' and c.conrelid in ('public.conciliacion_partidas'::regclass, 'public.extracto_clasificaciones'::regclass)
    and c.confrelid in ('public.comprobantes'::regclass, 'public.comprobante_lineas'::regclass)) = 0,
  'la conciliación no apunta con llave foránea a los comprobantes');

\echo '== db:con-01 Al importar empareja por igual valor y fecha cercana'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_venta bigint;
  v_internet bigint;
  v_arriendo bigint;
  v_lejos bigint;
  v_dom_a bigint;
  v_dom_b bigint;
  v_anulado bigint;
  v_res jsonb;
  v_ext bigint;
  v_con jsonb;
  v_n numeric;
begin
  v_venta := pruebas.con_mov('ingreso', pruebas.con_dia(2, 3), 500000, 'Venta grande');
  v_internet := pruebas.con_mov('gasto', pruebas.con_dia(2, 5), 80000, 'Internet');
  v_arriendo := pruebas.con_mov('gasto', pruebas.con_dia(2, 10), 120000, 'Arriendo');
  v_lejos := pruebas.con_mov('gasto', pruebas.con_dia(2, 20), 45000, 'Pago registrado muy antes');
  v_dom_a := pruebas.con_mov('gasto', pruebas.con_dia(2, 12), 30000, 'Domicilio A');
  v_dom_b := pruebas.con_mov('gasto', pruebas.con_dia(2, 13), 30000, 'Domicilio B');
  v_anulado := pruebas.con_mov('gasto', pruebas.con_dia(2, 15), 70000, 'Se registró por error');
  delete from public.movimientos_financieros where id = v_anulado;

  v_res := pruebas.con_importar(pruebas.con_dia(2, 1), pruebas.con_fin(2), 0, 125000, jsonb_build_array(
    pruebas.con_l(pruebas.con_dia(2, 3), 500000, 'Abono venta'),
    pruebas.con_l(pruebas.con_dia(2, 5), -80000, 'Pago internet'),
    pruebas.con_l(pruebas.con_dia(2, 12), -120000, 'Pago arriendo'),
    pruebas.con_l(pruebas.con_dia(2, 13), -30000, 'Domicilio dos'),
    pruebas.con_l(pruebas.con_dia(2, 12), -30000, 'Domicilio uno'),
    pruebas.con_l(pruebas.con_dia(2, 15), -70000, 'Pago raro'),
    pruebas.con_l(pruebas.con_dia(2, 26), -45000, 'Pago lejano')));
  v_ext := (v_res ->> 'id')::bigint;
  perform pruebas.afirmar((v_res ->> 'lineas')::int = 7 and (v_res ->> 'emparejadas')::int = 5 and not (v_res ->> 'repetido')::boolean,
    'de siete movimientos del banco empareja cinco al importar');
  perform pruebas.afirmar(pruebas.con_partida(pruebas.con_linea(v_ext, 'Abono venta')) = pruebas.con_libro('movimientos_financieros', v_venta)
    and pruebas.con_partida(pruebas.con_linea(v_ext, 'Pago internet')) = pruebas.con_libro('movimientos_financieros', v_internet),
    'mismo valor y misma fecha: emparejados');
  perform pruebas.afirmar(pruebas.con_partida(pruebas.con_linea(v_ext, 'Pago arriendo')) = pruebas.con_libro('movimientos_financieros', v_arriendo),
    'mismo valor y fecha a dos días: emparejado');
  perform pruebas.afirmar(pruebas.con_partida(pruebas.con_linea(v_ext, 'Domicilio uno')) = pruebas.con_libro('movimientos_financieros', v_dom_a)
    and pruebas.con_partida(pruebas.con_linea(v_ext, 'Domicilio dos')) = pruebas.con_libro('movimientos_financieros', v_dom_b),
    'dos movimientos iguales en días seguidos no se cruzan: cada uno con el de su fecha');
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Pago lejano') = 'sin_origen', 'a seis días, fuera de la tolerancia, no se empareja');
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Pago raro') = 'sin_origen', 'un registro anulado no se usa para emparejar');
  perform pruebas.afirmar((select bool_and(automatico) and count(*) = 5 from public.conciliacion_partidas), 'lo emparejado solo queda marcado como automático');

  v_con := public.conciliacion(v_ext);
  perform pruebas.afirmar(jsonb_array_length(v_con -> 'libros') = 1 and (v_con -> 'libros' -> 0 ->> 'valor')::numeric = -45000
    and (v_con -> 'libros' -> 0 ->> 'origen_tabla') = 'movimientos_financieros' and (v_con -> 'libros' -> 0 ->> 'origen_id')::bigint = v_lejos,
    'en los libros queda un solo movimiento pendiente; el anulado y su reversa no aparecen');
  perform pruebas.afirmar((v_con -> 'resumen' ->> 'saldo_libros')::numeric = 195000
    and (v_con -> 'resumen' -> 'en_libros_no_banco' ->> 'total')::numeric = -45000
    and (v_con -> 'resumen' ->> 'por_explicar')::numeric = -115000
    and (v_con -> 'resumen' ->> 'lineas_por_explicar')::int = 2
    and (v_con -> 'resumen' ->> 'diferencia')::numeric = -115000,
    'el resumen muestra el saldo en libros, lo que no ha pasado por el banco y lo que falta por explicar');

  -- Volver a emparejar no cambia nada; con más días de tolerancia sí.
  perform pruebas.afirmar(public.emparejar_extracto(v_ext) = 0, 'volver a emparejar no toca lo ya emparejado');
  update public.ajustes_contables set dias_conciliacion = 6 where id = 1;
  v_n := public.emparejar_extracto(v_ext);
  perform pruebas.afirmar(v_n = 1 and pruebas.con_estado(v_ext, 'Pago lejano') = 'emparejada',
    'con seis días de tolerancia el pago lejano sí se empareja');
  perform pruebas.afirmar((public.conciliacion(v_ext) ->> 'tolerancia_dias')::int = 6, 'la pantalla sabe cuántos días se usan');

  perform pruebas.con_falla(format('select public.cerrar_conciliacion(%s)', v_ext), 'Faltan 1 movimientos%',
    'con un movimiento del banco sin explicar no se cierra');
end $$;
rollback;

\echo '== db:con-02 Lo que no tiene origen se clasifica y entonces la conciliación cierra'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_venta bigint;
  v_pedido bigint;
  v_total numeric;
  v_ext bigint;
  v_res jsonb;
  v_r jsonb;
  v_k bigint;
  v_uuid uuid := gen_random_uuid();
  v_traslado public.traslados_tesoreria;
  v_cobro public.movimientos_financieros;
  v_n bigint;
begin
  v_venta := pruebas.con_mov('ingreso', pruebas.con_dia(2, 4), 200000, 'Venta por transferencia');
  v_pedido := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":10}]'::jsonb);
  perform public.cambiar_estado_pedido(v_pedido, 'confirmado');
  select total into v_total from public.pedidos where id = v_pedido;

  v_res := pruebas.con_importar(pruebas.con_dia(2, 1), pruebas.con_fin(2), 0, 269600 + v_total, jsonb_build_array(
    pruebas.con_l(pruebas.con_dia(2, 4), 200000, 'Abono venta'),
    pruebas.con_l(pruebas.con_dia(2, 8), 150000, 'Consignación en efectivo'),
    pruebas.con_l(pruebas.con_dia(2, 9), -6000, 'Cuota de manejo'),
    pruebas.con_l(pruebas.con_dia(2, 9), -600, 'GMF'),
    pruebas.con_l(pruebas.con_dia(2, 18), -50000, 'Retiro en cajero'),
    pruebas.con_l(pruebas.con_dia(2, 20), v_total, 'Transferencia de cliente'),
    pruebas.con_l(pruebas.con_dia(2, 22), -25000, 'Compra con tarjeta'),
    pruebas.con_l(pruebas.con_dia(2, 28), 1200, 'Intereses')));
  v_ext := (v_res ->> 'id')::bigint;
  perform pruebas.afirmar((v_res ->> 'emparejadas')::int = 1 and pruebas.con_estado(v_ext, 'Consignación en efectivo') = 'sin_origen',
    'una consignación que nadie registró queda «sin origen»');
  perform pruebas.afirmar((pruebas.con_ver(v_ext, 'Consignación en efectivo') ->> 'pendiente')::numeric = 150000, 'con todo su valor por explicar');
  perform pruebas.con_falla(format('select public.cerrar_conciliacion(%s)', v_ext), 'Faltan 7 movimientos%',
    'y la conciliación no se puede cerrar');
  perform pruebas.afirmar((select formato_extracto ->> 'valor' = '2' from public.cuentas_tesoreria where id = pruebas.banco()),
    'el formato del archivo queda guardado en la cuenta');

  -- Motivos con cuenta por confirmar.
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, null, gen_random_uuid())', pruebas.con_linea(v_ext, 'Cuota de manejo'), 'gasto_bancario'),
    'Confirma primero a qué cuenta va%', 'un motivo con la cuenta por confirmar no se puede usar');
  perform pruebas.con_confirmar('gasto_bancario');
  perform pruebas.con_confirmar('gmf', '513595');
  perform pruebas.con_confirmar('rendimiento_bancario');
  perform pruebas.afirmar((select count(*) from public.reglas_contables where por_confirmar) = 0, 'la administración confirma o cambia las cuentas');

  -- Gasto del banco.
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, null, gen_random_uuid())', pruebas.con_linea(v_ext, 'Consignación en efectivo'), 'gasto_bancario'),
    '%plata que salió del banco%', 'un gasto no explica plata que entró');
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Cuota de manejo'), 'gasto_bancario', null, v_uuid);
  v_k := (v_r ->> 'comprobante_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'pendiente')::numeric = 0 and pruebas.con_estado(v_ext, 'Cuota de manejo') = 'emparejada',
    'al clasificar la cuota de manejo la línea queda explicada');
  perform pruebas.afirmar((
    select k.tipo = 'NB' and k.fecha = pruebas.con_dia(2, 9) and k.evento = 'gasto_bancario' and k.origen_tabla = 'extracto_clasificaciones'
      and k.origen_id = (v_r ->> 'clasificacion_id')::bigint
    from public.comprobantes k where k.id = v_k), 'nace una nota bancaria con la fecha del banco');
  perform pruebas.afirmar(pruebas.con_tiene(v_k, '530505', 'debito', 6000) and pruebas.con_tiene(v_k, '111005', 'credito', 6000),
    'gasto bancario contra el banco');
  perform pruebas.afirmar((
    select count(*) = 1 and bool_and(not automatico) and bool_and(clasificacion_id = (v_r ->> 'clasificacion_id')::bigint)
    from public.conciliacion_partidas where extracto_linea_id = pruebas.con_linea(v_ext, 'Cuota de manejo')),
    'y queda enlazada a la línea del banco');
  select count(*) into v_n from public.comprobantes;
  v_res := public.clasificar_linea(pruebas.con_linea(v_ext, 'Cuota de manejo'), 'gasto_bancario', null, v_uuid);
  perform pruebas.afirmar((v_res ->> 'clasificacion_id') = (v_r ->> 'clasificacion_id')
    and (select count(*) from public.comprobantes) = v_n, 'repetir el mismo envío no registra dos veces');
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, null, gen_random_uuid())', pruebas.con_linea(v_ext, 'Cuota de manejo'), 'gasto_bancario'),
    'Esa línea ya está explicada.', 'una línea explicada no se clasifica otra vez');

  -- 4×1000, a la cuenta que se eligió al confirmar.
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'GMF'), 'gmf', null, gen_random_uuid());
  perform pruebas.afirmar(pruebas.con_tiene((v_r ->> 'comprobante_id')::bigint, '513595', 'debito', 600)
    and pruebas.con_tiene((v_r ->> 'comprobante_id')::bigint, '111005', 'credito', 600), 'el 4×1000 va a la cuenta confirmada');

  -- Intereses.
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Intereses'), 'intereses', null, gen_random_uuid());
  perform pruebas.afirmar(pruebas.con_tiene((v_r ->> 'comprobante_id')::bigint, '111005', 'debito', 1200)
    and pruebas.con_tiene((v_r ->> 'comprobante_id')::bigint, '429505', 'credito', 1200), 'los intereses entran al banco contra su ingreso');

  -- Consignación y retiro: traslados con la caja.
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Consignación en efectivo'), 'consignacion', null, gen_random_uuid());
  select t.* into v_traslado from public.traslados_tesoreria t
  join public.extracto_clasificaciones c on c.registro_tabla = 'traslados_tesoreria' and c.registro_id = t.id
  where c.id = (v_r ->> 'clasificacion_id')::bigint;
  perform pruebas.afirmar(v_traslado.origen_id = pruebas.caja() and v_traslado.destino_id = pruebas.banco()
    and v_traslado.valor = 150000 and v_traslado.fecha = pruebas.con_dia(2, 8), 'la consignación queda como un traslado de la caja al banco, con la fecha del banco');
  perform pruebas.afirmar((v_r ->> 'comprobante_id')::bigint = pruebas.con_vigente('traslados_tesoreria', v_traslado.id)
    and pruebas.con_estado(v_ext, 'Consignación en efectivo') = 'emparejada', 'y su comprobante explica la línea');
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Retiro en cajero'), 'retiro', null, gen_random_uuid());
  perform pruebas.afirmar((
    select t.origen_id = pruebas.banco() and t.destino_id = pruebas.caja() and t.valor = 50000
    from public.traslados_tesoreria t join public.extracto_clasificaciones c on c.registro_id = t.id
    where c.id = (v_r ->> 'clasificacion_id')::bigint), 'el retiro es un traslado del banco a la caja');

  -- Pago de un cliente.
  perform pruebas.afirmar((select saldo = v_total and pagado = 0 from public.pedidos_por_cobrar() where pedido_id = v_pedido),
    'el pedido aparece entre los que tienen saldo');
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, %L, gen_random_uuid())', pruebas.con_linea(v_ext, 'Transferencia de cliente'),
    'cobro_pedido', jsonb_build_object('pedido_id', v_pedido)), 'Elige con qué método pagó%', 'si al banco entran varios métodos de pago hay que decir cuál');
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, %L, gen_random_uuid())', pruebas.con_linea(v_ext, 'Transferencia de cliente'),
    'cobro_pedido', jsonb_build_object('pedido_id', v_pedido, 'metodo_pago_id', pruebas.metodo('Efectivo'))), 'Ese método de pago no entra a%',
    'el método debe entrar a esa cuenta');
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Transferencia de cliente'), 'cobro_pedido',
    jsonb_build_object('pedido_id', v_pedido, 'metodo_pago_id', pruebas.metodo('Nequi')), gen_random_uuid());
  select m.* into v_cobro from public.movimientos_financieros m
  join public.extracto_clasificaciones c on c.registro_tabla = 'movimientos_financieros' and c.registro_id = m.id
  where c.id = (v_r ->> 'clasificacion_id')::bigint;
  perform pruebas.afirmar(v_cobro.tipo = 'ingreso' and v_cobro.pedido_id = v_pedido and v_cobro.valor = v_total
    and v_cobro.fecha = pruebas.con_dia(2, 20), 'el pago del cliente queda como un cobro del pedido, con la fecha del banco');
  perform pruebas.afirmar((select count(*) from public.pedidos_por_cobrar() where pedido_id = v_pedido) = 0, 'el saldo del pedido baja a cero');
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Transferencia de cliente') = 'emparejada', 'y la línea del banco queda explicada');

  -- Otro: a la cuenta que se elija.
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, null, gen_random_uuid())', pruebas.con_linea(v_ext, 'Compra con tarjeta'), 'otro'),
    'Elige a qué cuenta va.', '«otro» exige la cuenta');
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, %L, gen_random_uuid())', pruebas.con_linea(v_ext, 'Compra con tarjeta'), 'otro',
    jsonb_build_object('cuenta_id', pruebas.cuenta('111005'))), 'Elige una cuenta distinta a la del banco.', 'que no puede ser la del banco');
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Compra con tarjeta'), 'otro',
    jsonb_build_object('cuenta_id', pruebas.cuenta('513595'), 'nota', 'Papelería'), gen_random_uuid());
  perform pruebas.afirmar(pruebas.con_tiene((v_r ->> 'comprobante_id')::bigint, '513595', 'debito', 25000)
    and pruebas.con_tiene((v_r ->> 'comprobante_id')::bigint, '111005', 'credito', 25000)
    and (select descripcion = 'Papelería' from public.comprobantes where id = (v_r ->> 'comprobante_id')::bigint),
    '«otro» lleva la salida a la cuenta elegida, con la nota como descripción');

  -- Todo explicado: cierra y cuadra.
  v_r := public.conciliacion(v_ext) -> 'resumen';
  perform pruebas.afirmar((v_r ->> 'lineas_por_explicar')::int = 0 and (v_r ->> 'diferencia')::numeric = 0, 'con todo explicado la conciliación cuadra');
  v_r := public.cerrar_conciliacion(v_ext);
  perform pruebas.afirmar((v_r ->> 'saldo_extracto')::numeric = 269600 + v_total and (v_r ->> 'saldo_libros')::numeric = 269600 + v_total
    and (v_r -> 'en_libros_no_banco' ->> 'total')::numeric = 0 and (v_r -> 'en_banco_posterior' ->> 'total')::numeric = 0
    and (v_r ->> 'diferencia')::numeric = 0, 'el informe dice: saldo del extracto = saldo en libros');
  perform pruebas.afirmar((select estado = 'cerrada' and resumen = v_r and cerrada_en is not null
      and cerrada_por = '00000000-0000-0000-0000-00000000000a' from public.extractos_bancarios where id = v_ext),
    'queda cerrada, con la foto del resumen y quién la cerró');
  perform pruebas.afirmar(public.cerrar_conciliacion(v_ext) = v_r, 'cerrar dos veces devuelve el mismo informe');
  perform pruebas.afirmar(jsonb_array_length(public.conciliacion(v_ext) -> 'libros') = 0 and public.conciliacion(v_ext) -> 'resumen' = v_r,
    'una conciliación cerrada muestra su informe guardado');
  perform pruebas.con_falla(format('select public.deshacer_linea(%s)', pruebas.con_linea(v_ext, 'GMF')), '%ya está cerrada%',
    'cerrada, no se deshace nada');
  perform pruebas.con_falla(format('select public.emparejar_extracto(%s)', v_ext), '%ya está cerrada%', 'ni se vuelve a emparejar');
end $$;
rollback;

\echo '== Conciliación: parciales, emparejar a mano y deshacer'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_datafono bigint;
  v_otro bigint;
  v_caja bigint;
  v_pedido bigint;
  v_total numeric;
  v_ext bigint;
  v_r jsonb;
  v_linea bigint;
  v_k1 bigint;
  v_k2 bigint;
  v_n numeric;
begin
  perform pruebas.con_confirmar('gasto_bancario');
  v_datafono := pruebas.con_mov('ingreso', pruebas.con_dia(2, 6), 100000, 'Venta con datáfono');
  v_otro := pruebas.con_mov('ingreso', pruebas.con_dia(2, 6), 60000, 'Otra venta');
  insert into public.movimientos_financieros (fecha, tipo, categoria_id, concepto, valor, metodo_pago_id)
  values (pruebas.con_dia(2, 6), 'ingreso', pruebas.categoria('Otros ingresos'), 'Venta en efectivo', 40000, pruebas.metodo('Efectivo'))
  returning id into v_caja;
  v_pedido := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":10}]'::jsonb);
  perform public.cambiar_estado_pedido(v_pedido, 'confirmado');
  select total into v_total from public.pedidos where id = v_pedido;

  v_ext := (pruebas.con_importar(pruebas.con_dia(2, 1), pruebas.con_fin(2), 0, 187000 + v_total / 2, jsonb_build_array(
    pruebas.con_l(pruebas.con_dia(2, 7), 97000, 'Abono datáfono'),
    pruebas.con_l(pruebas.con_dia(2, 7), 60000, 'Abono dos'),
    pruebas.con_l(pruebas.con_dia(2, 10), 40000, 'Consignación'),
    pruebas.con_l(pruebas.con_dia(2, 15), v_total / 2, 'Abono de cliente'),
    pruebas.con_l(pruebas.con_dia(2, 28), -10000, 'Comisiones del mes'))) ->> 'id')::bigint;

  -- El datáfono llega neto de comisión: se empareja a mano y la diferencia es gasto.
  v_linea := pruebas.con_linea(v_ext, 'Abono datáfono');
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Abono datáfono') = 'sin_origen', 'un abono neto de comisión no cruza solo');
  perform pruebas.con_falla(format('select public.emparejar_linea(%s, array[%s]::bigint[])', v_linea, pruebas.con_libro('movimientos_financieros', v_otro)),
    '%ya está emparejado con otra línea%', 'un movimiento de los libros se usa una sola vez');
  perform pruebas.con_falla(format('select public.emparejar_linea(%s, array[%s]::bigint[])', v_linea,
    (select l.id from public.comprobante_lineas l where l.comprobante_id = pruebas.con_vigente('movimientos_financieros', v_caja) and l.debito > 0)),
    '%no es de esta cuenta del banco%', 'ni se empareja con un movimiento de otra cuenta');
  perform pruebas.con_falla(format('select public.emparejar_linea(%s, array[]::bigint[])', v_linea), 'Marca al menos un movimiento%', 'hay que marcar alguno');
  v_n := public.emparejar_linea(v_linea, array[pruebas.con_libro('movimientos_financieros', v_datafono)]);
  perform pruebas.afirmar(v_n = -3000 and pruebas.con_estado(v_ext, 'Abono datáfono') = 'parcial', 'emparejado a mano queda parcial: faltan $3.000 de comisión');
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, null, gen_random_uuid())', v_linea, 'intereses'),
    '%falta explicar una salida%', 'lo que falta es una salida, no una entrada');
  v_r := public.clasificar_linea(v_linea, 'gasto_bancario', null, gen_random_uuid());
  v_k1 := (v_r ->> 'comprobante_id')::bigint;
  perform pruebas.afirmar(pruebas.con_tiene(v_k1, '530505', 'debito', 3000) and pruebas.con_estado(v_ext, 'Abono datáfono') = 'emparejada',
    'la comisión se registra por lo que faltaba y la línea queda explicada');

  -- Una línea se puede repartir entre varios motivos.
  v_linea := pruebas.con_linea(v_ext, 'Comisiones del mes');
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, %L, gen_random_uuid())', v_linea, 'gasto_bancario', '{"valor": 10001}'),
    '%no pasar de lo que falta por explicar%', 'no se clasifica más de lo que falta');
  v_r := public.clasificar_linea(v_linea, 'gasto_bancario', '{"valor": 4000}', gen_random_uuid());
  v_k2 := (v_r ->> 'comprobante_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'pendiente')::numeric = -6000 and pruebas.con_estado(v_ext, 'Comisiones del mes') = 'parcial', 'una parte: queda parcial');
  v_r := public.clasificar_linea(v_linea, 'otro', jsonb_build_object('cuenta_id', pruebas.cuenta('513595')), gen_random_uuid());
  perform pruebas.afirmar((v_r ->> 'pendiente')::numeric = 0
    and jsonb_array_length(pruebas.con_ver(v_ext, 'Comisiones del mes') -> 'clasificaciones') = 2
    and jsonb_array_length(pruebas.con_ver(v_ext, 'Comisiones del mes') -> 'partidas') = 2, 'el resto con otro motivo: explicada con dos registros');

  -- Deshacer devuelve la línea a como llegó y reversa lo que se registró.
  perform public.deshacer_linea(v_linea);
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Comisiones del mes') = 'sin_origen'
    and (select count(*) from public.extracto_clasificaciones where extracto_linea_id = v_linea) = 0
    and (select count(*) from public.comprobantes where reversa_de = v_k2) = 1
    and (select count(*) from public.comprobantes where tipo = 'NB' and reversa_de is not null) = 2,
    'deshacer reversa las dos notas bancarias y la línea vuelve a «sin origen»');
  perform pruebas.afirmar(jsonb_array_length(public.conciliacion(v_ext) -> 'libros') = 0, 'las notas reversadas no quedan como pendientes en los libros');
  perform public.deshacer_linea(pruebas.con_linea(v_ext, 'Abono datáfono'));
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Abono datáfono') = 'sin_origen'
    and (select count(*) from public.comprobantes where reversa_de = v_k1) = 1
    and (public.conciliacion(v_ext) -> 'libros' -> 0 ->> 'id')::bigint = pruebas.con_libro('movimientos_financieros', v_datafono),
    'deshacer lo emparejado a mano suelta el movimiento de los libros');
  perform public.deshacer_linea(pruebas.con_linea(v_ext, 'Abono dos'));
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Abono dos') = 'sin_origen' and pruebas.con_vigente('movimientos_financieros', v_otro) is not null,
    'deshacer un emparejamiento automático no toca el registro');

  -- Deshacer una consignación borra el traslado; un pago de cliente, el cobro.
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Consignación'), 'consignacion', null, gen_random_uuid());
  perform pruebas.afirmar((select count(*) from public.traslados_tesoreria) = 1, 'la consignación crea el traslado');
  perform public.deshacer_linea(pruebas.con_linea(v_ext, 'Consignación'));
  perform pruebas.afirmar((select count(*) from public.traslados_tesoreria) = 0 and pruebas.con_estado(v_ext, 'Consignación') = 'sin_origen',
    'al deshacerla el traslado desaparece');
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Abono de cliente'), 'cobro_pedido',
    jsonb_build_object('pedido_id', v_pedido, 'metodo_pago_id', pruebas.metodo('Transferencia')), gen_random_uuid());
  perform pruebas.afirmar((select saldo = v_total / 2 from public.pedidos_por_cobrar() where pedido_id = v_pedido), 'un abono parcial baja el saldo del pedido a la mitad');
  perform public.deshacer_linea(pruebas.con_linea(v_ext, 'Abono de cliente'));
  perform pruebas.afirmar((select saldo = v_total from public.pedidos_por_cobrar() where pedido_id = v_pedido)
    and (select count(*) from public.movimientos_financieros where pedido_id = v_pedido) = 0, 'al deshacerlo el pedido vuelve a deber todo');

  -- Anular por fuera lo que nació en la conciliación también suelta la línea.
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Consignación'), 'consignacion', null, gen_random_uuid());
  perform public.anular_traslado((select id from public.traslados_tesoreria));
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Consignación') = 'sin_origen'
    and (select count(*) from public.extracto_clasificaciones where extracto_linea_id = pruebas.con_linea(v_ext, 'Consignación')) = 0,
    'anular el traslado desde Caja y bancos deja la línea otra vez «sin origen»');

  -- Eliminar el extracto deshace lo que se registró desde él.
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Comisiones del mes'), 'gasto_bancario', null, gen_random_uuid());
  perform public.eliminar_extracto(v_ext);
  perform pruebas.afirmar((select count(*) from public.extractos_bancarios) = 0 and (select count(*) from public.extracto_lineas) = 0
    and (select count(*) from public.conciliacion_partidas) = 0
    and pruebas.con_vigente('extracto_clasificaciones', (v_r ->> 'clasificacion_id')::bigint) is null,
    'eliminar un extracto abierto borra sus líneas y reversa lo clasificado');
end $$;
rollback;

\echo '== Conciliación: primer extracto, continuidad e importación'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_uuid uuid := gen_random_uuid();
  v_res jsonb;
  v_uno bigint;
  v_dos bigint;
  v_r jsonb;
begin
  perform pruebas.con_mov('ingreso', pruebas.con_dia(3, 10), 300000, 'Venta de antes');
  perform pruebas.con_mov('gasto', pruebas.con_dia(3, 20), 50000, 'Gasto de antes');
  perform pruebas.con_mov('gasto', pruebas.con_dia(2, 5), 20000, 'Pago del mes');

  -- Lo que no entra.
  perform pruebas.con_falla(format('select public.importar_extracto(%s, %L, %L, 0, 0, %L, null, null, gen_random_uuid())',
    pruebas.caja(), pruebas.con_dia(2, 1), pruebas.con_fin(2), '[]'), 'La caja no tiene extracto%', 'la caja no se concilia con un extracto');
  perform pruebas.con_falla(format('select pruebas.con_importar(%L, %L, 250000, 999, %L)', pruebas.con_dia(2, 1), pruebas.con_fin(2),
    jsonb_build_array(pruebas.con_l(pruebas.con_dia(2, 5), -20000, 'Pago'))), '%no da el saldo final (falta o sobra $ 229.001)%',
    'si saldo inicial más movimientos no da el saldo final, no se importa');
  perform pruebas.con_falla(format('select pruebas.con_importar(%L, %L, 0, -20000, %L)', pruebas.con_dia(2, 1), pruebas.con_fin(2),
    jsonb_build_array(pruebas.con_l(pruebas.con_dia(1, 5), -20000, 'Pago'))), '%por fuera de las fechas del extracto%',
    'un movimiento por fuera de las fechas no entra');
  perform pruebas.con_falla(format('select pruebas.con_importar(%L, %L, 0, 0, %L)', pruebas.con_dia(2, 1), privado.hoy_bogota() + 1, '[]'),
    '%fecha futura%', 'un extracto no termina en el futuro');
  perform pruebas.con_falla(format('select pruebas.con_importar(%L, %L, 0, 0, %L)', pruebas.con_dia(4, 1), pruebas.con_fin(4), '[]'),
    '%antes del inicio de la contabilidad%', 'ni empieza antes del inicio de la contabilidad');
  perform pruebas.con_falla(format('select public.importar_extracto(%s, %L, %L, 0, 0, %L, null, null, null)',
    pruebas.banco(), pruebas.con_dia(2, 1), pruebas.con_fin(2), '[]'), 'Falta el identificador%', 'exige el identificador del envío');
  perform pruebas.afirmar((select formato_extracto is null from public.cuentas_tesoreria where id = pruebas.banco()),
    'una importación fallida no guarda el formato');

  -- El primer extracto explica también el saldo con que arranca.
  v_res := public.importar_extracto(pruebas.banco(), pruebas.con_dia(2, 1), pruebas.con_fin(2), 250000, 230000,
    jsonb_build_array(pruebas.con_l(pruebas.con_dia(2, 5), -20000, 'Pago')), 'noviembre.csv', null, v_uuid);
  v_uno := (v_res ->> 'id')::bigint;
  perform pruebas.afirmar((v_res ->> 'emparejadas')::int = 2 and (
    select count(*) = 1 and min(orden) = 0 and min(valor) = 250000 and min(fecha) = pruebas.con_dia(2, 1)
    from public.extracto_lineas where extracto_id = v_uno and tipo = 'saldo_inicial'),
    'el primer extracto trae una línea con el saldo inicial');
  perform pruebas.afirmar(pruebas.con_estado(v_uno, 'Saldo inicial del extracto') = 'emparejada'
    and jsonb_array_length(pruebas.con_ver(v_uno, 'Saldo inicial del extracto') -> 'partidas') = 2,
    'que se explica con lo que los libros traían antes');
  perform pruebas.afirmar((select formato_extracto is null from public.cuentas_tesoreria where id = pruebas.banco()),
    'sin formato en el envío no se guarda ninguno');
  v_res := public.importar_extracto(pruebas.banco(), pruebas.con_dia(2, 1), pruebas.con_fin(2), 250000, 230000,
    jsonb_build_array(pruebas.con_l(pruebas.con_dia(2, 5), -20000, 'Pago')), 'noviembre.csv', null, v_uuid);
  perform pruebas.afirmar((v_res ->> 'repetido')::boolean and (v_res ->> 'id')::bigint = v_uno
    and (select count(*) from public.extractos_bancarios) = 1, 'repetir el mismo envío no crea otro extracto');

  -- La cadena de extractos.
  perform pruebas.con_falla(format('select pruebas.con_importar(%L, %L, 230000, 230000, %L)', pruebas.con_dia(1, 1), pruebas.con_fin(1), '[]'),
    'Cierra primero la conciliación del%', 'no se carga otro extracto con el anterior abierto');
  v_r := public.cerrar_conciliacion(v_uno);
  perform pruebas.afirmar((v_r ->> 'saldo_libros')::numeric = 230000 and (v_r ->> 'diferencia')::numeric = 0, 'el primero cierra cuadrado');
  perform pruebas.con_falla(format('select pruebas.con_importar(%L, %L, 230000, 230000, %L)', pruebas.con_fin(2), pruebas.con_fin(1), '[]'),
    '%El nuevo debe empezar después.', 'el siguiente empieza después de donde terminó el anterior');
  perform pruebas.con_falla(format('select pruebas.con_importar(%L, %L, 999, 999, %L)', pruebas.con_dia(1, 1), pruebas.con_fin(1), '[]'),
    '%no es el saldo final del extracto anterior ($ 230.000)%', 'y arranca con el saldo final del anterior');
  v_dos := (pruebas.con_importar(pruebas.con_dia(1, 1), pruebas.con_fin(1), 230000, 230000, '[]') ->> 'id')::bigint;
  perform pruebas.afirmar((select count(*) from public.extracto_lineas where extracto_id = v_dos) = 0,
    'el segundo no repite la línea de saldo inicial');
  perform pruebas.afirmar(not (public.conciliacion(v_uno) -> 'extracto' ->> 'es_ultimo')::boolean
    and (public.conciliacion(v_dos) -> 'extracto' ->> 'es_ultimo')::boolean, 'la pantalla sabe cuál es el último');
  v_r := public.cerrar_conciliacion(v_dos);
  perform pruebas.afirmar((v_r ->> 'diferencia')::numeric = 0 and (v_r ->> 'saldo_libros')::numeric = 230000, 'un mes sin movimientos también cierra');

  -- Reabrir y eliminar: solo la última.
  perform pruebas.con_falla(format('select public.reabrir_conciliacion(%s)', v_uno), 'Solo se reabre la última%', 'solo se reabre la última conciliación');
  perform pruebas.con_falla(format('select public.eliminar_extracto(%s)', v_dos), '%Reábrela para eliminarla.', 'una conciliación cerrada no se elimina');
  perform public.reabrir_conciliacion(v_dos);
  perform pruebas.afirmar((select estado = 'abierta' and resumen is null and cerrada_en is null from public.extractos_bancarios where id = v_dos),
    'la administración reabre la última');
  perform public.eliminar_extracto(v_dos);
  perform public.reabrir_conciliacion(v_uno);
  perform pruebas.afirmar((select count(*) = 1 and min(estado) = 'abierta' from public.extractos_bancarios), 'eliminada la última, la anterior ya se puede reabrir');
end $$;
rollback;

\echo '== Conciliación: el saldo inicial que no coincide con los libros'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_antes bigint;
  v_ext bigint;
  v_linea bigint;
  v_r jsonb;
begin
  perform pruebas.con_confirmar('gasto_bancario');
  v_antes := pruebas.con_mov('ingreso', pruebas.con_dia(3, 10), 300000, 'Venta de antes');
  v_ext := (pruebas.con_importar(pruebas.con_dia(2, 1), pruebas.con_fin(2), 310000, 310000, '[]') ->> 'id')::bigint;
  v_linea := pruebas.con_linea(v_ext, 'Saldo inicial del extracto');
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Saldo inicial del extracto') = 'sin_origen',
    'si el banco arranca con un saldo distinto al de los libros, el saldo inicial queda por explicar');
  perform pruebas.afirmar(public.emparejar_linea(v_linea, array[pruebas.con_libro('movimientos_financieros', v_antes)]) = 10000,
    'se empareja a mano con lo que había y quedan $10.000 por explicar');
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, null, gen_random_uuid())', v_linea, 'intereses'),
    'El saldo inicial se explica%', 'el saldo inicial no es un interés ni un gasto');
  v_r := public.clasificar_linea(v_linea, 'otro', jsonb_build_object('cuenta_id', pruebas.cuenta('429505')), gen_random_uuid());
  perform pruebas.afirmar(pruebas.con_tiene((v_r ->> 'comprobante_id')::bigint, '111005', 'debito', 10000)
    and pruebas.con_tiene((v_r ->> 'comprobante_id')::bigint, '429505', 'credito', 10000)
    and (select fecha = pruebas.con_dia(2, 1) from public.comprobantes where id = (v_r ->> 'comprobante_id')::bigint),
    'la diferencia entra con «otro», a la cuenta elegida');
  v_r := public.cerrar_conciliacion(v_ext);
  perform pruebas.afirmar((v_r ->> 'diferencia')::numeric = 0 and (v_r ->> 'saldo_libros')::numeric = 310000, 'y la conciliación cierra');
end $$;
rollback;

\echo '== Conciliación: mes cerrado y fecha alterna'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_ext bigint;
  v_r jsonb;
  v_a integer := extract(year from pruebas.con_dia(2, 1))::integer;
  v_m integer := extract(month from pruebas.con_dia(2, 1))::integer;
begin
  perform pruebas.con_confirmar('gasto_bancario');
  perform pruebas.con_mov('ingreso', pruebas.con_dia(2, 4), 200000, 'Venta');
  perform public.cerrar_periodo(v_a, v_m);
  v_ext := (pruebas.con_importar(pruebas.con_dia(2, 1), pruebas.con_fin(2), 0, 224000, jsonb_build_array(
    pruebas.con_l(pruebas.con_dia(2, 4), 200000, 'Abono venta'),
    pruebas.con_l(pruebas.con_dia(2, 9), -6000, 'Cuota de manejo'),
    pruebas.con_l(pruebas.con_dia(2, 12), 30000, 'Consignación tardía'))) ->> 'id')::bigint;
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Abono venta') = 'emparejada', 'con el mes ya cerrado igual se importa y se empareja');
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, null, gen_random_uuid())', pruebas.con_linea(v_ext, 'Cuota de manejo'), 'gasto_bancario'),
    '%ya está cerrado en contabilidad%', 'no entra un gasto bancario a un mes cerrado');
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, null, gen_random_uuid())', pruebas.con_linea(v_ext, 'Consignación tardía'), 'consignacion'),
    '%ya está cerrado%', 'ni una consignación');
  perform pruebas.afirmar((select count(*) from public.traslados_tesoreria) = 0 and (select count(*) from public.extracto_clasificaciones) = 0,
    'y no queda nada a medias');
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, %L, gen_random_uuid())', pruebas.con_linea(v_ext, 'Cuota de manejo'), 'gasto_bancario',
    jsonb_build_object('fecha', pruebas.con_dia(2, 8))), '%no puede ser anterior a la del banco%', 'la fecha alterna no puede ser anterior a la del banco');
  perform pruebas.con_falla(format('select public.clasificar_linea(%s, %L, %L, gen_random_uuid())', pruebas.con_linea(v_ext, 'Cuota de manejo'), 'gasto_bancario',
    jsonb_build_object('fecha', privado.hoy_bogota() + 1)), 'La fecha no puede ser futura.', 'ni futura');

  -- Con otra fecha, en un mes abierto.
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Cuota de manejo'), 'gasto_bancario', jsonb_build_object('fecha', pruebas.con_dia(1, 1)), gen_random_uuid());
  perform pruebas.afirmar((select fecha = pruebas.con_dia(1, 1) from public.comprobantes where id = (v_r ->> 'comprobante_id')::bigint)
    and pruebas.con_estado(v_ext, 'Cuota de manejo') = 'emparejada', 'con una fecha del mes siguiente sí se registra, y explica la línea');
  v_r := public.clasificar_linea(pruebas.con_linea(v_ext, 'Consignación tardía'), 'consignacion', jsonb_build_object('fecha', pruebas.con_dia(1, 2)), gen_random_uuid());
  perform pruebas.afirmar((select fecha = pruebas.con_dia(1, 2) from public.traslados_tesoreria), 'la consignación también');

  v_r := public.cerrar_conciliacion(v_ext);
  perform pruebas.afirmar((v_r ->> 'saldo_extracto')::numeric = 224000 and (v_r ->> 'saldo_libros')::numeric = 200000
    and (v_r -> 'en_banco_posterior' ->> 'total')::numeric = 24000
    and jsonb_array_length(v_r -> 'en_banco_posterior' -> 'partidas') = 2
    and (v_r ->> 'diferencia')::numeric = 0,
    'el informe cuadra: saldo en libros más lo que el banco ya traía y se registró después del corte');
end $$;
rollback;

\echo '== Conciliación: corregir un registro ya emparejado'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_gasto bigint;
  v_venta bigint;
  v_nota bigint;
  v_traslado bigint;
  v_ext bigint;
  v_con jsonb;
  v_n numeric;
begin
  -- El gasto lo registra la operadora.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  v_gasto := pruebas.con_mov('gasto', pruebas.con_dia(2, 5), 80000, 'Internet');
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  v_venta := pruebas.con_mov('ingreso', pruebas.con_dia(2, 6), 100000, 'Venta');
  v_nota := public.registrar_nota_contable('NC', pruebas.con_dia(2, 10), 'Ajuste con el banco', jsonb_build_array(
    jsonb_build_object('cuenta_id', pruebas.cuenta('513595'), 'debito', 5000, 'credito', 0),
    jsonb_build_object('cuenta_id', pruebas.cuenta('111005'), 'debito', 0, 'credito', 5000)));
  v_traslado := public.registrar_traslado(pruebas.banco(), pruebas.caja(), 10000, pruebas.con_dia(2, 11), 'Retiro', gen_random_uuid());
  v_ext := (pruebas.con_importar(pruebas.con_dia(2, 1), pruebas.con_fin(2), 0, 5000, jsonb_build_array(
    pruebas.con_l(pruebas.con_dia(2, 5), -80000, 'Pago internet'),
    pruebas.con_l(pruebas.con_dia(2, 6), 100000, 'Abono'),
    pruebas.con_l(pruebas.con_dia(2, 10), -5000, 'Nota'),
    pruebas.con_l(pruebas.con_dia(2, 11), -10000, 'Retiro'))) ->> 'id')::bigint;
  perform pruebas.afirmar((public.conciliacion(v_ext) -> 'resumen' ->> 'lineas_por_explicar')::int = 0, 'todo emparejado al importar');

  -- Con la conciliación abierta, corregir suelta el enlace.
  update public.movimientos_financieros set valor = 85000 where id = v_gasto;
  v_con := public.conciliacion(v_ext);
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Pago internet') = 'sin_origen'
    and jsonb_array_length(v_con -> 'libros') = 1 and (v_con -> 'libros' -> 0 ->> 'valor')::numeric = -85000,
    'con la conciliación abierta, corregir el gasto deja la línea «sin origen» y el gasto corregido pendiente en los libros');
  update public.movimientos_financieros set valor = 80000 where id = v_gasto;
  v_n := public.emparejar_extracto(v_ext);
  perform pruebas.afirmar(v_n = 1 and pruebas.con_estado(v_ext, 'Pago internet') = 'emparejada',
    'corregido de vuelta, se empareja otra vez');

  perform public.cerrar_conciliacion(v_ext);

  -- Cerrada: nada de lo conciliado se corrige ni se borra.
  perform pruebas.con_falla(format('update public.movimientos_financieros set valor = 81000 where id = %s', v_gasto),
    'Este registro ya está conciliado con el banco (extracto del ' || to_char(pruebas.con_dia(2, 1), 'DD/MM/YYYY') || '%Pide a la administración que reabra%',
    'cerrada la conciliación, el gasto no se corrige');
  perform pruebas.con_falla(format('delete from public.movimientos_financieros where id = %s', v_venta),
    '%ya está conciliado con el banco%', 'ni se borra la venta');
  perform pruebas.con_falla(format('select public.anular_traslado(%s)', v_traslado), '%ya está conciliado con el banco%', 'ni se anula el traslado');
  perform pruebas.con_falla(format('select public.reversar_comprobante(%s, %L)', v_nota, 'me equivoqué'),
    '%ya está conciliado con el banco%', 'ni se reversa la nota contable');
  update public.movimientos_financieros set concepto = 'Internet de la heladería' where id = v_gasto;
  perform pruebas.afirmar((select concepto = 'Internet de la heladería' from public.movimientos_financieros where id = v_gasto),
    'lo que no cambia la contabilidad (el concepto) sí se puede corregir');

  -- La operadora recibe el mismo mensaje.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  perform pruebas.con_falla(format('update public.movimientos_financieros set valor = 81000 where id = %s', v_gasto),
    '%Pide a la administración que reabra esa conciliación%', 'a la operadora se le explica a quién pedirle');

  -- Solo la administración reabre.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a8');
  perform pruebas.con_falla(format('select public.reabrir_conciliacion(%s)', v_ext), 'Solo la administración%', 'quien lleva la contabilidad no reabre');
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  perform public.reabrir_conciliacion(v_ext);
  update public.movimientos_financieros set valor = 81000 where id = v_gasto;
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Pago internet') = 'sin_origen', 'reabierta, la corrección entra y la línea queda por explicar');
  perform pruebas.con_falla(format('select public.cerrar_conciliacion(%s)', v_ext), 'Faltan 1 movimientos%', 'y no vuelve a cerrar hasta explicarla');
end $$;
rollback;

\echo '== Conciliación: permisos'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-0000000000a8');
set local role authenticated;
do $$
declare
  v_ext bigint;
  v_linea bigint;
begin
  -- Quien tiene el permiso de contabilidad concilia.
  v_ext := (pruebas.con_importar(pruebas.con_dia(2, 1), pruebas.con_fin(2), 0, -6000, jsonb_build_array(
    pruebas.con_l(pruebas.con_dia(2, 9), -6000, 'Cuota de manejo'))) ->> 'id')::bigint;
  v_linea := pruebas.con_linea(v_ext, 'Cuota de manejo');
  perform pruebas.con_confirmar('gasto_bancario');
  perform public.clasificar_linea(v_linea, 'gasto_bancario', null, gen_random_uuid());
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Cuota de manejo') = 'emparejada', 'con permiso de contabilidad se importa, se confirma la cuenta y se clasifica');
  perform public.deshacer_linea(v_linea);

  -- La contadora lee.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');
  perform pruebas.afirmar((select count(*) from public.extractos_bancarios) = 1 and (select count(*) from public.extracto_lineas) = 1
    and jsonb_array_length(public.conciliacion(v_ext) -> 'lineas') = 1, 'la contadora ve los extractos y la conciliación');
  perform pruebas.afirmar((select count(*) from public.pedidos_por_cobrar()) >= 0, 'y los pedidos con saldo');
  begin
    perform pruebas.con_importar(pruebas.con_dia(1, 1), pruebas.con_fin(1), 0, 0, '[]');
    raise exception 'FALLO: la contadora importó un extracto';
  exception when insufficient_privilege then raise notice 'ok  la contadora no importa extractos';
  end;
  begin
    perform public.clasificar_linea(v_linea, 'gasto_bancario', null, gen_random_uuid());
    raise exception 'FALLO: la contadora clasificó';
  exception when insufficient_privilege then raise notice 'ok  ni clasifica';
  end;
  begin
    perform public.emparejar_extracto(v_ext);
    raise exception 'FALLO: la contadora emparejó';
  exception when insufficient_privilege then raise notice 'ok  ni empareja';
  end;
  begin
    perform public.cerrar_conciliacion(v_ext);
    raise exception 'FALLO: la contadora cerró';
  exception when insufficient_privilege then raise notice 'ok  ni cierra';
  end;
  begin
    perform public.eliminar_extracto(v_ext);
    raise exception 'FALLO: la contadora eliminó';
  exception when insufficient_privilege then raise notice 'ok  ni elimina';
  end;
  begin
    perform public.reabrir_conciliacion(v_ext);
    raise exception 'FALLO: la contadora reabrió';
  exception when insufficient_privilege then raise notice 'ok  ni reabre';
  end;
  begin
    insert into public.conciliacion_partidas (extracto_linea_id, comprobante_linea_id, valor) values (v_linea, 1, -6000);
    raise exception 'FALLO: se escribió directo en la conciliación';
  exception when insufficient_privilege then raise notice 'ok  nadie escribe directo en las tablas';
  end;

  -- La operadora no ve nada de esto.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  perform pruebas.afirmar((select count(*) from public.extractos_bancarios) = 0 and (select count(*) from public.extracto_lineas) = 0
    and (select count(*) from public.extracto_clasificaciones) = 0 and (select count(*) from public.conciliacion_partidas) = 0,
    'la operadora no ve extractos ni conciliaciones');
  begin
    perform public.conciliacion(v_ext);
    raise exception 'FALLO: la operadora vio una conciliación';
  exception when insufficient_privilege then raise notice 'ok  ni abre una conciliación';
  end;
  begin
    perform * from public.pedidos_por_cobrar();
    raise exception 'FALLO: la operadora usó la lista de la conciliación';
  exception when insufficient_privilege then raise notice 'ok  ni la lista de pedidos por cobrar de la conciliación';
  end;
  begin
    perform pruebas.con_importar(pruebas.con_dia(1, 1), pruebas.con_fin(1), 0, 0, '[]');
    raise exception 'FALLO: la operadora importó un extracto';
  exception when insufficient_privilege then raise notice 'ok  ni importa';
  end;
end $$;
rollback;

\echo '== Conciliación: aviso en el cierre de mes, cuenta del banco y reinicio'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_ext bigint;
  v_gasto bigint;
  v_rev jsonb;
  v_a integer := extract(year from pruebas.con_dia(2, 1))::integer;
  v_m integer := extract(month from pruebas.con_dia(2, 1))::integer;
  v_a1 integer := extract(year from pruebas.con_dia(1, 1))::integer;
  v_m1 integer := extract(month from pruebas.con_dia(1, 1))::integer;
begin
  perform pruebas.con_confirmar('gasto_bancario');
  v_rev := public.revision_cierre(v_a, v_m);
  perform pruebas.afirmar(jsonb_array_length(v_rev -> 'bancos_sin_conciliar') = 0, 'un banco sin movimientos no genera aviso');
  v_gasto := pruebas.con_mov('gasto', pruebas.con_dia(2, 5), 80000, 'Internet');
  v_rev := public.revision_cierre(v_a, v_m);
  perform pruebas.afirmar(jsonb_array_length(v_rev -> 'bancos_sin_conciliar') = 1
    and (v_rev -> 'bancos_sin_conciliar' -> 0 ->> 'id')::bigint = pruebas.banco()
    and (v_rev -> 'bancos_sin_conciliar' -> 0 ->> 'conciliado_hasta') is null,
    'la revisión del mes avisa que el banco no está conciliado');
  perform public.cerrar_periodo(v_a, v_m);
  perform pruebas.afirmar((select estado = 'cerrado' from public.periodos_contables where anio = v_a and mes = v_m),
    'y aun así deja cerrar el mes');

  v_ext := (pruebas.con_importar(pruebas.con_dia(2, 1), pruebas.con_fin(2), 0, -86000, jsonb_build_array(
    pruebas.con_l(pruebas.con_dia(2, 5), -80000, 'Pago internet'),
    pruebas.con_l(pruebas.con_dia(2, 9), -6000, 'Cuota de manejo'))) ->> 'id')::bigint;
  perform pruebas.afirmar(jsonb_array_length(public.revision_cierre(v_a, v_m) -> 'bancos_sin_conciliar') = 1,
    'una conciliación abierta no quita el aviso');
  perform public.clasificar_linea(pruebas.con_linea(v_ext, 'Cuota de manejo'), 'gasto_bancario', jsonb_build_object('fecha', pruebas.con_dia(1, 1)), gen_random_uuid());
  perform public.cerrar_conciliacion(v_ext);
  perform pruebas.afirmar(jsonb_array_length(public.revision_cierre(v_a, v_m) -> 'bancos_sin_conciliar') = 0,
    'cerrada la conciliación hasta fin de mes, el aviso desaparece');
  v_rev := public.revision_cierre(v_a1, v_m1);
  perform pruebas.afirmar((v_rev -> 'bancos_sin_conciliar' -> 0 ->> 'conciliado_hasta')::date = pruebas.con_fin(2),
    'para el mes siguiente avisa hasta qué fecha está conciliado');

  -- La cuenta contable de un banco con extractos no se cambia.
  perform pruebas.con_falla(format('update public.cuentas_tesoreria set cuenta_id = %s where id = %s', pruebas.cuenta('513595'), pruebas.banco()),
    '%ya tiene extractos conciliados%', 'la cuenta contable de un banco con extractos no se cambia');

  -- Reiniciar la práctica borra las conciliaciones y lo que solo existía en ellas.
  set constraints all immediate;
  set constraints all deferred;
  perform public.reiniciar_contabilidad(pruebas.con_dia(3, 1));
  perform pruebas.afirmar((select count(*) from public.extractos_bancarios) = 0 and (select count(*) from public.extracto_lineas) = 0
    and (select count(*) from public.extracto_clasificaciones) = 0 and (select count(*) from public.conciliacion_partidas) = 0,
    'al reiniciar la práctica no queda ninguna conciliación');
  perform pruebas.afirmar((select count(*) from public.comprobantes where tipo = 'NB') = 0
    and pruebas.con_vigente('movimientos_financieros', v_gasto) is not null, 'ni las notas bancarias; el gasto se vuelve a contabilizar');
  perform pruebas.afirmar((select count(*) from public.reglas_contables where evento = 'gasto_bancario' and por_confirmar) = 0,
    'las cuentas confirmadas siguen confirmadas');
end $$;
rollback;

\echo '== Conciliación: una línea del banco contra varios movimientos de los libros'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_a bigint;
  v_b bigint;
  v_ext bigint;
  v_linea bigint;
  v_n numeric;
begin
  -- Dos transferencias el mismo día que el banco trae sumadas en un solo abono.
  v_a := pruebas.con_mov('ingreso', pruebas.con_dia(2, 14), 24000, 'Venta uno');
  v_b := pruebas.con_mov('ingreso', pruebas.con_dia(2, 14), 16000, 'Venta dos');
  v_ext := (pruebas.con_importar(pruebas.con_dia(2, 1), pruebas.con_fin(2), 0, 40000, jsonb_build_array(
    pruebas.con_l(pruebas.con_dia(2, 14), 40000, 'Abono del día'))) ->> 'id')::bigint;
  v_linea := pruebas.con_linea(v_ext, 'Abono del día');
  perform pruebas.afirmar(pruebas.con_estado(v_ext, 'Abono del día') = 'sin_origen' and jsonb_array_length(public.conciliacion(v_ext) -> 'libros') = 2,
    'un abono que suma dos ventas no cruza solo');
  v_n := public.emparejar_linea(v_linea, array[pruebas.con_libro('movimientos_financieros', v_a), pruebas.con_libro('movimientos_financieros', v_b)]);
  perform pruebas.afirmar(v_n = 0 and pruebas.con_estado(v_ext, 'Abono del día') = 'emparejada', 'a mano, una línea del banco se explica con varios movimientos de los libros');
  perform pruebas.afirmar((public.cerrar_conciliacion(v_ext) ->> 'diferencia')::numeric = 0, 'y cierra');
end $$;
rollback;
