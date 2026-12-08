-- =============================================================================
-- Monet · MiniERP — Contabilidad, fase 1: datos de partida (todos editables)
--
-- El catálogo de cuentas y la matriz son PROVISIONALES, pendientes de
-- aprobación de la contadora. Se reemplazan desde Contabilidad › Configuración
-- cuando la asesora entregue el catálogo definitivo.
-- =============================================================================

insert into public.tipos_comprobante (codigo, nombre) values
  ('AP', 'Apertura'),
  ('VE', 'Venta'),
  ('RC', 'Recibo de caja'),
  ('CE', 'Comprobante de egreso'),
  ('NC', 'Nota contable');

-- Clases (agrupadoras) y cuentas de movimiento.
insert into public.cuentas_contables (codigo, nombre, naturaleza, acepta_movimiento) values
  ('1', 'Activo', 'debito', false),
  ('2', 'Pasivo', 'credito', false),
  ('3', 'Patrimonio', 'credito', false),
  ('4', 'Ingresos', 'credito', false),
  ('5', 'Gastos', 'debito', false),
  ('6', 'Costo de ventas', 'debito', false),
  ('7', 'Costos de producción', 'debito', false);

insert into public.cuentas_contables (codigo, nombre, naturaleza, exige_tercero) values
  ('110505', 'Caja general', 'debito', false),
  ('111005', 'Banco', 'debito', false),
  ('130505', 'Clientes', 'debito', true),
  ('133005', 'Anticipos a proveedores', 'debito', true),
  ('135515', 'Retención en la fuente que nos practicaron', 'debito', true),
  ('140505', 'Materias primas', 'debito', false),
  ('143005', 'Productos terminados', 'debito', false),
  ('145505', 'Empaques y materiales', 'debito', false),
  ('152005', 'Maquinaria y equipo', 'debito', false),
  ('159205', 'Depreciación acumulada', 'credito', false),
  ('220505', 'Proveedores', 'credito', true),
  ('233505', 'Costos y gastos por pagar', 'credito', true),
  ('236515', 'Retención en la fuente por honorarios', 'credito', true),
  ('236525', 'Retención en la fuente por servicios', 'credito', true),
  ('236540', 'Retención en la fuente por compras', 'credito', true),
  ('236805', 'Industria y comercio retenido', 'credito', true),
  ('240405', 'Impuesto de renta por pagar', 'credito', false),
  ('240805', 'IVA generado', 'credito', false),
  ('240810', 'IVA descontable', 'debito', false),
  ('241205', 'Industria y comercio por pagar', 'credito', false),
  ('249505', 'Impuesto a ultraprocesados por pagar', 'credito', false),
  ('250505', 'Salarios por pagar', 'credito', true),
  ('280505', 'Anticipos de clientes', 'credito', true),
  ('310505', 'Capital suscrito y pagado', 'credito', true),
  ('360505', 'Utilidad del ejercicio', 'credito', false),
  ('361005', 'Pérdida del ejercicio', 'debito', false),
  ('370505', 'Utilidades acumuladas', 'credito', false),
  ('412001', 'Venta de helados envueltos', 'credito', false),
  ('412002', 'Venta de quesadillos', 'credito', false),
  ('412010', 'Venta de otras líneas', 'credito', false),
  ('417505', 'Devoluciones en ventas', 'debito', false),
  ('429505', 'Ingresos diversos', 'credito', false),
  ('510506', 'Sueldos', 'debito', false),
  ('511005', 'Honorarios', 'debito', false),
  ('511505', 'Industria y comercio', 'debito', false),
  ('512010', 'Arrendamientos', 'debito', false),
  ('513525', 'Acueducto y alcantarillado', 'debito', false),
  ('513530', 'Energía eléctrica', 'debito', false),
  ('513595', 'Otros servicios', 'debito', false),
  ('516005', 'Depreciación', 'debito', false),
  ('519595', 'Gastos diversos', 'debito', false),
  ('523550', 'Transporte, fletes y domicilios', 'debito', false),
  ('523595', 'Ferias y eventos (stand, inscripción)', 'debito', false),
  ('530505', 'Gastos bancarios', 'debito', false),
  ('531520', 'Impuestos asumidos', 'debito', false),
  ('539595', 'Faltantes de caja e inventario', 'debito', false),
  ('612001', 'Costo de helados envueltos', 'debito', false),
  ('612002', 'Costo de quesadillos', 'debito', false),
  ('612095', 'Mermas de producto', 'debito', false),
  ('710505', 'Materia prima', 'debito', false),
  ('720505', 'Mano de obra directa', 'debito', false),
  ('730505', 'Energía de planta', 'debito', false),
  ('730510', 'Depreciación de equipo de planta', 'debito', false),
  ('740505', 'Servicios de terceros (procesos delegados)', 'debito', false);

