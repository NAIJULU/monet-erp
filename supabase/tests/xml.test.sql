-- =============================================================================
-- Pruebas de la factura del proveedor por XML (docs/PLAN-CONTABILIDAD.md, fase 5).
-- Corre después de rls, contabilidad, tesorería, compras e inventario
-- valorizado, que dejan el esquema "pruebas", los usuarios, los atajos y los
-- insumos de prueba. Cada caso corre en su transacción y se deshace al final.
--
-- La app es quien lee el archivo; aquí se prueba que la base no confía en lo
-- que le mandan y que el archivo guardado no se puede cambiar ni borrar.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Libros vacíos.
truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
delete from public.periodos_contables;
update public.tipos_comprobante set ultimo_numero = 0;

insert into public.terceros (nombre, es_proveedor) values ('Lácteos La Pradera', true);
insert into public.terceros (nombre, es_proveedor, tipo_documento, numero_documento)
values ('Distribuidora El Trigal', true, 'NIT', '800555111');

create function pruebas.pradera() returns bigint
language sql stable as $$ select id from public.terceros where nombre = 'Lácteos La Pradera'; $$;
-- Un CUFE inventado: 96 caracteres hexadecimales.
create function pruebas.cufe(p_n integer) returns text
language sql immutable as $$ select repeat(lpad(to_hex(p_n), 4, '0'), 24); $$;
-- Lo que hace la app antes de registrar: guardar el XML en la carpeta de quien lo carga.
create function pruebas.guardar_xml(p_cufe text) returns void
language sql as $$
  insert into storage.objects (bucket_id, name) values ('facturas', (select auth.uid())::text || '/' || p_cufe || '.xml');
$$;
-- La compra tal como la arma la app a partir de una factura de La Pradera (NIT 900123456-7).
create function pruebas.datos_factura(p_cufe text, p_lineas jsonb, p_extra jsonb default '{}') returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'tercero_id', pruebas.pradera(), 'tipo_soporte', 'factura_electronica', 'numero_soporte', 'FE-1042',
    'cufe', p_cufe, 'lineas', p_lineas,
    'total_factura', (select sum((l ->> 'valor')::numeric) from jsonb_array_elements(p_lineas) l),
    'emisor', jsonb_build_object('tipo_documento', 'NIT', 'numero_documento', '900123456', 'dv', 7),
    'adquirente', jsonb_build_object('numero_documento', '901234567', 'nombre', 'Alimentos de Prueba S.A.S.')
  ) || p_extra;
$$;
create function pruebas.factura(p_cufe text, p_lineas jsonb, p_extra jsonb default '{}') returns bigint
language sql as $$
  select (public.registrar_compra(pruebas.datos_factura(p_cufe, p_lineas, p_extra), gen_random_uuid()) ->> 'compra_id')::bigint;
$$;
-- Renglones: crema en cajas de 5 litros (con IVA), vasos por unidad y un domicilio.
create function pruebas.renglon_crema(p_valor numeric, p_iva numeric, p_contenido numeric default 5000) returns jsonb
language sql stable as $$
  select jsonb_build_object('destino', 'insumo', 'insumo_id', pruebas.insumo('Crema de prueba'),
    'cantidad', 3 * p_contenido, 'unidad', 'ml', 'valor', p_valor, 'iva', p_iva,
    'alias', jsonb_build_object('clave', 'c:cr-5l', 'codigo', 'CR-5L', 'descripcion', 'CREMA DE LECHE CAJA X 5 L',
      'unidad_factura', 'NIU', 'contenido', p_contenido));
$$;
create function pruebas.renglon_flete(p_valor numeric, p_iva numeric default 0) returns jsonb
language sql stable as $$
  select jsonb_build_object('destino', 'gasto', 'categoria_id', pruebas.categoria('Transporte y domicilios'),
    'descripcion', 'Flete', 'valor', p_valor, 'iva', p_iva,
    'alias', jsonb_build_object('clave', 'd:flete', 'descripcion', 'Flete', 'unidad_factura', '94'));
$$;
create function pruebas.equivalencias() returns jsonb
language sql stable as $$ select public.equivalencias_proveedor(pruebas.pradera()); $$;
create function pruebas.de_la_compra(p_id bigint) returns public.compras
language sql stable security definer as $$ select c.* from public.compras c where c.id = p_id; $$;
-- Cuántas compras registradas salieron de una factura.
create function pruebas.con_factura() returns integer
language sql stable security definer as $$ select count(*)::integer from public.compras where cufe is not null; $$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== Factura por XML: estructura'
select pruebas.afirmar((select not public and file_size_limit = 10485760 and allowed_mime_types = array['application/xml', 'text/xml']
  from storage.buckets where id = 'facturas'), 'el bucket de facturas es privado, de 10 MB y solo recibe XML');
select pruebas.afirmar((
  select count(*) filter (where cmd = 'INSERT') = 1 and count(*) filter (where cmd = 'SELECT') = 1
     and count(*) filter (where cmd in ('UPDATE', 'DELETE', 'ALL')) = 0
  from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'facturas:%'),
  'en el bucket de facturas se sube y se lee: no hay cómo cambiar ni borrar');
select pruebas.afirmar((select c.relrowsecurity from pg_class c where c.oid = 'public.proveedor_items'::regclass)
  and not has_table_privilege('authenticated', 'public.proveedor_items', 'insert')
  and not has_table_privilege('authenticated', 'public.proveedor_items', 'update')
  and not has_table_privilege('authenticated', 'public.proveedor_items', 'delete'),
  'lo aprendido de cada proveedor tiene RLS y nadie lo escribe directo');
