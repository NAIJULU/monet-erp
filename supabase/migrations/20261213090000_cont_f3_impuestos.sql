-- =============================================================================
-- Contabilidad, fase 3b: impuestos y avisos en Compras
-- (docs/PLAN-CONTABILIDAD.md, CA 3.2 a 3.7 y 3.9).
--
-- IVA de la factura, retención sugerida, datos tributarios y RUT del proveedor,
-- avisos de soporte y de efectivo, y compra de equipos.
--
-- Ninguna cifra queda en código: UVT, tarifas, bases y topes son datos que se
-- siembran "por confirmar" y solo se usan para proponer cuando la
-- administración o la contadora los confirman. Con el régimen "por definir" no
-- se propone ninguna retención y las compras se contabilizan igual que antes.
-- Aditiva: no cambia compras, pagos ni comprobantes existentes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Guardas: cuentas que esta migración necesita encontrar
-- -----------------------------------------------------------------------------
insert into public.cuentas_contables (codigo, nombre, naturaleza, exige_tercero, cuenta_padre_id) values
  ('152005', 'Maquinaria y equipo', 'debito', false, (select id from public.cuentas_contables where codigo = '1')),
  ('236515', 'Retención en la fuente por honorarios', 'credito', true, (select id from public.cuentas_contables where codigo = '2')),
  ('236525', 'Retención en la fuente por servicios', 'credito', true, (select id from public.cuentas_contables where codigo = '2')),
  ('236540', 'Retención en la fuente por compras', 'credito', true, (select id from public.cuentas_contables where codigo = '2')),
  ('240810', 'IVA descontable', 'debito', false, (select id from public.cuentas_contables where codigo = '2')),
  ('531520', 'Impuestos asumidos', 'debito', false, (select id from public.cuentas_contables where codigo = '5'))
on conflict (codigo) do nothing;

do $$
begin
  if exists (
    select 1 from public.cuentas_contables
    where codigo in ('152005', '236515', '236525', '236540', '240810', '531520') and not (activo and acepta_movimiento)
  ) then
    raise exception 'Las cuentas 152005, 236515, 236525, 236540, 240810 y 531520 deben estar activas y recibir movimientos antes de aplicar la migración.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Parámetros tributarios (D12): datos con estado "por confirmar"
-- -----------------------------------------------------------------------------
create table public.ajustes_tributarios (
  id smallint primary key default 1 check (id = 1),
  -- Mientras esté "por definir" no se propone ninguna retención.
  regimen_empresa text not null default 'por_definir' check (regimen_empresa in ('por_definir', 'ordinario', 'simple')),
  -- Solo con "si" el IVA de las compras va a su cuenta; si no, queda en el costo.
  iva_descontable text not null default 'por_definir' check (iva_descontable in ('por_definir', 'si', 'no')),
  rut_vigencia_meses smallint not null default 12 check (rut_vigencia_meses between 1 and 120),
  -- Pagos en efectivo por encima de este número de UVT se marcan (T-11). Nulo: no se revisa.
  tope_efectivo_uvt numeric(10, 2) default 100 check (tope_efectivo_uvt > 0),
  actualizado_en timestamptz not null default now()
);
insert into public.ajustes_tributarios (id) values (1);

create table public.uvt (
  anio smallint primary key check (anio between 2020 and 2100),
  valor numeric(12, 2) not null check (valor > 0),
  confirmado boolean not null default false,
  actualizado_en timestamptz not null default now()
);
-- T-20. La de 2027 la carga la contadora cuando la DIAN la publique.
insert into public.uvt (anio, valor) values (2026, 52374);

create table public.tarifas_retencion (
  id bigint generated always as identity primary key,
  concepto text not null check (concepto in ('compras', 'servicios', 'honorarios')),
  -- Compras y servicios dependen de si el proveedor declara renta; honorarios, de si es persona o empresa.
  condicion text not null check (condicion in ('declarante', 'no_declarante', 'juridica', 'natural')),
  -- En porcentaje: 2.5 es 2,5 %.
  tarifa numeric(6, 3) not null check (tarifa > 0 and tarifa < 100),
  -- Desde cuántas UVT aplica. Nulo: falta cargarla; no se propone.
  base_min_uvt numeric(10, 2) check (base_min_uvt >= 0),
  cuenta_id bigint not null references public.cuentas_contables (id) on delete restrict,
  confirmado boolean not null default false,
  actualizado_en timestamptz not null default now(),
  unique (concepto, condicion),
  check ((concepto = 'honorarios') = (condicion in ('juridica', 'natural')))
);
create index tarifas_retencion_cuenta_id_idx on public.tarifas_retencion (cuenta_id);

-- T-5 y T-6 del plan, sin confirmar. La base de honorarios no está en el plan.
insert into public.tarifas_retencion (concepto, condicion, tarifa, base_min_uvt, cuenta_id)
select v.concepto, v.condicion, v.tarifa, v.base, c.id
from (values
  ('compras', 'declarante', 2.5, 10, '236540'),
  ('compras', 'no_declarante', 3.5, 10, '236540'),
  ('servicios', 'declarante', 4, 2, '236525'),
  ('servicios', 'no_declarante', 6, 2, '236525'),
  ('honorarios', 'juridica', 11, null, '236515'),
  ('honorarios', 'natural', 10, null, '236515')
) as v (concepto, condicion, tarifa, base, codigo)
join public.cuentas_contables c on c.codigo = v.codigo;

create trigger tocar_ajustes_tributarios before update on public.ajustes_tributarios for each row execute function privado.tocar_actualizado_en();
create trigger tocar_uvt before update on public.uvt for each row execute function privado.tocar_actualizado_en();
create trigger tocar_tarifas_retencion before update on public.tarifas_retencion for each row execute function privado.tocar_actualizado_en();
create trigger bitacora_ajustes_tributarios after insert or update on public.ajustes_tributarios for each row execute function privado.registrar_bitacora();
create trigger bitacora_tarifas_retencion after insert or update or delete on public.tarifas_retencion for each row execute function privado.registrar_bitacora();

-- -----------------------------------------------------------------------------
-- Proveedor: datos tributarios (nulo = no se sabe) y RUT
-- -----------------------------------------------------------------------------
alter table public.terceros
  add column tipo_persona text check (tipo_persona in ('natural', 'juridica')),
  add column regimen text check (regimen in ('ordinario', 'simple')),
  add column declarante boolean,
  add column responsable_iva boolean,
  add column facturador_electronico boolean,
  add column rut_path text,
  -- La fecha que trae el RUT, no la del día en que se subió.
  add column rut_fecha date,
  add constraint terceros_rut_check check ((rut_path is null) = (rut_fecha is null));

-- A qué tipo de retención corresponde cada categoría de gasto. Nulo: ninguna.
alter table public.categorias_finanzas
  add column concepto_retencion text check (concepto_retencion in ('compras', 'servicios', 'honorarios'));
-- Ejemplo E12 del plan: la cuenta de cobro de quien envuelve es un servicio.
update public.categorias_finanzas set concepto_retencion = 'servicios'
where tipo = 'gasto' and nombre like 'Procesos delegados%';

-- A qué cuenta entran los equipos comprados.
alter table public.ajustes_contables
  add column cuenta_activos_id bigint references public.cuentas_contables (id) on delete restrict;
create index ajustes_contables_activos_idx on public.ajustes_contables (cuenta_activos_id);
update public.ajustes_contables set cuenta_activos_id = (select id from public.cuentas_contables where codigo = '152005');

-- -----------------------------------------------------------------------------
-- Compras: IVA, retención, avisos y equipos
-- -----------------------------------------------------------------------------
alter table public.compras
  -- El IVA que trae la factura, ya incluido en el total.
  add column iva numeric(14, 2) not null default 0 check (iva >= 0),
  -- Cómo estaba el ajuste al registrar: si el IVA fue a su cuenta o al costo.
  add column iva_descontable boolean not null default false,
  -- Lo que se le descontó al proveedor por retención: no se le paga a él.
  add column retenido numeric(14, 2) not null default 0 check (retenido >= 0),
  add column avisos text[] not null default '{}',
  -- Avisos que la administración dio por revisados: [{aviso, nota, por, en}].
  add column avisos_resueltos jsonb not null default '[]'::jsonb,
  add column documento_soporte_numero text,
  add constraint compras_impuestos_check check (iva < total and retenido < total);
create index compras_avisos_idx on public.compras using gin (avisos);

-- Un renglón también puede ser un equipo: ni inventario ni gasto.
do $$
declare
  v_nombre text;
begin
  for v_nombre in
    select conname from pg_constraint
    where conrelid = 'public.compra_lineas'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%destino%'
  loop
    execute format('alter table public.compra_lineas drop constraint %I', v_nombre);
  end loop;
end $$;

alter table public.compra_lineas
  -- La parte del IVA de la compra que le toca a este renglón (en proporción).
  add column iva numeric(14, 2) not null default 0 check (iva >= 0),
  -- Lo que va a la contabilidad: el valor, o el valor sin IVA si el IVA se descuenta.
  add column costo numeric(14, 2);
