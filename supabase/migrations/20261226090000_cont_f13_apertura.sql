-- =============================================================================
-- Contabilidad · Fase 13: apertura guiada.
--
-- La apertura lleva a los libros lo que el negocio ya tiene el día de inicio:
-- el dinero de cada caja y banco (se escribe), el inventario (sale de las capas
-- anteriores a ese día) y los equipos (costo y lo ya desgastado). Todo entra
-- como aporte de los socios, repartido por porcentaje (C-5: por confirmar con
-- la contadora). Nadie ve débitos ni créditos.
--
--   · guardar_apertura: guarda lo escrito. Si el día es la fecha de inicio,
--     contabiliza de una vez (reversa el AP anterior si lo había). Si es
--     posterior, queda preparada.
--   · reiniciar_contabilidad: al reiniciar (o iniciar la oficial) con la fecha
--     de una apertura preparada, la contabiliza como primer comprobante (AP-1),
--     con los valores de ese momento.
--   · lista_arranque: el punto «apertura» se revisa solo.
-- =============================================================================

create table public.aperturas (
  id bigint generated always as identity primary key,
  fecha date not null unique,
  nota text check (nota is null or length(nota) <= 500),
  -- Sin llave foránea: el reinicio de la práctica vacía los comprobantes.
  comprobante_id bigint,
  client_uuid uuid unique,
  creado_por uuid default auth.uid() references auth.users (id) on delete set null,
  actualizado_en timestamptz not null default now()
);
create index aperturas_creado_por_idx on public.aperturas (creado_por);

create table public.apertura_tesoreria (
  id bigint generated always as identity primary key,
  apertura_id bigint not null references public.aperturas (id) on delete cascade,
  cuenta_tesoreria_id bigint not null references public.cuentas_tesoreria (id) on delete restrict,
  valor numeric(14, 2) not null check (valor >= 0),
  unique (apertura_id, cuenta_tesoreria_id)
);
create index apertura_tesoreria_cuenta_idx on public.apertura_tesoreria (cuenta_tesoreria_id);

create table public.apertura_socios (
  id bigint generated always as identity primary key,
  apertura_id bigint not null references public.aperturas (id) on delete cascade,
  tercero_id bigint not null references public.terceros (id) on delete restrict,
  porcentaje numeric(7, 4) not null check (porcentaje > 0 and porcentaje <= 100),
  orden smallint not null default 0,
  unique (apertura_id, tercero_id)
);
create index apertura_socios_tercero_idx on public.apertura_socios (tercero_id);

create trigger bitacora_aperturas after insert or update or delete on public.aperturas for each row execute function privado.registrar_bitacora();
create trigger bitacora_apertura_tesoreria after insert or update or delete on public.apertura_tesoreria for each row execute function privado.registrar_bitacora();
create trigger bitacora_apertura_socios after insert or update or delete on public.apertura_socios for each row execute function privado.registrar_bitacora();

-- La marca manual de la apertura ya no se usa: el punto se revisa solo.
delete from public.arranque_marcas where clave = 'apertura';

