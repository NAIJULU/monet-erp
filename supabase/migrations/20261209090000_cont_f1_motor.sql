-- =============================================================================
-- Monet · MiniERP — Contabilidad, fase 1: motor contable
-- (docs/PLAN-CONTABILIDAD.md, fase 1)
--
-- Principios:
--  * Partida doble dentro de la base: solo las funciones de "privado" escriben
--    comprobantes; nadie los edita ni los borra (se corrigen con una reversa).
--  * La operadora nunca ve débitos ni créditos: cada hecho operativo (gasto,
--    cobro, entrega, venta de feria) entra a una cola y se contabiliza solo con
--    la matriz de contabilización (reglas_contables).
--  * Un problema contable (falta una cuenta, mes cerrado) nunca rechaza el
--    registro de la operadora: queda "por contabilizar" con su motivo.
--  * Mientras la contabilidad está "en práctica" se puede reiniciar; al
--    iniciarla oficialmente ya no.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Roles y permisos: rol "contador" (solo lectura) y permiso de contabilidad
-- -----------------------------------------------------------------------------
alter table public.perfiles drop constraint perfiles_rol_check;
alter table public.perfiles
  add constraint perfiles_rol_check check (rol in ('admin', 'operador', 'mayorista', 'contador'));
alter table public.perfiles add column perm_contabilidad boolean not null default false;

create or replace function privado.tiene_permiso(p_permiso text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.perfiles pf
    where pf.id = (select auth.uid())
      and pf.activo
      and (
        pf.rol = 'admin'
        or (pf.rol = 'operador' and case p_permiso
              when 'produccion' then pf.perm_produccion
              when 'inventario' then pf.perm_inventario
              when 'pedidos' then pf.perm_pedidos
              when 'finanzas' then pf.perm_finanzas
              when 'ferias' then pf.perm_ferias
              when 'contabilidad' then pf.perm_contabilidad
              else false
            end)
      )
  );
$$;

-- Quién puede leer la contabilidad: administración, quien tenga el permiso y
-- el rol contador (asesora o contadora externa, solo lectura).
create function privado.ve_contabilidad()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.perfiles pf
    where pf.id = (select auth.uid())
      and pf.activo
      and (pf.rol in ('admin', 'contador') or (pf.rol = 'operador' and pf.perm_contabilidad))
  );
$$;

create or replace function privado.crear_perfil()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app jsonb := coalesce(new.raw_app_meta_data, '{}'::jsonb);
  v_rol text := coalesce(v_app ->> 'rol', 'operador');