update public.compra_lineas set costo = valor;
alter table public.compra_lineas
  alter column costo set not null,
  add constraint compra_lineas_costo_check check (costo > 0 and costo <= valor),
  add constraint compra_lineas_destino_check check (destino in ('insumo', 'gasto', 'activo')),
  add constraint compra_lineas_forma_check check (
    (destino = 'insumo' and insumo_id is not null and categoria_id is null
      and cantidad is not null and unidad is not null and cantidad_base is not null)
    or (destino = 'gasto' and categoria_id is not null and insumo_id is null
      and cantidad is null and unidad is null and cantidad_base is null)
    or (destino = 'activo' and insumo_id is null and categoria_id is null
      and cantidad is null and unidad is null and cantidad_base is null
      and length(trim(coalesce(descripcion, ''))) > 0)
  );

create table public.compra_retenciones (
  id bigint generated always as identity primary key,
  compra_id bigint not null references public.compras (id) on delete restrict,
  concepto text not null check (concepto in ('compras', 'servicios', 'honorarios')),
  condicion text not null,
  base numeric(14, 2) not null check (base > 0),
  tarifa numeric(6, 3) not null check (tarifa > 0),
  valor numeric(14, 2) not null check (valor > 0),
  cuenta_id bigint not null references public.cuentas_contables (id) on delete restrict,
  -- Falso: se le pagó completo al proveedor y la empresa asume la retención.
  descontada boolean not null
);
create index compra_retenciones_compra_id_idx on public.compra_retenciones (compra_id);
create index compra_retenciones_cuenta_id_idx on public.compra_retenciones (cuenta_id);

alter table public.compra_pagos
  add column sobre_tope_efectivo boolean not null default false;

-- Equipos comprados. La vida útil y la depreciación llegan en la fase 7.
create table public.activos_fijos (
  id bigint generated always as identity primary key,
  descripcion text not null check (length(trim(descripcion)) > 0),
  fecha_compra date not null,
  costo numeric(14, 2) not null check (costo > 0),
  -- Nula: usa la cuenta general de equipos.
  cuenta_id bigint references public.cuentas_contables (id) on delete restrict,
  compra_linea_id bigint unique references public.compra_lineas (id) on delete restrict,
  estado text not null default 'activo' check (estado in ('activo', 'anulado')),
  creado_en timestamptz not null default now()
);
create index activos_fijos_cuenta_id_idx on public.activos_fijos (cuenta_id);

create trigger bitacora_compra_retenciones after insert or update or delete on public.compra_retenciones for each row execute function privado.registrar_bitacora();
create trigger bitacora_activos_fijos after insert or update or delete on public.activos_fijos for each row execute function privado.registrar_bitacora();

-- -----------------------------------------------------------------------------
-- Contabilidad: reglas nuevas de la compra
-- -----------------------------------------------------------------------------
alter table public.reglas_contables drop constraint reglas_contables_origen_cuenta_check;
alter table public.reglas_contables
  add constraint reglas_contables_origen_cuenta_check
  check (origen_cuenta in ('fija', 'categoria', 'tesoreria', 'producto_ingreso', 'insumo_inventario', 'cuenta_del_item'));

insert into public.reglas_contables (evento, orden, lado, origen_cuenta, cuenta_id, importe, con_tercero) values
  ('compra', 12, 'debito', 'cuenta_del_item', null, 'activo', false),
  ('compra', 25, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '240810'), 'iva_descontable', false),
  ('compra', 27, 'debito', 'fija', (select id from public.cuentas_contables where codigo = '531520'), 'retencion_asumida', false),
  ('compra', 35, 'credito', 'cuenta_del_item', null, 'retencion', true);

-- La anterior, más "cuenta_del_item": la cuenta viene con el importe (la de la
-- tarifa de retención o la del equipo).
create or replace function privado.resolver_cuenta(p_origen text, p_cuenta_id bigint, p_item jsonb)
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

  elsif p_origen = 'insumo_inventario' then
    select coalesce(i.cuenta_inventario_id,
                    case when i.tipo = 'empaque' then a.cuenta_inventario_empaques_id else a.cuenta_inventario_insumos_id end),
           i.nombre
    into v_cuenta, v_nombre
    from public.insumos i cross join public.ajustes_contables a
    where i.id = (p_item ->> 'insumo_id')::bigint;
    if v_cuenta is null then
      raise exception 'No hay cuenta de inventario para «%». Asígnala en Contabilidad › A qué cuenta va cada cosa.',
        coalesce(v_nombre, '?') using errcode = 'P0001';
    end if;
    return v_cuenta;

  elsif p_origen = 'cuenta_del_item' then
    v_cuenta := (p_item ->> 'cuenta_id')::bigint;
    if v_cuenta is null then
      raise exception 'No hay cuenta para «%». Asígnala en Contabilidad › A qué cuenta va cada cosa.',
        coalesce(p_item ->> 'detalle', '?') using errcode = 'P0001';
    end if;
    return v_cuenta;
  end if;

  raise exception 'La regla tiene un origen de cuenta desconocido (%).', p_origen using errcode = 'P0001';
end;
$$;

create or replace function privado.proteger_cuenta_en_uso()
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
    union all
    select 'el inventario de insumos o de empaques' from public.ajustes_contables a
      where new.id in (a.cuenta_inventario_insumos_id, a.cuenta_inventario_empaques_id)
    union all
    select 'el insumo «' || i.nombre || '»' from public.insumos i where i.cuenta_inventario_id = new.id
    union all
    select 'los equipos comprados' from public.ajustes_contables a where a.cuenta_activos_id = new.id
    union all
    select 'el equipo «' || f.descripcion || '»' from public.activos_fijos f where f.cuenta_id = new.id and f.estado = 'activo'
    union all
    select 'la retención por ' || r.concepto from public.tarifas_retencion r where r.cuenta_id = new.id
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

-- -----------------------------------------------------------------------------
-- Cálculo: una sola fuente para la vista previa y para el registro
-- -----------------------------------------------------------------------------
create function privado.uvt_confirmada(p_fecha date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select u.valor from public.uvt u where u.anio = extract(year from p_fecha)::integer and u.confirmado;
$$;

-- ¿Es un pago en efectivo (método ligado a una caja) por encima del tope?
-- Sin UVT confirmada del año o sin tope no se puede saber: responde que no.
create function privado.supera_tope_efectivo(p_metodo_pago_id bigint, p_valor numeric, p_fecha date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p_valor > a.tope_efectivo_uvt * privado.uvt_confirmada(coalesce(p_fecha, privado.hoy_bogota()))
    from public.ajustes_tributarios a
    where exists (
      select 1 from public.metodos_pago m join public.cuentas_tesoreria t on t.id = m.cuenta_tesoreria_id
      where m.id = p_metodo_pago_id and t.tipo = 'caja')
  ), false);
$$;

-- Lo que le falta al soporte de una compra para servir ante impuestos.
create function privado.avisos_soporte(p_tercero_id bigint, p_tipo_soporte text)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_tipo_soporte in ('factura_electronica', 'documento_soporte') then '{}'::text[]
    when t.facturador_electronico is null then array['datos_proveedor_pendientes']
    when t.facturador_electronico then '{}'::text[]
    when t.numero_documento is null or t.rut_path is null then array['falta_rut']
    else array['pendiente_documento_soporte']
  end
  from public.terceros t where t.id = p_tercero_id;
$$;