-- -----------------------------------------------------------------------------
-- Lo que entra solo: inventario y equipos anteriores al día de apertura
-- -----------------------------------------------------------------------------
create function privado.valores_apertura(p_fecha date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with valores as (
    -- Mismo cálculo que el «inicial» de inventario_valorizado: capas y consumos anteriores al día.
    select c.insumo_id, c.presentacion_id,
           coalesce(c.cuenta_id, privado.cuenta_inventario_item(c.insumo_id, c.presentacion_id)) as cuenta_id,
           c.cantidad, c.costo_total as valor, c.estimado and c.origen <> 'descubierto' as estimado
    from public.inventario_capas c where c.fecha < p_fecha
    union all
    select c.insumo_id, c.presentacion_id,
           coalesce(c.cuenta_id, privado.cuenta_inventario_item(c.insumo_id, c.presentacion_id)),
           -s.cantidad, -s.costo, false
    from public.inventario_consumos s join public.inventario_capas c on c.id = s.capa_id
    where s.fecha < p_fecha
  ),
  por_item as (
    select v.insumo_id, v.presentacion_id, sum(v.cantidad) as cantidad, sum(v.valor) as valor, bool_or(v.estimado) as estimado
    from valores v group by v.insumo_id, v.presentacion_id
  ),
  por_cuenta as (
    select v.cuenta_id, round(sum(v.valor), 2) as valor from valores v group by v.cuenta_id
  ),
  equipos as (
    select f.id, f.descripcion, f.fecha_compra, f.costo, f.depreciacion_inicial,
           coalesce(f.cuenta_id, a.cuenta_activos_id) as cuenta_id
    from public.activos_fijos f cross join public.ajustes_contables a
    where f.estado = 'activo' and f.fecha_compra < p_fecha
  )
  select jsonb_build_object(
    'inventario', (
      select coalesce(jsonb_agg(jsonb_build_object('cuenta_id', k.cuenta_id, 'codigo', c.codigo, 'nombre', c.nombre, 'valor', k.valor)
        order by c.codigo), '[]'::jsonb)
      from por_cuenta k join public.cuentas_contables c on c.id = k.cuenta_id where k.valor <> 0),
    'sin_costo', (select count(*) from por_item p where p.cantidad > 0 and p.valor <= 0),
    'estimados', (select count(*) from por_item p where p.cantidad > 0 and p.valor > 0 and p.estimado),
    'equipos', (
      select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'descripcion', e.descripcion, 'fecha_compra', e.fecha_compra,
        'costo', e.costo, 'desgaste', e.depreciacion_inicial, 'cuenta_id', e.cuenta_id) order by e.fecha_compra, e.id), '[]'::jsonb)
      from equipos e),
    'cuenta_depreciacion_id', (
      select r.cuenta_id from public.reglas_contables r
      where r.evento = 'depreciacion' and r.lado = 'credito' and r.origen_cuenta = 'fija' and r.activo
      order by r.orden limit 1),
    'cuenta_capital_id', (
      select r.cuenta_id from public.reglas_contables r
      where r.evento = 'aporte_capital' and r.lado = 'credito' and r.origen_cuenta = 'fija' and r.activo
      order by r.orden limit 1)
  );
$$;

