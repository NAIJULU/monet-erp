# Preparar Supabase para Monet

Guía para dejar listo el backend: base de datos, permisos, archivos y cuentas.

> Los nombres de menús del panel de Supabase cambian con frecuencia. Si alguno no coincide, busca la opción equivalente.

> **Estado del proyecto `Monet` (`tvafgywllmatheslcvko`), 29 nov 2026:** pasos 2, 3 (salvo plantillas de correo), 4, 5 y 6 ya hechos y verificados: migraciones aplicadas y registradas en el historial de la CLI, cero alertas del Security Advisor, registro público cerrado (`signup_disabled`), bucket privado y función `gestionar-usuarios` activa con `APP_URL=https://monet-erp.pages.dev`. Primer administrador creado (`b@digitalcocktail.co`). La app está publicada en Cloudflare Pages (`monet-erp`, conectada a la rama `main` de GitHub) en https://monet-erp.pages.dev. Correo por Resend (SMTP `smtp.resend.com`, clave solo de envío para el dominio verificado `monet.digitalcocktail.co`) desde `Monet <no-responder@monet.digitalcocktail.co>`, con plantillas en español y máximo 30 correos por hora (el plan gratuito de Resend permite 100 al día y 3.000 al mes).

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
| `…141000_cerrar_rls_auto_enable.sql` | Quita el acceso por API a `rls_auto_enable()`, la función que Supabase crea en proyectos nuevos para activar RLS sola (el Security Advisor la marca) |
| `20261208150000_fechas_anteriores.sql` | Cargar información de días anteriores: pedidos, cambios de estado, producción y ventas de feria con la fecha en que ocurrieron (nunca futura) |
| `20261209090000_cont_f1_motor.sql` | Contabilidad, fase 1: catálogo de cuentas, terceros, caja y bancos, periodos, comprobantes inmutables que siempre cuadran, matriz de contabilización, cola «por contabilizar», rol `contador` (solo lectura) y permiso `perm_contabilidad` |
| `20261209090100_cont_f1_semilla.sql` | Catálogo de cuentas provisional, caja menor y banco, reglas de la matriz y la cuenta de cada categoría, método de pago y producto. La contabilidad nace **en práctica** |
| `20261210090000_cont_f2_tesoreria.sql` | Contabilidad, fase 2: saldos y movimientos de caja y bancos sacados del mayor, consignación caja → banco con soporte (`registrar_traslado`), conteo de caja con sobrante o faltante (`registrar_arqueo`), cierre de feria con conteo de efectivo (`cerrar_evento`), días máximos de efectivo y fondo de caja. Cada caja o banco exige su propia cuenta contable |
| `20261211090000_cont_f3_compras.sql` | Contabilidad, fase 3a: compras a proveedores (`compras`, `compra_lineas`, `compra_pagos`) que entran al inventario, quedan por pagar o pagadas y se contabilizan solas (`registrar_compra`, `registrar_pago_compra`, `anular_compra`, `anular_pago_compra`), permiso `perm_compras`, cuentas de inventario para insumos y empaques, Insumos y Empaques pasan a registrarse solo por Compras y la entrada suelta de inventario queda solo para la administración. **Exige volver a desplegar `gestionar-usuarios`** |
| `20261212090000_cont_f3_aviso_saldo.sql` | `aviso_saldo_pago`: dice si un pago deja la caja o el banco en negativo, para avisar antes de guardar (no bloquea) |
| `20261213090000_cont_f3_impuestos.sql` | Contabilidad, fase 3b: impuestos y avisos en Compras. Parámetros como datos «por confirmar» (`ajustes_tributarios`, `uvt`, `tarifas_retencion`), datos tributarios y RUT del proveedor, IVA de la factura, retención sugerida (`sugerir_impuestos_compra`, `compra_retenciones`), avisos de soporte y de efectivo (`marcar_documento_soporte`, `resolver_aviso_compra`), equipos (`activos_fijos`, `lista_activos`) y reglas contables nuevas de la compra. Cambian de firma `lista_compras` y `aviso_saldo_pago`. Crea, si faltan, las cuentas 152005, 236515, 236525, 236540, 240810 y 531520 |
| `20261214090000_cont_where.sql` | Arreglo: `guardar_ajustes_tributarios`, `asignar_cuenta` y `reiniciar_contabilidad` cambiaban filas sin `WHERE` y en producción fallaban (extensión `safeupdate`). Mismas funciones, ahora con `WHERE` |
| `20261215090000_cont_f4_capas.sql` | Contabilidad, fase 4a: inventario valorizado por capas PEPS (`inventario_capas`, `inventario_consumos`, `inventario_regularizaciones`, `inventario_pendientes`). Cada compra y producción entra con su costo; producción, ventas, mermas y conteos gastan la capa más antigua y se contabilizan solos (comprobantes `PR` e `IN`); lo que se gasta sin existencia queda estimado y se ajusta al llegar la compra. Lecturas: `inventario_valorizado`, `kardex_valorizado`, `capas_de_item`, `costo_real_productos`. `registrar_produccion` pasa a costear el lote; «Contar la caja» ya no se bloquea por pendientes ajenos a la caja. Crea, si falta, la cuenta 612099 y exige que existan y estén activas 143005, 429505, 539595, 612095, 710505 y 740505. Termina reconstruyendo las capas desde los movimientos; no toca los libros |
| `20261216090000_cont_f4b_costos.sql` | Contabilidad, fase 4b: `movimientos_inventario.clase_merma` y hecho `merma_accidente` (cuenta provisional 539599); `categorias_finanzas.tratamiento` y `tasa_por_unidad`, tabla `produccion_indirectos` (lo que absorbió cada lote, fijo al producir) y `fijar_tratamiento()`; el costo de referencia de `insumo_costos` se actualiza solo con la última compra registrada; `precios_activos()` de solo lectura para el aviso de productos que se venden por debajo de lo que cuestan. |
| `20261217090000_cont_f5_xml.sql` | Contabilidad, fase 5: factura del proveedor por XML. `compras.cufe` (único entre las compras registradas), `xml_path` y a nombre de quién salió; bucket privado `facturas` (solo XML, nadie reemplaza ni borra); tabla `proveedor_items` (qué es cada ítem de la factura de cada proveedor); IVA exacto por renglón en `calcular_impuestos_compra` y `registrar_compra`; aviso `factura_a_otro`; RPC `equivalencias_proveedor`, `compra_por_cufe` y `soportes_comprobante` |
| `20261218090000_cont_f6_impuestos_ventas.sql` | Contabilidad, fase 6: impuestos de la venta e informe. Tablas `impuestos_venta` (IVA y otros, sembrados «por confirmar»), `producto_impuestos` (respuesta por producto, canal y fecha) e `ica_municipios`; columna `cuentas_contables.suma_ica`; la venta de pedido y la de feria separan el impuesto que ya va en el precio (`privado.liquidar_venta`, regla `impuesto_venta`); RPC `guardar_impuesto_venta`, `definir_impuesto_producto`, `guardar_ica_municipio`, `marcar_cuenta_ica`, `impuestos_por_producto` e `informe_impuestos`. Nada cambia en las ventas hasta confirmar un impuesto y asignarlo |
| `20261219090000_cont_f7_cierre_activos.sql` | Contabilidad, fase 7: estados financieros, cierre y equipos. `ajustes_contables.marco_contable` («por definir»), `ajustes_tributarios.tarifa_renta` (sin confirmar), renglones de los estados (`rubros_ef`, `cuentas_contables.rubro_ef_id`), vida útil y uso en `activos_fijos`; tablas `depreciaciones_mes`, `depreciacion_activos`, `cierres_anuales` y `provisiones_renta`; tipos `DP` y `CI`, hechos `depreciacion`, `provision_renta` y `cierre_anual`; cerrar el mes registra la depreciación y reabrirlo la reversa; `privado.asentar` solo admite un mes cerrado desde el cierre; RPC `informe_estados_financieros`, `revision_cierre`, `revision_anio`, `cerrar_anio`, `reabrir_anio`, `registrar_provision_renta`, `anular_provision_renta`, `guardar_activo`, `rubros_de_cuentas` y `asignar_rubro_cuenta`. Se detiene si falta alguna de las cuentas que usa. Nada cambia en los libros hasta cerrar un mes con equipos definidos |
| `20261220090000_cont_f8_conciliacion.sql` | Contabilidad, fase 8: conciliación bancaria. `cuentas_tesoreria.formato_extracto` (qué columna del archivo es cada cosa), `ajustes_contables.dias_conciliacion` (3) y `reglas_contables.por_confirmar`; tablas `extractos_bancarios`, `extracto_lineas`, `extracto_clasificaciones` y `conciliacion_partidas` (solo lectura para quien ve la contabilidad; se escriben por RPC); tipo `NB`, hechos `gasto_bancario`, `gmf` y `rendimiento_bancario` (cuentas por confirmar) y `otro_bancario`; RPC `importar_extracto`, `emparejar_extracto`, `emparejar_linea`, `clasificar_linea`, `deshacer_linea`, `cerrar_conciliacion`, `reabrir_conciliacion`, `eliminar_extracto`, `conciliacion` y `pedidos_por_cobrar`; un registro cruzado en una conciliación cerrada no se corrige ni se borra (`exigir_periodo_abierto`, disparador `zz_conciliacion`); `revision_cierre` avisa de los bancos sin conciliar y `reiniciar_contabilidad` borra los extractos. Se detiene si falta alguna de las cuentas que usa. Nada cambia en los libros hasta cargar un extracto |
| `20261221090000_cont_f9_documentos_electronicos.sql` | Contabilidad, fase 9: facturación electrónica con InstaPOS, **apagada** (`ajustes_facturacion.activa = false`). Tabla `documentos_electronicos` (un documento vivo por venta o compra; su `client_uuid` es el `source_id` de InstaPOS; solo lectura para el personal, se escribe por RPC y por la función `facturar`); columnas `pedidos.facturar_a`, `clientes.plazo_dias`, `terceros.municipio_codigo`, `impuestos_venta.codigo_instapos`, `metodos_pago.nombre_instapos` y `evento_ventas.renglones_grupo`; disparadores en `pedidos` y `evento_ventas` que crean el documento solo con la facturación encendida; RPC `elegir_destinatario_factura`, `pedir_documento_soporte`, `pedir_factura_venta`, `reintentar_documento`, `marcar_documento_anulado`, `guardar_ajustes_facturacion`, `control_facturacion` y `documento_de_comprobante`; solo para `service_role`: `facturacion_tomar`, `facturacion_datos` y `facturacion_guardar`; `revision_cierre` y `cambiar_periodo` no dejan cerrar un mes con ventas sin factura o facturas sin venta (con la facturación apagada ambas valen cero). No siembra códigos, topes ni plazos. Mientras siga apagada, nada cambia para nadie |
| `20261222090000_cont_f10_exogena.sql` | Contabilidad, fase 10a: base de la exógena. Columnas `terceros.primer_apellido`, `segundo_apellido`, `primer_nombre`, `otros_nombres`, `pais_codigo` y `movimientos_financieros.tercero_id` («¿A quién se le pagó?», opcional). Tablas `ajustes_exogena`, `exogena_formatos`, `exogena_conceptos` y `exogena_cuentas`, sembradas **por confirmar** desde la Resolución DIAN 227 de 2025 (solo lectura para quien ve la contabilidad; se escriben por RPC). RPC `exogena`, `exogena_terceros`, `guardar_exogena_config`, `asignar_tercero_gasto` y `proveedores_para_gasto`. No cambia los libros ni nada de lo que ya existía |
| `20261223090000_cont_f10b_negocio.sql` | Contabilidad, fase 10b: paquete por negocio. `ajustes_negocio.categoria_procesos_id` (la categoría donde se registra el pago de los procesos hechos por fuera; en Monet, «Procesos delegados») y `privado.proponer_cuentas_exogena()`, que vuelve a proponer, por confirmar, las cuentas de la exógena (solo la usan las semillas). Para Monet no cambia nada. Para instalar otro negocio, ver [NUEVO-NEGOCIO.md](NUEVO-NEGOCIO.md) |
| `20261224090000_cont_f11_correo.sql` | Contabilidad, fase 11: facturas de proveedor por correo. Tabla `facturas_recibidas` (la bandeja: por confirmar, rechazada, otro correo, registrada o descartada; solo lectura para quien ve las compras), RPC `recibir_factura_correo` (solo la llave de servicio, la usa la función `recibir-factura`) y `descartar_factura_recibida` (permiso Compras), disparador en `compras` que saca de la bandeja la factura registrada y política `comprobantes: ver correo` para el PDF. No cambia `registrar_compra` ni los libros. **Exige desplegar `recibir-factura`** (sección 6c) |
| `20261225090000_cont_f12_seguimiento.sql` | Contabilidad, fase 12: práctica con seguimiento y arranque. Tablas `seguimiento_dias` (marca de la administración sobre cada día), `tomas_fisicas` (conteos completos; sus ajustes llevan `movimientos_inventario.toma_id`) y `arranque_marcas` (puntos de la lista que marca la administración), las tres de solo lectura. RPC `seguimiento_dias` y `lista_arranque` (quien ve la contabilidad), `marcar_dia` y `marcar_arranque` (solo administración) y `registrar_toma_fisica` (permiso Inventario). La política «mov_inventario: registrar» ya no deja escribir un ajuste con `toma_id`. No cambia los libros ni `reiniciar_contabilidad` |
| `20261226090000_cont_f13_apertura.sql` | Contabilidad, fase 13: apertura guiada. Tablas `aperturas`, `apertura_tesoreria` y `apertura_socios` (solo lectura; se escriben por RPC). RPC `apertura` (quien ve la contabilidad) y `guardar_apertura` (permiso Contabilidad): el dinero se escribe, el inventario y los equipos salen de lo anterior al día de apertura y todo se acredita a 310505 por socio según su porcentaje. En la fecha de inicio contabiliza un AP con origen `aperturas` (reversa el anterior). Vuelve a crear `reiniciar_contabilidad` (contabiliza la apertura de `p_fecha` como AP-1, antes de los hechos), `lista_arranque` (punto `apertura` automático) y `marcar_arranque` (ya no acepta `apertura`) |
| `20261227090000_seguridad_f14.sql` | Fase 14 (revisión antes del arranque): `consultar_precio` niega el cliente vacío; `preparar_pedido` deja al portal cambiar solo el estado y no fijar `facturar_a` ni `creado_en`; `ajustes_negocio` lo leen solo el equipo y quien ve la contabilidad; `privado.ve_facturacion()` (administración, contabilidad, pedidos, compras o ferias) protege `ajustes_facturacion`, `documentos_electronicos` y `control_facturacion`. Redesplegar `recibir-factura` y `facturar` |
| `20261231200000_anular_produccion.sql` | Anular una producción registrada por error. Columnas `producciones.anulada_en`, `anulada_por` y `motivo_anulacion`; RPC `anular_produccion` (administración o permiso Contabilidad, con motivo, nunca en un mes cerrado) y `detalle_produccion` (permiso Producción o Inventario, sin costos). Anular escribe los movimientos contrarios con la fecha de la producción, devuelve los insumos a sus capas, saca el lote y reversa el comprobante, todo o nada; si el lote ya se había vendido y otro cuesta distinto, la diferencia va a 612099. Reemplaza, para que una anulada no cuente, `evento_de_movimiento`, `ultimo_costo`, `valorizar`, `armar_movimiento_inventario`, `hechos_contables`, `capas_de_item`, `costo_real_productos` y `seguimiento_dias`. Quita el insertar, editar y borrar directo sobre `producciones`: solo por sus funciones. No cambia nada de lo ya registrado. **Aplicarla antes de publicar la app** (la pantalla de movimientos lee las columnas nuevas) |
| `20270101200000_descuentos.sql` | Descuentos en las ventas, por porcentaje o en pesos. Columnas `pedidos.descuento_tipo` y `descuento_valor` (del pedido completo), y `pedido_lineas.descuento` y `evento_ventas.descuento` (en pesos). `pedido_lineas.subtotal` y `evento_ventas.total` se vuelven a crear con el descuento restado, así que caja, cobros, libros, IVA, facturas e informes usan lo cobrado. `privado.repartir_descuento_pedido` lo reparte entre los renglones. Cambia de firma `crear_pedido` (la app anterior la sigue pudiendo llamar). En ferias solo lo da la administración; el portal no puede ponerlo. **Aplícala antes de publicar la app**: las pantallas de pedidos y ferias leen las columnas nuevas. No hay que redesplegar funciones |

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