-- p_datos: lo mismo que recibe registrar_compra, más "iva" y, en "pago", "toda".
-- Devuelve {total, iva, iva_descontable, retenciones, retencion, a_pagar, avisos, regimen_empresa}.
create function privado.calcular_impuestos_compra(p_datos jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_a public.ajustes_tributarios;
  v_t public.terceros;
  v_fecha date := coalesce((p_datos ->> 'fecha')::date, privado.hoy_bogota());
  v_lineas jsonb := case when jsonb_typeof(p_datos -> 'lineas') = 'array' then p_datos -> 'lineas' else '[]'::jsonb end;
  v_pago jsonb := p_datos -> 'pago';
  v_total numeric;
  v_iva numeric := round(coalesce((p_datos ->> 'iva')::numeric, 0), 2);
  v_uvt numeric;
  v_avisos text[] := '{}';
  v_retenciones jsonb := '[]'::jsonb;
  v_retencion numeric := 0;
  v_revisar boolean := false;
  v_grupo record;
  v_condicion text;
  v_tarifa public.tarifas_retencion;
  v_base numeric;
  v_valor numeric;
  v_pagado numeric;
begin
  select * into v_a from public.ajustes_tributarios;
  select * into v_t from public.terceros where id = (p_datos ->> 'tercero_id')::bigint;
  select coalesce(sum(round((l ->> 'valor')::numeric, 2)), 0) into v_total from jsonb_array_elements(v_lineas) l;

  if v_iva < 0 or (v_total > 0 and v_iva >= v_total) then
    raise exception 'El IVA no puede ser igual ni mayor que lo que pagaste.' using errcode = 'P0001';
  end if;

  if v_t.id is not null then
    v_avisos := privado.avisos_soporte(v_t.id, coalesce(nullif(p_datos ->> 'tipo_soporte', ''), 'otro'));
  end if;

  if v_a.regimen_empresa = 'ordinario' and v_total > 0 and v_t.id is not null and v_t.regimen is distinct from 'simple' then
    v_uvt := privado.uvt_confirmada(v_fecha);
    if v_uvt is null then
      v_avisos := v_avisos || 'falta_uvt'::text;
    else
      for v_grupo in
        select x.concepto, sum(x.valor) as bruto
        from (
          select case l ->> 'destino'
                   when 'gasto' then (select k.concepto_retencion from public.categorias_finanzas k
                                      where k.id = (l ->> 'categoria_id')::bigint)
                   else 'compras' end as concepto,
                 round((l ->> 'valor')::numeric, 2) as valor
          from jsonb_array_elements(v_lineas) l
        ) x
        where x.concepto is not null
        group by x.concepto order by x.concepto
      loop
        -- La base es lo comprado sin IVA.
        v_base := round(v_grupo.bruto - v_iva * v_grupo.bruto / v_total, 2);
        v_condicion := case
          when v_grupo.concepto = 'honorarios' then v_t.tipo_persona
          when v_t.declarante then 'declarante'
          when v_t.declarante = false then 'no_declarante'
        end;

        if v_condicion is null then
          -- Falta un dato del proveedor: solo importa si la compra podría llegar a la base.
          if exists (
            select 1 from public.tarifas_retencion r
            where r.concepto = v_grupo.concepto and (r.base_min_uvt is null or v_base >= r.base_min_uvt * v_uvt)
          ) then
            v_revisar := true;
          end if;
          continue;
        end if;

        select * into v_tarifa from public.tarifas_retencion r
        where r.concepto = v_grupo.concepto and r.condicion = v_condicion;
        continue when not found;
        if v_tarifa.base_min_uvt is null then
          v_revisar := true;
          continue;
        end if;
        continue when v_base < v_tarifa.base_min_uvt * v_uvt;
        if not v_tarifa.confirmado then
          v_revisar := true;
          continue;
        end if;

        v_valor := round(v_base * v_tarifa.tarifa / 100);
        continue when v_valor <= 0;
        v_retenciones := v_retenciones || jsonb_build_object(
          'concepto', v_grupo.concepto, 'condicion', v_condicion, 'base', v_base,
          'tarifa', v_tarifa.tarifa, 'valor', v_valor, 'cuenta_id', v_tarifa.cuenta_id);
        v_retencion := v_retencion + v_valor;
      end loop;
      if v_revisar then
        v_avisos := v_avisos || 'retencion_por_revisar'::text;
      end if;
    end if;
  end if;

  if jsonb_typeof(v_pago) = 'object' then
    v_pagado := case
      when coalesce((v_pago ->> 'toda')::boolean, false)
        then v_total - case when coalesce((p_datos ->> 'retencion_descontada')::boolean, false) then v_retencion else 0 end
      else coalesce((v_pago ->> 'valor')::numeric, 0) end;
    if v_pagado > 0 and privado.supera_tope_efectivo(
         (v_pago ->> 'metodo_pago_id')::bigint, v_pagado, coalesce((v_pago ->> 'fecha')::date, v_fecha)) then
      v_avisos := v_avisos || 'efectivo_sobre_tope'::text;
    end if;
  end if;

  return jsonb_build_object(
    'total', v_total, 'iva', v_iva, 'iva_descontable', v_a.iva_descontable = 'si' and v_iva > 0,
    'retenciones', v_retenciones, 'retencion', v_retencion, 'a_pagar', v_total - v_retencion,
    'avisos', to_jsonb(v_avisos), 'regimen_empresa', v_a.regimen_empresa);
end;
$$;

create function privado.sugerir_impuestos_compra(p_datos jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not privado.tiene_permiso('compras') then
    raise exception 'No tienes permiso para registrar compras.' using errcode = '42501';
  end if;
  return privado.calcular_impuestos_compra(p_datos);
end;
$$;

-- Avisos que alguien puede resolver; los demás son marcas que se quedan.
create function privado.avisos_pendientes()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['falta_rut', 'pendiente_documento_soporte', 'datos_proveedor_pendientes', 'retencion_por_revisar', 'falta_uvt'];
$$;

-- -----------------------------------------------------------------------------
-- De registro a hecho contable: la compra con sus impuestos
-- -----------------------------------------------------------------------------
create or replace function privado.armar_compra(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.compras;
  v_proveedor text;
  v_importes jsonb;
  v_retenciones jsonb;
begin
  select * into v_c from public.compras where id = p_id;
  if not found or v_c.estado = 'anulada' then
    return null;
  end if;
  select t.nombre into v_proveedor from public.terceros t where t.id = v_c.tercero_id;

  select jsonb_agg(
    case l.destino
      when 'insumo' then jsonb_build_object(
        'clave', 'insumo', 'valor', l.costo, 'insumo_id', l.insumo_id,
        'detalle', rtrim(rtrim(l.cantidad::text, '0'), '.') || ' ' || l.unidad || ' de ' || i.nombre)
      when 'activo' then jsonb_build_object(
        'clave', 'activo', 'valor', l.costo, 'cuenta_id', coalesce(f.cuenta_id, a.cuenta_activos_id),
        'detalle', l.descripcion)
      else jsonb_build_object(
        'clave', 'gasto', 'valor', l.costo, 'categoria_id', l.categoria_id,
        'detalle', coalesce(l.descripcion, k.nombre))
    end order by l.orden, l.id)
  into v_importes
  from public.compra_lineas l
  cross join public.ajustes_contables a
  left join public.insumos i on i.id = l.insumo_id
  left join public.categorias_finanzas k on k.id = l.categoria_id
  left join public.activos_fijos f on f.compra_linea_id = l.id
  where l.compra_id = p_id;

  -- Cada retención va a su cuenta; si no se le descontó al proveedor, la asume la empresa.
  select coalesce(jsonb_agg(x.item order by x.orden), '[]'::jsonb) into v_retenciones
  from (
    select r.id * 2 as orden, jsonb_build_object(
      'clave', 'retencion', 'valor', r.valor, 'cuenta_id', r.cuenta_id,
      'detalle', 'Retención por ' || r.concepto || ' ' || replace(rtrim(rtrim(r.tarifa::text, '0'), '.'), '.', ',') || ' %') as item
    from public.compra_retenciones r where r.compra_id = p_id
    union all
    select r.id * 2 + 1, jsonb_build_object(
      'clave', 'retencion_asumida', 'valor', r.valor,
      'detalle', 'Retención por ' || r.concepto || ' que no se le descontó al proveedor')
    from public.compra_retenciones r where r.compra_id = p_id and not r.descontada
  ) x;

  return jsonb_build_object(
    'evento', 'compra', 'fecha', v_c.fecha, 'tercero_id', v_c.tercero_id,
    'descripcion', 'Compra #' || p_id || ' · ' || v_proveedor
      || coalesce(' · ' || nullif(trim(v_c.numero_soporte), ''), ''),
    'importes', coalesce(v_importes, '[]'::jsonb)
      || case when v_c.iva_descontable and v_c.iva > 0
              then jsonb_build_array(jsonb_build_object('clave', 'iva_descontable', 'valor', v_c.iva, 'detalle', 'IVA de la factura'))
              else '[]'::jsonb end
      || v_retenciones
      || jsonb_build_object('clave', 'total', 'valor', v_c.total - v_c.retenido)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Saldo de una compra: total menos lo retenido menos lo pagado
-- -----------------------------------------------------------------------------
create or replace function privado.resultado_compra(p_id bigint, p_repetido boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'compra_id', c.id, 'total', c.total, 'retenido', c.retenido, 'pagado', g.pagado,
    'saldo', c.total - c.retenido - g.pagado, 'avisos', to_jsonb(c.avisos),
    'repetido', p_repetido,
    'contabilizada', not exists (
      select 1 from public.cola_contable q
      where q.estado in ('pendiente', 'error')
        and ((q.origen_tabla = 'compras' and q.origen_id = c.id)
          or (q.origen_tabla = 'compra_pagos'
              and q.origen_id in (select p.id from public.compra_pagos p where p.compra_id = c.id)))))
  from public.compras c
  cross join lateral (
    select coalesce(sum(p.valor), 0) as pagado from public.compra_pagos p
    where p.compra_id = c.id and p.estado = 'registrado'
  ) g
  where c.id = p_id;
$$;

create or replace function privado.pagar_compra(
  p_compra_id bigint, p_valor numeric, p_metodo_pago_id bigint, p_fecha date, p_nota text, p_client_uuid uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.compras;
  v_pagado numeric;
  v_valor numeric := round(p_valor, 2);
  v_fecha date := coalesce(p_fecha, privado.hoy_bogota());
  v_tope boolean;
  v_id bigint;
begin
  select * into v_c from public.compras where id = p_compra_id for update;
  if not found then
    raise exception 'La compra no existe.' using errcode = 'P0001';
  end if;
  if v_c.estado = 'anulada' then
    raise exception 'Esa compra está anulada; no recibe pagos.' using errcode = 'P0001';
  end if;
  if v_valor is null or v_valor <= 0 then
    raise exception 'Escribe cuánto pagaste.' using errcode = 'P0001';
  end if;
  select coalesce(sum(p.valor), 0) into v_pagado
  from public.compra_pagos p where p.compra_id = p_compra_id and p.estado = 'registrado';
  if v_valor > v_c.total - v_c.retenido - v_pagado then
    raise exception 'El pago (%) es más de lo que se debe de esta compra (%).',
      privado.pesos(v_valor), privado.pesos(v_c.total - v_c.retenido - v_pagado) using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.metodos_pago m where m.id = p_metodo_pago_id and m.activo) then
    raise exception 'Elige con qué pagaste.' using errcode = 'P0001';
  end if;
  if v_fecha > privado.hoy_bogota() then
    raise exception 'La fecha del pago no puede ser futura.' using errcode = 'P0001';
  end if;
  if v_fecha < v_c.fecha then
    raise exception 'El pago no puede tener una fecha anterior a la de la compra.' using errcode = 'P0001';
  end if;
  perform privado.exigir_mes_abierto(v_fecha);

  v_tope := privado.supera_tope_efectivo(p_metodo_pago_id, v_valor, v_fecha);
  insert into public.compra_pagos (compra_id, fecha, valor, metodo_pago_id, nota, client_uuid, creado_por, sobre_tope_efectivo)
  values (p_compra_id, v_fecha, v_valor, p_metodo_pago_id, nullif(trim(p_nota), ''), p_client_uuid, (select auth.uid()), v_tope)
  returning id into v_id;
  if v_tope and not ('efectivo_sobre_tope' = any (v_c.avisos)) then
    update public.compras set avisos = avisos || 'efectivo_sobre_tope'::text where id = p_compra_id;
  end if;

  perform privado.encolar_contable('pago_compra', 'compra_pagos', v_id, 'contabilizar',
    'Pago de la compra #' || p_compra_id);
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Registrar una compra
-- p_datos, además de lo de antes:
--   "iva": 123500?                    el IVA que trae la factura (ya está en los valores)
--   "retencion_descontada": true?     si se le descontó la retención al proveedor
--   líneas {"destino": "activo", "descripcion": "Congelador", "valor": 2400000}
--   "pago": {"toda": true, …}         paga todo lo que se le debe (sin lo retenido)
-- -----------------------------------------------------------------------------
create or replace function privado.registrar_compra(p_datos jsonb, p_client_uuid uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.compras;
  v_id bigint;
  v_tercero bigint := (p_datos ->> 'tercero_id')::bigint;
  v_proveedor text;
  v_fecha date := coalesce((p_datos ->> 'fecha')::date, privado.hoy_bogota());
  v_soporte text := coalesce(nullif(p_datos ->> 'tipo_soporte', ''), 'otro');
  v_total numeric;
  v_linea jsonb;
  v_orden integer := 0;
  v_cuantas integer;
  v_valor numeric;
  v_cantidad numeric;
  v_unidad text;
  v_base numeric;
  v_mov bigint;
  v_linea_id bigint;
  v_insumo public.insumos;
  v_categoria bigint;
  v_descripcion text;
  v_pago jsonb := p_datos -> 'pago';
  v_imp jsonb;
  v_iva numeric;
  v_iva_resto numeric;
  v_iva_linea numeric;
  v_descontable boolean;
  v_descontada boolean := coalesce((p_datos ->> 'retencion_descontada')::boolean, false);
  v_retencion numeric;
  v_avisos text[];
  v_costo numeric;
  v_pagar numeric;
begin
  if not privado.tiene_permiso('compras') then
    raise exception 'No tienes permiso para registrar compras.' using errcode = '42501';
  end if;
  if p_client_uuid is null then
    raise exception 'Falta el identificador del registro.' using errcode = 'P0001';
  end if;
  select c.id into v_id from public.compras c where c.client_uuid = p_client_uuid;
  if found then
    return privado.resultado_compra(v_id, true);
  end if;

  select t.nombre into v_proveedor from public.terceros t where t.id = v_tercero and t.activo;
  if not found then
    raise exception 'Elige a quién le compraste.' using errcode = 'P0001';
  end if;
  if v_fecha > privado.hoy_bogota() then
    raise exception 'La fecha no puede ser futura.' using errcode = 'P0001';
  end if;
  perform privado.exigir_mes_abierto(v_fecha);
  if v_soporte not in ('factura_electronica', 'documento_soporte', 'cuenta_cobro', 'tiquete', 'otro') then
    raise exception 'Elige qué papel te dieron por la compra.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_datos -> 'lineas') is distinct from 'array' or jsonb_array_length(p_datos -> 'lineas') = 0 then
    raise exception 'Agrega al menos una cosa comprada.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_datos -> 'lineas') l
    where coalesce(round((l ->> 'valor')::numeric, 2), 0) <= 0
  ) then
    raise exception 'Escribe cuánto pagaste por cada cosa.' using errcode = 'P0001';
  end if;
  v_cuantas := jsonb_array_length(p_datos -> 'lineas');
  select sum(round((l ->> 'valor')::numeric, 2)) into v_total from jsonb_array_elements(p_datos -> 'lineas') l;

  -- La base calcula; del cliente solo se toma si la retención se descontó.
  v_imp := privado.calcular_impuestos_compra(p_datos || jsonb_build_object('fecha', v_fecha, 'pago', null));
  v_iva := (v_imp ->> 'iva')::numeric;
  v_descontable := (v_imp ->> 'iva_descontable')::boolean;
  v_retencion := (v_imp ->> 'retencion')::numeric;
  select coalesce(array_agg(a), '{}') into v_avisos from jsonb_array_elements_text(v_imp -> 'avisos') a;
  if v_retencion > 0 and not v_descontada then
    v_avisos := v_avisos || 'retencion_no_descontada'::text;
  end if;

  insert into public.compras (
    tercero_id, fecha, tipo_soporte, numero_soporte, nota, total, client_uuid, creado_por,
    iva, iva_descontable, retenido, avisos)
  values (v_tercero, v_fecha, v_soporte, nullif(trim(p_datos ->> 'numero_soporte'), ''),
          nullif(trim(p_datos ->> 'nota'), ''), v_total, p_client_uuid, (select auth.uid()),
          v_iva, v_descontable, case when v_descontada then v_retencion else 0 end, v_avisos)
  on conflict (client_uuid) do nothing
  returning * into v_c;
  if v_c.id is null then
    select c.id into v_id from public.compras c where c.client_uuid = p_client_uuid;
    return privado.resultado_compra(v_id, true);
  end if;
  update public.terceros set es_proveedor = true where id = v_tercero and not es_proveedor;

  insert into public.compra_retenciones (compra_id, concepto, condicion, base, tarifa, valor, cuenta_id, descontada)
  select v_c.id, r ->> 'concepto', r ->> 'condicion', (r ->> 'base')::numeric, (r ->> 'tarifa')::numeric,
         (r ->> 'valor')::numeric, (r ->> 'cuenta_id')::bigint, v_descontada
  from jsonb_array_elements(v_imp -> 'retenciones') r;

  v_iva_resto := v_iva;
  for v_linea in select * from jsonb_array_elements(p_datos -> 'lineas') loop
    v_orden := v_orden + 1;
    v_valor := round((v_linea ->> 'valor')::numeric, 2);
    -- El IVA de la factura se reparte en proporción; el último renglón lleva el resto.
    v_iva_linea := case when v_orden = v_cuantas then v_iva_resto else round(v_iva * v_valor / v_total, 2) end;
    v_iva_linea := least(greatest(v_iva_linea, 0), v_valor - 0.01);
    v_iva_resto := v_iva_resto - v_iva_linea;
    v_costo := v_valor - case when v_descontable then v_iva_linea else 0 end;

    if v_linea ->> 'destino' = 'insumo' then
      select * into v_insumo from public.insumos where id = (v_linea ->> 'insumo_id')::bigint for update;
      if not found or not v_insumo.activo or v_insumo.tipo = 'proceso' then
        raise exception 'Elige el insumo o empaque que compraste.' using errcode = 'P0001';
      end if;
      v_cantidad := (v_linea ->> 'cantidad')::numeric;
      v_unidad := v_linea ->> 'unidad';
      if v_cantidad is null or v_cantidad <= 0 then
        raise exception 'Escribe cuánto compraste de «%».', v_insumo.nombre using errcode = 'P0001';
      end if;
      if v_unidad is null or v_unidad not in ('g', 'kg', 'ml', 'l', 'und') then
        raise exception 'Elige la unidad de «%».', v_insumo.nombre using errcode = 'P0001';
      end if;
      -- La primera compra define en qué se lleva la existencia; después ya no cambia.
      if v_insumo.unidad_base is null then
        update public.insumos set unidad_base = v_unidad where id = v_insumo.id;
        v_insumo.unidad_base := v_unidad;
      end if;
      v_base := privado.convertir_unidad(v_cantidad, v_unidad, v_insumo.unidad_base);
      if v_base is null then
        raise exception '«%» se lleva en %; no se puede comprar en %.', v_insumo.nombre, v_insumo.unidad_base, v_unidad
          using errcode = 'P0001';
      end if;
      if round(v_base, 4) <= 0 then
        raise exception 'La cantidad de «%» es demasiado pequeña.', v_insumo.nombre using errcode = 'P0001';
      end if;

      insert into public.movimientos_inventario (fecha, tipo, insumo_id, cantidad, motivo, compra_id)
      values (v_fecha, 'entrada', v_insumo.id, v_base, 'Compra #' || v_c.id || ' · ' || v_proveedor, v_c.id)
      returning id into v_mov;
      insert into public.compra_lineas (
        compra_id, orden, destino, insumo_id, cantidad, unidad, cantidad_base, valor, iva, costo, movimiento_inventario_id)
      values (v_c.id, v_orden, 'insumo', v_insumo.id, v_cantidad, v_unidad, v_base, v_valor, v_iva_linea, v_costo, v_mov);

    elsif v_linea ->> 'destino' = 'gasto' then
      select k.id into v_categoria from public.categorias_finanzas k
      where k.id = (v_linea ->> 'categoria_id')::bigint and k.tipo = 'gasto' and k.activo and k.uso = 'libre';
      if not found then
        raise exception 'Elige en qué se gastó.' using errcode = 'P0001';
      end if;
      insert into public.compra_lineas (compra_id, orden, destino, categoria_id, descripcion, valor, iva, costo)
      values (v_c.id, v_orden, 'gasto', v_categoria, nullif(trim(v_linea ->> 'descripcion'), ''), v_valor, v_iva_linea, v_costo);

    elsif v_linea ->> 'destino' = 'activo' then
      v_descripcion := nullif(trim(regexp_replace(coalesce(v_linea ->> 'descripcion', ''), '\s+', ' ', 'g')), '');
      if v_descripcion is null then
        raise exception 'Escribe qué equipo compraste.' using errcode = 'P0001';
      end if;
      insert into public.compra_lineas (compra_id, orden, destino, descripcion, valor, iva, costo)
      values (v_c.id, v_orden, 'activo', v_descripcion, v_valor, v_iva_linea, v_costo)
      returning id into v_linea_id;
      insert into public.activos_fijos (descripcion, fecha_compra, costo, compra_linea_id)
      values (v_descripcion, v_fecha, v_costo, v_linea_id);

    else
      raise exception 'Cada cosa comprada debe ser un insumo, un gasto o un equipo.' using errcode = 'P0001';
    end if;
  end loop;

  -- Con las líneas ya guardadas: si falta una cuenta queda "por contabilizar".
  perform privado.encolar_contable('compra', 'compras', v_c.id, 'contabilizar', 'Compra #' || v_c.id || ' · ' || v_proveedor);

  if jsonb_typeof(v_pago) = 'object' then
    v_pagar := case when coalesce((v_pago ->> 'toda')::boolean, false) then v_c.total - v_c.retenido
                    else coalesce((v_pago ->> 'valor')::numeric, 0) end;
    if v_pagar > 0 then
      perform privado.pagar_compra(
        v_c.id, v_pagar, (v_pago ->> 'metodo_pago_id')::bigint,
        coalesce((v_pago ->> 'fecha')::date, v_fecha), v_pago ->> 'nota', gen_random_uuid());
    end if;
  end if;

  return privado.resultado_compra(v_c.id, false);
end;
$$;

-- -----------------------------------------------------------------------------
-- Anular: además deshace las marcas y los equipos
-- -----------------------------------------------------------------------------
create or replace function privado.anular_pago_compra(p_pago_id bigint, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.compra_pagos;
  v_motivo text := nullif(trim(p_motivo), '');
begin
  if not (privado.es_admin() or privado.tiene_permiso('contabilidad')) then
    raise exception 'Solo la administración puede anular un pago.' using errcode = '42501';
  end if;
  if v_motivo is null then
    raise exception 'Escribe por qué se anula.' using errcode = 'P0001';
  end if;
  select * into v_p from public.compra_pagos where id = p_pago_id for update;
  if not found then
    raise exception 'El pago no existe.' using errcode = 'P0001';
  end if;
  if v_p.estado = 'anulado' then
    return privado.resultado_compra(v_p.compra_id, true);
  end if;

  perform privado.deshacer_contable('compra_pagos', v_p.id, 'pago anulado: ' || v_motivo);
  update public.compra_pagos
  set estado = 'anulado', anulado_en = now(), anulado_por = (select auth.uid()), motivo_anulacion = v_motivo
  where id = v_p.id;
  -- Si era el único pago en efectivo sobre el tope, la compra deja de estar marcada.
  if v_p.sobre_tope_efectivo and not exists (
    select 1 from public.compra_pagos p
    where p.compra_id = v_p.compra_id and p.estado = 'registrado' and p.sobre_tope_efectivo
  ) then
    update public.compras set avisos = array_remove(avisos, 'efectivo_sobre_tope') where id = v_p.compra_id;
  end if;
  return privado.resultado_compra(v_p.compra_id, false);
end;
$$;

create or replace function privado.anular_compra(p_id bigint, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.compras;
  v_motivo text := nullif(trim(p_motivo), '');
  v_pago record;
  v_pagos integer := 0;
  v_negativos jsonb;
begin
  if not (privado.es_admin() or privado.tiene_permiso('contabilidad')) then
    raise exception 'Solo la administración puede anular una compra.' using errcode = '42501';
  end if;
  if v_motivo is null then
    raise exception 'Escribe por qué se anula.' using errcode = 'P0001';
  end if;
  select * into v_c from public.compras where id = p_id for update;
  if not found then
    raise exception 'La compra no existe.' using errcode = 'P0001';
  end if;
  if v_c.estado = 'anulada' then
    return jsonb_build_object('compra_id', v_c.id, 'pagos_anulados', 0, 'quedaron_en_negativo', '[]'::jsonb, 'repetido', true);
  end if;

  -- Primero los pagos (vuelve la plata), después la compra.
  for v_pago in select p.id from public.compra_pagos p where p.compra_id = p_id and p.estado = 'registrado' order by p.id loop
    perform privado.deshacer_contable('compra_pagos', v_pago.id, 'compra anulada: ' || v_motivo);
    update public.compra_pagos
    set estado = 'anulado', anulado_en = now(), anulado_por = (select auth.uid()),
        motivo_anulacion = 'Compra anulada: ' || v_motivo
    where id = v_pago.id;
    v_pagos := v_pagos + 1;
  end loop;
  perform privado.deshacer_contable('compras', p_id, 'compra anulada: ' || v_motivo);

  -- El libro de inventario no se borra: lo comprado sale con un ajuste.
  insert into public.movimientos_inventario (tipo, insumo_id, cantidad, motivo, compra_id)
  select 'ajuste', l.insumo_id, -l.cantidad_base, 'Compra #' || p_id || ' anulada: ' || v_motivo, p_id
  from public.compra_lineas l where l.compra_id = p_id and l.destino = 'insumo' order by l.orden, l.id;

  -- Los equipos de esta compra dejan de contar.
  update public.activos_fijos set estado = 'anulado'
  where compra_linea_id in (select l.id from public.compra_lineas l where l.compra_id = p_id);

  update public.compras
  set estado = 'anulada', anulada_en = now(), anulada_por = (select auth.uid()), motivo_anulacion = v_motivo
  where id = p_id;

  select coalesce(jsonb_agg(x.nombre order by x.nombre), '[]'::jsonb) into v_negativos from (
    select i.nombre from public.insumos i
    where i.id in (select l.insumo_id from public.compra_lineas l where l.compra_id = p_id and l.destino = 'insumo')
      and (select coalesce(sum(m.cantidad), 0) from public.movimientos_inventario m where m.insumo_id = i.id) < 0
  ) x;

  return jsonb_build_object('compra_id', p_id, 'pagos_anulados', v_pagos, 'quedaron_en_negativo', v_negativos, 'repetido', false);
end;
$$;

-- -----------------------------------------------------------------------------
-- Resolver avisos
-- -----------------------------------------------------------------------------
-- El documento soporte se hace por fuera (fase 9); aquí solo se anota que ya existe.
create function privado.marcar_documento_soporte(p_compra_id bigint, p_numero text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_numero text := nullif(trim(p_numero), '');
begin
  perform privado.exigir_edicion_contable();
  if v_numero is null then
    raise exception 'Escribe el número del documento soporte.' using errcode = 'P0001';
  end if;
  update public.compras
  set documento_soporte_numero = v_numero,
      avisos = (select coalesce(array_agg(a), '{}') from unnest(avisos) a
                where a not in ('falta_rut', 'pendiente_documento_soporte', 'datos_proveedor_pendientes'))
  where id = p_compra_id and estado = 'registrada';
  if not found then
    raise exception 'La compra no existe o está anulada.' using errcode = 'P0001';
  end if;
  return privado.resultado_compra(p_compra_id, false);
end;
$$;

-- Dar por revisado un aviso pendiente, dejando escrito por qué.
create function privado.resolver_aviso_compra(p_compra_id bigint, p_aviso text, p_nota text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nota text := nullif(trim(p_nota), '');
begin
  perform privado.exigir_edicion_contable();
  if p_aviso is null or not (p_aviso = any (privado.avisos_pendientes())) then
    raise exception 'Ese aviso no se puede dar por revisado.' using errcode = 'P0001';
  end if;
  if v_nota is null then
    raise exception 'Escribe qué se revisó.' using errcode = 'P0001';
  end if;
  update public.compras
  set avisos = array_remove(avisos, p_aviso),
      avisos_resueltos = avisos_resueltos || jsonb_build_object(
        'aviso', p_aviso, 'nota', v_nota, 'por', (select auth.uid()), 'en', now())
  where id = p_compra_id and p_aviso = any (avisos);
  if not found then
    raise exception 'La compra no tiene ese aviso.' using errcode = 'P0001';
  end if;
  return privado.resultado_compra(p_compra_id, false);
end;
$$;

-- Cuando se completan los datos o el RUT del proveedor, sus compras con avisos
-- de soporte se vuelven a revisar solas.
create function privado.refrescar_avisos_soporte()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.compras c
  set avisos = (select coalesce(array_agg(a), '{}') from unnest(c.avisos) a
                where a not in ('falta_rut', 'pendiente_documento_soporte', 'datos_proveedor_pendientes'))
               || privado.avisos_soporte(c.tercero_id, c.tipo_soporte)
  where c.tercero_id = new.id and c.estado = 'registrada' and c.documento_soporte_numero is null
    and c.avisos && array['falta_rut', 'pendiente_documento_soporte', 'datos_proveedor_pendientes'];
  return null;
end;
$$;
create trigger refrescar_avisos_soporte
after update of facturador_electronico, numero_documento, rut_path on public.terceros
for each row execute function privado.refrescar_avisos_soporte();

-- -----------------------------------------------------------------------------
-- Proveedor: crear y completar con sus datos tributarios
-- p_datos: {"nombre", "tipo_documento"?, "numero_documento"?, "telefono"?,
--           "tipo_persona"?, "regimen"?, "declarante"?, "responsable_iva"?, "facturador_electronico"?}
-- -----------------------------------------------------------------------------
create function privado.validar_datos_tributarios(p_datos jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_datos ->> 'tipo_persona' is not null and p_datos ->> 'tipo_persona' not in ('natural', 'juridica') then
    raise exception 'Elige si es una persona o una empresa.' using errcode = 'P0001';
  end if;
  if p_datos ->> 'regimen' is not null and p_datos ->> 'regimen' not in ('ordinario', 'simple') then
    raise exception 'El régimen del proveedor no es válido.' using errcode = 'P0001';
  end if;
end;
$$;

create function privado.crear_proveedor(p_datos jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform privado.validar_datos_tributarios(p_datos);
  -- La de siempre: valida permisos y nombre, y no duplica.
  v_id := privado.crear_proveedor(
    p_datos ->> 'nombre', p_datos ->> 'tipo_documento', p_datos ->> 'numero_documento', p_datos ->> 'telefono');
  -- Si ya existía, solo se completa lo que no se sabía.
  update public.terceros
  set tipo_persona = coalesce(tipo_persona, p_datos ->> 'tipo_persona'),
      regimen = coalesce(regimen, p_datos ->> 'regimen'),
      declarante = coalesce(declarante, (p_datos ->> 'declarante')::boolean),
      responsable_iva = coalesce(responsable_iva, (p_datos ->> 'responsable_iva')::boolean),
      facturador_electronico = coalesce(facturador_electronico, (p_datos ->> 'facturador_electronico')::boolean)
  where id = v_id;
  return v_id;
end;
$$;

-- Corrige los datos tributarios de un proveedor. Las claves que no vienen no se
-- tocan; una clave en nulo vuelve a "no se sabe". El documento solo se completa.
create function privado.actualizar_proveedor(p_id bigint, p_datos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_numero text := nullif(regexp_replace(coalesce(p_datos ->> 'numero_documento', ''), '[^0-9A-Za-z]', '', 'g'), '');
  v_tipo text := case when v_numero is null then null else coalesce(nullif(p_datos ->> 'tipo_documento', ''), 'NIT') end;
begin
  if not (privado.tiene_permiso('compras') or privado.tiene_permiso('contabilidad')) then
    raise exception 'No tienes permiso para cambiar los datos de un proveedor.' using errcode = '42501';
  end if;
  perform privado.validar_datos_tributarios(p_datos);
  if v_tipo is not null and v_tipo not in ('NIT', 'CC', 'CE', 'PAS', 'OTRO') then
    raise exception 'El tipo de documento no es válido.' using errcode = 'P0001';
  end if;
  if v_numero is not null and exists (
    select 1 from public.terceros t where t.tipo_documento = v_tipo and t.numero_documento = v_numero and t.id <> p_id
  ) then
    raise exception 'Ya hay otro tercero con ese documento.' using errcode = 'P0001';
  end if;

  update public.terceros
  set tipo_documento = case when numero_documento is null then v_tipo else tipo_documento end,
      numero_documento = coalesce(numero_documento, v_numero),
      telefono = coalesce(telefono, nullif(trim(p_datos ->> 'telefono'), '')),
      tipo_persona = case when p_datos ? 'tipo_persona' then p_datos ->> 'tipo_persona' else tipo_persona end,
      regimen = case when p_datos ? 'regimen' then p_datos ->> 'regimen' else regimen end,
      declarante = case when p_datos ? 'declarante' then (p_datos ->> 'declarante')::boolean else declarante end,
      responsable_iva = case when p_datos ? 'responsable_iva' then (p_datos ->> 'responsable_iva')::boolean else responsable_iva end,
      facturador_electronico = case when p_datos ? 'facturador_electronico'
                                    then (p_datos ->> 'facturador_electronico')::boolean else facturador_electronico end
  where id = p_id;
  if not found then
    raise exception 'El proveedor no existe.' using errcode = 'P0001';
  end if;
end;
$$;

create function privado.adjuntar_rut(p_tercero_id bigint, p_path text, p_fecha date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (privado.tiene_permiso('compras') or privado.tiene_permiso('contabilidad')) then
    raise exception 'No tienes permiso para adjuntar el RUT.' using errcode = '42501';
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> (select auth.uid())::text then
    raise exception 'El RUT debe estar en tu carpeta.' using errcode = 'P0001';
  end if;
  if p_fecha is null then
    raise exception 'Escribe la fecha que trae el RUT.' using errcode = 'P0001';
  end if;
  if p_fecha > privado.hoy_bogota() then
    raise exception 'La fecha del RUT no puede ser futura.' using errcode = 'P0001';
  end if;
  update public.terceros set rut_path = p_path, rut_fecha = p_fecha where id = p_tercero_id;
  if not found then
    raise exception 'El proveedor no existe.' using errcode = 'P0001';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Parámetros: los cambia quien configura la contabilidad
-- -----------------------------------------------------------------------------
create function privado.guardar_ajustes_tributarios(p_datos jsonb)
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
                               else tope_efectivo_uvt end;
exception when check_violation then
  raise exception 'Alguno de los valores no es válido.' using errcode = 'P0001';
end;
$$;

create function privado.guardar_uvt(p_anio integer, p_valor numeric, p_confirmado boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  if p_anio is null or p_anio not between 2020 and 2100 then
    raise exception 'Escribe el año de la UVT.' using errcode = 'P0001';
  end if;
  if p_valor is null or p_valor <= 0 then
    raise exception 'Escribe el valor de la UVT.' using errcode = 'P0001';
  end if;
  insert into public.uvt (anio, valor, confirmado) values (p_anio, p_valor, coalesce(p_confirmado, false))
  on conflict (anio) do update set valor = excluded.valor, confirmado = excluded.confirmado;
end;
$$;

create function privado.guardar_tarifa_retencion(
  p_id bigint, p_tarifa numeric, p_base_min_uvt numeric, p_cuenta_id bigint, p_confirmado boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  if p_tarifa is null or p_tarifa <= 0 or p_tarifa >= 100 then
    raise exception 'Escribe la tarifa en porcentaje (por ejemplo 2,5).' using errcode = 'P0001';
  end if;
  if p_base_min_uvt is not null and p_base_min_uvt < 0 then
    raise exception 'La base no puede ser negativa.' using errcode = 'P0001';
  end if;
  if coalesce(p_confirmado, false) and p_base_min_uvt is null then
    raise exception 'Para confirmar la tarifa escribe desde cuántas UVT aplica (0 si aplica siempre).' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.cuentas_contables c where c.id = p_cuenta_id and c.activo and c.acepta_movimiento) then
    raise exception 'Elige una cuenta activa que reciba movimientos.' using errcode = 'P0001';
  end if;
  update public.tarifas_retencion
  set tarifa = p_tarifa, base_min_uvt = p_base_min_uvt, cuenta_id = p_cuenta_id, confirmado = coalesce(p_confirmado, false)
  where id = p_id;
  if not found then
    raise exception 'La tarifa no existe.' using errcode = 'P0001';
  end if;
end;
$$;

create function privado.asignar_concepto_retencion(p_categoria_id bigint, p_concepto text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  if p_concepto is not null and p_concepto not in ('compras', 'servicios', 'honorarios') then
    raise exception 'Ese tipo de retención no existe.' using errcode = 'P0001';
  end if;
  update public.categorias_finanzas set concepto_retencion = p_concepto where id = p_categoria_id and tipo = 'gasto';
  if not found then
    raise exception 'La categoría no existe.' using errcode = 'P0001';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Consultas: lo mismo de antes, con impuestos y avisos
-- -----------------------------------------------------------------------------
drop function public.lista_compras(date, date, boolean);
drop function privado.lista_compras(date, date, boolean);

-- p_por_pagar = true: todas las que tienen saldo. p_pendientes = true: todas las
-- que tienen algún aviso por resolver. En ambos casos sin mirar fechas.
create function privado.lista_compras(p_desde date, p_hasta date, p_por_pagar boolean, p_pendientes boolean)
returns table (
  id bigint, fecha date, tercero_id bigint, proveedor text, tipo_soporte text, numero_soporte text,
  tiene_soporte boolean, total numeric, pagado numeric, saldo numeric, estado text, resumen text,
  retenido numeric, iva numeric, avisos text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform privado.exigir_ver_compras();
  return query
  select c.id, c.fecha, c.tercero_id, t.nombre, c.tipo_soporte, c.numero_soporte,
         c.soporte_path is not null, c.total, g.pagado, c.total - c.retenido - g.pagado, c.estado,
         (select string_agg(x.nombre, ', ' order by x.orden) from (
            select coalesce(i.nombre, l.descripcion, k.nombre) as nombre, l.orden
            from public.compra_lineas l
            left join public.insumos i on i.id = l.insumo_id
            left join public.categorias_finanzas k on k.id = l.categoria_id
            where l.compra_id = c.id order by l.orden, l.id limit 4) x),
         c.retenido, c.iva, c.avisos
  from public.compras c
  join public.terceros t on t.id = c.tercero_id
  cross join lateral (
    select coalesce(sum(p.valor), 0) as pagado from public.compra_pagos p
    where p.compra_id = c.id and p.estado = 'registrado'
  ) g
  where case
    when coalesce(p_pendientes, false) then c.estado = 'registrada' and c.avisos && privado.avisos_pendientes()
    when coalesce(p_por_pagar, false) then c.estado = 'registrada' and c.total - c.retenido - g.pagado > 0
    else c.fecha between p_desde and p_hasta end
  order by c.fecha desc, c.id desc;
end;
$$;

create or replace function privado.detalle_compra(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_contable boolean := privado.ve_contabilidad();
  v_resultado jsonb;
begin
  perform privado.exigir_ver_compras();
  select jsonb_build_object(
    'id', c.id, 'fecha', c.fecha, 'tercero_id', c.tercero_id, 'proveedor', t.nombre,
    'tipo_soporte', c.tipo_soporte, 'numero_soporte', c.numero_soporte, 'soporte_path', c.soporte_path,
    'nota', c.nota, 'total', c.total, 'estado', c.estado, 'anulada_en', c.anulada_en,
    'motivo_anulacion', c.motivo_anulacion, 'creado_en', c.creado_en,
    'registrada_por', (select nullif(pf.nombre, '') from public.perfiles pf where pf.id = c.creado_por),
    'iva', c.iva, 'iva_descontable', c.iva_descontable, 'retenido', c.retenido,
    'avisos', to_jsonb(c.avisos),
    'avisos_resueltos', (
      select coalesce(jsonb_agg(jsonb_build_object('aviso', r ->> 'aviso', 'nota', r ->> 'nota', 'en', r ->> 'en')), '[]'::jsonb)
      from jsonb_array_elements(c.avisos_resueltos) r),
    'documento_soporte_numero', c.documento_soporte_numero,
    'pagado', g.pagado, 'saldo', case when c.estado = 'anulada' then 0 else c.total - c.retenido - g.pagado end,
    'comprobante_id', case when v_contable then k.id end,
    'comprobante', case when v_contable then k.tipo || '-' || k.numero end,
    'por_contabilizar', v_contable and exists (
      select 1 from public.cola_contable q
      where q.estado in ('pendiente', 'error')
        and ((q.origen_tabla = 'compras' and q.origen_id = c.id)
          or (q.origen_tabla = 'compra_pagos'
              and q.origen_id in (select p.id from public.compra_pagos p where p.compra_id = c.id)))),
    'lineas', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'destino', l.destino, 'insumo_id', l.insumo_id, 'categoria_id', l.categoria_id,
        'nombre', coalesce(i.nombre, cat.nombre, l.descripcion), 'descripcion', l.descripcion,
        'cantidad', l.cantidad, 'unidad', l.unidad, 'cantidad_base', l.cantidad_base, 'unidad_base', i.unidad_base,
        'valor', l.valor, 'costo_unitario', l.costo_unitario
      ) order by l.orden, l.id), '[]'::jsonb)
      from public.compra_lineas l
      left join public.insumos i on i.id = l.insumo_id
      left join public.categorias_finanzas cat on cat.id = l.categoria_id
      where l.compra_id = c.id),
    'retenciones', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'concepto', r.concepto, 'base', r.base, 'tarifa', r.tarifa, 'valor', r.valor, 'descontada', r.descontada
      ) order by r.id), '[]'::jsonb)
      from public.compra_retenciones r where r.compra_id = c.id),
    'pagos', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'fecha', p.fecha, 'valor', p.valor, 'metodo_pago_id', p.metodo_pago_id, 'metodo', m.nombre,
        'nota', p.nota, 'estado', p.estado, 'motivo_anulacion', p.motivo_anulacion,
        'sobre_tope_efectivo', p.sobre_tope_efectivo,
        'comprobante_id', case when v_contable then kp.id end,
        'comprobante', case when v_contable then kp.tipo || '-' || kp.numero end
      ) order by p.fecha, p.id), '[]'::jsonb)
      from public.compra_pagos p
      join public.metodos_pago m on m.id = p.metodo_pago_id
      left join public.comprobantes kp on kp.id = privado.comprobante_vigente('compra_pagos', p.id)
      where p.compra_id = c.id)
  ) into v_resultado
  from public.compras c
  join public.terceros t on t.id = c.tercero_id
  left join public.comprobantes k on k.id = privado.comprobante_vigente('compras', c.id)
  cross join lateral (
    select coalesce(sum(p.valor), 0) as pagado from public.compra_pagos p
    where p.compra_id = c.id and p.estado = 'registrado'
  ) g
  where c.id = p_id;

  if v_resultado is null then
    raise exception 'La compra no existe.' using errcode = 'P0001';
  end if;
  return v_resultado;
end;
$$;

create or replace function privado.saldos_proveedores()
returns table (tercero_id bigint, nombre text, compras numeric, pagado numeric, saldo numeric, compras_abiertas integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform privado.exigir_ver_compras();
  return query
  select t.id, t.nombre, sum(c.total), sum(g.pagado), sum(c.total - c.retenido - g.pagado),
         count(*) filter (where c.total - c.retenido - g.pagado > 0)::integer
  from public.compras c
  join public.terceros t on t.id = c.tercero_id
  cross join lateral (
    select coalesce(sum(p.valor), 0) as pagado from public.compra_pagos p
    where p.compra_id = c.id and p.estado = 'registrado'
  ) g
  where c.estado = 'registrada'
  group by t.id
  having sum(c.total - c.retenido - g.pagado) > 0
  order by sum(c.total - c.retenido - g.pagado) desc, t.nombre;
end;
$$;

-- Equipos comprados, con la compra de la que vienen.
create function privado.lista_activos()
returns table (
  id bigint, descripcion text, fecha_compra date, costo numeric, estado text,
  compra_id bigint, proveedor text, cuenta text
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
  select f.id, f.descripcion, f.fecha_compra, f.costo, f.estado, c.id, t.nombre, k.codigo || ' ' || k.nombre
  from public.activos_fijos f
  cross join public.ajustes_contables a
  left join public.compra_lineas l on l.id = f.compra_linea_id
  left join public.compras c on c.id = l.compra_id
  left join public.terceros t on t.id = c.tercero_id
  left join public.cuentas_contables k on k.id = coalesce(f.cuenta_id, a.cuenta_activos_id)
  order by f.fecha_compra desc, f.id desc;
end;
$$;

-- -----------------------------------------------------------------------------
-- Aviso antes de pagar: ahora también dice si el efectivo pasa del tope
-- -----------------------------------------------------------------------------
drop function public.aviso_saldo_pago(bigint, numeric);
drop function privado.aviso_saldo_pago(bigint, numeric);

create function privado.aviso_saldo_pago(p_metodo_pago_id bigint, p_valor numeric, p_fecha date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_nombre text;
  v_tipo text;
  v_saldo numeric;
  v_fecha date := coalesce(p_fecha, privado.hoy_bogota());
begin
  if not (privado.ve_contabilidad() or privado.tiene_permiso('finanzas') or privado.tiene_permiso('compras')) then
    return null;
  end if;
  if p_valor is null or p_valor <= 0 then
    return null;
  end if;

  select t.id, t.nombre, t.tipo into v_id, v_nombre, v_tipo
  from public.metodos_pago m
  join public.cuentas_tesoreria t on t.id = m.cuenta_tesoreria_id
  where m.id = p_metodo_pago_id;
  if v_id is null then
    return null;
  end if;

  v_saldo := privado.saldo_tesoreria(v_id);
  return jsonb_build_object(
    'cuenta', v_nombre,
    'queda_negativo', v_saldo - p_valor < 0,
    'saldo', case when privado.ve_tesoreria(v_tipo) then v_saldo end,
    'sobre_tope_efectivo', privado.supera_tope_efectivo(p_metodo_pago_id, p_valor, v_fecha),
    'tope_efectivo', (select a.tope_efectivo_uvt * privado.uvt_confirmada(v_fecha) from public.ajustes_tributarios a)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Contabilidad: asignar cuentas y mapa, ahora con los equipos y la retención
-- -----------------------------------------------------------------------------
create or replace function privado.asignar_cuenta(p_que text, p_id bigint, p_destino bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  if p_que in ('categoria', 'producto', 'inventario_insumos', 'inventario_empaques', 'insumo', 'activos') and p_destino is not null
     and not exists (select 1 from public.cuentas_contables where id = p_destino and activo and acepta_movimiento) then
    raise exception 'Elige una cuenta activa que reciba movimientos.' using errcode = 'P0001';
  end if;

  if p_que = 'categoria' then
    update public.categorias_finanzas set cuenta_id = p_destino where id = p_id;
  elsif p_que = 'producto' then
    update public.productos set cuenta_ingreso_id = p_destino where id = p_id;
  elsif p_que = 'metodo_pago' then
    update public.metodos_pago set cuenta_tesoreria_id = p_destino where id = p_id;
  elsif p_que = 'inventario_insumos' then
    update public.ajustes_contables set cuenta_inventario_insumos_id = p_destino;
  elsif p_que = 'inventario_empaques' then
    update public.ajustes_contables set cuenta_inventario_empaques_id = p_destino;
  elsif p_que = 'insumo' then
    -- Sin cuenta propia vuelve a la de su tipo.
    update public.insumos set cuenta_inventario_id = p_destino where id = p_id;
  elsif p_que = 'activos' then
    update public.ajustes_contables set cuenta_activos_id = p_destino;
  else
    raise exception 'No sé asignar cuentas a "%".', p_que using errcode = 'P0001';
  end if;
  if not found then
    raise exception 'No se encontró el registro.' using errcode = 'P0001';
  end if;
  return privado.procesar_cola();
end;
$$;

create or replace function privado.mapa_contable()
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
        'id', c.id, 'nombre', c.nombre, 'tipo', c.tipo, 'uso', c.uso, 'activo', c.activo, 'cuenta_id', c.cuenta_id,
        'concepto_retencion', c.concepto_retencion
      ) order by c.tipo, c.nombre), '[]'::jsonb) from public.categorias_finanzas c),
    'metodos_pago', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'nombre', m.nombre, 'activo', m.activo, 'cuenta_tesoreria_id', m.cuenta_tesoreria_id
      ) order by m.orden, m.nombre), '[]'::jsonb) from public.metodos_pago m),
    'productos', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'nombre', p.nombre, 'activo', p.activo, 'cuenta_id', p.cuenta_ingreso_id
      ) order by p.nombre), '[]'::jsonb) from public.productos p),
    'inventario', (
      select jsonb_build_object(
        'insumos_cuenta_id', a.cuenta_inventario_insumos_id,
        'empaques_cuenta_id', a.cuenta_inventario_empaques_id,
        'insumos', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', i.id, 'nombre', i.nombre, 'tipo', i.tipo, 'activo', i.activo, 'cuenta_id', i.cuenta_inventario_id
          ) order by i.nombre), '[]'::jsonb) from public.insumos i where i.tipo <> 'proceso'))
      from public.ajustes_contables a),
    'activos_cuenta_id', (select a.cuenta_activos_id from public.ajustes_contables a)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- RPC públicas
