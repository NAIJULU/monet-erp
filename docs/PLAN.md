# Plan — MiniERP Monet (PWA + Supabase)

> **Estado (29 nov 2026):** fases 0 a 6 terminadas. Ver `README.md` y las pruebas en `supabase/tests/` y `scripts/`.

Heladería artesanal Monet · "Sabores del Llano". Plan para aprobar antes de construir.

**Decisiones tomadas:** plan → construcción · React + Vite + TypeScript · **shadcn/ui** · **TanStack Query** · trabajo sin conexión **solo en ferias** (ventas y gastos del evento) · plugin oficial de Supabase para agentes instalado (skills `supabase` y `supabase-postgres-best-practices`).

---

## 1. Arquitectura

| Capa | Elección | Motivo |
|---|---|---|
| Frontend | React + Vite + TypeScript, React Router | SPA ligera, despliegue estático en Cloudflare Pages |
| Componentes UI | **shadcn/ui** (Radix + Tailwind CSS v4), instalados con su CLI en `src/components/ui` | Accesibles por defecto (foco, teclado, ARIA), código propio y adaptable a la marca |
| Datos en cliente | **TanStack Query v5** | Caché por módulo, reintentos, estados de carga/error, invalidación tras cada mutación |
| Formularios | React Hook Form + Zod + `Form` de shadcn | Validación con mensajes en español |
| PWA | vite-plugin-pwa (Workbox) | Instalable, shell en caché, aviso de nueva versión |
| Cola sin conexión | Dexie (IndexedDB) + `onlineManager` de TanStack Query | Solo ventas y gastos de feria |
| Backend | Supabase: Auth, Postgres (RLS), Storage privado, 1 Edge Function | Toda regla de acceso vive en la base de datos |

**Componentes shadcn previstos:** Button, Input, Label, Form, Select, Textarea, Checkbox, Switch, Card, Badge, Tabs, Table, Dialog, AlertDialog (confirmaciones), Drawer (hojas inferiores en móvil), Sheet (paneles en escritorio), Sonner (avisos), Skeleton, Command (búsqueda), Popover y Calendar (fechas en es-CO), DropdownMenu, Separator, Tooltip, Progress. El tema se define con variables CSS de shadcn mapeadas a la paleta Monet (sección 5).

**Uso de TanStack Query**
- Claves de consulta por módulo (`['pedidos', filtros]`, `['existencias']`, `['costos', presentacionId]`…) en `src/lib/queries/`.
- **Sin actualizaciones optimistas** en dinero ni en inventario: la interfaz muestra "Guardando…" mientras `isPending` y "Guardado" solo con la respuesta de Supabase. Si falla, el error queda visible con un botón de reintento.
- Cada mutación invalida las consultas afectadas (por ejemplo, una producción invalida existencias, costos e inicio).
- `onlineManager` detecta la conexión y dispara el envío de la cola de feria.

**Regla de seguridad base:** el frontend solo usa `VITE_SUPABASE_URL` y la **clave publicable** (`VITE_SUPABASE_PUBLISHABLE_KEY`, o la `anon` antigua si el proyecto aún no tiene la nueva). La clave secreta o `service_role` vive únicamente como secreto de la Edge Function `gestionar-usuarios`. Versiones fijadas y lockfile incluido.

**Localización:** `Intl.NumberFormat('es-CO', { currency: 'COP' })` (precios sin decimales; costos unitarios con decimales cuando existan, p. ej. $166,67), fechas con `Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota' })`. En la base: `timestamptz` + columnas `fecha` de negocio calculadas en hora de Bogotá; la base se configura con `timezone = 'America/Bogota'`.

---

## 2. Roles y permisos

| Recurso | Propietario/admin | Operador (según permisos) | Cliente mayorista |
|---|---|---|---|
| Productos y precios públicos | Todo | Ver | Solo sus precios aplicables |
| Recetas, costos, márgenes | Todo | ✗ | ✗ |
| Inventario y producción | Todo | `perm_inventario`, `perm_produccion` | ✗ |
| Pedidos | Todo | `perm_pedidos` | Solo los suyos (crear y ver) |
| Clientes | Todo | Ver datos de contacto si `perm_pedidos` | Solo su perfil |
| Notas internas comerciales | Todo | ✗ | ✗ |
| Ingresos y gastos, comprobantes | Todo | `perm_finanzas` (registrar, sin informes) | ✗ |
| Ferias y eventos | Todo | `perm_ferias` (registrar ventas/gastos) | ✗ |
| Informes, ajustes, usuarios | Todo | ✗ | ✗ |

