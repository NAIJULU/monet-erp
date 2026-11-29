-- =============================================================================
-- Monet · MiniERP — 1/4 Esquema de datos
-- Montos en COP con numeric (nunca float). Fechas de negocio en hora de Bogotá.
-- Las reglas de acceso (RLS) están en 20261129140100_seguridad.sql.
-- =============================================================================

-- Esquema privado: funciones auxiliares que NO se exponen por la API de datos.
create schema if not exists privado;
revoke all on schema privado from public;

-- Fecha de negocio en Colombia (America/Bogota), independiente de la zona del servidor.
create or replace function privado.hoy_bogota()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'America/Bogota')::date;
$$;

create or replace function privado.tocar_actualizado_en()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.actualizado_en := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Configuración del negocio (una sola fila)
-- -----------------------------------------------------------------------------
create table public.ajustes_negocio (
  id smallint primary key default 1 check (id = 1),
  nombre text not null default 'Monet',
  nit text,
  telefono text,
  correo text,
  ciudad text,
  moneda text not null default 'COP' check (moneda = 'COP'),
  zona_horaria text not null default 'America/Bogota',
  nota_costos text,
  actualizado_en timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Clientes y perfiles de usuario
-- -----------------------------------------------------------------------------
create table public.clientes (
  id bigint generated always as identity primary key,
  nombre text not null,
  tipo text not null default 'mayorista' check (tipo in ('mayorista', 'minorista', 'otro')),
  contacto text,
  telefono text,
  correo text,
  direccion text,
  ciudad text,
  -- Condiciones comerciales VISIBLES para el cliente. Lo interno va en notas_internas.
  condiciones text,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index clientes_nombre_unico on public.clientes (lower(nombre));

create table public.perfiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nombre text not null default '',
  correo text,
  rol text not null default 'operador' check (rol in ('admin', 'operador', 'mayorista')),
  -- Una cuenta nueva sin rol asignado por el admin queda inactiva.
  activo boolean not null default false,
  cliente_id bigint references public.clientes (id) on delete set null,
  perm_produccion boolean not null default false,
  perm_inventario boolean not null default false,
  perm_pedidos boolean not null default false,
  perm_finanzas boolean not null default false,
  perm_ferias boolean not null default false,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index perfiles_cliente_id_idx on public.perfiles (cliente_id);

-- -----------------------------------------------------------------------------
-- Catálogo
-- -----------------------------------------------------------------------------
create table public.productos (
  id bigint generated always as identity primary key,
  nombre text not null,
  descripcion text,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index productos_nombre_unico on public.productos (lower(nombre));

create table public.presentaciones (
  id bigint generated always as identity primary key,
  producto_id bigint not null references public.productos (id) on delete restrict,
  nombre text not null,
  unidad_venta text not null default 'unidad',
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  unique (producto_id, nombre)
);
create index presentaciones_producto_id_idx on public.presentaciones (producto_id);

-- -----------------------------------------------------------------------------
-- Insumos (ingredientes, empaques y procesos) y recetas
-- -----------------------------------------------------------------------------
create table public.insumos (
  id bigint generated always as identity primary key,
  nombre text not null,
  tipo text not null check (tipo in ('ingrediente', 'empaque', 'proceso', 'otro')),
  -- Unidad en la que se lleva la existencia. null = aún no definida (no se puede inventariar).
  unidad_base text check (unidad_base in ('g', 'kg', 'ml', 'l', 'und')),
  stock_minimo numeric(14, 3) check (stock_minimo >= 0),
  activo boolean not null default true,
  nota text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index insumos_nombre_unico on public.insumos (lower(nombre));

-- Costos de insumos en tabla aparte: solo el admin puede leerlos (la RLS filtra filas, no columnas).
create table public.insumo_costos (
  insumo_id bigint primary key references public.insumos (id) on delete cascade,
  costo_unitario numeric(14, 4) check (costo_unitario >= 0), -- por unidad_base del insumo
  estado_dato text not null default 'pendiente' check (estado_dato in ('confirmado', 'aproximado', 'pendiente')),
  nota text,
  actualizado_en timestamptz not null default now()
);

create table public.recetas (
  id bigint generated always as identity primary key,
  presentacion_id bigint not null unique references public.presentaciones (id) on delete cascade,
  -- Cuántas unidades de producto salen de una tanda. null = desconocido.
  rendimiento_cantidad numeric(14, 3) check (rendimiento_cantidad > 0),
  rendimiento_unidad text not null default 'und',
  nota text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

create table public.receta_lineas (
  id bigint generated always as identity primary key,
  receta_id bigint not null references public.recetas (id) on delete cascade,
  insumo_id bigint not null references public.insumos (id) on delete restrict,
  orden smallint not null default 0,
  -- Cantidad del insumo por tanda (o por unidad si base_valor = por_helado). null = desconocida.
  cantidad numeric(14, 4) check (cantidad > 0),
  unidad text check (unidad in ('g', 'kg', 'ml', 'l', 'und')),
  -- Valor tal como lo anotó la dueña. Su significado depende de base_valor.
  valor_registrado numeric(14, 4) check (valor_registrado >= 0),
  base_valor text not null default 'pendiente' check (base_valor in ('por_helado', 'por_lote', 'pendiente')),
  estado_dato text not null default 'pendiente' check (estado_dato in ('confirmado', 'aproximado', 'pendiente')),
  -- Procesos que a veces se pagan a terceros (p. ej. hechura de cucuruchos).
  delegable boolean not null default false,
  nota text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  unique (receta_id, insumo_id),
  check (cantidad is null or unidad is not null)
);
create index receta_lineas_insumo_id_idx on public.receta_lineas (insumo_id);

-- -----------------------------------------------------------------------------
-- Precios y pedidos
-- -----------------------------------------------------------------------------
create table public.reglas_precio (
  id bigint generated always as identity primary key,
  nombre text not null,
  descripcion text,
  cliente_id bigint references public.clientes (id) on delete cascade, -- null = general
  presentacion_id bigint references public.presentaciones (id) on delete cascade, -- null = todas
  canal text not null check (canal in ('mayorista', 'feria')),
  cantidad_min integer check (cantidad_min > 0),
  cantidad_max integer check (cantidad_max > 0),
  periodo text not null default 'pedido' check (periodo in ('pedido', 'semanal')),
  precio_unitario numeric(14, 2) check (precio_unitario > 0),
  estado text not null default 'activa' check (estado in ('activa', 'pendiente_confirmar', 'inactiva')),
  aplica_automaticamente boolean not null default true,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check (cantidad_max is null or cantidad_min is null or cantidad_max >= cantidad_min),
  -- Una regla sin confirmar nunca se aplica sola, y una regla activa necesita precio.
  check (estado = 'activa' or not aplica_automaticamente),
  check (estado <> 'activa' or precio_unitario is not null)
);
create index reglas_precio_cliente_id_idx on public.reglas_precio (cliente_id);
create index reglas_precio_presentacion_id_idx on public.reglas_precio (presentacion_id);

create table public.estados_pedido (
  codigo text primary key check (codigo ~ '^[a-z_]+$'),
  nombre text not null,
  orden smallint not null default 0,
  color text not null default 'neutral' check (color in ('neutral', 'info', 'warning', 'success', 'danger', 'primary')),
  es_final boolean not null default false,
  activo boolean not null default true
);

create table public.pedidos (
  id bigint generated always as identity primary key,
  cliente_id bigint not null references public.clientes (id) on delete restrict,
  fecha_pedido timestamptz not null default now(),
  fecha_solicitada date,
  estado text not null default 'recibido' references public.estados_pedido (codigo) on update cascade,
  notas text, -- visibles para el cliente
  origen text not null default 'interno' check (origen in ('interno', 'portal')),
  total numeric(14, 2) not null default 0,
  precio_pendiente boolean not null default false, -- alguna línea sin precio acordado
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index pedidos_cliente_id_idx on public.pedidos (cliente_id);
create index pedidos_estado_idx on public.pedidos (estado);
create index pedidos_fecha_solicitada_idx on public.pedidos (fecha_solicitada);
create index pedidos_creado_por_idx on public.pedidos (creado_por);

create table public.pedido_lineas (
  id bigint generated always as identity primary key,
  pedido_id bigint not null references public.pedidos (id) on delete cascade,
  presentacion_id bigint not null references public.presentaciones (id) on delete restrict,
  cantidad integer not null check (cantidad > 0),
  precio_unitario numeric(14, 2) check (precio_unitario >= 0), -- null = precio por confirmar
  regla_precio_id bigint references public.reglas_precio (id) on delete set null,
  precio_manual boolean not null default false,
  subtotal numeric(14, 2) generated always as (cantidad * precio_unitario) stored
);
create index pedido_lineas_pedido_id_idx on public.pedido_lineas (pedido_id);
create index pedido_lineas_presentacion_id_idx on public.pedido_lineas (presentacion_id);
create index pedido_lineas_regla_precio_id_idx on public.pedido_lineas (regla_precio_id);

create table public.pedido_historial (
  id bigint generated always as identity primary key,
  pedido_id bigint not null references public.pedidos (id) on delete cascade,
  estado_anterior text,
  estado_nuevo text not null,
  usuario uuid references auth.users (id) on delete set null,
  creado_en timestamptz not null default now()
);
create index pedido_historial_pedido_id_idx on public.pedido_historial (pedido_id);
create index pedido_historial_usuario_idx on public.pedido_historial (usuario);

-- -----------------------------------------------------------------------------
-- Ferias, eventos y finanzas
-- -----------------------------------------------------------------------------
create table public.eventos (
  id bigint generated always as identity primary key,
  nombre text not null,
  lugar text,
  fecha_inicio date not null,
  fecha_fin date,
  estado text not null default 'planeado' check (estado in ('planeado', 'en_curso', 'cerrado')),
  nota text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check (fecha_fin is null or fecha_fin >= fecha_inicio)
);
create index eventos_fecha_inicio_idx on public.eventos (fecha_inicio);

create table public.metodos_pago (
  id bigint generated always as identity primary key,
  nombre text not null,
  orden smallint not null default 0,
  activo boolean not null default true
);
create unique index metodos_pago_nombre_unico on public.metodos_pago (lower(nombre));

create table public.categorias_finanzas (
  id bigint generated always as identity primary key,
  nombre text not null,
  tipo text not null check (tipo in ('ingreso', 'gasto')),
  activo boolean not null default true
);
create unique index categorias_finanzas_unica on public.categorias_finanzas (tipo, lower(nombre));

create table public.movimientos_financieros (
  id bigint generated always as identity primary key,
  fecha date not null default privado.hoy_bogota(),
  tipo text not null check (tipo in ('ingreso', 'gasto')),
  categoria_id bigint references public.categorias_finanzas (id) on delete restrict,
  concepto text not null check (length(trim(concepto)) > 0),
  valor numeric(14, 2) not null check (valor > 0),
  metodo_pago_id bigint references public.metodos_pago (id) on delete restrict,
  pedido_id bigint references public.pedidos (id) on delete set null,
  evento_id bigint references public.eventos (id) on delete set null,
  comprobante_path text,
  client_uuid uuid unique, -- idempotencia para la cola sin conexión
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index movimientos_financieros_fecha_idx on public.movimientos_financieros (fecha);
create index movimientos_financieros_categoria_id_idx on public.movimientos_financieros (categoria_id);
create index movimientos_financieros_metodo_pago_id_idx on public.movimientos_financieros (metodo_pago_id);
create index movimientos_financieros_pedido_id_idx on public.movimientos_financieros (pedido_id);
create index movimientos_financieros_evento_id_idx on public.movimientos_financieros (evento_id);
create index movimientos_financieros_creado_por_idx on public.movimientos_financieros (creado_por);

create table public.evento_ventas (
  id bigint generated always as identity primary key,
  evento_id bigint not null references public.eventos (id) on delete restrict,
  presentacion_id bigint not null references public.presentaciones (id) on delete restrict,
  cantidad integer not null check (cantidad > 0),
  precio_unitario numeric(14, 2) not null check (precio_unitario >= 0),
  total numeric(14, 2) generated always as (cantidad * precio_unitario) stored,
  metodo_pago_id bigint references public.metodos_pago (id) on delete restrict,
  vendido_en timestamptz not null default now(),
  client_uuid uuid not null unique, -- idempotencia para la cola sin conexión
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now()
);
create index evento_ventas_evento_id_idx on public.evento_ventas (evento_id);
create index evento_ventas_presentacion_id_idx on public.evento_ventas (presentacion_id);
create index evento_ventas_metodo_pago_id_idx on public.evento_ventas (metodo_pago_id);
create index evento_ventas_creado_por_idx on public.evento_ventas (creado_por);

-- -----------------------------------------------------------------------------
-- Producción e inventario
-- -----------------------------------------------------------------------------
create table public.producciones (
  id bigint generated always as identity primary key,
  fecha date not null default privado.hoy_bogota(),
  presentacion_id bigint not null references public.presentaciones (id) on delete restrict,
  cantidad numeric(14, 3) not null check (cantidad > 0),
  procesos_por text not null default 'no_aplica' check (procesos_por in ('delegados', 'propios', 'no_aplica')),
  nota text,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now()
);
create index producciones_presentacion_id_idx on public.producciones (presentacion_id);
create index producciones_fecha_idx on public.producciones (fecha);
create index producciones_creado_por_idx on public.producciones (creado_por);

-- Libro de movimientos: no se edita ni se borra; los errores se corrigen con un ajuste.
-- cantidad SIEMPRE en la unidad base del insumo (o en unidades para producto terminado).
create table public.movimientos_inventario (
  id bigint generated always as identity primary key,
  fecha date not null default privado.hoy_bogota(),
  tipo text not null check (tipo in ('entrada', 'produccion', 'consumo_produccion', 'venta', 'ajuste', 'merma')),
  insumo_id bigint references public.insumos (id) on delete restrict,
  presentacion_id bigint references public.presentaciones (id) on delete restrict,
  cantidad numeric(14, 4) not null check (cantidad <> 0),
  motivo text,
  produccion_id bigint references public.producciones (id) on delete restrict,
  pedido_id bigint references public.pedidos (id) on delete set null,
  evento_id bigint references public.eventos (id) on delete set null,
  client_uuid uuid unique,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  check (num_nonnulls(insumo_id, presentacion_id) = 1),
  check (
    (tipo in ('entrada', 'produccion') and cantidad > 0)
    or (tipo in ('consumo_produccion', 'venta', 'merma') and cantidad < 0)
    or tipo = 'ajuste'
  ),
  check (tipo not in ('ajuste', 'merma') or length(trim(coalesce(motivo, ''))) > 0)
);
create index movimientos_inventario_fecha_idx on public.movimientos_inventario (fecha);
create index movimientos_inventario_insumo_id_idx on public.movimientos_inventario (insumo_id);
create index movimientos_inventario_presentacion_id_idx on public.movimientos_inventario (presentacion_id);
create index movimientos_inventario_produccion_id_idx on public.movimientos_inventario (produccion_id);
create index movimientos_inventario_pedido_id_idx on public.movimientos_inventario (pedido_id);
create index movimientos_inventario_evento_id_idx on public.movimientos_inventario (evento_id);
create index movimientos_inventario_creado_por_idx on public.movimientos_inventario (creado_por);

-- -----------------------------------------------------------------------------
-- Notas internas (nunca visibles para clientes) y bitácora
-- -----------------------------------------------------------------------------
create table public.notas_internas (
  id bigint generated always as identity primary key,
  entidad text not null check (entidad in ('cliente', 'regla_precio', 'pedido', 'evento', 'producto')),
  entidad_id bigint not null,
  texto text not null check (length(trim(texto)) > 0),
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index notas_internas_entidad_idx on public.notas_internas (entidad, entidad_id);
create index notas_internas_creado_por_idx on public.notas_internas (creado_por);

create table public.bitacora (
  id bigint generated always as identity primary key,
  tabla text not null,
  registro_id text,
  accion text not null check (accion in ('insert', 'update', 'delete')),
  usuario uuid references auth.users (id) on delete set null,
  datos jsonb,
  creado_en timestamptz not null default now()
);
create index bitacora_creado_en_idx on public.bitacora (creado_en desc);
create index bitacora_tabla_registro_idx on public.bitacora (tabla, registro_id);
create index bitacora_usuario_idx on public.bitacora (usuario);

-- -----------------------------------------------------------------------------
-- Existencias (las vistas heredan la RLS de las tablas: security_invoker)
-- -----------------------------------------------------------------------------
create view public.existencias_insumos with (security_invoker = true) as
select
  i.id as insumo_id,
  i.nombre,
  i.tipo,
  i.unidad_base,
  i.stock_minimo,
  coalesce(sum(m.cantidad), 0)::numeric(14, 4) as existencia,
  (i.stock_minimo is not null and coalesce(sum(m.cantidad), 0) < i.stock_minimo) as bajo_minimo
from public.insumos i
left join public.movimientos_inventario m on m.insumo_id = i.id
where i.activo and i.tipo <> 'proceso'
group by i.id;

create view public.existencias_productos with (security_invoker = true) as
select
  pr.id as presentacion_id,
  p.nombre as producto,
  pr.nombre as presentacion,
  coalesce(sum(m.cantidad), 0)::numeric(14, 4) as existencia
from public.presentaciones pr
join public.productos p on p.id = pr.producto_id
left join public.movimientos_inventario m on m.presentacion_id = pr.id
where pr.activo
group by pr.id, p.nombre;

-- Marcas de actualización
create trigger tocar_ajustes before update on public.ajustes_negocio for each row execute function privado.tocar_actualizado_en();
create trigger tocar_clientes before update on public.clientes for each row execute function privado.tocar_actualizado_en();
create trigger tocar_perfiles before update on public.perfiles for each row execute function privado.tocar_actualizado_en();
create trigger tocar_productos before update on public.productos for each row execute function privado.tocar_actualizado_en();
create trigger tocar_presentaciones before update on public.presentaciones for each row execute function privado.tocar_actualizado_en();
create trigger tocar_insumos before update on public.insumos for each row execute function privado.tocar_actualizado_en();
create trigger tocar_insumo_costos before update on public.insumo_costos for each row execute function privado.tocar_actualizado_en();
create trigger tocar_recetas before update on public.recetas for each row execute function privado.tocar_actualizado_en();
create trigger tocar_receta_lineas before update on public.receta_lineas for each row execute function privado.tocar_actualizado_en();
create trigger tocar_reglas_precio before update on public.reglas_precio for each row execute function privado.tocar_actualizado_en();
create trigger tocar_pedidos before update on public.pedidos for each row execute function privado.tocar_actualizado_en();
create trigger tocar_eventos before update on public.eventos for each row execute function privado.tocar_actualizado_en();
create trigger tocar_mov_financieros before update on public.movimientos_financieros for each row execute function privado.tocar_actualizado_en();
create trigger tocar_notas_internas before update on public.notas_internas for each row execute function privado.tocar_actualizado_en();
