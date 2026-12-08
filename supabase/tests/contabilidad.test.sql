-- =============================================================================
-- Pruebas del motor contable (docs/PLAN-CONTABILIDAD.md, fase 1).
-- Corre después de rls.test.sql, que deja el esquema "pruebas" y los usuarios.
-- Cada bloque falla con "FALLO: ..." si una regla no se cumple.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a7', 'contadora@monet.test', '{"rol":"contador","activo":true,"nombre":"Contadora"}'),
  ('00000000-0000-0000-0000-0000000000a8', 'asesora@monet.test', '{"rol":"operador","activo":true,"permisos":{"contabilidad":true}}'),
  ('00000000-0000-0000-0000-0000000000a9', 'operadora@monet.test', '{"rol":"operador","activo":true,"permisos":{"finanzas":true,"pedidos":true}}');

-- rls.test.sql deja operaciones guardadas (y sus comprobantes). Estas pruebas
-- parten de libros vacíos.
truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
delete from public.periodos_contables;
update public.tipos_comprobante set ultimo_numero = 0;

-- Atajos de lectura para las afirmaciones (como superusuario).
create function pruebas.cuenta(p_codigo text) returns bigint
language sql stable as $$ select id from public.cuentas_contables where codigo = p_codigo; $$;

create function pruebas.vigente(p_tabla text, p_id bigint) returns bigint
language sql stable as $$ select privado.comprobante_vigente(p_tabla, p_id); $$;

-- ¿El comprobante tiene exactamente una línea a esa cuenta, por ese lado y valor?
create function pruebas.linea(p_comprobante bigint, p_codigo text, p_lado text, p_valor numeric) returns boolean
language sql stable as $$
  select count(*) = 1 from public.comprobante_lineas l
  join public.cuentas_contables c on c.id = l.cuenta_id
  where l.comprobante_id = p_comprobante and c.codigo = p_codigo
    and case p_lado when 'debito' then l.debito else l.credito end = p_valor;
$$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== Contabilidad: estructura y datos de partida'
select pruebas.afirmar((select count(*) from public.cuentas_contables where length(codigo) = 1 and not acepta_movimiento) = 7, 'siete clases de cuentas (1 a 7), agrupadoras');
select pruebas.afirmar((select count(*) from public.cuentas_contables where length(codigo) > 1 and cuenta_padre_id is null) = 0, 'cada cuenta cuelga de su clase');
select pruebas.afirmar((select count(*) from public.cuentas_tesoreria) = 2, 'una caja y un banco');
select pruebas.afirmar((select estado = 'practica' and fecha_inicio_contable = privado.hoy_bogota() from public.ajustes_contables), 'la contabilidad arranca en práctica, desde hoy');
select pruebas.afirmar((select count(*) from public.clientes where tercero_id is null) = 0, 'cada cliente tiene su tercero');
select pruebas.afirmar((select count(*) from public.reglas_contables r where r.origen_cuenta = 'fija'
  and not exists (select 1 from public.cuentas_contables c where c.id = r.cuenta_id and c.activo and c.acepta_movimiento)) = 0,
  'las reglas con cuenta fija apuntan a cuentas que reciben movimientos');
select pruebas.afirmar((select count(*) from (
  select evento from public.reglas_contables group by evento
  having count(*) filter (where lado = 'debito') = 0 or count(*) filter (where lado = 'credito') = 0) x) = 0,
  'cada hecho de la matriz tiene débito y crédito');

\echo '== db:cont-01 Un comprobante que no cuadra no entra'
begin;
do $$
declare
  v_periodo bigint;
  v_id bigint;
begin
  insert into public.periodos_contables (anio, mes) values (2027, 3) returning id into v_periodo;
  insert into public.comprobantes (tipo, numero, fecha, periodo_id, descripcion)
  values ('NC', 900, '2027-03-10', v_periodo, 'Descuadrado a propósito') returning id into v_id;
  insert into public.comprobante_lineas (comprobante_id, cuenta_id, debito, credito) values
    (v_id, pruebas.cuenta('110505'), 100, 0),
    (v_id, pruebas.cuenta('429505'), 0, 90);
  begin
    set constraints all immediate;
    raise exception 'FALLO: la base aceptó un comprobante descuadrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la base rechaza un comprobante descuadrado (%)', sqlerrm;
  end;
