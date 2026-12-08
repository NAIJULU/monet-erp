-- =============================================================================
-- Pruebas de caja y bancos (docs/PLAN-CONTABILIDAD.md, fase 2).
-- Corre después de rls.test.sql y contabilidad.test.sql, que dejan el esquema
-- "pruebas", los usuarios y los atajos pruebas.cuenta / vigente / linea.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Libros vacíos y una feria propia, abierta, con lista de precios.
truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
delete from public.periodos_contables;
update public.tipos_comprobante set ultimo_numero = 0;

insert into public.eventos (nombre, fecha_inicio, estado) values ('Feria de caja', privado.hoy_bogota(), 'en_curso');
insert into public.evento_productos (evento_id, presentacion_id, precio_unitario)
select e.id, pr.id, 8000 from public.eventos e, public.presentaciones pr where e.nombre = 'Feria de caja';

create function pruebas.caja() returns bigint
language sql stable as $$ select id from public.cuentas_tesoreria where tipo = 'caja'; $$;
create function pruebas.banco() returns bigint
language sql stable as $$ select id from public.cuentas_tesoreria where tipo = 'banco'; $$;
create function pruebas.feria() returns bigint
language sql stable as $$ select id from public.eventos where nombre = 'Feria de caja'; $$;
create function pruebas.metodo(p_nombre text) returns bigint
language sql stable as $$ select id from public.metodos_pago where nombre = p_nombre; $$;
create function pruebas.categoria(p_nombre text) returns bigint
language sql stable as $$ select id from public.categorias_finanzas where nombre = p_nombre; $$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== Caja y bancos: estructura y datos de partida'
select pruebas.afirmar((select dias_max_efectivo = 3 and fondo_caja = 0 from public.ajustes_contables), 'avisa a los 3 días y el fondo de caja arranca en cero');
select pruebas.afirmar((select count(*) from public.tipos_comprobante where codigo in ('TR', 'AJ')) = 2, 'existen los comprobantes de traslado y de ajuste');
select pruebas.afirmar((select count(*) from (
  select evento from public.reglas_contables where evento in ('traslado_tesoreria', 'sobrante_caja', 'faltante_caja') group by evento
  having count(*) filter (where lado = 'debito') = 1 and count(*) filter (where lado = 'credito') = 1) x) = 3,
  'cada hecho nuevo tiene su débito y su crédito');
select pruebas.afirmar((
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in ('traslados_tesoreria', 'arqueos_caja') and c.relrowsecurity) = 2,
  'las tablas nuevas tienen RLS');
select pruebas.afirmar((
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'privado') and has_function_privilege('anon', p.oid, 'execute')) = 0,
  'anon no ejecuta ninguna función');
select pruebas.afirmar(
  not has_table_privilege('authenticated', 'public.traslados_tesoreria', 'insert')
  and not has_table_privilege('authenticated', 'public.arqueos_caja', 'insert')
  and not has_table_privilege('authenticated', 'public.arqueos_caja', 'delete'),
  'nadie escribe directo en traslados ni en conteos');

\echo '== db:tes-01 El saldo de cada cuenta es el del mayor y cada movimiento enlaza a su origen'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
set local role authenticated;
do $$
declare
  v_ingreso bigint;
  v_gasto bigint;
  v_filas integer;
