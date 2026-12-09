-- =============================================================================
-- Pruebas de estados financieros, cierre y equipos
-- (docs/PLAN-CONTABILIDAD.md, fase 7: db:ef-01 a db:ef-06).
-- Corre después de rls, contabilidad y tesorería, que dejan el esquema
-- "pruebas", los usuarios y los atajos (ser, afirmar, cuenta, linea).
-- Usa años ya terminados: A2 es hace dos años y A1 el año pasado.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Libros vacíos.
truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
delete from public.periodos_contables;
update public.tipos_comprobante set ultimo_numero = 0;

insert into public.terceros (nombre, es_socio) values ('Socia de prueba', true);

create function pruebas.ef_a2() returns integer
language sql stable as $$ select extract(year from privado.hoy_bogota())::integer - 2; $$;
create function pruebas.ef_a1() returns integer
language sql stable as $$ select extract(year from privado.hoy_bogota())::integer - 1; $$;
-- La contabilidad de estas pruebas empieza hace dos años.
create function pruebas.ef_empezar() returns void
language sql security definer as $$
  update public.ajustes_contables set fecha_inicio_contable = make_date(pruebas.ef_a2(), 1, 1) where id = 1;
$$;
create function pruebas.ef_tercero(p_codigo text) returns bigint
language sql stable security definer as $$
  select case when c.exige_tercero then (select id from public.terceros where nombre = 'Socia de prueba') end
  from public.cuentas_contables c where c.codigo = p_codigo;
$$;
-- Una nota contable de dos líneas.
create function pruebas.ef_nota(p_fecha date, p_debe text, p_haber text, p_valor numeric, p_tipo text default 'NC')
returns bigint
language sql as $$
  select public.registrar_nota_contable(p_tipo, p_fecha, 'Prueba ' || p_debe || ' contra ' || p_haber, jsonb_build_array(
    jsonb_build_object('cuenta_id', pruebas.cuenta(p_debe), 'tercero_id', pruebas.ef_tercero(p_debe), 'debito', p_valor, 'credito', 0),
    jsonb_build_object('cuenta_id', pruebas.cuenta(p_haber), 'tercero_id', pruebas.ef_tercero(p_haber), 'debito', 0, 'credito', p_valor)));
$$;
create function pruebas.ef_vigente(p_tabla text, p_id bigint) returns bigint
language sql stable security definer as $$ select privado.comprobante_vigente(p_tabla, p_id); $$;
-- Saldo de una cuenta, al débito.
create function pruebas.ef_saldo(p_codigo text) returns numeric
language sql stable security definer as $$
  select coalesce(sum(l.debito - l.credito), 0) from public.comprobante_lineas l
  join public.cuentas_contables c on c.id = l.cuenta_id where c.codigo = p_codigo;
$$;
create function pruebas.ef_equipo(p_descripcion text, p_fecha date, p_costo numeric, p_vida integer default null, p_uso text default null, p_residual numeric default 0)
returns bigint
language sql as $$
  select public.guardar_activo(null, jsonb_build_object(
    'descripcion', p_descripcion, 'fecha_compra', p_fecha, 'costo', p_costo,
    'vida_util_meses', p_vida, 'uso', p_uso, 'valor_residual', p_residual));
$$;
-- Lo que se le depreció a un equipo en un mes.
create function pruebas.ef_depreciado(p_activo bigint, p_anio integer, p_mes integer) returns numeric
language sql stable security definer as $$
  select coalesce(sum(d.valor), 0) from public.depreciacion_activos d
  join public.depreciaciones_mes m on m.id = d.depreciacion_id
  where d.activo_id = p_activo and m.anio = p_anio and m.mes = p_mes and m.estado = 'vigente';
$$;
-- El valor de un renglón de un estado.
create function pruebas.ef_fila(p_filas jsonb, p_codigo text, p_campo text default 'valor') returns numeric
language sql stable as $$
  select (f ->> p_campo)::numeric from jsonb_array_elements(p_filas) f where f ->> 'codigo' = p_codigo;
