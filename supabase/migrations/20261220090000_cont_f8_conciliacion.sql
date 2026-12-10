-- =============================================================================
-- Contabilidad, fase 8: conciliación bancaria (R17).
--
-- Se carga el extracto del banco, cada línea se empareja con el movimiento de
-- los libros de igual valor y fecha cercana, lo que no cruza se clasifica (y la
-- app registra el comprobante) y la conciliación se cierra cuando todo quedó
-- explicado: saldo del extracto = saldo en libros ± partidas explicadas.
--
-- Ninguna tabla nueva apunta con llave foránea a comprobantes ni a sus líneas:
-- el reinicio de la práctica las vacía con truncate.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Guardas: cuentas que esta migración necesita encontrar
-- -----------------------------------------------------------------------------
do $$
begin
  if (
    select count(*) from public.cuentas_contables
    where codigo in ('530505', '429505') and activo and acepta_movimiento and not exige_tercero
  ) <> 2 then
    raise exception 'Las cuentas 530505 y 429505 deben existir, estar activas, recibir movimientos y no exigir tercero antes de aplicar la migración.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Parámetros
-- -----------------------------------------------------------------------------
-- Qué columna del archivo del banco es cada cosa; se recuerda por cuenta.
alter table public.cuentas_tesoreria add column formato_extracto jsonb;

-- Qué tan «cercana» es la fecha para emparejar sin preguntar.
alter table public.ajustes_contables
  add column dias_conciliacion smallint not null default 3 check (dias_conciliacion between 0 and 15);

-- Una regla sembrada con una cuenta provisional: no se usa hasta que quien
-- lleva la contabilidad la confirme o la cambie.
alter table public.reglas_contables add column por_confirmar boolean not null default false;

-- -----------------------------------------------------------------------------
-- Extractos y conciliación
-- -----------------------------------------------------------------------------
create table public.extractos_bancarios (
  id bigint generated always as identity primary key,
  cuenta_tesoreria_id bigint not null references public.cuentas_tesoreria (id) on delete restrict,
  desde date not null,
  hasta date not null,
  saldo_inicial numeric(14, 2) not null,
  saldo_final numeric(14, 2) not null,
  archivo_nombre text,
  estado text not null default 'abierta' check (estado in ('abierta', 'cerrada')),
  cerrada_en timestamptz,
  cerrada_por uuid references auth.users (id) on delete set null,
  resumen jsonb, -- la foto al cerrar
  client_uuid uuid not null unique,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  check (hasta >= desde),
  check ((estado = 'cerrada') = (resumen is not null)),
  unique (cuenta_tesoreria_id, desde)
);
-- Una sola conciliación abierta por cuenta.
create unique index extractos_bancarios_abierta_unica on public.extractos_bancarios (cuenta_tesoreria_id) where estado = 'abierta';
create index extractos_bancarios_cerrada_por_idx on public.extractos_bancarios (cerrada_por);
create index extractos_bancarios_creado_por_idx on public.extractos_bancarios (creado_por);

-- valor: positivo lo que entró al banco, negativo lo que salió.
create table public.extracto_lineas (
  id bigint generated always as identity primary key,
  extracto_id bigint not null references public.extractos_bancarios (id) on delete cascade,
  orden integer not null,
  tipo text not null default 'movimiento' check (tipo in ('movimiento', 'saldo_inicial')),
  fecha date not null,
  descripcion text not null,
  referencia text,
  valor numeric(14, 2) not null,
  check (tipo = 'saldo_inicial' or valor <> 0),
  unique (extracto_id, orden)
);

-- Lo que se registró desde la conciliación para explicar una línea.
create table public.extracto_clasificaciones (
  id bigint generated always as identity primary key,
  extracto_linea_id bigint not null references public.extracto_lineas (id) on delete cascade,
  motivo text not null check (motivo in
    ('gasto_bancario', 'gmf', 'intereses', 'cobro_pedido', 'consignacion', 'retiro', 'otro')),
  valor numeric(14, 2) not null check (valor <> 0),
  fecha date not null,
  nota text,
  registro_tabla text check (registro_tabla in ('traslados_tesoreria', 'movimientos_financieros')),
  registro_id bigint, -- sin llave foránea: el registro se puede borrar por su lado
  client_uuid uuid not null unique,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now(),
  check ((registro_tabla is null) = (registro_id is null)),
  check ((motivo in ('cobro_pedido', 'consignacion', 'retiro')) = (registro_id is not null))
);
create index extracto_clasificaciones_linea_idx on public.extracto_clasificaciones (extracto_linea_id);
create index extracto_clasificaciones_creado_por_idx on public.extracto_clasificaciones (creado_por);

-- Una línea del banco se explica con una o varias líneas de los libros;
-- una línea de los libros se usa una sola vez.
create table public.conciliacion_partidas (
  id bigint generated always as identity primary key,
  extracto_linea_id bigint not null references public.extracto_lineas (id) on delete cascade,
  comprobante_linea_id bigint not null unique, -- sin llave foránea (truncate del reinicio)
  valor numeric(14, 2) not null, -- débito menos crédito, copiado al enlazar
  clasificacion_id bigint references public.extracto_clasificaciones (id) on delete cascade,
  automatico boolean not null default false,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  creado_en timestamptz not null default now()
);
create index conciliacion_partidas_linea_idx on public.conciliacion_partidas (extracto_linea_id);
create index conciliacion_partidas_clasificacion_idx on public.conciliacion_partidas (clasificacion_id);
create index conciliacion_partidas_creado_por_idx on public.conciliacion_partidas (creado_por);

create trigger bitacora_extractos_bancarios after insert or update or delete on public.extractos_bancarios for each row execute function privado.registrar_bitacora();
create trigger bitacora_extracto_clasificaciones after insert or update or delete on public.extracto_clasificaciones for each row execute function privado.registrar_bitacora();

-- -----------------------------------------------------------------------------
-- Comprobantes, hechos y matriz
-- -----------------------------------------------------------------------------
insert into public.tipos_comprobante (codigo, nombre) values ('NB', 'Nota bancaria')
on conflict (codigo) do nothing;

insert into public.eventos_contables (codigo, nombre, descripcion, tipo_comprobante, orden) values
  ('gasto_bancario', 'Gasto o comisión del banco',
   'Desde la conciliación: lo que el banco cobra (cuota de manejo, comisiones).', 'NB', 210),
  ('gmf', 'Impuesto 4×1000',
   'Desde la conciliación: el gravamen a los movimientos financieros que descuenta el banco.', 'NB', 220),
  ('rendimiento_bancario', 'Intereses que paga el banco',
   'Desde la conciliación: los rendimientos que el banco abona a la cuenta.', 'NB', 230),
  ('otro_bancario', 'Otro movimiento del banco',
   'Desde la conciliación: un movimiento del banco que va a la cuenta que se elija en el momento.', 'NB', 240);

-- Las cuentas fijas son provisionales: quien lleva la contabilidad las confirma
-- o las cambia la primera vez que se usan.
insert into public.reglas_contables (evento, orden, lado, origen_cuenta, cuenta_id, importe, con_tercero, por_confirmar) values
  ('gasto_bancario', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '530505'), 'total', false, true),
  ('gasto_bancario', 20, 'credito', 'tesoreria', null, 'total', false, false),
  ('gmf', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '530505'), 'total', false, true),
  ('gmf', 20, 'credito', 'tesoreria', null, 'total', false, false),
  ('rendimiento_bancario', 10, 'debito', 'tesoreria', null, 'total', false, false),
  ('rendimiento_bancario', 20, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '429505'), 'total', false, true),
  ('otro_bancario', 10, 'debito', 'tesoreria', null, 'entra', false, false),
  ('otro_bancario', 20, 'credito', 'cuenta_del_item', null, 'entra', true, false),
  ('otro_bancario', 30, 'debito', 'cuenta_del_item', null, 'sale', true, false),
  ('otro_bancario', 40, 'credito', 'tesoreria', null, 'sale', false, false);

