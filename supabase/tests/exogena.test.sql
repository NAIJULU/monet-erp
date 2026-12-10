-- =============================================================================
-- Pruebas de la base de la exógena
-- (docs/PLAN-CONTABILIDAD.md, fase 10a: db:exo-01 y db:exo-02).
-- Corre después de rls, contabilidad, tesorería, cierre, compras y
-- conciliación, que dejan el esquema "pruebas", los usuarios y los atajos
-- (ser, afirmar, cuenta, caja, banco, feria, metodo, categoria, proveedor,
-- de_insumo, con_empezar, con_falla, anio, hoy…). Todo pasa hoy, en el año en curso.
-- Los terceros y los valores son inventados.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Libros vacíos.
truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
delete from public.periodos_contables;
update public.tipos_comprobante set ultimo_numero = 0;

insert into public.terceros (nombre, es_proveedor, tipo_documento, numero_documento) values
  ('Exo Asesorías', true, 'NIT', '900000001'),
  ('Exo Bodega', true, 'CC', '10000002'),
  ('Exo Mensajería', true, 'CC', '10000003'),
  ('Exo Cliente', false, 'CC', '10000004'),
  ('Exo Socia Uno', false, 'CC', '10000005'),
  ('Exo Socia Dos', false, 'CC', '10000006'),
  ('Exo Arrendador', true, 'CC', '10000007');
update public.terceros set es_socio = true where nombre like 'Exo Socia%';

create function pruebas.exo(p_nombre text) returns bigint
language sql stable security definer as $$ select id from public.terceros where nombre = p_nombre; $$;
-- Un gasto del banco, con o sin «¿A quién se le pagó?».
create function pruebas.exo_gasto(p_valor numeric, p_concepto text, p_tercero bigint default null) returns bigint
language sql as $$
  insert into public.movimientos_financieros (fecha, tipo, categoria_id, concepto, valor, metodo_pago_id, tercero_id)
  values (pruebas.hoy(), 'gasto', pruebas.categoria('Servicios'), p_concepto, p_valor, pruebas.metodo('Transferencia'), p_tercero)
  returning id;
$$;
-- Una línea de nota contable.
create function pruebas.exo_l(p_codigo text, p_debito numeric, p_credito numeric, p_tercero bigint default null) returns jsonb
language sql stable as $$
  select jsonb_build_object('cuenta_id', pruebas.cuenta(p_codigo), 'tercero_id', p_tercero, 'debito', p_debito, 'credito', p_credito);
$$;
-- Configura los formatos como lo haría quien lleva la contabilidad: sin la
-- propuesta sembrada, solo con las cuentas de la prueba.
create function pruebas.exo_sin_semilla() returns void
language sql security definer as $$ delete from public.exogena_cuentas; $$;
create function pruebas.exo_cuenta(p_formato text, p_codigo text, p_concepto text default null, p_columna text default 'valor') returns jsonb
language sql stable as $$
  select jsonb_build_object('formato', p_formato, 'cuenta_id', pruebas.cuenta(p_codigo), 'columna', p_columna,
                            'concepto', p_concepto, 'confirmado', true);
$$;
-- La fila de un tercero (o de cuantías menores, con null) en un formato.
create function pruebas.exo_fila(p_r jsonb, p_tercero bigint, p_concepto text default null) returns jsonb
language sql immutable as $$
  select f from jsonb_array_elements(p_r -> 'filas') f
  where (case when p_tercero is null then (f ->> 'cuantias_menores')::boolean
              else (f ->> 'tercero_id')::bigint = p_tercero end)
    and (p_concepto is null or f ->> 'concepto' = p_concepto);
$$;
create function pruebas.exo_cruce(p_r jsonb, p_codigo text, p_columna text default 'valor') returns jsonb
language sql immutable as $$
  select c from jsonb_array_elements(p_r -> 'cruce') c where c ->> 'cuenta_codigo' = p_codigo and c ->> 'columna' = p_columna;
$$;
-- Movimiento del año de una cuenta en el mayor, al débito.
create function pruebas.exo_mayor(p_codigo text) returns numeric
language sql stable security definer as $$
  select coalesce(sum(l.debito - l.credito), 0) from public.comprobante_lineas l
  join public.comprobantes c on c.id = l.comprobante_id
  join public.cuentas_contables cu on cu.id = l.cuenta_id
  where cu.codigo = p_codigo and extract(year from c.fecha) = pruebas.anio();
