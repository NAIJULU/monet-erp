-- =============================================================================
-- Monet · MiniERP — Contabilidad, fase 5: la factura del proveedor por XML
--
-- La factura electrónica del proveedor se carga (XML o ZIP) y la compra llega
-- llena. Esta migración:
--   · guarda en la compra el código único de la factura (CUFE) y su XML, y no
--     deja registrar dos veces la misma factura;
--   · crea el bucket privado «facturas» (nadie cambia ni borra lo guardado);
--   · recuerda, por proveedor, qué es cada ítem de su factura;
--   · usa el IVA de cada renglón tal como viene (ya no un reparto) cuando la
--     compra sale de una factura;
--   · avisa, sin bloquear, cuando la factura salió a nombre de otro.
--
-- Quien lee el archivo es la app (src/lib/ubl.ts). La base no confía en lo que
-- le mandan: revisa el proveedor, el archivo guardado y que los valores sumen.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- La compra y su factura
-- -----------------------------------------------------------------------------
alter table public.compras
  add column cufe text check (cufe ~ '^[0-9a-f]{96}$'),
  add column xml_path text,
  -- A nombre de quién salió la factura, tal como lo dice el archivo.
  add column adquirente_documento text,
  add column adquirente_nombre text,
  add constraint compras_factura_xml check (
    (cufe is null) = (xml_path is null) and (cufe is null or tipo_soporte = 'factura_electronica')
  );

-- Una factura se registra una sola vez. Si la compra se anula, se puede volver a cargar.
create unique index compras_cufe_unico on public.compras (cufe) where cufe is not null and estado = 'registrada';

-- -----------------------------------------------------------------------------
-- Bucket privado «facturas»: <usuario que la cargó>/<cufe>.xml
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('facturas', 'facturas', false, 10485760, array['application/xml', 'text/xml'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Sube quien registra compras, en su carpeta y con el nombre de la factura.
create policy "facturas: subir"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'facturas'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and name ~ '^[^/]+/[0-9a-f]{96}\.xml$'
  and (select privado.tiene_permiso('compras'))
);

-- La ven quienes ven las compras (administración, contabilidad y Compras).
create policy "facturas: ver"
on storage.objects for select to authenticated
using (bucket_id = 'facturas' and (select privado.ve_compras()));

-- Sin política de update ni de delete: lo guardado no se cambia ni se borra.

-- -----------------------------------------------------------------------------
-- Lo aprendido: qué es cada ítem de la factura de un proveedor
-- -----------------------------------------------------------------------------
create table public.proveedor_items (
  id bigint generated always as identity primary key,
  tercero_id bigint not null references public.terceros (id) on delete restrict,
  -- «c:<código del vendedor>» o, si la factura no lo trae, «d:<descripción>».
  clave text not null check (clave ~ '^[cd]:.' and length(clave) <= 200),
  codigo text,
  descripcion text not null,
  -- La unidad tal como la escribe la factura (código UN/ECE).
  unidad_factura text,
  destino text not null check (destino in ('insumo', 'gasto')),
  insumo_id bigint references public.insumos (id) on delete restrict,
  categoria_id bigint references public.categorias_finanzas (id) on delete restrict,
  -- Cuánto trae cada unidad facturada (p. ej. 5 kg por caja).
  unidad text check (unidad in ('g', 'kg', 'ml', 'l', 'und')),
  contenido numeric(14, 4) check (contenido > 0),
  actualizado_en timestamptz not null default now(),
  unique (tercero_id, clave),
  check (
    (destino = 'insumo' and insumo_id is not null and categoria_id is null and unidad is not null and contenido is not null)
    or (destino = 'gasto' and categoria_id is not null and insumo_id is null and unidad is null and contenido is null)
  )
);
create index proveedor_items_insumo_id_idx on public.proveedor_items (insumo_id);
create index proveedor_items_categoria_id_idx on public.proveedor_items (categoria_id);

create trigger bitacora_proveedor_items after insert or update or delete on public.proveedor_items for each row execute function privado.registrar_bitacora();

-- Guarda (o reemplaza) lo que se respondió por un renglón de la factura.
create function privado.aprender_item(
  p_tercero_id bigint, p_alias jsonb, p_destino text, p_insumo_id bigint, p_categoria_id bigint, p_unidad text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clave text := left(nullif(trim(p_alias ->> 'clave'), ''), 200);
  v_contenido numeric := round((p_alias ->> 'contenido')::numeric, 4);
begin
  if jsonb_typeof(p_alias) is distinct from 'object' or v_clave is null or v_clave !~ '^[cd]:.' then
    return;
  end if;
  if p_destino = 'insumo' and (v_contenido is null or v_contenido <= 0) then
    return;
  end if;
  insert into public.proveedor_items (
    tercero_id, clave, codigo, descripcion, unidad_factura, destino, insumo_id, categoria_id, unidad, contenido)
  values (
    p_tercero_id, v_clave, left(nullif(trim(p_alias ->> 'codigo'), ''), 120),
    left(coalesce(nullif(trim(p_alias ->> 'descripcion'), ''), v_clave), 200),
    left(nullif(trim(p_alias ->> 'unidad_factura'), ''), 10), p_destino,
    case when p_destino = 'insumo' then p_insumo_id end, case when p_destino = 'gasto' then p_categoria_id end,
    case when p_destino = 'insumo' then p_unidad end, case when p_destino = 'insumo' then v_contenido end)
  on conflict (tercero_id, clave) do update
  set codigo = excluded.codigo, descripcion = excluded.descripcion, unidad_factura = excluded.unidad_factura,
      destino = excluded.destino, insumo_id = excluded.insumo_id, categoria_id = excluded.categoria_id,
      unidad = excluded.unidad, contenido = excluded.contenido, actualizado_en = now();
end;
$$;

-- Lo que ya se sabe de las facturas de un proveedor (sin lo que ya no se usa).
create function privado.equivalencias_proveedor(p_tercero_id bigint)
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
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'clave', e.clave, 'codigo', e.codigo, 'descripcion', e.descripcion, 'unidad_factura', e.unidad_factura,
      'destino', e.destino, 'insumo_id', e.insumo_id, 'categoria_id', e.categoria_id,
      'unidad', e.unidad, 'contenido', e.contenido
    ) order by e.id), '[]'::jsonb)
    from public.proveedor_items e
    left join public.insumos i on i.id = e.insumo_id
    left join public.categorias_finanzas k on k.id = e.categoria_id
    where e.tercero_id = p_tercero_id
      and case e.destino
            when 'insumo' then i.activo and i.tipo <> 'proceso'
            else k.activo and k.tipo = 'gasto' and k.uso = 'libre' end
  );
