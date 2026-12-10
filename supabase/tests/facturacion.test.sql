-- =============================================================================
-- Pruebas de los documentos electrónicos con InstaPOS
-- (docs/PLAN-CONTABILIDAD.md, fase 9: db:fe-01, db:fe-02 y db:fe-03).
-- Corre después de rls, contabilidad, tesorería, compras y conciliación, que
-- dejan el esquema "pruebas", los usuarios y los atajos (ser, afirmar, feria,
-- metodo, de_insumo, con_dia, con_falla…).
-- Aquí no se llama a InstaPOS: las funciones fe_tomar, fe_datos y fe_guardar
-- hacen lo que haría la función "facturar" con la llave de servicio.
-- Todos los datos son inventados.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Libros vacíos.
truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
delete from public.periodos_contables;
update public.tipos_comprobante set ultimo_numero = 0;

-- Enciende la facturación para ventas desde hace tres meses, con valores de prueba.
create function pruebas.fe_encender() returns void
language plpgsql security definer as $$
begin
  insert into public.uvt (anio, valor, confirmado)
  select distinct extract(year from d)::smallint, 50000, true
  from unnest(array[privado.hoy_bogota(), pruebas.con_dia(3, 1)]) d
  on conflict (anio) do update set valor = 50000, confirmado = true;
  update public.metodos_pago set nombre_instapos = 'Prueba ' || nombre where nombre in ('Efectivo', 'Nequi');
  update public.ajustes_facturacion
  set activa = true, desde = pruebas.con_dia(3, 1), tope_pos_uvt = 5, plazo_credito_dias = 30,
      medio_pago_credito = 'Prueba crédito', tipos_documento = '{"NIT": "NIT", "CC": "CC"}'
  where id = 1;
end;
$$;
create function pruebas.fe_vivo(p_origen text, p_id bigint) returns public.documentos_electronicos
language sql stable security definer as $$
  select d from public.documentos_electronicos d
  where d.id = privado.documento_vivo(p_origen, case when p_origen = 'pedido' then p_id end, null, null,
                                      case when p_origen = 'compra' then p_id end);
$$;
create function pruebas.fe_cobro(p_grupo uuid) returns public.documentos_electronicos
language sql stable security definer as $$
  select d from public.documentos_electronicos d
  where d.id = privado.documento_vivo('cobro_feria', null, pruebas.feria(), p_grupo, null);
$$;
create function pruebas.fe_doc(p_id bigint) returns public.documentos_electronicos
language sql stable security definer as $$ select d from public.documentos_electronicos d where d.id = p_id; $$;
create function pruebas.fe_cuantos(p_pedido bigint) returns integer
language sql stable security definer as $$
  select count(*)::integer from public.documentos_electronicos where pedido_id = p_pedido;
$$;
-- Lo que hace la función con la llave de servicio.
create function pruebas.fe_tomar(p_ids bigint[] default null) returns bigint[]
language sql security definer as $$ select coalesce(array_agg(t), '{}') from privado.tomar_documentos(p_ids, 20) t; $$;
create function pruebas.fe_datos(p_id bigint) returns jsonb
language sql stable security definer as $$ select privado.datos_documento(p_id); $$;
create function pruebas.fe_guardar(p_id bigint, p_resultado jsonb) returns text
language sql security definer as $$ select privado.guardar_resultado_documento(p_id, p_resultado); $$;
-- InstaPOS aceptó el documento.
create function pruebas.fe_aceptar(p_id bigint, p_numero text) returns text
language sql security definer as $$
  select privado.guardar_resultado_documento(p_id, jsonb_build_object(
    'estado', 'aceptado', 'enviado', true, 'tipo', 'factura', 'numero', p_numero,
    'cufe', md5(p_numero), 'qr', 'https://dian.invalid/' || p_numero, 'instapos_id', 1,
    'solicitud', jsonb_build_object('source_id', (select client_uuid from public.documentos_electronicos where id = p_id))));
$$;
-- Un pedido del cliente 1, entregado en la fecha indicada.
create function pruebas.fe_entregar(p_fecha date, p_facturar_a text default 'cliente') returns bigint
language plpgsql as $$
declare
  v_pedido bigint;
begin
  v_pedido := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":10}]'::jsonb, p_fecha_pedido => p_fecha);
  if p_facturar_a is not null then
    perform public.elegir_destinatario_factura(v_pedido, p_facturar_a);
  end if;
  perform public.cambiar_estado_pedido(v_pedido, 'entregado', null, p_fecha);
  return v_pedido;
end;
$$;
create function pruebas.fe_vender(p_grupo uuid, p_cantidad integer, p_renglones integer default null, p_vendido timestamptz default now())
returns bigint
language sql as $$
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, metodo_pago_id, vendido_en,
                                    client_uuid, grupo, renglones_grupo, creado_por)
  values (pruebas.feria(), 1, p_cantidad, 8000, pruebas.metodo('Efectivo'), p_vendido, gen_random_uuid(), p_grupo, p_renglones,
          (select auth.uid()))
  returning id;
$$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== Facturación: estructura y permisos'
select pruebas.afirmar((
  select count(*) = 2 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in ('ajustes_facturacion', 'documentos_electronicos') and c.relrowsecurity),
  'las dos tablas nuevas tienen RLS');
select pruebas.afirmar(
  has_table_privilege('authenticated', 'public.documentos_electronicos', 'select')
  and not has_table_privilege('authenticated', 'public.documentos_electronicos', 'insert')
  and not has_table_privilege('authenticated', 'public.documentos_electronicos', 'update')
  and not has_table_privilege('authenticated', 'public.ajustes_facturacion', 'update')
  and not has_table_privilege('anon', 'public.documentos_electronicos', 'select'),
  'los documentos y sus ajustes solo se leen; se escriben por funciones');
select pruebas.afirmar(
  not has_function_privilege('authenticated', 'public.facturacion_tomar(bigint[], integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.facturacion_datos(bigint)', 'execute')
  and not has_function_privilege('authenticated', 'public.facturacion_guardar(bigint, jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.facturacion_tomar(bigint[], integer)', 'execute')
  and has_function_privilege('service_role', 'public.facturacion_guardar(bigint, jsonb)', 'execute'),
  'tomar y guardar documentos es solo de la función, con la llave de servicio');