-- -----------------------------------------------------------------------------
create function public.sugerir_impuestos_compra(p_datos jsonb)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.sugerir_impuestos_compra(p_datos); $$;

create function public.lista_compras(
  p_desde date default null, p_hasta date default null, p_por_pagar boolean default false, p_pendientes boolean default false
)
returns table (
  id bigint, fecha date, tercero_id bigint, proveedor text, tipo_soporte text, numero_soporte text,
  tiene_soporte boolean, total numeric, pagado numeric, saldo numeric, estado text, resumen text,
  retenido numeric, iva numeric, avisos text[]
)
language sql stable security invoker set search_path = ''
as $$ select * from privado.lista_compras(p_desde, p_hasta, p_por_pagar, p_pendientes); $$;

create function public.marcar_documento_soporte(p_compra_id bigint, p_numero text)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.marcar_documento_soporte(p_compra_id, p_numero); $$;

create function public.resolver_aviso_compra(p_compra_id bigint, p_aviso text, p_nota text)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.resolver_aviso_compra(p_compra_id, p_aviso, p_nota); $$;

create function public.crear_proveedor(p_datos jsonb)
returns bigint
language sql security invoker set search_path = ''
as $$ select privado.crear_proveedor(p_datos); $$;

create function public.actualizar_proveedor(p_id bigint, p_datos jsonb)
returns void
language sql security invoker set search_path = ''
as $$ select privado.actualizar_proveedor(p_id, p_datos); $$;

