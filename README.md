# Monet · MiniERP

PWA para gestionar Monet, heladería artesanal: productos y recetas, inventario, pedidos, clientes mayoristas, ingresos y gastos, y ferias.

- **Frontend:** React + Vite + TypeScript, shadcn/ui, TanStack Query, PWA.
- **Backend:** Supabase (Auth, Postgres con RLS, Storage privado, una Edge Function).
- **Idioma y formatos:** español de Colombia, pesos (COP), hora de America/Bogota.

## Documentos

- [Plan del producto](docs/PLAN.md)
- [Preparar Supabase](docs/SUPABASE.md)
- [Publicar, instalar y crear cuentas](docs/INSTALACION.md)
- [Poner la app a otro negocio](docs/NUEVO-NEGOCIO.md)
- [Manual práctico para el negocio](https://monet-erp.pages.dev/manual/) (con videos; archivos en `public/manual/`, cómo regenerarlo en [docs/manual/LEEME.md](docs/manual/LEEME.md))

## Estado

- **Fase 0 (terminada):** proyecto base, sistema de diseño, esquema con RLS, datos iniciales, acceso, permisos por rol y navegación.
- **Fase 1 (terminada):** productos, recetas e insumos con costo y margen (marcados como incompletos o aproximados cuando faltan datos), confirmación guiada de los valores anotados, clientes, reglas de precio, notas internas e historial.
- **Fase 2 (terminada):** pedidos internos con precio automático o manual, estados con motivo e historial, pedidos cerrados bloqueados, resumen para el cliente (WhatsApp, copiar, imprimir/PDF) sin notas internas, y portal mayorista para pedir, seguir y cancelar.
- **Fase 3 (terminada):** existencias de producto e insumos con alertas y "por producir", producción con vista previa de lo que se descuenta, entradas, mermas con motivo, ajustes por conteo, historial de movimientos y descuento automático al entregar pedidos.
- **Fase 4 (terminada):** ingresos y gastos por periodo con totales, comprobantes privados (foto o PDF) con enlaces temporales, exportación a Excel (CSV), pagos ligados a pedidos y acceso directo para pagar procesos delegados.
- **Fase 5 (terminada):** ferias y eventos con venta rápida, lista de precios por evento, gastos del evento, cuadre por método de pago y utilidad estimada. Las ventas y gastos se registran sin señal y se envían solos al volver la conexión, con estado visible (pendiente, guardado o falló).
- **Fase 6 (terminada):** inicio con ventas, gastos y margen estimado del periodo, pedidos pendientes, por producir, alertas y ferias; informes de ventas (por día, producto, cliente y evento, con vista de tabla y exportación), margen (solo con costos confirmados), valor del inventario y actividad; ajustes de usuarios (invitar, permisos, desactivar), datos del negocio, estados de pedido, categorías, métodos de pago y este dispositivo.

Las seis fases del plan están construidas. Antes de usarla con datos reales: aplicar las migraciones, desplegar la función de cuentas y confirmar en la app los valores marcados como pendientes (ver [Preparar Supabase](docs/SUPABASE.md)).
