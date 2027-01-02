-- =============================================================================
-- Descuentos en las ventas, por porcentaje o en pesos: pedidos y ferias.
-- Corre después de facturacion e impuestos, que dejan los atajos (feria, metodo,
-- vigente, linea, con_falla, fe_encender, fe_entregar, fe_datos…).
-- Cada caso corre en su transacción y se deshace al final.
-- =============================================================================
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

-- Un pedido de 10 envueltos a 5.000 y 3 quesadillos a 7.000: 71.000 sin descuento.
create function pruebas.des_pedido(p_tipo text default null, p_valor numeric default null) returns bigint
language sql as $$
  select public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":10,"precio_unitario":5000},{"presentacion_id":2,"cantidad":3,"precio_unitario":7000}]'::jsonb,
    p_descuento_tipo => p_tipo, p_descuento_valor => p_valor);
$$;
-- Total del pedido y descuento de cada renglón, en orden: «total: d1, d2».
create function pruebas.des_ver(p_pedido bigint) returns text
language sql stable security definer as $$
  select trim_scale(p.total) || ': ' || (select string_agg(trim_scale(l.descuento)::text, ', ' order by l.id)
    from public.pedido_lineas l where l.pedido_id = p.id)
  from public.pedidos p where p.id = p_pedido;
$$;
create function pruebas.des_vender(p_cantidad integer, p_descuento numeric, p_grupo uuid default gen_random_uuid()) returns bigint
language sql as $$
  insert into public.evento_ventas (evento_id, presentacion_id, cantidad, precio_unitario, descuento, metodo_pago_id, client_uuid, grupo, creado_por)
  values (pruebas.feria(), 1, p_cantidad, 8000, p_descuento, pruebas.metodo('Efectivo'), gen_random_uuid(), p_grupo, (select auth.uid()))
  returning id;
$$;
grant execute on all functions in schema pruebas to authenticated;

\echo '== db:des-01 Pedidos: el descuento se reparte y el total nunca queda en negativo'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_p bigint;
  v_linea bigint;
begin
  v_p := pruebas.des_pedido();
  perform pruebas.afirmar(pruebas.des_ver(v_p) = '71000: 0, 0', 'sin descuento, el total es el de siempre');

  v_p := pruebas.des_pedido('porcentaje', 10);
  perform pruebas.afirmar(pruebas.des_ver(v_p) = '63900: 5000, 2100', 'el 10 % se reparte según lo que vale cada renglón');
  v_p := pruebas.des_pedido('valor', 10000);
  perform pruebas.afirmar(pruebas.des_ver(v_p) = '61000: 7042, 2958', '$10.000 se reparten en pesos enteros y suman exacto');

  select id into v_linea from public.pedido_lineas where pedido_id = v_p order by id limit 1;
  update public.pedido_lineas set cantidad = 20 where id = v_linea;
  perform pruebas.afirmar((select total from public.pedidos where id = v_p) = 111000, 'al cambiar la cantidad, el valor en pesos se mantiene');
  update public.pedidos set descuento_tipo = 'porcentaje', descuento_valor = 50 where id = v_p;
  perform pruebas.afirmar(pruebas.des_ver(v_p) = '60500: 50000, 10500', 'el descuento se puede cambiar de pesos a porcentaje');
  delete from public.pedido_lineas where id = v_linea;
  perform pruebas.afirmar(pruebas.des_ver(v_p) = '10500: 10500', 'al quitar un producto, el porcentaje se calcula sobre lo que queda');
  update public.pedidos set descuento_tipo = 'valor', descuento_valor = 50000 where id = v_p;
  perform pruebas.afirmar(pruebas.des_ver(v_p) = '0: 21000', 'un descuento mayor que el pedido lo deja en cero, nunca en negativo');
  update public.pedidos set descuento_tipo = null, descuento_valor = null where id = v_p;
  perform pruebas.afirmar(pruebas.des_ver(v_p) = '21000: 0', 'quitar el descuento devuelve el total');

  -- Precio acordado: cambiar el descuento no vuelve a buscar el precio.
  v_p := public.crear_pedido(1, '[{"presentacion_id":1,"cantidad":10}]'::jsonb, p_descuento_tipo => 'porcentaje', p_descuento_valor => 12.5);
  perform pruebas.afirmar((select total = round(cantidad * precio_unitario * 0.875) and not precio_manual and regla_precio_id is not null
    from public.pedidos p join public.pedido_lineas l on l.pedido_id = p.id where p.id = v_p), 'funciona con el precio acordado y con medio punto');
  update public.reglas_precio set precio_unitario = precio_unitario + 100 where id = (select regla_precio_id from public.pedido_lineas where pedido_id = v_p);
  select precio_unitario into v_linea from public.pedido_lineas where pedido_id = v_p;
  update public.pedidos set descuento_valor = 20 where id = v_p;
  perform pruebas.afirmar((select precio_unitario = v_linea and descuento = cantidad * precio_unitario * 0.2 from public.pedido_lineas where pedido_id = v_p),
    'cambiar el descuento no cambia los precios que ya tenía el pedido');

  perform pruebas.con_falla(format('select pruebas.des_pedido(%L, %s)', 'porcentaje', 101), '%pedidos_descuento_check%', 'más de 100 % no se acepta');
  perform pruebas.con_falla(format('select pruebas.des_pedido(%L, %s)', 'valor', -1), '%pedidos_descuento_check%', 'un descuento negativo tampoco');
  perform pruebas.con_falla(format('select pruebas.des_pedido(%L, null)', 'valor'), '%pedidos_descuento_check%', 'ni un tipo sin valor');