create function public.adjuntar_rut(p_tercero_id bigint, p_path text, p_fecha date)
returns void
language sql security invoker set search_path = ''
as $$ select privado.adjuntar_rut(p_tercero_id, p_path, p_fecha); $$;

create function public.guardar_ajustes_tributarios(p_datos jsonb)
returns void
language sql security invoker set search_path = ''
as $$ select privado.guardar_ajustes_tributarios(p_datos); $$;

create function public.guardar_uvt(p_anio integer, p_valor numeric, p_confirmado boolean)
returns void
language sql security invoker set search_path = ''
as $$ select privado.guardar_uvt(p_anio, p_valor, p_confirmado); $$;

create function public.guardar_tarifa_retencion(
  p_id bigint, p_tarifa numeric, p_base_min_uvt numeric, p_cuenta_id bigint, p_confirmado boolean
)
returns void
language sql security invoker set search_path = ''
as $$ select privado.guardar_tarifa_retencion(p_id, p_tarifa, p_base_min_uvt, p_cuenta_id, p_confirmado); $$;

create function public.asignar_concepto_retencion(p_categoria_id bigint, p_concepto text)
returns void
language sql security invoker set search_path = ''
as $$ select privado.asignar_concepto_retencion(p_categoria_id, p_concepto); $$;

