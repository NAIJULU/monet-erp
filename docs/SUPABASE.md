# Preparar Supabase para Monet

Guía para dejar listo el backend: base de datos, permisos, archivos y cuentas.

> Los nombres de menús del panel de Supabase cambian con frecuencia. Si alguno no coincide, busca la opción equivalente.

## 1. Crear el proyecto

1. Entra a [supabase.com](https://supabase.com) y crea un proyecto. La región más cercana a Colombia suele ser **São Paulo**.
2. Guarda la contraseña de la base de datos en un lugar seguro.
3. En **Project Settings → API Keys** copia:
   - la **URL del proyecto** (`https://xxxx.supabase.co`);
   - la **clave publicable** (`sb_publishable_...`). Si tu proyecto solo muestra la clave `anon`, usa esa.
   - **No copies la clave secreta / `service_role` al frontend.** Solo la usa la Edge Function, y Supabase se la entrega automáticamente.

## 2. Crear las tablas, permisos y datos iniciales

Las migraciones están en `supabase/migrations/` y se aplican **en orden**:

| Archivo | Qué hace |
|---|---|
| `…140000_esquema.sql` | Tablas, índices y vistas de existencias |
| `…140100_seguridad.sql` | Roles, funciones de permisos, RLS, precios calculados en el servidor y bitácora |
| `…140200_storage.sql` | Bucket privado `comprobantes` y sus políticas |
| `…140300_datos_iniciales.sql` | Productos, insumos, valores de receta (pendientes), clientes y precios |
| `…140400_fase1_costos_precios.sql` | Costeo desde el insumo, condiciones semanales siempre manuales, `crear_producto` y `confirmar_base_receta` |
| `…140500_fase2_pedidos.sql` | `crear_pedido` y `cambiar_estado_pedido` (con motivo en el historial), pedidos cerrados bloqueados y cancelación desde el portal |
| `…140600_fase3_inventario.sql` | Producción con vista previa (solo descuenta lo que tiene cantidad, unidad y rendimiento), descuento al entregar un pedido y devolución si se reabre, mínimo de producto terminado |
| `…140700_fase4_finanzas.sql` | La categoría debe coincidir con el tipo (ingreso o gasto), el comprobante solo puede ser un archivo de quien lo adjunta y el autor no se cambia |
| `…140800_fase5_ferias.sql` | Lista de precios por evento, validación de cada venta en el servidor (precio de la lista y evento abierto), descuento de inventario por venta y `crear_evento` |
| `…140900_fase6_informes.sql` | `informe_ventas`: ventas del periodo (pedidos entregados en su fecha de entrega + ventas de ferias), solo para la administración |

**Opción A: con la CLI** (recomendada)

```bash
npx supabase login
```

```bash
npx supabase link --project-ref TU_REF_DEL_PROYECTO
```

```bash
npx supabase db push
```

**Opción B: desde el panel.** En **SQL Editor**, pega y ejecuta cada archivo en el orden de la tabla.

Al terminar, abre **Database → Advisors → Security Advisor** y confirma que no hay alertas de RLS.

## 3. Ajustes de autenticación

En **Authentication**:

1. **Registro público desactivado.** En *Sign In / Providers → Email*, apaga "Allow new users to sign up". Las cuentas solo las crea la administración.
2. **URL Configuration:**
   - *Site URL*: la dirección pública de la app, por ejemplo `https://monet.tudominio.com`.
   - *Redirect URLs*: agrega `https://monet.tudominio.com/restablecer` y, para pruebas locales, `http://localhost:5173/restablecer`.
3. **Plantillas de correo (opcional, recomendado):** traduce al español las plantillas "Invite user" y "Reset password". El enlace `{{ .ConfirmationURL }}` debe quedarse tal cual.

## 4. API de datos

En **Integrations → Data API** (o *Project Settings → Data API*):

- El esquema `public` debe estar expuesto.
- El esquema `privado` **no** debe estar en la lista. Ahí viven las funciones internas de permisos.

Las migraciones conceden permisos explícitos solo al rol `authenticated`. El rol `anon` (sin sesión) no puede leer ninguna tabla.

## 5. Archivos (Storage)

La migración crea el bucket **`comprobantes`** como privado (10 MB máximo; JPG, PNG, WEBP, HEIC o PDF). Verifica en **Storage** que aparezca como *Private*. Los archivos se descargan solo con enlaces firmados de corta duración.

## 6. Función para crear cuentas

```bash
npx supabase functions deploy gestionar-usuarios
```

```bash
npx supabase secrets set APP_URL=https://monet.tudominio.com
```

- `APP_URL` es la dirección pública de la app; la función la usa para el enlace de invitación.
- Opcional: `ORIGENES_PERMITIDOS` (orígenes separados por comas) si la app corre en más de un dominio.
- La función usa `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY`, que Supabase inyecta solo. Si tu proyecto usa únicamente las claves nuevas, revisa en *Edge Functions → Secrets* el nombre de la clave secreta; el código también acepta `SUPABASE_SECRET_KEY`.

La pantalla **Ajustes → Usuarios** la usa para invitar y reenviar el acceso. Cambiar rol, permisos o desactivar una cuenta no pasa por la función: lo guarda la administración directamente en `perfiles`, protegido por RLS (y por un trigger que impide dejar el negocio sin administración).

> Esta función **no se pudo ejecutar** en el entorno donde se construyó la app (no había acceso a Supabase). Pruébala después de desplegarla invitando una cuenta de prueba.

## 7. Primer administrador

1. **Authentication → Users → Add user → Create new user**: correo y contraseña de la dueña, con *Auto Confirm User* marcado.
2. En **SQL Editor**:

```sql
update public.perfiles
set rol = 'admin', activo = true, nombre = 'Nombre de la dueña'
where correo = 'correo-de-la-duena@ejemplo.com';
```

Una cuenta creada sin rol queda **inactiva** y no ve nada hasta que la administración la active.

## 8. Variables del frontend

Crea un archivo `.env` (o configúralas en tu hosting):

```
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxx
```

Si faltan, la app muestra "Falta conectar Supabase" en lugar de fallar en silencio.

## Cómo están protegidos los datos

| Rol | Puede ver |
|---|---|
| Propietaria / admin | Todo: costos, márgenes, finanzas, notas internas, bitácora y usuarios |
| Operador | Solo lo que habiliten sus permisos (producción, inventario, pedidos, finanzas, ferias). Nunca recetas, costos ni notas internas. En finanzas solo ve lo que registró |
| Cliente mayorista | Su ficha, sus precios activos, el catálogo activo y sus propios pedidos. El precio de sus pedidos lo calcula el servidor; solo puede cancelar mientras el pedido esté "recibido" |
| Sin sesión | Nada |

- Los permisos se leen de la tabla `perfiles` en cada consulta. Desactivar una cuenta corta el acceso de inmediato, aunque su sesión siga abierta.
- Las notas internas viven en una tabla aparte (`notas_internas`): la RLS filtra filas, no columnas.
- El libro de inventario no se edita ni se borra; los errores se corrigen con un ajuste. Entregar un pedido descuenta el producto aunque quien lo marque no tenga permiso de inventario, y reabrirlo lo devuelve con un ajuste.
- Los operadores de producción ven las cantidades de la receta solo a través de la vista previa de producción; nunca sus costos.
- Cada venta de feria, aunque llegue tarde desde un celular sin señal, se valida en el servidor: debe tener el precio de la lista del evento y el evento no puede estar cerrado. Si no cumple, se rechaza y queda marcada en el celular para revisión; nunca se acepta en silencio.
- El identificador único de cada venta y gasto (`client_uuid`) evita duplicados cuando un envío se repite.
- Las pruebas de todo esto están en `supabase/tests/rls.test.sql`. Ejecútalas con `npm run test:db`.
