-- =============================================================================
-- Contabilidad, fase 10a: base de la información exógena (R20, T-17).
-- (docs/PLAN-CONTABILIDAD.md, CA 10.1 y 10.2)
--
-- La exógena sale del mayor: cada línea de un comprobante del año se le asigna
-- a un tercero (el de la línea; si no tiene, el único tercero del comprobante;
-- si no, el del registro que lo originó) y se suma por formato, concepto y
-- tercero. Como las reversas restan, lo reportado más lo «sin identificar» más
-- los «otros movimientos» siempre es igual al movimiento del mayor.
--
-- Los conceptos, las cuantías menores y a qué concepto va cada cuenta se
-- siembran POR CONFIRMAR: los confirma quien lleva la contabilidad. La app
-- entrega archivos para revisar; no genera el XML ni presenta nada.
--
-- Para la operadora cambia una sola cosa: en un gasto puede decir, si quiere,
-- a quién se le pagó.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Datos del tercero que pide la DIAN y a quién se le pagó un gasto
-- -----------------------------------------------------------------------------
alter table public.terceros
  add column primer_apellido text check (primer_apellido is null or length(trim(primer_apellido)) > 0),
  add column segundo_apellido text check (segundo_apellido is null or length(trim(segundo_apellido)) > 0),
  add column primer_nombre text check (primer_nombre is null or length(trim(primer_nombre)) > 0),
  add column otros_nombres text check (otros_nombres is null or length(trim(otros_nombres)) > 0),
  -- Código del país según la DIAN; el departamento sale de municipio_codigo.
  add column pais_codigo text check (pais_codigo ~ '^[0-9]{1,4}$');

-- Opcional: el gasto se contabiliza igual; solo dice a quién reportarlo.
alter table public.movimientos_financieros
  add column tercero_id bigint references public.terceros (id) on delete restrict;
create index movimientos_financieros_tercero_idx on public.movimientos_financieros (tercero_id);

-- -----------------------------------------------------------------------------
-- Configuración: formatos, conceptos y a qué concepto va cada cuenta
-- -----------------------------------------------------------------------------
-- Una fila: cómo se escriben, en la exógena, los tipos de documento de la app y
-- el país de quien tiene documento colombiano. Nada viene puesto.
create table public.ajustes_exogena (
  id smallint primary key default 1 check (id = 1),
  -- Tipo de documento de la app (NIT, CC…) → código de la DIAN.
  tipos_documento jsonb not null default '{}'::jsonb check (jsonb_typeof(tipos_documento) = 'object'),
  -- Código de país para los terceros sin país anotado y con documento colombiano.
  pais_colombia text check (pais_colombia ~ '^[0-9]{1,4}$'),
  confirmado boolean not null default false,
  actualizado_en timestamptz not null default now()
);
insert into public.ajustes_exogena (id) values (1);

create table public.exogena_formatos (
  formato text primary key check (formato in ('1001', '1003', '1005', '1006', '1007', '1008', '1009', '1010')),
  nombre text not null,
  orden smallint not null,
  -- El formato se reporta por concepto (1005, 1006 y 1010 no tienen).
  usa_concepto boolean not null default true,
  -- Quien no llega a este valor (en UVT del año) se suma en una sola fila de
  -- cuantías menores. Sin valor, nadie se suma (salvo el consumidor final).
  tope_uvt numeric(10, 2) check (tope_uvt > 0),
  -- Cómo se reporta esa fila.
  cuantias_tipo_documento text check (cuantias_tipo_documento ~ '^[0-9]{1,3}$'),
  cuantias_numero text check (cuantias_numero ~ '^[0-9]+$'),
  cuantias_nombre text,
  fuente text,
  confirmado boolean not null default false,
  actualizado_en timestamptz not null default now()
);

create table public.exogena_conceptos (
  formato text not null references public.exogena_formatos (formato) on delete cascade,
  codigo text not null check (codigo ~ '^[0-9]{4}$'),
  nombre text not null,
  fuente text,
  confirmado boolean not null default false,
  primary key (formato, codigo)
);

-- columna: dónde suma la cuenta dentro del formato.
--   valor         el valor principal (pago deducible, IVA, ingreso o saldo)
--   no_deducible  pago o abono en cuenta no deducible (1001)
--   retencion     retención en la fuente practicada de renta (1001)
--   asumida       retención en la fuente asumida de renta (1001)
create table public.exogena_cuentas (
  id bigint generated always as identity primary key,
  formato text not null references public.exogena_formatos (formato) on delete cascade,
  cuenta_id bigint not null references public.cuentas_contables (id) on delete cascade,
  columna text not null default 'valor' check (columna in ('valor', 'no_deducible', 'retencion', 'asumida')),
  concepto text,
  confirmado boolean not null default false,
  actualizado_en timestamptz not null default now(),
  unique (formato, cuenta_id),
  foreign key (formato, concepto) references public.exogena_conceptos (formato, codigo) on delete set null (concepto),
  check (columna in ('valor', 'no_deducible') or concepto is null)
);
create index exogena_cuentas_cuenta_idx on public.exogena_cuentas (cuenta_id);
create index exogena_cuentas_concepto_idx on public.exogena_cuentas (concepto, formato);