$$;
-- En cada cuenta del cruce: reportado + sin identificar + otros = mayor.
create function pruebas.exo_cuadra(p_r jsonb) returns boolean
language sql immutable as $$
  select coalesce(bool_and((c ->> 'mayor')::numeric
           = (c ->> 'reportado')::numeric + (c ->> 'sin_identificar')::numeric + (c ->> 'otros')::numeric), true)
  from jsonb_array_elements(p_r -> 'cruce') c;
$$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== Exógena: estructura y lo sembrado'
select pruebas.afirmar((
  select count(*) = 4 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relrowsecurity
    and c.relname in ('ajustes_exogena', 'exogena_formatos', 'exogena_conceptos', 'exogena_cuentas')),
  'las cuatro tablas nuevas tienen RLS');
select pruebas.afirmar(
  has_table_privilege('authenticated', 'public.exogena_cuentas', 'select')
  and not has_table_privilege('authenticated', 'public.exogena_cuentas', 'insert')
  and not has_table_privilege('authenticated', 'public.exogena_conceptos', 'update')
  and not has_table_privilege('authenticated', 'public.exogena_formatos', 'delete')
  and not has_table_privilege('authenticated', 'public.ajustes_exogena', 'update'),
  'la configuración solo se escribe por la función');
select pruebas.afirmar(not has_function_privilege('anon', 'public.exogena(integer, text)', 'execute')
  and not has_function_privilege('anon', 'public.proveedores_para_gasto()', 'execute'),
  'sin sesión no se consulta nada');
select pruebas.afirmar((select count(*) = 8 and bool_and(not confirmado) and bool_and(fuente like 'R227 art. 1.3.5.%')
  from public.exogena_formatos), 'los ocho formatos llegan por confirmar, con su artículo');

\echo '== Fase 10b: la propuesta de cuentas se puede volver a correr; la categoría de procesos es un ajuste'
begin;
do $$
declare
  v_antes integer := (select count(*) from public.exogena_cuentas);
  v_nuevas integer;
begin
  update public.exogena_cuentas set confirmado = true, concepto = '5005'
  where id = (select min(e.id) from public.exogena_cuentas e where e.formato = '1001' and e.columna = 'valor');
  v_nuevas := privado.proponer_cuentas_exogena();
  perform pruebas.afirmar((select count(*) from public.exogena_cuentas) = v_antes + v_nuevas
    and privado.proponer_cuentas_exogena() = 0, 'volver a proponer no duplica cuentas');
  perform pruebas.afirmar((select count(*) = 1 from public.exogena_cuentas where confirmado and concepto = '5005'),
    'ni toca lo que ya se confirmó');
end $$;
rollback;
select pruebas.afirmar(not has_function_privilege('authenticated', 'privado.proponer_cuentas_exogena()', 'execute'),
  'solo las semillas proponen cuentas');
select pruebas.afirmar((select a.categoria_procesos_id = c.id from public.ajustes_negocio a, public.categorias_finanzas c
  where c.tipo = 'gasto' and c.nombre = 'Procesos delegados (cucuruchos, envoltura)'),
  'Monet sigue registrando los procesos por fuera en «Procesos delegados»');
select pruebas.afirmar((select count(*) > 0 and bool_and(not confirmado) and bool_and(fuente like 'R227 art. 1.3.5.%')
  from public.exogena_conceptos), 'los conceptos llegan por confirmar, con su artículo');
select pruebas.afirmar((select count(*) > 0 and bool_and(not confirmado) from public.exogena_cuentas),
  'la propuesta de cuentas llega por confirmar');
select pruebas.afirmar((select tipos_documento = '{}'::jsonb and pais_colombia is null and not confirmado from public.ajustes_exogena),
  'los códigos de tipo de documento y de país no vienen puestos');
select pruebas.afirmar((select tope_uvt = 3 and cuantias_numero = '222222222' from public.exogena_formatos where formato = '1001')
  and (select tope_uvt = 12 from public.exogena_formatos where formato = '1009')
  and (select tope_uvt is null from public.exogena_formatos where formato = '1007'),
  'el 1001 suma en cuantías menores a quien no llega a 3 UVT; el 1009, a 12 UVT; el 1007 no tiene tope');