-- -----------------------------------------------------------------------------
-- Contabilizar una apertura: reversa el AP anterior (si lo había) y registra
-- el nuevo con los valores de este momento. Devuelve el comprobante, o null si
-- no hay nada que registrar (sin socios o en cero).
-- -----------------------------------------------------------------------------
create function privado.contabilizar_apertura(p_id bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.aperturas;
  v_val jsonb;
  v_lineas jsonb := '[]'::jsonb;
  v_debitos numeric := 0;
  v_desgaste numeric := 0;
  v_neto numeric;
  v_repartido numeric := 0;
  v_valor numeric;
  v_socio record;
  v_cuantos integer;
  v_n integer := 0;
  v_cuenta_dep bigint;
  v_cuenta_capital bigint;
  v_comprobante bigint;
begin
  select * into v_a from public.aperturas where id = p_id for update;
  if not found then
    return null;
  end if;

  if v_a.comprobante_id is not null
     and exists (select 1 from public.comprobantes k where k.id = v_a.comprobante_id)
     and not exists (select 1 from public.comprobantes r where r.reversa_de = v_a.comprobante_id) then
    perform privado.reversar(v_a.comprobante_id, 'Se corrigió la apertura', null);
  end if;
  update public.aperturas set comprobante_id = null where id = p_id;

  v_val := privado.valores_apertura(v_a.fecha);
  v_cuenta_dep := (v_val ->> 'cuenta_depreciacion_id')::bigint;
  v_cuenta_capital := (v_val ->> 'cuenta_capital_id')::bigint;

  -- Dinero de cada caja y banco.
  select coalesce(jsonb_agg(jsonb_build_object('cuenta_id', k.cuenta_id, 'debito', t.valor,
           'detalle', 'Dinero en ' || k.nombre) order by k.orden, k.id), '[]'::jsonb),
         coalesce(sum(t.valor), 0)
  into v_lineas, v_debitos
  from public.apertura_tesoreria t join public.cuentas_tesoreria k on k.id = t.cuenta_tesoreria_id
  where t.apertura_id = p_id and t.valor > 0;

  -- Inventario por cuenta.
  select v_lineas || coalesce(jsonb_agg(jsonb_build_object('cuenta_id', (x ->> 'cuenta_id')::bigint,
           'debito', (x ->> 'valor')::numeric, 'detalle', 'Inventario inicial')), '[]'::jsonb),
         v_debitos + coalesce(sum((x ->> 'valor')::numeric), 0)
  into v_lineas, v_debitos
  from jsonb_array_elements(v_val -> 'inventario') x where (x ->> 'valor')::numeric > 0;

  -- Equipos por cuenta, y lo ya desgastado.
  select v_lineas || coalesce(jsonb_agg(jsonb_build_object('cuenta_id', q.cuenta_id, 'debito', q.costo,
           'detalle', 'Equipos que ya tenía el negocio')), '[]'::jsonb),
         v_debitos + coalesce(sum(q.costo), 0)
  into v_lineas, v_debitos
  from (select (x ->> 'cuenta_id')::bigint as cuenta_id, sum((x ->> 'costo')::numeric) as costo
        from jsonb_array_elements(v_val -> 'equipos') x group by 1) q;
  select coalesce(sum((x ->> 'desgaste')::numeric), 0) into v_desgaste from jsonb_array_elements(v_val -> 'equipos') x;
  if v_desgaste > 0 then
    if v_cuenta_dep is null then
      raise exception 'Falta la cuenta de depreciación acumulada en las reglas contables.' using errcode = 'P0001';
    end if;
    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('cuenta_id', v_cuenta_dep, 'credito', v_desgaste,
      'detalle', 'Lo ya desgastado de los equipos'));
  end if;

  v_neto := round(v_debitos - v_desgaste, 2);
  select count(*) into v_cuantos from public.apertura_socios where apertura_id = p_id;
  if v_neto <= 0 or v_cuantos = 0 then
    return null;
  end if;
  if v_cuenta_capital is null then
    raise exception 'Falta la cuenta del capital de los socios en las reglas contables.' using errcode = 'P0001';
  end if;

  -- El aporte de cada socio; al último le toca el redondeo.
  for v_socio in
    select s.tercero_id, s.porcentaje, t.nombre
    from public.apertura_socios s join public.terceros t on t.id = s.tercero_id
    where s.apertura_id = p_id order by s.orden, s.id
  loop
    v_n := v_n + 1;
    v_valor := case when v_n = v_cuantos then v_neto - v_repartido else round(v_neto * v_socio.porcentaje / 100, 2) end;
    v_repartido := v_repartido + v_valor;
    if v_valor > 0 then
      v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('cuenta_id', v_cuenta_capital,
        'tercero_id', v_socio.tercero_id, 'credito', v_valor, 'detalle', 'Aporte de ' || v_socio.nombre));
    end if;
  end loop;

  v_comprobante := privado.asentar('AP', v_a.fecha, 'Apertura: lo que el negocio tiene al empezar, aportado por los socios',
    v_lineas, null, 'aperturas', p_id, null, null);
  update public.aperturas set comprobante_id = v_comprobante where id = p_id;
  return v_comprobante;
end;
$$;