create trigger tocar_ajustes_exogena before update on public.ajustes_exogena
for each row execute function privado.tocar_actualizado_en();
create trigger bitacora_ajustes_exogena after insert or update on public.ajustes_exogena
for each row execute function privado.registrar_bitacora();
create trigger tocar_exogena_formatos before update on public.exogena_formatos
for each row execute function privado.tocar_actualizado_en();
create trigger tocar_exogena_cuentas before update on public.exogena_cuentas
for each row execute function privado.tocar_actualizado_en();
create trigger bitacora_exogena_formatos after insert or update or delete on public.exogena_formatos
for each row execute function privado.registrar_bitacora();
create trigger bitacora_exogena_conceptos after insert or update or delete on public.exogena_conceptos
for each row execute function privado.registrar_bitacora();
create trigger bitacora_exogena_cuentas after insert or update or delete on public.exogena_cuentas
for each row execute function privado.registrar_bitacora();

-- -----------------------------------------------------------------------------
-- Lo que dice la norma, POR CONFIRMAR
-- -----------------------------------------------------------------------------
-- Fuente: Resolución DIAN 227 de 2025 (compilación única), artículos citados en
-- cada formato. Los nombres de los conceptos están abreviados; los conceptos
-- son solo los que puede usar este negocio (se agregan otros en Configuración).
-- Los códigos de tipo de documento (salvo el 43 de cuantías menores) y el del
-- país no están en el texto de la resolución: quedan para llenar.
insert into public.exogena_formatos
  (formato, nombre, orden, usa_concepto, tope_uvt, cuantias_tipo_documento, cuantias_numero, cuantias_nombre, fuente) values
  ('1001', 'Pagos o abonos en cuenta y retenciones practicadas', 1, true, 3, '43', '222222222', 'CUANTÍAS MENORES', 'R227 art. 1.3.5.2.1'),
  ('1003', 'Retenciones en la fuente que le practicaron', 2, true, null, null, null, null, 'R227 art. 1.3.5.3.1'),
  ('1005', 'IVA descontable', 3, false, null, '43', '222222222', 'CONSUMIDOR FINAL', 'R227 art. 1.3.5.5.1'),
  ('1006', 'IVA generado e impuesto nacional al consumo', 4, false, null, '43', '222222222', 'CUANTÍAS MENORES', 'R227 art. 1.3.5.5.2'),
  ('1007', 'Ingresos recibidos', 5, true, null, '43', '222222222', 'CUANTÍAS MENORES', 'R227 art. 1.3.5.4.1'),
  ('1008', 'Deudores de créditos activos a 31 de diciembre', 6, true, 12, '43', '222222222', 'CUANTÍAS MENORES', 'R227 art. 1.3.5.7.1'),
  ('1009', 'Saldo de los pasivos a 31 de diciembre', 7, true, 12, '43', '222222222', 'CUANTÍAS MENORES', 'R227 art. 1.3.5.6.1'),
  ('1010', 'Socios y accionistas', 8, false, null, null, null, null, 'R227 art. 1.3.5.1.1');

