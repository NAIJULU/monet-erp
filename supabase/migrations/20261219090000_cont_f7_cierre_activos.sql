-- =============================================================================
-- Contabilidad, fase 7: estados financieros, cierre y equipos
-- (docs/PLAN-CONTABILIDAD.md, CA 7.1 a 7.8).
--
-- Vida útil y depreciación en línea recta de los equipos; el cierre de mes
-- registra la depreciación; cierre del año; provisión de renta guiada; estados
-- financieros comparativos armados desde los libros.
--
-- Ninguna cifra legal queda en código: la tarifa de renta se siembra "por
-- confirmar", el marco contable nace "por definir", las vidas útiles las
-- escribe una persona y los renglones de los estados son provisionales.
-- Aditiva: no cambia comprobantes, periodos ni equipos existentes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Guardas: cuentas que esta migración necesita encontrar
-- -----------------------------------------------------------------------------
insert into public.cuentas_contables (codigo, nombre, naturaleza, exige_tercero, cuenta_padre_id) values
  ('371005', 'Pérdidas acumuladas', 'debito', false, (select id from public.cuentas_contables where codigo = '3')),
  ('540505', 'Impuesto de renta y complementarios', 'debito', false, (select id from public.cuentas_contables where codigo = '5'))
on conflict (codigo) do nothing;

do $$
begin
  if (
    select count(*) from public.cuentas_contables
    where codigo in ('159205', '516005', '730510', '240405', '360505', '361005', '370505', '371005', '540505')
      and activo and acepta_movimiento and not exige_tercero
  ) <> 9 then
    raise exception 'Las cuentas 159205, 516005, 730510, 240405, 360505, 361005, 370505, 371005 y 540505 deben existir, estar activas, recibir movimientos y no exigir tercero antes de aplicar la migración.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Parámetros
-- -----------------------------------------------------------------------------
-- C-1 del plan: lo decide la contadora. Mientras esté "por definir" se muestran
-- los estados comunes a los dos grupos.
alter table public.ajustes_contables
  add column marco_contable text not null default 'por_definir'
    check (marco_contable in ('por_definir', 'grupo3', 'grupo2'));

-- T-19 del plan, sin confirmar: no se usa hasta que alguien la confirme.
alter table public.ajustes_tributarios
  add column tarifa_renta numeric(5, 2) default 35 check (tarifa_renta > 0 and tarifa_renta < 100),
  add column tarifa_renta_confirmada boolean not null default false;

-- -----------------------------------------------------------------------------
-- Renglones de los estados financieros (provisionales: A-1 del plan)
-- Una cuenta va al renglón de su prefijo más largo, salvo que se le asigne otro.
-- -----------------------------------------------------------------------------
create table public.rubros_ef (
  id bigint generated always as identity primary key,
  codigo text not null unique check (codigo ~ '^[a-z_]+$'),
  estado text not null check (estado in ('situacion', 'resultados')),
  seccion text not null check (seccion in (
    'activo_corriente', 'activo_no_corriente', 'pasivo_corriente', 'pasivo_no_corriente', 'patrimonio',
    'ingresos', 'costos', 'gastos', 'otros', 'impuestos')),
  nombre text not null check (length(trim(nombre)) > 0),
  orden smallint not null,
  -- Para el flujo de efectivo (solo renglones de situación financiera).
  actividad text check (actividad in ('efectivo', 'operacion', 'inversion', 'financiacion', 'depreciacion', 'resultado')),
  prefijos text[] not null default '{}',
  -- El renglón que recibe las cuentas de esa clase que no encajan en ninguno.
  clase_defecto smallint unique check (clase_defecto between 1 and 7),
  check ((estado = 'situacion') = (actividad is not null)),
  check ((estado = 'situacion') = (seccion in (
    'activo_corriente', 'activo_no_corriente', 'pasivo_corriente', 'pasivo_no_corriente', 'patrimonio')))
);

insert into public.rubros_ef (codigo, estado, seccion, nombre, orden, actividad, prefijos, clase_defecto) values
  ('efectivo', 'situacion', 'activo_corriente', 'Efectivo y equivalentes', 10, 'efectivo', '{11}', null),
  ('deudores', 'situacion', 'activo_corriente', 'Cuentas por cobrar a clientes', 20, 'operacion', '{1305}', null),
  ('anticipos_activo', 'situacion', 'activo_corriente', 'Anticipos e impuestos a favor', 30, 'operacion', '{1330,1355}', null),
  ('inventarios', 'situacion', 'activo_corriente', 'Inventarios', 40, 'operacion', '{14}', null),
  ('otros_activos', 'situacion', 'activo_corriente', 'Otros activos (sin clasificar)', 50, 'operacion', '{}', 1),
  ('equipos', 'situacion', 'activo_no_corriente', 'Propiedades, planta y equipo', 60, 'inversion', '{15}', null),
  ('depreciacion_acumulada', 'situacion', 'activo_no_corriente', 'Depreciación acumulada', 70, 'depreciacion', '{1592}', null),
  ('proveedores', 'situacion', 'pasivo_corriente', 'Proveedores y cuentas por pagar', 110, 'operacion', '{22,23}', null),
  ('impuestos_por_pagar', 'situacion', 'pasivo_corriente', 'Impuestos por pagar', 120, 'operacion', '{24,2365,2367,2368}', null),
  ('obligaciones_laborales', 'situacion', 'pasivo_corriente', 'Obligaciones laborales', 130, 'operacion', '{25}', null),
  ('anticipos_clientes', 'situacion', 'pasivo_corriente', 'Anticipos de clientes', 140, 'operacion', '{28}', null),
  ('otros_pasivos', 'situacion', 'pasivo_corriente', 'Otros pasivos (sin clasificar)', 150, 'operacion', '{}', 2),
  ('obligaciones_financieras', 'situacion', 'pasivo_no_corriente', 'Obligaciones financieras', 160, 'financiacion', '{21}', null),
  ('capital', 'situacion', 'patrimonio', 'Capital', 210, 'financiacion', '{31}', null),
  ('otro_patrimonio', 'situacion', 'patrimonio', 'Otro patrimonio (sin clasificar)', 220, 'financiacion', '{}', 3),
  ('resultados_acumulados', 'situacion', 'patrimonio', 'Resultados acumulados', 230, 'resultado', '{36,37}', null),
  ('ingresos_ordinarios', 'resultados', 'ingresos', 'Ingresos de actividades ordinarias', 310, null, '{41}', null),
  ('costo_ventas', 'resultados', 'costos', 'Costo de ventas', 320, null, '{6}', 6),
  ('costos_produccion', 'resultados', 'costos', 'Costos de producción sin asignar', 330, null, '{7}', 7),
  ('gastos_administracion', 'resultados', 'gastos', 'Gastos de administración', 340, null, '{51}', null),
  ('gastos_ventas', 'resultados', 'gastos', 'Gastos de ventas', 350, null, '{52}', null),
  ('otros_ingresos', 'resultados', 'otros', 'Otros ingresos', 360, null, '{42}', 4),
  ('otros_gastos', 'resultados', 'otros', 'Otros gastos', 370, null, '{53}', 5),
  ('impuesto_renta', 'resultados', 'impuestos', 'Impuesto de renta', 380, null, '{54}', null);

alter table public.cuentas_contables
  add column rubro_ef_id bigint references public.rubros_ef (id) on delete set null;
create index cuentas_contables_rubro_ef_id_idx on public.cuentas_contables (rubro_ef_id);

create trigger bitacora_rubros_ef after insert or update or delete on public.rubros_ef for each row execute function privado.registrar_bitacora();

-- -----------------------------------------------------------------------------
-- Equipos: vida útil y depreciación (C-6 del plan: los datos los escribe una persona)
-- -----------------------------------------------------------------------------
alter table public.activos_fijos
  -- Vacías las dos: por definir, el equipo no se deprecia.
  add column vida_util_meses smallint check (vida_util_meses between 1 and 1200),
  add column uso text check (uso in ('planta', 'administracion')),
  -- Lo que se espera que valga al final de su vida útil.
  add column valor_residual numeric(14, 2) not null default 0 check (valor_residual >= 0),
  -- Nula: desde el mes de la compra.
  add column inicio_depreciacion date,
  -- Lo que ya se había desgastado antes de llevarlo en la app.
  add column depreciacion_inicial numeric(14, 2) not null default 0 check (depreciacion_inicial >= 0),
  add constraint activos_fijos_vida_y_uso check ((vida_util_meses is null) = (uso is null)),
  add constraint activos_fijos_por_depreciar check (valor_residual + depreciacion_inicial <= costo),
  add constraint activos_fijos_inicio check (inicio_depreciacion is null or inicio_depreciacion >= fecha_compra);