begin
  if v_rol not in ('admin', 'operador', 'mayorista', 'contador') then
    v_rol := 'operador';
  end if;

  insert into public.perfiles (
    id, correo, nombre, rol, activo, cliente_id,
    perm_produccion, perm_inventario, perm_pedidos, perm_finanzas, perm_ferias, perm_contabilidad
  ) values (
    new.id,
    new.email,
    coalesce(v_app ->> 'nombre', ''),
    v_rol,
    coalesce((v_app ->> 'activo')::boolean, false),
    nullif(v_app ->> 'cliente_id', '')::bigint,
    coalesce((v_app -> 'permisos' ->> 'produccion')::boolean, false),
    coalesce((v_app -> 'permisos' ->> 'inventario')::boolean, false),
    coalesce((v_app -> 'permisos' ->> 'pedidos')::boolean, false),
    coalesce((v_app -> 'permisos' ->> 'finanzas')::boolean, false),
    coalesce((v_app -> 'permisos' ->> 'ferias')::boolean, false),
    coalesce((v_app -> 'permisos' ->> 'contabilidad')::boolean, false)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Catálogo de cuentas
-- -----------------------------------------------------------------------------
create table public.cuentas_contables (
  id bigint generated always as identity primary key,
  codigo text not null unique check (codigo ~ '^[1-9][0-9]*$'),
  nombre text not null check (length(trim(nombre)) > 0),
  clase smallint generated always as (substr(codigo, 1, 1)::smallint) stored,
  -- Lado por el que la cuenta aumenta.
  naturaleza text not null check (naturaleza in ('debito', 'credito')),
  cuenta_padre_id bigint references public.cuentas_contables (id) on delete restrict,
  -- Las cuentas que agrupan a otras no reciben movimientos.
  acepta_movimiento boolean not null default true,
  exige_tercero boolean not null default false,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index cuentas_contables_padre_idx on public.cuentas_contables (cuenta_padre_id);

-- -----------------------------------------------------------------------------
-- Terceros: toda persona o empresa con la que la contabilidad tiene saldos
-- (clientes, proveedores, socios). El documento puede faltar al comienzo.
-- -----------------------------------------------------------------------------
create table public.terceros (
  id bigint generated always as identity primary key,
  tipo_documento text check (tipo_documento in ('NIT', 'CC', 'CE', 'PAS', 'OTRO')),
  numero_documento text check (numero_documento ~ '^[0-9A-Za-z]+$'),
  digito_verificacion smallint check (digito_verificacion between 0 and 9),
  nombre text not null check (length(trim(nombre)) > 0),
  direccion text,
  municipio text,
  telefono text,
  correo text,
  es_cliente boolean not null default false,
  es_proveedor boolean not null default false,
  es_socio boolean not null default false,
  es_empleado boolean not null default false,
  notas text,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check ((tipo_documento is null) = (numero_documento is null))
);
create unique index terceros_documento_unico on public.terceros (tipo_documento, numero_documento);
create index terceros_nombre_idx on public.terceros (lower(nombre));

alter table public.clientes add column tercero_id bigint references public.terceros (id) on delete restrict;
create index clientes_tercero_id_idx on public.clientes (tercero_id);

-- Cada cliente tiene su tercero desde que se crea; así la operadora no hace nada extra.
create function privado.tercero_de_cliente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.tercero_id is null then
    insert into public.terceros (nombre, direccion, municipio, telefono, correo, es_cliente)
    values (new.nombre, new.direccion, new.ciudad, new.telefono, new.correo, true)
    returning id into new.tercero_id;
  end if;
  return new;
end;
$$;

create trigger tercero_de_cliente
before insert on public.clientes
for each row execute function privado.tercero_de_cliente();

do $$
declare
  v_cliente record;
  v_tercero bigint;
begin
  for v_cliente in select * from public.clientes where tercero_id is null order by id loop
    insert into public.terceros (nombre, direccion, municipio, telefono, correo, es_cliente)
    values (v_cliente.nombre, v_cliente.direccion, v_cliente.ciudad, v_cliente.telefono, v_cliente.correo, true)
    returning id into v_tercero;
    update public.clientes set tercero_id = v_tercero where id = v_cliente.id;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Caja y bancos: cada una apunta a una cuenta contable; los saldos salen del
-- mayor. Los métodos de pago dicen a cuál entra o de cuál sale la plata.
-- -----------------------------------------------------------------------------
create table public.cuentas_tesoreria (
  id bigint generated always as identity primary key,
  nombre text not null check (length(trim(nombre)) > 0),
  tipo text not null check (tipo in ('caja', 'banco', 'billetera')),
  cuenta_id bigint not null references public.cuentas_contables (id) on delete restrict,
  orden smallint not null default 0,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index cuentas_tesoreria_nombre_unico on public.cuentas_tesoreria (lower(nombre));
create index cuentas_tesoreria_cuenta_id_idx on public.cuentas_tesoreria (cuenta_id);

alter table public.metodos_pago
  add column cuenta_tesoreria_id bigint references public.cuentas_tesoreria (id) on delete restrict;
create index metodos_pago_cuenta_tesoreria_id_idx on public.metodos_pago (cuenta_tesoreria_id);

-- Categorías de ingresos y gastos: a qué cuenta van y cómo se usan.
--   libre         → se registra a mano y va a su cuenta.
--   cobro_pedido  → es el pago de un pedido; baja lo que debe el cliente.
--   venta_feria   → las ventas de feria ya se contabilizan solas; no se anota a mano.
alter table public.categorias_finanzas
  add column cuenta_id bigint references public.cuentas_contables (id) on delete restrict,
  add column uso text not null default 'libre' check (uso in ('libre', 'cobro_pedido', 'venta_feria'));
create index categorias_finanzas_cuenta_id_idx on public.categorias_finanzas (cuenta_id);

alter table public.productos
  add column cuenta_ingreso_id bigint references public.cuentas_contables (id) on delete restrict;
create index productos_cuenta_ingreso_id_idx on public.productos (cuenta_ingreso_id);

-- -----------------------------------------------------------------------------
-- Configuración contable (una sola fila)
-- -----------------------------------------------------------------------------
create table public.ajustes_contables (
  id smallint primary key default 1 check (id = 1),
  -- practica: comprobantes de ensayo, se pueden reiniciar. oficial: ya no.
  estado text not null default 'practica' check (estado in ('practica', 'oficial')),
  -- Lo anterior a esta fecha es histórico de gestión y no se contabiliza.
  fecha_inicio_contable date not null default privado.hoy_bogota(),
  -- Caja o banco al que entra una venta sin método de pago.
  cuenta_tesoreria_defecto_id bigint references public.cuentas_tesoreria (id) on delete restrict,
  actualizado_en timestamptz not null default now()
);
create index ajustes_contables_tesoreria_idx on public.ajustes_contables (cuenta_tesoreria_defecto_id);

-- -----------------------------------------------------------------------------
-- Periodos, tipos de comprobante y comprobantes
-- -----------------------------------------------------------------------------
create table public.periodos_contables (
  id bigint generated always as identity primary key,
  anio smallint not null check (anio between 2000 and 2200),
  mes smallint not null check (mes between 1 and 12),
  estado text not null default 'abierto' check (estado in ('abierto', 'cerrado')),
  cerrado_en timestamptz,
  cerrado_por uuid,
  unique (anio, mes)
);

create table public.tipos_comprobante (
  codigo text primary key check (codigo ~ '^[A-Z]{2}$'),
  nombre text not null,
  ultimo_numero integer not null default 0 check (ultimo_numero >= 0)
);

-- Hechos que la matriz sabe contabilizar.
create table public.eventos_contables (
  codigo text primary key check (codigo ~ '^[a-z_]+$'),
  nombre text not null,
  descripcion text,
  tipo_comprobante text not null references public.tipos_comprobante (codigo) on update cascade,
  orden smallint not null default 0
);
create index eventos_contables_tipo_idx on public.eventos_contables (tipo_comprobante);

create table public.comprobantes (
  id bigint generated always as identity primary key,
  tipo text not null references public.tipos_comprobante (codigo),
  numero integer not null check (numero > 0),
  fecha date not null,
  periodo_id bigint not null references public.periodos_contables (id),
  descripcion text not null check (length(trim(descripcion)) > 0),
  evento text references public.eventos_contables (codigo),
  -- Registro operativo que lo originó (null en los asientos hechos a mano).
  origen_tabla text,
  origen_id bigint,
  reversa_de bigint unique references public.comprobantes (id),
  client_uuid uuid unique,
  -- Sin llave foránea a propósito: borrar un usuario no debe tocar un comprobante.
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default now(),
  unique (tipo, numero),
  check ((origen_tabla is null) = (origen_id is null))
);
create index comprobantes_fecha_idx on public.comprobantes (fecha);
create index comprobantes_periodo_id_idx on public.comprobantes (periodo_id);
create index comprobantes_evento_idx on public.comprobantes (evento);
create index comprobantes_origen_idx on public.comprobantes (origen_tabla, origen_id);

create table public.comprobante_lineas (
  id bigint generated always as identity primary key,
  comprobante_id bigint not null references public.comprobantes (id),
  orden smallint not null default 0,
  cuenta_id bigint not null references public.cuentas_contables (id),
  tercero_id bigint references public.terceros (id),
  debito numeric(14, 2) not null default 0 check (debito >= 0),
  credito numeric(14, 2) not null default 0 check (credito >= 0),
  detalle text,
  -- Cada línea va por un solo lado.
  check ((debito > 0) <> (credito > 0))
);
create index comprobante_lineas_comprobante_id_idx on public.comprobante_lineas (comprobante_id);
create index comprobante_lineas_cuenta_id_idx on public.comprobante_lineas (cuenta_id);
create index comprobante_lineas_tercero_id_idx on public.comprobante_lineas (tercero_id);

-- -----------------------------------------------------------------------------
-- Matriz de contabilización: qué cuentas mueve cada hecho.
--   origen_cuenta = fija             → la cuenta escrita en la regla
--                 = categoria        → la cuenta de la categoría del registro
--                 = tesoreria        → la caja o banco del método de pago
--                 = producto_ingreso → la cuenta de ingresos del producto
--   importe = qué valor del hecho toma (total, venta, …).
-- -----------------------------------------------------------------------------
create table public.reglas_contables (
  id bigint generated always as identity primary key,
  evento text not null references public.eventos_contables (codigo) on update cascade on delete cascade,
  orden smallint not null default 0,
  lado text not null check (lado in ('debito', 'credito')),
  origen_cuenta text not null check (origen_cuenta in ('fija', 'categoria', 'tesoreria', 'producto_ingreso')),
  cuenta_id bigint references public.cuentas_contables (id) on delete restrict,
  importe text not null default 'total' check (importe ~ '^[a-z_]+$'),
  con_tercero boolean not null default false,
  activo boolean not null default true,
  actualizado_en timestamptz not null default now(),
  check ((origen_cuenta = 'fija') = (cuenta_id is not null))
);
create index reglas_contables_evento_idx on public.reglas_contables (evento);
create index reglas_contables_cuenta_id_idx on public.reglas_contables (cuenta_id);

-- Cola contable: lo que está por contabilizar y por qué.
create table public.cola_contable (
  id bigint generated always as identity primary key,
  evento text not null references public.eventos_contables (codigo) on update cascade,
  origen_tabla text not null,
  origen_id bigint not null,
  accion text not null default 'contabilizar' check (accion in ('contabilizar', 'reversar')),
  resumen text,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'contabilizado', 'error', 'omitido')),
  motivo text,
  comprobante_id bigint references public.comprobantes (id),
  creado_en timestamptz not null default now(),
  procesado_en timestamptz
);
create index cola_contable_estado_idx on public.cola_contable (estado);
create index cola_contable_origen_idx on public.cola_contable (origen_tabla, origen_id);
create index cola_contable_evento_idx on public.cola_contable (evento);
create index cola_contable_comprobante_id_idx on public.cola_contable (comprobante_id);

create trigger tocar_cuentas_contables before update on public.cuentas_contables for each row execute function privado.tocar_actualizado_en();
create trigger tocar_terceros before update on public.terceros for each row execute function privado.tocar_actualizado_en();
create trigger tocar_cuentas_tesoreria before update on public.cuentas_tesoreria for each row execute function privado.tocar_actualizado_en();
create trigger tocar_reglas_contables before update on public.reglas_contables for each row execute function privado.tocar_actualizado_en();
create trigger tocar_ajustes_contables before update on public.ajustes_contables for each row execute function privado.tocar_actualizado_en();

create trigger bitacora_cuentas_contables after insert or update or delete on public.cuentas_contables for each row execute function privado.registrar_bitacora();
create trigger bitacora_terceros after insert or update or delete on public.terceros for each row execute function privado.registrar_bitacora();
create trigger bitacora_cuentas_tesoreria after insert or update or delete on public.cuentas_tesoreria for each row execute function privado.registrar_bitacora();
create trigger bitacora_reglas_contables after insert or update or delete on public.reglas_contables for each row execute function privado.registrar_bitacora();
create trigger bitacora_ajustes_contables after insert or update on public.ajustes_contables for each row execute function privado.registrar_bitacora();
create trigger bitacora_periodos_contables after insert or update or delete on public.periodos_contables for each row execute function privado.registrar_bitacora();

-- -----------------------------------------------------------------------------
-- Libros inmutables y siempre cuadrados
-- -----------------------------------------------------------------------------
create function privado.impedir_cambio_en_libros()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Los comprobantes no se modifican ni se borran; se corrigen con una reversa.'
    using errcode = '42501';
end;
$$;

create trigger libros_inmutables before update or delete on public.comprobantes
for each row execute function privado.impedir_cambio_en_libros();
create trigger libros_inmutables before update or delete on public.comprobante_lineas
for each row execute function privado.impedir_cambio_en_libros();

-- Al terminar la transacción, cada comprobante debe tener al menos dos líneas
-- y sus débitos deben igualar a sus créditos.
create function privado.verificar_cuadre()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Sirve para las dos tablas: la línea trae comprobante_id; el comprobante, su id.
  v_id bigint := coalesce((to_jsonb(new) ->> 'comprobante_id')::bigint, (to_jsonb(new) ->> 'id')::bigint);
  v_debitos numeric;
  v_creditos numeric;
  v_lineas integer;
begin
  select coalesce(sum(debito), 0), coalesce(sum(credito), 0), count(*)
  into v_debitos, v_creditos, v_lineas
  from public.comprobante_lineas where comprobante_id = v_id;

  if v_lineas < 2 or v_debitos <> v_creditos then
    raise exception 'El comprobante no cuadra: débitos % y créditos %.', v_debitos, v_creditos
      using errcode = 'P0001';
  end if;
  return null;
end;
$$;

create constraint trigger verificar_cuadre after insert on public.comprobantes
deferrable initially deferred for each row execute function privado.verificar_cuadre();
create constraint trigger verificar_cuadre after insert on public.comprobante_lineas
deferrable initially deferred for each row execute function privado.verificar_cuadre();

-- Una cuenta en uso por la matriz no se puede desactivar ni volver agrupadora.
create function privado.proteger_cuenta_en_uso()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uso text;
begin
  if (new.activo and new.acepta_movimiento) or not (old.activo and old.acepta_movimiento) then
    return new;
  end if;

  select uso into v_uso from (
    select 'la regla de «' || e.nombre || '»' as uso
      from public.reglas_contables r join public.eventos_contables e on e.codigo = r.evento
      where r.cuenta_id = new.id and r.activo
    union all
    select 'la categoría «' || c.nombre || '»' from public.categorias_finanzas c where c.cuenta_id = new.id
    union all
    select 'el producto «' || p.nombre || '»' from public.productos p where p.cuenta_ingreso_id = new.id
    union all
    select '«' || t.nombre || '» en caja y bancos' from public.cuentas_tesoreria t where t.cuenta_id = new.id and t.activo
  ) usos limit 1;

  if v_uso is not null then
    raise exception 'La cuenta % (%) la usa %. Cámbiala allí antes de desactivarla o volverla agrupadora.',
      new.codigo, new.nombre, v_uso using errcode = 'P0001';
  end if;
  if not new.acepta_movimiento and exists (select 1 from public.comprobante_lineas l where l.cuenta_id = new.id) then
    raise exception 'La cuenta % (%) ya tiene movimientos; no puede volverse agrupadora.', new.codigo, new.nombre
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger proteger_cuenta_en_uso before update on public.cuentas_contables
for each row execute function privado.proteger_cuenta_en_uso();

-- El estado de la contabilidad solo cambia con reiniciar_contabilidad(), y una
-- vez oficial la fecha de inicio queda fija.
create function privado.proteger_ajustes_contables()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('monet.contabilidad_interna', true), '') = '1' then
    return new;
  end if;
  new.estado := old.estado;
  if old.estado = 'oficial' then
    new.fecha_inicio_contable := old.fecha_inicio_contable;
  end if;
  return new;