select pruebas.afirmar((
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'privado') and has_function_privilege('anon', p.oid, 'execute')) = 0,
  'anon no ejecuta ninguna función');
select pruebas.afirmar((
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef) = 0, 'ninguna función expuesta es SECURITY DEFINER');
select pruebas.afirmar('factura_a_otro' = any (privado.avisos_pendientes()),
  'que la factura salió a nombre de otro es un pendiente que contabilidad puede dar por revisado');

\echo '== db:xml-01 Un CUFE ya registrado se rechaza; si la compra se anula, se puede volver a cargar'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_cufe text := pruebas.cufe(1);
  v_uuid uuid := gen_random_uuid();
  v_lineas jsonb := jsonb_build_array(pruebas.renglon_crema(150000, 0));
  v_r jsonb;
  v_id bigint;
  v_otra bigint;
begin
  perform pruebas.guardar_xml(v_cufe);
  v_r := public.compra_por_cufe(v_cufe, pruebas.pradera(), 'FE-1042');
  perform pruebas.afirmar(v_r -> 'registrada' = 'null'::jsonb and v_r -> 'parecida' = 'null'::jsonb,
    'antes de registrarla, la factura no aparece como cargada');

  v_r := public.registrar_compra(pruebas.datos_factura(v_cufe, v_lineas), v_uuid);
  v_id := (v_r ->> 'compra_id')::bigint;
  perform pruebas.afirmar((select c.cufe = v_cufe and c.xml_path = '00000000-0000-0000-0000-0000000000d7/' || v_cufe || '.xml'
      and c.tipo_soporte = 'factura_electronica' and c.numero_soporte = 'FE-1042' and c.total = 150000
    from pruebas.de_la_compra(v_id) c), 'la compra guarda el CUFE y dónde quedó el XML');
  perform pruebas.afirmar((select tiene_soporte from public.lista_compras(pruebas.hoy(), pruebas.hoy()) where id = v_id),
    'en la lista, la compra cuenta como «con soporte»');
  perform pruebas.afirmar((public.detalle_compra(v_id) ->> 'cufe') = v_cufe
    and (public.detalle_compra(v_id) ->> 'xml_path') like '%.xml'
    and (public.detalle_compra(v_id) #>> '{lineas,0,iva}')::numeric = 0,
    'el detalle de la compra trae la factura y el IVA de cada renglón');

  v_r := public.registrar_compra(pruebas.datos_factura(v_cufe, v_lineas), v_uuid);
  perform pruebas.afirmar((v_r ->> 'repetido')::boolean and (v_r ->> 'compra_id')::bigint = v_id,
    'reintentar el mismo registro no la duplica ni la rechaza');

  begin
    perform pruebas.factura(v_cufe, v_lineas);
    raise exception 'FALLO: aceptó dos veces la misma factura';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm = 'Esta factura ya está registrada: compra del ' || to_char(pruebas.hoy(), 'DD/MM/YYYY') || ' a Lácteos La Pradera.',
      'el rechazo dice cuál es la compra: ' || sqlerrm);
  end;
  v_r := public.compra_por_cufe(upper(v_cufe));
  perform pruebas.afirmar((v_r #>> '{registrada,id}')::bigint = v_id and v_r #>> '{registrada,proveedor}' = 'Lácteos La Pradera',
    'y la app puede avisarlo antes de llenar la compra');
  perform pruebas.afirmar((select count(*) = 1 from pruebas.capas('Crema de prueba') k
    join public.compra_lineas l on l.id = k.compra_linea_id where l.compra_id = v_id),
    'la factura repetida no dejó nada en el inventario');

  -- La administración anula la compra: la factura se puede volver a cargar.
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  perform public.anular_compra(v_id, 'Se cargó con el insumo equivocado');
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  perform pruebas.afirmar(public.compra_por_cufe(v_cufe) -> 'registrada' = 'null'::jsonb, 'anulada, ya no cuenta como registrada');
  v_otra := pruebas.factura(v_cufe, v_lineas);
  perform pruebas.afirmar(v_otra <> v_id and (select estado = 'registrada' and cufe = v_cufe from pruebas.de_la_compra(v_otra)),
    'tras anular, la misma factura se registra de nuevo');
end $$;
rollback;

\echo '== db:xml-02 El comprobante de la compra lleva al XML; la contadora lo lee y nadie lo cambia ni lo borra'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_cufe text := pruebas.cufe(2);
  v_ruta text := '00000000-0000-0000-0000-0000000000d7/' || v_cufe || '.xml';
  v_id bigint;
  v_co bigint;
  v_ce bigint;
  v_r jsonb;
  v_n integer;
begin
  perform pruebas.guardar_xml(v_cufe);
  v_id := (public.registrar_compra(
    pruebas.datos_factura(v_cufe, jsonb_build_array(pruebas.renglon_crema(150000, 0)))
      || jsonb_build_object('pago', jsonb_build_object('toda', true, 'metodo_pago_id', pruebas.metodo('Efectivo'))),
    gen_random_uuid()) ->> 'compra_id')::bigint;
  v_co := pruebas.vigente('compras', v_id);
  v_ce := pruebas.vigente('compra_pagos', (select id from public.compra_pagos where compra_id = v_id));
  perform pruebas.afirmar(v_co is not null and v_ce is not null, 'la compra y su pago quedaron contabilizados');

  begin
    perform public.soportes_comprobante(v_co);
    raise exception 'FALLO: quien compra consultó los soportes de un comprobante';
  exception when insufficient_privilege then
    raise notice 'ok  los soportes del comprobante son de quien ve la contabilidad';
  end;
  begin
    update storage.objects set name = '00000000-0000-0000-0000-0000000000d7/' || pruebas.cufe(99) || '.xml'
    where bucket_id = 'facturas' and name = v_ruta;
    get diagnostics v_n = row_count;
    perform pruebas.afirmar(v_n = 0, 'quien la cargó no puede cambiar el XML');
    delete from storage.objects where bucket_id = 'facturas' and name = v_ruta;
    get diagnostics v_n = row_count;
    perform pruebas.afirmar(v_n = 0, 'ni borrarlo');
  end;

  -- La contadora (solo lectura) llega del comprobante al archivo.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');
  v_r := public.soportes_comprobante(v_co);
  perform pruebas.afirmar((v_r ->> 'compra_id')::bigint = v_id and v_r ->> 'xml_path' = v_ruta and v_r ->> 'numero_soporte' = 'FE-1042',
    'el comprobante de la compra enlaza al XML guardado');
  perform pruebas.afirmar(public.soportes_comprobante(v_ce) ->> 'xml_path' = v_ruta,
    'el comprobante del pago también lleva a la factura');
  perform pruebas.afirmar((select count(*) = 1 from storage.objects where bucket_id = 'facturas' and name = v_ruta),
    'la contadora puede abrir el XML');
  delete from storage.objects where bucket_id = 'facturas' and name = v_ruta;
  get diagnostics v_n = row_count;
  perform pruebas.afirmar(v_n = 0, 'la contadora no lo borra');

  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  update storage.objects set name = '00000000-0000-0000-0000-00000000000a/' || v_cufe || '.xml'
  where bucket_id = 'facturas' and name = v_ruta;
  get diagnostics v_n = row_count;
  perform pruebas.afirmar(v_n = 0, 'la administración tampoco lo cambia');
  delete from storage.objects where bucket_id = 'facturas' and name = v_ruta;
  get diagnostics v_n = row_count;
  perform pruebas.afirmar(v_n = 0, 'ni lo borra');
  perform pruebas.afirmar((select count(*) = 1 from storage.objects where bucket_id = 'facturas' and name = v_ruta),
    'el XML sigue ahí');

  -- Quien no ve las compras no ve las facturas.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000b1');
  perform pruebas.afirmar((select count(*) = 0 from storage.objects where bucket_id = 'facturas'),
    'bodega no ve las facturas');
  begin
    perform pruebas.guardar_xml(pruebas.cufe(3));
    raise exception 'FALLO: subió una factura sin permiso de Compras';
  exception when insufficient_privilege then
    raise notice 'ok  sin permiso de Compras no se sube';
  end;
end $$;
rollback;

\echo '== El archivo: en la carpeta de quien registra y con el nombre de la factura'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_lineas jsonb := jsonb_build_array(pruebas.renglon_crema(150000, 0));
begin
  begin
    insert into storage.objects (bucket_id, name) values ('facturas', '00000000-0000-0000-0000-00000000000a/' || pruebas.cufe(4) || '.xml');
    raise exception 'FALLO: subió una factura a la carpeta de otro';
  exception when insufficient_privilege then
    raise notice 'ok  no se sube a la carpeta de otro';
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('facturas', '00000000-0000-0000-0000-0000000000d7/cualquier-cosa.xml');
    raise exception 'FALLO: subió un archivo que no lleva el nombre de la factura';
  exception when insufficient_privilege then
    raise notice 'ok  el archivo lleva el CUFE por nombre';
  end;

  begin
    perform pruebas.factura(pruebas.cufe(4), v_lineas);
    raise exception 'FALLO: registró una factura sin su archivo';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm = 'No se pudo guardar el archivo de la factura. Vuelve a intentarlo.', 'sin el XML guardado no se registra: ' || sqlerrm);
  end;

  -- El archivo existe, pero en la carpeta de otra persona.
  reset role;
  insert into storage.objects (bucket_id, name, owner_id)
  values ('facturas', '00000000-0000-0000-0000-00000000000a/' || pruebas.cufe(4) || '.xml', '00000000-0000-0000-0000-00000000000a');
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  set local role authenticated;
  begin
    perform pruebas.factura(pruebas.cufe(4), v_lineas);
    raise exception 'FALLO: registró con el archivo de otra persona';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el XML en carpeta ajena no sirve';
  end;

  perform pruebas.guardar_xml(pruebas.cufe(4));
  begin
    perform pruebas.factura('no-es-un-cufe', v_lineas);
    raise exception 'FALLO: aceptó un CUFE inválido';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el CUFE tiene que tener su forma';
  end;
  begin
    perform pruebas.factura(pruebas.cufe(4), v_lineas, '{"tipo_soporte": "tiquete"}');
    raise exception 'FALLO: aceptó un CUFE en un tiquete';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  con CUFE el soporte es factura electrónica';
  end;
  begin
    perform pruebas.factura(pruebas.cufe(4), v_lineas, '{"total_factura": 150001}');
    raise exception 'FALLO: aceptó renglones que no suman el total de la factura';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm = 'Los valores no suman el total de la factura.', 'los renglones tienen que sumar el total: ' || sqlerrm);
  end;
  begin
    perform pruebas.factura(pruebas.cufe(4), jsonb_build_array(pruebas.renglon_crema(150000, 0) - 'iva'));
    raise exception 'FALLO: aceptó un renglón de factura sin su IVA';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  cada renglón de la factura dice su IVA';
  end;
  perform pruebas.afirmar(pruebas.con_factura() = 0, 'ningún rechazo dejó una compra');