-- -----------------------------------------------------------------------------
-- Ayudas
-- -----------------------------------------------------------------------------
-- Lo que le falta por explicar a una línea del banco.
create function privado.pendiente_linea(p_linea_id bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select el.valor - coalesce((select sum(p.valor) from public.conciliacion_partidas p where p.extracto_linea_id = el.id), 0)
  from public.extracto_lineas el where el.id = p_linea_id;
$$;

-- La conciliación de una línea, bloqueada y abierta, o un error que lo explica.
create function privado.extracto_abierto_de(p_linea_id bigint)
returns public.extractos_bancarios
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_extracto public.extractos_bancarios;
begin
  select e.* into v_extracto
  from public.extractos_bancarios e
  where e.id = (select el.extracto_id from public.extracto_lineas el where el.id = p_linea_id)
  for update;
  if not found then
    raise exception 'Esa línea del extracto no existe.' using errcode = 'P0001';
  end if;
  if v_extracto.estado <> 'abierta' then
    raise exception 'Esa conciliación ya está cerrada. Reábrela para cambiarla.' using errcode = 'P0001';
  end if;
  return v_extracto;
end;
$$;

-- Movimientos de los libros del banco, hasta una fecha, que ninguna
-- conciliación ha usado. Si el comprobante fue reversado (o es una reversa),
-- trae la fecha de su pareja y si esa pareja también está sin usar: cuando las
-- dos caen dentro del corte suman cero y no hay nada que cruzar.
create function privado.libros_sin_conciliar(p_cuenta_tesoreria_id bigint, p_hasta date)
returns table (
  id bigint, comprobante_id bigint, comprobante text, fecha date, descripcion text, valor numeric,
  origen_tabla text, origen_id bigint, reversado boolean, par_fecha date, par_libre boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, k.id, k.tipo || '-' || k.numero, k.fecha, k.descripcion, l.debito - l.credito,
         k.origen_tabla, k.origen_id,
         par.id is not null,
         par.fecha,
         par.id is not null and not exists (
           select 1 from public.comprobante_lineas l2
           join public.conciliacion_partidas p2 on p2.comprobante_linea_id = l2.id
           where l2.comprobante_id = par.id)
  from public.cuentas_tesoreria t
  join public.comprobante_lineas l on l.cuenta_id = t.cuenta_id
  join public.comprobantes k on k.id = l.comprobante_id
  left join public.comprobantes par on par.id = k.reversa_de or par.reversa_de = k.id
  where t.id = p_cuenta_tesoreria_id and k.fecha <= p_hasta
    and not exists (select 1 from public.conciliacion_partidas p where p.comprobante_linea_id = l.id);
$$;

-- El resumen de una conciliación, calculado ahora:
--   saldo del extracto = saldo en libros al corte
--                        − lo que está en libros y no en el banco
--                        + lo que está en el banco y se registró después del corte
--                        + lo que falta por explicar del banco.
create function privado.resumen_conciliacion(p_extracto_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_e public.extractos_bancarios;
  v_cuenta bigint;
  v_saldo_libros numeric;
  v_no_banco jsonb;
  v_no_banco_total numeric;
  v_posterior jsonb;
  v_posterior_total numeric;
  v_por_explicar numeric;
  v_lineas integer;
begin
  select * into v_e from public.extractos_bancarios where id = p_extracto_id;
  select t.cuenta_id into v_cuenta from public.cuentas_tesoreria t where t.id = v_e.cuenta_tesoreria_id;

  select coalesce(sum(l.debito - l.credito), 0) into v_saldo_libros
  from public.comprobante_lineas l join public.comprobantes k on k.id = l.comprobante_id
  where l.cuenta_id = v_cuenta and k.fecha <= v_e.hasta;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'comprobante_id', x.comprobante_id, 'comprobante', x.comprobante,
           'fecha', x.fecha, 'descripcion', x.descripcion, 'valor', x.valor) order by x.fecha, x.id), '[]'::jsonb),
         coalesce(sum(x.valor), 0)
  into v_no_banco, v_no_banco_total
  from privado.libros_sin_conciliar(v_e.cuenta_tesoreria_id, v_e.hasta) x
  where not (x.par_libre and x.par_fecha <= v_e.hasta);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id, 'comprobante_id', k.id, 'comprobante', k.tipo || '-' || k.numero,
           'fecha', k.fecha, 'descripcion', k.descripcion, 'valor', p.valor) order by k.fecha, l.id), '[]'::jsonb),
         coalesce(sum(p.valor), 0)
  into v_posterior, v_posterior_total
  from public.extractos_bancarios e2
  join public.extracto_lineas el on el.extracto_id = e2.id
  join public.conciliacion_partidas p on p.extracto_linea_id = el.id
  join public.comprobante_lineas l on l.id = p.comprobante_linea_id
  join public.comprobantes k on k.id = l.comprobante_id
  where e2.cuenta_tesoreria_id = v_e.cuenta_tesoreria_id and e2.hasta <= v_e.hasta and k.fecha > v_e.hasta;

  select coalesce(sum(d.pendiente), 0), count(*) filter (where d.pendiente <> 0)
  into v_por_explicar, v_lineas
  from (
    select el.valor - coalesce((select sum(p.valor) from public.conciliacion_partidas p where p.extracto_linea_id = el.id), 0) as pendiente
    from public.extracto_lineas el where el.extracto_id = p_extracto_id
  ) d;

  return jsonb_build_object(
    'fecha_corte', v_e.hasta,
    'saldo_extracto', v_e.saldo_final,
    'saldo_libros', v_saldo_libros,
    'en_libros_no_banco', jsonb_build_object('total', v_no_banco_total, 'partidas', v_no_banco),
    'en_banco_posterior', jsonb_build_object('total', v_posterior_total, 'partidas', v_posterior),
    'por_explicar', v_por_explicar,
    'lineas_por_explicar', v_lineas,
    'diferencia', v_e.saldo_final - (v_saldo_libros - v_no_banco_total + v_posterior_total)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Emparejar
-- -----------------------------------------------------------------------------
-- Cada línea del banco sin explicar con el movimiento de los libros del mismo
-- valor: primero el de la misma fecha, después el más cercano dentro de la
-- tolerancia. No toca lo que alguien ya emparejó o clasificó.
create function privado.emparejar_pendientes(p_extracto_id bigint)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.extractos_bancarios;
  v_cuenta bigint;
  v_dias integer;
  v_tolerancia integer;
  v_linea record;
  v_libro record;
  v_cuantas integer := 0;
  v_suma numeric;
begin
  select * into v_e from public.extractos_bancarios where id = p_extracto_id;
  select t.cuenta_id into v_cuenta from public.cuentas_tesoreria t where t.id = v_e.cuenta_tesoreria_id;
  select a.dias_conciliacion into v_dias from public.ajustes_contables a;

  -- El saldo inicial del primer extracto: todo lo que los libros traían antes.
  for v_linea in
    select el.* from public.extracto_lineas el
    where el.extracto_id = p_extracto_id and el.tipo = 'saldo_inicial'
      and not exists (select 1 from public.conciliacion_partidas p where p.extracto_linea_id = el.id)
  loop
    select coalesce(sum(x.valor), 0) into v_suma
    from privado.libros_sin_conciliar(v_e.cuenta_tesoreria_id, v_e.desde - 1) x;
    if v_suma = v_linea.valor and exists (
      select 1 from privado.libros_sin_conciliar(v_e.cuenta_tesoreria_id, v_e.desde - 1)
    ) then
      insert into public.conciliacion_partidas (extracto_linea_id, comprobante_linea_id, valor, automatico)
      select v_linea.id, x.id, x.valor, true
      from privado.libros_sin_conciliar(v_e.cuenta_tesoreria_id, v_e.desde - 1) x;
      v_cuantas := v_cuantas + 1;
    end if;
  end loop;

  foreach v_tolerancia in array array[0, v_dias] loop
    for v_linea in
      select el.* from public.extracto_lineas el
      where el.extracto_id = p_extracto_id and el.tipo = 'movimiento'
        and not exists (select 1 from public.conciliacion_partidas p where p.extracto_linea_id = el.id)
      order by el.fecha, el.orden
    loop
      select l.id, l.debito - l.credito as valor into v_libro
      from public.comprobante_lineas l
      join public.comprobantes k on k.id = l.comprobante_id
      where l.cuenta_id = v_cuenta
        and l.debito - l.credito = v_linea.valor
        and k.fecha between v_linea.fecha - v_tolerancia and v_linea.fecha + v_tolerancia
        -- Un comprobante reversado o su reversa no se cruzan solos.
        and k.reversa_de is null
        and not exists (select 1 from public.comprobantes r where r.reversa_de = k.id)
        and not exists (select 1 from public.conciliacion_partidas p where p.comprobante_linea_id = l.id)
      order by abs(k.fecha - v_linea.fecha), k.fecha, l.id
      limit 1;
      if found then
        insert into public.conciliacion_partidas (extracto_linea_id, comprobante_linea_id, valor, automatico)
        values (v_linea.id, v_libro.id, v_libro.valor, true);
        v_cuantas := v_cuantas + 1;
      end if;
    end loop;
  end loop;

  return v_cuantas;
end;
$$;

create function privado.emparejar_extracto(p_extracto_id bigint)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado text;
begin
  perform privado.exigir_edicion_contable();
  select e.estado into v_estado from public.extractos_bancarios e where e.id = p_extracto_id for update;
  if not found then
    raise exception 'Ese extracto no existe.' using errcode = 'P0001';
  end if;
  if v_estado <> 'abierta' then
    raise exception 'Esa conciliación ya está cerrada. Reábrela para cambiarla.' using errcode = 'P0001';
  end if;
  return privado.emparejar_pendientes(p_extracto_id);
end;
$$;

-- A mano: una línea del banco contra uno o varios movimientos de los libros.
create function privado.emparejar_linea(p_linea_id bigint, p_comprobante_linea_ids bigint[])
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.extractos_bancarios;
  v_cuenta bigint;
  v_id bigint;
  v_valor numeric;
begin
  perform privado.exigir_edicion_contable();
  v_e := privado.extracto_abierto_de(p_linea_id);
  select t.cuenta_id into v_cuenta from public.cuentas_tesoreria t where t.id = v_e.cuenta_tesoreria_id;
  if coalesce(array_length(p_comprobante_linea_ids, 1), 0) = 0 then
    raise exception 'Marca al menos un movimiento de los libros.' using errcode = 'P0001';
  end if;

  for v_id in select distinct u.id from unnest(p_comprobante_linea_ids) as u (id) loop
    select l.debito - l.credito into v_valor
    from public.comprobante_lineas l where l.id = v_id and l.cuenta_id = v_cuenta;
    if not found then
      raise exception 'Uno de los movimientos no es de esta cuenta del banco.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.conciliacion_partidas p where p.comprobante_linea_id = v_id) then
      raise exception 'Uno de los movimientos ya está emparejado con otra línea del banco.' using errcode = 'P0001';
    end if;
    insert into public.conciliacion_partidas (extracto_linea_id, comprobante_linea_id, valor)
    values (p_linea_id, v_id, v_valor);
  end loop;

  return privado.pendiente_linea(p_linea_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- Importar el extracto
-- p_lineas: [{"fecha": "2027-02-03", "descripcion": "…", "referencia": "…", "valor": -4500}, …]
-- -----------------------------------------------------------------------------
create function privado.importar_extracto(
  p_cuenta_tesoreria_id bigint, p_desde date, p_hasta date, p_saldo_inicial numeric, p_saldo_final numeric,
  p_lineas jsonb, p_archivo_nombre text, p_formato jsonb, p_client_uuid uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_tes public.cuentas_tesoreria;
  v_anterior public.extractos_bancarios;
  v_lineas jsonb := coalesce(p_lineas, '[]'::jsonb);
  v_cuantas integer;
  v_suma numeric;
  v_emparejadas integer;
begin
  perform privado.exigir_edicion_contable();
  if p_client_uuid is null then
    raise exception 'Falta el identificador del registro.' using errcode = 'P0001';
  end if;
  select e.id into v_id from public.extractos_bancarios e where e.client_uuid = p_client_uuid;
  if found then
    return jsonb_build_object('id', v_id, 'repetido', true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('extractos_bancarios:' || p_cuenta_tesoreria_id, 0));

  select * into v_tes from public.cuentas_tesoreria where id = p_cuenta_tesoreria_id and activo;
  if not found then
    raise exception 'Elige de qué cuenta es el extracto.' using errcode = 'P0001';
  end if;
  if v_tes.tipo = 'caja' then
    raise exception 'La caja no tiene extracto: se cuenta en Finanzas › Caja y bancos.' using errcode = 'P0001';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'Revisa las fechas del extracto.' using errcode = 'P0001';
  end if;
  if p_hasta > privado.hoy_bogota() then
    raise exception 'El extracto no puede terminar en una fecha futura.' using errcode = 'P0001';
  end if;
  if p_desde < (select fecha_inicio_contable from public.ajustes_contables) then
    raise exception 'El extracto empieza antes del inicio de la contabilidad. Cárgalo desde esa fecha, con el saldo que tenía el banco ese día.'
      using errcode = 'P0001';
  end if;
  if p_saldo_inicial is null or p_saldo_final is null then
    raise exception 'Escribe el saldo inicial y el saldo final del extracto.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(v_lineas) <> 'array' then
    raise exception 'El extracto no trae movimientos que se puedan leer.' using errcode = 'P0001';
  end if;
  v_cuantas := jsonb_array_length(v_lineas);
  if v_cuantas > 5000 then
    raise exception 'El extracto trae más de 5.000 movimientos. Cárgalo por periodos más cortos.' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from jsonb_array_elements(v_lineas) e
    where (e ->> 'fecha') is null or (e ->> 'valor') is null
       or (e ->> 'fecha')::date not between p_desde and p_hasta
       or round((e ->> 'valor')::numeric, 2) = 0
  ) then
    raise exception 'Hay movimientos sin fecha, sin valor o por fuera de las fechas del extracto.' using errcode = 'P0001';
  end if;
  select coalesce(sum(round((e ->> 'valor')::numeric, 2)), 0) into v_suma from jsonb_array_elements(v_lineas) e;
  if round(p_saldo_inicial, 2) + v_suma <> round(p_saldo_final, 2) then
    raise exception 'El saldo inicial más los movimientos no da el saldo final (falta o sobra %). Revisa los saldos o si al archivo le faltan movimientos.',
      privado.pesos(abs(round(p_saldo_final, 2) - round(p_saldo_inicial, 2) - v_suma))
      using errcode = 'P0001';
  end if;

  -- Los extractos de una cuenta van en cadena: cada uno arranca donde terminó el anterior.
  select * into v_anterior from public.extractos_bancarios e
  where e.cuenta_tesoreria_id = p_cuenta_tesoreria_id order by e.hasta desc limit 1;
  if found then
    if v_anterior.estado <> 'cerrada' then
      raise exception 'Cierra primero la conciliación del % al %.',
        to_char(v_anterior.desde, 'DD/MM/YYYY'), to_char(v_anterior.hasta, 'DD/MM/YYYY') using errcode = 'P0001';
    end if;
    if p_desde <= v_anterior.hasta then
      raise exception 'Ya hay un extracto de esta cuenta hasta el %. El nuevo debe empezar después.',
        to_char(v_anterior.hasta, 'DD/MM/YYYY') using errcode = 'P0001';
    end if;
    if round(p_saldo_inicial, 2) <> v_anterior.saldo_final then
      raise exception 'El saldo inicial no es el saldo final del extracto anterior (%). ¿Falta un extracto entre los dos?',
        privado.pesos(v_anterior.saldo_final) using errcode = 'P0001';
    end if;
  end if;

  insert into public.extractos_bancarios
    (cuenta_tesoreria_id, desde, hasta, saldo_inicial, saldo_final, archivo_nombre, client_uuid)
  values (p_cuenta_tesoreria_id, p_desde, p_hasta, round(p_saldo_inicial, 2), round(p_saldo_final, 2),
          nullif(left(trim(p_archivo_nombre), 200), ''), p_client_uuid)
  returning id into v_id;

  -- En el primer extracto, el saldo con que arranca el banco también se explica:
  -- contra lo que los libros traían antes.
  if v_anterior.id is null and (
    round(p_saldo_inicial, 2) <> 0
    or exists (select 1 from privado.libros_sin_conciliar(p_cuenta_tesoreria_id, p_desde - 1))
  ) then
    insert into public.extracto_lineas (extracto_id, orden, tipo, fecha, descripcion, valor)
    values (v_id, 0, 'saldo_inicial', p_desde, 'Saldo inicial del extracto', round(p_saldo_inicial, 2));
  end if;

  insert into public.extracto_lineas (extracto_id, orden, fecha, descripcion, referencia, valor)
  select v_id, e.n, (e.linea ->> 'fecha')::date,
         coalesce(nullif(left(trim(e.linea ->> 'descripcion'), 300), ''), 'Sin descripción'),
         nullif(left(trim(e.linea ->> 'referencia'), 100), ''),
         round((e.linea ->> 'valor')::numeric, 2)
  from jsonb_array_elements(v_lineas) with ordinality as e (linea, n);

  if p_formato is not null then
    update public.cuentas_tesoreria set formato_extracto = p_formato where id = p_cuenta_tesoreria_id;
  end if;

  v_emparejadas := privado.emparejar_pendientes(v_id);
  return jsonb_build_object('id', v_id, 'repetido', false, 'lineas', v_cuantas, 'emparejadas', v_emparejadas);
end;
$$;

-- -----------------------------------------------------------------------------
-- Clasificar lo que no tiene origen en los libros
-- p_datos: valor, fecha, nota, cuenta_id, tercero_id, cuenta_tesoreria_id,
--          pedido_id, metodo_pago_id (según el motivo).
-- -----------------------------------------------------------------------------
create function privado.clasificar_linea(p_linea_id bigint, p_motivo text, p_datos jsonb, p_client_uuid uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_datos jsonb := coalesce(p_datos, '{}'::jsonb);
  v_linea public.extracto_lineas;
  v_e public.extractos_bancarios;
  v_tes public.cuentas_tesoreria;
  v_clas bigint;
  v_pendiente numeric;
  v_valor numeric;
  v_fecha date;
  v_nota text := nullif(trim(v_datos ->> 'nota'), '');
  v_evento text;
  v_nombre text;
  v_cuenta bigint;
  v_otra bigint;
  v_comprobante bigint;
  v_registro bigint;
  v_tabla text;
  v_pedido bigint;
  v_total numeric;
  v_pagado numeric;
  v_cliente text;
  v_metodo bigint;
  v_categoria bigint;
  v_motivo text;
  v_cuantos integer;
  v_libro record;
begin
  perform privado.exigir_edicion_contable();
  if p_client_uuid is null then
    raise exception 'Falta el identificador del registro.' using errcode = 'P0001';
  end if;
  select c.id into v_clas from public.extracto_clasificaciones c where c.client_uuid = p_client_uuid;
  if found then
    return jsonb_build_object('clasificacion_id', v_clas, 'pendiente', privado.pendiente_linea(p_linea_id));
  end if;
  if p_motivo is null or p_motivo not in ('gasto_bancario', 'gmf', 'intereses', 'cobro_pedido', 'consignacion', 'retiro', 'otro') then
    raise exception 'Elige qué fue ese movimiento.' using errcode = 'P0001';
  end if;

  v_e := privado.extracto_abierto_de(p_linea_id);
  select * into v_linea from public.extracto_lineas where id = p_linea_id;
  select * into v_tes from public.cuentas_tesoreria where id = v_e.cuenta_tesoreria_id;

  v_pendiente := privado.pendiente_linea(p_linea_id);
  if v_pendiente = 0 then
    raise exception 'Esa línea ya está explicada.' using errcode = 'P0001';
  end if;
  v_valor := round(coalesce((v_datos ->> 'valor')::numeric, abs(v_pendiente)), 2);
  if v_valor <= 0 or v_valor > abs(v_pendiente) then
    raise exception 'El valor debe ser mayor que cero y no pasar de lo que falta por explicar.' using errcode = 'P0001';
  end if;
  v_fecha := coalesce((v_datos ->> 'fecha')::date, v_linea.fecha);
  if v_fecha < v_linea.fecha then
    raise exception 'La fecha del registro no puede ser anterior a la del banco.' using errcode = 'P0001';
  end if;
  if v_fecha > privado.hoy_bogota() then
    raise exception 'La fecha no puede ser futura.' using errcode = 'P0001';
  end if;
  if p_motivo in ('gasto_bancario', 'gmf', 'retiro') and v_pendiente > 0 then
    raise exception 'Ese motivo es para plata que salió del banco, y aquí falta explicar una entrada.' using errcode = 'P0001';
  end if;
  if p_motivo in ('intereses', 'consignacion', 'cobro_pedido') and v_pendiente < 0 then
    raise exception 'Ese motivo es para plata que entró al banco, y aquí falta explicar una salida.' using errcode = 'P0001';
  end if;
  if v_linea.tipo = 'saldo_inicial' and p_motivo <> 'otro' then
    raise exception 'El saldo inicial se explica con los movimientos que traían los libros o con «Otro».' using errcode = 'P0001';
  end if;

  if p_motivo in ('gasto_bancario', 'gmf', 'intereses', 'otro') then
    v_evento := case p_motivo when 'gasto_bancario' then 'gasto_bancario' when 'gmf' then 'gmf'
                              when 'intereses' then 'rendimiento_bancario' else 'otro_bancario' end;
    select e.nombre into v_nombre from public.eventos_contables e where e.codigo = v_evento;
    if exists (select 1 from public.reglas_contables r where r.evento = v_evento and r.activo and r.por_confirmar) then
      raise exception 'Confirma primero a qué cuenta va «%». Lo define quien lleva la contabilidad.', v_nombre using errcode = 'P0001';
    end if;
    if p_motivo = 'otro' then
      v_cuenta := (v_datos ->> 'cuenta_id')::bigint;
      if v_cuenta is null then
        raise exception 'Elige a qué cuenta va.' using errcode = 'P0001';
      end if;
      if v_cuenta = v_tes.cuenta_id then
        raise exception 'Elige una cuenta distinta a la del banco.' using errcode = 'P0001';
      end if;
    end if;

    insert into public.extracto_clasificaciones (extracto_linea_id, motivo, valor, fecha, nota, client_uuid)
    values (p_linea_id, p_motivo, sign(v_pendiente) * v_valor, v_fecha, v_nota, p_client_uuid)
    returning id into v_clas;

    v_comprobante := privado.contabilizar(
      v_evento, 'extracto_clasificaciones', v_clas, v_fecha,
      coalesce(v_nota, v_nombre || ' · ' || v_linea.descripcion),
      jsonb_build_array(jsonb_build_object(
        'clave', case when p_motivo <> 'otro' then 'total' when v_pendiente > 0 then 'entra' else 'sale' end,
        'valor', v_valor, 'cuenta_tesoreria_id', v_tes.id, 'cuenta_id', v_cuenta,
        'tercero_id', (v_datos ->> 'tercero_id')::bigint, 'detalle', v_linea.descripcion)),
      (v_datos ->> 'tercero_id')::bigint, null);

  elsif p_motivo in ('consignacion', 'retiro') then
    v_otra := (v_datos ->> 'cuenta_tesoreria_id')::bigint;
    if v_otra is null then
      select count(*), min(t.id) into v_cuantos, v_otra
      from public.cuentas_tesoreria t where t.tipo = 'caja' and t.activo;
      if v_cuantos <> 1 then
        raise exception 'Elige la caja o cuenta del otro lado.' using errcode = 'P0001';
      end if;
    end if;
    v_registro := privado.registrar_traslado(
      case when p_motivo = 'consignacion' then v_otra else v_tes.id end,
      case when p_motivo = 'consignacion' then v_tes.id else v_otra end,
      v_valor, v_fecha, coalesce(v_nota, 'Desde la conciliación: ' || v_linea.descripcion), p_client_uuid);
    v_tabla := 'traslados_tesoreria';
    v_comprobante := privado.comprobante_vigente(v_tabla, v_registro);

  else -- cobro_pedido
    v_pedido := (v_datos ->> 'pedido_id')::bigint;
    select p.total, cl.nombre into v_total, v_cliente
    from public.pedidos p join public.clientes cl on cl.id = p.cliente_id
    where p.id = v_pedido and p.estado <> 'cancelado';
    if not found then
      raise exception 'Elige el pedido que pagó el cliente.' using errcode = 'P0001';
    end if;
    select coalesce(sum(m.valor), 0) into v_pagado
    from public.movimientos_financieros m where m.pedido_id = v_pedido and m.tipo = 'ingreso';
    if v_valor > v_total - v_pagado then
      raise exception 'Ese pedido solo debe %.', privado.pesos(greatest(v_total - v_pagado, 0)) using errcode = 'P0001';
    end if;

    v_metodo := (v_datos ->> 'metodo_pago_id')::bigint;
    if v_metodo is null then
      select count(*), min(m.id) into v_cuantos, v_metodo
      from public.metodos_pago m where m.cuenta_tesoreria_id = v_tes.id and m.activo;
      if v_cuantos = 0 then
        raise exception 'Ningún método de pago entra a «%». Asígnalo en Contabilidad › Configuración › Caja y bancos.', v_tes.nombre
          using errcode = 'P0001';
      elsif v_cuantos > 1 then
        raise exception 'Elige con qué método pagó el cliente.' using errcode = 'P0001';
      end if;
    elsif not exists (select 1 from public.metodos_pago m where m.id = v_metodo and m.cuenta_tesoreria_id = v_tes.id) then
      raise exception 'Ese método de pago no entra a «%».', v_tes.nombre using errcode = 'P0001';
    end if;
    select c.id into v_categoria from public.categorias_finanzas c
    where c.tipo = 'ingreso' and c.uso = 'cobro_pedido' and c.activo order by c.id limit 1;
    if not found then
      raise exception 'No hay una categoría de ingresos para los pagos de pedidos. Créala en Ajustes.' using errcode = 'P0001';
    end if;

    insert into public.movimientos_financieros (fecha, tipo, categoria_id, concepto, valor, metodo_pago_id, pedido_id, client_uuid)
    values (v_fecha, 'ingreso', v_categoria,
            coalesce(v_nota, 'Pago pedido #' || v_pedido || ' · ' || v_cliente), v_valor, v_metodo, v_pedido, p_client_uuid)
    returning id into v_registro;
    v_tabla := 'movimientos_financieros';
    v_comprobante := privado.comprobante_vigente(v_tabla, v_registro);
    -- Un cobro sin comprobante no explicaría nada: o entra completo o no entra.
    if v_comprobante is null then
      select c.motivo into v_motivo from public.cola_contable c
      where c.origen_tabla = v_tabla and c.origen_id = v_registro order by c.id desc limit 1;
      raise exception '%', coalesce(v_motivo, 'No se pudo contabilizar el pago.') using errcode = 'P0001';
    end if;
  end if;

  if v_tabla is not null then
    insert into public.extracto_clasificaciones
      (extracto_linea_id, motivo, valor, fecha, nota, registro_tabla, registro_id, client_uuid)
    values (p_linea_id, p_motivo, sign(v_pendiente) * v_valor, v_fecha, v_nota, v_tabla, v_registro, p_client_uuid)
    returning id into v_clas;
  end if;

  -- El lado del banco de ese comprobante es lo que explica la línea.
  select l.id, l.debito - l.credito as valor into v_libro
  from public.comprobante_lineas l
  where l.comprobante_id = v_comprobante and l.cuenta_id = v_tes.cuenta_id
  order by l.id limit 1;
  if not found then
    raise exception 'El registro no movió la cuenta de «%».', v_tes.nombre using errcode = 'P0001';
  end if;
  insert into public.conciliacion_partidas (extracto_linea_id, comprobante_linea_id, valor, clasificacion_id)
  values (p_linea_id, v_libro.id, v_libro.valor, v_clas);

  return jsonb_build_object('clasificacion_id', v_clas, 'comprobante_id', v_comprobante,
                            'pendiente', privado.pendiente_linea(p_linea_id));
end;
$$;

-- Deja la línea como llegó: suelta lo emparejado y deshace lo que se registró
-- desde la conciliación.
create function privado.deshacer_linea_interno(p_linea_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clas public.extracto_clasificaciones;
  v_comprobante bigint;
begin
  for v_clas in
    select * from public.extracto_clasificaciones c where c.extracto_linea_id = p_linea_id order by c.id desc
  loop
    -- Primero el enlace: así la reversa no encuentra nada conciliado.
    delete from public.conciliacion_partidas where clasificacion_id = v_clas.id;
    if v_clas.registro_tabla = 'traslados_tesoreria' then
      delete from public.traslados_tesoreria where id = v_clas.registro_id;
    elsif v_clas.registro_tabla = 'movimientos_financieros' then
      delete from public.movimientos_financieros where id = v_clas.registro_id;
    else
      v_comprobante := privado.comprobante_vigente('extracto_clasificaciones', v_clas.id);
      if v_comprobante is not null then
        perform privado.reversar(v_comprobante, 'se deshizo en la conciliación');
      end if;
    end if;
    delete from public.extracto_clasificaciones where id = v_clas.id;
  end loop;
  delete from public.conciliacion_partidas where extracto_linea_id = p_linea_id;
end;
$$;

create function privado.deshacer_linea(p_linea_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  perform privado.extracto_abierto_de(p_linea_id);
  perform privado.deshacer_linea_interno(p_linea_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- Cerrar, reabrir y eliminar
-- -----------------------------------------------------------------------------
create function privado.cerrar_conciliacion(p_extracto_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.extractos_bancarios;
  v_resumen jsonb;
begin
  perform privado.exigir_edicion_contable();
  select * into v_e from public.extractos_bancarios where id = p_extracto_id for update;
  if not found then
    raise exception 'Ese extracto no existe.' using errcode = 'P0001';
  end if;
  if v_e.estado = 'cerrada' then
    return v_e.resumen;
  end if;

  v_resumen := privado.resumen_conciliacion(p_extracto_id);
  if (v_resumen ->> 'lineas_por_explicar')::integer > 0 then
    raise exception 'Faltan % movimientos del banco por explicar. Emparéjalos o clasifícalos antes de cerrar.',
      v_resumen ->> 'lineas_por_explicar' using errcode = 'P0001';
  end if;
  if (v_resumen ->> 'diferencia')::numeric <> 0 then
    raise exception 'La conciliación no cuadra: el saldo del extracto no es el de los libros con sus partidas (diferencia %).',
      privado.pesos((v_resumen ->> 'diferencia')::numeric) using errcode = 'P0001';
  end if;

  update public.extractos_bancarios
  set estado = 'cerrada', cerrada_en = now(), cerrada_por = (select auth.uid()), resumen = v_resumen
  where id = p_extracto_id;
  return v_resumen;
end;
$$;

create function privado.reabrir_conciliacion(p_extracto_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.extractos_bancarios;
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración puede reabrir una conciliación.' using errcode = '42501';
  end if;
  select * into v_e from public.extractos_bancarios where id = p_extracto_id for update;
  if not found then
    raise exception 'Ese extracto no existe.' using errcode = 'P0001';
  end if;
  if v_e.estado = 'abierta' then
    return;
  end if;
  if exists (
    select 1 from public.extractos_bancarios e
    where e.cuenta_tesoreria_id = v_e.cuenta_tesoreria_id and e.hasta > v_e.hasta
  ) then
    raise exception 'Solo se reabre la última conciliación de la cuenta. Elimina o reabre primero las posteriores.'
      using errcode = 'P0001';
  end if;
  update public.extractos_bancarios
  set estado = 'abierta', cerrada_en = null, cerrada_por = null, resumen = null
  where id = p_extracto_id;
end;
$$;

-- Solo abierta (que siempre es la última de su cuenta).
create function privado.eliminar_extracto(p_extracto_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.extractos_bancarios;
  v_linea bigint;
begin
  perform privado.exigir_edicion_contable();
  select * into v_e from public.extractos_bancarios where id = p_extracto_id for update;
  if not found then
    raise exception 'Ese extracto no existe.' using errcode = 'P0001';
  end if;
  if v_e.estado <> 'abierta' then
    raise exception 'Esa conciliación ya está cerrada. Reábrela para eliminarla.' using errcode = 'P0001';
  end if;
  for v_linea in
    select distinct c.extracto_linea_id
    from public.extracto_clasificaciones c
    join public.extracto_lineas el on el.id = c.extracto_linea_id
    where el.extracto_id = p_extracto_id
  loop
    perform privado.deshacer_linea_interno(v_linea);
  end loop;
  delete from public.extractos_bancarios where id = p_extracto_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Lectura
-- -----------------------------------------------------------------------------
create function privado.conciliacion(p_extracto_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_e public.extractos_bancarios;
  v_cuenta text;
  v_dias integer;
  v_lineas jsonb;
  v_libros jsonb := '[]'::jsonb;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  select * into v_e from public.extractos_bancarios where id = p_extracto_id;
  if not found then
    raise exception 'Ese extracto no existe.' using errcode = 'P0001';
  end if;
  select t.nombre into v_cuenta from public.cuentas_tesoreria t where t.id = v_e.cuenta_tesoreria_id;
  select a.dias_conciliacion into v_dias from public.ajustes_contables a;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', el.id, 'orden', el.orden, 'tipo', el.tipo, 'fecha', el.fecha,
           'descripcion', el.descripcion, 'referencia', el.referencia, 'valor', el.valor,
           'pendiente', el.valor - pp.total,
           'estado', case when el.valor - pp.total = 0 then 'emparejada' when pp.n = 0 then 'sin_origen' else 'parcial' end,
           'partidas', pp.partidas, 'clasificaciones', cc.clasificaciones
         ) order by el.orden), '[]'::jsonb)
  into v_lineas
  from public.extracto_lineas el
  cross join lateral (
    select count(*) as n, coalesce(sum(p.valor), 0) as total,
           coalesce(jsonb_agg(jsonb_build_object(
             'id', p.id, 'comprobante_linea_id', p.comprobante_linea_id, 'comprobante_id', k.id,
             'comprobante', k.tipo || '-' || k.numero, 'fecha', k.fecha, 'descripcion', k.descripcion,
             'valor', p.valor, 'automatico', p.automatico, 'clasificacion_id', p.clasificacion_id
           ) order by k.fecha, p.id), '[]'::jsonb) as partidas
    from public.conciliacion_partidas p
    left join public.comprobante_lineas l on l.id = p.comprobante_linea_id
    left join public.comprobantes k on k.id = l.comprobante_id
    where p.extracto_linea_id = el.id
  ) pp
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', c.id, 'motivo', c.motivo, 'valor', c.valor, 'fecha', c.fecha, 'nota', c.nota,
             'registro_tabla', c.registro_tabla, 'registro_id', c.registro_id) order by c.id), '[]'::jsonb) as clasificaciones
    from public.extracto_clasificaciones c where c.extracto_linea_id = el.id
  ) cc
  where el.extracto_id = p_extracto_id;

  if v_e.estado = 'abierta' then
    -- Lo que queda en libros hasta el corte, más lo registrado unos días
    -- después, que también puede ser de este extracto.
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', x.id, 'comprobante_id', x.comprobante_id, 'comprobante', x.comprobante, 'fecha', x.fecha,
             'descripcion', x.descripcion, 'valor', x.valor, 'origen_tabla', x.origen_tabla, 'origen_id', x.origen_id,
             'posterior', x.fecha > v_e.hasta) order by x.fecha, x.id), '[]'::jsonb)
    into v_libros
    from privado.libros_sin_conciliar(v_e.cuenta_tesoreria_id, v_e.hasta + v_dias) x
    where case when x.fecha <= v_e.hasta
               then not (x.par_libre and x.par_fecha <= v_e.hasta)
               else not x.reversado end;
  end if;

  return jsonb_build_object(
    'extracto', jsonb_build_object(
      'id', v_e.id, 'cuenta_tesoreria_id', v_e.cuenta_tesoreria_id, 'cuenta', v_cuenta,
      'desde', v_e.desde, 'hasta', v_e.hasta, 'saldo_inicial', v_e.saldo_inicial, 'saldo_final', v_e.saldo_final,
      'archivo_nombre', v_e.archivo_nombre, 'estado', v_e.estado, 'cerrada_en', v_e.cerrada_en,
      'es_ultimo', not exists (select 1 from public.extractos_bancarios e
                               where e.cuenta_tesoreria_id = v_e.cuenta_tesoreria_id and e.hasta > v_e.hasta)),
    'tolerancia_dias', v_dias,
    'lineas', v_lineas,
    'libros', v_libros,
    'resumen', case when v_e.estado = 'cerrada' then v_e.resumen else privado.resumen_conciliacion(p_extracto_id) end
  );