select pruebas.afirmar((select c.codigo from public.exogena_cuentas e join public.cuentas_contables c on c.id = e.cuenta_id
  where e.formato = '1001' and e.columna = 'retencion' and c.codigo = '236525') = '236525'
  and (select concepto = '5004' from public.exogena_cuentas e where e.formato = '1001' and e.cuenta_id = pruebas.cuenta('513595'))
  and (select concepto = '5007' from public.exogena_cuentas e where e.formato = '1001' and e.cuenta_id = pruebas.cuenta('140505')),
  'la propuesta pone la retención, los servicios y las compras de inventario donde van');
select pruebas.afirmar(not exists (select 1 from public.exogena_cuentas e join public.cuentas_contables c on c.id = e.cuenta_id
  where e.formato = '1001' and (c.codigo like '54%' or c.codigo like '5160%')),
  'el impuesto de renta y la depreciación no se proponen como pagos');

\echo '== db:exo-01 1001 por tercero: pagos, IVA mayor valor, retención, reversas, cuantías menores y cruce'
begin;
select pruebas.con_empezar();
select pruebas.exo_sin_semilla();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_anio integer := pruebas.anio();
  v_compra bigint;
  v_error bigint;
  v_sin bigint;
  v_r jsonb;
  v_f jsonb;
  v_t jsonb;