$$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== Estructura'
select pruebas.afirmar((select marco_contable = 'por_definir' from public.ajustes_contables), 'el marco contable nace por definir');
select pruebas.afirmar((select tarifa_renta = 35 and not tarifa_renta_confirmada from public.ajustes_tributarios), 'la tarifa de renta se siembra sin confirmar');
select pruebas.afirmar((select count(*) from privado.rubros_de_cuentas() where rubro_id is null) = 0, 'toda cuenta que recibe movimientos tiene renglón en los estados');
select pruebas.afirmar((
  select count(*) from privado.rubros_de_cuentas() m
  join public.cuentas_contables c on c.id = m.cuenta_id
  join public.rubros_ef r on r.id = m.rubro_id
  where (r.estado = 'situacion') <> (c.clase <= 3)) = 0, 'activo, pasivo y patrimonio van a situación financiera; el resto, a resultados');
select pruebas.afirmar((
  select r.codigo = 'depreciacion_acumulada' from privado.rubros_de_cuentas() m
  join public.rubros_ef r on r.id = m.rubro_id where m.cuenta_id = pruebas.cuenta('159205')), 'la depreciación acumulada va en su propio renglón (gana el prefijo más largo)');
select pruebas.afirmar((select count(*) from public.tipos_comprobante where codigo in ('DP', 'CI')) = 2, 'existen los comprobantes de depreciación y de cierre');

\echo '== db:ef-03 Cierre de mes'
begin;
select pruebas.ef_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_a int := pruebas.ef_a2();
  v_rev jsonb;
begin
  perform pruebas.ef_nota(make_date(v_a, 1, 10), '513595', '111005', 100000);
  insert into public.categorias_finanzas (nombre, tipo) values ('Sin cuenta de cierre', 'gasto');
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor)
  values ('gasto', (select id from public.categorias_finanzas where nombre = 'Sin cuenta de cierre'), 'Pendiente de cierre', 1000);

  v_rev := public.revision_cierre(v_a, 1);
  perform pruebas.afirmar((v_rev ->> 'por_contabilizar')::int = 1 and v_rev ->> 'estado' = 'abierto' and not (v_rev ->> 'mes_en_curso')::boolean,
    'la revisión del mes dice que hay un registro por contabilizar');
  begin
    perform public.cerrar_periodo(v_a, 1);
    raise exception 'FALLO: cerró el mes con la cola pendiente';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  con la cola pendiente el mes no se cierra (%)', sqlerrm;
  end;

  delete from public.movimientos_financieros where concepto = 'Pendiente de cierre';
  perform public.cerrar_periodo(v_a, 1);
  perform pruebas.afirmar((select estado = 'cerrado' from public.periodos_contables where anio = v_a and mes = 1), 'con la cola vacía el mes se cierra');
  perform pruebas.afirmar(public.revision_cierre(v_a, 1) ->> 'estado' = 'cerrado', 'la revisión lo muestra cerrado');
  begin
    perform pruebas.ef_nota(make_date(v_a, 1, 20), '513595', '111005', 5000);
    raise exception 'FALLO: entró un comprobante a un mes cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%ya está cerrado%', 'un mes cerrado no admite comprobantes');
  end;
  begin
    perform public.cerrar_periodo(v_a, 2);
    raise exception 'FALLO: cerró un mes sin movimientos ni depreciación';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm = 'Ese mes no tiene movimientos.', 'un mes sin movimientos ni depreciación no se cierra');
  end;
end $$;
rollback;

begin;
select pruebas.ef_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select pruebas.ef_nota(make_date(pruebas.ef_a2(), 1, 10), '513595', '111005', 100000);
select pruebas.ser('00000000-0000-0000-0000-0000000000a7');
do $$
begin
  perform pruebas.afirmar(public.revision_cierre(pruebas.ef_a2(), 1) ->> 'estado' = 'abierto', 'la contadora puede revisar el mes');
  perform public.cerrar_periodo(pruebas.ef_a2(), 1);
  raise exception 'FALLO: la contadora (solo lectura) cerró un mes';
exception when insufficient_privilege then raise notice 'ok  quien solo lee no cierra meses';
end $$;
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
do $$
begin
  perform public.revision_cierre(pruebas.ef_a2(), 1);
  raise exception 'FALLO: la operadora vio la revisión del cierre';
exception when insufficient_privilege then raise notice 'ok  la operadora no ve el cierre';
end $$;
rollback;

\echo '== db:ef-04 Depreciación en línea recta al cerrar el mes'
begin;
select pruebas.ef_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_a int := pruebas.ef_a2();
  v_batidora bigint;
  v_computador bigint;
  v_nevera bigint;
  v_dp bigint;
  v_rev jsonb;
  v_mes int;