end $$;
rollback;

begin;
do $$
begin
  begin
    perform privado.asentar('NC', privado.hoy_bogota(), 'Una sola línea',
      jsonb_build_array(jsonb_build_object('cuenta_id', pruebas.cuenta('110505'), 'debito', 100, 'credito', 0)));
    raise exception 'FALLO: aceptó un comprobante de una sola línea';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  un comprobante necesita al menos dos líneas';
  end;
  begin
    perform privado.asentar('NC', privado.hoy_bogota(), 'A una agrupadora', jsonb_build_array(
      jsonb_build_object('cuenta_id', pruebas.cuenta('1'), 'debito', 100, 'credito', 0),
      jsonb_build_object('cuenta_id', pruebas.cuenta('429505'), 'debito', 0, 'credito', 100)));
    raise exception 'FALLO: aceptó un movimiento en una cuenta agrupadora';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  las cuentas agrupadoras no reciben movimientos';
  end;
  begin
    perform privado.asentar('NC', privado.hoy_bogota(), 'Cliente sin tercero', jsonb_build_array(
      jsonb_build_object('cuenta_id', pruebas.cuenta('130505'), 'debito', 100, 'credito', 0),
      jsonb_build_object('cuenta_id', pruebas.cuenta('429505'), 'debito', 0, 'credito', 100)));
    raise exception 'FALLO: aceptó la cuenta de clientes sin tercero';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la cuenta de clientes exige tercero';
  end;
end $$;
rollback;

\echo '== db:cont-04, cont-02, cont-03 Un gasto se contabiliza solo, y corregirlo deja rastro'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
set local role authenticated;
do $$
declare
  v_gasto bigint;
  v_otro bigint;
  v_c1 bigint;
  v_c2 bigint;
  v_numero integer;