end $$;
rollback;

\echo '== El IVA es el de cada renglón, sin repartos; el costo y la retención salen de ahí'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_lineas jsonb := jsonb_build_array(pruebas.renglon_crema(1190000, 190000), pruebas.renglon_flete(1000000));
  v_id bigint;
  v_co bigint;
  v_r jsonb;
begin
  perform public.guardar_ajustes_tributarios('{"iva_descontable": "si", "regimen_empresa": "ordinario"}');
  perform public.guardar_uvt(pruebas.anio(), 50000, true);
  perform pruebas.confirmar_tarifas('compras');
  perform public.actualizar_proveedor(pruebas.pradera(), '{"declarante": true}');

  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  v_r := public.sugerir_impuestos_compra(pruebas.datos_factura(pruebas.cufe(5), v_lineas));
  perform pruebas.afirmar((v_r ->> 'iva')::numeric = 190000 and (v_r ->> 'iva_exacto')::boolean and (v_r ->> 'total')::numeric = 2190000,
    'el IVA de la compra es la suma del IVA de sus renglones');
  -- Con el reparto proporcional de antes la base sería otra: 1190000 − 190000 × 1190000 / 2190000 = 1086757,99.
  perform pruebas.afirmar((v_r #>> '{retenciones,0,base}')::numeric = 1000000 and (v_r ->> 'retencion')::numeric = 25000,
    'la base de la retención es lo comprado sin el IVA de esos renglones');

  perform pruebas.guardar_xml(pruebas.cufe(5));
  v_id := pruebas.factura(pruebas.cufe(5), v_lineas, '{"retencion_descontada": true}');
  perform pruebas.afirmar((select array_agg(iva order by orden) = array[190000, 0]::numeric[]
      and array_agg(costo order by orden) = array[1000000, 1000000]::numeric[]
    from public.compra_lineas where compra_id = v_id), 'cada renglón guarda su IVA y su costo sin IVA');
  perform pruebas.afirmar((select c.iva = 190000 and c.iva_descontable and c.retenido = 25000 from pruebas.de_la_compra(v_id) c),
    'la compra guarda el IVA de la factura y lo retenido');
  perform pruebas.afirmar((select k.costo_total = 1000000 and k.cantidad = 15000 from pruebas.capas('Crema de prueba') k
    join public.compra_lineas l on l.id = k.compra_linea_id where l.compra_id = v_id),
    'el insumo entra al inventario a su costo sin IVA');
  reset role;
  v_co := pruebas.vigente('compras', v_id);
  perform pruebas.afirmar(pruebas.linea(v_co, '240810', 'debito', 190000) and pruebas.linea(v_co, '220505', 'credito', 2165000),
    'el comprobante lleva el IVA a su cuenta y le debe al proveedor lo demás');

  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  set local role authenticated;
  begin
    perform public.sugerir_impuestos_compra(pruebas.datos_factura(pruebas.cufe(6), v_lineas, '{"iva": 30000}'));
    raise exception 'FALLO: aceptó un IVA de encabezado distinto al de los renglones';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el IVA de la factura es el de sus renglones';
  end;
  begin
    perform public.sugerir_impuestos_compra(pruebas.datos_factura(pruebas.cufe(6), jsonb_build_array(pruebas.renglon_flete(1000, 1000))));
    raise exception 'FALLO: aceptó un renglón que es todo IVA';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  el IVA de un renglón es menor que su valor';
  end;

  -- Una compra a mano sigue como antes: un IVA para toda la compra, repartido.
  v_r := public.registrar_compra(jsonb_build_object('tercero_id', pruebas.pradera(), 'tipo_soporte', 'factura_electronica',
    'iva', 10, 'lineas', jsonb_build_array(
      pruebas.de_insumo('Crema de prueba', 1, 'l', 100), pruebas.de_insumo('Crema de prueba', 1, 'l', 100),
      pruebas.de_insumo('Crema de prueba', 1, 'l', 100))), gen_random_uuid());
  perform pruebas.afirmar((select array_agg(iva order by orden) = array[3.33, 3.33, 3.34]::numeric[]
    from public.compra_lineas where compra_id = (v_r ->> 'compra_id')::bigint), 'a mano, el IVA se sigue repartiendo en proporción');
  perform pruebas.afirmar((select c.cufe is null and c.xml_path is null from pruebas.de_la_compra((v_r ->> 'compra_id')::bigint) c),
    'y la compra a mano no lleva factura');
end $$;
rollback;

\echo '== Lo aprendido: la segunda factura del proveedor llega emparejada'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_e jsonb;
  v_id bigint;
begin
  perform pruebas.afirmar(pruebas.equivalencias() = '[]'::jsonb, 'de un proveedor nuevo no se sabe nada');
  perform pruebas.guardar_xml(pruebas.cufe(7));
  v_id := pruebas.factura(pruebas.cufe(7), jsonb_build_array(
    pruebas.renglon_crema(150000, 0), pruebas.renglon_flete(12000),
    jsonb_build_object('destino', 'activo', 'descripcion', 'Batidora', 'valor', 900000, 'iva', 0,
      'alias', jsonb_build_object('clave', 'd:batidora', 'descripcion', 'Batidora'))));
  v_e := pruebas.equivalencias();
  perform pruebas.afirmar(jsonb_array_length(v_e) = 2, 'se aprende el insumo y el gasto; un equipo no');
  perform pruebas.afirmar(v_e #>> '{0,clave}' = 'c:cr-5l' and v_e #>> '{0,destino}' = 'insumo'
    and (v_e #>> '{0,insumo_id}')::bigint = pruebas.insumo('Crema de prueba') and v_e #>> '{0,unidad}' = 'ml'
    and (v_e #>> '{0,contenido}')::numeric = 5000 and v_e #>> '{0,unidad_factura}' = 'NIU' and v_e #>> '{0,codigo}' = 'CR-5L',
    'del insumo se guarda cuál es y cuánto trae cada unidad facturada');
  perform pruebas.afirmar(v_e #>> '{1,clave}' = 'd:flete' and v_e #>> '{1,destino}' = 'gasto'
    and (v_e #>> '{1,categoria_id}')::bigint = pruebas.categoria('Transporte y domicilios') and v_e #>> '{1,contenido}' is null,
    'del gasto, en qué se gastó');
  perform pruebas.afirmar((select cantidad_base = 15000 from public.compra_lineas where compra_id = v_id and destino = 'insumo'),
    'tres cajas de cinco litros entran como quince litros');

  -- La siguiente factura corrige: la caja trae 4 litros y el flete era otra cosa.
  perform pruebas.guardar_xml(pruebas.cufe(8));
  perform pruebas.factura(pruebas.cufe(8), jsonb_build_array(
    pruebas.renglon_crema(150000, 0, 4000),
    jsonb_build_object('destino', 'insumo', 'insumo_id', pruebas.insumo('Vaso de prueba'), 'cantidad', 100, 'unidad', 'und',
      'valor', 30000, 'iva', 0, 'alias', jsonb_build_object('clave', 'd:flete', 'descripcion', 'Flete', 'contenido', 100))));
  v_e := pruebas.equivalencias();
  perform pruebas.afirmar(jsonb_array_length(v_e) = 2 and (v_e #>> '{0,contenido}')::numeric = 4000
    and v_e #>> '{1,destino}' = 'insumo' and (v_e #>> '{1,insumo_id}')::bigint = pruebas.insumo('Vaso de prueba')
    and v_e #>> '{1,categoria_id}' is null and v_e #>> '{1,unidad}' = 'und',
    'volver a emparejar reemplaza lo aprendido, no lo duplica');
  perform pruebas.afirmar(public.equivalencias_proveedor((select id from public.terceros where nombre = 'Distribuidora El Trigal')) = '[]'::jsonb,
    'lo aprendido es de cada proveedor');

  -- Un insumo que ya no se usa deja de proponerse.
  reset role;
  update public.insumos set activo = false where id = pruebas.insumo('Vaso de prueba');
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  set local role authenticated;
  perform pruebas.afirmar(jsonb_array_length(pruebas.equivalencias()) = 1, 'un insumo inactivo no se propone');

  perform pruebas.ser('00000000-0000-0000-0000-0000000000b1');
  begin
    perform pruebas.equivalencias();
    raise exception 'FALLO: bodega consultó lo aprendido de un proveedor';
  exception when insufficient_privilege then
    raise notice 'ok  lo aprendido lo consulta quien registra compras';
  end;
  perform pruebas.afirmar((select count(*) = 0 from public.proveedor_items), 'y bodega no ve la tabla');
end $$;
rollback;

\echo '== El proveedor: tiene que ser quien expidió la factura'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_lineas jsonb := jsonb_build_array(pruebas.renglon_crema(150000, 0));
  v_trigal bigint := (select id from public.terceros where nombre = 'Distribuidora El Trigal');
  v_id bigint;
begin
  perform pruebas.guardar_xml(pruebas.cufe(9));
  begin
    perform pruebas.factura(pruebas.cufe(9), v_lineas, jsonb_build_object('tercero_id', v_trigal));
    raise exception 'FALLO: registró la factura a nombre de otro proveedor';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like 'Esta factura la expidió otro (documento 900123456)%', 'el proveedor no es quien expidió: ' || sqlerrm);
  end;
  begin
    perform pruebas.factura(pruebas.cufe(9), v_lineas, '{"emisor": {"tipo_documento": "NIT", "numero_documento": "800555111", "dv": 3}}');
    raise exception 'FALLO: le puso a un proveedor el documento de otro';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like '%es de otro proveedor que ya existe: «Distribuidora El Trigal»%', 'el documento ya es de otro: ' || sqlerrm);
  end;
  begin
    perform pruebas.factura(pruebas.cufe(9), v_lineas, '{"emisor": null}');
    raise exception 'FALLO: registró una factura sin emisor';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    raise notice 'ok  la factura dice quién la expidió';
  end;

  -- La Pradera no tenía documento: la factura lo completa.
  v_id := pruebas.factura(pruebas.cufe(9), v_lineas);
  perform pruebas.afirmar((select t.tipo_documento = 'NIT' and t.numero_documento = '900123456' and t.digito_verificacion = 7
      and t.facturador_electronico from public.terceros t where t.id = pruebas.pradera()),
    'la factura le completa al proveedor el documento, el dígito de verificación y que factura electrónicamente');
  perform pruebas.afirmar(pruebas.avisos(v_id) = '{}', 'y la compra no queda con pendientes de soporte');

  -- La siguiente llega con el mismo documento; guardado con el dígito pegado también sirve.
  perform pruebas.guardar_xml(pruebas.cufe(10));
  perform pruebas.factura(pruebas.cufe(10), v_lineas);
  perform pruebas.guardar_xml(pruebas.cufe(11));
  perform pruebas.factura(pruebas.cufe(11), v_lineas,
    jsonb_build_object('tercero_id', v_trigal, 'emisor', jsonb_build_object('tipo_documento', 'NIT', 'numero_documento', '80055511', 'dv', 1)));
  perform pruebas.afirmar((select t.digito_verificacion = 1 from public.terceros t where t.id = v_trigal),
    'un proveedor guardado con el dígito de verificación pegado se reconoce igual');

  -- Una compra registrada a mano con el mismo número: se avisa, no se bloquea.
  perform public.registrar_compra(jsonb_build_object('tercero_id', pruebas.pradera(), 'tipo_soporte', 'factura_electronica',
    'numero_soporte', 'fe 2001', 'lineas', jsonb_build_array(pruebas.de_insumo('Crema de prueba', 1, 'l', 5000))), gen_random_uuid());
  perform pruebas.afirmar(
    (public.compra_por_cufe(pruebas.cufe(12), pruebas.pradera(), 'FE-2001') #>> '{parecida,total}')::numeric = 5000
    and public.compra_por_cufe(pruebas.cufe(12), pruebas.pradera(), 'FE-2001') -> 'registrada' = 'null'::jsonb
    and public.compra_por_cufe(pruebas.cufe(12), v_trigal, 'FE-2001') -> 'parecida' = 'null'::jsonb,
    'si ya hay una compra a mano de ese proveedor con ese número, se avisa');
end $$;
rollback;

\echo '== Aviso: la factura salió a nombre de otro (no bloquea)'
begin;
select pruebas.ser('00000000-0000-0000-0000-0000000000d7');
set local role authenticated;
do $$
declare
  v_lineas jsonb := jsonb_build_array(pruebas.renglon_crema(150000, 0));
  v_final jsonb := '{"adquirente": {"numero_documento": "222222222222", "nombre": "Consumidor Final"}}';
  v_id bigint;
  v_r jsonb;
begin
  -- Sin el NIT del negocio en Ajustes solo se reconoce al «consumidor final».
  perform pruebas.afirmar(not (public.sugerir_impuestos_compra(pruebas.datos_factura(pruebas.cufe(13), v_lineas)) -> 'avisos') ? 'factura_a_otro',
    'sin NIT del negocio, una factura a nombre de alguien no se marca');
  perform pruebas.afirmar((public.sugerir_impuestos_compra(pruebas.datos_factura(pruebas.cufe(13), v_lineas, v_final)) -> 'avisos') ? 'factura_a_otro',
    'la factura a «consumidor final» se avisa antes de guardar');

  perform pruebas.guardar_xml(pruebas.cufe(13));
  v_id := pruebas.factura(pruebas.cufe(13), v_lineas, v_final);
  perform pruebas.afirmar('factura_a_otro' = any (pruebas.avisos(v_id)), 'la compra se registra y queda con el aviso');
  perform pruebas.afirmar((select c.adquirente_documento = '222222222222' and c.adquirente_nombre = 'Consumidor Final'
    from pruebas.de_la_compra(v_id) c), 'y guarda a nombre de quién salió');
  perform pruebas.afirmar(public.detalle_compra(v_id) ->> 'adquirente_nombre' = 'Consumidor Final', 'el detalle lo muestra');

  -- Con el NIT del negocio escrito (con puntos y dígito de verificación).
  reset role;
  update public.ajustes_negocio set nit = '901.234.567-8' where id = 1;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  set local role authenticated;
  perform pruebas.afirmar(not (public.sugerir_impuestos_compra(pruebas.datos_factura(pruebas.cufe(14), v_lineas)) -> 'avisos') ? 'factura_a_otro',
    'a nombre del negocio no hay aviso');
  perform pruebas.afirmar((public.sugerir_impuestos_compra(pruebas.datos_factura(pruebas.cufe(14), v_lineas,
      '{"adquirente": {"numero_documento": "1020304050", "nombre": "La dueña"}}')) -> 'avisos') ? 'factura_a_otro',
    'a nombre de otra persona, sí');
  perform pruebas.afirmar(not (public.sugerir_impuestos_compra(pruebas.datos_factura(null, v_lineas, v_final) - 'cufe') -> 'avisos') ? 'factura_a_otro',
    'una compra a mano nunca lleva ese aviso');

  -- Quien lleva la contabilidad lo ve entre los pendientes y lo da por revisado.
  perform pruebas.ser('00000000-0000-0000-0000-00000000000a');
  perform pruebas.afirmar((select count(*) = 1 from public.lista_compras(null, null, false, true) where id = v_id),
    'aparece entre las compras con pendientes');
  v_r := public.resolver_aviso_compra(v_id, 'factura_a_otro', 'Almuerzo de la jornada de inventario; se deja como gasto no deducible');
  perform pruebas.afirmar(not ('factura_a_otro' = any (pruebas.avisos(v_id)))
    and (select count(*) = 0 from public.lista_compras(null, null, false, true) where id = v_id),
    'al darlo por revisado deja de estar pendiente');
end $$;
rollback;

\echo '== db:xml-03 Facturas por correo: la bandeja (fase 11)'
begin;
-- La llave de servicio también usa las ayudas de las pruebas.
grant usage on schema pruebas to service_role;
grant execute on all functions in schema pruebas to service_role;
do $$
declare
  v_correo jsonb := '{"remitente": "Lácteos La Pradera <facturas@pradera.test>", "asunto": "Factura FE-1042", "recibido_en": "2027-03-02T14:00:00Z"}';
  -- Lo que manda la función «recibir-factura» cuando el adjunto es una factura.
  v_buena jsonb;
  v_r jsonb;
  v_id bigint;
  v_compra bigint;
  v_n integer;
begin
  v_buena := v_correo || jsonb_build_object('correo_id', 'correo-1', 'adjunto', 'adj-1', 'tipo', 'factura', 'detalle', 'FE-1042.zip',
    'xml_path', 'correo/' || pruebas.cufe(31) || '.xml', 'pdf_path', 'correo/' || pruebas.cufe(31) || '.pdf',
    'factura', jsonb_build_object('cufe', upper(pruebas.cufe(31)), 'numero', 'FE-1042', 'fecha', '2027-03-01', 'total', 150000,
      'emisor', jsonb_build_object('numero_documento', '800555111', 'dv', 3, 'nombre', 'Distribuidora El Trigal SAS'),
      'adquirente', jsonb_build_object('numero_documento', '901234567', 'nombre', 'Alimentos de Prueba S.A.S.')));
  update public.ajustes_negocio set nit = '901.234.567-8' where id = 1;
  -- Los archivos que sube la función con la llave de servicio.
  insert into storage.objects (bucket_id, name) values
    ('facturas', 'correo/' || pruebas.cufe(31) || '.xml'), ('comprobantes', 'correo/' || pruebas.cufe(31) || '.pdf');

  -- Solo la función (llave de servicio) recibe.
  perform pruebas.afirmar(not has_function_privilege('authenticated', 'public.recibir_factura_correo(jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.recibir_factura_correo(jsonb)', 'execute')
    and not has_function_privilege('authenticated', 'privado.recibir_factura_correo(jsonb)', 'execute')
    and has_function_privilege('service_role', 'public.recibir_factura_correo(jsonb)', 'execute'),
    'solo la llave de servicio recibe facturas');
  perform pruebas.afirmar(not has_table_privilege('authenticated', 'public.facturas_recibidas', 'insert')
    and not has_table_privilege('authenticated', 'public.facturas_recibidas', 'update')
    and not has_table_privilege('authenticated', 'public.facturas_recibidas', 'delete')
    and (select c.relrowsecurity from pg_class c where c.oid = 'public.facturas_recibidas'::regclass),
    'la bandeja tiene RLS y nadie la escribe directo');

  set local role service_role;
  v_r := public.recibir_factura_correo(v_buena);
  v_id := (v_r ->> 'id')::bigint;
  perform pruebas.afirmar(v_r ->> 'estado' = 'por_confirmar' and v_r -> 'motivo' = 'null'::jsonb and (v_r ->> 'nueva')::boolean,
    'a nombre del NIT de la empresa (con dígito de verificación en Ajustes) queda por confirmar');
  perform pruebas.afirmar((select r.cufe = pruebas.cufe(31) and r.tercero_id = (select id from public.terceros where nombre = 'Distribuidora El Trigal')
      and r.emisor_nombre = 'Distribuidora El Trigal SAS' and r.total = 150000 and r.fecha = '2027-03-01' and r.fragmento is null
    from public.facturas_recibidas r where r.id = v_id),
    'guarda el CUFE en minúscula y reconoce al proveedor por su NIT con o sin dígito de verificación');
  v_r := public.recibir_factura_correo(v_buena);
  perform pruebas.afirmar((v_r ->> 'id')::bigint = v_id and not (v_r ->> 'nueva')::boolean
    and (select count(*) = 1 from public.facturas_recibidas), 'un aviso repetido de Resend no duplica nada');

  v_r := public.recibir_factura_correo(v_buena || '{"correo_id": "correo-2"}');
  perform pruebas.afirmar(v_r ->> 'estado' = 'rechazada' and v_r ->> 'motivo' = 'ya_en_bandeja',
    'la misma factura en otro correo se rechaza: ya está en la bandeja');
  v_r := public.recibir_factura_correo(jsonb_set(jsonb_set(v_buena || '{"correo_id": "correo-3"}', '{factura,adquirente}',
    '{"numero_documento": "1020304050", "nombre": "La dueña"}'), '{factura,cufe}', to_jsonb(pruebas.cufe(34))));
  perform pruebas.afirmar(v_r ->> 'estado' = 'rechazada' and v_r ->> 'motivo' = 'otro_nit', 'a nombre de otro NIT se rechaza');
  v_r := public.recibir_factura_correo(jsonb_set(jsonb_set(v_buena || '{"correo_id": "correo-4"}', '{factura,adquirente}',
    '{"numero_documento": "222222222222", "nombre": "Consumidor final"}'), '{factura,cufe}', to_jsonb(pruebas.cufe(32))));
  perform pruebas.afirmar(v_r ->> 'estado' = 'rechazada' and v_r ->> 'motivo' = 'consumidor_final', 'a consumidor final se rechaza');
  v_r := public.recibir_factura_correo(v_correo || '{"correo_id": "correo-5", "adjunto": "adj-9", "tipo": "ilegible",
    "detalle": "Eso es una nota crédito o débito, no una factura. Regístrala a mano y adjunta la foto."}');
  perform pruebas.afirmar(v_r ->> 'estado' = 'rechazada' and v_r ->> 'motivo' = 'ilegible'
    and (select detalle like 'Eso es una nota crédito%' from public.facturas_recibidas where id = (v_r ->> 'id')::bigint),
    'un adjunto que no se pudo leer se rechaza con lo que dijo el lector');
  v_r := public.recibir_factura_correo('{"correo_id": "correo-6", "tipo": "sin_factura", "remitente": "Gmail <forwarding-noreply@google.test>",
    "asunto": "Confirmación de reenvío", "fragmento": "Código de confirmación: 123456789"}');
  perform pruebas.afirmar(v_r ->> 'estado' = 'otro_correo'
    and (select fragmento = 'Código de confirmación: 123456789' and adjunto = '' from public.facturas_recibidas where id = (v_r ->> 'id')::bigint),
    'un correo sin factura queda en «otros correos» con sus primeras líneas');
  begin
    perform public.recibir_factura_correo(jsonb_set(v_buena || '{"correo_id": "correo-7"}', '{factura,cufe}', '"no-es-un-cufe"'));
    raise exception 'FALLO: aceptó una factura sin CUFE';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm = 'La factura no trae un CUFE válido.', 'sin CUFE válido no se guarda');
  end;
  reset role;

  -- Quien no registra compras no ve la bandeja ni el PDF; quien sí, la ve.
  perform pruebas.ser('00000000-0000-0000-0000-0000000000b1');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) = 0 from public.facturas_recibidas)
    and (select count(*) = 0 from storage.objects where name like 'correo/%'), 'bodega no ve la bandeja ni sus archivos');
  begin
    perform public.descartar_factura_recibida(v_id, 'no');
    raise exception 'FALLO: bodega descartó una factura';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm = 'No tienes permiso para registrar compras.', 'ni la descarta');
  end;
  reset role;
  perform pruebas.ser('00000000-0000-0000-0000-0000000000a7');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) = 6 from public.facturas_recibidas), 'la contadora la ve');
  reset role;

  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  set local role authenticated;
  perform pruebas.afirmar((select count(*) = 6 from public.facturas_recibidas)
    and (select count(*) = 2 from storage.objects where name like 'correo/%'), 'Compras ve la bandeja, el XML y el PDF');

  -- Confirmar: la app guarda el XML en su carpeta y registra la compra como en la fase 5.
  perform pruebas.guardar_xml(pruebas.cufe(31));
  v_compra := pruebas.factura(pruebas.cufe(31), jsonb_build_array(pruebas.renglon_crema(150000, 0)));
  perform pruebas.afirmar((select estado = 'registrada' and compra_id = v_compra and motivo is null from public.facturas_recibidas where id = v_id),
    'al registrar la compra, la factura sale de la bandeja enlazada a su compra');
  perform pruebas.afirmar((select count(*) = 2 from public.facturas_recibidas where cufe = pruebas.cufe(31) and estado = 'registrada'),
    'la copia repetida también queda como registrada');
  -- La que salió a nombre de otro: si de verdad era del negocio, se registra igual.
  perform pruebas.guardar_xml(pruebas.cufe(34));
  perform pruebas.factura(pruebas.cufe(34), jsonb_build_array(pruebas.renglon_crema(150000, 0)));
  perform pruebas.afirmar((select estado = 'registrada' from public.facturas_recibidas where correo_id = 'correo-3'),
    'una rechazada por estar a nombre de otro, si se registra igual, sale de las rechazadas');
  reset role;
  set local role service_role;
  v_r := public.recibir_factura_correo(v_buena || '{"correo_id": "correo-8"}');
  perform pruebas.afirmar(v_r ->> 'motivo' = 'ya_registrada'
    and (select compra_id = v_compra from public.facturas_recibidas where id = (v_r ->> 'id')::bigint),
    'si llega otra vez ya registrada, se rechaza con el enlace a la compra');
  reset role;

  perform pruebas.ser('00000000-0000-0000-0000-0000000000d7');
  set local role authenticated;
  v_n := (select id from public.facturas_recibidas where correo_id = 'correo-6');
  perform public.descartar_factura_recibida(v_n, 'Ya confirmé el reenvío');
  perform pruebas.afirmar((select estado = 'descartada' and descartada_por = '00000000-0000-0000-0000-0000000000d7'
      and motivo_descarte = 'Ya confirmé el reenvío' from public.facturas_recibidas where id = v_n), 'Compras descarta un correo');
  begin
    perform public.descartar_factura_recibida(v_id, 'no');
    raise exception 'FALLO: descartó una factura registrada';
  exception when raise_exception then
    if sqlerrm like 'FALLO%' then raise; end if;
    perform pruebas.afirmar(sqlerrm like 'Esa factura ya se registró como compra.%', 'una registrada no se descarta');
  end;
  reset role;

  -- Sin NIT en Ajustes: queda por confirmar con el aviso.
  update public.ajustes_negocio set nit = null where id = 1;
  set local role service_role;
  v_r := public.recibir_factura_correo(jsonb_set(v_buena || '{"correo_id": "correo-9"}', '{factura,cufe}', to_jsonb(pruebas.cufe(33))));
  perform pruebas.afirmar(v_r ->> 'estado' = 'por_confirmar' and v_r ->> 'motivo' = 'sin_nit',
    'sin el NIT en Ajustes queda por confirmar, con el aviso');
  reset role;
end $$;
rollback;

\echo '== Factura por XML: nada quedó a medias'
select pruebas.afirmar(not exists (select 1 from public.compras where cufe is not null)
  and not exists (select 1 from public.proveedor_items)
  and not exists (select 1 from public.facturas_recibidas)
  and not exists (select 1 from storage.objects where bucket_id = 'facturas'), 'las pruebas no dejaron facturas');

\o
\echo 'Factura por XML: todas las pruebas pasaron.'
