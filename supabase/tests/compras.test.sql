-- =============================================================================
-- Pruebas de compras (docs/PLAN-CONTABILIDAD.md, fase 3).
-- Corre después de rls, contabilidad y tesorería, que dejan el esquema
-- "pruebas", los usuarios y los atajos (cuenta, vigente, linea, caja, banco,
-- feria, metodo, categoria).
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Libros vacíos.
truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
delete from public.periodos_contables;
update public.tipos_comprobante set ultimo_numero = 0;

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000d7', 'compras@monet.test', '{"rol":"operador","activo":true,"permisos":{"compras":true}}');
insert into public.terceros (nombre, es_proveedor) values ('Lácteos del Valle', true);

-- Quien compra no lee los libros: estos atajos los consultan por ella.
create or replace function pruebas.vigente(p_tabla text, p_id bigint) returns bigint
language sql stable security definer as $$ select privado.comprobante_vigente(p_tabla, p_id); $$;
create or replace function pruebas.linea(p_comprobante bigint, p_codigo text, p_lado text, p_valor numeric) returns boolean
language sql stable security definer as $$
  select count(*) = 1 from public.comprobante_lineas l
  join public.cuentas_contables c on c.id = l.cuenta_id
  where l.comprobante_id = p_comprobante and c.codigo = p_codigo
    and case p_lado when 'debito' then l.debito else l.credito end = p_valor;
$$;
create function pruebas.proveedor() returns bigint
language sql stable as $$ select id from public.terceros where nombre = 'Lácteos del Valle'; $$;
create function pruebas.insumo(p_nombre text) returns bigint
language sql stable security definer as $$ select id from public.insumos where nombre = p_nombre; $$;
-- Existencia sin pasar por la RLS: quien compra no ve el libro de inventario.
create function pruebas.existencia(p_nombre text) returns numeric
language sql stable security definer as $$
  select coalesce(sum(m.cantidad), 0) from public.movimientos_inventario m
  join public.insumos i on i.id = m.insumo_id where i.nombre = p_nombre;
$$;
-- Saldo de una cuenta en libros, con signo débito.
create function pruebas.saldo(p_codigo text) returns numeric
language sql stable security definer as $$
  select coalesce(sum(l.debito - l.credito), 0) from public.comprobante_lineas l
  join public.cuentas_contables c on c.id = l.cuenta_id where c.codigo = p_codigo;
$$;
create function pruebas.compra(p_lineas jsonb, p_pago jsonb default null, p_fecha date default null) returns jsonb
language sql as $$
  select public.registrar_compra(
    jsonb_build_object('tercero_id', pruebas.proveedor(), 'lineas', p_lineas, 'pago', p_pago, 'fecha', p_fecha),
    gen_random_uuid());
$$;
create function pruebas.de_insumo(p_nombre text, p_cantidad numeric, p_unidad text, p_valor numeric) returns jsonb
language sql stable as $$
  select jsonb_build_object('destino', 'insumo', 'insumo_id', pruebas.insumo(p_nombre),
    'cantidad', p_cantidad, 'unidad', p_unidad, 'valor', p_valor);
$$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== Compras: estructura y datos de partida'
select pruebas.afirmar((select count(*) from public.perfiles where correo = 'compras@monet.test' and perm_compras) = 1,
  'el permiso Compras llega al perfil desde la invitación');
select pruebas.afirmar((select count(*) from public.tipos_comprobante where codigo = 'CO') = 1, 'existe el comprobante de compra');
select pruebas.afirmar((
  select count(*) filter (where evento = 'compra' and lado = 'debito') = 5
     and count(*) filter (where evento = 'compra' and lado = 'credito') = 2
     and count(*) filter (where evento = 'pago_compra') = 2
  from public.reglas_contables), 'la compra y su pago tienen sus reglas');
select pruebas.afirmar((select count(*) from public.categorias_finanzas where uso = 'compra' and nombre in ('Insumos', 'Empaques')) = 2,
  'Insumos y Empaques pasan a registrarse por Compras');
select pruebas.afirmar((
  select a.cuenta_inventario_insumos_id = pruebas.cuenta('140505') and a.cuenta_inventario_empaques_id = pruebas.cuenta('145505')
  from public.ajustes_contables a), 'el inventario de insumos y de empaques tiene su cuenta');
select pruebas.afirmar((
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relrowsecurity and c.relname in ('compras', 'compra_lineas', 'compra_pagos',
    'ajustes_tributarios', 'uvt', 'tarifas_retencion', 'compra_retenciones', 'activos_fijos')) = 8,
  'las tablas nuevas tienen RLS');
select pruebas.afirmar((
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'privado') and has_function_privilege('anon', p.oid, 'execute')) = 0,
  'anon no ejecuta ninguna función');
select pruebas.afirmar((
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef) = 0, 'ninguna función expuesta es SECURITY DEFINER');
select pruebas.afirmar((
  select count(*) from pg_constraint c
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
  where c.contype = 'f' and c.connamespace = 'public'::regnamespace
    and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and a.attnum = i.indkey[0])) = 0,
  'todas las llaves foráneas tienen índice');
select pruebas.afirmar(
  not has_table_privilege('authenticated', 'public.compras', 'insert')
  and not has_table_privilege('authenticated', 'public.compra_lineas', 'update')
  and not has_table_privilege('authenticated', 'public.compra_pagos', 'delete'),
  'nadie escribe directo en compras, líneas ni pagos');

\echo '== db:com-01 Una compra con dos insumos y un gasto: inventario, comprobante y egreso en una sola captura'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_uuid uuid := gen_random_uuid();
  v_datos jsonb;
  v_r jsonb;
  v_id bigint;
  v_pago bigint;
  v_co bigint;
  v_ce bigint;
  v_arequipe numeric := pruebas.existencia('Arequipe');
begin
  v_datos := jsonb_build_object(
    'tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica', 'numero_soporte', 'FE-120',
    'lineas', jsonb_build_array(
      pruebas.de_insumo('Arequipe', 5, 'kg', 90000),
      pruebas.de_insumo('Hojas', 200, 'und', 30000),
      jsonb_build_object('destino', 'gasto', 'categoria_id', pruebas.categoria('Transporte y domicilios'),
        'descripcion', 'Domicilio', 'valor', 8000)),
    'pago', jsonb_build_object('valor', 128000, 'metodo_pago_id', pruebas.metodo('Efectivo')));
  v_r := public.registrar_compra(v_datos, v_uuid);
  v_id := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'total')::numeric = 128000 and (v_r ->> 'saldo')::numeric = 0
    and not (v_r ->> 'repetido')::boolean and (v_r ->> 'contabilizada')::boolean,
    'la base suma el total, queda pagada y contabilizada');
  perform pruebas.afirmar(pruebas.existencia('Arequipe') = v_arequipe + 5000, '5 kg de arequipe entran como 5.000 g (su unidad)');
  perform pruebas.afirmar(pruebas.existencia('Hojas') = 200, 'las hojas entran en la unidad en que se compraron por primera vez');
  perform pruebas.afirmar((select count(*) = 3 and sum(valor) = 128000 from public.compra_lineas where compra_id = v_id),
    'quien compra ve las tres líneas');
  perform pruebas.afirmar((select costo_unitario = 18 from public.compra_lineas where compra_id = v_id and insumo_id = pruebas.insumo('Arequipe')),
    'queda el precio por unidad: $18 por gramo');
  perform pruebas.afirmar((public.detalle_compra(v_id)) ->> 'comprobante' is null
    and jsonb_array_length((public.detalle_compra(v_id)) -> 'pagos') = 1,
    'en el detalle ve los pagos pero no los comprobantes');

  -- El mismo envío otra vez (reintento) no duplica nada.
  v_r := public.registrar_compra(v_datos, v_uuid);
  perform pruebas.afirmar((v_r ->> 'repetido')::boolean and (v_r ->> 'compra_id')::bigint = v_id
    and (select count(*) = 1 from public.compras), 'el mismo envío dos veces deja una sola compra');

  reset role;
  select p.id into v_pago from public.compra_pagos p where p.compra_id = v_id;
  v_co := pruebas.vigente('compras', v_id);
  v_ce := pruebas.vigente('compra_pagos', v_pago);
  perform pruebas.afirmar((select count(*) = 2 and bool_and(tipo = 'entrada') and bool_and(creado_por = '00000000-0000-0000-0000-0000000000d7')
    from public.movimientos_inventario where compra_id = v_id), 'dos entradas de inventario, a nombre de quien compró');
  perform pruebas.afirmar((select count(*) = 2 from public.compra_lineas where compra_id = v_id and movimiento_inventario_id is not null),
    'cada línea de insumo enlaza a su entrada');
  perform pruebas.afirmar((select tipo = 'CO' and numero = 1 and descripcion like 'Compra #% · Lácteos del Valle · FE-120' from public.comprobantes where id = v_co),
    'la compra queda en el comprobante CO-1');
  perform pruebas.afirmar(
    pruebas.linea(v_co, '140505', 'debito', 90000) and pruebas.linea(v_co, '145505', 'debito', 30000)
    and pruebas.linea(v_co, '523550', 'debito', 8000) and pruebas.linea(v_co, '220505', 'credito', 128000),
    'insumos y empaques a su inventario, el domicilio al gasto y el total a proveedores');
  perform pruebas.afirmar((select l.tercero_id = pruebas.proveedor() from public.comprobante_lineas l
    where l.comprobante_id = v_co and l.cuenta_id = pruebas.cuenta('220505')), 'lo que se debe queda a nombre del proveedor');
  perform pruebas.afirmar((select tipo = 'CE' from public.comprobantes where id = v_ce)
    and pruebas.linea(v_ce, '220505', 'debito', 128000) and pruebas.linea(v_ce, '110505', 'credito', 128000),
    'el pago sale de la caja en un comprobante de egreso');
  perform pruebas.afirmar(pruebas.saldo('220505') = 0 and pruebas.saldo('110505') = -128000,
    'al proveedor no se le queda debiendo y la caja baja');

  -- En Caja y bancos, el pago se abre hacia la compra.
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  perform pruebas.afirmar((
    select count(*) = 1 and min(origen_tabla) = 'compras' and min(origen_id) = v_id and min(sale) = 128000 and bool_and(puede_abrir)
    from public.movimientos_tesoreria(pruebas.caja(), privado.hoy_bogota(), privado.hoy_bogota()) where fecha is not null),
    'en la caja el pago enlaza a la compra');
  perform pruebas.afirmar((select count(*) = 1 and min(valor) = 128000 and min(proveedor) = 'Lácteos del Valle' and min(compra_id) = v_id
    from public.pagos_compras(privado.hoy_bogota(), privado.hoy_bogota())), 'el pago aparece entre los gastos del periodo');