begin
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', (select id from public.categorias_finanzas where nombre = 'Servicios'), 'Recibo de energía', 180000,
          (select id from public.metodos_pago where nombre = 'Efectivo'))
  returning id into v_gasto;
  perform pruebas.afirmar((select count(*) from public.comprobantes) = 0, 'la operadora no ve comprobantes');
  perform pruebas.afirmar((select count(*) from public.cola_contable) = 0, 'la operadora no ve la cola contable');
  perform pruebas.afirmar((select count(*) from public.cuentas_contables) = 0, 'la operadora no ve el catálogo de cuentas');

  reset role;
  v_c1 := pruebas.vigente('movimientos_financieros', v_gasto);
  perform pruebas.afirmar(v_c1 is not null, 'el gasto generó su comprobante sin otra captura');
  perform pruebas.afirmar((select tipo = 'CE' and fecha = privado.hoy_bogota() and evento = 'gasto' from public.comprobantes where id = v_c1), 'es un comprobante de egreso con la fecha del gasto');
  perform pruebas.afirmar(pruebas.linea(v_c1, '513595', 'debito', 180000), 'débito a la cuenta de la categoría');
  perform pruebas.afirmar(pruebas.linea(v_c1, '110505', 'credito', 180000), 'crédito a la caja del método de pago');
  select numero into v_numero from public.comprobantes where id = v_c1;

  -- cont-02: nadie edita ni borra los libros.
  begin
    update public.comprobantes set descripcion = 'Cambiado' where id = v_c1;
    raise exception 'FALLO: se pudo editar un comprobante';
  exception when insufficient_privilege then raise notice 'ok  ni la base deja editar un comprobante';
  end;
  begin
    delete from public.comprobante_lineas where comprobante_id = v_c1;
    raise exception 'FALLO: se pudo borrar una línea';
  exception when insufficient_privilege then raise notice 'ok  ni la base deja borrar líneas de un comprobante';
  end;

  -- cont-03: consecutivos sin huecos ni repetidos.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  set local role authenticated;
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', (select id from public.categorias_finanzas where nombre = 'Otros gastos'), 'Bolsas de basura', 12000,
          (select id from public.metodos_pago where nombre = 'Transferencia'))
  returning id into v_otro;
  -- Adjuntar el comprobante o cambiar el concepto no toca la contabilidad.
  update public.movimientos_financieros set concepto = 'Bolsas de basura y escoba' where id = v_otro;
  -- cont-04: corregir el valor reversa y vuelve a contabilizar.
  update public.movimientos_financieros set valor = 200000 where id = v_gasto;
  reset role;

  perform pruebas.afirmar((select numero from public.comprobantes where id = pruebas.vigente('movimientos_financieros', v_otro)) = v_numero + 1, 'el siguiente egreso lleva el consecutivo siguiente');
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('movimientos_financieros', v_otro), '111005', 'credito', 12000), 'la transferencia sale del banco');
  perform pruebas.afirmar((select count(*) from public.comprobantes where origen_tabla = 'movimientos_financieros' and origen_id = v_otro) = 1, 'cambiar solo el concepto no genera comprobantes');

  v_c2 := pruebas.vigente('movimientos_financieros', v_gasto);
  perform pruebas.afirmar(v_c2 <> v_c1, 'al corregir el valor queda un comprobante nuevo');
  perform pruebas.afirmar((select count(*) from public.comprobantes where reversa_de = v_c1) = 1, 'y el anterior queda reversado, no borrado');
  perform pruebas.afirmar(pruebas.linea((select id from public.comprobantes where reversa_de = v_c1), '513595', 'credito', 180000), 'la reversa lleva las mismas cuentas al lado contrario');
  perform pruebas.afirmar(pruebas.linea(v_c2, '513595', 'debito', 200000), 'el comprobante nuevo trae el valor corregido');
  perform pruebas.afirmar((select array_agg(numero order by numero) = array[v_numero, v_numero + 1, v_numero + 2, v_numero + 3] from public.comprobantes where tipo = 'CE' and numero >= v_numero), 'cuatro egresos, numerados seguidos');
  perform pruebas.afirmar((select sum(debitos) = sum(creditos) and sum(saldo_final) = 0 from public.informe_balance_prueba(privado.hoy_bogota(), privado.hoy_bogota())), 'el balance de prueba cuadra');

  -- Borrar el gasto (solo admin) también reversa.
  delete from public.movimientos_financieros where id = v_gasto;
  perform pruebas.afirmar(pruebas.vigente('movimientos_financieros', v_gasto) is null, 'borrar el gasto reversa su comprobante');
  perform pruebas.afirmar((select coalesce(sum(saldo_final), 0) = 0 from public.informe_balance_prueba(privado.hoy_bogota(), privado.hoy_bogota()) where codigo = '513595'), 'y la cuenta del gasto vuelve a cero');
end $$;
rollback;

\echo '== db:cont-05 Si falta una cuenta, el registro se guarda y queda por contabilizar'
begin;
insert into public.categorias_finanzas (nombre, tipo) values ('Publicidad', 'gasto');
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
set local role authenticated;
do $$
declare
  v_gasto bigint;
  v_antiguo bigint;
  v_resultado jsonb;
begin
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', (select id from public.categorias_finanzas where nombre = 'Publicidad'), 'Volantes', 50000,
          (select id from public.metodos_pago where nombre = 'Efectivo'))
  returning id into v_gasto;
  perform pruebas.afirmar((select count(*) from public.movimientos_financieros where id = v_gasto) = 1, 'el gasto queda guardado aunque falte la cuenta');
  insert into public.movimientos_financieros (fecha, tipo, categoria_id, concepto, valor, metodo_pago_id)
  values (privado.hoy_bogota() - 40, 'gasto', (select id from public.categorias_finanzas where nombre = 'Servicios'), 'Recibo viejo', 90000,
          (select id from public.metodos_pago where nombre = 'Efectivo'))
  returning id into v_antiguo;

  reset role;
  perform pruebas.afirmar(pruebas.vigente('movimientos_financieros', v_gasto) is null, 'sin cuenta no hay comprobante');
  perform pruebas.afirmar((select estado = 'error' and motivo like '%Publicidad%no tiene cuenta%' from public.cola_contable where origen_id = v_gasto and origen_tabla = 'movimientos_financieros'), 'queda por contabilizar, con el motivo');
  perform pruebas.afirmar((select estado = 'omitido' from public.cola_contable where origen_id = v_antiguo and origen_tabla = 'movimientos_financieros'), 'lo anterior al inicio de la contabilidad no se contabiliza');

  -- La operadora no puede asignar cuentas; la asesora sí, y con eso se contabiliza.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  set local role authenticated;
  begin
    perform public.asignar_cuenta_contable('categoria', (select id from public.categorias_finanzas where nombre = 'Publicidad'), null);
    raise exception 'FALLO: la operadora cambió la matriz';
  exception when insufficient_privilege then raise notice 'ok  la operadora no cambia la matriz';
  end;
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a8');
  set local role authenticated;
  v_resultado := public.asignar_cuenta_contable('categoria',
    (select (c ->> 'id')::bigint from jsonb_array_elements(public.mapa_contable() -> 'categorias') c where c ->> 'nombre' = 'Publicidad'),
    (select id from public.cuentas_contables where codigo = '519595'));
  perform pruebas.afirmar((v_resultado ->> 'contabilizados')::int = 1 and (v_resultado ->> 'con_error')::int = 0, 'al asignar la cuenta, lo pendiente se contabiliza');
  perform pruebas.afirmar((select count(*) from public.cola_contable where estado in ('pendiente', 'error')) = 0, 'no queda nada por contabilizar');
  reset role;
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('movimientos_financieros', v_gasto), '519595', 'debito', 50000), 'el gasto quedó en la cuenta asignada');
end $$;
rollback;