begin
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('ingreso', pruebas.categoria('Otros ingresos'), 'Venta de cartón', 500000, pruebas.metodo('Efectivo'))
  returning id into v_ingreso;
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', pruebas.categoria('Servicios'), 'Recibo del agua', 120000, pruebas.metodo('Efectivo'))
  returning id into v_gasto;
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', pruebas.categoria('Servicios'), 'Internet', 80000, pruebas.metodo('Transferencia'));

  -- La operadora con Finanzas ve la caja, no el banco.
  perform pruebas.afirmar((select count(*) = 1 and min(tipo) = 'caja' and min(saldo) = 380000 from public.saldos_tesoreria()),
    'la operadora ve solo la caja, con su saldo');
  select count(*) into v_filas from public.movimientos_tesoreria(pruebas.caja(), privado.hoy_bogota(), privado.hoy_bogota());
  perform pruebas.afirmar(v_filas = 3, 've el saldo anterior y los dos movimientos de la caja');
  perform pruebas.afirmar((
    select count(*) = 2 and bool_and(puede_abrir) and bool_and(origen_tabla = 'movimientos_financieros')
      and bool_and(origen_id in (v_ingreso, v_gasto))
    from public.movimientos_tesoreria(pruebas.caja(), privado.hoy_bogota(), privado.hoy_bogota()) where fecha is not null),
    'cada movimiento enlaza al registro que lo originó');
  perform pruebas.afirmar((
    select saldo from public.movimientos_tesoreria(pruebas.caja(), privado.hoy_bogota(), privado.hoy_bogota())
    where descripcion = 'Recibo del agua') = 380000, 'el saldo corrido termina en el saldo de la caja');
  perform pruebas.afirmar((
    select entra = 500000 and sale = 0 from public.movimientos_tesoreria(pruebas.caja(), privado.hoy_bogota(), privado.hoy_bogota())
    where descripcion = 'Venta de cartón'), 'se muestra como plata que entra o que sale');
  begin
    perform * from public.movimientos_tesoreria(pruebas.banco(), privado.hoy_bogota(), privado.hoy_bogota());
    raise exception 'FALLO: la operadora vio los movimientos del banco';
  exception when insufficient_privilege then raise notice 'ok  la operadora no ve los movimientos del banco';
  end;

  -- La administración ve las dos y coinciden con el balance de prueba.
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) = 2 from public.saldos_tesoreria()), 'la administración ve la caja y el banco');
  perform pruebas.afirmar((
    select bool_and(s.saldo = b.saldo_final) and count(*) = 2
    from public.saldos_tesoreria() s
    join public.cuentas_tesoreria t on t.id = s.id
    join public.informe_balance_prueba(privado.hoy_bogota(), privado.hoy_bogota()) b on b.cuenta_id = t.cuenta_id),
    'el saldo de cada una es igual al del mayor');
  perform pruebas.afirmar((select saldo from public.saldos_tesoreria() where tipo = 'banco') = -80000, 'el banco baja con lo pagado por transferencia');

  -- La contadora también; quien solo atiende ferias, no.
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) = 2 from public.saldos_tesoreria()), 'la contadora ve la caja y el banco');
  perform pruebas.afirmar((select count(*) = 2 from public.movimientos_tesoreria(pruebas.banco(), privado.hoy_bogota(), privado.hoy_bogota())),
    'y los movimientos del banco');
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  set local role authenticated;
  begin
    perform * from public.saldos_tesoreria();
    raise exception 'FALLO: alguien sin permiso de finanzas vio los saldos';
  exception when insufficient_privilege then raise notice 'ok  sin permiso de finanzas no se ven los saldos';
  end;
end $$;
rollback;

\echo '== db:tes-01 Las ventas de una feria se juntan por día'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
do $$
begin
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid, creado_por)
  values (pruebas.feria(), 1, 1, 8000, gen_random_uuid(), '00000000-0000-0000-0000-0000000000f1'),
         (pruebas.feria(), 1, 2, 8000, gen_random_uuid(), '00000000-0000-0000-0000-0000000000f1');
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  perform pruebas.afirmar((
    select count(*) = 1 and min(entra) = 24000 and min(origen_tabla) = 'eventos' and min(origen_id) = pruebas.feria()
      and min(descripcion) = 'Ventas en feria · Feria de caja' and bool_and(puede_abrir)
    from public.movimientos_tesoreria(pruebas.caja(), privado.hoy_bogota(), privado.hoy_bogota()) where fecha is not null),
    'dos ventas de la misma feria y día salen en un solo renglón que lleva a la feria');
