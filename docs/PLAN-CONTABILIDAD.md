# Plan de contabilidad — Monet ERP

> Convenciones del documento: **[Reunión]** = lo pidió la reunión; **[Norma]** = lo exige una norma citada; **[Recomendación]** = propuesta mía. Toda política contable está **pendiente de aprobación de la contadora**. Estado de cada cita normativa: ✔ leída en el texto oficial el 2026-12-08 · ◐ solo extracto del buscador sobre URL oficial · ✖ no cotejada.

## 1. Resumen

1. Se construye un **motor de partida doble dentro de Postgres**: catálogo de cuentas cargable, terceros, periodos con cierre, comprobantes con consecutivo que siempre cuadran, inmutables y corregidos por reversión.
2. Una **matriz de contabilización editable** (tabla, no código) convierte cada hecho operativo —compra, producción, venta, cobro, pago, consignación, merma, conteo, gasto— en su comprobante; la operadora nunca ve débitos ni créditos.
3. Se añade el módulo **Compras** con proveedor, soporte (factura electrónica, documento soporte, cuenta de cobro), IVA y retención; la compra crea la **capa de costo** del inventario.
4. El inventario pasa a **valorizado por capas PEPS**; producción y ventas generan costo de producción y costo de ventas reales.
5. **Caja y bancos**: saldos, consignaciones caja → banco con alerta, arqueo de feria y conciliación bancaria.
6. **Impuestos como configuración** (por producto, tercero, municipio y año): IVA, retención, ICA, impuesto a ultraprocesados; con sus informes.
7. **Salidas para quien revisa**: diario, mayor, auxiliares, balance de prueba, estados financieros comparativos, base de exógena y exportes; rol de solo lectura para asesora y contadora.
8. **Integración con InstaPOS** (`NAIJULU/quick-fe`) para facturar ventas y emitir documento soporte; ingreso de facturas de proveedor por captura asistida y por XML.
9. **No se construye**: emisión propia de factura electrónica, nómina, declaraciones presentadas ante la DIAN, multiempresa en una sola base, ni la constitución de la SAS.
10. Son **11 fases** desplegables por separado; las fases 1 a 4 dejan la contabilidad funcionando para el arranque de la SAS.

## 2. Marco normativo aplicable

Fecha de consulta de todas las fuentes: **8 de diciembre de 2026**. Fuentes leídas: MinCIT (PDF de decretos y anexos) y normograma de la DIAN. No se pudo abrir Función Pública, CTCP ni SUIN (falla de certificado), ni el normograma de Medellín (403).

**Fuentes (clave → URL)**

| Clave | Norma | URL |
|---|---|---|
| D1670 | Decreto 1670 de 2021 (modifica DUR 2420 de 2015) | https://mincit.gov.co/getattachment/3c1fcd87-4807-4cf7-962a-2b4dc03a33bc/Decreto-1670-del-9-de-diciembre-de-2021.aspx |
| D1074 | Decreto 1074 de 2015 (tamaño empresarial, D. 957 de 2019) | https://normograma.dian.gov.co/dian/compilacion/docs/decreto_1074_2015.htm |
| L2294 | Ley 2294 de 2023, art. 313 (UVB) | https://normograma.dian.gov.co/dian/compilacion/docs/ley_2294_2023.htm |
| D701 | Decreto 0701 de 2026 | https://www.mincit.gov.co/normatividad/decretos/2026/decreto-0701-del-7-de-julio-de-2026-por-el-cual-se |
| CTCP-PT | Programa de trabajo CTCP, 2.º semestre 2026 | https://www.mincit.gov.co/getattachment/temas-interes/convergencias-niifs-y-nias/programa-de-trabajo-ctcp/2026/plan-de-trabajo-del-consejo-tecnico-de-la-cont-1/programa-de-trabajo-ctcp-segundo-semestre-2026.pdf.aspx |
| A2 | Anexo 2 DUR 2420 — NIIF para las PYMES 2015 (Decreto 2483 de 2018) | https://www.mincit.gov.co/temas-interes/documentos/decreto-2483-2018.aspx |
| A3 | Anexo 3 DUR 2420 — NIF microempresas (Decreto 2706 de 2012) | https://www.mincit.gov.co/temas-interes/documentos/decreto-2706-de-2012.aspx |
| A6 | Anexo 6 DUR 2420 — libros y soportes (Decreto 2270 de 2019) | https://www.mincit.gov.co/getattachment/219d1863-2247-423d-8d69-3dd890fc1bc6/Decreto-2270-del-13-de-diciembre-por-el-cual-se-co.aspx |
| L962 / L2195 | Ley 962 de 2005 art. 28 · Ley 2195 de 2022 art. 26 (C.Co. art. 57) | https://normograma.dian.gov.co/dian/compilacion/docs/ley_0962_2005.htm · https://normograma.dian.gov.co/dian/compilacion/docs/ley_2195_2022.htm |
| ET | Estatuto Tributario | https://normograma.dian.gov.co/dian/compilacion/docs/estatuto_tributario.htm |
| DUR1625 | Decreto 1625 de 2016 | https://normograma.dian.gov.co/dian/compilacion/docs/decreto_1625_2016.htm |
| D572 / AUTO | Decreto 572 de 2025 · Auto C. de Estado 2-jun-2026, exp. 30229 | https://normograma.dian.gov.co/dian/compilacion/docs/decreto_0572_2025.htm · https://normograma.dian.gov.co/dian/compilacion/docs/11001-03-27-000-2025-00055-00(30229)_20260602.htm |
| C12386 | Concepto DIAN 12386 de 2026 | https://normograma.dian.gov.co/dian/compilacion/docs/oficio_dian_12386_2026.htm |
| R227 | Resolución DIAN 227 de 2025 (única; compila 165/2023, 167/2021, 162/2023) | https://normograma.dian.gov.co/dian/compilacion/docs/resolucion_dian_0227_2025.htm |
| R238 | Resolución DIAN 238 de 2025 (UVT 2026) | https://normograma.dian.gov.co/dian/compilacion/docs/resolucion_dian_0238_2025.htm |
| AT19 | Anexo técnico factura electrónica v1.9 | https://www.dian.gov.co/impuestos/factura-electronica/Documents/Anexo-Tecnico-Factura-Electronica-de-Venta-vr-1-9.pdf |
| L49 / L1819 | Ley 49 de 1990 art. 77 · Ley 1819 de 2016 arts. 342-343 | https://normograma.dian.gov.co/dian/compilacion/docs/ley_0049_1990.htm · https://normograma.dian.gov.co/dian/compilacion/docs/ley_1819_2016.htm |
| AC025 | Acuerdo 025 de 2021, Restrepo (Meta) | https://www.dian.gov.co/impuestos/Regimen-Simple-de-Tributacion-RST/Documents/Acuerdos-municipios/Meta/Meta-Restrepo-Acuerdo-No-025-de-12-21-2021.pdf |

### 2.1 Grupo NIIF de la SAS

| # | Qué dice la norma | Cita | Est. |
|---|---|---|---|
| N1 | Es **Grupo 3** la microempresa que cumpla a la vez seis requisitos: sin inversiones en subsidiarias/asociadas, sin estados consolidados o separados, sin pagos basados en acciones, sin planes de beneficio definido, no ser cooperativa de ahorro y crédito, y no superar el tope de ingresos de microempresa de su sector. | DUR 2420 art. 1.1.3.1 (D1670 art. 1) | ✔ |
| N2 | Tope de microempresa del sector manufacturero: ingresos por actividades ordinarias anuales ≤ **23.563 UVT**. | D1074 art. 2.2.1.13.2.2 | ✔ |
| N3 | Una entidad nueva puede permanecer en Grupo 3 hasta 3 años aunque deje de cumplir. | DUR 2420 art. 1.1.3.1, parágrafo | ✔ |
| N4 | Quien cumple Grupo 3 **puede optar** por el Anexo 2 (NIIF para las PYMES); si opta, permanece mínimo **3 años** y aplica la Sección 35 (transición). | DUR 2420 arts. 1.1.3.1 inc. 1, 1.1.2.1 num. 2 y 1.1.2.4 | ✔ |
| N5 | El art. 313 de la Ley 2294 ordena expresar estos topes en UVB; no se halló decreto que convierta las 23.563 UVT. | L2294 art. 313 | ✔ texto · ✖ efecto |

**Conclusión.** Con ingresos por debajo de 23.563 UVT (≈ $1.234 millones con la UVT 2026 de $52.374 [R238 ✔]; cálculo propio), la SAS es **Grupo 3 por defecto**. "NIIF para pymes" (Grupo 2), como se dijo en la reunión, es una **elección voluntaria**, no una obligación, y ata por tres años. **[Recomendación]** que la contadora decida; la app se diseña para el marco más exigente (Grupo 2) y el juego de estados se elige por configuración.

**Qué cambia para la app entre uno y otro**

| Tema | Grupo 3 (A3) | Grupo 2 (A2) | Efecto en el diseño |
|---|---|---|---|
| Estados financieros | Situación financiera, resultados y notas (3.8 ✔) | Además cambios en el patrimonio y flujos de efectivo (3.17 ✔); admite un único estado de resultados y ganancias acumuladas (3.18 ✔) | Parámetro `marco_contable`; los dos estados adicionales van en la fase 7 solo si se elige Grupo 2 |
| Costo de inventario fabricado | Costo de adquisición y demás costos para dejarlo listo; contabilidad de costos opcional (8.3-8.4 ✔) | Costos de transformación obligatorios: mano de obra directa e indirectos fijos y variables (13.8-13.9 ✔) | Ver tensión T1; la absorción de indirectos es una regla de la matriz que se activa o no |
| Medición de PPE | Costo menos depreciación (9.8 ✔) | Costo o revaluación (17.15 ✔) | Solo modelo del costo |

### 2.2 Versión vigente del marco

| # | Hallazgo | Cita | Est. |
|---|---|---|---|
| N6 | El Decreto 0701 del 7-jul-2026 modifica los Grupos 1 y 2. Para el Grupo 2 solo añade 29.3A, 29.42, 29.43, modifica 29.38 y 35.10(h) y añade A4 (reforma fiscal del Segundo Pilar). No toca el Anexo 3. Rige desde el día siguiente a su publicación. | D701 arts. 3-5 | ✔ |
| N7 | La **tercera edición (2025) de la NIIF para las PYMES no rige en Colombia**: el Decreto 701 no la incorpora y el CTCP la tiene como tarea pendiente del 2.º semestre de 2026. No hay proyecto de decreto publicado en MinCIT al 7-dic-2026. | D701 · CTCP-PT | ✔ |
| N8 | Fuentes secundarias (INCP, Actualícese) dicen que el CTCP propuso vigencia desde el 1-ene-2028 sin aplicación anticipada. | — | ✖ |

Marco vigente del Grupo 2: NIIF para las PYMES **versión 2015** (Decreto 2483 de 2018) con las enmiendas del Decreto 701 de 2026.

### 2.3 Exigencias contables que la app debe cumplir

| # | Exigencia | Grupo 2 (A2) | Grupo 3 (A3) | Est. |
|---|---|---|---|---|
| N9 | Base de acumulación (devengo) | 2.36 | 2.37 | ✔ |
| N10 | Información comparativa del periodo anterior en todos los importes | 3.14 | 3.4, 3.6 | ✔ |
| N11 | Juego de estados financieros con notas (bases de preparación y políticas) | 3.17, 3.18, 8.2 | 3.8 | ✔ |
| N12 | Política contable por juicio de la gerencia cuando la norma no trata el caso | 10.4 | — | ✔ |
| N13 | Inventario al menor entre costo y precio de venta menos costos de terminación y venta | 13.4, 13.19 | 8.2, 8.9 | ✔ |
| N14 | Costo de adquisición: precio, impuestos no recuperables, transporte | 13.5-13.6 | 8.4-8.5 | ✔ |
| N15 | Costos de transformación: mano de obra directa e indirectos de producción distribuidos de forma sistemática; los fijos según capacidad normal | 13.8-13.9 | No los menciona; costos opcionales (8.3) | ✔ |
| N16 | No son costo del inventario: desperdicio anormal, almacenamiento no necesario para producir, administración, venta | 13.13 | — | ✔ |
| N17 | Fórmula de costo: PEPS o promedio ponderado; UEPS prohibido | 13.18 | 8.8 | ✔ |
| N18 | Al vender, el importe en libros del inventario pasa a gasto (costo de ventas) en el mismo periodo del ingreso | 13.20 | 8.10 | ✔ |
| N19 | Toma física de inventario al menos anual | — | 8.7 | ✔ |
| N20 | PPE: se reconoce si hay beneficios probables y costo fiable; depreciación sistemática en la vida útil; la del equipo de manufactura va al costo del inventario | 17.4, 17.17, 17.18 | 9.6, 9.8, 9.12 | ✔ |
| N21 | Ingreso por venta de bienes al transferir riesgos y ventajas | 23.10 | 12.4 | ✔ |
| N22 | En consignación, el ingreso se reconoce cuando el receptor vende a un tercero | 23A.6 | — | ✔ |
| N23 | Cuentas por cobrar y por pagar corrientes al precio de la transacción, sin descontar | 11.13, 11.14(a) | — | ✔ |
| N24 | Partida doble, en castellano, a más tardar el mes siguiente; los errores se salvan con un nuevo asiento | A6 art. 2; C.Co. art. 57 num. 3 (L2195) | igual | ✔ |
| N25 | Comprobantes numerados consecutivamente con fecha, origen, descripción, cuantía y cuentas; admite resúmenes hasta mensuales | A6 art. 7 | igual | ✔ |
| N26 | Soportes fechados y autorizados, adheridos o archivados en orden cronológico | A6 art. 6 | igual | ✔ |
| N27 | Prohibido borrar, tachar o alterar asientos y archivos electrónicos | A6 art. 11; C.Co. art. 57 (L2195) | igual | ✔ |
| N28 | Conservación de libros y soportes por 10 años, en cualquier medio | A6 art. 17; L962 art. 28 | igual | ✔ |

**Tensión T1 (se reporta, no se resuelve).** En la reunión la energía usada para producir se clasificó como gasto. En el Grupo 2, los párrafos 13.8 y 13.9 exigen que el costo del inventario incluya "una distribución sistemática de los costos indirectos de producción, variables o fijos" ✔, y el 17.17 lleva al inventario la depreciación del equipo de manufactura ✔; la energía de congelación y batido de la planta encaja en esa definición. El 13.13(b) excluye el almacenamiento salvo que sea necesario en el proceso productivo ✔. En el Grupo 3 el capítulo 8 no menciona costos de transformación y deja opcional la contabilidad de costos (8.3) ✔, de modo que tratarla como gasto es defendible allí. **Decide la contadora**; la app soporta ambos tratamientos con un parámetro por categoría (§4, D7).

### 2.4 Capa tributaria (separada y parametrizable)

Ninguna cifra queda fija en código: tarifas, bases y UVT viven en tablas con vigencia.

| # | Tema | Qué dice la fuente | Cita | Est. |
|---|---|---|---|---|
| T-1 | IVA del helado (R13) | "Helado" y "21.05" **no aparecen** en los arts. 424 (excluidos), 477 (exentos), 468-1 ni 468-3. Tarifa general 19 %. Que el helado vendido por el fabricante quede gravado es **inferencia**, sin cita expresa. | ET 424, 468, 477 | ✔ texto · inferencia |
| T-2 | Venta en heladería | El expendio de comidas y bebidas en heladerías es servicio excluido de IVA y sujeto a impuesto nacional al consumo. | ET 426, 512-1 num. 3 | ✔ |
| T-3 | **Impuesto a ultraprocesados** (no tratado en la reunión) | La lista incluye "Helados, incluso con cacao. 21.05", si superan umbrales de sodio, azúcares o grasas saturadas. Tarifa 20 % desde 2025. La exclusión de pequeños productores es solo para **personas naturales** con ingresos < 10.000 UVT. | ET 513-6, 513-7, 513-9 | ✔ |
| T-4 | Agente de retención | Las personas jurídicas que intervienen en operaciones sujetas deben retener. | ET 368 | ✔ |
| T-5 | Retención por compras | 2,5 % (declarantes) o 3,5 % (no declarantes); no aplica a pagos de cuantía inferior a **10 UVT**. | DUR1625 1.2.4.9.1; ET 401 | ✔ |
| T-6 | Retención por servicios y honorarios | Servicios 4 % (declarantes) o 6 % (no declarantes), desde **2 UVT**; honorarios 11 % (jurídicas) o 10 % (naturales). | DUR1625 1.2.4.4.1, 1.2.4.4.14, 1.2.4.3.1; ET 392 | ✔ |
| T-7 | Estado de las bases | Las bases de 10 y 2 UVT vienen del Decreto 572 de 2025; suspendido el 7-may-2026 y **levantada la suspensión el 2-jun-2026**. No hay sentencia de fondo hallada. Fecha exacta de reactivación sin cotejar. | D572; AUTO | ✔ · fecha ✖ |
| T-8 | Sin retención no hay costo | "El hecho de no practicar retención en la fuente cuando haya lugar a ello, impide que los pagos correspondientes sean tratados como costo o deducción". El agente responde por lo no retenido. | C12386; ET 177, 632, 370 | ✔ |
| T-9 | Documento soporte (R9) | Si el vendedor no está obligado a facturar, el soporte debe llevar nombre y **NIT** del vendedor; lo generan electrónicamente los contribuyentes de renta; se transmite en la operación o, acumulado por proveedor, el último día hábil de la semana. | ET 771-2; DUR1625 1.6.1.4.12; R227 1.5.2.2.2 y 1.5.2.3.4 | ✔ |
| T-10 | RUT del proveedor (R10) | No procede el pago a persona natural no responsable de IVA sin copia de su inscripción. El RUT tiene **vigencia indefinida** "y no se exigirá su renovación"; se actualiza dentro del mes siguiente al cambio. | ET 177-2 lit. c; DUR1625 1.6.1.2.7 par. y 1.6.1.2.14 | ✔ |
| T-11 | **Pagos en efectivo** (no tratado en la reunión) | Los pagos individuales de personas jurídicas superiores a **100 UVT** deben ir por medios financieros o se desconocen; además hay tope global (40 % de lo pagado / 35 % de costos). | ET 771-5 par. 1 y 2 | ✔ |
| T-12 | Factura electrónica | En operaciones a crédito el adquirente debe confirmar recibo de factura y bienes; en contado no se exige. POS hasta 5 UVT por documento. Anexo técnico vigente 1.9; el adquirente recibe un `AttachedDocument`; el servicio web solo descarga por CUFE. | ET 616-1 y par. 2; R227 1.5.1.10.2; AT19 §6.4 y §7.14 | ✔ |
| T-13 | Régimen SIMPLE | Una sociedad nueva puede acogerse al inscribirse en el RUT; quien está en SIMPLE **no practica retención** en renta salvo laborales; integra el ICA consolidado. | ET 905, 908, 909, 911 | ✔ |
| T-14 | ICA: dónde se paga (R14) | La actividad industrial tributa en el municipio de la fábrica sobre los ingresos por comercializar la producción, y vender lo producido no causa ICA comercial. Rango legal 2-7 por mil industrial. | L49 art. 77; L1819 arts. 342-343 | ✔ |
| T-15 | ICA Restrepo (Meta) | Tarifa **4 por mil** para CIIU 1040 y 1089; tarifa consolidada SIMPLE industrial 7 por mil; registro en 30 días; ReteICA bimestral. Periodicidad, avisos y bomberil están en el Acuerdo 027 de 2020, no leído. | AC025 arts. 89, 89-1, 92, 112 | ✔ · resto ✖ |
| T-16 | ICA Medellín sin ingresos | No se pudo leer el Acuerdo 093 de 2023 (403). | — | ✖ |
| T-17 | Exógena (R20) | Obligadas las personas jurídicas con ingresos brutos > 2.400 UVT en el año o el anterior, y los agentes de retención. Formato 1001: nombre, identificación, dirección, país, IVA mayor valor del costo y retención, por tercero, desde 3 UVT. Inventarios: solo un concepto en el formato 1011. | R227 arts. 1.3.1.1 y 1.3.5.2.1 | ✔ |
| T-18 | Inventarios fiscales (R8) | Sistema periódico o permanente; métodos de valoración los de la técnica contable; disminución hasta 3 % en mercancías de fácil destrucción. | ET 62, 64, 65 | ✔ |
| T-19 | Renta | Tarifa general 35 %. | ET 240 | ✔ |
| T-20 | UVT | 2026: $52.374. **La UVT 2027 no está publicada**. | R238 | ✔ · 2027 ✖ |

## 3. Análisis de brechas

Abreviaturas de archivo: `ESQ` = `supabase/migrations/20261129140000_esquema.sql` · `SEG` = `…140100_seguridad.sql` · `DAT` = `…140300_datos_iniciales.sql` · `F3` = `…140600_fase3_inventario.sql` · `F4` = `…140700_fase4_finanzas.sql` · `F5` = `…140800_fase5_ferias.sql` · `F6` = `…140900_fase6_informes.sql` · `FA` = `20261208150000_fechas_anteriores.sql`.

### 3.1 Requisitos de la reunión

| ID | Estado | Evidencia en el repo |
|---|---|---|
| R1 | Parcial | Se registran pedidos (`FA:95-140`), producción (`F3:110-168`), ventas de feria (`ESQ:305-321`) e ingresos/gastos (`ESQ:282-303`). Una compra exige dos capturas sin vínculo: entrada de inventario y gasto (`src/features/inventario/FormularioMovimiento.tsx:192-194`). No hay derivación contable. |
| R2 | Parcial | Insumos y empaques son categorías de **gasto** (`DAT:34-44`). La receta calcula costo (`src/lib/costos.ts:34-65`) pero producir no genera costo (`F3:110-168`). |
| R3 | Falta | No existe cuenta contable en `movimientos_financieros` (`ESQ:282-297`). |
| R4 | Falta | No hay catálogo ni carga. |
| R5 | Falta | `movimientos_inventario` no tiene proveedor, factura ni costo (`ESQ:340-363`). |
| R6 | Falta | Solo comprobante adjunto sin datos (`ESQ:292`). |
| R7 | Falta | `insumo_costos` guarda un valor por insumo (PK `insumo_id`, `ESQ:128-135`; upsert en `src/lib/queries/catalogo.ts:268-270`). |
| R8 | Parcial | Existencia × costo actual, calculado en el cliente (`src/lib/informes.ts:139-147`). |
| R9 | Falta | Sin tipo de soporte ni marca de deducibilidad. |
| R10 | Falta | `clientes` sin NIT (`ESQ:51-66`); solo `ajustes_negocio.nit` (`ESQ:38`). |
| R11-R12 | Falta | Sin impuestos ni retenciones. |
| R13 | Falta | `productos` y `presentaciones` sin impuesto (`ESQ:89-109`). |
| R14 | Falta | `ajustes_negocio.ciudad` es texto libre (`ESQ:35-46`). |
| R15 | Parcial | `metodos_pago` es lo único parecido a caja/banco (`ESQ:266-272`); la pantalla muestra una diferencia del periodo, sin saldos (`src/features/finanzas/Finanzas.tsx:132-160`). |
| R16-R17 | Falta | Sin traslados, alerta ni conciliación; el "Cuadre" de feria no captura efectivo contado (`src/features/ferias/DetalleEvento.tsx:238-266`). |
| R18 | Falta | Sin estados financieros. |
| R19 | Falta | El manual declara que no hay facturación (`public/manual/index.html:1261`). InstaPOS sí expone API (`quick-fe/routes/api.php:18-32`). |
| R20 | Falta | — |
| R21 | Parcial | Dos CSV (`src/lib/finanzas.ts:56-74`, `src/features/informes/Informes.tsx:113-129`); roles solo `admin|operador|mayorista` (`ESQ:72`). |
| R22 | Falta | Sin activos, capital ni cuentas de cobro. |
| R23 | Parcial | Entrega y cobro van separados y el saldo solo se ve en el pedido (`src/features/pedidos/TarjetaPagos.tsx:12-66`); no hay consignación. |
| R24 | Parcial | Una empresa por despliegue (`ESQ:36`); catálogos operativos editables en Ajustes. (Fase 10b: semillas por negocio y guía en `docs/NUEVO-NEGOCIO.md`.) |