update public.cuentas_contables c
set cuenta_padre_id = p.id
from public.cuentas_contables p
where length(c.codigo) > 1 and p.codigo = substr(c.codigo, 1, 1);

-- Caja y bancos: una caja en efectivo y un banco. Se pueden agregar más.
insert into public.cuentas_tesoreria (nombre, tipo, cuenta_id, orden) values
  ('Caja menor (efectivo)', 'caja', (select id from public.cuentas_contables where codigo = '110505'), 10),
  ('Banco', 'banco', (select id from public.cuentas_contables where codigo = '111005'), 20);

insert into public.ajustes_contables (id, cuenta_tesoreria_defecto_id)
values (1, (select id from public.cuentas_tesoreria where tipo = 'caja'))
on conflict (id) do nothing;

-- El efectivo entra a la caja; lo demás, al banco. "Otro" queda sin asignar a propósito.
update public.metodos_pago set cuenta_tesoreria_id = (select id from public.cuentas_tesoreria where tipo = 'caja')
where lower(nombre) = 'efectivo';
update public.metodos_pago set cuenta_tesoreria_id = (select id from public.cuentas_tesoreria where tipo = 'banco')
where lower(nombre) in ('nequi', 'daviplata', 'transferencia', 'tarjeta');

-- Categorías: a qué cuenta van.
update public.categorias_finanzas set uso = 'cobro_pedido' where tipo = 'ingreso' and nombre = 'Ventas a mayoristas';
update public.categorias_finanzas set uso = 'venta_feria' where tipo = 'ingreso' and nombre = 'Ventas en ferias y eventos';

update public.categorias_finanzas c
set cuenta_id = k.id
from (values
  ('ingreso', 'Otros ingresos', '429505'),
  ('gasto', 'Insumos', '140505'),
  ('gasto', 'Empaques', '145505'),
  ('gasto', 'Procesos delegados (cucuruchos, envoltura)', '740505'),
  ('gasto', 'Ferias y eventos (stand, inscripción)', '523595'),
  ('gasto', 'Transporte y domicilios', '523550'),
  ('gasto', 'Servicios', '513595'),
  ('gasto', 'Otros gastos', '519595')
) as m (tipo, nombre, codigo)
join public.cuentas_contables k on k.codigo = m.codigo
where c.tipo = m.tipo and c.nombre = m.nombre;

-- Productos: cuenta de ingresos.
update public.productos set cuenta_ingreso_id = (select id from public.cuentas_contables where codigo = '412001')
where nombre = 'Envuelto';
update public.productos set cuenta_ingreso_id = (select id from public.cuentas_contables where codigo = '412002')
where nombre = 'Quesadillo';

-- Hechos y matriz de contabilización.
insert into public.eventos_contables (codigo, nombre, descripcion, tipo_comprobante, orden) values
  ('gasto', 'Gasto', 'Un gasto registrado en Finanzas o en una feria.', 'CE', 10),
  ('ingreso', 'Otro ingreso', 'Un ingreso que no es venta ni pago de un pedido.', 'RC', 20),
  ('venta_pedido', 'Venta por pedido', 'El pedido se entrega: el cliente queda debiendo.', 'VE', 30),
  ('cobro_pedido', 'Pago de un pedido', 'El cliente paga: baja lo que debe.', 'RC', 40),
  ('venta_feria', 'Venta en feria', 'Venta de contado en una feria o evento.', 'VE', 50),
  ('aporte_capital', 'Aporte de capital', 'Un socio pone plata en la empresa.', 'RC', 60);

insert into public.reglas_contables (evento, orden, lado, origen_cuenta, cuenta_id, importe, con_tercero) values
  ('gasto', 10, 'debito', 'categoria', null, 'total', false),
  ('gasto', 20, 'credito', 'tesoreria', null, 'total', false),
  ('ingreso', 10, 'debito', 'tesoreria', null, 'total', false),
  ('ingreso', 20, 'credito', 'categoria', null, 'total', false),
  ('venta_pedido', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '130505'), 'total', true),
  ('venta_pedido', 20, 'credito', 'producto_ingreso', null, 'venta', false),
  ('cobro_pedido', 10, 'debito', 'tesoreria', null, 'total', false),
  ('cobro_pedido', 20, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '130505'), 'total', true),
  ('venta_feria', 10, 'debito', 'tesoreria', null, 'total', false),
  ('venta_feria', 20, 'credito', 'producto_ingreso', null, 'total', false),
  ('aporte_capital', 10, 'debito', 'tesoreria', null, 'total', false),
  ('aporte_capital', 20, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '310505'), 'total', true);