\echo '== db:cont-06 Cargar el catálogo de cuentas'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a8');
set local role authenticated;
do $$
declare
  v_resultado jsonb;
begin
  v_resultado := public.importar_catalogo('[
    {"codigo": "5195", "nombre": "Diversos"},
    {"codigo": "519530", "nombre": "Elementos de aseo y cafetería"},
    {"codigo": "519595", "nombre": "Otros gastos diversos"}
  ]'::jsonb);
  perform pruebas.afirmar((v_resultado ->> 'creadas')::int = 2 and (v_resultado ->> 'actualizadas')::int = 1, 'la carga crea las cuentas nuevas y actualiza las existentes');
  perform pruebas.afirmar((select p.codigo = '5195' and c.naturaleza = 'debito' and c.acepta_movimiento from public.cuentas_contables c join public.cuentas_contables p on p.id = c.cuenta_padre_id where c.codigo = '519530'), 'cada cuenta queda bajo su agrupadora, con la naturaleza de su clase');
  perform pruebas.afirmar((select not acepta_movimiento from public.cuentas_contables where codigo = '5195'), 'la que agrupa a otras deja de recibir movimientos');
  perform pruebas.afirmar((select nombre = 'Otros gastos diversos' from public.cuentas_contables where codigo = '519595'), 'el nombre se actualiza');

  begin
    perform public.importar_catalogo('[{"codigo": "110505", "nombre": "Caja"}, {"codigo": "1", "nombre": "Activo"}]'::jsonb, true);
    raise exception 'FALLO: aceptó una carga que deja a la matriz sin cuentas';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  se rechaza la carga que deja una regla sin cuenta (%)', sqlerrm;
  end;
  perform pruebas.afirmar((select count(*) from public.cuentas_contables where not activo) = 0, 'la carga rechazada no desactivó nada');

  begin
    perform public.importar_catalogo('[{"codigo": "11A", "nombre": "Mala"}]'::jsonb);
    raise exception 'FALLO: aceptó un código que no es número';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  se rechaza un código que no es número';
  end;
end $$;
rollback;

\echo '== db:cont-07 Rol contador: lee y exporta, no escribe'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
values ('gasto', (select id from public.categorias_finanzas where nombre = 'Servicios'), 'Internet', 80000,
        (select id from public.metodos_pago where nombre = 'Transferencia'));
reset role;
select pruebas.ser('00000000-0000-0000-0000-0000000000a7');
set local role authenticated;
do $$
declare
  v_cuenta bigint := (select id from public.cuentas_contables where codigo = '111005');