**Cómo se aplica en Supabase**

- Tabla `perfiles` (1:1 con `auth.users`): `rol`, `activo`, `cliente_id`, `perm_*`. Solo el admin la modifica. **La autorización lee esta tabla, no los claims del JWT**: así, desactivar a un usuario o cambiarle el rol aplica de inmediato, sin esperar a que se renueve su token. Nunca se usa `user_metadata`, porque el usuario puede editarlo.
- Funciones auxiliares `es_admin()`, `tiene_permiso(text)` y `mi_cliente_id()` en un esquema **no expuesto** (`privado`), `SECURITY DEFINER` con `search_path` vacío, `EXECUTE` revocado a `public` y `anon` y concedido solo a `authenticated`. Se llaman como `(select privado.es_admin())` para que Postgres las evalúe una vez por consulta.
- RLS activado en **todas** las tablas, con políticas `TO authenticated` y predicado de propiedad o rol. Las políticas `UPDATE` llevan `USING` y `WITH CHECK`. `GRANT` explícitos solo a `authenticated`; `anon` sin acceso.
- Vistas con `security_invoker = true` para que hereden la RLS (un mayorista que consulte la vista de costos recibe 0 filas).
- **Notas internas en tablas separadas** (`notas_internas`, solo admin). La RLS filtra filas, no columnas: si la nota viviera en `clientes`, el mayorista la leería al ver su propia ficha.
- Pedidos del portal: la RLS permite al mayorista insertar solo con su `cliente_id`, origen `portal` y estado `recibido`. Un trigger `BEFORE INSERT` en `pedido_lineas` **recalcula el precio en el servidor** e ignora el que envíe el navegador. Las RPC expuestas son `SECURITY INVOKER`; nada con privilegios elevados queda en `public`.
- Storage: bucket privado `comprobantes`; políticas en `storage.objects` (`bucket_id = 'comprobantes'`) para `SELECT`, `INSERT` y `DELETE`, solo admin o `perm_finanzas`; acceso con URLs firmadas de 60 s. Los nombres de archivo son únicos (UUID), así que no hace falta sobrescribir archivos.
- Índices en todas las llaves foráneas y en las columnas que usan las políticas (`cliente_id`, `evento_id`, `fecha`).

---

## 3. Modelo de datos (Postgres)

**Acceso y configuración**
- `ajustes_negocio` (fila única): nombre, NIT opcional, moneda COP, zona horaria, nota de interpretación de costos.
- `perfiles`: id (= auth.users.id), nombre, rol (`admin` | `operador` | `mayorista`), activo, cliente_id, perm_produccion, perm_inventario, perm_pedidos, perm_finanzas, perm_ferias.
- `bitacora`: quién, qué, cuándo (triggers en tablas críticas). Solo admin.

**Catálogo, recetas y costos**
- `insumos`: nombre, tipo (`ingrediente` | `empaque` | `proceso`), unidad_base (`g` | `kg` | `ml` | `l` | `und` | null), costo_unitario, stock_minimo, estado_dato (`confirmado` | `aproximado` | `pendiente`).
- `productos` → `presentaciones` (nombre, precio_publico, activo).
- `recetas`: presentacion_id, rendimiento_cantidad (null = desconocido), rendimiento_unidad.
- `receta_lineas`: insumo_id, cantidad, unidad, `valor_registrado`, `base_valor` (`por_helado` | `por_lote` | `pendiente`), estado_dato, `delegable` (procesos que a veces se pagan a terceros).

**Inventario y producción**
- `producciones`: fecha, presentacion_id, cantidad, `procesos_por` (`delegados` | `propios`), nota.
- `movimientos_inventario`: tipo (`entrada` | `consumo_produccion` | `venta` | `ajuste` | `merma`), insumo o presentación, cantidad con signo, unidad, costo, referencia (producción, pedido o evento), motivo, `client_uuid`.
- Vista `existencias` (suma de movimientos) + alerta si queda por debajo de `stock_minimo`.