end $$;
rollback;

\echo '== db:tes-02 Consignación: una sola aunque llegue dos veces'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
set local role authenticated;
do $$
declare
  v_uuid uuid := gen_random_uuid();
  v_id bigint;
  v_otra bigint;
  v_c bigint;
  v_retiro bigint;
begin
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('ingreso', pruebas.categoria('Otros ingresos'), 'Plata en caja', 400000, pruebas.metodo('Efectivo'));

  v_id := public.registrar_traslado(pruebas.caja(), pruebas.banco(), 300000, null, 'Consignación del lunes', v_uuid);
  v_otra := public.registrar_traslado(pruebas.caja(), pruebas.banco(), 300000, null, 'Consignación del lunes', v_uuid);
  perform pruebas.afirmar(v_id = v_otra and (select count(*) from public.traslados_tesoreria) = 1, 'la misma consignación enviada dos veces queda una sola vez');
  perform pruebas.afirmar((select saldo from public.saldos_tesoreria()) = 100000, 'la caja baja con lo consignado');

  reset role;
  v_c := pruebas.vigente('traslados_tesoreria', v_id);
  perform pruebas.afirmar((select count(*) from public.comprobantes where tipo = 'TR') = 1, 'y un solo comprobante');
  perform pruebas.afirmar((select tipo = 'TR' and fecha = privado.hoy_bogota() and descripcion like 'Consignación de %' from public.comprobantes where id = v_c),
    'es un comprobante de traslado con la fecha de la consignación');
  perform pruebas.afirmar(pruebas.linea(v_c, '111005', 'debito', 300000) and pruebas.linea(v_c, '110505', 'credito', 300000),
    'entra al banco y sale de la caja');

  -- Límites para quien no es administración.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  set local role authenticated;
  begin
    perform public.registrar_traslado(pruebas.banco(), pruebas.caja(), 50000, null, null, gen_random_uuid());
    raise exception 'FALLO: la operadora registró un retiro del banco';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la operadora solo registra plata que sale de la caja';
  end;
  begin
    perform public.registrar_traslado(pruebas.caja(), pruebas.banco(), 1000, privado.hoy_bogota() + 1, null, gen_random_uuid());
    raise exception 'FALLO: aceptó una fecha futura';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  no acepta fechas futuras';
  end;
  begin
    perform public.registrar_traslado(pruebas.caja(), pruebas.banco(), 1000, privado.hoy_bogota() - 400, null, gen_random_uuid());
    raise exception 'FALLO: aceptó una fecha anterior al inicio de la contabilidad';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  ni fechas anteriores al inicio de la contabilidad';
  end;
  begin
    perform public.registrar_traslado(pruebas.caja(), pruebas.caja(), 1000, null, null, gen_random_uuid());
    raise exception 'FALLO: aceptó un traslado de una caja a sí misma';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la plata debe salir de un lado y entrar a otro';
  end;
  perform pruebas.afirmar((select count(*) from public.traslados_tesoreria) = 1, 'lo rechazado no deja rastro');

  -- Soporte: en la carpeta propia.
  perform public.adjuntar_soporte_traslado(v_id, '00000000-0000-0000-0000-0000000000a9/consignacion.jpg');
  perform pruebas.afirmar((select soporte_path is not null from public.traslados_tesoreria where id = v_id), 'quien la registró adjunta el soporte');
  begin
    perform public.adjuntar_soporte_traslado(v_id, '00000000-0000-0000-0000-00000000000a/ajeno.jpg');
    raise exception 'FALLO: adjuntó un soporte de la carpeta de otra persona';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el soporte debe estar en la carpeta propia';
  end;
  begin
    perform public.anular_traslado(v_id);
    raise exception 'FALLO: la operadora anuló un traslado';
  exception when insufficient_privilege then raise notice 'ok  la operadora no anula traslados';
  end;

  -- Quien solo atiende ferias no mueve plata ni ve los traslados.
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) from public.traslados_tesoreria) = 0, 'sin permiso de finanzas no se ven los traslados');
  begin
    perform public.registrar_traslado(pruebas.caja(), pruebas.banco(), 1000, null, null, gen_random_uuid());
    raise exception 'FALLO: alguien sin permiso registró un traslado';
  exception when insufficient_privilege then raise notice 'ok  sin permiso de finanzas no se registran traslados';
  end;

  -- La administración sí retira del banco y anula.
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  v_retiro := public.registrar_traslado(pruebas.banco(), pruebas.caja(), 50000, null, null, gen_random_uuid());
  perform pruebas.afirmar((select saldo from public.saldos_tesoreria() where tipo = 'caja') = 150000, 'la administración registra un retiro del banco a la caja');
  perform public.anular_traslado(v_retiro);
  reset role;
  perform pruebas.afirmar(
    (select count(*) from public.traslados_tesoreria where id = v_retiro) = 0
    and (select count(*) from public.comprobantes where reversa_de is not null and origen_tabla = 'traslados_tesoreria') = 1
    and privado.saldo_tesoreria(pruebas.caja()) = 100000,
    'anular un traslado lo reversa y devuelve los saldos');