create function public.lista_activos()
returns table (
  id bigint, descripcion text, fecha_compra date, costo numeric, estado text,
  compra_id bigint, proveedor text, cuenta text
)
language sql stable security invoker set search_path = ''
as $$ select * from privado.lista_activos(); $$;

create function public.aviso_saldo_pago(p_metodo_pago_id bigint, p_valor numeric, p_fecha date default null)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.aviso_saldo_pago(p_metodo_pago_id, p_valor, p_fecha); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function
  privado.uvt_confirmada(date), privado.supera_tope_efectivo(bigint, numeric, date),
  privado.avisos_soporte(bigint, text), privado.calcular_impuestos_compra(jsonb),
  privado.sugerir_impuestos_compra(jsonb), privado.avisos_pendientes(),
  privado.lista_compras(date, date, boolean, boolean), privado.marcar_documento_soporte(bigint, text),
  privado.resolver_aviso_compra(bigint, text, text), privado.validar_datos_tributarios(jsonb),
  privado.crear_proveedor(jsonb), privado.actualizar_proveedor(bigint, jsonb), privado.adjuntar_rut(bigint, text, date),
  privado.guardar_ajustes_tributarios(jsonb), privado.guardar_uvt(integer, numeric, boolean),
  privado.guardar_tarifa_retencion(bigint, numeric, numeric, bigint, boolean),
  privado.asignar_concepto_retencion(bigint, text), privado.lista_activos(),
  privado.aviso_saldo_pago(bigint, numeric, date)