**Clientes, precios y pedidos**
- `clientes`: nombre, tipo, contacto, teléfono, correo, dirección, condiciones visibles para el cliente.
- `reglas_precio`: cliente_id (null = general), presentacion_id (null = todas), canal (`feria` | `mayorista`), cantidad_min, cantidad_max, periodo (`pedido` | `semanal`), precio_unitario, estado (`activa` | `pendiente_confirmar` | `inactiva`), aplica_automaticamente.
- `estados_pedido` (editables): código, nombre, orden, color, es_final, visible_cliente.
- `pedidos`: número consecutivo, cliente_id, fecha_solicitada, estado, notas para el cliente, origen (`interno` | `portal`), total.
- `pedido_lineas`: presentación, cantidad, precio_unitario, regla_precio_id, `precio_manual`.
- `pedido_historial`: cambios de estado con usuario y hora.

**Finanzas y eventos**
- `categorias_finanzas`, `metodos_pago` (editables).
- `movimientos_financieros`: fecha, tipo (`ingreso` | `gasto`), categoría, concepto, valor, método, pedido_id, evento_id, comprobante_path, `client_uuid`.
- `eventos`: nombre, lugar, fechas, estado.
- `evento_ventas`: evento, presentación, cantidad, precio, descuento (en pesos, ya restado del total), método, `client_uuid`.

**Funciones clave (transaccionales)**
- `precio_para(cliente, presentacion, cantidad)` → precio + regla aplicada, o "sin regla".
- `registrar_produccion(...)` → suma producto terminado y descuenta **solo** las líneas con cantidad y unidad configuradas y convertibles; devuelve las líneas omitidas y la razón.
- `anular_produccion(id, motivo)` → deshace una producción mal registrada: salen los productos, vuelven los insumos y se reversan el costo y el comprobante. No borra: queda quién, cuándo y por qué.
- `cambiar_estado_pedido(...)`, `portal_crear_pedido(...)`.
- `costo_presentacion` (vista): costo confirmado, valores pendientes, estado (`completo` | `aproximado` | `incompleto`).

**Ventas vs. caja (sin doble conteo):** las *ventas* salen de pedidos entregados + ventas de feria; los *ingresos de caja* salen de movimientos financieros + ventas de feria. Los informes muestran ambas cifras con su nombre.

---

## 4. Datos iniciales (editables, sin inventar)

**Envuelto** — 12 líneas cargadas con su valor y `base_valor = pendiente`:
Cream Milk ALK 325 · Cream Milk ALP 166,67 · Arequipe 350 · Leche 30 · Trocitos 192 · Rosquitas 144 · Hojas 42 · Papel parafinado 39 · Sticker 133 · Cuerda 25 · Hechura de cucuruchos 500 (proceso, delegable) · Proceso de envoltura 300 (proceso, delegable).
- Sin cantidades, unidades ni rendimiento → **no descuenta inventario** hasta que se configuren.
- Interpretación explícita: "la dueña prepara la mezcla (su mano de obra no está costeada)". Cuando ella hace los procesos, las dos líneas delegables cuentan $0 en efectivo y se muestra "ahorro estimado por la dueña: $800 por helado".
- Pista mostrada en pantalla, **no aplicada**: 500 + 300 = 800 coincide con el ahorro que ella estima, lo que sugiere valores por helado. Se pide confirmarlo.

**Quesadillo** — 7 líneas, `estado_dato = aproximado`, `base_valor = pendiente`:
Cream Milk ALK 325 · Cream Cheese 313 · Leche condensada 300 · 7 Cueros 500 · Relleno Boca 150 · Palitos 100 · Bolsitas y amarres 100.

**Precios**
- Feria/evento, público: $8.000.
- Restaurante Pargo Rojo: $5.000 sin importar la cantidad.
- Café Amada Mía: $5.500 sin importar la cantidad.
- Los Arrayanes: $6.000 de 20 a 50 unidades; $5.500 de 51 en adelante. Menos de 20: sin regla, así que el pedido pide precio manual.
- Jerónimo: $5.500 sin importar la cantidad.
- "Mínimo 30 helados semanales para acceder a ese precio": `pendiente_confirmar`, sin cliente asignado, **no aplicada**.
- Las notas sobre las relaciones comerciales van a `notas_internas` y nunca aparecen en el portal ni en resúmenes para clientes.

**Regla de presentación:** ningún costo ni margen se muestra como exacto si hay líneas pendientes. Estados visibles: "Costo completo", "Costo aproximado" o "Costo incompleto: confirma N valores". Los valores pendientes **no** entran en márgenes ni en informes de rentabilidad. Se incluye un flujo guiado de confirmación ("Todos son por helado" o edición línea por línea) con una vista previa rotulada como hipotética.

