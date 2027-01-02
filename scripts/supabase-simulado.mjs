// Supabase simulado para pruebas de interfaz: Auth mínimo y un PostgREST en
// memoria con los datos iniciales del negocio. Las reglas de acceso reales se
// prueban aparte en Postgres (npm run test:db); aquí solo se imita lo necesario
// para que cada rol vea lo que vería.

// La misma lógica que usa la función «facturar» en producción (Node la importa sin compilar).
import { repartirDescuento, valorDescuento } from '../src/lib/descuentos.ts'
import { procesarDocumento, puedeFacturar } from '../supabase/functions/facturar/nucleo.ts'

export const SUPABASE = 'https://monet-prueba.supabase.co'
export const CLAVE = 'clave-correcta-1'

const perfilBase = {
  correo: null,
  activo: true,
  cliente_id: null,
  perm_produccion: false,
  perm_inventario: false,
  perm_pedidos: false,
  perm_finanzas: false,
  perm_ferias: false,
  perm_contabilidad: false,
  perm_compras: false,
}

export const USUARIOS = {
  'admin@monet.test': { id: '00000000-0000-0000-0000-00000000000a', perfil: { nombre: 'Dueña Monet', rol: 'admin' } },
  'feria@monet.test': { id: '00000000-0000-0000-0000-0000000000f1', perfil: { nombre: 'Laura Feria', rol: 'operador', perm_ferias: true } },
  'ventas@monet.test': { id: '00000000-0000-0000-0000-0000000000d1', perfil: { nombre: 'Andrés Ventas', rol: 'operador', perm_pedidos: true } },
  'caja@monet.test': { id: '00000000-0000-0000-0000-0000000000a1', perfil: { nombre: 'Sofía Caja', rol: 'operador', perm_finanzas: true } },
  'bodega@monet.test': { id: '00000000-0000-0000-0000-0000000000b1', perfil: { nombre: 'Marta Bodega', rol: 'operador', perm_inventario: true, perm_produccion: true } },
  'pargo@monet.test': { id: '00000000-0000-0000-0000-0000000000c1', perfil: { nombre: 'Compras Pargo Rojo', rol: 'mayorista', cliente_id: 1 } },
  'compras@monet.test': { id: '00000000-0000-0000-0000-0000000000d7', perfil: { nombre: 'Camila Compras', rol: 'operador', perm_compras: true } },
  'contadora@monet.test': { id: '00000000-0000-0000-0000-0000000000a7', perfil: { nombre: 'María Contadora', rol: 'contador' } },
  'nuevo@monet.test': { id: '00000000-0000-0000-0000-0000000000e1', perfil: { nombre: '', rol: 'operador', activo: false } },
}

// Catálogo provisional resumido (el completo está en …_cont_f1_semilla.sql).
const CUENTAS = [
  ['1', 'Activo', 'debito'], ['2', 'Pasivo', 'credito'], ['3', 'Patrimonio', 'credito'], ['4', 'Ingresos', 'credito'],
  ['5', 'Gastos', 'debito'], ['6', 'Costo de ventas', 'debito'], ['7', 'Costos de producción', 'debito'],
  ['110505', 'Caja general', 'debito'], ['111005', 'Banco', 'debito'], ['130505', 'Clientes', 'debito', true],
  ['140505', 'Materias primas', 'debito'], ['145505', 'Empaques y materiales', 'debito'], ['143005', 'Productos terminados', 'debito'],
  ['612001', 'Costo de helados envueltos', 'debito'], ['612002', 'Costo de quesadillos', 'debito'], ['612095', 'Mermas de producto', 'debito'],
  ['612099', 'Ajustes de costo de inventario', 'debito'], ['710505', 'Materia prima', 'debito'],
  ['220505', 'Proveedores nacionales', 'credito', true],
  ['310505', 'Capital suscrito y pagado', 'credito', true],
  ['412001', 'Venta de helados envueltos', 'credito'], ['412002', 'Venta de quesadillos', 'credito'], ['429505', 'Ingresos diversos', 'credito'],
  ['513595', 'Otros servicios', 'debito'], ['519595', 'Gastos diversos', 'debito'], ['523550', 'Transporte, fletes y domicilios', 'debito'],
  ['523595', 'Ferias y eventos (stand, inscripción)', 'debito'], ['740505', 'Servicios de terceros (procesos delegados)', 'debito'],
  ['539595', 'Faltantes de caja e inventario', 'debito'], ['539599', 'Mermas por accidente', 'debito'],
  ['730505', 'Energía de planta', 'debito'],
  ['152005', 'Maquinaria y equipo', 'debito'], ['236515', 'Retención en la fuente por honorarios', 'credito', true],
  ['236525', 'Retención en la fuente por servicios', 'credito', true], ['236540', 'Retención en la fuente por compras', 'credito', true],
  ['240810', 'IVA descontable', 'debito'], ['531520', 'Impuestos asumidos', 'debito'],
  ['240805', 'IVA generado', 'credito'], ['249505', 'Impuesto a ultraprocesados por pagar', 'credito'],
  // Cierre, depreciación y renta (fase 7)
  ['159205', 'Depreciación acumulada de maquinaria y equipo', 'credito'], ['516005', 'Depreciación de equipos de administración', 'debito'],
  ['730510', 'Depreciación de equipos de planta', 'debito'], ['240405', 'Impuesto de renta por pagar', 'credito'],
  ['530505', 'Gastos bancarios', 'debito'],
  ['360505', 'Utilidad del ejercicio', 'credito'], ['361005', 'Pérdida del ejercicio', 'debito'],
  ['370505', 'Utilidades acumuladas', 'credito'], ['371005', 'Pérdidas acumuladas', 'debito'],
  ['540505', 'Impuesto de renta y complementarios', 'debito'],
]
// Renglones de los estados financieros: los mismos de la migración de la fase 7.
const RUBROS_EF = [
  ['efectivo', 'situacion', 'activo_corriente', 'Efectivo y equivalentes', 10, 'efectivo', ['11'], null],
  ['deudores', 'situacion', 'activo_corriente', 'Cuentas por cobrar a clientes', 20, 'operacion', ['1305'], null],
  ['anticipos_activo', 'situacion', 'activo_corriente', 'Anticipos e impuestos a favor', 30, 'operacion', ['1330', '1355'], null],
  ['inventarios', 'situacion', 'activo_corriente', 'Inventarios', 40, 'operacion', ['14'], null],
  ['otros_activos', 'situacion', 'activo_corriente', 'Otros activos (sin clasificar)', 50, 'operacion', [], 1],
  ['equipos', 'situacion', 'activo_no_corriente', 'Propiedades, planta y equipo', 60, 'inversion', ['15'], null],
  ['depreciacion_acumulada', 'situacion', 'activo_no_corriente', 'Depreciación acumulada', 70, 'depreciacion', ['1592'], null],
  ['proveedores', 'situacion', 'pasivo_corriente', 'Proveedores y cuentas por pagar', 110, 'operacion', ['22', '23'], null],
  ['impuestos_por_pagar', 'situacion', 'pasivo_corriente', 'Impuestos por pagar', 120, 'operacion', ['24', '2365', '2367', '2368'], null],
  ['obligaciones_laborales', 'situacion', 'pasivo_corriente', 'Obligaciones laborales', 130, 'operacion', ['25'], null],
  ['anticipos_clientes', 'situacion', 'pasivo_corriente', 'Anticipos de clientes', 140, 'operacion', ['28'], null],
  ['otros_pasivos', 'situacion', 'pasivo_corriente', 'Otros pasivos (sin clasificar)', 150, 'operacion', [], 2],
  ['obligaciones_financieras', 'situacion', 'pasivo_no_corriente', 'Obligaciones financieras', 160, 'financiacion', ['21'], null],
  ['capital', 'situacion', 'patrimonio', 'Capital', 210, 'financiacion', ['31'], null],
  ['otro_patrimonio', 'situacion', 'patrimonio', 'Otro patrimonio (sin clasificar)', 220, 'financiacion', [], 3],
  ['resultados_acumulados', 'situacion', 'patrimonio', 'Resultados acumulados', 230, 'resultado', ['36', '37'], null],
  ['ingresos_ordinarios', 'resultados', 'ingresos', 'Ingresos de actividades ordinarias', 310, null, ['41'], null],
  ['costo_ventas', 'resultados', 'costos', 'Costo de ventas', 320, null, ['6'], 6],
  ['costos_produccion', 'resultados', 'costos', 'Costos de producción sin asignar', 330, null, ['7'], 7],
  ['gastos_administracion', 'resultados', 'gastos', 'Gastos de administración', 340, null, ['51'], null],
  ['gastos_ventas', 'resultados', 'gastos', 'Gastos de ventas', 350, null, ['52'], null],
  ['otros_ingresos', 'resultados', 'otros', 'Otros ingresos', 360, null, ['42'], 4],
  ['otros_gastos', 'resultados', 'otros', 'Otros gastos', 370, null, ['53'], 5],
  ['impuesto_renta', 'resultados', 'impuestos', 'Impuesto de renta', 380, null, ['54'], null],
]
// Lo que la operadora responde del proveedor; nulo = no se sabe.
const SIN_DATOS_TRIBUTARIOS = { tipo_persona: null, regimen: null, declarante: null, responsable_iva: null, facturador_electronico: null, rut_path: null, rut_fecha: null }
const AVISOS_SOPORTE = ['falta_rut', 'pendiente_documento_soporte', 'datos_proveedor_pendientes']
const AVISOS_PENDIENTES = [...AVISOS_SOPORTE, 'retencion_por_revisar', 'falta_uvt', 'factura_a_otro']
const CUENTA_DE_CATEGORIA = {
  'Otros ingresos': '429505', Insumos: '140505', Empaques: '145505', 'Procesos delegados (cucuruchos, envoltura)': '740505',
  'Ferias y eventos (stand, inscripción)': '523595', 'Transporte y domicilios': '523550', Servicios: '513595', 'Otros gastos': '519595',
}
const USO_DE_CATEGORIA = { 'Ventas a mayoristas': 'cobro_pedido', 'Ventas en ferias y eventos': 'venta_feria', Insumos: 'compra', Empaques: 'compra' }

/** Datos iniciales: los mismos de supabase/migrations/…_datos_iniciales.sql */
function datosIniciales() {
  const cuentas_contables = CUENTAS.map(([codigo, nombre, naturaleza, exige_tercero = false], i) => ({
    id: i + 1, codigo, nombre, clase: Number(codigo[0]), naturaleza, exige_tercero, activo: true,
    acepta_movimiento: codigo.length > 1, cuenta_padre_id: codigo.length > 1 ? Number(codigo[0]) : null, suma_ica: null, rubro_ef_id: null,
  }))
  const idCuenta = (codigo) => cuentas_contables.find((c) => c.codigo === codigo)?.id ?? null
  const regla = (id, evento, orden, lado, origen_cuenta, codigo = null, con_tercero = false, importe = 'total', por_confirmar = false) => ({
    id, evento, orden, lado, origen_cuenta, cuenta_id: idCuenta(codigo), importe, con_tercero, activo: true, por_confirmar,
  })
  const insumosEnvuelto = [
    ['Cream Milk ALK', 'ingrediente', 325], ['Cream Milk ALP', 'ingrediente', 166.67], ['Arequipe', 'ingrediente', 350],
    ['Leche', 'ingrediente', 30], ['Trocitos', 'ingrediente', 192], ['Rosquitas', 'ingrediente', 144],
    ['Hojas', 'empaque', 42], ['Papel parafinado', 'empaque', 39], ['Sticker', 'empaque', 133], ['Cuerda', 'empaque', 25],
    ['Hechura de cucuruchos', 'proceso', 500], ['Proceso de envoltura', 'proceso', 300],
  ]
  const insumosQuesadillo = [
    ['Cream Milk ALK', 'ingrediente', 325], ['Cream Cheese', 'ingrediente', 313], ['Leche condensada', 'ingrediente', 300],
    ['7 Cueros', 'otro', 500], ['Relleno Boca', 'ingrediente', 150], ['Palitos', 'empaque', 100], ['Bolsitas y amarres', 'empaque', 100],
  ]
  const insumos = []
  const idInsumo = (nombre, tipo) => {
    let i = insumos.find((x) => x.nombre === nombre)
    if (!i) {
      i = { id: insumos.length + 1, nombre, tipo, unidad_base: null, stock_minimo: null, activo: true, nota: null, cuenta_inventario_id: null }
      insumos.push(i)
    }
    return i.id
  }
  const receta_lineas = []
  insumosEnvuelto.forEach(([n, t, v], k) =>
    receta_lineas.push({ id: receta_lineas.length + 1, receta_id: 1, insumo_id: idInsumo(n, t), orden: k + 1, cantidad: null, unidad: null,
      valor_registrado: v, base_valor: 'pendiente', estado_dato: 'pendiente', delegable: t === 'proceso', nota: null }),
  )
  insumosQuesadillo.forEach(([n, t, v], k) =>
    receta_lineas.push({ id: receta_lineas.length + 1, receta_id: 2, insumo_id: idInsumo(n, t), orden: k + 1, cantidad: null, unidad: null,
      valor_registrado: v, base_valor: 'pendiente', estado_dato: 'aproximado', delegable: false, nota: null }),
  )
  const reglas = (o) => ({ descripcion: null, cliente_id: null, presentacion_id: null, canal: 'mayorista', cantidad_min: null, cantidad_max: null,
    periodo: 'pedido', estado: 'activa', aplica_automaticamente: true, ...o })
  return {
    productos: [
      { id: 1, nombre: 'Envuelto', descripcion: 'Envuelto de helado de arequipe.', activo: true, cuenta_ingreso_id: idCuenta('412001'), cuenta_costo_id: idCuenta('612001') },
      { id: 2, nombre: 'Quesadillo', descripcion: 'Paleta de quesadillo. Costos aproximados.', activo: true, cuenta_ingreso_id: idCuenta('412002'), cuenta_costo_id: idCuenta('612002') },
    ],
    presentaciones: [
      { id: 1, producto_id: 1, nombre: 'Unidad', unidad_venta: 'unidad', activo: true, stock_minimo: null },
      { id: 2, producto_id: 2, nombre: 'Unidad', unidad_venta: 'unidad', activo: true, stock_minimo: null },
    ],
    recetas: [
      { id: 1, presentacion_id: 1, rendimiento_cantidad: null, rendimiento_unidad: 'und', nota: null },
      { id: 2, presentacion_id: 2, rendimiento_cantidad: null, rendimiento_unidad: 'und', nota: null },
    ],
    receta_lineas,
    insumos,
    insumo_costos: [],
    clientes: ['Restaurante Pargo Rojo', 'Café Amada Mía', 'Los Arrayanes', 'Jerónimo'].map((nombre, i) => ({
      id: i + 1, nombre, tipo: 'mayorista', contacto: null, telefono: null, correo: null, direccion: null, ciudad: null, condiciones: null, activo: true,
    })),
    reglas_precio: [
      reglas({ id: 1, nombre: 'Precio al público en ferias y eventos', canal: 'feria', precio_unitario: 8000 }),
      reglas({ id: 2, nombre: 'Pargo Rojo · cualquier cantidad', cliente_id: 1, precio_unitario: 5000 }),
      reglas({ id: 3, nombre: 'Amada Mía · cualquier cantidad', cliente_id: 2, precio_unitario: 5500 }),
      reglas({ id: 4, nombre: 'Los Arrayanes · de 20 a 50 unidades', cliente_id: 3, cantidad_min: 20, cantidad_max: 50, precio_unitario: 6000 }),
      reglas({ id: 5, nombre: 'Los Arrayanes · más de 50 unidades', cliente_id: 3, cantidad_min: 51, precio_unitario: 5500 }),
      reglas({ id: 6, nombre: 'Jerónimo · cualquier cantidad', cliente_id: 4, precio_unitario: 5500 }),
      reglas({ id: 7, nombre: 'Mínimo 30 helados semanales', cantidad_min: 30, periodo: 'semanal', estado: 'pendiente_confirmar',
        aplica_automaticamente: false, precio_unitario: null,
        descripcion: 'Condición anotada: "mínimo 30 helados semanales para acceder a ese precio". No está claro a qué precio ni a qué cliente se refiere. Confírmala antes de activarla.' }),
    ],
    notas_internas: [
      { id: 1, entidad: 'cliente', entidad_id: 1, texto: 'Condición anotada: $5.000 por helado, cualquier cantidad.' },
      { id: 2, entidad: 'cliente', entidad_id: 2, texto: 'Condición anotada: $5.500 por helado, cualquier cantidad.' },
      { id: 3, entidad: 'cliente', entidad_id: 3, texto: 'Condición anotada: $6.000 entre 20 y 50 unidades; más de 50, $5.500. Menos de 20: sin precio acordado.' },
      { id: 4, entidad: 'cliente', entidad_id: 4, texto: 'Condición anotada: $5.500 por helado, cualquier cantidad.' },
      { id: 5, entidad: 'regla_precio', entidad_id: 7, texto: 'Pendiente de confirmar con la dueña.' },
    ].map((n) => ({ ...n, creado_en: '2026-11-29T15:00:00Z', actualizado_en: '2026-11-29T15:00:00Z' })),
    pedidos: [],
    pedido_lineas: [],
    pedido_historial: [],
    movimientos_inventario: [],
    producciones: [],
    // --- Inventario valorizado (fase 4a) ---
    inventario_capas: [],
    inventario_consumos: [],
    inventario_regularizaciones: [],
    produccion_indirectos: [],
    movimientos_financieros: [],
    eventos: [],
    evento_productos: [],
    evento_ventas: [],
    bitacora: [],
    ajustes_negocio: [{ id: 1, nombre: 'Monet', nit: null, telefono: null, correo: null, ciudad: null, nota_costos: 'La dueña prepara la mezcla; su mano de obra no está incluida en los costos.', categoria_procesos_id: 6 }],
    categorias_finanzas: [
      ['Ventas a mayoristas', 'ingreso'], ['Ventas en ferias y eventos', 'ingreso'], ['Otros ingresos', 'ingreso'],
      ['Insumos', 'gasto'], ['Empaques', 'gasto'], ['Procesos delegados (cucuruchos, envoltura)', 'gasto'],
      ['Ferias y eventos (stand, inscripción)', 'gasto'], ['Transporte y domicilios', 'gasto'], ['Servicios', 'gasto'], ['Otros gastos', 'gasto'],
    ].map(([nombre, tipo], i) => ({ id: i + 1, nombre, tipo, activo: true, uso: USO_DE_CATEGORIA[nombre] ?? 'libre', cuenta_id: idCuenta(CUENTA_DE_CATEGORIA[nombre]),
      concepto_retencion: nombre.startsWith('Procesos delegados') ? 'servicios' : null, tratamiento: 'gasto', tasa_por_unidad: null })),
    metodos_pago: ['Efectivo', 'Nequi', 'Daviplata', 'Transferencia', 'Tarjeta', 'Otro'].map((nombre, i) => ({
      id: i + 1, nombre, orden: (i + 1) * 10, activo: true, cuenta_tesoreria_id: nombre === 'Efectivo' ? 1 : nombre === 'Otro' ? null : 2,
      nombre_instapos: null,
    })),
    // --- Exógena (fase 10a): lo mismo que siembra la migración, por confirmar ---
    ajustes_exogena: [{ id: 1, tipos_documento: {}, pais_colombia: null, confirmado: false }],
    exogena_formatos: [
      ['1001', 'Pagos o abonos en cuenta y retenciones practicadas', true, 3, '43', '222222222', 'CUANTÍAS MENORES', 'R227 art. 1.3.5.2.1'],
      ['1003', 'Retenciones en la fuente que le practicaron', true, null, null, null, null, 'R227 art. 1.3.5.3.1'],
      ['1005', 'IVA descontable', false, null, '43', '222222222', 'CONSUMIDOR FINAL', 'R227 art. 1.3.5.5.1'],
      ['1006', 'IVA generado e impuesto nacional al consumo', false, null, '43', '222222222', 'CUANTÍAS MENORES', 'R227 art. 1.3.5.5.2'],
      ['1007', 'Ingresos recibidos', true, null, '43', '222222222', 'CUANTÍAS MENORES', 'R227 art. 1.3.5.4.1'],
      ['1008', 'Deudores de créditos activos a 31 de diciembre', true, 12, '43', '222222222', 'CUANTÍAS MENORES', 'R227 art. 1.3.5.7.1'],
      ['1009', 'Saldo de los pasivos a 31 de diciembre', true, 12, '43', '222222222', 'CUANTÍAS MENORES', 'R227 art. 1.3.5.6.1'],
      ['1010', 'Socios y accionistas', false, null, null, null, null, 'R227 art. 1.3.5.1.1'],
    ].map(([formato, nombre, usa_concepto, tope_uvt, cuantias_tipo_documento, cuantias_numero, cuantias_nombre, fuente], i) => ({
      formato, nombre, orden: i + 1, usa_concepto, tope_uvt, cuantias_tipo_documento, cuantias_numero, cuantias_nombre, fuente, confirmado: false })),
    exogena_conceptos: [
      ['1001', '5004', 'Servicios'], ['1001', '5007', 'Compra de activos movibles'], ['1001', '5008', 'Compra de activos fijos'],
      ['1001', '5016', 'Demás costos y deducciones'], ['1007', '4001', 'Ingresos brutos de actividades ordinarias'],
      ['1007', '4002', 'Otros ingresos brutos'], ['1008', '1315', 'Cuentas por cobrar a clientes'], ['1009', '2201', 'Proveedores'],
      ['1009', '2206', 'Demás pasivos'],
    ].map(([formato, codigo, nombre]) => ({ formato, codigo, nombre, fuente: 'R227', confirmado: false })),
    exogena_cuentas: [],
    // --- Facturación electrónica (fase 9): apagada y sin correspondencias ---
    ajustes_facturacion: [{ id: 1, activa: false, desde: null, tope_pos_uvt: null, plazo_credito_dias: null, medio_pago_credito: null, tipos_documento: {} }],
    documentos_electronicos: [],
    // --- Contabilidad (fase 1) ---
    cuentas_contables,
    terceros: ['Restaurante Pargo Rojo', 'Café Amada Mía', 'Los Arrayanes', 'Jerónimo'].map((nombre, i) => ({
      id: i + 1, cliente_id: i + 1, nombre, tipo_documento: null, numero_documento: null, digito_verificacion: null, direccion: null, municipio: null,
      telefono: null, correo: null, es_cliente: true, es_proveedor: false, es_socio: false, es_empleado: false, notas: null, activo: true,
      ...SIN_DATOS_TRIBUTARIOS,
    })),
    cuentas_tesoreria: [
      { id: 1, nombre: 'Caja menor (efectivo)', tipo: 'caja', cuenta_id: idCuenta('110505'), orden: 10, activo: true, formato_extracto: null },
      { id: 2, nombre: 'Banco', tipo: 'banco', cuenta_id: idCuenta('111005'), orden: 20, activo: true, formato_extracto: null },
    ],
    ajustes_contables: [{ id: 1, estado: 'practica', fecha_inicio_contable: '2026-01-01', cuenta_tesoreria_defecto_id: 1, dias_max_efectivo: 3, dias_conciliacion: 3, fondo_caja: 0,
      cuenta_inventario_insumos_id: idCuenta('140505'), cuenta_inventario_empaques_id: idCuenta('145505'), cuenta_inventario_productos_id: idCuenta('143005'), cuenta_activos_id: idCuenta('152005'), marco_contable: 'por_definir' }],
    periodos_contables: [],
    tipos_comprobante: ['AP', 'VE', 'RC', 'CE', 'NC', 'TR', 'AJ', 'CO', 'PR', 'IN', 'DP', 'CI', 'NB'].map((codigo) => ({ codigo, ultimo_numero: 0 })),
    eventos_contables: [
      ['gasto', 'Gasto', 'Un gasto registrado en Finanzas.', 'CE'], ['ingreso', 'Otro ingreso', 'Un ingreso que no es venta.', 'RC'],
      ['cobro_pedido', 'Pago de un pedido', 'El cliente paga lo que debía.', 'RC'], ['aporte_capital', 'Aporte de capital', 'Un socio pone plata en la empresa.', 'RC'],
      ['venta_feria', 'Venta en feria', 'Venta de contado en una feria o evento.', 'VE'],
      ['traslado_tesoreria', 'Consignación o traslado', 'Plata que pasa de una caja o banco a otro.', 'TR'],
      ['sobrante_caja', 'Sobrante de caja', 'Al contar la caja hay más plata de la registrada.', 'AJ'],
      ['faltante_caja', 'Faltante de caja', 'Al contar la caja hay menos plata de la registrada.', 'AJ'],
      ['compra', 'Compra a proveedor', 'Lo comprado entra al inventario o al gasto y se le debe al proveedor.', 'CO'],
      ['pago_compra', 'Pago de una compra', 'Se le paga al proveedor lo que se le debía.', 'CE'],
      ['produccion', 'Producción', 'Se produce un lote: salen los insumos y entra el producto terminado con su costo.', 'PR'],
      ['costo_venta', 'Costo de lo vendido', 'Sale del inventario el producto que se vendió, al costo de su capa más antigua.', 'IN'],
      ['merma_inventario', 'Merma', 'Producto o insumo que se dañó o se perdió.', 'IN'],
      ['merma_accidente', 'Merma por accidente', 'Producto o insumo que se perdió por algo fuera de lo común. No es costo de lo vendido: va a un gasto aparte.', 'IN'],
      ['faltante_inventario', 'Faltante de inventario', 'Al contar hay menos de lo que decía el inventario.', 'IN'],
      ['sobrante_inventario', 'Sobrante de inventario', 'Al contar hay más de lo que decía el inventario, o entra algo sin compra.', 'IN'],
      ['ajuste_costo_inventario', 'Ajuste de costo de inventario', 'Diferencia entre un costo estimado y el real.', 'IN'],
      ['depreciacion', 'Depreciación de equipos', 'El desgaste de los equipos en un mes. Se registra al cerrar el mes.', 'DP'],
      ['provision_renta', 'Provisión de renta', 'El impuesto de renta estimado del año.', 'CI'],
      ['cierre_anual', 'Cierre del año', 'Las cuentas de resultado quedan en cero y el resultado pasa al patrimonio.', 'CI'],
      // Conciliación bancaria (fase 8)
      ['gasto_bancario', 'Gasto o comisión del banco', 'Desde la conciliación: lo que el banco cobra (cuota de manejo, comisiones).', 'NB'],
      ['gmf', 'Impuesto 4×1000', 'Desde la conciliación: el gravamen a los movimientos financieros que descuenta el banco.', 'NB'],
      ['rendimiento_bancario', 'Intereses que paga el banco', 'Desde la conciliación: los rendimientos que el banco abona a la cuenta.', 'NB'],
      ['otro_bancario', 'Otro movimiento del banco', 'Desde la conciliación: un movimiento del banco que va a la cuenta que se elija en el momento.', 'NB'],
    ].map(([codigo, nombre, descripcion, tipo_comprobante], i) => ({ codigo, nombre, descripcion, tipo_comprobante, orden: (i + 1) * 10 })),
    reglas_contables: [
      regla(1, 'gasto', 10, 'debito', 'categoria'), regla(2, 'gasto', 20, 'credito', 'tesoreria'),
      regla(3, 'ingreso', 10, 'debito', 'tesoreria'), regla(4, 'ingreso', 20, 'credito', 'categoria'),
      regla(5, 'cobro_pedido', 10, 'debito', 'tesoreria'), regla(6, 'cobro_pedido', 20, 'credito', 'fija', '130505', true),
      regla(7, 'aporte_capital', 10, 'debito', 'tesoreria'), regla(8, 'aporte_capital', 20, 'credito', 'fija', '310505', true),
      regla(9, 'venta_feria', 10, 'debito', 'tesoreria'), regla(10, 'venta_feria', 20, 'credito', 'producto_ingreso', null, false, 'venta'),
      regla(11, 'traslado_tesoreria', 10, 'debito', 'tesoreria', null, false, 'entra'), regla(12, 'traslado_tesoreria', 20, 'credito', 'tesoreria', null, false, 'sale'),
      regla(13, 'sobrante_caja', 10, 'debito', 'tesoreria'), regla(14, 'sobrante_caja', 20, 'credito', 'fija', '429505'),
      regla(15, 'faltante_caja', 10, 'debito', 'fija', '539595'), regla(16, 'faltante_caja', 20, 'credito', 'tesoreria'),
      regla(17, 'compra', 10, 'debito', 'insumo_inventario', null, false, 'insumo'), regla(18, 'compra', 20, 'debito', 'categoria', null, false, 'gasto'),
      regla(19, 'compra', 30, 'credito', 'fija', '220505', true),
      regla(20, 'pago_compra', 10, 'debito', 'fija', '220505', true), regla(21, 'pago_compra', 20, 'credito', 'tesoreria'),
      regla(22, 'compra', 12, 'debito', 'cuenta_del_item', null, false, 'activo'), regla(23, 'compra', 25, 'debito', 'fija', '240810', false, 'iva_descontable'),
      regla(24, 'compra', 27, 'debito', 'fija', '531520', false, 'retencion_asumida'), regla(25, 'compra', 35, 'credito', 'cuenta_del_item', null, true, 'retencion'),
      // Inventario valorizado (fase 4a)
      regla(26, 'produccion', 10, 'debito', 'fija', '710505', false, 'insumo'), regla(27, 'produccion', 20, 'credito', 'cuenta_del_item', null, false, 'insumo'),
      regla(28, 'produccion', 30, 'debito', 'cuenta_del_item', null, false, 'lote'), regla(29, 'produccion', 40, 'credito', 'fija', '710505', false, 'materiales'),
      regla(30, 'produccion', 50, 'credito', 'fija', '740505', false, 'servicios'),
      regla(31, 'costo_venta', 10, 'debito', 'producto_costo', null, false, 'costo'), regla(32, 'costo_venta', 20, 'credito', 'cuenta_del_item', null, false, 'salida'),
      regla(33, 'costo_venta', 30, 'debito', 'cuenta_del_item', null, false, 'entrada'), regla(34, 'costo_venta', 40, 'credito', 'producto_costo', null, false, 'costo_devuelto'),
      regla(35, 'merma_inventario', 10, 'debito', 'fija', '612095', false, 'costo'), regla(36, 'merma_inventario', 20, 'credito', 'cuenta_del_item', null, false, 'salida'),
      regla(37, 'faltante_inventario', 10, 'debito', 'fija', '539595', false, 'costo'), regla(38, 'faltante_inventario', 20, 'credito', 'cuenta_del_item', null, false, 'salida'),
      regla(39, 'sobrante_inventario', 10, 'debito', 'cuenta_del_item', null, false, 'entrada'), regla(40, 'sobrante_inventario', 20, 'credito', 'fija', '429505', false, 'valor'),
      regla(41, 'ajuste_costo_inventario', 10, 'debito', 'fija', '612099', false, 'mas'), regla(42, 'ajuste_costo_inventario', 20, 'credito', 'cuenta_del_item', null, false, 'mas'),
      regla(43, 'ajuste_costo_inventario', 30, 'debito', 'cuenta_del_item', null, false, 'menos'), regla(44, 'ajuste_costo_inventario', 40, 'credito', 'fija', '612099', false, 'menos'),
      regla(45, 'merma_accidente', 10, 'debito', 'fija', '539599', false, 'costo'), regla(46, 'merma_accidente', 20, 'credito', 'cuenta_del_item', null, false, 'salida'),
      regla(47, 'produccion', 60, 'credito', 'cuenta_del_item', null, false, 'indirecto'),
      // Impuestos de la venta (fase 6)
      regla(48, 'venta_feria', 30, 'credito', 'cuenta_del_item', null, false, 'impuesto_venta'),
      // Cierre, depreciación y renta (fase 7)
      regla(49, 'depreciacion', 10, 'debito', 'fija', '730510', false, 'planta'), regla(50, 'depreciacion', 20, 'debito', 'fija', '516005', false, 'administracion'),
      regla(51, 'depreciacion', 30, 'credito', 'fija', '159205'),
      regla(52, 'provision_renta', 10, 'debito', 'fija', '540505'), regla(53, 'provision_renta', 20, 'credito', 'fija', '240405'),
      regla(54, 'cierre_anual', 10, 'credito', 'fija', '360505', false, 'utilidad'), regla(55, 'cierre_anual', 20, 'debito', 'fija', '361005', false, 'perdida'),
      regla(56, 'cierre_anual', 30, 'credito', 'fija', '370505', false, 'utilidades_acumuladas'),
      regla(57, 'cierre_anual', 40, 'debito', 'fija', '371005', false, 'perdidas_acumuladas'),
      // Conciliación bancaria (fase 8): las cuentas fijas quedan por confirmar.
      regla(58, 'gasto_bancario', 10, 'debito', 'fija', '530505', false, 'total', true), regla(59, 'gasto_bancario', 20, 'credito', 'tesoreria'),
      regla(60, 'gmf', 10, 'debito', 'fija', '530505', false, 'total', true), regla(61, 'gmf', 20, 'credito', 'tesoreria'),
      regla(62, 'rendimiento_bancario', 10, 'debito', 'tesoreria'), regla(63, 'rendimiento_bancario', 20, 'credito', 'fija', '429505', false, 'total', true),
      regla(64, 'otro_bancario', 10, 'debito', 'tesoreria', null, false, 'entra'), regla(65, 'otro_bancario', 20, 'credito', 'cuenta_del_item', null, true, 'entra'),
      regla(66, 'otro_bancario', 30, 'debito', 'cuenta_del_item', null, true, 'sale'), regla(67, 'otro_bancario', 40, 'credito', 'tesoreria', null, false, 'sale'),
    ],
    traslados_tesoreria: [],
    arqueos_caja: [],
    // --- Compras (fase 3a) ---
    compras: [],
    compra_lineas: [],
    compra_pagos: [],
    // --- Impuestos (fase 3b): cifras sembradas "por confirmar" ---
    ajustes_tributarios: [{ id: 1, regimen_empresa: 'por_definir', iva_descontable: 'por_definir', rut_vigencia_meses: 12, tope_efectivo_uvt: 100,
      tarifa_renta: 35, tarifa_renta_confirmada: false }],
    // En la base se siembra la de 2026; aquí, la del año en curso para que las pruebas no dependan de la fecha.
    uvt: [{ anio: new Date().getFullYear(), valor: 52374, confirmado: false }],
    tarifas_retencion: [
      ['compras', 'declarante', 2.5, 10, '236540'], ['compras', 'no_declarante', 3.5, 10, '236540'],
      ['servicios', 'declarante', 4, 2, '236525'], ['servicios', 'no_declarante', 6, 2, '236525'],
      ['honorarios', 'juridica', 11, null, '236515'], ['honorarios', 'natural', 10, null, '236515'],
    ].map(([concepto, condicion, tarifa, base_min_uvt, codigo], i) => ({ id: i + 1, concepto, condicion, tarifa, base_min_uvt, cuenta_id: idCuenta(codigo), confirmado: false })),
    compra_retenciones: [],
    // --- Impuestos de venta e ICA (fase 6): sembrados "por confirmar" ---
    impuestos_venta: [
      { id: 1, nombre: 'IVA', tipo: 'iva', tarifa: 19, cuenta_id: idCuenta('240805'), suma_a_base_iva: null, confirmado: false, activo: true, codigo_instapos: null },
      { id: 2, nombre: 'Impuesto a ultraprocesados', tipo: 'otro', tarifa: 20, cuenta_id: idCuenta('249505'), suma_a_base_iva: null, confirmado: false, activo: true, codigo_instapos: null },
    ],
    producto_impuestos: [],
    ica_municipios: [
      { id: 1, municipio: 'Restrepo', departamento: 'Meta', base: 'ingresos', tarifa_por_mil: 4, confirmado: false, activo: true, nota: null },
      { id: 2, municipio: 'Medellín', departamento: 'Antioquia', base: 'cero', tarifa_por_mil: null, confirmado: false, activo: true, nota: null },
    ],
    activos_fijos: [],
    // --- Cierre, depreciación y estados financieros (fase 7) ---
    rubros_ef: RUBROS_EF.map(([codigo, estado, seccion, nombre, orden, actividad, prefijos, clase_defecto], i) => ({
      id: i + 1, codigo, estado, seccion, nombre, orden, actividad, prefijos, clase_defecto })),
    depreciaciones_mes: [],
    depreciacion_activos: [],
    cierres_anuales: [],
    provisiones_renta: [],
    // --- Conciliación bancaria (fase 8) ---
    extractos_bancarios: [],
    extracto_lineas: [],
    extracto_clasificaciones: [],
    conciliacion_partidas: [],
    comprobantes: [],
    comprobante_lineas: [],
    cola_contable: [],
    archivos: [],
    // Bucket «facturas»: el XML de cada factura cargada, <usuario>/<cufe>.xml.
    facturas: [],
    // --- Facturas por correo (fase 11): la bandeja y los archivos que sube la función ---
    facturas_recibidas: [],
    // Fase 12: seguimiento diario, conteos completos y lista de arranque.
    seguimiento_dias: [],
    tomas_fisicas: [],
    arranque_marcas: [],
    aperturas: [],
    apertura_tesoreria: [],
    apertura_socios: [],
    proveedor_items: [],
    estados_pedido: [
      ['recibido', 'Recibido', 10, 'info'], ['confirmado', 'Confirmado', 20, 'primary'], ['en_produccion', 'En producción', 30, 'warning'],
      ['listo', 'Listo', 40, 'success'], ['entregado', 'Entregado', 50, 'neutral'], ['cancelado', 'Cancelado', 60, 'danger'],
    ].map(([codigo, nombre, orden, color]) => ({ codigo, nombre, orden, color, es_final: ['entregado', 'cancelado'].includes(codigo), activo: true, descuenta_inventario: codigo === 'entregado' })),
  }
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
function jwt(id, correo) {
  const exp = Math.floor(Date.now() / 1000) + 3600
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, email: correo, role: 'authenticated', aud: 'authenticated', exp, session_id: 's1' })}.firma`
}
const usuarioAuth = (correo) => ({
  id: USUARIOS[correo].id, email: correo, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-11-29T00:00:00Z',
})

/** Filtros simples de PostgREST: col=eq.x, col=is.null */
function filtrar(filas, params) {
  let r = filas
  for (const [col, expr] of params) {
    if (['select', 'order', 'limit', 'on_conflict', 'columns'].includes(col)) continue
    const [op, ...resto] = expr.split('.')
    const valor = resto.join('.')
    if (op === 'eq') r = r.filter((f) => String(f[col]) === valor)
    else if (op === 'is' && valor === 'null') r = r.filter((f) => f[col] === null || f[col] === undefined)
    else if (op === 'in') {
      const lista = valor.slice(1, -1).split(',')
      r = r.filter((f) => lista.includes(String(f[col])))
    } else if (op === 'neq') r = r.filter((f) => String(f[col]) !== valor)
    else if (op === 'gte') r = r.filter((f) => String(f[col]) >= valor)
    else if (op === 'lte') r = r.filter((f) => String(f[col]) <= valor)
  }
  return r
}

/**
 * Instala el simulador en un contexto de Playwright. Devuelve el registro de
 * peticiones de escritura para verificar qué se envió.
 */
export async function simularSupabase(contexto) {
  const cuentas = JSON.parse(JSON.stringify(USUARIOS))
  const db = datosIniciales()
  // La propuesta de a qué concepto va cada cuenta, como en la migración.
  db.exogena_cuentas = db.cuentas_contables.filter((c) => c.activo && c.acepta_movimiento).flatMap((c) => {
    const k = c.codigo
    const fila = (formato, concepto, columna = 'valor') => ({ formato, cuenta_id: c.id, columna, concepto, confirmado: false })
    const r = []
    if (k.startsWith('2365')) r.push(fila('1001', null, 'retencion'))
    else if (k.startsWith('1405') || k.startsWith('1455')) r.push(fila('1001', '5007'))
    else if (k.startsWith('15') && !k.startsWith('1592')) r.push(fila('1001', '5008'))
    else if ((c.clase === 5 && !k.startsWith('54') && !k.startsWith('5160') && !k.startsWith('5260') && !k.startsWith('539')) || (c.clase === 7 && !k.startsWith('7105') && !k.startsWith('7305'))) {
      r.push(fila('1001', k.startsWith('5135') ? '5004' : '5016'))
    }
    if (c.clase === 4) r.push(fila('1007', k.startsWith('41') ? '4001' : '4002'))
    if (k.startsWith('1305')) r.push(fila('1008', '1315'))
    if (k.startsWith('22')) r.push(fila('1009', '2201'))
    if (k.startsWith('31')) r.push(fila('1010', null))
    return r
  }).map((f, i) => ({ id: i + 1, ...f }))
  const escrituras = []
  // fallarFacturar: true = InstaPOS no responde; 'respuesta' = recibe la solicitud pero la respuesta se pierde.
  // correo: los archivos que dejó la función «recibir-factura» ('facturas/correo/<cufe>.xml' → bytes).
  const control = { fallarSubidas: false, fallarFacturar: false, instaposSinConfigurar: false, instapos: new Map(), correo: new Map() }
  let correoActual = null

  const anidarProducto = (p) => ({
    ...p,
    presentaciones: db.presentaciones.filter((pr) => pr.producto_id === p.id).map((pr) => {
      const receta = db.recetas.find((r) => r.presentacion_id === pr.id)
      return {
        ...pr,
        recetas: receta
          ? { ...receta, receta_lineas: db.receta_lineas.filter((l) => l.receta_id === receta.id).map((l) => ({ ...l, insumos: anidarInsumo(db.insumos.find((i) => i.id === l.insumo_id)) })) }
          : null,
      }
    }),
  })
  const anidarInsumo = (i) => ({ ...i, insumo_costos: db.insumo_costos.find((c) => c.insumo_id === i.id) ?? null })

  const ahora = () => new Date().toISOString()
  const perfilActual = () => ({ ...perfilBase, ...cuentas[correoActual]?.perfil })
  const puedePedidos = () => {
    const pf = perfilActual()
    return pf.activo && (pf.rol === 'admin' || (pf.rol === 'operador' && pf.perm_pedidos))
  }

  // Igual que privado.precio_para
  function precioPara(clienteId, presentacionId, cantidad) {
    const r = db.reglas_precio
      .filter((x) => x.estado === 'activa' && x.aplica_automaticamente && x.periodo === 'pedido' && x.canal === 'mayorista' &&
        (x.cliente_id === clienteId || x.cliente_id === null) && (x.presentacion_id === presentacionId || x.presentacion_id === null) &&
        (x.cantidad_min === null || cantidad >= x.cantidad_min) && (x.cantidad_max === null || cantidad <= x.cantidad_max))
      .sort((a, b) => (a.cliente_id === null) - (b.cliente_id === null) || (a.presentacion_id === null) - (b.presentacion_id === null) ||
        (b.cantidad_min ?? -1) - (a.cantidad_min ?? -1) || a.id - b.id)[0]
    return r ? { precio: r.precio_unitario, regla: r.id } : { precio: null, regla: null }
  }
  const pedidoCerrado = (pedidoId) => {
    const p = db.pedidos.find((x) => x.id === pedidoId)
    return p && db.estados_pedido.find((e) => e.codigo === p.estado)?.es_final
  }
  // Igual que los triggers fijar_precio_linea y recalcular_total_pedido
  function fijarPrecio(linea) {
    const pedido = db.pedidos.find((x) => x.id === linea.pedido_id)
    if (!puedePedidos() || !linea.precio_manual) {
      const { precio, regla } = precioPara(pedido.cliente_id, linea.presentacion_id, linea.cantidad)
      Object.assign(linea, { precio_manual: false, precio_unitario: precio, regla_precio_id: regla })
    } else {
      linea.regla_precio_id = null
    }
    Object.assign(linea, { descuento: 0, subtotal: linea.precio_unitario === null ? null : linea.cantidad * linea.precio_unitario })
  }
  function recalcular(pedidoId) {
    const p = db.pedidos.find((x) => x.id === pedidoId)
    if (!p) return
    const ls = db.pedido_lineas.filter((l) => l.pedido_id === pedidoId)
    // Igual que privado.repartir_descuento_pedido
    const conPrecio = ls.filter((l) => l.precio_unitario !== null)
    const brutos = conPrecio.map((l) => l.cantidad * l.precio_unitario)
    const descuento = p.descuento_tipo ? { tipo: p.descuento_tipo, valor: p.descuento_valor } : null
    const partes = repartirDescuento(brutos, valorDescuento(brutos.reduce((s, b) => s + b, 0), descuento))
    conPrecio.forEach((l, i) => Object.assign(l, { descuento: partes[i], subtotal: brutos[i] - partes[i] }))
    p.total = ls.reduce((s, l) => s + (l.subtotal ?? 0), 0)
    p.precio_pendiente = ls.some((l) => l.precio_unitario === null)
  }
  const sigId = (tabla) => Math.max(0, ...db[tabla].map((f) => f.id ?? 0)) + 1
  const puede = (permiso) => {
    const pf = perfilActual()
    return pf.activo && (pf.rol === 'admin' || (pf.rol === 'operador' && pf[`perm_${permiso}`]))
  }
  const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date())

  // --- Contabilidad: una versión mínima del motor de la base ---------------
  const veContabilidad = () => puede('contabilidad') || (perfilActual().activo && perfilActual().rol === 'contador')
  const cuentaPorCodigo = (codigo) => db.cuentas_contables.find((c) => c.codigo === codigo)
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
  // Igual que monet.asiento_de_cierre: solo el cierre del año asienta en un mes cerrado.
  let asientoDeCierre = false
  // Igual que privado.asentar: periodo abierto, consecutivo por tipo y líneas.
  function asentar(tipo, fecha, descripcion, lineas, extra = {}) {
    const [anio, mes] = fecha.split('-').map(Number)
    let periodo = db.periodos_contables.find((x) => x.anio === anio && x.mes === mes)
    if (periodo?.estado === 'cerrado' && !asientoDeCierre) throw new Error(`El mes de ${MESES[mes - 1]} de ${anio} está cerrado.`)
    const debitos = lineas.reduce((t, l) => t + (l.debito ?? 0), 0)
    const creditos = lineas.reduce((t, l) => t + (l.credito ?? 0), 0)
    // En centavos: los impuestos de la venta traen decimales.
    if (Math.round(debitos * 100) !== Math.round(creditos * 100) || debitos <= 0) throw new Error('El comprobante no cuadra: los débitos y los créditos deben sumar lo mismo.')
    if (!periodo) {
      periodo = { id: sigId('periodos_contables'), anio, mes, estado: 'abierto', cerrado_en: null }
      db.periodos_contables.push(periodo)
    }
    if (extra.reversa_de != null) soltarConciliacion(extra.reversa_de)
    const consecutivo = db.tipos_comprobante.find((x) => x.codigo === tipo)
    consecutivo.ultimo_numero += 1
    const c = { id: sigId('comprobantes'), tipo, numero: consecutivo.ultimo_numero, fecha, periodo_id: periodo.id, descripcion, evento: null,
      origen_tabla: null, origen_id: null, reversa_de: null, client_uuid: null, creado_en: ahora(), ...extra }
    db.comprobantes.push(c)
    lineas.forEach((l, i) => db.comprobante_lineas.push({ id: sigId('comprobante_lineas'), comprobante_id: c.id, orden: i + 1,
      tercero_id: null, debito: 0, credito: 0, detalle: null, ...l }))
    return c.id
  }
  // --- Apertura (fase 13): igual que privado.valores_apertura y privado.contabilizar_apertura ---
  function valoresApertura(fecha) {
    const aj = db.ajustes_contables[0]
    const cuentaDe = (c) => c.cuenta_id ?? (c.insumo_id == null ? aj.cuenta_inventario_productos_id
      : db.insumos.find((i) => i.id === c.insumo_id)?.tipo === 'empaque' ? aj.cuenta_inventario_empaques_id : aj.cuenta_inventario_insumos_id)
    const porCuenta = new Map()
    const porItem = new Map()
    const sumar = (c, cantidad, valor, estimado) => {
      const k = cuentaDe(c)
      porCuenta.set(k, (porCuenta.get(k) ?? 0) + valor)
      const llave = `${c.insumo_id}|${c.presentacion_id}`
      const it = porItem.get(llave) ?? { cantidad: 0, valor: 0, estimado: false }
      porItem.set(llave, { cantidad: it.cantidad + cantidad, valor: it.valor + valor, estimado: it.estimado || estimado })
    }
    db.inventario_capas.filter((c) => c.fecha < fecha).forEach((c) => sumar(c, c.cantidad, c.costo_total, c.estimado && c.origen !== 'descubierto'))
    db.inventario_consumos.filter((x) => x.fecha < fecha).forEach((x) => {
      const c = db.inventario_capas.find((y) => y.id === x.capa_id)
      if (c) sumar(c, -x.cantidad, -x.costo, false)
    })
    const items = [...porItem.values()]
    return {
      inventario: [...porCuenta].filter(([, v]) => r2(v) !== 0).map(([cuenta_id, v]) => {
        const k = db.cuentas_contables.find((c) => c.id === cuenta_id)
        return { cuenta_id, codigo: k?.codigo, nombre: k?.nombre, valor: r2(v) }
      }).sort((x, y) => String(x.codigo).localeCompare(String(y.codigo))),
      sin_costo: items.filter((i) => i.cantidad > 0 && i.valor <= 0).length,
      estimados: items.filter((i) => i.cantidad > 0 && i.valor > 0 && i.estimado).length,
      equipos: db.activos_fijos.filter((f) => f.estado !== 'anulado' && f.fecha_compra < fecha).map((f) => ({ id: f.id, descripcion: f.descripcion,
        fecha_compra: f.fecha_compra, costo: f.costo, desgaste: f.depreciacion_inicial ?? 0, cuenta_id: f.cuenta_id ?? aj.cuenta_activos_id })),
    }
  }
  function datosApertura(fecha) {
    const aj = db.ajustes_contables[0]
    const a = db.aperturas.find((x) => x.fecha === fecha)
    const comp = a?.comprobante_id ? db.comprobantes.find((k) => k.id === a.comprobante_id && !db.comprobantes.some((r) => r.reversa_de === k.id)) : null
    return {
      fecha, inicio: aj.fecha_inicio_contable, estado_contabilidad: aj.estado,
      estado: !a ? 'sin_preparar' : comp ? 'registrada' : fecha === aj.fecha_inicio_contable ? 'sin_registrar' : 'preparada',
      comprobante: comp ? { id: comp.id, tipo: comp.tipo, numero: comp.numero } : null,
      nota: a?.nota ?? null, actualizado_en: a?.actualizado_en ?? null,
      tesoreria: db.cuentas_tesoreria.filter((k) => k.activo).map((k) => ({ cuenta_tesoreria_id: k.id, nombre: k.nombre,
        valor: a ? (db.apertura_tesoreria.find((t) => t.apertura_id === a.id && t.cuenta_tesoreria_id === k.id)?.valor ?? null) : null })),
      socios: a ? db.apertura_socios.filter((x) => x.apertura_id === a.id).sort((x, y) => x.orden - y.orden)
        .map((x) => ({ tercero_id: x.tercero_id, nombre: db.terceros.find((t) => t.id === x.tercero_id)?.nombre, porcentaje: x.porcentaje })) : [],
      socios_disponibles: db.terceros.filter((t) => t.es_socio).map((t) => ({ id: t.id, nombre: t.nombre })).sort((x, y) => x.nombre.localeCompare(y.nombre)),
      valores: valoresApertura(fecha),
    }
  }
  function contabilizarApertura(a) {
    const vigente = a.comprobante_id && db.comprobantes.find((k) => k.id === a.comprobante_id && !db.comprobantes.some((r) => r.reversa_de === k.id))
    if (vigente) {
      const lineas = db.comprobante_lineas.filter((l) => l.comprobante_id === vigente.id)
        .map((l) => ({ cuenta_id: l.cuenta_id, tercero_id: l.tercero_id, debito: l.credito, credito: l.debito, detalle: l.detalle }))
      asentar(vigente.tipo, vigente.fecha, `Reversa de ${vigente.tipo}-${vigente.numero}: Se corrigió la apertura · ${vigente.descripcion}`, lineas,
        { origen_tabla: 'aperturas', origen_id: a.id, reversa_de: vigente.id })
    }
    a.comprobante_id = null
    const v = valoresApertura(a.fecha)
    const lineas = []
    db.apertura_tesoreria.filter((t) => t.apertura_id === a.id && t.valor > 0).forEach((t) => {
      const k = db.cuentas_tesoreria.find((x) => x.id === t.cuenta_tesoreria_id)
      lineas.push({ cuenta_id: k.cuenta_id, debito: t.valor, detalle: `Dinero en ${k.nombre}` })
    })
    v.inventario.filter((i) => i.valor > 0).forEach((i) => lineas.push({ cuenta_id: i.cuenta_id, debito: i.valor, detalle: 'Inventario inicial' }))
    v.equipos.forEach((e) => lineas.push({ cuenta_id: e.cuenta_id, debito: e.costo, detalle: 'Equipos que ya tenía el negocio' }))
    const desgaste = v.equipos.reduce((t, e) => t + e.desgaste, 0)
    if (desgaste > 0) lineas.push({ cuenta_id: cuentaPorCodigo('159205').id, credito: desgaste, detalle: 'Lo ya desgastado de los equipos' })
    const neto = r2(lineas.reduce((t, l) => t + (l.debito ?? 0), 0) - desgaste)
    const socios = db.apertura_socios.filter((x) => x.apertura_id === a.id).sort((x, y) => x.orden - y.orden)
    if (neto <= 0 || socios.length === 0) return null
    let repartido = 0
    socios.forEach((x, i) => {
      const valor = i === socios.length - 1 ? r2(neto - repartido) : r2((neto * x.porcentaje) / 100)
      repartido = r2(repartido + valor)
      if (valor > 0) lineas.push({ cuenta_id: cuentaPorCodigo('310505').id, tercero_id: x.tercero_id, credito: valor,
        detalle: `Aporte de ${db.terceros.find((t) => t.id === x.tercero_id)?.nombre}` })
    })
    a.comprobante_id = asentar('AP', a.fecha, 'Apertura: lo que el negocio tiene al empezar, aportado por los socios', lineas,
      { origen_tabla: 'aperturas', origen_id: a.id })
    return a.comprobante_id
  }
  // --- Exógena (fase 10a): la misma atribución que privado.exogena_lineas y privado.exogena ---
  const terceroDeCliente = (id) => db.clientes.find((c) => c.id === id)?.tercero_id ?? db.terceros.find((t) => t.cliente_id === id)?.id ?? null
  function lineasExogena(desde, hasta) {
    const out = []
    for (const c of db.comprobantes) {
      if ((desde && c.fecha < desde) || c.fecha > hasta || c.evento === 'cierre_anual') continue
      const lineas = db.comprobante_lineas.filter((l) => l.comprobante_id === c.id)
      const con = [...new Set(lineas.map((l) => l.tercero_id).filter((t) => t != null))]
      const unico = con.length === 1 ? con[0] : null
      let origen = null
      if (c.origen_tabla === 'compras') origen = db.compras.find((x) => x.id === c.origen_id)?.tercero_id ?? null
      else if (c.origen_tabla === 'compra_pagos') {
        const pago = db.compra_pagos.find((x) => x.id === c.origen_id)
        origen = pago ? (db.compras.find((x) => x.id === pago.compra_id)?.tercero_id ?? null) : null
      } else if (c.origen_tabla === 'pedidos') origen = terceroDeCliente(db.pedidos.find((x) => x.id === c.origen_id)?.cliente_id)
      else if (c.origen_tabla === 'movimientos_financieros') {
        const m = db.movimientos_financieros.find((x) => x.id === c.origen_id)
        origen = m ? (m.tercero_id ?? (m.pedido_id ? terceroDeCliente(db.pedidos.find((x) => x.id === m.pedido_id)?.cliente_id) : null)) : null
      }
      for (const l of lineas) {
        const tercero = l.tercero_id ?? unico ?? origen
        out.push({ comprobante_id: c.id, fecha: c.fecha, origen_tabla: c.origen_tabla, origen_id: c.origen_id, descripcion: c.descripcion,
          cuenta_id: l.cuenta_id, tercero_id: tercero,
          destino: tercero != null ? 'tercero' : c.origen_tabla === 'evento_ventas' ? 'consumidor_final' : 'sin_identificar',
          operacion: ['compras', 'movimientos_financieros'].includes(c.origen_tabla) || (c.origen_tabla == null && (l.tercero_id ?? unico) != null),
          debito: l.debito ?? 0, credito: l.credito ?? 0 })
      }
    }
    return out
  }
  const conceptoMayor = (e, comprobante) => e.filter((p) => p.comprobante_id === comprobante && ['valor', 'no_deducible'].includes(p.columna) && p.concepto)
    .sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor) || a.concepto.localeCompare(b.concepto))[0]?.concepto ?? null
  function baseExogena(anio, formato) {
    const saldo = ['1008', '1009', '1010'].includes(formato)
    const x = lineasExogena(saldo ? null : `${anio}-01-01`, `${anio}-12-31`).flatMap((l) => {
      const ec = db.exogena_cuentas.find((k) => k.formato === formato && k.cuenta_id === l.cuenta_id)
      if (!ec) return []
      const valor = ec.columna === 'retencion' ? l.credito - l.debito : ec.columna === 'asumida' ? l.debito - l.credito
        : ['1001', '1003', '1005', '1008'].includes(formato) ? l.debito - l.credito : l.credito - l.debito
      return [{ ...l, columna: ec.columna, concepto: ec.concepto, valor, cuenta: formato !== '1001' || l.operacion }]
    })
    return x.map((p) => (['valor', 'no_deducible'].includes(p.columna) ? p : { ...p, concepto: conceptoMayor(x, p.comprobante_id) }))
  }
  function verExogena(anio, f) {
    const formato = f.formato
    const aj = db.ajustes_exogena[0]
    const u = db.uvt.find((x) => x.anio === anio && x.confirmado)
    const uvt = u ? u.valor : null
    const tope = f.tope_uvt != null && uvt != null ? r2(f.tope_uvt * uvt) : null
    const e = baseExogena(anio, formato)
    const grupos = new Map()
    const grupo = (tercero_id, destino, concepto) => {
      const k = `${tercero_id}|${destino}|${concepto}`
      if (!grupos.has(k)) grupos.set(k, { tercero_id, destino, concepto, valor: 0, no_deducible: 0, iva_costo: 0, retencion: 0, asumida: 0 })
      return grupos.get(k)
    }
    for (const p of e) if (p.destino !== 'sin_identificar' && p.cuenta) grupo(p.tercero_id, p.destino, p.concepto)[p.columna] += p.valor
    if (formato === '1001') {
      for (const c of db.comprobantes.filter((k) => k.origen_tabla === 'compras' && k.fecha >= `${anio}-01-01` && k.fecha <= `${anio}-12-31`)) {
        const co = db.compras.find((x) => x.id === c.origen_id)
        if (!co || co.iva_descontable || !(co.iva > 0)) continue
        grupo(co.tercero_id, 'tercero', conceptoMayor(e, c.id)).iva_costo += c.reversa_de == null ? co.iva : -co.iva
      }
    }
    const utiles = [...grupos.values()].filter((g) => g.valor || g.no_deducible || g.iva_costo || g.retencion || g.asumida)
    const porTercero = new Map()
    for (const g of utiles.filter((x) => x.destino === 'tercero')) {
      const t = porTercero.get(g.tercero_id) ?? { total: 0, ret: false }
      t.total += Math.abs(g.valor) + Math.abs(g.no_deducible) + Math.abs(g.iva_costo)
      t.ret ||= g.retencion !== 0 || g.asumida !== 0
      porTercero.set(g.tercero_id, t)
    }
    const menor = (g) => g.destino === 'consumidor_final'
      || (tope != null && g.destino === 'tercero' && !porTercero.get(g.tercero_id).ret && porTercero.get(g.tercero_id).total < tope)
    const sumas = (gs) => Object.fromEntries(['valor', 'no_deducible', 'iva_costo', 'retencion', 'asumida'].map((k) => [k, r2(gs.reduce((s, g) => s + g[k], 0))]))
    const cuantias = new Map()
    for (const g of utiles.filter(menor)) cuantias.set(g.concepto, [...(cuantias.get(g.concepto) ?? []), g])
    const filas = [
      ...utiles.filter((g) => !menor(g)).map((g) => ({ ...g, cuantias: false })),
      ...[...cuantias.entries()].map(([concepto, gs]) => ({ concepto, tercero_id: null, cuantias: true, ...sumas(gs) })),
    ].map((g) => {
      const t = g.cuantias ? null : db.terceros.find((x) => x.id === g.tercero_id)
      return {
        concepto: g.concepto, cuantias_menores: g.cuantias, tercero_id: t?.id ?? null,
        tipo_documento: g.cuantias ? f.cuantias_tipo_documento : (aj.tipos_documento[t?.tipo_documento] ?? t?.tipo_documento ?? null),
        tipo_documento_app: t?.tipo_documento ?? null,
        numero_documento: g.cuantias ? f.cuantias_numero : (t?.numero_documento ?? null),
        digito_verificacion: t?.tipo_documento === 'NIT' ? t.digito_verificacion : null,
        tipo_persona: t?.tipo_persona ?? null, primer_apellido: t?.primer_apellido ?? null, segundo_apellido: t?.segundo_apellido ?? null,
        primer_nombre: t?.primer_nombre ?? null, otros_nombres: t?.otros_nombres ?? null,
        nombre: g.cuantias ? f.cuantias_nombre : (t?.nombre ?? null), direccion: t?.direccion ?? null,
        municipio_codigo: t?.municipio_codigo ?? null, departamento_codigo: t?.municipio_codigo?.slice(0, 2) ?? null,
        pais_codigo: t?.pais_codigo ?? (['NIT', 'CC', 'CE'].includes(t?.tipo_documento) ? aj.pais_colombia : null),
        valor: r2(g.valor), no_deducible: r2(g.no_deducible), iva_mayor_valor: r2(g.iva_costo), retencion: r2(g.retencion), asumida: r2(g.asumida),
      }
    }).sort((a, b) => (a.concepto ?? '\uffff').localeCompare(b.concepto ?? '\uffff') || Number(a.cuantias_menores) - Number(b.cuantias_menores)
      || (a.nombre ?? '').localeCompare(b.nombre ?? ''))
    const total = filas.reduce((s, x) => s + x.valor + x.no_deducible, 0)
    if (formato === '1010' && total !== 0) filas.forEach((x) => { x.porcentaje = Math.round((x.valor * 100 / total) * 10000) / 10000 })
    const sin = new Map()
    for (const p of e.filter((x) => x.destino === 'sin_identificar' && x.cuenta)) {
      const s0 = sin.get(p.comprobante_id) ?? { comprobante_id: p.comprobante_id, origen_tabla: p.origen_tabla, origen_id: p.origen_id, fecha: p.fecha,
        descripcion: p.descripcion, valor: 0, puede_asignarse: p.origen_tabla === 'movimientos_financieros' }
      s0.valor = r2(s0.valor + p.valor)
      sin.set(p.comprobante_id, s0)
    }
    const cruce = db.exogena_cuentas.filter((k) => k.formato === formato).map((k) => {
      const ls = e.filter((p) => p.cuenta_id === k.cuenta_id && p.columna === k.columna)
      const suma = (fn) => r2(ls.filter(fn).reduce((s, p) => s + p.valor, 0))
      const c = db.cuentas_contables.find((x) => x.id === k.cuenta_id)
      return { cuenta_id: k.cuenta_id, cuenta_codigo: c.codigo, cuenta: c.nombre, columna: k.columna, mayor: suma(() => true),
        reportado: suma((p) => p.destino !== 'sin_identificar' && p.cuenta), sin_identificar: suma((p) => p.destino === 'sin_identificar' && p.cuenta),
        otros: suma((p) => !p.cuenta) }
    }).sort((a, b) => a.cuenta_codigo.localeCompare(b.cuenta_codigo))
    return {
      anio, formato, nombre: f.nombre, usa_concepto: f.usa_concepto, tope_uvt: f.tope_uvt, uvt, tope, confirmado: f.confirmado,
      ajustes_confirmados: aj.confirmado,
      conceptos_por_confirmar: db.exogena_conceptos.filter((c) => c.formato === formato && !c.confirmado).length,
      cuentas_por_confirmar: db.exogena_cuentas.filter((c) => c.formato === formato && !c.confirmado).length,
      cuentas_sin_concepto: f.usa_concepto ? db.exogena_cuentas.filter((c) => c.formato === formato && ['valor', 'no_deducible'].includes(c.columna) && !c.concepto).length : 0,
      filas, sin_identificar: [...sin.values()].filter((x) => x.valor !== 0).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.comprobante_id - b.comprobante_id),
      cruce,
    }
  }
  function tercerosExogena(anio) {
    const por = new Map()
    for (const f of db.exogena_formatos) {
      for (const p of baseExogena(anio, f.formato).filter((x) => x.destino === 'tercero' && x.cuenta && x.tercero_id != null)) {
        const t = por.get(p.tercero_id) ?? { suma: 0, formatos: new Set() }
        t.suma += Math.abs(p.valor)
        t.formatos.add(f.formato)
        por.set(p.tercero_id, t)
      }
    }
    const campos = ['id', 'nombre', 'tipo_documento', 'numero_documento', 'digito_verificacion', 'tipo_persona', 'primer_apellido', 'segundo_apellido',
      'primer_nombre', 'otros_nombres', 'direccion', 'municipio', 'municipio_codigo', 'pais_codigo']
    return [...por.entries()].filter(([, t]) => t.suma !== 0).map(([id, t]) => {
      const x = db.terceros.find((k) => k.id === id)
      return { ...Object.fromEntries(campos.map((k) => [k, x[k] ?? null])), formatos: [...t.formatos].sort() }
    }).sort((a, b) => a.nombre.localeCompare(b.nombre))
  }

  // Igual que la matriz para gasto, ingreso y cobro de pedido.
  function contabilizarMovimiento(m) {
    const cat = db.categorias_finanzas.find((c) => c.id === m.categoria_id)
    if (!cat) throw new Error('El registro no tiene categoría.')
    const metodo = db.metodos_pago.find((x) => x.id === m.metodo_pago_id)
    const tesoreria = metodo ? metodo.cuenta_tesoreria_id : db.ajustes_contables[0].cuenta_tesoreria_defecto_id
    if (tesoreria === null) {
      throw new Error(metodo ? `El método de pago «${metodo.nombre}» no tiene caja o banco asignado.`
        : 'El registro no tiene método de pago y no hay una caja definida para ese caso.')
    }
    const caja = db.cuentas_tesoreria.find((t) => t.id === tesoreria).cuenta_id
    const cobro = m.tipo === 'ingreso' && m.pedido_id
    if (!cobro && cat.cuenta_id === null) throw new Error(`La categoría «${cat.nombre}» no tiene cuenta contable asignada.`)
    const contra = cobro ? cuentaPorCodigo('130505').id : cat.cuenta_id
    const tercero = cobro ? (db.terceros.find((t) => t.cliente_id === db.pedidos.find((x) => x.id === m.pedido_id)?.cliente_id)?.id ?? null) : null
    const lineas = m.tipo === 'gasto'
      ? [{ cuenta_id: contra, debito: m.valor }, { cuenta_id: caja, credito: m.valor }]
      : [{ cuenta_id: caja, debito: m.valor }, { cuenta_id: contra, credito: m.valor, tercero_id: tercero }]
    return asentar(m.tipo === 'gasto' ? 'CE' : 'RC', m.fecha, m.concepto, lineas,
      { evento: m.tipo === 'gasto' ? 'gasto' : cobro ? 'cobro_pedido' : 'ingreso', origen_tabla: 'movimientos_financieros', origen_id: m.id })
  }
  const fechaBogota = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(iso))
  // Igual que privado.tesoreria_de_pago: sin método, la caja por defecto.
  const tesoreriaDePago = (metodoId) =>
    metodoId == null ? db.ajustes_contables[0].cuenta_tesoreria_defecto_id : (db.metodos_pago.find((x) => x.id === metodoId)?.cuenta_tesoreria_id ?? null)
  const cuentaDeTesoreria = (id) => db.cuentas_tesoreria.find((t) => t.id === id)
  // --- Impuestos de la venta (fase 6) ---------------------------------------
  // Igual que privado.liquidar_venta: el impuesto va dentro del precio. Con
  // enteros (centavos y milésimas de punto) para que dé lo mismo que la base.
  function liquidarVenta(total, impuestos) {
    const milesimas = (tarifa) => BigInt(Math.round(tarifa * 1000))
    const CIEN_MIL = 100_000n
    const ivas = impuestos.filter((i) => i.tipo === 'iva')
    const otros = impuestos.filter((i) => i.tipo !== 'iva')
    if (ivas.length > 1) throw new Error('Un producto no puede llevar dos IVA a la vez. Deja uno solo en Contabilidad › Configuración › Impuestos.')
    const sinDefinir = otros.find((i) => i.suma_a_base_iva === null)
    if (ivas.length === 1 && sinDefinir) {
      throw new Error(`Falta decir si «${sinDefinir.nombre}» hace parte de la base del IVA. Complétalo en Contabilidad › Configuración › Impuestos.`)
    }
    const iva = ivas.reduce((t, i) => t + milesimas(i.tarifa), 0n)
    const suma = otros.reduce((t, i) => t + milesimas(i.tarifa), 0n)
    const enBase = otros.filter((i) => i.suma_a_base_iva).reduce((t, i) => t + milesimas(i.tarifa), 0n)
    const den = 10_000_000_000n + suma * CIEN_MIL + iva * (CIEN_MIL + enBase)
    const centavos = BigInt(Math.round(total * 100))
    let restante = centavos
    const salida = impuestos.map((i) => {
      const num = centavos * milesimas(i.tarifa) * (i.tipo === 'iva' ? CIEN_MIL + enBase : CIEN_MIL)
      const valor = (2n * num + den) / (2n * den)
      restante -= valor
      return { ...i, valor: Number(valor) / 100 }
    })
    return { ingreso: Number(restante) / 100, impuestos: salida }
  }
  // La respuesta vigente es la de mayor «desde» que no pase de la fecha.
  const respuestaVigente = (productoId, canal, impuestoId, fecha) =>
    db.producto_impuestos.filter((x) => x.producto_id === productoId && x.canal === canal && x.impuesto_id === impuestoId && (fecha == null || x.desde <= fecha))
      .sort((a, b) => b.desde.localeCompare(a.desde))[0] ?? null
  const impuestosDeProducto = (productoId, canal, fecha) =>
    db.impuestos_venta.filter((i) => respuestaVigente(productoId, canal, i.id, fecha)?.aplica)
  const textoTarifa = (tarifa) => String(tarifa).replace('.', ',')
  // Crédito menos débito de un grupo de cuentas, como privado.movimiento_cuentas.
  const movimientoCuentas = (ids, desde, hasta) => Math.round(lineasConFecha()
    .filter((l) => ids.includes(l.cuenta_id) && (desde == null || l.comprobante.fecha >= desde) && l.comprobante.fecha <= hasta)
    .reduce((t, l) => t + l.credito - l.debito, 0) * 100) / 100
  function informeImpuestos(desde, hasta) {
    const cuenta = (id) => db.cuentas_contables.find((c) => c.id === id)
    const unicos = (ids) => [...new Set(ids)]
    const ret = unicos([...db.tarifas_retencion.map((t) => t.cuenta_id), ...db.compra_retenciones.map((r) => r.cuenta_id)])
    const grupos = new Map()
    for (const k of db.comprobantes.filter((x) => x.origen_tabla === 'compras' && x.evento === 'compra' && x.fecha >= desde && x.fecha <= hasta)) {
      const c = db.compras.find((x) => x.id === k.origen_id)
      const signo = k.reversa_de === null ? 1 : -1
      for (const r of db.compra_retenciones.filter((x) => x.compra_id === c.id)) {
        const clave = `${r.concepto}|${r.tarifa}|${r.cuenta_id}|${c.tercero_id}`
        const t = db.terceros.find((x) => x.id === c.tercero_id)
        const f = grupos.get(clave) ?? { concepto: r.concepto, tarifa: r.tarifa, cuenta_codigo: cuenta(r.cuenta_id).codigo, cuenta: cuenta(r.cuenta_id).nombre,
          tercero_id: c.tercero_id, tercero: t.nombre, documento: t.numero_documento, base: 0, valor: 0 }
        f.base += signo * r.base
        f.valor += signo * r.valor
        grupos.set(clave, f)
      }
    }
    const filas = [...grupos.values()].filter((f) => f.valor !== 0)
      .sort((a, b) => a.concepto.localeCompare(b.concepto) || a.tercero.localeCompare(b.tercero) || a.tarifa - b.tarifa)
    const retPeriodo = movimientoCuentas(ret, desde, hasta)
    const diaAntes = new Date(new Date(`${desde}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10)
    const retAntes = movimientoCuentas(ret, null, diaAntes)
    const iva = unicos(db.impuestos_venta.filter((i) => i.tipo === 'iva').map((i) => i.cuenta_id))
    const desc = unicos(db.reglas_contables.filter((r) => r.evento === 'compra' && r.importe === 'iva_descontable' && r.cuenta_id !== null).map((r) => r.cuenta_id))
    const generado = movimientoCuentas(iva, desde, hasta)
    const descontable = -movimientoCuentas(desc, desde, hasta)
    const otros = unicos(db.impuestos_venta.filter((i) => i.tipo === 'otro').map((i) => i.cuenta_id)).map((id) => ({
      cuenta_codigo: cuenta(id).codigo, cuenta: cuenta(id).nombre,
      nombre: db.impuestos_venta.filter((i) => i.tipo === 'otro' && i.cuenta_id === id).map((i) => i.nombre).join(', '),
      valor: movimientoCuentas([id], desde, hasta), saldo: movimientoCuentas([id], null, hasta),
    })).sort((a, b) => a.cuenta_codigo.localeCompare(b.cuenta_codigo))
    const cuentasIca = db.cuentas_contables.filter((c) => c.clase === 4 && c.acepta_movimiento)
      .map((c) => ({ id: c.id, codigo: c.codigo, nombre: c.nombre, suma_ica: c.suma_ica ?? null, valor: movimientoCuentas([c.id], desde, hasta) }))
      .filter((q) => q.valor !== 0 || q.suma_ica !== null).sort((a, b) => a.codigo.localeCompare(b.codigo))
    const sumar = (lista) => Math.round(lista.reduce((t, q) => t + q.valor, 0) * 100) / 100
    const base = sumar(cuentasIca.filter((q) => q.suma_ica))
    return {
      desde, hasta,
      retenciones: { filas, otros_movimientos: Math.round((retPeriodo - sumar(filas)) * 100) / 100, total_periodo: retPeriodo, saldo_anterior: retAntes,
        saldo_final: Math.round((retAntes + retPeriodo) * 100) / 100 },
      iva: { generado, descontable, diferencia: Math.round((generado - descontable) * 100) / 100, saldo: movimientoCuentas(unicos([...iva, ...desc]), null, hasta) },
      otros,
      ica: {
        base, cuentas: cuentasIca, por_definir: sumar(cuentasIca.filter((q) => q.suma_ica === null)),
        municipios: db.ica_municipios.filter((m) => m.activo)
          .sort((a, b) => (b.base === 'ingresos') - (a.base === 'ingresos') || a.municipio.localeCompare(b.municipio))
          .map((m) => ({ id: m.id, municipio: m.municipio, departamento: m.departamento, base: m.base, tarifa_por_mil: m.tarifa_por_mil, confirmado: m.confirmado,
            nota: m.nota, base_gravable: m.base === 'ingresos' ? base : 0,
            valor: m.base === 'cero' ? 0 : m.confirmado && m.tarifa_por_mil !== null ? Math.round(base * m.tarifa_por_mil / 10) / 100 : null })),
        regimen_empresa: db.ajustes_tributarios[0].regimen_empresa,
      },
    }
  }
  // Igual que la matriz para la venta de feria, la consignación y la diferencia al contar la caja.
  function contabilizarVentaFeria(v) {
    const metodo = db.metodos_pago.find((x) => x.id === v.metodo_pago_id)
    const tesoreria = tesoreriaDePago(v.metodo_pago_id)
    if (tesoreria === null) {
      throw new Error(metodo ? `El método de pago «${metodo.nombre}» no tiene caja o banco asignado.`
        : 'El registro no tiene método de pago y no hay una caja definida para ese caso.')
    }
    const producto = db.productos.find((x) => x.id === db.presentaciones.find((pr) => pr.id === v.presentacion_id)?.producto_id)
    if (!producto?.cuenta_ingreso_id) throw new Error(`El producto «${producto?.nombre}» no tiene cuenta de ingresos asignada.`)
    // El precio ya incluye los impuestos: el ingreso es lo que queda al separarlos.
    const fecha = fechaBogota(v.vendido_en)
    const { ingreso, impuestos } = liquidarVenta(v.total, impuestosDeProducto(producto.id, 'feria', fecha))
    return asentar('VE', fecha, `Venta en feria #${v.evento_id}`,
      [{ cuenta_id: cuentaDeTesoreria(tesoreria).cuenta_id, debito: v.total }, { cuenta_id: producto.cuenta_ingreso_id, credito: ingreso },
        ...impuestos.filter((i) => i.valor > 0).map((i) => ({ cuenta_id: i.cuenta_id, credito: i.valor, detalle: `${i.nombre} ${textoTarifa(i.tarifa)} % de ${producto.nombre}` }))],
      { evento: 'venta_feria', origen_tabla: 'evento_ventas', origen_id: v.id })
  }
  function contabilizarTraslado(t) {
    const origen = cuentaDeTesoreria(t.origen_id)
    const destino = cuentaDeTesoreria(t.destino_id)
    const descripcion = `${origen.tipo === 'caja' && destino.tipo !== 'caja' ? 'Consignación de ' : 'Traslado de '}${origen.nombre} a ${destino.nombre}${t.nota ? ` · ${t.nota}` : ''}`
    return asentar('TR', t.fecha, descripcion, [{ cuenta_id: destino.cuenta_id, debito: t.valor }, { cuenta_id: origen.cuenta_id, credito: t.valor }],
      { evento: 'traslado_tesoreria', origen_tabla: 'traslados_tesoreria', origen_id: t.id })
  }
  function contabilizarArqueo(a) {
    const caja = cuentaDeTesoreria(a.cuenta_tesoreria_id)
    const feria = db.eventos.find((e) => e.id === a.evento_id)?.nombre
    const sobra = a.diferencia > 0
    const valor = Math.abs(a.diferencia)
    const descripcion = `${sobra ? 'Sobrante' : 'Faltante'}${feria ? ` al contar el efectivo de la feria «${feria}»` : ` al contar ${caja.nombre}`}`
    const lineas = sobra
      ? [{ cuenta_id: caja.cuenta_id, debito: valor }, { cuenta_id: cuentaPorCodigo('429505').id, credito: valor }]
      : [{ cuenta_id: cuentaPorCodigo('539595').id, debito: valor }, { cuenta_id: caja.cuenta_id, credito: valor }]
    return asentar('AJ', a.fecha, descripcion, lineas, { evento: sobra ? 'sobrante_caja' : 'faltante_caja', origen_tabla: 'arqueos_caja', origen_id: a.id })
  }
  // Igual que la matriz de la compra: cada línea a su inventario o a su gasto, contra lo que se le debe al proveedor.
  const cuentaInventario = (insumo) => insumo.cuenta_inventario_id
    ?? db.ajustes_contables[0][insumo.tipo === 'empaque' ? 'cuenta_inventario_empaques_id' : 'cuenta_inventario_insumos_id']
  function contabilizarCompra(c) {
    const proveedor = db.terceros.find((t) => t.id === c.tercero_id)
    const debitos = new Map()
    const sumar = (cuenta, valor) => debitos.set(cuenta, (debitos.get(cuenta) ?? 0) + valor)
    for (const l of db.compra_lineas.filter((x) => x.compra_id === c.id)) {
      let cuenta
      if (l.destino === 'insumo') {
        const insumo = db.insumos.find((i) => i.id === l.insumo_id)
        cuenta = cuentaInventario(insumo)
        if (cuenta == null) throw new Error(`«${insumo.nombre}» no tiene cuenta de inventario asignada.`)
      } else if (l.destino === 'activo') {
        cuenta = db.activos_fijos.find((f) => f.compra_linea_id === l.id)?.cuenta_id ?? db.ajustes_contables[0].cuenta_activos_id
        if (cuenta == null) throw new Error('Los equipos comprados no tienen cuenta contable asignada.')
      } else {
        const cat = db.categorias_finanzas.find((k) => k.id === l.categoria_id)
        cuenta = cat.cuenta_id
        if (cuenta == null) throw new Error(`La categoría «${cat.nombre}» no tiene cuenta contable asignada.`)
      }
      sumar(cuenta, l.costo)
    }
    // El IVA va a su cuenta solo si se descuenta; la retención no descontada la asume la empresa.
    if (c.iva_descontable && c.iva > 0) sumar(cuentaPorCodigo('240810').id, c.iva)
    const retenciones = db.compra_retenciones.filter((r) => r.compra_id === c.id)
    const asumida = retenciones.filter((r) => !r.descontada).reduce((t, r) => t + r.valor, 0)
    if (asumida > 0) sumar(cuentaPorCodigo('531520').id, asumida)
    return asentar('CO', c.fecha, `Compra #${c.id} · ${proveedor.nombre}${c.numero_soporte ? ` · ${c.numero_soporte}` : ''}`,
      [...[...debitos].map(([cuenta_id, debito]) => ({ cuenta_id, debito })),
        ...retenciones.map((r) => ({ cuenta_id: r.cuenta_id, credito: r.valor, tercero_id: c.tercero_id })),
        { cuenta_id: cuentaPorCodigo('220505').id, credito: c.total - c.retenido, tercero_id: c.tercero_id }],
      { evento: 'compra', origen_tabla: 'compras', origen_id: c.id })
  }
  function contabilizarPagoCompra(pg) {
    const c = db.compras.find((x) => x.id === pg.compra_id)
    const proveedor = db.terceros.find((t) => t.id === c.tercero_id)
    const metodo = db.metodos_pago.find((x) => x.id === pg.metodo_pago_id)
    const tesoreria = tesoreriaDePago(pg.metodo_pago_id)
    if (tesoreria === null) throw new Error(`El método de pago «${metodo.nombre}» no tiene caja o banco asignado.`)
    return asentar('CE', pg.fecha, `Pago de la compra #${c.id} · ${proveedor.nombre}`,
      [{ cuenta_id: cuentaPorCodigo('220505').id, debito: pg.valor, tercero_id: c.tercero_id }, { cuenta_id: cuentaDeTesoreria(tesoreria).cuenta_id, credito: pg.valor }],
      { evento: 'pago_compra', origen_tabla: 'compra_pagos', origen_id: pg.id })
  }
  const CONTABILIZAR = {
    movimientos_financieros: contabilizarMovimiento, evento_ventas: contabilizarVentaFeria,
    traslados_tesoreria: contabilizarTraslado, arqueos_caja: contabilizarArqueo,
    compras: contabilizarCompra, compra_pagos: contabilizarPagoCompra,
    producciones: contabilizarProduccion, movimientos_inventario: contabilizarMovimientoInventario,
    inventario_regularizaciones: contabilizarRegularizacion,
  }
  // Igual que privado.procesar_cola_item: nunca rechaza la operación; deja el motivo.
  function procesarItem(item) {
    try {
      item.comprobante_id = CONTABILIZAR[item.origen_tabla](db[item.origen_tabla].find((x) => x.id === item.origen_id))
      // Sin valor no hay comprobante: en la base queda "omitido"; aquí se quita de la cola.
      Object.assign(item, { estado: item.comprobante_id === null ? 'omitido' : 'contabilizado', motivo: null })
    } catch (e) {
      Object.assign(item, { estado: 'error', motivo: e.message })
    }
    return item
  }
  function encolarHecho(evento, tabla, id, resumen, fecha) {
    if (fecha < db.ajustes_contables[0].fecha_inicio_contable) return null
    const item = { id: sigId('cola_contable'), evento, origen_tabla: tabla, origen_id: id, accion: 'contabilizar', resumen, estado: 'pendiente', motivo: null,
      comprobante_id: null, creado_en: ahora() }
    db.cola_contable.push(item)
    procesarItem(item)
    if (item.estado === 'omitido') db.cola_contable = db.cola_contable.filter((i) => i !== item)
    return item
  }
  const encolar = (m) => encolarHecho(m.tipo === 'gasto' ? 'gasto' : m.pedido_id ? 'cobro_pedido' : 'ingreso', 'movimientos_financieros', m.id, m.concepto, m.fecha)
  const encolarVenta = (v) => (v.total > 0 ? encolarHecho('venta_feria', 'evento_ventas', v.id, `Venta en feria #${v.evento_id}`, fechaBogota(v.vendido_en)) : null)
  const encolarTraslado = (t) => encolarHecho('traslado_tesoreria', 'traslados_tesoreria', t.id, `Consignación o traslado #${t.id}`, t.fecha)
  const encolarCompra = (c) => encolarHecho('compra', 'compras', c.id, `Compra #${c.id}`, c.fecha)
  const encolarPagoCompra = (pg) => encolarHecho('pago_compra', 'compra_pagos', pg.id, `Pago de la compra #${pg.compra_id}`, pg.fecha)
  const encolarArqueo = (a) =>
    a.diferencia !== 0 ? encolarHecho(a.diferencia > 0 ? 'sobrante_caja' : 'faltante_caja', 'arqueos_caja', a.id, `Conteo de caja #${a.id}`, a.fecha) : null
  // Igual que privado.reversar: el comprobante vigente del registro se devuelve con uno contrario.
  function reversarOrigen(tabla, id) {
    const c = db.comprobantes.find((x) => x.origen_tabla === tabla && x.origen_id === id && x.reversa_de === null && !db.comprobantes.some((r) => r.reversa_de === x.id))
    db.cola_contable = db.cola_contable.filter((i) => !(i.origen_tabla === tabla && i.origen_id === id && i.estado !== 'contabilizado'))
    if (!c) return
    const lineas = db.comprobante_lineas.filter((l) => l.comprobante_id === c.id)
      .map((l) => ({ cuenta_id: l.cuenta_id, tercero_id: l.tercero_id, debito: l.credito, credito: l.debito }))
    asentar(c.tipo, c.fecha, `Reversa de ${c.tipo}-${c.numero}`, lineas, { reversa_de: c.id, origen_tabla: tabla, origen_id: id, evento: c.evento })
  }
  // Igual que privado.registrar_traslado, sin los permisos: o entra completo o no entra.
  function crearTraslado(origenId, destinoId, valor, fecha, nota, clientUuid) {
    const t = { id: sigId('traslados_tesoreria'), fecha, origen_id: origenId, destino_id: destinoId, valor, nota: nota?.trim() || null,
      soporte_path: null, client_uuid: clientUuid, creado_por: cuentas[correoActual].id, creado_en: ahora() }
    db.traslados_tesoreria.push(t)
    const item = encolarTraslado(t)
    // Un traslado sin comprobante dejaría los saldos mal.
    if (item.estado === 'error') {
      db.traslados_tesoreria = db.traslados_tesoreria.filter((x) => x !== t)
      db.cola_contable = db.cola_contable.filter((i) => i !== item)
      throw new Error(item.motivo)
    }
    return t
  }

  // --- Conciliación bancaria (fase 8) ---------------------------------------
  const pesos = (n) => `$ ${Math.round(n).toLocaleString('es-CO')}`
  const masDias = (fecha, n) => new Date(Date.parse(`${fecha}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
  const diasEntre = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000)
  const fechaCorta = (f) => f.split('-').reverse().join('/')
  const centavos = (n) => Math.round((n + Number.EPSILON) * 100) / 100
  const porFechaEId = (a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id
  const libroUsado = (lineaId) => db.conciliacion_partidas.some((p) => p.comprobante_linea_id === lineaId)
  const pendienteLinea = (lineaId) => centavos(db.extracto_lineas.find((x) => x.id === lineaId).valor
    - db.conciliacion_partidas.filter((p) => p.extracto_linea_id === lineaId).reduce((t, p) => t + p.valor, 0))
  const extractoDeLinea = (lineaId) => db.extractos_bancarios.find((e) => e.id === db.extracto_lineas.find((x) => x.id === lineaId)?.extracto_id)
  // El extracto cerrado que ya cruzó un comprobante, si lo hay.
  const conciliacionCerradaDe = (comprobanteId) => db.conciliacion_partidas
    .filter((p) => db.comprobante_lineas.some((l) => l.id === p.comprobante_linea_id && l.comprobante_id === comprobanteId))
    .map((p) => extractoDeLinea(p.extracto_linea_id)).find((e) => e?.estado === 'cerrada')
  // Igual que privado.exigir_periodo_abierto, en la parte de la conciliación.
  function exigirSinConciliar(tabla, id) {
    const c = vigenteDe(tabla, id)
    const e = c && conciliacionCerradaDe(c.id)
    if (e) throw new Error(`Este registro ya está conciliado con el banco (extracto del ${fechaCorta(e.desde)} al ${fechaCorta(e.hasta)}). Pide a la administración que reabra esa conciliación para corregirlo.`)
  }
  // Igual que privado.conciliacion_al_reversar: en una conciliación abierta se suelta; en una cerrada, no.
  function soltarConciliacion(comprobanteId) {
    const e = conciliacionCerradaDe(comprobanteId)
    if (e) throw new Error(`Ese comprobante ya está conciliado con el banco (extracto del ${fechaCorta(e.desde)} al ${fechaCorta(e.hasta)}). Pide a la administración que reabra esa conciliación.`)
    const suyas = db.conciliacion_partidas.filter((p) => db.comprobante_lineas.some((l) => l.id === p.comprobante_linea_id && l.comprobante_id === comprobanteId))
    db.extracto_clasificaciones = db.extracto_clasificaciones.filter((c) => !suyas.some((p) => p.clasificacion_id === c.id))
    db.conciliacion_partidas = db.conciliacion_partidas.filter((p) => !suyas.includes(p))
  }
  // Igual que privado.libros_sin_conciliar: lo del banco en los libros que ninguna conciliación ha usado.
  function librosSinConciliar(tesoreriaId, hasta) {
    return lineasDeCuenta(cuentaDeTesoreria(tesoreriaId).cuenta_id).filter((l) => l.comprobante.fecha <= hasta && !libroUsado(l.id)).map((l) => {
      const k = l.comprobante
      const par = db.comprobantes.find((x) => (k.reversa_de !== null && x.id === k.reversa_de) || x.reversa_de === k.id)
      return { id: l.id, comprobante_id: k.id, comprobante: `${k.tipo}-${k.numero}`, fecha: k.fecha, descripcion: k.descripcion, valor: l.debito - l.credito,
        origen_tabla: k.origen_tabla, origen_id: k.origen_id, reversado: !!par, par_fecha: par?.fecha ?? null,
        par_libre: !!par && !db.comprobante_lineas.some((l2) => l2.comprobante_id === par.id && libroUsado(l2.id)) }
    })
  }
  // Igual que privado.resumen_conciliacion.
  function resumenConciliacion(e) {
    const partida = ({ id, comprobante_id, comprobante, fecha, descripcion, valor }) => ({ id, comprobante_id, comprobante, fecha, descripcion, valor })
    const total = (xs) => centavos(xs.reduce((t, x) => t + x.valor, 0))
    const saldoLibros = centavos(lineasDeCuenta(cuentaDeTesoreria(e.cuenta_tesoreria_id).cuenta_id)
      .filter((l) => l.comprobante.fecha <= e.hasta).reduce((t, l) => t + l.debito - l.credito, 0))
    const noBanco = librosSinConciliar(e.cuenta_tesoreria_id, e.hasta).filter((x) => !(x.par_libre && x.par_fecha <= e.hasta)).sort(porFechaEId).map(partida)
    const posterior = db.conciliacion_partidas.flatMap((p) => {
      const e2 = extractoDeLinea(p.extracto_linea_id)
      const l = db.comprobante_lineas.find((x) => x.id === p.comprobante_linea_id)
      const k = l && db.comprobantes.find((x) => x.id === l.comprobante_id)
      return k && e2.cuenta_tesoreria_id === e.cuenta_tesoreria_id && e2.hasta <= e.hasta && k.fecha > e.hasta
        ? [{ id: l.id, comprobante_id: k.id, comprobante: `${k.tipo}-${k.numero}`, fecha: k.fecha, descripcion: k.descripcion, valor: p.valor }] : []
    }).sort(porFechaEId)
    const pendientes = db.extracto_lineas.filter((el) => el.extracto_id === e.id).map((el) => pendienteLinea(el.id))
    return { fecha_corte: e.hasta, saldo_extracto: e.saldo_final, saldo_libros: saldoLibros,
      en_libros_no_banco: { total: total(noBanco), partidas: noBanco }, en_banco_posterior: { total: total(posterior), partidas: posterior },
      por_explicar: centavos(pendientes.reduce((t, x) => t + x, 0)), lineas_por_explicar: pendientes.filter((x) => x !== 0).length,
      diferencia: centavos(e.saldo_final - (saldoLibros - total(noBanco) + total(posterior))) }
  }
  const enlazarPartida = (lineaId, libroId, valor, extra = {}) => db.conciliacion_partidas.push({ id: sigId('conciliacion_partidas'),
    extracto_linea_id: lineaId, comprobante_linea_id: libroId, valor, automatico: false, clasificacion_id: null,
    creado_por: cuentas[correoActual].id, creado_en: ahora(), ...extra })
  // Igual que privado.emparejar_pendientes: mismo valor; primero la misma fecha, después la más cercana dentro de la tolerancia.
  function emparejarPendientes(e) {
    const cuenta = cuentaDeTesoreria(e.cuenta_tesoreria_id).cuenta_id
    const sinPartidas = (el) => !db.conciliacion_partidas.some((p) => p.extracto_linea_id === el.id)
    const suyas = db.extracto_lineas.filter((x) => x.extracto_id === e.id)
    let cuantas = 0
    for (const el of suyas.filter((x) => x.tipo === 'saldo_inicial' && sinPartidas(x))) {
      const antes = librosSinConciliar(e.cuenta_tesoreria_id, masDias(e.desde, -1))
      if (antes.length && centavos(antes.reduce((t, x) => t + x.valor, 0)) === el.valor) {
        antes.forEach((x) => enlazarPartida(el.id, x.id, x.valor, { automatico: true }))
        cuantas += 1
      }
    }
    for (const tolerancia of [0, db.ajustes_contables[0].dias_conciliacion]) {
      for (const el of suyas.filter((x) => x.tipo === 'movimiento').sort((a, b) => a.fecha.localeCompare(b.fecha) || a.orden - b.orden)) {
        if (!sinPartidas(el)) continue
        const lejos = (l) => Math.abs(diasEntre(l.comprobante.fecha, el.fecha))
        const libro = lineasDeCuenta(cuenta).filter((l) => l.debito - l.credito === el.valor && lejos(l) <= tolerancia && !libroUsado(l.id)
          // Un comprobante reversado o su reversa no se cruzan solos.
          && l.comprobante.reversa_de === null && !db.comprobantes.some((r) => r.reversa_de === l.comprobante.id))
          .sort((a, b) => lejos(a) - lejos(b) || a.comprobante.fecha.localeCompare(b.comprobante.fecha) || a.id - b.id)[0]
        if (libro) {
          enlazarPartida(el.id, libro.id, libro.debito - libro.credito, { automatico: true })
          cuantas += 1
        }
      }
    }
    return cuantas
  }
  // Igual que privado.conciliacion: el extracto, sus líneas, lo que queda en libros y el resumen.
  function verConciliacion(e) {
    const dias = db.ajustes_contables[0].dias_conciliacion
    const lineas = db.extracto_lineas.filter((el) => el.extracto_id === e.id).sort((a, b) => a.orden - b.orden).map((el) => {
      const partidas = db.conciliacion_partidas.filter((p) => p.extracto_linea_id === el.id).map((p) => {
        const l = db.comprobante_lineas.find((x) => x.id === p.comprobante_linea_id)
        const k = l && db.comprobantes.find((x) => x.id === l.comprobante_id)
        return { id: p.id, comprobante_linea_id: p.comprobante_linea_id, comprobante_id: k?.id ?? null, comprobante: k ? `${k.tipo}-${k.numero}` : null,
          fecha: k?.fecha ?? null, descripcion: k?.descripcion ?? null, valor: p.valor, automatico: p.automatico, clasificacion_id: p.clasificacion_id }
      }).sort((a, b) => (a.fecha ?? '').localeCompare(b.fecha ?? '') || a.id - b.id)
      const pendiente = pendienteLinea(el.id)
      return { id: el.id, orden: el.orden, tipo: el.tipo, fecha: el.fecha, descripcion: el.descripcion, referencia: el.referencia, valor: el.valor, pendiente,
        estado: pendiente === 0 ? 'emparejada' : partidas.length === 0 ? 'sin_origen' : 'parcial', partidas,
        clasificaciones: db.extracto_clasificaciones.filter((c) => c.extracto_linea_id === el.id).sort((a, b) => a.id - b.id)
          .map(({ id, motivo, valor, fecha, nota, registro_tabla, registro_id }) => ({ id, motivo, valor, fecha, nota, registro_tabla, registro_id })) }
    })
    // Lo que queda en libros hasta el corte, más lo registrado unos días después.
    const libros = e.estado !== 'abierta' ? [] : librosSinConciliar(e.cuenta_tesoreria_id, masDias(e.hasta, dias))
      .filter((x) => (x.fecha <= e.hasta ? !(x.par_libre && x.par_fecha <= e.hasta) : !x.reversado)).sort(porFechaEId)
      .map(({ id, comprobante_id, comprobante, fecha, descripcion, valor, origen_tabla, origen_id }) => (
        { id, comprobante_id, comprobante, fecha, descripcion, valor, origen_tabla, origen_id, posterior: fecha > e.hasta }))
    return {
      extracto: { id: e.id, cuenta_tesoreria_id: e.cuenta_tesoreria_id, cuenta: cuentaDeTesoreria(e.cuenta_tesoreria_id).nombre, desde: e.desde, hasta: e.hasta,
        saldo_inicial: e.saldo_inicial, saldo_final: e.saldo_final, archivo_nombre: e.archivo_nombre, estado: e.estado, cerrada_en: e.cerrada_en,
        es_ultimo: !db.extractos_bancarios.some((x) => x.cuenta_tesoreria_id === e.cuenta_tesoreria_id && x.hasta > e.hasta) },
      tolerancia_dias: dias, lineas, libros, resumen: e.estado === 'cerrada' ? e.resumen : resumenConciliacion(e),
    }
  }
  // Igual que privado.importar_extracto.
  function importarExtracto(a) {
    const repetido = db.extractos_bancarios.find((e) => e.client_uuid === a.p_client_uuid)
    if (repetido) return { id: repetido.id, repetido: true }
    const tes = cuentaDeTesoreria(a.p_cuenta_tesoreria_id)
    const lineas = a.p_lineas ?? []
    if (!tes?.activo) throw new Error('Elige de qué cuenta es el extracto.')
    if (tes.tipo === 'caja') throw new Error('La caja no tiene extracto: se cuenta en Finanzas › Caja y bancos.')
    if (!a.p_desde || !a.p_hasta || a.p_hasta < a.p_desde) throw new Error('Revisa las fechas del extracto.')
    if (a.p_hasta > hoy()) throw new Error('El extracto no puede terminar en una fecha futura.')
    if (a.p_desde < db.ajustes_contables[0].fecha_inicio_contable) {
      throw new Error('El extracto empieza antes del inicio de la contabilidad. Cárgalo desde esa fecha, con el saldo que tenía el banco ese día.')
    }
    if (a.p_saldo_inicial == null || a.p_saldo_final == null) throw new Error('Escribe el saldo inicial y el saldo final del extracto.')
    if (lineas.length > 5000) throw new Error('El extracto trae más de 5.000 movimientos. Cárgalo por periodos más cortos.')
    if (lineas.some((l) => !l.fecha || l.valor == null || l.fecha < a.p_desde || l.fecha > a.p_hasta || centavos(l.valor) === 0)) {
      throw new Error('Hay movimientos sin fecha, sin valor o por fuera de las fechas del extracto.')
    }
    const inicial = centavos(a.p_saldo_inicial)
    const final = centavos(a.p_saldo_final)
    const descuadre = centavos(final - inicial - lineas.reduce((t, l) => t + centavos(l.valor), 0))
    if (descuadre !== 0) {
      throw new Error(`El saldo inicial más los movimientos no da el saldo final (falta o sobra ${pesos(Math.abs(descuadre))}). Revisa los saldos o si al archivo le faltan movimientos.`)
    }
    // Los extractos de una cuenta van en cadena: cada uno arranca donde terminó el anterior.
    const anterior = db.extractos_bancarios.filter((e) => e.cuenta_tesoreria_id === tes.id).sort((x, y) => y.hasta.localeCompare(x.hasta))[0]
    if (anterior) {
      if (anterior.estado !== 'cerrada') throw new Error(`Cierra primero la conciliación del ${fechaCorta(anterior.desde)} al ${fechaCorta(anterior.hasta)}.`)
      if (a.p_desde <= anterior.hasta) throw new Error(`Ya hay un extracto de esta cuenta hasta el ${fechaCorta(anterior.hasta)}. El nuevo debe empezar después.`)
      if (inicial !== anterior.saldo_final) {
        throw new Error(`El saldo inicial no es el saldo final del extracto anterior (${pesos(anterior.saldo_final)}). ¿Falta un extracto entre los dos?`)
      }
    }
    const e = { id: sigId('extractos_bancarios'), cuenta_tesoreria_id: tes.id, desde: a.p_desde, hasta: a.p_hasta, saldo_inicial: inicial, saldo_final: final,
      archivo_nombre: a.p_archivo_nombre?.trim().slice(0, 200) || null, estado: 'abierta', cerrada_en: null, cerrada_por: null, resumen: null,
      client_uuid: a.p_client_uuid, creado_por: cuentas[correoActual].id, creado_en: ahora() }
    db.extractos_bancarios.push(e)
    const nueva = (orden, tipo, fecha, descripcion, referencia, valor) => db.extracto_lineas.push(
      { id: sigId('extracto_lineas'), extracto_id: e.id, orden, tipo, fecha, descripcion, referencia, valor })
    // En el primer extracto, el saldo con que arranca el banco también se explica.
    if (!anterior && (inicial !== 0 || librosSinConciliar(tes.id, masDias(a.p_desde, -1)).length)) {
      nueva(0, 'saldo_inicial', a.p_desde, 'Saldo inicial del extracto', null, inicial)
    }
    lineas.forEach((l, i) => nueva(i + 1, 'movimiento', l.fecha, l.descripcion?.trim().slice(0, 300) || 'Sin descripción',
      l.referencia?.trim().slice(0, 100) || null, centavos(l.valor)))
    if (a.p_formato != null) tes.formato_extracto = a.p_formato
    return { id: e.id, repetido: false, lineas: lineas.length, emparejadas: emparejarPendientes(e) }
  }
  // Igual que privado.clasificar_linea: registra lo que no tenía origen y lo deja emparejado.
  function clasificarLinea(lineaId, motivo, datos, clientUuid) {
    const repetida = db.extracto_clasificaciones.find((c) => c.client_uuid === clientUuid)
    if (repetida) return { clasificacion_id: repetida.id, pendiente: pendienteLinea(lineaId) }
    if (!['gasto_bancario', 'gmf', 'intereses', 'cobro_pedido', 'consignacion', 'retiro', 'otro'].includes(motivo)) throw new Error('Elige qué fue ese movimiento.')
    const e = extractoAbiertoDe(lineaId)
    const linea = db.extracto_lineas.find((x) => x.id === lineaId)
    const tes = cuentaDeTesoreria(e.cuenta_tesoreria_id)
    const pendiente = pendienteLinea(lineaId)
    if (pendiente === 0) throw new Error('Esa línea ya está explicada.')
    const valor = centavos(datos.valor ?? Math.abs(pendiente))
    if (valor <= 0 || valor > Math.abs(pendiente)) throw new Error('El valor debe ser mayor que cero y no pasar de lo que falta por explicar.')
    const fecha = datos.fecha ?? linea.fecha
    if (fecha < linea.fecha) throw new Error('La fecha del registro no puede ser anterior a la del banco.')
    if (fecha > hoy()) throw new Error('La fecha no puede ser futura.')
    if (['gasto_bancario', 'gmf', 'retiro'].includes(motivo) && pendiente > 0) throw new Error('Ese motivo es para plata que salió del banco, y aquí falta explicar una entrada.')
    if (['intereses', 'consignacion', 'cobro_pedido'].includes(motivo) && pendiente < 0) throw new Error('Ese motivo es para plata que entró al banco, y aquí falta explicar una salida.')
    if (linea.tipo === 'saldo_inicial' && motivo !== 'otro') throw new Error('El saldo inicial se explica con los movimientos que traían los libros o con «Otro».')
    const nota = datos.nota?.trim() || null
    const clas = { id: sigId('extracto_clasificaciones'), extracto_linea_id: lineaId, motivo, valor: Math.sign(pendiente) * valor, fecha, nota,
      registro_tabla: null, registro_id: null, client_uuid: clientUuid, creado_por: cuentas[correoActual].id, creado_en: ahora() }
    let comprobanteId
    if (['gasto_bancario', 'gmf', 'intereses', 'otro'].includes(motivo)) {
      const evento = { gasto_bancario: 'gasto_bancario', gmf: 'gmf', intereses: 'rendimiento_bancario', otro: 'otro_bancario' }[motivo]
      const nombre = db.eventos_contables.find((x) => x.codigo === evento).nombre
      const reglas = db.reglas_contables.filter((r) => r.evento === evento && r.activo)
      if (reglas.some((r) => r.por_confirmar)) throw new Error(`Confirma primero a qué cuenta va «${nombre}». Lo define quien lleva la contabilidad.`)
      if (motivo === 'otro' && datos.cuenta_id == null) throw new Error('Elige a qué cuenta va.')
      if (motivo === 'otro' && datos.cuenta_id === tes.cuenta_id) throw new Error('Elige una cuenta distinta a la del banco.')
      const contra = motivo === 'otro' ? datos.cuenta_id : reglas.find((r) => r.origen_cuenta === 'fija').cuenta_id
      const tercero = motivo === 'otro' ? (datos.tercero_id ?? null) : null
      const lineas = pendiente > 0
        ? [{ cuenta_id: tes.cuenta_id, debito: valor }, { cuenta_id: contra, credito: valor, tercero_id: tercero, detalle: linea.descripcion }]
        : [{ cuenta_id: contra, debito: valor, tercero_id: tercero, detalle: linea.descripcion }, { cuenta_id: tes.cuenta_id, credito: valor }]
      comprobanteId = asentar('NB', fecha, nota ?? `${nombre} · ${linea.descripcion}`, lineas, { evento, origen_tabla: 'extracto_clasificaciones', origen_id: clas.id })
    } else if (['consignacion', 'retiro'].includes(motivo)) {
      const cajas = db.cuentas_tesoreria.filter((t) => t.tipo === 'caja' && t.activo)
      const otra = datos.cuenta_tesoreria_id ?? (cajas.length === 1 ? cajas[0].id : null)
      if (otra == null) throw new Error('Elige la caja o cuenta del otro lado.')
      const t = crearTraslado(motivo === 'consignacion' ? otra : tes.id, motivo === 'consignacion' ? tes.id : otra, valor, fecha,
        nota ?? `Desde la conciliación: ${linea.descripcion}`, clientUuid)
      Object.assign(clas, { registro_tabla: 'traslados_tesoreria', registro_id: t.id })
      comprobanteId = vigenteDe('traslados_tesoreria', t.id).id
    } else {
      const pedido = db.pedidos.find((x) => x.id === datos.pedido_id && x.estado !== 'cancelado')
      if (!pedido) throw new Error('Elige el pedido que pagó el cliente.')
      const saldo = pedido.total - pagadoDePedido(pedido.id)
      if (valor > saldo) throw new Error(`Ese pedido solo debe ${pesos(Math.max(saldo, 0))}.`)
      const metodos = db.metodos_pago.filter((m) => m.cuenta_tesoreria_id === tes.id && m.activo)
      if (datos.metodo_pago_id == null && metodos.length === 0) throw new Error(`Ningún método de pago entra a «${tes.nombre}». Asígnalo en Contabilidad › Configuración › Caja y bancos.`)
      if (datos.metodo_pago_id == null && metodos.length > 1) throw new Error('Elige con qué método pagó el cliente.')
      if (datos.metodo_pago_id != null && !db.metodos_pago.some((m) => m.id === datos.metodo_pago_id && m.cuenta_tesoreria_id === tes.id)) {
        throw new Error(`Ese método de pago no entra a «${tes.nombre}».`)
      }
      const categoria = db.categorias_finanzas.find((c) => c.tipo === 'ingreso' && c.uso === 'cobro_pedido' && c.activo)
      if (!categoria) throw new Error('No hay una categoría de ingresos para los pagos de pedidos. Créala en Ajustes.')
      const m = { id: sigId('movimientos_financieros'), comprobante_path: null, evento_id: null, fecha, tipo: 'ingreso', categoria_id: categoria.id,
        concepto: nota ?? `Pago pedido #${pedido.id} · ${db.clientes.find((c) => c.id === pedido.cliente_id).nombre}`, valor,
        metodo_pago_id: datos.metodo_pago_id ?? metodos[0].id, pedido_id: pedido.id, client_uuid: clientUuid, creado_por: cuentas[correoActual].id, creado_en: ahora() }
      db.movimientos_financieros.push(m)
      const item = encolar(m)
      // Un cobro sin comprobante no explicaría nada: o entra completo o no entra.
      if (!vigenteDe('movimientos_financieros', m.id)) {
        db.movimientos_financieros = db.movimientos_financieros.filter((x) => x !== m)
        db.cola_contable = db.cola_contable.filter((i) => i !== item)
        throw new Error(item?.motivo ?? 'No se pudo contabilizar el pago.')
      }
      Object.assign(clas, { registro_tabla: 'movimientos_financieros', registro_id: m.id })
      comprobanteId = vigenteDe('movimientos_financieros', m.id).id
    }
    db.extracto_clasificaciones.push(clas)
    // El lado del banco de ese comprobante es lo que explica la línea.
    const libro = db.comprobante_lineas.find((l) => l.comprobante_id === comprobanteId && l.cuenta_id === tes.cuenta_id)
    enlazarPartida(lineaId, libro.id, libro.debito - libro.credito, { clasificacion_id: clas.id })
    return { clasificacion_id: clas.id, comprobante_id: comprobanteId, pendiente: pendienteLinea(lineaId) }
  }
  function extractoAbiertoDe(lineaId) {
    const e = extractoDeLinea(lineaId)
    if (!e) throw new Error('Esa línea del extracto no existe.')
    if (e.estado !== 'abierta') throw new Error('Esa conciliación ya está cerrada. Reábrela para cambiarla.')
    return e
  }
  const pagadoDePedido = (pedidoId) => db.movimientos_financieros.filter((m) => m.pedido_id === pedidoId && m.tipo === 'ingreso').reduce((t, m) => t + m.valor, 0)
  // Igual que privado.deshacer_linea_interno: suelta lo emparejado y deshace lo que se registró desde la conciliación.
  function deshacerLinea(lineaId) {
    for (const clas of db.extracto_clasificaciones.filter((c) => c.extracto_linea_id === lineaId).sort((a, b) => b.id - a.id)) {
      // Primero el enlace: así la reversa no encuentra nada conciliado.
      db.conciliacion_partidas = db.conciliacion_partidas.filter((p) => p.clasificacion_id !== clas.id)
      reversarOrigen(clas.registro_tabla ?? 'extracto_clasificaciones', clas.registro_id ?? clas.id)
      if (clas.registro_tabla) db[clas.registro_tabla] = db[clas.registro_tabla].filter((x) => x.id !== clas.registro_id)
      db.extracto_clasificaciones = db.extracto_clasificaciones.filter((c) => c !== clas)
    }
    db.conciliacion_partidas = db.conciliacion_partidas.filter((p) => p.extracto_linea_id !== lineaId)
  }

  // --- Cierre, depreciación y estados financieros (fase 7) ------------------
  const finDeMes = (anio, mes) => new Date(Date.UTC(anio, mes, 0)).toISOString().slice(0, 10)
  const pendientesDeCola = () => db.cola_contable.filter((i) => ['pendiente', 'error'].includes(i.estado)).length
  const cierreVigente = (anio) => db.cierres_anuales.find((c) => c.anio === anio && c.estado === 'vigente')
  const depreciadoDe = (activoId) => db.depreciacion_activos.filter((d) => d.activo_id === activoId &&
    db.depreciaciones_mes.find((m) => m.id === d.depreciacion_id)?.estado === 'vigente')
  const cuentaDeRegla = (evento, importe) => db.reglas_contables.find((r) => r.evento === evento && r.importe === importe && r.activo)?.cuenta_id
  // Igual que privado.calcular_depreciacion: lo que falta entre los meses de vida que quedan.
  function calcularDepreciacion(anio, mes) {
    return db.activos_fijos.filter((f) => f.estado === 'activo' && f.vida_util_meses != null && f.uso != null).map((f) => {
      const inicio = f.inicio_depreciacion ?? f.fecha_compra
      const pendiente = r2(f.costo - f.valor_residual - f.depreciacion_inicial - depreciadoDe(f.id).reduce((t, d) => t + d.valor, 0))
      const restantes = f.vida_util_meses - (anio * 12 + mes - (Number(inicio.slice(0, 4)) * 12 + Number(inicio.slice(5, 7))))
      return { id: f.id, descripcion: f.descripcion, uso: f.uso, inicio, pendiente, valor: restantes <= 1 ? pendiente : Math.min(pendiente, r2(pendiente / restantes)) }
    }).filter((q) => q.pendiente > 0 && q.inicio <= finDeMes(anio, mes))
  }
  function depreciarMes(anio, mes) {
    if (db.depreciaciones_mes.some((d) => d.anio === anio && d.mes === mes && d.estado === 'vigente')) return 0
    const cuotas = calcularDepreciacion(anio, mes)
    const total = r2(cuotas.reduce((t, c) => t + c.valor, 0))
    if (total === 0) return 0
    const dep = { id: sigId('depreciaciones_mes'), anio, mes, total, estado: 'vigente', creado_en: ahora() }
    db.depreciaciones_mes.push(dep)
    cuotas.forEach((c) => db.depreciacion_activos.push({ id: sigId('depreciacion_activos'), depreciacion_id: dep.id, activo_id: c.id, valor: c.valor }))
    asentar('DP', finDeMes(anio, mes), `Depreciación de ${MESES[mes - 1]} de ${anio}`, [
      ...cuotas.map((c) => ({ cuenta_id: cuentaDeRegla('depreciacion', c.uso), debito: c.valor, detalle: c.descripcion })),
      { cuenta_id: cuentaDeRegla('depreciacion', 'total'), credito: total },
    ], { evento: 'depreciacion', origen_tabla: 'depreciaciones_mes', origen_id: dep.id })
    return total
  }
  // Igual que privado.revision_cierre.
  function revisionCierre(anio, mes) {
    const estado = db.periodos_contables.find((x) => x.anio === anio && x.mes === mes)?.estado ?? 'sin_movimientos'
    const vigente = db.depreciaciones_mes.find((d) => d.anio === anio && d.mes === mes && d.estado === 'vigente')
    const equipos = estado === 'cerrado'
      ? db.depreciacion_activos.filter((d) => d.depreciacion_id === vigente?.id).map((d) => {
          const f = db.activos_fijos.find((x) => x.id === d.activo_id)
          return { id: f.id, descripcion: f.descripcion, uso: f.uso, valor: d.valor }
        })
      : calcularDepreciacion(anio, mes).map((c) => ({ id: c.id, descripcion: c.descripcion, uso: c.uso, valor: c.valor }))
    return { anio, mes, estado, mes_en_curso: finDeMes(anio, mes) >= hoy(), por_contabilizar: pendientesDeCola(),
      anteriores_abiertos: db.periodos_contables.filter((x) => x.estado === 'abierto' && (x.anio < anio || (x.anio === anio && x.mes < mes))).length,
      anio_cerrado: !!cierreVigente(anio), depreciacion: { total: r2(equipos.reduce((t, e) => t + e.valor, 0)), equipos },
      equipos_sin_datos: db.activos_fijos.filter((f) => f.estado === 'activo' && f.vida_util_meses == null && f.fecha_compra <= finDeMes(anio, mes))
        .map((f) => ({ id: f.id, descripcion: f.descripcion })),
      // Solo aviso: los bancos con movimientos que no tienen una conciliación cerrada hasta el fin del mes.
      bancos_sin_conciliar: db.cuentas_tesoreria.filter((t) => t.activo
        && (t.tipo === 'banco' || db.extractos_bancarios.some((e) => e.cuenta_tesoreria_id === t.id))
        && lineasDeCuenta(t.cuenta_id).some((l) => l.comprobante.fecha <= finDeMes(anio, mes)))
        .sort((a, b) => a.orden - b.orden || a.id - b.id)
        .map((t) => ({ id: t.id, nombre: t.nombre, conciliado_hasta: db.extractos_bancarios
          .filter((e) => e.cuenta_tesoreria_id === t.id && e.estado === 'cerrada').map((e) => e.hasta).sort().at(-1) ?? null }))
        .filter((b) => b.conciliado_hasta === null || b.conciliado_hasta < finDeMes(anio, mes)),
      // Fase 9: con la facturación encendida, estas dos sí impiden cerrar.
      ventas_sin_factura: controlFacturacion(`${anio}-${String(mes).padStart(2, '0')}-01`, finDeMes(anio, mes)).ventas_sin_factura.length,
      facturas_sin_venta: controlFacturacion('2000-01-01', finDeMes(anio, mes)).facturas_sin_venta.length }
  }
  // Igual que privado.rubros_de_cuentas: a mano, o cajas y bancos a efectivo, o el prefijo más largo, o el renglón de la clase.
  function rubroDeCuenta(c) {
    if (c.rubro_ef_id != null) return c.rubro_ef_id
    if (db.cuentas_tesoreria.some((t) => t.cuenta_id === c.id)) return db.rubros_ef.find((r) => r.codigo === 'efectivo').id
    const porPrefijo = db.rubros_ef.flatMap((r) => r.prefijos.map((prefijo) => ({ r, prefijo })))
      .filter(({ r, prefijo }) => c.codigo.startsWith(prefijo) && (r.estado === 'situacion') === (c.clase <= 3))
      .sort((a, b) => b.prefijo.length - a.prefijo.length || a.r.orden - b.r.orden)[0]
    return porPrefijo?.r.id ?? db.rubros_ef.find((r) => r.clase_defecto === c.clase)?.id ?? null
  }
  // Igual que privado.ef_periodo: los estados de un periodo, desde los libros.
  function efPeriodo(desde, hasta) {
    const fechaDe = new Map(db.comprobantes.map((k) => [k.id, k]))
    const porCuenta = new Map()
    for (const l of db.comprobante_lineas) {
      const k = fechaDe.get(l.comprobante_id)
      if (!k || k.fecha > hasta) continue
      const x = porCuenta.get(l.cuenta_id) ?? { final: 0, inicial: 0, resultado: 0 }
      const saldo = (l.debito ?? 0) - (l.credito ?? 0)
      x.final += saldo
      if (k.fecha < desde || k.tipo === 'AP') x.inicial += saldo
      if (k.fecha >= desde && k.evento !== 'cierre_anual') x.resultado -= saldo
      porCuenta.set(l.cuenta_id, x)
    }
    const cuentas = db.cuentas_contables.filter((c) => c.acepta_movimiento && porCuenta.has(c.id)).map((c) => {
      const x = porCuenta.get(c.id)
      return { codigo: c.codigo, nombre: c.nombre, clase: c.clase, rubro: db.rubros_ef.find((r) => r.id === rubroDeCuenta(c)),
        final: r2(x.final), inicial: r2(x.inicial), resultado: r2(x.resultado) }
    }).filter((x) => x.rubro && (x.final !== 0 || x.inicial !== 0 || x.resultado !== 0)).sort((a, b) => a.codigo.localeCompare(b.codigo))
    const suma = (lista, campo) => r2(lista.reduce((t, x) => t + x[campo], 0))
    const deResultado = cuentas.filter((x) => x.clase >= 4)
    const resultado = suma(deResultado, 'resultado')
    const enPatrimonio = cuentas.filter((x) => x.rubro.actividad === 'resultado')
    const resIni = r2(-suma(enPatrimonio, 'inicial') - suma(deResultado, 'inicial'))
    const resFin = r2(-suma(enPatrimonio, 'final') - suma(deResultado, 'final'))
    const signo = (r) => (r.seccion.startsWith('activo') ? 1 : -1)
    const delRubro = (r) => cuentas.filter((x) => x.rubro.id === r.id)
    const porOrden = (a, b) => a.orden - b.orden

    const situacion = [
      ...db.rubros_ef.filter((r) => r.estado === 'situacion').map((r) => ({
        codigo: r.codigo, seccion: r.seccion, nombre: r.nombre, orden: r.orden, sin_clasificar: r.clase_defecto != null,
        valor: r.actividad === 'resultado' ? r2(resFin - resultado) : r2(suma(delRubro(r), 'final') * signo(r)),
        cuentas: r.actividad === 'resultado' ? []
          : delRubro(r).filter((x) => x.final !== 0).map((x) => ({ codigo: x.codigo, nombre: x.nombre, valor: r2(x.final * signo(r)) })),
      })),
      { codigo: 'resultado_periodo', seccion: 'patrimonio', nombre: 'Resultado del periodo', orden: 240, sin_clasificar: false, valor: resultado, cuentas: [] },
    ].filter((f) => f.valor !== 0 || ['resultado_periodo', 'resultados_acumulados'].includes(f.codigo)).sort(porOrden)
    const deSeccion = (filas, inicio) => r2(filas.filter((f) => f.seccion.startsWith(inicio)).reduce((t, f) => t + f.valor, 0))
    const [activo, pasivo, patrimonio] = ['activo', 'pasivo', 'patrimonio'].map((s) => deSeccion(situacion, s))

    const resultados = db.rubros_ef.filter((r) => r.estado === 'resultados').map((r) => ({
      codigo: r.codigo, seccion: r.seccion, nombre: r.nombre, orden: r.orden, sin_clasificar: [4, 5].includes(r.clase_defecto),
      valor: suma(delRubro(r), 'resultado'),
      cuentas: delRubro(r).filter((x) => x.resultado !== 0).map((x) => ({ codigo: x.codigo, nombre: x.nombre, valor: x.resultado })),
    })).filter((f) => f.valor !== 0).sort(porOrden)
    const de = (...secciones) => r2(resultados.filter((f) => secciones.includes(f.seccion)).reduce((t, f) => t + f.valor, 0))

    const filasPatrimonio = [
      ...db.rubros_ef.filter((r) => r.seccion === 'patrimonio' && r.actividad !== 'resultado' && delRubro(r).length > 0).map((r) => ({
        codigo: r.codigo, nombre: r.nombre, orden: r.orden, inicial: r2(-suma(delRubro(r), 'inicial')),
        movimiento: r2(-suma(delRubro(r), 'final') + suma(delRubro(r), 'inicial')), final: r2(-suma(delRubro(r), 'final')) })),
      { codigo: 'resultados_acumulados', nombre: 'Resultados acumulados', orden: 230, inicial: resIni, movimiento: r2(resFin - resultado - resIni), final: r2(resFin - resultado) },
      { codigo: 'resultado_periodo', nombre: 'Resultado del periodo', orden: 240, inicial: 0, movimiento: resultado, final: resultado },
    ].filter((f) => f.inicial !== 0 || f.movimiento !== 0 || f.final !== 0 || f.codigo === 'resultado_periodo').sort(porOrden)

    const efectivo = cuentas.filter((x) => x.rubro.actividad === 'efectivo')
    const variaciones = db.rubros_ef.filter((r) => ['depreciacion', 'operacion', 'inversion', 'financiacion'].includes(r.actividad) && delRubro(r).length > 0)
      .map((r) => ({ codigo: r.codigo, actividad: r.actividad, orden: r.orden, nombre: r.actividad === 'depreciacion' ? 'Depreciación' : r.nombre,
        valor: r2(-(suma(delRubro(r), 'final') - suma(delRubro(r), 'inicial'))) }))
      .filter((f) => f.valor !== 0).sort(porOrden)
    const deActividad = (...a) => variaciones.filter((f) => a.includes(f.actividad)).map(({ codigo, nombre, valor }) => ({ codigo, nombre, valor }))
    const operacion = [{ codigo: 'resultado_periodo', nombre: 'Resultado del periodo', valor: resultado }, ...deActividad('depreciacion', 'operacion')]
    const inversion = deActividad('inversion')
    const financiacion = deActividad('financiacion')
    const otros = r2(resFin - resultado - resIni)
    if (otros !== 0) financiacion.push({ codigo: 'resultados_acumulados', nombre: 'Otros movimientos de los resultados acumulados', valor: otros })
    const total = (filas, campo = 'valor') => r2(filas.reduce((t, f) => t + f[campo], 0))
    const variacion = r2(suma(efectivo, 'final') - suma(efectivo, 'inicial'))

    return {
      desde, hasta,
      situacion: { filas: situacion, activo, pasivo, patrimonio, cuadra: activo === r2(pasivo + patrimonio) },
      resultados: { filas: resultados, ingresos: de('ingresos'), costos: de('costos'), utilidad_bruta: de('ingresos', 'costos'), gastos: de('gastos'),
        utilidad_operacional: de('ingresos', 'costos', 'gastos'), otros: de('otros'), antes_de_impuestos: de('ingresos', 'costos', 'gastos', 'otros'),
        impuestos: de('impuestos'), resultado: total(resultados) },
      patrimonio: { filas: filasPatrimonio, inicial: total(filasPatrimonio, 'inicial'), movimiento: total(filasPatrimonio, 'movimiento'), final: total(filasPatrimonio, 'final') },
      flujo: { operacion, inversion, financiacion, total_operacion: total(operacion), total_inversion: total(inversion), total_financiacion: total(financiacion),
        efectivo_inicial: suma(efectivo, 'inicial'), efectivo_final: suma(efectivo, 'final'), variacion,
        concilia: variacion === r2(total(operacion) + total(inversion) + total(financiacion)) },
    }
  }
  // Igual que privado.informe_estados_financieros.
  function informeEstados(anio, mes) {
    const a = db.ajustes_contables[0]
    const anterior = finDeMes(anio - 1, mes) >= a.fecha_inicio_contable ? efPeriodo(`${anio - 1}-01-01`, finDeMes(anio - 1, mes)) : null
    const conMovimiento = new Set(db.comprobante_lineas.map((l) => l.cuenta_id))
    const sinRenglon = db.rubros_ef.filter((r) => ['otros_activos', 'otros_pasivos', 'otro_patrimonio'].includes(r.codigo)).map((r) => r.id)
    return { anio, mes, marco: a.marco_contable, estado_contabilidad: a.estado, fecha_inicio: a.fecha_inicio_contable, anio_cerrado: !!cierreVigente(anio),
      actual: efPeriodo(`${anio}-01-01`, finDeMes(anio, mes)), anterior,
      nota_anterior: anterior ? null : 'Primer año de la contabilidad: no hay cifras del año anterior para comparar.',
      sin_clasificar: db.cuentas_contables.filter((c) => c.acepta_movimiento && conMovimiento.has(c.id) && sinRenglon.includes(rubroDeCuenta(c))).length,
      notas: { formula_costo: 'peps', metodo_depreciacion: 'linea_recta',
        equipos: db.activos_fijos.filter((f) => f.estado === 'activo').sort((x, y) => x.id - y.id)
          .map((f) => ({ descripcion: f.descripcion, costo: f.costo, vida_util_meses: f.vida_util_meses, uso: f.uso, valor_residual: f.valor_residual })) } }
  }
  // Igual que privado.revision_anio.
  function revisionAnio(anio) {
    const ef = efPeriodo(`${anio}-01-01`, `${anio}-12-31`).resultados
    const t = db.ajustes_tributarios[0]
    const cierre = cierreVigente(anio)
    const provision = db.provisiones_renta.find((x) => x.anio === anio && x.estado === 'vigente')
    const sinCerrar = db.periodos_contables.filter((x) => x.anio < anio && !cierreVigente(x.anio)).map((x) => x.anio)
    return { anio, terminado: `${anio}-12-31` < hoy(), cerrado: !!cierre, cerrado_en: cierre?.cerrado_en ?? null,
      meses_abiertos: db.periodos_contables.filter((x) => x.estado === 'abierto' && x.anio <= anio).length, por_contabilizar: pendientesDeCola(),
      anio_anterior_abierto: sinCerrar.length ? Math.min(...sinCerrar) : null,
      posterior_cerrado: db.cierres_anuales.some((c) => c.anio > anio && c.estado === 'vigente') || db.periodos_contables.some((x) => x.anio > anio && x.estado === 'cerrado'),
      antes_de_impuestos: ef.antes_de_impuestos, impuestos: r2(-ef.impuestos), resultado: ef.resultado,
      regimen_empresa: t.regimen_empresa, tarifa_renta: t.tarifa_renta, tarifa_renta_confirmada: t.tarifa_renta_confirmada,
      provision: provision ? { id: provision.id, base: provision.base, tarifa: provision.tarifa, valor: provision.valor } : null, cuentas_inactivas: [] }
  }
  // Una versión corta de privado.cerrar_anio: las cuentas de resultado quedan en cero contra el resultado del ejercicio.
  function cerrarAnio(anio) {
    if (cierreVigente(anio)) return
    const r = revisionAnio(anio)
    if (!r.terminado) throw new Error(`El año ${anio} todavía no termina.`)
    if (r.por_contabilizar > 0) throw new Error('Hay registros por contabilizar. Resuélvelos antes de cerrar el año.')
    if (r.meses_abiertos > 0) throw new Error(`Cierra primero todos los meses hasta diciembre de ${anio}.`)
    if (r.anio_anterior_abierto !== null) throw new Error(`Cierra primero el año ${r.anio_anterior_abierto}.`)
    if (!db.periodos_contables.some((x) => x.anio === anio)) throw new Error('Ese año no tiene movimientos.')
    const fin = `${anio}-12-31`
    const saldos = new Map()
    for (const l of db.comprobante_lineas) {
      const k = db.comprobantes.find((x) => x.id === l.comprobante_id)
      const c = db.cuentas_contables.find((x) => x.id === l.cuenta_id)
      if (k.fecha <= fin && c.clase >= 4) saldos.set(c.id, r2((saldos.get(c.id) ?? 0) + (l.debito ?? 0) - (l.credito ?? 0)))
    }
    const lineas = [...saldos].filter(([, v]) => v !== 0).map(([cuenta_id, v]) => (v > 0 ? { cuenta_id, credito: v } : { cuenta_id, debito: -v }))
    const resultado = r2(-[...saldos.values()].reduce((t, v) => t + v, 0))
    if (resultado > 0) lineas.push({ cuenta_id: cuentaDeRegla('cierre_anual', 'utilidad'), credito: resultado })
    if (resultado < 0) lineas.push({ cuenta_id: cuentaDeRegla('cierre_anual', 'perdida'), debito: -resultado })
    const cierre = { id: sigId('cierres_anuales'), anio, resultado, estado: 'vigente', cerrado_en: ahora(), reabierto_en: null }
    db.cierres_anuales.push(cierre)
    for (let mes = 1; mes <= 12; mes++) {
      if (!db.periodos_contables.some((x) => x.anio === anio && x.mes === mes)) {
        db.periodos_contables.push({ id: sigId('periodos_contables'), anio, mes, estado: 'cerrado', cerrado_en: ahora() })
      }
    }
    if (lineas.length >= 2) {
      asientoDeCierre = true
      try {
        asentar('CI', fin, `Cierre del año ${anio}`, lineas, { evento: 'cierre_anual', origen_tabla: 'cierres_anuales', origen_id: cierre.id })
      } finally {
        asientoDeCierre = false
      }
    }
  }
  function reversarDeCierre(tabla, id) {
    asientoDeCierre = true
    try {
      reversarOrigen(tabla, id)
    } finally {
      asientoDeCierre = false
    }
  }

  // --- Compras (fase 3a) ---------------------------------------------------
  const veCompras = () => veContabilidad() || puede('compras')
  const pagadoDe = (compraId) => db.compra_pagos.filter((x) => x.compra_id === compraId && x.estado === 'registrado').reduce((t, x) => t + x.valor, 0)
  const nombreLinea = (l) => l.destino === 'insumo' ? db.insumos.find((i) => i.id === l.insumo_id)?.nombre
    : (l.descripcion ?? db.categorias_finanzas.find((k) => k.id === l.categoria_id)?.nombre)
  // --- Impuestos (fase 3b): igual que privado.calcular_impuestos_compra -----
  const uvtConfirmada = (fecha) => db.uvt.find((u) => u.anio === Number((fecha ?? hoy()).slice(0, 4)) && u.confirmado)?.valor ?? null
  const topeEfectivo = (fecha) => {
    const tope = db.ajustes_tributarios[0].tope_efectivo_uvt
    const uvt = uvtConfirmada(fecha)
    return tope == null || uvt == null ? null : tope * uvt
  }
  const superaTopeEfectivo = (metodoId, valor, fecha) => {
    const t = cuentaDeTesoreria(db.metodos_pago.find((m) => m.id === metodoId)?.cuenta_tesoreria_id)
    const tope = topeEfectivo(fecha)
    return t?.tipo === 'caja' && tope !== null && valor > tope
  }
  const avisosSoporte = (terceroId, tipoSoporte) => {
    const t = db.terceros.find((x) => x.id === terceroId)
    if (!t || ['factura_electronica', 'documento_soporte'].includes(tipoSoporte)) return []
    if (t.facturador_electronico == null) return ['datos_proveedor_pendientes']
    if (t.facturador_electronico) return []
    return t.numero_documento == null || t.rut_path == null ? ['falta_rut'] : ['pendiente_documento_soporte']
  }
  function calcularImpuestos(d) {
    const a = db.ajustes_tributarios[0]
    const t = db.terceros.find((x) => x.id === d.tercero_id)
    const fecha = d.fecha ?? hoy()
    const lineas = Array.isArray(d.lineas) ? d.lineas : []
    const total = lineas.reduce((s, l) => s + (Number(l.valor) || 0), 0)
    let iva = Number(d.iva ?? 0)
    // Con la factura cargada, el IVA es el de cada renglón.
    const exacto = lineas.some((l) => l.iva != null)
    if (exacto) {
      if (lineas.some((l) => Number(l.iva ?? 0) < 0 || Number(l.iva ?? 0) >= Number(l.valor))) throw new Error('El IVA de un renglón no puede ser igual ni mayor que su valor.')
      const suma = Math.round(lineas.reduce((s, l) => s + Number(l.iva ?? 0), 0) * 100) / 100
      if (d.iva != null && iva !== suma) throw new Error('El IVA de la factura no es la suma del IVA de sus renglones.')
      iva = suma
    }
    if (iva < 0 || (total > 0 && iva >= total)) throw new Error('El IVA no puede ser igual ni mayor que lo que pagaste.')
    const avisos = t ? avisosSoporte(t.id, d.tipo_soporte || 'otro') : []
    if (d.cufe != null) {
      const adquirente = String(d.adquirente?.numero_documento ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase()
      const nit = String(db.ajustes_negocio[0]?.nit ?? '').replace(/[^0-9]/g, '')
      if (adquirente === '222222222222' || (adquirente && nit && adquirente !== nit && adquirente !== nit.slice(0, -1))) avisos.push('factura_a_otro')
    }
    const retenciones = []
    if (a.regimen_empresa === 'ordinario' && total > 0 && t && t.regimen !== 'simple') {
      const uvt = uvtConfirmada(fecha)
      if (uvt === null) {
        avisos.push('falta_uvt')
      } else {
        let revisar = false
        const brutos = new Map()
        const ivas = new Map()
        for (const l of lineas) {
          const concepto = l.destino === 'gasto' ? (db.categorias_finanzas.find((k) => k.id === l.categoria_id)?.concepto_retencion ?? null) : 'compras'
          if (concepto) brutos.set(concepto, (brutos.get(concepto) ?? 0) + (Number(l.valor) || 0))
          if (concepto) ivas.set(concepto, (ivas.get(concepto) ?? 0) + Number(l.iva ?? 0))
        }
        for (const [concepto, bruto] of [...brutos].sort((x, y) => x[0].localeCompare(y[0]))) {
          // La base es lo comprado sin IVA.
          const base = Math.round((exacto ? bruto - ivas.get(concepto) : bruto - (iva * bruto) / total) * 100) / 100
          const condicion = concepto === 'honorarios' ? t.tipo_persona : t.declarante === true ? 'declarante' : t.declarante === false ? 'no_declarante' : null
          const tarifas = db.tarifas_retencion.filter((r) => r.concepto === concepto)
          if (condicion == null) {
            if (tarifas.some((r) => r.base_min_uvt == null || base >= r.base_min_uvt * uvt)) revisar = true
            continue
          }
          const tarifa = tarifas.find((r) => r.condicion === condicion)
          if (!tarifa) continue
          if (tarifa.base_min_uvt == null) { revisar = true; continue }
          if (base < tarifa.base_min_uvt * uvt) continue
          if (!tarifa.confirmado) { revisar = true; continue }
          const valor = Math.round((base * tarifa.tarifa) / 100)
          if (valor > 0) retenciones.push({ concepto, condicion, base, tarifa: tarifa.tarifa, valor, cuenta_id: tarifa.cuenta_id })
        }
        if (revisar) avisos.push('retencion_por_revisar')
      }
    }
    const retencion = retenciones.reduce((s, r) => s + r.valor, 0)
    if (d.pago && typeof d.pago === 'object') {
      const pagado = d.pago.toda ? total - (d.retencion_descontada ? retencion : 0) : Number(d.pago.valor ?? 0)
      if (pagado > 0 && superaTopeEfectivo(d.pago.metodo_pago_id, pagado, d.pago.fecha ?? fecha)) avisos.push('efectivo_sobre_tope')
    }
    return { total, iva, iva_descontable: a.iva_descontable === 'si' && iva > 0, iva_exacto: exacto, retenciones, retencion, a_pagar: total - retencion, avisos,
      regimen_empresa: a.regimen_empresa }
  }
  // Igual que el trigger refrescar_avisos_soporte: al completar el proveedor, sus compras se revisan solas.
  function refrescarAvisosSoporte(terceroId) {
    for (const c of db.compras) {
      if (c.tercero_id !== terceroId || c.estado !== 'registrada' || c.documento_soporte_numero !== null) continue
      if (!c.avisos.some((a) => AVISOS_SOPORTE.includes(a))) continue
      c.avisos = [...c.avisos.filter((a) => !AVISOS_SOPORTE.includes(a)), ...avisosSoporte(c.tercero_id, c.tipo_soporte)]
    }
  }
  const resumenCompra = (compraId) => db.compra_lineas.filter((l) => l.compra_id === compraId).slice(0, 4).map(nombreLinea).join(', ')
  const vigenteDe = (tabla, id) => db.comprobantes.find((x) => x.origen_tabla === tabla && x.origen_id === id && x.reversa_de === null && !db.comprobantes.some((r) => r.reversa_de === x.id))
  const resultadoCompra = (c, repetido) => {
    const pagado = pagadoDe(c.id)
    const pendiente = db.cola_contable.some((i) => i.estado !== 'contabilizado' &&
      ((i.origen_tabla === 'compras' && i.origen_id === c.id) || (i.origen_tabla === 'compra_pagos' && db.compra_pagos.some((x) => x.id === i.origen_id && x.compra_id === c.id))))
    return { compra_id: c.id, total: c.total, retenido: c.retenido, pagado, saldo: c.total - c.retenido - pagado, avisos: c.avisos, repetido, contabilizada: !pendiente }
  }
  // Igual que privado.pagar_compra: valida contra el saldo y contabiliza el egreso.
  function pagarCompra(c, valor, metodoId, fecha, nota, clientUuid) {
    const f = fecha ?? hoy()
    if (c.estado === 'anulada') throw new Error('La compra está anulada; no se le pueden registrar pagos.')
    if (!(valor > 0)) throw new Error('Escribe cuánto pagaste.')
    if (!db.metodos_pago.some((m) => m.id === metodoId && m.activo)) throw new Error('Elige con qué pagaste.')
    if (f > hoy()) throw new Error('La fecha no puede ser futura.')
    if (f < c.fecha) throw new Error('El pago no puede ser anterior a la compra.')
    const saldo = c.total - c.retenido - pagadoDe(c.id)
    if (valor > saldo) throw new Error(`Es más de lo que se debe de esta compra ($ ${saldo.toLocaleString('es-CO')}).`)
    const sobreTope = superaTopeEfectivo(metodoId, valor, f)
    const pg = { id: sigId('compra_pagos'), compra_id: c.id, fecha: f, valor, metodo_pago_id: metodoId, nota: nota?.trim() || null, estado: 'registrado',
      anulado_en: null, motivo_anulacion: null, client_uuid: clientUuid ?? null, creado_por: cuentas[correoActual].id, creado_en: ahora(),
      sobre_tope_efectivo: sobreTope }
    db.compra_pagos.push(pg)
    if (sobreTope && !c.avisos.includes('efectivo_sobre_tope')) c.avisos = [...c.avisos, 'efectivo_sobre_tope']
    encolarPagoCompra(pg)
    return pg
  }
  function detalleCompra(c) {
    const libros = veContabilidad()
    const comprobante = (tabla, id) => {
      const k = libros ? vigenteDe(tabla, id) : null
      return { comprobante_id: k?.id ?? null, comprobante: k ? `${k.tipo}-${k.numero}` : null }
    }
    const pagado = pagadoDe(c.id)
    return {
      id: c.id, fecha: c.fecha, tercero_id: c.tercero_id, proveedor: db.terceros.find((t) => t.id === c.tercero_id)?.nombre, tipo_soporte: c.tipo_soporte,
      numero_soporte: c.numero_soporte, soporte_path: c.soporte_path, nota: c.nota, total: c.total, estado: c.estado, anulada_en: c.anulada_en,
      motivo_anulacion: c.motivo_anulacion, creado_en: c.creado_en,
      registrada_por: Object.values(cuentas).find((u) => u.id === c.creado_por)?.perfil.nombre ?? null,
      iva: c.iva, iva_descontable: c.iva_descontable, retenido: c.retenido, avisos: c.avisos,
      avisos_resueltos: c.avisos_resueltos.map(({ aviso, nota, en }) => ({ aviso, nota, en })), documento_soporte_numero: c.documento_soporte_numero,
      cufe: c.cufe ?? null, xml_path: c.xml_path ?? null, adquirente_documento: c.adquirente_documento ?? null, adquirente_nombre: c.adquirente_nombre ?? null,
      retenciones: db.compra_retenciones.filter((r) => r.compra_id === c.id)
        .map(({ concepto, base, tarifa, valor, descontada }) => ({ concepto, base, tarifa, valor, descontada })),
      pagado, saldo: c.estado === 'anulada' ? 0 : c.total - c.retenido - pagado, ...comprobante('compras', c.id),
      por_contabilizar: !resultadoCompra(c, false).contabilizada,
      lineas: db.compra_lineas.filter((l) => l.compra_id === c.id).map((l) => ({
        id: l.id, destino: l.destino, insumo_id: l.insumo_id, categoria_id: l.categoria_id,
        nombre: l.destino === 'insumo' ? db.insumos.find((i) => i.id === l.insumo_id)?.nombre
          : l.destino === 'activo' ? l.descripcion : db.categorias_finanzas.find((k) => k.id === l.categoria_id)?.nombre,
        descripcion: l.descripcion, cantidad: l.cantidad, unidad: l.unidad, cantidad_base: l.cantidad_base,
        unidad_base: l.insumo_id ? db.insumos.find((i) => i.id === l.insumo_id)?.unidad_base : null, valor: l.valor, iva: l.iva ?? 0, costo_unitario: l.costo_unitario,
      })),
      pagos: db.compra_pagos.filter((x) => x.compra_id === c.id).map((x) => ({
        id: x.id, fecha: x.fecha, valor: x.valor, metodo_pago_id: x.metodo_pago_id, metodo: db.metodos_pago.find((m) => m.id === x.metodo_pago_id)?.nombre,
        nota: x.nota, estado: x.estado, motivo_anulacion: x.motivo_anulacion, sobre_tope_efectivo: x.sobre_tope_efectivo, ...comprobante('compra_pagos', x.id),
      })),
    }
  }

  // --- Caja y bancos (fase 2): los saldos salen del mayor ------------------
  const veTesoreria = (tipo) => veContabilidad() || (tipo === 'caja' && puede('finanzas'))
  const lineasDeCuenta = (cuentaId) => lineasConFecha().filter((l) => l.cuenta_id === cuentaId)
  const saldoTesoreria = (id) => lineasDeCuenta(cuentaDeTesoreria(id).cuenta_id).reduce((t, l) => t + l.debito - l.credito, 0)
  function saldosTesoreria() {
    const corte = new Date(`${hoy()}T12:00:00-05:00`)
    corte.setUTCDate(corte.getUTCDate() - db.ajustes_contables[0].dias_max_efectivo)
    const fechaCorte = fechaBogota(corte.toISOString())
    return db.cuentas_tesoreria.filter((t) => veTesoreria(t.tipo)).sort((a, b) => a.orden - b.orden).map((t) => {
      const lineas = lineasDeCuenta(t.cuenta_id)
      return { id: t.id, nombre: t.nombre, tipo: t.tipo, activo: t.activo,
        saldo: lineas.reduce((s, l) => s + l.debito - l.credito, 0),
        saldo_corte: lineas.filter((l) => l.comprobante.fecha < fechaCorte).reduce((s, l) => s + l.debito - l.credito, 0),
        salidas_despues_corte: lineas.filter((l) => l.comprobante.fecha >= fechaCorte).reduce((s, l) => s + l.credito, 0) }
    })
  }
  // Igual que privado.movimientos_tesoreria: entra, sale y saldo; las ventas de feria, juntas por día.
  function movimientosTesoreria(tesoreriaId, desde, hasta) {
    const yo = cuentas[correoActual].id
    const lineas = lineasDeCuenta(cuentaDeTesoreria(tesoreriaId).cuenta_id)
    let saldo = lineas.filter((l) => l.comprobante.fecha < desde).reduce((t, l) => t + l.debito - l.credito, 0)
    const filas = [{ fecha: null, descripcion: 'Saldo anterior', entra: null, sale: null, saldo, origen_tabla: null, origen_id: null,
      comprobante_id: null, comprobante: null, puede_abrir: false }]
    const grupos = []
    for (const l of lineas.filter((x) => x.comprobante.fecha >= desde && x.comprobante.fecha <= hasta)) {
      const k = l.comprobante
      const feriaId = k.origen_tabla === 'evento_ventas' && k.reversa_de === null ? (db.evento_ventas.find((v) => v.id === k.origen_id)?.evento_id ?? null) : null
      let g = grupos.find((x) => x.fecha === k.fecha && (feriaId !== null ? x.feriaId === feriaId : x.comprobante_id === k.id))
      if (!g) {
        g = { fecha: k.fecha, feriaId, orden: k.id, comprobante_id: feriaId === null ? k.id : null, comprobante: feriaId === null ? `${k.tipo}-${k.numero}` : null,
          descripcion: k.descripcion, origen_tabla: k.origen_tabla, origen_id: k.origen_id, entra: 0, sale: 0 }
        grupos.push(g)
      }
      g.entra += l.debito
      g.sale += l.credito
    }
    for (const g of grupos.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.orden - b.orden)) {
      saldo += g.entra - g.sale
      const feria = g.feriaId !== null
      filas.push({ fecha: g.fecha, descripcion: feria ? `Ventas en feria · ${db.eventos.find((e) => e.id === g.feriaId)?.nombre ?? `#${g.feriaId}`}` : g.descripcion,
        entra: g.entra, sale: g.sale, saldo, origen_tabla: feria ? 'eventos' : g.origen_tabla === 'compra_pagos' ? 'compras' : g.origen_tabla,
        origen_id: feria ? g.feriaId : g.origen_tabla === 'compra_pagos' ? (db.compra_pagos.find((x) => x.id === g.origen_id)?.compra_id ?? null) : g.origen_id,
        comprobante_id: g.comprobante_id, comprobante: g.comprobante,
        puede_abrir: feria ? puede('ferias')
          : g.origen_tabla === 'compra_pagos' ? veCompras()
          : g.origen_tabla === 'movimientos_financieros'
            ? perfilActual().rol === 'admin' || (puede('finanzas') && db.movimientos_financieros.some((m) => m.id === g.origen_id && m.creado_por === yo))
            : ['traslados_tesoreria', 'arqueos_caja'].includes(g.origen_tabla) })
    }
    return filas
  }
  // Igual que privado.efectivo_evento: lo que entró y salió de la caja en la feria.
  function efectivoEvento(eventoId) {
    const defecto = cuentaDeTesoreria(db.ajustes_contables[0].cuenta_tesoreria_defecto_id)
    const caja = defecto?.tipo === 'caja' ? defecto.id
      : (db.cuentas_tesoreria.filter((t) => t.tipo === 'caja' && t.activo).sort((a, b) => a.orden - b.orden)[0]?.id ?? null)
    const ventas = db.evento_ventas.filter((v) => v.evento_id === eventoId && v.total > 0 && tesoreriaDePago(v.metodo_pago_id) === caja)
    const gastos = db.movimientos_financieros.filter((m) => m.evento_id === eventoId && m.tipo === 'gasto' && tesoreriaDePago(m.metodo_pago_id) === caja)
    const totalVentas = ventas.reduce((t, v) => t + v.total, 0)
    const totalGastos = gastos.reduce((t, m) => t + m.valor, 0)
    return { cuenta_tesoreria_id: caja, ventas: totalVentas, gastos: totalGastos, esperado: totalVentas - totalGastos, hubo: ventas.length + gastos.length > 0 }
  }
  function nuevoArqueo(datos) {
    const a = { id: sigId('arqueos_caja'), evento_id: null, fecha: hoy(), base: 0, nota: null, creado_por: cuentas[correoActual].id, creado_en: ahora(), ...datos }
    a.diferencia = a.contado - a.base - a.esperado
    db.arqueos_caja.push(a)
    const item = encolarArqueo(a)
    if (item?.estado === 'error') {
      db.arqueos_caja = db.arqueos_caja.filter((x) => x !== a)
      db.cola_contable = db.cola_contable.filter((i) => i !== item)
      throw new Error(item.motivo)
    }
    return a
  }
  function borrarArqueoDeEvento(eventoId) {
    const a = db.arqueos_caja.find((x) => x.evento_id === eventoId)
    if (!a) return
    reversarOrigen('arqueos_caja', a.id)
    db.arqueos_caja = db.arqueos_caja.filter((x) => x !== a)
  }
  function procesarCola() {
    const pendientes = db.cola_contable.filter((i) => i.estado !== 'contabilizado')
    pendientes.forEach(procesarItem)
    db.cola_contable = db.cola_contable.filter((i) => i.estado !== 'omitido')
    return { contabilizados: pendientes.filter((i) => i.estado === 'contabilizado').length, con_error: pendientes.filter((i) => i.estado === 'error').length }
  }
  const lineasConFecha = () => db.comprobante_lineas.map((l) => ({ ...l, comprobante: db.comprobantes.find((c) => c.id === l.comprobante_id) }))
  function balancePrueba(desde, hasta) {
    const lineas = lineasConFecha()
    return db.cuentas_contables.filter((c) => c.acepta_movimiento).map((c) => {
      const propias = lineas.filter((l) => l.cuenta_id === c.id)
      const saldo_inicial = propias.filter((l) => l.comprobante.fecha < desde).reduce((t, l) => t + l.debito - l.credito, 0)
      const periodo = propias.filter((l) => l.comprobante.fecha >= desde && l.comprobante.fecha <= hasta)
      const debitos = periodo.reduce((t, l) => t + l.debito, 0)
      const creditos = periodo.reduce((t, l) => t + l.credito, 0)
      return { cuenta_id: c.id, codigo: c.codigo, nombre: c.nombre, clase: c.clase, naturaleza: c.naturaleza, saldo_inicial, debitos, creditos,
        saldo_final: saldo_inicial + debitos - creditos }
    }).filter((f) => f.saldo_inicial || f.debitos || f.creditos).sort((a, b) => a.codigo.localeCompare(b.codigo))
  }
  function auxiliar(desde, hasta, cuentaId, terceroId) {
    const propias = lineasConFecha().filter((l) => (cuentaId == null || l.cuenta_id === cuentaId) && (terceroId == null || l.tercero_id === terceroId))
      .sort((a, b) => a.comprobante.fecha.localeCompare(b.comprobante.fecha) || a.id - b.id)
    let saldo = propias.filter((l) => l.comprobante.fecha < desde).reduce((t, l) => t + l.debito - l.credito, 0)
    const filas = [{ fecha: null, comprobante_id: null, comprobante: null, descripcion: 'Saldo anterior', cuenta: null, tercero: null, debito: null, credito: null, saldo }]
    for (const l of propias.filter((x) => x.comprobante.fecha >= desde && x.comprobante.fecha <= hasta)) {
      saldo += l.debito - l.credito
      const cuenta = db.cuentas_contables.find((c) => c.id === l.cuenta_id)
      filas.push({ fecha: l.comprobante.fecha, comprobante_id: l.comprobante_id, comprobante: `${l.comprobante.tipo}-${l.comprobante.numero}`,
        descripcion: l.comprobante.descripcion, cuenta: `${cuenta.codigo} ${cuenta.nombre}`, tercero: db.terceros.find((t) => t.id === l.tercero_id)?.nombre ?? null,
        debito: l.debito, credito: l.credito, saldo })
    }
    return filas
  }
  function movimiento(f) {
    const m = { id: sigId('movimientos_inventario'), fecha: hoy(), insumo_id: null, presentacion_id: null, motivo: null, produccion_id: null,
      pedido_id: null, compra_id: null, client_uuid: null, clase_merma: null, creado_en: ahora(), ...f }
    db.movimientos_inventario.push(m)
    // La producción y la compra se valorizan cuando ya está todo lo que necesitan.
    if (!['produccion', 'consumo_produccion'].includes(m.tipo) && !(m.tipo === 'entrada' && m.compra_id)) valorizar(m)
    return m
  }
  const FACTOR = { g: ['m', 1], kg: ['m', 1000], ml: ['v', 1], l: ['v', 1000], und: ['u', 1] }
  const convertir = (c, de, a) => (FACTOR[de][0] === FACTOR[a][0] ? (c * FACTOR[de][1]) / FACTOR[a][1] : null)
  // Igual que privado.plan_produccion
  function planProduccion(presentacionId, cantidad) {
    const receta = db.recetas.find((r) => r.presentacion_id === presentacionId)
    return db.receta_lineas.filter((l) => l.receta_id === receta?.id).sort((a, b) => a.orden - b.orden).map((l) => {
      const i = db.insumos.find((x) => x.id === l.insumo_id)
      const motivo = i.tipo === 'proceso' ? (l.delegable ? 'proceso_delegable' : 'proceso')
        : receta.rendimiento_cantidad === null ? 'sin_rendimiento'
        : l.cantidad === null || l.unidad === null ? 'sin_cantidad'
        : i.unidad_base === null ? 'insumo_sin_unidad'
        : convertir(1, l.unidad, i.unidad_base) === null ? 'unidad_incompatible' : null
      return { insumo_id: i.id, insumo: i.nombre, tipo: i.tipo, unidad: i.unidad_base, motivo,
        cantidad: motivo === null ? Math.round((convertir(l.cantidad, l.unidad, i.unidad_base) * cantidad / receta.rendimiento_cantidad) * 10000) / 10000 : null }
    })
  }
  const existencia = (campo, id) => db.movimientos_inventario.filter((m) => m[campo] === id).reduce((s, m) => s + m.cantidad, 0)

  // --- Inventario valorizado (fase 4a) --------------------------------------
  // Espejo de …_cont_f4_capas.sql, sin concurrencia ni "pendientes": cada entrada
  // con costo es una capa y lo que sale gasta primero la más antigua (PEPS).
  const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100
  const r4 = (n) => Math.round(n * 10000) / 10000
  let capasSinContabilizar = false
  const esDelItem = (insumoId, presentacionId) => (c) => (c.insumo_id ?? null) === (insumoId ?? null) && (c.presentacion_id ?? null) === (presentacionId ?? null)
  const porFechaId = (a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id
  function nombreItem(insumoId, presentacionId) {
    if (insumoId != null) return db.insumos.find((i) => i.id === insumoId)?.nombre ?? '?'
    const pr = db.presentaciones.find((x) => x.id === presentacionId)
    const prod = db.productos.find((x) => x.id === pr?.producto_id)
    if (!prod) return '?'
    return prod.nombre + (db.presentaciones.filter((x) => x.producto_id === prod.id).length > 1 ? ` · ${pr.nombre}` : '')
  }
  const cuentaInventarioItem = (insumoId) =>
    insumoId != null ? cuentaInventario(db.insumos.find((i) => i.id === insumoId)) : db.ajustes_contables[0].cuenta_inventario_productos_id
  // Igual que privado.lote_anulado.
  const loteAnulado = (id) => Boolean(id && db.producciones.find((x) => x.id === id)?.anulada_en)
  // Igual que privado.ultimo_costo: la última capa con costo; si no, el de referencia; si no, cero.
  function ultimoCosto(insumoId, presentacionId) {
    const c = db.inventario_capas.filter(esDelItem(insumoId, presentacionId))
      .filter((x) => x.origen !== 'descubierto' && x.cantidad > 0 && x.costo_total > 0)
      // El de un lote anulado solo si no hay otro.
      .sort((a, b) => loteAnulado(b.produccion_id) - loteAnulado(a.produccion_id) || porFechaId(a, b)).at(-1)
    return c ? c.costo_total / c.cantidad : (db.insumo_costos.find((k) => k.insumo_id === insumoId)?.costo_unitario ?? 0)
  }
  // Igual que privado.refrescar_costo_referencia: el costo de referencia es el de la última compra registrada.
  function refrescarCostoReferencia(insumoId) {
    const ultima = db.compra_lineas
      .filter((l) => l.destino === 'insumo' && l.insumo_id === insumoId && db.compras.find((c) => c.id === l.compra_id)?.estado === 'registrada')
      .map((l) => ({ l, fecha: db.compras.find((c) => c.id === l.compra_id).fecha }))
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.l.id - b.l.id).at(-1)
    if (!ultima) return
    const costo = Math.round((ultima.l.costo / ultima.l.cantidad_base) * 10000) / 10000
    const k = db.insumo_costos.find((x) => x.insumo_id === insumoId)
    if (k) Object.assign(k, { costo_unitario: costo, estado_dato: 'confirmado' })
    else db.insumo_costos.push({ insumo_id: insumoId, costo_unitario: costo, estado_dato: 'confirmado', nota: null })
  }
  // Igual que privado.evento_de_movimiento.
  function eventoDeMovimiento(m) {
    if (['produccion', 'consumo_produccion'].includes(m.tipo)) return null
    if (m.produccion_id) return 'ajuste_costo_inventario'
    if (m.compra_id) return m.tipo === 'ajuste' ? 'ajuste_costo_inventario' : null
    if (m.tipo === 'venta') return 'costo_venta'
    if (m.tipo === 'merma') return m.clase_merma === 'accidente' ? 'merma_accidente' : 'merma_inventario'
    if (m.cantidad < 0) return 'faltante_inventario'
    if (m.tipo === 'ajuste' && (m.pedido_id || m.evento_venta_id)) return 'costo_venta'
    return 'sobrante_inventario'
  }
  const encolarInventario = (evento, tabla, id, resumen, fecha) => {
    if (evento && !capasSinContabilizar) encolarHecho(evento, tabla, id, resumen, fecha)
  }
  const anotarConsumo = (f) => db.inventario_consumos.push({ id: sigId('inventario_consumos'), movimiento_id: null, revierte_consumo_id: null, regularizacion_id: null, ...f })
  // Igual que privado.crear_capa: si había descubierto, la capa lo cubre y anota la diferencia de costo.
  function crearCapa({ insumo_id = null, presentacion_id = null, fecha, origen, cantidad, costo_total, estimado = false, incompleto = false,
    movimiento_id = null, compra_linea_id = null, produccion_id = null }) {
    const capa = { id: sigId('inventario_capas'), insumo_id, presentacion_id, fecha, origen, cuenta_id: cuentaInventarioItem(insumo_id), movimiento_id,
      compra_linea_id, produccion_id, cantidad, saldo: cantidad, costo_total: r2(costo_total), costo_saldo: r2(costo_total), estimado, incompleto, agotada_en: null }
    db.inventario_capas.push(capa)
    const d = db.inventario_capas.find((c) => c.origen === 'descubierto' && c.saldo < 0 && esDelItem(insumo_id, presentacion_id)(c))
    if (!d) return capa
    const q = Math.min(-d.saldo, capa.cantidad)
    const real = q === capa.cantidad ? capa.costo_total : r2((capa.costo_total * q) / capa.cantidad)
    const antes = q === -d.saldo ? -d.costo_saldo : r2((-d.costo_saldo * q) / -d.saldo)
    const reg = { id: sigId('inventario_regularizaciones'), fecha, capa_descubierto_id: d.id, capa_id: capa.id, cantidad: q, costo_estimado: antes, costo_real: real }
    db.inventario_regularizaciones.push(reg)
    Object.assign(capa, { saldo: r4(capa.saldo - q), costo_saldo: r2(capa.costo_saldo - real) })
    if (capa.saldo === 0) capa.agotada_en = fecha
    Object.assign(d, { saldo: r4(d.saldo + q), costo_saldo: r2(d.costo_saldo + antes) })
    anotarConsumo({ capa_id: capa.id, fecha, cantidad: q, costo: real, regularizacion_id: reg.id })
    anotarConsumo({ capa_id: d.id, fecha, cantidad: -q, costo: -antes, regularizacion_id: reg.id })
    if (real !== antes) encolarInventario('ajuste_costo_inventario', 'inventario_regularizaciones', reg.id, `Ajuste de costo de ${nombreItem(insumo_id, presentacion_id)}`, fecha)
    return capa
  }
  // Igual que privado.consumir_capas: la preferida primero, después de la más antigua a la más nueva; lo que falte, al descubierto.
  function consumirCapas(insumoId, presentacionId, cantidad, movimientoId, fecha, preferida = null) {
    let resta = cantidad
    let total = 0
    const capas = db.inventario_capas.filter(esDelItem(insumoId, presentacionId)).filter((c) => c.origen !== 'descubierto' && c.saldo > 0)
      .sort((a, b) => (b.id === preferida) - (a.id === preferida) || porFechaId(a, b))
    for (const c of capas) {
      if (resta <= 0) break
      const q = Math.min(c.saldo, resta)
      const costo = q === c.saldo ? c.costo_saldo : r2((c.costo_saldo * q) / c.saldo)
      Object.assign(c, { saldo: r4(c.saldo - q), costo_saldo: r2(c.costo_saldo - costo) })
      if (c.saldo === 0) c.agotada_en = fecha > c.fecha ? fecha : c.fecha
      anotarConsumo({ capa_id: c.id, movimiento_id: movimientoId, fecha, cantidad: q, costo })
      total = r2(total + costo)
      resta = r4(resta - q)
    }
    if (resta > 0) {
      const costo = r2(resta * ultimoCosto(insumoId, presentacionId))
      let d = db.inventario_capas.find((c) => c.origen === 'descubierto' && esDelItem(insumoId, presentacionId)(c))
      if (!d) {
        d = { id: sigId('inventario_capas'), insumo_id: insumoId ?? null, presentacion_id: presentacionId ?? null, fecha, origen: 'descubierto',
          cuenta_id: cuentaInventarioItem(insumoId), movimiento_id: null, compra_linea_id: null, produccion_id: null, cantidad: 0, saldo: 0,
          costo_total: 0, costo_saldo: 0, estimado: true, incompleto: false, agotada_en: null }
        db.inventario_capas.push(d)
      }
      Object.assign(d, { saldo: r4(d.saldo - resta), costo_saldo: r2(d.costo_saldo - costo) })
      anotarConsumo({ capa_id: d.id, movimiento_id: movimientoId, fecha, cantidad: resta, costo })
      total = r2(total + costo)
    }
    return total
  }
  // Igual que privado.linea_de_anulacion: el k-ésimo ajuste de la compra deshace su k-ésimo renglón de insumo.
  function lineaDeAnulacion(m) {
    const k = db.movimientos_inventario.filter((a) => a.compra_id === m.compra_id && a.tipo === 'ajuste' && a.id <= m.id).length
    const l = db.compra_lineas.filter((x) => x.compra_id === m.compra_id && x.destino === 'insumo').sort((a, b) => a.orden - b.orden || a.id - b.id)[k - 1]
    return l && l.insumo_id === m.insumo_id ? l : null
  }
  // Igual que privado.valorizar: decide cómo se valoriza un movimiento (una sola vez).
  function valorizar(m) {
    if (m.tipo === 'consumo_produccion') return
    if (m.produccion_id && (m.tipo === 'ajuste' || loteAnulado(m.produccion_id))) return
    if (db.inventario_capas.some((c) => c.movimiento_id === m.id) || db.inventario_consumos.some((x) => x.movimiento_id === m.id)) return
    if (m.tipo === 'produccion') return valorizarProduccion(db.producciones.find((x) => x.id === m.produccion_id), m)
    if (m.compra_id && m.tipo === 'entrada') {
      const l = db.compra_lineas.find((x) => x.movimiento_inventario_id === m.id)
      if (l) crearCapa({ insumo_id: l.insumo_id, fecha: m.fecha, origen: 'compra', cantidad: l.cantidad_base, costo_total: l.costo, movimiento_id: m.id, compra_linea_id: l.id })
      return
    }
    if (m.compra_id) {
      const l = lineaDeAnulacion(m)
      const capa = db.inventario_capas.find((c) => l && c.compra_linea_id === l.id)
      consumirCapas(m.insumo_id, null, -m.cantidad, m.id, m.fecha, capa?.id ?? null)
      return encolarInventario('ajuste_costo_inventario', 'movimientos_inventario', m.id, m.motivo, m.fecha)
    }
    if (m.cantidad < 0) {
      consumirCapas(m.insumo_id, m.presentacion_id, -m.cantidad, m.id, m.fecha)
    } else if (m.tipo === 'ajuste' && (m.pedido_id || m.evento_venta_id)) {
      // Pedido reabierto o venta de feria borrada: vuelve a las mismas capas, al mismo costo.
      let resta = m.cantidad
      const ventas = db.movimientos_inventario.filter((v) => v.tipo === 'venta' && v.presentacion_id === m.presentacion_id &&
        ((m.pedido_id && v.pedido_id === m.pedido_id) || (m.evento_venta_id && v.evento_venta_id === m.evento_venta_id))).map((v) => v.id)
      for (const s of db.inventario_consumos.filter((x) => ventas.includes(x.movimiento_id) && x.cantidad > 0).sort((a, b) => b.id - a.id)) {
        if (resta <= 0) break
        const devueltos = db.inventario_consumos.filter((x) => x.revierte_consumo_id === s.id)
        const disponible = r4(s.cantidad + devueltos.reduce((t, x) => t + x.cantidad, 0))
        const costoDisponible = r2(s.costo + devueltos.reduce((t, x) => t + x.costo, 0))
        if (disponible <= 0) continue
        const q = Math.min(disponible, resta)
        const costo = q === disponible ? costoDisponible : r2((costoDisponible * q) / disponible)
        const capa = db.inventario_capas.find((c) => c.id === s.capa_id)
        Object.assign(capa, { saldo: r4(capa.saldo + q), costo_saldo: r2(capa.costo_saldo + costo), agotada_en: null })
        anotarConsumo({ capa_id: capa.id, movimiento_id: m.id, fecha: m.fecha, cantidad: -q, costo: -costo, revierte_consumo_id: s.id })
        resta = r4(resta - q)
      }
      if (resta > 0) {
        crearCapa({ insumo_id: m.insumo_id, presentacion_id: m.presentacion_id, fecha: m.fecha, origen: 'ajuste', cantidad: resta,
          costo_total: resta * ultimoCosto(m.insumo_id, m.presentacion_id), estimado: true, movimiento_id: m.id })
      }
    } else {
      // Sobrante de un conteo o entrada suelta: entra al último costo conocido.
      crearCapa({ insumo_id: m.insumo_id, presentacion_id: m.presentacion_id, fecha: m.fecha, origen: 'ajuste', cantidad: m.cantidad,
        costo_total: m.cantidad * ultimoCosto(m.insumo_id, m.presentacion_id), estimado: true, movimiento_id: m.id })
    }
    encolarInventario(eventoDeMovimiento(m), 'movimientos_inventario', m.id, m.motivo ?? `${m.tipo} de ${nombreItem(m.insumo_id, m.presentacion_id)}`, m.fecha)
  }
  // Igual que privado.valorizar_produccion: el lote vale lo gastado más los procesos que hizo un tercero.
  function valorizarProduccion(p, entrada) {
    const consumos = db.movimientos_inventario.filter((m) => m.produccion_id === p.id && m.tipo === 'consumo_produccion').sort((a, b) => a.id - b.id)
    let insumos = 0
    for (const m of consumos) insumos = r2(insumos + consumirCapas(m.insumo_id, null, -m.cantidad, m.id, m.fecha))
    const receta = db.recetas.find((r) => r.presentacion_id === p.presentacion_id)
    let procesos = 0
    let sinValor = false
    if (p.procesos_por === 'delegados') {
      for (const l of db.receta_lineas.filter((x) => x.receta_id === receta?.id && x.delegable && db.insumos.find((i) => i.id === x.insumo_id)?.tipo === 'proceso')) {
        if (l.base_valor === 'por_helado' && l.valor_registrado != null) procesos += l.valor_registrado * p.cantidad
        else if (l.base_valor === 'por_lote' && l.valor_registrado != null && receta.rendimiento_cantidad != null) procesos += (l.valor_registrado * p.cantidad) / receta.rendimiento_cantidad
        else sinValor = true
      }
      procesos = r2(procesos)
    }
    const omitidos = planProduccion(p.presentacion_id, p.cantidad).filter((l) => l.motivo !== null && !l.motivo.startsWith('proceso')).length
    const ids = consumos.map((m) => m.id)
    const estimado = db.inventario_consumos.some((s) => ids.includes(s.movimiento_id) &&
      db.inventario_capas.some((c) => c.id === s.capa_id && (c.estimado || c.origen === 'descubierto')))
    const indirectos = r2(db.produccion_indirectos.filter((x) => x.produccion_id === p.id).reduce((t, x) => t + x.valor, 0))
    crearCapa({ presentacion_id: p.presentacion_id, fecha: p.fecha, origen: 'produccion', cantidad: p.cantidad, costo_total: r2(insumos + procesos + indirectos), estimado,
      incompleto: omitidos > 0 || sinValor || insumos + procesos === 0, movimiento_id: entrada.id, produccion_id: p.id })
    encolarInventario('produccion', 'producciones', p.id, `Producción #${p.id} · ${nombreItem(null, p.presentacion_id)}`, p.fecha)
  }
  const consumosDeProduccion = (produccionId, insumoId) => {
    const ids = db.movimientos_inventario.filter((m) => m.produccion_id === produccionId && m.tipo === 'consumo_produccion' && m.insumo_id === insumoId).map((m) => m.id)
    return db.inventario_consumos.filter((s) => ids.includes(s.movimiento_id))
  }
  const diferenciaAlAnular = (m, sale, entra) => m.presentacion_id
    ? r2(sale - (db.inventario_capas.find((c) => c.produccion_id === m.produccion_id)?.costo_total ?? 0))
    : r2(consumosDeProduccion(m.produccion_id, m.insumo_id).reduce((t, s) => t + s.costo, 0) - entra)
  // Igual que privado.devolver_insumo: vuelve a sus capas, al mismo costo.
  function devolverInsumo(m) {
    for (const s of consumosDeProduccion(m.produccion_id, m.insumo_id).sort((a, b) => b.id - a.id)) {
      const capa = db.inventario_capas.find((c) => c.id === s.capa_id)
      const descubierto = capa.origen === 'descubierto'
      const q = descubierto ? Math.min(s.cantidad, -capa.saldo) : s.cantidad
      const vuelve = q === s.cantidad ? s.costo : r2((s.costo * q) / s.cantidad)
      if (q > 0) {
        const costo = descubierto && q === -capa.saldo ? -capa.costo_saldo : vuelve
        Object.assign(capa, { saldo: r4(capa.saldo + q), costo_saldo: r2(capa.costo_saldo + costo), agotada_en: null })
        anotarConsumo({ capa_id: capa.id, movimiento_id: m.id, fecha: m.fecha, cantidad: -q, costo: -costo, revierte_consumo_id: s.id })
      }
      if (s.cantidad > q) crearCapa({ insumo_id: m.insumo_id, fecha: m.fecha, origen: 'ajuste', cantidad: r4(s.cantidad - q), costo_total: r2(s.costo - vuelve), estimado: true, movimiento_id: m.id })
    }
  }
  // Igual que privado.sacar_lote: primero de su capa; lo ya vendido, de las demás o del descubierto.
  function sacarLote(m) {
    const capa = db.inventario_capas.find((c) => c.produccion_id === m.produccion_id)
    if (!capa) return
    for (const r of db.inventario_regularizaciones.filter((x) => x.capa_id === capa.id)) {
      reversarOrigen('inventario_regularizaciones', r.id)
      const d = db.inventario_capas.find((c) => c.id === r.capa_descubierto_id)
      Object.assign(capa, { saldo: r4(capa.saldo + r.cantidad), costo_saldo: r2(capa.costo_saldo + r.costo_real), agotada_en: null })
      Object.assign(d, { saldo: r4(d.saldo - r.cantidad), costo_saldo: r2(d.costo_saldo - r.costo_estimado) })
      db.inventario_consumos = db.inventario_consumos.filter((s) => s.regularizacion_id !== r.id)
      db.inventario_regularizaciones = db.inventario_regularizaciones.filter((x) => x !== r)
    }
    consumirCapas(null, m.presentacion_id, -m.cantidad, m.id, m.fecha, capa.id)
  }
  const mesCerrado = (fecha) => db.periodos_contables.some((k) => k.anio === Number(fecha.slice(0, 4)) && k.mes === Number(fecha.slice(5, 7)) && k.estado === 'cerrado')
  // Igual que privado.anular_produccion.
  function anularProduccion(p, motivo) {
    reversarOrigen('producciones', p.id)
    const originales = db.movimientos_inventario.filter((m) => m.produccion_id === p.id)
    const texto = `Producción #${p.id} anulada: ${motivo}`
    const nuevos = originales.map((o) => movimiento({ fecha: p.fecha, tipo: 'ajuste', insumo_id: o.insumo_id, presentacion_id: o.presentacion_id,
      cantidad: -o.cantidad, produccion_id: p.id, motivo: texto }))
    for (const m of nuevos) (m.insumo_id ? devolverInsumo : sacarLote)(m)
    for (const m of nuevos) encolarInventario('ajuste_costo_inventario', 'movimientos_inventario', m.id, texto, m.fecha)
    Object.assign(p, { anulada_en: ahora(), anulada_por: cuentas[correoActual].id, motivo_anulacion: motivo })
    return { produccion_id: p.id, insumos: nuevos.length - 1, repetido: false, existencia: existencia('presentacion_id', p.presentacion_id) }
  }
  // Igual que privado.detalle_produccion.
  function detalleProduccion(p) {
    const suyos = db.movimientos_inventario.filter((m) => m.produccion_id === p.id && m.tipo !== 'ajuste')
    const ultimo = Math.max(...suyos.map((m) => m.id))
    const quien = (id) => Object.values(cuentas).find((c) => c.id === id)?.perfil?.nombre ?? null
    return { id: p.id, fecha: p.fecha, presentacion_id: p.presentacion_id, producto: nombreItem(null, p.presentacion_id), cantidad: p.cantidad,
      procesos_por: p.procesos_por, nota: p.nota ?? null, creado_en: p.creado_en, creado_por: quien(p.creado_por), anulada_en: p.anulada_en ?? null,
      anulada_por: quien(p.anulada_por), motivo_anulacion: p.motivo_anulacion ?? null,
      insumos: suyos.filter((m) => m.insumo_id).map((m) => {
        const i = db.insumos.find((x) => x.id === m.insumo_id)
        return { insumo_id: i.id, nombre: i.nombre, cantidad: -m.cantidad, unidad: i.unidad_base }
      }),
      existencia: existencia('presentacion_id', p.presentacion_id), mes_cerrado: mesCerrado(p.fecha),
      contados_despues: [...new Set(db.movimientos_inventario
        .filter((m) => m.id > ultimo && m.tipo === 'ajuste' && !m.produccion_id && !m.pedido_id && !m.compra_id && !m.evento_venta_id &&
          suyos.some((s) => s.insumo_id === m.insumo_id && s.presentacion_id === m.presentacion_id))
        .map((m) => nombreItem(m.insumo_id, m.presentacion_id)))] }
  }
  // Igual que privado.reconstruir_capas: se rehacen desde el libro de movimientos, sin contabilizar.
  function reconstruirCapas() {
    capasSinContabilizar = true
    Object.assign(db, { inventario_capas: [], inventario_consumos: [], inventario_regularizaciones: [] })
    for (const m of [...db.movimientos_inventario].sort(porFechaId)) valorizar(m)
    capasSinContabilizar = false
  }
  // Junta las líneas de una misma cuenta y lado, y descarta las de valor cero.
  function agruparLineas(lineas) {
    const mapa = new Map()
    for (const l of lineas) {
      const lado = l.debito ? 'debito' : 'credito'
      const valor = l.debito ?? l.credito ?? 0
      if (!valor) continue
      if (l.cuenta_id == null) throw new Error('Falta una cuenta de inventario. Asígnala en Contabilidad › A qué cuenta va cada cosa.')
      const clave = `${l.cuenta_id}-${lado}`
      mapa.set(clave, { cuenta_id: l.cuenta_id, [lado]: r2((mapa.get(clave)?.[lado] ?? 0) + valor) })
    }
    return [...mapa.values()]
  }
  const cuentaDeCapa = (capaId) => db.inventario_capas.find((c) => c.id === capaId).cuenta_id
  // Igual que privado.armar_movimiento_inventario + las reglas de cada hecho.
  function contabilizarMovimientoInventario(m) {
    const evento = eventoDeMovimiento(m)
    if (!evento) return null
    const consumos = db.inventario_consumos.filter((s) => s.movimiento_id === m.id)
    const salidas = consumos.filter((s) => s.cantidad > 0).map((s) => ({ cuenta_id: cuentaDeCapa(s.capa_id), valor: s.costo }))
    const entradas = [
      ...consumos.filter((s) => s.cantidad < 0).map((s) => ({ cuenta_id: cuentaDeCapa(s.capa_id), valor: -s.costo })),
      ...db.inventario_capas.filter((c) => c.movimiento_id === m.id).map((c) => ({ cuenta_id: c.cuenta_id, valor: c.costo_total })),
    ]
    const sale = r2(salidas.reduce((t, x) => t + x.valor, 0))
    const entra = r2(entradas.reduce((t, x) => t + x.valor, 0))
    const nombre = nombreItem(m.insumo_id, m.presentacion_id)
    let lineas = []
    if (evento === 'ajuste_costo_inventario') {
      // Producción o compra anulada: los libros ya se reversaron; va solo lo que las capas movieron distinto.
      const diferencia = m.produccion_id ? diferenciaAlAnular(m, sale, entra) : r2(sale - (lineaDeAnulacion(m)?.costo ?? sale))
      if (diferencia === 0) return null
      const dif = Math.abs(diferencia)
      const inventario = cuentaInventarioItem(m.insumo_id)
      const ajuste = cuentaPorCodigo('612099').id
      lineas = diferencia > 0 ? [{ cuenta_id: ajuste, debito: dif }, { cuenta_id: inventario, credito: dif }]
        : [{ cuenta_id: inventario, debito: dif }, { cuenta_id: ajuste, credito: dif }]
    } else if (evento === 'sobrante_inventario') {
      if (entra === 0) return null
      lineas = [...entradas.map((x) => ({ cuenta_id: x.cuenta_id, debito: x.valor })), { cuenta_id: cuentaPorCodigo('429505').id, credito: entra }]
    } else {
      if (sale === 0 && entra === 0) return null
      let contra
      if (evento === 'costo_venta') {
        const prod = db.productos.find((x) => x.id === db.presentaciones.find((pr) => pr.id === m.presentacion_id)?.producto_id)
        if (!prod?.cuenta_costo_id) throw new Error(`El producto «${prod?.nombre}» no tiene cuenta de costo de ventas. Asígnala en Contabilidad › A qué cuenta va cada cosa.`)
        contra = prod.cuenta_costo_id
      } else {
        contra = cuentaPorCodigo({ merma_inventario: '612095', merma_accidente: '539599' }[evento] ?? '539595').id
      }
      if (sale > 0) lineas.push({ cuenta_id: contra, debito: sale }, ...salidas.map((x) => ({ cuenta_id: x.cuenta_id, credito: x.valor })))
      if (entra > 0 && evento === 'costo_venta') lineas.push(...entradas.map((x) => ({ cuenta_id: x.cuenta_id, debito: x.valor })), { cuenta_id: contra, credito: entra })
    }
    lineas = agruparLineas(lineas)
    if (lineas.length === 0) return null
    return asentar('IN', m.fecha, `${m.motivo ?? m.tipo} · ${nombre}`, lineas, { evento, origen_tabla: 'movimientos_inventario', origen_id: m.id })
  }
  // Igual que privado.armar_produccion: matriz E3.
  function contabilizarProduccion(p) {
    const capa = db.inventario_capas.find((c) => c.produccion_id === p.id)
    if (!capa || capa.costo_total === 0) return null
    const ids = db.movimientos_inventario.filter((m) => m.produccion_id === p.id && m.tipo === 'consumo_produccion').map((m) => m.id)
    const gastos = db.inventario_consumos.filter((s) => ids.includes(s.movimiento_id)).map((s) => ({ cuenta_id: cuentaDeCapa(s.capa_id), valor: s.costo }))
    const materiales = r2(gastos.reduce((t, x) => t + x.valor, 0))
    const proceso = cuentaPorCodigo('710505').id
    const indirectos = db.produccion_indirectos.filter((x) => x.produccion_id === p.id && x.valor > 0)
    const repartido = r2(indirectos.reduce((t, x) => t + x.valor, 0))
    return asentar('PR', p.fecha, `Producción #${p.id} · ${p.cantidad} de ${nombreItem(null, p.presentacion_id)}`, agruparLineas([
      { cuenta_id: proceso, debito: materiales }, ...gastos.map((x) => ({ cuenta_id: x.cuenta_id, credito: x.valor })),
      { cuenta_id: capa.cuenta_id, debito: capa.costo_total }, { cuenta_id: proceso, credito: materiales },
      { cuenta_id: cuentaPorCodigo('740505').id, credito: r2(capa.costo_total - materiales - repartido) },
      ...indirectos.map((x) => ({ cuenta_id: x.cuenta_id, credito: x.valor })),
    ]), { evento: 'produccion', origen_tabla: 'producciones', origen_id: p.id })
  }
  function contabilizarRegularizacion(r) {
    if (r.costo_real === r.costo_estimado) return null
    const capa = db.inventario_capas.find((c) => c.id === r.capa_id)
    const dif = r2(Math.abs(r.costo_real - r.costo_estimado))
    const ajuste = cuentaPorCodigo('612099').id
    return asentar('IN', r.fecha, `Ajuste de costo de ${nombreItem(capa.insumo_id, capa.presentacion_id)}: se había gastado sin existencias`,
      r.costo_real > r.costo_estimado ? [{ cuenta_id: ajuste, debito: dif }, { cuenta_id: capa.cuenta_id, credito: dif }]
        : [{ cuenta_id: capa.cuenta_id, debito: dif }, { cuenta_id: ajuste, credito: dif }],
      { evento: 'ajuste_costo_inventario', origen_tabla: 'inventario_regularizaciones', origen_id: r.id })
  }
  // --- Informes de costo (solo administración y contabilidad) ---
  const veCostos = () => perfilActual().activo && (perfilActual().rol === 'admin' || veContabilidad())
  function inventarioValorizado(pFecha) {
    const fecha = pFecha ?? hoy()
    const inicio = db.ajustes_contables[0].fecha_inicio_contable
    const capaDe = (id) => db.inventario_capas.find((c) => c.id === id)
    const valores = [
      ...db.inventario_capas.map((c) => ({ insumo_id: c.insumo_id, presentacion_id: c.presentacion_id, cuenta_id: c.cuenta_id, fecha: c.fecha, cantidad: c.cantidad, valor: c.costo_total })),
      ...db.inventario_consumos.map((s) => {
        const c = capaDe(s.capa_id)
        return { insumo_id: c.insumo_id, presentacion_id: c.presentacion_id, cuenta_id: c.cuenta_id, fecha: s.fecha, cantidad: -s.cantidad, valor: -s.costo }
      }),
    ]
    const items = new Map()
    for (const v of valores.filter((x) => x.fecha <= fecha)) {
      const clave = v.insumo_id != null ? `i-${v.insumo_id}` : `p-${v.presentacion_id}`
      const it = items.get(clave) ?? { insumo_id: v.insumo_id, presentacion_id: v.presentacion_id, cantidad: 0, valor: 0 }
      items.set(clave, { ...it, cantidad: r4(it.cantidad + v.cantidad), valor: r2(it.valor + v.valor) })
    }
    const cuentasInventario = new Set([...valores.map((v) => v.cuenta_id), db.ajustes_contables[0].cuenta_inventario_insumos_id,
      db.ajustes_contables[0].cuenta_inventario_empaques_id, db.ajustes_contables[0].cuenta_inventario_productos_id,
      ...db.insumos.map((i) => i.cuenta_inventario_id)].filter((x) => x != null))
    const lineas = lineasConFecha()
    return {
      fecha, inicio,
      items: [...items.values()].filter((p) => p.cantidad !== 0 || p.valor !== 0).map((p) => {
        const insumo = db.insumos.find((i) => i.id === p.insumo_id)
        const capas = db.inventario_capas.filter(esDelItem(p.insumo_id, p.presentacion_id))
        return {
          tipo: insumo ? 'insumo' : 'producto', id: p.insumo_id ?? p.presentacion_id, nombre: nombreItem(p.insumo_id, p.presentacion_id),
          clase: insumo?.tipo ?? 'producto', unidad: insumo?.unidad_base ?? 'und', cantidad: p.cantidad, valor: p.valor,
          estimado: capas.some((c) => c.estimado && c.origen !== 'descubierto' && c.saldo > 0), incompleto: capas.some((c) => c.incompleto && c.saldo > 0),
          descubierto: capas.some((c) => c.origen === 'descubierto' && c.saldo < 0),
        }
      }).sort((a, b) => (b.tipo === 'producto') - (a.tipo === 'producto') || a.nombre.localeCompare(b.nombre)),
      cuentas: [...cuentasInventario].map((id) => {
        const k = db.cuentas_contables.find((c) => c.id === id)
        const propias = valores.filter((v) => v.cuenta_id === id && v.fecha <= fecha)
        const capas = r2(propias.reduce((t, v) => t + v.valor, 0))
        const inicial = r2(propias.filter((v) => v.fecha < inicio).reduce((t, v) => t + v.valor, 0))
        const libros = r2(lineas.filter((l) => l.cuenta_id === id && l.comprobante.fecha <= fecha).reduce((t, l) => t + l.debito - l.credito, 0))
        return { cuenta_id: id, codigo: k.codigo, nombre: k.nombre, capas, libros, inicial, diferencia: r2(libros - capas) }
      }).filter((c) => c.capas !== 0 || c.libros !== 0 || c.inicial !== 0).sort((a, b) => a.codigo.localeCompare(b.codigo)),
      por_contabilizar: db.cola_contable.filter((q) => q.estado !== 'contabilizado' &&
        ['compras', 'producciones', 'movimientos_inventario', 'inventario_regularizaciones'].includes(q.origen_tabla)).length,
      sin_valorizar: 0,
    }
  }
  function kardexValorizado(insumoId, presentacionId, desde, hasta) {
    const filas = [
      ...db.movimientos_inventario.filter(esDelItem(insumoId, presentacionId)).map((m) => ({
        fecha: m.fecha, clase: 0, orden: m.id, movimiento_id: m.id, tipo: m.tipo, motivo: m.motivo, cantidad: m.cantidad,
        valor: r2(db.inventario_capas.filter((c) => c.movimiento_id === m.id).reduce((t, c) => t + c.costo_total, 0)
          - db.inventario_consumos.filter((s) => s.movimiento_id === m.id).reduce((t, s) => t + s.costo, 0)),
      })),
      ...db.inventario_regularizaciones.filter((r) => r.costo_real !== r.costo_estimado && esDelItem(insumoId, presentacionId)(db.inventario_capas.find((c) => c.id === r.capa_id)))
        .map((r) => ({ fecha: r.fecha, clase: 1, orden: r.id, movimiento_id: null, tipo: 'ajuste_costo',
          motivo: 'Llegó el costo real de lo que se había gastado sin existencias', cantidad: 0, valor: r2(r.costo_estimado - r.costo_real) })),
    ].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.clase - b.clase || a.orden - b.orden)
    let cantidad = 0
    let valor = 0
    return filas.map(({ clase: _clase, orden: _orden, ...f }) => {
      cantidad = r4(cantidad + f.cantidad)
      valor = r2(valor + f.valor)
      return { ...f, saldo_cantidad: cantidad, saldo_valor: valor }
    }).filter((f) => (!desde || f.fecha >= desde) && (!hasta || f.fecha <= hasta))
  }
  const capasDeItem = (insumoId, presentacionId) => db.inventario_capas.filter(esDelItem(insumoId, presentacionId))
    .filter((c) => c.origen !== 'descubierto' || c.saldo < 0).filter((c) => c.saldo !== 0 || !loteAnulado(c.produccion_id)).sort(porFechaId).map((c) => {
      const l = db.compra_lineas.find((x) => x.id === c.compra_linea_id)
      const compra = db.compras.find((x) => x.id === l?.compra_id)
      return { id: c.id, fecha: c.fecha, origen: c.origen, cantidad: c.cantidad, saldo: c.saldo, costo_total: c.costo_total,
        costo_unitario: c.cantidad > 0 ? r4(c.costo_total / c.cantidad) : null, estimado: c.estimado, incompleto: c.incompleto, agotada_en: c.agotada_en,
        proveedor: db.terceros.find((t) => t.id === compra?.tercero_id)?.nombre ?? null, compra_id: compra?.id ?? null, produccion_id: c.produccion_id }
    })
  const costoRealProductos = () => db.presentaciones.map((pr) => {
    const capas = db.inventario_capas.filter((c) => c.presentacion_id === pr.id)
    const ultimo = capas.filter((c) => c.origen === 'produccion' && c.cantidad > 0 && !loteAnulado(c.produccion_id)).sort(porFechaId).at(-1)
    const enUso = capas.filter((c) => c.origen !== 'descubierto' && c.saldo > 0).sort(porFechaId)[0]
    return { presentacion_id: pr.id, ultimo_costo: ultimo ? r4(ultimo.costo_total / ultimo.cantidad) : null, ultimo_fecha: ultimo?.fecha ?? null,
      ultimo_estimado: ultimo?.estimado ?? null, ultimo_incompleto: ultimo?.incompleto ?? null,
      en_uso_costo: enUso ? r4(enUso.costo_saldo / enUso.saldo) : null, en_uso_fecha: enUso?.fecha ?? null,
      existencia_valor: r2(capas.reduce((t, c) => t + c.costo_saldo, 0)) }
  }).filter((x) => x.ultimo_fecha !== null || x.en_uso_fecha !== null)
  // --- Facturación electrónica (fase 9). Solo pedidos: lo demás lo cubren las pruebas de base. ---
  const ajustesFe = () => db.ajustes_facturacion[0]
  const feDia = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(iso))
  const feAplica = (fecha) => Boolean(ajustesFe().activa && ajustesFe().desde && fecha >= ajustesFe().desde)
  const entregado = (p) => Boolean(db.estados_pedido.find((e) => e.codigo === p.estado)?.descuenta_inventario)
  const fechaVentaPedido = (p) => {
    const h = [...db.pedido_historial].reverse().find((x) => x.pedido_id === p.id && x.estado_nuevo === p.estado)
    return h ? feDia(h.creado_en) : hoy()
  }
  const docVivoPedido = (pedidoId) =>
    db.documentos_electronicos.find((d) => d.origen === 'pedido' && d.pedido_id === pedidoId && d.estado !== 'descartado' && d.anulado_en == null)
  // Igual que privado.abrir_documento.
  function abrirDocumentoPedido(p) {
    const vivo = docVivoPedido(p.id)
    const datos = { fecha_venta: fechaVentaPedido(p), total: p.total, referencia: `Pedido #${p.id}` }
    if (vivo) {
      if (['por_solicitar', 'falta_dato', 'rechazado'].includes(vivo.estado)) {
        Object.assign(vivo, { estado: 'por_solicitar', motivo: null, errores: null, solicitud: null, tipo: null, proximo_intento: null, ...datos })
      }
      return vivo.id
    }
    const doc = { id: sigId('documentos_electronicos'), client_uuid: crypto.randomUUID(), origen: 'pedido', pedido_id: p.id, evento_id: null, grupo: null,
      compra_id: null, tipo: null, estado: 'por_solicitar', motivo: null, errores: null, solicitud: null, intentos: 0, proximo_intento: null,
      tomado_en: null, instapos_id: null, numero: null, cufe: null, qr: null, pago_hasta: null, emitido_en: null, nota_numero: null, anulado_en: null,
      creado_en: ahora(), ...datos }
    db.documentos_electronicos.push(doc)
    return doc.id
  }
  // Igual que privado.datos_documento (para un pedido).
  function datosDocumento(doc) {
    const p = db.pedidos.find((x) => x.id === doc.pedido_id)
    const c = db.clientes.find((x) => x.id === p?.cliente_id)
    const t = db.terceros.find((x) => x.cliente_id === c?.id)
    const a = ajustesFe()
    return {
      documento: { id: doc.id, client_uuid: doc.client_uuid, origen: doc.origen, estado: doc.estado, tipo: doc.tipo, referencia: doc.referencia,
        fecha_venta: doc.fecha_venta, pago_hasta: doc.pago_hasta, solicitud: doc.solicitud, intentos: doc.intentos },
      ajustes: { tope_pos_uvt: a.tope_pos_uvt, uvt: db.uvt.find((u) => u.anio === Number(doc.fecha_venta.slice(0, 4)) && u.confirmado)?.valor ?? null,
        plazo_credito_dias: a.plazo_credito_dias, medio_pago_credito: a.medio_pago_credito, tipos_documento: a.tipos_documento, hoy: hoy() },
      vigente: Boolean(p && entregado(p)),
      destinatario: p?.facturar_a ?? null,
      cliente: c ? { nombre: t?.nombre ?? c.nombre, tipo_documento: t?.tipo_documento ?? null, numero_documento: t?.numero_documento ?? null,
        correo: t?.correo ?? c.correo, telefono: t?.telefono ?? c.telefono, direccion: t?.direccion ?? c.direccion,
        municipio_codigo: t?.municipio_codigo ?? null, plazo_dias: c.plazo_dias ?? null } : null,
      lineas: db.pedido_lineas.filter((l) => l.pedido_id === p?.id).map((l) => {
        const pr = db.presentaciones.find((x) => x.id === l.presentacion_id)
        const prod = db.productos.find((x) => x.id === pr.producto_id)
        return { descripcion: `${prod.nombre} · ${pr.nombre}`, cantidad: l.cantidad, precio_unitario: l.precio_unitario, valor: l.subtotal ?? 0,
          impuestos: impuestosDeProducto(prod.id, 'mayorista', doc.fecha_venta)
            .map((i) => ({ nombre: i.nombre, tarifa: i.tarifa, codigo_instapos: i.codigo_instapos ?? null, confirmado: i.confirmado })),
          sin_definir: db.impuestos_venta.some((i) => i.activo && !respuestaVigente(prod.id, 'mayorista', i.id, doc.fecha_venta)) }
      }),
      total: p?.total ?? 0,
      retenido: 0,
      pagos: db.movimientos_financieros.filter((m) => m.pedido_id === p?.id && m.tipo === 'ingreso').map((m) => {
        const mp = db.metodos_pago.find((x) => x.id === m.metodo_pago_id)
        return { metodo: mp?.nombre ?? null, nombre_instapos: mp?.nombre_instapos ?? null, valor: m.valor }
      }),
    }
  }
  // Igual que privado.guardar_resultado_documento.
  function guardarResultadoDocumento(doc, r) {
    const enviado = r.enviado ? 1 : 0
    if (doc.estado === 'aceptado') return Object.assign(doc, { tomado_en: null })
    if (r.estado === 'aceptado') {
      return Object.assign(doc, { estado: 'aceptado', tipo: r.tipo ?? doc.tipo, solicitud: r.solicitud ?? doc.solicitud, instapos_id: r.instapos_id ?? null,
        numero: r.numero ?? null, cufe: r.cufe ?? null, qr: r.qr ?? null, total: r.total ?? doc.total, motivo: null, errores: null, emitido_en: ahora(),
        tomado_en: null, proximo_intento: null, intentos: doc.intentos + enviado })
    }
    const en = (minutos) => new Date(Date.now() + minutos * 60_000).toISOString()
    if (r.estado === 'por_solicitar') return Object.assign(doc, { tomado_en: null, motivo: r.motivo ?? null, proximo_intento: en(5) })
    return Object.assign(doc, { estado: r.estado, tipo: r.tipo ?? doc.tipo, solicitud: r.solicitud ?? doc.solicitud, motivo: r.motivo ?? null,
      errores: r.errores ?? null, total: r.total ?? doc.total, tomado_en: null, intentos: doc.intentos + enviado,
      proximo_intento: r.estado === 'pendiente' ? en(Math.min(60, 2 ** Math.min(doc.intentos, 6))) : null })
  }
  // InstaPOS de mentira, con la misma idempotencia por source_id que el de verdad.
  const instaposSimulado = {
    async enviar(solicitud) {
      if (control.fallarFacturar === true) throw new Error('sin respuesta')
      const ya = control.instapos.get(solicitud.source_id)
      if (ya) return { status: 200, cuerpo: { status: 'already_issued', data: ya } }
      const n = control.instapos.size + 1
      const total = solicitud.items.reduce((t, i) => t + Math.round(i.unit_price * i.quantity * 100), 0) / 100
      const data = { id: n, source_id: solicitud.source_id, type: solicitud.type, status: 'accepted',
        number: `${solicitud.type === 'pos' ? 'POS' : 'FE'}-${n}`, cufe: `cufe-de-prueba-${n}`, qr: null, total }
      control.instapos.set(solicitud.source_id, data)
      if (control.fallarFacturar === 'respuesta') throw new Error('se perdió la respuesta')
      return { status: 201, cuerpo: { status: 'issued', data } }
    },
    async consultar(sourceId) {
      if (control.fallarFacturar === true) throw new Error('sin respuesta')
      const ya = control.instapos.get(sourceId)
      return { status: 200, cuerpo: { status: 'ok', data: ya ? [ya] : [] } }
    },
  }
  // Igual que privado.control_facturacion (solo pedidos).
  function controlFacturacion(inicio, fin) {
    const ventas = !ajustesFe().activa ? [] : db.pedidos.filter((p) => entregado(p) && p.total > 0).map((p) => ({ p, fecha: fechaVentaPedido(p) }))
      .filter(({ fecha }) => fecha >= (inicio > ajustesFe().desde ? inicio : ajustesFe().desde) && fecha <= fin)
      .map(({ p, fecha }) => ({ p, fecha, d: docVivoPedido(p.id) }))
      .filter(({ d }) => d?.estado !== 'aceptado')
      .map(({ p, fecha, d }) => ({ origen: 'pedido', pedido_id: p.id, evento_id: null, grupo: null, referencia: `Pedido #${p.id}`, fecha, total: p.total,
        documento_id: d?.id ?? null, estado: d?.estado ?? null, motivo: d?.motivo ?? null }))
    const sinVenta = db.documentos_electronicos.filter((d) => d.estado === 'aceptado' && d.anulado_en == null && d.fecha_venta <= fin).map((d) => {
      const p = db.pedidos.find((x) => x.id === d.pedido_id)
      const motivo = !p || !entregado(p) ? 'El pedido ya no está entregado.' : p.total !== d.total ? 'El pedido cambió después de facturarlo.' : null
      return { documento_id: d.id, origen: d.origen, referencia: d.referencia, numero: d.numero, fecha: d.fecha_venta, total: d.total, motivo }
    }).filter((f) => f.motivo !== null)
    return { activa: ajustesFe().activa, ventas_sin_factura: ventas, facturas_sin_venta: sinVenta }
  }

  // Igual que el servidor: un día anterior queda al mediodía de Bogotá.
  const mediodia = (fecha) => new Date(`${fecha}T12:00:00-05:00`).toISOString()
  function nuevoPedido(clienteId, lineas, fecha, notas, origen, fechaPedido, descuento = {}) {
    const cuando = fechaPedido && fechaPedido < hoy() ? mediodia(fechaPedido) : ahora()
    const p = { id: sigId('pedidos'), cliente_id: clienteId, fecha_pedido: cuando, fecha_solicitada: fecha ?? null, estado: 'recibido',
      notas: notas ?? null, origen, total: 0, precio_pendiente: false, descuento_tipo: descuento.tipo ?? null, descuento_valor: descuento.valor ?? null }
    db.pedidos.push(p)
    db.pedido_historial.push({ id: sigId('pedido_historial'), pedido_id: p.id, estado_anterior: null, estado_nuevo: 'recibido', nota: null, creado_en: cuando })
    for (const l of lineas) {
      const linea = { id: sigId('pedido_lineas'), pedido_id: p.id, presentacion_id: l.presentacion_id, cantidad: l.cantidad,
        precio_unitario: l.precio_unitario ?? null, precio_manual: origen === 'interno' && l.precio_unitario != null }
      fijarPrecio(linea)
      db.pedido_lineas.push(linea)
    }
    recalcular(p.id)
    return p.id
  }
  const anidarPresentacion = (pr) =>
    pr ? { ...pr, productos: db.productos.find((x) => x.id === pr.producto_id) ?? null } : null
  const anidarPedido = (p) => ({
    ...p,
    clientes: { nombre: db.clientes.find((c) => c.id === p.cliente_id)?.nombre },
    pedido_lineas: db.pedido_lineas.filter((l) => l.pedido_id === p.id).map((l) => ({
      ...l,
      presentaciones: anidarPresentacion(db.presentaciones.find((x) => x.id === l.presentacion_id)),
      reglas_precio: l.regla_precio_id ? { nombre: db.reglas_precio.find((r) => r.id === l.regla_precio_id)?.nombre } : null,
    })),
    pedido_historial: db.pedido_historial.filter((h) => h.pedido_id === p.id),
  })

  function leer(tabla, params) {
    const perfil = cuentas[correoActual]?.perfil
    let filas = filtrar(db[tabla] ?? [], params)
    if (tabla === 'productos') return filas.map(anidarProducto)
    if (tabla === 'insumos') return filas.map(anidarInsumo)
    if (tabla === 'reglas_precio') {
      if (perfil?.rol === 'mayorista') filas = filas.filter((r) => r.cliente_id === perfil.cliente_id && r.estado === 'activa')
      if (perfil?.rol === 'operador') filas = filas.filter((r) => r.estado === 'activa')
      return filas.map((r) => ({ ...r, presentaciones: null }))
    }
    if (tabla === 'notas_internas' && perfil?.rol !== 'admin') return puedePedidos() ? filas.filter((n) => n.entidad === 'pedido') : []
    if (tabla === 'presentaciones') return filas.map(anidarPresentacion)
    // Igual que «facturas_recibidas: ver»: quien ve las compras.
    if (tabla === 'facturas_recibidas') return veCompras() ? [...filas].sort((a, b) => b.recibido_en.localeCompare(a.recibido_en)) : []
    const veInventario = puede('inventario') || puede('produccion')
    if (tabla === 'existencias_productos') {
      return db.presentaciones.filter((pr) => pr.activo).map((pr) => {
        const e = veInventario ? existencia('presentacion_id', pr.id) : 0
        return { presentacion_id: pr.id, producto: db.productos.find((x) => x.id === pr.producto_id).nombre, presentacion: pr.nombre,
          stock_minimo: pr.stock_minimo, existencia: e, bajo_minimo: pr.stock_minimo !== null && e < pr.stock_minimo }
      })
    }
    if (tabla === 'existencias_insumos') {
      if (!veInventario) return []
      return db.insumos.filter((i) => i.activo && i.tipo !== 'proceso').map((i) => {
        const e = existencia('insumo_id', i.id)
        return { insumo_id: i.id, nombre: i.nombre, tipo: i.tipo, unidad_base: i.unidad_base, stock_minimo: i.stock_minimo, existencia: e,
          bajo_minimo: i.stock_minimo !== null && e < i.stock_minimo }
      })
    }
    if (['comprobantes', 'cola_contable', 'periodos_contables', 'cuentas_contables', 'reglas_contables', 'eventos_contables', 'tipos_comprobante'].includes(tabla)) {
      if (!veContabilidad()) return []
      if (tabla === 'cuentas_contables') return [...filas].sort((a, b) => a.codigo.localeCompare(b.codigo))
      if (tabla === 'periodos_contables') return [...filas].sort((a, b) => b.anio - a.anio || b.mes - a.mes)
      if (tabla === 'comprobantes') {
        return [...filas].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id).map((c) => ({
          ...c,
          comprobante_lineas: db.comprobante_lineas.filter((l) => l.comprobante_id === c.id).map((l) => {
            const cuenta = db.cuentas_contables.find((x) => x.id === l.cuenta_id)
            const tercero = db.terceros.find((t) => t.id === l.tercero_id)
            return { ...l, cuentas_contables: { codigo: cuenta.codigo, nombre: cuenta.nombre }, terceros: tercero ? { nombre: tercero.nombre } : null }
          }),
        }))
      }
      return filas
    }
    if (tabla === 'terceros') return veContabilidad() || puedePedidos() || puede('compras') ? [...filas].sort((a, b) => a.nombre.localeCompare(b.nombre)) : []
    if (['compras', 'compra_lineas', 'compra_pagos', 'compra_retenciones', 'ajustes_tributarios', 'tarifas_retencion'].includes(tabla)) return veCompras() ? filas : []
    if (tabla === 'uvt') return veCompras() ? [...filas].sort((a, b) => b.anio - a.anio) : []
    if (['impuestos_venta', 'producto_impuestos', 'ica_municipios'].includes(tabla)) return veContabilidad() ? [...filas].sort((a, b) => a.id - b.id) : []
    if (tabla === 'activos_fijos') return veContabilidad() ? filas : []
    if (['rubros_ef', 'depreciaciones_mes', 'depreciacion_activos', 'cierres_anuales', 'provisiones_renta'].includes(tabla)) {
      return veContabilidad() ? [...filas].sort((a, b) => (a.orden ?? a.id) - (b.orden ?? b.id)) : []
    }
    if (tabla === 'extractos_bancarios') return veContabilidad() ? [...filas].sort((a, b) => b.hasta.localeCompare(a.hasta)) : []
    if (['extracto_lineas', 'extracto_clasificaciones', 'conciliacion_partidas'].includes(tabla)) return veContabilidad() ? filas : []
    if (tabla === 'traslados_tesoreria') return veContabilidad() || puede('finanzas') ? filas : []
    if (tabla === 'arqueos_caja') return veContabilidad() || puede('finanzas') ? filas : puede('ferias') ? filas.filter((a) => a.evento_id !== null) : []
    if (tabla === 'ajustes_negocio') return ['admin', 'operador', 'contador'].includes(perfilActual().rol) && perfilActual().activo ? filas : []
    // Igual que privado.ve_facturacion (fase 14).
    if (tabla === 'ajustes_facturacion' || tabla === 'documentos_electronicos') {
      return veContabilidad() || puedePedidos() || puede('compras') || puede('ferias') ? filas : []
    }
    if (tabla === 'cuentas_tesoreria' || tabla === 'ajustes_contables') return ['admin', 'operador', 'contador'].includes(perfilActual().rol) ? filas : []
    if (tabla === 'bitacora') return perfilActual().rol === 'admin' ? [...filas].sort((a, b) => b.creado_en.localeCompare(a.creado_en)) : []
    if (tabla === 'eventos' || tabla === 'evento_productos') {
      if (!puede('ferias')) return []
      if (tabla === 'eventos') return [...filas].sort((a, b) => b.fecha_inicio.localeCompare(a.fecha_inicio))
      return filas.map((ep) => ({ ...ep, presentaciones: anidarPresentacion(db.presentaciones.find((x) => x.id === ep.presentacion_id)) }))
    }
    if (tabla === 'evento_ventas') {
      if (!puede('ferias')) return []
      return filas.map((v) => ({
        ...v,
        eventos: { nombre: db.eventos.find((e) => e.id === v.evento_id)?.nombre },
        metodos_pago: db.metodos_pago.find((m) => m.id === v.metodo_pago_id) ?? null,
      }))
    }
    if (tabla === 'movimientos_financieros') {
      const pf = perfilActual()
      if (pf.rol !== 'admin') filas = puede('finanzas') || puede('ferias') ? filas.filter((m) => m.creado_por === cuentas[correoActual].id) : []
      return [...filas].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id).map((m) => ({
        ...m,
        categorias_finanzas: db.categorias_finanzas.find((c) => c.id === m.categoria_id) ?? null,
        metodos_pago: db.metodos_pago.find((x) => x.id === m.metodo_pago_id) ?? null,
      }))
    }
    if (tabla === 'movimientos_inventario') {
      if (!veInventario) return []
      return [...filas].sort((a, b) => b.id - a.id).map((m) => ({
        ...m,
        insumos: m.insumo_id ? db.insumos.find((i) => i.id === m.insumo_id) : null,
        presentaciones: anidarPresentacion(db.presentaciones.find((x) => x.id === m.presentacion_id)),
        producciones: db.producciones.find((x) => x.id === m.produccion_id) ?? null,
      }))
    }
    if (tabla === 'pedidos') {
      if (perfil?.rol === 'mayorista') filas = filas.filter((x) => x.cliente_id === perfil.cliente_id)
      else if (!puedePedidos()) filas = []
      return filas.map(anidarPedido)
    }
    if (tabla === 'perfiles') {
      const todas = Object.entries(cuentas).map(([correo, u]) => ({ id: u.id, ...perfilBase, correo, ...u.perfil }))
      if (perfilActual().rol === 'admin' && !params.some(([k]) => k === 'id')) return todas
      return todas.filter((x) => x.correo === correoActual)
    }
    return filas
  }

  await contexto.route(`${SUPABASE}/**`, async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const params = [...url.searchParams.entries()]
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' }
    const responder = (cuerpo, estado = 200, headers = {}) =>
      route.fulfill({ status: estado, contentType: 'application/json', headers: { ...cors, ...headers }, body: cuerpo === undefined ? '' : JSON.stringify(cuerpo) })
    const objeto = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object')
    const representar = (req.headers()['prefer'] ?? '').includes('return=representation')

    // --- Auth -------------------------------------------------------------
    if (url.pathname === '/auth/v1/token') {
      const { email, password } = req.postDataJSON()
      if (!cuentas[email] || password !== CLAVE) {
        return responder({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400)
      }
      correoActual = email
      return responder({
        access_token: jwt(cuentas[email].id, email), token_type: 'bearer', expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r1', user: usuarioAuth(email),
      })
    }
    if (url.pathname === '/auth/v1/user') return responder(usuarioAuth(correoActual))
    if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors, body: '' })

    // --- Storage --------------------------------------------------------
    if (url.pathname.startsWith('/storage/v1/object/sign/')) {
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'text/html', headers: cors, body: '<p>Comprobante</p>' })
      if (url.pathname.startsWith('/storage/v1/object/sign/facturas/')) {
        // Igual que la política «facturas: ver»: quien ve las compras.
        const xml = decodeURIComponent(url.pathname.replace('/storage/v1/object/sign/facturas/', ''))
        if (!db.facturas.includes(xml) || !veCompras()) return responder({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400)
        return responder({ signedURL: `/object/sign/facturas/${xml}?token=firmado` })
      }
      const ruta = decodeURIComponent(url.pathname.replace('/storage/v1/object/sign/comprobantes/', ''))
      const propio = ruta.startsWith(`${cuentas[correoActual].id}/`)
      if (!db.archivos.includes(ruta) || !(propio || perfilActual().rol === 'admin' || veContabilidad() || (veCompras() && (db.compras.some((c) => c.soporte_path === ruta) || db.terceros.some((t) => t.rut_path === ruta))))) return responder({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400)
      return responder({ signedURL: `/object/sign/comprobantes/${ruta}?token=firmado` })
    }
    if (req.method() === 'GET' && /^\/storage\/v1\/object\/(facturas|comprobantes)\/correo\//.test(url.pathname)) {
      // «facturas: ver» y «comprobantes: ver correo»: quien ve las compras.
      const clave = decodeURIComponent(url.pathname.replace('/storage/v1/object/', ''))
      const bytes = control.correo.get(clave)
      if (!bytes || !veCompras()) return responder({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400)
      return route.fulfill({ status: 200, headers: cors, contentType: clave.endsWith('.pdf') ? 'application/pdf' : 'application/xml', body: Buffer.from(bytes) })
    }
    if (url.pathname.startsWith('/storage/v1/object/facturas/')) {
      // Igual que la política «facturas: subir»: en la carpeta propia, con el CUFE por nombre y con permiso de Compras. Nadie reemplaza.
      const ruta = decodeURIComponent(url.pathname.replace('/storage/v1/object/facturas/', ''))
      escrituras.push({ metodo: 'UPLOAD', tabla: 'storage', cuerpo: { ruta, bucket: 'facturas' } })
      if (control.fallarSubidas) return route.abort('connectionreset')
      if (!ruta.startsWith(`${cuentas[correoActual].id}/`) || !/^[^/]+\/[0-9a-f]{96}\.xml$/.test(ruta) || !puede('compras')) {
        return responder({ statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' }, 400)
      }
      if (db.facturas.includes(ruta)) return responder({ statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }, 400)
      db.facturas.push(ruta)
      return responder({ Id: ruta, Key: `facturas/${ruta}` })
    }
    if (url.pathname.startsWith('/storage/v1/object/comprobantes/')) {
      const ruta = decodeURIComponent(url.pathname.replace('/storage/v1/object/comprobantes/', ''))
      escrituras.push({ metodo: 'UPLOAD', tabla: 'storage', cuerpo: { ruta } })
      if (control.fallarSubidas) return route.abort('connectionreset')
      if (!ruta.startsWith(`${cuentas[correoActual].id}/`)) return responder({ statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' }, 400)
      db.archivos.push(ruta)
      return responder({ Id: ruta, Key: `comprobantes/${ruta}` })
    }

    // --- Edge Function --------------------------------------------------
    if (url.pathname === '/functions/v1/gestionar-usuarios') {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { ...cors, 'access-control-allow-headers': '*' }, body: 'ok' })
      const args = req.postDataJSON()
      escrituras.push({ metodo: 'FUNCION', tabla: 'gestionar-usuarios', cuerpo: args })
      if (perfilActual().rol !== 'admin') return responder({ error: 'Solo la administración puede gestionar cuentas.' }, 403)
      if (args.accion === 'reenviar_acceso') return responder({ ok: true })
      if (cuentas[args.correo]) return responder({ error: 'Ya existe una cuenta con ese correo.' }, 409)
      const id = `00000000-0000-0000-0000-${String(Object.keys(cuentas).length + 100).padStart(12, '0')}`
      const p = args.permisos ?? {}
      cuentas[args.correo] = { id, perfil: { nombre: args.nombre, rol: args.rol, cliente_id: args.cliente_id ?? null,
        perm_pedidos: !!p.pedidos, perm_produccion: !!p.produccion, perm_inventario: !!p.inventario, perm_finanzas: !!p.finanzas, perm_ferias: !!p.ferias, perm_contabilidad: !!p.contabilidad, perm_compras: !!p.compras } }
      return responder({ ok: true, usuario_id: id })
    }

    // La función «facturar»: corre la lógica real contra el InstaPOS de mentira.
    if (url.pathname === '/functions/v1/facturar') {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { ...cors, 'access-control-allow-headers': '*' }, body: 'ok' })
      const args = req.postDataJSON() ?? {}
      escrituras.push({ metodo: 'FUNCION', tabla: 'facturar', cuerpo: args })
      const pf = perfilActual()
      if (!puedeFacturar(pf)) return responder({ error: 'No tienes permiso para esto.' }, 403)
      if (args.accion === 'probar') {
        if (pf.rol !== 'admin') return responder({ error: 'Solo la administración prueba la conexión.' }, 403)
        if (control.instaposSinConfigurar) return responder({ configurada: false, ok: false, mensaje: 'Falta poner la dirección y la llave de InstaPOS en los secretos de la función.' })
        return responder(control.fallarFacturar
          ? { configurada: true, ok: false, mensaje: 'InstaPOS no respondió. Revisa la dirección.' }
          : { configurada: true, ok: true, mensaje: 'InstaPOS responde y la llave sirve.' })
      }
      if (control.instaposSinConfigurar) return responder({ configurada: false, procesados: [] })
      // Igual que privado.tomar_documentos (sin candado: aquí nadie más los toma).
      const tomados = db.documentos_electronicos.filter((d) => ['por_solicitar', 'pendiente'].includes(d.estado)
        && (args.documento_id != null ? d.id === args.documento_id : d.proximo_intento == null || d.proximo_intento <= ahora())
        && (d.estado === 'pendiente' || ajustesFe().activa)).slice(0, args.documento_id != null ? 1 : 5)
      const procesados = []
      for (const d of tomados) {
        guardarResultadoDocumento(d, await procesarDocumento(datosDocumento(d), instaposSimulado))
        procesados.push({ id: d.id, estado: d.estado })
      }
      return responder({ configurada: true, procesados })
    }

    // --- RPC ------------------------------------------------------------
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = url.pathname.split('/').pop()
      const args = req.postDataJSON() ?? {}
      escrituras.push({ metodo: 'RPC', tabla: fn, cuerpo: args })
      if (fn === 'confirmar_base_receta') {
        const receta = db.recetas.find((r) => r.id === args.p_receta_id)
        if (args.p_base === 'por_lote' && receta.rendimiento_cantidad === null) {
          return responder({ code: 'P0001', message: 'Primero define cuántas unidades rinde una tanda.' }, 400)
        }
        const lineas = db.receta_lineas.filter((l) => l.receta_id === args.p_receta_id && l.base_valor === 'pendiente' && l.valor_registrado !== null)
        for (const l of lineas) {
          l.base_valor = args.p_base
          if (l.estado_dato === 'pendiente') l.estado_dato = 'confirmado'
        }
        return responder(lineas.length)
      }
      if (fn === 'crear_producto') {
        const producto = { id: db.productos.length + 1, nombre: args.p_nombre, descripcion: args.p_descripcion, activo: true }
        const presentacion = { id: db.presentaciones.length + 1, producto_id: producto.id, nombre: args.p_presentacion, unidad_venta: 'unidad', activo: true }
        db.productos.push(producto)
        db.presentaciones.push(presentacion)
        db.recetas.push({ id: db.recetas.length + 1, presentacion_id: presentacion.id, rendimiento_cantidad: null, rendimiento_unidad: 'und', nota: null })
        return responder(presentacion.id)
      }
      if (fn === 'crear_pedido') {
        if (!puedePedidos()) return responder({ code: '42501', message: 'No tienes permiso para registrar pedidos.' }, 403)
        if (args.p_fecha_pedido > hoy()) return responder({ code: 'P0001', message: 'La fecha del pedido no puede ser futura.' }, 400)
        const id = nuevoPedido(args.p_cliente_id, args.p_lineas, args.p_fecha_solicitada, args.p_notas, 'interno', args.p_fecha_pedido, { tipo: args.p_descuento_tipo, valor: args.p_descuento_valor })
        if (args.p_nota_interna) db.notas_internas.push({ id: sigId('notas_internas'), entidad: 'pedido', entidad_id: id, texto: args.p_nota_interna, creado_en: ahora(), actualizado_en: ahora() })
        return responder(id)
      }
      if (fn === 'crear_pedido_portal') {
        const pf = perfilActual()
        if (pf.rol !== 'mayorista') return responder({ code: '42501', message: 'Tu cuenta no está vinculada a un cliente activo.' }, 403)
        return responder(nuevoPedido(pf.cliente_id, args.p_lineas.map(({ presentacion_id, cantidad }) => ({ presentacion_id, cantidad })),
          args.p_fecha_solicitada, args.p_notas, 'portal'))
      }
      if (fn === 'cambiar_estado_pedido') {
        const p = db.pedidos.find((x) => x.id === args.p_pedido_id)
        const pf = perfilActual()
        const permitido = puedePedidos() ||
          (pf.rol === 'mayorista' && p?.cliente_id === pf.cliente_id && p.origen === 'portal' && p.estado === 'recibido' && args.p_estado === 'cancelado')
        if (!p || !permitido) return responder({ code: '42501', message: 'No se encontró el pedido o no puedes cambiar su estado.' }, 403)
        const otraFecha = args.p_fecha && args.p_fecha !== hoy() ? args.p_fecha : null
        if (otraFecha) {
          const fechaPedido = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(p.fecha_pedido))
          if (!puedePedidos()) return responder({ code: '42501', message: 'Solo el equipo de Monet puede registrar un cambio con otra fecha.' }, 403)
          if (otraFecha > hoy()) return responder({ code: 'P0001', message: 'La fecha del cambio no puede ser futura.' }, 400)
          if (otraFecha < fechaPedido) return responder({ code: 'P0001', message: 'La fecha del cambio no puede ser anterior a la del pedido.' }, 400)
        }
        const fechaMov = otraFecha ?? hoy()
        db.pedido_historial.push({ id: sigId('pedido_historial'), pedido_id: p.id, estado_anterior: p.estado, estado_nuevo: args.p_estado,
          nota: args.p_nota || null, creado_en: otraFecha ? mediodia(otraFecha) : ahora() })
        const antes = db.estados_pedido.find((e) => e.codigo === p.estado)?.descuenta_inventario
        const despues = db.estados_pedido.find((e) => e.codigo === args.p_estado)?.descuenta_inventario
        for (const l of db.pedido_lineas.filter((x) => x.pedido_id === p.id)) {
          if (despues && !antes) movimiento({ fecha: fechaMov, tipo: 'venta', presentacion_id: l.presentacion_id, cantidad: -l.cantidad, pedido_id: p.id, motivo: `Entrega del pedido #${p.id}` })
          if (antes && !despues) movimiento({ fecha: fechaMov, tipo: 'ajuste', presentacion_id: l.presentacion_id, cantidad: l.cantidad, pedido_id: p.id, motivo: `Pedido #${p.id} ya no está entregado: se devuelve al inventario` })
        }
        p.estado = args.p_estado
        // Igual que el disparador de facturación: nace el documento al entregar; al reabrir se descarta lo no enviado.
        if (despues && !antes && p.total > 0 && feAplica(fechaMov)) abrirDocumentoPedido(p)
        if (antes && !despues) {
          const vivo = docVivoPedido(p.id)
          if (vivo && ['por_solicitar', 'falta_dato', 'rechazado'].includes(vivo.estado)) Object.assign(vivo, { estado: 'descartado', proximo_intento: null })
        }
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (fn === 'elegir_destinatario_factura') {
        const p = db.pedidos.find((x) => x.id === args.p_pedido_id)
        if (!puedePedidos()) return responder({ code: '42501', message: 'No tienes permiso para cambiar pedidos.' }, 403)
        if (!p || !['cliente', 'consumidor_final'].includes(args.p_facturar_a)) return responder({ code: 'P0001', message: 'Elige a nombre de quién va la factura.' }, 400)
        const vivo = docVivoPedido(p.id)
        if (vivo && ['pendiente', 'aceptado'].includes(vivo.estado) && (p.facturar_a ?? null) !== args.p_facturar_a) {
          return responder({ code: 'P0001', message: 'La factura de este pedido ya se envió. Para cambiarla hay que anularla con una nota crédito.' }, 400)
        }
        p.facturar_a = args.p_facturar_a
        if (vivo && ['por_solicitar', 'falta_dato', 'rechazado'].includes(vivo.estado)) abrirDocumentoPedido(p)
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (fn === 'control_facturacion') {
        if (!(veContabilidad() || puedePedidos() || puede('compras') || puede('ferias'))) return responder({ code: '42501', message: 'No tienes acceso a la facturación.' }, 403)
        const conMes = args.p_anio != null && args.p_mes != null
        return responder(controlFacturacion(conMes ? `${args.p_anio}-${String(args.p_mes).padStart(2, '0')}-01` : '2000-01-01', conMes ? finDeMes(args.p_anio, args.p_mes) : hoy()))
      }
      if (fn === 'reintentar_documento') {
        const d = db.documentos_electronicos.find((x) => x.id === args.p_id)
        if (!d) return responder({ code: 'P0001', message: 'El documento no existe.' }, 400)
        if (!(puede('contabilidad') || puedePedidos())) return responder({ code: '42501', message: 'No tienes permiso para esto.' }, 403)
        if (['rechazado', 'falta_dato'].includes(d.estado)) Object.assign(d, { estado: 'por_solicitar', motivo: null, errores: null, solicitud: null, tipo: null, proximo_intento: null })
        else if (['por_solicitar', 'pendiente'].includes(d.estado)) d.proximo_intento = null
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (fn === 'pedir_factura_venta') {
        const p = db.pedidos.find((x) => x.id === args.p_pedido_id)
        if (!puede('contabilidad')) return responder({ code: '42501', message: 'No puedes cambiar la contabilidad.' }, 403)
        if (args.p_origen !== 'pedido' || !p || !entregado(p)) return responder({ code: 'P0001', message: 'El pedido no está entregado.' }, 400)
        if (!feAplica(fechaVentaPedido(p))) return responder({ code: 'P0001', message: 'A esta venta no le toca documento electrónico.' }, 400)
        return responder(abrirDocumentoPedido(p))
      }
      if (fn === 'marcar_documento_anulado') {
        const d = db.documentos_electronicos.find((x) => x.id === args.p_id)
        if (!puede('contabilidad')) return responder({ code: '42501', message: 'No puedes cambiar la contabilidad.' }, 403)
        if (!String(args.p_nota ?? '').trim()) return responder({ code: 'P0001', message: 'Escribe el número de la nota con que se anuló.' }, 400)
        if (!d || d.estado !== 'aceptado' || d.anulado_en != null) return responder({ code: 'P0001', message: 'Solo se anula un documento aceptado que no esté anulado.' }, 400)
        Object.assign(d, { nota_numero: String(args.p_nota).trim(), anulado_en: ahora() })
        const p = db.pedidos.find((x) => x.id === d.pedido_id)
        if (p && entregado(p) && p.total > 0 && feAplica(fechaVentaPedido(p))) abrirDocumentoPedido(p)
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (fn === 'documento_de_comprobante') {
        if (!veContabilidad()) return responder({ code: '42501', message: 'No tienes acceso a la contabilidad.' }, 403)
        const c = db.comprobantes.find((x) => x.id === args.p_comprobante_id)
        const d = c?.origen_tabla === 'pedidos' ? docVivoPedido(c.origen_id) : null
        return responder(d ? { id: d.id, tipo: d.tipo, estado: d.estado, numero: d.numero, cufe: d.cufe, qr: d.qr, referencia: d.referencia } : null)
      }
      if (fn === 'guardar_ajustes_facturacion') {
        if (perfilActual().rol !== 'admin') return responder({ code: '42501', message: 'Solo la administración cambia la facturación electrónica.' }, 403)
        const d = args.p_datos ?? {}
        const a = ajustesFe()
        const antes = JSON.stringify([a, db.impuestos_venta, db.metodos_pago])
        const falla = (mensaje) => {
          const [a0, imp, met] = JSON.parse(antes)
          Object.assign(a, a0)
          db.impuestos_venta = imp
          db.metodos_pago = met
          return responder({ code: 'P0001', message: mensaje }, 400)
        }
        for (const x of d.impuestos ?? []) Object.assign(db.impuestos_venta.find((i) => i.id === x.id) ?? {}, { codigo_instapos: String(x.codigo ?? '').trim() || null })
        for (const x of d.metodos ?? []) Object.assign(db.metodos_pago.find((m) => m.id === x.id) ?? {}, { nombre_instapos: String(x.nombre ?? '').trim() || null })
        for (const k of ['desde', 'tope_pos_uvt', 'plazo_credito_dias', 'medio_pago_credito']) if (k in d) a[k] = d[k] === '' ? null : d[k]
        if (d.tipos_documento) a.tipos_documento = Object.fromEntries(Object.entries(d.tipos_documento).filter(([, v]) => String(v).trim()))
        if (d.activa === false) a.activa = false
        if (d.activa === true && !a.activa) {
          if (!a.desde) return falla('Indica desde qué fecha se piden los documentos.')
          if (a.tope_pos_uvt == null) return falla('Indica hasta cuántas UVT una venta va con POS electrónico.')
          if (!db.uvt.some((u) => u.anio === Number(hoy().slice(0, 4)) && u.confirmado)) return falla('Confirma primero la UVT de este año (Configuración › Impuestos).')
          if (Object.keys(a.tipos_documento).length === 0) return falla('Indica cómo se llaman en InstaPOS los tipos de documento.')
          if (!db.metodos_pago.some((m) => m.activo && m.nombre_instapos)) return falla('Indica cómo se llaman en InstaPOS los medios de pago.')
          a.activa = true
        }
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (fn === 'informe_ventas') {
        if (perfilActual().rol !== 'admin') return responder({ code: '42501', message: 'Los informes son solo para la administración.' }, 403)
        const fechaB = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(iso))
        const nombreProd = (presId) => {
          const pr = db.presentaciones.find((x) => x.id === presId)
          return `${db.productos.find((x) => x.id === pr.producto_id).nombre} · ${pr.nombre}`
        }
        const filas = []
        for (const p of db.pedidos.filter((x) => db.estados_pedido.find((e) => e.codigo === x.estado)?.descuenta_inventario)) {
          const entrega = [...db.pedido_historial].reverse().find((h) => h.pedido_id === p.id && db.estados_pedido.find((e) => e.codigo === h.estado_nuevo)?.descuenta_inventario)
          if (!entrega) continue
          const fecha = fechaB(entrega.creado_en)
          if (fecha < args.p_desde || fecha > args.p_hasta) continue
          for (const l of db.pedido_lineas.filter((x) => x.pedido_id === p.id)) {
            filas.push({ fecha, canal: 'mayorista', pedido_id: p.id, cliente_id: p.cliente_id, cliente: db.clientes.find((c) => c.id === p.cliente_id)?.nombre,
              evento_id: null, evento: null, presentacion_id: l.presentacion_id, producto: nombreProd(l.presentacion_id), unidades: l.cantidad, total: l.subtotal ?? 0, sin_precio: l.precio_unitario === null })
          }
        }
        for (const v of db.evento_ventas) {
          const fecha = fechaB(v.vendido_en)
          if (fecha < args.p_desde || fecha > args.p_hasta) continue
          filas.push({ fecha, canal: 'feria', pedido_id: null, cliente_id: null, cliente: null, evento_id: v.evento_id, evento: db.eventos.find((e) => e.id === v.evento_id)?.nombre,
            presentacion_id: v.presentacion_id, producto: nombreProd(v.presentacion_id), unidades: v.cantidad, total: v.total, sin_precio: false })
        }
        return responder(filas)
      }
      if (fn === 'crear_evento') {
        if (perfilActual().rol !== 'admin') return responder({ code: '42501', message: 'Solo la administración puede crear eventos.' }, 403)
        const ev = { id: sigId('eventos'), nombre: args.p_nombre, lugar: args.p_lugar ?? null, fecha_inicio: args.p_fecha_inicio, fecha_fin: args.p_fecha_fin ?? null, estado: 'planeado', nota: args.p_nota ?? null }
        db.eventos.push(ev)
        for (const pr of db.presentaciones.filter((x) => x.activo)) db.evento_productos.push({ evento_id: ev.id, presentacion_id: pr.id, precio_unitario: 8000 })
        return responder(ev.id)
      }
      if (fn === 'vista_previa_produccion') {
        if (!puede('produccion')) return responder({ code: '42501', message: 'No tienes permiso para registrar producción.' }, 403)
        return responder(planProduccion(args.p_presentacion_id, args.p_cantidad))
      }
      if (fn === 'registrar_produccion') {
        if (!puede('produccion')) return responder({ code: '42501', message: 'No tienes permiso para registrar producción.' }, 403)
        const previo = db.movimientos_inventario.find((m) => args.p_client_uuid && m.client_uuid === args.p_client_uuid)
        if (previo) return responder({ produccion_id: previo.produccion_id, repetido: true })
        const fecha = args.p_fecha ?? hoy()
        const produccion = { id: sigId('producciones'), fecha, presentacion_id: args.p_presentacion_id, cantidad: args.p_cantidad,
          procesos_por: args.p_procesos_por, nota: args.p_nota, creado_por: cuentas[correoActual].id, creado_en: ahora(), anulada_en: null }
        db.producciones.push(produccion)
        // Igual que privado.fijar_indirectos_de_produccion: lo que el lote absorbe queda fijo al registrarlo.
        for (const k of db.categorias_finanzas.filter((x) => x.tratamiento === 'costo_indirecto' && x.activo && x.tasa_por_unidad != null && x.cuenta_id != null)) {
          db.produccion_indirectos.push({ id: sigId('produccion_indirectos'), produccion_id: produccion.id, categoria_id: k.id, cuenta_id: k.cuenta_id,
            tasa: k.tasa_por_unidad, unidades: produccion.cantidad, valor: r2(k.tasa_por_unidad * produccion.cantidad) })
        }
        const entrada = movimiento({ fecha, tipo: 'produccion', presentacion_id: args.p_presentacion_id, cantidad: args.p_cantidad, produccion_id: produccion.id, client_uuid: args.p_client_uuid })
        const plan = planProduccion(args.p_presentacion_id, args.p_cantidad)
        const descontables = plan.filter((l) => l.motivo === null && l.cantidad > 0)
        for (const l of descontables) movimiento({ fecha, tipo: 'consumo_produccion', insumo_id: l.insumo_id, cantidad: -l.cantidad, produccion_id: produccion.id, motivo: `Producción #${produccion.id}` })
        // Ya están los consumos: se costea el lote.
        valorizar(entrada)
        return responder({ produccion_id: produccion.id, descontados: descontables.length,
          omitidos: plan.filter((l) => l.motivo !== null && !l.motivo.startsWith('proceso')).length, repetido: false })
      }
      if (fn === 'detalle_produccion') {
        if (!puede('produccion') && !puede('inventario')) return responder({ code: '42501', message: 'No tienes permiso para ver la producción.' }, 403)
        const p = db.producciones.find((x) => x.id === args.p_id)
        return responder(p ? detalleProduccion(p) : null)
      }
      if (fn === 'anular_produccion') {
        if (!(perfilActual().rol === 'admin' || puede('contabilidad'))) return responder({ code: '42501', message: 'Solo la administración puede anular una producción.' }, 403)
        const p = db.producciones.find((x) => x.id === args.p_id)
        const motivo = (args.p_motivo ?? '').trim()
        if (!motivo) return responder({ code: 'P0001', message: 'Escribe por qué se anula.' }, 400)
        if (!p) return responder({ code: 'P0001', message: 'La producción no existe.' }, 400)
        if (p.anulada_en) return responder({ produccion_id: p.id, insumos: 0, repetido: true, existencia: existencia('presentacion_id', p.presentacion_id) })
        if (mesCerrado(p.fecha)) return responder({ code: 'P0001', message: 'El mes de esa fecha ya está cerrado en contabilidad. Usa una fecha de un mes abierto o pide que lo reabran.' }, 400)
        return responder(anularProduccion(p, motivo))
      }
      // --- Contabilidad ---
      const sinPermiso = (mensaje) => responder({ code: '42501', message: mensaje }, 403)
      const regla = (mensaje) => responder({ code: 'P0001', message: mensaje }, 400)
      if (fn === 'mapa_contable') {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        return responder({
          categorias: db.categorias_finanzas.map(({ id, nombre, tipo, uso, activo, cuenta_id, concepto_retencion, tratamiento, tasa_por_unidad }) =>
            ({ id, nombre, tipo, uso, activo, cuenta_id, concepto_retencion, tratamiento, tasa_por_unidad })),
          activos_cuenta_id: db.ajustes_contables[0].cuenta_activos_id,
          metodos_pago: db.metodos_pago.map(({ id, nombre, activo, cuenta_tesoreria_id }) => ({ id, nombre, activo, cuenta_tesoreria_id })),
          productos: db.productos.map(({ id, nombre, activo, cuenta_ingreso_id, cuenta_costo_id }) => ({ id, nombre, activo, cuenta_id: cuenta_ingreso_id, cuenta_costo_id: cuenta_costo_id ?? null })),
          inventario: {
            insumos_cuenta_id: db.ajustes_contables[0].cuenta_inventario_insumos_id, empaques_cuenta_id: db.ajustes_contables[0].cuenta_inventario_empaques_id,
            productos_cuenta_id: db.ajustes_contables[0].cuenta_inventario_productos_id,
            insumos: db.insumos.filter((i) => i.tipo !== 'proceso').sort((a, b) => a.nombre.localeCompare(b.nombre))
              .map(({ id, nombre, tipo, activo, cuenta_inventario_id }) => ({ id, nombre, tipo, activo, cuenta_id: cuenta_inventario_id })),
          },
        })
      }
      // --- Inventario valorizado ---
      if (['inventario_valorizado', 'kardex_valorizado', 'capas_de_item', 'costo_real_productos', 'precios_activos'].includes(fn)) {
        if (!veCostos()) return sinPermiso('No tienes acceso a los costos del inventario.')
        if (fn === 'precios_activos') {
          return responder(db.reglas_precio.filter((x) => x.estado === 'activa' && x.precio_unitario != null).map((x) => ({ regla_id: x.id,
            presentacion_id: x.presentacion_id ?? null, precio_unitario: x.precio_unitario, regla: x.nombre,
            cliente: db.clientes.find((c) => c.id === x.cliente_id)?.nombre ?? null, canal: x.canal })))
        }
        if (fn === 'inventario_valorizado') return responder(inventarioValorizado(args.p_fecha))
        if (fn === 'costo_real_productos') return responder(costoRealProductos())
        if ((args.p_insumo_id == null) === (args.p_presentacion_id == null)) return regla('Elige un insumo o un producto.')
        return responder(fn === 'kardex_valorizado' ? kardexValorizado(args.p_insumo_id, args.p_presentacion_id, args.p_desde, args.p_hasta)
          : capasDeItem(args.p_insumo_id, args.p_presentacion_id))
      }
      if (fn === 'informe_balance_prueba') return veContabilidad() ? responder(balancePrueba(args.p_desde, args.p_hasta)) : sinPermiso('No tienes acceso a la contabilidad.')
      if (fn === 'informe_auxiliar') {
        return veContabilidad() ? responder(auxiliar(args.p_desde, args.p_hasta, args.p_cuenta_id, args.p_tercero_id)) : sinPermiso('No tienes acceso a la contabilidad.')
      }
      // --- Caja y bancos ---
      if (fn === 'saldos_tesoreria') {
        return veContabilidad() || puede('finanzas') ? responder(saldosTesoreria()) : sinPermiso('No tienes acceso a caja y bancos.')
      }
      if (fn === 'aviso_saldo_pago') {
        // Solo un aviso: quien no ve el saldo recibe el sí o el no, nunca la cifra.
        const metodo = db.metodos_pago.find((m) => m.id === args.p_metodo_pago_id)
        const t = metodo?.cuenta_tesoreria_id ? cuentaDeTesoreria(metodo.cuenta_tesoreria_id) : null
        if (!t || !(args.p_valor > 0) || !(veContabilidad() || puede('finanzas') || puede('compras'))) return responder(null)
        const saldo = saldoTesoreria(t.id)
        return responder({ cuenta: t.nombre, queda_negativo: saldo - args.p_valor < 0, saldo: veTesoreria(t.tipo) ? saldo : null,
          sobre_tope_efectivo: superaTopeEfectivo(metodo.id, args.p_valor, args.p_fecha ?? hoy()), tope_efectivo: topeEfectivo(args.p_fecha ?? hoy()) })
      }
      if (fn === 'movimientos_tesoreria') {
        const t = cuentaDeTesoreria(args.p_cuenta_tesoreria_id)
        if (!t) return regla('Esa caja o banco no existe.')
        return veTesoreria(t.tipo) ? responder(movimientosTesoreria(t.id, args.p_desde, args.p_hasta)) : sinPermiso('No tienes acceso a esa cuenta.')
      }
      if (fn === 'registrar_traslado') {
        const todo = perfilActual().rol === 'admin' || puede('contabilidad')
        if (!(todo || puede('finanzas'))) return sinPermiso('No tienes permiso para mover plata entre la caja y el banco.')
        const previo = db.traslados_tesoreria.find((t) => t.client_uuid === args.p_client_uuid)
        if (previo) return responder(previo.id)
        const origen = cuentaDeTesoreria(args.p_origen_id)
        const destino = cuentaDeTesoreria(args.p_destino_id)
        const fecha = args.p_fecha ?? hoy()
        if (!(args.p_valor > 0)) return regla('Escribe el valor.')
        if (!origen?.activo) return regla('Elige de dónde sale la plata.')
        if (!destino?.activo) return regla('Elige a dónde entra la plata.')
        if (origen.id === destino.id) return regla('La plata debe salir de un lado y entrar a otro distinto.')
        if (!todo && origen.tipo !== 'caja') return regla('Solo puedes registrar plata que sale de la caja. Los retiros del banco los registra la administración.')
        if (fecha > hoy()) return regla('La fecha no puede ser futura.')
        if (fecha < db.ajustes_contables[0].fecha_inicio_contable) return regla('La fecha es anterior al inicio de la contabilidad.')
        try {
          return responder(crearTraslado(origen.id, destino.id, args.p_valor, fecha, args.p_nota, args.p_client_uuid).id)
        } catch (e) {
          return regla(e.message)
        }
      }
      if (fn === 'adjuntar_soporte_traslado') {
        const yo = cuentas[correoActual].id
        const t = db.traslados_tesoreria.find((x) => x.id === args.p_id)
        if (!t || !(t.creado_por === yo || perfilActual().rol === 'admin')) return sinPermiso('No puedes cambiar el soporte de ese registro.')
        if (!args.p_path?.startsWith(`${yo}/`)) return regla('El soporte debe ser un archivo que subiste tú.')
        t.soporte_path = args.p_path
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (fn === 'anular_traslado') {
        if (!(perfilActual().rol === 'admin' || puede('contabilidad'))) return sinPermiso('Solo la administración puede anular una consignación.')
        try {
          exigirSinConciliar('traslados_tesoreria', args.p_id)
          reversarOrigen('traslados_tesoreria', args.p_id)
        } catch (e) {
          return regla(e.message)
        }
        db.traslados_tesoreria = db.traslados_tesoreria.filter((x) => x.id !== args.p_id)
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (fn === 'registrar_arqueo') {
        if (!(puede('finanzas') || puede('contabilidad'))) return sinPermiso('No tienes permiso para contar la caja.')
        const previo = db.arqueos_caja.find((a) => a.client_uuid === args.p_client_uuid)
        const resultado = ({ id, esperado, contado, diferencia }) => responder({ id, esperado, contado, diferencia })
        if (previo) return resultado(previo)
        const caja = cuentaDeTesoreria(args.p_cuenta_tesoreria_id)
        if (!caja?.activo || caja.tipo !== 'caja') return regla('Elige la caja que vas a contar.')
        if (args.p_contado == null || args.p_contado < 0) return regla('Escribe cuánta plata contaste.')
        if (db.cola_contable.some((i) => i.estado !== 'contabilizado' && db.reglas_contables.some((r) => r.evento === i.evento && r.origen_cuenta === 'tesoreria'))) {
          return regla('Hay registros sin contabilizar (Contabilidad › Por contabilizar). Hay que resolverlos antes de contar la caja, para que la diferencia sea real.')
        }
        try {
          return resultado(nuevoArqueo({ cuenta_tesoreria_id: caja.id, esperado: saldoTesoreria(caja.id), contado: args.p_contado,
            nota: args.p_nota?.trim() || null, client_uuid: args.p_client_uuid }))
        } catch (e) {
          return regla(e.message)
        }
      }
      if (fn === 'efectivo_evento') return puede('ferias') ? responder(efectivoEvento(args.p_evento_id)) : sinPermiso('No tienes acceso a las ferias.')
      if (fn === 'cerrar_evento') {
        if (perfilActual().rol !== 'admin') return sinPermiso('Solo la administración puede cerrar una feria.')
        const ev = db.eventos.find((e) => e.id === args.p_evento_id)
        if (!ev) return regla('La feria no existe.')
        let a = db.arqueos_caja.find((x) => x.evento_id === ev.id) ?? null
        if (ev.estado !== 'cerrado' && !a) {
          const e = efectivoEvento(ev.id)
          if (e.hubo) {
            if (e.cuenta_tesoreria_id === null) return regla('No hay una caja definida para el efectivo (Contabilidad › Configuración › Caja y bancos).')
            if (args.p_contado == null || args.p_contado < 0) return regla('Esta feria tuvo efectivo. Cuenta la plata para poder cerrarla.')
            if ((args.p_base ?? 0) < 0) return regla('La base no puede ser negativa.')
            if (args.p_esperado != null && args.p_esperado !== e.esperado) return regla('Llegaron ventas o gastos mientras contabas. Revisa el valor y vuelve a contar.')
            try {
              a = nuevoArqueo({ cuenta_tesoreria_id: e.cuenta_tesoreria_id, evento_id: ev.id, base: args.p_base ?? 0, esperado: e.esperado, contado: args.p_contado,
                nota: args.p_nota?.trim() || null, client_uuid: args.p_client_uuid })
            } catch (err) {
              return regla(err.message)
            }
          }
        }
        ev.estado = 'cerrado'
        return responder({ arqueo_id: a?.id ?? null, esperado: a?.esperado ?? null, contado: a?.contado ?? null, base: a?.base ?? null, diferencia: a?.diferencia ?? null })
      }
      // --- Compras ---
      const COMPRAS_LECTURA = ['lista_compras', 'detalle_compra', 'saldos_proveedores', 'items_de_proveedor', 'ultimos_precios_insumos', 'pagos_compras']
      if (COMPRAS_LECTURA.includes(fn)) {
        if (!veCompras()) return sinPermiso('No tienes acceso a las compras.')
        const proveedorDe = (c) => db.terceros.find((t) => t.id === c.tercero_id)?.nombre
        if (fn === 'lista_compras') {
          return responder(db.compras
            .map((c) => ({ c, pagado: pagadoDe(c.id) }))
            .filter(({ c, pagado }) => (args.p_pendientes ? c.estado === 'registrada' && c.avisos.some((a) => AVISOS_PENDIENTES.includes(a))
              : args.p_por_pagar ? c.estado === 'registrada' && c.total - c.retenido - pagado > 0 : c.fecha >= args.p_desde && c.fecha <= args.p_hasta))
            .sort((a, b) => b.c.fecha.localeCompare(a.c.fecha) || b.c.id - a.c.id)
            .map(({ c, pagado }) => ({ id: c.id, fecha: c.fecha, tercero_id: c.tercero_id, proveedor: proveedorDe(c), tipo_soporte: c.tipo_soporte,
              numero_soporte: c.numero_soporte, tiene_soporte: c.soporte_path !== null || c.xml_path != null, total: c.total, pagado, saldo: c.total - c.retenido - pagado, estado: c.estado,
              resumen: resumenCompra(c.id), retenido: c.retenido, iva: c.iva, avisos: c.avisos })))
        }
        if (fn === 'detalle_compra') {
          const c = db.compras.find((x) => x.id === args.p_id)
          return responder(c ? detalleCompra(c) : null)
        }
        if (fn === 'saldos_proveedores') {
          const filas = []
          for (const c of db.compras.filter((x) => x.estado === 'registrada')) {
            let f = filas.find((x) => x.tercero_id === c.tercero_id)
            if (!f) filas.push(f = { tercero_id: c.tercero_id, nombre: proveedorDe(c), compras: 0, pagado: 0, saldo: 0, compras_abiertas: 0 })
            const pagado = pagadoDe(c.id)
            Object.assign(f, { compras: f.compras + c.total, pagado: f.pagado + pagado, saldo: f.saldo + c.total - c.retenido - pagado,
              compras_abiertas: f.compras_abiertas + (c.total - c.retenido - pagado > 0 ? 1 : 0) })
          }
          return responder(filas.filter((f) => f.saldo > 0).sort((a, b) => b.saldo - a.saldo))
        }
        // La última línea de cada cosa, del más reciente al más antiguo.
        const ultimas = (lineas, clave) => {
          const vistas = new Set()
          return [...lineas].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.l.id - a.l.id).filter(({ l }) => !vistas.has(clave(l)) && vistas.add(clave(l)))
        }
        const lineasVivas = db.compra_lineas.map((l) => ({ l, c: db.compras.find((c) => c.id === l.compra_id) }))
          .filter(({ c }) => c.estado === 'registrada').map(({ l, c }) => ({ l, c, fecha: c.fecha }))
        if (fn === 'items_de_proveedor') {
          return responder(ultimas(lineasVivas.filter(({ c }) => c.tercero_id === args.p_tercero_id), (l) => `${l.destino}-${l.insumo_id}-${l.categoria_id}`)
            .map(({ l, fecha }) => {
              const insumo = db.insumos.find((i) => i.id === l.insumo_id)
              const cat = db.categorias_finanzas.find((k) => k.id === l.categoria_id)
              return { destino: l.destino, insumo_id: l.insumo_id, categoria_id: l.categoria_id, nombre: insumo?.nombre ?? cat?.nombre, descripcion: l.descripcion,
                unidad: l.unidad, cantidad: l.cantidad, valor: l.valor, costo_unitario: l.costo_unitario, unidad_base: insumo?.unidad_base ?? null, fecha }
            }))
        }
        if (fn === 'ultimos_precios_insumos') {
          return responder(ultimas(lineasVivas.filter(({ l }) => l.destino === 'insumo'), (l) => l.insumo_id)
            .map(({ l, c, fecha }) => ({ insumo_id: l.insumo_id, costo_unitario: l.costo_unitario, unidad_base: db.insumos.find((i) => i.id === l.insumo_id)?.unidad_base,
              fecha, proveedor: proveedorDe(c) })))
        }
        if (fn === 'pagos_compras') {
          return responder(db.compra_pagos.filter((x) => x.estado === 'registrado' && x.fecha >= args.p_desde && x.fecha <= args.p_hasta)
            .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id)
            .map((x) => {
              const c = db.compras.find((k) => k.id === x.compra_id)
              return { id: x.id, compra_id: x.compra_id, fecha: x.fecha, valor: x.valor, metodo_pago_id: x.metodo_pago_id,
                metodo: db.metodos_pago.find((m) => m.id === x.metodo_pago_id)?.nombre, proveedor: proveedorDe(c), resumen: resumenCompra(c.id) }
            }))
        }
      }
      // --- Factura del proveedor por XML ---
      if (fn === 'equivalencias_proveedor') {
        if (!puede('compras')) return sinPermiso('No tienes permiso para registrar compras.')
        return responder(db.proveedor_items
          .filter((e) => e.tercero_id === args.p_tercero_id && (e.destino === 'insumo'
            ? db.insumos.some((i) => i.id === e.insumo_id && i.activo && i.tipo !== 'proceso')
            : db.categorias_finanzas.some((k) => k.id === e.categoria_id && k.activo && k.tipo === 'gasto' && k.uso === 'libre')))
          .map(({ clave, codigo, descripcion, unidad_factura, destino, insumo_id, categoria_id, unidad, contenido }) =>
            ({ clave, codigo, descripcion, unidad_factura, destino, insumo_id, categoria_id, unidad, contenido })))
      }
      if (fn === 'compra_por_cufe') {
        if (!puede('compras')) return sinPermiso('No tienes permiso para registrar compras.')
        const breve = (c) => (c ? { id: c.id, fecha: c.fecha, proveedor: db.terceros.find((t) => t.id === c.tercero_id)?.nombre, total: c.total } : null)
        const limpio = (t) => String(t ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase()
        const vivas = db.compras.filter((c) => c.estado === 'registrada')
        return responder({
          registrada: breve(vivas.find((c) => c.cufe === String(args.p_cufe ?? '').trim().toLowerCase())),
          parecida: breve(args.p_tercero_id != null && limpio(args.p_numero)
            ? vivas.filter((c) => c.tercero_id === args.p_tercero_id && c.cufe == null && limpio(c.numero_soporte) === limpio(args.p_numero)).at(-1)
            : null),
        })
      }
      if (fn === 'soportes_comprobante') {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        const k = db.comprobantes.find((x) => x.id === args.p_id)
        const compraId = k?.origen_tabla === 'compras' ? k.origen_id
          : k?.origen_tabla === 'compra_pagos' ? db.compra_pagos.find((x) => x.id === k.origen_id)?.compra_id : null
        const c = db.compras.find((x) => x.id === compraId)
        return responder(c ? { compra_id: c.id, numero_soporte: c.numero_soporte, xml_path: c.xml_path ?? null, soporte_path: c.soporte_path } : null)
      }
      const CAMPOS_TRIBUTARIOS = ['tipo_persona', 'regimen', 'declarante', 'responsable_iva', 'facturador_electronico']
      const tributariosValidos = (d) => (d.tipo_persona == null || ['natural', 'juridica'].includes(d.tipo_persona)) && (d.regimen == null || ['ordinario', 'simple'].includes(d.regimen))
      if (fn === 'crear_proveedor') {
        if (!(puede('compras') || puede('contabilidad'))) return sinPermiso('No tienes permiso para crear proveedores.')
        // Dos firmas: la de siempre (p_nombre…) y la nueva con los datos tributarios (p_datos).
        const d = args.p_datos ?? { nombre: args.p_nombre, tipo_documento: args.p_tipo_documento, numero_documento: args.p_numero_documento, telefono: args.p_telefono }
        if (!tributariosValidos(d)) return regla('Elige si es una persona o una empresa.')
        const nombre = (d.nombre ?? '').trim()
        if (nombre.length < 2) return regla('Escribe el nombre del proveedor.')
        const numero = d.numero_documento?.trim() || null
        const tipo = numero ? (d.tipo_documento || 'NIT') : null
        let t = (numero && db.terceros.find((x) => x.tipo_documento === tipo && x.numero_documento === numero))
          || db.terceros.find((x) => x.nombre.trim().toLowerCase() === nombre.toLowerCase())
        if (t) {
          Object.assign(t, { es_proveedor: true, activo: true, telefono: t.telefono ?? (d.telefono?.trim() || null) })
        } else {
          t = { id: sigId('terceros'), cliente_id: null, nombre, tipo_documento: tipo, numero_documento: numero, digito_verificacion: null, direccion: null, municipio: null,
            telefono: d.telefono?.trim() || null, correo: null, es_cliente: false, es_proveedor: true, es_socio: false, es_empleado: false, notas: null, activo: true,
            ...SIN_DATOS_TRIBUTARIOS }
          db.terceros.push(t)
        }
        // Si ya existía, solo se completa lo que no se sabía.
        for (const k of CAMPOS_TRIBUTARIOS) t[k] = t[k] ?? d[k] ?? null
        refrescarAvisosSoporte(t.id)
        return responder(t.id)
      }
      if (fn === 'actualizar_proveedor') {
        if (!(puede('compras') || puede('contabilidad'))) return sinPermiso('No tienes permiso para cambiar los datos de un proveedor.')
        const d = args.p_datos ?? {}
        if (!tributariosValidos(d)) return regla('Elige si es una persona o una empresa.')
        const t = db.terceros.find((x) => x.id === args.p_id)
        if (!t) return regla('El proveedor no existe.')
        const numero = (d.numero_documento ?? '').replace(/[^0-9A-Za-z]/g, '') || null
        const tipo = numero ? (d.tipo_documento || 'NIT') : null
        if (numero && db.terceros.some((x) => x.id !== t.id && x.tipo_documento === tipo && x.numero_documento === numero)) return regla('Ya hay otro tercero con ese documento.')
        if (t.numero_documento == null) Object.assign(t, { tipo_documento: tipo, numero_documento: numero })
        t.telefono = t.telefono ?? (d.telefono?.trim() || null)
        // Las claves que no vienen no se tocan; una clave en nulo vuelve a "no se sabe".
        for (const k of CAMPOS_TRIBUTARIOS) if (k in d) t[k] = d[k]
        refrescarAvisosSoporte(t.id)
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (fn === 'adjuntar_rut') {
        if (!(puede('compras') || puede('contabilidad'))) return sinPermiso('No tienes permiso para adjuntar el RUT.')
        if (!args.p_path?.startsWith(`${cuentas[correoActual].id}/`)) return regla('El RUT debe estar en tu carpeta.')
        if (!args.p_fecha) return regla('Escribe la fecha que trae el RUT.')
        if (args.p_fecha > hoy()) return regla('La fecha del RUT no puede ser futura.')
        const t = db.terceros.find((x) => x.id === args.p_tercero_id)
        if (!t) return regla('El proveedor no existe.')
        Object.assign(t, { rut_path: args.p_path, rut_fecha: args.p_fecha })
        refrescarAvisosSoporte(t.id)
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      // --- Impuestos (fase 3b) ---
      if (fn === 'sugerir_impuestos_compra') {
        if (!puede('compras')) return sinPermiso('No tienes permiso para registrar compras.')
        try {
          return responder(calcularImpuestos(args.p_datos ?? {}))
        } catch (e) {
          return regla(e.message)
        }
      }
      if (fn === 'marcar_documento_soporte' || fn === 'resolver_aviso_compra') {
        if (!puede('contabilidad')) return sinPermiso('No tienes permiso para cambiar la contabilidad.')
        const c = db.compras.find((x) => x.id === args.p_compra_id)
        if (fn === 'marcar_documento_soporte') {
          const numero = (args.p_numero ?? '').trim()
          if (!numero) return regla('Escribe el número del documento soporte.')
          if (!c || c.estado !== 'registrada') return regla('La compra no existe o está anulada.')
          Object.assign(c, { documento_soporte_numero: numero, avisos: c.avisos.filter((a) => !AVISOS_SOPORTE.includes(a)) })
          return responder(resultadoCompra(c, false))
        }
        const nota = (args.p_nota ?? '').trim()
        if (!AVISOS_PENDIENTES.includes(args.p_aviso)) return regla('Ese aviso no se puede dar por revisado.')
        if (!nota) return regla('Escribe qué se revisó.')
        if (!c?.avisos.includes(args.p_aviso)) return regla('La compra no tiene ese aviso.')
        c.avisos = c.avisos.filter((a) => a !== args.p_aviso)
        c.avisos_resueltos = [...c.avisos_resueltos, { aviso: args.p_aviso, nota, por: cuentas[correoActual].id, en: ahora() }]
        return responder(resultadoCompra(c, false))
      }
      if (fn === 'lista_activos') {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        return responder([...db.activos_fijos].sort((a, b) => b.fecha_compra.localeCompare(a.fecha_compra) || b.id - a.id).map((f) => {
          const c = db.compras.find((x) => x.id === db.compra_lineas.find((l) => l.id === f.compra_linea_id)?.compra_id)
          const k = db.cuentas_contables.find((x) => x.id === (f.cuenta_id ?? db.ajustes_contables[0].cuenta_activos_id))
          return { id: f.id, descripcion: f.descripcion, fecha_compra: f.fecha_compra, costo: f.costo, estado: f.estado, compra_id: c?.id ?? null,
            proveedor: db.terceros.find((t) => t.id === c?.tercero_id)?.nombre ?? null, cuenta: k ? `${k.codigo} ${k.nombre}` : null,
            vida_util_meses: f.vida_util_meses, uso: f.uso, valor_residual: f.valor_residual, inicio_depreciacion: f.inicio_depreciacion,
            depreciacion_inicial: f.depreciacion_inicial, depreciado: r2(f.depreciacion_inicial + depreciadoDe(f.id).reduce((t, d) => t + d.valor, 0)),
            meses_depreciados: depreciadoDe(f.id).length }
        }))
      }
      // --- Exógena (fase 10a) ---
      if (fn === 'exogena' || fn === 'exogena_terceros') {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        if (fn === 'exogena_terceros') return responder(tercerosExogena(args.p_anio))
        const f = db.exogena_formatos.find((x) => x.formato === args.p_formato)
        return f ? responder(verExogena(args.p_anio, f)) : regla('Ese formato no existe.')
      }
      if (fn === 'proveedores_para_gasto') {
        if (!(puede('finanzas') || veContabilidad())) return sinPermiso('No tienes acceso a esto.')
        return responder(db.terceros.filter((t) => t.activo && t.es_proveedor).map((t) => ({ id: t.id, nombre: t.nombre }))
          .sort((a, b) => a.nombre.localeCompare(b.nombre)))
      }
      if (fn === 'asignar_tercero_gasto' || fn === 'guardar_exogena_config') {
        if (!puede('contabilidad')) return sinPermiso('No tienes permiso para cambiar la contabilidad.')
        const nada = () => route.fulfill({ status: 204, headers: cors, body: '' })
        if (fn === 'asignar_tercero_gasto') {
          const m = db.movimientos_financieros.find((x) => x.id === args.p_movimiento_id)
          if (!m) return regla('El registro no existe.')
          m.tercero_id = args.p_tercero_id
          return nada()
        }
        const d = args.p_datos ?? {}
        if (d.ajustes) Object.assign(db.ajustes_exogena[0], { tipos_documento: d.ajustes.tipos_documento ?? {}, pais_colombia: d.ajustes.pais_colombia || null,
          confirmado: Boolean(d.ajustes.confirmado) })
        for (const v of d.formatos ?? []) {
          const f = db.exogena_formatos.find((x) => x.formato === v.formato)
          if (!f) return regla('Ese formato no existe.')
          Object.assign(f, { tope_uvt: v.tope_uvt ?? null, cuantias_tipo_documento: v.cuantias_tipo_documento || null,
            cuantias_numero: v.cuantias_numero || null, cuantias_nombre: v.cuantias_nombre || null, confirmado: Boolean(v.confirmado) })
        }
        for (const v of d.conceptos ?? []) {
          const i = db.exogena_conceptos.findIndex((x) => x.formato === v.formato && x.codigo === v.codigo)
          if (v.quitar) {
            if (i >= 0) db.exogena_conceptos.splice(i, 1)
            db.exogena_cuentas.filter((k) => k.formato === v.formato && k.concepto === v.codigo).forEach((k) => { k.concepto = null })
          } else if (!/^\d{4}$/.test(v.codigo ?? '') || !v.nombre?.trim()) {
            return regla('Cada concepto lleva un código de cuatro dígitos y su nombre.')
          } else if (i >= 0) Object.assign(db.exogena_conceptos[i], { nombre: v.nombre.trim(), confirmado: Boolean(v.confirmado) })
          else db.exogena_conceptos.push({ formato: v.formato, codigo: v.codigo, nombre: v.nombre.trim(), fuente: null, confirmado: Boolean(v.confirmado) })
        }
        for (const v of d.cuentas ?? []) {
          const i = db.exogena_cuentas.findIndex((x) => x.formato === v.formato && x.cuenta_id === v.cuenta_id)
          if (v.quitar) {
            if (i >= 0) db.exogena_cuentas.splice(i, 1)
            continue
          }
          const fila = { formato: v.formato, cuenta_id: v.cuenta_id, columna: v.columna || 'valor', concepto: v.concepto || null, confirmado: Boolean(v.confirmado) }
          if (i >= 0) Object.assign(db.exogena_cuentas[i], fila)
          else db.exogena_cuentas.push({ id: sigId('exogena_cuentas'), ...fila })
        }
        return nada()
      }
      // --- Conciliación bancaria (fase 8) ---
      if (fn === 'conciliacion' || fn === 'pedidos_por_cobrar') {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        if (fn === 'pedidos_por_cobrar') {
          return responder(db.pedidos.filter((x) => x.estado !== 'cancelado' && x.total > pagadoDePedido(x.id)).map((x) => ({
            pedido_id: x.id, cliente: db.clientes.find((c) => c.id === x.cliente_id).nombre, fecha: x.fecha_solicitada ?? fechaBogota(x.fecha_pedido),
            total: x.total, pagado: pagadoDePedido(x.id), saldo: x.total - pagadoDePedido(x.id) }))
            .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.pedido_id - a.pedido_id))
        }
        const e = db.extractos_bancarios.find((x) => x.id === args.p_extracto_id)
        return e ? responder(verConciliacion(e)) : regla('Ese extracto no existe.')
      }
      const ESCRITURA_CONCILIACION = ['importar_extracto', 'emparejar_extracto', 'emparejar_linea', 'clasificar_linea', 'deshacer_linea',
        'cerrar_conciliacion', 'reabrir_conciliacion', 'eliminar_extracto']
      if (ESCRITURA_CONCILIACION.includes(fn)) {
        const nada = () => route.fulfill({ status: 204, headers: cors, body: '' })
        if (fn === 'reabrir_conciliacion' ? perfilActual().rol !== 'admin' : !puede('contabilidad')) {
          return sinPermiso(fn === 'reabrir_conciliacion' ? 'Solo la administración puede reabrir una conciliación.' : 'No tienes permiso para cambiar la contabilidad.')
        }
        // Como en la base, la función entra completa o no entra.
        const TOCA = ['comprobantes', 'comprobante_lineas', 'cola_contable', 'periodos_contables', 'tipos_comprobante', 'traslados_tesoreria',
          'movimientos_financieros', 'cuentas_tesoreria', 'extractos_bancarios', 'extracto_lineas', 'extracto_clasificaciones', 'conciliacion_partidas']
        const foto = structuredClone(Object.fromEntries(TOCA.map((k) => [k, db[k]])))
        try {
          if (fn === 'importar_extracto') {
            if (!args.p_client_uuid) return regla('Falta el identificador del registro.')
            return responder(importarExtracto(args))
          }
          if (fn === 'emparejar_linea') {
            const e = extractoAbiertoDe(args.p_linea_id)
            const cuenta = cuentaDeTesoreria(e.cuenta_tesoreria_id).cuenta_id
            const ids = [...new Set(args.p_comprobante_linea_ids ?? [])]
            if (!ids.length) return regla('Marca al menos un movimiento de los libros.')
            for (const id of ids) {
              const l = db.comprobante_lineas.find((x) => x.id === id && x.cuenta_id === cuenta)
              if (!l) throw new Error('Uno de los movimientos no es de esta cuenta del banco.')
              if (libroUsado(id)) throw new Error('Uno de los movimientos ya está emparejado con otra línea del banco.')
              enlazarPartida(args.p_linea_id, id, l.debito - l.credito)
            }
            return responder(pendienteLinea(args.p_linea_id))
          }
          if (fn === 'clasificar_linea') {
            if (!args.p_client_uuid) return regla('Falta el identificador del registro.')
            return responder(clasificarLinea(args.p_linea_id, args.p_motivo, args.p_datos ?? {}, args.p_client_uuid))
          }
          if (fn === 'deshacer_linea') {
            extractoAbiertoDe(args.p_linea_id)
            deshacerLinea(args.p_linea_id)
            return nada()
          }
          const e = db.extractos_bancarios.find((x) => x.id === args.p_extracto_id)
          if (!e) return regla('Ese extracto no existe.')
          if (fn === 'emparejar_extracto') {
            if (e.estado !== 'abierta') return regla('Esa conciliación ya está cerrada. Reábrela para cambiarla.')
            return responder(emparejarPendientes(e))
          }
          if (fn === 'cerrar_conciliacion') {
            if (e.estado === 'cerrada') return responder(e.resumen)
            const resumen = resumenConciliacion(e)
            if (resumen.lineas_por_explicar > 0) return regla(`Faltan ${resumen.lineas_por_explicar} movimientos del banco por explicar. Emparéjalos o clasifícalos antes de cerrar.`)
            if (resumen.diferencia !== 0) return regla(`La conciliación no cuadra: el saldo del extracto no es el de los libros con sus partidas (diferencia ${pesos(resumen.diferencia)}).`)
            Object.assign(e, { estado: 'cerrada', cerrada_en: ahora(), cerrada_por: cuentas[correoActual].id, resumen })
            return responder(resumen)
          }
          if (fn === 'reabrir_conciliacion') {
            if (e.estado === 'abierta') return nada()
            if (db.extractos_bancarios.some((x) => x.cuenta_tesoreria_id === e.cuenta_tesoreria_id && x.hasta > e.hasta)) {
              return regla('Solo se reabre la última conciliación de la cuenta. Elimina o reabre primero las posteriores.')
            }
            Object.assign(e, { estado: 'abierta', cerrada_en: null, cerrada_por: null, resumen: null })
            return nada()
          }
          // eliminar_extracto: solo abierta; deshace lo que se registró desde ella.
          if (e.estado !== 'abierta') return regla('Esa conciliación ya está cerrada. Reábrela para eliminarla.')
          const suyas = db.extracto_lineas.filter((x) => x.extracto_id === e.id).map((x) => x.id)
          suyas.forEach(deshacerLinea)
          db.extracto_lineas = db.extracto_lineas.filter((x) => x.extracto_id !== e.id)
          db.extractos_bancarios = db.extractos_bancarios.filter((x) => x !== e)
          return nada()
        } catch (error) {
          Object.assign(db, foto)
          return regla(error.message)
        }
      }
      // --- Cierre, depreciación y estados financieros (fase 7) ---
      const LECTURA_CIERRE = ['revision_cierre', 'revision_anio', 'rubros_de_cuentas', 'informe_estados_financieros']
      if (LECTURA_CIERRE.includes(fn)) {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        if (fn === 'revision_cierre') return responder(revisionCierre(args.p_anio, args.p_mes))
        if (fn === 'revision_anio') return responder(revisionAnio(args.p_anio))
        if (fn === 'informe_estados_financieros') return responder(informeEstados(args.p_anio, args.p_mes ?? 12))
        return responder(db.cuentas_contables.filter((c) => c.acepta_movimiento)
          .map((c) => ({ cuenta_id: c.id, rubro_id: rubroDeCuenta(c), manual: c.rubro_ef_id != null })))
      }
      const ESCRITURA_CIERRE = ['guardar_activo', 'cerrar_anio', 'reabrir_anio', 'registrar_provision_renta', 'anular_provision_renta', 'asignar_rubro_cuenta']
      if (ESCRITURA_CIERRE.includes(fn)) {
        if (!puede('contabilidad')) return sinPermiso('No tienes permiso para cambiar la contabilidad.')
        try {
          if (fn === 'guardar_activo') {
            const d = args.p_datos ?? {}
            const actual = args.p_id == null ? null : db.activos_fijos.find((f) => f.id === args.p_id)
            if (args.p_id != null && !actual) return regla('El equipo no existe.')
            if (actual?.estado === 'anulado') return regla('Ese equipo está anulado.')
            if (actual && d.anular) {
              if (actual.compra_linea_id != null) return regla('Este equipo viene de una compra: se quita anulando la compra.')
              if (depreciadoDe(actual.id).length > 0) return regla('Ese equipo ya tiene desgaste registrado. Reabre esos meses antes de quitarlo.')
              actual.estado = 'anulado'
              return responder(actual.id)
            }
            const aMano = !actual || (actual.compra_linea_id == null && depreciadoDe(actual.id).length === 0)
            const f = {
              descripcion: (aMano ? (d.descripcion ?? actual?.descripcion ?? '') : actual.descripcion).trim(),
              fecha_compra: aMano ? (d.fecha_compra ?? actual?.fecha_compra ?? null) : actual.fecha_compra,
              costo: aMano ? (d.costo ?? actual?.costo ?? null) : actual.costo,
              vida_util_meses: 'vida_util_meses' in d ? d.vida_util_meses : (actual?.vida_util_meses ?? null),
              uso: 'uso' in d ? (d.uso || null) : (actual?.uso ?? null),
              valor_residual: d.valor_residual ?? actual?.valor_residual ?? 0,
              inicio_depreciacion: 'inicio_depreciacion' in d ? d.inicio_depreciacion : (actual?.inicio_depreciacion ?? null),
              depreciacion_inicial: d.depreciacion_inicial ?? actual?.depreciacion_inicial ?? 0,
            }
            if (!f.descripcion) return regla('Escribe qué equipo es.')
            if (!f.fecha_compra) return regla('Escribe cuándo se compró.')
            if (f.fecha_compra > hoy()) return regla('La fecha no puede ser futura.')
            if (!(f.costo > 0)) return regla('Escribe cuánto costó.')
            if ((f.vida_util_meses == null) !== (f.uso == null)) return regla('Escribe la vida útil y para qué se usa el equipo, o deja las dos sin llenar.')
            if (f.vida_util_meses != null && !(f.vida_util_meses >= 1 && f.vida_util_meses <= 1200)) return regla('Escribe la vida útil en meses (por ejemplo 60).')
            if (f.valor_residual < 0 || f.depreciacion_inicial < 0) return regla('Los valores no pueden ser negativos.')
            if (f.valor_residual + f.depreciacion_inicial > f.costo) return regla('El valor final y lo ya desgastado no pueden pasar del costo.')
            if (f.inicio_depreciacion && f.inicio_depreciacion < f.fecha_compra) return regla('El desgaste no puede empezar antes de la compra.')
            if (actual) Object.assign(actual, f)
            else db.activos_fijos.push({ id: sigId('activos_fijos'), cuenta_id: null, compra_linea_id: null, estado: 'activo', ...f })
            return responder(actual?.id ?? db.activos_fijos.at(-1).id)
          }
          if (fn === 'asignar_rubro_cuenta') {
            const c = db.cuentas_contables.find((x) => x.id === args.p_cuenta_id && x.acepta_movimiento)
            if (!c) return regla('Elige una cuenta que reciba movimientos.')
            const r = args.p_rubro_id == null ? null : db.rubros_ef.find((x) => x.id === args.p_rubro_id)
            if (args.p_rubro_id != null && !r) return regla('Ese renglón no existe.')
            if (r && (r.estado === 'situacion') !== (c.clase <= 3)) {
              return regla('Las cuentas de activo, pasivo y patrimonio van en la situación financiera; las de ingresos, costos y gastos, en el estado de resultados.')
            }
            c.rubro_ef_id = args.p_rubro_id ?? null
            return route.fulfill({ status: 204, headers: cors, body: '' })
          }
          if (fn === 'cerrar_anio') {
            cerrarAnio(args.p_anio)
            return route.fulfill({ status: 204, headers: cors, body: '' })
          }
          if (fn === 'reabrir_anio') {
            if (perfilActual().rol !== 'admin') return sinPermiso('Solo la administración puede reabrir un año.')
            const cierre = cierreVigente(args.p_anio)
            if (!cierre) return regla('Ese año no está cerrado.')
            if (db.periodos_contables.some((x) => x.anio > args.p_anio && x.estado === 'cerrado')) return regla('Reabre primero los meses posteriores.')
            reversarDeCierre('cierres_anuales', cierre.id)
            Object.assign(cierre, { estado: 'reabierto', reabierto_en: ahora() })
            return route.fulfill({ status: 204, headers: cors, body: '' })
          }
          if (fn === 'registrar_provision_renta') {
            const repetida = args.p_client_uuid && db.provisiones_renta.find((x) => x.client_uuid === args.p_client_uuid)
            if (repetida) return responder(repetida.id)
            const t = db.ajustes_tributarios[0]
            const fin = `${args.p_anio}-12-31`
            if (fin >= hoy()) return regla(`El año ${args.p_anio} todavía no termina.`)
            if (t.regimen_empresa !== 'ordinario') return regla('Esta provisión es para el régimen ordinario de renta. Define el régimen de la empresa en Contabilidad › Configuración › Impuestos.')
            if (t.tarifa_renta == null || !t.tarifa_renta_confirmada) return regla('Confirma primero la tarifa de renta en Contabilidad › Configuración › Impuestos.')
            if (!(args.p_base > 0)) return regla('Escribe la utilidad sobre la que se calcula el impuesto.')
            if (cierreVigente(args.p_anio)) return regla(`El año ${args.p_anio} ya está cerrado. Reábrelo para cambiar la provisión.`)
            if (db.provisiones_renta.some((x) => x.anio === args.p_anio && x.estado === 'vigente')) return regla(`Ya hay una provisión de renta para ${args.p_anio}. Anúlala para registrar otra.`)
            const valor = r2((args.p_base * t.tarifa_renta) / 100)
            const pr = { id: sigId('provisiones_renta'), anio: args.p_anio, base: r2(args.p_base), tarifa: t.tarifa_renta, valor, estado: 'vigente',
              client_uuid: args.p_client_uuid ?? null, creado_en: ahora() }
            db.provisiones_renta.push(pr)
            asientoDeCierre = true
            try {
              asentar('CI', fin, `Provisión de renta de ${args.p_anio}`, [
                { cuenta_id: cuentaDeRegla('provision_renta', 'total'), debito: valor },
                { cuenta_id: db.reglas_contables.find((r) => r.evento === 'provision_renta' && r.lado === 'credito').cuenta_id, credito: valor },
              ], { evento: 'provision_renta', origen_tabla: 'provisiones_renta', origen_id: pr.id })
            } finally {
              asientoDeCierre = false
            }
            return responder(pr.id)
          }
          if (fn === 'anular_provision_renta') {
            const pr = db.provisiones_renta.find((x) => x.id === args.p_id && x.estado === 'vigente')
            if (!pr) return regla('Esa provisión no existe o ya está anulada.')
            if (cierreVigente(pr.anio)) return regla(`El año ${pr.anio} ya está cerrado. Reábrelo para cambiar la provisión.`)
            reversarDeCierre('provisiones_renta', pr.id)
            pr.estado = 'anulada'
            return route.fulfill({ status: 204, headers: cors, body: '' })
          }
        } catch (e) {
          return regla(e.message)
        }
      }
      // --- Impuestos de venta e ICA (fase 6) ---
      if (fn === 'impuestos_por_producto') {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        const productos = [...db.productos].sort((a, b) => a.nombre.toLowerCase().localeCompare(b.nombre.toLowerCase())).map((p) => {
          const respuestas = []
          for (const canal of ['feria', 'pedido']) {
            for (const i of db.impuestos_venta) {
              const r = respuestaVigente(p.id, canal, i.id, null)
              if (r) respuestas.push({ canal, impuesto_id: i.id, aplica: r.aplica, desde: r.desde })
            }
          }
          const pendiente = p.activo && db.impuestos_venta.some((i) => i.activo && ['pedido', 'feria'].some((canal) => !respuestaVigente(p.id, canal, i.id, null)))
          return { id: p.id, nombre: p.nombre, activo: p.activo, respuestas, pendiente }
        })
        return responder({ hoy: hoy(), productos, pendientes: productos.filter((p) => p.pendiente).length,
          en_uso: [...new Set(db.producto_impuestos.filter((x) => x.aplica).map((x) => x.impuesto_id))] })
      }
      if (fn === 'informe_impuestos') {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        if (!args.p_desde || !args.p_hasta || args.p_hasta < args.p_desde) return regla('Elige un periodo válido.')
        return responder(informeImpuestos(args.p_desde, args.p_hasta))
      }
      const IMPUESTOS_VENTA = ['guardar_impuesto_venta', 'definir_impuesto_producto', 'guardar_ica_municipio', 'marcar_cuenta_ica']
      if (IMPUESTOS_VENTA.includes(fn)) {
        if (!puede('contabilidad')) return sinPermiso('No tienes permiso para cambiar la contabilidad.')
        const cuentaActiva = (id) => db.cuentas_contables.some((k) => k.id === id && k.activo && k.acepta_movimiento)
        if (fn === 'guardar_impuesto_venta') {
          const d = args.p_datos ?? {}
          const a = args.p_id == null ? null : db.impuestos_venta.find((x) => x.id === args.p_id)
          if (args.p_id != null && !a) return regla('Ese impuesto no existe.')
          const n = { nombre: (d.nombre ?? a?.nombre ?? '').trim(), tipo: d.tipo ?? a?.tipo ?? null, tarifa: d.tarifa ?? a?.tarifa ?? null, cuenta_id: d.cuenta_id ?? a?.cuenta_id ?? null,
            suma_a_base_iva: 'suma_a_base_iva' in d ? d.suma_a_base_iva : (a?.suma_a_base_iva ?? null), confirmado: d.confirmado ?? a?.confirmado ?? false, activo: d.activo ?? a?.activo ?? true }
          if (!n.nombre) return regla('Escribe el nombre del impuesto.')
          if (!['iva', 'otro'].includes(n.tipo)) return regla('Di si es IVA u otro impuesto.')
          if (!(n.tarifa > 0 && n.tarifa < 100)) return regla('Escribe la tarifa en porcentaje (por ejemplo 19).')
          if (!cuentaActiva(n.cuenta_id)) return regla('Elige una cuenta activa que reciba movimientos.')
          if (n.tipo === 'iva') n.suma_a_base_iva = null
          if (db.impuestos_venta.some((o) => o.cuenta_id === n.cuenta_id && o.tipo !== n.tipo && o.id !== a?.id)) return regla('Esa cuenta ya la usa un impuesto de otra clase. Elige otra cuenta.')
          if (a && db.producto_impuestos.some((x) => x.impuesto_id === a.id && x.aplica)
            && (n.tipo !== a.tipo || n.tarifa !== a.tarifa || n.cuenta_id !== a.cuenta_id || !n.confirmado || (a.suma_a_base_iva !== null && n.suma_a_base_iva !== a.suma_a_base_iva))) {
            return regla(`Hay productos que ya llevan «${a.nombre}»: su tarifa y su cuenta no se cambian. Crea otro impuesto con el dato nuevo y asígnalo desde la fecha en que cambia.`)
          }
          if (a && a.activo && !n.activo && db.productos.some((p) => ['pedido', 'feria'].some((canal) => respuestaVigente(p.id, canal, a.id, null)?.aplica))) {
            return regla(`Hay productos que todavía llevan «${a.nombre}». Responde «No» en cada uno desde la fecha en que deja de aplicar y después lo desactivas.`)
          }
          if (db.impuestos_venta.some((o) => o.id !== a?.id && o.nombre.toLowerCase() === n.nombre.toLowerCase())) return regla('Ya hay un impuesto con ese nombre.')
          if (a) Object.assign(a, n)
          else db.impuestos_venta.push({ id: sigId('impuestos_venta'), ...n })
          return responder(a?.id ?? db.impuestos_venta.at(-1).id)
        }
        if (fn === 'definir_impuesto_producto') {
          const i = db.impuestos_venta.find((x) => x.id === args.p_impuesto_id)
          const productos = [...new Set(args.p_producto_ids ?? [])]
          const canales = [...new Set(args.p_canales ?? [])]
          if (!i) return regla('Ese impuesto no existe.')
          if (args.p_aplica == null) return regla('Di si el producto lleva o no ese impuesto.')
          if (!args.p_desde) return regla('Escribe desde qué fecha.')
          if (!productos.length || productos.some((id) => !db.productos.some((p) => p.id === id))) return regla('Elige al menos un producto.')
          if (!canales.length || canales.some((c) => !['pedido', 'feria'].includes(c))) return regla('Di dónde aplica: en pedidos, en ferias o en los dos.')
          if (args.p_aplica && !(i.confirmado && i.activo)) return regla(`Antes de asignar «${i.nombre}» confirma su tarifa.`)
          const [anio, mes] = args.p_desde.split('-').map(Number)
          if (db.periodos_contables.some((x) => x.anio === anio && x.mes === mes && x.estado === 'cerrado')) return regla(`El mes de ${MESES[mes - 1]} de ${anio} está cerrado.`)
          const antes = JSON.stringify(db.producto_impuestos)
          const responde = (producto_id, canal, impuesto_id, aplica) => {
            const r = db.producto_impuestos.find((x) => x.producto_id === producto_id && x.canal === canal && x.impuesto_id === impuesto_id && x.desde === args.p_desde)
            if (r) r.aplica = aplica
            else db.producto_impuestos.push({ id: sigId('producto_impuestos'), producto_id, canal, impuesto_id, desde: args.p_desde, aplica, creado_por: cuentas[correoActual].id, creado_en: ahora() })
          }
          try {
            for (const p of productos) {
              for (const canal of canales) {
                // Un producto lleva un solo IVA: el nuevo reemplaza al que tenía desde esa fecha.
                if (args.p_aplica && i.tipo === 'iva') {
                  for (const o of impuestosDeProducto(p, canal, args.p_desde).filter((x) => x.tipo === 'iva' && x.id !== i.id)) responde(p, canal, o.id, false)
                }
                responde(p, canal, i.id, args.p_aplica)
                const fechas = [...new Set(db.producto_impuestos.filter((x) => x.producto_id === p && x.canal === canal && x.desde >= args.p_desde).map((x) => x.desde))]
                for (const f of fechas) liquidarVenta(0, impuestosDeProducto(p, canal, f))
              }
            }
          } catch (e) {
            db.producto_impuestos = JSON.parse(antes)
            return regla(e.message)
          }
          const ventas = !canales.includes('feria') ? 0 : db.comprobantes.filter((k) => k.origen_tabla === 'evento_ventas' && k.evento === 'venta_feria' && k.reversa_de === null
            && k.fecha >= args.p_desde && !db.comprobantes.some((r) => r.reversa_de === k.id)
            && productos.includes(db.presentaciones.find((pr) => pr.id === db.evento_ventas.find((v) => v.id === k.origen_id)?.presentacion_id)?.producto_id)).length
          return responder({ filas: productos.length * canales.length, ventas_ya_contabilizadas: ventas })
        }
        if (fn === 'guardar_ica_municipio') {
          const d = args.p_datos ?? {}
          const a = args.p_id == null ? null : db.ica_municipios.find((x) => x.id === args.p_id)
          if (args.p_id != null && !a) return regla('Ese municipio no existe.')
          const n = { municipio: (d.municipio ?? a?.municipio ?? '').trim(), departamento: (d.departamento ?? a?.departamento ?? '').trim(), base: d.base ?? a?.base ?? null,
            tarifa_por_mil: 'tarifa_por_mil' in d ? d.tarifa_por_mil : (a?.tarifa_por_mil ?? null), confirmado: d.confirmado ?? a?.confirmado ?? false, activo: d.activo ?? a?.activo ?? true,
            nota: 'nota' in d ? ((d.nota ?? '').trim() || null) : (a?.nota ?? null) }
          if (!n.municipio || !n.departamento) return regla('Escribe el municipio y el departamento.')
          if (!['ingresos', 'cero'].includes(n.base)) return regla('Di sobre qué se declara allí: los ingresos o sin base.')
          if (n.tarifa_por_mil != null && n.tarifa_por_mil < 0) return regla('La tarifa no puede ser negativa.')
          if (n.base === 'cero') n.tarifa_por_mil = null
          if (n.confirmado && n.base === 'ingresos' && n.tarifa_por_mil == null) return regla('Para confirmar escribe la tarifa por mil.')
          if (n.activo && n.base === 'ingresos' && db.ica_municipios.some((o) => o.id !== a?.id && o.activo && o.base === 'ingresos')) {
            return regla('Los ingresos ya se declaran en otro municipio. Solo uno puede llevarlos: cambia primero el otro.')
          }
          if (db.ica_municipios.some((o) => o.id !== a?.id && o.municipio === n.municipio && o.departamento === n.departamento)) return regla('Ese municipio ya está en la lista.')
          if (a) Object.assign(a, n)
          else db.ica_municipios.push({ id: sigId('ica_municipios'), ...n })
          return responder(a?.id ?? db.ica_municipios.at(-1).id)
        }
        const k = db.cuentas_contables.find((x) => x.id === args.p_cuenta_id && x.clase === 4 && x.acepta_movimiento)
        if (!k) return regla('Elige una cuenta de ingresos que reciba movimientos.')
        k.suma_ica = args.p_suma ?? null
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      const PARAMETROS = ['guardar_ajustes_tributarios', 'guardar_uvt', 'guardar_tarifa_retencion', 'asignar_concepto_retencion']
      if (PARAMETROS.includes(fn)) {
        if (!puede('contabilidad')) return sinPermiso('No tienes permiso para cambiar la contabilidad.')
        if (fn === 'guardar_ajustes_tributarios') {
          const d = args.p_datos ?? {}
          const a = db.ajustes_tributarios[0]
          Object.assign(a, { regimen_empresa: d.regimen_empresa ?? a.regimen_empresa, iva_descontable: d.iva_descontable ?? a.iva_descontable,
            rut_vigencia_meses: d.rut_vigencia_meses ?? a.rut_vigencia_meses, tope_efectivo_uvt: 'tope_efectivo_uvt' in d ? d.tope_efectivo_uvt : a.tope_efectivo_uvt,
            tarifa_renta: d.tarifa_renta ?? a.tarifa_renta, tarifa_renta_confirmada: d.tarifa_renta_confirmada ?? a.tarifa_renta_confirmada })
        }
        if (fn === 'guardar_uvt') {
          if (!(args.p_anio >= 2020 && args.p_anio <= 2100)) return regla('Escribe el año de la UVT.')
          if (!(args.p_valor > 0)) return regla('Escribe el valor de la UVT.')
          const u = db.uvt.find((x) => x.anio === args.p_anio)
          if (u) Object.assign(u, { valor: args.p_valor, confirmado: !!args.p_confirmado })
          else db.uvt.push({ anio: args.p_anio, valor: args.p_valor, confirmado: !!args.p_confirmado })
        }
        if (fn === 'guardar_tarifa_retencion') {
          if (!(args.p_tarifa > 0 && args.p_tarifa < 100)) return regla('Escribe la tarifa en porcentaje (por ejemplo 2,5).')
          if (args.p_base_min_uvt != null && args.p_base_min_uvt < 0) return regla('La base no puede ser negativa.')
          if (args.p_confirmado && args.p_base_min_uvt == null) return regla('Para confirmar la tarifa escribe desde cuántas UVT aplica (0 si aplica siempre).')
          if (!db.cuentas_contables.some((k) => k.id === args.p_cuenta_id && k.activo && k.acepta_movimiento)) return regla('Elige una cuenta activa que reciba movimientos.')
          const r = db.tarifas_retencion.find((x) => x.id === args.p_id)
          if (!r) return regla('La tarifa no existe.')
          Object.assign(r, { tarifa: args.p_tarifa, base_min_uvt: args.p_base_min_uvt ?? null, cuenta_id: args.p_cuenta_id, confirmado: !!args.p_confirmado })
        }
        if (fn === 'asignar_concepto_retencion') {
          if (args.p_concepto != null && !['compras', 'servicios', 'honorarios'].includes(args.p_concepto)) return regla('Ese tipo de retención no existe.')
          const k = db.categorias_finanzas.find((x) => x.id === args.p_categoria_id && x.tipo === 'gasto')
          if (!k) return regla('La categoría no existe.')
          k.concepto_retencion = args.p_concepto ?? null
        }
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (fn === 'crear_insumo_compra') {
        if (!puede('compras')) return sinPermiso('No tienes permiso para registrar compras.')
        const nombre = (args.p_nombre ?? '').trim()
        if (nombre.length < 2) return regla('Escribe el nombre.')
        if (!['ingrediente', 'empaque', 'otro'].includes(args.p_tipo)) return regla('Elige si es un ingrediente, un empaque u otra cosa.')
        if (!(args.p_unidad_base in FACTOR)) return regla('Elige en qué se mide.')
        let i = db.insumos.find((x) => x.nombre.trim().toLowerCase() === nombre.toLowerCase())
        if (!i) {
          i = { id: sigId('insumos'), nombre, tipo: args.p_tipo, unidad_base: args.p_unidad_base, stock_minimo: null, activo: true, nota: null, cuenta_inventario_id: null }
          db.insumos.push(i)
        }
        return responder(i.id)
      }
      // --- Fase 12: seguimiento, conteo completo y lista de arranque ----------------
      if (fn === 'seguimiento_dias') {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        const { p_desde: desde, p_hasta: hasta } = args
        if (!desde || !hasta || hasta < desde) return responder({ code: '22023', message: 'Revisa las fechas: la final no puede ser anterior a la inicial.' }, 400)
        const conteo = (filas, total = () => 0) => ({ n: filas.length, total: filas.reduce((s, f) => s + Number(total(f)), 0) })
        const dias = []
        for (let f = hasta; f >= desde; ) {
          const marca = db.seguimiento_dias.find((m) => m.fecha === f)
          const feria = db.evento_ventas.filter((v) => feDia(v.vendido_en ?? v.creado_en) === f)
          const grupos = new Set(feria.map((v) => v.grupo ?? `id${v.id}`))
          dias.push({
            fecha: f,
            ventas_pedidos: conteo(db.pedidos.filter((x) => entregado(x) && fechaVentaPedido(x) === f), (x) => x.total),
            ventas_feria: { n: grupos.size, total: feria.reduce((s, v) => s + Number(v.total), 0) },
            ingresos: conteo(db.movimientos_financieros.filter((m) => m.fecha === f && m.tipo === 'ingreso'), (m) => m.valor),
            gastos: conteo(db.movimientos_financieros.filter((m) => m.fecha === f && m.tipo === 'gasto'), (m) => m.valor),
            compras: conteo(db.compras.filter((c) => c.fecha === f && c.estado === 'registrada'), (c) => c.total),
            producciones: db.producciones.filter((x) => x.fecha === f && !x.anulada_en).length,
            mermas: db.movimientos_inventario.filter((m) => m.fecha === f && m.tipo === 'merma').length,
            conteos: db.movimientos_inventario.filter((m) => m.fecha === f && m.tipo === 'ajuste' && !m.produccion_id).length,
            arqueos: db.arqueos_caja.filter((a) => a.fecha === f).length,
            marca: marca ? { estado: marca.estado, nota: marca.nota, en: marca.marcado_en,
              por: Object.values(cuentas).find((u) => u.id === marca.marcado_por)?.perfil?.nombre || null } : null,
          })
          const d = new Date(`${f}T12:00:00Z`)
          d.setUTCDate(d.getUTCDate() - 1)
          f = d.toISOString().slice(0, 10)
        }
        return responder({ hoy: hoy(), inicio: db.ajustes_contables[0].fecha_inicio_contable, dias })
      }
      if (fn === 'marcar_dia') {
        if (perfilActual().rol !== 'admin') return sinPermiso('Solo la administración marca los días revisados.')
        if (!args.p_fecha || args.p_fecha > hoy()) return responder({ code: '22023', message: 'No se puede marcar un día que no ha llegado.' }, 400)
        db.seguimiento_dias = db.seguimiento_dias.filter((m) => m.fecha !== args.p_fecha)
        if (args.p_estado) {
          db.seguimiento_dias.push({ fecha: args.p_fecha, estado: args.p_estado, nota: args.p_nota?.trim() || null,
            marcado_por: cuentas[correoActual].id, marcado_en: new Date().toISOString() })
        }
        return responder(null)
      }
      if (fn === 'registrar_toma_fisica') {
        if (!puede('inventario')) return sinPermiso('No tienes permiso para contar el inventario.')
        const previa = args.p_client_uuid && db.tomas_fisicas.find((t) => t.client_uuid === args.p_client_uuid)
        if (previa) return responder({ toma_id: previa.id, ajustes: previa.ajustes, repetido: true })
        if (!args.p_fecha || args.p_fecha > hoy()) return responder({ code: '22023', message: 'La fecha del conteo no puede ser futura.' }, 400)
        const lineas = args.p_lineas ?? []
        if (lineas.length === 0) return responder({ code: '22023', message: 'Escribe lo que contaste de al menos un producto.' }, 400)
        if (lineas.some((l) => !(l.contado >= 0))) return responder({ code: '22023', message: 'Lo contado no puede ser negativo.' }, 400)
        const toma = { id: sigId('tomas_fisicas'), fecha: args.p_fecha, items_contados: lineas.length, ajustes: 0, client_uuid: args.p_client_uuid ?? null,
          creado_por: cuentas[correoActual].id, creado_en: new Date().toISOString() }
        db.tomas_fisicas.push(toma)
        for (const l of lineas) {
          const campo = l.insumo_id ? 'insumo_id' : 'presentacion_id'
          const cambio = Math.round((l.contado - existencia(campo, l[campo])) * 10000) / 10000
          if (cambio === 0) continue
          const m = movimiento({ tipo: 'ajuste', fecha: args.p_fecha, [campo]: l[campo], cantidad: cambio, motivo: 'Conteo físico completo', toma_id: toma.id,
            creado_por: cuentas[correoActual].id })
          if (m) toma.ajustes++
        }
        return responder({ toma_id: toma.id, ajustes: toma.ajustes, repetido: false })
      }
      if (fn === 'lista_arranque') {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        const fecha = args.p_fecha ?? hoy()
        const anio = Number(fecha.slice(0, 4))
        const menos3 = (() => { const d = new Date(`${fecha}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 3); return d.toISOString().slice(0, 10) })()
        const sinImpuesto = db.productos.filter((p) => p.activo !== false && ['pedido', 'feria'].some((canal) =>
          db.impuestos_venta.some((i) => i.activo !== false && !respuestaVigente(p.id, canal, i.id, null)))).length
        const reglas = db.reglas_contables.filter((r) => r.activo !== false && r.por_confirmar).length
        const cola = db.cola_contable.filter((q) => ['pendiente', 'error'].includes(q.estado)).length
        const items = [
          { clave: 'nit', manual: false, hecho: Boolean(db.ajustes_negocio[0].nit?.trim()) },
          { clave: 'marco', manual: false, hecho: db.ajustes_contables[0].marco_contable !== 'por_definir' },
          { clave: 'uvt', manual: false, anio, hecho: db.uvt.some((u) => u.anio === anio && u.confirmado) },
          { clave: 'renta', manual: false, hecho: Boolean(db.ajustes_tributarios[0].tarifa_renta_confirmada) },
          { clave: 'iva_descontable', manual: false, hecho: db.ajustes_tributarios[0].iva_descontable !== 'por_definir' },
          { clave: 'impuestos_productos', manual: false, faltan: sinImpuesto, hecho: sinImpuesto === 0 },
          { clave: 'reglas', manual: false, faltan: reglas, hecho: reglas === 0 },
          { clave: 'renglones', manual: false, faltan: 0, hecho: true },
          { clave: 'por_contabilizar', manual: false, faltan: cola, hecho: cola === 0 },
          { clave: 'conteo', manual: false, hecho: db.tomas_fisicas.some((t) => t.fecha >= menos3 && t.fecha <= fecha) },
          { clave: 'apertura', manual: false, hecho: db.aperturas.some((a) => a.fecha === fecha && db.apertura_socios.some((x) => x.apertura_id === a.id)) },
          ...['catalogo', 'regimen', 'usuarios'].map((clave) => {
            const m = db.arranque_marcas.find((x) => x.clave === clave)
            return { clave, manual: true, hecho: Boolean(m), en: m?.marcado_en ?? null }
          }),
        ]
        return responder({ fecha, estado: db.ajustes_contables[0].estado, items, faltan: items.filter((i) => !i.hecho).length,
          manuales: db.comprobantes.filter((k) => !k.origen_tabla && !k.reversa_de).length })
      }
      if (fn === 'marcar_arranque') {
        if (perfilActual().rol !== 'admin') return sinPermiso('Solo la administración marca la lista de arranque.')
        if (!['catalogo', 'regimen', 'usuarios'].includes(args.p_clave)) return responder({ code: '22023', message: 'Ese punto de la lista no se marca a mano.' }, 400)
        db.arranque_marcas = db.arranque_marcas.filter((m) => m.clave !== args.p_clave)
        if (args.p_hecho) db.arranque_marcas.push({ clave: args.p_clave, marcado_por: cuentas[correoActual].id, marcado_en: new Date().toISOString() })
        return responder(null)
      }
      if (fn === 'apertura') {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        const inicio = db.ajustes_contables[0].fecha_inicio_contable
        const fecha = args.p_fecha ?? (db.aperturas.filter((a) => a.fecha >= inicio).map((a) => a.fecha).sort().at(-1) ?? inicio)
        return responder(datosApertura(fecha))
      }
      if (fn === 'guardar_apertura') {
        if (!puede('contabilidad')) return sinPermiso('No tienes permiso para cambiar la contabilidad.')
        const aj = db.ajustes_contables[0]
        const previa = args.p_client_uuid && db.aperturas.find((a) => a.client_uuid === args.p_client_uuid)
        if (previa) return responder({ ...datosApertura(args.p_fecha), repetido: true })
        if (!args.p_fecha) return regla('Elige el día de apertura.')
        if (args.p_fecha < aj.fecha_inicio_contable) return regla('El día de apertura no puede ser anterior al inicio de la contabilidad.')
        if (aj.estado === 'oficial' && args.p_fecha !== aj.fecha_inicio_contable) return regla('Con la contabilidad oficial, la apertura es la del día de inicio.')
        const tes = args.p_tesoreria ?? []
        const socios = args.p_socios ?? []
        if (tes.some((t) => !(t.valor >= 0))) return regla('El dinero de cada caja o banco va en cero o más.')
        if (socios.length === 0) return regla('Elige a los socios y cuánto le toca a cada uno.')
        if (socios.some((x) => !db.terceros.find((t) => t.id === x.tercero_id)?.es_socio)) return regla('Uno de los elegidos no está registrado como socio.')
        const suma = Math.round(socios.reduce((t, x) => t + x.porcentaje, 0) * 10000) / 10000
        if (suma !== 100) return regla(`Los porcentajes de los socios suman ${suma} %; deben sumar 100 %.`)
        let a = db.aperturas.find((x) => x.fecha === args.p_fecha)
        if (!a) {
          a = { id: sigId('aperturas'), fecha: args.p_fecha, comprobante_id: null }
          db.aperturas.push(a)
        }
        Object.assign(a, { nota: args.p_nota?.trim() || null, client_uuid: args.p_client_uuid ?? null, actualizado_en: new Date().toISOString() })
        db.apertura_tesoreria = db.apertura_tesoreria.filter((x) => x.apertura_id !== a.id)
        tes.forEach((t) => db.apertura_tesoreria.push({ id: sigId('apertura_tesoreria'), apertura_id: a.id, cuenta_tesoreria_id: t.cuenta_tesoreria_id, valor: t.valor }))
        db.apertura_socios = db.apertura_socios.filter((x) => x.apertura_id !== a.id)
        socios.forEach((x, i) => db.apertura_socios.push({ id: sigId('apertura_socios'), apertura_id: a.id, tercero_id: x.tercero_id, porcentaje: x.porcentaje, orden: i + 1 }))
        if (a.fecha === aj.fecha_inicio_contable) contabilizarApertura(a)
        return responder({ ...datosApertura(a.fecha), repetido: false })
      }
      if (fn === 'descartar_factura_recibida') {
        if (!puede('compras')) return regla('No tienes permiso para registrar compras.')
        const r = db.facturas_recibidas.find((x) => x.id === args.p_id)
        if (!r) return regla('Esa factura ya no está en la bandeja.')
        if (r.estado === 'registrada') return regla('Esa factura ya se registró como compra. Si quieres deshacerla, anula la compra.')
        if (r.estado !== 'descartada') {
          Object.assign(r, { estado: 'descartada', descartada_en: new Date().toISOString(), descartada_por: cuentas[correoActual].id, motivo_descarte: args.p_motivo?.trim() || null })
        }
        return responder(null)
      }
      if (fn === 'registrar_compra') {
        if (!puede('compras')) return sinPermiso('No tienes permiso para registrar compras.')
        const previa = db.compras.find((c) => c.client_uuid === args.p_client_uuid)
        if (previa) return responder(resultadoCompra(previa, true))
        const d = args.p_datos
        const fecha = d.fecha ?? hoy()
        if (!db.terceros.some((t) => t.id === d.tercero_id && t.activo)) return regla('Elige a quién le compraste.')
        if (!d.lineas?.length) return regla('Agrega al menos una cosa comprada.')
        if (fecha > hoy()) return regla('La fecha no puede ser futura.')
        const [anio, mes] = fecha.split('-').map(Number)
        if (db.periodos_contables.some((x) => x.anio === anio && x.mes === mes && x.estado === 'cerrado')) {
          return regla(`El mes de ${MESES[mes - 1]} de ${anio} está cerrado en contabilidad. Usa una fecha de un mes abierto.`)
        }
        // La compra sale de una factura electrónica: nada de lo que manda la app se cree sin revisar.
        const cufe = d.cufe ? String(d.cufe).trim().toLowerCase() : null
        const proveedorCompra = db.terceros.find((t) => t.id === d.tercero_id)
        let xmlPath = null
        let dv = null
        if (cufe) {
          if (!/^[0-9a-f]{96}$/.test(cufe)) return regla('El código de la factura (CUFE) no es válido.')
          if ((d.tipo_soporte ?? 'otro') !== 'factura_electronica') return regla('Una compra cargada desde su archivo es una factura electrónica.')
          if (!d.numero_soporte?.trim()) return regla('Falta el número de la factura.')
          if (d.lineas.some((l) => l.iva == null)) return regla('Falta el IVA de cada renglón de la factura.')
          const suma = Math.round(d.lineas.reduce((t, l) => t + Number(l.valor), 0) * 100)
          if (Math.round(Number(d.total_factura) * 100) !== suma) return regla('Los valores no suman el total de la factura.')
          const otra = db.compras.find((c) => c.cufe === cufe && c.estado === 'registrada')
          if (otra) {
            const [a, m, dia] = otra.fecha.split('-')
            return regla(`Esta factura ya está registrada: compra del ${dia}/${m}/${a} a ${db.terceros.find((t) => t.id === otra.tercero_id)?.nombre}.`)
          }
          const doc = String(d.emisor?.numero_documento ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase()
          dv = /^[0-9]$/.test(String(d.emisor?.dv ?? '')) ? Number(d.emisor.dv) : null
          if (!doc) return regla('Falta quién expidió la factura.')
          const esDe = (t) => t.numero_documento != null && [doc, dv === null ? doc : `${doc}${dv}`].includes(String(t.numero_documento).toUpperCase())
          if (proveedorCompra.numero_documento == null) {
            const dueno = db.terceros.find((t) => t.id !== proveedorCompra.id && esDe(t))
            if (dueno) return regla(`El documento de esta factura es de otro proveedor que ya existe: «${dueno.nombre}». Elígelo a él.`)
          } else if (!esDe(proveedorCompra)) {
            return regla(`Esta factura la expidió otro (documento ${doc}), no «${proveedorCompra.nombre}». Elige el proveedor correcto.`)
          }
          xmlPath = `${cuentas[correoActual].id}/${cufe}.xml`
          if (!db.facturas.includes(xmlPath)) return regla('No se pudo guardar el archivo de la factura. Vuelve a intentarlo.')
        }
        const lineas = []
        for (const [k, l] of d.lineas.entries()) {
          if (!(l.valor > 0)) return regla(`Ítem ${k + 1}: escribe cuánto pagaste.`)
          if (l.destino === 'insumo') {
            const insumo = db.insumos.find((i) => i.id === l.insumo_id && i.activo && i.tipo !== 'proceso')
            if (!insumo) return regla(`Ítem ${k + 1}: elige qué compraste.`)
            if (!(l.cantidad > 0) || !(l.unidad in FACTOR)) return regla(`Ítem ${k + 1}: escribe cuánto compraste y en qué unidad.`)
            if (!insumo.unidad_base) insumo.unidad_base = l.unidad
            const base = convertir(l.cantidad, l.unidad, insumo.unidad_base)
            if (base === null) return regla(`«${insumo.nombre}» se lleva en ${insumo.unidad_base}; no se puede comprar en ${l.unidad}.`)
            lineas.push({ destino: 'insumo', insumo_id: insumo.id, categoria_id: null, descripcion: null, cantidad: l.cantidad, unidad: l.unidad, cantidad_base: base,
              valor: l.valor, costo_unitario: Math.round((l.valor / base) * 10000) / 10000, ivaFactura: l.iva, alias: l.alias })
          } else if (l.destino === 'activo') {
            const descripcion = (l.descripcion ?? '').replace(/\s+/g, ' ').trim()
            if (!descripcion) return regla('Escribe qué equipo compraste.')
            lineas.push({ destino: 'activo', insumo_id: null, categoria_id: null, descripcion, cantidad: null, unidad: null, cantidad_base: null,
              valor: l.valor, costo_unitario: null, ivaFactura: l.iva })
          } else {
            const cat = db.categorias_finanzas.find((c) => c.id === l.categoria_id && c.tipo === 'gasto' && c.activo && c.uso === 'libre')
            if (!cat) return regla(`Ítem ${k + 1}: elige en qué se gastó.`)
            lineas.push({ destino: 'gasto', insumo_id: null, categoria_id: cat.id, descripcion: l.descripcion?.trim() || null, cantidad: null, unidad: null,
              cantidad_base: null, valor: l.valor, costo_unitario: null, ivaFactura: l.iva, alias: l.alias })
          }
        }
        // La base calcula; del cliente solo se toma si la retención se descontó.
        let imp
        try {
          imp = calcularImpuestos({ ...d, fecha, pago: null })
        } catch (e) {
          return regla(e.message)
        }
        const descontada = d.retencion_descontada === true
        const total = lineas.reduce((t, l) => t + l.valor, 0)
        const c = { id: sigId('compras'), tercero_id: d.tercero_id, fecha, tipo_soporte: d.tipo_soporte ?? 'otro', numero_soporte: d.numero_soporte?.trim() || null,
          soporte_path: null, nota: d.nota?.trim() || null, total, estado: 'registrada', anulada_en: null,
          motivo_anulacion: null, client_uuid: args.p_client_uuid, creado_por: cuentas[correoActual].id, creado_en: ahora(),
          iva: imp.iva, iva_descontable: imp.iva_descontable, retenido: descontada ? imp.retencion : 0,
          avisos: [...imp.avisos, ...(imp.retencion > 0 && !descontada ? ['retencion_no_descontada'] : [])], avisos_resueltos: [], documento_soporte_numero: null,
          cufe, xml_path: xmlPath, adquirente_documento: cufe ? (d.adquirente?.numero_documento ?? null) : null,
          adquirente_nombre: cufe ? (d.adquirente?.nombre ?? null) : null }
        const pagar = d.pago ? (d.pago.toda ? c.total - c.retenido : d.pago.valor) : 0
        if (pagar > c.total - c.retenido) return regla('Pagaste más de lo que se le debe al proveedor. Revisa el valor.')
        db.compras.push(c)
        proveedorCompra.es_proveedor = true
        if (cufe) {
          // Disparador compras_marcar_factura_recibida: la factura sale de la bandeja.
          for (const r of db.facturas_recibidas) {
            if (r.cufe === cufe && (r.estado === 'por_confirmar' || (r.estado === 'rechazada' && ['ya_en_bandeja', 'otro_nit', 'consumidor_final'].includes(r.motivo)))) {
              Object.assign(r, { estado: 'registrada', compra_id: c.id, motivo: null })
            }
          }
          // Lo que la factura deja saber del proveedor, si no se sabía.
          if (proveedorCompra.numero_documento == null) {
            Object.assign(proveedorCompra, { tipo_documento: ['NIT', 'CC', 'CE', 'PAS'].includes(d.emisor.tipo_documento) ? d.emisor.tipo_documento : 'OTRO',
              numero_documento: String(d.emisor.numero_documento).replace(/[^0-9A-Za-z]/g, '').toUpperCase() })
          }
          proveedorCompra.digito_verificacion = proveedorCompra.digito_verificacion ?? dv
          proveedorCompra.facturador_electronico = proveedorCompra.facturador_electronico ?? true
          refrescarAvisosSoporte(proveedorCompra.id)
        }
        for (const r of imp.retenciones) db.compra_retenciones.push({ id: sigId('compra_retenciones'), compra_id: c.id, ...r, descontada })
        // El IVA de la factura se reparte en proporción; el último renglón lleva el resto.
        let ivaResto = c.iva
        lineas.forEach(({ ivaFactura, alias, ...l }, k) => {
          // Con la factura cargada, el IVA del renglón es el que trae; a mano, se reparte.
          const ivaLinea = imp.iva_exacto ? Number(ivaFactura ?? 0) : k === lineas.length - 1 ? ivaResto : Math.round((c.iva * l.valor) / total)
          ivaResto -= ivaLinea
          const fila = { id: sigId('compra_lineas'), compra_id: c.id, orden: k + 1, ...l, iva: ivaLinea, costo: l.valor - (c.iva_descontable ? ivaLinea : 0),
            movimiento_inventario_id: null }
          // Lo aprendido: qué es este ítem de la factura de este proveedor (se reemplaza al volver a emparejar).
          if (cufe && alias && /^[cd]:./.test(alias.clave ?? '') && l.destino !== 'activo' && (l.destino === 'gasto' || alias.contenido > 0)) {
            const sabido = { tercero_id: c.tercero_id, clave: alias.clave, codigo: alias.codigo ?? null, descripcion: alias.descripcion ?? alias.clave,
              unidad_factura: alias.unidad_factura ?? null, destino: l.destino, insumo_id: l.insumo_id, categoria_id: l.categoria_id,
              unidad: l.destino === 'insumo' ? l.unidad : null, contenido: l.destino === 'insumo' ? alias.contenido : null }
            const previo = db.proveedor_items.find((e) => e.tercero_id === c.tercero_id && e.clave === alias.clave)
            if (previo) Object.assign(previo, sabido)
            else db.proveedor_items.push({ id: sigId('proveedor_items'), ...sabido })
          }
          if (l.destino === 'insumo') {
            fila.movimiento_inventario_id = movimiento({ fecha, tipo: 'entrada', insumo_id: l.insumo_id, cantidad: l.cantidad_base, compra_id: c.id, motivo: `Compra #${c.id}` }).id
          }
          db.compra_lineas.push(fila)
          if (fila.movimiento_inventario_id) valorizar(db.movimientos_inventario.find((m) => m.id === fila.movimiento_inventario_id))
          if (l.destino === 'insumo') refrescarCostoReferencia(l.insumo_id)
          if (l.destino === 'activo') {
            db.activos_fijos.push({ id: sigId('activos_fijos'), descripcion: l.descripcion, fecha_compra: fecha, costo: fila.costo, cuenta_id: null,
              compra_linea_id: fila.id, estado: 'activo', vida_util_meses: null, uso: null, valor_residual: 0, inicio_depreciacion: null, depreciacion_inicial: 0 })
          }
        })
        encolarCompra(c)
        if (pagar > 0) {
          try {
            pagarCompra(c, pagar, d.pago.metodo_pago_id, d.pago.fecha ?? fecha, d.pago.nota, null)
          } catch (e) {
            return regla(e.message)
          }
        }
        return responder(resultadoCompra(c, false))
      }
      if (fn === 'registrar_pago_compra') {
        if (!puede('compras')) return sinPermiso('No tienes permiso para registrar pagos de compras.')
        const previo = args.p_client_uuid && db.compra_pagos.find((x) => x.client_uuid === args.p_client_uuid)
        const c = db.compras.find((x) => x.id === (previo ? previo.compra_id : args.p_compra_id))
        if (!c) return regla('Esa compra no existe.')
        if (previo) return responder(resultadoCompra(c, true))
        try {
          pagarCompra(c, args.p_valor, args.p_metodo_pago_id, args.p_fecha, args.p_nota, args.p_client_uuid)
        } catch (e) {
          return regla(e.message)
        }
        return responder(resultadoCompra(c, false))
      }
      if (fn === 'adjuntar_soporte_compra') {
        const yo = cuentas[correoActual].id
        const c = db.compras.find((x) => x.id === args.p_id)
        if (!puede('compras') || !c) return sinPermiso('No puedes cambiar el soporte de esa compra.')
        if (!args.p_path?.startsWith(`${yo}/`)) return regla('El soporte debe ser un archivo que subiste tú.')
        c.soporte_path = args.p_path
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (fn === 'anular_compra' || fn === 'anular_pago_compra') {
        if (!(perfilActual().rol === 'admin' || puede('contabilidad'))) return sinPermiso('Solo la administración o quien lleva la contabilidad puede anular.')
        const motivo = (args.p_motivo ?? '').trim()
        if (motivo.length < 3) return regla('Escribe por qué se anula.')
        const anularPago = (x) => {
          reversarOrigen('compra_pagos', x.id)
          Object.assign(x, { estado: 'anulado', anulado_en: ahora(), motivo_anulacion: motivo })
        }
        try {
          if (fn === 'anular_pago_compra') {
            const x = db.compra_pagos.find((k) => k.id === args.p_pago_id)
            if (!x) return regla('Ese pago no existe.')
            if (x.estado === 'registrado') anularPago(x)
            const suya = db.compras.find((c) => c.id === x.compra_id)
            // La marca de efectivo se quita si ya no queda otro pago por encima del tope.
            if (!db.compra_pagos.some((k) => k.compra_id === suya.id && k.estado === 'registrado' && k.sobre_tope_efectivo)) {
              suya.avisos = suya.avisos.filter((a) => a !== 'efectivo_sobre_tope')
            }
            return responder(resultadoCompra(suya, false))
          }
          const c = db.compras.find((x) => x.id === args.p_id)
          if (!c) return regla('Esa compra no existe.')
          if (c.estado === 'anulada') return responder({ compra_id: c.id, pagos_anulados: 0, quedaron_en_negativo: [], repetido: true })
          const pagos = db.compra_pagos.filter((x) => x.compra_id === c.id && x.estado === 'registrado')
          pagos.forEach(anularPago)
          reversarOrigen('compras', c.id)
          const negativos = []
          for (const l of db.compra_lineas.filter((x) => x.compra_id === c.id && x.destino === 'insumo')) {
            movimiento({ tipo: 'ajuste', insumo_id: l.insumo_id, cantidad: -l.cantidad_base, compra_id: c.id, motivo: `Compra #${c.id} anulada: ${motivo}` })
            if (existencia('insumo_id', l.insumo_id) < 0) negativos.push(db.insumos.find((i) => i.id === l.insumo_id).nombre)
          }
          for (const f of db.activos_fijos) if (db.compra_lineas.some((l) => l.id === f.compra_linea_id && l.compra_id === c.id)) f.estado = 'anulado'
          Object.assign(c, { estado: 'anulada', anulada_en: ahora(), motivo_anulacion: motivo })
          for (const l of db.compra_lineas.filter((x) => x.compra_id === c.id && x.destino === 'insumo')) refrescarCostoReferencia(l.insumo_id)
          return responder({ compra_id: c.id, pagos_anulados: pagos.length, quedaron_en_negativo: [...new Set(negativos)], repetido: false })
        } catch (e) {
          return regla(e.message)
        }
      }
      const CONTABLES = ['procesar_cola_contable', 'asignar_cuenta_contable', 'registrar_aporte_capital', 'registrar_nota_contable', 'reversar_comprobante',
        'cerrar_periodo', 'reabrir_periodo', 'importar_catalogo', 'reiniciar_contabilidad', 'fijar_tratamiento']
      if (CONTABLES.includes(fn)) {
        if (!puede('contabilidad')) return sinPermiso('No tienes permiso para cambiar la contabilidad.')
        // Una categoría que se reparte entre lo producido debe ir a una cuenta de costos de producción.
        const esDeProduccion = (cuentaId) => db.cuentas_contables.find((c) => c.id === cuentaId)?.codigo.startsWith('7') ?? false
        try {
          if (fn === 'procesar_cola_contable') return responder(procesarCola())
          if (fn === 'fijar_tratamiento') {
            if (!['gasto', 'costo_indirecto'].includes(args.p_tratamiento)) return regla('Elige si va como gasto o como costo de lo producido.')
            const k = db.categorias_finanzas.find((x) => x.id === args.p_categoria_id)
            if (!k) return regla('La categoría no existe.')
            if (k.tipo !== 'gasto') return regla('Solo las categorías de gasto se pueden llevar al costo de lo producido.')
            const tasa = args.p_tratamiento === 'gasto' ? null : (args.p_tasa ?? null)
            if (tasa !== null && tasa <= 0) return regla('La cifra por unidad producida debe ser mayor que cero.')
            if (args.p_tratamiento === 'costo_indirecto' && !esDeProduccion(k.cuenta_id)) {
              return regla(`Primero asígnale a «${k.nombre}» una cuenta de costos de producción (las que empiezan por 7).`)
            }
            Object.assign(k, { tratamiento: args.p_tratamiento, tasa_por_unidad: tasa })
            return responder({ id: k.id, tratamiento: k.tratamiento, tasa_por_unidad: tasa })
          }
          if (fn === 'asignar_cuenta_contable') {
            if (['inventario_insumos', 'inventario_empaques', 'inventario_productos'].includes(args.p_que)) {
              db.ajustes_contables[0][`cuenta_${args.p_que}_id`] = args.p_destino
              return responder(procesarCola())
            }
            if (args.p_que === 'activos') {
              db.ajustes_contables[0].cuenta_activos_id = args.p_destino
              return responder(procesarCola())
            }
            const [tabla, campo] = { categoria: ['categorias_finanzas', 'cuenta_id'], producto: ['productos', 'cuenta_ingreso_id'], producto_costo: ['productos', 'cuenta_costo_id'],
              metodo_pago: ['metodos_pago', 'cuenta_tesoreria_id'], insumo: ['insumos', 'cuenta_inventario_id'] }[args.p_que]
            const fila = db[tabla].find((x) => x.id === args.p_id)
            if (args.p_que === 'categoria' && fila.tratamiento === 'costo_indirecto' && !esDeProduccion(args.p_destino)) {
              return regla(`La categoría «${fila.nombre}» se reparte entre lo producido: su cuenta debe ser de costos de producción (las que empiezan por 7).`)
            }
            fila[campo] = args.p_destino
            return responder(procesarCola())
          }
          if (fn === 'registrar_aporte_capital') {
            const socio = db.terceros.find((t) => t.id === args.p_tercero_id)
            if (!socio) return regla('Elige el socio que hace el aporte.')
            socio.es_socio = true
            const caja = db.cuentas_tesoreria.find((t) => t.id === args.p_cuenta_tesoreria_id).cuenta_id
            return responder(asentar('RC', args.p_fecha, args.p_descripcion || `Aporte de capital de ${socio.nombre}`, [
              { cuenta_id: caja, debito: args.p_valor }, { cuenta_id: cuentaPorCodigo('310505').id, credito: args.p_valor, tercero_id: socio.id },
            ], { evento: 'aporte_capital', client_uuid: args.p_client_uuid }))
          }
          if (fn === 'registrar_nota_contable') {
            return responder(asentar(args.p_tipo, args.p_fecha, args.p_descripcion, args.p_lineas, { client_uuid: args.p_client_uuid }))
          }
          if (fn === 'reversar_comprobante') {
            const c = db.comprobantes.find((x) => x.id === args.p_comprobante_id)
            if (c.origen_tabla) return regla('Este comprobante salió de la operación. Corrige o borra el registro que lo originó y se reversa solo.')
            if (db.comprobantes.some((x) => x.reversa_de === c.id)) return regla('Ese comprobante ya fue reversado.')
            const lineas = db.comprobante_lineas.filter((l) => l.comprobante_id === c.id)
              .map((l) => ({ cuenta_id: l.cuenta_id, tercero_id: l.tercero_id, debito: l.credito, credito: l.debito }))
            return responder(asentar(c.tipo, hoy(), `Reversa de ${c.tipo}-${c.numero}: ${args.p_motivo}`, lineas, { reversa_de: c.id }))
          }
          if (fn === 'cerrar_periodo' || fn === 'reabrir_periodo') {
            const { p_anio: anio, p_mes: mes } = args
            let periodo = db.periodos_contables.find((x) => x.anio === anio && x.mes === mes)
            const antes = (x) => x.anio < anio || (x.anio === anio && x.mes < mes)
            if (fn === 'reabrir_periodo') {
              if (perfilActual().rol !== 'admin') return sinPermiso('Solo la administración puede reabrir un mes.')
              if (!periodo) return regla('Ese mes no tiene movimientos.')
              if (cierreVigente(anio)) return regla(`El año ${anio} ya está cerrado. Reabre primero el año.`)
              if (db.periodos_contables.some((x) => x.estado === 'cerrado' && !antes(x) && x !== periodo)) return regla('Reabre primero los meses posteriores.')
              Object.assign(periodo, { estado: 'abierto', cerrado_en: null })
              // La depreciación de ese mes se deshace: al volver a cerrar se calcula de nuevo.
              const dep = db.depreciaciones_mes.find((d) => d.anio === anio && d.mes === mes && d.estado === 'vigente')
              if (dep) {
                reversarOrigen('depreciaciones_mes', dep.id)
                dep.estado = 'reversada'
              }
            } else {
              // Un mes sin movimientos se cierra solo si tiene depreciación que registrar.
              if (!periodo && calcularDepreciacion(anio, mes).length === 0) return regla('Ese mes no tiene movimientos.')
              if (periodo?.estado === 'cerrado') return route.fulfill({ status: 204, headers: cors, body: '' })
              if (pendientesDeCola() > 0) return regla('Hay registros por contabilizar. Resuélvelos antes de cerrar el mes.')
              if (db.periodos_contables.some((x) => x.estado === 'abierto' && antes(x))) return regla('Cierra primero los meses anteriores.')
              const revFe = revisionCierre(anio, mes)
              if (revFe.ventas_sin_factura > 0) return regla('Hay ventas de este mes sin su factura. Resuélvelas antes de cerrar el mes.')
              if (revFe.facturas_sin_venta > 0) return regla('Hay documentos electrónicos sin su venta o su compra. Anúlalos antes de cerrar el mes.')
              depreciarMes(anio, mes)
              periodo = db.periodos_contables.find((x) => x.anio === anio && x.mes === mes)
              Object.assign(periodo, { estado: 'cerrado', cerrado_en: ahora() })
            }
            return route.fulfill({ status: 204, headers: cors, body: '' })
          }
          if (fn === 'importar_catalogo') {
            const r = { creadas: 0, actualizadas: 0, desactivadas: 0 }
            for (const c of args.p_cuentas) {
              const existente = cuentaPorCodigo(c.codigo)
              if (existente) { Object.assign(existente, { nombre: c.nombre, activo: true }); r.actualizadas++; continue }
              const clase = Number(c.codigo[0])
              db.cuentas_contables.push({ id: sigId('cuentas_contables'), codigo: c.codigo, nombre: c.nombre, clase,
                naturaleza: c.naturaleza ?? ([2, 3, 4].includes(clase) ? 'credito' : 'debito'), exige_tercero: !!c.exige_tercero, activo: true,
                acepta_movimiento: true, cuenta_padre_id: cuentaPorCodigo(String(clase))?.id ?? null })
              r.creadas++
            }
            return responder(r)
          }
          if (fn === 'reiniciar_contabilidad') {
            if (perfilActual().rol !== 'admin') return sinPermiso('Solo la administración puede reiniciar la contabilidad.')
            if (db.ajustes_contables[0].estado === 'oficial') return regla('La contabilidad ya es oficial; no se puede reiniciar.')
            Object.assign(db, { comprobantes: [], comprobante_lineas: [], cola_contable: [], periodos_contables: [],
              depreciaciones_mes: [], depreciacion_activos: [], cierres_anuales: [], provisiones_renta: [],
              extractos_bancarios: [], extracto_lineas: [], extracto_clasificaciones: [], conciliacion_partidas: [] })
            db.tipos_comprobante.forEach((t) => { t.ultimo_numero = 0 })
            Object.assign(db.ajustes_contables[0], { fecha_inicio_contable: args.p_fecha, estado: args.p_oficial ? 'oficial' : 'practica' })
            reconstruirCapas()
            db.aperturas.forEach((a) => { a.comprobante_id = null })
            const apertura = db.aperturas.find((a) => a.fecha === args.p_fecha)
            if (apertura) contabilizarApertura(apertura)
            // Igual que privado.hechos_contables: todo lo operativo, en orden de fecha.
            ;[
              ...db.movimientos_financieros.map((m) => [m.fecha, 0, m.id, () => encolar(m)]),
              ...db.evento_ventas.map((v) => [fechaBogota(v.vendido_en), 1, v.id, () => encolarVenta(v)]),
              ...db.traslados_tesoreria.map((t) => [t.fecha, 2, t.id, () => encolarTraslado(t)]),
              ...db.arqueos_caja.map((a) => [a.fecha, 3, a.id, () => encolarArqueo(a)]),
              ...db.compras.filter((c) => c.estado === 'registrada').map((c) => [c.fecha, -2, c.id, () => encolarCompra(c)]),
              ...db.compra_pagos.filter((x) => x.estado === 'registrado').map((x) => [x.fecha, -1, x.id, () => encolarPagoCompra(x)]),
              // El inventario va después de la compra del mismo día: primero entra, después sale.
              ...db.producciones.filter((o) => !o.anulada_en).map((o) => [o.fecha, 4, o.id, () => encolarInventario('produccion', 'producciones', o.id, `Producción #${o.id}`, o.fecha)]),
              ...db.movimientos_inventario.filter((m) => eventoDeMovimiento(m) && !m.produccion_id).map((m) =>
                [m.fecha, 5, m.id, () => encolarInventario(eventoDeMovimiento(m), 'movimientos_inventario', m.id, m.motivo ?? 'Movimiento de inventario', m.fecha)]),
              ...db.inventario_regularizaciones.filter((r) => r.costo_real !== r.costo_estimado).map((r) =>
                [r.fecha, 5, r.id, () => encolarInventario('ajuste_costo_inventario', 'inventario_regularizaciones', r.id, 'Ajuste de costo de inventario', r.fecha)]),
            ].sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1] || a[2] - b[2]).forEach((h) => h[3]())
            return responder({ contabilizados: db.cola_contable.filter((i) => i.estado === 'contabilizado').length,
              con_error: db.cola_contable.filter((i) => i.estado === 'error').length, apertura: apertura ? apertura.comprobante_id != null : null })
          }
        } catch (e) {
          return regla(e.message)
        }
      }
      return responder({ message: `RPC no simulada: ${fn}` }, 404)
    }

    // --- Tablas ---------------------------------------------------------
    const tabla = url.pathname.replace('/rest/v1/', '')
    const VISTAS = ['perfiles', 'existencias_productos', 'existencias_insumos']
    if (tabla === 'perfiles' && req.method() === 'PATCH') {
      if (perfilActual().rol !== 'admin') return route.fulfill({ status: 204, headers: cors, body: '' })
      const id = url.searchParams.get('id')?.replace('eq.', '')
      const entrada = Object.entries(cuentas).find(([, u]) => u.id === id)
      const cuerpoPerfil = req.postDataJSON()
      escrituras.push({ metodo: 'PATCH', tabla: 'perfiles', params: { id }, cuerpo: cuerpoPerfil })
      if (entrada) Object.assign(entrada[1].perfil, cuerpoPerfil)
      return route.fulfill({ status: 204, headers: cors, body: '' })
    }
    if (!(tabla in db) && !VISTAS.includes(tabla)) return responder({ message: `Tabla no simulada: ${tabla}` }, 404)
    const metodo = req.method()

    if (metodo === 'HEAD' || metodo === 'GET') {
      const filas = leer(tabla, params)
      if (metodo === 'HEAD') return route.fulfill({ status: 200, headers: { ...cors, 'content-range': `*/${filas.length}` }, body: '' })
      return responder(objeto ? (filas[0] ?? null) : filas)
    }

    const cuerpo = metodo === 'DELETE' ? null : req.postDataJSON()
    escrituras.push({ metodo, tabla, params: Object.fromEntries(params), cuerpo })
    const LIBROS = ['comprobantes', 'comprobante_lineas', 'cola_contable', 'periodos_contables', 'tipos_comprobante', 'eventos_contables',
      'traslados_tesoreria', 'arqueos_caja', 'extractos_bancarios', 'extracto_lineas', 'extracto_clasificaciones', 'conciliacion_partidas']
    if (['facturas_recibidas', 'seguimiento_dias', 'tomas_fisicas', 'arranque_marcas', 'aperturas', 'apertura_tesoreria', 'apertura_socios'].includes(tabla)) {
      return responder({ code: '42501', message: `permission denied for table ${tabla}` }, 403)
    }
    const CONFIG_CONTABLE = ['cuentas_contables', 'reglas_contables', 'cuentas_tesoreria', 'ajustes_contables', 'terceros']
    if (perfilActual().rol === 'contador' || LIBROS.includes(tabla) || (CONFIG_CONTABLE.includes(tabla) && !puede('contabilidad'))) {
      return responder({ code: '42501', message: `permission denied for table ${tabla}` }, 403)
    }
    // Igual que el índice único y validar_cuenta_tesoreria: cada caja o banco con su propia cuenta.
    if (tabla === 'cuentas_tesoreria' && metodo !== 'DELETE' && cuerpo.cuenta_id != null) {
      const propias = metodo === 'PATCH' ? filtrar(db.cuentas_tesoreria, params) : []
      if (db.cuentas_tesoreria.some((t) => t.cuenta_id === cuerpo.cuenta_id && !propias.includes(t))) {
        return responder({ code: 'P0001', message: 'Esa cuenta contable ya la usa otra caja o banco. Cada uno necesita su propia cuenta.' }, 400)
      }
      if (propias.some((t) => t.cuenta_id !== cuerpo.cuenta_id && db.extractos_bancarios.some((e) => e.cuenta_tesoreria_id === t.id))) {
        return responder({ code: 'P0001', message: 'Esta cuenta ya tiene extractos conciliados contra su cuenta contable; no se puede cambiar.' }, 400)
      }
    }
    // Igual que validar_cierre_evento y zz_deshacer_arqueo.
    if (tabla === 'eventos' && metodo === 'PATCH' && cuerpo.estado) {
      for (const ev of filtrar(db.eventos, params)) {
        const conteo = db.arqueos_caja.some((a) => a.evento_id === ev.id)
        if (cuerpo.estado === 'cerrado' && ev.estado !== 'cerrado' && !conteo && efectivoEvento(ev.id).hubo) {
          return responder({ code: 'P0001', message: 'Esta feria tuvo efectivo. Cuenta la plata para poder cerrarla.' }, 400)
        }
        if (cuerpo.estado !== 'cerrado' && ev.estado === 'cerrado') {
          try {
            borrarArqueoDeEvento(ev.id)
          } catch {
            return responder({ code: 'P0001', message: 'No se puede reabrir la feria: su conteo de efectivo ya está en un mes cerrado en contabilidad.' }, 400)
          }
        }
      }
    }
    if (tabla === 'evento_ventas') {
      if (metodo === 'DELETE') {
        if (perfilActual().rol !== 'admin') return route.fulfill({ status: 204, headers: cors, body: '' })
        const borrar = filtrar(db.evento_ventas, params)
        for (const v of borrar) {
          movimiento({ tipo: 'ajuste', presentacion_id: v.presentacion_id, cantidad: v.cantidad, evento_id: v.evento_id, evento_venta_id: v.id, motivo: `Venta anulada en evento #${v.evento_id}: se devuelve al inventario` })
          try { reversarOrigen('evento_ventas', v.id) } catch { /* mes cerrado: en la base queda por contabilizar */ }
        }
        db.evento_ventas = db.evento_ventas.filter((v) => !borrar.includes(v))
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (!puede('ferias')) return responder({ code: '42501', message: 'new row violates row-level security policy' }, 403)
      if (db.evento_ventas.some((v) => v.client_uuid === cuerpo.client_uuid)) return responder({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409)
      const ev = db.eventos.find((e) => e.id === cuerpo.evento_id)
      if (ev?.estado === 'cerrado') return responder({ code: 'P0001', message: 'El evento ya está cerrado; esta venta no se puede registrar.' }, 400)
      const lista = db.evento_productos.find((x) => x.evento_id === cuerpo.evento_id && x.presentacion_id === cuerpo.presentacion_id)
      const nombre = db.productos.find((x) => x.id === db.presentaciones.find((pr) => pr.id === cuerpo.presentacion_id)?.producto_id)?.nombre
      const descuento = cuerpo.descuento ?? 0
      if (descuento < 0 || descuento > cuerpo.cantidad * cuerpo.precio_unitario) {
        return responder({ code: '23514', message: 'new row violates check constraint "evento_ventas_descuento_check"' }, 400)
      }
      if (perfilActual().rol !== 'admin') {
        if (descuento !== 0) return responder({ code: 'P0001', message: 'Solo la administración puede dar descuentos en una feria.' }, 400)
        if (!lista) return responder({ code: 'P0001', message: `${nombre} no está en la lista de precios de este evento.` }, 400)
        if (lista.precio_unitario !== cuerpo.precio_unitario) {
          return responder({ code: 'P0001', message: `El precio de ${nombre} en el evento cambió (ahora $${lista.precio_unitario.toLocaleString('es-CO')}); revisa esta venta.` }, 400)
        }
      }
      const v = { id: sigId('evento_ventas'), ...cuerpo, descuento, total: cuerpo.cantidad * cuerpo.precio_unitario - descuento, creado_por: cuentas[correoActual].id }
      db.evento_ventas.push(v)
      encolarVenta(v)
      movimiento({ tipo: 'venta', presentacion_id: v.presentacion_id, cantidad: -v.cantidad, evento_id: v.evento_id, evento_venta_id: v.id, motivo: `Venta en evento #${v.evento_id}` })
      return route.fulfill({ status: 201, headers: cors, body: '' })
    }
    if (tabla === 'evento_productos') {
      if (perfilActual().rol !== 'admin') return responder({ code: '42501', message: 'new row violates row-level security policy' }, 403)
      if (metodo === 'DELETE') {
        const quitar = filtrar(db.evento_productos, params)
        db.evento_productos = db.evento_productos.filter((x) => !quitar.includes(x))
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      for (const fila of Array.isArray(cuerpo) ? cuerpo : [cuerpo]) {
        const existente = db.evento_productos.find((x) => x.evento_id === fila.evento_id && x.presentacion_id === fila.presentacion_id)
        if (existente) Object.assign(existente, fila)
        else db.evento_productos.push(fila)
      }
      return route.fulfill({ status: 201, headers: cors, body: '' })
    }
    if (tabla === 'movimientos_financieros') {
      const yo = cuentas[correoActual].id
      const validar = (f) => {
        const cat = db.categorias_finanzas.find((c) => c.id === f.categoria_id)
        if (cat && cat.tipo !== f.tipo) return 'Esa categoría no corresponde al tipo.'
        if (cat?.uso === 'venta_feria') return 'Las ventas de ferias se registran desde la feria y ya se suman solas; no las anotes aquí.'
        if (cat?.uso === 'compra' && f.tipo === 'gasto' && !f.evento_id) return 'Los insumos y empaques se registran en Compras, para que entren al inventario.'
        if (cat?.uso === 'cobro_pedido' && !f.pedido_id) return 'Elige el pedido que te están pagando. Si la venta no tiene pedido, créalo primero en Pedidos.'
        return null
      }
      if (metodo === 'POST') {
        if (!(puede('finanzas') || (cuerpo.evento_id && puede('ferias')))) return responder({ code: '42501', message: 'new row violates row-level security policy' }, 403)
        if (cuerpo.client_uuid && db.movimientos_financieros.some((m) => m.client_uuid === cuerpo.client_uuid)) {
          return responder({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409)
        }
        const nuevo = { id: sigId('movimientos_financieros'), comprobante_path: null, pedido_id: null, evento_id: null, ...cuerpo, creado_por: yo, creado_en: ahora() }
        const error = validar(nuevo)
        if (error) return responder({ code: 'P0001', message: error }, 400)
        db.movimientos_financieros.push(nuevo)
        encolar(nuevo)
        return representar ? responder(objeto ? nuevo : [nuevo], 201) : route.fulfill({ status: 201, headers: cors, body: '' })
      }
      const filas = filtrar(db.movimientos_financieros, params).filter((m) => perfilActual().rol === 'admin' || m.creado_por === yo)
      // Igual que privado.exigir_periodo_abierto: lo ya conciliado y cerrado no se corrige ni se borra.
      try {
        filas.forEach((f) => exigirSinConciliar('movimientos_financieros', f.id))
      } catch (e) {
        return responder({ code: 'P0001', message: e.message }, 400)
      }
      if (metodo === 'PATCH') {
        for (const f of filas) {
          if (cuerpo.comprobante_path && cuerpo.comprobante_path !== f.comprobante_path && !cuerpo.comprobante_path.startsWith(`${yo}/`)) {
            return responder({ code: 'P0001', message: 'El comprobante debe ser un archivo que subiste tú.' }, 400)
          }
          const { creado_por, creado_en, ...resto } = cuerpo
          Object.assign(f, resto)
        }
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
      if (metodo === 'DELETE') {
        if (perfilActual().rol !== 'admin') return route.fulfill({ status: 204, headers: cors, body: '' })
        db.movimientos_financieros = db.movimientos_financieros.filter((m) => !filas.includes(m))
        return route.fulfill({ status: 204, headers: cors, body: '' })
      }
    }
    if (tabla === 'movimientos_inventario' && metodo === 'POST') {
      // La entrada suelta es solo de la administración: lo comprado entra por Compras.
      const tipoOk = cuerpo.tipo === 'entrada' ? perfilActual().rol === 'admin' : (puede('inventario') && ['ajuste', 'merma'].includes(cuerpo.tipo))
      if (!tipoOk) return responder({ code: '42501', message: 'new row violates row-level security policy' }, 403)
      if (cuerpo.client_uuid && db.movimientos_inventario.some((m) => m.client_uuid === cuerpo.client_uuid)) {
        return responder({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409)
      }
      const insumo = cuerpo.insumo_id ? db.insumos.find((i) => i.id === cuerpo.insumo_id) : null
      if (insumo && !insumo.unidad_base) return responder({ code: 'P0001', message: `Define la unidad de "${insumo.nombre}" antes de registrar movimientos.` }, 400)
      if (cuerpo.clase_merma != null && (cuerpo.tipo !== 'merma' || !['normal', 'accidente'].includes(cuerpo.clase_merma))) {
        return responder({ code: '23514', message: 'new row violates check constraint "movimientos_inventario_clase_merma_check"' }, 400)
      }
      movimiento(cuerpo)
      return route.fulfill({ status: 201, headers: cors, body: '' })
    }
    if (tabla === 'pedido_lineas') {
      const afectadas = metodo === 'POST' ? [cuerpo] : filtrar(db.pedido_lineas, params)
      if (afectadas.some((l) => pedidoCerrado(l.pedido_id))) {
        return responder({ code: 'P0001', message: 'Este pedido ya está cerrado (entregado o cancelado); sus productos no se pueden cambiar.' }, 400)
      }
      if (metodo === 'DELETE') {
        db.pedido_lineas = db.pedido_lineas.filter((l) => !afectadas.includes(l))
      } else if (metodo === 'PATCH') {
        for (const l of afectadas) { Object.assign(l, cuerpo); fijarPrecio(l) }
      } else {
        const l = { id: sigId('pedido_lineas'), ...cuerpo }
        fijarPrecio(l)
        db.pedido_lineas.push(l)
        afectadas[0] = l
      }
      afectadas.forEach((l) => recalcular(l.pedido_id))
      return route.fulfill({ status: metodo === 'POST' ? 201 : 204, headers: cors, body: '' })
    }
    if (metodo === 'PATCH') {
      const filas = filtrar(db[tabla], params)
      if (tabla === 'pedidos' && 'descuento_tipo' in cuerpo && filas.some((f) => pedidoCerrado(f.id))) {
        return responder({ code: 'P0001', message: 'Este pedido ya está cerrado (entregado o cancelado); su descuento no se puede cambiar.' }, 400)
      }
      for (const f of filas) Object.assign(f, cuerpo)
      if (tabla === 'pedidos' && 'descuento_tipo' in cuerpo) filas.forEach((f) => recalcular(f.id))
      return representar ? responder(objeto ? filas[0] : filas) : route.fulfill({ status: 204, headers: cors, body: '' })
    }
    if (metodo === 'DELETE') {
      const borrar = new Set(filtrar(db[tabla], params))
      db[tabla] = db[tabla].filter((f) => !borrar.has(f))
      return route.fulfill({ status: 204, headers: cors, body: '' })
    }
    if (metodo === 'POST') {
      const nuevas = (Array.isArray(cuerpo) ? cuerpo : [cuerpo]).map((fila) => {
        const conflicto = url.searchParams.get('on_conflict')
        const existente = conflicto && db[tabla].find((f) => f[conflicto] === fila[conflicto])
        if (existente) return Object.assign(existente, fila)
        const nueva = { id: Math.max(0, ...db[tabla].map((f) => f.id ?? 0)) + 1, creado_en: new Date().toISOString(), actualizado_en: new Date().toISOString(), ...fila }
        db[tabla].push(nueva)
        return nueva
      })
      return representar ? responder(objeto ? nuevas[0] : nuevas, 201) : route.fulfill({ status: 201, headers: cors, body: '' })
    }
    return responder({ message: `Método no simulado ${metodo}` }, 405)
  })

  return { escrituras, db, control }
}