-- La depreciación de un mes: un comprobante, con su detalle por equipo.
-- Sin llave foránea a los comprobantes ni a los periodos: el reinicio de la
-- práctica los vacía con truncate.
create table public.depreciaciones_mes (
  id bigint generated always as identity primary key,
  anio smallint not null check (anio between 2000 and 2200),
  mes smallint not null check (mes between 1 and 12),
  total numeric(14, 2) not null check (total > 0),
  estado text not null default 'vigente' check (estado in ('vigente', 'reversada')),
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default now()
);
create unique index depreciaciones_mes_vigente on public.depreciaciones_mes (anio, mes) where estado = 'vigente';

create table public.depreciacion_activos (
  id bigint generated always as identity primary key,
  depreciacion_id bigint not null references public.depreciaciones_mes (id) on delete cascade,
  activo_id bigint not null references public.activos_fijos (id) on delete restrict,
  valor numeric(14, 2) not null check (valor > 0),
  unique (depreciacion_id, activo_id)
);
create index depreciacion_activos_activo_id_idx on public.depreciacion_activos (activo_id);

-- Cierres del año y provisiones de renta.
create table public.cierres_anuales (
  id bigint generated always as identity primary key,
  anio smallint not null check (anio between 2000 and 2200),
  -- Utilidad (positivo) o pérdida (negativo) que pasó al patrimonio.
  resultado numeric(14, 2) not null,
  estado text not null default 'vigente' check (estado in ('vigente', 'reabierto')),
  cerrado_por uuid default auth.uid(),
  cerrado_en timestamptz not null default now(),
  reabierto_en timestamptz
);
create unique index cierres_anuales_vigente on public.cierres_anuales (anio) where estado = 'vigente';

create table public.provisiones_renta (
  id bigint generated always as identity primary key,
  anio smallint not null check (anio between 2000 and 2200),
  base numeric(14, 2) not null check (base > 0),
  tarifa numeric(5, 2) not null check (tarifa > 0 and tarifa < 100),
  valor numeric(14, 2) not null check (valor > 0),
  estado text not null default 'vigente' check (estado in ('vigente', 'anulada')),
  client_uuid uuid unique,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default now()
);
create unique index provisiones_renta_vigente on public.provisiones_renta (anio) where estado = 'vigente';

create trigger bitacora_depreciaciones_mes after insert or update or delete on public.depreciaciones_mes for each row execute function privado.registrar_bitacora();
create trigger bitacora_cierres_anuales after insert or update or delete on public.cierres_anuales for each row execute function privado.registrar_bitacora();
create trigger bitacora_provisiones_renta after insert or update or delete on public.provisiones_renta for each row execute function privado.registrar_bitacora();

-- Un equipo con depreciación registrada no se anula: primero se reabren esos meses.
create function privado.proteger_activo_depreciado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.estado = 'anulado' and old.estado = 'activo' and exists (
    select 1 from public.depreciacion_activos d
    join public.depreciaciones_mes m on m.id = d.depreciacion_id
    where d.activo_id = old.id and m.estado = 'vigente'
  ) then
    raise exception 'El equipo «%» ya tiene desgaste registrado en meses cerrados. Reabre esos meses antes de anularlo.', old.descripcion
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger proteger_activo_depreciado before update on public.activos_fijos
  for each row execute function privado.proteger_activo_depreciado();

-- -----------------------------------------------------------------------------
-- Comprobantes, hechos y matriz
-- -----------------------------------------------------------------------------
insert into public.tipos_comprobante (codigo, nombre) values
  ('DP', 'Depreciación'),
  ('CI', 'Cierre')
on conflict (codigo) do nothing;

insert into public.eventos_contables (codigo, nombre, descripcion, tipo_comprobante, orden) values
  ('depreciacion', 'Depreciación de equipos',
   'Al cerrar el mes: el desgaste de los equipos. La primera cuenta es la del equipo de producción; la segunda, la del resto.', 'DP', 180),
  ('provision_renta', 'Provisión de renta',
   'El impuesto de renta estimado del año, antes de cerrarlo.', 'CI', 190),
  ('cierre_anual', 'Cierre del año',
   'Las cuentas de resultado quedan en cero. En orden: a dónde va la utilidad del año, a dónde la pérdida, y a dónde pasan la utilidad y la pérdida que venían del año anterior.', 'CI', 200);

insert into public.reglas_contables (evento, orden, lado, origen_cuenta, cuenta_id, importe, con_tercero) values
  ('depreciacion', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '730510'), 'planta', false),
  ('depreciacion', 20, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '516005'), 'administracion', false),
  ('depreciacion', 30, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '159205'), 'total', false),
  ('provision_renta', 10, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '540505'), 'total', false),
  ('provision_renta', 20, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '240405'), 'total', false),
  ('cierre_anual', 10, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '360505'), 'utilidad', false),
  ('cierre_anual', 20, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '361005'), 'perdida', false),
  ('cierre_anual', 30, 'credito', 'fija', (select id from public.cuentas_contables where codigo = '370505'), 'utilidades_acumuladas', false),
  ('cierre_anual', 40, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '371005'), 'perdidas_acumuladas', false);