### 3.2 Exigencias normativas

| Norma | Estado | Evidencia |
|---|---|---|
| N24 partida doble; N25 consecutivos | Falta | No hay asientos ni consecutivos; solo ids `identity`. |
| N24/N27 corrección por nuevo asiento | **Incumple** | `movimientos_financieros` se edita y se borra (`SEG:663-667`; `src/lib/queries/finanzas.ts:148,193-202`). |
| N27 inmutabilidad del inventario | Parcial | Solo `select, insert` (`SEG:450`), pero las FK `on delete set null` modifican filas del libro (`ESQ:351-352`) y el admin puede actualizar `evento_ventas` sin ajuste de inventario (`SEG:640-641`). |
| N26 soportes; N28 conservación | Parcial | Bucket `comprobantes` y bitácora (`SEG:341-364`); sin política de retención de 10 años. |
| N9 devengo | Parcial | Ventas por fecha de entrega (`F6:34-60`); gastos por caja; ventas de feria no generan movimiento financiero y se suman en pantalla (`src/features/finanzas/Finanzas.tsx:62-83`). |
| N13-N18 inventarios | Falta | Sin costo por movimiento, capas, costo de ventas ni deterioro. |
| N19 toma física | Parcial | Existe ajuste por conteo (`src/features/inventario/FormularioMovimiento.tsx:74-80`), sin valor. |
| N20 PPE; N10-N11 estados | Falta | — |
| T-5 a T-11 | Falta | — |

Otros hallazgos que condicionan el diseño: nada impide registrar a mano un ingreso con la categoría "Ventas en ferias y eventos" que ya se suma sola (`DAT:36`); `scripts/probar-db.sh:41` ejecuta solo `rls.test.sql`; no hay tipos generados de Supabase (`src/lib/tipos.ts`); las pruebas exigen RLS en toda tabla, índice en toda FK y ninguna función `SECURITY DEFINER` en `public` (`supabase/tests/rls.test.sql:58-74`).

## 4. Decisiones de diseño

Todas son **[Recomendación]**; D6 a D9 son políticas contables **pendientes de aprobación**.

| # | Decisión | Alternativa descartada | Por qué |
|---|---|---|---|
| D1 | El motor vive en Postgres: funciones en `privado`, RPC `security invoker` en `public`, sin permiso de escritura directa a los libros. | Calcular asientos en TypeScript. | Es la convención del repo (`docs/PLAN.md:21`) y lo único que garantiza N24/N27 frente a cualquier cliente. |
| D2 | El cuadre se valida con un *constraint trigger* diferido por comprobante, y solo `privado.contabilizar()` inserta. | Validar en el cliente o en un `check`. | Un `check` no ve otras filas; el cliente no es confiable. |
| D3 | **Cola contable en la base** (patrón *outbox*): cada hecho operativo encola un evento en su misma transacción y se intenta contabilizar de inmediato; si falla (falta una cuenta, periodo cerrado) queda "por contabilizar" con su motivo. | Contabilizar dentro del trigger operativo y abortar si falla. | La operadora y la cola sin conexión de ferias nunca deben ser rechazadas por un problema contable. |
| D4 | Los comprobantes son inmutables; corregir es **reversar** y volver a contabilizar. Editar o borrar un registro operativo en periodo abierto dispara la reversión automática; en periodo cerrado se rechaza. | Volver inmutables las tablas operativas. | Cumple N24 sin reescribir migraciones ni quitarle a la app la edición que ya usa. |
| D5 | La matriz de contabilización es una tabla (`reglas_contables`) más mapeos en los catálogos operativos (categoría, método de pago, insumo, producto). | `if` por evento en el código. | R4: María define qué cuenta lleva cada operación sin desplegar. |
| D6 | **Fórmula de costo: PEPS por capas**, para insumos y producto terminado. | Promedio ponderado. | Ambas son válidas (N17). Solo PEPS responde literalmente a R7: la capa de $325 tiene fecha de agotamiento y desde ahí la receta cuesta $350. El promedio mezcla precios y borra esa frontera. |
| D7 | Cada categoría de gasto lleva un `tratamiento`: `gasto`, `costo_indirecto` o `activo`. Los indirectos se absorben en producción con una tasa por unidad que fija la contadora. | Fijar la energía como gasto, o como costo. | T1 no está resuelta; el parámetro deja decidir sin tocar código. |
| D8 | El costo contable sale **solo** de documentos (compra, apertura). `insumo_costos` queda como costo de referencia para recetas y precios, y se actualiza solo con la última capa. Una capa sin soporte se marca `estimado` y aparece en un informe de pendientes. | Bloquear la producción si falta un costo. | La operadora no puede quedar bloqueada; la contabilidad no admite "pendiente", pero sí "estimado y revelado". |
| D9 | Si se consume más de lo que hay en capas (compra aún sin registrar), se valora al último costo conocido como `estimado`; al llegar la compra, un ajuste automático regulariza la diferencia. No se recalcula hacia atrás. | Recalcular todo el kardex al registrar una fecha anterior. | El problema histórico es no registrar; recalcular rompe la inmutabilidad de comprobantes ya emitidos. |
| D10 | Un comprobante por hecho operativo (cada línea de venta de feria, cada entrega). | Resumen diario (lo permite N25). | Idempotencia directa con `client_uuid`, compatible con la cola sin conexión; el volumen es pequeño. |
| D11 | Caja y bancos son cuentas contables; los saldos salen del mayor. `metodos_pago` apunta a una `cuenta_tesoreria`. | Un libro de tesorería paralelo. | Un solo origen de verdad; la conciliación compara banco contra contabilidad (R17). |
| D12 | Impuestos como datos con vigencia: `impuestos`, `uvt`, `ica_municipios`, `ajustes_tributarios`. Nada se siembra como "confirmado". | Constantes en código. | R13/R14 están abiertas y las bases de retención están en litigio (T-7). |
| D13 | Ingreso de facturas de proveedor: la primera entrega llega hasta **carga de XML** (fases 3 y 5); la lectura del correo es la fase 11. | Automatizar el correo de entrada. | El XML elimina la digitación con bajo riesgo; el correo exige buzón, antispam y manejo de errores, y vale la pena tras unos meses de operación. |
| D14 | Las ventas se reconocen al entregar (N21) y se envían a InstaPOS de forma asíncrona; el cierre de periodo exige "ventas sin factura = 0". | Reconocer el ingreso cuando la DIAN valida la factura. | El devengo no depende de un servicio externo; el control de cierre cubre R19. |
| D15 | Asesora y contadora entran con un rol nuevo `contador`, de solo lectura y exportes; María puede recibir además `perm_contabilidad` para editar catálogo y matriz. | Enviarles archivos. | R21 con trazabilidad; la RLS ya es por rol. |
| D16 | **Una empresa por despliegue**; todo lo propio del negocio es configuración o semilla. No se agrega `empresa_id`. | Multiempresa en una sola base ahora. | Tocaría las 23 tablas y todas las políticas RLS sin un segundo cliente. Añadir `empresa_id` después es una migración aditiva. |
| D17 | La contabilidad empieza en `fecha_inicio_contable` (constitución de la SAS). Lo anterior queda como histórico de gestión y no se contabiliza. | Contabilizar 2026. | Antes de la SAS no hay ente contable, y los datos actuales mezclan operación real y pruebas. |

## 5. Modelo de datos nuevo

Reglas comunes: nombres en español; dinero `numeric(14,2)`, costos unitarios `numeric(14,4)`; fechas de negocio `date` con `privado.hoy_bogota()`; RLS activada y `revoke` explícito a `anon`; índice en cada FK; `client_uuid uuid unique` donde escribe el cliente; bitácora con `privado.registrar_bitacora()`.

### 5.1 Tablas

| Tabla | Contenido esencial | Escritura | Lectura |
|---|---|---|---|
| `ajustes_contables` (fila única) | `marco_contable`, `fecha_inicio_contable`, `formula_costo`, `dias_max_efectivo`, `rut_vigencia_meses` | admin, `perm_contabilidad` | personal |
| `cuentas_contables` | `codigo`, `nombre`, `clase` 1-7, `naturaleza`, `cuenta_padre_id`, `acepta_movimiento`, `exige_tercero`, `rubro_ef_id`, `activo` | RPC `importar_catalogo` | admin, contador |
| `rubros_ef` | Renglones de los estados (estado, orden, nombre, signo) | admin, `perm_contabilidad` | admin, contador |
| `terceros` | tipo y número de documento, DV, nombre, dirección, municipio DANE, correo, roles (proveedor, cliente, socio, empleado), responsable de IVA, régimen, declarante, facturador electrónico, `rut_path`, `rut_fecha` | personal con `perm_compras` o `perm_pedidos` | personal |
| `periodos_contables` | año, mes, `estado` abierto/cerrado | RPC `cerrar_periodo` | admin, contador |
| `tipos_comprobante` | código (AP, CO, PR, VE, RC, CE, TR, AJ, NC, CI), `ultimo_numero` | solo `privado` | admin, contador |
| `comprobantes` | tipo, número, fecha, periodo, descripción, `evento`, `origen_tabla`, `origen_id`, `reversa_de`, `soporte_path`, `client_uuid` | **solo `privado.contabilizar`** | admin, contador |
| `comprobante_lineas` | cuenta, tercero, `debito`, `credito` (uno solo > 0), base e impuesto | solo `privado` | admin, contador |
| `reglas_contables` | evento, orden, lado, origen de la cuenta (fija, categoría, medio de pago, insumo, producto, impuesto), clave del importe, condición, vigencia | admin, `perm_contabilidad` | admin, contador |
| `cola_contable` | evento, origen, carga `jsonb`, `estado` (pendiente, contabilizado, error), motivo | triggers | admin, contador |
| `cuentas_tesoreria` | nombre, tipo (caja, banco, billetera), cuenta contable, número | admin | personal con `perm_finanzas` |
| `traslados_tesoreria` | origen, destino, valor, fecha, soporte, `client_uuid` | RPC `registrar_traslado` | autor, admin, contador |
| `arqueos_caja` | caja, evento, valor contado, valor según libros, diferencia | RPC `registrar_arqueo` | autor, admin, contador |
| `compras`, `compra_lineas` | tercero, tipo de soporte, número, CUFE, fecha, forma y método de pago, subtotal, IVA, retenciones, total, `deducible` y motivo, estado, XML y PDF; líneas con destino insumo, gasto o activo | RPC `registrar_compra`, `anular_compra` | autor, admin, contador |
| `proveedor_items` | Alias "ítem de la factura del proveedor → insumo y unidad" | RPC | personal con `perm_compras` |
| `inventario_capas` | ítem, origen (compra, producción, apertura, ajuste), fecha, cantidad, `costo_unitario`, `estado_costo` real/estimado | solo `privado` | admin, contador |
| `inventario_consumos` | movimiento de inventario, capa, cantidad, costo | solo `privado` | admin, contador |
| `impuestos`, `uvt`, `ica_municipios`, `ajustes_tributarios` | tarifa, base mínima en UVT, cuenta, vigencia; UVT por año; tarifa por municipio y actividad; régimen de la empresa | admin, `perm_contabilidad` | personal |
| `activos_fijos` | descripción, fecha, costo, vida útil, valor residual, cuentas, línea de compra | RPC | admin, contador |
| `extractos_bancarios`, `extracto_lineas`, `extracto_clasificaciones`, `conciliacion_partidas` | periodo, saldos y estado del extracto; sus movimientos; lo registrado desde la conciliación; el enlace de cada movimiento del banco con los de los libros | RPC `importar_extracto`, `emparejar_linea`, `clasificar_linea`, `cerrar_conciliacion` | admin, contador |
| `documentos_electronicos` | tipo (FE, POS, DS, NC), origen, estado, número, CUFE/CUDS, enlaces, intentos, error | Edge Function | admin, contador, autor |

Columnas aditivas en tablas existentes: `perfiles.perm_compras`, `perfiles.perm_contabilidad` y `rol = 'contador'`; `clientes.tercero_id`; `categorias_finanzas.cuenta_id` y `tratamiento`; `metodos_pago.cuenta_tesoreria_id`; `insumos.cuenta_inventario_id`; `productos.cuenta_ingreso_id`, `cuenta_costo_id` e `impuesto_venta_id`; `movimientos_financieros.tercero_id` y `compra_id`. Vistas `security_invoker`: `kardex_valorizado`, `saldos_tesoreria`, `inventario_capas_saldo`.

### 5.2 Funciones

- `privado.contabilizar(evento, origen, fecha, importes, contexto)`: resuelve la matriz, valida periodo abierto y cuadre, toma el consecutivo con bloqueo de fila e inserta comprobante y líneas. Idempotente por `(origen_tabla, origen_id, evento)`.
- `privado.encolar_evento_contable()`: trigger en `movimientos_financieros`, `pedidos` (cambio de estado), `evento_ventas`, `producciones`, `movimientos_inventario` (merma, ajuste), `compras`, `traslados_tesoreria`, `activos_fijos`.
- `privado.consumir_capas(item, cantidad, movimiento)`: PEPS con `for update`; aplica D9.
- RPC públicas (`security invoker`): `procesar_cola_contable`, `reversar_comprobante`, `cerrar_periodo`, `importar_catalogo`, `registrar_compra`, `anular_compra`, `registrar_traslado`, `registrar_arqueo`, `registrar_asiento_guiado` (apertura, aporte de capital, nota contable), `depreciar_periodo`, `importar_extracto`, `conciliar`, e informes `informe_diario`, `informe_mayor`, `informe_auxiliar`, `informe_balance_prueba`, `informe_estado_financiero`, `informe_impuestos`, `informe_exogena`.

### 5.3 Catálogo de cuentas provisional — pendiente de aprobación (R4)

Sigue las clases 1 a 7 acordadas en la reunión (R3) con codificación de referencia tipo PUC; se reemplaza con `importar_catalogo` cuando María entregue el definitivo. Que el PUC no sea obligatorio bajo NIIF no fue cotejado ✖.

| Clase | Cuentas |
|---|---|
| 1 Activo | 110505 Caja general · 110510 Caja de ferias · 111005 Banco · 112005 Billeteras (Nequi, Daviplata) · 130505 Clientes · 133005 Anticipos a proveedores · 135515 Retención que nos practicaron · 140505 Materias primas · 145505 Empaques y materiales · 143005 Productos terminados · 152005 Maquinaria y equipo · 159205 Depreciación acumulada |
| 2 Pasivo | 220505 Proveedores · 233505 Costos y gastos por pagar · 236515 Retención honorarios · 236525 Retención servicios · 236540 Retención compras · 236805 ICA retenido · 240805 IVA generado · 240810 IVA descontable · 241205 ICA por pagar · 249505 Impuesto a ultraprocesados por pagar · 240405 Renta por pagar · 250505 Salarios por pagar · 280505 Anticipos de clientes |
| 3 Patrimonio | 310505 Capital suscrito y pagado · 360505 Utilidad del ejercicio · 361005 Pérdida del ejercicio · 370505 Utilidades acumuladas |
| 4 Ingresos | 412001 Helados envueltos · 412002 Quesadillos · 412010 Otras líneas (comida) · 417505 Devoluciones en ventas · 429505 Sobrantes y diversos |
| 5 Gastos | 510506 Sueldos · 511005 Honorarios · 511505 Industria y comercio · 512010 Arrendamientos · 513525 Acueducto · 513530 Energía · 516005 Depreciación · 519595 Diversos · 523550 Transporte · 523595 Ferias (stand, inscripción) · 530505 Bancarios · 531520 Impuestos asumidos (no deducible) · 539595 Faltantes de caja e inventario |
| 6 Costo de ventas | 612001 Helados envueltos · 612002 Quesadillos · 612095 Mermas de producto |
| 7 Costos de producción | 710505 Materia prima · 720505 Mano de obra directa · 730505 Energía de planta · 730510 Depreciación de equipo de planta · 740505 Servicios de terceros (procesos delegados) |

## 6. Matriz de contabilización

Cifras **ilustrativas**; tarifas del §2.4 con la UVT 2026 ($52.374 → 10 UVT = $523.740; 2 UVT = $104.748). El IVA se muestra como variante porque R13 sigue abierta. Supone régimen ordinario (en SIMPLE no hay retención, T-13).

| # | Evento (lo que registra la operadora) | Ejemplo | Débito | Crédito |
|---|---|---|---|---|
| E1 | Compra con factura electrónica, de contado | 2.000 envolturas a $325 = $650.000; IVA 19 % $123.500; retención 2,5 % $16.250 | 145505 $650.000 · 240810 $123.500 | 236540 $16.250 · 110505 $757.250 |
| E2 | Compra con documento soporte | 200 l de leche a $2.500 = $500.000 a persona natural con RUT; bajo 10 UVT, sin retención | 140505 $500.000 | 110505 $500.000 |
| E3 | Producción | 500 envueltos: leche y azúcar $190.000, envolturas y palos $180.000, proceso delegado según receta $130.000 → $1.000 por unidad | 710505 $370.000 · 143005 $500.000 | 140505 $190.000 · 145505 $180.000 · 710505 $370.000 · 740505 $130.000 |
| E4 | Venta por pedido (al entregar) y su costo | 200 envueltos a $2.500 = $500.000; costo PEPS $200.000 | 130505 $500.000 · 612001 $200.000 | 412001 $500.000 · 143005 $200.000 |
| E5 | Venta de feria y su costo | 50 envueltos a $4.000 en efectivo; costo $50.000 | 110510 $200.000 · 612001 $50.000 | 412001 $200.000 · 143005 $50.000 |
| E6 | Cobro de un pedido | $500.000 en efectivo | 110505 $500.000 | 130505 $500.000 |
| E7 | Pago de una cuenta por pagar | Arriendo causado $400.000, por transferencia | 233505 $400.000 | 111005 $400.000 |
| E8 | Consignación caja → banco | $650.000 | 111005 $650.000 | 110505 $650.000 |
| E9 | Merma | 10 envueltos derretidos a $1.000 | 612095 $10.000 | 143005 $10.000 |
| E10 | Ajuste por conteo | Faltan 2 l de leche a $2.500 | 539595 $5.000 | 140505 $5.000 |
| E11 | Gasto | Energía $180.000 por transferencia | 513530 $180.000 (o 730505 según T1) | 111005 $180.000 |
| E12 | Cuenta de cobro de un prestador | Envoltura de 500 helados $130.000; persona natural no declarante; retención 6 % $7.800 | 740505 $130.000 | 236525 $7.800 · 110505 $122.200 |
| E13 | Aporte de capital | $5.000.000 consignados | 111005 $5.000.000 | 310505 $5.000.000 |
| E14 | Compra de activo | Congelador $2.400.000; retención 2,5 % $60.000 | 152005 $2.400.000 | 236540 $60.000 · 111005 $2.340.000 |
| E15 | Depreciación mensual (al cerrar) | Congelador a 120 meses: $20.000 | 730510 o 516005 $20.000 | 159205 $20.000 |
| E16 | Anulación o corrección | Reversa de E5 | las mismas cuentas, invertidas | — |

Variantes: si el helado resulta gravado, E4 y E5 agregan crédito a 240805 por el IVA y el débito sube en igual valor; si no es gravado, el IVA de E1 no es descontable y se suma al costo de 145505 (N14). En E1, la segunda compra a $350 crea otra capa: mientras quede saldo de la primera, la producción sigue costando $325 (R7). En E12 y E3, la cuenta 740505 se debita con la cuenta de cobro y se acredita con lo aplicado en producción; la diferencia se revisa al cierre. Merma anormal (N16) va a 539595. Si la operadora pagó el total sin retener, la diferencia va a 531520 y la compra queda marcada.

## 7. Fases

Todos los criterios de aceptación son **propuestos** (la reunión no fijó ninguno). Cada fase se despliega sola y deja la app usable. Identificadores de prueba: `db:` → `npm run test:db` · `unit:` → `npm test` · `ui:` → `npm run test:ui`.

Común a todas las fases:
- **Migraciones** nuevas con marca de tiempo posterior a `20261208150000`, una o dos por fase, aditivas.
- **Pruebas de base**: archivos `supabase/tests/<tema>.test.sql` con el patrón `pruebas.ser` / `pruebas.afirmar` (`supabase/tests/rls.test.sql:13-28`); en la fase 1 se cambia `scripts/probar-db.sh:41` para ejecutar todos los `*.test.sql`.
- **Pruebas de interfaz**: nuevas tablas y RPC en `scripts/supabase-simulado.mjs` y casos `verificar(...)` en `scripts/probar-ui.mjs`.
- **Se reutiliza**: `HojaFormulario`, `ConfirmarAccion`, `PieFormulario`, `CampoMoneda` y `CampoCantidad` (`src/components/CamposNumericos.tsx`), `CampoComprobante`, `SelectorPeriodo`, `mensajeError` (`src/lib/errores.ts`), `aCSV` (`src/lib/finanzas.ts:56-74`), `Guardia` y `puedeVer` (`src/lib/permisos.ts:58-84`), claves de consulta por módulo (`src/lib/queries/*.ts`), sin actualizaciones optimistas (`src/app/query-client.ts:10-14`).
- **Pantallas**: la operadora gana "Compras" y "Caja y bancos"; todo lo contable explícito vive en la sección "Contabilidad", visible solo para admin, `perm_contabilidad` y el rol `contador`.

### Fase 1 — Motor contable, terceros y revisión (R1, R3, R4, R21, R22)

**Alcance.** Catálogo provisional y su carga; terceros; periodos; comprobantes, matriz y cola contable; rol `contador`; libros diario, mayor, auxiliares y balance de prueba con exporte; asientos guiados de apertura, aporte de capital y nota contable. Se contabilizan los hechos que la app ya captura: gasto, cobro de pedido, venta por pedido al entregar y venta de feria (solo ingreso; el costo llega en la fase 4). Se bloquea el ingreso manual en categorías de venta que ya se contabilizan solas.