-- -----------------------------------------------------------------------------
-- Lo guardado, lo calculado y su estado, para la pantalla.
-- Sin fecha: la apertura más reciente desde el inicio, o el día de inicio.
-- -----------------------------------------------------------------------------
create function privado.apertura(p_fecha date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inicio date;
  v_fecha date;
  v_a public.aperturas;
  v_comprobante public.comprobantes;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;
  select fecha_inicio_contable into v_inicio from public.ajustes_contables;
  v_fecha := coalesce(p_fecha, (select max(a.fecha) from public.aperturas a where a.fecha >= v_inicio), v_inicio);
  select * into v_a from public.aperturas where fecha = v_fecha;
  if v_a.comprobante_id is not null then
    select * into v_comprobante from public.comprobantes k
    where k.id = v_a.comprobante_id and not exists (select 1 from public.comprobantes r where r.reversa_de = k.id);
  end if;

  return jsonb_build_object(
    'fecha', v_fecha,
    'inicio', v_inicio,
    'estado_contabilidad', (select estado from public.ajustes_contables),
    'estado', case
      when v_a.id is null then 'sin_preparar'
      when v_comprobante.id is not null then 'registrada'
      when v_fecha = v_inicio then 'sin_registrar'
      else 'preparada' end,
    'comprobante', case when v_comprobante.id is null then null
      else jsonb_build_object('id', v_comprobante.id, 'tipo', v_comprobante.tipo, 'numero', v_comprobante.numero) end,
    'nota', v_a.nota,
    'actualizado_en', v_a.actualizado_en,
    'tesoreria', (
      select coalesce(jsonb_agg(jsonb_build_object('cuenta_tesoreria_id', k.id, 'nombre', k.nombre,
        'valor', t.valor) order by k.orden, k.id), '[]'::jsonb)
      from public.cuentas_tesoreria k
      left join public.apertura_tesoreria t on t.cuenta_tesoreria_id = k.id and t.apertura_id = v_a.id
      where k.activo or t.id is not null),
    'socios', (
      select coalesce(jsonb_agg(jsonb_build_object('tercero_id', s.tercero_id, 'nombre', t.nombre,
        'porcentaje', s.porcentaje) order by s.orden, s.id), '[]'::jsonb)
      from public.apertura_socios s join public.terceros t on t.id = s.tercero_id
      where s.apertura_id = v_a.id),
    'socios_disponibles', (
      select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'nombre', t.nombre) order by t.nombre), '[]'::jsonb)
      from public.terceros t where t.es_socio),
    'valores', privado.valores_apertura(v_fecha)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Guardar la apertura de un día.