select pruebas.afirmar((select not activa and desde is null and tope_pos_uvt is null and tipos_documento = '{}'::jsonb
  from public.ajustes_facturacion),
  'la facturación nace apagada y sin topes ni códigos sembrados');
select pruebas.afirmar((select count(*) = 0 from public.impuestos_venta where codigo_instapos is not null)
  and (select count(*) = 0 from public.metodos_pago where nombre_instapos is not null),
  'ninguna correspondencia con InstaPOS viene inventada');

\echo '== Facturación apagada: nada cambia'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_pedido bigint;
  v_rev jsonb;
begin
  v_pedido := pruebas.fe_entregar(pruebas.con_dia(2, 10), null);
  perform pruebas.afirmar(pruebas.fe_cuantos(v_pedido) = 0, 'apagada: entregar un pedido no crea ningún documento');
  perform pruebas.fe_vender(gen_random_uuid(), 2);
  perform pruebas.afirmar((select count(*) = 0 from public.documentos_electronicos), 'ni vender en feria');
  v_rev := public.revision_cierre(extract(year from pruebas.con_dia(2, 1))::int, extract(month from pruebas.con_dia(2, 1))::int);
  perform pruebas.afirmar((v_rev ->> 'ventas_sin_factura')::int = 0 and (v_rev ->> 'facturas_sin_venta')::int = 0,
    'y el cierre no exige nada nuevo');
  perform public.cerrar_periodo(extract(year from pruebas.con_dia(2, 1))::int, extract(month from pruebas.con_dia(2, 1))::int);
  perform pruebas.afirmar(true, 'el mes se cierra como antes');
  perform pruebas.afirmar((public.control_facturacion()) ->> 'activa' = 'false'
    and jsonb_array_length((public.control_facturacion()) -> 'ventas_sin_factura') = 0, 'el control no lista nada');

  -- Encender exige lo mínimo, y es de la administración.
  perform pruebas.con_falla($f$select public.guardar_ajustes_facturacion('{"activa": true}')$f$, '%desde qué fecha%',
    'no se enciende sin la fecha de inicio');
  perform pruebas.con_falla($f$select public.guardar_ajustes_facturacion('{"activa": true, "desde": "2026-01-01"}')$f$, '%UVT%',
    'ni sin el tope en UVT');
  perform pruebas.afirmar((select not activa and desde is null from public.ajustes_facturacion), 'un intento fallido no guarda nada a medias');
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a9');
  perform pruebas.con_falla($f$select public.guardar_ajustes_facturacion('{"plazo_credito_dias": 15}')$f$, '%administración%',
    'quien lleva la contabilidad no cambia la facturación');
end $$;
rollback;

\echo '== Encender y llenar las correspondencias'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_iva bigint := (select id from public.impuestos_venta where tipo = 'iva' order by id limit 1);
  v_efectivo bigint := pruebas.metodo('Efectivo');
begin
  perform public.guardar_ajustes_facturacion(jsonb_build_object(
    'desde', privado.hoy_bogota(), 'tope_pos_uvt', 5, 'plazo_credito_dias', 30, 'medio_pago_credito', ' Crédito ',
    'tipos_documento', '{"NIT": "NIT", "CC": " CC ", "RARO": "X", "CE": ""}'::jsonb,
    'impuestos', jsonb_build_array(jsonb_build_object('id', v_iva, 'codigo', ' 01 ')),
    'metodos', jsonb_build_array(jsonb_build_object('id', v_efectivo, 'nombre', 'Efectivo POS'))));
  perform pruebas.afirmar((select not activa and tope_pos_uvt = 5 and medio_pago_credito = 'Crédito'
      and tipos_documento = '{"NIT": "NIT", "CC": "CC"}'::jsonb from public.ajustes_facturacion),
    'los datos se guardan sin encender; los tipos de documento desconocidos o vacíos se ignoran');
  perform pruebas.afirmar((select codigo_instapos = '01' from public.impuestos_venta where id = v_iva)
    and (select nombre_instapos = 'Efectivo POS' from public.metodos_pago where id = v_efectivo),
    'las correspondencias de impuestos y medios de pago quedan guardadas');
  reset role;
  update public.uvt set confirmado = false where true;
  set local role authenticated;
  perform pruebas.con_falla($f$select public.guardar_ajustes_facturacion('{"activa": true}')$f$, '%UVT de este año%',
    'no se enciende sin la UVT del año confirmada');
  reset role;
  insert into public.uvt (anio, valor, confirmado) values (extract(year from privado.hoy_bogota())::smallint, 50000, true)
  on conflict (anio) do update set confirmado = true;
  set local role authenticated;
  perform public.guardar_ajustes_facturacion('{"activa": true}');
  perform pruebas.afirmar((select activa from public.ajustes_facturacion), 'con todo lo mínimo, se enciende');
  perform public.guardar_ajustes_facturacion('{"activa": false}');
  perform pruebas.afirmar((select not activa and tope_pos_uvt = 5 from public.ajustes_facturacion), 'y se apaga sin perder lo configurado');
  perform pruebas.con_falla($f$select public.guardar_ajustes_facturacion('{"tope_pos_uvt": -1}')$f$, '%no es válido%',
    'un tope negativo no se acepta');
end $$;
rollback;

\echo '== db:fe-01 Un documento por venta, aunque se reintente'
begin;
select pruebas.con_empezar();
select pruebas.fe_encender();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_hoy date := privado.hoy_bogota();
  v_pedido bigint;
  v_a public.documentos_electronicos;
  v_b public.documentos_electronicos;
  v_datos jsonb;
  v_total numeric;
  v_antes integer;