end $$;
rollback;

\echo '== db:com-06 Anular una compra reversa sus comprobantes y saca el inventario'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_r jsonb;
  v_id bigint;
  v_pago bigint;
  v_arequipe numeric := pruebas.existencia('Arequipe');
begin
  v_r := pruebas.compra(
    jsonb_build_array(pruebas.de_insumo('Arequipe', 2, 'kg', 40000), pruebas.de_insumo('Hojas', 200, 'und', 30000)),
    jsonb_build_object('valor', 70000, 'metodo_pago_id', pruebas.metodo('Efectivo')));
  v_id := (v_r ->> 'compra_id')::bigint;
  select p.id into v_pago from public.compra_pagos p where p.compra_id = v_id;
  -- Ya se gastaron 150 hojas: al anular, la existencia quedará en negativo.
  insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo)
  values ('merma', pruebas.insumo('Hojas'), -150, 'Se mojaron');

  begin
    perform public.anular_compra(v_id, '  ');
    raise exception 'FALLO: anuló sin motivo';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  anular exige un motivo';
  end;

  v_r := public.anular_compra(v_id, 'Se registró dos veces');
  perform pruebas.afirmar((v_r ->> 'pagos_anulados')::int = 1 and v_r -> 'quedaron_en_negativo' = '["Hojas"]'::jsonb,
    'anula también el pago y avisa qué quedó en negativo');
  perform pruebas.afirmar((select estado = 'anulada' and motivo_anulacion = 'Se registró dos veces' and anulada_por = '00000000-0000-0000-0000-00000000000a'
    from public.compras where id = v_id), 'la compra queda anulada con motivo y autor');
  perform pruebas.afirmar((select estado = 'anulado' from public.compra_pagos where id = v_pago), 'y su pago también');
  perform pruebas.afirmar(pruebas.vigente('compras', v_id) is null and pruebas.vigente('compra_pagos', v_pago) is null
    and (select count(*) = 2 from public.comprobantes where reversa_de is not null),
    'los dos comprobantes quedan reversados');
  perform pruebas.afirmar(pruebas.saldo('220505') = 0 and pruebas.saldo('110505') = 0 and pruebas.saldo('140505') = 0,
    'y los saldos vuelven a cero');
  -- Desde la fase 4 la merma tiene costo: las 150 hojas que se mojaron (a $150)
  -- siguen en el costo y el inventario las queda debiendo.
  perform pruebas.afirmar(pruebas.saldo('145505') = -22500 and pruebas.saldo('612095') = 22500,
    'menos las 150 hojas que ya se habían gastado, que quedan a su costo');
  perform pruebas.afirmar((select count(*) = 2 and bool_and(motivo = 'Compra #' || v_id || ' anulada: Se registró dos veces')
    from public.movimientos_inventario where compra_id = v_id and tipo = 'ajuste'),
    'lo comprado sale del inventario con un ajuste que dice por qué');
  perform pruebas.afirmar(pruebas.existencia('Arequipe') = v_arequipe and pruebas.existencia('Hojas') = -150,
    'las existencias vuelven a como estaban');
  perform pruebas.afirmar((select count(*) = 0 from public.saldos_proveedores()), 'y no se le debe nada al proveedor');
  perform pruebas.afirmar(((public.anular_compra(v_id, 'Otra vez')) ->> 'repetido')::boolean
    and (select count(*) = 2 from public.comprobantes where reversa_de is not null), 'anular dos veces no hace nada más');
  begin
    perform public.registrar_pago_compra(v_id, 1000, pruebas.metodo('Efectivo'), null, null, gen_random_uuid());
    raise exception 'FALLO: aceptó un pago a una compra anulada';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  una compra anulada no recibe pagos';
  end;
end $$;
rollback;

\echo '== db:com-10 Compra a crédito: queda por pagar, admite abonos y no deja pagar de más'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_r jsonb;
  v_id bigint;
  v_uuid uuid := gen_random_uuid();
  v_pago bigint;
begin
  v_r := pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 3, 'kg', 50000)));
  v_id := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'saldo')::numeric = 50000, 'sin pago, la compra queda debiendo todo');
  perform pruebas.afirmar((select count(*) = 1 and min(saldo) = 50000 and min(pagado) = 0 and min(resumen) = 'Arequipe'
    from public.lista_compras(null, null, true)), 'aparece en la lista de por pagar');
  perform pruebas.afirmar((select count(*) = 1 and min(saldo) = 50000 and min(compras_abiertas) = 1 and min(nombre) = 'Lácteos del Valle'
    from public.saldos_proveedores()), 'y en lo que se le debe al proveedor');

  v_r := public.registrar_pago_compra(v_id, 20000, pruebas.metodo('Transferencia'), null, 'Abono', v_uuid);
  perform pruebas.afirmar((v_r ->> 'saldo')::numeric = 30000 and (v_r ->> 'pagado')::numeric = 20000, 'un abono baja el saldo');
  v_r := public.registrar_pago_compra(v_id, 20000, pruebas.metodo('Transferencia'), null, 'Abono', v_uuid);
  perform pruebas.afirmar((v_r ->> 'repetido')::boolean and (v_r ->> 'saldo')::numeric = 30000, 'el mismo abono enviado dos veces cuenta una');
  begin
    perform public.registrar_pago_compra(v_id, 40000, pruebas.metodo('Efectivo'), null, null, gen_random_uuid());
    raise exception 'FALLO: aceptó un pago mayor que el saldo';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%es más de lo que se debe%$ 30.000%', 'no deja pagar más de lo que se debe (' || sqlerrm || ')');
  end;
  begin
    perform public.registrar_pago_compra(v_id, 1000, pruebas.metodo('Efectivo'), privado.hoy_bogota() - 1, null, gen_random_uuid());
    raise exception 'FALLO: aceptó un pago anterior a la compra';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el pago no puede ser anterior a la compra';
  end;
  begin
    perform public.registrar_pago_compra(v_id, 1000, pruebas.metodo('Efectivo'), privado.hoy_bogota() + 1, null, gen_random_uuid());
    raise exception 'FALLO: aceptó un pago con fecha futura';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  ni con fecha futura';
  end;
  v_r := public.registrar_pago_compra(v_id, 30000, pruebas.metodo('Efectivo'), null, null, gen_random_uuid());
  perform pruebas.afirmar((v_r ->> 'saldo')::numeric = 0 and (select count(*) = 0 from public.lista_compras(null, null, true))
    and (select count(*) = 0 from public.saldos_proveedores()), 'con el último pago sale de por pagar');
  perform pruebas.afirmar((select count(*) = 1 and min(pagado) = 50000 and min(estado) = 'registrada'
    from public.lista_compras(privado.hoy_bogota(), privado.hoy_bogota(), false)), 'y sigue en la lista del periodo, pagada');

  select p.id into v_pago from public.compra_pagos p where p.client_uuid = v_uuid;
  begin
    perform public.anular_pago_compra(v_pago, 'No era');
    raise exception 'FALLO: quien compra anuló un pago';
  exception when insufficient_privilege then raise notice 'ok  quien registra compras no anula pagos';
  end;

  reset role;
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('compra_pagos', v_pago), '111005', 'credito', 20000)
    and pruebas.saldo('220505') = 0 and pruebas.saldo('111005') = -20000 and pruebas.saldo('110505') = -30000,
    'cada pago sale de su caja o banco y la deuda queda en cero');

  -- La administración anula el abono: vuelve la deuda.
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  v_r := public.anular_pago_compra(v_pago, 'Se pagó dos veces');
  perform pruebas.afirmar((v_r ->> 'saldo')::numeric = 20000 and pruebas.vigente('compra_pagos', v_pago) is null,
    'anular un pago devuelve el saldo y reversa su comprobante');
  reset role;
  perform pruebas.afirmar(pruebas.saldo('220505') = -20000 and pruebas.saldo('111005') = 0, 'en libros se vuelve a deber');
end $$;
rollback;

\echo '== db:com-11 Permisos: quién registra, quién ve y quién anula'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_id bigint;
  v_otro bigint;