**Arranque (D17).** (1) Con el dueño se fija `fecha_inicio_contable` y se hace un conteo físico ese día; los datos anteriores, reales o de prueba, quedan como histórico y no se contabilizan ni se borran. (2) Comprobante de apertura AP-1 con el capital aportado. (3) Inventario y equipos que vienen del negocio informal entran como aporte en especie o como compra al dueño, según decida la contadora (§10).

**Migraciones.** `…_cont_f1_motor.sql` (tablas de §5.1 hasta `cola_contable`, funciones, RLS, columnas aditivas de mapeo y de `perfiles`) · `…_cont_f1_semilla.sql` (catálogo provisional, tipos de comprobante, matriz inicial, mapeo de categorías y métodos de pago).

**Archivos.** `src/lib/contabilidad.ts` y su prueba · `src/lib/queries/contabilidad.ts` · `src/features/contabilidad/{Contabilidad,PorContabilizar,Comprobantes,Libros,Catalogo,Matriz,Periodos,AsientoGuiado}.tsx` · `src/features/terceros/{Terceros,FormularioTercero}.tsx` · `src/lib/permisos.ts` · `src/lib/tipos.ts` · `src/app/router.tsx` · `src/app/navegacion.ts` · `src/features/ajustes/Usuarios.tsx` · `supabase/functions/gestionar-usuarios/index.ts` · `scripts/probar-db.sh` · `supabase/tests/contabilidad.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 1.1 (R3, N24) | Dado un comprobante cuyos débitos no igualan sus créditos, cuando termina la transacción, entonces la base lo rechaza. | db:cont-01 |
| 1.2 (N27, N28) | Dado cualquier usuario autenticado, incluido el admin, cuando intenta actualizar o borrar un comprobante, una línea o su soporte, entonces recibe permiso denegado. | db:cont-02 |
| 1.3 (N25) | Dadas dos contabilizaciones simultáneas del mismo tipo, cuando terminan, entonces sus números son consecutivos, sin repetidos ni huecos. | db:cont-03 |
| 1.4 (R1, N24) | Dado un gasto con categoría mapeada, cuando se guarda, entonces existe un comprobante con débito a la cuenta de la categoría y crédito a la cuenta del método de pago; y cuando se edita su valor en periodo abierto, entonces hay una reversa y un comprobante nuevo. | db:cont-04 |
| 1.5 (D3) | Dada una categoría sin cuenta, cuando la operadora registra el gasto, entonces el gasto queda guardado y aparece en "Por contabilizar" con el motivo. | db:cont-05 · ui:cont-01 |
| 1.6 (R4) | Dado el archivo del plan de cuentas, cuando se carga, entonces se crean o actualizan las cuentas; y si deja una regla activa sin cuenta, entonces la carga se rechaza completa. | db:cont-06 · unit:cat-01 |
| 1.7 (R21) | Dado un usuario con rol `contador`, cuando consulta, entonces lee y exporta diario, mayor, auxiliares por cuenta y tercero y balance de prueba; y cuando intenta escribir en cualquier tabla, entonces se le niega. | db:cont-07 · ui:cont-02 |
| 1.8 (R22) | Dado el formulario "Aporte de capital", cuando se confirma, entonces se crea el comprobante contra patrimonio con el socio como tercero. | db:cont-08 |
| 1.9 (R1) | Dada la categoría "Ventas en ferias y eventos", cuando alguien registra un ingreso manual con ella, entonces se rechaza con un mensaje en español. | db:cont-09 |
| 1.10 (R23, N9, N21, N23) | Dado un pedido, cuando pasa a entregado, entonces se reconoce el ingreso contra clientes; y cuando después se cobra, entonces solo baja la cuenta por cobrar. | db:cont-10 |
| 1.11 | Dada la operadora sin `perm_contabilidad`, cuando abre la app, entonces no ve la sección Contabilidad ni débitos o créditos en ninguna pantalla. | ui:cont-03 |

**Estado: ejecutada el 2026-12-08.** `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Cada CA tiene su prueba con el identificador de la tabla (`supabase/tests/contabilidad.test.sql`, `src/lib/contabilidad.test.ts`, `scripts/probar-ui.mjs`).

**Lo que cambió frente a lo planeado** (decisiones tomadas al ejecutar, con el dueño: la SAS arranca el 1 de febrero de 2027, hay un banco y una caja menor, y debe ser lo más fácil posible de manejar):

| Cambio | Por qué |
|---|---|
| **Modo práctica / oficial** (nuevo): `ajustes_contables.estado` y `reiniciar_contabilidad(fecha, oficial)`. En práctica se contabiliza todo para ensayar; al iniciar la oficial se borran los comprobantes de ensayo, se vuelve a contabilizar desde la fecha de constitución y ya no se puede reiniciar. | Tener la contabilidad lista y probada antes de la constitución, sin ensuciar los libros oficiales (D17). |
| `reabrir_periodo` (nuevo), solo administración. | Corregir un mes cerrado por error sin tocar la base. |
| `cuentas_tesoreria` y `metodos_pago.cuenta_tesoreria_id` se **adelantaron** de la fase 2, con "Caja menor (efectivo)" y "Banco". El catálogo provisional lleva una sola caja (110505) y un banco (111005), sin 110510 ni 112005. | La fase 1 ya necesita saber a qué caja o banco entra cada pago; el negocio tiene un banco y una caja menor. |
| Caja por defecto (`ajustes_contables.cuenta_tesoreria_defecto_id`) para ventas de feria y registros sin método de pago. | Que nada se quede sin contabilizar por un dato que la operadora no tiene por qué dar. |
| Tabla `eventos_contables` (nueva): nombre y tipo de comprobante de cada hecho. | La matriz se muestra y se edita con nombres legibles. |
| Cada cliente crea su tercero solo (`clientes.tercero_id`). | Sin doble digitación; el documento se completa después en Terceros. |
| `categorias_finanzas.uso` (`libre`, `cobro_pedido`, `venta_feria`). El pago de un pedido **exige elegir el pedido**; un pago de cliente sin pedido se rechaza con un mensaje que lo explica. | CA 1.9 y 1.10: la cuenta por cobrar se baja al cliente correcto. |
| Asignar una cuenta en "A qué cuenta va cada cosa" **reintenta la cola** en el mismo paso. | Un solo gesto resuelve lo pendiente. |
| El "mayor" se entrega como auxiliar por cuenta (con saldo anterior y saldo corrido). | Mismo contenido, una sola pantalla. |
| Terceros vive dentro de Contabilidad (`src/features/contabilidad/`), no en `src/features/terceros/`; `Periodos` está en `Configuracion.tsx` y se añadieron `Mapeo`, `CajaYBancos`, `SelectorCuenta` y `Pastillas`. | Menos secciones en el menú. |
| **Se difieren a su fase:** `rubros_ef` (fase 7), `perm_compras` y los datos tributarios de terceros (fase 3), `categorias_finanzas.tratamiento` (fase 4), `comprobantes.soporte_path` (fase 5), vigencia y condición en `reglas_contables` (fase 6). | No se usan todavía; son migraciones aditivas. |

**Al desplegar:** aplicar las dos migraciones (`npx supabase db push`) **antes** de publicar la app, y volver a desplegar la función `gestionar-usuarios`. Pendiente del negocio: el método de pago "Otro" queda sin caja ni banco a propósito (lo que se registre con él aparece en "Por contabilizar" hasta asignarlo).

### Fase 2 — Caja y bancos (R15, R16)

**Alcance.** Cuentas de tesorería; saldos; consignación caja → banco con foto del soporte; alerta de efectivo sin consignar en Inicio; arqueo al cerrar una feria. Las ventas de feria sin conexión entran a la caja de ferias al sincronizar, con su fecha real.

**Migración.** `20261210090000_cont_f2_tesoreria.sql`. **Archivos.** `src/lib/tesoreria.ts` y prueba · `src/lib/queries/tesoreria.ts` · `src/features/tesoreria/*` · `src/features/ferias/{DetalleEvento,CerrarEvento}.tsx` (arqueo) · `src/features/inicio/Inicio.tsx` · `supabase/tests/tesoreria.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 2.1 (R15) | Dadas entradas y salidas, cuando se consulta "Caja y bancos", entonces el saldo de cada cuenta es igual al del mayor y cada movimiento enlaza a su origen. | db:tes-01 |
| 2.2 (R16) | Dada una consignación enviada dos veces con el mismo `client_uuid`, cuando llega la segunda, entonces hay un solo traslado y un solo comprobante. | db:tes-02 |
| 2.3 (R16) | Dado efectivo en caja con más de `dias_max_efectivo` días sin consignar, cuando se abre Inicio, entonces aparece la alerta con el valor. | unit:tes-01 · ui:tes-01 |
| 2.4 (R15) | Dada una venta de feria hecha sin conexión, cuando sincroniza después, entonces entra a caja con la fecha de la venta; y si ese periodo ya cerró, entonces queda en "Por contabilizar" sin rechazar la venta. | db:tes-03 |
| 2.5 (R16) | Dado un arqueo con diferencia, cuando se confirma, entonces se registra el sobrante o el faltante. | db:tes-04 |

**Estado: ejecutada el 2026-12-08.** `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Pruebas: `supabase/tests/tesoreria.test.sql` (db:tes-01 a 04), `src/lib/tesoreria.test.ts` (unit:tes-01) y `scripts/probar-ui.mjs` (ui:tes-01 a 04).

**Decisiones del dueño para esta fase:** una caja menor y un banco; la operadora con permiso de Finanzas ve **solo la caja** y registra consignaciones; aviso de efectivo sin consignar a los **3 días** (editable); hay un **fondo fijo** de caja (editable, arranca en $0) que no cuenta para el aviso; al cerrar una feria, contar el efectivo es **obligatorio si hubo efectivo**.

**Cambios frente al plan (y por qué):**

| Cambio | Motivo |
|---|---|
| No hay "caja de ferias": las ventas de feria en efectivo entran a la caja menor (la caja por defecto). | El negocio tiene una sola caja. |
| Las pantallas viven en `src/features/tesoreria/` (`CajaYBancos`, `MovimientosCuenta`, `FormularioConsignacion`, `FormularioArqueo`, `DetalleTraslado`) y el cierre de feria en `src/features/ferias/CerrarEvento.tsx`. | Las usan Finanzas (pestaña "Caja y bancos"), Contabilidad › Libros (solo lectura) y Ferias. |
| Tablas `traslados_tesoreria` y `arqueos_caja`, que solo se escriben por RPC (`registrar_traslado`, `anular_traslado`, `registrar_arqueo`, `cerrar_evento`). Tipos de comprobante `TR` y `AJ`; eventos `traslado_tesoreria`, `sobrante_caja` (crédito 429505) y `faltante_caja` (débito 539595). | Idempotencia con `client_uuid` y reglas en la base. |
| Una consignación o un conteo que no logra contabilizarse (mes cerrado) **se rechaza completo**; no queda en "Por contabilizar". | Un traslado sin comprobante dejaría los saldos mal. El conteo además se rechaza si hay registros por contabilizar, porque la diferencia sería falsa. |
| Índice único en `cuentas_tesoreria(cuenta_id)`: cada caja o banco con su propia cuenta contable. | El saldo sale del mayor; dos cajas en la misma cuenta se mezclarían. |
| `ajustes_contables.dias_max_efectivo` (3) y `fondo_caja` (0). El aviso es `max(0, saldo antes del corte − salidas desde el corte − fondo)`: lo más viejo sale primero. | Decisión del dueño; evita avisar por el fondo para vueltas. |
| `cerrar_evento` guarda el conteo y cierra en una transacción; un `update` directo a `cerrado` se rechaza si hubo efectivo y no hay conteo; reabrir la feria borra el conteo y reversa su ajuste. El conteo descuenta la **base** con la que se empezó. | CA 2.5 y decisión del dueño. "Otro" no cuenta como efectivo. |
| `armar_evento` pasa a ser un despachador (la de la fase 1 queda como `armar_evento_f1`) y `reiniciar_contabilidad` lee de `privado.hechos_contables`. | Cada fase agrega su rama sin reescribir la anterior. |
| Quien ve la contabilidad puede abrir los soportes del bucket `comprobantes`. | La contadora no podía ver la foto de la consignación. |

**Al desplegar:** aplicar la migración **antes** de publicar la app. No hay función que redesplegar. Pendiente del negocio: escribir el valor real del fondo de caja en Contabilidad › Configuración › Caja y bancos.

### Fase 3 — Proveedores, compras y soportes (R2, R5, R6-escalón 1, R9, R10, R11, R22)

**Alcance.** Módulo Compras: proveedor, tipo de soporte, ítems (insumo, gasto o activo), IVA, retención sugerida y pago, en una sola captura que crea la entrada de inventario, el comprobante y el egreso. Captura asistida: autocompletar proveedor e ítems, último precio y foto del soporte. Marcas de deducibilidad. Tablas de impuestos y UVT. La "entrada" suelta de inventario queda solo para el admin.

**Migraciones.** `…_cont_f3_compras.sql` · `…_cont_f3_impuestos.sql` (sin tarifas "confirmadas": se cargan las del §2.4 como "por confirmar").

**Archivos.** `src/lib/compras.ts` y prueba (retención, deducibilidad) · `src/lib/queries/compras.ts` · `src/features/compras/{Compras,NuevaCompra,DetalleCompra,FormularioProveedor}.tsx` · `src/features/inventario/FormularioMovimiento.tsx` · `src/features/contabilidad/Impuestos.tsx` (configuración) · `supabase/tests/compras.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 3.1 (R1, R2, R5) | Dada una compra con dos insumos, cuando la operadora la confirma, entonces existen las dos entradas de inventario, el comprobante y la salida de caja, sin otra captura. | db:com-01 · ui:com-01 |
| 3.2 (R11, T-5, T-6, T-13, T-20) | Dadas la UVT del año y las bases configuradas, cuando la compra iguala o supera la base y el proveedor es del régimen ordinario, entonces se propone la retención y se muestra "páguele $X"; cuando está por debajo, o la empresa o el proveedor están en SIMPLE, entonces no se propone; y si falta la UVT del año, entonces se avisa. | unit:com-01 · db:com-02 |
| 3.3 (R9, T-9) | Dado un proveedor que no factura electrónicamente y no tiene NIT ni RUT, cuando se guarda la compra, entonces queda marcada "no deducible: falta RUT" y aparece en pendientes; con RUT, entonces queda pendiente de documento soporte. | db:com-03 · ui:com-02 |
| 3.4 (R10, T-10) | Dado un RUT con más de `rut_vigencia_meses`, cuando se elige ese proveedor, entonces se muestra la alerta de RUT desactualizado. | unit:com-02 |
| 3.5 (T-11) | Dado un pago en efectivo superior a 100 UVT, cuando se captura, entonces se advierte y la compra queda marcada. | unit:com-03 |
| 3.6 (R11, T-8) | Dada una retención debida que no se descontó, cuando se confirma la compra, entonces queda marcada y la diferencia va a impuestos asumidos. | db:com-04 |
| 3.7 (R22) | Dada una cuenta de cobro de un prestador o la compra de un congelador, cuando se confirma, entonces va a la cuenta de servicio o de activo y crea el activo fijo. | db:com-05 |
| 3.8 (N24) | Dada una compra confirmada, cuando se anula, entonces se reversa el comprobante y sale el inventario con un ajuste. | db:com-06 |
| 3.9 (N14) | Dado un IVA no descontable, cuando se confirma la compra, entonces se suma al costo del ítem. | db:com-07 |
| 3.10 (R6) | Dado un proveedor ya usado, cuando se inicia otra compra, entonces se ofrecen sus ítems y el último precio. | ui:com-03 |

**Estado: entrega 3a ejecutada el 2026-12-08** (proveedores y compras completas: CA 3.1, 3.8 y 3.10). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Pruebas: `supabase/tests/compras.test.sql` (db:com-01, 06 y 10 a 15), `src/lib/compras.test.ts` (unit:com-10 a 12) y `scripts/probar-ui.mjs` (ui:com-01, 03, 10, 11 y 12). La 3b se entregó después (ver abajo).

**Decisiones del dueño para esta fase:** dos entregas (3a compras, 3b impuestos); el régimen tributario queda "por definir"; **sí se compra a crédito** (la compra puede quedar por pagar y se paga después, por partes); **insumos y empaques solo por Compras** (dejan de ofrecerse al registrar un gasto; los gastos viejos no se tocan); la "entrada" suelta de inventario queda solo para la administración.

**Cambios frente al plan (y por qué):**

| Cambio | Motivo |
|---|---|
| En la 3a **no hay tarifas ni cálculos de impuestos**: el valor de cada ítem es lo pagado con IVA incluido y va al costo. Queda `tipo_soporte` y el total pagado para desglosar después sin migrar datos. | El régimen no está definido; coherente con C-9. |
| Una sola migración, `20261211090000_cont_f3_compras.sql`. La de impuestos llega con la 3b. | Se entrega en dos partes. |
| Tablas `compras`, `compra_lineas` y `compra_pagos` (solo se escriben por RPC) y `movimientos_inventario.compra_id`. El pago vive en su propia tabla y se muestra en Ingresos y gastos como fila de solo lectura sumada a Gastos. | Pagos parciales y compras a crédito; mismo patrón de las ventas de feria. |
| Permiso nuevo `perm_compras`. Quien lo tiene ve **todas** las compras; la contadora las lee. | El pago lo puede registrar otra persona. |
| Tipo de comprobante `CO`; eventos `compra` (débito inventario o gasto, crédito 220505 Proveedores con tercero) y `pago_compra` (`CE`: débito 220505, crédito caja o banco). Origen de cuenta nuevo `insumo_inventario`: la cuenta del insumo o, si no tiene, 140505 (ingredientes) o 145505 (empaques). | La compra de contado es compra más pago inmediato; así el saldo por proveedor sale siempre igual. |
| No hay edición: se anula con motivo (administración o contabilidad) y se registra de nuevo ("Usar como base de una compra nueva"). Anular reversa los comprobantes, anula los pagos y saca el inventario con un ajuste, aunque quede en negativo. En un mes cerrado se rechaza. | CA 3.8 y regla D4. |
| El costo del insumo **no cambia solo**: en el insumo se muestra "Última compra" y la administración la acepta con un botón. | El costeo por capas es la fase 4. |
| `categorias_finanzas.uso = 'compra'` (Insumos y Empaques). La base rechaza un gasto nuevo con ese uso **solo si no es de feria**; en ferias se ocultan del formulario, pero no se rechazan. | Hay celulares con la app en caché y ventas sin conexión; el gasto de feria cuenta para el cuadre de efectivo. |
| RPC de lectura que el plan no nombraba: `lista_compras`, `detalle_compra`, `saldos_proveedores`, `items_de_proveedor`, `ultimos_precios_insumos` y `pagos_compras`. Además `crear_proveedor` y `crear_insumo_compra` para crear sin salir de la compra. | Los saldos y los últimos precios salen de las tablas operativas, no del mayor, y respetan el permiso. `proveedor_items` queda para la fase 5. |
| Si el insumo no tenía unidad de inventario, la primera compra la fija; después nunca la cambia. | Sin unidad no se puede llevar la existencia. |
| En el menú, Compras va **después de Finanzas** (en el celular queda dentro de "Más"). | No cambiar la barra de abajo que la operadora ya conoce. |
| Faltan en la 3a los ítems de tipo **activo** (congelador) y la pantalla Impuestos. | Son de la 3b (CA 3.7). |
| Aviso (no bloqueo) cuando un gasto o el pago de una compra deja la caja o el banco en negativo: `aviso_saldo_pago` (migración `20261212090000_cont_f3_aviso_saldo.sql`, db:com-16, ui:com-13). Quien no puede ver el saldo recibe solo el sí o el no. | Pedido del dueño tras probar: la caja quedó en negativo porque faltaba registrar la plata que entró. |

**Estado: entrega 3b ejecutada el 2026-12-09** (impuestos y avisos en Compras: CA 3.2 a 3.7 y 3.9). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Pruebas: `supabase/tests/compras.test.sql` (db:com-02, 03, 04, 05, 07, 17 y 18), `src/lib/impuestos.test.ts` (unit:com-01 a 03), `src/lib/compras.test.ts` (unit:com-01) y `scripts/probar-ui.mjs` (ui:com-02, 04 y 05). Migración: `20261213090000_cont_f3_impuestos.sql`. Con esto la fase 3 queda completa.

**Decisiones del dueño para la 3b:** el régimen de la empresa **aún no se sabe** (queda «por definir» y mientras tanto no se propone ninguna retención); el IVA se anota en **un solo campo por compra**, opcional, y el valor pagado sigue siendo con IVA incluido; los datos tributarios del proveedor **los responde la operadora al crearlo** con «Sí / No / No sé»; los equipos se registran de forma **simple**, sin depreciación (fase 7).

**Qué quedó en la 3b:**

- **Parámetros como datos (D12):** `ajustes_tributarios` (régimen, si el IVA se descuenta, meses de vigencia del RUT, tope de efectivo en UVT), `uvt` y `tarifas_retencion`, sembrados del §2.4 **sin confirmar**. Solo se usan para proponer cuando la administración o quien lleva la contabilidad los confirma en Contabilidad › Configuración › Impuestos. La UVT de 2027 no se siembra y la base mínima de honorarios queda vacía (el plan no la trae).
- **Un solo cálculo, en la base:** `calcular_impuestos_compra`. La app lo consulta mientras se escribe (`sugerir_impuestos_compra`) y `registrar_compra` lo vuelve a correr; del cliente solo se toma si la retención se descontó.
- **Retención:** se propone con régimen ordinario, proveedor que no está en SIMPLE, UVT del año y tarifa confirmadas, y base (sin IVA) igual o mayor al mínimo. Se dice como instrucción: «Descuéntale $X de retención. Págale $Y.» Si no se descontó, la compra queda marcada y la asume la empresa (531520).
- **Soporte:** proveedor que no da factura electrónica y la compra no trae factura electrónica ni documento soporte → «falta el RUT» (sin documento o sin RUT) o «falta el documento soporte» (con ambos). Al completar los datos o el RUT del proveedor, sus compras se revisan solas. La administración o contabilidad marca «Ya se hizo el documento soporte» con su número.
- **Compras › «Con pendientes»:** las compras con algún aviso por resolver.
- **Equipos:** renglón «Equipo» en la compra; crea el registro en `activos_fijos`, va a 152005 y se ve en Contabilidad › Equipos. Anular la compra lo anula.
- **Contabilidad:** reglas nuevas del evento `compra`: IVA descontable a 240810 (solo si el ajuste dice «sí»), equipo a su cuenta, retención a su cuenta con tercero, retención no descontada a 531520 y proveedores por `total − retenido`. Saldo de una compra = total − retenido − pagado.

**Cambios frente al plan en la 3b (y por qué):**

| Cambio | Motivo |
|---|---|
| El cálculo de la retención vive **solo en la base**; las pruebas unitarias cubren los textos y los avisos, no la fórmula (esa la prueba db:com-02). | Una sola fuente: lo que se propone y lo que se guarda no pueden diferir. |
| La app propone retención solo con UVT y tarifa **confirmadas**; si falta la UVT avisa «falta la UVT del año», y si falta un dato del proveedor o confirmar la tarifa, «retención por revisar» (sin proponer). | «No inventes cifras»: las del §2.4 son datos por confirmar. |
| El documento soporte **no se genera** aquí: queda el pendiente y se marca a mano con su número. | Es la fase 9. |
| El IVA se anota por compra y se reparte en proporción entre los renglones. | Decisión del dueño; será exacto por renglón con el XML (fase 5). |
| La cuenta del equipo vive en `activos_fijos.cuenta_id` y, por defecto, en `ajustes_contables.cuenta_activos_id` (152005); no hay `compra_lineas.cuenta_activo_id`. Se cambia en «A qué cuenta va cada cosa». | Un solo lugar para la cuenta, igual que el inventario. |
| A quien da factura electrónica no se le avisa «sin RUT». | Su factura ya es el soporte; el aviso sería ruido. |
| «Con pendientes» lista solo los avisos que alguien puede resolver. «No se descontó la retención» y «Efectivo por encima del tope» son marcas que se quedan y se ven en la compra. | Lo que ya pasó no se puede resolver; no debe quedar para siempre en una lista de pendientes. |
| RPC que el plan no nombraba: `actualizar_proveedor` (completar datos), `resolver_aviso_compra` (dar por revisado un aviso, con nota) y `lista_activos`. `lista_compras` y `aviso_saldo_pago` cambian de firma (`p_pendientes`, `p_fecha`). | Completar al proveedor sin salir de la compra y dejar rastro de quién revisó qué. |
| El RUT se adjunta desde Compras (al crear o completar el proveedor); en Contabilidad › Terceros se editan los datos tributarios, no el archivo. | La operadora es quien lo recibe. |
| unit:com-03 prueba el tope en pesos y su texto; la comparación con el pago la hace la base (db:com-17). | Mismo criterio de una sola fuente. |
| Los permisos de los parámetros se prueban en `compras.test.sql` (db:com-18), no en `rls.test.sql`. | Las ayudas de esa prueba ya crean los usuarios y las compras necesarias. |

**Al publicar la 3b:** aplicar la migración antes de publicar la app. No hay función que redesplegar. Con el régimen y el IVA «por definir», las compras se contabilizan **igual que antes**.

**Arreglo del 2026-12-09 (`20261214090000_cont_where.sql`):** al probar en producción no se pudo guardar el régimen de la empresa. Supabase carga la extensión `safeupdate` en las conexiones de la app y rechaza todo `UPDATE` o `DELETE` sin `WHERE`, también dentro de funciones; el Postgres de las pruebas no la tiene. Fallaban `guardar_ajustes_tributarios` (régimen, IVA, vigencia del RUT, tope de efectivo), `asignar_cuenta` (cuenta general de ingredientes, de empaques y de equipos) y `reiniciar_contabilidad` (reiniciar la práctica e **iniciar la contabilidad oficial**, de las fases 1 y 2). Se les agregó el `WHERE` y `supabase/tests/where.test.sql` revisa todas las funciones vigentes para que no vuelva a pasar.

**Pendiente del negocio (no bloquea):** régimen ordinario o SIMPLE (C-4) y si el IVA de compras se descuenta (A-2); que la contadora confirme la UVT y las tarifas y cargue la UVT de 2027 (A-5); la base mínima de honorarios.

**Al desplegar (3a):** aplicar la migración **antes** de publicar la app (la app ya lee `perm_compras`) y **volver a desplegar la función `gestionar-usuarios`**. Riesgos conocidos: una compra en efectivo hecha en plena feria no entra al cuadre de esa feria; mientras haya algo "Por contabilizar", "Contar la caja" sigue bloqueado; un pago posterior al inicio de la contabilidad oficial de una compra anterior a ese inicio debita 220505 sin que la compra lo haya acreditado (revisarlo con la contadora al arrancar).

### Fase 4 — Inventario valorizado y costos (R2, R7, R8, T1)

**Alcance.** Capas PEPS creadas por compra, producción y apertura; consumo por producción, venta, merma y conteo; costo de producción y costo de ventas; kardex valorizado e inventario a una fecha; tratamiento de indirectos por parámetro; actualización automática del costo de referencia.

**Migración.** `…_cont_f4_capas.sql`. **Archivos.** `src/lib/costeo.ts` y prueba · `src/lib/informes.ts` · `src/features/informes/Informes.tsx` (kardex, historial de costo por insumo) · `src/features/productos/TarjetaCosto.tsx` (costo real junto al de receta) · `supabase/tests/inventario_valorizado.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 4.1 (R7, N17) | Dadas dos compras de un insumo a $325 y a $350, cuando se consume, entonces sale primero la capa de $325; y el historial muestra la fecha en que se agotó y desde cuándo la producción cuesta $350. | db:inv-01 · unit:peps-01 |
| 4.2 (R1, N15) | Dada una producción, cuando se registra, entonces se crea la capa de producto terminado con costo igual a insumos consumidos más servicios e indirectos aplicados. | db:inv-02 |
| 4.3 (N18) | Dada una venta, cuando se entrega o se cobra en feria, entonces el costo de ventas sale por PEPS; y cuando el pedido se reabre o la venta se anula, entonces se reversa y la capa se repone. | db:inv-03 |
| 4.4 (R8, T-18) | Dada una fecha, cuando se pide el inventario valorizado, entonces su total coincide con el saldo de las cuentas de inventario. | db:inv-04 |
| 4.5 (D9) | Dado un consumo sin capa disponible, cuando se registra, entonces se valora como estimado; y cuando llega la compra, entonces se genera el ajuste. | db:inv-05 |
| 4.6 (N16, N19) | Dados una merma o un conteo físico, cuando se registran, entonces se valorizan por PEPS y van a la cuenta de merma, faltante o sobrante. | db:inv-06 · db:inv-12 · ui:inv-04 |
| 4.7 (T1, R2) | Dada la categoría energía con tratamiento "costo indirecto", cuando se produce, entonces se absorbe en el lote; con tratamiento "gasto", entonces no. | db:inv-13 · ui:inv-05 |
| 4.8 (N13) | Dado un producto cuyo costo supera su precio de venta menos costos de venta, cuando se consulta el informe, entonces aparece como candidato a deterioro. | unit:inv-02 · ui:inv-07 |
| 4.9 (R23, N22) — condicional | Dado un pedido marcado "en consignación", cuando se entrega, entonces no se reconoce ingreso hasta la liquidación. Solo se construye si se confirma que hay consignación. | db:inv-09 |