begin
  v_pedido := pruebas.fe_entregar(v_hoy);
  select total into v_total from public.pedidos where id = v_pedido;
  v_a := pruebas.fe_vivo('pedido', v_pedido);
  perform pruebas.afirmar(v_a.estado = 'por_solicitar' and v_a.fecha_venta = v_hoy and v_a.total = v_total
    and v_a.referencia = 'Pedido #' || v_pedido and v_a.client_uuid is not null,
    'al entregar nace el documento, por solicitar, con la fecha y el total de la venta');
  perform pruebas.afirmar(pruebas.vigente('pedidos', v_pedido) is not null, 'y la venta queda contabilizada igual que siempre');
  perform pruebas.afirmar((select count(*) = 1 from public.documentos_electronicos where pedido_id = v_pedido),
    'quien entrega ve el documento de su pedido');

  -- El candado: dos funciones a la vez no lo envían dos veces.
  perform pruebas.afirmar(pruebas.fe_tomar() = array[v_a.id], 'la función toma el documento');
  perform pruebas.afirmar(pruebas.fe_tomar() = '{}' and pruebas.fe_tomar(array[v_a.id]) = '{}',
    'mientras está tomado, nadie más lo toma');

  -- Lo que se le entrega a la función para armar la solicitud.
  v_datos := pruebas.fe_datos(v_a.id);
  perform pruebas.afirmar(v_datos ->> 'destinatario' = 'cliente' and (v_datos ->> 'vigente')::boolean
    and (v_datos ->> 'total')::numeric = v_total and jsonb_array_length(v_datos -> 'lineas') = 1
    and (v_datos -> 'lineas' -> 0 ->> 'cantidad')::numeric = 10
    and v_datos -> 'documento' ->> 'client_uuid' = v_a.client_uuid::text
    and (v_datos -> 'ajustes' ->> 'tope_pos_uvt')::numeric = 5 and (v_datos -> 'ajustes' ->> 'uvt')::numeric = 50000
    and jsonb_array_length(v_datos -> 'pagos') = 0,
    'los hechos del documento: a quién, qué se vendió, el total, los pagos y los topes');

  -- Reabrir sin haber enviado: el documento se descarta y al volver a entregar nace otro.
  perform public.cambiar_estado_pedido(v_pedido, 'listo');
  perform pruebas.afirmar((pruebas.fe_vivo('pedido', v_pedido)).id is null and (pruebas.fe_doc(v_a.id)).estado = 'descartado',
    'reabrir un pedido sin factura enviada descarta el documento');
  perform pruebas.afirmar(pruebas.fe_guardar(v_a.id, '{"estado": "rechazado", "enviado": true}') = 'descartado',
    'si la respuesta llega tarde, el descartado sigue descartado');
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  v_b := pruebas.fe_vivo('pedido', v_pedido);
  perform pruebas.afirmar(v_b.id <> v_a.id and v_b.estado = 'por_solicitar' and v_b.client_uuid <> v_a.client_uuid,
    'al entregar otra vez hay un solo documento vivo, con su propio identificador');

  -- Un cobro registrado aparece entre los pagos.
  insert into public.movimientos_financieros (tipo, categoria_id, concepto, valor, metodo_pago_id, pedido_id)
  values ('ingreso', (select id from public.categorias_finanzas where nombre = 'Ventas a mayoristas'), 'Pago pedido', v_total,
          pruebas.metodo('Nequi'), v_pedido);
  v_datos := pruebas.fe_datos(v_b.id);
  perform pruebas.afirmar(v_datos -> 'pagos' -> 0 ->> 'nombre_instapos' = 'Prueba Nequi'
    and (v_datos -> 'pagos' -> 0 ->> 'valor')::numeric = v_total, 'el cobro llega con el nombre del medio de pago en InstaPOS');

  -- InstaPOS no confirma: queda en camino, con lo enviado congelado y espera creciente.
  perform pruebas.afirmar(pruebas.fe_tomar() = array[v_b.id], 'se toma el documento nuevo');
  perform pruebas.afirmar(pruebas.fe_guardar(v_b.id, jsonb_build_object('estado', 'pendiente', 'enviado', true, 'tipo', 'factura',
    'motivo', 'InstaPOS no respondió.', 'solicitud', jsonb_build_object('source_id', v_b.client_uuid))) = 'pendiente',
    'sin respuesta, el documento queda en camino');
  v_b := pruebas.fe_doc(v_b.id);
  perform pruebas.afirmar(v_b.estado = 'pendiente' and v_b.intentos = 1 and v_b.tomado_en is null
    and v_b.proximo_intento > now() and v_b.solicitud ->> 'source_id' = v_b.client_uuid::text,
    'guarda lo que envió, cuenta el intento y agenda el siguiente');
  perform pruebas.afirmar(pruebas.fe_tomar() = '{}', 'antes de tiempo no se reintenta solo');
  perform pruebas.con_falla(format($f$select public.elegir_destinatario_factura(%s, 'consumidor_final')$f$, v_pedido),
    '%ya se envió%', 'con la factura enviada ya no se cambia a nombre de quién va');
  perform public.reintentar_documento(v_b.id);
  perform pruebas.afirmar(pruebas.fe_tomar() = array[v_b.id], '«Volver a intentar» lo deja tomar de inmediato');
  perform pruebas.afirmar((pruebas.fe_doc(v_b.id)).solicitud ->> 'source_id' = v_b.client_uuid::text,
    'y el reintento conserva la misma solicitud');

  -- La DIAN lo acepta. Después de eso nada lo devuelve.
  perform pruebas.afirmar(pruebas.fe_aceptar(v_b.id, 'FE-100') = 'aceptado', 'InstaPOS responde aceptado');
  v_b := pruebas.fe_doc(v_b.id);
  perform pruebas.afirmar(v_b.estado = 'aceptado' and v_b.numero = 'FE-100' and v_b.cufe = md5('FE-100')
    and v_b.emitido_en is not null and v_b.motivo is null and v_b.intentos = 2 and v_b.proximo_intento is null,
    'queda aceptado con número, CUFE y fecha de emisión');
  perform pruebas.afirmar(pruebas.fe_guardar(v_b.id, '{"estado": "rechazado", "enviado": true}') = 'aceptado'
    and (pruebas.fe_doc(v_b.id)).numero = 'FE-100', 'un documento aceptado nunca retrocede');
  perform pruebas.afirmar(pruebas.fe_tomar() = '{}' and pruebas.fe_tomar(array[v_b.id]) = '{}', 'ni se vuelve a tomar');

  -- CA 9.1: el CUFE queda enlazado al comprobante de la venta.
  perform pruebas.afirmar(
    (public.documento_de_comprobante(pruebas.vigente('pedidos', v_pedido))) ->> 'cufe' = md5('FE-100')
    and (public.documento_de_comprobante(pruebas.vigente('pedidos', v_pedido))) ->> 'numero' = 'FE-100',
    'el comprobante de la venta muestra el número y el CUFE de su factura');

  -- Reabrir y volver a entregar un pedido ya facturado no pide otra factura.
  perform public.cambiar_estado_pedido(v_pedido, 'listo');
  perform pruebas.afirmar((pruebas.fe_doc(v_b.id)).estado = 'aceptado', 'reabrir no toca la factura aceptada');
  perform public.cambiar_estado_pedido(v_pedido, 'entregado');
  perform pruebas.afirmar((pruebas.fe_vivo('pedido', v_pedido)).id = v_b.id and pruebas.fe_cuantos(v_pedido) = 2,
    'al entregarlo de nuevo sigue con su factura: no se pide otra');

  -- El reinicio de la práctica no borra documentos: la DIAN ya los tiene.
  reset role;
  select count(*) into v_antes from public.documentos_electronicos;
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  set local role authenticated;
  set constraints all immediate;
  set constraints all deferred;
  perform public.reiniciar_contabilidad(pruebas.con_dia(3, 1), false);
  perform pruebas.afirmar((select count(*) = v_antes from public.documentos_electronicos)
    and (pruebas.fe_doc(v_b.id)).cufe = md5('FE-100'), 'reiniciar la práctica no borra los documentos electrónicos');
  perform pruebas.afirmar((public.documento_de_comprobante(pruebas.vigente('pedidos', v_pedido))) ->> 'numero' = 'FE-100',
    'y el comprobante nuevo de la venta sigue enlazado a su factura');