### Si hay que devolver los descuentos

1. **La app.** En GitHub, abre el PR ya unido, toca **Revert** y une el PR que crea. La app anterior funciona con esta migración; los totales de las ventas con descuento siguen bien en los informes y los libros.
2. **La base, solo si el problema está ahí y no hay ninguna venta con descuento.** En **SQL Editor**, pega y ejecuta `supabase/reversas/20270101200000_descuentos.sql`. Deja todo como estaba, y se niega si ya hay alguna.
3. **El historial**, después del paso 2:

```bash
npx supabase migration repair --status reverted 20270101200000
```

### Si hay que devolver «Anular producción»

La migración `20261231200000_anular_produccion.sql` no cambia nada de lo ya registrado, y la app anterior funciona con ella. Por eso se devuelve en este orden, y casi siempre basta con el paso 1:

1. **La app.** En GitHub, abre el PR ya unido, toca **Revert** y une el PR que crea. Cloudflare publica la versión anterior.
2. **La base, solo si el problema está ahí y no se ha anulado ninguna producción.** En **SQL Editor**, pega y ejecuta `supabase/reversas/20261231200000_anular_produccion.sql`. Deja funciones, permisos y columnas como estaban, y se niega si ya hay alguna anulada.
3. **El historial**, después del paso 2, para que la CLI sepa que ya no está aplicada:

```bash
npx supabase migration repair --status reverted 20261231200000
```

Si ya se anuló alguna producción, deja la base como está: quitar la marca haría que volviera a contar en el costo. Devuelve solo la app.

Antes de aplicar la migración, guarda una copia de los datos:

```bash
npx supabase db dump --data-only -f respaldo.sql
```

Ese archivo tiene datos del negocio: no lo subas al repositorio.

## 3. Ajustes de autenticación

En **Authentication**:

1. **Registro público desactivado.** En *Sign In / Providers → Email*, apaga "Allow new users to sign up". Las cuentas solo las crea la administración.
2. **URL Configuration:**
   - *Site URL*: la dirección pública de la app, por ejemplo `https://monet.tudominio.com`.
   - *Redirect URLs*: agrega `https://monet.tudominio.com/**` y, para pruebas locales, `http://localhost:5173/**`.
3. **Contraseña mínima:** 8 caracteres (igual que la app).
4. **Correo propio (SMTP).** Con el correo que trae Supabase de fábrica, las invitaciones y los enlaces de recuperación **solo llegan a los miembros de tu organización en Supabase** y a unos pocos correos por hora. Para invitar operadores y clientes, configura un proveedor en *Authentication → Emails → SMTP Settings* (por ejemplo Resend o Brevo, con un remitente de tu dominio). Con SMTP propio también puedes traducir las plantillas *Invite user* y *Reset password* al español; en el plan gratuito sin SMTP no se pueden editar.
3. **Plantillas de correo (opcional, recomendado):** traduce al español las plantillas "Invite user" y "Reset password". El enlace `{{ .ConfirmationURL }}` debe quedarse tal cual.