end $$;
rollback;

\echo '== db:tes-02 Un traslado en un mes cerrado se rechaza completo; la contadora abre el soporte'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_id bigint;
  v_anio int := extract(year from privado.hoy_bogota());
  v_mes int := extract(month from privado.hoy_bogota());
begin
  v_id := public.registrar_traslado(pruebas.caja(), pruebas.banco(), 10000, null, null, gen_random_uuid());
  perform public.cerrar_periodo(v_anio, v_mes);
  begin
    perform public.registrar_traslado(pruebas.caja(), pruebas.banco(), 20000, null, null, gen_random_uuid());
    raise exception 'FALLO: registró un traslado en un mes cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%ya está cerrado%', 'un traslado en un mes cerrado se rechaza con el motivo');
  end;
  perform pruebas.afirmar((select count(*) from public.traslados_tesoreria) = 1 and (select count(*) from public.cola_contable where estado = 'error') = 0,
    'y no queda guardado ni pendiente');
  begin
    perform public.anular_traslado(v_id);
    raise exception 'FALLO: anuló un traslado de un mes cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  un traslado de un mes cerrado no se anula';
  end;

  reset role;
  insert into storage.objects (bucket_id, name) values ('comprobantes', '00000000-0000-0000-0000-0000000000a9/soporte-tes.jpg');
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) from storage.objects where name like '%soporte-tes.jpg') = 1, 'la contadora puede abrir los soportes');
  begin
    insert into storage.objects (bucket_id, name) values ('comprobantes', '00000000-0000-0000-0000-0000000000a7/colado.jpg');
    raise exception 'FALLO: la contadora subió un archivo';
  exception when insufficient_privilege then raise notice 'ok  pero no sube archivos';
  end;
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) from storage.objects where name like '%soporte-tes.jpg') = 0, 'quien no lleva la contabilidad sigue sin ver soportes ajenos');
end $$;
rollback;

\echo '== db:tes-03 Venta de feria que llega después: entra a la caja con su fecha; si el mes ya cerró, queda por contabilizar'
begin;
update public.ajustes_contables set fecha_inicio_contable = privado.hoy_bogota() - 90;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
do $$
declare
  v_mes_pasado date := (date_trunc('month', privado.hoy_bogota()) - interval '1 day')::date;
  v_venta bigint;
  v_tarde bigint;
  v_c bigint;