end $$;
rollback;

\echo '== db:fe-01 Rechazos, datos que faltan y permisos'
begin;
select pruebas.con_empezar();
select pruebas.fe_encender();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_pedido bigint;
  v_doc public.documentos_electronicos;
begin
  -- Sin elegir a nombre de quién (una app sin actualizar): el dato llega vacío.
  v_pedido := pruebas.fe_entregar(privado.hoy_bogota(), null);
  v_doc := pruebas.fe_vivo('pedido', v_pedido);
  perform pruebas.afirmar(pruebas.fe_datos(v_doc.id) -> 'destinatario' = 'null'::jsonb, 'sin elegir destinatario, la función lo sabe');
  perform pruebas.fe_tomar();
  perform pruebas.afirmar(pruebas.fe_guardar(v_doc.id, '{"estado": "falta_dato", "motivo": "Elige a nombre de quién va la factura."}') = 'falta_dato',
    'si falta un dato, el documento lo dice');
  perform pruebas.afirmar((pruebas.fe_doc(v_doc.id)).intentos = 0 and (pruebas.fe_doc(v_doc.id)).proximo_intento is null
    and (pruebas.fe_doc(v_doc.id)).tomado_en is null and (pruebas.fe_doc(v_doc.id)).motivo = 'Elige a nombre de quién va la factura.',
    'lo que no se alcanzó a enviar no cuenta como intento ni se reintenta solo');
  perform pruebas.afirmar(pruebas.fe_tomar() = '{}', 'mientras falte el dato no se toma');
  perform public.elegir_destinatario_factura(v_pedido, 'consumidor_final');
  v_doc := pruebas.fe_doc(v_doc.id);
  perform pruebas.afirmar(v_doc.estado = 'por_solicitar' and v_doc.motivo is null
    and (select facturar_a = 'consumidor_final' from public.pedidos where id = v_pedido),
    'al elegir destinatario el documento queda listo para pedirse');
  perform pruebas.con_falla(format($f$select public.elegir_destinatario_factura(%s, 'la vecina')$f$, v_pedido),
    '%a nombre de quién%', 'el destinatario es el cliente o consumidor final');

  -- La DIAN rechaza: se guarda el motivo y espera la corrección.
  perform pruebas.fe_tomar();
  perform pruebas.fe_guardar(v_doc.id, jsonb_build_object('estado', 'rechazado', 'enviado', true, 'tipo', 'pos',
    'motivo', 'La DIAN rechazó el documento.', 'errores', '["Regla FAK24"]'::jsonb,
    'solicitud', jsonb_build_object('source_id', v_doc.client_uuid)));
  v_doc := pruebas.fe_doc(v_doc.id);
  perform pruebas.afirmar(v_doc.estado = 'rechazado' and v_doc.errores = '["Regla FAK24"]'::jsonb and v_doc.proximo_intento is null,
    'un rechazo guarda los errores y no se reintenta solo');
  perform pruebas.afirmar(pruebas.fe_tomar() = '{}', 'rechazado no se toma');

  -- Quien vende en feria no reintenta la factura de un pedido; quien lleva pedidos, sí.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  perform pruebas.con_falla(format('select public.reintentar_documento(%s)', v_doc.id), '%permiso%',
    'sin permiso de pedidos no se reintenta la factura de un pedido');
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  perform public.reintentar_documento(v_doc.id);
  v_doc := pruebas.fe_doc(v_doc.id);
  perform pruebas.afirmar(v_doc.estado = 'por_solicitar' and v_doc.solicitud is null and v_doc.errores is null,
    'al reintentar un rechazo la solicitud se arma de nuevo, con el mismo identificador');

  -- Sin llave o sin configuración: el documento queda como estaba.
  perform pruebas.fe_tomar();
  perform pruebas.afirmar(pruebas.fe_guardar(v_doc.id, '{"estado": "por_solicitar", "motivo": "Falta la llave de InstaPOS."}') = 'por_solicitar',
    'si no se pudo ni intentar, sigue por solicitar');
  perform pruebas.afirmar((pruebas.fe_doc(v_doc.id)).tomado_en is null and (pruebas.fe_doc(v_doc.id)).intentos = 1
    and (pruebas.fe_doc(v_doc.id)).motivo = 'Falta la llave de InstaPOS.', 'queda suelto, con el motivo y sin sumar intentos');

  -- El portal de mayoristas no ve documentos ni ajustes.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000c1');
  perform pruebas.afirmar((select count(*) = 0 from public.documentos_electronicos)
    and (select count(*) = 0 from public.ajustes_facturacion), 'un mayorista no ve documentos ni ajustes de facturación');
  perform pruebas.con_falla('select public.control_facturacion()', '%acceso%', 'ni el control');