end;
$$;

create trigger proteger_ajustes_contables before update on public.ajustes_contables
for each row execute function privado.proteger_ajustes_contables();

-- -----------------------------------------------------------------------------
-- Asentar: única puerta de entrada a los libros.
-- p_lineas: [{"cuenta_id": 1, "tercero_id": null, "debito": 100, "credito": 0, "detalle": "…"}]
-- -----------------------------------------------------------------------------
create function privado.asentar(
  p_tipo text,
  p_fecha date,
  p_descripcion text,
  p_lineas jsonb,
  p_evento text default null,
  p_origen_tabla text default null,
  p_origen_id bigint default null,
  p_reversa_de bigint default null,
  p_client_uuid uuid default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_periodo public.periodos_contables;
  v_numero integer;
  v_linea record;
  v_debitos numeric := 0;
  v_creditos numeric := 0;
  v_cuantas integer := 0;
  v_meses constant text[] := array['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
                                   'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
begin
  if p_fecha is null then
    raise exception 'El comprobante necesita fecha.' using errcode = 'P0001';
  end if;
  if length(trim(coalesce(p_descripcion, ''))) = 0 then
    raise exception 'Escribe la descripción del comprobante.' using errcode = 'P0001';
  end if;

  for v_linea in
    select l.cuenta_id, l.tercero_id, coalesce(l.debito, 0) as debito, coalesce(l.credito, 0) as credito,
           c.codigo, c.nombre, c.activo, c.acepta_movimiento, c.exige_tercero, c.id as existe
    from jsonb_to_recordset(coalesce(p_lineas, '[]'::jsonb))
      as l (cuenta_id bigint, tercero_id bigint, debito numeric, credito numeric)
    left join public.cuentas_contables c on c.id = l.cuenta_id
  loop
    if v_linea.existe is null then
      raise exception 'Una línea no tiene cuenta contable.' using errcode = 'P0001';
    end if;
    if not v_linea.activo or not v_linea.acepta_movimiento then
      raise exception 'La cuenta % (%) no recibe movimientos.', v_linea.codigo, v_linea.nombre using errcode = 'P0001';
    end if;
    if v_linea.exige_tercero and v_linea.tercero_id is null then
      raise exception 'La cuenta % (%) necesita un tercero.', v_linea.codigo, v_linea.nombre using errcode = 'P0001';
    end if;
    if v_linea.debito < 0 or v_linea.credito < 0 or (v_linea.debito > 0) = (v_linea.credito > 0) then
      raise exception 'Cada línea lleva un valor, al débito o al crédito.' using errcode = 'P0001';
    end if;
    v_debitos := v_debitos + round(v_linea.debito, 2);
    v_creditos := v_creditos + round(v_linea.credito, 2);
    v_cuantas := v_cuantas + 1;
  end loop;

  if v_cuantas < 2 then
    raise exception 'Un comprobante necesita al menos dos líneas.' using errcode = 'P0001';
  end if;
  if v_debitos <> v_creditos then
    raise exception 'El comprobante no cuadra: débitos % y créditos %.', v_debitos, v_creditos using errcode = 'P0001';
  end if;

  insert into public.periodos_contables (anio, mes)
  values (extract(year from p_fecha)::smallint, extract(month from p_fecha)::smallint)
  on conflict (anio, mes) do nothing;
  select * into v_periodo from public.periodos_contables
  where anio = extract(year from p_fecha) and mes = extract(month from p_fecha)
  for share;
  if v_periodo.estado = 'cerrado' then
    raise exception 'El mes de % de % ya está cerrado en contabilidad.', v_meses[v_periodo.mes], v_periodo.anio
      using errcode = 'P0001';
  end if;

  -- El bloqueo de la fila da consecutivos sin huecos ni repetidos.
  update public.tipos_comprobante set ultimo_numero = ultimo_numero + 1
  where codigo = p_tipo returning ultimo_numero into v_numero;
  if not found then
    raise exception 'El tipo de comprobante "%" no existe.', p_tipo using errcode = 'P0001';
  end if;

  insert into public.comprobantes (tipo, numero, fecha, periodo_id, descripcion, evento, origen_tabla, origen_id, reversa_de, client_uuid, creado_por)
  values (p_tipo, v_numero, p_fecha, v_periodo.id, trim(p_descripcion), p_evento, p_origen_tabla, p_origen_id, p_reversa_de, p_client_uuid, (select auth.uid()))
  returning id into v_id;

  insert into public.comprobante_lineas (comprobante_id, orden, cuenta_id, tercero_id, debito, credito, detalle)
  select v_id, e.orden, (e.linea ->> 'cuenta_id')::bigint, (e.linea ->> 'tercero_id')::bigint,
         round(coalesce((e.linea ->> 'debito')::numeric, 0), 2), round(coalesce((e.linea ->> 'credito')::numeric, 0), 2),
         nullif(trim(e.linea ->> 'detalle'), '')
  from jsonb_array_elements(p_lineas) with ordinality as e (linea, orden);

  return v_id;
end;
$$;

-- Comprobante vigente (ni reversado ni reversa) de un registro operativo.
create function privado.comprobante_vigente(p_tabla text, p_id bigint)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.comprobantes c
  where c.origen_tabla = p_tabla and c.origen_id = p_id and c.reversa_de is null
    and not exists (select 1 from public.comprobantes r where r.reversa_de = c.id)
  order by c.id desc limit 1;
$$;

-- Cuenta que le toca a una regla para un importe del hecho.
create function privado.resolver_cuenta(p_origen text, p_cuenta_id bigint, p_item jsonb)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cuenta bigint;
  v_nombre text;
  v_tesoreria bigint;
begin
  if p_origen = 'fija' then
    return p_cuenta_id;

  elsif p_origen = 'categoria' then
    select c.cuenta_id, c.nombre into v_cuenta, v_nombre
    from public.categorias_finanzas c where c.id = (p_item ->> 'categoria_id')::bigint;
    if not found then
      raise exception 'El registro no tiene categoría.' using errcode = 'P0001';
    end if;
    if v_cuenta is null then
      raise exception 'La categoría «%» no tiene cuenta contable asignada.', v_nombre using errcode = 'P0001';
    end if;
    return v_cuenta;

  elsif p_origen = 'tesoreria' then
    v_tesoreria := (p_item ->> 'cuenta_tesoreria_id')::bigint;
    if v_tesoreria is null and p_item ->> 'metodo_pago_id' is not null then
      select m.cuenta_tesoreria_id, m.nombre into v_tesoreria, v_nombre
      from public.metodos_pago m where m.id = (p_item ->> 'metodo_pago_id')::bigint;
      if v_tesoreria is null then
        raise exception 'El método de pago «%» no tiene caja o banco asignado.', v_nombre using errcode = 'P0001';
      end if;
    end if;
    if v_tesoreria is null then
      select a.cuenta_tesoreria_defecto_id into v_tesoreria from public.ajustes_contables a;
      if v_tesoreria is null then
        raise exception 'El registro no tiene método de pago y no hay una caja definida para ese caso.' using errcode = 'P0001';
      end if;
    end if;
    select t.cuenta_id into v_cuenta from public.cuentas_tesoreria t where t.id = v_tesoreria;
    return v_cuenta;

  elsif p_origen = 'producto_ingreso' then
    select p.cuenta_ingreso_id, p.nombre into v_cuenta, v_nombre
    from public.productos p where p.id = (p_item ->> 'producto_id')::bigint;
    if v_cuenta is null then
      raise exception 'El producto «%» no tiene cuenta de ingresos asignada.', coalesce(v_nombre, '?') using errcode = 'P0001';
    end if;
    return v_cuenta;
  end if;

  raise exception 'La regla tiene un origen de cuenta desconocido (%).', p_origen using errcode = 'P0001';
end;
$$;

-- -----------------------------------------------------------------------------
-- Contabilizar un hecho con la matriz. Idempotente por registro de origen.
-- p_importes: [{"clave": "total", "valor": 180000, "categoria_id": 4, "metodo_pago_id": 1}, …]
-- -----------------------------------------------------------------------------
create function privado.contabilizar(
  p_evento text,
  p_origen_tabla text,
  p_origen_id bigint,
  p_fecha date,
  p_descripcion text,
  p_importes jsonb,
  p_tercero_id bigint default null,
  p_client_uuid uuid default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_tipo text;
  v_regla public.reglas_contables;
  v_item jsonb;
  v_valor numeric;
  v_cuenta bigint;
  v_exige boolean;
  v_tercero bigint;
  v_lineas jsonb := '[]'::jsonb;
begin
  if p_origen_tabla is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_origen_tabla || ':' || p_origen_id, 0));
    v_id := privado.comprobante_vigente(p_origen_tabla, p_origen_id);
    if v_id is not null then
      return v_id;
    end if;
  end if;
  if p_client_uuid is not null then
    select c.id into v_id from public.comprobantes c where c.client_uuid = p_client_uuid;
    if found then
      return v_id;
    end if;
  end if;

  select e.tipo_comprobante into v_tipo from public.eventos_contables e where e.codigo = p_evento;
  if not found then
    raise exception 'El hecho contable "%" no existe.', p_evento using errcode = 'P0001';
  end if;

  for v_regla in select * from public.reglas_contables r where r.evento = p_evento and r.activo order by r.orden, r.id loop
    for v_item in select * from jsonb_array_elements(p_importes) loop
      continue when v_item ->> 'clave' is distinct from v_regla.importe;
      v_valor := round((v_item ->> 'valor')::numeric, 2);
      continue when v_valor is null or v_valor = 0;
      if v_valor < 0 then
        raise exception 'El valor a contabilizar no puede ser negativo.' using errcode = 'P0001';
      end if;

      v_cuenta := privado.resolver_cuenta(v_regla.origen_cuenta, v_regla.cuenta_id, v_item);
      select c.exige_tercero into v_exige from public.cuentas_contables c where c.id = v_cuenta;
      v_tercero := case when v_regla.con_tercero or v_exige
                        then coalesce((v_item ->> 'tercero_id')::bigint, p_tercero_id) end;

      v_lineas := v_lineas || jsonb_build_object(
        'cuenta_id', v_cuenta,
        'tercero_id', v_tercero,
        'debito', case v_regla.lado when 'debito' then v_valor else 0 end,
        'credito', case v_regla.lado when 'credito' then v_valor else 0 end,
        'detalle', v_item ->> 'detalle'
      );
    end loop;
  end loop;

  if jsonb_array_length(v_lineas) = 0 then
    raise exception 'La matriz de contabilización no tiene reglas activas para «%».', p_evento using errcode = 'P0001';
  end if;

  -- Varias líneas a la misma cuenta y tercero se juntan en una.
  select jsonb_agg(to_jsonb(g) order by g.primera) into v_lineas from (
    select l.cuenta_id, l.tercero_id, sum(l.debito) as debito, sum(l.credito) as credito,
           case when count(*) = 1 then max(l.detalle) end as detalle, min(l.n) as primera
    from (
      select (e.linea ->> 'cuenta_id')::bigint as cuenta_id, (e.linea ->> 'tercero_id')::bigint as tercero_id,
             (e.linea ->> 'debito')::numeric as debito, (e.linea ->> 'credito')::numeric as credito,
             e.linea ->> 'detalle' as detalle, e.n
      from jsonb_array_elements(v_lineas) with ordinality as e (linea, n)
    ) l
    group by l.cuenta_id, l.tercero_id, (l.debito > 0)
  ) g;

  return privado.asentar(v_tipo, p_fecha, p_descripcion, v_lineas, p_evento, p_origen_tabla, p_origen_id, null, p_client_uuid);
end;
$$;

-- Reversa: un comprobante nuevo con las mismas líneas al lado contrario.
create function privado.reversar(p_comprobante_id bigint, p_motivo text default null, p_fecha date default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_original public.comprobantes;
  v_lineas jsonb;
begin
  select * into v_original from public.comprobantes where id = p_comprobante_id for share;
  if not found then
    raise exception 'El comprobante no existe.' using errcode = 'P0001';
  end if;
  if v_original.reversa_de is not null then
    raise exception 'Una reversa no se reversa; registra un comprobante nuevo.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.comprobantes r where r.reversa_de = v_original.id) then
    raise exception 'Ese comprobante ya fue reversado.' using errcode = 'P0001';
  end if;

  select jsonb_agg(jsonb_build_object(
    'cuenta_id', l.cuenta_id, 'tercero_id', l.tercero_id,
    'debito', l.credito, 'credito', l.debito, 'detalle', l.detalle
  ) order by l.orden, l.id)
  into v_lineas from public.comprobante_lineas l where l.comprobante_id = v_original.id;

  return privado.asentar(
    v_original.tipo,
    coalesce(p_fecha, v_original.fecha),
    'Reversa de ' || v_original.tipo || '-' || v_original.numero
      || coalesce(': ' || nullif(trim(p_motivo), ''), '') || ' · ' || v_original.descripcion,
    v_lineas, v_original.evento, v_original.origen_tabla, v_original.origen_id, v_original.id, null
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- De registro operativo a hecho contable.
-- Devuelve null si el registro ya no existe o no hay nada que contabilizar.
-- -----------------------------------------------------------------------------
create function privado.armar_evento(p_evento text, p_tabla text, p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mov public.movimientos_financieros;
  v_pedido public.pedidos;
  v_venta public.evento_ventas;
  v_uso text;
  v_tercero bigint;
  v_producto bigint;
  v_cliente text;
  v_fecha date;
  v_importes jsonb;
  v_texto text;
begin
  if p_tabla = 'movimientos_financieros' then
    select * into v_mov from public.movimientos_financieros where id = p_id;
    if not found then
      return null;
    end if;
    select c.uso into v_uso from public.categorias_finanzas c where c.id = v_mov.categoria_id;

    if v_mov.tipo = 'ingreso' and v_mov.pedido_id is not null then
      select cl.tercero_id into v_tercero
      from public.pedidos p join public.clientes cl on cl.id = p.cliente_id where p.id = v_mov.pedido_id;
      return jsonb_build_object(
        'evento', 'cobro_pedido', 'fecha', v_mov.fecha, 'descripcion', v_mov.concepto, 'tercero_id', v_tercero,
        'importes', jsonb_build_array(jsonb_build_object('clave', 'total', 'valor', v_mov.valor, 'metodo_pago_id', v_mov.metodo_pago_id))
      );
    end if;
    if v_mov.tipo = 'ingreso' and v_uso = 'cobro_pedido' then
      raise exception 'Este ingreso es el pago de un cliente pero no tiene pedido. Asígnale el pedido o bórralo.'
        using errcode = 'P0001';
    end if;
    return jsonb_build_object(
      'evento', v_mov.tipo, 'fecha', v_mov.fecha, 'descripcion', v_mov.concepto, 'tercero_id', null,
      'importes', jsonb_build_array(jsonb_build_object(
        'clave', 'total', 'valor', v_mov.valor, 'categoria_id', v_mov.categoria_id, 'metodo_pago_id', v_mov.metodo_pago_id))
    );

  elsif p_tabla = 'pedidos' then
    select p.* into v_pedido
    from public.pedidos p join public.estados_pedido e on e.codigo = p.estado and e.descuenta_inventario
    where p.id = p_id;
    if not found or v_pedido.total = 0 then
      return null;
    end if;
    if v_pedido.precio_pendiente then
      raise exception 'El pedido #% tiene productos sin precio. Ponles precio para poder contabilizar la venta.', p_id
        using errcode = 'P0001';
    end if;
    select cl.tercero_id, cl.nombre into v_tercero, v_cliente from public.clientes cl where cl.id = v_pedido.cliente_id;
    select (h.creado_en at time zone 'America/Bogota')::date into v_fecha
    from public.pedido_historial h
    where h.pedido_id = p_id and h.estado_nuevo = v_pedido.estado
    order by h.id desc limit 1;

    select jsonb_agg(jsonb_build_object(
      'clave', 'venta', 'valor', l.subtotal, 'producto_id', pr.producto_id,
      'detalle', l.cantidad || ' × ' || prod.nombre
    ) order by l.id)
    into v_importes
    from public.pedido_lineas l
    join public.presentaciones pr on pr.id = l.presentacion_id
    join public.productos prod on prod.id = pr.producto_id
    where l.pedido_id = p_id;

    return jsonb_build_object(
      'evento', 'venta_pedido', 'fecha', coalesce(v_fecha, privado.hoy_bogota()),
      'descripcion', 'Venta del pedido #' || p_id || ' · ' || v_cliente, 'tercero_id', v_tercero,
      'importes', coalesce(v_importes, '[]'::jsonb)
        || jsonb_build_object('clave', 'total', 'valor', v_pedido.total)
    );

  elsif p_tabla = 'evento_ventas' then
    select * into v_venta from public.evento_ventas where id = p_id;
    if not found or v_venta.total = 0 then
      return null;
    end if;
    select v_venta.cantidad || ' × ' || prod.nombre, pr.producto_id into v_texto, v_producto
    from public.presentaciones pr join public.productos prod on prod.id = pr.producto_id
    where pr.id = v_venta.presentacion_id;
    return jsonb_build_object(
      'evento', 'venta_feria', 'fecha', (v_venta.vendido_en at time zone 'America/Bogota')::date,
      'descripcion', 'Venta en feria #' || v_venta.evento_id || ' · ' || v_texto, 'tercero_id', null,
      'importes', jsonb_build_array(jsonb_build_object(
        'clave', 'total', 'valor', v_venta.total, 'metodo_pago_id', v_venta.metodo_pago_id,
        'producto_id', v_producto, 'detalle', v_texto))
    );
  end if;

  raise exception 'No sé contabilizar registros de "%".', p_tabla using errcode = 'P0001';
end;
$$;

-- -----------------------------------------------------------------------------
-- Cola contable
-- -----------------------------------------------------------------------------
-- Procesa un elemento. Cualquier problema queda escrito como motivo; nunca
-- interrumpe a quien está registrando la operación.
create function privado.procesar_cola_item(p_id bigint)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.cola_contable;
  v_hecho jsonb;
  v_comprobante bigint;
  v_inicio date;
  v_motivo text;
begin
  select * into v_item from public.cola_contable where id = p_id for update;
  if not found or v_item.estado not in ('pendiente', 'error') then
    return coalesce(v_item.estado, 'omitido');
  end if;

  begin
    if v_item.accion = 'reversar' then
      v_comprobante := privado.comprobante_vigente(v_item.origen_tabla, v_item.origen_id);
      if v_comprobante is null then
        update public.cola_contable set estado = 'omitido', motivo = 'No había comprobante que reversar.', procesado_en = now()
        where id = p_id;
        return 'omitido';
      end if;
      v_comprobante := privado.reversar(v_comprobante, 'el registro cambió o se anuló');
    else
      v_hecho := privado.armar_evento(v_item.evento, v_item.origen_tabla, v_item.origen_id);
      if v_hecho is null then
        update public.cola_contable set estado = 'omitido', motivo = 'El registro ya no existe o no tiene valor.', procesado_en = now()
        where id = p_id;
        return 'omitido';
      end if;
      select a.fecha_inicio_contable into v_inicio from public.ajustes_contables a;
      if (v_hecho ->> 'fecha')::date < v_inicio then
        update public.cola_contable set estado = 'omitido', motivo = 'Es anterior al inicio de la contabilidad.', procesado_en = now()
        where id = p_id;
        return 'omitido';
      end if;
      v_comprobante := privado.contabilizar(
        v_hecho ->> 'evento', v_item.origen_tabla, v_item.origen_id, (v_hecho ->> 'fecha')::date,
        v_hecho ->> 'descripcion', v_hecho -> 'importes', (v_hecho ->> 'tercero_id')::bigint
      );
    end if;

    update public.cola_contable
    set estado = 'contabilizado', motivo = null, comprobante_id = v_comprobante, procesado_en = now()
    where id = p_id;
    return 'contabilizado';
  exception when others then
    get stacked diagnostics v_motivo = message_text;
    update public.cola_contable set estado = 'error', motivo = v_motivo, procesado_en = now() where id = p_id;
    return 'error';
  end;
end;
$$;

create function privado.encolar_contable(p_evento text, p_tabla text, p_id bigint, p_accion text, p_resumen text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  -- Lo que estaba pendiente para este registro ya no aplica: manda el cambio más reciente.
  update public.cola_contable
  set estado = 'omitido', motivo = 'Reemplazado por un cambio posterior.', procesado_en = now()
  where origen_tabla = p_tabla and origen_id = p_id and estado in ('pendiente', 'error');

  if p_accion = 'reversar' and privado.comprobante_vigente(p_tabla, p_id) is null then
    return;
  end if;

  insert into public.cola_contable (evento, origen_tabla, origen_id, accion, resumen)
  values (p_evento, p_tabla, p_id, p_accion, p_resumen)
  returning id into v_id;
  perform privado.procesar_cola_item(v_id);
end;
$$;

-- Un registro cuyo comprobante está en un mes cerrado no se cambia ni se borra.
create function privado.exigir_periodo_abierto(p_tabla text, p_id bigint)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_periodo public.periodos_contables;
begin
  select p.* into v_periodo
  from public.comprobantes c join public.periodos_contables p on p.id = c.periodo_id
  where c.id = privado.comprobante_vigente(p_tabla, p_id);
  if found and v_periodo.estado = 'cerrado' then
    raise exception 'Este registro ya está en un mes cerrado en contabilidad (%/%). Pide a quien lleva la contabilidad que lo corrija con una nota.',
      lpad(v_periodo.mes::text, 2, '0'), v_periodo.anio using errcode = 'P0001';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Disparadores sobre la operación
-- -----------------------------------------------------------------------------
-- Ingresos y gastos.
create function privado.cont_movimiento_financiero()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (new.fecha, new.tipo, new.categoria_id, new.valor, new.metodo_pago_id, new.pedido_id)
         is not distinct from (old.fecha, old.tipo, old.categoria_id, old.valor, old.metodo_pago_id, old.pedido_id) then
    return null;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    perform privado.exigir_periodo_abierto('movimientos_financieros', old.id);
    perform privado.encolar_contable(
      case when old.tipo = 'gasto' then 'gasto' when old.pedido_id is not null then 'cobro_pedido' else 'ingreso' end,
      'movimientos_financieros', old.id, 'reversar', old.concepto);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform privado.encolar_contable(
      case when new.tipo = 'gasto' then 'gasto' when new.pedido_id is not null then 'cobro_pedido' else 'ingreso' end,
      'movimientos_financieros', new.id, 'contabilizar', new.concepto);
  end if;
  return null;
end;
$$;

create trigger zz_contabilidad after insert or update or delete on public.movimientos_financieros
for each row execute function privado.cont_movimiento_financiero();

-- Pedidos: la venta se reconoce al entregar (estado que descuenta inventario).
create function privado.cont_pedido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_antes boolean;
  v_despues boolean := false;
begin
  select descuenta_inventario into v_antes from public.estados_pedido where codigo = old.estado;
  if tg_op = 'UPDATE' then
    select descuenta_inventario into v_despues from public.estados_pedido where codigo = new.estado;
  end if;

  if coalesce(v_antes, false) and not coalesce(v_despues, false) then
    perform privado.exigir_periodo_abierto('pedidos', old.id);
    perform privado.encolar_contable('venta_pedido', 'pedidos', old.id, 'reversar', 'Pedido #' || old.id);
  elsif coalesce(v_despues, false) and not coalesce(v_antes, false) then
    perform privado.encolar_contable('venta_pedido', 'pedidos', new.id, 'contabilizar', 'Pedido #' || new.id);
  end if;
  return null;
end;
$$;

-- "zz_" para que corra después de los disparadores que escriben el historial.
create trigger zz_contabilidad after update of estado or delete on public.pedidos
for each row execute function privado.cont_pedido();

-- Ventas de feria.
create function privado.cont_evento_venta()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (new.cantidad, new.precio_unitario, new.metodo_pago_id, new.presentacion_id, new.vendido_en)
         is not distinct from (old.cantidad, old.precio_unitario, old.metodo_pago_id, old.presentacion_id, old.vendido_en) then
    return null;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    perform privado.exigir_periodo_abierto('evento_ventas', old.id);
    perform privado.encolar_contable('venta_feria', 'evento_ventas', old.id, 'reversar', 'Venta en feria #' || old.evento_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform privado.encolar_contable('venta_feria', 'evento_ventas', new.id, 'contabilizar', 'Venta en feria #' || new.evento_id);
  end if;
  return null;
end;
$$;

create trigger zz_contabilidad after insert or update or delete on public.evento_ventas
for each row execute function privado.cont_evento_venta();

-- Categorías que no se registran a mano o que exigen pedido.
create function privado.validar_uso_categoria()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uso text;
begin
  -- Cambios que hace la propia base (p. ej. al borrar un pedido) no se validan.
  if pg_trigger_depth() > 1 or new.categoria_id is null or new.tipo <> 'ingreso' then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.categoria_id = old.categoria_id and new.pedido_id is not distinct from old.pedido_id then
    return new;
  end if;

  select uso into v_uso from public.categorias_finanzas where id = new.categoria_id;
  if v_uso = 'venta_feria' then
    raise exception 'Las ventas de ferias se registran desde la feria y ya se suman solas; no las anotes aquí.'
      using errcode = 'P0001';
  end if;
  if v_uso = 'cobro_pedido' and new.pedido_id is null then
    raise exception 'Elige el pedido que te están pagando. Si la venta no tiene pedido, créalo primero en Pedidos.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger validar_uso_categoria before insert or update on public.movimientos_financieros
for each row execute function privado.validar_uso_categoria();

-- -----------------------------------------------------------------------------
-- Operaciones de contabilidad (con permiso verificado adentro)
-- -----------------------------------------------------------------------------
create function privado.exigir_edicion_contable()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not privado.tiene_permiso('contabilidad') then
    raise exception 'No tienes permiso para cambiar la contabilidad.' using errcode = '42501';
  end if;
end;
$$;

create function privado.procesar_cola()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_ok integer := 0;
  v_error integer := 0;
  v_resultado text;
begin
  perform privado.exigir_edicion_contable();
  for v_id in select id from public.cola_contable where estado in ('pendiente', 'error') order by id loop
    v_resultado := privado.procesar_cola_item(v_id);
    if v_resultado = 'contabilizado' then
      v_ok := v_ok + 1;
    elsif v_resultado = 'error' then
      v_error := v_error + 1;
    end if;
  end loop;
  return jsonb_build_object('contabilizados', v_ok, 'con_error', v_error);
end;
$$;

-- Asiento hecho a mano: nota contable (NC) o apertura (AP).
create function privado.nota_contable(p_tipo text, p_fecha date, p_descripcion text, p_lineas jsonb, p_client_uuid uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform privado.exigir_edicion_contable();
  if p_tipo not in ('NC', 'AP') then
    raise exception 'A mano solo se registran notas contables y la apertura.' using errcode = 'P0001';
  end if;
  if p_fecha > privado.hoy_bogota() then
    raise exception 'La fecha no puede ser futura.' using errcode = 'P0001';
  end if;
  if p_fecha < (select fecha_inicio_contable from public.ajustes_contables) then
    raise exception 'La fecha es anterior al inicio de la contabilidad.' using errcode = 'P0001';
  end if;
  if p_client_uuid is not null then
    select c.id into v_id from public.comprobantes c where c.client_uuid = p_client_uuid;
    if found then
      return v_id;
    end if;
  end if;
  return privado.asentar(p_tipo, p_fecha, p_descripcion, p_lineas, null, null, null, null, p_client_uuid);
end;
$$;

create function privado.aporte_capital(
  p_tercero_id bigint, p_valor numeric, p_cuenta_tesoreria_id bigint, p_fecha date, p_descripcion text, p_client_uuid uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_socio text;
begin
  perform privado.exigir_edicion_contable();
  if p_valor is null or p_valor <= 0 then
    raise exception 'Escribe el valor del aporte.' using errcode = 'P0001';
  end if;
  if p_fecha > privado.hoy_bogota() then
    raise exception 'La fecha no puede ser futura.' using errcode = 'P0001';
  end if;
  if p_fecha < (select fecha_inicio_contable from public.ajustes_contables) then
    raise exception 'La fecha es anterior al inicio de la contabilidad.' using errcode = 'P0001';
  end if;
  select t.nombre into v_socio from public.terceros t where t.id = p_tercero_id;
  if not found then
    raise exception 'Elige el socio que hace el aporte.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.cuentas_tesoreria where id = p_cuenta_tesoreria_id and activo) then
    raise exception 'Elige a qué caja o banco entró el aporte.' using errcode = 'P0001';
  end if;
  update public.terceros set es_socio = true where id = p_tercero_id and not es_socio;

  return privado.contabilizar(
    'aporte_capital', null, null, p_fecha,
    coalesce(nullif(trim(p_descripcion), ''), 'Aporte de capital de ' || v_socio),
    jsonb_build_array(jsonb_build_object('clave', 'total', 'valor', p_valor, 'cuenta_tesoreria_id', p_cuenta_tesoreria_id)),
    p_tercero_id, p_client_uuid
  );
end;
$$;

-- Solo se reversan a mano los asientos hechos a mano; los que salen de la
-- operación se corrigen cambiando o borrando el registro que los originó.
create function privado.reversar_manual(p_comprobante_id bigint, p_motivo text, p_fecha date)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_origen text;
begin
  perform privado.exigir_edicion_contable();
  if length(trim(coalesce(p_motivo, ''))) = 0 then
    raise exception 'Escribe por qué se reversa.' using errcode = 'P0001';
  end if;
  if p_fecha > privado.hoy_bogota() then
    raise exception 'La fecha no puede ser futura.' using errcode = 'P0001';
  end if;
  select c.origen_tabla into v_origen from public.comprobantes c where c.id = p_comprobante_id;
  if v_origen is not null then
    raise exception 'Este comprobante salió de la operación. Corrige o borra el registro que lo originó y se reversa solo.'
      using errcode = 'P0001';
  end if;
  return privado.reversar(p_comprobante_id, p_motivo, p_fecha);
end;
$$;

create function privado.cambiar_periodo(p_anio integer, p_mes integer, p_cerrar boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_periodo public.periodos_contables;
begin
  if p_cerrar then
    perform privado.exigir_edicion_contable();
  elsif not privado.es_admin() then
    raise exception 'Solo la administración puede reabrir un mes.' using errcode = '42501';
  end if;

  select * into v_periodo from public.periodos_contables where anio = p_anio and mes = p_mes for update;
  if not found then
    raise exception 'Ese mes no tiene movimientos.' using errcode = 'P0001';
  end if;

  if p_cerrar then
    if v_periodo.estado = 'cerrado' then
      return;
    end if;
    if exists (select 1 from public.cola_contable where estado in ('pendiente', 'error')) then
      raise exception 'Hay registros por contabilizar. Resuélvelos antes de cerrar el mes.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.periodos_contables
               where estado = 'abierto' and (anio, mes) < (p_anio, p_mes)) then
      raise exception 'Cierra primero los meses anteriores.' using errcode = 'P0001';
    end if;
    update public.periodos_contables
    set estado = 'cerrado', cerrado_en = now(), cerrado_por = (select auth.uid()) where id = v_periodo.id;
  else
    if exists (select 1 from public.periodos_contables
               where estado = 'cerrado' and (anio, mes) > (p_anio, p_mes)) then
      raise exception 'Reabre primero los meses posteriores.' using errcode = 'P0001';
    end if;
    update public.periodos_contables set estado = 'abierto', cerrado_en = null, cerrado_por = null where id = v_periodo.id;
  end if;
end;
$$;

-- Asignar la cuenta de una categoría o de un producto, o la caja/banco de un
-- método de pago, y volver a intentar lo que estaba por contabilizar.
create function privado.asignar_cuenta(p_que text, p_id bigint, p_destino bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  if p_que in ('categoria', 'producto') and p_destino is not null
     and not exists (select 1 from public.cuentas_contables where id = p_destino and activo and acepta_movimiento) then
    raise exception 'Elige una cuenta activa que reciba movimientos.' using errcode = 'P0001';
  end if;

  if p_que = 'categoria' then
    update public.categorias_finanzas set cuenta_id = p_destino where id = p_id;
  elsif p_que = 'producto' then
    update public.productos set cuenta_ingreso_id = p_destino where id = p_id;
  elsif p_que = 'metodo_pago' then
    update public.metodos_pago set cuenta_tesoreria_id = p_destino where id = p_id;
  else
    raise exception 'No sé asignar cuentas a "%".', p_que using errcode = 'P0001';
  end if;
  if not found then
    raise exception 'No se encontró el registro.' using errcode = 'P0001';
  end if;
  return privado.procesar_cola();
end;
$$;

-- Lo que la matriz necesita saber de la operación, para quien lleva la contabilidad.
create function privado.mapa_contable()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'categorias', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'nombre', c.nombre, 'tipo', c.tipo, 'uso', c.uso, 'activo', c.activo, 'cuenta_id', c.cuenta_id
      ) order by c.tipo, c.nombre), '[]'::jsonb) from public.categorias_finanzas c),
    'metodos_pago', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'nombre', m.nombre, 'activo', m.activo, 'cuenta_tesoreria_id', m.cuenta_tesoreria_id
      ) order by m.orden, m.nombre), '[]'::jsonb) from public.metodos_pago m),
    'productos', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'nombre', p.nombre, 'activo', p.activo, 'cuenta_id', p.cuenta_ingreso_id
      ) order by p.nombre), '[]'::jsonb) from public.productos p)
  );