begin
  perform pruebas.afirmar((select count(*) from public.comprobantes) = 1 and (select count(*) from public.comprobante_lineas) = 2, 'la contadora ve el libro diario');
  perform pruebas.afirmar((select count(*) from public.cuentas_contables) > 50, 've el catálogo de cuentas');
  perform pruebas.afirmar((select count(*) from public.informe_balance_prueba(privado.hoy_bogota(), privado.hoy_bogota())) = 2, 've el balance de prueba');
  perform pruebas.afirmar((select count(*) = 2 and min(saldo) = -80000 from public.informe_auxiliar(privado.hoy_bogota(), privado.hoy_bogota(), v_cuenta)), 've el auxiliar de una cuenta, con saldo anterior y acumulado');
  perform pruebas.afirmar((select count(*) from public.terceros) > 0, 've los terceros');
  perform pruebas.afirmar(jsonb_array_length(public.mapa_contable() -> 'categorias') > 0, 've a qué cuenta va cada categoría');
  perform pruebas.afirmar((select count(*) from public.movimientos_financieros) = 0 and (select count(*) from public.pedidos) = 0, 'no entra a la operación (finanzas, pedidos)');

  begin
    insert into public.cuentas_contables (codigo, nombre, naturaleza) values ('199999', 'Colada', 'debito');
    raise exception 'FALLO: la contadora creó una cuenta';
  exception when insufficient_privilege then raise notice 'ok  la contadora no crea cuentas';
  end;
  update public.terceros set nombre = 'Cambiado';
  update public.reglas_contables set activo = false;
  update public.ajustes_contables set fecha_inicio_contable = '2020-01-01';
  begin
    perform public.registrar_nota_contable('NC', privado.hoy_bogota(), 'Colada', '[]'::jsonb);
    raise exception 'FALLO: la contadora registró una nota contable';
  exception when insufficient_privilege then raise notice 'ok  la contadora no registra asientos';
  end;
  begin
    perform public.procesar_cola_contable();
    raise exception 'FALLO: la contadora procesó la cola';
  exception when insufficient_privilege then raise notice 'ok  la contadora no procesa la cola';
  end;
  begin
    perform public.cerrar_periodo(extract(year from privado.hoy_bogota())::int, extract(month from privado.hoy_bogota())::int);
    raise exception 'FALLO: la contadora cerró el mes';
  exception when insufficient_privilege then raise notice 'ok  la contadora no cierra meses';
  end;
  begin
    perform public.importar_catalogo('[{"codigo": "199999", "nombre": "Colada"}]'::jsonb);
    raise exception 'FALLO: la contadora cargó un catálogo';
  exception when insufficient_privilege then raise notice 'ok  la contadora no carga el catálogo';
  end;
end $$;
reset role;
select pruebas.afirmar((select count(*) from public.terceros where nombre = 'Cambiado') = 0, 'la contadora no edita terceros');
select pruebas.afirmar((select count(*) from public.reglas_contables where not activo) = 0, 'la contadora no edita la matriz');
select pruebas.afirmar((select fecha_inicio_contable = privado.hoy_bogota() from public.ajustes_contables), 'la contadora no cambia la configuración');
rollback;

\echo '== db:cont-08 Aporte de capital y asientos hechos a mano'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_socio bigint;
  v_id bigint;
  v_repetido bigint;
  v_nota bigint;
  v_uuid uuid := gen_random_uuid();