end $$;
rollback;

\echo '== db:fe-01 Cobros de feria'
begin;
select pruebas.con_empezar();
select pruebas.fe_encender();
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
do $$
declare
  v_grupo uuid := gen_random_uuid();
  v_solo uuid := gen_random_uuid();
  v_viejo uuid := gen_random_uuid();
  v_venta bigint;
  v_doc public.documentos_electronicos;
  v_datos jsonb;
begin
  -- Un cobro de dos renglones llega renglón por renglón.
  perform pruebas.fe_vender(v_grupo, 2, 2);
  v_doc := pruebas.fe_cobro(v_grupo);
  perform pruebas.afirmar(v_doc.estado = 'por_solicitar' and v_doc.total = 16000 and v_doc.fecha_venta = privado.hoy_bogota()
    and v_doc.referencia = 'Venta en Feria de caja', 'al sincronizar el primer renglón nace el documento del cobro');
  perform pruebas.afirmar(pruebas.fe_tomar() = '{}', 'pero no se envía hasta que lleguen todos sus renglones');
  perform pruebas.fe_vender(v_grupo, 1, 2);
  perform pruebas.afirmar((pruebas.fe_cobro(v_grupo)).id = v_doc.id and (pruebas.fe_cobro(v_grupo)).total = 24000,
    'el segundo renglón entra al mismo documento');
  perform pruebas.afirmar(pruebas.fe_tomar() = array[v_doc.id], 'con el cobro completo, se toma');
  v_datos := pruebas.fe_datos(v_doc.id);
  perform pruebas.afirmar(v_datos ->> 'destinatario' = 'consumidor_final' and v_datos -> 'cliente' = 'null'::jsonb
    and jsonb_array_length(v_datos -> 'lineas') = 2 and (v_datos ->> 'total')::numeric = 24000
    and v_datos -> 'pagos' = jsonb_build_array(jsonb_build_object('metodo', 'Efectivo', 'nombre_instapos', 'Prueba Efectivo', 'valor', 24000)),
    'un cobro de feria va a consumidor final, con sus renglones y su medio de pago');
  perform pruebas.fe_aceptar(v_doc.id, 'POS-1');
  perform pruebas.con_falla('select public.documento_de_comprobante(1)', '%acceso a la contabilidad%',
    'quien vende en feria no consulta comprobantes');
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  perform pruebas.afirmar((select count(*) = 2 from public.evento_ventas v
    where (public.documento_de_comprobante(pruebas.vigente('evento_ventas', v.id))) ->> 'numero' = 'POS-1'),
    'los comprobantes de los dos renglones muestran el mismo documento');
  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');

  -- Una app sin actualizar no dice cuántos renglones son: espera dos minutos de calma.
  v_venta := pruebas.fe_vender(v_solo, 1);
  perform pruebas.afirmar(pruebas.fe_tomar() = '{}', 'sin saber cuántos renglones son, espera');
  reset role;
  alter table public.documentos_electronicos disable trigger tocar_documentos_electronicos;
  update public.documentos_electronicos set actualizado_en = now() - interval '3 minutes' where grupo = v_solo;
  alter table public.documentos_electronicos enable trigger tocar_documentos_electronicos;
  set local role authenticated;
  perform pruebas.afirmar(pruebas.fe_tomar() = array[(pruebas.fe_cobro(v_solo)).id], 'y después de dos minutos sin renglones nuevos, se toma');
  perform pruebas.fe_guardar((pruebas.fe_cobro(v_solo)).id, '{"estado": "falta_dato", "motivo": "x"}');

  -- Anular la venta antes de facturarla descarta el documento.
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  delete from public.evento_ventas where id = v_venta;
  perform pruebas.afirmar((pruebas.fe_cobro(v_solo)).id is null, 'anular una venta sin facturar descarta su documento');

  -- Lo vendido antes de la fecha de inicio no pide documento.
  perform pruebas.fe_vender(v_viejo, 1, 1, (pruebas.con_dia(4, 15)::text || ' 12:00:00-05')::timestamptz);
  perform pruebas.afirmar((pruebas.fe_cobro(v_viejo)).id is null, 'una venta anterior a la fecha de inicio no pide documento');
end $$;
rollback;

\echo '== db:fe-02 Control del periodo y cierre'
begin;
select pruebas.con_empezar();
select pruebas.fe_encender();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_anio int := extract(year from pruebas.con_dia(2, 1))::int;
  v_mes int := extract(month from pruebas.con_dia(2, 1))::int;
  v_uno bigint;
  v_dos bigint;
  v_tres bigint;
  v_grupo uuid := gen_random_uuid();
  v_d1 bigint;
  v_d2 bigint;
  v_d3 bigint;
  v_control jsonb;
  v_rev jsonb;