begin
  perform public.guardar_exogena_config(jsonb_build_object('cuentas', jsonb_build_array(
    pruebas.exo_cuenta('1001', '513595', '5004'), pruebas.exo_cuenta('1001', '140505', '5007'),
    pruebas.exo_cuenta('1001', '236525', null, 'retencion'))));

  -- Sin la UVT del año confirmada no hay tope: nadie va a cuantías menores.
  perform pruebas.exo_gasto(50000, 'Domicilio pequeño', pruebas.exo('Exo Mensajería'));
  v_r := public.exogena(v_anio, '1001');
  perform pruebas.afirmar(v_r -> 'tope' = 'null'::jsonb and pruebas.exo_fila(v_r, null) is null
    and (pruebas.exo_fila(v_r, pruebas.exo('Exo Mensajería')) ->> 'valor')::numeric = 50000,
    'sin la UVT confirmada no hay cuantías menores: se reporta a cada tercero');
  perform public.guardar_uvt(v_anio, 50000, true);

  -- Una compra a crédito con IVA que no se descuenta: el IVA va al costo.
  v_compra := (public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica',
    'lineas', jsonb_build_array(pruebas.de_insumo('Arequipe', 30, 'kg', 714000)), 'iva', 114000), gen_random_uuid()) ->> 'compra_id')::bigint;
  -- Otra que se anula: su reversa resta todo, también el IVA.
  v_error := (public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica',
    'lineas', jsonb_build_array(pruebas.de_insumo('Arequipe', 10, 'kg', 238000)), 'iva', 38000), gen_random_uuid()) ->> 'compra_id')::bigint;
  perform public.anular_compra(v_error, 'Se registró dos veces');
  -- Gastos: uno con a quién se le pagó y otro sin.
  perform pruebas.exo_gasto(200000, 'Mantenimiento del congelador', pruebas.exo('Exo Bodega'));
  v_sin := pruebas.exo_gasto(150000, 'Arreglo eléctrico');
  -- Un servicio con retención, por nota: aunque es poco, se reporta con nombre.
  perform public.registrar_nota_contable('NC', pruebas.hoy(), 'Asesoría con retención', jsonb_build_array(
    pruebas.exo_l('513595', 100000, 0, pruebas.exo('Exo Asesorías')),
    pruebas.exo_l('236525', 0, 4000, pruebas.exo('Exo Asesorías')),
    pruebas.exo_l('220505', 0, 96000, pruebas.exo('Exo Asesorías'))));
  -- Un ajuste de inventario sin tercero no es un pago: queda en «otros movimientos».
  perform public.registrar_nota_contable('NC', pruebas.hoy(), 'Ajuste de inventario', jsonb_build_array(
    pruebas.exo_l('140505', 10000, 0), pruebas.exo_l('110505', 0, 10000)));

  v_r := public.exogena(v_anio, '1001');
  perform pruebas.afirmar((v_r ->> 'uvt')::numeric = 50000 and (v_r ->> 'tope')::numeric = 150000,
    'el tope de cuantías menores es 3 UVT del año');

  v_f := pruebas.exo_fila(v_r, pruebas.proveedor(), '5007');
  perform pruebas.afirmar((v_f ->> 'valor')::numeric = 714000 and (v_f ->> 'iva_mayor_valor')::numeric = 114000
    and (v_f ->> 'retencion')::numeric = 0,
    'la compra va al proveedor con su IVA mayor valor del costo; la anulada no suma nada');
  v_f := pruebas.exo_fila(v_r, pruebas.exo('Exo Asesorías'), '5004');
  perform pruebas.afirmar((v_f ->> 'valor')::numeric = 100000 and (v_f ->> 'retencion')::numeric = 4000
    and not (v_f ->> 'cuantias_menores')::boolean and v_f ->> 'numero_documento' = '900000001',
    'quien tuvo retención se reporta con nombre aunque no llegue al tope, y la retención va a su concepto');
  perform pruebas.afirmar((pruebas.exo_fila(v_r, pruebas.exo('Exo Bodega'), '5004') ->> 'valor')::numeric = 200000,
    'el gasto con «¿A quién se le pagó?» va a ese tercero');
  perform pruebas.afirmar(pruebas.exo_fila(v_r, pruebas.exo('Exo Mensajería')) is null
    and (pruebas.exo_fila(v_r, null, '5004') ->> 'valor')::numeric = 50000
    and pruebas.exo_fila(v_r, null, '5004') ->> 'numero_documento' = '222222222'
    and pruebas.exo_fila(v_r, null, '5004') ->> 'tipo_documento' = '43'
    and pruebas.exo_fila(v_r, null, '5004') ->> 'nombre' = 'CUANTÍAS MENORES',
    'quien no llega a 3 UVT se suma en la fila de cuantías menores');
  perform pruebas.afirmar(jsonb_array_length(v_r -> 'filas') = 4, 'cuatro filas: tres terceros y las cuantías menores');

  perform pruebas.afirmar(jsonb_array_length(v_r -> 'sin_identificar') = 1
    and (v_r #>> '{sin_identificar,0,valor}')::numeric = 150000
    and (v_r #>> '{sin_identificar,0,origen_id}')::bigint = v_sin
    and (v_r #>> '{sin_identificar,0,puede_asignarse}')::boolean,
    'el gasto sin tercero sale «sin identificar» y se puede asignar');

  perform pruebas.afirmar(pruebas.exo_cuadra(v_r), 'cada cuenta cruza: reportado + sin identificar + otros = mayor');
  perform pruebas.afirmar((pruebas.exo_cruce(v_r, '513595') ->> 'mayor')::numeric = pruebas.exo_mayor('513595')
    and (pruebas.exo_cruce(v_r, '513595') ->> 'mayor')::numeric = 500000
    and (pruebas.exo_cruce(v_r, '513595') ->> 'sin_identificar')::numeric = 150000,
    'el mayor del cruce es el de los libros');
  perform pruebas.afirmar((pruebas.exo_cruce(v_r, '140505') ->> 'mayor')::numeric = pruebas.exo_mayor('140505')
    and (pruebas.exo_cruce(v_r, '140505') ->> 'reportado')::numeric = 714000
    and (pruebas.exo_cruce(v_r, '140505') ->> 'otros')::numeric = 10000,
    'el ajuste de inventario queda en otros movimientos y la compra anulada se va con su reversa');
  perform pruebas.afirmar((pruebas.exo_cruce(v_r, '236525', 'retencion') ->> 'reportado')::numeric = 4000,
    'la retención practicada cruza con su cuenta');

  -- Completar a quién se le pagó no toca los libros.
  perform public.asignar_tercero_gasto(v_sin, pruebas.exo('Exo Bodega'));
  v_r := public.exogena(v_anio, '1001');
  perform pruebas.afirmar(jsonb_array_length(v_r -> 'sin_identificar') = 0
    and (pruebas.exo_fila(v_r, pruebas.exo('Exo Bodega'), '5004') ->> 'valor')::numeric = 350000
    and (pruebas.exo_cruce(v_r, '513595') ->> 'reportado')::numeric = 500000 and pruebas.exo_cuadra(v_r),
    'asignado el gasto, deja de estar sin identificar y suma a su tercero');
  perform pruebas.afirmar((select count(*) from public.comprobantes where origen_tabla = 'movimientos_financieros' and origen_id = v_sin) = 1,
    'y no se volvió a contabilizar');

  -- Los terceros que aparecen en el año, para revisar sus datos.
  v_t := public.exogena_terceros(v_anio);
  perform pruebas.afirmar(exists (select 1 from jsonb_array_elements(v_t) t
      where (t ->> 'id')::bigint = pruebas.exo('Exo Asesorías') and t -> 'formatos' = '["1001"]'::jsonb)
    and exists (select 1 from jsonb_array_elements(v_t) t where (t ->> 'id')::bigint = pruebas.exo('Exo Mensajería'))
    and not exists (select 1 from jsonb_array_elements(v_t) t where (t ->> 'id')::bigint = pruebas.exo('Exo Cliente')),
    'la lista de terceros trae a quien aparece en algún formato, también en cuantías menores');

  -- El código de la DIAN y el país se toman de los ajustes.
  perform public.guardar_exogena_config('{"ajustes": {"tipos_documento": {"NIT": "31", "CC": "13"}, "pais_colombia": "169", "confirmado": true}}');
  v_f := pruebas.exo_fila(public.exogena(v_anio, '1001'), pruebas.exo('Exo Asesorías'), '5004');
  perform pruebas.afirmar(v_f ->> 'tipo_documento' = '31' and v_f ->> 'tipo_documento_app' = 'NIT' and v_f ->> 'pais_codigo' = '169',
    'el tipo de documento y el país salen con el código anotado en los ajustes');

  -- Un año sin libros sale vacío y cuadrado.
  v_r := public.exogena(v_anio - 5, '1001');
  perform pruebas.afirmar(jsonb_array_length(v_r -> 'filas') = 0 and jsonb_array_length(v_r -> 'sin_identificar') = 0
    and pruebas.exo_cuadra(v_r), 'un año sin movimientos sale vacío');
  perform pruebas.con_falla('select public.exogena(2026, ''9999'')', 'Ese formato no existe.%', 'un formato que no existe se rechaza');
end $$;
rollback;

\echo '== db:exo-02 1005 a 1010, cuantías menores, sin identificar y permisos'
begin;
select pruebas.con_empezar();
select pruebas.exo_sin_semilla();
update public.ajustes_tributarios set iva_descontable = 'si';
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_anio integer := pruebas.anio();
  v_cliente bigint := (select tercero_id from public.clientes where id = 1);
  v_pedido bigint;
  v_total numeric;
  v_r jsonb;
  v_f jsonb;
  v_ingresos jsonb;
begin
  perform public.guardar_uvt(v_anio, 50000, true);
  select coalesce(jsonb_agg(pruebas.exo_cuenta('1007', c.codigo, '4001')), '[]'::jsonb) into v_ingresos
  from public.cuentas_contables c where c.clase = 4 and c.acepta_movimiento and c.activo and c.codigo <> '417505';
  perform public.guardar_exogena_config(jsonb_build_object('cuentas', v_ingresos || jsonb_build_array(
    pruebas.exo_cuenta('1005', '240810'), pruebas.exo_cuenta('1006', '240805'),
    pruebas.exo_cuenta('1008', '130505', '1315'),
    pruebas.exo_cuenta('1009', '220505', '2201'), pruebas.exo_cuenta('1009', '233505', '2206'),
    pruebas.exo_cuenta('1010', '310505'))));

  -- 1005 y 1009: compras a crédito con IVA descontable.
  perform public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica',
    'lineas', jsonb_build_array(pruebas.de_insumo('Arequipe', 30, 'kg', 714000)), 'iva', 114000), gen_random_uuid());
  perform public.registrar_compra(jsonb_build_object('tercero_id', pruebas.proveedor(), 'tipo_soporte', 'factura_electronica',
    'lineas', jsonb_build_array(pruebas.de_insumo('Arequipe', 5, 'kg', 119000)), 'iva', 19000), gen_random_uuid());
  -- Una cuenta por pagar pequeña.
  perform public.registrar_nota_contable('NC', pruebas.hoy(), 'Arriendo por pagar', jsonb_build_array(
    pruebas.exo_l('513595', 50000, 0, pruebas.exo('Exo Arrendador')),
    pruebas.exo_l('233505', 0, 50000, pruebas.exo('Exo Arrendador'))));
  -- 1006, 1007 y 1008: una venta con IVA anotada a mano, un pedido entregado y una venta de feria.
  perform public.registrar_nota_contable('NC', pruebas.hoy(), 'Venta con IVA', jsonb_build_array(
    pruebas.exo_l('130505', 119000, 0, pruebas.exo('Exo Cliente')),
    pruebas.exo_l('240805', 0, 19000), pruebas.exo_l('429505', 0, 100000)));
  v_pedido := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":10}]'::jsonb);
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  v_total := (select total from public.pedidos where id = v_pedido);
  perform pruebas.afirmar(v_total > 0, 'el pedido tiene valor');
  -- 1010: dos aportes de capital.
  perform public.registrar_aporte_capital(pruebas.exo('Exo Socia Uno'), 300000, pruebas.caja(), pruebas.hoy(), 'Aporte', gen_random_uuid());
  perform public.registrar_aporte_capital(pruebas.exo('Exo Socia Dos'), 100000, pruebas.caja(), pruebas.hoy(), 'Aporte', gen_random_uuid());

  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, metodo_pago_id, client_uuid, creado_por)
  values (pruebas.feria(), 1, 2, 8000, pruebas.metodo('Efectivo'), gen_random_uuid(), '00000000-0000-0000-0000-0000000000f1');
  -- Un gasto que registra la operadora, con a quién se le pagó.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  perform pruebas.afirmar(exists (select 1 from public.proveedores_para_gasto() p where p.nombre = 'Exo Bodega')
    and not exists (select 1 from public.proveedores_para_gasto() p where p.nombre = 'Exo Cliente'),
    'quien registra gastos ve la lista de proveedores');
  perform pruebas.exo_gasto(80000, 'Revisión del congelador', pruebas.exo('Exo Bodega'));
  perform pruebas.afirmar((select tercero_id = pruebas.exo('Exo Bodega') from public.movimientos_financieros
    where concepto = 'Revisión del congelador'), 'y guarda el gasto con su tercero');
  perform pruebas.con_falla(format('select public.exogena(%s, ''1001'')', v_anio), 'No tienes acceso%', 'la operadora no ve la exógena');
  perform pruebas.con_falla(format('select public.exogena_terceros(%s)', v_anio), 'No tienes acceso%', 'ni la lista de terceros');
  perform pruebas.con_falla('select public.guardar_exogena_config(''{"ajustes": {}}'')', '%', 'ni cambia su configuración');
  perform pruebas.con_falla(format('select public.asignar_tercero_gasto(1, %s)', pruebas.exo('Exo Bodega')), '%',
    'ni completa gastos sin identificar');
  perform pruebas.afirmar((select count(*) from public.exogena_cuentas) = 0, 'ni lee la configuración');

  -- La contadora lee.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');

  v_r := public.exogena(v_anio, '1005');
  perform pruebas.afirmar(jsonb_array_length(v_r -> 'filas') = 1
    and (pruebas.exo_fila(v_r, pruebas.proveedor()) ->> 'valor')::numeric = 133000
    and pruebas.exo_fila(v_r, pruebas.proveedor()) -> 'concepto' = 'null'::jsonb and pruebas.exo_cuadra(v_r),
    '1005: el IVA descontable va al proveedor, sin concepto');

  v_r := public.exogena(v_anio, '1006');
  perform pruebas.afirmar(jsonb_array_length(v_r -> 'filas') = 1
    and (pruebas.exo_fila(v_r, pruebas.exo('Exo Cliente')) ->> 'valor')::numeric = 19000 and pruebas.exo_cuadra(v_r),
    '1006: el IVA generado va al único tercero del comprobante');

  v_r := public.exogena(v_anio, '1007');
  perform pruebas.afirmar((pruebas.exo_fila(v_r, pruebas.exo('Exo Cliente'), '4001') ->> 'valor')::numeric = 100000,
    '1007: el ingreso va al cliente');
  perform pruebas.afirmar((pruebas.exo_fila(v_r, v_cliente, '4001') ->> 'valor')::numeric = v_total,
    '1007: la venta del pedido va al tercero del cliente');
  perform pruebas.afirmar((pruebas.exo_fila(v_r, null, '4001') ->> 'valor')::numeric = 16000
    and pruebas.exo_fila(v_r, null, '4001') ->> 'nombre' = 'CUANTÍAS MENORES',
    '1007: la venta de feria va a cuantías menores');
  perform pruebas.afirmar(pruebas.exo_cuadra(v_r) and jsonb_array_length(v_r -> 'sin_identificar') = 0, '1007 cruza con el mayor');

  v_r := public.exogena(v_anio, '1008');
  perform pruebas.afirmar((v_r ->> 'tope')::numeric = 600000
    and jsonb_array_length(v_r -> 'filas') = 1 and (pruebas.exo_fila(v_r, null, '1315') ->> 'valor')::numeric = 119000 + v_total,
    '1008: los saldos por cobrar que no llegan a 12 UVT se suman en cuantías menores');

  v_r := public.exogena(v_anio, '1009');
  perform pruebas.afirmar((pruebas.exo_fila(v_r, pruebas.proveedor(), '2201') ->> 'valor')::numeric = 833000
    and (pruebas.exo_fila(v_r, null, '2206') ->> 'valor')::numeric = 50000 and pruebas.exo_cuadra(v_r),
    '1009: el saldo con el proveedor se reporta; el pequeño, en cuantías menores');

  v_r := public.exogena(v_anio, '1010');
  perform pruebas.afirmar((pruebas.exo_fila(v_r, pruebas.exo('Exo Socia Uno')) ->> 'valor')::numeric = 300000
    and (pruebas.exo_fila(v_r, pruebas.exo('Exo Socia Uno')) ->> 'porcentaje')::numeric = 75
    and (pruebas.exo_fila(v_r, pruebas.exo('Exo Socia Dos')) ->> 'porcentaje')::numeric = 25,
    '1010: cada socia con su aporte y su porcentaje');

  perform pruebas.afirmar((select count(*) from public.exogena_cuentas) > 0, 'la contadora ve la configuración');