begin
  insert into public.terceros (tipo_documento, numero_documento, nombre) values ('CC', '1020304050', 'Socia de prueba') returning id into v_socio;
  v_id := public.registrar_aporte_capital(v_socio, 5000000, (select id from public.cuentas_tesoreria where tipo = 'banco'), privado.hoy_bogota(), null, v_uuid);
  v_repetido := public.registrar_aporte_capital(v_socio, 5000000, (select id from public.cuentas_tesoreria where tipo = 'banco'), privado.hoy_bogota(), null, v_uuid);
  perform pruebas.afirmar(v_id = v_repetido and (select count(*) from public.comprobantes) = 1, 'un aporte enviado dos veces queda una sola vez');
  perform pruebas.afirmar(pruebas.linea(v_id, '111005', 'debito', 5000000), 'el aporte entra al banco');
  perform pruebas.afirmar((select l.tercero_id = v_socio and l.credito = 5000000 from public.comprobante_lineas l where l.comprobante_id = v_id and l.cuenta_id = pruebas.cuenta('310505')), 'y sube el capital, a nombre del socio');
  perform pruebas.afirmar((select es_socio from public.terceros where id = v_socio), 'el tercero queda marcado como socio');

  v_nota := public.registrar_nota_contable('NC', privado.hoy_bogota(), 'Comisión del banco', jsonb_build_array(
    jsonb_build_object('cuenta_id', pruebas.cuenta('530505'), 'debito', 4500, 'credito', 0),
    jsonb_build_object('cuenta_id', pruebas.cuenta('111005'), 'debito', 0, 'credito', 4500)));
  perform pruebas.afirmar((select tipo = 'NC' and numero = 1 from public.comprobantes where id = v_nota), 'la nota contable lleva su propio consecutivo');
  begin
    perform public.registrar_nota_contable('NC', privado.hoy_bogota() + 1, 'Futura', '[]'::jsonb);
    raise exception 'FALLO: aceptó una nota con fecha futura';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  una nota no puede tener fecha futura';
  end;
  begin
    perform public.reversar_comprobante(v_nota, '   ');
    raise exception 'FALLO: reversó sin motivo';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la reversa exige motivo';
  end;
  perform public.reversar_comprobante(v_nota, 'Era de otro mes');
  perform pruebas.afirmar((select coalesce(sum(saldo_final), 0) = 0 from public.informe_balance_prueba(privado.hoy_bogota(), privado.hoy_bogota()) where codigo = '530505'), 'la reversa deja la cuenta en cero');
  begin
    perform public.reversar_comprobante(v_nota, 'Otra vez');
    raise exception 'FALLO: reversó dos veces el mismo comprobante';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  un comprobante se reversa una sola vez';
  end;
end $$;
rollback;

\echo '== db:cont-09 Las ventas no se anotan a mano'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
set local role authenticated;
do $$
begin
  begin
    insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor)
    values ('ingreso', (select id from public.categorias_finanzas where nombre = 'Ventas en ferias y eventos'), 'Feria del domingo', 300000);
    raise exception 'FALLO: aceptó un ingreso manual de ventas de feria';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  no se anota a mano una venta de feria (%)', sqlerrm;
  end;
  begin
    insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor)
    values ('ingreso', (select id from public.categorias_finanzas where nombre = 'Ventas a mayoristas'), 'Me pagaron', 100000);
    raise exception 'FALLO: aceptó un pago de cliente sin pedido';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el pago de un cliente exige el pedido (%)', sqlerrm;
  end;
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('ingreso', (select id from public.categorias_finanzas where nombre = 'Otros ingresos'), 'Venta de canastillas usadas', 40000,
          (select id from public.metodos_pago where nombre = 'Efectivo'));
end $$;
reset role;
select pruebas.afirmar(pruebas.linea((select max(id) from public.comprobantes where tipo = 'RC'), '429505', 'credito', 40000)
  and pruebas.linea((select max(id) from public.comprobantes where tipo = 'RC'), '110505', 'debito', 40000), 'otro ingreso entra a la caja contra su cuenta');
rollback;

\echo '== db:cont-10 Pedido: la venta se reconoce al entregar; el pago solo baja la deuda'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
set local role authenticated;
do $$
declare
  v_pedido bigint;
  v_total numeric;
  v_tercero bigint;
  v_venta bigint;
  v_pago bigint;
  v_hoy date := privado.hoy_bogota();
