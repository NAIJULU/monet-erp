# Poner la app a otro negocio

La app sirve a **un negocio por instalación**: cada negocio tiene su propio proyecto de Supabase y su propia app en Cloudflare Pages. El código es el mismo. Lo que cambia son los datos de partida (la semilla) y el nombre que se muestra.

Las migraciones crean las tablas y siembran lo de Monet. En una instalación nueva, después de las migraciones se corre una semilla: primero quita lo que solo sirve a la heladería y luego pone lo del negocio nuevo. La plantilla es la panadería inventada de `supabase/semillas/panaderia-ejemplo/`.

## Pasos

1. **Supabase.** Crea un proyecto nuevo y sigue [SUPABASE.md](SUPABASE.md) hasta aplicar todas las migraciones (`npx supabase db push`).
2. **Semilla del negocio.** Copia `supabase/semillas/panaderia-ejemplo/` en una carpeta con el nombre del negocio y reemplaza **todos** los datos con los que den el negocio y su contadora. Nada de la plantilla es real. Luego córrela una sola vez, con la cadena de conexión de la base (Supabase → *Connect*):

   ```bash
   scripts/sembrar-negocio.sh supabase/semillas/<negocio> "postgresql://postgres:<clave>@<host>:5432/postgres"
   ```

   El guion corre, en una sola transacción, `supabase/semillas/heladeria/quitar.sql` y después la semilla. Si algo falla, no queda nada a medias. **Se niega a correr si la base ya tiene movimientos** (pedidos, comprobantes, compras, gastos, inventario, ferias): nunca toca un negocio que ya opera.
3. **Cloudflare Pages.** Publica la app como dice [INSTALACION.md](INSTALACION.md), con las variables de Supabase y además:
   - `VITE_NEGOCIO_NOMBRE`: el nombre que se ve en el logo, el título, los mensajes y los archivos descargados. Sin esta variable, la app dice «Monet».
   - `VITE_NEGOCIO_LEMA` (opcional): la línea bajo el logo al entrar y en el resumen imprimible del pedido.
4. **Primer administrador.** Como en [SUPABASE.md, sección 7](SUPABASE.md#7-primer-administrador).
5. **Ajustes.** En la app, **Ajustes** › datos del negocio (NIT, teléfono, correo, ciudad). La razón social que sale en los estados financieros es el nombre que se guarde ahí.
6. **Con la contadora del negocio**, en Contabilidad › Configuración: revisar el catálogo y la matriz, confirmar la UVT, los impuestos, el ICA, las retenciones y la exógena. Todo lo que trae la semilla llega **por confirmar**.

## Qué quita `quitar.sql`

- Productos, presentaciones, recetas, insumos, clientes (con sus terceros), reglas de precio, notas internas e impuestos por producto.
- Todas las categorías de ingresos y gastos: el negocio nuevo trae las suyas.
- Los municipios de ICA de la heladería.
- El NIT, los datos de contacto y la nota de costos de la empresa.
- Desactiva las cuentas de venta y costo de los helados (412001, 412002, 612001 y 612002) y las saca de la exógena.

Se queda lo que sirve a cualquier negocio: el PUC y la matriz contable, los tipos de comprobante, los métodos de pago, los estados del pedido, los impuestos y tarifas generales (por confirmar), la UVT, los rubros de los estados financieros y la configuración de la exógena.

## Qué debe traer la semilla

Mira la plantilla. En resumen:

| Qué | Dónde | Nota |
|---|---|---|
| Nombre de la empresa | `ajustes_negocio` | El NIT y lo demás también se pueden poner después en Ajustes. |
| Cuentas propias (venta y costo de cada producto) | `cuentas_contables` | Con su cuenta padre (la clase). |
| Categorías de ingresos y gastos | `categorias_finanzas` | Cada una con su `uso` y su cuenta. Debe haber **una** de ingreso con `uso = 'cobro_pedido'` (pagos de pedidos) y **una** con `uso = 'venta_feria'`. Las de compras (insumos y empaques) llevan `uso = 'compra'`. |
| Categoría de los procesos hechos por fuera | `ajustes_negocio.categoria_procesos_id` | Opcional. Si está, al registrar una producción con procesos de otra persona la app propone registrar su pago en esa categoría. |
| Productos y presentaciones | `productos`, `presentaciones` | Cada producto con su cuenta de ingreso y de costo. |
| Insumos, recetas y sus líneas | `insumos`, `recetas`, `receta_lineas` | Con unidades, para que la producción descuente inventario. |
| Clientes y precios | `clientes`, `reglas_precio` | El tercero de cada cliente se crea solo. |
| Impuestos de venta e ICA | `impuestos_venta`, `ica_municipios` | Sin confirmar: los confirma la contadora y luego se asignan a los productos. |
| Cuentas de la exógena | `privado.proponer_cuentas_exogena()` | Al final: propone, por confirmar, las cuentas nuevas. |

## Lo que todavía es de heladería

Estas cosas siguen en el código y un negocio distinto las verá tal cual:

- El vocabulario «helado» y la base de costo «por helado» en recetas, costos e inicio.
- Los canales de venta fijos: pedidos de mayoristas y ferias.
- El ahorro estimado de $800 por helado (`src/lib/negocio.ts`) al confirmar las bases de costo.
- El manual (`public/manual/`), que es de Monet.
- Los iconos, los colores y la letra del logo.
- Las claves de almacenamiento local (`monet-*`), que no se ven.

## Cómo se prueba

`npm run test:db` corre todas las pruebas en una base con lo de Monet. Después crea **otra base vacía**, aplica las migraciones y la semilla de la panadería y corre `supabase/tests/negocio.test.sql` (db:gen-01). Esa prueba revisa que no quede nada de la heladería y que una compra, una producción, un pedido entregado, una venta de feria y un gasto se contabilicen con las cuentas y los impuestos de la panadería. También revisa que los libros cuadren y que la exógena cruce. Por último comprueba que `quitar.sql` se niega en una base con movimientos (db:gen-02).