## 4. API de datos

En **Integrations → Data API** (o *Project Settings → Data API*):

- El esquema `public` debe estar expuesto.
- El esquema `privado` **no** debe estar en la lista. Ahí viven las funciones internas de permisos.

Las migraciones conceden permisos explícitos solo al rol `authenticated`. El rol `anon` (sin sesión) no puede leer ninguna tabla.

## 5. Archivos (Storage)

La migración crea el bucket **`comprobantes`** como privado (10 MB máximo; JPG, PNG, WEBP, HEIC o PDF). Verifica en **Storage** que aparezca como *Private*. Los archivos se descargan solo con enlaces firmados de corta duración.

La migración de la fase 5 de contabilidad crea además el bucket **`facturas`**, también privado (10 MB; solo XML). Guarda el archivo de cada factura electrónica cargada en Compras, en `<usuario>/<CUFE>.xml`. Lo sube quien tiene el permiso Compras, en su propia carpeta; lo leen quienes ven las compras (administración, contabilidad y Compras). **No tiene políticas de actualizar ni de borrar**: un archivo guardado no se reemplaza. Al registrar la compra, la base comprueba que el archivo exista.

## 6. Función para crear cuentas

```bash
npx supabase functions deploy gestionar-usuarios
```

```bash
npx supabase secrets set APP_URL=https://monet.tudominio.com
```

