-- =============================================================================
-- Monet · MiniERP — 4/4 Datos iniciales del negocio (todos editables)
--
-- Regla: no se inventan cantidades, unidades, rendimientos ni costos.
--  * Los valores de las recetas se cargan tal como los anotó la dueña, con
--    base_valor = 'pendiente' (no se sabe si son por helado o por lote).
--  * Mientras estén pendientes, NO se usan en márgenes, informes ni inventario.
-- =============================================================================

insert into public.ajustes_negocio (id, nombre, nota_costos)
values (
  1,
  'Monet',
  'La dueña prepara la mezcla; su mano de obra no está incluida en los costos. '
  || 'La hechura de cucuruchos y el proceso de envoltura a veces se delegan por falta de tiempo; '
  || 'ella estima un ahorro de $800 por helado cuando los hace ella misma.'
)
on conflict (id) do nothing;

-- Estados de pedido (editables en Ajustes).
insert into public.estados_pedido (codigo, nombre, orden, color, es_final) values
  ('recibido', 'Recibido', 10, 'info', false),
  ('confirmado', 'Confirmado', 20, 'primary', false),
  ('en_produccion', 'En producción', 30, 'warning', false),
  ('listo', 'Listo', 40, 'success', false),
  ('entregado', 'Entregado', 50, 'neutral', true),
  ('cancelado', 'Cancelado', 60, 'danger', true)
on conflict (codigo) do nothing;

-- Métodos de pago y categorías: valores de partida, editables en Ajustes.
insert into public.metodos_pago (nombre, orden) values
  ('Efectivo', 10), ('Nequi', 20), ('Daviplata', 30), ('Transferencia', 40), ('Tarjeta', 50), ('Otro', 90);

insert into public.categorias_finanzas (nombre, tipo) values
  ('Ventas a mayoristas', 'ingreso'),
  ('Ventas en ferias y eventos', 'ingreso'),
  ('Otros ingresos', 'ingreso'),
  ('Insumos', 'gasto'),
  ('Empaques', 'gasto'),
  ('Procesos delegados (cucuruchos, envoltura)', 'gasto'),
  ('Ferias y eventos (stand, inscripción)', 'gasto'),
  ('Transporte y domicilios', 'gasto'),
  ('Servicios', 'gasto'),
  ('Otros gastos', 'gasto');

-- -----------------------------------------------------------------------------
-- Productos
-- -----------------------------------------------------------------------------
insert into public.productos (nombre, descripcion) values
  ('Envuelto', 'Envuelto de helado de arequipe.'),
  ('Quesadillo', 'Paleta de quesadillo. Costos aproximados.');

insert into public.presentaciones (producto_id, nombre)
select id, 'Unidad' from public.productos where nombre in ('Envuelto', 'Quesadillo');

insert into public.recetas (presentacion_id, nota)
select pr.id,
       'Rendimiento por tanda sin definir. Configúralo para poder descontar inventario.'
from public.presentaciones pr;

-- -----------------------------------------------------------------------------
-- Insumos (sin unidad ni costo: se configuran después)
-- -----------------------------------------------------------------------------
insert into public.insumos (nombre, tipo, nota) values
  ('Cream Milk ALK', 'ingrediente', null),
  ('Cream Milk ALP', 'ingrediente', null),
  ('Arequipe', 'ingrediente', null),
  ('Leche', 'ingrediente', null),
  ('Trocitos', 'ingrediente', null),
  ('Rosquitas', 'ingrediente', null),
  ('Hojas', 'empaque', null),
  ('Papel parafinado', 'empaque', null),
  ('Sticker', 'empaque', null),
  ('Cuerda', 'empaque', null),
  ('Hechura de cucuruchos', 'proceso', 'A veces se delega por falta de tiempo.'),
  ('Proceso de envoltura', 'proceso', 'A veces se delega por falta de tiempo.'),
  ('Cream Cheese', 'ingrediente', null),
  ('Leche condensada', 'ingrediente', null),
  ('7 Cueros', 'otro', 'Tipo por confirmar.'),
  ('Relleno Boca', 'ingrediente', null),
  ('Palitos', 'empaque', null),
  ('Bolsitas y amarres', 'empaque', null);