**Decisiones del dueño (2026-12-09).** La fase se entrega en dos partes (4a y 4b). **No hay consignación:** el CA 4.9 no se construye. **Energía y trabajo de quien produce siguen como gasto;** el interruptor por categoría (CA 4.7) llega en la 4b. **La merma la clasifica la operadora** («normal» o «accidente»), pregunta que también llega en la 4b. Para la 4b: **la compra reemplaza el costo escrito a mano** del insumo; el aviso de bajo costo compara contra **el precio activo más bajo**; la pregunta de la merma es **obligatoria y sin nada marcado**; los indirectos se reparten con **una cifra por unidad producida por categoría**, apagada hasta que la contadora la ponga.

**Estado: entrega 4a ejecutada el 2026-12-09** (capas PEPS, costo de producción y de ventas, mermas y conteos valorizados, costo estimado y su ajuste, inventario valorizado contra los libros: CA 4.1 a 4.5 y la parte contable del 4.6). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Pruebas: `supabase/tests/inventario_valorizado.test.sql` (db:inv-01 a 11), `src/lib/costeo.test.ts` (unit:peps-01 y unit:inv-01) y `scripts/probar-ui.mjs` (ui:inv-01 a 03). Migración: `20261215090000_cont_f4_capas.sql`.

**Qué quedó en la 4a.** La operadora registra lo mismo que antes; lo nuevo lo ven la administración y la contadora.

- **Capas de costo.** Cada compra de insumos y cada producción crea una capa (`inventario_capas`) con lo que costó; lo que se produce, se vende, se daña o falta en un conteo gasta primero la capa más antigua (`inventario_consumos`). El costo se lleva en totales a 2 decimales, así una capa que se acaba queda exactamente en cero.
- **Regla que todo respeta:** cada cambio en las capas tiene un comprobante del mismo valor, de modo que la suma de las capas por cuenta es el saldo de esa cuenta de inventario en los libros.
- **Costo de producción (`PR`).** El lote vale los insumos gastados más los procesos delegables de la receta cuando los hizo otra persona. Pasa por 710505 (materia prima) y 740505 (servicios de terceros) y entra a 143005 Productos terminados.
- **Costo de ventas (`IN`).** Al entregar un pedido o vender en feria sale el costo de lo vendido a la cuenta de costo del producto (612001, 612002). Reabrir el pedido o borrar la venta lo devuelve a las mismas capas, al mismo costo.
- **Mermas y conteos (`IN`).** Merma a 612095, faltante a 539595, sobrante a 429505. El sobrante y la entrada suelta entran al último costo conocido, marcados «estimado».
- **Gastar más de lo que hay (D9).** No se bloquea: el faltante queda como «descubierto» al último costo conocido. Cuando llega la compra, cubre primero ese faltante y la diferencia entre lo estimado y lo real va sola a 612099 (`inventario_regularizaciones`). No se recalcula hacia atrás.
- **Inventario inicial.** Lo que había antes de la fecha de inicio de la contabilidad queda valorizado pero sin asiento: el informe lo muestra por cuenta para que la contadora lo incluya en su asiento de apertura (C-5).
- **Pantallas.** Informes › Inventario (inventario valorizado a una fecha, con descarga) · Contabilidad › Libros › Inventario (capas contra libros, ítems con faltante y movimientos de un ítem con su valor) · «Historial de costo» de cada insumo y producto (en su ficha, al tocarlo en Inventario y en Libros › Inventario al elegirlo; ajuste del 2026-12-09, porque en la ficha sola quedaba escondido) · «Costo real del último lote» junto al costo de receta · «A qué cuenta va cada cosa» (costo de ventas por producto y producto terminado).
- **«Contar la caja»** ya no se bloquea por pendientes que no son de caja (por ejemplo, un costo de ventas sin cuenta); el cierre de mes sigue exigiendo la cola vacía.
- **Reiniciar la práctica** rehace las capas desde el libro de movimientos y vuelve a contabilizar producciones, movimientos de inventario y ajustes de costo.

**Cambios frente al plan en la 4a (y por qué):**

| Cambio | Motivo |
|---|---|
| El costo de ventas va en **comprobante propio** (`IN`), no dentro del de la venta (matriz E4/E5: mismas cuentas, dos comprobantes). | Si al producto le falta la cuenta de costo, el ingreso y la caja se contabilizan igual; una venta de total cero también lleva su costo; la reapertura queda con su fecha real. Por confirmar con la contadora (C-3). |
| Mermas y conteos se valorizan **desde la 4a**; a la 4b solo pasa la pregunta «¿normal o accidente?». | Sin eso el inventario valorizado no cuadraría con los libros. |
| El cálculo vive **solo en la base**; `src/lib/costeo.ts` tiene tipos y textos, y las pruebas unitarias cubren el historial y el cuadre, no la fórmula. | Una sola fuente, igual que la retención. |
| No hay capa de «apertura»: el inventario inicial son las capas anteriores a la fecha de inicio y **no se contabiliza solo**. | A qué valor entra a la SAS lo decide la contadora (C-5); el asiento guiado de apertura ya existe. |
| `anular_compra` **no se redefinió**: la salida de inventario que ya generaba la valoriza el trigger, que reconoce el renglón anulado y saca primero de su propia capa. | Menos funciones tocadas; mismo resultado (db:inv-07). |
| La cuenta de ajustes de costo (612099) es una **regla fija**, editable en Contabilidad › Reglas; no hay `ajustes_contables.cuenta_ajuste_costo_id`. | Es una sola cuenta para toda la empresa: no necesita un ajuste aparte. |
| La cuenta de inventario se **fija en la capa** al crearla. | Cambiar después la cuenta de un insumo no descuadra: las capas viejas salen por la cuenta vieja (db:inv-10). |
| `registrar_produccion` pasa a `privado` con envoltorio público de la misma firma, y nadie inserta producción ni consumo de producción directo. | El lote se costea en la misma transacción. |
| Tabla `inventario_pendientes` y valorización con red de seguridad. | La operadora nunca se bloquea por un problema de costos; las pruebas exigen que la tabla quede vacía para que la red no esconda errores. |
| Una cuenta nueva provisional: 612099 Ajustes de costo de inventario. Las demás (143005, 429505, 539595, 612001, 612002, 612095, 710505, 740505) ya estaban en el catálogo. | Por confirmar con la contadora junto con el catálogo. |

**Riesgos conocidos de la 4a:**

- Un gasto de feria con categoría Insumos o Empaques debita la cuenta de inventario sin crear capa: sale como «Por revisar» en el cuadre.
- Editar (no borrar) una venta de feria ya registrada no mueve el inventario; la app no lo hace.
- Producto terminado que ya estaba en existencia sin producción registrada entra con costo cero y marcado «estimado».
- Las recetas sembradas no tienen cantidades: mientras no se completen, producir no gasta insumos y el lote queda con «costo incompleto».
- Al anular una compra ya gastada, la reversa lleva la fecha de la compra y el ajuste de costo la del día en que se anula.
- Borrar un pedido ya entregado deja el costo que ya salió: el inventario no vuelve.

**Al publicar la 4a:** aplicar la migración antes de publicar la app. No hay función que redesplegar. Después conviene tocar **«Reiniciar la práctica»** para que los comprobantes de ensayo se rehagan con costos.

**Pendiente del negocio (no bloquea):** que la contadora apruebe PEPS y el costo de ventas en comprobante aparte (C-3); cómo y a qué valor entra el inventario inicial de la SAS (C-5); la diferencia entre lo pagado por procesos delegados y lo aplicado a los lotes queda en 740505 para revisar al cierre (C-8).

**Estado: entrega 4b ejecutada el 2026-12-09** (pregunta «¿normal o accidente?» en la merma, tratamiento por categoría e indirectos, costo de referencia automático y aviso de bajo costo: CA 4.6, 4.7 y 4.8, y la decisión D8). Con esto la Fase 4 queda completa, salvo el CA 4.9, que no se construye. `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Pruebas: `supabase/tests/inventario_valorizado.test.sql` (db:inv-12 a 14), `src/lib/costeo.test.ts` (unit:inv-02) y `scripts/probar-ui.mjs` (ui:inv-04 a 07). Migración: `20261216090000_cont_f4b_costos.sql`.

**Qué quedó en la 4b.**

- **Merma normal o accidente.** Al registrar una merma, la operadora elige entre «Normal» (lo que se pierde en el día a día) y «Accidente» (algo fuera de lo común); sin elegir no guarda. En «Degustación» no se pregunta. La normal sigue a 612095; el accidente va a un gasto aparte (539599), en comprobante `IN` y al mismo costo PEPS (`movimientos_inventario.clase_merma`, hecho `merma_accidente`). Vacío cuenta como normal: así llegan los registros anteriores y los guardados sin conexión por una versión vieja de la app.
- **Costo de lo producido (indirectos).** En Contabilidad › «A qué cuenta va cada cosa», cada categoría de gasto se lleva como «Gasto del mes» o «Costo de lo producido», con una cifra en pesos por unidad producida (`categorias_finanzas.tratamiento` y `tasa_por_unidad`). Sin cifra no se reparte nada. La categoría debe apuntar a una cuenta de costos de producción (clase 7): lo pagado entra por el débito y lo repartido a los lotes sale por el crédito, de modo que el saldo de esa cuenta es la diferencia que la contadora revisa (C-8).
- **Lo que absorbió cada lote queda fijo** en `produccion_indirectos` al momento de producir: cambiar la cifra después o «Reiniciar la práctica» no altera lotes pasados.
- **Costo de referencia del insumo (D8).** El costo que usan las recetas es el de la última compra registrada y se actualiza solo al comprar; al anular una compra vuelve al de la anterior. En la ficha del insumo el campo queda de solo lectura cuando ya hay compras; se escribe a mano únicamente mientras el insumo no se haya comprado.
- **Se venden por debajo de lo que cuestan.** Contabilidad › Libros › Inventario lista los productos cuyo costo real (el de lo que hay en existencia; si no hay, el del último lote) supera el precio activo más bajo, con la regla de precio que lo causa; la ficha del producto muestra el mismo aviso. Es informativo: no genera asientos; el deterioro lo decide la contadora en el cierre (Fase 7).

**Cambios frente al plan en la 4b (y por qué):**

| Cambio | Motivo |
|---|---|
| El aviso de bajo costo sí tocó la base: función de solo lectura `precios_activos()`. | Las reglas de precio solo las lee la administración; sin esa función la contadora no vería el aviso. Exige el mismo permiso que ver costos. |
| El aviso compara contra el precio más bajo **sin descontar lo que cuesta vender** (la norma habla de precio menos costos de venta). | No hay una cifra de costos de venta por producto y no se inventa ninguna. La pantalla lo dice. |
| Los indirectos se fijan con un disparador **al insertar la producción**, no dentro de la valorización. | La valorización se rehace al reiniciar la práctica; fijarlos aparte es lo que impide que un cambio de cifra altere lotes pasados (db:inv-13). |
| Lo repartido sale de **la misma cuenta de clase 7 de la categoría**, no de una cuenta puente única. | El saldo de cada cuenta muestra por separado cuánto se pagó de más o de menos frente a lo repartido. |
| En la ficha del insumo el costo queda de **solo lectura** cuando ya hay compras, y desaparece «Usar este costo». | La compra reemplaza lo escrito a mano: dejarlo editable permitiría un valor que la siguiente compra borra sin aviso. |
| El costo de referencia toma lo que **entró al inventario** por unidad (sin el IVA descontable); el renglón «última compra» de la ficha muestra lo pagado. | Es el mismo valor con el que se crea la capa; así receta y costo real hablan de lo mismo. |
| Un lote con costo cero se muestra como «Sin costo todavía», y no entra al aviso de bajo costo. | Un «$ 0» se leía como dato cierto. |
| Una cuenta nueva provisional: 539599 Mermas por accidente. | Por confirmar con la contadora; se cambia en Contabilidad › Reglas sin tocar código. |

**Riesgos conocidos de la 4b:**

- «Procesos delegados» ya entra al lote por la receta: si esa categoría se marca como «Costo de lo producido» con cifra, se contaría dos veces.
- El costo de receta no incluye los indirectos; el costo real del lote sí. Con una cifra puesta, los dos se separan por ese valor.
- Una compra con fecha anterior a otra ya registrada no cambia el costo de referencia: manda la de fecha más reciente.
- «Degustación» se contabiliza como merma normal (612095).
- El saldo de las cuentas de clase 7 con indirectos no se lleva solo al costo de ventas: es del cierre (Fase 7).

**Al publicar la 4b:** aplicar la migración antes de publicar la app. No hay función que redesplegar. La migración rellena el costo de referencia de los insumos que ya tienen compras.

**Pendiente del negocio en la 4b (no bloquea):** que la contadora confirme el código de la cuenta de mermas por accidente (539599 es provisional); si «Degustación» debe ir a gasto de ventas en vez de merma; qué categorías van al costo de lo producido y con qué cifra por unidad (C-8).

### Fase 5 — Factura de proveedor por XML (R6-escalón 2)

**Alcance.** Cargar el XML o ZIP de la factura electrónica (`AttachedDocument` UBL 2.1); prellenar proveedor, ítems, IVA y totales; aprender la equivalencia ítem del proveedor → insumo; conservar el XML como soporte.

**Migración.** `…_cont_f5_xml.sql` (bucket `facturas`, CUFE único). **Archivos.** `src/lib/ubl.ts` y prueba con archivos de ejemplo · `src/features/compras/CargarXml.tsx` · `supabase/tests/xml.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 5.1 (R6, T-12) | Dado el XML de un proveedor, cuando se carga, entonces la compra queda prellenada y la operadora solo empareja ítems la primera vez. | unit:ubl-01 · ui:xml-01 |
| 5.2 | Dado un CUFE ya registrado, cuando se carga de nuevo, entonces se rechaza. | db:xml-01 |
| 5.3 | Dado un XML cuyos totales no cuadran con sus líneas, cuando se carga, entonces no se puede confirmar. | unit:ubl-02 |
| 5.4 (N26) | Dada una compra creada desde XML, cuando se consulta su comprobante, entonces enlaza al XML guardado. | db:xml-02 |

**Decisiones del dueño (2026-12-09).** Si la factura salió a nombre de otro, **se avisa sin bloquear**. Lo que trae el archivo (proveedor, fecha, número, valores e IVA) **queda bloqueado**: si está mal, «Quitar la factura» y se registra a mano. La factura real de ejemplo se usó solo para probar el lector; **no está en el repositorio** y las pruebas guardadas usan datos inventados.

**Estado: ejecutada el 2026-12-09** (CA 5.1 a 5.4). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Pruebas: `src/lib/ubl.test.ts` (unit:ubl-01 y 02 y los rechazos), `src/lib/factura.test.ts`, `supabase/tests/xml.test.sql` (db:xml-01 y 02) y `scripts/probar-ui.mjs` (ui:xml-01). Migración: `20261217090000_cont_f5_xml.sql`.

**Qué quedó.** En Compras hay un botón «Cargar factura». Se elige el XML o el ZIP que manda el proveedor y la compra llega llena. La primera vez se responde, por cada renglón, **qué es** (ingrediente o empaque, otro gasto o un equipo) y, si es ingrediente, **cuánto trae cada uno**; la siguiente factura de ese proveedor llega respondida. El archivo queda guardado con la compra y se abre desde la compra y desde su comprobante. Registrar a mano sigue igual y siempre está a un toque.

- **Lector** (`src/lib/ubl.ts`, se descarga solo al elegir un archivo): acepta la factura suelta (`Invoice`), envuelta (`AttachedDocument`) o en ZIP con su PDF. Rechaza con una frase llana el PDF elegido por error, notas crédito o débito, facturas de prueba, otra moneda, sin CUFE, con anticipo, ZIP sin factura o con varias, y más de 10 MB.
- **Valores.** Cada renglón vale lo facturado más sus impuestos. El IVA (esquema 01) se toma **exacto por renglón**; el impoconsumo y los demás van al costo. Descuentos y cargos globales (fletes) se reparten en proporción. Lo que viene sin costo no entra y se avisa.
- **Proveedor.** Se reconoce por su documento, con o sin dígito de verificación. Si no existe, primero se ofrecen los de nombre parecido y, si no es ninguno, se crea con lo que trae la factura. A quien ya existía se le completan el dígito de verificación y «da factura electrónica».
- **Duplicados.** El CUFE es único entre las compras registradas; si la compra se anula, la factura se puede volver a cargar. Además avisa, sin bloquear, si ya hay una compra a mano del mismo proveedor con el mismo número.