begin
  v_id := ((pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 20000)))) ->> 'compra_id')::bigint;
  v_otro := ((pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 21000)))) ->> 'compra_id')::bigint;

  -- Quien registra compras.
  perform pruebas.afirmar((select count(*) > 0 from public.terceros) and (select count(*) > 0 from public.insumos)
    and (select count(*) > 0 from public.categorias_finanzas), 'quien compra ve proveedores, insumos y categorías');
  perform pruebas.afirmar((select count(*) = 0 from public.insumo_costos) and (select count(*) = 0 from public.comprobantes)
    and (select count(*) = 0 from public.movimientos_financieros), 'pero no costos, comprobantes ni finanzas');
  begin
    insert into public.compras (tercero_id, total, client_uuid) values (pruebas.proveedor(), 1000, gen_random_uuid());
    raise exception 'FALLO: insertó una compra directo en la tabla';
  exception when insufficient_privilege then raise notice 'ok  una compra no se inserta directo en la tabla';
  end;
  begin
    insert into public.movimientos_inventario (tipo, insumo_id, cantidad) values ('entrada', pruebas.insumo('Arequipe'), 10);
    raise exception 'FALLO: registró una entrada suelta';
  exception when insufficient_privilege then raise notice 'ok  quien compra no registra entradas sueltas de inventario';
  end;
  begin
    perform public.anular_compra(v_id, 'Me equivoqué');
    raise exception 'FALLO: quien compra anuló una compra';
  exception when insufficient_privilege then raise notice 'ok  quien registra compras no las anula';
  end;
  insert into storage.objects (bucket_id, name) values ('comprobantes', '00000000-0000-0000-0000-0000000000d7/factura.jpg');
  perform public.adjuntar_soporte_compra(v_id, '00000000-0000-0000-0000-0000000000d7/factura.jpg');
  perform pruebas.afirmar((select soporte_path is not null from public.compras where id = v_id)
    and (select count(*) = 1 from storage.objects), 'sube la foto del soporte a su carpeta y la adjunta');
  begin
    perform public.adjuntar_soporte_compra(v_id, '00000000-0000-0000-0000-00000000000a/ajena.jpg');
    raise exception 'FALLO: adjuntó un archivo de otra carpeta';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el soporte debe estar en su carpeta';
  end;

  -- Sin el permiso.
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) = 0 from public.compras) and (select count(*) = 0 from public.compra_pagos),
    'sin el permiso no se ven las compras');
  begin
    perform pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 20000)));
    raise exception 'FALLO: registró una compra sin permiso';
  exception when insufficient_privilege then raise notice 'ok  sin el permiso Compras no se registra una compra';
  end;
  begin
    perform * from public.lista_compras(null, null, true);
    raise exception 'FALLO: listó compras sin permiso';
  exception when insufficient_privilege then raise notice 'ok  ni se listan';
  end;
  begin
    perform public.crear_proveedor('Colado S.A.S.');
    raise exception 'FALLO: creó un proveedor sin permiso';
  exception when insufficient_privilege then raise notice 'ok  ni se crean proveedores';
  end;

  -- La contadora (solo lectura).
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) = 2 from public.compras) and (select count(*) = 2 from public.lista_compras(null, null, true)),
    'la contadora ve las compras');
  perform pruebas.afirmar((public.detalle_compra(v_id)) ->> 'comprobante' = 'CO-1', 'y en el detalle, el comprobante');
  perform pruebas.afirmar((select count(*) = 1 from storage.objects where name = '00000000-0000-0000-0000-0000000000d7/factura.jpg'),
    'y abre el soporte');
  begin
    perform pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 20000)));
    raise exception 'FALLO: la contadora registró una compra';
  exception when insufficient_privilege then raise notice 'ok  la contadora no registra compras';
  end;
  begin
    perform public.anular_compra(v_id, 'No aplica');
    raise exception 'FALLO: la contadora anuló una compra';
  exception when insufficient_privilege then raise notice 'ok  ni las anula';
  end;

  -- Quien lleva la contabilidad y la administración sí anulan.
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a8');
  set local role authenticated;
  perform public.anular_compra(v_id, 'Factura repetida');
  perform pruebas.afirmar((select estado = 'anulada' from public.compras where id = v_id), 'quien lleva la contabilidad anula');
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  perform public.anular_compra(v_otro, 'Devolución');
  perform pruebas.afirmar((select estado = 'anulada' from public.compras where id = v_otro), 'y la administración también');
end $$;
rollback;

\echo '== db:com-12 Fechas: mes cerrado, antes del inicio y reinicio de la práctica'
begin;
update public.ajustes_contables set fecha_inicio_contable = privado.hoy_bogota() - 70;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_vieja date := privado.hoy_bogota() - 40;
  v_r jsonb;
  v_antes bigint;
  v_hoy bigint;
  v_arequipe numeric := pruebas.existencia('Arequipe');
begin
  begin
    perform pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 20000)), null, privado.hoy_bogota() + 1);
    raise exception 'FALLO: aceptó una compra con fecha futura';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  una compra no puede tener fecha futura';
  end;

  -- Anterior al inicio de la contabilidad: se guarda y entra al inventario, sin comprobante.
  v_r := pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 20000)), null, privado.hoy_bogota() - 75);
  v_antes := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'contabilizada')::boolean and pruebas.vigente('compras', v_antes) is null
    and (select estado = 'omitido' from public.cola_contable where origen_tabla = 'compras' and origen_id = v_antes)
    and pruebas.existencia('Arequipe') = v_arequipe + 1000,
    'una compra anterior al inicio contable se guarda, suma inventario y no se contabiliza');

  -- Un mes cerrado no recibe compras ni pagos.
  insert into public.movimientos_financieros (fecha, tipo, categoria_id, concepto, valor, metodo_pago_id)
  values (v_vieja, 'gasto', pruebas.categoria('Servicios'), 'Recibo viejo', 10000, pruebas.metodo('Efectivo'));
  perform public.cerrar_periodo(extract(year from v_vieja)::int, extract(month from v_vieja)::int);
  begin
    perform pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 20000)), null, v_vieja);
    raise exception 'FALLO: aceptó una compra en un mes cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%ya está cerrado%', 'una compra en un mes cerrado se rechaza completa');
  end;
  perform pruebas.afirmar((select count(*) = 1 from public.compras) and pruebas.existencia('Arequipe') = v_arequipe + 1000,
    'y no deja compra ni inventario a medias');
  begin
    perform public.registrar_pago_compra(v_antes, 5000, pruebas.metodo('Efectivo'), v_vieja, null, gen_random_uuid());
    raise exception 'FALLO: aceptó un pago en un mes cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%ya está cerrado%', 'un pago en un mes cerrado también');
  end;

  -- Una compra cuyo comprobante quedó en un mes cerrado no se anula.
  v_r := pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 20000)),
    jsonb_build_object('valor', 20000, 'metodo_pago_id', pruebas.metodo('Efectivo')));
  v_hoy := (v_r ->> 'compra_id')::bigint;
  perform public.cerrar_periodo(extract(year from privado.hoy_bogota())::int, extract(month from privado.hoy_bogota())::int);
  begin
    perform public.anular_compra(v_hoy, 'Tarde');
    raise exception 'FALLO: anuló una compra de un mes cerrado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%mes cerrado%' and (select estado = 'registrada' from public.compras where id = v_hoy)
      and (select count(*) = 0 from public.movimientos_inventario where compra_id = v_hoy and tipo = 'ajuste'),
      'una compra de un mes cerrado no se anula, ni a medias');
  end;
  perform public.reabrir_periodo(extract(year from privado.hoy_bogota())::int, extract(month from privado.hoy_bogota())::int);

  -- Una anulada, para comprobar que el reinicio la deja por fuera.
  v_r := pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 99000)));
  perform public.anular_compra((v_r ->> 'compra_id')::bigint, 'Prueba');
end $$;
set constraints all immediate;
set constraints all deferred;
do $$
declare
  v_co record;
begin
  perform public.reiniciar_contabilidad(privado.hoy_bogota() - 80, false);
  perform pruebas.afirmar((select count(*) = 2 from public.comprobantes where tipo = 'CO'),
    'al reiniciar la práctica se vuelven a asentar las compras vigentes (también la que antes era anterior al inicio); la anulada, no');
  -- Solo lo que entró por compras: desde la fase 4 el inventario también se mueve por producción y conteos.
  perform pruebas.afirmar((select count(*) = 0 from public.comprobantes where reversa_de is not null)
    and (select sum(l.debito) = 40000 from public.comprobante_lineas l
         join public.comprobantes c on c.id = l.comprobante_id
         where c.tipo = 'CO' and l.cuenta_id = pruebas.cuenta('140505')),
    'sin reversas y con los mismos valores');
  perform pruebas.afirmar((
    select co.id < ce.id from public.comprobantes co, public.comprobantes ce
    where co.tipo = 'CO' and co.fecha = privado.hoy_bogota() and ce.origen_tabla = 'compra_pagos'),
    'la compra se asienta antes que su pago');
  perform pruebas.afirmar((select count(*) = 0 from public.cola_contable
    where origen_tabla in ('compras', 'compra_pagos') and estado in ('pendiente', 'error')), 'y ninguna compra queda pendiente');
end $$;
rollback;

\echo '== db:com-13 Si falta una cuenta, la compra se guarda y queda por contabilizar'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_r jsonb;
  v_id bigint;
  v_pago bigint;
  v_otra bigint;
begin
  -- Método de pago sin caja ni banco.
  v_r := pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 20000)),
    jsonb_build_object('valor', 20000, 'metodo_pago_id', pruebas.metodo('Otro')));
  v_id := (v_r ->> 'compra_id')::bigint;
  select p.id into v_pago from public.compra_pagos p where p.compra_id = v_id;
  perform pruebas.afirmar((v_r ->> 'saldo')::numeric = 0 and not (v_r ->> 'contabilizada')::boolean,
    'la compra y su pago se guardan aunque el método no tenga caja');

  reset role;
  perform pruebas.afirmar(pruebas.vigente('compras', v_id) is not null and pruebas.vigente('compra_pagos', v_pago) is null
    and (select estado = 'error' and motivo like '%no tiene caja o banco%' from public.cola_contable
         where origen_tabla = 'compra_pagos' and origen_id = v_pago),
    'la compra se contabiliza y el pago queda por contabilizar con su motivo');

  -- Sin cuenta de inventario.
  update public.ajustes_contables set cuenta_inventario_insumos_id = null;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  set local role authenticated;
  v_r := pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 30000)));
  v_otra := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar(not (v_r ->> 'contabilizada')::boolean, 'sin cuenta de inventario la compra también se guarda');

  -- Quien lleva la contabilidad lo resuelve y todo se asienta solo.
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a8');
  set local role authenticated;
  perform pruebas.afirmar(((public.detalle_compra(v_otra)) ->> 'por_contabilizar')::boolean, 'quien lleva la contabilidad ve que está pendiente');
  perform public.asignar_cuenta_contable('metodo_pago', pruebas.metodo('Otro'), pruebas.banco());
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('compra_pagos', v_pago), '111005', 'credito', 20000),
    'al darle banco al método, el pago se contabiliza');
  perform public.asignar_cuenta_contable('insumo', pruebas.insumo('Arequipe'), pruebas.cuenta('143005'));
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('compras', v_otra), '143005', 'debito', 30000),
    'un insumo puede tener su propia cuenta de inventario');
  perform public.asignar_cuenta_contable('inventario_insumos', null, pruebas.cuenta('140505'));
  perform pruebas.afirmar((select cuenta_inventario_insumos_id = pruebas.cuenta('140505') from public.ajustes_contables)
    and (select count(*) = 0 from public.cola_contable where estado in ('pendiente', 'error')),
    'y la cuenta general de insumos se asigna desde contabilidad');
  perform pruebas.afirmar(
    (public.mapa_contable()) -> 'inventario' ->> 'insumos_cuenta_id' = pruebas.cuenta('140505')::text
    and exists (select 1 from jsonb_array_elements((public.mapa_contable()) -> 'inventario' -> 'insumos') i
                where i ->> 'nombre' = 'Arequipe' and (i ->> 'cuenta_id')::bigint = pruebas.cuenta('143005')),
    'el mapa contable muestra las cuentas de inventario');
  begin
    update public.cuentas_contables set activo = false where codigo = '143005';
    raise exception 'FALLO: desactivó una cuenta que usa un insumo';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  una cuenta que usa el inventario no se desactiva';
  end;