begin
  v_pedido := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":10}]'::jsonb);
  select total into v_total from public.pedidos where id = v_pedido;
  perform public.cambiar_estado_pedido(v_pedido, 'confirmado');
  reset role;
  select tercero_id into v_tercero from public.clientes where id = 1;
  perform pruebas.afirmar(v_total > 0 and pruebas.vigente('pedidos', v_pedido) is null, 'un pedido sin entregar no es venta todavía');

  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  set local role authenticated;
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  reset role;
  v_venta := pruebas.vigente('pedidos', v_pedido);
  perform pruebas.afirmar((select tipo = 'VE' and fecha = v_hoy from public.comprobantes where id = v_venta), 'al entregar se reconoce la venta, con la fecha de la entrega');
  perform pruebas.afirmar((select l.tercero_id = v_tercero and l.debito = v_total from public.comprobante_lineas l where l.comprobante_id = v_venta and l.cuenta_id = pruebas.cuenta('130505')), 'el cliente queda debiendo el total');
  perform pruebas.afirmar(pruebas.linea(v_venta, '412001', 'credito', v_total), 'el ingreso va a la cuenta del producto');

  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  set local role authenticated;
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id, pedido_id)
  values ('ingreso', (select id from public.categorias_finanzas where nombre = 'Ventas a mayoristas'), 'Pago pedido', v_total,
          (select id from public.metodos_pago where nombre = 'Nequi'), v_pedido)
  returning id into v_pago;
  reset role;
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('movimientos_financieros', v_pago), '111005', 'debito', v_total), 'el pago entra al banco');
  perform pruebas.afirmar((select l.tercero_id = v_tercero and l.credito = v_total from public.comprobante_lineas l where l.comprobante_id = pruebas.vigente('movimientos_financieros', v_pago) and l.cuenta_id = pruebas.cuenta('130505')), 'y baja la deuda del cliente, sin volver a contar el ingreso');
  perform pruebas.afirmar((select sum(creditos) = v_total from public.informe_balance_prueba(v_hoy, v_hoy) where clase = 4), 'el ingreso se cuenta una sola vez');
  perform pruebas.afirmar((select saldo = 0 from public.informe_auxiliar(v_hoy, v_hoy, pruebas.cuenta('130505'), v_tercero) order by fecha desc nulls last, comprobante_id desc limit 1), 'el auxiliar del cliente queda en cero');

  -- Reabrir el pedido reversa la venta.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  set local role authenticated;
  perform public.cambiar_estado_pedido(v_pedido, 'listo');
  reset role;
  perform pruebas.afirmar(pruebas.vigente('pedidos', v_pedido) is null and (select count(*) from public.comprobantes where reversa_de = v_venta) = 1, 'reabrir el pedido reversa la venta');
end $$;
rollback;

\echo '== Venta de feria: entra a la caja con la fecha de la venta'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
do $$
declare
  v_venta bigint;
  v_c bigint;
begin
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, client_uuid, creado_por)
  values ((select id from public.eventos where nombre = 'Feria de prueba'), 1, 3, 8000, gen_random_uuid(), '00000000-0000-0000-0000-0000000000f1')
  returning id into v_venta;
  reset role;
  v_c := pruebas.vigente('evento_ventas', v_venta);
  perform pruebas.afirmar((select tipo = 'VE' and fecha = privado.hoy_bogota() from public.comprobantes where id = v_c), 'la venta de feria se contabiliza sola');
  perform pruebas.afirmar(pruebas.linea(v_c, '110505', 'debito', 24000) and pruebas.linea(v_c, '412001', 'credito', 24000), 'sin método de pago entra a la caja, contra el ingreso del producto');

  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  delete from public.evento_ventas where id = v_venta;
  reset role;
  perform pruebas.afirmar(pruebas.vigente('evento_ventas', v_venta) is null and (select count(*) from public.comprobantes where reversa_de = v_c) = 1, 'anular la venta de feria la reversa');
end $$;
rollback;

\echo '== Meses cerrados'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_gasto bigint;
  v_tarde bigint;
  v_anio int := extract(year from privado.hoy_bogota());
  v_mes int := extract(month from privado.hoy_bogota());
begin
  insert into public.categorias_finanzas (nombre, tipo) values ('Sin cuenta', 'gasto');
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', (select id from public.categorias_finanzas where nombre = 'Servicios'), 'Agua', 60000,
          (select id from public.metodos_pago where nombre = 'Efectivo'))
  returning id into v_gasto;
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor)
  values ('gasto', (select id from public.categorias_finanzas where nombre = 'Sin cuenta'), 'Pendiente', 1000);
  begin
    perform public.cerrar_periodo(v_anio, v_mes);
    raise exception 'FALLO: cerró el mes con registros por contabilizar';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  no se cierra un mes con registros por contabilizar';
  end;
  delete from public.movimientos_financieros where concepto = 'Pendiente';
  perform public.cerrar_periodo(v_anio, v_mes);
  perform pruebas.afirmar((select estado = 'cerrado' from public.periodos_contables where anio = v_anio and mes = v_mes), 'el mes queda cerrado');

  begin
    update public.movimientos_financieros set valor = 70000 where id = v_gasto;
    raise exception 'FALLO: cambió un gasto de un mes cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  un registro de un mes cerrado no se cambia (%)', sqlerrm;
  end;
  begin
    delete from public.movimientos_financieros where id = v_gasto;
    raise exception 'FALLO: borró un gasto de un mes cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  ni se borra';
  end;

  -- Lo que llega tarde a un mes cerrado no se rechaza: queda por contabilizar.
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
  values ('gasto', (select id from public.categorias_finanzas where nombre = 'Servicios'), 'Llegó tarde', 5000,
          (select id from public.metodos_pago where nombre = 'Efectivo'))
  returning id into v_tarde;
  perform pruebas.afirmar((select estado = 'error' and motivo like '%ya está cerrado%' from public.cola_contable where origen_tabla = 'movimientos_financieros' and origen_id = v_tarde), 'un registro que llega a un mes cerrado se guarda y queda por contabilizar');

  perform public.reabrir_periodo(v_anio, v_mes);
  perform pruebas.afirmar(((public.procesar_cola_contable()) ->> 'contabilizados')::int = 1, 'al reabrir el mes, lo pendiente se contabiliza');