insert into public.exogena_conceptos (formato, codigo, nombre, fuente) values
  ('1001', '5002', 'Honorarios', 'R227 art. 1.3.5.2.1'),
  ('1001', '5003', 'Comisiones', 'R227 art. 1.3.5.2.1'),
  ('1001', '5004', 'Servicios', 'R227 art. 1.3.5.2.1'),
  ('1001', '5005', 'Arrendamientos', 'R227 art. 1.3.5.2.1'),
  ('1001', '5006', 'Intereses y rendimientos financieros causados', 'R227 art. 1.3.5.2.1'),
  ('1001', '5007', 'Compra de activos movibles', 'R227 art. 1.3.5.2.1'),
  ('1001', '5008', 'Compra de activos fijos', 'R227 art. 1.3.5.2.1'),
  ('1001', '5010', 'Aportes parafiscales (SENA, cajas de compensación, ICBF)', 'R227 art. 1.3.5.2.1'),
  ('1001', '5011', 'Aportes a EPS y riesgos laborales', 'R227 art. 1.3.5.2.1'),
  ('1001', '5012', 'Aportes a pensiones', 'R227 art. 1.3.5.2.1'),
  ('1001', '5015', 'Impuestos solicitados como deducción', 'R227 art. 1.3.5.2.1'),
  ('1001', '5016', 'Demás costos y deducciones', 'R227 art. 1.3.5.2.1'),
  ('1001', '5055', 'Viáticos', 'R227 art. 1.3.5.2.1'),
  ('1001', '5101', 'Gravamen a los movimientos financieros', 'R227 art. 1.3.5.2.1'),
  ('1003', '1302', 'Ventas', 'R227 art. 1.3.5.3.1'),
  ('1003', '1303', 'Servicios', 'R227 art. 1.3.5.3.1'),
  ('1003', '1304', 'Honorarios', 'R227 art. 1.3.5.3.1'),
  ('1003', '1306', 'Intereses y rendimientos financieros', 'R227 art. 1.3.5.3.1'),
  ('1003', '1308', 'Otros conceptos', 'R227 art. 1.3.5.3.1'),
  ('1003', '1309', 'IVA', 'R227 art. 1.3.5.3.1'),
  ('1003', '1312', 'Ingresos por tarjetas débito y crédito', 'R227 art. 1.3.5.3.1'),
  ('1007', '4001', 'Ingresos brutos de actividades ordinarias', 'R227 art. 1.3.5.4.1'),
  ('1007', '4002', 'Otros ingresos brutos', 'R227 art. 1.3.5.4.1'),
  ('1007', '4003', 'Intereses y rendimientos financieros', 'R227 art. 1.3.5.4.1'),
  ('1007', '4017', 'Recuperaciones de costos y deducciones', 'R227 art. 1.3.5.4.1'),
  ('1008', '1315', 'Cuentas por cobrar a clientes', 'R227 art. 1.3.5.7.1'),
  ('1008', '1316', 'Cuentas por cobrar a accionistas, socios y vinculados', 'R227 art. 1.3.5.7.1'),
  ('1008', '1317', 'Otras cuentas por cobrar', 'R227 art. 1.3.5.7.1'),
  ('1009', '2201', 'Proveedores', 'R227 art. 1.3.5.6.1'),
  ('1009', '2202', 'Vinculados, accionistas y socios', 'R227 art. 1.3.5.6.1'),
  ('1009', '2203', 'Obligaciones financieras', 'R227 art. 1.3.5.6.1'),
  ('1009', '2204', 'Impuestos, gravámenes y tasas', 'R227 art. 1.3.5.6.1'),
  ('1009', '2214', 'Aportes parafiscales, salud, pensión y cesantías', 'R227 art. 1.3.5.6.1'),
  ('1009', '2215', 'Pasivos laborales', 'R227 art. 1.3.5.6.1'),
  ('1009', '2206', 'Demás pasivos', 'R227 art. 1.3.5.6.1');

-- Propuesta de a qué concepto va cada cuenta del catálogo actual, por el
-- código PUC. Todo por confirmar; las cuentas que no aparecen no se reportan.
insert into public.exogena_cuentas (formato, cuenta_id, columna, concepto)
select q.formato, q.id, q.columna, q.concepto
from (
  select c.id, '1001' as formato,
         case when c.codigo like '2365%' then 'retencion' when c.codigo = '531520' then 'asumida' else 'valor' end as columna,
         case
           when c.codigo like '2365%' or c.codigo = '531520' then null
           when c.codigo like '5110%' then '5002'
           when c.codigo like '5120%' then '5005'
           when c.codigo like '5135%' or c.codigo like '7405%' then '5004'
           when c.codigo like '5155%' then '5055'
           when c.codigo like '5115%' then '5015'
           when c.codigo like '1405%' or c.codigo like '1455%' then '5007'
           when c.codigo like '15%' then '5008'
           else '5016'
         end as concepto
  from public.cuentas_contables c
  where c.activo and c.acepta_movimiento and (
    c.codigo like '2365%' or c.codigo = '531520'
    or (c.clase = 5 and c.codigo not like '5160%' and c.codigo not like '5260%' and c.codigo not like '54%' and c.codigo not like '539%')
    or (c.clase = 7 and c.codigo not like '7105%' and c.codigo not like '7305%')
    or c.codigo like '1405%' or c.codigo like '1455%'
    or (c.codigo like '15%' and c.codigo not like '1592%'))
  union all
  select c.id, '1003', 'valor', '1302' from public.cuentas_contables c
  where c.activo and c.acepta_movimiento and c.codigo like '1355%'
  union all
  select c.id, '1005', 'valor', null from public.cuentas_contables c
  where c.activo and c.acepta_movimiento
    and c.id in (select r.cuenta_id from public.reglas_contables r where r.importe = 'iva_descontable' and r.cuenta_id is not null)
  union all
  select distinct c.id, '1006', 'valor', null from public.cuentas_contables c
  join public.impuestos_venta i on i.cuenta_id = c.id and i.tipo = 'iva'
  where c.activo and c.acepta_movimiento
  union all
  select c.id, '1007', 'valor',
         case when c.codigo like '41%' then '4001' when c.codigo like '4210%' then '4003'
              when c.codigo like '4250%' then '4017' else '4002' end
  from public.cuentas_contables c
  where c.activo and c.acepta_movimiento and c.clase = 4
    and c.id not in (select i.cuenta_id from public.impuestos_venta i where i.cuenta_id is not null)
  union all
  select c.id, '1008', 'valor',
         case when c.codigo like '1305%' then '1315' when c.codigo like '1325%' then '1316' else '1317' end
  from public.cuentas_contables c
  where c.activo and c.acepta_movimiento and c.exige_tercero and c.codigo like '13%' and c.codigo not like '1355%'
  union all
  select c.id, '1009', 'valor',
         case when c.codigo like '22%' then '2201' when c.codigo like '21%' then '2203'
              when c.codigo like '25%' then '2215' when c.codigo like '237%' then '2214' else '2206' end
  from public.cuentas_contables c
  where c.activo and c.acepta_movimiento and c.exige_tercero and c.clase = 2
    and c.codigo not like '2365%' and c.codigo not like '2367%' and c.codigo not like '2368%'
  union all
  select c.id, '1010', 'valor', null from public.cuentas_contables c
  where c.activo and c.acepta_movimiento and c.codigo like '31%'
) q;