end;
$$;

-- Antes de llenar la compra: ¿esa factura ya está registrada? ¿Se parece a una
-- que se registró a mano (mismo proveedor y número)? Lo segundo solo avisa.
create function privado.compra_por_cufe(p_cufe text, p_tercero_id bigint, p_numero text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_numero text := upper(regexp_replace(coalesce(p_numero, ''), '[^0-9A-Za-z]', '', 'g'));
begin
  if not privado.tiene_permiso('compras') then
    raise exception 'No tienes permiso para registrar compras.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'registrada', (
      select jsonb_build_object('id', c.id, 'fecha', c.fecha, 'proveedor', t.nombre, 'total', c.total)
      from public.compras c join public.terceros t on t.id = c.tercero_id
      where c.cufe = lower(trim(p_cufe)) and c.estado = 'registrada'),
    'parecida', (
      select jsonb_build_object('id', c.id, 'fecha', c.fecha, 'proveedor', t.nombre, 'total', c.total)
      from public.compras c join public.terceros t on t.id = c.tercero_id
      where p_tercero_id is not null and v_numero <> '' and c.tercero_id = p_tercero_id
        and c.estado = 'registrada' and c.cufe is null
        and upper(regexp_replace(coalesce(c.numero_soporte, ''), '[^0-9A-Za-z]', '', 'g')) = v_numero
      order by c.id desc limit 1)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Impuestos de la compra: con el IVA de cada renglón cuando viene de la factura
-- p_datos, además de lo de antes:
--   líneas con "iva": 28500        el IVA de ese renglón (ya está en su valor)
--   "cufe", "adquirente": {"numero_documento", "nombre"}
-- Si algún renglón trae su IVA, el IVA de la compra es la suma de los renglones
-- y la base de la retención sale de cada renglón; si no, el IVA de la factura
-- se reparte en proporción, como antes.
-- Devuelve además "iva_exacto".
-- -----------------------------------------------------------------------------
create or replace function privado.calcular_impuestos_compra(p_datos jsonb)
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
  v_exacto boolean;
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
  v_adquirente text;
  v_nit text;