**Cambios frente al plan (y por qué):**

| Cambio | Motivo |
|---|---|
| El comprobante no tiene `soporte_path`: muestra «Ver factura (XML)» y «Ver soporte» leyéndolos de su compra (`soportes_comprobante`). | El comprobante es inmutable y el soporte puede adjuntarse después; una copia de la ruta quedaría vieja. |
| El cuadre de totales es **exacto al centavo**, sin tolerancia. | No se pudo confirmar una tolerancia en el anexo técnico de la DIAN y no se inventa ninguna. Una factura que no cuadra se registra a mano. |
| No se deduce del XML si el proveedor es responsable de IVA, declarante o del régimen SIMPLE. | Los códigos de responsabilidad no se pudieron confirmar contra el anexo técnico. Esos datos siguen saliendo del RUT y de las preguntas del proveedor. |
| Una factura con anticipo no se carga. | La fórmula del anticipo frente al total a pagar no se pudo confirmar. Se registra a mano. |
| Las equivalencias viven en una tabla propia, `proveedor_items`, y solo se escriben al registrar la compra. | Lo aprendido debe corresponder a una compra que sí quedó registrada, no a un borrador. |
| El archivo se guarda en un bucket aparte, `facturas`, con el CUFE por nombre. | Así nadie lo reemplaza ni lo borra (N28) y una misma factura no se guarda dos veces. La base comprueba que el archivo exista antes de registrar. |
| El aviso «a nombre de otro» aparece aunque el negocio no tenga NIT en Ajustes, cuando la factura salió a «consumidor final». | Es el caso de la factura real de ejemplo. Con el NIT escrito en Ajustes se compara también contra él. |

**Riesgos conocidos:**

- El lector se probó con una sola factura real (persona natural, impoconsumo, a nombre de consumidor final) y con facturas inventadas. Los proveedores tecnológicos varían en detalles: una factura que no se deje leer no bloquea, se registra a mano y conviene guardarla para ajustar el lector.
- Anular una compra **no borra lo aprendido** de sus renglones. Si se emparejó mal, se corrige con «Cambiar» en la siguiente factura.
- No se valida el CUFE contra la DIAN ni se registran los eventos de aceptación (RADIAN): sigue fuera de alcance (§11).
- Sin el NIT del negocio en Ajustes solo se avisa cuando la factura salió a «consumidor final».

**Al publicar:** aplicar la migración antes de publicar la app (crea el bucket `facturas` y sus políticas). No hay función que redesplegar.

**Queda para la fase 11:** `db:xml-03`, `ui:xml-02` y `unit:ubl-03` (lectura automática del correo). **Fuera de esta entrega:** notas crédito y débito, cargar varias facturas a la vez y deshacer lo aprendido al anular.

### Fase 6 — Impuestos e informes (R12, R13, R14)

**Alcance.** Impuesto de venta por producto con vigencia (IVA, impuesto a ultraprocesados o "sin definir"); ICA por municipio; informes mensuales de retenciones por pagar, IVA generado menos descontable e ICA.

**Migración.** `…_cont_f6_impuestos_ventas.sql`. **Archivos.** `src/lib/impuestos.ts` y prueba · `src/features/contabilidad/Impuestos.tsx` · `src/features/productos/FormularioProducto.tsx` · `supabase/tests/impuestos.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 6.1 (R12) | Dado un mes con compras retenidas, cuando se abre el informe, entonces lista retenciones por concepto y tercero y su total coincide con el saldo de las cuentas de retención. | db:imp-01 |
| 6.2 (R12) | Dado un periodo, cuando se abre el informe de IVA, entonces muestra generado, descontable y la diferencia por pagar. | db:imp-02 |
| 6.3 (R13) | Dado un producto "sin definir", cuando se le asigna un impuesto con fecha de vigencia, entonces las ventas posteriores lo liquidan y las anteriores no cambian, sin desplegar código. | db:imp-03 |
| 6.4 (R14, T-14, T-15) | Dados ingresos del periodo y la tarifa del municipio de la fábrica, cuando se abre el informe de ICA, entonces muestra base y valor por municipio, con Medellín en base cero. | db:imp-04 |
| 6.5 (T-3) | Dado un producto con impuesto a ultraprocesados configurado, cuando se vende, entonces se liquida a su cuenta. | db:imp-05 |
| 6.6 (R13) | Dado un producto vendible "sin definir", cuando quien revisa abre Contabilidad, entonces lo ve como pendiente. | ui:imp-01 |

**Decisiones del dueño (2026-12-09).** **El impuesto ya va incluido en el precio:** el cliente paga lo mismo y la contabilidad separa hacia atrás la parte del impuesto; pedidos, portal y ferias no cambian. **Se define por canal** (pedidos / ferias): se responde una vez para los dos, con la opción «Es distinto en ferias». **Entrega completa:** impuesto de venta, ICA e informe juntos.

**Estado: ejecutada el 2026-12-09** (CA 6.1 a 6.6). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Pruebas: `supabase/tests/impuestos.test.sql` (db:imp-01 a 05), `src/lib/impuestos.test.ts` (unit:imp-01 a 03) y `scripts/probar-ui.mjs` (ui:imp-01 y 02). Migración: `20261218090000_cont_f6_impuestos_ventas.sql`.

**Qué quedó.** **Nada cambia en las ventas hasta que alguien confirme la tarifa de un impuesto y diga qué productos lo llevan.** La operadora no ve nada nuevo. Ninguna tarifa quedó decidida en el código: todo llega «por confirmar».

- **Impuestos de lo que se vende** (Contabilidad › Configuración › Impuestos › «En las ventas»). Llegan sembrados sin confirmar «IVA» 19 % → 240805 e «Impuesto a ultraprocesados» 20 % → 249505; se pueden agregar otros (por ejemplo el impuesto al consumo) sin tocar código. Cada impuesto «otro» dice si **hace parte de la base del IVA**; nace sin respuesta.
- **Qué impuesto lleva cada producto.** Por producto e impuesto se responde «Sí» o «No» con la fecha desde la que rige, igual para pedidos y ferias o distinto en cada uno. Sin respuesta, el producto está «sin definir» y sus ventas se contabilizan como antes. «Sí» exige la tarifa confirmada; «No» se puede responder siempre. Un producto lleva un solo IVA: asignar otro reemplaza al anterior desde esa fecha.
- **Liquidación** (`privado.liquidar_venta`, espejo en `liquidarVenta` de `src/lib/impuestos.ts`). Con O = tarifas de los «otros», Ob = las de los que hacen parte de la base del IVA y t = la del IVA: `base = total / (1 + O + t × (1 + Ob))`. Cada impuesto se redondea al centavo y **el ingreso es lo que queda**, así el comprobante siempre cuadra. Ejemplo: 3 envueltos a $ 8.000 con IVA 19 % → 240805 $ 3.831,93 y 412001 $ 20.168,07.
- **Vigencia.** Vale la respuesta de mayor fecha que no pase de la fecha de la venta. Las ventas ya contabilizadas no cambian (la app avisa cuántas hay desde esa fecha); un pedido reabierto y vuelto a entregar se reversa tal como estaba y se liquida con la fecha nueva.
- **Lo que ya llevan productos no se edita.** Tarifa, cuenta, clase y la respuesta sobre la base del IVA quedan fijas: si la tarifa cambia, se crea otro impuesto y se asigna desde la fecha del cambio. Así el reinicio de la práctica da siempre lo mismo.
- **ICA** (parte «ICA»). Municipios sembrados sin confirmar: Restrepo (Meta) sobre los ingresos al 4 ‰ y Medellín (Antioquia) sin base. **Solo un municipio activo** puede llevar los ingresos. Quien lleva la contabilidad marca qué cuentas de ingresos entran a la base (`cuentas_contables.suma_ica`); las que estén «por definir» no suman y el informe avisa cuánto queda por fuera. **El ICA solo se informa: no genera comprobantes.**
- **Informe** (Contabilidad › Libros › «Impuestos», con descarga CSV por tarjeta). *Retenciones por pagar*: por concepto y proveedor, con base y tarifa; la compra anulada queda neta en cero; el total del periodo y el saldo salen de las cuentas de retención y lo que no viene de una compra (por ejemplo el pago de lo retenido) se muestra aparte. *IVA*: generado menos descontable (la cuenta a la que la regla de la compra manda el IVA) y el acumulado a la fecha. *Otros impuestos de la venta*. *ICA*: base y valor por municipio; **sin tarifa confirmada no muestra valor**; avisa si la empresa está en el SIMPLE.
- **Aviso** (CA 6.6). Contabilidad muestra «Hay N productos sin definir sus impuestos» con el enlace para definirlos (solo quien puede cambiar la contabilidad). Un producto está pendiente mientras le falte la respuesta de algún impuesto activo en algún canal. La ficha del producto dice qué impuestos lleva.
- **Si algo no se puede liquidar** (por ejemplo IVA más otro impuesto sin decir si hace parte de la base), la asignación se rechaza; si aun así ocurre, **la venta no se rechaza**: queda «por contabilizar» con el motivo.

**Nombres reales.** Tablas `impuestos_venta`, `producto_impuestos`, `ica_municipios`; columna `cuentas_contables.suma_ica`. RPC `guardar_impuesto_venta`, `definir_impuesto_producto`, `guardar_ica_municipio`, `marcar_cuenta_ica`, `impuestos_por_producto`, `informe_impuestos`. Reglas nuevas: `venta_pedido` y `venta_feria` · 30 · crédito · `cuenta_del_item` · `impuesto_venta`; la regla de ingreso de `venta_feria` pasó de la clave `total` a `venta`.

**Cambios frente al plan (y por qué):**

| Cambio | Motivo |
|---|---|
| El impuesto no es un campo del producto (`productos.impuesto_venta_id`) ni se edita en `FormularioProducto`: es una tabla de respuestas con fecha por producto, canal e impuesto, y se responde en Contabilidad. | Un producto puede llevar más de un impuesto (IVA y ultraprocesados), la respuesta necesita vigencia y la decide quien lleva la contabilidad, no quien crea el producto. |
| «Sin definir» no es un impuesto: es la falta de respuesta. | Así las ventas siguen igual hasta que alguien responda y el aviso sabe exactamente qué falta. |
| El impuesto va dentro del precio, no encima. | Decisión del dueño: los precios acordados y los de feria no cambian. |
| Las cuentas que entran a la base del ICA se marcan una por una. | No se decide por código de cuenta qué ingreso es gravado: «ingresos diversos» puede o no entrar. |
| El informe es una RPC con permisos propios (`ve_contabilidad`), no vistas. | Las retenciones por concepto salen de `compra_retenciones`, que solo ve quien tiene Compras; la contadora necesita el informe sin ese permiso. |

**Riesgos conocidos:**

- **Lo ya contabilizado no se re-liquida.** Si un impuesto se define con fecha pasada, las ventas de ese lapso ya asentadas quedan sin impuesto (la app avisa cuántas). En práctica lo corrige «Reiniciar la práctica»; con la contabilidad oficial habría que reversarlas una por una.
- **Redondeo por línea.** Cada línea de venta se liquida aparte y al centavo; la suma del IVA de un mes puede diferir en centavos de aplicar la tarifa al total del mes.
- **El informe da el impuesto, no los «ingresos gravados».** La base gravable por línea no se guarda; para la declaración se deduce del impuesto y la tarifa.
- **IVA descontable sin prorrateo.** Si hay ventas gravadas y no gravadas, la proporción del IVA de las compras que se puede descontar no se calcula.
- **El ICA es informativo**: no provisiona ni contabiliza; avisos y tableros, sobretasa bomberil y periodicidad no están modelados.

**Al publicar:** aplicar la migración antes de publicar la app. No hay función que redesplegar.

**Fuera de esta entrega:** base gravable por línea; prorrateo del IVA descontable; impuestos de valor fijo (solo porcentuales); re-liquidar ventas ya contabilizadas; provisión contable del ICA (fase 7); presentar declaraciones; factura electrónica propia (fase 9).

### Fase 7 — Estados financieros, cierre y activos (R18, R22)

**Alcance.** Estado de situación financiera y estado de resultados comparativos; cambios en el patrimonio y flujos de efectivo si el marco es Grupo 2; plantilla de notas con las políticas vigentes; cierre mensual y anual; depreciación; provisión de renta guiada.

**Migración.** `…_cont_f7_cierre_activos.sql`. **Archivos.** `src/lib/estados.ts` y prueba · `src/features/contabilidad/{EstadosFinancieros,Cierre,Equipos,Notas,Renglones}.tsx` · `supabase/tests/cierre.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 7.1 (R18) | Dada una fecha, cuando se genera el estado de situación financiera, entonces activo es igual a pasivo más patrimonio. | db:ef-01 |
| 7.2 (R18, N10) | Dados dos años con movimiento, cuando se generan los estados, entonces cada renglón muestra el año y el anterior; en el primer año la columna anterior va vacía con una nota. | db:ef-02 · unit:ef-01 |
| 7.3 (N24) | Dado un periodo con la cola contable vacía, cuando se cierra, entonces no admite comprobantes con fecha en él; con la cola pendiente, entonces no se deja cerrar. | db:ef-03 |
| 7.4 (R22, N20) | Dado un activo con vida útil, cuando se cierra el mes, entonces se registra su depreciación en línea recta. | db:ef-04 |
| 7.5 | Dado el cierre anual, cuando se ejecuta, entonces el resultado pasa a patrimonio y las cuentas de resultado quedan en cero. | db:ef-05 |
| 7.6 (T-19) | Dada la utilidad antes de impuestos, cuando se usa "Provisión de renta", entonces se registra con la tarifa configurada. | db:ef-06 |
| 7.7 (N1-N8, N11) | Dado `marco_contable = grupo2`, cuando se abren los estados, entonces aparecen cambios en el patrimonio y flujos de efectivo; con `grupo3`, entonces solo situación financiera, resultados y notas. | unit:ef-02 |
| 7.8 (R21, N11, N12) | Dados los estados, cuando quien revisa los exporta o imprime, entonces obtiene los archivos y la plantilla de notas con fórmula de costo, vidas útiles y marco vigentes. | ui:ef-01 |

**Decisiones del dueño (2026-12-09).** **Entrega completa** en una sola fase. **Estados del Grupo 2 incluidos:** cambios en el patrimonio y flujos de efectivo quedan hechos y solo se muestran si en Configuración se elige Grupo 2; el marco nace «por definir» (C-1). **Equipo sin vida útil:** el cierre avisa, no deprecia ese equipo y deja cerrar.

**Estado: ejecutada el 2026-12-09** (CA 7.1 a 7.8). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Pruebas: `supabase/tests/cierre.test.sql` (db:ef-01 a 06), `src/lib/estados.test.ts` (unit:ef-01 y 02) y `scripts/probar-ui.mjs` (ui:ef-01 y 02). Migración: `20261219090000_cont_f7_cierre_activos.sql`.

**Qué quedó.** **Nada cambia para la operadora ni en los libros hasta que alguien cierre un mes con equipos definidos, cierre un año o registre una provisión.** Ninguna cifra legal quedó decidida en el código: la tarifa de renta llega «por confirmar», las vidas útiles las escribe una persona y la clasificación de las cuentas en renglones es provisional y se puede cambiar.

- **Estados** (Contabilidad › Estados). Se elige el año y «hasta el mes». *Situación financiera* y *Resultados* siempre; *Cambios en el patrimonio* y *Flujos de efectivo* solo con el marco Grupo 2; *Notas*. Dos columnas: el periodo y el mismo periodo del año anterior; si el año anterior es previo al inicio de la contabilidad, la columna va vacía («—») con la nota «Primer año de la contabilidad…». «Descargar» da el CSV con las cuentas de cada renglón (las notas, en texto); «Imprimir o PDF» imprime solo el estado, con nombre y NIT, dónde firman el representante legal y el contador, y la marca «Borrador» mientras la contabilidad esté en práctica.
- **De dónde salen** (`privado.ef_periodo`, RPC `informe_estados_financieros`). Todo sale de los libros. El «Resultado del periodo» se calcula con lo contabilizado mientras el año no esté cerrado, así activo = pasivo + patrimonio siempre; el estado de resultados no cuenta el comprobante de cierre, de modo que no cambia al cerrar el año. Los flujos de efectivo van por el método indirecto: la variación de cada renglón según su actividad (operación, inversión, financiación), y siempre concilian con la variación del efectivo. La apertura (AP) cuenta como saldo inicial.
- **Renglones** (tabla `rubros_ef`; Configuración › Estados financieros). Cada cuenta va al renglón de su prefijo más largo (así sobrevive a cargar un plan de cuentas nuevo, A-1); las cajas y los bancos van siempre a efectivo; se puede asignar otro a mano (`cuentas_contables.rubro_ef_id`). Lo que no encaja cae en «Otros… (sin clasificar)» de su clase y la pantalla avisa cuántas cuentas hay así. El costo del equipo y la depreciación acumulada van en renglones separados; el saldo que quede en la clase 7 sale como «Costos de producción sin asignar».
- **Equipos** (Contabilidad › Equipos). A cada equipo se le define vida útil en meses, uso (producción o administración y ventas), valor al final de su vida y desde cuándo se desgasta; la pantalla muestra lo desgastado y lo que falta, y la pestaña avisa cuántos están por definir. «Agregar un equipo que ya tenías» registra uno sin compra en la app: no genera comprobante (su valor entra con los saldos iniciales) y admite lo ya desgastado. Un equipo con desgaste registrado no se puede anular.
- **Depreciación** (CA 7.4). Línea recta, por meses completos, al cerrar cada mes: lo que falta por depreciar entre los meses de vida que quedan (los centavos se reparten; el total es exacto). Un equipo configurado tarde o un cambio de vida útil se reparte en lo que queda, sin tocar meses cerrados. Un comprobante `DP` por mes: producción → 730510, administración → 516005, contra 159205 (reglas del hecho `depreciacion`, cambiables en la Matriz).
- **Cierre de mes** (Contabilidad › Cierre; CA 7.3). «Revisar y cerrar» muestra antes de confirmar lo pendiente por contabilizar, si el mes aún no termina, el desgaste que se va a registrar y los equipos sin vida útil. Mantiene las reglas de la fase 1 (cola vacía, meses anteriores cerrados). Reabrir (solo administración) reversa la depreciación de ese mes; si el año ya está cerrado, pide reabrir primero el año. Un mes sin movimientos solo se cierra si tiene desgaste que registrar.
- **Cierre del año** (CA 7.5), por pasos: los doce meses cerrados → provisión de renta (opcional) → cerrar. Un comprobante `CI` del 31 de diciembre deja en cero las clases 4 a 7 y lleva la diferencia a 360505 (utilidad) o 361005 (pérdida); lo que venía del año anterior en esas cuentas pasa a 370505 o 371005. Exige el año terminado, la cola vacía y los años anteriores cerrados. Reabrir el año (solo administración) reversa ese comprobante y exige que no haya nada cerrado después. Nadie más puede asentar en un mes cerrado.
- **Provisión de renta** (CA 7.6). Paso opcional del cierre: base (se propone la utilidad antes de impuestos; se puede ajustar) × tarifa → débito 540505, crédito 240405, con fecha 31 de diciembre. Solo con régimen ordinario, tarifa confirmada (Configuración › Impuestos › «Impuesto de renta», sembrada en 35 % sin confirmar) y el año sin cerrar. Se puede anular.
- **Notas** (CA 7.8). Plantilla armada con lo vigente: quién informa, marco, causación, fórmula de costo (PEPS por capas), modelo del costo y línea recta con la vida útil y el uso de cada equipo, ingresos e impuestos. Está marcada como plantilla para completar con la contadora.
- **Otros ajustes.** «Reiniciar la práctica» también borra depreciaciones, cierres y provisiones. La base del ICA no cuenta el comprobante de cierre. Los comprobantes de depreciación, cierre y provisión dicen de dónde salen y cómo se deshacen (no se reversan a mano).

**Nombres reales.** Columnas `ajustes_contables.marco_contable`, `ajustes_tributarios.tarifa_renta` y `tarifa_renta_confirmada`, `cuentas_contables.rubro_ef_id`, `activos_fijos.vida_util_meses`, `uso`, `valor_residual`, `inicio_depreciacion` y `depreciacion_inicial`. Tablas `rubros_ef`, `depreciaciones_mes`, `depreciacion_activos`, `cierres_anuales`, `provisiones_renta`. Cuentas nuevas 371005 y 540505. Tipos `DP` y `CI`; hechos `depreciacion`, `provision_renta` y `cierre_anual`. RPC `informe_estados_financieros`, `revision_cierre`, `revision_anio`, `cerrar_anio`, `reabrir_anio`, `registrar_provision_renta`, `anular_provision_renta`, `guardar_activo`, `lista_activos` (columnas nuevas), `rubros_de_cuentas`, `asignar_rubro_cuenta`. `cerrar_periodo` y `reabrir_periodo` conservan su nombre.

**Cambios frente al plan (y por qué):**

| Cambio | Motivo |
|---|---|
| La pantalla es `Equipos.tsx` (ampliada), no `Activos.tsx`; la clasificación vive en `Renglones.tsx`. | «Equipos» ya existía desde la fase 3 y es la palabra que usa el negocio. |
| El cierre de mes salió de Configuración y tiene vista propia, «Cierre». | Cerrar ya no es solo bloquear fechas: registra el desgaste y conviene revisarlo antes. |
| Las cuentas del cierre anual son reglas fijas del hecho `cierre_anual` en la Matriz. | Se cambian sin código y `proteger_cuenta_en_uso` ya las cuida; no hizo falta otra tabla de mapeo. |
| Los renglones se asignan por prefijo de cuenta, con cambio a mano opcional. | El plan de cuentas definitivo todavía no está (A-1): al cargarlo, las cuentas nuevas caen solas en su renglón. |
| `privado.asentar` acepta un mes cerrado solo cuando lo llama el cierre (`monet.asiento_de_cierre`), en vez de reabrir y volver a cerrar diciembre. | Un solo paso atómico; nadie más puede asentar en un mes cerrado. |
| No hay columna `formula_costo`: las notas dicen PEPS porque es lo único que aplica el inventario (fase 4). | Evita un parámetro que nadie podría cambiar de verdad. |
| Las tablas del cierre no tienen llave foránea a comprobantes ni a periodos. | «Reiniciar la práctica» trunca los comprobantes; el enlace es por origen, como en el resto del motor. |
| Se puede cerrar el mes en curso (la app avisa). | Así funcionaba desde la fase 1 y hay pruebas que lo usan; exigir «mes terminado» habría sido un bloqueo nuevo. |

**Riesgos conocidos:**