begin
  v_uno := pruebas.fe_entregar(pruebas.con_dia(2, 10));
  v_dos := pruebas.fe_entregar(pruebas.con_dia(2, 12), 'consumidor_final');
  perform pruebas.fe_vender(v_grupo, 3, 1, (pruebas.con_dia(2, 14)::text || ' 12:00:00-05')::timestamptz);
  -- Una venta del mes siguiente no entra en el control de este.
  v_tres := pruebas.fe_entregar(pruebas.con_dia(1, 5));
  v_d1 := (pruebas.fe_vivo('pedido', v_uno)).id;
  v_d2 := (pruebas.fe_vivo('pedido', v_dos)).id;
  v_d3 := (pruebas.fe_cobro(v_grupo)).id;

  v_control := public.control_facturacion(v_anio, v_mes);
  perform pruebas.afirmar((v_control ->> 'activa')::boolean and jsonb_array_length(v_control -> 'ventas_sin_factura') = 3
    and jsonb_array_length(v_control -> 'facturas_sin_venta') = 0, 'el control lista las tres ventas del mes sin factura');
  perform pruebas.afirmar(v_control -> 'ventas_sin_factura' -> 0 ->> 'referencia' = 'Pedido #' || v_uno
    and v_control -> 'ventas_sin_factura' -> 0 ->> 'estado' = 'por_solicitar'
    and (v_control -> 'ventas_sin_factura' -> 0 ->> 'documento_id')::bigint = v_d1
    and v_control -> 'ventas_sin_factura' -> 2 ->> 'origen' = 'cobro_feria'
    and (v_control -> 'ventas_sin_factura' -> 2 ->> 'total')::numeric = 24000,
    'cada una con su fecha, su total y en qué va su documento');
  perform pruebas.afirmar(
    not exists (select 1 from jsonb_array_elements(v_control -> 'ventas_sin_factura') x where x ->> 'referencia' = 'Pedido #' || v_tres)
    and exists (select 1 from jsonb_array_elements((public.control_facturacion()) -> 'ventas_sin_factura') x
                where x ->> 'referencia' = 'Pedido #' || v_tres),
    'la venta del mes siguiente no está en el control del mes; sin mes, el control muestra todo lo pendiente hasta hoy');

  v_rev := public.revision_cierre(v_anio, v_mes);
  perform pruebas.afirmar((v_rev ->> 'ventas_sin_factura')::int = 3 and (v_rev ->> 'facturas_sin_venta')::int = 0
    and (v_rev ->> 'por_contabilizar')::int = 0, 'la revisión del cierre cuenta las ventas sin factura');
  perform pruebas.con_falla(format('select public.cerrar_periodo(%s, %s)', v_anio, v_mes), '%ventas de este mes sin su factura%',
    'con ventas sin factura el mes no se cierra');

  -- En camino o rechazada sigue siendo "sin factura".
  perform pruebas.fe_tomar();
  perform pruebas.fe_guardar(v_d1, '{"estado": "pendiente", "enviado": true}');
  perform pruebas.fe_guardar(v_d2, '{"estado": "rechazado", "enviado": true, "motivo": "La DIAN rechazó el documento."}');
  perform pruebas.fe_aceptar(v_d3, 'POS-9');
  v_control := public.control_facturacion(v_anio, v_mes);
  perform pruebas.afirmar(jsonb_array_length(v_control -> 'ventas_sin_factura') = 2
    and v_control -> 'ventas_sin_factura' -> 1 ->> 'motivo' = 'La DIAN rechazó el documento.',
    'una factura en camino o rechazada no cuenta como hecha; la aceptada sale de la lista');
  perform pruebas.fe_aceptar(v_d1, 'FE-1');
  perform public.reintentar_documento(v_d2);
  perform pruebas.fe_tomar();
  perform pruebas.fe_aceptar(v_d2, 'POS-10');
  perform pruebas.afirmar((public.revision_cierre(v_anio, v_mes) ->> 'ventas_sin_factura')::int = 0, 'con las tres aceptadas, cero ventas sin factura');

  -- Factura sin venta: el pedido se reabre después de facturado.
  perform public.cambiar_estado_pedido(v_dos, 'listo');
  v_control := public.control_facturacion(v_anio, v_mes);
  perform pruebas.afirmar(jsonb_array_length(v_control -> 'facturas_sin_venta') = 1
    and (v_control -> 'facturas_sin_venta' -> 0 ->> 'documento_id')::bigint = v_d2
    and v_control -> 'facturas_sin_venta' -> 0 ->> 'numero' = 'POS-10'
    and v_control -> 'facturas_sin_venta' -> 0 ->> 'motivo' = 'El pedido ya no está entregado.'
    and jsonb_array_length(v_control -> 'ventas_sin_factura') = 0,
    'un pedido reabierto después de facturado sale en «facturas sin venta»');
  perform pruebas.con_falla(format('select public.cerrar_periodo(%s, %s)', v_anio, v_mes), '%sin su venta%',
    'con una factura sin venta el mes no se cierra');

  -- Se anula con una nota hecha en InstaPOS; solo quien lleva la contabilidad.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  perform pruebas.con_falla(format($f$select public.marcar_documento_anulado(%s, 'NC-1')$f$, v_d2), '%permiso%',
    'anular un documento es de quien lleva la contabilidad');
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  perform pruebas.con_falla(format($f$select public.marcar_documento_anulado(%s, '  ')$f$, v_d2), '%número de la nota%',
    'la anulación necesita el número de la nota');
  perform public.marcar_documento_anulado(v_d2, ' NC-1 ');
  perform pruebas.afirmar((pruebas.fe_doc(v_d2)).nota_numero = 'NC-1' and (pruebas.fe_doc(v_d2)).anulado_en is not null
    and (pruebas.fe_vivo('pedido', v_dos)).id is null, 'el documento queda anulado con su nota');
  perform pruebas.afirmar(jsonb_array_length((public.control_facturacion(v_anio, v_mes)) -> 'facturas_sin_venta') = 0,
    'y sale del control');

  -- Una venta de feria que cambia después de facturada también se marca.
  update public.evento_ventas set cantidad = 2 where grupo = v_grupo;
  v_control := public.control_facturacion(v_anio, v_mes);
  perform pruebas.afirmar(v_control -> 'facturas_sin_venta' -> 0 ->> 'motivo' = 'La venta cambió después de facturarla.',
    'una venta que cambia después de facturada se marca');
  perform public.marcar_documento_anulado(v_d3, 'NC-2');
  perform pruebas.afirmar((pruebas.fe_cobro(v_grupo)).id <> v_d3 and (pruebas.fe_cobro(v_grupo)).estado = 'por_solicitar'
    and (pruebas.fe_cobro(v_grupo)).total = 16000,
    'al anularla, la venta que sigue en pie pide un documento nuevo por el valor corregido');
  perform pruebas.fe_tomar();
  perform pruebas.fe_aceptar((pruebas.fe_cobro(v_grupo)).id, 'POS-11');

  -- Con las dos listas en cero, el mes se cierra.
  v_rev := public.revision_cierre(v_anio, v_mes);
  perform pruebas.afirmar((v_rev ->> 'ventas_sin_factura')::int = 0 and (v_rev ->> 'facturas_sin_venta')::int = 0,
    'las dos listas quedan en cero');
  perform public.cerrar_periodo(v_anio, v_mes);
  perform pruebas.afirmar((select estado = 'cerrado' from public.periodos_contables where anio = v_anio and mes = v_mes),
    'y el mes se cierra');
  perform pruebas.afirmar((public.revision_cierre(v_anio, v_mes) ->> 'ventas_sin_factura')::int = 0, 'un mes cerrado no vuelve a contar');