to authenticated, service_role;

revoke all on function
  public.sugerir_impuestos_compra(jsonb), public.lista_compras(date, date, boolean, boolean),
  public.marcar_documento_soporte(bigint, text), public.resolver_aviso_compra(bigint, text, text),
  public.crear_proveedor(jsonb), public.actualizar_proveedor(bigint, jsonb), public.adjuntar_rut(bigint, text, date),
  public.guardar_ajustes_tributarios(jsonb), public.guardar_uvt(integer, numeric, boolean),
  public.guardar_tarifa_retencion(bigint, numeric, numeric, bigint, boolean),
  public.asignar_concepto_retencion(bigint, text), public.lista_activos(),
  public.aviso_saldo_pago(bigint, numeric, date)
from public, anon;
grant execute on function
  public.sugerir_impuestos_compra(jsonb), public.lista_compras(date, date, boolean, boolean),
  public.marcar_documento_soporte(bigint, text), public.resolver_aviso_compra(bigint, text, text),
  public.crear_proveedor(jsonb), public.actualizar_proveedor(bigint, jsonb), public.adjuntar_rut(bigint, text, date),
  public.guardar_ajustes_tributarios(jsonb), public.guardar_uvt(integer, numeric, boolean),
  public.guardar_tarifa_retencion(bigint, numeric, numeric, bigint, boolean),
  public.asignar_concepto_retencion(bigint, text), public.lista_activos(),
  public.aviso_saldo_pago(bigint, numeric, date)