end $$;
rollback;

\echo '== Exógena: la configuración'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
begin
  perform public.guardar_exogena_config(jsonb_build_object(
    'formatos', jsonb_build_array(jsonb_build_object('formato', '1001', 'tope_uvt', 3, 'cuantias_tipo_documento', '43',
      'cuantias_numero', '222222222', 'cuantias_nombre', 'CUANTÍAS MENORES', 'confirmado', true)),
    'conceptos', jsonb_build_array(jsonb_build_object('formato', '1001', 'codigo', '5016', 'nombre', 'Demás costos y deducciones', 'confirmado', true),
      jsonb_build_object('formato', '1001', 'codigo', '5055', 'quitar', true)),
    'cuentas', jsonb_build_array(pruebas.exo_cuenta('1001', '513595', '5016'))));
  perform pruebas.afirmar((select confirmado from public.exogena_formatos where formato = '1001')
    and (select confirmado from public.exogena_conceptos where formato = '1001' and codigo = '5016')
    and not exists (select 1 from public.exogena_conceptos where formato = '1001' and codigo = '5055')
    and (select concepto = '5016' and confirmado from public.exogena_cuentas where formato = '1001' and cuenta_id = pruebas.cuenta('513595')),
    'quien lleva la contabilidad confirma formatos, conceptos y cuentas');
  perform pruebas.afirmar((select count(*) from public.exogena_cuentas where formato = '1001' and concepto = '5055') = 0,
    'al quitar un concepto, sus cuentas quedan sin concepto');
  perform pruebas.afirmar((public.exogena(pruebas.anio(), '1001') ->> 'conceptos_por_confirmar')::int
    = (select count(*) from public.exogena_conceptos where formato = '1001' and not confirmado),
    'la exógena dice cuántos conceptos faltan por confirmar');
  perform pruebas.con_falla('select public.guardar_exogena_config(''{"conceptos": [{"formato": "1001", "codigo": "50", "nombre": "x"}]}'')',
    'Cada concepto lleva%', 'un código de concepto incompleto se rechaza');
  perform pruebas.con_falla(format('select public.guardar_exogena_config(''{"cuentas": [{"formato": "1001", "cuenta_id": %s, "columna": "retencion", "concepto": "5004"}]}'')',
    pruebas.cuenta('236525')), '%', 'una retención no lleva concepto propio');
  perform pruebas.con_falla(format('select public.guardar_exogena_config(''{"cuentas": [{"formato": "1001", "cuenta_id": %s}]}'')',
    (select id from public.cuentas_contables where not acepta_movimiento limit 1)), 'Elige una cuenta activa%',
    'una cuenta que no recibe movimientos se rechaza');
end $$;
rollback;

\echo '== Exógena: nada quedó a medias'
select pruebas.afirmar((select count(*) from public.exogena_formatos where confirmado) = 0
  and (select not confirmado from public.ajustes_exogena), 'las pruebas no dejaron configuración confirmada');

\o
\echo 'Exógena: todas las pruebas pasaron.'