end;
$$;

-- Pedidos con saldo, para registrar el pago de un cliente desde la conciliación.
create function privado.pedidos_por_cobrar()
returns table (pedido_id bigint, cliente text, fecha date, total numeric, pagado numeric, saldo numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  return query
  select p.id, cl.nombre,
         coalesce(p.fecha_solicitada, (p.fecha_pedido at time zone 'America/Bogota')::date),
         p.total, coalesce(g.pagado, 0), p.total - coalesce(g.pagado, 0)
  from public.pedidos p
  join public.clientes cl on cl.id = p.cliente_id
  left join lateral (
    select sum(m.valor) as pagado from public.movimientos_financieros m
    where m.pedido_id = p.id and m.tipo = 'ingreso'
  ) g on true
  where p.estado <> 'cancelado' and p.total > coalesce(g.pagado, 0)
  order by 3 desc, p.id desc;
end;
$$;

-- -----------------------------------------------------------------------------
-- Correcciones a un movimiento ya conciliado
-- -----------------------------------------------------------------------------
-- La de la fase 1, más la conciliación cerrada: un registro que ya se cruzó con
-- el banco en una conciliación cerrada no se cambia ni se borra.
create or replace function privado.exigir_periodo_abierto(p_tabla text, p_id bigint)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_comprobante bigint := privado.comprobante_vigente(p_tabla, p_id);
  v_periodo public.periodos_contables;
  v_extracto record;
begin
  select p.* into v_periodo
  from public.comprobantes c join public.periodos_contables p on p.id = c.periodo_id
  where c.id = v_comprobante;
  if found and v_periodo.estado = 'cerrado' then
    raise exception 'Este registro ya está en un mes cerrado en contabilidad (%/%). Pide a quien lleva la contabilidad que lo corrija con una nota.',
      lpad(v_periodo.mes::text, 2, '0'), v_periodo.anio using errcode = 'P0001';
  end if;

  select e.desde, e.hasta into v_extracto
  from public.comprobante_lineas l
  join public.conciliacion_partidas p on p.comprobante_linea_id = l.id
  join public.extracto_lineas el on el.id = p.extracto_linea_id
  join public.extractos_bancarios e on e.id = el.extracto_id
  where l.comprobante_id = v_comprobante and e.estado = 'cerrada'
  limit 1;
  if found then
    raise exception 'Este registro ya está conciliado con el banco (extracto del % al %). Pide a la administración que reabra esa conciliación para corregirlo.',
      to_char(v_extracto.desde, 'DD/MM/YYYY'), to_char(v_extracto.hasta, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
end;
$$;

-- Al reversar un comprobante: si estaba en una conciliación abierta se suelta
-- (la línea del banco vuelve a quedar sin origen); si estaba en una cerrada, no.
create function privado.conciliacion_al_reversar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_extracto record;
begin
  select e.desde, e.hasta into v_extracto
  from public.comprobante_lineas l
  join public.conciliacion_partidas p on p.comprobante_linea_id = l.id
  join public.extracto_lineas el on el.id = p.extracto_linea_id
  join public.extractos_bancarios e on e.id = el.extracto_id
  where l.comprobante_id = new.reversa_de and e.estado = 'cerrada'
  limit 1;
  if found then
    raise exception 'Ese comprobante ya está conciliado con el banco (extracto del % al %). Pide a la administración que reabra esa conciliación.',
      to_char(v_extracto.desde, 'DD/MM/YYYY'), to_char(v_extracto.hasta, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;

  -- Si el registro nació en la conciliación y lo borraron por su lado, su
  -- clasificación ya no explica nada.
  delete from public.extracto_clasificaciones c
  where c.id in (
    select p.clasificacion_id
    from public.conciliacion_partidas p
    join public.comprobante_lineas l on l.id = p.comprobante_linea_id
    where l.comprobante_id = new.reversa_de and p.clasificacion_id is not null);
  delete from public.conciliacion_partidas p
  using public.comprobante_lineas l
  where l.id = p.comprobante_linea_id and l.comprobante_id = new.reversa_de;
  return null;
end;
$$;

create trigger zz_conciliacion after insert on public.comprobantes
for each row when (new.reversa_de is not null) execute function privado.conciliacion_al_reversar();

-- La de la fase 2, más: la cuenta contable de un banco que ya tiene extractos no
-- se cambia (sus conciliaciones cruzan contra los movimientos de esa cuenta).
create or replace function privado.validar_cuenta_tesoreria()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.cuentas_tesoreria t where t.cuenta_id = new.cuenta_id and t.id <> new.id) then
    raise exception 'Esa cuenta contable ya la usa otra caja o banco. Cada uno necesita su propia cuenta.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and new.cuenta_id is distinct from old.cuenta_id
     and exists (select 1 from public.extractos_bancarios e where e.cuenta_tesoreria_id = new.id) then
    raise exception 'Esta cuenta ya tiene extractos conciliados contra su cuenta contable; no se puede cambiar.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Cierre de mes y reinicio de la práctica
-- -----------------------------------------------------------------------------
-- La de la fase 7, más los bancos que no tienen una conciliación cerrada que
-- llegue al fin del mes. Es un aviso: no impide cerrar.
create or replace function privado.revision_cierre(p_anio integer, p_mes integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_estado text;
  v_filas jsonb;
  v_total numeric;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  if p_anio is null or p_mes is null or p_mes not between 1 and 12 or p_anio not between 2000 and 2200 then
    raise exception 'Elige un mes válido.' using errcode = 'P0001';
  end if;

  select p.estado into v_estado from public.periodos_contables p where p.anio = p_anio and p.mes = p_mes;

  if v_estado = 'cerrado' then
    -- Lo que se registró al cerrarlo.
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', f.id, 'descripcion', f.descripcion, 'uso', f.uso, 'valor', d.valor) order by f.id), '[]'::jsonb),
           coalesce(sum(d.valor), 0)
    into v_filas, v_total
    from public.depreciaciones_mes m
    join public.depreciacion_activos d on d.depreciacion_id = m.id
    join public.activos_fijos f on f.id = d.activo_id
    where m.anio = p_anio and m.mes = p_mes and m.estado = 'vigente';
  else
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', c.activo_id, 'descripcion', c.descripcion, 'uso', c.uso, 'valor', c.valor) order by c.activo_id), '[]'::jsonb),
           coalesce(sum(c.valor), 0)
    into v_filas, v_total
    from privado.calcular_depreciacion(p_anio, p_mes) c;
  end if;

  return jsonb_build_object(
    'anio', p_anio, 'mes', p_mes,
    'estado', coalesce(v_estado, 'sin_movimientos'),
    'mes_en_curso', privado.fin_de_mes(p_anio, p_mes) >= privado.hoy_bogota(),
    'por_contabilizar', (select count(*) from public.cola_contable where estado in ('pendiente', 'error')),
    'anteriores_abiertos', (select count(*) from public.periodos_contables
                            where estado = 'abierto' and (anio, mes) < (p_anio, p_mes)),
    'anio_cerrado', exists (select 1 from public.cierres_anuales where anio = p_anio and estado = 'vigente'),
    'depreciacion', jsonb_build_object('total', v_total, 'equipos', v_filas),
    'equipos_sin_datos', (
      select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'descripcion', f.descripcion) order by f.id), '[]'::jsonb)
      from public.activos_fijos f
      where f.estado = 'activo' and f.vida_util_meses is null and f.fecha_compra <= privado.fin_de_mes(p_anio, p_mes)),
    'bancos_sin_conciliar', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', b.id, 'nombre', b.nombre, 'conciliado_hasta', b.conciliado_hasta) order by b.orden, b.id), '[]'::jsonb)
      from (
        select t.id, t.nombre, t.orden,
               (select max(e.hasta) from public.extractos_bancarios e
                where e.cuenta_tesoreria_id = t.id and e.estado = 'cerrada') as conciliado_hasta
        from public.cuentas_tesoreria t
        where t.activo
          and (t.tipo = 'banco' or exists (select 1 from public.extractos_bancarios e where e.cuenta_tesoreria_id = t.id))
          and exists (
            select 1 from public.comprobante_lineas l join public.comprobantes k on k.id = l.comprobante_id
            where l.cuenta_id = t.cuenta_id and k.fecha <= privado.fin_de_mes(p_anio, p_mes))
      ) b
      where b.conciliado_hasta is null or b.conciliado_hasta < privado.fin_de_mes(p_anio, p_mes))
  );