begin
  select * into v_a from public.ajustes_tributarios;
  select * into v_t from public.terceros where id = (p_datos ->> 'tercero_id')::bigint;
  select coalesce(sum(round((l ->> 'valor')::numeric, 2)), 0) into v_total from jsonb_array_elements(v_lineas) l;

  v_exacto := exists (select 1 from jsonb_array_elements(v_lineas) l where l ->> 'iva' is not null);
  if v_exacto then
    if exists (
      select 1 from jsonb_array_elements(v_lineas) l
      where round(coalesce((l ->> 'iva')::numeric, 0), 2) < 0
         or round(coalesce((l ->> 'iva')::numeric, 0), 2) >= round((l ->> 'valor')::numeric, 2)
    ) then
      raise exception 'El IVA de un renglón no puede ser igual ni mayor que su valor.' using errcode = 'P0001';
    end if;
    select coalesce(sum(round(coalesce((l ->> 'iva')::numeric, 0), 2)), 0) into v_valor from jsonb_array_elements(v_lineas) l;
    if p_datos ->> 'iva' is not null and v_iva <> v_valor then
      raise exception 'El IVA de la factura no es la suma del IVA de sus renglones.' using errcode = 'P0001';
    end if;
    v_iva := v_valor;
  end if;

  if v_iva < 0 or (v_total > 0 and v_iva >= v_total) then
    raise exception 'El IVA no puede ser igual ni mayor que lo que pagaste.' using errcode = 'P0001';
  end if;

  if v_t.id is not null then
    v_avisos := privado.avisos_soporte(v_t.id, coalesce(nullif(p_datos ->> 'tipo_soporte', ''), 'otro'));
  end if;

  -- La factura salió a nombre de otro. 222222222222 es el adquirente genérico
  -- («consumidor final») del anexo técnico de la DIAN. Con el NIT del negocio
  -- sin escribir en Ajustes solo se reconoce ese caso.
  if p_datos ->> 'cufe' is not null then
    v_adquirente := upper(regexp_replace(coalesce(p_datos #>> '{adquirente,numero_documento}', ''), '[^0-9A-Za-z]', '', 'g'));
    select regexp_replace(coalesce(n.nit, ''), '[^0-9]', '', 'g') into v_nit from public.ajustes_negocio n;
    v_nit := coalesce(v_nit, '');
    if v_adquirente = '222222222222'
       or (v_adquirente <> '' and v_nit <> '' and v_adquirente not in (v_nit, left(v_nit, length(v_nit) - 1))) then
      v_avisos := v_avisos || 'factura_a_otro'::text;
    end if;
  end if;

  if v_a.regimen_empresa = 'ordinario' and v_total > 0 and v_t.id is not null and v_t.regimen is distinct from 'simple' then
    v_uvt := privado.uvt_confirmada(v_fecha);
    if v_uvt is null then
      v_avisos := v_avisos || 'falta_uvt'::text;
    else
      for v_grupo in
        select x.concepto, sum(x.valor) as bruto, sum(x.iva) as iva
        from (
          select case l ->> 'destino'
                   when 'gasto' then (select k.concepto_retencion from public.categorias_finanzas k
                                      where k.id = (l ->> 'categoria_id')::bigint)
                   else 'compras' end as concepto,
                 round((l ->> 'valor')::numeric, 2) as valor,
                 round(coalesce((l ->> 'iva')::numeric, 0), 2) as iva
          from jsonb_array_elements(v_lineas) l
        ) x
        where x.concepto is not null
        group by x.concepto order by x.concepto
      loop
        -- La base es lo comprado sin IVA.
        v_base := case when v_exacto then v_grupo.bruto - v_grupo.iva
                       else round(v_grupo.bruto - v_iva * v_grupo.bruto / v_total, 2) end;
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
    'iva_exacto', v_exacto,
    'retenciones', v_retenciones, 'retencion', v_retencion, 'a_pagar', v_total - v_retencion,
    'avisos', to_jsonb(v_avisos), 'regimen_empresa', v_a.regimen_empresa);
end;
$$;

-- Que la factura salió a nombre de otro lo da por revisado quien lleva la contabilidad.
create or replace function privado.avisos_pendientes()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['falta_rut', 'pendiente_documento_soporte', 'datos_proveedor_pendientes', 'retencion_por_revisar',
               'falta_uvt', 'factura_a_otro'];
$$;

-- -----------------------------------------------------------------------------
-- Registrar una compra
-- p_datos, además de lo de antes, cuando sale de una factura electrónica:
--   "cufe": "…96 caracteres…"        el código único de la factura
--   "total_factura": 268300           lo que dice la factura que se paga
--   "emisor": {"tipo_documento", "numero_documento", "dv"}
--   "adquirente": {"numero_documento", "nombre"}
--   líneas con "iva" (el del renglón) y "alias": {"clave", "codigo"?,
--     "descripcion", "unidad_factura"?, "contenido"?}  lo que se aprende
-- El XML ya debe estar guardado en facturas/<quien registra>/<cufe>.xml.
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
  v_t public.terceros;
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
  v_exacto boolean;
  v_descontable boolean;
  v_descontada boolean := coalesce((p_datos ->> 'retencion_descontada')::boolean, false);
  v_retencion numeric;
  v_avisos text[];
  v_costo numeric;
  v_pagar numeric;
  v_cufe text := nullif(lower(trim(p_datos ->> 'cufe')), '');
  v_xml text;
  v_doc text;
  v_dv smallint;
  v_otra record;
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

  -- La compra sale de una factura electrónica: nada de lo que manda la app se cree sin revisar.
  if v_cufe is not null then
    if v_cufe !~ '^[0-9a-f]{96}$' then
      raise exception 'El código de la factura (CUFE) no es válido.' using errcode = 'P0001';
    end if;
    if v_soporte <> 'factura_electronica' then
      raise exception 'Una compra cargada desde su archivo es una factura electrónica.' using errcode = 'P0001';
    end if;
    if nullif(trim(p_datos ->> 'numero_soporte'), '') is null then
      raise exception 'Falta el número de la factura.' using errcode = 'P0001';
    end if;
    if exists (select 1 from jsonb_array_elements(p_datos -> 'lineas') l where l ->> 'iva' is null) then
      raise exception 'Falta el IVA de cada renglón de la factura.' using errcode = 'P0001';
    end if;
    if round((p_datos ->> 'total_factura')::numeric, 2) is distinct from v_total then
      raise exception 'Los valores no suman el total de la factura.' using errcode = 'P0001';
    end if;

    select c.fecha, t.nombre into v_otra
    from public.compras c join public.terceros t on t.id = c.tercero_id
    where c.cufe = v_cufe and c.estado = 'registrada';
    if found then
      raise exception 'Esta factura ya está registrada: compra del % a %.', to_char(v_otra.fecha, 'DD/MM/YYYY'), v_otra.nombre
        using errcode = 'P0001';
    end if;

    -- El proveedor elegido tiene que ser quien expidió la factura.
    v_doc := nullif(upper(regexp_replace(coalesce(p_datos #>> '{emisor,numero_documento}', ''), '[^0-9A-Za-z]', '', 'g')), '');
    v_dv := case when (p_datos #>> '{emisor,dv}') ~ '^[0-9]$' then (p_datos #>> '{emisor,dv}')::smallint end;
    if v_doc is null then
      raise exception 'Falta quién expidió la factura.' using errcode = 'P0001';
    end if;
    select * into v_t from public.terceros where id = v_tercero for update;
    if v_t.numero_documento is null then
      select t.nombre into v_otra from public.terceros t
      where t.id <> v_tercero and upper(t.numero_documento) in (v_doc, v_doc || v_dv::text)
      order by t.id limit 1;
      if found then
        raise exception 'El documento de esta factura es de otro proveedor que ya existe: «%». Elígelo a él.', v_otra.nombre
          using errcode = 'P0001';
      end if;
      update public.terceros
      set tipo_documento = case when p_datos #>> '{emisor,tipo_documento}' in ('NIT', 'CC', 'CE', 'PAS')
                                then p_datos #>> '{emisor,tipo_documento}' else 'OTRO' end,
          numero_documento = v_doc
      where id = v_tercero;
    elsif upper(v_t.numero_documento) not in (v_doc, v_doc || coalesce(v_dv::text, '')) then
      raise exception 'Esta factura la expidió otro (documento %), no «%». Elige el proveedor correcto.', v_doc, v_proveedor
        using errcode = 'P0001';
    end if;

    -- El archivo tiene que estar guardado, y en la carpeta de quien registra.
    v_xml := (select auth.uid())::text || '/' || v_cufe || '.xml';
    if not exists (select 1 from storage.objects o where o.bucket_id = 'facturas' and o.name = v_xml) then
      raise exception 'No se pudo guardar el archivo de la factura. Vuelve a intentarlo.' using errcode = 'P0001';
    end if;
  end if;

  -- La base calcula; del cliente solo se toma si la retención se descontó.
  v_imp := privado.calcular_impuestos_compra(p_datos || jsonb_build_object('fecha', v_fecha, 'pago', null));
  v_iva := (v_imp ->> 'iva')::numeric;
  v_exacto := coalesce((v_imp ->> 'iva_exacto')::boolean, false);
  v_descontable := (v_imp ->> 'iva_descontable')::boolean;
  v_retencion := (v_imp ->> 'retencion')::numeric;
  select coalesce(array_agg(a), '{}') into v_avisos from jsonb_array_elements_text(v_imp -> 'avisos') a;
  if v_retencion > 0 and not v_descontada then
    v_avisos := v_avisos || 'retencion_no_descontada'::text;
  end if;

  begin
    insert into public.compras (
      tercero_id, fecha, tipo_soporte, numero_soporte, nota, total, client_uuid, creado_por,
      iva, iva_descontable, retenido, avisos, cufe, xml_path, adquirente_documento, adquirente_nombre)
    values (v_tercero, v_fecha, v_soporte, nullif(trim(p_datos ->> 'numero_soporte'), ''),
            nullif(trim(p_datos ->> 'nota'), ''), v_total, p_client_uuid, (select auth.uid()),
            v_iva, v_descontable, case when v_descontada then v_retencion else 0 end, v_avisos, v_cufe, v_xml,
            case when v_cufe is not null then left(nullif(trim(p_datos #>> '{adquirente,numero_documento}'), ''), 30) end,
            case when v_cufe is not null then left(nullif(trim(p_datos #>> '{adquirente,nombre}'), ''), 120) end)
    on conflict (client_uuid) do nothing
    returning * into v_c;
  exception when unique_violation then
    -- Dos personas cargaron la misma factura al tiempo.
    raise exception 'Esta factura ya está registrada.' using errcode = 'P0001';
  end;
  if v_c.id is null then
    select c.id into v_id from public.compras c where c.client_uuid = p_client_uuid;
    return privado.resultado_compra(v_id, true);
  end if;
  update public.terceros set es_proveedor = true where id = v_tercero and not es_proveedor;
  -- Lo que la factura deja saber del proveedor, si no se sabía.
  if v_cufe is not null then
    update public.terceros
    set digito_verificacion = coalesce(digito_verificacion, v_dv),
        facturador_electronico = coalesce(facturador_electronico, true)
    where id = v_tercero and ((digito_verificacion is null and v_dv is not null) or facturador_electronico is null);
  end if;

  insert into public.compra_retenciones (compra_id, concepto, condicion, base, tarifa, valor, cuenta_id, descontada)
  select v_c.id, r ->> 'concepto', r ->> 'condicion', (r ->> 'base')::numeric, (r ->> 'tarifa')::numeric,
         (r ->> 'valor')::numeric, (r ->> 'cuenta_id')::bigint, v_descontada
  from jsonb_array_elements(v_imp -> 'retenciones') r;

  v_iva_resto := v_iva;
  for v_linea in select * from jsonb_array_elements(p_datos -> 'lineas') loop
    v_orden := v_orden + 1;
    v_valor := round((v_linea ->> 'valor')::numeric, 2);
    if v_exacto then
      -- El IVA del renglón, tal como lo trae la factura.
      v_iva_linea := round(coalesce((v_linea ->> 'iva')::numeric, 0), 2);
    else
      -- El IVA de la factura se reparte en proporción; el último renglón lleva el resto.
      v_iva_linea := case when v_orden = v_cuantas then v_iva_resto else round(v_iva * v_valor / v_total, 2) end;
      v_iva_linea := least(greatest(v_iva_linea, 0), v_valor - 0.01);
      v_iva_resto := v_iva_resto - v_iva_linea;
    end if;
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
      if v_cufe is not null then
        perform privado.aprender_item(v_tercero, v_linea -> 'alias', 'insumo', v_insumo.id, null, v_unidad);
      end if;

    elsif v_linea ->> 'destino' = 'gasto' then
      select k.id into v_categoria from public.categorias_finanzas k
      where k.id = (v_linea ->> 'categoria_id')::bigint and k.tipo = 'gasto' and k.activo and k.uso = 'libre';
      if not found then
        raise exception 'Elige en qué se gastó.' using errcode = 'P0001';
      end if;
      insert into public.compra_lineas (compra_id, orden, destino, categoria_id, descripcion, valor, iva, costo)
      values (v_c.id, v_orden, 'gasto', v_categoria, nullif(trim(v_linea ->> 'descripcion'), ''), v_valor, v_iva_linea, v_costo);
      if v_cufe is not null then
        perform privado.aprender_item(v_tercero, v_linea -> 'alias', 'gasto', null, v_categoria, null);
      end if;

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
-- Consultas: la compra muestra su factura
-- -----------------------------------------------------------------------------
create or replace function privado.lista_compras(p_desde date, p_hasta date, p_por_pagar boolean, p_pendientes boolean)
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
         c.soporte_path is not null or c.xml_path is not null,
         c.total, g.pagado, c.total - c.retenido - g.pagado, c.estado,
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
        'valor', l.valor, 'iva', l.iva, 'costo_unitario', l.costo_unitario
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
  )
  -- La factura electrónica de la que salió (jsonb_build_object no admite más de 100 argumentos).
  || jsonb_build_object(
    'cufe', c.cufe, 'xml_path', c.xml_path,
    'adquirente_documento', c.adquirente_documento, 'adquirente_nombre', c.adquirente_nombre)
  into v_resultado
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

-- CA 5.4: el comprobante es inmutable y el soporte puede llegar después, así
-- que el comprobante no guarda el archivo: muestra los de su compra de origen
-- (la compra misma o la del pago).
create function privado.soportes_comprobante(p_id bigint)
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
  return (
    select jsonb_build_object(
      'compra_id', c.id, 'numero_soporte', c.numero_soporte, 'xml_path', c.xml_path, 'soporte_path', c.soporte_path)
    from public.comprobantes k
    join public.compras c on c.id = case k.origen_tabla
      when 'compras' then k.origen_id
      when 'compra_pagos' then (select p.compra_id from public.compra_pagos p where p.id = k.origen_id) end
    where k.id = p_id
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- RPC públicas
-- -----------------------------------------------------------------------------
create function public.equivalencias_proveedor(p_tercero_id bigint)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.equivalencias_proveedor(p_tercero_id); $$;

create function public.compra_por_cufe(p_cufe text, p_tercero_id bigint default null, p_numero text default null)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.compra_por_cufe(p_cufe, p_tercero_id, p_numero); $$;

create function public.soportes_comprobante(p_id bigint)
returns jsonb
language sql stable security invoker set search_path = ''
as $$ select privado.soportes_comprobante(p_id); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on function privado.equivalencias_proveedor(bigint), privado.compra_por_cufe(text, bigint, text),
  privado.soportes_comprobante(bigint)
to authenticated, service_role;

revoke all on function public.equivalencias_proveedor(bigint), public.compra_por_cufe(text, bigint, text),
  public.soportes_comprobante(bigint) from public, anon;
grant execute on function public.equivalencias_proveedor(bigint), public.compra_por_cufe(text, bigint, text),
  public.soportes_comprobante(bigint) to authenticated;

-- Solo lectura: lo escribe el registro de la compra.
revoke all on public.proveedor_items from anon, authenticated;
grant all on public.proveedor_items to service_role;
grant select on public.proveedor_items to authenticated;

alter table public.proveedor_items enable row level security;
create policy "proveedor_items: ver" on public.proveedor_items for select to authenticated
  using ((select privado.ve_compras()));