end $$;
rollback;

\echo '== db:com-14 Insumos y empaques ya no se anotan como gasto suelto'
begin;
-- Un gasto "viejo" en Insumos, de antes del cambio.
update public.categorias_finanzas set uso = 'libre' where nombre = 'Insumos';
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
set local role authenticated;
insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
values ('gasto', pruebas.categoria('Insumos'), 'Arequipe de antes', 50000, pruebas.metodo('Efectivo')),
       ('gasto', pruebas.categoria('Servicios'), 'Recibo', 10000, pruebas.metodo('Efectivo'));
reset role;
update public.categorias_finanzas set uso = 'compra' where nombre = 'Insumos';
select pruebas.ser('00000000-0000-0000-0000-0000000000a9');
set local role authenticated;
do $$
begin
  begin
    insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id)
    values ('gasto', pruebas.categoria('Insumos'), 'Arequipe 5 kg', 90000, pruebas.metodo('Efectivo'));
    raise exception 'FALLO: aceptó un gasto suelto en Insumos';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%se registran en Compras%', 'un gasto nuevo en Insumos se rechaza y manda a Compras');
  end;
  begin
    insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor)
    values ('gasto', pruebas.categoria('Empaques'), 'Bolsas', 5000);
    raise exception 'FALLO: aceptó un gasto suelto en Empaques';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  y en Empaques también';
  end;
  update public.movimientos_financieros set concepto = 'Arequipe de antes (corregido)', valor = 55000 where concepto = 'Arequipe de antes';
  perform pruebas.afirmar((select valor = 55000 from public.movimientos_financieros where concepto like 'Arequipe de antes%'),
    'un gasto viejo en Insumos se puede seguir corrigiendo');
  begin
    update public.movimientos_financieros set categoria_id = pruebas.categoria('Insumos') where concepto = 'Recibo';
    raise exception 'FALLO: pasó un gasto a Insumos';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  pero no se puede pasar otro gasto a Insumos';
  end;

  -- En una feria se acepta: cuenta para el cuadre del efectivo.
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  set local role authenticated;
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id, evento_id)
  values ('gasto', pruebas.categoria('Insumos'), 'Hielo en la feria', 12000, pruebas.metodo('Efectivo'), pruebas.feria());
  perform pruebas.afirmar((select count(*) = 1 from public.movimientos_financieros where concepto = 'Hielo en la feria'),
    'el gasto de una feria en Insumos se sigue aceptando');
end $$;
rollback;

\echo '== db:com-15 Proveedor e insumo nuevos en plena compra; la unidad se fija la primera vez'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_prov bigint;
  v_azucar bigint;
  v_r jsonb;
  v_id bigint;
begin
  v_prov := public.crear_proveedor('  Dulces   La Abuela ', 'NIT', '900.123.456', '3001234567');
  perform pruebas.afirmar((select nombre = 'Dulces La Abuela' and es_proveedor and tipo_documento = 'NIT' and numero_documento = '900123456'
    from public.terceros where id = v_prov), 'crea el proveedor con el nombre y el documento limpios');
  perform pruebas.afirmar(public.crear_proveedor('dulces la abuela') = v_prov and public.crear_proveedor('Otro nombre', 'NIT', '900123456') = v_prov,
    'si ya existe (por nombre o por documento) usa el mismo');
  perform pruebas.afirmar(public.crear_proveedor('Señor de las hojas') <> v_prov, 'un proveedor puede no tener documento');
  begin
    perform public.crear_proveedor('   ');
    raise exception 'FALLO: creó un proveedor sin nombre';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el proveedor necesita nombre';
  end;

  v_azucar := public.crear_insumo_compra('Azúcar', 'ingrediente', 'kg');
  perform pruebas.afirmar((select tipo = 'ingrediente' and unidad_base = 'kg' and activo from public.insumos where id = v_azucar),
    'crea el insumo con su tipo y su unidad');
  perform pruebas.afirmar(public.crear_insumo_compra('azúcar', 'empaque', 'g') = v_azucar
    and (select tipo = 'ingrediente' and unidad_base = 'kg' from public.insumos where id = v_azucar),
    'si ya existe usa el mismo, sin cambiarlo');
  begin
    perform public.crear_insumo_compra('Empacado a mano', 'proceso', 'und');
    raise exception 'FALLO: creó un proceso desde compras';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  desde compras no se crean procesos';
  end;
  reset role;
  perform pruebas.afirmar((select count(*) = 0 from public.insumo_costos where insumo_id = v_azucar), 'el insumo nuevo no trae costo');
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  set local role authenticated;

  -- La leche no tenía unidad: la primera compra la fija; después se convierte.
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', v_prov, 'fecha', privado.hoy_bogota() - 2,
    'lineas', jsonb_build_array(pruebas.de_insumo('Leche', 2, 'l', 9000), pruebas.de_insumo('Azúcar', 10, 'kg', 42000))),
    gen_random_uuid());
  perform pruebas.afirmar((select unidad_base = 'l' from public.insumos where nombre = 'Leche') and pruebas.existencia('Leche') = 2,
    'la primera compra fija la unidad del insumo');
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', v_prov,
    'lineas', jsonb_build_array(pruebas.de_insumo('Leche', 500, 'ml', 2500))), gen_random_uuid());
  v_id := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar((select unidad_base = 'l' from public.insumos where nombre = 'Leche') and pruebas.existencia('Leche') = 2.5
    and (select cantidad_base = 0.5 and costo_unitario = 5000 from public.compra_lineas where compra_id = v_id),
    'después se convierte a esa unidad y no cambia: 500 ml son 0,5 l a $5.000 el litro');
  begin
    perform public.registrar_compra(jsonb_build_object('tercero_id', v_prov,
      'lineas', jsonb_build_array(pruebas.de_insumo('Leche', 1, 'kg', 5000))), gen_random_uuid());
    raise exception 'FALLO: aceptó una unidad que no se puede convertir';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%se lleva en l%', 'una unidad que no se puede convertir se rechaza (' || sqlerrm || ')');
  end;
  begin
    perform public.registrar_compra(jsonb_build_object('tercero_id', v_prov, 'lineas', jsonb_build_array(
      jsonb_build_object('destino', 'insumo', 'insumo_id', pruebas.insumo('Proceso de envoltura'), 'cantidad', 1, 'unidad', 'und', 'valor', 1000))),
      gen_random_uuid());
    raise exception 'FALLO: aceptó la compra de un proceso como insumo';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  un proceso no se compra como insumo';
  end;
  begin
    perform public.registrar_compra(jsonb_build_object('tercero_id', v_prov, 'lineas', jsonb_build_array(
      jsonb_build_object('destino', 'gasto', 'categoria_id', pruebas.categoria('Insumos'), 'valor', 1000))), gen_random_uuid());
    raise exception 'FALLO: aceptó Insumos como gasto dentro de una compra';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  dentro de una compra, los insumos van como insumo, no como gasto';
  end;
  begin
    perform public.registrar_compra(jsonb_build_object('tercero_id', v_prov, 'lineas', '[]'::jsonb), gen_random_uuid());
    raise exception 'FALLO: aceptó una compra sin nada comprado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  una compra necesita al menos una cosa comprada';
  end;

  -- Lo que ya se le compró a ese proveedor, con lo último que se pagó.
  perform pruebas.afirmar((select count(*) = 2 from public.items_de_proveedor(v_prov))
    and (select cantidad = 500 and unidad = 'ml' and valor = 2500 and costo_unitario = 5000 and fecha = privado.hoy_bogota()
         from public.items_de_proveedor(v_prov) where nombre = 'Leche'),
    'un proveedor ya usado ofrece sus ítems con la última compra');
  perform pruebas.afirmar((select count(*) = 0 from public.items_de_proveedor(pruebas.proveedor())), 'a otro proveedor no se le ofrecen');
  perform pruebas.afirmar((select costo_unitario = 4200 and unidad_base = 'kg' and proveedor = 'Dulces La Abuela'
    from public.ultimos_precios_insumos() where insumo_id = v_azucar), 'y cada insumo trae su último precio');
end $$;
rollback;

\echo '== db:com-16 Aviso: el pago deja la caja en negativo (sin mostrar el saldo a quien no lo ve)'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_r jsonb;
begin
  -- Libros vacíos: la caja está en cero.
  v_r := public.aviso_saldo_pago(pruebas.metodo('Efectivo'), 1000);
  perform pruebas.afirmar((v_r ->> 'queda_negativo')::boolean and v_r ->> 'cuenta' = 'Caja menor (efectivo)',
    'sin plata registrada en la caja, cualquier pago en efectivo avisa');
  perform pruebas.afirmar(v_r -> 'saldo' = 'null'::jsonb, 'quien solo tiene Compras no recibe la cifra del saldo');
  perform pruebas.afirmar(public.aviso_saldo_pago(pruebas.metodo('Efectivo'), 0) is null
    and public.aviso_saldo_pago(pruebas.metodo('Efectivo'), null) is null
    and public.aviso_saldo_pago(-1, 1000) is null, 'sin valor o sin método no hay aviso');

  -- Entra plata a la caja: un aporte de la dueña.
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  perform public.registrar_aporte_capital(pruebas.proveedor(), 100000, pruebas.caja(),
    (now() at time zone 'America/Bogota')::date, 'Aporte para compras', gen_random_uuid());
  v_r := public.aviso_saldo_pago(pruebas.metodo('Efectivo'), 100000);
  perform pruebas.afirmar(not (v_r ->> 'queda_negativo')::boolean and (v_r ->> 'saldo')::numeric = 100000,
    'pagar justo lo que hay no avisa, y la administración sí ve el saldo');
  perform pruebas.afirmar((public.aviso_saldo_pago(pruebas.metodo('Efectivo'), 100001) ->> 'queda_negativo')::boolean,
    'un peso más de lo que hay sí avisa');

  -- Es solo un aviso: el pago se guarda igual.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  v_r := pruebas.compra(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 150000)),
    jsonb_build_object('valor', 150000, 'metodo_pago_id', pruebas.metodo('Efectivo')));
  perform pruebas.afirmar((v_r ->> 'saldo')::numeric = 0 and pruebas.saldo('110505') = -50000,
    'no bloquea: la compra se paga aunque la caja quede en negativo');

  -- Sin permisos de plata no hay respuesta.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000b1');
  perform pruebas.afirmar(public.aviso_saldo_pago(pruebas.metodo('Efectivo'), 1000) is null,
    'quien no maneja plata no recibe el aviso');