end $$;
rollback;

\echo '== Práctica y arranque oficial'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
values ('gasto', (select id from public.categorias_finanzas where nombre = 'Servicios'), 'De ensayo', 30000,
        (select id from public.metodos_pago where nombre = 'Efectivo'));
select public.registrar_nota_contable('NC', privado.hoy_bogota(), 'Nota de ensayo', jsonb_build_array(
  jsonb_build_object('cuenta_id', pruebas.cuenta('530505'), 'debito', 1000, 'credito', 0),
  jsonb_build_object('cuenta_id', pruebas.cuenta('111005'), 'debito', 0, 'credito', 1000)));
-- Cada llamada de la aplicación es una transacción; aquí se cierra la verificación pendiente a mano.
set constraints all immediate;
set constraints all deferred;
do $$
declare
  v_resultado jsonb;
begin
  perform pruebas.afirmar((select count(*) from public.comprobantes) = 2, 'hay dos comprobantes de ensayo');
  v_resultado := public.reiniciar_contabilidad(privado.hoy_bogota(), false);
  perform pruebas.afirmar((select count(*) from public.comprobantes where tipo = 'NC') = 0, 'reiniciar la práctica borra los asientos hechos a mano');
  perform pruebas.afirmar(exists (select 1 from public.comprobantes c join public.movimientos_financieros m on m.id = c.origen_id
      where c.origen_tabla = 'movimientos_financieros' and m.concepto = 'De ensayo')
    and (select min(numero) = 1 and max(numero) = count(*) from public.comprobantes where tipo = 'CE'), 'y vuelve a contabilizar la operación, numerada desde el 1');
  perform pruebas.afirmar((v_resultado ->> 'contabilizados')::int = (select count(*) from public.comprobantes), 'el resultado dice cuántos registros se contabilizaron');
  perform pruebas.afirmar((select estado = 'practica' from public.ajustes_contables), 'sigue en práctica');
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
begin
  perform public.reiniciar_contabilidad(privado.hoy_bogota() + 30, true);
  perform pruebas.afirmar((select estado = 'oficial' and fecha_inicio_contable = privado.hoy_bogota() + 30 from public.ajustes_contables), 'al iniciar oficialmente queda la fecha de inicio elegida');
  perform pruebas.afirmar((select count(*) from public.comprobantes) = 0, 'lo anterior a la fecha de inicio no entra a los libros oficiales');
  begin
    perform public.reiniciar_contabilidad(privado.hoy_bogota(), false);
    raise exception 'FALLO: reinició una contabilidad oficial';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  una contabilidad oficial no se reinicia';
  end;
  update public.ajustes_contables set fecha_inicio_contable = privado.hoy_bogota(), estado = 'practica';
  perform pruebas.afirmar((select estado = 'oficial' and fecha_inicio_contable = privado.hoy_bogota() + 30 from public.ajustes_contables), 'ni se devuelve a práctica ni se le cambia la fecha');
end $$;
rollback;

begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000a8');
set local role authenticated;
do $$
begin
  perform public.reiniciar_contabilidad(privado.hoy_bogota(), true);
  raise exception 'FALLO: alguien que no es la administración reinició la contabilidad';
exception when insufficient_privilege then raise notice 'ok  solo la administración inicia o reinicia la contabilidad';
end $$;
rollback;

\echo '== Todas las pruebas de contabilidad pasaron'