--   p_tesoreria: [{cuenta_tesoreria_id, valor}]
--   p_socios:    [{tercero_id, porcentaje}]  (suman 100)
-- -----------------------------------------------------------------------------
create function privado.guardar_apertura(
  p_fecha date, p_tesoreria jsonb, p_socios jsonb, p_nota text, p_client_uuid uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inicio date;
  v_estado text;
  v_id bigint;
  v_suma numeric;
  v_linea record;
  v_orden smallint := 0;
begin
  perform privado.exigir_edicion_contable();
  select fecha_inicio_contable, estado into v_inicio, v_estado from public.ajustes_contables;

  if p_client_uuid is not null and exists (select 1 from public.aperturas where client_uuid = p_client_uuid) then
    return privado.apertura(p_fecha) || jsonb_build_object('repetido', true);
  end if;
  if p_fecha is null then
    raise exception 'Elige el día de apertura.' using errcode = 'P0001';
  end if;
  if p_fecha < v_inicio then
    raise exception 'El día de apertura no puede ser anterior al inicio de la contabilidad (%).', to_char(v_inicio, 'DD/MM/YYYY')
      using errcode = 'P0001';
  end if;
  if v_estado = 'oficial' and p_fecha <> v_inicio then
    raise exception 'Con la contabilidad oficial, la apertura es la del día de inicio.' using errcode = 'P0001';
  end if;
  if p_fecha > privado.hoy_bogota() + 90 then
    raise exception 'El día de apertura está muy lejos: prepárala cuando falten menos de tres meses.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(coalesce(p_tesoreria, '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p_socios, '[]'::jsonb)) <> 'array' then
    raise exception 'Datos de la apertura inválidos.' using errcode = '22023';
  end if;

  -- Dinero
  for v_linea in
    select x.cuenta_tesoreria_id, x.valor
    from jsonb_to_recordset(coalesce(p_tesoreria, '[]'::jsonb)) as x (cuenta_tesoreria_id bigint, valor numeric)
  loop
    if v_linea.valor is null or v_linea.valor < 0 then
      raise exception 'El dinero de cada caja o banco va en cero o más.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.cuentas_tesoreria where id = v_linea.cuenta_tesoreria_id and activo) then
      raise exception 'Una de las cajas o bancos no existe o está inactiva.' using errcode = 'P0001';
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(coalesce(p_tesoreria, '[]'::jsonb)))
     <> (select count(distinct x ->> 'cuenta_tesoreria_id') from jsonb_array_elements(coalesce(p_tesoreria, '[]'::jsonb)) x) then
    raise exception 'Una caja o banco está repetida.' using errcode = 'P0001';
  end if;

  -- Socios
  if jsonb_array_length(coalesce(p_socios, '[]'::jsonb)) = 0 then
    raise exception 'Elige a los socios y cuánto le toca a cada uno.' using errcode = 'P0001';
  end if;
  for v_linea in
    select x.tercero_id, x.porcentaje
    from jsonb_to_recordset(p_socios) as x (tercero_id bigint, porcentaje numeric)
  loop
    if v_linea.porcentaje is null or v_linea.porcentaje <= 0 or v_linea.porcentaje > 100 then
      raise exception 'El porcentaje de cada socio va entre 0 y 100.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.terceros where id = v_linea.tercero_id and es_socio) then
      raise exception 'Uno de los elegidos no está registrado como socio.' using errcode = 'P0001';
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_socios))
     <> (select count(distinct x ->> 'tercero_id') from jsonb_array_elements(p_socios) x) then
    raise exception 'Un socio está repetido.' using errcode = 'P0001';
  end if;
  select round(sum((x ->> 'porcentaje')::numeric), 4) into v_suma from jsonb_array_elements(p_socios) x;
  if v_suma <> 100 then
    raise exception 'Los porcentajes de los socios suman % %%; deben sumar 100 %%.', trim(to_char(v_suma, 'FM990.99')) using errcode = 'P0001';
  end if;

  insert into public.aperturas (fecha, nota, client_uuid)
  values (p_fecha, nullif(trim(p_nota), ''), p_client_uuid)
  on conflict (fecha) do update set nota = excluded.nota, client_uuid = excluded.client_uuid,
    creado_por = auth.uid(), actualizado_en = now()
  returning id into v_id;

  delete from public.apertura_tesoreria where apertura_id = v_id;
  insert into public.apertura_tesoreria (apertura_id, cuenta_tesoreria_id, valor)
  select v_id, x.cuenta_tesoreria_id, round(x.valor, 2)
  from jsonb_to_recordset(coalesce(p_tesoreria, '[]'::jsonb)) as x (cuenta_tesoreria_id bigint, valor numeric);

  delete from public.apertura_socios where apertura_id = v_id;
  for v_linea in
    select x.tercero_id, x.porcentaje from jsonb_to_recordset(p_socios) as x (tercero_id bigint, porcentaje numeric)
  loop
    v_orden := v_orden + 1;
    insert into public.apertura_socios (apertura_id, tercero_id, porcentaje, orden)
    values (v_id, v_linea.tercero_id, v_linea.porcentaje, v_orden);
  end loop;

  if p_fecha = v_inicio then
    perform privado.contabilizar_apertura(v_id);
  end if;
  return privado.apertura(p_fecha) || jsonb_build_object('repetido', false);
end;
$$;