begin
  -- Vendida sin conexión el mes pasado, sincronizada hoy.
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, metodo_pago_id, vendido_en, client_uuid, creado_por)
  values (pruebas.feria(), 1, 2, 8000, pruebas.metodo('Efectivo'), (v_mes_pasado::text || ' 12:00:00-05')::timestamptz,
          gen_random_uuid(), '00000000-0000-0000-0000-0000000000f1')
  returning id into v_venta;
  reset role;
  v_c := pruebas.vigente('evento_ventas', v_venta);
  perform pruebas.afirmar((select fecha = v_mes_pasado from public.comprobantes where id = v_c), 'la venta entra con la fecha en que se vendió, no la de sincronización');
  perform pruebas.afirmar(pruebas.linea(v_c, '110505', 'debito', 16000), 'y entra a la caja');

  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  perform pruebas.afirmar((
    select count(*) = 1 and min(entra) = 16000
    from public.movimientos_tesoreria(pruebas.caja(), v_mes_pasado, v_mes_pasado) where fecha = v_mes_pasado),
    'aparece en los movimientos de la caja de ese día');
  perform public.cerrar_periodo(extract(year from v_mes_pasado)::int, extract(month from v_mes_pasado)::int);
  reset role;

  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  set local role authenticated;
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, metodo_pago_id, vendido_en, client_uuid, creado_por)
  values (pruebas.feria(), 1, 1, 8000, pruebas.metodo('Efectivo'), (v_mes_pasado::text || ' 15:00:00-05')::timestamptz,
          gen_random_uuid(), '00000000-0000-0000-0000-0000000000f1')
  returning id into v_tarde;
  reset role;
  perform pruebas.afirmar((select count(*) from public.evento_ventas where id = v_tarde) = 1, 'una venta que llega a un mes cerrado no se rechaza');
  perform pruebas.afirmar((select estado = 'error' and motivo like '%ya está cerrado%' from public.cola_contable where origen_tabla = 'evento_ventas' and origen_id = v_tarde),
    'queda por contabilizar con el motivo');
  perform pruebas.afirmar(privado.saldo_tesoreria(pruebas.caja()) = 16000, 'y la caja no cambia hasta que se resuelva');
end $$;
rollback;

\echo '== db:tes-04 Contar la caja: la diferencia queda como sobrante o faltante'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
set local role authenticated;
do $$
declare
  v_uuid uuid := gen_random_uuid();
  v_r jsonb;
  v_c bigint;