end $$;
rollback;

-- =============================================================================
-- Fase 3b: impuestos y avisos
-- =============================================================================
create function pruebas.anio() returns integer
language sql stable as $$ select extract(year from (now() at time zone 'America/Bogota'))::integer; $$;
create function pruebas.hoy() returns date
language sql stable as $$ select (now() at time zone 'America/Bogota')::date; $$;
-- Confirma las tarifas de un concepto (lo hace la administración).
create function pruebas.confirmar_tarifas(p_concepto text) returns void
language plpgsql as $$
declare
  v_t record;
begin
  for v_t in select * from public.tarifas_retencion where concepto = p_concepto loop
    perform public.guardar_tarifa_retencion(v_t.id, v_t.tarifa, v_t.base_min_uvt, v_t.cuenta_id, true);
  end loop;
end;
$$;
create function pruebas.sugerir(p_lineas jsonb, p_extra jsonb default '{}') returns jsonb
language sql as $$
  select public.sugerir_impuestos_compra(
    jsonb_build_object('tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica', 'lineas', p_lineas) || p_extra);
$$;
create function pruebas.avisos(p_compra bigint) returns text[]
language sql stable security definer as $$ select avisos from public.compras where id = p_compra; $$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== Impuestos: parámetros sembrados sin confirmar'
select pruebas.afirmar((select regimen_empresa = 'por_definir' and iva_descontable = 'por_definir'
  and rut_vigencia_meses = 12 and tope_efectivo_uvt = 100 from public.ajustes_tributarios),
  'el régimen y el IVA arrancan por definir');
select pruebas.afirmar((select count(*) = 1 and bool_and(not confirmado) from public.uvt),
  'la UVT cargada está sin confirmar');
select pruebas.afirmar((select count(*) = 6 and bool_and(not confirmado)
  and count(*) filter (where base_min_uvt is null) = 2 from public.tarifas_retencion),
  'las seis tarifas están sin confirmar y honorarios no trae base');
select pruebas.afirmar((select count(*) = 1 from public.categorias_finanzas where concepto_retencion = 'servicios'),
  'solo los procesos delegados quedan marcados como servicio');
select pruebas.afirmar((select cuenta_activos_id = pruebas.cuenta('152005') from public.ajustes_contables),
  'los equipos tienen su cuenta');

\echo '== db:com-02 Retención sugerida: solo con régimen ordinario, UVT y tarifa confirmadas'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_r jsonb;
  v_id bigint;
  v_pago bigint;
  v_co bigint;
  v_millon jsonb := jsonb_build_array(pruebas.de_insumo('Arequipe', 50, 'kg', 1000000));
begin
  perform public.actualizar_proveedor(pruebas.proveedor(), '{"declarante": true, "facturador_electronico": true}');
  v_r := pruebas.sugerir(v_millon);
  perform pruebas.afirmar((v_r ->> 'retencion')::numeric = 0 and jsonb_array_length(v_r -> 'avisos') = 0
    and v_r ->> 'regimen_empresa' = 'por_definir' and (v_r ->> 'a_pagar')::numeric = 1000000,
    'con el régimen por definir no se propone ninguna retención');

  perform public.guardar_ajustes_tributarios('{"regimen_empresa": "ordinario"}');
  v_r := pruebas.sugerir(v_millon);
  perform pruebas.afirmar((v_r ->> 'retencion')::numeric = 0 and (v_r -> 'avisos') ? 'falta_uvt',
    'sin la UVT del año confirmada no propone: avisa que falta');

  perform public.guardar_uvt(pruebas.anio(), 50000, true);
  v_r := pruebas.sugerir(v_millon);
  perform pruebas.afirmar((v_r ->> 'retencion')::numeric = 0 and (v_r -> 'avisos') ? 'retencion_por_revisar',
    'con la tarifa sin confirmar no propone: queda por revisar');

  perform pruebas.confirmar_tarifas('compras');
  v_r := pruebas.sugerir(v_millon);
  perform pruebas.afirmar((v_r ->> 'retencion')::numeric = 25000 and (v_r ->> 'a_pagar')::numeric = 975000
    and jsonb_array_length(v_r -> 'avisos') = 0 and jsonb_array_length(v_r -> 'retenciones') = 1
    and (v_r #>> '{retenciones,0,tarifa}')::numeric = 2.5 and (v_r #>> '{retenciones,0,base}')::numeric = 1000000
    and v_r #>> '{retenciones,0,concepto}' = 'compras',
    'régimen ordinario, UVT y tarifa confirmadas: 2,5 % de $1.000.000 son $25.000');

  -- La base es 10 UVT: $500.000.
  perform pruebas.afirmar(
    (pruebas.sugerir(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 499999))) ->> 'retencion')::numeric = 0
    and (pruebas.sugerir(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 500000))) ->> 'retencion')::numeric = 12500,
    'por debajo de la base no hay retención; desde la base sí');
  -- Dos renglones suman para la base.
  perform pruebas.afirmar((pruebas.sugerir(jsonb_build_array(
      pruebas.de_insumo('Arequipe', 1, 'kg', 300000), pruebas.de_insumo('Hojas', 100, 'und', 300000))) ->> 'retencion')::numeric = 15000,
    'la base se mira sobre toda la compra, no renglón por renglón');
  -- La base no incluye el IVA.
  v_r := pruebas.sugerir(jsonb_build_array(pruebas.de_insumo('Arequipe', 50, 'kg', 1190000)), '{"iva": 190000}');
  perform pruebas.afirmar((v_r ->> 'retencion')::numeric = 25000 and (v_r ->> 'a_pagar')::numeric = 1165000,
    'la retención se calcula sobre el valor sin IVA');
  -- Un gasto sin tipo de retención no suma.
  perform pruebas.afirmar((pruebas.sugerir(jsonb_build_array(jsonb_build_object(
      'destino', 'gasto', 'categoria_id', pruebas.categoria('Transporte y domicilios'), 'valor', 900000))) ->> 'retencion')::numeric = 0,
    'un gasto sin tipo de retención asignado no retiene');

  perform public.actualizar_proveedor(pruebas.proveedor(), '{"declarante": false}');
  perform pruebas.afirmar((pruebas.sugerir(v_millon) ->> 'retencion')::numeric = 35000,
    'a quien no declara renta se le retiene el 3,5 %');

  perform public.actualizar_proveedor(pruebas.proveedor(), '{"declarante": null}');
  v_r := pruebas.sugerir(v_millon);
  perform pruebas.afirmar((v_r ->> 'retencion')::numeric = 0 and (v_r -> 'avisos') ? 'retencion_por_revisar',
    'si no se sabe si declara, no propone y queda por revisar');
  perform pruebas.afirmar(jsonb_array_length(pruebas.sugerir(jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 100000))) -> 'avisos') = 0,
    'pero una compra pequeña no molesta con ese aviso');

  perform public.actualizar_proveedor(pruebas.proveedor(), '{"declarante": true, "regimen": "simple"}');
  v_r := pruebas.sugerir(v_millon);
  perform pruebas.afirmar((v_r ->> 'retencion')::numeric = 0 and jsonb_array_length(v_r -> 'avisos') = 0,
    'a un proveedor del régimen SIMPLE no se le retiene');

  perform public.actualizar_proveedor(pruebas.proveedor(), '{"regimen": "ordinario"}');
  perform public.guardar_ajustes_tributarios('{"regimen_empresa": "simple"}');
  v_r := pruebas.sugerir(v_millon);
  perform pruebas.afirmar((v_r ->> 'retencion')::numeric = 0 and jsonb_array_length(v_r -> 'avisos') = 0,
    'una empresa del régimen SIMPLE no retiene');
  perform public.guardar_ajustes_tributarios('{"regimen_empresa": "ordinario"}');

  -- Quien compra la registra descontando la retención y pagando todo lo que se debe.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  v_r := public.registrar_compra(jsonb_build_object(
    'tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica', 'lineas', v_millon,
    'retencion_descontada', true,
    'pago', jsonb_build_object('toda', true, 'metodo_pago_id', pruebas.metodo('Transferencia'))), gen_random_uuid());
  v_id := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'total')::numeric = 1000000 and (v_r ->> 'retenido')::numeric = 25000
    and (v_r ->> 'pagado')::numeric = 975000 and (v_r ->> 'saldo')::numeric = 0 and jsonb_array_length(v_r -> 'avisos') = 0,
    'se le pagan $975.000 y no se le queda debiendo');
  perform pruebas.afirmar((select count(*) = 1 and min(valor) = 25000 and bool_and(descontada) and min(tarifa) = 2.5
    from public.compra_retenciones where compra_id = v_id), 'quien compra ve la retención de su compra');
  perform pruebas.afirmar(((public.detalle_compra(v_id)) ->> 'retenido')::numeric = 25000
    and jsonb_array_length((public.detalle_compra(v_id)) -> 'retenciones') = 1
    and ((public.detalle_compra(v_id)) ->> 'saldo')::numeric = 0, 'y el detalle la muestra');
  perform pruebas.afirmar((select count(*) = 0 from public.lista_compras(p_por_pagar => true)), 'no queda entre las compras por pagar');
  begin
    perform public.registrar_pago_compra(v_id, 25000, pruebas.metodo('Transferencia'), null, null, gen_random_uuid());
    raise exception 'FALLO: dejó pagarle al proveedor lo que se le retuvo';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  lo retenido no se le paga al proveedor';
  end;

  reset role;
  select p.id into v_pago from public.compra_pagos p where p.compra_id = v_id;
  v_co := pruebas.vigente('compras', v_id);
  perform pruebas.afirmar(
    pruebas.linea(v_co, '140505', 'debito', 1000000) and pruebas.linea(v_co, '236540', 'credito', 25000)
    and pruebas.linea(v_co, '220505', 'credito', 975000)
    and (select count(*) = 3 from public.comprobante_lineas where comprobante_id = v_co),
    'el inventario entra completo; la retención y lo que se le debe al proveedor van por separado');
  perform pruebas.afirmar((select l.tercero_id = pruebas.proveedor() from public.comprobante_lineas l
    where l.comprobante_id = v_co and l.cuenta_id = pruebas.cuenta('236540')), 'la retención queda a nombre del proveedor');
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('compra_pagos', v_pago), '220505', 'debito', 975000)
    and pruebas.saldo('220505') = 0 and pruebas.saldo('236540') = -25000,
    'al proveedor no se le debe nada y la retención queda por pagar a la DIAN');