---

## 5. Experiencia y diseño

**Paleta** (contraste AA verificado al construir)
- Fondo crema `#FBF7F0` · superficie `#FFFFFF`
- Verde profundo `#1F4D2B` (primario) · verde hoja `#3E7B3A`
- Cacao `#5A3A29` (texto destacado, logo) · arequipe `#C8843A` (acento)
- Texto `#2B211B` · estados: éxito, alerta y error en tonos accesibles
- Variables de tema de shadcn: `--background` crema, `--card` blanco, `--primary` verde profundo, `--secondary` crema oscuro, `--accent` arequipe suave, `--foreground` texto cacao oscuro, `--destructive` rojo accesible, `--ring` verde hoja; `--radius` 0.75rem.

**Marca:** monograma circular "MONET" en cacao; una hoja verde como detalle decorativo solo en el inicio de sesión y los estados vacíos. Sin texturas detrás de los datos.

**Navegación**
- Móvil: barra inferior según el rol.
  - Admin: Inicio · Pedidos · Inventario · Finanzas · Más.
  - Operador: solo sus módulos.
  - Mayorista: Mis pedidos · Nuevo pedido · Precios · Perfil.
- Tableta y escritorio: barra lateral y tablas más anchas.
- Botón "+" con las acciones frecuentes: nuevo pedido, venta de feria, gasto, producción.

**Patrones**
- Búsqueda visible arriba en las listas.
- Formularios en hoja inferior de 3 a 6 campos.
- Teclado numérico para montos y un campo de moneda con formato en vivo.
- Estados vacíos con la acción siguiente ("Aún no hay pedidos · Crear pedido").
- Confirmación con resumen legible antes de operaciones de inventario y dinero: "Vas a registrar una merma de 5 Envueltos. Existencia: 40 → 35".

**Indicador de guardado** (global y por registro): `Guardado` ✓ · `Guardando…` · `Pendiente de sincronizar (3)` · `Falló · Reintentar`. Nada se muestra como guardado hasta que Supabase lo confirma.

---

## 6. Modo feria (sin conexión)

1. **Preparar feria** (con conexión): guarda en el dispositivo el evento, los productos y el precio de feria.
2. **Durante la feria:** las ventas y gastos van primero a la cola de IndexedDB con un `client_uuid` y quedan marcados como *pendientes*.
3. **Sincronización** al recuperar la conexión, con reintentos exponenciales. El `upsert` con `client_uuid` único evita duplicados si un envío se repite.
4. **Fallos** visibles con el motivo y opciones para reintentar o descartar (con confirmación).
5. Si la sesión venció sin conexión, la cola se conserva (asociada al usuario) y se pide iniciar sesión antes de enviarla.
6. Las fotos de comprobantes requieren conexión; no entran a la cola.

---

## 7. Secciones (alcance funcional)

1. **Inicio:** ventas, ingresos, gastos, margen estimado (con advertencia si hay costos pendientes), pedidos pendientes, productos por producir (pedidos confirmados o en producción menos existencias) y alertas de inventario. Filtro hoy / semana / mes.
2. **Productos y recetas:** catálogo, presentaciones, líneas de receta, rendimiento, costo unitario con su estado, precio y margen. Selector "procesos delegados / los hace la dueña".
3. **Inventario y producción:** existencias, entradas, producción (con vista previa de lo que se descuenta y lo que no), ajustes, mermas con motivo y alertas.
4. **Pedidos:** lista por estado, creación con precio automático o manual (marcado), cambios de estado con historial, resumen para el cliente sin notas internas.
5. **Clientes y precios:** fichas, condiciones, historial, reglas de precio y reglas pendientes.
6. **Portal mayorista:** sus precios, nuevo pedido, sus pedidos con totales y estados.
7. **Ingresos y gastos:** registro, comprobante (foto o PDF), filtros y exportación a CSV compatible con Excel (`;` y BOM UTF-8).
8. **Ferias y eventos:** ventas rápidas por botón de producto, gastos del evento y utilidad estimada = ventas − costo estimado de lo vendido − gastos.
9. **Informes y ajustes:** ventas por período, producto, cliente y canal; costos y margen; inventario; bitácora. En ajustes: negocio, estados, categorías, métodos de pago y usuarios (invitar, rol, permisos, vincular cliente, desactivar).