-- -----------------------------------------------------------------------------
-- A quién se le asigna cada línea del mayor
-- -----------------------------------------------------------------------------
-- destino:
--   tercero            se sabe quién es
--   consumidor_final   venta de feria (va a cuantías menores)
--   sin_identificar    no hay a quién asignarla (un gasto sin «¿A quién se le pagó?»)
-- operacion: la línea viene de una compra, un gasto o un ingreso de Finanzas, o
-- de una nota con tercero. El formato 1001 solo cuenta esas; lo demás (producción,
-- depreciación, ajustes de inventario) queda como «otros movimientos» en el cruce.
create function privado.exogena_lineas(p_desde date, p_hasta date)
returns table (
  comprobante_id bigint, fecha date, origen_tabla text, origen_id bigint, cuenta_id bigint,
  tercero_id bigint, destino text, operacion boolean, debito numeric, credito numeric, descripcion text
)
language sql
stable
security definer
set search_path = ''
as $$
  with k as (
    select c.id, c.fecha, c.origen_tabla, c.origen_id, c.descripcion,
           (select case when count(distinct l2.tercero_id) = 1 then min(l2.tercero_id) end
              from public.comprobante_lineas l2
             where l2.comprobante_id = c.id and l2.tercero_id is not null) as tercero_unico,
           case c.origen_tabla
             when 'compras' then (select co.tercero_id from public.compras co where co.id = c.origen_id)
             when 'compra_pagos' then (select co.tercero_id from public.compra_pagos cp
                                         join public.compras co on co.id = cp.compra_id where cp.id = c.origen_id)
             when 'pedidos' then (select cl.tercero_id from public.pedidos p
                                    join public.clientes cl on cl.id = p.cliente_id where p.id = c.origen_id)
             when 'movimientos_financieros' then (
               select coalesce(m.tercero_id, cl.tercero_id) from public.movimientos_financieros m
                 left join public.pedidos p on p.id = m.pedido_id
                 left join public.clientes cl on cl.id = p.cliente_id
                where m.id = c.origen_id)
           end as tercero_origen
    from public.comprobantes c
    where (p_desde is null or c.fecha >= p_desde) and c.fecha <= p_hasta
      and c.evento is distinct from 'cierre_anual'
  )
  select k.id, k.fecha, k.origen_tabla, k.origen_id, l.cuenta_id,
         coalesce(l.tercero_id, k.tercero_unico, k.tercero_origen),
         case when coalesce(l.tercero_id, k.tercero_unico, k.tercero_origen) is not null then 'tercero'
              when k.origen_tabla = 'evento_ventas' then 'consumidor_final'
              else 'sin_identificar' end,
         coalesce(k.origen_tabla in ('compras', 'movimientos_financieros'), false)
           or (k.origen_tabla is null and coalesce(l.tercero_id, k.tercero_unico) is not null),
         l.debito, l.credito, k.descripcion
  from k join public.comprobante_lineas l on l.comprobante_id = k.id;
$$;