end $$;
rollback;

\echo '== db:com-04 La retención que no se descontó la asume la empresa'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_r jsonb;
  v_id bigint;
  v_co bigint;
begin
  perform public.actualizar_proveedor(pruebas.proveedor(), '{"declarante": true, "facturador_electronico": true}');
  perform public.guardar_ajustes_tributarios('{"regimen_empresa": "ordinario"}');
  perform public.guardar_uvt(pruebas.anio(), 50000, true);
  perform pruebas.confirmar_tarifas('compras');

  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  -- Sin decir que se descontó (también un teléfono con la app vieja): no se descontó.
  v_r := public.registrar_compra(jsonb_build_object(
    'tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica',
    'lineas', jsonb_build_array(pruebas.de_insumo('Arequipe', 50, 'kg', 1000000)),
    'pago', jsonb_build_object('toda', true, 'metodo_pago_id', pruebas.metodo('Transferencia'))), gen_random_uuid());
  v_id := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'retenido')::numeric = 0 and (v_r ->> 'pagado')::numeric = 1000000
    and (v_r ->> 'saldo')::numeric = 0 and (v_r -> 'avisos') ? 'retencion_no_descontada',
    'se le pagó completo y la compra queda marcada');
  perform pruebas.afirmar((select count(*) = 1 and bool_and(not descontada) and min(valor) = 25000
    from public.compra_retenciones where compra_id = v_id), 'la retención queda anotada como no descontada');
  perform pruebas.afirmar((select count(*) = 0 from public.lista_compras(p_pendientes => true)),
    'es una marca, no un pendiente por resolver');

  reset role;
  v_co := pruebas.vigente('compras', v_id);
  perform pruebas.afirmar(
    pruebas.linea(v_co, '140505', 'debito', 1000000) and pruebas.linea(v_co, '531520', 'debito', 25000)
    and pruebas.linea(v_co, '236540', 'credito', 25000) and pruebas.linea(v_co, '220505', 'credito', 1000000)
    and (select count(*) = 4 from public.comprobante_lineas where comprobante_id = v_co),
    'la retención se debe igual y va a impuestos asumidos');

  -- Dar por revisada una marca permanente no se puede.
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  begin
    perform public.resolver_aviso_compra(v_id, 'retencion_no_descontada', 'Ya se habló');
    raise exception 'FALLO: borró la marca de retención no descontada';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la marca de retención no descontada no se borra';
  end;
end $$;
rollback;

\echo '== db:com-05 Cuenta de cobro por un servicio con su retención, y compra de un equipo'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_r jsonb;
  v_id bigint;
  v_co bigint;
  v_arequipe numeric := pruebas.existencia('Arequipe');
  v_cuenta bigint;
begin
  -- Equipo, con el régimen todavía por definir.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  begin
    perform pruebas.compra(jsonb_build_array(jsonb_build_object('destino', 'activo', 'descripcion', '  ', 'valor', 100000)));
    raise exception 'FALLO: aceptó un equipo sin descripción';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el equipo necesita descripción';
  end;
  v_r := pruebas.compra(jsonb_build_array(
    jsonb_build_object('destino', 'activo', 'descripcion', ' Congelador  horizontal ', 'valor', 2400000),
    pruebas.de_insumo('Arequipe', 1, 'kg', 18000)));
  v_id := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'total')::numeric = 2418000 and (v_r ->> 'contabilizada')::boolean,
    'la compra con un equipo se guarda y se contabiliza');
  perform pruebas.afirmar(pruebas.existencia('Arequipe') = v_arequipe + 1000
    and (select count(*) = 1 from public.compra_lineas where compra_id = v_id and destino = 'activo' and descripcion = 'Congelador horizontal'),
    'el equipo no entra al inventario; el insumo sí');
  perform pruebas.afirmar((select resumen like 'Congelador horizontal%' from public.lista_compras(pruebas.hoy(), pruebas.hoy()) where id = v_id),
    'en la lista la compra se reconoce por el equipo');
  begin
    perform public.lista_activos();
    raise exception 'FALLO: quien solo compra vio la lista de equipos';
  exception when insufficient_privilege then raise notice 'ok  la lista de equipos es de contabilidad';
  end;

  reset role;
  v_co := pruebas.vigente('compras', v_id);
  perform pruebas.afirmar(
    pruebas.linea(v_co, '152005', 'debito', 2400000) and pruebas.linea(v_co, '140505', 'debito', 18000)
    and pruebas.linea(v_co, '220505', 'credito', 2418000), 'el equipo va a su cuenta de activos, no al gasto');

  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) = 1 and min(descripcion) = 'Congelador horizontal' and min(costo) = 2400000
    and min(estado) = 'activo' and min(compra_id) = v_id and min(proveedor) = 'Lácteos del Valle' and min(cuenta) like '152005 %'
    from public.lista_activos()), 'queda en la lista de equipos con su costo y su compra');
  perform pruebas.afirmar((public.mapa_contable() ->> 'activos_cuenta_id')::bigint = pruebas.cuenta('152005'),
    'el mapa de cuentas trae la de los equipos');

  -- Sin cuenta de equipos la compra se guarda y espera; al asignarla se contabiliza.
  perform public.asignar_cuenta_contable('activos', null, null);
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  v_r := pruebas.compra(jsonb_build_array(jsonb_build_object('destino', 'activo', 'descripcion', 'Batidora', 'valor', 900000)));
  perform pruebas.afirmar(not (v_r ->> 'contabilizada')::boolean, 'sin cuenta de equipos la compra queda por contabilizar');
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  perform public.asignar_cuenta_contable('activos', null, pruebas.cuenta('152005'));
  perform pruebas.afirmar(pruebas.saldo('152005') = 3300000, 'al asignar la cuenta se contabiliza sola');

  -- Anular la compra saca el equipo.
  perform public.anular_compra(v_id, 'Se devolvió el congelador');
  perform pruebas.afirmar((select estado = 'anulado' from public.lista_activos() where compra_id = v_id)
    and pruebas.saldo('152005') = 900000, 'anular la compra anula el equipo y reversa su valor');

  -- Cuenta de cobro de quien envuelve: servicio, 6 % a quien no declara, desde 2 UVT.
  perform public.actualizar_proveedor(pruebas.proveedor(), '{"declarante": false, "facturador_electronico": true}');
  perform public.guardar_ajustes_tributarios('{"regimen_empresa": "ordinario"}');
  perform public.guardar_uvt(pruebas.anio(), 50000, true);
  perform pruebas.confirmar_tarifas('servicios');
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  v_r := public.registrar_compra(jsonb_build_object(
    'tercero_id', pruebas.proveedor(), 'tipo_soporte', 'cuenta_cobro', 'retencion_descontada', true,
    'lineas', jsonb_build_array(jsonb_build_object('destino', 'gasto',
      'categoria_id', pruebas.categoria('Procesos delegados (cucuruchos, envoltura)'), 'descripcion', 'Envoltura de la semana', 'valor', 300000))),
    gen_random_uuid());
  v_id := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'retenido')::numeric = 18000 and (v_r ->> 'saldo')::numeric = 282000,
    'se le deben $282.000: los $300.000 menos el 6 %');
  reset role;
  v_co := pruebas.vigente('compras', v_id);
  perform pruebas.afirmar(
    pruebas.linea(v_co, '740505', 'debito', 300000) and pruebas.linea(v_co, '236525', 'credito', 18000)
    and pruebas.linea(v_co, '220505', 'credito', 282000),
    'el servicio va a su cuenta y la retención a la de servicios');

  -- La administración decide a qué categorías les aplica retención.
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  perform public.asignar_concepto_retencion(pruebas.categoria('Transporte y domicilios'), 'servicios');
  perform pruebas.afirmar((pruebas.sugerir(jsonb_build_array(jsonb_build_object(
      'destino', 'gasto', 'categoria_id', pruebas.categoria('Transporte y domicilios'), 'valor', 200000))) ->> 'retencion')::numeric = 12000,
    'una categoría marcada como servicio empieza a retener');
  perform public.asignar_concepto_retencion(pruebas.categoria('Transporte y domicilios'), null);
  perform pruebas.afirmar((select count(*) = 1 from jsonb_array_elements(public.mapa_contable() -> 'categorias') c
    where c ->> 'concepto_retencion' = 'servicios'), 'y se puede quitar');
  -- Una cuenta que usa una tarifa no se desactiva.
  select pruebas.cuenta('236525') into v_cuenta;
  begin
    update public.cuentas_contables set activo = false where id = v_cuenta;
    raise exception 'FALLO: desactivó la cuenta de una tarifa de retención';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la cuenta de una tarifa de retención no se desactiva';
  end;
end $$;
rollback;

\echo '== db:com-07 El IVA va al costo o a su cuenta según el ajuste'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_r jsonb;
  v_id bigint;
  v_co bigint;
  v_lineas jsonb := jsonb_build_array(
    pruebas.de_insumo('Arequipe', 5, 'kg', 119000),
    jsonb_build_object('destino', 'gasto', 'categoria_id', pruebas.categoria('Transporte y domicilios'), 'valor', 11900));
