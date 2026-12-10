-- =============================================================================
-- Monet · MiniERP — Contabilidad, fase 11: facturas de proveedor por correo
--
-- Un buzón propio (Resend) recibe las facturas que el correo del RUT le
-- reenvía. La función «recibir-factura» lee cada adjunto con el mismo lector de
-- la app y deja una fila en la bandeja `facturas_recibidas`:
--   · por_confirmar: factura buena, a nombre del negocio y sin registrar;
--   · rechazada: con el motivo (ya registrada, ya en la bandeja, a nombre de
--     otro, consumidor final o no se pudo leer);
--   · otro_correo: el correo no trae factura (p. ej. el código de Gmail para
--     confirmar el reenvío);
--   · registrada: alguien registró la compra con ese CUFE (lo marca la base);
--   · descartada: alguien de Compras la sacó de la bandeja.
--
-- Nada entra a los libros desde aquí: la fila hace de borrador. Al confirmar,
-- la app sigue el camino de la fase 5 (registrar_compra), que no cambia.
-- Los archivos se guardan en «correo/<cufe>.xml» (bucket facturas) y
-- «correo/<cufe>.pdf» (bucket comprobantes); los sube la función.
-- =============================================================================

create table public.facturas_recibidas (
  id bigint generated always as identity primary key,
  -- El correo, según Resend. Un aviso repetido no duplica: la llave es el
  -- correo más el adjunto ('' cuando la fila es el correo entero).
  correo_id text not null check (length(correo_id) between 1 and 200),
  adjunto text not null default '' check (length(adjunto) <= 300),
  recibido_en timestamptz not null default now(),
  remitente text check (length(remitente) <= 300),
  asunto text check (length(asunto) <= 300),
  -- Las primeras líneas del texto del correo (solo para «otro correo»).
  fragmento text check (length(fragmento) <= 1000),
  estado text not null check (estado in ('por_confirmar', 'rechazada', 'otro_correo', 'registrada', 'descartada')),
  -- Por qué quedó así (rechazada) o un aviso (por_confirmar sin NIT).
  motivo text check (motivo in ('ya_registrada', 'ya_en_bandeja', 'otro_nit', 'consumidor_final', 'ilegible', 'sin_nit')),
  -- Lo que dijo el lector, o el nombre del archivo.
  detalle text check (length(detalle) <= 500),
  cufe text check (cufe ~ '^[0-9a-f]{96}$'),
  numero text check (length(numero) <= 60),
  fecha date,
  emisor_documento text check (length(emisor_documento) <= 30),
  emisor_nombre text check (length(emisor_nombre) <= 120),
  adquirente_documento text check (length(adquirente_documento) <= 30),
  adquirente_nombre text check (length(adquirente_nombre) <= 120),
  total numeric(14, 2) check (total > 0),
  xml_path text check (xml_path ~ '^correo/[0-9a-f]{96}\.xml$'),
  pdf_path text check (pdf_path ~ '^correo/[0-9a-f]{96}\.pdf$'),
  compra_id bigint references public.compras (id) on delete set null,
  tercero_id bigint references public.terceros (id) on delete set null,
  descartada_en timestamptz,
  -- Sin llave foránea a propósito, como en compras.anulada_por.
  descartada_por uuid,
  motivo_descarte text check (length(motivo_descarte) <= 300),
  creado_en timestamptz not null default now(),
  unique (correo_id, adjunto),
  -- Una factura buena trae lo necesario para revisarla.
  check (estado not in ('por_confirmar', 'registrada') or (cufe is not null and xml_path is not null and numero is not null and fecha is not null and total is not null)),
  check (estado <> 'registrada' or compra_id is not null),
  check (estado <> 'rechazada' or motivo is not null),
  check ((estado = 'descartada') = (descartada_en is not null))
);
-- Una misma factura espera confirmación una sola vez.
create unique index facturas_recibidas_cufe_por_confirmar on public.facturas_recibidas (cufe) where estado = 'por_confirmar';
create index facturas_recibidas_estado_idx on public.facturas_recibidas (estado, recibido_en desc);
create index facturas_recibidas_compra_id_idx on public.facturas_recibidas (compra_id);
create index facturas_recibidas_tercero_id_idx on public.facturas_recibidas (tercero_id);

