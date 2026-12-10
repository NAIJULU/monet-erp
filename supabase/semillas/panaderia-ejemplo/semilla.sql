-- =============================================================================
-- Semilla de EJEMPLO: una panadería inventada (docs/NUEVO-NEGOCIO.md).
--
-- Sirve de plantilla y para la prueba db:gen-01. Nada de esto es real: los
-- nombres, precios y recetas son inventados, y el impuesto y el municipio de
-- ICA van sin tarifa confirmada. Para un negocio de verdad, copia esta carpeta
-- y reemplaza todo con los datos que dé el negocio y su contadora.
--
-- Corre después de supabase/semillas/heladeria/quitar.sql, en la misma
-- transacción: scripts/sembrar-negocio.sh.
-- =============================================================================
\set ON_ERROR_STOP on

-- La empresa.
update public.ajustes_negocio
set nombre = 'Panadería de ejemplo',
    ciudad = 'Ciudad de ejemplo',
    nota_costos = 'Datos de ejemplo: no son de un negocio real.'
where id = 1;

-- Cuentas propias: venta y costo de cada producto, y el impuesto de ejemplo.
insert into public.cuentas_contables (codigo, nombre, naturaleza, exige_tercero, cuenta_padre_id) values
  ('412020', 'Venta de pan', 'credito', false, (select id from public.cuentas_contables where codigo = '4')),
  ('412021', 'Venta de tortas', 'credito', false, (select id from public.cuentas_contables where codigo = '4')),
  ('612020', 'Costo del pan', 'debito', false, (select id from public.cuentas_contables where codigo = '6')),
  ('612021', 'Costo de las tortas', 'debito', false, (select id from public.cuentas_contables where codigo = '6')),
  ('249510', 'Impuesto de ejemplo por pagar', 'credito', false, (select id from public.cuentas_contables where codigo = '2'));

-- Categorías de ingresos y gastos, con su uso y su cuenta.
insert into public.categorias_finanzas (nombre, tipo, uso, cuenta_id)
select m.nombre, m.tipo, m.uso, (select k.id from public.cuentas_contables k where k.codigo = m.codigo)
from (values
  ('Ventas a clientes', 'ingreso', 'cobro_pedido', null),
  ('Ventas en ferias', 'ingreso', 'venta_feria', null),
  ('Otros ingresos', 'ingreso', 'libre', '429505'),
  ('Harinas e insumos', 'gasto', 'compra', '140505'),
  ('Empaques', 'gasto', 'compra', '145505'),
  ('Horneado por fuera', 'gasto', 'libre', '740505'),
  ('Arriendo del local', 'gasto', 'libre', '512010'),
  ('Servicios', 'gasto', 'libre', '513595'),
  ('Otros gastos', 'gasto', 'libre', '519595')
) as m (nombre, tipo, uso, codigo);

update public.ajustes_negocio
set categoria_procesos_id = (select id from public.categorias_finanzas where tipo = 'gasto' and nombre = 'Horneado por fuera')
where id = 1;

-- Productos y presentaciones.
insert into public.productos (nombre, descripcion, cuenta_ingreso_id, cuenta_costo_id) values
  ('Pan de ejemplo', 'Producto inventado.', (select id from public.cuentas_contables where codigo = '412020'),
   (select id from public.cuentas_contables where codigo = '612020')),
  ('Torta de ejemplo', 'Producto inventado.', (select id from public.cuentas_contables where codigo = '412021'),
   (select id from public.cuentas_contables where codigo = '612021'));
insert into public.presentaciones (producto_id, nombre)
select id, 'Unidad' from public.productos where nombre in ('Pan de ejemplo', 'Torta de ejemplo');

-- Insumos.
insert into public.insumos (nombre, tipo, unidad_base) values
  ('Harina de ejemplo', 'ingrediente', 'g'),
  ('Levadura de ejemplo', 'ingrediente', 'g'),
  ('Bolsa de ejemplo', 'empaque', 'und');

-- Receta del pan: una tanda rinde 20 panes.
insert into public.recetas (presentacion_id, rendimiento_cantidad, nota)
select pr.id, 20, 'Receta inventada.'
from public.presentaciones pr join public.productos p on p.id = pr.producto_id where p.nombre = 'Pan de ejemplo';
insert into public.receta_lineas (receta_id, insumo_id, orden, cantidad, unidad, base_valor, delegable)
select r.id, i.id, x.orden, x.cantidad, x.unidad, 'pendiente', false
from public.recetas r
join public.presentaciones pr on pr.id = r.presentacion_id
join public.productos p on p.id = pr.producto_id and p.nombre = 'Pan de ejemplo'
join (values
  ('Harina de ejemplo', 1, 1000::numeric, 'g'),
  ('Levadura de ejemplo', 2, 20, 'g'),
  ('Bolsa de ejemplo', 3, 20, 'und')
) as x (insumo, orden, cantidad, unidad) on true
join public.insumos i on i.nombre = x.insumo;

-- Un cliente y los precios.
insert into public.clientes (nombre, tipo) values ('Cafetería de ejemplo', 'mayorista');
insert into public.reglas_precio (nombre, cliente_id, canal, precio_unitario, estado, aplica_automaticamente)
select 'Cafetería de ejemplo · cualquier cantidad', c.id, 'mayorista', 1500, 'activa', true
from public.clientes c where c.nombre = 'Cafetería de ejemplo';
insert into public.reglas_precio (nombre, canal, precio_unitario, estado, aplica_automaticamente)
values ('Precio en ferias', 'feria', 2000, 'activa', true);

-- Impuesto y municipio de ICA de ejemplo: sin confirmar, como llegaría cualquier impuesto nuevo.
insert into public.impuestos_venta (nombre, tipo, tarifa, cuenta_id, confirmado)
values ('Impuesto de ejemplo', 'otro', 8, (select id from public.cuentas_contables where codigo = '249510'), false);
insert into public.ica_municipios (municipio, departamento, base, confirmado, nota)
values ('Municipio de ejemplo', 'Departamento de ejemplo', 'ingresos', false, 'Ejemplo: no es un municipio ni una tarifa reales.');

-- Exógena: proponer las cuentas nuevas (por confirmar).
do $$ begin perform privado.proponer_cuentas_exogena(); end $$;