end;
$$;

-- La de la fase 7, que además borra las conciliaciones de la práctica: cruzaban
-- contra comprobantes que ya no existen.
create or replace function privado.reiniciar_contabilidad(p_fecha date, p_oficial boolean)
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
  select estado into v_estado from public.ajustes_contables where id = 1 for update;
  if v_estado = 'oficial' then
    raise exception 'La contabilidad ya es oficial; no se puede reiniciar.' using errcode = 'P0001';
  end if;

  truncate public.cola_contable, public.comprobante_lineas, public.comprobantes;
  delete from public.periodos_contables where true;
  delete from public.depreciaciones_mes where true;
  delete from public.cierres_anuales where true;
  delete from public.provisiones_renta where true;
  delete from public.extractos_bancarios where true;
  update public.tipos_comprobante set ultimo_numero = 0 where true;

  perform set_config('monet.contabilidad_interna', '1', true);
  update public.ajustes_contables
  set fecha_inicio_contable = p_fecha, estado = case when p_oficial then 'oficial' else 'practica' end
  where id = 1;
  perform set_config('monet.contabilidad_interna', '', true);

  perform privado.reconstruir_capas();

  -- En orden de fecha, para que los consecutivos sigan el calendario.
  for v_fila in
    select h.* from privado.hechos_contables(p_fecha) h order by h.fecha, h.prioridad, h.id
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
-- RPC públicas
-- -----------------------------------------------------------------------------
create function public.importar_extracto(
  p_cuenta_tesoreria_id bigint, p_desde date, p_hasta date, p_saldo_inicial numeric, p_saldo_final numeric,
  p_lineas jsonb, p_archivo_nombre text default null, p_formato jsonb default null, p_client_uuid uuid default null
)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.importar_extracto(p_cuenta_tesoreria_id, p_desde, p_hasta, p_saldo_inicial, p_saldo_final,
                                       p_lineas, p_archivo_nombre, p_formato, p_client_uuid); $$;