- **N20 queda parcial.** La depreciación de los equipos de producción se registra en 730510 y entra al resultado como «Costos de producción sin asignar»; solo entra al costo de cada producto si la contadora la configura como costo indirecto (mecanismo de la fase 4b).
- **El balance de prueba de diciembre** muestra las cuentas de resultado en cero después del cierre anual; el estado de resultados de ese año no cambia.
- **La clasificación en renglones es provisional** hasta que la contadora la revise junto con el plan de cuentas (A-1).
- **La provisión de renta es una estimación** sobre la base que escriba quien lleva la contabilidad: no hay depuración fiscal, impuesto diferido ni depreciación fiscal distinta de la contable.
- **Un mes sin movimientos y sin cerrar** no registra su depreciación ese mes: el siguiente cierre la reparte en lo que queda de vida. El cierre del año marca cerrados los doce meses.
- **Cuentas de resultado desactivadas con saldo** impiden cerrar el año hasta reactivarlas; la pantalla dice cuáles.

**Al publicar:** aplicar la migración antes de publicar la app (la migración se detiene si falta o está desactivada alguna de las cuentas 159205, 516005, 730510, 240405, 360505, 361005, 370505). No hay función que redesplegar.

**Pendiente del negocio (no bloquea):** elegir el marco (C-1); vidas útiles y valor final de cada equipo (C-6); revisar los renglones con el plan de cuentas definitivo (A-1, C-13); confirmar la tarifa de renta y el régimen (C-4, C-14); el paso automático del resultado anterior a acumulados (C-15).

**Fuera de esta entrega:** venta o baja de un equipo, deterioro y revaluación; llevar sola la depreciación de planta al costo de cada producto; depreciación fiscal e impuesto diferido; editar nombres y orden de los renglones o el texto de las notas dentro de la app; distribución de utilidades y reservas (se hacen con nota contable); provisión contable del ICA (sigue solo informado); presentar declaraciones; conciliación bancaria (fase 8).

### Fase 8 — Conciliación bancaria (R17)

**Alcance.** Importar el extracto del banco; emparejar con el mayor; clasificar lo que no cruza.

**Migración.** `…_cont_f8_conciliacion.sql`. **Archivos.** `src/lib/conciliacion.ts`, `src/lib/extracto.ts` y prueba · `src/features/contabilidad/{Conciliacion,CargarExtracto,ClasificarLinea,InformeConciliacion}.tsx` · `supabase/tests/conciliacion.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 8.1 (R17) | Dado un extracto, cuando se importa, entonces cada línea se empareja con un movimiento de igual valor y fecha cercana. | db:con-01 · unit:con-01 |
| 8.2 (R17) | Dada una consignación del banco sin movimiento en contabilidad, cuando termina el emparejamiento, entonces queda como "sin origen" y la conciliación no se puede cerrar hasta clasificarla. | db:con-02 |
| 8.3 (R17) | Dada una conciliación cerrada, cuando se consulta, entonces saldo del extracto es igual a saldo en libros más o menos partidas explicadas. | db:con-02 · unit:con-02 · ui:con-01 |

**Decisiones del dueño (2026-12-10).** **Aún no hay banco (D-4):** el importador es general; una sola vez se dice qué columna del archivo es la fecha, la descripción y el valor, y queda guardado para esa cuenta. No se inventó el formato de ningún banco. **Lo que no tiene origen se clasifica desde la conciliación:** se elige qué fue y la app crea el comprobante; las cuentas de cada motivo nacen **por confirmar**. **Cierre de mes:** avisa si el banco no está conciliado, pero deja cerrar. **Movimiento ya conciliado y cerrado:** no se corrige ni se borra hasta que la administración reabra esa conciliación (igual que un mes cerrado).

**Estado: ejecutada el 2026-12-10** (CA 8.1 a 8.3). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Pruebas: `supabase/tests/conciliacion.test.sql` (db:con-01 y 02, y lo demás de la lista de abajo), `src/lib/conciliacion.test.ts` (unit:con-01 y 02) y `scripts/probar-ui.mjs` (ui:con-01 y 02). Migración: `20261220090000_cont_f8_conciliacion.sql`.

**Qué quedó.** **Nada cambia en los libros ni para la operadora hasta que alguien cargue un extracto.** La única regla nueva para ella: un registro que ya se cruzó con el banco en una conciliación **cerrada** no se puede corregir ni borrar, y el mensaje le dice a quién pedirle que la reabra. Ninguna cuenta quedó decidida en el código: las de comisiones, 4×1000 e intereses llegan propuestas y **no se usan hasta que alguien las confirme**.

- **Dónde** (Contabilidad › Conciliación, novena pestaña). Una tarjeta por cada banco o billetera con hasta qué fecha está conciliado y sus extractos (abierta o cerrada). La caja no se concilia aquí: para eso está «Contar la caja».
- **Cargar el extracto** (`CargarExtracto.tsx`, `src/lib/extracto.ts`). Excel (`.xlsx`) o CSV/TXT descargado del banco; el archivo se lee en el dispositivo y a la base solo van sus movimientos y el nombre. La primera vez se dice el renglón de los títulos, qué columna es la fecha, la descripción y el valor (en una columna con signo, o en dos: lo que entra y lo que sale), y opcionalmente el saldo y la referencia; la app propone lo que reconoce por el título y **lo recuerda para esa cuenta** (`cuentas_tesoreria.formato_extracto`). Se confirman el periodo y los saldos inicial y final; si el archivo trae columna de saldo, se proponen. No deja cargar si saldo inicial + movimientos ≠ saldo final. `.xls` antiguo, PDF y HTML se rechazan diciendo qué hacer.
- **En cadena.** Los extractos de una cuenta van uno tras otro: el nuevo empieza después del anterior, con su saldo final como saldo inicial, y el anterior debe estar cerrado. En el primero, el saldo con que arranca el banco es una línea más («Saldo inicial del extracto») que se explica contra lo que los libros traían antes.
- **Emparejar** (CA 8.1; `privado.emparejar_pendientes`). Al cargar, cada movimiento del banco se cruza con el movimiento de los libros de esa cuenta que tenga **el mismo valor**: primero el de la misma fecha, después el más cercano dentro de la tolerancia (3 días, parámetro `ajustes_contables.dias_conciliacion`, editable en Configuración › Caja y bancos). Un comprobante anulado y su reversa no se cruzan. «Volver a emparejar» repite el cruce sin tocar lo hecho a mano.
- **Lo que no cruza** queda «Sin origen» (CA 8.2) y se explica con «Explicar» (`ClasificarLinea.tsx`):
  - *Ya está registrado*: se marcan uno o varios movimientos de los libros (por ejemplo, un abono del banco que son dos ventas).
  - *No está registrado*: se elige qué fue y la app lo registra con la fecha del banco y lo deja emparejado — gasto o comisión del banco, impuesto 4×1000, intereses, consignación de la caja, retiro para la caja, pago de un cliente (elige el pedido con saldo; baja lo que debe) u otro (se elige la cuenta y, si aplica, el tercero). Se puede explicar una parte y luego el resto (una consignación que llega neta de comisión). Si el mes de la fecha del banco ya está cerrado, se usa una fecha del mes abierto y la diferencia queda como partida del informe.
  - Un pago a un proveedor o un gasto con categoría se registran en su pantalla (Compras, Finanzas) con la fecha del banco y luego aparecen en «Ya está registrado».
  - «Deshacer» suelta lo emparejado y borra lo que se registró desde ahí.
- **Cerrar** (CA 8.2 y 8.3). Solo con todos los movimientos del banco explicados y si cuadra: *saldo del extracto = saldo en libros al corte − lo registrado que el banco aún no trae + lo que el banco ya trae y se registró después del corte*. Al cerrar se guarda esa foto (`extractos_bancarios.resumen`): es el informe, que se descarga en CSV o se imprime con espacio para «Elaboró» y «Revisó». Reabrir es solo de la administración y solo la última de la cuenta; un extracto abierto se puede eliminar para cargarlo de nuevo.
- **Correcciones** (`privado.exigir_periodo_abierto`, disparador `zz_conciliacion`). Con la conciliación abierta, corregir o borrar un registro emparejado lo suelta y el movimiento del banco vuelve a «Sin origen». Con la conciliación cerrada, se rechaza con un mensaje que dice qué extracto es y a quién pedirle que lo reabra.
- **Cierre de mes.** «Revisar y cerrar» avisa qué bancos con movimientos no tienen una conciliación cerrada hasta el fin de ese mes, con enlace a Conciliación; deja cerrar.
- **Otros ajustes.** La Matriz muestra «Por confirmar» en las reglas provisionales, con «Confirmar esta cuenta». Los comprobantes `NB` dicen de dónde salen y cómo se deshacen. «Reiniciar la práctica» borra las conciliaciones. La cuenta contable de un banco que ya tiene extractos no se puede cambiar.

**Nombres reales.** Columnas `cuentas_tesoreria.formato_extracto`, `ajustes_contables.dias_conciliacion` y `reglas_contables.por_confirmar`. Tablas `extractos_bancarios`, `extracto_lineas`, `extracto_clasificaciones` y `conciliacion_partidas`. Tipo `NB` (nota bancaria); hechos `gasto_bancario`, `gmf`, `rendimiento_bancario` y `otro_bancario`. RPC `importar_extracto`, `emparejar_extracto`, `emparejar_linea`, `clasificar_linea`, `deshacer_linea`, `cerrar_conciliacion`, `reabrir_conciliacion`, `eliminar_extracto`, `conciliacion` y `pedidos_por_cobrar`. `revision_cierre` devuelve además `bancos_sin_conciliar`.

**Además de los CA, las pruebas de base cubren:** un motivo por confirmar se rechaza; el pago de un cliente baja el saldo del pedido; explicar por partes; deshacer; primer extracto, continuidad y saldo inicial que no coincide; importación repetida (no duplica) y saldos que no cuadran; mes cerrado y fecha alterna; corregir un registro emparejado con la conciliación abierta (se suelta) y cerrada (se rechaza; al reabrir se permite); permisos (la contadora lee, la operadora no ve nada, reabrir es de la administración); el aviso en el cierre de mes; el reinicio.

**Cambios frente al plan (y por qué):**

| Cambio | Motivo |
|---|---|
| El lector de archivos quedó aparte (`src/lib/extracto.ts`) y se descarga solo al cargar un extracto. | Leer Excel pesa; así no se le cobra a quien nunca concilia. |
| No hay un formato por banco: se mapea una vez y se guarda por cuenta. | Todavía no hay banco (D-4); el mapeo sirve para cualquiera que entregue Excel o CSV. |
| El enlace entre banco y libros es una tabla propia (`conciliacion_partidas`), no una columna en las líneas del extracto. | Una línea del banco puede explicarse con varios movimientos de los libros, y por partes. |
| Hay cuatro tablas, sin llave foránea a comprobantes. | «Reiniciar la práctica» trunca los comprobantes; el enlace es por identificador, como en el cierre. |
| Lo registrado desde la conciliación usa un tipo de comprobante propio (`NB`) y hechos en la Matriz. | Las cuentas se cambian sin código y cada comprobante dice de dónde salió. |
| La conciliación no bloquea el cierre de mes. | Decisión del dueño: avisar, no bloquear. |

**Riesgos conocidos:**

- **El emparejamiento automático es por valor y fecha, no por referencia.** Dos movimientos del mismo valor en días cercanos pueden quedar cruzados al revés; no cambia ningún saldo y se corrige con «Deshacer».
- **Las ventas de feria entran al banco una por una** en los libros; si el banco trae un solo abono por día, hay que marcarlas a mano.
- **Cada banco exporta distinto.** El lector se probó con archivos inventados (CSV con `;`, `,` o tabulador, comillas, Windows-1252, y `.xlsx`); el primer extracto real puede pedir un ajuste.
- **Al reiniciar la práctica** se borran las conciliaciones y también los gastos bancarios, 4×1000 e intereses creados desde ellas (como las notas hechas a mano). Las consignaciones y los pagos de clientes se conservan.

**Al publicar:** aplicar la migración antes de publicar la app (se detiene si falta o está desactivada alguna de las cuentas 530505 o 429505). No hay función que redesplegar.

**Pendiente del negocio (no bloquea):** elegir el banco (D-4); confirmar las cuentas de comisiones, 4×1000 e intereses (C-17); el tratamiento del 4×1000 (C-18); cada cuánto se concilia y quién firma (C-19).

**Fuera de esta entrega:** crear desde la conciliación un pago a proveedor o un gasto con categoría; varios pedidos en una sola clasificación; una línea de los libros contra varias del banco; emparejar solo el total de un día de feria; archivos `.xls` antiguo, PDF u OFX; guardar el archivo original; corregir un extracto ya cargado (se elimina y se carga de nuevo); reglas automáticas por el texto de la descripción; conciliar la caja.

### Fase 9 — Integración con InstaPOS (R19, R9)

**Alcance.** Al entregar un pedido o sincronizar una venta de feria, Monet pide a InstaPOS la factura o el POS electrónico y guarda número, CUFE y enlaces; al confirmar una compra a un no obligado a facturar, pide el documento soporte. Todo asíncrono y con reintento. Controles "ventas sin factura" y "facturas sin venta".

**Prerrequisitos en `NAIJULU/quick-fe`** (repositorio aparte). **Hechos el 2026-12-10 en seis pull requests en pila; el primero ya se fusionó y los demás siguen pendientes de revisión, fusión y despliegue por el equipo de InstaPOS** (D-3). El lado de Monet se construyó antes, contra el contrato y con InstaPOS simulado, y queda apagado: se enciende cuando estén al menos en el ambiente de pruebas.

| PR | Qué deja listo | Antes de desplegar |
|---|---|---|
| [NAIJULU/quick-fe#141](https://github.com/NAIJULU/quick-fe/pull/141) | Base de pruebas que fotografía la API actual (**fusionado el 2026-12-10**) | — |
| [NAIJULU/quick-fe#142](https://github.com/NAIJULU/quick-fe/pull/142) | La API ya no devuelve `password`, `authorization_token` ni `users.key` | **Rotar** esas credenciales: hay que darlas por expuestas |
| [NAIJULU/quick-fe#143](https://github.com/NAIJULU/quick-fe/pull/143) | Cliente, producto e insumo se buscan dentro de la cuenta; valor por línea del documento soporte | Correr las consultas de impacto del PR |
| [NAIJULU/quick-fe#144](https://github.com/NAIJULU/quick-fe/pull/144) | Numeración con candado; se confirma antes de enviar; el reintento envía cada documento por su tipo | Revisar los documentos soporte y notas crédito fallidos: empezarán a emitirse |
| [NAIJULU/quick-fe#146](https://github.com/NAIJULU/quick-fe/pull/146) | Impuestos por línea, crédito, datos fiscales del cliente y tipo de fallo (apagados) | Migración; llenar los ids del proveedor para crédito, responsabilidades y régimen |
| [NAIJULU/quick-fe#148](https://github.com/NAIJULU/quick-fe/pull/148) | API nueva `/api/v2/documents` con `source_id` | — |

**Contrato que usará Monet (`POST /api/v2/documents`).** `type` (`pos`, `electronic-invoice`, `support-document`) · `source_id` obligatorio: un documento por `source_id` y cuenta · `customer` (tipo y número de documento, nombre; opcionales correo, teléfono, dirección, municipio, responsabilidad y régimen; se omite en POS a consumidor final) · `items[]` con `description`, `quantity`, `unit_price` **con impuesto incluido** y a lo sumo un `tax` (`code` + `percentage`, que debe existir en el catálogo de InstaPOS) · `payment` (`cash`, o `credit` con `due_date`; medios de pago por nombre, que deben sumar el total).

| Respuesta | Qué hace Monet |
|---|---|
| 201 aceptado · 200 ya estaba aceptado | Guarda número, CUFE y QR; la venta o la compra deja de estar marcada |
| 202 guardado sin confirmar | Documento «pendiente»; InstaPOS lo reintenta cada hora; Monet consulta con `GET /api/v2/documents?source_id=` |
| 422 `rejected` (con los errores) | Muestra el motivo; al corregir y reenviar con el mismo `source_id`, InstaPOS reemplaza el documento, no lo duplica |
| 422 `validation_failed` | Falta un dato o un catálogo: se corrige en Monet antes de reintentar |
| 409 | Otro contenido para ese `source_id`, o petición en curso: consultar el estado, no reenviar |

InstaPOS siempre envía estos documentos a la DIAN (su modo «ágil» no aplica) y limita las peticiones por llave. Una petición puede tardar más de un minuto si espera turno: la función de Monet usa un tiempo de espera amplio y, si se agota, consulta por `source_id`.

**Lo que Monet debe añadir en esta fase** (no lo resuelve InstaPOS): elegir consumidor final o cliente identificado; forma de pago y vencimiento de la venta; el tope del POS electrónico en UVT (CA 9.5, como parámetro); código de municipio del cliente; correspondencia entre los impuestos de venta y los medios de pago de Monet y los catálogos de InstaPOS. Quedan fuera del contrato: notas crédito, descuentos, dos impuestos en un mismo ítem y retenciones en el documento soporte.

**Migración.** `…_cont_f9_documentos_electronicos.sql`. **Archivos.** `supabase/functions/facturar/index.ts` · `src/lib/facturacion.ts` y prueba · `src/features/pedidos/DetallePedido.tsx` · `src/features/compras/DetalleCompra.tsx` · `src/features/contabilidad/PorContabilizar.tsx` · `supabase/tests/facturacion.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 9.1 (R19) | Dada una venta entregada, cuando se procesa, entonces hay una sola solicitud a InstaPOS aunque se reintente, y el CUFE queda enlazado al comprobante. | db:fe-01 · unit:fe-01 |
| 9.2 (R19) | Dado InstaPOS o la DIAN sin respuesta, cuando se entrega el pedido, entonces la venta queda guardada y contabilizada y el documento queda "pendiente" con reintento. | ui:fe-01 |
| 9.3 (R19) | Dado un periodo, cuando se consulta el control, entonces lista ventas sin factura y facturas sin venta; y el cierre exige ambas en cero. | db:fe-02 |
| 9.4 (R9, T-9) | Dada una compra con documento soporte, cuando se confirma, entonces se solicita a InstaPOS y se guarda el CUDS; mientras falte, la compra sigue marcada. | db:fe-03 |
| 9.5 (T-12) | Dado un cobro de feria, cuando supera el tope configurado en UVT, entonces se pide factura; si no, POS electrónico. | unit:fe-02 |

**Decisiones del dueño (2026-12-10).** **A nombre de quién va:** al entregar un pedido se elige el cliente o consumidor final. **Documento soporte:** se pide con un botón y lo pide quien lleva la contabilidad (no sale solo al registrar la compra). **Venta sin cobrar del todo:** factura a crédito; el plazo es el del cliente o, si no tiene, el general de Configuración. Los números los pone el dueño: ninguno viene sembrado.

**Estado: ejecutada el 2026-12-10, apagada en producción** (CA 9.1 a 9.5). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Pruebas: `supabase/tests/facturacion.test.sql` (db:fe-01 a 03), `src/lib/facturacion.test.ts` (unit:fe-01 y 02), `src/lib/estados.test.ts` (unit:fe-02, bloqueos del cierre) y `scripts/probar-ui.mjs` (ui:fe-01 y 02). Migración: `20261221090000_cont_f9_documentos_electronicos.sql`. Función: `supabase/functions/facturar/`. Las solicitudes que arma Monet se pasaron por la validación real de la rama `claude/instapos-6-api-v2` corriendo en local (201, repetidas 200, y se encuentran por `source_id`); **nada se probó contra InstaPOS real ni la DIAN**.

**Qué quedó.** **Mientras siga apagada (`ajustes_facturacion.activa = false`), nada cambia para nadie:** no nace ningún documento, el diálogo de entrega no pregunta nada y el cierre de mes no exige nada nuevo. Encendida:

- **Entregar un pedido** (`CambioEstado.tsx`). Con la facturación encendida y una fecha de entrega desde «Facturar las ventas desde», el diálogo pregunta «¿A nombre de quién va la factura?» (el cliente o Consumidor final). La entrega guarda, descuenta y contabiliza como siempre; además nace el documento «por solicitar» (disparador en `pedidos`, con captura de errores: si algo falla, la entrega no se frena). Reabrir el pedido descarta lo que no se haya enviado. En el detalle, la tarjeta «Factura» (`TarjetaFactura.tsx`) dice a nombre de quién va, su estado y su número, y permite cambiar el destinatario mientras no se haya emitido.
- **Cobro de feria.** Cada cobro (`grupo`) es un documento; la venta manda cuántos renglones tiene (`evento_ventas.renglones_grupo`) y el documento espera a que lleguen todos. El detalle del evento lista sus documentos (`DocumentosEvento.tsx`).
- **Qué se pide** (`tipoDocumentoVenta`, CA 9.5). Cliente → factura electrónica; consumidor final → POS electrónico, o factura si el total supera el tope en UVT (con la UVT del año de la venta confirmada). Cobrado completo → contado con los medios registrados; si no → crédito, con vencimiento al plazo del cliente o al general.
- **Compra** (`DetalleCompra.tsx`, CA 9.4). En el aviso «Falta el documento soporte», quien edita la contabilidad toca «Pedir documento soporte»; si la compra no está pagada del todo, pide hasta cuándo se paga. Al aceptarse guarda el CUDS y quita el aviso; mientras falte, sigue marcada. «Ya se hizo el documento soporte» se conserva para los que se hagan por fuera.
- **Envío** (`supabase/functions/facturar/`, CA 9.1). La función toma un documento con candado (3 minutos), arma la solicitud, la **congela** y la envía con `source_id` = `client_uuid`. Un reintento manda exactamente lo mismo o consulta por `source_id`: nunca dos documentos. Hasta 5 por llamada, en serie; espera 90 s al enviar y 20 s al consultar; si se agota, consulta.
- **Reintento** (`useReintentoDeFacturas`, CA 9.2). Sin tareas en el servidor: la app del personal llama a `facturar` al entregar, al abrir y mientras haya documentos a los que les toque, con espera creciente (1, 2, 4… hasta 60 minutos). Más «Volver a intentar».
- **Estados que ve la operadora** (`EstadoDocumento.tsx`): «Factura lista · N.º…», «Factura en camino», «Falta un dato para la factura: …» (con enlace para completarlo), «La DIAN la rechazó: …» (con los errores) y «… anulada con la nota …». Inicio muestra una tarjeta solo si hay rechazados o con datos por completar.
- **Por contabilizar › Documentos electrónicos** (`DocumentosElectronicos.tsx`, CA 9.3): ventas sin factura, facturas sin venta y documentos soporte abiertos, con «Pedir la factura» (ventas entregadas antes de encender, una por una) y «Ya se anuló con una nota» (la nota crédito se hace en InstaPOS y aquí se anota su número).
- **Cierre de mes** (CA 9.3). «Revisar y cerrar» no deja cerrar un mes con ventas sin factura o con documentos aceptados sin su venta o su compra.
- **Comprobantes.** El detalle de un comprobante de venta o compra muestra el número y el CUFE, CUDE o CUDS de su documento (`documento_de_comprobante`).
- **Configuración › Facturación electrónica** (`Facturacion.tsx`, solo la administración cambia). Encender o apagar, «Facturar las ventas desde», tope del POS en UVT, plazo general, medio de pago de las ventas a crédito, y cómo se llama en InstaPOS cada tipo de documento, impuesto de venta y medio de pago. No enciende sin lo mínimo. «Probar la conexión con InstaPOS». Los clientes tienen «Días de plazo para pagar» y los terceros «Código del municipio», visibles solo con la facturación encendida.