end;
$$;
rollback;

\echo '== db:des-02 Pedidos: precio por confirmar, pedido cerrado y portal'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_p bigint;
begin
  v_p := pruebas.des_pedido('porcentaje', 10);
  -- Una escritura directa del descuento del renglón no cuenta.
  update public.pedido_lineas set descuento = 1 where pedido_id = v_p;
  perform pruebas.afirmar(pruebas.des_ver(v_p) = '63900: 5000, 2100', 'el reparto lo decide la base, no quien escribe');

  perform public.cambiar_estado_pedido(v_p, 'entregado');
  perform pruebas.con_falla(format('update public.pedidos set descuento_valor = 20 where id = %s', v_p), '%ya está cerrado%',
    'a un pedido entregado no se le cambia el descuento');
  perform pruebas.afirmar(pruebas.des_ver(v_p) = '63900: 5000, 2100', 'y su total queda igual');
end;
$$;
reset role;
insert into public.clientes (nombre) values ('Cliente sin reglas de descuento');
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_p bigint := public.crear_pedido((select id from public.clientes where nombre = 'Cliente sin reglas de descuento'),
    '[{"presentacion_id":1,"cantidad":2},{"presentacion_id":2,"cantidad":1,"precio_unitario":7000}]'::jsonb,
    p_descuento_tipo => 'porcentaje', p_descuento_valor => 10);
begin
  perform pruebas.afirmar((select p.precio_pendiente and p.total = 6300 from public.pedidos p where p.id = v_p),
    'lo que está por confirmar no lleva descuento todavía');
  update public.pedido_lineas set precio_unitario = 5000, precio_manual = true where pedido_id = v_p and precio_unitario is null;
  perform pruebas.afirmar((select not p.precio_pendiente and p.total = 15300 from public.pedidos p where p.id = v_p),
    'al ponerle precio, entra en el descuento');
end;
$$;
rollback;

begin;
update public.perfiles set activo = true where rol = 'mayorista';
do $$
declare
  v_mayorista uuid := (select id from public.perfiles where rol = 'mayorista' and cliente_id is not null and activo order by id limit 1);
  v_p bigint;
begin
  perform pruebas.afirmar(v_mayorista is not null, 'hay un cliente del portal para probar');
  perform pruebas.ser(v_mayorista);
  set local role authenticated;
  insert into public.pedidos (cliente_id, origen, descuento_tipo, descuento_valor)
  values ((select privado.mi_cliente_id()), 'portal', 'porcentaje', 90) returning id into v_p;
  insert into public.pedido_lineas (pedido_id, presentacion_id, cantidad, descuento) values (v_p, 1, 30, 1000);
  update public.pedidos set descuento_tipo = 'porcentaje', descuento_valor = 90, estado = 'cancelado' where id = v_p;
  reset role;
  perform pruebas.afirmar((select p.descuento_tipo is null and p.total = l.cantidad * l.precio_unitario and l.descuento = 0
    from public.pedidos p join public.pedido_lineas l on l.pedido_id = p.id where p.id = v_p),
    'desde el portal nadie se pone un descuento');
end;
$$;
rollback;

\echo '== db:des-03 Ferias: solo la administración, y sin pasarse del valor'
begin;
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_antes numeric := ((public.efectivo_evento(pruebas.feria())) ->> 'ventas')::numeric;
  v_informe numeric := (select coalesce(sum(total), 0) from public.informe_ventas(pruebas.hoy(), pruebas.hoy()));
  v_v bigint := pruebas.des_vender(3, 4000);
  v_c bigint := pruebas.vigente('evento_ventas', v_v);
