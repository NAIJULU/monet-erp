# Instalar Monet y crear cuentas

## Publicar la app

Primero prepara Supabase con [SUPABASE.md](SUPABASE.md).

**Cloudflare Pages** (cada cambio que llega a la rama `main` se publica solo)

1. En Cloudflare: **Workers & Pages → Create application → Pages → Import an existing Git repository**. Autoriza GitHub y elige el repositorio `monet-erp`.
2. Configuración de compilación:
   - *Framework preset:* `React (Vite)` o `None`.
   - *Build command:* `npm run build`
   - *Build output directory:* `dist`
3. **Environment variables** (en *Production* y también en *Preview*):
   - `VITE_SUPABASE_URL` = la URL del proyecto (`https://<ref>.supabase.co`).
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = la clave publicable (`sb_publishable_…`). Es pública por diseño; la seguridad la dan las reglas RLS.
   - Nunca pongas aquí la clave secreta (`service_role` o `sb_secret_…`).
   - Solo para otro negocio: `VITE_NEGOCIO_NOMBRE` y `VITE_NEGOCIO_LEMA` (ver [NUEVO-NEGOCIO.md](NUEVO-NEGOCIO.md)).
4. **Save and Deploy.** La app queda en `https://<nombre>.pages.dev`. Si cambias las variables, vuelve a publicar (*Deployments → Retry deployment*), porque se incorporan al compilar.
5. Copia esa dirección en Supabase: **Authentication → URL Configuration** (*Site URL* y *Redirect URLs*) y en el secreto `APP_URL` de la función de cuentas (ver [SUPABASE.md](SUPABASE.md)).

Notas:
- `.node-version` fija Node 22 para la compilación.
- `public/_headers` hace que el service worker se revise siempre (para que lleguen las actualizaciones) y agrega cabeceras de seguridad.
- No hace falta regla de redirección: Cloudflare Pages sirve `index.html` en rutas como `/pedidos` porque el proyecto no tiene `404.html`.

La app debe servirse por **HTTPS** para poder instalarse.

## Instalar en el celular

**Android (Chrome)**
1. Abre la dirección de la app.
2. Toca el menú **⋮** y luego **Instalar app** (o **Agregar a la pantalla principal**).

**iPhone (Safari)**
1. Abre la dirección de la app en Safari.
2. Toca **Compartir** y luego **Agregar a inicio**.

**Computador (Chrome o Edge):** usa el ícono de instalar en la barra de direcciones.

Cuando haya una versión nueva, la app lo avisa con el botón **Actualizar**. No se recarga sola, para no perder lo que se esté escribiendo.

## Vender en ferias sin señal

1. **Antes de salir (con señal):** instala la app en el celular, entra con tu cuenta y abre el evento en **Ferias**, o toca **Preparar sin conexión**. El evento queda marcado como "Listo sin conexión".
2. **En la feria:** vende con los botones de cada producto. Si no hay señal, cada venta queda **pendiente de sincronizar**; arriba se ve "Sin conexión · N pendientes".
3. **Al volver la señal:** la app envía sola lo pendiente. Cuando todo llega, el indicador dice **Guardado**.
4. **Si algo falla:** el registro queda marcado como **Falló**, con el motivo (por ejemplo, el precio del evento cambió o el evento se cerró). Se puede **reintentar** o **descartar**.

Cuidados:

- **No borres los datos del navegador** ni desinstales la app mientras haya ventas pendientes: están guardadas solo en ese celular.
- **Si cierras sesión con pendientes**, la app te avisa. Se envían cuando vuelvas a entrar con la misma cuenta.
- **No cambies los precios del evento durante la feria:** las ventas que estén en un celular con el precio anterior serán rechazadas para revisión.

## Crear cuentas

El registro público está cerrado: solo la administración crea cuentas.

**Desde la app** (requiere la función `gestionar-usuarios` desplegada, ver [Preparar Supabase](SUPABASE.md#6-función-para-crear-cuentas)):

1. **Ajustes → Usuarios → Invitar usuario.** Escribe correo y nombre, elige el tipo de cuenta:
   - **Operador:** marca solo lo que puede hacer (producción, inventario, pedidos, ingresos y gastos, ferias).
   - **Cliente mayorista:** elige su ficha de cliente; solo verá sus precios y sus pedidos.
   - **Administración:** acceso total.
2. La persona recibe un correo para crear su contraseña. Si no le llegó o la olvidó: **Editar → Reenviar acceso**.
3. Para cambiar permisos o **desactivar** una cuenta: **Editar**. El cambio aplica de inmediato. No puedes desactivar tu propia cuenta ni dejar el negocio sin administración.

**Sin la función** (o si falla), desde Supabase:

1. **Authentication → Users → Invite user** con el correo de la persona.
2. En **SQL Editor**, asigna rol y permisos.

Operador (ejemplo: ferias e inventario):

```sql
update public.perfiles
set activo = true, rol = 'operador', nombre = 'Nombre',
    perm_ferias = true, perm_inventario = true
where correo = 'persona@ejemplo.com';
```

Cliente mayorista (vinculado a su ficha de cliente):

```sql
update public.perfiles
set activo = true, rol = 'mayorista', nombre = 'Compras Pargo Rojo',
    cliente_id = (select id from public.clientes where nombre = 'Restaurante Pargo Rojo')
where correo = 'compras@pargorojo.com';
```

Desactivar una cuenta (el acceso se corta de inmediato):

```sql
update public.perfiles set activo = false where correo = 'persona@ejemplo.com';
```

Permisos de operador disponibles: `perm_produccion`, `perm_inventario`, `perm_pedidos`, `perm_finanzas`, `perm_ferias`.

Para que la producción descuente ingredientes, la administración debe definir en **Productos y recetas** el rendimiento de cada receta y la cantidad y unidad de cada insumo, y en **Insumos** la unidad de inventario. Lo que falte se muestra antes de registrar y no se descuenta.

## Desarrollo local

```bash
npm ci
```

```bash
cp .env.example .env
```

```bash
npm run dev
```

## Pruebas

| Comando | Qué prueba |
|---|---|
| `npm test` | Formatos de pesos y fechas en Bogotá, permisos, costeo de recetas, reglas de precio, pedidos, enlaces de WhatsApp, inventario, finanzas y ferias, incluida la cola sin conexión |
| `npm run test:db` | Migraciones y RLS por rol en un Postgres 16 local desechable (necesita Postgres 16 instalado) |
| `npm run test:ui` | Flujos en celular y escritorio con un Supabase simulado en memoria (login por rol, confirmar costos, recetas, insumos, clientes, reglas, notas, pedidos, portal mayorista, producción, entradas, mermas, conteos, compras a proveedores con pagos y anulación, ingresos, gastos, comprobantes, exportación, ferias sin conexión (incluida una recarga en modo avión con el service worker), inicio, informes y ajustes de cuentas y catálogos); guarda capturas en `docs/capturas/` (necesita Playwright) |
| `npm run typecheck` | Tipos de TypeScript |