- `APP_URL` es la dirección pública de la app; la función la usa para el enlace de invitación.
- Vuelve a desplegar la función cada vez que cambie `supabase/functions/gestionar-usuarios/` (por ejemplo, al agregar el rol `contador` y el permiso de contabilidad).
- Opcional: `ORIGENES_PERMITIDOS` (orígenes separados por comas) si la app corre en más de un dominio.
- `supabase/config.toml` la despliega con `verify_jwt = false`: la función valida el token del usuario con Auth y su rol en `perfiles` antes de hacer nada, y la verificación del gateway no funciona con las claves de firma nuevas.
- La función usa `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY`, que Supabase inyecta solo. Si tu proyecto usa únicamente las claves nuevas, revisa en *Edge Functions → Secrets* el nombre de la clave secreta; el código también acepta `SUPABASE_SECRET_KEY`.

La pantalla **Ajustes → Usuarios** la usa para invitar y reenviar el acceso. Cambiar rol, permisos o desactivar una cuenta no pasa por la función: lo guarda la administración directamente en `perfiles`, protegido por RLS (y por un trigger que impide dejar el negocio sin administración).

> En el proyecto real ya respondió como se espera sin sesión (401) y con el origen correcto (CORS). Falta probar una invitación desde **Ajustes → Usuarios** con la cuenta de administración.