create function public.emparejar_extracto(p_extracto_id bigint)
returns integer
language sql security invoker set search_path = ''
as $$ select privado.emparejar_extracto(p_extracto_id); $$;

create function public.emparejar_linea(p_linea_id bigint, p_comprobante_linea_ids bigint[])
returns numeric
language sql security invoker set search_path = ''
as $$ select privado.emparejar_linea(p_linea_id, p_comprobante_linea_ids); $$;

create function public.clasificar_linea(p_linea_id bigint, p_motivo text, p_datos jsonb default null, p_client_uuid uuid default null)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.clasificar_linea(p_linea_id, p_motivo, p_datos, p_client_uuid); $$;

create function public.deshacer_linea(p_linea_id bigint)
returns void
language sql security invoker set search_path = ''
as $$ select privado.deshacer_linea(p_linea_id); $$;

create function public.cerrar_conciliacion(p_extracto_id bigint)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.cerrar_conciliacion(p_extracto_id); $$;

create function public.reabrir_conciliacion(p_extracto_id bigint)
returns void
language sql security invoker set search_path = ''
as $$ select privado.reabrir_conciliacion(p_extracto_id); $$;

create function public.eliminar_extracto(p_extracto_id bigint)
returns void
language sql security invoker set search_path = ''
as $$ select privado.eliminar_extracto(p_extracto_id); $$;