to authenticated;

-- Solo lectura: se escribe únicamente por las funciones de arriba.
revoke all on public.ajustes_tributarios, public.uvt, public.tarifas_retencion,
  public.compra_retenciones, public.activos_fijos from anon, authenticated;
grant all on public.ajustes_tributarios, public.uvt, public.tarifas_retencion,
  public.compra_retenciones, public.activos_fijos to service_role;
grant select on public.ajustes_tributarios, public.uvt, public.tarifas_retencion,
  public.compra_retenciones, public.activos_fijos to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.ajustes_tributarios enable row level security;
alter table public.uvt enable row level security;
alter table public.tarifas_retencion enable row level security;
alter table public.compra_retenciones enable row level security;
alter table public.activos_fijos enable row level security;

-- Los parámetros los lee quien registra compras (para los avisos) y quien lleva la contabilidad.
create policy "ajustes_tributarios: ver" on public.ajustes_tributarios for select to authenticated
  using ((select privado.ve_compras()));
create policy "uvt: ver" on public.uvt for select to authenticated
  using ((select privado.ve_compras()));
create policy "tarifas_retencion: ver" on public.tarifas_retencion for select to authenticated
  using ((select privado.ve_compras()));
create policy "compra_retenciones: ver" on public.compra_retenciones for select to authenticated
  using ((select privado.ve_compras()));
create policy "activos_fijos: ver" on public.activos_fijos for select to authenticated
  using ((select privado.ve_contabilidad()));

-- El RUT de un proveedor lo abre quien registra compras.
create policy "comprobantes: ver rut"
on storage.objects for select to authenticated
using (
  bucket_id = 'comprobantes'
  and (select privado.tiene_permiso('compras'))
  and exists (select 1 from public.terceros t where t.rut_path = name)
);
