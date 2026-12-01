-- =============================================================================
-- Monet · MiniERP — El portal mayorista ve las reglas generales del canal
--
-- privado.precio_para aplica a cada mayorista sus reglas y, si ninguna propia
-- cubre el producto y la cantidad, las reglas activas para "Todos los
-- mayoristas" (cliente_id null, canal mayorista). Hasta ahora el mayorista solo
-- podía leer sus propias reglas, así que su portal mostraba "Precio por
-- confirmar" donde el servidor sí fijaba un precio. Con esta política la vista
-- previa del portal usa las mismas reglas que el servidor.
--
-- No ve reglas de ferias, ni de otros clientes, ni reglas pendientes o inactivas.
-- =============================================================================

drop policy "reglas_precio: ver" on public.reglas_precio;

create policy "reglas_precio: ver" on public.reglas_precio for select to authenticated
  using (
    (select privado.es_admin())
    or (estado = 'activa' and (select privado.tiene_permiso('pedidos')))
    or (estado = 'activa' and cliente_id = (select privado.mi_cliente_id()))
    or (
      estado = 'activa'
      and cliente_id is null
      and canal = 'mayorista'
      and (select privado.mi_cliente_id()) is not null
    )
  );