**Nombres reales.** Tablas `ajustes_facturacion` y `documentos_electronicos` (no se borra al reiniciar la práctica; sin llaves foráneas al origen). Columnas `pedidos.facturar_a`, `clientes.plazo_dias`, `terceros.municipio_codigo`, `impuestos_venta.codigo_instapos`, `metodos_pago.nombre_instapos` y `evento_ventas.renglones_grupo`. RPC `elegir_destinatario_factura`, `pedir_documento_soporte`, `pedir_factura_venta`, `reintentar_documento`, `marcar_documento_anulado`, `guardar_ajustes_facturacion`, `control_facturacion` y `documento_de_comprobante`; solo para `service_role`: `facturacion_tomar`, `facturacion_datos` y `facturacion_guardar`. `revision_cierre` devuelve además `ventas_sin_factura` y `facturas_sin_venta`. Lógica pura en `supabase/functions/facturar/nucleo.ts` (`armarSolicitud`, `interpretarRespuesta`, `procesarDocumento`), reexportada por `src/lib/facturacion.ts`: una sola fuente para la función, la app, el simulador y las pruebas.

**Cambios frente al plan (y por qué):**

| Cambio | Motivo |
|---|---|
| `pedir_factura_venta`: las ventas entregadas antes de encender se piden una por una desde Documentos electrónicos. | Si «desde» queda antes del día en que se enciende, esas ventas quedaban sin factura y sin forma de pedirla. Nunca se piden solas. |
| El reintento lo hace la app del personal, no el servidor. | No hay `pg_cron` en el proyecto; queda como mejora (ver «Fuera de esta entrega»). |
| La lógica va en `nucleo.ts`, sin nada de Deno. | La función, la app y el simulador de pruebas corren el mismo código. |
| La etiqueta del código cambia por documento: CUFE (factura), CUDE (POS), CUDS (documento soporte). | Es el nombre que usa la DIAN para cada uno. |
| El campo de plazo del cliente y el de municipio del tercero solo aparecen con la facturación encendida. | Mientras esté apagada nadie ve campos que no sirven. |

**Riesgos conocidos:**

- **No se probó con InstaPOS real ni con la DIAN.** El contrato se validó contra la rama de InstaPOS en local; la primera prueba real va en su ambiente de pruebas.
- **El reintento depende de que alguien del personal tenga la app abierta.** Si nadie la abre, los documentos esperan (la venta ya está guardada y contabilizada).
- **La revisión de tipos de la función con Deno no se corrió** (el entorno no lo permitió). `nucleo.ts` sí pasa `tsc` con la app; `index.ts` se revisó a mano.
- **El simulador de interfaz solo cubre pedidos.** Feria y documento soporte están cubiertos por las pruebas de base y las unitarias.
- **Notas crédito:** se hacen en InstaPOS y en Monet solo se anota el número; si no se anota, el documento sigue vivo.

**Al publicar:** aplicar la migración antes de publicar la app y desplegar la función `facturar` (sin secretos de InstaPOS: responde «no configurada» y no toca nada).

**Para encender (no lo hace esta entrega):**