end;
$$;

-- Reiniciar la contabilidad mientras está en práctica: borra los comprobantes
-- de ensayo y vuelve a contabilizar la operación desde la fecha indicada.
-- Con p_oficial = true queda oficial y ya no se puede reiniciar.
create function privado.reiniciar_contabilidad(p_fecha date, p_oficial boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado text;
  v_fila record;
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración puede reiniciar la contabilidad.' using errcode = '42501';
  end if;
  if p_fecha is null then
    raise exception 'Elige la fecha de inicio.' using errcode = 'P0001';
  end if;
  select estado into v_estado from public.ajustes_contables for update;
  if v_estado = 'oficial' then
    raise exception 'La contabilidad ya es oficial; no se puede reiniciar.' using errcode = 'P0001';
  end if;

  truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
  delete from public.periodos_contables;
  update public.tipos_comprobante set ultimo_numero = 0;

  perform set_config('monet.contabilidad_interna', '1', true);
  update public.ajustes_contables
  set fecha_inicio_contable = p_fecha, estado = case when p_oficial then 'oficial' else 'practica' end;
  perform set_config('monet.contabilidad_interna', '', true);

  -- En orden de fecha, para que los consecutivos sigan el calendario.
  for v_fila in
    select * from (
      select m.fecha, 1 as prioridad, m.id,
             case when m.tipo = 'gasto' then 'gasto' when m.pedido_id is not null then 'cobro_pedido' else 'ingreso' end as evento,
             'movimientos_financieros' as tabla, m.concepto as resumen
      from public.movimientos_financieros m where m.fecha >= p_fecha
      union all
      select coalesce((
               select (h.creado_en at time zone 'America/Bogota')::date from public.pedido_historial h
               where h.pedido_id = p.id and h.estado_nuevo = p.estado order by h.id desc limit 1), p_fecha),
             0, p.id, 'venta_pedido', 'pedidos', 'Pedido #' || p.id
      from public.pedidos p join public.estados_pedido e on e.codigo = p.estado and e.descuenta_inventario
      union all
      select (v.vendido_en at time zone 'America/Bogota')::date, 0, v.id, 'venta_feria', 'evento_ventas',
             'Venta en feria #' || v.evento_id
      from public.evento_ventas v where (v.vendido_en at time zone 'America/Bogota')::date >= p_fecha
    ) hechos
    where hechos.fecha >= p_fecha
    order by hechos.fecha, hechos.prioridad, hechos.id
  loop
    perform privado.encolar_contable(v_fila.evento, v_fila.tabla, v_fila.id, 'contabilizar', v_fila.resumen);
  end loop;

  return jsonb_build_object(
    'contabilizados', (select count(*) from public.cola_contable where estado = 'contabilizado'),
    'con_error', (select count(*) from public.cola_contable where estado = 'error')
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Funciones expuestas (SECURITY INVOKER; el permiso se verifica adentro)
-- -----------------------------------------------------------------------------
create function public.procesar_cola_contable()
returns jsonb language sql security invoker set search_path = ''
as $$ select privado.procesar_cola(); $$;

create function public.registrar_nota_contable(
  p_tipo text, p_fecha date, p_descripcion text, p_lineas jsonb, p_client_uuid uuid default null
)
returns bigint language sql security invoker set search_path = ''
as $$ select privado.nota_contable(p_tipo, p_fecha, p_descripcion, p_lineas, p_client_uuid); $$;

create function public.registrar_aporte_capital(
  p_tercero_id bigint, p_valor numeric, p_cuenta_tesoreria_id bigint, p_fecha date,
  p_descripcion text default null, p_client_uuid uuid default null
)
returns bigint language sql security invoker set search_path = ''
as $$ select privado.aporte_capital(p_tercero_id, p_valor, p_cuenta_tesoreria_id, p_fecha, p_descripcion, p_client_uuid); $$;

create function public.reversar_comprobante(p_comprobante_id bigint, p_motivo text, p_fecha date default null)
returns bigint language sql security invoker set search_path = ''
as $$ select privado.reversar_manual(p_comprobante_id, p_motivo, p_fecha); $$;

create function public.cerrar_periodo(p_anio integer, p_mes integer)
returns void language sql security invoker set search_path = ''
as $$ select privado.cambiar_periodo(p_anio, p_mes, true); $$;

create function public.reabrir_periodo(p_anio integer, p_mes integer)
returns void language sql security invoker set search_path = ''
as $$ select privado.cambiar_periodo(p_anio, p_mes, false); $$;

create function public.asignar_cuenta_contable(p_que text, p_id bigint, p_destino bigint)
returns jsonb language sql security invoker set search_path = ''
as $$ select privado.asignar_cuenta(p_que, p_id, p_destino); $$;

create function public.mapa_contable()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select privado.mapa_contable(); $$;

create function public.reiniciar_contabilidad(p_fecha date, p_oficial boolean default false)
returns jsonb language sql security invoker set search_path = ''
as $$ select privado.reiniciar_contabilidad(p_fecha, p_oficial); $$;

-- Cargar o actualizar el catálogo de cuentas en una sola operación.
-- p_cuentas: [{"codigo": "110505", "nombre": "Caja general", "naturaleza": "debito"?,
--              "acepta_movimiento": true?, "exige_tercero": false?}, …]
-- Si algo deja a la matriz sin cuenta, la carga completa se rechaza.
create function public.importar_catalogo(p_cuentas jsonb, p_desactivar_faltantes boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fila record;
  v_creadas integer := 0;
  v_actualizadas integer := 0;
  v_desactivadas integer := 0;
  v_existe boolean;
begin
  if not privado.tiene_permiso('contabilidad') then
    raise exception 'No tienes permiso para cambiar el catálogo de cuentas.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_cuentas) <> 'array' or jsonb_array_length(p_cuentas) = 0 then
    raise exception 'El archivo no trae cuentas.' using errcode = 'P0001';
  end if;

  select c.codigo into v_fila from jsonb_to_recordset(p_cuentas) as c (codigo text, nombre text)
  where coalesce(c.codigo, '') !~ '^[1-9][0-9]*$' or length(trim(coalesce(c.nombre, ''))) = 0 limit 1;
  if found then
    raise exception 'La cuenta "%" no sirve: el código debe ser un número y el nombre no puede estar vacío.',
      coalesce(v_fila.codigo, '') using errcode = 'P0001';
  end if;
  select c.codigo into v_fila from jsonb_to_recordset(p_cuentas) as c (codigo text)
  group by c.codigo having count(*) > 1 limit 1;
  if found then
    raise exception 'La cuenta % está repetida en el archivo.', v_fila.codigo using errcode = 'P0001';
  end if;

  -- De las más cortas a las más largas, para que cada una encuentre a su agrupadora.
  for v_fila in
    select c.codigo, trim(c.nombre) as nombre, c.naturaleza, c.exige_tercero
    from jsonb_to_recordset(p_cuentas) as c (codigo text, nombre text, naturaleza text, exige_tercero boolean)
    order by length(c.codigo), c.codigo
  loop
    select exists (select 1 from public.cuentas_contables where codigo = v_fila.codigo) into v_existe;
    insert into public.cuentas_contables as cc (codigo, nombre, naturaleza, exige_tercero, cuenta_padre_id)
    values (
      v_fila.codigo, v_fila.nombre,
      coalesce(v_fila.naturaleza, case when substr(v_fila.codigo, 1, 1) in ('2', '3', '4') then 'credito' else 'debito' end),
      coalesce(v_fila.exige_tercero, false),
      (select p.id from public.cuentas_contables p
       where v_fila.codigo like p.codigo || '%' and p.codigo <> v_fila.codigo
       order by length(p.codigo) desc limit 1)
    )
    on conflict (codigo) do update
    set nombre = excluded.nombre,
        naturaleza = coalesce(v_fila.naturaleza, cc.naturaleza),
        exige_tercero = coalesce(v_fila.exige_tercero, cc.exige_tercero),
        cuenta_padre_id = excluded.cuenta_padre_id,
        activo = true;
    if v_existe then
      v_actualizadas := v_actualizadas + 1;
    else
      v_creadas := v_creadas + 1;
    end if;
  end loop;

  if p_desactivar_faltantes then
    update public.cuentas_contables c set activo = false
    where c.activo and not exists (
      select 1 from jsonb_to_recordset(p_cuentas) as n (codigo text) where n.codigo = c.codigo
    );
    get diagnostics v_desactivadas = row_count;
  end if;

  -- Solo reciben movimientos las cuentas que no agrupan a otras (salvo que el archivo diga otra cosa).
  update public.cuentas_contables c
  set acepta_movimiento = coalesce(
    (select n.acepta_movimiento from jsonb_to_recordset(p_cuentas) as n (codigo text, acepta_movimiento boolean)
     where n.codigo = c.codigo),
    not exists (select 1 from public.cuentas_contables h where h.cuenta_padre_id = c.id and h.activo)
  )
  where c.activo
    and c.acepta_movimiento is distinct from coalesce(
      (select n.acepta_movimiento from jsonb_to_recordset(p_cuentas) as n (codigo text, acepta_movimiento boolean)
       where n.codigo = c.codigo),
      not exists (select 1 from public.cuentas_contables h where h.cuenta_padre_id = c.id and h.activo)
    );

  return jsonb_build_object('creadas', v_creadas, 'actualizadas', v_actualizadas, 'desactivadas', v_desactivadas);
end;
$$;

-- Balance de prueba: saldo anterior, movimiento del rango y saldo final por
-- cuenta. Los saldos van con signo débito (positivo = saldo débito).
create function public.informe_balance_prueba(p_desde date, p_hasta date)
returns table (
  cuenta_id bigint, codigo text, nombre text, clase smallint, naturaleza text,
  saldo_inicial numeric, debitos numeric, creditos numeric, saldo_final numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select c.id, c.codigo, c.nombre, c.clase, c.naturaleza,
         coalesce(sum(l.debito - l.credito) filter (where k.fecha < p_desde), 0),
         coalesce(sum(l.debito) filter (where k.fecha >= p_desde), 0),
         coalesce(sum(l.credito) filter (where k.fecha >= p_desde), 0),
         coalesce(sum(l.debito - l.credito), 0)
  from public.cuentas_contables c
  join public.comprobante_lineas l on l.cuenta_id = c.id
  join public.comprobantes k on k.id = l.comprobante_id
  where k.fecha <= p_hasta
  group by c.id
  order by c.codigo;
$$;

-- Auxiliar por cuenta, por tercero o por ambos, con saldo acumulado.
-- La primera fila (sin comprobante) es el saldo anterior al rango.
create function public.informe_auxiliar(
  p_desde date, p_hasta date, p_cuenta_id bigint default null, p_tercero_id bigint default null
)
returns table (
  fecha date, comprobante_id bigint, comprobante text, descripcion text,
  cuenta text, tercero text, debito numeric, credito numeric, saldo numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_anterior numeric;
begin
  if p_cuenta_id is null and p_tercero_id is null then
    raise exception 'Elige una cuenta o un tercero.' using errcode = 'P0001';
  end if;

  select coalesce(sum(l.debito - l.credito), 0) into v_anterior
  from public.comprobante_lineas l join public.comprobantes k on k.id = l.comprobante_id
  where k.fecha < p_desde
    and (p_cuenta_id is null or l.cuenta_id = p_cuenta_id)
    and (p_tercero_id is null or l.tercero_id = p_tercero_id);

  return query
  select x.fecha, x.comprobante_id, x.comprobante, x.descripcion, x.cuenta, x.tercero, x.debito, x.credito, x.saldo
  from (
    select 0 as grupo, null::date as fecha, null::bigint as comprobante_id, null::text as comprobante,
           'Saldo anterior'::text as descripcion, null::text as cuenta, null::text as tercero,
           null::numeric as debito, null::numeric as credito, v_anterior as saldo, 0::bigint as linea_id
    union all
    select 1, k.fecha, k.id, k.tipo || '-' || k.numero, k.descripcion,
           c.codigo || ' ' || c.nombre, t.nombre, l.debito, l.credito,
           v_anterior + sum(l.debito - l.credito) over (order by k.fecha, k.id, l.id), l.id
    from public.comprobante_lineas l
    join public.comprobantes k on k.id = l.comprobante_id
    join public.cuentas_contables c on c.id = l.cuenta_id
    left join public.terceros t on t.id = l.tercero_id
    where k.fecha between p_desde and p_hasta
      and (p_cuenta_id is null or l.cuenta_id = p_cuenta_id)
      and (p_tercero_id is null or l.tercero_id = p_tercero_id)
  ) x
  order by x.grupo, x.fecha, x.comprobante_id, x.linea_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function
  privado.ve_contabilidad(), privado.procesar_cola(), privado.nota_contable(text, date, text, jsonb, uuid),
  privado.aporte_capital(bigint, numeric, bigint, date, text, uuid), privado.reversar_manual(bigint, text, date),
  privado.cambiar_periodo(integer, integer, boolean), privado.asignar_cuenta(text, bigint, bigint),
  privado.mapa_contable(), privado.reiniciar_contabilidad(date, boolean)
to authenticated, service_role;

revoke all on function
  public.procesar_cola_contable(), public.registrar_nota_contable(text, date, text, jsonb, uuid),
  public.registrar_aporte_capital(bigint, numeric, bigint, date, text, uuid),
  public.reversar_comprobante(bigint, text, date), public.cerrar_periodo(integer, integer),
  public.reabrir_periodo(integer, integer), public.asignar_cuenta_contable(text, bigint, bigint),
  public.mapa_contable(), public.reiniciar_contabilidad(date, boolean),
  public.importar_catalogo(jsonb, boolean), public.informe_balance_prueba(date, date),
  public.informe_auxiliar(date, date, bigint, bigint)
from public, anon;
grant execute on function
  public.procesar_cola_contable(), public.registrar_nota_contable(text, date, text, jsonb, uuid),
  public.registrar_aporte_capital(bigint, numeric, bigint, date, text, uuid),
  public.reversar_comprobante(bigint, text, date), public.cerrar_periodo(integer, integer),
  public.reabrir_periodo(integer, integer), public.asignar_cuenta_contable(text, bigint, bigint),
  public.mapa_contable(), public.reiniciar_contabilidad(date, boolean),
  public.importar_catalogo(jsonb, boolean), public.informe_balance_prueba(date, date),
  public.informe_auxiliar(date, date, bigint, bigint)
to authenticated;

revoke all on
  public.cuentas_contables, public.terceros, public.cuentas_tesoreria, public.ajustes_contables,
  public.periodos_contables, public.tipos_comprobante, public.eventos_contables, public.comprobantes,
  public.comprobante_lineas, public.reglas_contables, public.cola_contable
from anon, authenticated;
grant all on
  public.cuentas_contables, public.terceros, public.cuentas_tesoreria, public.ajustes_contables,
  public.periodos_contables, public.tipos_comprobante, public.eventos_contables, public.comprobantes,
  public.comprobante_lineas, public.reglas_contables, public.cola_contable
to service_role;

-- Los libros solo se leen. Lo demás se edita con permiso de contabilidad.
grant select on
  public.periodos_contables, public.tipos_comprobante, public.eventos_contables, public.comprobantes,
  public.comprobante_lineas, public.cola_contable
to authenticated;
grant select, insert, update, delete on public.cuentas_contables, public.reglas_contables to authenticated;
grant select, insert, update on public.terceros, public.cuentas_tesoreria to authenticated;
grant select, update on public.ajustes_contables to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.cuentas_contables enable row level security;
alter table public.terceros enable row level security;
alter table public.cuentas_tesoreria enable row level security;
alter table public.ajustes_contables enable row level security;
alter table public.periodos_contables enable row level security;
alter table public.tipos_comprobante enable row level security;
alter table public.eventos_contables enable row level security;
alter table public.comprobantes enable row level security;
alter table public.comprobante_lineas enable row level security;
alter table public.reglas_contables enable row level security;
alter table public.cola_contable enable row level security;

create policy "cuentas_contables: ver" on public.cuentas_contables for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "cuentas_contables: crear" on public.cuentas_contables for insert to authenticated
  with check ((select privado.tiene_permiso('contabilidad')));
create policy "cuentas_contables: editar" on public.cuentas_contables for update to authenticated
  using ((select privado.tiene_permiso('contabilidad'))) with check ((select privado.tiene_permiso('contabilidad')));
create policy "cuentas_contables: borrar" on public.cuentas_contables for delete to authenticated
  using ((select privado.tiene_permiso('contabilidad')));

-- Terceros: los ve quien lleva la contabilidad y quien atiende pedidos.
create policy "terceros: ver" on public.terceros for select to authenticated
  using ((select privado.ve_contabilidad()) or (select privado.tiene_permiso('pedidos')));
create policy "terceros: crear" on public.terceros for insert to authenticated
  with check ((select privado.tiene_permiso('contabilidad')));
create policy "terceros: editar" on public.terceros for update to authenticated
  using ((select privado.tiene_permiso('contabilidad'))) with check ((select privado.tiene_permiso('contabilidad')));

create policy "cuentas_tesoreria: ver" on public.cuentas_tesoreria for select to authenticated
  using ((select privado.ve_contabilidad()) or (select privado.es_personal()));
create policy "cuentas_tesoreria: crear" on public.cuentas_tesoreria for insert to authenticated
  with check ((select privado.tiene_permiso('contabilidad')));
create policy "cuentas_tesoreria: editar" on public.cuentas_tesoreria for update to authenticated
  using ((select privado.tiene_permiso('contabilidad'))) with check ((select privado.tiene_permiso('contabilidad')));

create policy "ajustes_contables: ver" on public.ajustes_contables for select to authenticated
  using ((select privado.ve_contabilidad()) or (select privado.es_personal()));
create policy "ajustes_contables: editar" on public.ajustes_contables for update to authenticated
  using ((select privado.tiene_permiso('contabilidad'))) with check ((select privado.tiene_permiso('contabilidad')));

create policy "periodos_contables: ver" on public.periodos_contables for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "tipos_comprobante: ver" on public.tipos_comprobante for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "eventos_contables: ver" on public.eventos_contables for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "comprobantes: ver" on public.comprobantes for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "comprobante_lineas: ver" on public.comprobante_lineas for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "cola_contable: ver" on public.cola_contable for select to authenticated
  using ((select privado.ve_contabilidad()));

create policy "reglas_contables: ver" on public.reglas_contables for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "reglas_contables: crear" on public.reglas_contables for insert to authenticated
  with check ((select privado.tiene_permiso('contabilidad')));
create policy "reglas_contables: editar" on public.reglas_contables for update to authenticated
  using ((select privado.tiene_permiso('contabilidad'))) with check ((select privado.tiene_permiso('contabilidad')));
create policy "reglas_contables: borrar" on public.reglas_contables for delete to authenticated
  using ((select privado.tiene_permiso('contabilidad')));