create function public.conciliacion(p_extracto_id bigint)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.conciliacion(p_extracto_id); $$;

create function public.pedidos_por_cobrar()
returns table (pedido_id bigint, cliente text, fecha date, total numeric, pagado numeric, saldo numeric)
language sql stable security invoker set search_path = ''
as $$ select * from privado.pedidos_por_cobrar(); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function
  privado.importar_extracto(bigint, date, date, numeric, numeric, jsonb, text, jsonb, uuid),
  privado.emparejar_extracto(bigint), privado.emparejar_linea(bigint, bigint[]),
  privado.clasificar_linea(bigint, text, jsonb, uuid), privado.deshacer_linea(bigint),
  privado.cerrar_conciliacion(bigint), privado.reabrir_conciliacion(bigint), privado.eliminar_extracto(bigint),
  privado.conciliacion(bigint), privado.pedidos_por_cobrar()
to authenticated, service_role;

revoke all on function
  public.importar_extracto(bigint, date, date, numeric, numeric, jsonb, text, jsonb, uuid),
  public.emparejar_extracto(bigint), public.emparejar_linea(bigint, bigint[]),
  public.clasificar_linea(bigint, text, jsonb, uuid), public.deshacer_linea(bigint),
  public.cerrar_conciliacion(bigint), public.reabrir_conciliacion(bigint), public.eliminar_extracto(bigint),
  public.conciliacion(bigint), public.pedidos_por_cobrar()