end $$;
rollback;

\echo '== db:fe-02 Ventas de antes de encender: se piden una por una'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_pedido bigint;
  v_grupo uuid := gen_random_uuid();
  v_doc bigint;
  v_control jsonb;
begin
  -- Se venden con la facturación apagada…
  v_pedido := pruebas.fe_entregar(pruebas.con_dia(2, 10), null);
  perform pruebas.fe_vender(v_grupo, 2, 1, (pruebas.con_dia(2, 11)::text || ' 12:00:00-05')::timestamptz);
  perform pruebas.con_falla(format($f$select public.pedir_factura_venta('pedido', %s)$f$, v_pedido), '%no le toca%',
    'apagada: no se pide la factura de ninguna venta');
  -- …y después se enciende con una fecha «desde» anterior a esas ventas.
  perform pruebas.fe_encender();
  perform pruebas.afirmar(pruebas.fe_cuantos(v_pedido) = 0 and (pruebas.fe_cobro(v_grupo)).id is null,
    'encender no pide solas las facturas de las ventas anteriores');
end $$;
do $$
declare
  v_pedido bigint := (select max(id) from public.pedidos);
  v_grupo uuid := (select grupo from public.evento_ventas order by id desc limit 1);
  v_control jsonb := public.control_facturacion();
  v_doc bigint;
begin
  perform pruebas.afirmar(exists (
      select 1 from jsonb_array_elements(v_control -> 'ventas_sin_factura') x
      where x ->> 'referencia' = 'Pedido #' || v_pedido and x ->> 'documento_id' is null)
    and exists (
      select 1 from jsonb_array_elements(v_control -> 'ventas_sin_factura') x
      where x ->> 'origen' = 'cobro_feria' and (x ->> 'grupo')::uuid = v_grupo and x ->> 'documento_id' is null),
    'pero el control las muestra, sin documento');

  perform pruebas.ser('00000000-0000-0000-0000-0000000000f1');
  perform pruebas.con_falla(format($f$select public.pedir_factura_venta('pedido', %s)$f$, v_pedido), '%',
    'quien no lleva la contabilidad no las pide');
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  v_doc := public.pedir_factura_venta('pedido', v_pedido);
  perform pruebas.afirmar((pruebas.fe_doc(v_doc)).estado = 'por_solicitar' and (pruebas.fe_doc(v_doc)).pedido_id = v_pedido
    and (pruebas.fe_doc(v_doc)).fecha_venta = pruebas.con_dia(2, 10), 'pedirla crea el documento del pedido, con la fecha de la venta');
  perform pruebas.afirmar(public.pedir_factura_venta('pedido', v_pedido) = v_doc and pruebas.fe_cuantos(v_pedido) = 1,
    'pedirla dos veces no crea dos');
  v_doc := public.pedir_factura_venta('cobro_feria', p_evento_id => pruebas.feria(), p_grupo => v_grupo);
  perform pruebas.afirmar(v_doc = (pruebas.fe_cobro(v_grupo)).id and (pruebas.fe_doc(v_doc)).total = 16000,
    'y la del cobro de feria, con su total');
  perform pruebas.con_falla($f$select public.pedir_factura_venta('compra', 1)$f$, '%Solo las ventas%', 'las compras no se piden así');
end $$;
rollback;

\echo '== db:fe-03 Documento soporte de una compra'
begin;
select pruebas.con_empezar();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_prov bigint;
  v_r jsonb;
  v_compra bigint;
  v_otra bigint;
  v_doc bigint;
  v_datos jsonb;
  v_linea jsonb := jsonb_build_array(pruebas.de_insumo('Arequipe', 1, 'kg', 18000));