-- -----------------------------------------------------------------------------
-- Las líneas de un formato, con su valor en el sentido del formato
-- -----------------------------------------------------------------------------
-- 1001, 1003, 1005, 1006 y 1007 suman el movimiento del año; 1008, 1009 y 1010
-- toman el saldo al 31 de diciembre. Signo: lo que se pagó, se descontó o se
-- cobra, en débito (1001, 1003, 1005, 1008); lo que se generó, se ingresó o se
-- debe, en crédito (1006, 1007, 1009, 1010). La retención del 1001 se lee en
-- crédito y la asumida en débito; las dos van al concepto del pago más grande
-- del mismo comprobante.
create function privado.exogena_base(p_anio integer, p_formato text)
returns table (
  comprobante_id bigint, origen_tabla text, origen_id bigint, fecha date, descripcion text,
  cuenta_id bigint, tercero_id bigint, destino text, cuenta boolean, columna text, concepto text, valor numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with x as (
    select l.*, ec.columna, ec.concepto,
           case
             when ec.columna = 'retencion' then l.credito - l.debito
             when ec.columna = 'asumida' then l.debito - l.credito
             when p_formato in ('1001', '1003', '1005', '1008') then l.debito - l.credito
             else l.credito - l.debito
           end as valor
    from privado.exogena_lineas(
           case when p_formato in ('1008', '1009', '1010') then null else make_date(p_anio, 1, 1) end,
           make_date(p_anio, 12, 31)) l
    join public.exogena_cuentas ec on ec.formato = p_formato and ec.cuenta_id = l.cuenta_id
  )
  select x.comprobante_id, x.origen_tabla, x.origen_id, x.fecha, x.descripcion, x.cuenta_id, x.tercero_id,
         x.destino,
         -- cuenta: la línea entra a lo reportado (o a «sin identificar»); en el 1001
         -- solo las que vienen de una operación con alguien.
         p_formato <> '1001' or x.operacion,
         x.columna,
         case when x.columna in ('valor', 'no_deducible') then x.concepto else (
           select p.concepto from x p
           where p.comprobante_id = x.comprobante_id and p.columna in ('valor', 'no_deducible') and p.concepto is not null
           order by abs(p.valor) desc, p.concepto limit 1) end,
         x.valor
  from x;
$$;

-- -----------------------------------------------------------------------------
-- Un formato de un año
-- -----------------------------------------------------------------------------
-- Cuantías menores: va ahí el consumidor final (ventas de feria) y, si el
-- formato tiene tope y la UVT del año está confirmada, quien en total no llega
-- al tope. Quien tuvo retención se reporta siempre (R227, art. 1.3.5.2.1 par. 1).
create function privado.exogena(p_anio integer, p_formato text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_formato public.exogena_formatos;
  v_ajustes public.ajustes_exogena;
  v_uvt numeric;
  v_tope numeric;
  v_filas jsonb;
  v_sin jsonb;
  v_cruce jsonb;
  v_total numeric;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  if p_anio is null or p_anio < 2000 or p_anio > 2100 then
    raise exception 'Elige un año válido.' using errcode = 'P0001';
  end if;
  select * into v_formato from public.exogena_formatos where formato = p_formato;
  if not found then
    raise exception 'Ese formato no existe.' using errcode = 'P0001';
  end if;
  select * into v_ajustes from public.ajustes_exogena where id = 1;
  v_uvt := privado.uvt_confirmada(make_date(p_anio, 12, 31));
  v_tope := round(v_formato.tope_uvt * v_uvt, 2);

  with e as (select * from privado.exogena_base(p_anio, p_formato)),
  base as (
    select e.tercero_id, e.destino, e.concepto,
           coalesce(sum(e.valor) filter (where e.columna = 'valor'), 0) as valor,
           coalesce(sum(e.valor) filter (where e.columna = 'no_deducible'), 0) as no_deducible,
           coalesce(sum(e.valor) filter (where e.columna = 'retencion'), 0) as retencion,
           coalesce(sum(e.valor) filter (where e.columna = 'asumida'), 0) as asumida
    from e
    where e.destino <> 'sin_identificar' and e.cuenta
    group by e.tercero_id, e.destino, e.concepto
  ),
  -- 1001: IVA que se sumó al costo (compras con IVA no descontable), con el signo de la reversa.
  iva_costo as (
    select co.tercero_id, (
             select p.concepto from e p
             where p.comprobante_id = c.id and p.columna in ('valor', 'no_deducible') and p.concepto is not null
             order by abs(p.valor) desc, p.concepto limit 1) as concepto,
           sum(case when c.reversa_de is null then co.iva else -co.iva end) as iva
    from public.comprobantes c
    join public.compras co on co.id = c.origen_id
    where p_formato = '1001' and c.origen_tabla = 'compras'
      and c.fecha between make_date(p_anio, 1, 1) and make_date(p_anio, 12, 31)
      and not co.iva_descontable and co.iva > 0
    group by 1, 2
  ),
  juntas as (
    select coalesce(b.tercero_id, i.tercero_id) as tercero_id, coalesce(b.destino, 'tercero') as destino,
           coalesce(b.concepto, i.concepto) as concepto,
           coalesce(b.valor, 0) as valor, coalesce(b.no_deducible, 0) as no_deducible,
           coalesce(i.iva, 0) as iva_costo, coalesce(b.retencion, 0) as retencion, coalesce(b.asumida, 0) as asumida
    from base b
    full join iva_costo i on i.tercero_id = b.tercero_id and b.destino = 'tercero'
                          and i.concepto is not distinct from b.concepto
  ),
  utiles as (
    select j.* from juntas j
    where j.valor <> 0 or j.no_deducible <> 0 or j.iva_costo <> 0 or j.retencion <> 0 or j.asumida <> 0
  ),
  por_tercero as (
    select u.tercero_id,
           sum(abs(u.valor) + abs(u.no_deducible) + abs(u.iva_costo)) as total,
           bool_or(u.retencion <> 0 or u.asumida <> 0) as con_retencion
    from utiles u where u.destino = 'tercero' group by u.tercero_id
  ),
  marcadas as (
    select u.*, u.destino = 'consumidor_final'
             or coalesce(v_tope is not null and not t.con_retencion and t.total < v_tope, false) as menor
    from utiles u left join por_tercero t on t.tercero_id = u.tercero_id and u.destino = 'tercero'
  ),
  filas as (
    select m.concepto, m.tercero_id, false as cuantias, m.valor, m.no_deducible, m.iva_costo, m.retencion, m.asumida
    from marcadas m where not m.menor
    union all
    select m.concepto, null, true, sum(m.valor), sum(m.no_deducible), sum(m.iva_costo), sum(m.retencion), sum(m.asumida)
    from marcadas m where m.menor group by m.concepto
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'concepto', f.concepto, 'cuantias_menores', f.cuantias, 'tercero_id', t.id,
           'tipo_documento', case when f.cuantias then v_formato.cuantias_tipo_documento
                                  else coalesce(v_ajustes.tipos_documento ->> t.tipo_documento, t.tipo_documento) end,
           'tipo_documento_app', t.tipo_documento,
           'numero_documento', case when f.cuantias then v_formato.cuantias_numero else t.numero_documento end,
           'digito_verificacion', case when t.tipo_documento = 'NIT' then t.digito_verificacion end,
           'tipo_persona', t.tipo_persona,
           'primer_apellido', t.primer_apellido, 'segundo_apellido', t.segundo_apellido,
           'primer_nombre', t.primer_nombre, 'otros_nombres', t.otros_nombres,
           'nombre', case when f.cuantias then v_formato.cuantias_nombre else t.nombre end,
           'direccion', t.direccion, 'municipio_codigo', t.municipio_codigo,
           'departamento_codigo', left(t.municipio_codigo, 2),
           'pais_codigo', coalesce(t.pais_codigo,
                                   case when t.tipo_documento in ('NIT', 'CC', 'CE') then v_ajustes.pais_colombia end),
           'valor', f.valor, 'no_deducible', f.no_deducible, 'iva_mayor_valor', f.iva_costo,
           'retencion', f.retencion, 'asumida', f.asumida
         ) order by f.concepto nulls last, f.cuantias, t.nombre), '[]'::jsonb),
         coalesce(sum(f.valor + f.no_deducible), 0)
  into v_filas, v_total
  from filas f left join public.terceros t on t.id = f.tercero_id;

  -- 1010: el porcentaje de cada socio sobre el total.
  if p_formato = '1010' and v_total <> 0 then
    select jsonb_agg(x || jsonb_build_object('porcentaje', round((x ->> 'valor')::numeric * 100 / v_total, 4)))
    into v_filas from jsonb_array_elements(v_filas) x;
  end if;

  -- Lo que no tiene a quién asignarse, para completarlo.
  select coalesce(jsonb_agg(jsonb_build_object(
           'comprobante_id', s.comprobante_id, 'origen_tabla', s.origen_tabla, 'origen_id', s.origen_id,
           'fecha', s.fecha, 'descripcion', s.descripcion, 'valor', s.valor,
           'puede_asignarse', s.origen_tabla = 'movimientos_financieros'
         ) order by s.fecha, s.comprobante_id), '[]'::jsonb)
  into v_sin
  from (
    select e.comprobante_id, e.origen_tabla, e.origen_id, min(e.fecha) as fecha,
           min(e.descripcion) as descripcion, sum(e.valor) as valor
    from privado.exogena_base(p_anio, p_formato) e
    where e.destino = 'sin_identificar' and e.cuenta
    group by e.comprobante_id, e.origen_tabla, e.origen_id
    having sum(e.valor) <> 0
  ) s;

  -- Cruce con el mayor, cuenta por cuenta: reportado + sin identificar + otros = mayor.
  select coalesce(jsonb_agg(jsonb_build_object(
           'cuenta_id', c.cuenta_id, 'cuenta_codigo', cu.codigo, 'cuenta', cu.nombre, 'columna', c.columna,
           'mayor', c.mayor, 'reportado', c.reportado, 'sin_identificar', c.sin_identificar, 'otros', c.otros
         ) order by cu.codigo), '[]'::jsonb)
  into v_cruce
  from (
    select ec.cuenta_id, ec.columna,
           coalesce(sum(e.valor), 0) as mayor,
           coalesce(sum(e.valor) filter (where e.destino <> 'sin_identificar' and e.cuenta), 0) as reportado,
           coalesce(sum(e.valor) filter (where e.destino = 'sin_identificar' and e.cuenta), 0) as sin_identificar,
           coalesce(sum(e.valor) filter (where not e.cuenta), 0) as otros
    from public.exogena_cuentas ec
    left join privado.exogena_base(p_anio, p_formato) e on e.cuenta_id = ec.cuenta_id and e.columna = ec.columna
    where ec.formato = p_formato
    group by ec.cuenta_id, ec.columna
  ) c join public.cuentas_contables cu on cu.id = c.cuenta_id;

  return jsonb_build_object(
    'anio', p_anio, 'formato', v_formato.formato, 'nombre', v_formato.nombre, 'usa_concepto', v_formato.usa_concepto,
    'tope_uvt', v_formato.tope_uvt, 'uvt', v_uvt, 'tope', v_tope, 'confirmado', v_formato.confirmado,
    'ajustes_confirmados', v_ajustes.confirmado,
    'conceptos_por_confirmar', (select count(*) from public.exogena_conceptos c where c.formato = p_formato and not c.confirmado),
    'cuentas_por_confirmar', (select count(*) from public.exogena_cuentas c where c.formato = p_formato and not c.confirmado),
    'cuentas_sin_concepto', case when v_formato.usa_concepto then (
                              select count(*) from public.exogena_cuentas c
                              where c.formato = p_formato and c.columna in ('valor', 'no_deducible') and c.concepto is null)
                            else 0 end,
    'filas', v_filas, 'sin_identificar', v_sin, 'cruce', v_cruce
  );