-- -----------------------------------------------------------------------------
-- Reiniciar: igual que en la fase 8, y además la apertura del día de inicio
-- entra como primer comprobante (AP-1), antes que los hechos de la operación.
-- -----------------------------------------------------------------------------
create or replace function privado.reiniciar_contabilidad(p_fecha date, p_oficial boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado text;
  v_fila record;
  v_apertura bigint;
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
  update public.aperturas set comprobante_id = null where comprobante_id is not null;

  perform set_config('monet.contabilidad_interna', '1', true);
  update public.ajustes_contables
  set fecha_inicio_contable = p_fecha, estado = case when p_oficial then 'oficial' else 'practica' end
  where id = 1;
  perform set_config('monet.contabilidad_interna', '', true);

  perform privado.reconstruir_capas();

  select id into v_apertura from public.aperturas where fecha = p_fecha;
  if v_apertura is not null then
    perform privado.contabilizar_apertura(v_apertura);
  end if;

  -- En orden de fecha, para que los consecutivos sigan el calendario.
  for v_fila in
    select h.* from privado.hechos_contables(p_fecha) h order by h.fecha, h.prioridad, h.id
  loop
    perform privado.encolar_contable(v_fila.evento, v_fila.tabla, v_fila.id, 'contabilizar', v_fila.resumen);
  end loop;

  return jsonb_build_object(
    'contabilizados', (select count(*) from public.cola_contable where estado = 'contabilizado'),
    'con_error', (select count(*) from public.cola_contable where estado = 'error'),
    'apertura', (select a.comprobante_id is not null from public.aperturas a where a.id = v_apertura)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Lista de arranque: el punto «apertura» se revisa solo.
-- -----------------------------------------------------------------------------
create or replace function privado.lista_arranque(p_fecha date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_fecha date := coalesce(p_fecha, privado.hoy_bogota());
  v_sin_impuesto integer;
  v_reglas integer;
  v_renglones integer;
  v_cola integer;
  v_items jsonb;
begin
  if not privado.ve_contabilidad() then
    raise exception 'No tienes acceso a la contabilidad.' using errcode = '42501';
  end if;

  v_sin_impuesto := (privado.impuestos_por_producto() ->> 'pendientes')::integer;
  select count(*) into v_reglas from public.reglas_contables r where r.activo and r.por_confirmar;
  -- Cuentas con movimiento que saldrían en «Otros» en los estados financieros.
  select count(*) into v_renglones
  from public.cuentas_contables c
  left join privado.rubros_de_cuentas() m on m.cuenta_id = c.id
  left join public.rubros_ef r on r.id = m.rubro_id
  where c.activo and c.acepta_movimiento and c.clase <= 7
    and (r.id is null or r.codigo in ('otros_activos', 'otros_pasivos', 'otro_patrimonio'))
    and exists (select 1 from public.comprobante_lineas l where l.cuenta_id = c.id);
  select count(*) into v_cola from public.cola_contable q where q.estado in ('pendiente', 'error');

  v_items := jsonb_build_array(
    jsonb_build_object('clave', 'nit', 'manual', false,
      'hecho', exists (select 1 from public.ajustes_negocio n where length(trim(coalesce(n.nit, ''))) > 0)),
    jsonb_build_object('clave', 'marco', 'manual', false,
      'hecho', exists (select 1 from public.ajustes_contables a where a.marco_contable <> 'por_definir')),
    jsonb_build_object('clave', 'uvt', 'manual', false, 'anio', extract(year from v_fecha)::integer,
      'hecho', exists (select 1 from public.uvt u where u.anio = extract(year from v_fecha) and u.confirmado)),
    jsonb_build_object('clave', 'renta', 'manual', false,
      'hecho', exists (select 1 from public.ajustes_tributarios t where t.tarifa_renta_confirmada)),
    jsonb_build_object('clave', 'iva_descontable', 'manual', false,
      'hecho', exists (select 1 from public.ajustes_tributarios t where t.iva_descontable <> 'por_definir')),
    jsonb_build_object('clave', 'impuestos_productos', 'manual', false, 'faltan', v_sin_impuesto, 'hecho', v_sin_impuesto = 0),
    jsonb_build_object('clave', 'reglas', 'manual', false, 'faltan', v_reglas, 'hecho', v_reglas = 0),
    jsonb_build_object('clave', 'renglones', 'manual', false, 'faltan', v_renglones, 'hecho', v_renglones = 0),
    jsonb_build_object('clave', 'por_contabilizar', 'manual', false, 'faltan', v_cola, 'hecho', v_cola = 0),
    jsonb_build_object('clave', 'conteo', 'manual', false,
      'hecho', exists (select 1 from public.tomas_fisicas t where t.fecha between v_fecha - 3 and v_fecha)),
    jsonb_build_object('clave', 'apertura', 'manual', false,
      'hecho', exists (select 1 from public.aperturas a where a.fecha = v_fecha
                       and exists (select 1 from public.apertura_socios s where s.apertura_id = a.id)))
  ) || (
    select jsonb_agg(jsonb_build_object('clave', c.clave, 'manual', true, 'hecho', m.clave is not null,
      'en', m.marcado_en) order by c.orden)
    from (values ('catalogo', 1), ('regimen', 2), ('usuarios', 3)) as c (clave, orden)
    left join public.arranque_marcas m on m.clave = c.clave
  );

  return jsonb_build_object(
    'fecha', v_fecha,
    'estado', (select a.estado from public.ajustes_contables a),
    'items', v_items,
    'faltan', (select count(*) from jsonb_array_elements(v_items) x where not (x ->> 'hecho')::boolean),
    -- Asientos hechos a mano (notas, aportes) que se borran al iniciar la oficial.
    -- La apertura guiada no cuenta: tiene origen y se vuelve a registrar sola.
    'manuales', (select count(*) from public.comprobantes k where k.origen_tabla is null and k.reversa_de is null)
  );
end;
$$;

create or replace function privado.marcar_arranque(p_clave text, p_hecho boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not privado.es_admin() then
    raise exception 'Solo la administración marca la lista de arranque.' using errcode = '42501';
  end if;
  if p_clave is null or p_clave not in ('catalogo', 'regimen', 'usuarios') then
    raise exception 'Ese punto de la lista no se marca a mano.' using errcode = '22023';
  end if;
  if coalesce(p_hecho, false) then
    insert into public.arranque_marcas (clave) values (p_clave)
    on conflict (clave) do update set marcado_por = auth.uid(), marcado_en = now();
  else
    delete from public.arranque_marcas where clave = p_clave;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Envoltorios públicos y privilegios
-- -----------------------------------------------------------------------------
create function public.apertura(p_fecha date default null)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.apertura(p_fecha); $$;

create function public.guardar_apertura(
  p_fecha date, p_tesoreria jsonb, p_socios jsonb, p_nota text default null, p_client_uuid uuid default null
)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.guardar_apertura(p_fecha, p_tesoreria, p_socios, p_nota, p_client_uuid); $$;

revoke all on function
  privado.valores_apertura(date), privado.contabilizar_apertura(bigint)
from public, anon, authenticated;

revoke all on function
  privado.apertura(date), privado.guardar_apertura(date, jsonb, jsonb, text, uuid)
from public, anon;
grant execute on function
  privado.apertura(date), privado.guardar_apertura(date, jsonb, jsonb, text, uuid)
to authenticated;

revoke all on function
  public.apertura(date), public.guardar_apertura(date, jsonb, jsonb, text, uuid)
from public, anon;
grant execute on function
  public.apertura(date), public.guardar_apertura(date, jsonb, jsonb, text, uuid)
to authenticated;

-- Las tablas solo se leen; se escriben por guardar_apertura.
revoke all on public.aperturas, public.apertura_tesoreria, public.apertura_socios from anon, authenticated;
grant select on public.aperturas, public.apertura_tesoreria, public.apertura_socios to authenticated;

alter table public.aperturas enable row level security;
alter table public.apertura_tesoreria enable row level security;
alter table public.apertura_socios enable row level security;

create policy "aperturas: ver" on public.aperturas for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "apertura_tesoreria: ver" on public.apertura_tesoreria for select to authenticated
  using ((select privado.ve_contabilidad()));
create policy "apertura_socios: ver" on public.apertura_socios for select to authenticated
  using ((select privado.ve_contabilidad()));