from public, anon;
grant execute on function
  public.importar_extracto(bigint, date, date, numeric, numeric, jsonb, text, jsonb, uuid),
  public.emparejar_extracto(bigint), public.emparejar_linea(bigint, bigint[]),
  public.clasificar_linea(bigint, text, jsonb, uuid), public.deshacer_linea(bigint),
  public.cerrar_conciliacion(bigint), public.reabrir_conciliacion(bigint), public.eliminar_extracto(bigint),
  public.conciliacion(bigint), public.pedidos_por_cobrar()
to authenticated;

-- Solo lectura: se escribe únicamente por las funciones de arriba.
revoke all on public.extractos_bancarios, public.extracto_lineas, public.extracto_clasificaciones,
  public.conciliacion_partidas from anon, authenticated;
grant all on public.extractos_bancarios, public.extracto_lineas, public.extracto_clasificaciones,
  public.conciliacion_partidas to service_role;
grant select on public.extractos_bancarios, public.extracto_lineas, public.extracto_clasificaciones,
  public.conciliacion_partidas to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.extractos_bancarios enable row level security;
alter table public.extracto_lineas enable row level security;
alter table public.extracto_clasificaciones enable row level security;
alter table public.conciliacion_partidas enable row level security;

create policy "extractos_bancarios: ver" on public.extractos_bancarios for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "extracto_lineas: ver" on public.extracto_lineas for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "extracto_clasificaciones: ver" on public.extracto_clasificaciones for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "conciliacion_partidas: ver" on public.conciliacion_partidas for select to authenticated
  using ((select privado.ve_contabilidad()));