1. El equipo de InstaPOS fusiona y despliega los PR de la tabla de arriba, primero en su ambiente de pruebas; **rota** las credenciales expuestas (#142).
2. El dueño pone en Supabase › Edge Functions › Secrets `INSTAPOS_URL` (la del ambiente de pruebas primero) e `INSTAPOS_KEY`. Nunca en el chat ni en la base.
3. En Configuración › Impuestos, confirmar la UVT del año.
4. En Configuración › Facturación electrónica: «Probar la conexión con InstaPOS»; llenar fecha «desde», tope en UVT, plazo general, medio de pago de crédito y las correspondencias (tipos de documento, impuestos y medios de pago) con los nombres exactos de InstaPOS; encender.
5. Probar en el ambiente de pruebas: un pedido a cliente, uno a consumidor final, un cobro de feria y un documento soporte. Luego cambiar `INSTAPOS_URL` a producción.
6. Completar documento y municipio de los clientes que piden factura.

**Fuera de esta entrega:** notas crédito y de ajuste desde Monet; descuentos; dos impuestos en un ítem; retenciones en el documento soporte; responsabilidad y régimen fiscal del cliente; enviar el PDF al cliente desde Monet; reintento programado en el servidor.

### Fase 10 — Exógena y paquete por negocio (R20, R24)

**Alcance.** Base de exógena por tercero y concepto (formatos 1001, 1003, 1005, 1006, 1007, 1008, 1009, 1010) en archivos para revisar; lista de terceros con datos incompletos. Semillas por tipo de negocio y guía de alta.

**Migración.** `…_cont_f10_exogena.sql`. **Archivos.** `src/lib/exogena.ts` y prueba · `src/features/contabilidad/Exogena.tsx` · `supabase/semillas/heladeria/` · `docs/NUEVO-NEGOCIO.md` · `supabase/tests/exogena.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 10.1 (R20, T-17) | Dado un año, cuando se exporta la base del formato 1001, entonces trae por tercero identificación, nombre, dirección, pagos, IVA llevado al costo y retención, y sus totales cruzan con el mayor. | db:exo-01 |
| 10.2 (R20) | Dados terceros sin dirección o documento, cuando se abre la pantalla, entonces se listan para completar. | unit:exo-01 |
| 10.3 (R24) | Dada una base vacía, cuando se aplican las migraciones con una semilla de otro negocio, entonces la app opera con su catálogo, matriz e impuestos sin cambiar código. | db:gen-01 |

La fase se partió en dos entregas: **10a, exógena** (CA 10.1 y 10.2) y **10b, paquete por negocio** (CA 10.3).

**Estado 10a: ejecutada el 2026-12-10** (CA 10.1 y 10.2). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde. Pruebas: `supabase/tests/exogena.test.sql` (db:exo-01 y 02, estructura y configuración), `src/lib/exogena.test.ts` (unit:exo-01 y 02) y `scripts/probar-ui.mjs` (ui:exo-01). Migración: `20261222090000_cont_f10_exogena.sql`.

**Decisiones del dueño (2026-12-10).** Primero la exógena. En Ingresos y gastos hay un campo **opcional** «¿A quién se le pagó?»; lo que quede vacío sale «sin identificar» para completarlo. La app entrega un CSV por formato (para Excel y el prevalidador de la DIAN); **no genera XML ni presenta nada**.

**Qué quedó.** Para la operadora cambia una sola cosa: el campo opcional en los gastos (elige entre los proveedores, sin ver la tabla de terceros). Todo lo demás es de Contabilidad.

- **De dónde sale** (`privado.exogena_lineas`). Del mayor, no de los formularios: cada línea de un comprobante vigente del año (sin el cierre anual) se le asigna a un tercero — el de la línea; si no tiene, el único tercero del comprobante; si no, el del registro que lo originó (compra, pago de compra, pedido → cliente, gasto → «¿A quién se le pagó?»). Las ventas de feria van como consumidor final; lo demás sin tercero queda «sin identificar». Como las reversas restan, una compra anulada suma cero.
- **Formatos** (`privado.exogena_base` y `privado.exogena`). 1001, 1003, 1005, 1006 y 1007 suman el movimiento del año; 1008, 1009 y 1010 toman el saldo al 31 de diciembre. En el 1001 solo cuentan las compras, los gastos y las notas con tercero; lo demás (producción, ajustes, depreciación) va a «otros movimientos». Columnas del 1001: pago deducible, no deducible, IVA llevado al costo (compras con IVA no descontable), retención practicada y asumida (van al concepto del pago mayor del comprobante). El 1010 calcula el porcentaje de cada socio.
- **Cuantías menores.** Por formato, quien en el año no llega al tope (en UVT, con la UVT del año **confirmada**) se suma en una fila con el documento y nombre configurados; quien tuvo retención se reporta siempre. Sin UVT confirmada no se suma nadie y la pantalla lo avisa.
- **Cruce con el mayor** (CA 10.1). Por cuenta: reportado + sin identificar + otros = movimiento del mayor.
- **Pantalla** (Contabilidad › Libros › Exógena, `Exogena.tsx`). Año y formato, tabla, «Descargar formato» y «Descargar todos» (un .zip con los ocho CSV), avisos de lo que falta confirmar, «Sin identificar» con «Asignar a…» para los gastos (no cambia los libros; vale con el mes cerrado), cruce y **terceros con datos incompletos** (CA 10.2: documento, DV de un NIT y que coincida, si es persona o empresa, apellidos y nombre de una persona natural, dirección, código de municipio y país) con «Completar datos».
- **Configuración › Exógena** (`ConfigExogena.tsx`). Códigos DIAN de cada tipo de documento y de Colombia; por formato, tope y fila de cuantías menores; conceptos; a qué concepto y columna va cada cuenta. Todo con «Confirmar».
- **Terceros.** Apellidos y nombres por partes (si es persona) y código de país; el código del municipio se pide siempre (antes solo con la facturación encendida).

**Lo sembrado, por confirmar.** Fuente: Resolución DIAN 227 de 2025, arts. 1.3.5.1.1 a 1.3.5.7.1. Formatos con su tope (1001: 3 UVT; 1008 y 1009: 12 UVT), fila de cuantías menores (tipo 43, número 222222222) y los conceptos que puede usar este negocio. La asignación de cuentas se propone por prefijo PUC sobre el catálogo actual.

**No encontrado en la norma (queda vacío, se llena en Configuración):** la lista completa de columnas de cada formato (está en las especificaciones técnicas de la DIAN de cada año; los encabezados del CSV usan los nombres del artículo y hay que revisarlos), los códigos de tipo de documento (salvo el 43), el código de país y las tablas de departamentos y municipios.

**Nombres reales.** Columnas `terceros.primer_apellido`, `segundo_apellido`, `primer_nombre`, `otros_nombres`, `pais_codigo` y `movimientos_financieros.tercero_id`. Tablas `ajustes_exogena`, `exogena_formatos`, `exogena_conceptos` y `exogena_cuentas` (solo lectura para quien ve la contabilidad). RPC `exogena`, `exogena_terceros`, `guardar_exogena_config`, `asignar_tercero_gasto` y `proveedores_para_gasto`.

**Cambios frente al plan (y por qué):**

| Cambio | Motivo |
|---|---|
| El 10.2 se prueba también en base (lista de terceros del año) y en interfaz. | Lo que falta lo decide la app (`faltantesExogena`); la base solo trae a quién revisar. |
| Columnas `no_deducible`, `retencion` y `asumida` por cuenta en el 1001. | La resolución pide esas columnas; así se configuran sin código. |
| Tope de cuantías en UVT y no en pesos. | Así lo dice la norma; cambia solo con la UVT del año. |
| La retención que nos practican (1003) sale sin la base. | Ningún flujo registra hoy la base de esas retenciones; la cuenta 1355 está vacía. |

**Riesgos conocidos:** el IVA llevado al costo también está dentro del pago deducible (la contadora decide si lo separa); un comprobante con dos terceros sin tercero en la línea queda «sin identificar»; los ingresos de pedidos sin tercero del cliente quedan «sin identificar».

**Para presentar la exógena de 2027 (en 2028):** confirmar la UVT de 2027; en Configuración › Exógena llenar los códigos y confirmar formatos, conceptos y cuentas contra la especificación técnica del año; completar los terceros de la lista; asignar lo sin identificar; descargar y pasar por el prevalidador.

**Estado 10b: ejecutada el 2026-12-10** (CA 10.3). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` (con una segunda base para la panadería) y `npm run test:ui` en verde. Pruebas: `supabase/tests/negocio.test.sql` (db:gen-01 y 02), el bloque «Fase 10b» de `supabase/tests/exogena.test.sql`, `src/lib/marca.test.ts` (unit:gen-01) y `scripts/probar-ui.mjs` (ui:gen-01). Migración: `20261223090000_cont_f10b_negocio.sql`. Guía: `docs/NUEVO-NEGOCIO.md`.

**Decisiones del dueño (2026-12-10).** Se generalizan el nombre y las categorías; la palabra «helado» se queda y la guía la anota como límite. La prueba usa una panadería inventada, que es también la plantilla.

**Qué quedó.**

- **Semillas.** Las migraciones siguen sembrando a Monet (no se tocan las ya aplicadas). Un negocio nuevo corre después `scripts/sembrar-negocio.sh`, que en una transacción aplica `supabase/semillas/heladeria/quitar.sql` (quita productos, insumos, clientes, precios, categorías, ICA y las cuentas de los helados) y la semilla del negocio (`supabase/semillas/panaderia-ejemplo/semilla.sql` es la plantilla, con datos inventados y su impuesto e ICA sin confirmar). `quitar.sql` se niega si la base ya tiene movimientos.
- **Migración.** `ajustes_negocio.categoria_procesos_id` (en Monet apunta a «Procesos delegados») y `privado.proponer_cuentas_exogena()`, la propuesta de la 10a convertida en función para correrla sobre el catálogo nuevo.
- **Pantalla.** El nombre y el lema salen de `VITE_NEGOCIO_NOMBRE` y `VITE_NEGOCIO_LEMA` (`src/lib/marca.ts`), con «Monet» por defecto: logo, título, manifiesto, mensajes, portal, resumen del pedido y nombres de los CSV. Las categorías ya no se buscan por nombre: el pago de un pedido abre con la de `uso = cobro_pedido`, el de los procesos hechos por fuera con la del ajuste, y las ventas de feria muestran el nombre de la de `uso = venta_feria`.

**Cambios frente al plan (y por qué):**

| Cambio | Motivo |
|---|---|
| La categoría de procesos por fuera es un ajuste (`ajustes_negocio.categoria_procesos_id`) y no un `uso` nuevo. | Las compras solo aceptan gastos de categorías con `uso = libre`; un uso nuevo habría sacado «Procesos delegados» de las compras de Monet. |
| La semilla de ejemplo no trae tarifas de retención propias. | Las que siembran las migraciones son generales y llegan por confirmar; no hace falta inventar otras. |
| La marca vive en `marca-base.ts` (puro) y `marca.ts`. | `vite.config.ts` corre en Node y necesita la parte sin `import.meta.env`. |

**Límites conocidos:** el vocabulario y la base de costo «por helado», los canales fijos (mayorista y feria), el ahorro de $800 en `src/lib/negocio.ts`, el manual, los iconos y las claves de almacenamiento local siguen siendo de Monet.

### Fase 11 — Lectura automática del correo (R6-escalón 3)

**Alcance.** Buzón dedicado al que se reenvía el correo del RUT; una función recibe el adjunto, lo valida con `src/lib/ubl.ts` y deja la compra en borrador para que la operadora solo confirme.

**Migración.** `…_cont_f11_correo.sql`. **Archivos.** `supabase/functions/recibir-factura/index.ts` · `src/features/compras/Compras.tsx` (bandeja "Por confirmar") · `supabase/tests/xml.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 11.1 (R6) | Dado un correo con un `AttachedDocument` dirigido al NIT de la empresa, cuando llega, entonces aparece una compra en borrador con sus datos. | unit:ubl-03 · ui:xml-02 |
| 11.2 (R6) | Dado un adjunto con CUFE repetido o dirigido a otro NIT, cuando llega, entonces no crea compra y queda listado como rechazado. | db:xml-03 |

**Estado: ejecutada el 2026-12-10** (CA 11.1 y 11.2). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db`, `npm run test:ui` y `deno check` de la función en verde. Pruebas: `src/lib/correo.test.ts` (unit:ubl-03), `supabase/tests/xml.test.sql` (db:xml-03) y `scripts/probar-ui.mjs` (ui:xml-02). Migración: `20261224090000_cont_f11_correo.sql`. Función: `supabase/functions/recibir-factura/`.

**Decisiones del dueño (2026-12-10).** El buzón es Resend, en el subdominio que ya se usaba para enviar correos. Las facturas llegan por reenvío automático desde el correo del RUT.

**Qué quedó.**

- **Buzón y función.** Resend avisa (webhook `email.received`, firmado) a `recibir-factura`, que pide el correo y sus adjuntos con la llave de Resend, lee cada XML o ZIP con el mismo lector de la app (ahora en `supabase/functions/_compartido/ubl.ts`, reexportado por `src/lib/ubl.ts`) y deja una fila por factura en la bandeja. Las llaves (`RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`) las pone la dueña como secretos de la función; sin ellas no hace nada.
- **Bandeja (`facturas_recibidas`).** La base decide el estado: por confirmar (a nombre del NIT de Ajustes, sin registrar ni repetida), rechazada con su motivo (ya registrada, ya en la bandeja, a nombre de otro NIT, consumidor final, ilegible) u otro correo (sin factura: se guardan remitente, asunto y primeras líneas, para el código de Gmail). Un aviso repetido no duplica. Al registrar la compra con ese CUFE, un disparador la marca registrada y la enlaza.
- **Pantalla.** Compras tiene «Por confirmar (N)», «Rechazadas» y «Otros correos» para quien ve las compras; «Revisar» abre la compra llena por el mismo camino de la fase 5 (`?recibida=<id>`). Inicio muestra «N facturas por confirmar». El manual explica el reenvío en Gmail.

**Cambios frente al plan (y por qué):**

| Cambio | Motivo |
|---|---|
| El «borrador» es la fila de la bandeja, no una compra con estado borrador. | `registrar_compra` mueve inventario y contabilidad en el acto; un estado nuevo en `compras` tocaba muchas funciones. La fila trae proveedor, número, fecha y total, y nada entra a los libros hasta confirmar. |
| Una rechazada por estar a nombre de otro se puede «Revisar igual». | La fase 5 solo avisa en ese caso; bloquearla aquí dejaría a la operadora sin salida si la factura sí es del negocio. |
| El lector se movió a `supabase/functions/_compartido/`. | Una sola fuente para la app y la función, como `facturar/nucleo.ts`. |

**Riesgos conocidos:** cualquier correo al dominio del buzón cae en «Otros correos» (se descarta a mano); la forma de los adjuntos de Resend se confirmó contra su API, pero la primera factura real dirá si algún proveedor manda formatos que el lector no conoce (quedan en «Rechazadas» con el motivo).

### Fase 12 — Práctica con seguimiento diario y preparación del arranque

**Alcance.** Diciembre y enero se registra todo en práctica, sin factura electrónica; a comienzos de febrero llegan la SAS, la contabilidad oficial y la factura electrónica (fase 9). Esta fase da con qué seguir esos dos meses y con qué preparar el arranque.

**Decisiones del dueño (2026-12-10).** Se reinicia la práctica y los datos reales empiezan el lunes 14 de diciembre de 2026; antes se borran los movimientos de prueba de producción (pedido, gasto, compras, producción, inventario, feria, traslado, equipo de prueba y bandeja de correo). Seguimiento con un tablero diario. La lista de arranque y el conteo completo entran en esta fase.

**Migración.** `20261225090000_cont_f12_seguimiento.sql`. **Archivos.** `src/features/contabilidad/Seguimiento.tsx` · `src/features/inventario/ContarTodo.tsx` · `src/features/contabilidad/Configuracion.tsx` (lista de arranque) · `src/features/inicio/Inicio.tsx` (tarjeta) · `src/lib/seguimiento.ts` · `src/lib/queries/seguimiento.ts` · `supabase/tests/seguimiento.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 12.1 | Dado un día con registros, cuando la administración abre Seguimiento, entonces ve lo de ese día (ventas, cobros, gastos, compras, producción, mermas, conteos, cierres de caja) y puede marcarlo revisado o sin movimiento; la contadora solo lo lee. | db:seg-01 · unit:seg-01 · ui:seg-01 |
| 12.2 | Dado el conteo de todo el inventario, cuando se guarda, entonces cada diferencia es un ajuste por conteo y nada más; si algo falla no queda nada a medias; antes del inicio no se contabiliza. | db:seg-02 · ui:seg-01 |
| 12.3 | Dada la fecha de la oficial, cuando se abre el arranque, entonces la lista dice qué falta; al iniciar con faltantes o con asientos hechos a mano, la app lo avisa y pide confirmarlo. | db:seg-03 · unit:seg-01 · ui:seg-01 |

**Estado: ejecutada el 2026-12-10** (CA 12.1 a 12.3). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde.

**Qué quedó.**

- **Seguimiento** (Contabilidad › Seguimiento): «Lo pendiente» arriba y un renglón por día (hasta 60 días atrás, desde el inicio). Inicio de la administración: cómo quedó ayer y cuántos días de la semana faltan por revisar.
- **Contar todo** (Inventario): el conteo completo en una pantalla; solo las diferencias quedan como ajustes «Conteo físico completo», por el mismo camino y al mismo costo que «Ajustar por conteo».
- **Lista de arranque** (Configuración › Arranque): diez puntos que revisa la app y cuatro que marca la administración. No bloquea: la confirmación de la oficial avisa lo que falta y cuántos asientos hechos a mano se borran.

**Cambios frente al plan (y por qué):**

| Cambio | Motivo |
|---|---|
| «Cuentas sin renglón» cuenta solo las cuentas con movimiento. | Las cuentas del catálogo que nadie usa no cambian los estados; contarlas dejaría el punto siempre pendiente. |
| La lista no impide iniciar la oficial. | La administración decide; la app avisa y pide confirmarlo. |

**Riesgos conocidos:** un conteo de arranque de un insumo sin compras ni costo de referencia entra con costo estimado en cero, como cualquier ajuste por conteo (fase 4); conviene registrar las compras o el costo de referencia de esos insumos. La apertura quedó guiada en la fase 13.

### Fase 13 — Apertura guiada

**Alcance.** La apertura lleva a los libros lo que el negocio tiene al empezar: el dinero de cada caja y banco, el inventario y los equipos. Se prepara sin débitos ni créditos y, al iniciar la oficial (o reiniciar la práctica) con su fecha, se registra sola como primer comprobante (AP-1). Antes, la apertura era un asiento a mano que se borraba al pasar a la oficial.

**Decisiones del dueño (2026-12-10).** Todo entra como **aporte de los socios** (310505, por porcentaje): es lo que recomienda C-5 y queda «por confirmar con la contadora». La SAS arranca **sin deudas ni cobros pendientes**; si apareciera alguno, la contadora usa «Asiento a mano».

**Migración.** `20261226090000_cont_f13_apertura.sql`. **Archivos.** `src/features/contabilidad/Apertura.tsx` · `src/features/contabilidad/Configuracion.tsx` · `src/lib/apertura.ts` · `src/lib/queries/apertura.ts` · `supabase/tests/apertura.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 13.1 | Dado el dinero escrito, el inventario y los equipos anteriores al día de apertura, cuando se guarda con los porcentajes de los socios (suman 100), entonces el AP cuadra: cada cuenta con su valor, lo ya desgastado aparte y 310505 por socio, con el redondeo al último. Sin socios, con porcentajes que no suman 100 o antes del inicio, no guarda. | db:ap-01 · unit:ap-01 · ui:ap-01 |
| 13.2 | Dada una apertura en la fecha de inicio, cuando se corrige, entonces el AP anterior se reversa y queda uno solo vigente. Dada una para un día posterior, entonces queda preparada sin comprobante y se registra como AP-1 al reiniciar o iniciar con esa fecha. | db:ap-02 |
| 13.3 | Dada la lista de arranque, cuando hay apertura para la fecha, entonces el punto se marca solo; la apertura no cuenta como asiento a mano ni se reversa a mano. Solo edita quien tiene permiso de contabilidad; la contadora la lee. | db:ap-03 · ui:ap-01 |

**Estado: ejecutada el 2026-12-10** (CA 13.1 a 13.3). `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde.

**Riesgos conocidos:** el inventario sin costo entra en $0 (la pantalla lo avisa); la depreciación de los equipos anteriores no se duplica, porque el cierre reparte lo pendiente en la vida que les queda y la apertura acredita solo lo ya desgastado.

### Fase 14 — Revisión antes del arranque

**Alcance.** Revisión de seguridad, permisos, accesibilidad y rendimiento antes de la contabilidad oficial: asesores de Supabase y permisos en producción (solo lectura), código de las funciones Edge, políticas por rol en las migraciones y axe con Playwright en 51 pantallas del simulador (celular, siete roles). No cambia lo que cada rol hace en la app.

**Migración.** `20261227090000_seguridad_f14.sql`. **Archivos.** `supabase/functions/recibir-factura/` · `supabase/functions/facturar/` · `supabase/functions/_compartido/ubl.ts` · `src/features/compras/BandejaCorreo.tsx` · `src/app/ErrorRuta.tsx` · `src/app/router.tsx` · `src/features/contabilidad/Contabilidad.tsx` · `src/components/ui/{tabs,drawer}.tsx` · `vite.config.ts` · `supabase/tests/seguridad.test.sql`.

| CA | Dado / Cuando / Entonces | Prueba |
|---|---|---|
| 14.1 | Dado un correo con el CUFE de una factura ya guardada pero otro contenido, cuando llega al buzón, entonces el XML y el PDF guardados no se reemplazan y la fila queda rechazada a la vista. Un ZIP con más de 20 archivos o más de 20 MB al abrirlo se rechaza sin abrirlo. Una factura por confirmar de un NIT desconocido avisa «Proveedor nuevo». | unit:correo-01 · unit:ubl-zip · unit:correo-02 |
| 14.2 | Dada la contadora o una operadora sin pedidos, compras, ferias ni contabilidad, cuando llama a `facturar` o lee los documentos electrónicos, entonces se le niega. | unit:fe-03 · db:sec-03 |
| 14.3 | Dado cualquier usuario, cuando consulta precios con cliente vacío, entonces se le niega; el mayorista al cancelar solo cambia el estado y no lee los ajustes del negocio. | db:sec-01 · db:sec-02 · db:sec-03 |
| 14.4 | Dadas Ingresar, Inicio, Pedidos, Inventario, Compras, Finanzas, la feria, Contabilidad, Ajustes y el portal en celular, cuando se revisan con axe (WCAG 2.1 A/AA), entonces no hay violaciones serias ni críticas; las hojas toman y devuelven el foco y los botones de la venta en feria miden 44 px o más. | ui:a11y-01 |

**Hallazgos que se dejan (con razón).** El aviso de webhook repetido (svix-id) no se guarda: la base ya evita los duplicados. La doble emisión si `facturar` se corta la evita InstaPOS v2 por `source_id`. La descarga de adjuntos sigue las redirecciones de Resend (su enlace firmado puede redirigir). Dexie sigue en el paquete inicial para no arriesgar el modo sin conexión. El nombre accesible de «Editar …» en Ajustes no repite el detalle visible (regla experimental de axe; el nombre sí empieza por lo que se ve).

**Rendimiento.** Paquete inicial de 333 a 291 KB gzip (las pantallas de acceso y cada pestaña de Contabilidad se cargan al abrirse). La instalación de la PWA precarga 1,86 MB en vez de 2,27 MB: Contabilidad, Compras y el lector de XML (`assets/bajo-demanda/`) se guardan la primera vez que se abren. La feria sigue funcionando sin conexión.

**Configuración de Auth en producción.** Se quita `localhost` de las direcciones permitidas, se activa el correo de «tu contraseña cambió» y, si el plan lo permite, el bloqueo de contraseñas filtradas.

## 8. Matriz de cumplimiento

| Requisito o norma | Fase | Prueba que lo demuestra |
|---|---|---|
| R1 Registro diario sin doble digitación | 1, 3, 4 | db:cont-04 · db:com-01 · db:inv-02 |
| R2 Costos separados de gastos | 3, 4 | db:com-01 · db:inv-07 |
| R3 Contabilidad por cuentas, clases 1-7 | 1 | db:cont-01 |
| R4 Plan de cuentas cargable y matriz | 1 | db:cont-06 · unit:cat-01 |
| R5 Módulo Compras | 3 | db:com-01 · ui:com-01 |
| R6 Factura del proveedor alimenta el costo | 3, 5, 11 | ui:com-03 · unit:ubl-01 · unit:ubl-03 |
| R7 Histórico de costos | 4 | db:inv-01 · unit:peps-01 |
| R8 Inventario valorizado | 4 | db:inv-04 |
| R9 Documento soporte y marca de no deducible | 3, 9 | db:com-03 · db:fe-03 |
| R10 Proveedores con RUT y alerta | 3 | unit:com-02 |
| R11 Retención en compras | 3 | unit:com-01 · db:com-02 · db:com-04 |
| R12 Informes de retenciones e IVA | 6 | db:imp-01 · db:imp-02 · ui:imp-02 |
| R13 IVA del helado sin asumir | 6 | db:imp-03 · db:imp-05 · unit:imp-01 · ui:imp-01 |
| R14 ICA por municipio | 6 | db:imp-04 · ui:imp-02 |
| R15 Bancos y caja | 2 | db:tes-01 · db:tes-03 |
| R16 Consignación y alerta | 2 | db:tes-02 · unit:tes-01 · db:tes-04 |
| R17 Conciliación bancaria | 8 | db:con-01 · db:con-02 · unit:con-01 · unit:con-02 · ui:con-01 · ui:con-02 |
| R18 Estados financieros comparativos | 7 | db:ef-01 · db:ef-02 · unit:ef-01 · ui:ef-01 |
| R19 Factura de venta enlazada | 9 | db:fe-01 · db:fe-02 |
| R20 Base de exógena | 10 | db:exo-01 · unit:exo-01 |
| R21 Revisión con lectura y exportes | 1, 7 | db:cont-07 · ui:cont-02 · ui:ef-01 |
| R22 Cuentas de cobro, capital y activos | 1, 3, 7 | db:cont-08 · db:com-05 · db:ef-04 · ui:ef-01 |
| R23 Contado o consignación | 1, 4 | db:cont-10 · db:inv-09 (condicional) |
| R24 Parametrizable para otros negocios | 10 | db:gen-01 · db:gen-02 · unit:gen-01 · ui:gen-01 |
| T1 Energía de producción: gasto o costo | 4 | db:inv-07 |
| N1-N8 Grupo y versión del marco | 7 | unit:ef-02 |
| N9 Devengo | 1 | db:cont-10 |
| N10 Comparativos | 7 | db:ef-02 · unit:ef-01 · ui:ef-02 |
| N11 Juego de estados con notas | 7 | unit:ef-02 · ui:ef-01 |
| N12 Políticas contables documentadas | 7 | ui:ef-01 |
| N13 Costo o valor neto realizable | 4 | unit:inv-01 |
| N14 Costo de adquisición | 3 | db:com-01 · db:com-07 |
| N15 Costos de transformación | 4 | db:inv-02 · db:inv-07 |
| N16 Costos excluidos y mermas | 4 | db:inv-06 |
| N17 Fórmula de costo | 4 | db:inv-01 |
| N18 Costo de ventas con el ingreso | 4 | db:inv-03 |
| N19 Toma física | 4 | db:inv-06 |
| N20 Propiedad, planta y equipo (la depreciación de planta al costo del producto queda a configurar: parcial) | 3, 7 | db:com-05 · db:ef-04 |
| N21 Ingreso al transferir riesgos | 1 | db:cont-10 |
| N22 Consignación | 4 | db:inv-09 (condicional) |
| N23 Cuentas por cobrar y pagar al precio de la transacción | 1, 3 | db:cont-10 · db:com-01 |
| N24 Partida doble y corrección por nuevo asiento | 1, 3 | db:cont-01 · db:cont-04 · db:com-06 |
| N25 Comprobantes consecutivos | 1 | db:cont-03 |
| N26 Soportes | 5 | db:xml-02 |
| N27 Prohibido alterar | 1 | db:cont-02 |
| N28 Conservación | 1 | db:cont-02 |
| T-1, T-2 IVA e impuesto al consumo configurables | 6 | db:imp-03 |
| T-3 Impuesto a ultraprocesados | 6 | db:imp-05 |
| T-4 a T-7, T-20 Retención, bases y UVT | 3 | unit:com-01 · db:com-02 |
| T-8 Sin retención no hay costo | 3 | db:com-04 |
| T-9 Documento soporte | 3, 9 | db:com-03 · db:fe-03 |
| T-10 RUT | 3 | unit:com-02 |
| T-11 Pagos en efectivo | 3 | unit:com-03 |
| T-12 Factura electrónica y POS | 5, 9 | unit:ubl-01 · unit:fe-02 |
| T-13 Régimen SIMPLE | 3 | db:com-02 |
| T-14 a T-16 ICA | 6 | db:imp-04 |
| T-17 Exógena | 10 | db:exo-01 |
| T-18 Inventario fiscal | 4 | db:inv-04 |
| T-19 Renta | 7 | db:ef-06 · ui:ef-02 |

## 9. Riesgos

| Riesgo | Efecto | Mitigación |
|---|---|---|
| Normas en movimiento: Decreto 572 en litigio, UVT 2027 sin publicar, tercera edición propuesta para 2028 | Bases y marco pueden cambiar tras desplegar | Todo con vigencia en tablas (D12); revisión normativa antes de cada fase |
| IVA e impuesto a ultraprocesados del helado sin definir | Precios y facturas mal liquidados desde el día 1 | Productos nacen "sin definir" y bloquean la facturación (fase 9), no la venta |
| La operadora no registra | Capas incompletas y costos estimados | Una sola captura por compra, alertas en Inicio, D9 y un informe de pendientes |
| Fechas anteriores y consumos sin capa | Costos estimados y ajustes posteriores | D9 sin recálculo; fechas anteriores solo en periodo abierto |
| Volumen de la primera entrega frente al arranque de enero | La SAS inicia sin todo el alcance | Las fases 1 a 3 cubren lo indispensable; si no alcanza, se captura desde el día 1 y la cola contabiliza después |
| InstaPOS: API sin idempotencia y expone credenciales | Facturas duplicadas; fuga del token de la DIAN | Corregido en los seis PR de `quick-fe` (fase 9), pendientes de despliegue; mientras tanto se factura a mano en InstaPOS y hay que rotar las credenciales expuestas |
| Datos de 2026 mezclados | Informes de gestión contaminados | Corte por `fecha_inicio_contable` y conteo físico; nada se borra |
| Políticas sin aprobar | Reproceso si cambian | Cada política es un parámetro; el cambio rige hacia adelante |
| Catálogo definitivo distinto del provisional | Remapeo | `importar_catalogo` valida la matriz; conviene cargarlo antes del primer cierre |
| Citas sin cotejar (§2, marcas ◐ y ✖) | Decisiones sobre un texto no leído | Lista en la verificación final; la contadora las confirma |
| Una empresa por despliegue | Costo de operar varios clientes | Semillas y guía (fase 10); `empresa_id` queda como migración futura |
| Cola sin conexión y periodos cerrados | Ventas que llegan tarde | CA 2.4: no se rechazan; quedan por contabilizar |

## 10. Preguntas abiertas

### Para el dueño

| # | Pregunta | Recomendación | Bloquea |
|---|---|---|---|
| D-1 | ¿Qué registros de 2026 son reales y cuáles de prueba? | No depurar uno por uno: fijar la fecha de inicio y hacer conteo físico ese día | Fase 1 (arranque) |
| D-2 (R23) | ¿Algún negocio recibe producto en consignación? | Confirmar que todo es de contado; si lo hay, activar CA 4.9 | Solo CA 4.9 |
| D-3 (R19) | ¿Se hacen los ajustes de InstaPOS de la fase 9, y cuándo? | **Resuelta (2026-12-10):** sí, antes de integrar. Otros clientes usan la API, así que lo actual no cambia y lo nuevo va en `/api/v2`. Están en seis pull requests (ver fase 9) que el equipo de InstaPOS revisa, fusiona y despliega | La fase 9 espera el despliegue en el ambiente de pruebas |
| D-4 | ¿En qué banco estará la cuenta y qué archivo de extracto entrega? | **Resuelta para la app (2026-12-10):** aún no hay banco; la conciliación lee cualquier Excel o CSV y recuerda las columnas. Al elegir el banco, preferir uno con descarga en Excel o CSV | Nada |
| D-5 | ¿La dueña tendrá salario u honorarios por producir? | Sí, para que su trabajo sea costo; decidirlo con la contadora | Fase 4 |
| D-6 | ¿Habrá venta directa al consumidor en el local de Restrepo? | Decirlo ya: cambia el impuesto (T-2). Si aplica el impuesto al consumo, se agrega como otro impuesto de venta en Configuración, sin tocar código | Configurar la fase 6 |
| D-7 | ¿A qué buzón se reenviará el correo del RUT? | **Resuelta en parte (2026-12-10):** buzón en Resend; mientras tanto se reenvía todo el correo. Queda pendiente un dominio propio para un buzón solo de facturas | Nada (la fase 11 ya funciona) |

### Para la asesora (María)

| # | Pregunta | Recomendación | Bloquea |
|---|---|---|---|
| A-1 (R4) | Plan de cuentas de una empresa de alimentos | Arrancar con el provisional (§5.3) y cargar el definitivo antes del primer cierre mensual | Primer cierre (fase 7), no la fase 1 |
| A-2 (R13) | ¿El helado vendido por el fabricante causa IVA? | El ET no lo excluye ni lo exime (T-1); configurar 19 % salvo concepto en contra y dejar "sin definir" hasta su respuesta | Fases 6 y 9 |
| A-3 | ¿El helado supera los umbrales del impuesto a ultraprocesados (T-3)? | Pedir la ficha nutricional; una SAS no tiene la exclusión de pequeños productores | Fases 6 y 9 |
| A-4 (R14) | ICA en Restrepo (Meta): confirmar 4 por mil, periodicidad, avisos y sobretasa bomberil; y si en Medellín se declara sin ingresos | Consultar el Acuerdo 027 de 2020 en la Secretaría de Hacienda de Restrepo y el Acuerdo 093 de 2023 de Medellín, que no se pudieron leer | Fase 6 |
| A-5 (R11) | Bases y UVT 2027 para retención | Cargar la UVT cuando la DIAN la publique; usar 10 y 2 UVT (T-7) | Fase 3 en producción |
| A-6 (R10) | ¿Se exige el RUT "del año"? | La norma dice vigencia indefinida (T-10); dejar alerta a 12 meses como buena práctica | Nada |
| A-7 | Revisión de la matriz y del mapeo de categorías a cuentas | Revisarla sobre los ejemplos del §6 | Fase 1 en producción |
| A-8 | Si un producto lleva IVA e impuesto a ultraprocesados, ¿el segundo hace parte de la base del IVA? | No se pudo confirmar en la norma: la app nace sin respuesta y **no deja juntar los dos impuestos en un producto** hasta que se responda en Configuración › Impuestos | Solo esa combinación |
| A-9 | ¿Qué cuentas de ingresos entran a la base del ICA (ventas, ingresos diversos, sobrantes)? | Marcarlas en Configuración › Impuestos › ICA; mientras estén «por definir» no suman | Informe del ICA |

### Para la contadora

| # | Pregunta | Recomendación | Bloquea |
|---|---|---|---|
| C-1 | ¿Grupo 3 o Grupo 2 voluntario (N1-N4)? | Grupo 3 al arrancar, llevando costos de transformación por decisión propia (A3 8.3 lo permite): cumple la norma y deja lista una migración posterior a Grupo 2 | Fase 7 |
| C-2 (T1) | ¿La energía de producción es gasto o costo indirecto? | En Grupo 2, costo indirecto (13.8-13.9); en Grupo 3 es su decisión. Queda como "gasto" (lo dicho en la reunión) hasta que decida | Fase 4 (parámetro) |
| C-3 | ¿Aprueba PEPS por capas (D6)? | Sí: válido en ambos marcos y es lo que responde a R7 | Fase 4 |
| C-4 | ¿Régimen ordinario o SIMPLE? | Decidir antes de inscribir el RUT: en SIMPLE no se practica retención (T-13) y cambia el ICA | Fase 3 (configuración) |
| C-5 | ¿Cómo entran a la SAS el inventario y los equipos del negocio informal, y a qué valor? | Aporte en especie con inventario valorado, soportado en facturas cuando existan. **Fase 13: así quedó la apertura guiada (310505 por socio), por confirmar.** | Fase 1 (apertura) |
| C-6 | Vidas útiles y monto mínimo para tratar una compra como activo | Línea recta; valores a su criterio | Fase 7 |
| C-7 | Merma normal y anormal; tope fiscal del 3 % (T-18) | Normal al costo de ventas, anormal al gasto, con acta | Fase 4 |
| C-8 | Tasa de absorción de indirectos y tratamiento de la diferencia en servicios de terceros | Tasa por unidad revisada cada trimestre; diferencia al costo de ventas en el cierre | Fase 4 |
| C-9 | IVA en compras si el producto no resulta gravado, y en activos fijos | Mayor valor del costo (N14) | Fase 3 |
| C-10 | ¿Aprueba el catálogo provisional y los ejemplos de la matriz? | Revisarlos junto con A-1 y A-7 | Fase 1 en producción |
| C-11 | Si la empresa queda en el SIMPLE, ¿cómo se usan las cifras de IVA e ICA del informe? | El informe avisa cuando el régimen es SIMPLE y no cambia las cifras: decidir con ella qué se declara y dónde | Nada |
| C-12 | ¿El IVA de las compras se descuenta completo si solo parte de lo vendido es gravado? | La app no prorratea: el informe muestra todo el IVA descontable contabilizado | Declaración de IVA |
| C-13 | ¿En qué renglón de los estados va cada cuenta? | Revisar la propuesta de la app (Configuración › Estados financieros) junto con el plan de cuentas definitivo (A-1) | Primeros estados oficiales |
| C-14 | ¿La tarifa de renta es 35 %? Si la empresa queda en el SIMPLE, ¿cómo se provisiona el impuesto? | Confirmar la tarifa en Configuración › Impuestos; en el SIMPLE la app no propone provisión y se registra con nota contable | Provisión de renta (primer cierre anual) |
| C-15 | Al cerrar un año, ¿el resultado del año anterior pasa solo a utilidades o pérdidas acumuladas? | Así lo hace la app; la distribución de utilidades y las reservas se registran con nota contable según el acta | Segundo cierre anual |
| C-16 | ¿La depreciación de los equipos de producción entra al costo de cada producto? | En Grupo 2, sí (13.8): configurar la cuenta 730510 como costo indirecto (fase 4b); en Grupo 3 es su decisión | Nada (queda en el resultado del mes) |
| C-17 | ¿A qué cuentas van las comisiones del banco, el 4×1000 y los intereses que paga el banco? | La app propone 530505, 530505 y 429505 **sin confirmar**; se confirman o cambian la primera vez que se usan, o en Configuración › Reglas | Usar esos motivos en la conciliación |
| C-18 | ¿Cómo se trata el 4×1000 (qué parte es deducible, si va en cuenta aparte)? | No se cotejó la norma: la app solo lo registra en la cuenta que ella confirme; si pide separarlo, se le asigna otra cuenta en la regla | Nada |
| C-19 | ¿Cada cuánto se concilia y quién firma el informe? | Cada mes, antes de cerrarlo; el informe impreso trae «Elaboró» y «Revisó» | Nada |

## 11. Fuera de alcance

- Constitución de la SAS, trámites de cámara de comercio, RUT y RIT.
- Contratación de personal y liquidación de nómina; solo se registra el pago como gasto o costo.
- Emisión propia de factura electrónica, POS o documento soporte: los emite InstaPOS.
- Presentación de declaraciones y de exógena ante la DIAN o los municipios; la app entrega las cifras y los archivos.
- Eventos RADIAN y validación del CUFE contra la DIAN.
- Multiempresa en una misma base, consolidación y moneda extranjera.
- Presupuestos, cartera con intereses y centros de costo.
- Cambios en `NAIJULU/quick-fe`: prerrequisito de la fase 9, planeados y entregados aparte (D-3).

## Verificación de cierre

- **¿Todos los R están en la matriz?** Sí: R1 a R24 y T1 tienen fase y prueba en §8. R23 tiene además una prueba condicional.
- **¿Cada fase tiene criterios verificables?** Sí: las 14 fases tienen criterios Dado/Cuando/Entonces con identificador de prueba y requisito asociado.
- **¿Queda alguna afirmación normativa sin fuente leída?** Sí, estas quedan para confirmar con la asesora o la contadora:
  1. Que el helado vendido por el fabricante esté gravado con IVA al 19 % es una inferencia; no hay norma que lo diga expresamente (T-1).
  2. Fecha exacta desde la que volvieron a regir las bases de 10 y 2 UVT, y que no exista sentencia de fondo (T-7).
  3. UVT 2027 (T-20).
  4. Efecto del art. 313 de la Ley 2294 sobre el tope de 23.563 UVT (N5).
  5. Propuesta del CTCP de vigencia en 2028 para la tercera edición (N8) y fecha de publicación del Decreto 701 en el Diario Oficial.
  6. Acuerdo 027 de 2020 de Restrepo (periodicidad, avisos, bomberil, agentes de ReteICA) y si el helado clasifica en el CIIU 1040 (T-15).
  7. Acuerdo 093 de 2023 de Medellín: obligación de declarar sin ingresos (T-16).
  8. Que el PUC no sea obligatorio bajo NIIF (§5.3).
  9. Lista completa de campos del formato 1001 (anexo técnico de exógena) (T-17).
  10. Código de Comercio arts. 48-56 y 58-60, Ley 14 de 1983 y topes de revisor fiscal: no se leyeron y el plan no depende de ellos.
- **Cómo se verifica la ejecución.** Por fase: `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db` y `npm run test:ui` en verde, y un recorrido de la fase en el despliegue de vista previa con los ejemplos del §6, comparando el comprobante generado con la matriz.