## 6b. Función de facturación electrónica

```bash
npx supabase functions deploy facturar
```

- La usa la app para pedir a InstaPOS cada factura, POS electrónico o documento soporte (fase 9 de la contabilidad). Mismo patrón que `gestionar-usuarios`: `verify_jwt = false` en `supabase/config.toml`, valida el token y que la cuenta sea de administración, operador o contabilidad, y usa `APP_URL` u `ORIGENES_PERMITIDOS` para CORS.
- Necesita dos secretos que **pone solo la dueña** en *Edge Functions → Secrets*, nunca en el chat ni en la base: `INSTAPOS_URL` (dirección `https://` de InstaPOS) e `INSTAPOS_KEY` (la llave de la API). Sin ellos la función responde «no configurada» y no toca nada.
- Además, en la app, **Contabilidad › Configuración › Facturación electrónica** debe estar encendida; trae el botón «Probar la conexión con InstaPOS» (solo administración).
- No hay tarea programada en el servidor: la app del personal la llama al entregar, al abrir y cada pocos minutos mientras haya documentos pendientes.
- Vuelve a desplegarla cada vez que cambie `supabase/functions/facturar/`.

## 6c. Función que recibe facturas por correo

```bash
npx supabase functions deploy recibir-factura
```

- La llama **Resend** cuando llega un correo al buzón de facturas (fase 11 de la contabilidad), no una persona: `verify_jwt = false` en `supabase/config.toml` y la función comprueba la **firma** del aviso antes de hacer nada (401 si no es válida). Usa el lector de facturas de la app (`supabase/functions/_compartido/ubl.ts`); su `deno.json` resuelve `fast-xml-parser` y `fflate`.
- Por cada correo deja filas en `facturas_recibidas`: las facturas a nombre del NIT de **Ajustes** quedan «por confirmar» y su XML y PDF se guardan en `facturas/correo/<CUFE>.xml` y `comprobantes/correo/<CUFE>.pdf`; las repetidas, a nombre de otro o ilegibles quedan «rechazadas» con el motivo; un correo sin factura queda en «otros correos» con sus primeras líneas (así se lee el código de Gmail para confirmar el reenvío). Nada entra a las compras hasta que alguien lo confirma en la app.
- Necesita dos secretos que **pone solo la dueña** en *Edge Functions → Secrets*, nunca en el chat ni en la base: `RESEND_API_KEY` (llave de la API de Resend, para leer el correo y sus adjuntos) y `RESEND_WEBHOOK_SECRET` (el secreto de firma del webhook, empieza por `whsec_`). Sin ellos responde «no configurada» y no toca nada.
- En **Resend**: el dominio del buzón con la **recepción** activada (registro MX que indique Resend) y un **webhook** con el evento `email.received` que apunte a `https://<proyecto>.supabase.co/functions/v1/recibir-factura`.
- En el correo del RUT: reenvío automático al buzón (en el manual, «Facturas que llegan por correo»).
- Vuelve a desplegarla cada vez que cambie `supabase/functions/recibir-factura/` o `supabase/functions/_compartido/`.

