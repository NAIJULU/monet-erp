-- =============================================================================
-- Monet · MiniERP — 3/4 Storage privado para comprobantes
-- Ruta de cada archivo: <uuid del usuario que sube>/<uuid aleatorio>.<ext>
-- Se descarga solo con URL firmada de corta duración.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'comprobantes',
  'comprobantes',
  false,
  10485760, -- 10 MB
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Ver/descargar: el admin todos; quien lo subió, los suyos.
create policy "comprobantes: ver"
on storage.objects for select to authenticated
using (
  bucket_id = 'comprobantes'
  and (
    (select privado.es_admin())
    or (
      (storage.foldername(name))[1] = (select auth.uid())::text
      and ((select privado.tiene_permiso('finanzas')) or (select privado.tiene_permiso('ferias')))
    )
  )
);

-- Subir: personal con finanzas o ferias, siempre dentro de su propia carpeta.
create policy "comprobantes: subir"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'comprobantes'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and ((select privado.tiene_permiso('finanzas')) or (select privado.tiene_permiso('ferias')))
);

-- Borrar: solo el admin.
create policy "comprobantes: borrar admin"
on storage.objects for delete to authenticated
using (bucket_id = 'comprobantes' and (select privado.es_admin()));