---

## 8. Cuentas y Supabase

- Registro público **desactivado** (Auth → Sign In / Providers → Email → desactivar "Allow new users to sign up").
- Primer admin: se crea en el panel de Supabase y luego se ejecuta un SQL de una línea que le asigna el rol.
- Las demás cuentas las crea el admin desde **Ajustes → Usuarios** con la Edge Function `gestionar-usuarios`, que verifica que quien llama sea admin y envía la invitación por correo.
- Recuperación de contraseña con `resetPasswordForEmail` y la pantalla `/restablecer`. Sesión persistente y cierre manual.
- Entregables de documentación: `docs/SUPABASE.md` (crear el proyecto, migraciones, bucket, función, URLs de redirección, variables) y `docs/INSTALACION.md` (instalar la PWA en Android/iOS y crear cuentas).

---

## 9. Estructura del repositorio

```
monet-erp/
  supabase/
    migrations/   0001_esquema.sql · 0002_rls.sql · 0003_funciones.sql · 0004_storage.sql
    seed.sql      datos iniciales del negocio
    functions/gestionar-usuarios/index.ts
    tests/rls.test.sql
  src/
    app/          rutas, layout, QueryClientProvider, guardas por rol
    components/ui/   componentes shadcn (generados con su CLI y ajustados al tema)
    components/      propios: CampoMoneda, EstadoVacío, IndicadorSync, BarraInferior, InsigniaCosto
    lib/          supabase, formato es-CO, unidades, costos, precios, cola-feria
    lib/queries/  claves y hooks de TanStack Query por módulo
    features/     inicio, productos, inventario, pedidos, clientes, portal, finanzas, ferias, informes, ajustes, auth
  components.json configuración de shadcn
  public/         íconos y manifest
  docs/           PLAN.md · SUPABASE.md · INSTALACION.md
```

---

## 10. Fases de construcción

| Fase | Contenido | Verificación |
|---|---|---|
| 0 | Proyecto base, sistema de diseño, migraciones, RLS, seed, auth | Pruebas de RLS por rol en Postgres local |
| 1 | Productos, recetas, costos, clientes, reglas de precio | Pruebas unitarias de costos, precios y unidades |
| 2 | Pedidos y portal mayorista | El mayorista no ve costos ni pedidos ajenos (prueba SQL) |
| 3 | Inventario y producción | Descuento solo con datos completos |
| 4 | Ingresos, gastos, comprobantes y exportación | Políticas de Storage |
| 5 | Ferias y cola sin conexión | Prueba en modo avión simulado (Playwright) |
| 6 | Inicio, informes y ajustes/usuarios | Capturas móvil, tableta y escritorio |
| 7 | Pulido, accesibilidad y documentación | Lighthouse PWA y contraste AA |

**Limitaciones del entorno**
- No hay acceso a `*.supabase.co` ni a las descargas del CLI de Supabase (GitHub Releases). Validaré el esquema y la RLS en Postgres 16 local, con un esquema `auth` simulado (`auth.uid()` leído de los claims de la sesión) y pruebas SQL por rol. La interfaz la probaré con Playwright.
- La documentación de supabase.com aún no se pudo consultar desde aquí, aunque el host ya está permitido. Lo reintentaré antes de escribir las migraciones; si sigue fallando, marcaré en `docs/SUPABASE.md` qué puntos conviene verificar en el panel.
- La prueba final contra tu proyecto real (y `supabase db advisors`) la harás tú con la guía, o yo si me das la URL del proyecto y habilitas su host.

---

## 11. Por confirmar con la dueña (no bloquean la construcción)

1. Envuelto: ¿los 12 valores son **por helado** o **por lote**? ¿Cuántos helados rinde una mezcla?
2. Cantidades y unidades de cada ingrediente (necesarias para descontar inventario).
3. Quesadillo: misma pregunta de base y rendimiento.
4. ¿Los precios mayoristas y el de feria aplican a **ambos** productos?
5. Los Arrayanes con **menos de 20** unidades: ¿qué precio?
6. "Mínimo 30 semanales": ¿a qué cliente y a qué precio se refiere?
7. Métodos de pago usados (efectivo, Nequi, Daviplata, transferencia…).
8. Correo del primer administrador y dominio donde se publicará.