## 7. Primer administrador

1. **Authentication → Users → Add user → Create new user**: correo y contraseña de la dueña, con *Auto Confirm User* marcado.
2. En **SQL Editor**:

```sql
update public.perfiles
set rol = 'admin', activo = true, nombre = 'Nombre de la dueña'
where correo = 'correo-de-la-duena@ejemplo.com';
```

Una cuenta creada sin rol queda **inactiva** y no ve nada hasta que la administración la active.

Aunque crees la cuenta con `app_metadata` desde la API de administración, Supabase la guarda después de crear el perfil, así que el perfil nace inactivo: el `update` de arriba siempre hace falta. La función `gestionar-usuarios` ya lo hace por su cuenta.

### Cuenta de revisión (desde el 2026-12-09)

En producción existe la cuenta **«Revisión (Claude)»** (`revision.claude@monet.invalid`, un correo que no recibe mensajes). La pidió el dueño para que el asistente que desarrolla la app pueda revisar la app real después de cada entrega, sin usar la cuenta de nadie.

- Es de **administración** porque no hay un rol que vea todas las secciones sin poder cambiar nada. Se usa con un candado en el navegador que solo deja pasar el ingreso, las lecturas y las consultas que no escriben; guardar, anular, subir archivos, invitar usuarios o reiniciar la práctica se cortan antes de salir.
- Se creó por SQL (no por invitación, porque el correo no existe). La contraseña es aleatoria y no está escrita en ninguna parte del repositorio ni de la documentación; si se pierde, se le pone una nueva.
- **Hay que desactivarla antes de «Iniciar la contabilidad oficial».** La administración puede desactivarla en cualquier momento en Ajustes › Usuarios.

## 8. Variables del frontend

Crea un archivo `.env` (o configúralas en tu hosting):

```
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxx
```

Si faltan, la app muestra "Falta conectar Supabase" en lugar de fallar en silencio.

Para otro negocio, además `VITE_NEGOCIO_NOMBRE` y, si quiere, `VITE_NEGOCIO_LEMA` (ver [NUEVO-NEGOCIO.md](NUEVO-NEGOCIO.md)). Sin ellas, la app dice «Monet».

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
- **Todo `UPDATE` o `DELETE` de una función necesita `WHERE`.** En producción Supabase carga la extensión `safeupdate` en las conexiones de la app y rechaza los que no lo traen («UPDATE requires a WHERE clause»); el Postgres de las pruebas no la tiene. Para una tabla de una sola fila se escribe `where id = 1`; para toda la tabla a propósito, `where true`. Lo vigila `supabase/tests/where.test.sql`.