end;
$$;

-- Los terceros que aparecen en algún formato del año, con sus datos, para ver
-- a quién le falta algo (CA 10.2). Lo que falta lo decide la app.
create function privado.exogena_terceros(p_anio integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_resultado jsonb;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  if p_anio is null or p_anio < 2000 or p_anio > 2100 then
    raise exception 'Elige un año válido.' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'nombre', t.nombre, 'tipo_documento', t.tipo_documento,
           'numero_documento', t.numero_documento, 'digito_verificacion', t.digito_verificacion,
           'tipo_persona', t.tipo_persona, 'primer_apellido', t.primer_apellido,
           'segundo_apellido', t.segundo_apellido, 'primer_nombre', t.primer_nombre,
           'otros_nombres', t.otros_nombres, 'direccion', t.direccion, 'municipio', t.municipio,
           'municipio_codigo', t.municipio_codigo, 'pais_codigo', t.pais_codigo, 'formatos', q.formatos
         ) order by t.nombre), '[]'::jsonb)
  into v_resultado
  from (
    select b.tercero_id, array_agg(distinct f.formato order by f.formato) as formatos
    from public.exogena_formatos f
    cross join lateral privado.exogena_base(p_anio, f.formato) b
    where b.destino = 'tercero' and b.cuenta and b.tercero_id is not null
    group by b.tercero_id
    having sum(abs(b.valor)) <> 0
  ) q join public.terceros t on t.id = q.tercero_id;
  return v_resultado;
