-- Supabase crea public.rls_auto_enable() en proyectos nuevos: es la función del
-- disparador de eventos que activa RLS en cada tabla nueva. Es SECURITY DEFINER
-- y, por estar en public, la API la expone como /rest/v1/rpc/rls_auto_enable.
-- Nadie debe llamarla por la API; el disparador de eventos sigue funcionando
-- porque Postgres no revisa EXECUTE al dispararlo.
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end;
$$;