begin
  -- Por definir: el IVA se anota, pero queda dentro del costo.
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica',
    'lineas', v_lineas, 'iva', 20900), gen_random_uuid());
  v_id := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar((v_r ->> 'total')::numeric = 130900 and (v_r ->> 'saldo')::numeric = 130900,
    'el total sigue siendo lo pagado, con IVA');
  perform pruebas.afirmar((select array_agg(iva order by orden) = array[19000, 1900]::numeric[] and bool_and(costo = valor)
    from public.compra_lineas where compra_id = v_id), 'el IVA se reparte entre los renglones y el costo no cambia');
  perform pruebas.afirmar(((public.detalle_compra(v_id)) ->> 'iva')::numeric = 20900
    and not ((public.detalle_compra(v_id)) ->> 'iva_descontable')::boolean, 'el detalle muestra el IVA anotado');
  reset role;
  v_co := pruebas.vigente('compras', v_id);
  perform pruebas.afirmar(
    pruebas.linea(v_co, '140505', 'debito', 119000) and pruebas.linea(v_co, '523550', 'debito', 11900)
    and pruebas.linea(v_co, '220505', 'credito', 130900)
    and (select count(*) = 3 from public.comprobante_lineas where comprobante_id = v_co),
    'mientras no se defina, el IVA hace parte del costo');

  -- La administración define que sí se descuenta.
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  perform public.guardar_ajustes_tributarios('{"iva_descontable": "si"}');
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica',
    'lineas', v_lineas, 'iva', 20900), gen_random_uuid());
  v_id := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar((select array_agg(costo order by orden) = array[100000, 10000]::numeric[]
    from public.compra_lineas where compra_id = v_id), 'el costo de cada renglón queda sin IVA');
  perform pruebas.afirmar((select costo_unitario = 23.8 from public.compra_lineas where compra_id = v_id and destino = 'insumo'),
    'el precio por gramo sigue siendo lo que se pagó');
  reset role;
  v_co := pruebas.vigente('compras', v_id);
  perform pruebas.afirmar(
    pruebas.linea(v_co, '140505', 'debito', 100000) and pruebas.linea(v_co, '523550', 'debito', 10000)
    and pruebas.linea(v_co, '240810', 'debito', 20900) and pruebas.linea(v_co, '220505', 'credito', 130900),
    'con el ajuste en «sí», el IVA va a su cuenta y no al costo');
  -- La primera compra no cambia: guardó cómo estaba el ajuste.
  perform pruebas.afirmar(pruebas.saldo('240810') = 20900 and pruebas.saldo('140505') = 219000,
    'las compras anteriores no se tocan');

  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  set local role authenticated;
  -- Los centavos del reparto no se pierden.
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica',
    'iva', 10, 'lineas', jsonb_build_array(
      pruebas.de_insumo('Arequipe', 1, 'kg', 100), pruebas.de_insumo('Arequipe', 1, 'kg', 100), pruebas.de_insumo('Arequipe', 1, 'kg', 100))),
    gen_random_uuid());
  perform pruebas.afirmar((select sum(iva) = 10 and sum(costo) = 290 from public.compra_lineas where compra_id = (v_r ->> 'compra_id')::bigint),
    'el reparto del IVA suma exactamente el IVA de la factura');
  begin
    perform public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(),
      'lineas', jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 1000)), 'iva', 1000), gen_random_uuid());
    raise exception 'FALLO: aceptó un IVA igual al total';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el IVA no puede ser todo lo pagado';
  end;
  begin
    perform public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(),
      'lineas', jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 1000)), 'iva', -1), gen_random_uuid());
    raise exception 'FALLO: aceptó un IVA negativo';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el IVA no puede ser negativo';
  end;
end $$;
rollback;

\echo '== db:com-03 Sin factura electrónica: falta el RUT o falta el documento soporte'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_prov bigint;
  v_r jsonb;
  v_id bigint;
  v_otra bigint;
  v_fe bigint;
  v_linea jsonb := jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 18000));
begin
  -- Proveedor nuevo con lo que la operadora sabe.
  v_prov := public.crear_proveedor('{"nombre": "Don Hojas", "tipo_persona": "natural", "facturador_electronico": false}'::jsonb);
  perform pruebas.afirmar((select es_proveedor and tipo_persona = 'natural' and facturador_electronico = false
    and declarante is null and regimen is null and numero_documento is null from public.terceros where id = v_prov),
    'el proveedor se crea con lo que se sabe; lo demás queda en «no sé»');
  perform pruebas.afirmar(public.crear_proveedor('{"nombre": "don hojas", "tipo_persona": "juridica", "declarante": true}'::jsonb) = v_prov,
    'un proveedor que ya existe no se duplica');
  perform pruebas.afirmar((select tipo_persona = 'natural' and declarante from public.terceros where id = v_prov),
    'si ya existe solo se completa lo que no se sabía');
  begin
    perform public.crear_proveedor('{"nombre": "Otro", "tipo_persona": "marciano"}'::jsonb);
    raise exception 'FALLO: aceptó un tipo de persona inventado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  los datos del proveedor se validan';
  end;

  -- No da factura electrónica y no hay RUT: no sirve para descontar impuestos.
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', v_prov, 'tipo_soporte', 'tiquete', 'lineas', v_linea), gen_random_uuid());
  v_id := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar(v_r -> 'avisos' = '["falta_rut"]'::jsonb, 'la compra queda marcada: falta el RUT');
  perform pruebas.afirmar((select count(*) = 1 and min(id) = v_id and min(avisos[1]) = 'falta_rut'
    from public.lista_compras(p_pendientes => true)), 'y aparece entre las compras con pendientes');
  -- Con factura electrónica no hay nada que avisar, sea quien sea el proveedor.
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', v_prov, 'tipo_soporte', 'factura_electronica', 'lineas', v_linea), gen_random_uuid());
  v_fe := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar(jsonb_array_length(v_r -> 'avisos') = 0, 'con factura electrónica no hay aviso');
  -- De un proveedor del que no se sabe nada: faltan sus datos.
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(), 'tipo_soporte', 'otro', 'lineas', v_linea), gen_random_uuid());
  v_otra := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar(v_r -> 'avisos' = '["datos_proveedor_pendientes"]'::jsonb, 'si no se sabe si factura, quedan pendientes los datos del proveedor');

  -- El RUT: en la carpeta propia, con la fecha que trae.
  begin
    perform public.adjuntar_rut(v_prov, 'otra-carpeta/rut.jpg', pruebas.hoy());
    raise exception 'FALLO: aceptó un RUT fuera de la carpeta propia';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el RUT se sube a la carpeta propia';
  end;
  begin
    perform public.adjuntar_rut(v_prov, '00000000-0000-0000-0000-0000000000d7/rut.jpg', pruebas.hoy() + 1);
    raise exception 'FALLO: aceptó un RUT con fecha futura';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la fecha del RUT no puede ser futura';
  end;
  perform public.adjuntar_rut(v_prov, '00000000-0000-0000-0000-0000000000d7/rut.jpg', pruebas.hoy() - 30);
  perform pruebas.afirmar(pruebas.avisos(v_id) = array['falta_rut'], 'con RUT pero sin documento, sigue faltando');
  perform public.actualizar_proveedor(v_prov, '{"tipo_documento": "CC", "numero_documento": "43.555.111"}');
  perform pruebas.afirmar((select numero_documento = '43555111' and tipo_documento = 'CC' and rut_fecha = pruebas.hoy() - 30
    from public.terceros where id = v_prov), 'quien compra completa el documento del proveedor');
  perform pruebas.afirmar(pruebas.avisos(v_id) = array['pendiente_documento_soporte'],
    'con documento y RUT, la compra pasa sola a «falta el documento soporte»');
  perform pruebas.afirmar(pruebas.avisos(v_fe) = '{}' and pruebas.avisos(v_otra) = array['datos_proveedor_pendientes'],
    'las demás compras no se tocan');
  perform public.actualizar_proveedor(v_prov, '{"numero_documento": "999"}');
  perform pruebas.afirmar((select numero_documento = '43555111' from public.terceros where id = v_prov),
    'un documento ya escrito no se cambia desde compras');
  -- Una compra nueva a ese proveedor nace ya con el pendiente del documento soporte.
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', v_prov, 'tipo_soporte', 'cuenta_cobro', 'lineas', v_linea), gen_random_uuid());
  perform pruebas.afirmar(v_r -> 'avisos' = '["pendiente_documento_soporte"]'::jsonb, 'la siguiente compra queda pendiente de documento soporte');

  -- Marcar que ya se hizo es de la administración.
  begin
    perform public.marcar_documento_soporte(v_id, 'DS-1');
    raise exception 'FALLO: quien compra marcó el documento soporte';
  exception when insufficient_privilege then raise notice 'ok  quien compra no marca el documento soporte';
  end;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  begin
    perform public.marcar_documento_soporte(v_id, '  ');
    raise exception 'FALLO: marcó el documento soporte sin número';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el documento soporte necesita su número';
  end;
  v_r := public.marcar_documento_soporte(v_id, ' DS-1 ');
  perform pruebas.afirmar(jsonb_array_length(v_r -> 'avisos') = 0
    and (public.detalle_compra(v_id)) ->> 'documento_soporte_numero' = 'DS-1', 'con el documento soporte hecho, la compra queda limpia');
  perform pruebas.afirmar((select count(*) = 2 from public.lista_compras(p_pendientes => true)), 'y sale de los pendientes');

  -- Los datos del otro proveedor: se completan y la compra se revisa sola.
  perform public.actualizar_proveedor(pruebas.proveedor(), '{"facturador_electronico": true}');
  perform pruebas.afirmar(pruebas.avisos(v_otra) = '{}', 'al saber que sí factura electrónicamente, el pendiente desaparece');
  perform public.actualizar_proveedor(pruebas.proveedor(), '{"facturador_electronico": null}');

  -- O la administración lo da por revisado, dejando escrito por qué.
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(), 'tipo_soporte', 'otro', 'lineas', v_linea), gen_random_uuid());
  v_otra := (v_r ->> 'compra_id')::bigint;
  begin
    perform public.resolver_aviso_compra(v_otra, 'datos_proveedor_pendientes', ' ');
    raise exception 'FALLO: dio por revisado un aviso sin decir por qué';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  para dar por revisado un aviso hay que escribir qué se revisó';
  end;
  v_r := public.resolver_aviso_compra(v_otra, 'datos_proveedor_pendientes', 'Compra menor, sin efecto en impuestos');
  perform pruebas.afirmar(jsonb_array_length(v_r -> 'avisos') = 0
    and jsonb_array_length((public.detalle_compra(v_otra)) -> 'avisos_resueltos') = 1
    and (public.detalle_compra(v_otra)) #>> '{avisos_resueltos,0,nota}' = 'Compra menor, sin efecto en impuestos',
    'el aviso queda resuelto con su nota');
  begin
    perform public.resolver_aviso_compra(v_otra, 'datos_proveedor_pendientes', 'Otra vez');
    raise exception 'FALLO: resolvió un aviso que la compra no tiene';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  no se resuelve un aviso que la compra no tiene';
  end;