-- -----------------------------------------------------------------------------
-- Asentar: la de la fase 1, con una sola condición nueva. Un mes cerrado solo
-- recibe comprobantes de las funciones de cierre (el del año y la provisión de
-- renta), que lo avisan con monet.asiento_de_cierre.
-- -----------------------------------------------------------------------------
create or replace function privado.asentar(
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
  if v_periodo.estado = 'cerrado' and coalesce(current_setting('monet.asiento_de_cierre', true), '') <> '1' then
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

-- La de la fase 6, sin contar el comprobante de cierre del año (ni su reversa):
-- si no, la base del ICA de diciembre quedaría en cero.
create or replace function privado.movimiento_cuentas(p_cuentas bigint[], p_desde date, p_hasta date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(l.credito - l.debito), 0)
  from public.comprobante_lineas l
  join public.comprobantes k on k.id = l.comprobante_id
  where l.cuenta_id = any (p_cuentas) and (p_desde is null or k.fecha >= p_desde) and k.fecha <= p_hasta
    and k.evento is distinct from 'cierre_anual';
$$;

-- -----------------------------------------------------------------------------
-- Depreciación en línea recta, por meses completos
-- -----------------------------------------------------------------------------
create function privado.fin_de_mes(p_anio integer, p_mes integer)
returns date
language sql
immutable
set search_path = ''
as $$ select (make_date(p_anio, p_mes, 1) + interval '1 month' - interval '1 day')::date; $$;

-- Lo que le toca a cada equipo en un mes: lo que falta por depreciar entre los
-- meses de vida que le quedan. El último mes lleva el resto. Un equipo que se
-- configuró tarde, o al que se le cambió la vida útil, reparte lo pendiente en
-- lo que queda, sin tocar los meses ya cerrados.
create function privado.calcular_depreciacion(p_anio integer, p_mes integer)
returns table (activo_id bigint, descripcion text, uso text, valor numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select q.id, q.descripcion, q.uso,
         case when q.restantes <= 1 then q.pendiente
              else least(q.pendiente, round(q.pendiente / q.restantes, 2)) end
  from (
    select f.id, f.descripcion, f.uso,
           f.costo - f.valor_residual - f.depreciacion_inicial - coalesce((
             select sum(d.valor) from public.depreciacion_activos d
             join public.depreciaciones_mes m on m.id = d.depreciacion_id
             where d.activo_id = f.id and m.estado = 'vigente'), 0) as pendiente,
           f.vida_util_meses - (
             (p_anio * 12 + p_mes)
             - (extract(year from coalesce(f.inicio_depreciacion, f.fecha_compra))::int * 12
                + extract(month from coalesce(f.inicio_depreciacion, f.fecha_compra))::int)) as restantes,
           coalesce(f.inicio_depreciacion, f.fecha_compra) as inicio
    from public.activos_fijos f
    where f.estado = 'activo' and f.vida_util_meses is not null and f.uso is not null
  ) q
  where q.pendiente > 0 and q.inicio <= privado.fin_de_mes(p_anio, p_mes)
  order by q.id;
$$;

-- Registra la depreciación de un mes. Devuelve el total (cero si no hay nada).
create function privado.depreciar_mes(p_anio integer, p_mes integer)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_total numeric;
  v_importes jsonb;
  v_meses constant text[] := array['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
                                   'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
begin
  if exists (select 1 from public.depreciaciones_mes where anio = p_anio and mes = p_mes and estado = 'vigente') then
    return 0;
  end if;

  select coalesce(sum(c.valor), 0),
         coalesce(jsonb_agg(jsonb_build_object('clave', c.uso, 'valor', c.valor, 'detalle', c.descripcion) order by c.activo_id), '[]'::jsonb)
  into v_total, v_importes
  from privado.calcular_depreciacion(p_anio, p_mes) c;
  if v_total = 0 then
    return 0;
  end if;

  insert into public.depreciaciones_mes (anio, mes, total, creado_por)
  values (p_anio, p_mes, v_total, (select auth.uid())) returning id into v_id;
  insert into public.depreciacion_activos (depreciacion_id, activo_id, valor)
  select v_id, c.activo_id, c.valor from privado.calcular_depreciacion(p_anio, p_mes) c;

  perform privado.contabilizar(
    'depreciacion', 'depreciaciones_mes', v_id, privado.fin_de_mes(p_anio, p_mes),
    'Depreciación de ' || v_meses[p_mes] || ' de ' || p_anio,
    v_importes || jsonb_build_object('clave', 'total', 'valor', v_total)
  );
  return v_total;
end;
$$;

-- -----------------------------------------------------------------------------
-- Cierre de mes: el de la fase 1, más la depreciación al cerrar y su reversa
-- al reabrir.
-- -----------------------------------------------------------------------------
create or replace function privado.cambiar_periodo(p_anio integer, p_mes integer, p_cerrar boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_periodo public.periodos_contables;
  v_existe boolean;
  v_dep bigint;
  v_comprobante bigint;
begin
  if p_cerrar then
    perform privado.exigir_edicion_contable();
  elsif not privado.es_admin() then
    raise exception 'Solo la administración puede reabrir un mes.' using errcode = '42501';
  end if;

  select * into v_periodo from public.periodos_contables where anio = p_anio and mes = p_mes for update;
  v_existe := found;

  if p_cerrar then
    -- Un mes sin movimientos se cierra solo si tiene depreciación que registrar.
    if not v_existe then
      if p_mes is null or p_mes not between 1 and 12 or p_anio is null or p_anio not between 2000 and 2200 then
        raise exception 'Ese mes no tiene movimientos.' using errcode = 'P0001';
      end if;
      if not exists (select 1 from privado.calcular_depreciacion(p_anio, p_mes)) then
        raise exception 'Ese mes no tiene movimientos.' using errcode = 'P0001';
      end if;
    end if;
    if v_existe and v_periodo.estado = 'cerrado' then
      return;
    end if;
    if exists (select 1 from public.cola_contable where estado in ('pendiente', 'error')) then
      raise exception 'Hay registros por contabilizar. Resuélvelos antes de cerrar el mes.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.periodos_contables
               where estado = 'abierto' and (anio, mes) < (p_anio, p_mes)) then
      raise exception 'Cierra primero los meses anteriores.' using errcode = 'P0001';
    end if;

    perform privado.depreciar_mes(p_anio, p_mes);

    update public.periodos_contables
    set estado = 'cerrado', cerrado_en = now(), cerrado_por = (select auth.uid())
    where anio = p_anio and mes = p_mes;
  else
    if not v_existe then
      raise exception 'Ese mes no tiene movimientos.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.cierres_anuales where anio = p_anio and estado = 'vigente') then
      raise exception 'El año % ya está cerrado. Reabre primero el año.', p_anio using errcode = 'P0001';
    end if;
    if exists (select 1 from public.periodos_contables
               where estado = 'cerrado' and (anio, mes) > (p_anio, p_mes)) then
      raise exception 'Reabre primero los meses posteriores.' using errcode = 'P0001';
    end if;
    update public.periodos_contables set estado = 'abierto', cerrado_en = null, cerrado_por = null where id = v_periodo.id;

    -- La depreciación de ese mes se deshace: al volver a cerrar se calcula de nuevo.
    select m.id into v_dep from public.depreciaciones_mes m
    where m.anio = p_anio and m.mes = p_mes and m.estado = 'vigente';
    if found then
      v_comprobante := privado.comprobante_vigente('depreciaciones_mes', v_dep);
      if v_comprobante is not null then
        perform privado.reversar(v_comprobante, 'se reabrió el mes');
      end if;
      update public.depreciaciones_mes set estado = 'reversada' where id = v_dep;
    end if;
  end if;
end;
$$;

-- Lo que hay que saber antes de cerrar un mes. Solo lee.
create function privado.revision_cierre(p_anio integer, p_mes integer)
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
      where f.estado = 'activo' and f.vida_util_meses is null and f.fecha_compra <= privado.fin_de_mes(p_anio, p_mes))
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Equipos
-- -----------------------------------------------------------------------------
-- p_id nulo: agrega un equipo que ya se tenía (sin compra en la app; no genera
-- comprobante: su valor entra a los libros por la apertura).
create function privado.guardar_activo(p_id bigint, p_datos jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.activos_fijos;
  v_depreciado boolean := false;
  v_descripcion text;
  v_fecha date;
  v_costo numeric;
  v_vida integer;
  v_uso text;
  v_residual numeric;
  v_inicio date;
  v_inicial numeric;
  v_id bigint;
begin
  perform privado.exigir_edicion_contable();

  if p_id is not null then
    select * into v_a from public.activos_fijos where id = p_id for update;
    if not found then
      raise exception 'El equipo no existe.' using errcode = 'P0001';
    end if;
    if v_a.estado = 'anulado' then
      raise exception 'Ese equipo está anulado.' using errcode = 'P0001';
    end if;
    v_depreciado := exists (
      select 1 from public.depreciacion_activos d
      join public.depreciaciones_mes m on m.id = d.depreciacion_id
      where d.activo_id = p_id and m.estado = 'vigente');

    if coalesce((p_datos ->> 'anular')::boolean, false) then
      if v_a.compra_linea_id is not null then
        raise exception 'Este equipo viene de una compra: se quita anulando la compra.' using errcode = 'P0001';
      end if;
      update public.activos_fijos set estado = 'anulado' where id = p_id;
      return p_id;
    end if;
  end if;

  -- Qué es, cuándo y cuánto: solo se escribe en los equipos agregados a mano y sin desgaste registrado.
  if p_id is null or (v_a.compra_linea_id is null and not v_depreciado) then
    v_descripcion := nullif(trim(coalesce(p_datos ->> 'descripcion', v_a.descripcion)), '');
    v_fecha := coalesce((p_datos ->> 'fecha_compra')::date, v_a.fecha_compra);
    v_costo := coalesce((p_datos ->> 'costo')::numeric, v_a.costo);
  else
    v_descripcion := v_a.descripcion;
    v_fecha := v_a.fecha_compra;
    v_costo := v_a.costo;
  end if;
  if v_descripcion is null then
    raise exception 'Escribe qué equipo es.' using errcode = 'P0001';
  end if;
  if v_fecha is null then
    raise exception 'Escribe cuándo se compró.' using errcode = 'P0001';
  end if;
  if v_fecha > privado.hoy_bogota() then
    raise exception 'La fecha no puede ser futura.' using errcode = 'P0001';
  end if;
  if v_costo is null or v_costo <= 0 then
    raise exception 'Escribe cuánto costó.' using errcode = 'P0001';
  end if;

  v_vida := case when p_datos ? 'vida_util_meses' then (p_datos ->> 'vida_util_meses')::integer else v_a.vida_util_meses end;
  v_uso := case when p_datos ? 'uso' then nullif(p_datos ->> 'uso', '') else v_a.uso end;
  v_residual := coalesce((p_datos ->> 'valor_residual')::numeric, v_a.valor_residual, 0);
  v_inicio := case when p_datos ? 'inicio_depreciacion' then (p_datos ->> 'inicio_depreciacion')::date else v_a.inicio_depreciacion end;
  v_inicial := coalesce((p_datos ->> 'depreciacion_inicial')::numeric, v_a.depreciacion_inicial, 0);

  if (v_vida is null) <> (v_uso is null) then
    raise exception 'Escribe la vida útil y para qué se usa el equipo, o deja las dos sin llenar.' using errcode = 'P0001';
  end if;
  if v_vida is not null and v_vida not between 1 and 1200 then
    raise exception 'Escribe la vida útil en meses (por ejemplo 60).' using errcode = 'P0001';
  end if;
  if v_uso is not null and v_uso not in ('planta', 'administracion') then
    raise exception 'Di si el equipo es de producción o de administración.' using errcode = 'P0001';
  end if;
  if v_residual < 0 or v_inicial < 0 then
    raise exception 'Los valores no pueden ser negativos.' using errcode = 'P0001';
  end if;
  if v_residual + v_inicial > v_costo then
    raise exception 'El valor final y lo ya desgastado no pueden pasar del costo.' using errcode = 'P0001';
  end if;
  if v_inicio is not null and v_inicio < v_fecha then
    raise exception 'El desgaste no puede empezar antes de la compra.' using errcode = 'P0001';
  end if;

  if p_id is null then
    insert into public.activos_fijos (descripcion, fecha_compra, costo, vida_util_meses, uso, valor_residual, inicio_depreciacion, depreciacion_inicial)
    values (v_descripcion, v_fecha, v_costo, v_vida, v_uso, v_residual, v_inicio, v_inicial)
    returning id into v_id;
  else
    update public.activos_fijos
    set descripcion = v_descripcion, fecha_compra = v_fecha, costo = v_costo,
        vida_util_meses = v_vida, uso = v_uso, valor_residual = v_residual,
        inicio_depreciacion = v_inicio, depreciacion_inicial = v_inicial
    where id = p_id;
    v_id := p_id;
  end if;
  return v_id;
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow
       or numeric_value_out_of_range or check_violation then
    raise exception 'Alguno de los valores no es válido.' using errcode = 'P0001';
end;
$$;

-- La lista de equipos cambia de columnas: se quita y se vuelve a crear.
drop function public.lista_activos();
drop function privado.lista_activos();

create function privado.lista_activos()
returns table (
  id bigint, descripcion text, fecha_compra date, costo numeric, estado text,
  compra_id bigint, proveedor text, cuenta text,
  vida_util_meses smallint, uso text, valor_residual numeric, inicio_depreciacion date,
  depreciacion_inicial numeric, depreciado numeric, meses_depreciados integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  return query
  select f.id, f.descripcion, f.fecha_compra, f.costo, f.estado, c.id, t.nombre, k.codigo || ' ' || k.nombre,
         f.vida_util_meses, f.uso, f.valor_residual, f.inicio_depreciacion, f.depreciacion_inicial,
         f.depreciacion_inicial + coalesce(d.valor, 0), coalesce(d.meses, 0)::integer
  from public.activos_fijos f
  cross join public.ajustes_contables a
  left join public.compra_lineas l on l.id = f.compra_linea_id
  left join public.compras c on c.id = l.compra_id
  left join public.terceros t on t.id = c.tercero_id
  left join public.cuentas_contables k on k.id = coalesce(f.cuenta_id, a.cuenta_activos_id)
  left join lateral (
    select sum(x.valor) as valor, count(*) as meses
    from public.depreciacion_activos x
    join public.depreciaciones_mes m on m.id = x.depreciacion_id
    where x.activo_id = f.id and m.estado = 'vigente'
  ) d on true
  order by f.fecha_compra desc, f.id desc;
end;
$$;

-- -----------------------------------------------------------------------------
-- Renglones: a cuál va cada cuenta
-- -----------------------------------------------------------------------------
create function privado.rubros_de_cuentas()
returns table (cuenta_id bigint, rubro_id bigint, manual boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id,
         coalesce(
           c.rubro_ef_id,
           -- Las cajas y los bancos son efectivo, tengan el código que tengan.
           (select r.id from public.rubros_ef r
            where r.codigo = 'efectivo' and exists (select 1 from public.cuentas_tesoreria t where t.cuenta_id = c.id)),
           (select r.id from public.rubros_ef r cross join unnest(r.prefijos) as p (prefijo)
            where c.codigo like p.prefijo || '%'
              and (r.estado = 'situacion') = (c.clase <= 3)
            order by length(p.prefijo) desc, r.orden limit 1),
           (select r.id from public.rubros_ef r where r.clase_defecto = c.clase)),
         c.rubro_ef_id is not null
  from public.cuentas_contables c
  where c.acepta_movimiento;
$$;

create function privado.rubros_de_cuentas_visibles()
returns table (cuenta_id bigint, rubro_id bigint, manual boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  return query select m.cuenta_id, m.rubro_id, m.manual from privado.rubros_de_cuentas() m;
end;
$$;

-- p_rubro_id nulo: la cuenta vuelve al renglón que le toca por su código.
create function privado.asignar_rubro_cuenta(p_cuenta_id bigint, p_rubro_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clase smallint;
  v_estado text;
begin
  perform privado.exigir_edicion_contable();
  select c.clase into v_clase from public.cuentas_contables c where c.id = p_cuenta_id and c.acepta_movimiento;
  if not found then
    raise exception 'Elige una cuenta que reciba movimientos.' using errcode = 'P0001';
  end if;
  if p_rubro_id is not null then
    select r.estado into v_estado from public.rubros_ef r where r.id = p_rubro_id;
    if not found then
      raise exception 'Ese renglón no existe.' using errcode = 'P0001';
    end if;
    if (v_estado = 'situacion') <> (v_clase <= 3) then
      raise exception 'Las cuentas de activo, pasivo y patrimonio van en la situación financiera; las de ingresos, costos y gastos, en el estado de resultados.'
        using errcode = 'P0001';
    end if;
  end if;
  update public.cuentas_contables set rubro_ef_id = p_rubro_id where id = p_cuenta_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Estados financieros de un periodo, desde los libros.
-- Signos: en situación, cada renglón va en positivo según su sección; en
-- resultados, patrimonio y flujo, positivo es a favor (ingreso, aumento, entrada).
-- La apertura (AP) cuenta como saldo inicial, no como movimiento del periodo.
-- -----------------------------------------------------------------------------
create function privado.ef_periodo(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c jsonb;
  v_resultado numeric;
  v_sin_cerrar_fin numeric;
  v_sin_cerrar_ini numeric;
  v_res_ini numeric;
  v_res_fin numeric;
  v_situacion jsonb;
  v_resultados jsonb;
  v_patrimonio jsonb;
  v_operacion jsonb;
  v_inversion jsonb;
  v_financiacion jsonb;
  v_otros_res numeric;
  v_ef_ini numeric;
  v_ef_fin numeric;
  v_activo numeric;
  v_pasivo numeric;
  v_patr numeric;
  v_tot jsonb;
begin
  -- Por cuenta, con saldo al débito: inicial, final y lo que movió el resultado.
  select coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) into v_c from (
    select c.id, c.codigo, c.nombre, c.clase, m.rubro_id,
           coalesce(sum(l.debito - l.credito), 0) as final,
           coalesce(sum(l.debito - l.credito) filter (where k.fecha < p_desde or k.tipo = 'AP'), 0) as inicial,
           coalesce(sum(l.credito - l.debito) filter (
             where k.fecha >= p_desde and k.evento is distinct from 'cierre_anual'), 0) as resultado
    from public.cuentas_contables c
    join privado.rubros_de_cuentas() m on m.cuenta_id = c.id
    join public.comprobante_lineas l on l.cuenta_id = c.id
    join public.comprobantes k on k.id = l.comprobante_id and k.fecha <= p_hasta
    group by c.id, c.codigo, c.nombre, c.clase, m.rubro_id
  ) q
  where q.final <> 0 or q.inicial <> 0 or q.resultado <> 0;

  select coalesce(sum(x.resultado), 0), coalesce(-sum(x.final), 0), coalesce(-sum(x.inicial), 0)
  into v_resultado, v_sin_cerrar_fin, v_sin_cerrar_ini
  from jsonb_to_recordset(v_c) as x (clase int, final numeric, inicial numeric, resultado numeric)
  where x.clase >= 4;

  -- Todo el resultado que hay en el patrimonio: lo que está en sus cuentas más lo que falta por cerrar.
  select coalesce(-sum(x.inicial), 0) + v_sin_cerrar_ini, coalesce(-sum(x.final), 0) + v_sin_cerrar_fin
  into v_res_ini, v_res_fin
  from jsonb_to_recordset(v_c) as x (rubro_id bigint, final numeric, inicial numeric)
  join public.rubros_ef r on r.id = x.rubro_id
  where r.actividad = 'resultado';

  -- Situación financiera.
  select coalesce(jsonb_agg(to_jsonb(f) order by f.orden), '[]'::jsonb) into v_situacion from (
    select r.codigo, r.seccion, r.nombre, r.orden, r.clase_defecto is not null as sin_clasificar,
           case when r.actividad = 'resultado' then v_res_fin - v_resultado
                else coalesce(sum(x.final), 0) * (case when r.seccion like 'activo%' then 1 else -1 end) end as valor,
           case when r.actividad = 'resultado' then '[]'::jsonb
                else coalesce(jsonb_agg(jsonb_build_object(
                  'codigo', x.codigo, 'nombre', x.nombre,
                  'valor', x.final * (case when r.seccion like 'activo%' then 1 else -1 end)) order by x.codigo)
                  filter (where x.final <> 0), '[]'::jsonb) end as cuentas
    from public.rubros_ef r
    left join jsonb_to_recordset(v_c) as x (codigo text, nombre text, rubro_id bigint, final numeric) on x.rubro_id = r.id
    where r.estado = 'situacion'
    group by r.id
    union all
    select 'resultado_periodo', 'patrimonio', 'Resultado del periodo', 240, false, v_resultado, '[]'::jsonb
  ) f
  where f.valor <> 0 or f.codigo in ('resultado_periodo', 'resultados_acumulados');

  select coalesce(sum((f ->> 'valor')::numeric) filter (where f ->> 'seccion' like 'activo%'), 0),
         coalesce(sum((f ->> 'valor')::numeric) filter (where f ->> 'seccion' like 'pasivo%'), 0),
         coalesce(sum((f ->> 'valor')::numeric) filter (where f ->> 'seccion' = 'patrimonio'), 0)
  into v_activo, v_pasivo, v_patr
  from jsonb_array_elements(v_situacion) f;

  -- Resultados.
  select coalesce(jsonb_agg(to_jsonb(f) order by f.orden), '[]'::jsonb) into v_resultados from (
    select r.codigo, r.seccion, r.nombre, r.orden, coalesce(r.clase_defecto in (4, 5), false) as sin_clasificar,
           coalesce(sum(x.resultado), 0) as valor,
           coalesce(jsonb_agg(jsonb_build_object('codigo', x.codigo, 'nombre', x.nombre, 'valor', x.resultado) order by x.codigo)
             filter (where x.resultado <> 0), '[]'::jsonb) as cuentas
    from public.rubros_ef r
    join jsonb_to_recordset(v_c) as x (codigo text, nombre text, rubro_id bigint, resultado numeric) on x.rubro_id = r.id
    where r.estado = 'resultados'
    group by r.id
    having coalesce(sum(x.resultado), 0) <> 0
  ) f;

  select jsonb_build_object(
    'ingresos', coalesce(sum(v) filter (where s = 'ingresos'), 0),
    'costos', coalesce(sum(v) filter (where s = 'costos'), 0),
    'utilidad_bruta', coalesce(sum(v) filter (where s in ('ingresos', 'costos')), 0),
    'gastos', coalesce(sum(v) filter (where s = 'gastos'), 0),
    'utilidad_operacional', coalesce(sum(v) filter (where s in ('ingresos', 'costos', 'gastos')), 0),
    'otros', coalesce(sum(v) filter (where s = 'otros'), 0),
    'antes_de_impuestos', coalesce(sum(v) filter (where s <> 'impuestos'), 0),
    'impuestos', coalesce(sum(v) filter (where s = 'impuestos'), 0),
    'resultado', coalesce(sum(v), 0))
  into v_tot
  from (select f ->> 'seccion' as s, (f ->> 'valor')::numeric as v from jsonb_array_elements(v_resultados) f) t;

  -- Cambios en el patrimonio.
  select coalesce(jsonb_agg(to_jsonb(f) order by f.orden), '[]'::jsonb) into v_patrimonio from (
    select r.codigo, r.nombre, r.orden,
           -coalesce(sum(x.inicial), 0) as inicial,
           -coalesce(sum(x.final), 0) + coalesce(sum(x.inicial), 0) as movimiento,
           -coalesce(sum(x.final), 0) as final
    from public.rubros_ef r
    join jsonb_to_recordset(v_c) as x (rubro_id bigint, final numeric, inicial numeric) on x.rubro_id = r.id
    where r.seccion = 'patrimonio' and r.actividad <> 'resultado'
    group by r.id
    union all
    select 'resultados_acumulados', 'Resultados acumulados', 230,
           v_res_ini, (v_res_fin - v_resultado) - v_res_ini, v_res_fin - v_resultado
    union all
    select 'resultado_periodo', 'Resultado del periodo', 240, 0, v_resultado, v_resultado
  ) f
  where f.inicial <> 0 or f.movimiento <> 0 or f.final <> 0 or f.codigo = 'resultado_periodo';

  -- Flujo de efectivo, método indirecto: la variación de cada renglón que no es
  -- efectivo, con el signo de lo que le hace a la caja.
  select coalesce(sum(x.inicial), 0), coalesce(sum(x.final), 0) into v_ef_ini, v_ef_fin
  from jsonb_to_recordset(v_c) as x (rubro_id bigint, final numeric, inicial numeric)
  join public.rubros_ef r on r.id = x.rubro_id
  where r.actividad = 'efectivo';

  select
    coalesce(jsonb_agg(jsonb_build_object('codigo', f.codigo, 'nombre', f.nombre, 'valor', f.valor) order by f.orden)
      filter (where f.actividad in ('depreciacion', 'operacion')), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object('codigo', f.codigo, 'nombre', f.nombre, 'valor', f.valor) order by f.orden)
      filter (where f.actividad = 'inversion'), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object('codigo', f.codigo, 'nombre', f.nombre, 'valor', f.valor) order by f.orden)
      filter (where f.actividad = 'financiacion'), '[]'::jsonb)
  into v_operacion, v_inversion, v_financiacion
  from (
    select r.codigo, r.actividad, r.orden,
           case when r.actividad = 'depreciacion' then 'Depreciación' else r.nombre end as nombre,
           -(sum(x.final) - sum(x.inicial)) as valor
    from public.rubros_ef r
    join jsonb_to_recordset(v_c) as x (rubro_id bigint, final numeric, inicial numeric) on x.rubro_id = r.id
    where r.actividad in ('depreciacion', 'operacion', 'inversion', 'financiacion')
    group by r.id
    having sum(x.final) - sum(x.inicial) <> 0
  ) f;

  v_operacion := jsonb_build_array(jsonb_build_object(
    'codigo', 'resultado_periodo', 'nombre', 'Resultado del periodo', 'valor', v_resultado)) || v_operacion;
  -- Lo que el resultado acumulado se movió sin ser resultado del periodo (por ejemplo, utilidades repartidas).
  v_otros_res := (v_res_fin - v_resultado) - v_res_ini;
  if v_otros_res <> 0 then
    v_financiacion := v_financiacion || jsonb_build_object(
      'codigo', 'resultados_acumulados', 'nombre', 'Otros movimientos de los resultados acumulados', 'valor', v_otros_res);
  end if;

  return jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'situacion', jsonb_build_object(
      'filas', v_situacion, 'activo', v_activo, 'pasivo', v_pasivo, 'patrimonio', v_patr,
      'cuadra', v_activo = v_pasivo + v_patr),
    'resultados', jsonb_build_object('filas', v_resultados) || v_tot,
    'patrimonio', jsonb_build_object(
      'filas', v_patrimonio,
      'inicial', (select coalesce(sum((f ->> 'inicial')::numeric), 0) from jsonb_array_elements(v_patrimonio) f),
      'movimiento', (select coalesce(sum((f ->> 'movimiento')::numeric), 0) from jsonb_array_elements(v_patrimonio) f),
      'final', (select coalesce(sum((f ->> 'final')::numeric), 0) from jsonb_array_elements(v_patrimonio) f)),
    'flujo', jsonb_build_object(
      'operacion', v_operacion, 'inversion', v_inversion, 'financiacion', v_financiacion,
      'total_operacion', (select coalesce(sum((f ->> 'valor')::numeric), 0) from jsonb_array_elements(v_operacion) f),
      'total_inversion', (select coalesce(sum((f ->> 'valor')::numeric), 0) from jsonb_array_elements(v_inversion) f),
      'total_financiacion', (select coalesce(sum((f ->> 'valor')::numeric), 0) from jsonb_array_elements(v_financiacion) f),
      'efectivo_inicial', v_ef_ini, 'efectivo_final', v_ef_fin, 'variacion', v_ef_fin - v_ef_ini,
      'concilia', v_ef_fin - v_ef_ini = (
        select coalesce(sum((f ->> 'valor')::numeric), 0)
        from jsonb_array_elements(v_operacion || v_inversion || v_financiacion) f))
  );
end;
$$;

-- Los estados de un año hasta un mes, con el mismo periodo del año anterior.
create function privado.informe_estados_financieros(p_anio integer, p_mes integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_a public.ajustes_contables;
  v_hasta date;
  v_hasta_ant date;
  v_anterior jsonb;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  if p_anio is null or p_mes is null or p_mes not between 1 and 12 or p_anio not between 2000 and 2200 then
    raise exception 'Elige un año y un mes válidos.' using errcode = 'P0001';
  end if;

  select * into v_a from public.ajustes_contables where id = 1;
  v_hasta := privado.fin_de_mes(p_anio, p_mes);
  v_hasta_ant := privado.fin_de_mes(p_anio - 1, p_mes);
  if v_hasta_ant >= v_a.fecha_inicio_contable then
    v_anterior := privado.ef_periodo(make_date(p_anio - 1, 1, 1), v_hasta_ant);
  end if;

  return jsonb_build_object(
    'anio', p_anio, 'mes', p_mes,
    'marco', v_a.marco_contable,
    'estado_contabilidad', v_a.estado,
    'fecha_inicio', v_a.fecha_inicio_contable,
    'anio_cerrado', exists (select 1 from public.cierres_anuales where anio = p_anio and estado = 'vigente'),
    'actual', privado.ef_periodo(make_date(p_anio, 1, 1), v_hasta),
    'anterior', v_anterior,
    'nota_anterior', case when v_anterior is null
      then 'Primer año de la contabilidad: no hay cifras del año anterior para comparar.' end,
    'sin_clasificar', (
      select count(*) from privado.rubros_de_cuentas() m
      join public.rubros_ef r on r.id = m.rubro_id
      where r.codigo in ('otros_activos', 'otros_pasivos', 'otro_patrimonio') and exists (
        select 1 from public.comprobante_lineas l where l.cuenta_id = m.cuenta_id)),
    'notas', jsonb_build_object(
      -- Las existencias salen por capas, de la más antigua a la más nueva (fase 4).
      'formula_costo', 'peps',
      'metodo_depreciacion', 'linea_recta',
      'equipos', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'descripcion', f.descripcion, 'costo', f.costo, 'vida_util_meses', f.vida_util_meses,
          'uso', f.uso, 'valor_residual', f.valor_residual) order by f.fecha_compra, f.id), '[]'::jsonb)
        from public.activos_fijos f where f.estado = 'activo'))
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Cierre del año
-- -----------------------------------------------------------------------------
create function privado.cuenta_de_cierre(p_importe text)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cuenta bigint;
begin
  select r.cuenta_id into v_cuenta from public.reglas_contables r
  where r.evento = 'cierre_anual' and r.importe = p_importe and r.activo and r.cuenta_id is not null
  order by r.orden, r.id limit 1;
  if v_cuenta is null then
    raise exception 'Falta una cuenta del cierre del año. Revísala en Contabilidad › Configuración › Matriz, en «Cierre del año».'
      using errcode = 'P0001';
  end if;
  return v_cuenta;
end;
$$;

-- Lo que hay que saber antes de cerrar un año. Solo lee.
create function privado.revision_anio(p_anio integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ef jsonb;
  v_t public.ajustes_tributarios;
  v_cierre public.cierres_anuales;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  if p_anio is null or p_anio not between 2000 and 2200 then
    raise exception 'Elige un año válido.' using errcode = 'P0001';
  end if;

  v_ef := privado.ef_periodo(make_date(p_anio, 1, 1), make_date(p_anio, 12, 31));
  select * into v_t from public.ajustes_tributarios where id = 1;
  select * into v_cierre from public.cierres_anuales where anio = p_anio and estado = 'vigente';

  return jsonb_build_object(
    'anio', p_anio,
    'terminado', make_date(p_anio, 12, 31) < privado.hoy_bogota(),
    'cerrado', v_cierre.id is not null,
    'cerrado_en', v_cierre.cerrado_en,
    'meses_abiertos', (select count(*) from public.periodos_contables
                       where estado = 'abierto' and anio <= p_anio),
    'por_contabilizar', (select count(*) from public.cola_contable where estado in ('pendiente', 'error')),
    'anio_anterior_abierto', (
      select min(p.anio) from public.periodos_contables p
      where p.anio < p_anio and not exists (
        select 1 from public.cierres_anuales c where c.anio = p.anio and c.estado = 'vigente')),
    'posterior_cerrado', exists (select 1 from public.cierres_anuales where anio > p_anio and estado = 'vigente')
      or exists (select 1 from public.periodos_contables where anio > p_anio and estado = 'cerrado'),
    'antes_de_impuestos', (v_ef #>> '{resultados,antes_de_impuestos}')::numeric,
    'impuestos', -(v_ef #>> '{resultados,impuestos}')::numeric,
    'resultado', (v_ef #>> '{resultados,resultado}')::numeric,
    'regimen_empresa', v_t.regimen_empresa,
    'tarifa_renta', v_t.tarifa_renta,
    'tarifa_renta_confirmada', v_t.tarifa_renta_confirmada,
    'provision', (
      select jsonb_build_object('id', p.id, 'base', p.base, 'tarifa', p.tarifa, 'valor', p.valor)
      from public.provisiones_renta p where p.anio = p_anio and p.estado = 'vigente'),
    'cuentas_inactivas', (
      select coalesce(jsonb_agg(c.codigo || ' ' || c.nombre order by c.codigo), '[]'::jsonb)
      from public.cuentas_contables c
      where c.clase >= 4 and not (c.activo and c.acepta_movimiento) and (
        select coalesce(sum(l.debito - l.credito), 0) from public.comprobante_lineas l
        join public.comprobantes k on k.id = l.comprobante_id
        where l.cuenta_id = c.id and k.fecha <= make_date(p_anio, 12, 31)) <> 0)
  );
end;
$$;

create function privado.cerrar_anio(p_anio integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_fin date;
  v_lineas jsonb;
  v_resultado numeric;
  v_utilidad bigint;
  v_perdida bigint;
  v_util_acum bigint;
  v_perd_acum bigint;
  v_previo numeric;
  v_comprobante bigint;
  v_anterior integer;
begin
  perform privado.exigir_edicion_contable();
  if p_anio is null or p_anio not between 2000 and 2200 then
    raise exception 'Elige un año válido.' using errcode = 'P0001';
  end if;
  v_fin := make_date(p_anio, 12, 31);

  select c.id into v_id from public.cierres_anuales c where c.anio = p_anio and c.estado = 'vigente';
  if found then
    return jsonb_build_object('cierre_id', v_id, 'ya_estaba', true);
  end if;
  if v_fin >= privado.hoy_bogota() then
    raise exception 'El año % todavía no termina.', p_anio using errcode = 'P0001';
  end if;
  if exists (select 1 from public.cola_contable where estado in ('pendiente', 'error')) then
    raise exception 'Hay registros por contabilizar. Resuélvelos antes de cerrar el año.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.periodos_contables where estado = 'abierto' and anio <= p_anio) then
    raise exception 'Cierra primero todos los meses hasta diciembre de %.', p_anio using errcode = 'P0001';
  end if;
  select min(p.anio) into v_anterior from public.periodos_contables p
  where p.anio < p_anio and not exists (
    select 1 from public.cierres_anuales c where c.anio = p.anio and c.estado = 'vigente');
  if v_anterior is not null then
    raise exception 'Cierra primero el año %.', v_anterior using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.periodos_contables where anio = p_anio) then
    raise exception 'Ese año no tiene movimientos.' using errcode = 'P0001';
  end if;

  v_utilidad := privado.cuenta_de_cierre('utilidad');
  v_perdida := privado.cuenta_de_cierre('perdida');
  v_util_acum := privado.cuenta_de_cierre('utilidades_acumuladas');
  v_perd_acum := privado.cuenta_de_cierre('perdidas_acumuladas');
  v_lineas := '[]'::jsonb;

  -- El resultado que venía del año anterior pasa a acumulados (si nadie lo movió antes).
  if v_utilidad <> v_util_acum then
    select coalesce(sum(l.credito - l.debito), 0) into v_previo
    from public.comprobante_lineas l join public.comprobantes k on k.id = l.comprobante_id
    where l.cuenta_id = v_utilidad and k.fecha <= v_fin;
    if v_previo > 0 then
      v_lineas := v_lineas
        || jsonb_build_object('cuenta_id', v_utilidad, 'debito', v_previo, 'credito', 0, 'detalle', 'Utilidad del año anterior')
        || jsonb_build_object('cuenta_id', v_util_acum, 'debito', 0, 'credito', v_previo, 'detalle', 'Utilidad del año anterior');
    elsif v_previo < 0 then
      v_lineas := v_lineas
        || jsonb_build_object('cuenta_id', v_utilidad, 'debito', 0, 'credito', -v_previo, 'detalle', 'Saldo del año anterior')
        || jsonb_build_object('cuenta_id', v_perd_acum, 'debito', -v_previo, 'credito', 0, 'detalle', 'Saldo del año anterior');
    end if;
  end if;
  if v_perdida <> v_perd_acum then
    select coalesce(sum(l.debito - l.credito), 0) into v_previo
    from public.comprobante_lineas l join public.comprobantes k on k.id = l.comprobante_id
    where l.cuenta_id = v_perdida and k.fecha <= v_fin;
    if v_previo > 0 then
      v_lineas := v_lineas
        || jsonb_build_object('cuenta_id', v_perdida, 'debito', 0, 'credito', v_previo, 'detalle', 'Pérdida del año anterior')
        || jsonb_build_object('cuenta_id', v_perd_acum, 'debito', v_previo, 'credito', 0, 'detalle', 'Pérdida del año anterior');
    elsif v_previo < 0 then
      v_lineas := v_lineas
        || jsonb_build_object('cuenta_id', v_perdida, 'debito', -v_previo, 'credito', 0, 'detalle', 'Saldo del año anterior')
        || jsonb_build_object('cuenta_id', v_util_acum, 'debito', 0, 'credito', -v_previo, 'detalle', 'Saldo del año anterior');
    end if;
  end if;

  -- Cada cuenta de resultado (ingresos, gastos, costos) queda en cero.
  select v_lineas || coalesce(jsonb_agg(jsonb_build_object(
           'cuenta_id', s.cuenta_id, 'tercero_id', s.tercero_id,
           'debito', greatest(-s.saldo, 0), 'credito', greatest(s.saldo, 0)) order by s.codigo, s.tercero_id), '[]'::jsonb),
         coalesce(-sum(s.saldo), 0)
  into v_lineas, v_resultado
  from (
    select l.cuenta_id, c.codigo, l.tercero_id, sum(l.debito - l.credito) as saldo
    from public.comprobante_lineas l
    join public.comprobantes k on k.id = l.comprobante_id
    join public.cuentas_contables c on c.id = l.cuenta_id
    where c.clase >= 4 and k.fecha <= v_fin
    group by l.cuenta_id, c.codigo, l.tercero_id
    having sum(l.debito - l.credito) <> 0
  ) s;

  if v_resultado > 0 then
    v_lineas := v_lineas || jsonb_build_object(
      'cuenta_id', v_utilidad, 'debito', 0, 'credito', v_resultado, 'detalle', 'Utilidad de ' || p_anio);
  elsif v_resultado < 0 then
    v_lineas := v_lineas || jsonb_build_object(
      'cuenta_id', v_perdida, 'debito', -v_resultado, 'credito', 0, 'detalle', 'Pérdida de ' || p_anio);
  end if;

  insert into public.cierres_anuales (anio, resultado, cerrado_por)
  values (p_anio, v_resultado, (select auth.uid())) returning id into v_id;

  -- Los meses que no tuvieron movimientos también quedan cerrados: nada entra ya a ese año.
  insert into public.periodos_contables (anio, mes, estado, cerrado_en, cerrado_por)
  select p_anio, m, 'cerrado', now(), (select auth.uid()) from generate_series(1, 12) as m
  on conflict (anio, mes) do nothing;

  if jsonb_array_length(v_lineas) >= 2 then
    perform set_config('monet.asiento_de_cierre', '1', true);
    v_comprobante := privado.asentar(
      'CI', v_fin, 'Cierre del año ' || p_anio, v_lineas, 'cierre_anual', 'cierres_anuales', v_id);
    perform set_config('monet.asiento_de_cierre', '', true);
  end if;

  return jsonb_build_object('cierre_id', v_id, 'comprobante_id', v_comprobante, 'resultado', v_resultado);
end;
$$;

create function privado.reabrir_anio(p_anio integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_comprobante bigint;
  v_posterior integer;
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración puede reabrir un año.' using errcode = '42501';
  end if;
  select c.id into v_id from public.cierres_anuales c where c.anio = p_anio and c.estado = 'vigente' for update;
  if not found then
    raise exception 'Ese año no está cerrado.' using errcode = 'P0001';
  end if;
  select min(c.anio) into v_posterior from public.cierres_anuales c where c.anio > p_anio and c.estado = 'vigente';
  if v_posterior is not null then
    raise exception 'Reabre primero el año %.', v_posterior using errcode = 'P0001';
  end if;
  if exists (select 1 from public.periodos_contables where anio > p_anio and estado = 'cerrado') then
    raise exception 'Reabre primero los meses posteriores.' using errcode = 'P0001';
  end if;

  v_comprobante := privado.comprobante_vigente('cierres_anuales', v_id);
  if v_comprobante is not null then
    perform set_config('monet.asiento_de_cierre', '1', true);
    perform privado.reversar(v_comprobante, 'se reabrió el año');
    perform set_config('monet.asiento_de_cierre', '', true);
  end if;
  update public.cierres_anuales set estado = 'reabierto', reabierto_en = now() where id = v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Provisión de renta guiada
-- -----------------------------------------------------------------------------
create function privado.registrar_provision_renta(p_anio integer, p_base numeric, p_client_uuid uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_t public.ajustes_tributarios;
  v_valor numeric;
  v_fin date;
begin
  perform privado.exigir_edicion_contable();
  if p_client_uuid is not null then
    select p.id into v_id from public.provisiones_renta p where p.client_uuid = p_client_uuid;
    if found then
      return v_id;
    end if;
  end if;
  if p_anio is null or p_anio not between 2000 and 2200 then
    raise exception 'Elige un año válido.' using errcode = 'P0001';
  end if;
  v_fin := make_date(p_anio, 12, 31);
  if v_fin >= privado.hoy_bogota() then
    raise exception 'El año % todavía no termina.', p_anio using errcode = 'P0001';
  end if;
  if v_fin < (select fecha_inicio_contable from public.ajustes_contables) then
    raise exception 'Ese año es anterior al inicio de la contabilidad.' using errcode = 'P0001';
  end if;
  select * into v_t from public.ajustes_tributarios where id = 1;
  if v_t.regimen_empresa <> 'ordinario' then
    raise exception 'Esta provisión es para el régimen ordinario de renta. Define el régimen de la empresa en Contabilidad › Configuración › Impuestos.'
      using errcode = 'P0001';
  end if;
  if v_t.tarifa_renta is null or not v_t.tarifa_renta_confirmada then
    raise exception 'Confirma primero la tarifa de renta en Contabilidad › Configuración › Impuestos.' using errcode = 'P0001';
  end if;
  if p_base is null or p_base <= 0 then
    raise exception 'Escribe la utilidad sobre la que se calcula el impuesto.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.cierres_anuales where anio = p_anio and estado = 'vigente') then
    raise exception 'El año % ya está cerrado. Reábrelo para cambiar la provisión.', p_anio using errcode = 'P0001';
  end if;
  if exists (select 1 from public.provisiones_renta where anio = p_anio and estado = 'vigente') then
    raise exception 'Ya hay una provisión de renta para %. Anúlala para registrar otra.', p_anio using errcode = 'P0001';
  end if;

  v_valor := round(p_base * v_t.tarifa_renta / 100, 2);
  if v_valor <= 0 then
    raise exception 'La provisión da cero con esa utilidad.' using errcode = 'P0001';
  end if;
  insert into public.provisiones_renta (anio, base, tarifa, valor, client_uuid, creado_por)
  values (p_anio, round(p_base, 2), v_t.tarifa_renta, v_valor, p_client_uuid, (select auth.uid()))
  returning id into v_id;

  perform set_config('monet.asiento_de_cierre', '1', true);
  perform privado.contabilizar(
    'provision_renta', 'provisiones_renta', v_id, v_fin,
    'Provisión de renta de ' || p_anio || ' (' || trim(to_char(v_t.tarifa_renta, 'FM990.##'), '.') || ' %)',
    jsonb_build_array(jsonb_build_object('clave', 'total', 'valor', v_valor))
  );
  perform set_config('monet.asiento_de_cierre', '', true);
  return v_id;
end;
$$;

create function privado.anular_provision_renta(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.provisiones_renta;
  v_comprobante bigint;
begin
  perform privado.exigir_edicion_contable();
  select * into v_p from public.provisiones_renta where id = p_id for update;
  if not found then
    raise exception 'La provisión no existe.' using errcode = 'P0001';
  end if;
  if v_p.estado = 'anulada' then
    return;
  end if;
  if exists (select 1 from public.cierres_anuales where anio = v_p.anio and estado = 'vigente') then
    raise exception 'El año % ya está cerrado. Reábrelo para cambiar la provisión.', v_p.anio using errcode = 'P0001';
  end if;
  v_comprobante := privado.comprobante_vigente('provisiones_renta', p_id);
  if v_comprobante is not null then
    perform set_config('monet.asiento_de_cierre', '1', true);
    perform privado.reversar(v_comprobante, 'se anuló la provisión');
    perform set_config('monet.asiento_de_cierre', '', true);
  end if;
  update public.provisiones_renta set estado = 'anulada' where id = p_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Ajustes a funciones vigentes
-- -----------------------------------------------------------------------------
-- La del arreglo de los WHERE, más la tarifa de renta.
create or replace function privado.guardar_ajustes_tributarios(p_datos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  update public.ajustes_tributarios
  set regimen_empresa = coalesce(p_datos ->> 'regimen_empresa', regimen_empresa),
      iva_descontable = coalesce(p_datos ->> 'iva_descontable', iva_descontable),
      rut_vigencia_meses = coalesce((p_datos ->> 'rut_vigencia_meses')::smallint, rut_vigencia_meses),
      tope_efectivo_uvt = case when p_datos ? 'tope_efectivo_uvt' then (p_datos ->> 'tope_efectivo_uvt')::numeric
                               else tope_efectivo_uvt end,
      tarifa_renta = coalesce((p_datos ->> 'tarifa_renta')::numeric, tarifa_renta),
      tarifa_renta_confirmada = coalesce((p_datos ->> 'tarifa_renta_confirmada')::boolean, tarifa_renta_confirmada)
  where id = 1;
exception when check_violation or numeric_value_out_of_range then
  raise exception 'Alguno de los valores no es válido.' using errcode = 'P0001';
end;
$$;

-- La de la fase 4, que además borra lo que el cierre dejó en la práctica:
-- depreciaciones, cierres del año y provisiones de renta.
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
create function public.lista_activos()
returns table (
  id bigint, descripcion text, fecha_compra date, costo numeric, estado text,
  compra_id bigint, proveedor text, cuenta text,
  vida_util_meses smallint, uso text, valor_residual numeric, inicio_depreciacion date,
  depreciacion_inicial numeric, depreciado numeric, meses_depreciados integer
)
language sql stable security invoker set search_path = ''
as $$ select * from privado.lista_activos(); $$;

create function public.guardar_activo(p_id bigint, p_datos jsonb)
returns bigint
language sql security invoker set search_path = ''
as $$ select privado.guardar_activo(p_id, p_datos); $$;

create function public.revision_cierre(p_anio integer, p_mes integer)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.revision_cierre(p_anio, p_mes); $$;

create function public.revision_anio(p_anio integer)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.revision_anio(p_anio); $$;

create function public.cerrar_anio(p_anio integer)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.cerrar_anio(p_anio); $$;

create function public.reabrir_anio(p_anio integer)
returns void
language sql security invoker set search_path = ''
as $$ select privado.reabrir_anio(p_anio); $$;

create function public.registrar_provision_renta(p_anio integer, p_base numeric, p_client_uuid uuid default null)
returns bigint
language sql security invoker set search_path = ''
as $$ select privado.registrar_provision_renta(p_anio, p_base, p_client_uuid); $$;

create function public.anular_provision_renta(p_id bigint)
returns void
language sql security invoker set search_path = ''
as $$ select privado.anular_provision_renta(p_id); $$;

create function public.rubros_de_cuentas()
returns table (cuenta_id bigint, rubro_id bigint, manual boolean)
language sql stable security invoker set search_path = ''
as $$ select * from privado.rubros_de_cuentas_visibles(); $$;

create function public.asignar_rubro_cuenta(p_cuenta_id bigint, p_rubro_id bigint)
returns void
language sql security invoker set search_path = ''
as $$ select privado.asignar_rubro_cuenta(p_cuenta_id, p_rubro_id); $$;

create function public.informe_estados_financieros(p_anio integer, p_mes integer default 12)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.informe_estados_financieros(p_anio, p_mes); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function
  privado.lista_activos(), privado.guardar_activo(bigint, jsonb),
  privado.revision_cierre(integer, integer), privado.revision_anio(integer),
  privado.cerrar_anio(integer), privado.reabrir_anio(integer),
  privado.registrar_provision_renta(integer, numeric, uuid), privado.anular_provision_renta(bigint),
  privado.rubros_de_cuentas_visibles(), privado.asignar_rubro_cuenta(bigint, bigint),
  privado.informe_estados_financieros(integer, integer)
to authenticated, service_role;

revoke all on function
  public.lista_activos(), public.guardar_activo(bigint, jsonb),
  public.revision_cierre(integer, integer), public.revision_anio(integer),
  public.cerrar_anio(integer), public.reabrir_anio(integer),
  public.registrar_provision_renta(integer, numeric, uuid), public.anular_provision_renta(bigint),
  public.rubros_de_cuentas(), public.asignar_rubro_cuenta(bigint, bigint),
  public.informe_estados_financieros(integer, integer)
from public, anon;
grant execute on function
  public.lista_activos(), public.guardar_activo(bigint, jsonb),
  public.revision_cierre(integer, integer), public.revision_anio(integer),
  public.cerrar_anio(integer), public.reabrir_anio(integer),
  public.registrar_provision_renta(integer, numeric, uuid), public.anular_provision_renta(bigint),
  public.rubros_de_cuentas(), public.asignar_rubro_cuenta(bigint, bigint),
  public.informe_estados_financieros(integer, integer)
to authenticated;

-- Solo lectura: se escribe únicamente por las funciones de arriba.
revoke all on public.rubros_ef, public.depreciaciones_mes, public.depreciacion_activos,
  public.cierres_anuales, public.provisiones_renta from anon, authenticated;
grant all on public.rubros_ef, public.depreciaciones_mes, public.depreciacion_activos,
  public.cierres_anuales, public.provisiones_renta to service_role;
grant select on public.rubros_ef, public.depreciaciones_mes, public.depreciacion_activos,
  public.cierres_anuales, public.provisiones_renta to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.rubros_ef enable row level security;
alter table public.depreciaciones_mes enable row level security;
alter table public.depreciacion_activos enable row level security;
alter table public.cierres_anuales enable row level security;
alter table public.provisiones_renta enable row level security;

create policy "rubros_ef: ver" on public.rubros_ef for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "depreciaciones_mes: ver" on public.depreciaciones_mes for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "depreciacion_activos: ver" on public.depreciacion_activos for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "cierres_anuales: ver" on public.cierres_anuales for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "provisiones_renta: ver" on public.provisiones_renta for select to authenticated
  using ((select privado.ve_contabilidad()));