begin
  v_prov := public.crear_proveedor('{"nombre": "Doña Mora", "tipo_persona": "natural", "facturador_electronico": false}'::jsonb);
  perform public.actualizar_proveedor(v_prov, '{"tipo_documento": "CC", "numero_documento": "43555222"}');
  perform public.adjuntar_rut(v_prov, '00000000-0000-0000-0000-00000000000a/rut.jpg', privado.hoy_bogota() - 30);
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', v_prov, 'tipo_soporte', 'cuenta_cobro', 'lineas', v_linea), gen_random_uuid());
  v_compra := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar(v_r -> 'avisos' = '["pendiente_documento_soporte"]'::jsonb, 'la compra nace marcada: falta el documento soporte');

  perform pruebas.con_falla(format('select public.pedir_documento_soporte(%s)', v_compra), '%apagada%',
    'con la facturación apagada no se pide');
  reset role;
  perform pruebas.fe_encender();
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  set local role authenticated;
  perform pruebas.con_falla(format('select public.pedir_documento_soporte(%s)', v_compra), '%permiso%',
    'quien registra compras no pide el documento soporte');
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  perform pruebas.afirmar((pruebas.fe_vivo('compra', v_compra)).id is null, 'registrar la compra no lo pide solo: es con el botón');
  perform pruebas.con_falla(format('select public.pedir_documento_soporte(%s)', v_compra), '%hasta cuándo se paga%',
    'una compra sin pagar del todo necesita la fecha de pago');
  perform pruebas.con_falla(format($f$select public.pedir_documento_soporte(%s, '%s')$f$, v_compra, privado.hoy_bogota() - 1),
    '%anterior a hoy%', 'que no puede ser anterior a hoy');

  v_doc := public.pedir_documento_soporte(v_compra, privado.hoy_bogota() + 15);
  perform pruebas.afirmar((pruebas.fe_doc(v_doc)).estado = 'por_solicitar' and (pruebas.fe_doc(v_doc)).pago_hasta = privado.hoy_bogota() + 15
    and (pruebas.fe_doc(v_doc)).referencia = 'Compra #' || v_compra, 'al pedirlo nace el documento de la compra');
  perform pruebas.afirmar(public.pedir_documento_soporte(v_compra, privado.hoy_bogota() + 20) = v_doc, 'pedirlo otra vez no crea otro');
  perform pruebas.afirmar((pruebas.fe_doc(v_doc)).pago_hasta = privado.hoy_bogota() + 20, 'actualiza el que hay');
  perform pruebas.afirmar((public.detalle_compra(v_compra)) -> 'avisos' = '["pendiente_documento_soporte"]'::jsonb
    and (public.detalle_compra(v_compra)) ->> 'documento_soporte_numero' is null,
    'mientras falte, la compra sigue marcada');

  v_datos := pruebas.fe_datos(v_doc);
  perform pruebas.afirmar(v_datos ->> 'destinatario' = 'proveedor' and v_datos -> 'cliente' ->> 'numero_documento' = '43555222'
    and v_datos -> 'cliente' ->> 'tipo_documento' = 'CC' and (v_datos ->> 'total')::numeric = 18000
    and (v_datos -> 'lineas' -> 0 ->> 'valor')::numeric = 18000 and v_datos -> 'lineas' -> 0 ->> 'descripcion' = 'Arequipe'
    and v_datos -> 'lineas' -> 0 -> 'impuestos' = '[]'::jsonb and v_datos -> 'documento' ->> 'pago_hasta' = (privado.hoy_bogota() + 20)::text,
    'los hechos del documento soporte: el proveedor, lo comprado sin impuestos y la fecha de pago');

  -- InstaPOS lo acepta: se guarda el CUDS y la compra queda limpia.
  perform pruebas.afirmar(pruebas.fe_tomar() = array[v_doc], 'la función lo toma');
  perform pruebas.fe_guardar(v_doc, jsonb_build_object('estado', 'aceptado', 'enviado', true, 'tipo', 'documento_soporte',
    'numero', 'DS-7', 'cufe', 'cuds-de-prueba', 'instapos_id', 7));
  perform pruebas.afirmar((pruebas.fe_doc(v_doc)).cufe = 'cuds-de-prueba' and (pruebas.fe_doc(v_doc)).tipo = 'documento_soporte',
    'el CUDS queda guardado');
  perform pruebas.afirmar((public.detalle_compra(v_compra)) -> 'avisos' = '[]'::jsonb
    and (public.detalle_compra(v_compra)) ->> 'documento_soporte_numero' = 'DS-7', 'y la compra deja de estar marcada, con su número');
  perform pruebas.afirmar((public.documento_de_comprobante(pruebas.vigente('compras', v_compra))) ->> 'cufe' = 'cuds-de-prueba',
    'el comprobante de la compra muestra su documento soporte');
  perform pruebas.con_falla(format('select public.pedir_documento_soporte(%s)', v_compra), '%ya tiene%', 'no se pide dos veces');

  -- Anular la compra después: documento sin compra, hasta anularlo con su nota.
  perform public.anular_compra(v_compra, 'Se registró por error');
  perform pruebas.afirmar((public.control_facturacion()) -> 'facturas_sin_venta' -> 0 ->> 'motivo' = 'La compra se anuló.',
    'un documento soporte de una compra anulada sale en el control');
  perform public.marcar_documento_anulado(v_doc, 'NA-1');
  perform pruebas.afirmar(jsonb_array_length((public.control_facturacion()) -> 'facturas_sin_venta') = 0, 'hasta que se anula con su nota de ajuste');

  -- Anular una compra con el documento sin enviar lo descarta.
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', v_prov, 'tipo_soporte', 'cuenta_cobro', 'lineas', v_linea,
    'pago', jsonb_build_object('toda', true, 'metodo_pago_id', pruebas.metodo('Efectivo'))), gen_random_uuid());
  v_otra := (v_r ->> 'compra_id')::bigint;
  v_doc := public.pedir_documento_soporte(v_otra);
  perform pruebas.afirmar((pruebas.fe_doc(v_doc)).pago_hasta is null
    and pruebas.fe_datos(v_doc) -> 'pagos' -> 0 ->> 'nombre_instapos' = 'Prueba Efectivo',
    'una compra pagada no pide fecha de pago y lleva su medio de pago');
  perform public.anular_compra(v_otra, 'Se registró por error');
  perform pruebas.afirmar((pruebas.fe_doc(v_doc)).estado = 'descartado', 'anular la compra antes de enviar descarta el documento');

  -- Anular el documento de una compra vigente la vuelve a marcar.
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', v_prov, 'tipo_soporte', 'cuenta_cobro', 'lineas', v_linea,
    'pago', jsonb_build_object('toda', true, 'metodo_pago_id', pruebas.metodo('Efectivo'))), gen_random_uuid());
  v_otra := (v_r ->> 'compra_id')::bigint;
  v_doc := public.pedir_documento_soporte(v_otra);
  perform pruebas.fe_tomar();
  perform pruebas.fe_guardar(v_doc, '{"estado": "aceptado", "enviado": true, "tipo": "documento_soporte", "numero": "DS-8", "cufe": "cuds-8"}');
  perform public.marcar_documento_anulado(v_doc, 'NA-2');
  perform pruebas.afirmar((public.detalle_compra(v_otra)) -> 'avisos' = '["pendiente_documento_soporte"]'::jsonb
    and (public.detalle_compra(v_otra)) ->> 'documento_soporte_numero' is null,
    'si se anula el documento soporte, la compra vuelve a quedar marcada');
end $$;
rollback;

\echo '== Facturación: nada quedó a medias'
select pruebas.afirmar((select count(*) = 0 from public.documentos_electronicos)
  and (select not activa from public.ajustes_facturacion), 'las pruebas no dejaron documentos ni la facturación encendida');
\echo 'Documentos electrónicos: todas las pruebas pasaron.'