-- -----------------------------------------------------------------------------
-- Líneas de receta con los valores anotados
-- -----------------------------------------------------------------------------
with receta as (
  select r.id
  from public.recetas r
  join public.presentaciones pr on pr.id = r.presentacion_id
  join public.productos p on p.id = pr.producto_id
  where p.nombre = 'Envuelto'
),
valores (orden, insumo, valor, delegable) as (
  values
    (1, 'Cream Milk ALK', 325::numeric, false),
    (2, 'Cream Milk ALP', 166.67, false),
    (3, 'Arequipe', 350, false),
    (4, 'Leche', 30, false),
    (5, 'Trocitos', 192, false),
    (6, 'Rosquitas', 144, false),
    (7, 'Hojas', 42, false),
    (8, 'Papel parafinado', 39, false),
    (9, 'Sticker', 133, false),
    (10, 'Cuerda', 25, false),
    (11, 'Hechura de cucuruchos', 500, true),
    (12, 'Proceso de envoltura', 300, true)
)
insert into public.receta_lineas (receta_id, insumo_id, orden, valor_registrado, base_valor, estado_dato, delegable, nota)
select receta.id, i.id, v.orden, v.valor, 'pendiente', 'pendiente', v.delegable,
       case when v.delegable
         then 'Se paga solo cuando se delega. Si lo hace la dueña, no hay pago (ella estima $800 de ahorro por helado entre ambos procesos).'
       end
from valores v
join public.insumos i on i.nombre = v.insumo
cross join receta;

with receta as (
  select r.id
  from public.recetas r
  join public.presentaciones pr on pr.id = r.presentacion_id
  join public.productos p on p.id = pr.producto_id
  where p.nombre = 'Quesadillo'
),
valores (orden, insumo, valor) as (
  values
    (1, 'Cream Milk ALK', 325::numeric),
    (2, 'Cream Cheese', 313),
    (3, 'Leche condensada', 300),
    (4, '7 Cueros', 500),
    (5, 'Relleno Boca', 150),
    (6, 'Palitos', 100),
    (7, 'Bolsitas y amarres', 100)
)
insert into public.receta_lineas (receta_id, insumo_id, orden, valor_registrado, base_valor, estado_dato)
select receta.id, i.id, v.orden, v.valor, 'pendiente', 'aproximado'
from valores v
join public.insumos i on i.nombre = v.insumo
cross join receta;

-- -----------------------------------------------------------------------------
-- Clientes y precios
-- -----------------------------------------------------------------------------
insert into public.clientes (nombre, tipo) values
  ('Restaurante Pargo Rojo', 'mayorista'),
  ('Café Amada Mía', 'mayorista'),
  ('Los Arrayanes', 'mayorista'),
  ('Jerónimo', 'mayorista');

-- Precio al público en ferias y eventos.
insert into public.reglas_precio (nombre, canal, precio_unitario, estado, aplica_automaticamente)
values ('Precio al público en ferias y eventos', 'feria', 8000, 'activa', true);

insert into public.reglas_precio (nombre, cliente_id, canal, cantidad_min, cantidad_max, precio_unitario, estado, aplica_automaticamente)
select v.nombre, c.id, 'mayorista', v.cmin, v.cmax, v.precio, 'activa', true
from (values
  ('Pargo Rojo · cualquier cantidad', 'Restaurante Pargo Rojo', null::int, null::int, 5000::numeric),
  ('Amada Mía · cualquier cantidad', 'Café Amada Mía', null, null, 5500),
  ('Los Arrayanes · de 20 a 50 unidades', 'Los Arrayanes', 20, 50, 6000),
  ('Los Arrayanes · más de 50 unidades', 'Los Arrayanes', 51, null, 5500),
  ('Jerónimo · cualquier cantidad', 'Jerónimo', null, null, 5500)
) as v (nombre, cliente, cmin, cmax, precio)
join public.clientes c on c.nombre = v.cliente;

-- Condición anotada sin claridad: queda pendiente y NO se aplica.
insert into public.reglas_precio (nombre, descripcion, canal, cantidad_min, periodo, estado, aplica_automaticamente)
values (
  'Mínimo 30 helados semanales',
  'Condición anotada: "mínimo 30 helados semanales para acceder a ese precio". '
  || 'No está claro a qué precio ni a qué cliente se refiere. Confírmala antes de activarla.',
  'mayorista', 30, 'semanal', 'pendiente_confirmar', false
);

-- Notas internas sobre las relaciones comerciales (solo las ve el admin).
insert into public.notas_internas (entidad, entidad_id, texto)
select 'cliente', c.id, v.nota
from (values
  ('Restaurante Pargo Rojo', 'Condición anotada: $5.000 por helado, cualquier cantidad.'),
  ('Café Amada Mía', 'Condición anotada: $5.500 por helado, cualquier cantidad.'),
  ('Los Arrayanes', 'Condición anotada: $6.000 entre 20 y 50 unidades; más de 50, $5.500. Menos de 20: sin precio acordado.'),
  ('Jerónimo', 'Condición anotada: $5.500 por helado, cualquier cantidad.')
) as v (cliente, nota)
join public.clientes c on c.nombre = v.cliente;

insert into public.notas_internas (entidad, entidad_id, texto)
select 'regla_precio', r.id,
       'Pendiente de confirmar con la dueña: ¿a qué cliente y a qué precio aplica el mínimo de 30 helados semanales?'
from public.reglas_precio r
where r.nombre = 'Mínimo 30 helados semanales';