begin
  v_batidora := pruebas.ef_equipo('Batidora de prueba', make_date(v_a, 1, 10), 1000000, 12, 'planta');
  v_computador := pruebas.ef_equipo('Computador de prueba', make_date(v_a, 1, 5), 650000, 6, 'administracion', 50000);
  v_nevera := pruebas.ef_equipo('Nevera de prueba', make_date(v_a, 1, 15), 500000);
  perform pruebas.afirmar((select count(*) from public.comprobantes) = 0, 'agregar un equipo que ya se tenía no genera comprobante');

  v_rev := public.revision_cierre(v_a, 1);
  perform pruebas.afirmar((v_rev #>> '{depreciacion,total}')::numeric = 183333.33
    and jsonb_array_length(v_rev -> 'equipos_sin_datos') = 1 and v_rev #>> '{equipos_sin_datos,0,descripcion}' = 'Nevera de prueba',
    'la revisión anuncia la depreciación y el equipo sin vida útil');

  -- El mes no tiene movimientos, pero sí depreciación: se cierra.
  perform public.cerrar_periodo(v_a, 1);
  select m.id into v_dp from public.depreciaciones_mes m where m.anio = v_a and m.mes = 1 and m.estado = 'vigente';
  perform pruebas.afirmar(pruebas.ef_depreciado(v_batidora, v_a, 1) = 83333.33 and pruebas.ef_depreciado(v_computador, v_a, 1) = 100000,
    'cada equipo se deprecia en línea recta: lo que falta entre los meses que quedan');
  perform pruebas.afirmar(
    pruebas.linea(pruebas.ef_vigente('depreciaciones_mes', v_dp), '730510', 'debito', 83333.33)
    and pruebas.linea(pruebas.ef_vigente('depreciaciones_mes', v_dp), '516005', 'debito', 100000)
    and pruebas.linea(pruebas.ef_vigente('depreciaciones_mes', v_dp), '159205', 'credito', 183333.33),
    'el comprobante lleva la de planta al costo de producción, la de administración al gasto, contra la depreciación acumulada');
  perform pruebas.afirmar((select c.tipo = 'DP' and c.fecha = make_date(v_a, 1, 31) and c.evento = 'depreciacion'
    from public.comprobantes c where c.id = pruebas.ef_vigente('depreciaciones_mes', v_dp)), 'es un comprobante de depreciación del último día del mes');
  perform pruebas.afirmar((select estado = 'cerrado' from public.periodos_contables where anio = v_a and mes = 1)
    and pruebas.ef_depreciado(v_nevera, v_a, 1) = 0, 'el equipo sin vida útil no bloquea el cierre ni se deprecia');

  perform public.cerrar_periodo(v_a, 2);
  perform pruebas.afirmar(pruebas.ef_saldo('159205') = -366666.66, 'febrero suma otra cuota');

  -- Reabrir deshace la depreciación; al volver a cerrar se calcula de nuevo.
  perform public.reabrir_periodo(v_a, 2);
  perform pruebas.afirmar(pruebas.ef_saldo('159205') = -183333.33
    and (select count(*) from public.depreciaciones_mes where anio = v_a and mes = 2 and estado = 'vigente') = 0,
    'reabrir el mes reversa su depreciación');

  -- La nevera se configura tarde: lo suyo se reparte en la vida que le queda (10 − 1 meses).
  perform public.guardar_activo(v_nevera, '{"vida_util_meses": 10, "uso": "planta"}');
  perform public.cerrar_periodo(v_a, 2);
  perform pruebas.afirmar(pruebas.ef_depreciado(v_nevera, v_a, 2) = 55555.56 and pruebas.ef_depreciado(v_batidora, v_a, 2) = 83333.33,
    'un equipo configurado tarde reparte su costo en los meses que le quedan');

  for v_mes in 3..12 loop
    perform public.cerrar_periodo(v_a, v_mes);
  end loop;
  perform pruebas.afirmar(pruebas.ef_depreciado(v_batidora, v_a, 12) between 83333.33 and 83333.34
    and (select sum(d.valor) = 1000000 and max(d.valor) - min(d.valor) <= 0.01 from public.depreciacion_activos d
         join public.depreciaciones_mes m on m.id = d.depreciacion_id and m.estado = 'vigente' where d.activo_id = v_batidora),
    'las cuotas no difieren en más de un centavo y el total da exacto');
  perform pruebas.afirmar(pruebas.ef_depreciado(v_computador, v_a, 6) = 100000 and pruebas.ef_depreciado(v_computador, v_a, 7) = 0,
    'al terminar su vida útil deja de depreciarse');
  perform pruebas.afirmar((select l.depreciado = 1000000 and l.meses_depreciados = 12 from public.lista_activos() l where l.id = v_batidora)
    and (select l.depreciado = 600000 from public.lista_activos() l where l.id = v_computador),
    'la lista de equipos muestra lo depreciado: todo el costo, menos el valor final');
  perform pruebas.afirmar(pruebas.ef_depreciado(v_nevera, v_a, 10) > 0 and pruebas.ef_depreciado(v_nevera, v_a, 11) = 0
    and (select l.depreciado = 500000 from public.lista_activos() l where l.id = v_nevera),
    'el equipo configurado tarde termina en su fecha, con todo depreciado');

  begin
    perform public.guardar_activo(v_batidora, '{"anular": true}');
    raise exception 'FALLO: anuló un equipo con depreciación registrada';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  un equipo con desgaste registrado no se anula (%)', sqlerrm;
  end;
  begin
    perform public.guardar_activo(v_batidora, '{"costo": 5}');
    perform pruebas.afirmar((select costo = 1000000 from public.activos_fijos where id = v_batidora), 'ni se le cambia el costo');
  end;
  begin
    perform public.guardar_activo(v_nevera, '{"vida_util_meses": 10, "uso": null}');
    raise exception 'FALLO: guardó la vida útil sin el uso';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la vida útil y el uso van juntos';
  end;
end $$;
set constraints all immediate;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a7');
set local role authenticated;
do $$
begin
  perform pruebas.afirmar((select count(*) from public.lista_activos()) >= 0, 'la contadora ve los equipos');
  perform public.guardar_activo(null, '{"descripcion": "No debería", "fecha_compra": "2026-01-01", "costo": 1000}');
  raise exception 'FALLO: la contadora (solo lectura) agregó un equipo';
exception when insufficient_privilege then raise notice 'ok  quien solo lee no cambia los equipos';
end $$;
rollback;

\echo '== db:ef-01 db:ef-02 db:ef-05 Estados financieros y cierre del año'
begin;
select pruebas.ef_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_a2 int := pruebas.ef_a2();
  v_a1 int := pruebas.ef_a1();
  v_i jsonb;
  v_cierre jsonb;
  v_ci bigint;
begin
  -- Hace dos años: apertura, una venta, un gasto y un equipo. Utilidad: 300.000.
  perform pruebas.ef_nota(make_date(v_a2, 1, 1), '111005', '310505', 2000000, 'AP');
  perform pruebas.ef_nota(make_date(v_a2, 3, 10), '111005', '412001', 500000);
  perform pruebas.ef_nota(make_date(v_a2, 4, 5), '513595', '111005', 200000);
  perform pruebas.ef_nota(make_date(v_a2, 5, 2), '152005', '111005', 300000);

  v_i := public.informe_estados_financieros(v_a2, 12);
  perform pruebas.afirmar((v_i #>> '{actual,situacion,cuadra}')::boolean
    and (v_i #>> '{actual,situacion,activo}')::numeric = 2300000
    and (v_i #>> '{actual,situacion,pasivo}')::numeric = 0
    and (v_i #>> '{actual,situacion,patrimonio}')::numeric = 2300000,
    'db:ef-01 activo es igual a pasivo más patrimonio');
  perform pruebas.afirmar(pruebas.ef_fila(v_i #> '{actual,situacion,filas}', 'efectivo') = 2000000
    and pruebas.ef_fila(v_i #> '{actual,situacion,filas}', 'equipos') = 300000
    and pruebas.ef_fila(v_i #> '{actual,situacion,filas}', 'capital') = 2000000
    and pruebas.ef_fila(v_i #> '{actual,situacion,filas}', 'resultado_periodo') = 300000,
    'cada cuenta cae en su renglón y el resultado sin cerrar aparece en el patrimonio');
  perform pruebas.afirmar((v_i #>> '{actual,resultados,ingresos}')::numeric = 500000
    and (v_i #>> '{actual,resultados,gastos}')::numeric = -200000
    and (v_i #>> '{actual,resultados,resultado}')::numeric = 300000,
    'el estado de resultados da ingresos, gastos y resultado');
  perform pruebas.afirmar(v_i -> 'anterior' = 'null'::jsonb and v_i ->> 'nota_anterior' like 'Primer año%',
    'db:ef-02 en el primer año la columna anterior va vacía, con su nota');
  perform pruebas.afirmar((v_i #>> '{actual,flujo,concilia}')::boolean
    and (v_i #>> '{actual,flujo,efectivo_inicial}')::numeric = 2000000
    and (v_i #>> '{actual,flujo,total_operacion}')::numeric = 300000
    and (v_i #>> '{actual,flujo,total_inversion}')::numeric = -300000
    and (v_i #>> '{actual,flujo,variacion}')::numeric = 0,
    'el flujo de efectivo concilia: la apertura es saldo inicial y el equipo es inversión');
  perform pruebas.afirmar(pruebas.ef_fila(v_i #> '{actual,patrimonio,filas}', 'capital', 'inicial') = 2000000
    and pruebas.ef_fila(v_i #> '{actual,patrimonio,filas}', 'capital', 'movimiento') = 0
    and pruebas.ef_fila(v_i #> '{actual,patrimonio,filas}', 'resultado_periodo', 'final') = 300000
    and (v_i #>> '{actual,patrimonio,final}')::numeric = 2300000,
    'los cambios en el patrimonio parten de la apertura y suman el resultado');
  perform pruebas.afirmar(v_i ->> 'marco' = 'por_definir' and v_i #>> '{notas,formula_costo}' = 'peps',
    'el informe trae el marco y la fórmula de costo para las notas');

  -- Cierre del año.
  begin
    perform public.cerrar_anio(v_a2);
    raise exception 'FALLO: cerró el año con meses abiertos';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el año no se cierra con meses abiertos (%)', sqlerrm;
  end;
  perform public.cerrar_periodo(v_a2, 1);
  perform public.cerrar_periodo(v_a2, 3);
  perform public.cerrar_periodo(v_a2, 4);
  perform public.cerrar_periodo(v_a2, 5);
  perform pruebas.afirmar((public.revision_anio(v_a2) ->> 'resultado')::numeric = 300000
    and (public.revision_anio(v_a2) ->> 'meses_abiertos')::int = 0 and (public.revision_anio(v_a2) ->> 'terminado')::boolean,
    'la revisión del año dice que está listo para cerrar');
  v_cierre := public.cerrar_anio(v_a2);
  v_ci := (v_cierre ->> 'comprobante_id')::bigint;
  perform pruebas.afirmar(pruebas.ef_saldo('412001') = 0 and pruebas.ef_saldo('513595') = 0,
    'db:ef-05 las cuentas de resultado quedan en cero');
  perform pruebas.afirmar(pruebas.ef_saldo('360505') = -300000 and (v_cierre ->> 'resultado')::numeric = 300000
    and (select c.tipo = 'CI' and c.fecha = make_date(v_a2, 12, 31) and c.evento = 'cierre_anual' from public.comprobantes c where c.id = v_ci),
    'y el resultado pasa a utilidad del ejercicio, con un comprobante de cierre del 31 de diciembre');
  perform pruebas.afirmar((select count(*) = 12 and bool_and(estado = 'cerrado') from public.periodos_contables where anio = v_a2),
    'los doce meses del año quedan cerrados');
  perform pruebas.afirmar((public.cerrar_anio(v_a2) ->> 'ya_estaba')::boolean
    and (select count(*) from public.comprobantes where evento = 'cierre_anual') = 1, 'cerrar dos veces no repite el comprobante');

  v_i := public.informe_estados_financieros(v_a2, 12);
  perform pruebas.afirmar((v_i #>> '{actual,situacion,cuadra}')::boolean and (v_i ->> 'anio_cerrado')::boolean
    and (v_i #>> '{actual,resultados,resultado}')::numeric = 300000
    and pruebas.ef_fila(v_i #> '{actual,situacion,filas}', 'resultado_periodo') = 300000
    and pruebas.ef_fila(v_i #> '{actual,situacion,filas}', 'resultados_acumulados') = 0,
    'después del cierre los estados dicen lo mismo y siguen cuadrando');
  perform pruebas.afirmar((
    select (x ->> 'valor')::numeric = 500000
    from jsonb_array_elements(public.informe_impuestos(make_date(v_a2, 1, 1), make_date(v_a2, 12, 31)) #> '{ica,cuentas}') x
    where x ->> 'codigo' = '412001'),
    'el cierre no cambia los ingresos del año que usa el informe de impuestos');

  begin
    perform pruebas.ef_nota(make_date(v_a2, 6, 15), '513595', '111005', 1000);
    raise exception 'FALLO: entró un comprobante a un año cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  ni un mes sin movimientos de un año cerrado admite comprobantes';
  end;
  begin
    perform public.reabrir_periodo(v_a2, 12);
    raise exception 'FALLO: reabrió un mes de un año cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%Reabre primero el año%', 'un mes de un año cerrado no se reabre sin reabrir el año');
  end;
  begin
    perform public.cerrar_anio(extract(year from privado.hoy_bogota())::int);
    raise exception 'FALLO: cerró un año que no ha terminado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  un año que no ha terminado no se cierra';
  end;

  -- El año pasado: pérdida de 50.000.
  perform pruebas.ef_nota(make_date(v_a1, 2, 10), '111005', '412001', 100000);
  perform pruebas.ef_nota(make_date(v_a1, 2, 15), '513595', '111005', 150000);
  v_i := public.informe_estados_financieros(v_a1, 12);
  perform pruebas.afirmar(v_i -> 'anterior' <> 'null'::jsonb and v_i ->> 'nota_anterior' is null
    and pruebas.ef_fila(v_i #> '{actual,situacion,filas}', 'efectivo') = 1950000
    and pruebas.ef_fila(v_i #> '{anterior,situacion,filas}', 'efectivo') = 2000000
    and (v_i #>> '{actual,resultados,resultado}')::numeric = -50000
    and (v_i #>> '{anterior,resultados,resultado}')::numeric = 300000,
    'db:ef-02 con dos años, cada renglón trae el año y el anterior');
  perform pruebas.afirmar((v_i #>> '{actual,situacion,cuadra}')::boolean and (v_i #>> '{anterior,situacion,cuadra}')::boolean
    and pruebas.ef_fila(v_i #> '{actual,situacion,filas}', 'resultados_acumulados') = 300000
    and pruebas.ef_fila(v_i #> '{actual,situacion,filas}', 'resultado_periodo') = -50000,
    'el resultado del año anterior pasa a acumulados y el del año va aparte');
  perform pruebas.afirmar((v_i #>> '{actual,flujo,concilia}')::boolean
    and (v_i #>> '{actual,flujo,efectivo_inicial}')::numeric = 2000000
    and (v_i #>> '{actual,flujo,variacion}')::numeric = -50000,
    'el flujo del segundo año arranca en el efectivo con que terminó el primero');

  perform public.cerrar_periodo(v_a1, 2);
  perform public.cerrar_anio(v_a1);
  perform pruebas.afirmar(pruebas.ef_saldo('360505') = 0 and pruebas.ef_saldo('370505') = -300000 and pruebas.ef_saldo('361005') = 50000,
    'al cerrar el segundo año, la utilidad anterior pasa a acumuladas y la pérdida del año queda en su cuenta');
  v_i := public.informe_estados_financieros(v_a1, 12);
  perform pruebas.afirmar((v_i #>> '{actual,situacion,cuadra}')::boolean
    and pruebas.ef_fila(v_i #> '{actual,situacion,filas}', 'resultados_acumulados') = 300000
    and pruebas.ef_fila(v_i #> '{actual,situacion,filas}', 'resultado_periodo') = -50000
    and (v_i #>> '{actual,patrimonio,final}')::numeric = 2250000,
    'db:ef-01 y los estados siguen cuadrando después del cierre');

  begin
    perform public.reabrir_anio(v_a2);
    raise exception 'FALLO: reabrió un año con el siguiente cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  los años se reabren del último hacia atrás (%)', sqlerrm;
  end;
  perform public.reabrir_anio(v_a1);
  perform pruebas.afirmar(pruebas.ef_saldo('412001') = -100000 and pruebas.ef_saldo('360505') = -300000 and pruebas.ef_saldo('361005') = 0
    and (select estado = 'reabierto' from public.cierres_anuales where anio = v_a1),
    'reabrir el año reversa el comprobante de cierre');
  perform public.cerrar_anio(v_a1);
  perform pruebas.afirmar(pruebas.ef_saldo('412001') = 0 and pruebas.ef_saldo('361005') = 50000
    and (select count(*) from public.cierres_anuales where anio = v_a1 and estado = 'vigente') = 1,
    'y se puede volver a cerrar');
end $$;
set constraints all immediate;
set constraints all deferred;
select pruebas.ser('00000000-0000-0000-0000-0000000000a8');
do $$
begin
  perform public.reabrir_anio(pruebas.ef_a1());
  raise exception 'FALLO: alguien que no es la administración reabrió un año';
exception when insufficient_privilege then raise notice 'ok  solo la administración reabre un año';
end $$;
select pruebas.ser('00000000-0000-0000-0000-0000000000a7');
do $$
begin
  perform pruebas.afirmar((public.informe_estados_financieros(pruebas.ef_a1(), 12) #>> '{actual,situacion,cuadra}')::boolean, 'la contadora ve los estados financieros');
  perform public.cerrar_anio(pruebas.ef_a1());
  raise exception 'FALLO: la contadora (solo lectura) cerró un año';
exception when insufficient_privilege then raise notice 'ok  quien solo lee no cierra años';
end $$;
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
do $$
begin
  perform public.informe_estados_financieros(pruebas.ef_a1(), 12);
  raise exception 'FALLO: la operadora vio los estados financieros';
exception when insufficient_privilege then raise notice 'ok  la operadora no ve los estados financieros';
end $$;
rollback;

\echo '== db:ef-06 Provisión de renta'
begin;
select pruebas.ef_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_a int := pruebas.ef_a1();
  v_id bigint;
  v_comp bigint;
  v_rev jsonb;
begin
  perform pruebas.ef_nota(make_date(v_a, 6, 10), '111005', '412001', 3000000);
  perform pruebas.ef_nota(make_date(v_a, 12, 5), '513595', '111005', 2000000);
  perform public.cerrar_periodo(v_a, 6);
  perform public.cerrar_periodo(v_a, 12);

  begin
    perform public.registrar_provision_renta(v_a, 1000000);
    raise exception 'FALLO: provisionó renta sin régimen definido';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  sin régimen ordinario no hay provisión de renta';
  end;
  perform public.guardar_ajustes_tributarios('{"regimen_empresa": "ordinario"}');
  begin
    perform public.registrar_provision_renta(v_a, 1000000);
    raise exception 'FALLO: provisionó renta con la tarifa sin confirmar';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like 'Confirma primero la tarifa%', 'con la tarifa sin confirmar no hay provisión');
  end;
  perform public.guardar_ajustes_tributarios('{"tarifa_renta": 35, "tarifa_renta_confirmada": true}');

  v_rev := public.revision_anio(v_a);
  perform pruebas.afirmar((v_rev ->> 'antes_de_impuestos')::numeric = 1000000 and v_rev -> 'provision' = 'null'::jsonb
    and (v_rev ->> 'tarifa_renta')::numeric = 35, 'la revisión del año propone la utilidad antes de impuestos');

  -- Diciembre ya está cerrado: la provisión entra igual, por ser del cierre.
  v_id := public.registrar_provision_renta(v_a, 1000000);
  v_comp := pruebas.ef_vigente('provisiones_renta', v_id);
  perform pruebas.afirmar(pruebas.linea(v_comp, '540505', 'debito', 350000) and pruebas.linea(v_comp, '240405', 'credito', 350000)
    and (select c.fecha = make_date(v_a, 12, 31) from public.comprobantes c where c.id = v_comp),
    'db:ef-06 la provisión se registra con la tarifa configurada, al 31 de diciembre');
  begin
    perform pruebas.ef_nota(make_date(v_a, 12, 20), '513595', '111005', 1000);
    raise exception 'FALLO: después de la provisión entró un comprobante cualquiera a diciembre';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  diciembre sigue cerrado para todo lo demás';
  end;
  begin
    perform public.registrar_provision_renta(v_a, 500000);
    raise exception 'FALLO: registró dos provisiones para el mismo año';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  una sola provisión por año';
  end;
  v_rev := public.revision_anio(v_a);
  perform pruebas.afirmar((v_rev ->> 'antes_de_impuestos')::numeric = 1000000 and (v_rev ->> 'impuestos')::numeric = 350000
    and (v_rev ->> 'resultado')::numeric = 650000 and (v_rev #>> '{provision,valor}')::numeric = 350000,
    'el impuesto baja el resultado, no la utilidad antes de impuestos');

  perform public.anular_provision_renta(v_id);
  perform pruebas.afirmar(pruebas.ef_saldo('240405') = 0 and pruebas.ef_saldo('540505') = 0
    and (select estado = 'anulada' from public.provisiones_renta where id = v_id), 'anular la provisión la reversa');

  v_id := public.registrar_provision_renta(v_a, 800000);
  perform pruebas.afirmar(pruebas.ef_saldo('240405') = -280000, 'se puede registrar otra con la base que diga la contadora');
  perform public.cerrar_anio(v_a);
  perform pruebas.afirmar(pruebas.ef_saldo('540505') = 0 and pruebas.ef_saldo('360505') = -720000, 'el cierre del año lleva la utilidad después del impuesto');
  begin
    perform public.anular_provision_renta(v_id);
    raise exception 'FALLO: anuló la provisión de un año cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  con el año cerrado la provisión no se cambia';
  end;
end $$;
set constraints all immediate;
set constraints all deferred;
select pruebas.ser('00000000-0000-0000-0000-0000000000a7');
do $$
begin
  perform public.registrar_provision_renta(pruebas.ef_a1(), 1000);
  raise exception 'FALLO: la contadora (solo lectura) registró una provisión';
exception when insufficient_privilege then raise notice 'ok  quien solo lee no registra la provisión';
end $$;
rollback;

\echo '== Renglones de los estados'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a8');
set local role authenticated;
do $$
declare
  v_ordinarios bigint := (select id from public.rubros_ef where codigo = 'ingresos_ordinarios');
  v_efectivo bigint := (select id from public.rubros_ef where codigo = 'efectivo');
begin
  perform pruebas.afirmar((select r.codigo = 'otros_ingresos' from public.rubros_de_cuentas() m
    join public.rubros_ef r on r.id = m.rubro_id where m.cuenta_id = pruebas.cuenta('429505') and not m.manual),
    'una cuenta va al renglón de su código');
  perform public.asignar_rubro_cuenta(pruebas.cuenta('429505'), v_ordinarios);
  perform pruebas.afirmar((select m.rubro_id = v_ordinarios and m.manual from public.rubros_de_cuentas() m where m.cuenta_id = pruebas.cuenta('429505')),
    'quien lleva la contabilidad puede pasarla a otro renglón');
  perform public.asignar_rubro_cuenta(pruebas.cuenta('429505'), null);
  perform pruebas.afirmar((select not m.manual from public.rubros_de_cuentas() m where m.cuenta_id = pruebas.cuenta('429505')),
    'y devolverla al que le toca');
  begin
    perform public.asignar_rubro_cuenta(pruebas.cuenta('429505'), v_efectivo);
    raise exception 'FALLO: puso una cuenta de ingresos en la situación financiera';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  una cuenta de resultados no va a la situación financiera';
  end;
end $$;
select pruebas.ser('00000000-0000-0000-0000-0000000000a7');
do $$
begin
  perform public.asignar_rubro_cuenta(pruebas.cuenta('429505'), null);
  raise exception 'FALLO: la contadora (solo lectura) cambió un renglón';
exception when insufficient_privilege then raise notice 'ok  quien solo lee no cambia los renglones';
end $$;
rollback;

\echo '== El reinicio de la práctica limpia el cierre'
begin;
select pruebas.ef_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_a int := pruebas.ef_a2();
  v_equipo bigint;
begin
  v_equipo := pruebas.ef_equipo('Equipo de reinicio', make_date(v_a, 1, 10), 1200000, 12, 'planta');
  perform pruebas.ef_nota(make_date(v_a, 1, 10), '111005', '412001', 500000);
  perform public.cerrar_periodo(v_a, 1);
  perform public.cerrar_anio(v_a);
  perform pruebas.afirmar((select count(*) from public.depreciaciones_mes) = 1 and (select count(*) from public.cierres_anuales) = 1,
    'hay una depreciación y un cierre de ensayo');
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
begin
  perform public.reiniciar_contabilidad(make_date(pruebas.ef_a2(), 1, 1), false);
  perform pruebas.afirmar((select count(*) from public.depreciaciones_mes) = 0 and (select count(*) from public.depreciacion_activos) = 0
    and (select count(*) from public.cierres_anuales) = 0 and (select count(*) from public.provisiones_renta) = 0,
    'reiniciar la práctica borra depreciaciones, cierres y provisiones');
  perform pruebas.afirmar((select l.depreciado = 0 and l.vida_util_meses = 12 from public.lista_activos() l where l.descripcion = 'Equipo de reinicio'),
    'los equipos conservan su vida útil y vuelven a empezar sin desgaste');
end $$;
rollback;

\echo '== Estados financieros, cierre y equipos: todas las pruebas pasaron'