begin
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('ingreso', pruebas.categoria('Otros ingresos'), 'Plata en caja', 200000, pruebas.metodo('Efectivo'));

  -- Sobra.
  v_r := public.registrar_arqueo(pruebas.caja(), 205000, 'Conteo de la tarde', v_uuid);
  perform pruebas.afirmar((v_r ->> 'esperado')::numeric = 200000 and (v_r ->> 'diferencia')::numeric = 5000, 'el conteo compara con lo que dicen los libros');
  perform pruebas.afirmar(public.registrar_arqueo(pruebas.caja(), 205000, null, v_uuid) = v_r and (select count(*) from public.arqueos_caja) = 1,
    'el mismo conteo enviado dos veces queda una sola vez');
  reset role;
  v_c := pruebas.vigente('arqueos_caja', (v_r ->> 'id')::bigint);
  perform pruebas.afirmar((select tipo = 'AJ' and evento = 'sobrante_caja' from public.comprobantes where id = v_c), 'el sobrante queda en un comprobante de ajuste');
  perform pruebas.afirmar(pruebas.linea(v_c, '110505', 'debito', 5000) and pruebas.linea(v_c, '429505', 'credito', 5000), 'sube la caja contra ingresos diversos');

  -- Falta.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  set local role authenticated;
  v_r := public.registrar_arqueo(pruebas.caja(), 198000, null, gen_random_uuid());
  perform pruebas.afirmar((v_r ->> 'esperado')::numeric = 205000 and (v_r ->> 'diferencia')::numeric = -7000, 'el siguiente conteo parte del saldo ya ajustado');
  reset role;
  v_c := pruebas.vigente('arqueos_caja', (v_r ->> 'id')::bigint);
  perform pruebas.afirmar((select evento = 'faltante_caja' from public.comprobantes where id = v_c)
    and pruebas.linea(v_c, '539595', 'debito', 7000) and pruebas.linea(v_c, '110505', 'credito', 7000), 'el faltante baja la caja contra faltantes');
  perform pruebas.afirmar(privado.saldo_tesoreria(pruebas.caja()) = 198000, 'después de contar, los libros dicen lo que hay');

  -- Cuadra.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  set local role authenticated;
  v_r := public.registrar_arqueo(pruebas.caja(), 198000, null, gen_random_uuid());
  reset role;
  perform pruebas.afirmar((v_r ->> 'diferencia')::numeric = 0 and (select count(*) from public.comprobantes where tipo = 'AJ') = 2
    and (select count(*) from public.arqueos_caja) = 3, 'si cuadra, queda el conteo y no hay comprobante');

  -- Límites.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  set local role authenticated;
  begin
    perform public.registrar_arqueo(pruebas.banco(), 1000, null, gen_random_uuid());
    raise exception 'FALLO: contó el banco como si fuera una caja';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  solo se cuentan las cajas';
  end;
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', pruebas.categoria('Servicios'), 'Pagado con Otro', 9000, pruebas.metodo('Otro'));
  begin
    perform public.registrar_arqueo(pruebas.caja(), 198000, null, gen_random_uuid());
    raise exception 'FALLO: contó la caja con registros por contabilizar';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  no se cuenta la caja con registros por contabilizar';
  end;

  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  set local role authenticated;
  begin
    perform public.registrar_arqueo(pruebas.caja(), 1000, null, gen_random_uuid());
    raise exception 'FALLO: alguien sin permiso contó la caja';
  exception when insufficient_privilege then raise notice 'ok  sin permiso de finanzas no se cuenta la caja';
  end;
  perform pruebas.afirmar((select count(*) from public.arqueos_caja) = 0, 'ni se ven los conteos de la caja');
end $$;
rollback;

\echo '== db:tes-04 Cerrar una feria: con efectivo, exige contarlo'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
do $$
declare
  v_e jsonb;
  v_r jsonb;
  v_c bigint;
  v_arqueo bigint;