begin
  perform pruebas.afirmar((select total = 20000 from public.evento_ventas where id = v_v), 'tres de $8.000 con $4.000 de descuento son $20.000');
  perform pruebas.afirmar(pruebas.linea(v_c, '110505', 'debito', 20000) and pruebas.linea(v_c, '412001', 'credito', 20000),
    'los libros registran lo que se cobró');
  perform pruebas.afirmar(((public.efectivo_evento(pruebas.feria())) ->> 'ventas')::numeric = v_antes + 20000, 'la caja espera lo que se cobró');
  perform pruebas.afirmar((select sum(total) from public.informe_ventas(pruebas.hoy(), pruebas.hoy())) = v_informe + 20000, 'y el informe también');
  update public.evento_ventas set descuento = 0 where id = v_v;
  perform pruebas.afirmar(pruebas.linea(pruebas.vigente('evento_ventas', v_v), '412001', 'credito', 24000), 'si el descuento cambia, los libros se corrigen');

  perform pruebas.con_falla('select pruebas.des_vender(1, 8001)', '%evento_ventas_descuento_check%', 'no se puede descontar más de lo que vale');
  perform pruebas.con_falla('select pruebas.des_vender(1, -1)', '%evento_ventas_descuento_check%', 'ni un descuento negativo');
  v_v := pruebas.des_vender(1, 8000);
  perform pruebas.afirmar((select total = 0 from public.evento_ventas where id = v_v) and pruebas.vigente('evento_ventas', v_v) is null,
    'con el 100 % no entra plata y no se registra ingreso');
end;
$$;
reset role;
select pruebas.ser('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
do $$
begin
  perform pruebas.con_falla('select pruebas.des_vender(1, 1000)', '%Solo la administración puede dar descuentos%', 'quien atiende la feria no da descuentos');
  perform pruebas.afirmar(pruebas.des_vender(1, 0) is not null, 'pero vende como siempre');
end;
$$;
rollback;

\echo '== db:des-04 Contabilidad, cobro y factura del pedido con descuento'
begin;
select pruebas.fe_encender();
select pruebas.ser('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
do $$
declare
  v_p bigint := pruebas.des_pedido('valor', 10000);
  v_c bigint;
  v_doc public.documentos_electronicos;
  v_d jsonb;
begin
  perform public.elegir_destinatario_factura(v_p, 'consumidor_final');
  perform public.cambiar_estado_pedido(v_p, 'entregado');
  v_c := pruebas.vigente('pedidos', v_p);
  perform pruebas.afirmar(pruebas.linea(v_c, '130505', 'debito', 61000)
    and (select sum(l.debito) = sum(l.credito) from public.comprobante_lineas l where l.comprobante_id = v_c),
    'la cartera queda por lo que se va a cobrar y el comprobante cuadra');
  perform pruebas.afirmar((select sum(total) = 61000 from public.informe_ventas(pruebas.hoy(), pruebas.hoy()) where pedido_id = v_p),
    'el informe suma lo mismo que el pedido');
  v_doc := pruebas.fe_vivo('pedido', v_p);
  v_d := pruebas.fe_datos(v_doc.id);
  perform pruebas.afirmar(v_doc.total = 61000 and (v_d ->> 'total')::numeric = 61000
    and (select sum((l ->> 'cantidad')::numeric * (l ->> 'precio_unitario')::numeric) = 61000 and sum((l ->> 'valor')::numeric) = 61000
         from jsonb_array_elements(v_d -> 'lineas') l), 'los renglones de la factura suman lo cobrado');
  perform pruebas.afirmar((v_d -> 'lineas' -> 0 ->> 'precio_unitario')::numeric = 4295.80 and (v_d -> 'lineas' -> 0 ->> 'cantidad')::int = 10,
    'con el precio ya rebajado cuando da exacto');
end;
$$;
reset role;
select pruebas.afirmar(privado.renglon_con_descuento('Envuelto', 3, 8000, 20000, 4000)
  = '{"descripcion": "Envuelto (3 und, con descuento)", "cantidad": 1, "precio_unitario": 20000, "valor": 20000}'::jsonb,
  'y como un solo renglón cuando no da exacto al centavo');
select pruebas.afirmar(privado.renglon_con_descuento('Envuelto', 3, 8000, 24000, 0)
  = '{"descripcion": "Envuelto", "cantidad": 3, "precio_unitario": 8000, "valor": 24000}'::jsonb, 'sin descuento, el renglón va igual que antes');
rollback;