comment on table public.facturas_recibidas is
  'Bandeja de facturas que llegan al buzón de correo. Solo se escribe por recibir_factura_correo, descartar_factura_recibida y el disparador de compras.';

-- -----------------------------------------------------------------------------
-- Recibir (solo la función «recibir-factura», con la llave de servicio)
--
-- p_datos:
--   correo_id, adjunto, recibido_en, remitente, asunto, fragmento
--   tipo: 'factura' | 'ilegible' | 'sin_factura'
--   detalle: el mensaje del lector (ilegible) o el nombre del archivo
--   factura: { cufe, numero, fecha, total,
--              emisor: { numero_documento, dv, nombre },
--              adquirente: { numero_documento, nombre } }
--   xml_path, pdf_path
-- Devuelve { id, estado, motivo, nueva } (nueva = false si el aviso se repitió).
-- -----------------------------------------------------------------------------
create function privado.recibir_factura_correo(p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_correo text := nullif(trim(coalesce(p_datos ->> 'correo_id', '')), '');
  v_adjunto text := left(coalesce(p_datos ->> 'adjunto', ''), 300);
  v_tipo text := p_datos ->> 'tipo';
  v_f jsonb := coalesce(p_datos -> 'factura', '{}'::jsonb);
  v_cufe text;
  v_emisor text;
  v_dv text;
  v_adquirente text;
  v_nit text;
  v_estado text;
  v_motivo text;
  v_compra bigint;
  v_tercero bigint;
  v_id bigint;
  v_fila public.facturas_recibidas;
begin
  if v_correo is null then
    raise exception 'Falta el identificador del correo.' using errcode = 'P0001';
  end if;
  if v_tipo is null or v_tipo not in ('factura', 'ilegible', 'sin_factura') then
    raise exception 'Tipo de adjunto desconocido.' using errcode = 'P0001';
  end if;

  -- Un aviso repetido devuelve lo que ya se guardó.
  select * into v_fila from public.facturas_recibidas r where r.correo_id = v_correo and r.adjunto = v_adjunto;
  if found then
    return jsonb_build_object('id', v_fila.id, 'estado', v_fila.estado, 'motivo', v_fila.motivo, 'nueva', false);
  end if;

  if v_tipo = 'sin_factura' then
    v_estado := 'otro_correo';
  elsif v_tipo = 'ilegible' then
    v_estado := 'rechazada';
    v_motivo := 'ilegible';
  else
    v_cufe := lower(v_f ->> 'cufe');
    if v_cufe is null or v_cufe !~ '^[0-9a-f]{96}$' then
      raise exception 'La factura no trae un CUFE válido.' using errcode = 'P0001';
    end if;
    v_emisor := upper(regexp_replace(coalesce(v_f #>> '{emisor,numero_documento}', ''), '[^0-9A-Za-z]', '', 'g'));
    v_dv := coalesce(v_f #>> '{emisor,dv}', '');
    v_adquirente := upper(regexp_replace(coalesce(v_f #>> '{adquirente,numero_documento}', ''), '[^0-9A-Za-z]', '', 'g'));
    select regexp_replace(coalesce(n.nit, ''), '[^0-9]', '', 'g') into v_nit from public.ajustes_negocio n;
    v_nit := coalesce(v_nit, '');

    -- El proveedor, si ya existe (con o sin dígito de verificación).
    if v_emisor <> '' then
      select t.id into v_tercero from public.terceros t
      where t.numero_documento is not null
        and upper(t.numero_documento) in (v_emisor, v_emisor || v_dv)
      order by t.id
      limit 1;
    end if;

    select c.id into v_compra from public.compras c where c.cufe = v_cufe and c.estado = 'registrada';

    -- Misma comparación que privado.calcular_impuestos_compra (fase 5):
    -- 222222222222 es el «consumidor final» del anexo técnico de la DIAN.
    if v_adquirente = '222222222222' then
      v_estado := 'rechazada';
      v_motivo := 'consumidor_final';
    elsif v_adquirente <> '' and v_nit <> '' and v_adquirente not in (v_nit, left(v_nit, length(v_nit) - 1)) then
      v_estado := 'rechazada';
      v_motivo := 'otro_nit';
    elsif v_compra is not null then
      v_estado := 'rechazada';
      v_motivo := 'ya_registrada';
    elsif exists (select 1 from public.facturas_recibidas r where r.cufe = v_cufe and r.estado = 'por_confirmar') then
      v_estado := 'rechazada';
      v_motivo := 'ya_en_bandeja';
    else
      v_estado := 'por_confirmar';
      if v_nit = '' then
        v_motivo := 'sin_nit';
      end if;
    end if;
  end if;

  begin
    insert into public.facturas_recibidas (
      correo_id, adjunto, recibido_en, remitente, asunto, fragmento, estado, motivo, detalle,
      cufe, numero, fecha, emisor_documento, emisor_nombre, adquirente_documento, adquirente_nombre,
      total, xml_path, pdf_path, compra_id, tercero_id
    ) values (
      v_correo, v_adjunto,
      coalesce((p_datos ->> 'recibido_en')::timestamptz, now()),
      left(nullif(trim(coalesce(p_datos ->> 'remitente', '')), ''), 300),
      left(nullif(trim(coalesce(p_datos ->> 'asunto', '')), ''), 300),
      case when v_estado = 'otro_correo' then left(nullif(trim(coalesce(p_datos ->> 'fragmento', '')), ''), 1000) end,
      v_estado, v_motivo,
      left(nullif(trim(coalesce(p_datos ->> 'detalle', '')), ''), 500),
      v_cufe,
      case when v_tipo = 'factura' then left(v_f ->> 'numero', 60) end,
      case when v_tipo = 'factura' then (v_f ->> 'fecha')::date end,
      nullif(left(v_emisor, 30), ''),
      case when v_tipo = 'factura' then left(v_f #>> '{emisor,nombre}', 120) end,
      nullif(left(v_adquirente, 30), ''),
      case when v_tipo = 'factura' then left(v_f #>> '{adquirente,nombre}', 120) end,
      case when v_tipo = 'factura' then (v_f ->> 'total')::numeric end,
      case when v_tipo = 'factura' then p_datos ->> 'xml_path' end,
      case when v_tipo = 'factura' then p_datos ->> 'pdf_path' end,
      case when v_motivo = 'ya_registrada' then v_compra end,
      v_tercero
    )
    returning id into v_id;
  exception when unique_violation then
    -- Otro aviso guardó lo mismo al tiempo: el mismo correo, o la misma factura.
    select * into v_fila from public.facturas_recibidas r where r.correo_id = v_correo and r.adjunto = v_adjunto;
    if found then
      return jsonb_build_object('id', v_fila.id, 'estado', v_fila.estado, 'motivo', v_fila.motivo, 'nueva', false);
    end if;
    insert into public.facturas_recibidas (
      correo_id, adjunto, recibido_en, remitente, asunto, estado, motivo,
      cufe, numero, fecha, emisor_documento, emisor_nombre, adquirente_documento, adquirente_nombre,
      total, xml_path, pdf_path, tercero_id
    ) values (
      v_correo, v_adjunto,
      coalesce((p_datos ->> 'recibido_en')::timestamptz, now()),
      left(nullif(trim(coalesce(p_datos ->> 'remitente', '')), ''), 300),
      left(nullif(trim(coalesce(p_datos ->> 'asunto', '')), ''), 300),
      'rechazada', 'ya_en_bandeja',
      v_cufe, left(v_f ->> 'numero', 60), (v_f ->> 'fecha')::date,
      nullif(left(v_emisor, 30), ''), left(v_f #>> '{emisor,nombre}', 120),
      nullif(left(v_adquirente, 30), ''), left(v_f #>> '{adquirente,nombre}', 120),
      (v_f ->> 'total')::numeric, p_datos ->> 'xml_path', p_datos ->> 'pdf_path', v_tercero
    )
    returning id into v_id;
    v_estado := 'rechazada';
    v_motivo := 'ya_en_bandeja';
  end;

  return jsonb_build_object('id', v_id, 'estado', v_estado, 'motivo', v_motivo, 'nueva', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- Descartar (quien registra compras)
-- -----------------------------------------------------------------------------
create function privado.descartar_factura_recibida(p_id bigint, p_motivo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado text;
  v_motivo text := left(nullif(trim(coalesce(p_motivo, '')), ''), 300);
begin
  if not privado.tiene_permiso('compras') then
    raise exception 'No tienes permiso para registrar compras.' using errcode = 'P0001';
  end if;
  select r.estado into v_estado from public.facturas_recibidas r where r.id = p_id for update;
  if not found then
    raise exception 'Esa factura ya no está en la bandeja.' using errcode = 'P0001';
  end if;
  if v_estado = 'registrada' then
    raise exception 'Esa factura ya se registró como compra. Si quieres deshacerla, anula la compra.' using errcode = 'P0001';
  end if;
  if v_estado = 'descartada' then
    return;
  end if;
  update public.facturas_recibidas
  set estado = 'descartada',
      descartada_en = now(),
      descartada_por = auth.uid(),
      motivo_descarte = v_motivo
  where id = p_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Al registrar la compra de una factura que espera en la bandeja, sale de ella.
-- (También si se cargó a mano con «Cargar factura».) Las copias repetidas y
-- las que salieron a nombre de otro, si alguien decidió registrarlas igual,
-- quedan también como registradas.
-- -----------------------------------------------------------------------------
create function privado.marcar_factura_recibida_registrada()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.cufe is not null and new.estado = 'registrada' then
    update public.facturas_recibidas
    set estado = 'registrada', compra_id = new.id, motivo = null
    where cufe = new.cufe
      and (estado = 'por_confirmar' or (estado = 'rechazada' and motivo in ('ya_en_bandeja', 'otro_nit', 'consumidor_final')));
  end if;
  return new;
end;
$$;

create trigger compras_marcar_factura_recibida
after insert or update of cufe, estado on public.compras
for each row execute function privado.marcar_factura_recibida_registrada();

-- -----------------------------------------------------------------------------
-- Envoltorios públicos
-- -----------------------------------------------------------------------------
create function public.recibir_factura_correo(p_datos jsonb)
returns jsonb
language sql security invoker set search_path = ''
as $$ select privado.recibir_factura_correo(p_datos); $$;

create function public.descartar_factura_recibida(p_id bigint, p_motivo text default null)
returns void
language sql security invoker set search_path = ''
as $$ select privado.descartar_factura_recibida(p_id, p_motivo); $$;

-- -----------------------------------------------------------------------------
-- Privilegios
-- -----------------------------------------------------------------------------
revoke all on function
  privado.recibir_factura_correo(jsonb), privado.descartar_factura_recibida(bigint, text),
  privado.marcar_factura_recibida_registrada()
from public, anon, authenticated;
grant execute on function privado.recibir_factura_correo(jsonb) to service_role;
grant execute on function privado.descartar_factura_recibida(bigint, text) to authenticated, service_role;

revoke all on function public.recibir_factura_correo(jsonb) from public, anon, authenticated;
grant execute on function public.recibir_factura_correo(jsonb) to service_role;
revoke all on function public.descartar_factura_recibida(bigint, text) from public, anon;
grant execute on function public.descartar_factura_recibida(bigint, text) to authenticated;

-- Solo lectura para la app: se escribe únicamente por las funciones de arriba.
revoke all on public.facturas_recibidas from anon, authenticated;
grant select on public.facturas_recibidas to authenticated;
grant all on public.facturas_recibidas to service_role;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.facturas_recibidas enable row level security;

create policy "facturas_recibidas: ver" on public.facturas_recibidas for select to authenticated
  using ((select privado.ve_compras()));

-- El PDF que llegó por correo lo ven quienes ven las compras (el XML ya lo
-- cubre «facturas: ver»). Solo la función lo sube, con la llave de servicio.
create policy "comprobantes: ver correo"
on storage.objects for select to authenticated
using (
  bucket_id = 'comprobantes'
  and (storage.foldername(name))[1] = 'correo'
  and (select privado.ve_compras())
);