begin
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, metodo_pago_id, client_uuid, creado_por)
  values (pruebas.feria(), 1, 2, 8000, null, gen_random_uuid(), '00000000-0000-0000-0000-0000000000f1'),
         (pruebas.feria(), 1, 1, 8000, pruebas.metodo('Nequi'), gen_random_uuid(), '00000000-0000-0000-0000-0000000000f1');
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id, evento_id)
  values ('gasto', pruebas.categoria('Transporte y domicilios'), 'Taxi a la feria', 3000, pruebas.metodo('Efectivo'), pruebas.feria()),
         ('gasto', pruebas.categoria('Transporte y domicilios'), 'Parqueadero por Nequi', 4000, pruebas.metodo('Nequi'), pruebas.feria());

  v_e := public.efectivo_evento(pruebas.feria());
  perform pruebas.afirmar((v_e ->> 'ventas')::numeric = 16000 and (v_e ->> 'gastos')::numeric = 3000
    and (v_e ->> 'esperado')::numeric = 13000 and (v_e ->> 'hubo')::boolean,
    'el efectivo de la feria es lo vendido en efectivo menos lo gastado en efectivo (Nequi no cuenta)');

  begin
    update public.eventos set estado = 'cerrado' where id = pruebas.feria();
    raise exception 'FALLO: cerró una feria con efectivo sin contarlo';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  una feria con efectivo no se cierra cambiando el estado a mano';
  end;
  begin
    perform public.cerrar_evento(pruebas.feria());
    raise exception 'FALLO: cerró una feria con efectivo sin conteo';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  ni por la función, si no trae el conteo';
  end;
  begin
    perform public.cerrar_evento(pruebas.feria(), 20000, 5000, null, 12000, gen_random_uuid());
    raise exception 'FALLO: cerró con un valor esperado que ya cambió';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like 'Llegaron ventas%', 'si llegaron ventas mientras contaba, pide volver a contar');
  end;

  v_r := public.cerrar_evento(pruebas.feria(), 20000, 5000, 'Cierre', 13000, gen_random_uuid());
  v_arqueo := (v_r ->> 'arqueo_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'diferencia')::numeric = 2000, 'la diferencia es lo contado menos la base y menos lo esperado');
  perform pruebas.afirmar((select estado = 'cerrado' from public.eventos where id = pruebas.feria()), 'la feria queda cerrada');
  perform pruebas.afirmar((public.cerrar_evento(pruebas.feria(), 1, 0)) ->> 'arqueo_id' = v_arqueo::text
    and (select count(*) from public.arqueos_caja) = 1, 'cerrarla otra vez no repite el conteo');
  reset role;
  v_c := pruebas.vigente('arqueos_caja', v_arqueo);
  perform pruebas.afirmar((select evento = 'sobrante_caja' and descripcion like '%Feria de caja%' from public.comprobantes where id = v_c)
    and pruebas.linea(v_c, '110505', 'debito', 2000), 'el sobrante de la feria queda contabilizado en la caja');

  -- Quien atiende la feria ve el resultado, pero no la cierra.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) = 1 and min(diferencia) = 2000 from public.arqueos_caja where evento_id = pruebas.feria()),
    'quien atiende la feria ve el resultado del conteo');
  begin
    perform public.cerrar_evento(pruebas.feria(), 1, 0);
    raise exception 'FALLO: alguien que no es la administración cerró una feria';
  exception when insufficient_privilege then raise notice 'ok  solo la administración cierra una feria';
  end;

  -- Reabrir deshace el conteo.
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  update public.eventos set estado = 'en_curso' where id = pruebas.feria();
  reset role;
  perform pruebas.afirmar((select count(*) from public.arqueos_caja) = 0 and (select count(*) from public.comprobantes where reversa_de = v_c) = 1
    and privado.saldo_tesoreria(pruebas.caja()) = 13000, 'reabrir la feria borra el conteo y reversa su ajuste');
end $$;
rollback;

\echo '== db:tes-04 Feria sin efectivo, método sin caja y conteo en un mes cerrado'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
do $$
declare
  v_venta bigint;
  v_anio int := extract(year from privado.hoy_bogota());
  v_mes int := extract(month from privado.hoy_bogota());
begin
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, metodo_pago_id, client_uuid, creado_por)
  values (pruebas.feria(), 1, 1, 8000, pruebas.metodo('Otro'), gen_random_uuid(), '00000000-0000-0000-0000-0000000000f1')
  returning id into v_venta;
  perform pruebas.afirmar(not ((public.efectivo_evento(pruebas.feria())) ->> 'hubo')::boolean, 'un método sin caja asignada no cuenta como efectivo');

  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  perform pruebas.afirmar((public.cerrar_evento(pruebas.feria())) ->> 'arqueo_id' is null, 'una feria sin efectivo se cierra sin conteo');
  perform pruebas.afirmar((select estado = 'cerrado' from public.eventos where id = pruebas.feria()), 'y queda cerrada');
  update public.eventos set estado = 'en_curso' where id = pruebas.feria();
  delete from public.evento_ventas where id = v_venta;

  -- Ahora con efectivo y con el mes cerrado después del conteo.
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid)
  values (pruebas.feria(), 1, 1, 8000, gen_random_uuid());
  perform public.cerrar_evento(pruebas.feria(), 7000, 0);
  perform public.cerrar_periodo(v_anio, v_mes);
  begin
    update public.eventos set estado = 'en_curso' where id = pruebas.feria();
    raise exception 'FALLO: reabrió una feria cuyo conteo está en un mes cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like 'No se puede reabrir la feria%', 'una feria cuyo conteo está en un mes cerrado no se reabre');
  end;