end $$;
rollback;

\echo '== db:com-17 Pago en efectivo por encima del tope'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_r jsonb;
  v_id bigint;
  v_pago bigint;
  v_grande jsonb := jsonb_build_array(pruebas.de_insumo('Arequipe', 400, 'kg', 8000000));
begin
  perform public.actualizar_proveedor(pruebas.proveedor(), '{"facturador_electronico": true}');
  -- Sin UVT confirmada no hay tope que revisar.
  v_r := pruebas.compra(v_grande, jsonb_build_object('valor', 6000000, 'metodo_pago_id', pruebas.metodo('Efectivo')));
  perform pruebas.afirmar(jsonb_array_length(v_r -> 'avisos') = 0
    and not (public.aviso_saldo_pago(pruebas.metodo('Efectivo'), 6000000) ->> 'sobre_tope_efectivo')::boolean,
    'sin la UVT confirmada no se marca nada');

  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  perform public.guardar_uvt(pruebas.anio(), 50000, true);
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');

  -- 100 UVT de $50.000 son $5.000.000.
  v_r := public.aviso_saldo_pago(pruebas.metodo('Efectivo'), 5000001);
  perform pruebas.afirmar((v_r ->> 'sobre_tope_efectivo')::boolean and (v_r ->> 'tope_efectivo')::numeric = 5000000,
    'antes de guardar, la app sabe que el pago pasa del tope');
  perform pruebas.afirmar(not (public.aviso_saldo_pago(pruebas.metodo('Efectivo'), 5000000) ->> 'sobre_tope_efectivo')::boolean
    and not (public.aviso_saldo_pago(pruebas.metodo('Transferencia'), 9000000) ->> 'sobre_tope_efectivo')::boolean,
    'justo en el tope, o por el banco, no');
  perform pruebas.afirmar(
    (pruebas.sugerir(v_grande, jsonb_build_object('pago', jsonb_build_object('toda', true, 'metodo_pago_id', pruebas.metodo('Efectivo')))) -> 'avisos') ? 'efectivo_sobre_tope'
    and not (pruebas.sugerir(v_grande, jsonb_build_object('pago', jsonb_build_object('toda', true, 'metodo_pago_id', pruebas.metodo('Transferencia')))) -> 'avisos') ? 'efectivo_sobre_tope',
    'la vista previa de la compra también lo avisa');

  -- Pagada de una en efectivo.
  v_r := pruebas.compra(v_grande, jsonb_build_object('toda', true, 'metodo_pago_id', pruebas.metodo('Efectivo')));
  perform pruebas.afirmar(v_r -> 'avisos' = '["efectivo_sobre_tope"]'::jsonb and (v_r ->> 'saldo')::numeric = 0,
    'el pago se guarda y la compra queda marcada');
  perform pruebas.afirmar(((public.detalle_compra((v_r ->> 'compra_id')::bigint)) #>> '{pagos,0,sobre_tope_efectivo}')::boolean,
    'el pago también');
  perform pruebas.afirmar((select count(*) = 0 from public.lista_compras(p_pendientes => true)), 'es una marca, no un pendiente');
  -- Por el banco no se marca.
  v_r := pruebas.compra(v_grande, jsonb_build_object('toda', true, 'metodo_pago_id', pruebas.metodo('Transferencia')));
  perform pruebas.afirmar(jsonb_array_length(v_r -> 'avisos') = 0, 'la misma compra pagada por el banco no se marca');

  -- A crédito, con un abono grande en efectivo; al anularlo la marca se va.
  v_r := pruebas.compra(v_grande);
  v_id := (v_r ->> 'compra_id')::bigint;
  v_r := public.registrar_pago_compra(v_id, 5000001, pruebas.metodo('Efectivo'), null, null, gen_random_uuid());
  perform pruebas.afirmar(v_r -> 'avisos' = '["efectivo_sobre_tope"]'::jsonb, 'un abono en efectivo sobre el tope marca la compra');
  reset role;
  select p.id into v_pago from public.compra_pagos p where p.compra_id = v_id;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  v_r := public.anular_pago_compra(v_pago, 'Se pagó por el banco');
  perform pruebas.afirmar(jsonb_array_length(v_r -> 'avisos') = 0, 'al anular ese pago la marca desaparece');

  -- Sin tope no se revisa.
  perform public.guardar_ajustes_tributarios('{"tope_efectivo_uvt": null}');
  perform pruebas.afirmar(not (public.aviso_saldo_pago(pruebas.metodo('Efectivo'), 9000000) ->> 'sobre_tope_efectivo')::boolean,
    'si la administración quita el tope, deja de revisarse');
end $$;
rollback;

\echo '== db:com-18 Parámetros de impuestos: quién los ve y quién los cambia'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_tarifa bigint;
begin
  perform pruebas.afirmar((select count(*) = 1 from public.ajustes_tributarios) and (select count(*) = 1 from public.uvt)
    and (select count(*) = 6 from public.tarifas_retencion), 'quien compra lee los parámetros (para los avisos)');
  select id into v_tarifa from public.tarifas_retencion where concepto = 'compras' and condicion = 'declarante';
  begin
    perform public.guardar_ajustes_tributarios('{"regimen_empresa": "ordinario"}');
    raise exception 'FALLO: quien compra cambió el régimen';
  exception when insufficient_privilege then raise notice 'ok  quien compra no cambia el régimen';
  end;
  begin
    perform public.guardar_uvt(pruebas.anio(), 1, true);
    raise exception 'FALLO: quien compra cambió la UVT';
  exception when insufficient_privilege then raise notice 'ok  ni la UVT';
  end;
  begin
    perform public.guardar_tarifa_retencion(v_tarifa, 1, 0, pruebas.cuenta('236540'), true);
    raise exception 'FALLO: quien compra cambió una tarifa';
  exception when insufficient_privilege then raise notice 'ok  ni las tarifas';
  end;
  begin
    perform public.asignar_concepto_retencion(pruebas.categoria('Servicios'), 'servicios');
    raise exception 'FALLO: quien compra cambió el tipo de retención de una categoría';
  exception when insufficient_privilege then raise notice 'ok  ni el tipo de retención de una categoría';
  end;
  begin
    update public.uvt set confirmado = true;
    raise exception 'FALLO: escribió directo en la UVT';
  exception when insufficient_privilege then raise notice 'ok  nadie escribe directo en los parámetros';
  end;

  -- Quien no compra ni lleva contabilidad no ve nada.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000b1');
  perform pruebas.afirmar((select count(*) = 0 from public.ajustes_tributarios) and (select count(*) = 0 from public.tarifas_retencion)
    and (select count(*) = 0 from public.activos_fijos), 'bodega no ve parámetros ni equipos');
  begin
    perform public.sugerir_impuestos_compra('{}'::jsonb);
    raise exception 'FALLO: bodega pidió el cálculo de impuestos';
  exception when insufficient_privilege then raise notice 'ok  bodega no calcula impuestos de compras';
  end;
  begin
    perform public.actualizar_proveedor(pruebas.proveedor(), '{"declarante": true}');
    raise exception 'FALLO: bodega cambió un proveedor';
  exception when insufficient_privilege then raise notice 'ok  bodega no cambia proveedores';
  end;

  -- La contadora (solo lectura) ve; la asesora con permiso de contabilidad cambia.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');
  perform pruebas.afirmar((select count(*) = 6 from public.tarifas_retencion), 'la contadora ve las tarifas');
  begin
    perform public.guardar_uvt(pruebas.anio(), 1, true);
    raise exception 'FALLO: la contadora de solo lectura cambió la UVT';
  exception when insufficient_privilege then raise notice 'ok  la contadora de solo lectura no cambia parámetros';
  end;

  perform pruebas.ser('00000000-0000-0000-0000-0000000000a8');
  perform public.guardar_ajustes_tributarios('{"regimen_empresa": "simple", "iva_descontable": "no", "rut_vigencia_meses": 6}');
  perform pruebas.afirmar((select regimen_empresa = 'simple' and iva_descontable = 'no' and rut_vigencia_meses = 6
    and tope_efectivo_uvt = 100 from public.ajustes_tributarios), 'quien lleva la contabilidad define el régimen; lo que no envía no cambia');
  begin
    perform public.guardar_ajustes_tributarios('{"regimen_empresa": "otro"}');
    raise exception 'FALLO: aceptó un régimen inventado';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el régimen se valida';
  end;
  perform public.guardar_uvt(pruebas.anio() + 1, 55000, false);
  perform public.guardar_uvt(pruebas.anio() + 1, 56000, true);
  perform pruebas.afirmar((select valor = 56000 and confirmado from public.uvt where anio = pruebas.anio() + 1),
    'carga y corrige la UVT del año siguiente');
  begin
    perform public.guardar_tarifa_retencion(
      (select id from public.tarifas_retencion where concepto = 'honorarios' and condicion = 'natural'), 10, null, pruebas.cuenta('236515'), true);
    raise exception 'FALLO: confirmó una tarifa sin base';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  una tarifa no se confirma sin su base';
  end;
  perform public.guardar_tarifa_retencion(v_tarifa, 2.5, 27, pruebas.cuenta('236540'), true);
  perform pruebas.afirmar((select base_min_uvt = 27 and confirmado from public.tarifas_retencion where id = v_tarifa),
    'y confirma o corrige una tarifa');
end $$;
rollback;

\echo '== Todas las pruebas de compras pasaron'