end;
$$;

-- -----------------------------------------------------------------------------
-- Configuración (quien edita la contabilidad)
-- -----------------------------------------------------------------------------
-- p_datos: { ajustes:   {tipos_documento, pais_colombia, confirmado},
--            formatos:  [{formato, tope_uvt, cuantias_tipo_documento, cuantias_numero, cuantias_nombre, confirmado}],
--            conceptos: [{formato, codigo, nombre, confirmado, quitar}],
--            cuentas:   [{formato, cuenta_id, columna, concepto, confirmado, quitar}] }
create function privado.guardar_exogena_config(p_datos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  perform privado.exigir_edicion_contable();
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'No hay nada que guardar.' using errcode = 'P0001';
  end if;

  if p_datos ? 'ajustes' then
    v := p_datos -> 'ajustes';
    if jsonb_typeof(coalesce(v -> 'tipos_documento', '{}'::jsonb)) <> 'object' then
      raise exception 'Los tipos de documento no son válidos.' using errcode = 'P0001';
    end if;
    update public.ajustes_exogena set
      tipos_documento = coalesce(v -> 'tipos_documento', '{}'::jsonb),
      pais_colombia = nullif(trim(v ->> 'pais_colombia'), ''),
      confirmado = coalesce((v ->> 'confirmado')::boolean, false)
    where id = 1;
  end if;

  for v in select * from jsonb_array_elements(coalesce(p_datos -> 'formatos', '[]'::jsonb)) loop
    update public.exogena_formatos set
      tope_uvt = nullif(v ->> 'tope_uvt', '')::numeric,
      cuantias_tipo_documento = nullif(trim(v ->> 'cuantias_tipo_documento'), ''),
      cuantias_numero = nullif(trim(v ->> 'cuantias_numero'), ''),
      cuantias_nombre = nullif(trim(v ->> 'cuantias_nombre'), ''),
      confirmado = coalesce((v ->> 'confirmado')::boolean, false)
    where formato = v ->> 'formato';
    if not found then
      raise exception 'Ese formato no existe.' using errcode = 'P0001';
    end if;
  end loop;

  for v in select * from jsonb_array_elements(coalesce(p_datos -> 'conceptos', '[]'::jsonb)) loop
    if coalesce((v ->> 'quitar')::boolean, false) then
      delete from public.exogena_conceptos where formato = v ->> 'formato' and codigo = v ->> 'codigo';
    else
      if nullif(trim(v ->> 'nombre'), '') is null or coalesce(v ->> 'codigo', '') !~ '^[0-9]{4}$' then
        raise exception 'Cada concepto lleva un código de cuatro dígitos y su nombre.' using errcode = 'P0001';
      end if;
      insert into public.exogena_conceptos (formato, codigo, nombre, confirmado)
      values (v ->> 'formato', v ->> 'codigo', trim(v ->> 'nombre'), coalesce((v ->> 'confirmado')::boolean, false))
      on conflict (formato, codigo) do update set nombre = excluded.nombre, confirmado = excluded.confirmado;
    end if;
  end loop;

  for v in select * from jsonb_array_elements(coalesce(p_datos -> 'cuentas', '[]'::jsonb)) loop
    if coalesce((v ->> 'quitar')::boolean, false) then
      delete from public.exogena_cuentas where formato = v ->> 'formato' and cuenta_id = (v ->> 'cuenta_id')::bigint;
    else
      if not exists (select 1 from public.cuentas_contables c
                     where c.id = (v ->> 'cuenta_id')::bigint and c.activo and c.acepta_movimiento) then
        raise exception 'Elige una cuenta activa que reciba movimientos.' using errcode = 'P0001';
      end if;
      insert into public.exogena_cuentas (formato, cuenta_id, columna, concepto, confirmado)
      values (v ->> 'formato', (v ->> 'cuenta_id')::bigint, coalesce(nullif(v ->> 'columna', ''), 'valor'),
              nullif(v ->> 'concepto', ''), coalesce((v ->> 'confirmado')::boolean, false))
      on conflict (formato, cuenta_id) do update
        set columna = excluded.columna, concepto = excluded.concepto, confirmado = excluded.confirmado;
    end if;
  end loop;
end;
$$;

-- Completar a quién se le pagó un gasto. No cambia los libros, así que se
-- puede aunque su mes esté cerrado.
create function privado.asignar_tercero_gasto(p_movimiento_id bigint, p_tercero_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform privado.exigir_edicion_contable();
  if p_tercero_id is not null and not exists (select 1 from public.terceros t where t.id = p_tercero_id and t.activo) then
    raise exception 'Elige un tercero activo.' using errcode = 'P0001';
  end if;
  update public.movimientos_financieros set tercero_id = p_tercero_id where id = p_movimiento_id;
  if not found then
    raise exception 'El registro no existe.' using errcode = 'P0001';
  end if;
end;
$$;

-- Para «¿A quién se le pagó?»: solo el nombre de los proveedores, sin abrir la
-- tabla de terceros a quien registra gastos.
create function privado.proveedores_para_gasto()
returns table (id bigint, nombre text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (privado.tiene_permiso('finanzas') or privado.ve_contabilidad()) then
    raise exception 'No tienes acceso a esto.' using errcode = '42501';
  end if;
  return query
    select t.id, t.nombre from public.terceros t
    where t.activo and t.es_proveedor
    order by t.nombre;
end;
$$;

-- -----------------------------------------------------------------------------
-- Envoltorios públicos (SECURITY INVOKER)
-- -----------------------------------------------------------------------------
create function public.exogena(p_anio integer, p_formato text)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.exogena(p_anio, p_formato); $$;

create function public.exogena_terceros(p_anio integer)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.exogena_terceros(p_anio); $$;

create function public.guardar_exogena_config(p_datos jsonb)
returns void
language sql security invoker set search_path = ''
as $$ select privado.guardar_exogena_config(p_datos); $$;

create function public.asignar_tercero_gasto(p_movimiento_id bigint, p_tercero_id bigint)
returns void
language sql security invoker set search_path = ''
as $$ select privado.asignar_tercero_gasto(p_movimiento_id, p_tercero_id); $$;

create function public.proveedores_para_gasto()
returns table (id bigint, nombre text)
language sql stable security invoker set search_path = ''
as $$ select * from privado.proveedores_para_gasto(); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function
  privado.exogena(integer, text), privado.exogena_terceros(integer), privado.guardar_exogena_config(jsonb),
  privado.asignar_tercero_gasto(bigint, bigint), privado.proveedores_para_gasto()
to authenticated, service_role;

revoke all on function
  public.exogena(integer, text), public.exogena_terceros(integer), public.guardar_exogena_config(jsonb),
  public.asignar_tercero_gasto(bigint, bigint), public.proveedores_para_gasto()
from public, anon;
grant execute on function
  public.exogena(integer, text), public.exogena_terceros(integer), public.guardar_exogena_config(jsonb),
  public.asignar_tercero_gasto(bigint, bigint), public.proveedores_para_gasto()
to authenticated;

-- Solo lectura: se escriben con guardar_exogena_config.
revoke all on public.ajustes_exogena, public.exogena_formatos, public.exogena_conceptos, public.exogena_cuentas from anon, authenticated;
grant all on public.ajustes_exogena, public.exogena_formatos, public.exogena_conceptos, public.exogena_cuentas to service_role;
grant select on public.ajustes_exogena, public.exogena_formatos, public.exogena_conceptos, public.exogena_cuentas to authenticated;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.ajustes_exogena enable row level security;
alter table public.exogena_formatos enable row level security;
alter table public.exogena_conceptos enable row level security;
alter table public.exogena_cuentas enable row level security;

create policy "ajustes_exogena: ver" on public.ajustes_exogena for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "exogena_formatos: ver" on public.exogena_formatos for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "exogena_conceptos: ver" on public.exogena_conceptos for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "exogena_cuentas: ver" on public.exogena_cuentas for select to authenticated
  using ((select privado.ve_contabilidad()));