end $$;
rollback;

\echo '== Reiniciar la práctica vuelve a asentar traslados y conteos'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
values ('ingreso', pruebas.categoria('Otros ingresos'), 'Plata en caja', 100000, pruebas.metodo('Efectivo'));
select public.registrar_traslado(pruebas.caja(), pruebas.banco(), 40000, null, null, gen_random_uuid());
select public.registrar_arqueo(pruebas.caja(), 61000, null, gen_random_uuid());
select public.registrar_arqueo(pruebas.caja(), 61000, null, gen_random_uuid());
set constraints all immediate;
set constraints all deferred;
do $$
begin
  perform public.reiniciar_contabilidad(privado.hoy_bogota(), false);
  perform pruebas.afirmar((select count(*) from public.comprobantes where tipo = 'TR') = 1, 'el traslado se vuelve a contabilizar');
  perform pruebas.afirmar((select count(*) from public.comprobantes where tipo = 'AJ') = 1, 'el conteo con diferencia también; el que cuadró, no');
  perform pruebas.afirmar(
    pruebas.linea((select id from public.comprobantes where tipo = 'TR'), '111005', 'debito', 40000)
    and pruebas.linea((select id from public.comprobantes where tipo = 'AJ'), '110505', 'debito', 1000),
    'con los mismos valores');
  perform pruebas.afirmar((select count(*) from public.cola_contable
    where origen_tabla in ('traslados_tesoreria', 'arqueos_caja') and estado <> 'contabilizado') = 0, 'y ninguno queda pendiente');
end $$;
rollback;

\echo '== Cada caja o banco con su propia cuenta'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a8');
set local role authenticated;
do $$
begin
  begin
    insert into public.cuentas_tesoreria (nombre, tipo, cuenta_id) values ('Otra caja', 'caja', pruebas.cuenta('110505'));
    raise exception 'FALLO: creó una segunda caja con la misma cuenta contable';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  dos cajas no comparten cuenta contable';
  end;
  update public.ajustes_contables set dias_max_efectivo = 5, fondo_caja = 150000;
  perform pruebas.afirmar((select dias_max_efectivo = 5 and fondo_caja = 150000 from public.ajustes_contables), 'quien lleva la contabilidad cambia los días y el fondo de caja');
end $$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
set local role authenticated;
do $$
begin
  update public.ajustes_contables set fondo_caja = 999;
  perform pruebas.afirmar((select fondo_caja = 0 from public.ajustes_contables), 'la operadora no cambia el fondo de caja');
end $$;
rollback;

\echo '== Aviso de efectivo guardado: saldo antes del corte y salidas después'
begin;
update public.ajustes_contables set fecha_inicio_contable = privado.hoy_bogota() - 30;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
begin
  insert into public.movimientos_financieros (fecha, tipo, categoria_id, concepto, valor, metodo_pago_id) values
    (privado.hoy_bogota() - 10, 'ingreso', pruebas.categoria('Otros ingresos'), 'Hace diez días', 300000, pruebas.metodo('Efectivo')),
    (privado.hoy_bogota() - 3, 'ingreso', pruebas.categoria('Otros ingresos'), 'Hace tres días', 50000, pruebas.metodo('Efectivo')),
    (privado.hoy_bogota(), 'gasto', pruebas.categoria('Servicios'), 'Hoy', 20000, pruebas.metodo('Efectivo'));
  perform public.registrar_traslado(pruebas.caja(), pruebas.banco(), 100000, privado.hoy_bogota() - 1, null, gen_random_uuid());
  perform pruebas.afirmar((
    select saldo = 230000 and saldo_corte = 300000 and salidas_despues_corte = 120000
    from public.saldos_tesoreria() where tipo = 'caja'),
    'lo que entró hace más de 3 días menos lo que ha salido desde entonces: 180.000 por consignar');
end $$;
rollback;

\echo '== Todas las pruebas de caja y bancos pasaron'
