// Supabase simulado para pruebas de interfaz: Auth mínimo y un PostgREST en
// memoria con los datos iniciales del negocio. Las reglas de acceso reales se
// prueban aparte en Postgres (npm run test:db); aquí solo se imita lo necesario
// para que cada rol vea lo que vería.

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
  ['140505', 'Materias primas', 'debito'], ['145505', 'Empaques y materiales', 'debito'],
  ['220505', 'Proveedores nacionales', 'credito', true],
  ['310505', 'Capital suscrito y pagado', 'credito', true],
  ['412001', 'Venta de helados envueltos', 'credito'], ['412002', 'Venta de quesadillos', 'credito'], ['429505', 'Ingresos diversos', 'credito'],
  ['513595', 'Otros servicios', 'debito'], ['519595', 'Gastos diversos', 'debito'], ['523550', 'Transporte, fletes y domicilios', 'debito'],
  ['523595', 'Ferias y eventos (stand, inscripción)', 'debito'], ['740505', 'Servicios de terceros (procesos delegados)', 'debito'],
  ['539595', 'Faltantes de caja e inventario', 'debito'],
  ['152005', 'Maquinaria y equipo', 'debito'], ['236515', 'Retención en la fuente por honorarios', 'credito', true],
  ['236525', 'Retención en la fuente por servicios', 'credito', true], ['236540', 'Retención en la fuente por compras', 'credito', true],
  ['240810', 'IVA descontable', 'debito'], ['531520', 'Impuestos asumidos', 'debito'],
]
// Lo que la operadora responde del proveedor; nulo = no se sabe.
const SIN_DATOS_TRIBUTARIOS = { tipo_persona: null, regimen: null, declarante: null, responsable_iva: null, facturador_electronico: null, rut_path: null, rut_fecha: null }
const AVISOS_SOPORTE = ['falta_rut', 'pendiente_documento_soporte', 'datos_proveedor_pendientes']
const AVISOS_PENDIENTES = [...AVISOS_SOPORTE, 'retencion_por_revisar', 'falta_uvt']
const CUENTA_DE_CATEGORIA = {
  'Otros ingresos': '429505', Insumos: '140505', Empaques: '145505', 'Procesos delegados (cucuruchos, envoltura)': '740505',
  'Ferias y eventos (stand, inscripción)': '523595', 'Transporte y domicilios': '523550', Servicios: '513595', 'Otros gastos': '519595',
}
const USO_DE_CATEGORIA = { 'Ventas a mayoristas': 'cobro_pedido', 'Ventas en ferias y eventos': 'venta_feria', Insumos: 'compra', Empaques: 'compra' }

/** Datos iniciales: los mismos de supabase/migrations/…_datos_iniciales.sql */
function datosIniciales() {
  const cuentas_contables = CUENTAS.map(([codigo, nombre, naturaleza, exige_tercero = false], i) => ({
    id: i + 1, codigo, nombre, clase: Number(codigo[0]), naturaleza, exige_tercero, activo: true,
    acepta_movimiento: codigo.length > 1, cuenta_padre_id: codigo.length > 1 ? Number(codigo[0]) : null,
  }))
  const idCuenta = (codigo) => cuentas_contables.find((c) => c.codigo === codigo)?.id ?? null
  const regla = (id, evento, orden, lado, origen_cuenta, codigo = null, con_tercero = false, importe = 'total') => ({
    id, evento, orden, lado, origen_cuenta, cuenta_id: idCuenta(codigo), importe, con_tercero, activo: true,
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
      { id: 1, nombre: 'Envuelto', descripcion: 'Envuelto de helado de arequipe.', activo: true, cuenta_ingreso_id: idCuenta('412001') },
      { id: 2, nombre: 'Quesadillo', descripcion: 'Paleta de quesadillo. Costos aproximados.', activo: true, cuenta_ingreso_id: idCuenta('412002') },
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
    movimientos_financieros: [],
    eventos: [],
    evento_productos: [],
    evento_ventas: [],
    bitacora: [],
    ajustes_negocio: [{ id: 1, nombre: 'Monet', nit: null, telefono: null, correo: null, ciudad: null, nota_costos: 'La dueña prepara la mezcla; su mano de obra no está incluida en los costos.' }],
    categorias_finanzas: [
      ['Ventas a mayoristas', 'ingreso'], ['Ventas en ferias y eventos', 'ingreso'], ['Otros ingresos', 'ingreso'],
      ['Insumos', 'gasto'], ['Empaques', 'gasto'], ['Procesos delegados (cucuruchos, envoltura)', 'gasto'],
      ['Ferias y eventos (stand, inscripción)', 'gasto'], ['Transporte y domicilios', 'gasto'], ['Servicios', 'gasto'], ['Otros gastos', 'gasto'],
    ].map(([nombre, tipo], i) => ({ id: i + 1, nombre, tipo, activo: true, uso: USO_DE_CATEGORIA[nombre] ?? 'libre', cuenta_id: idCuenta(CUENTA_DE_CATEGORIA[nombre]),
      concepto_retencion: nombre.startsWith('Procesos delegados') ? 'servicios' : null })),
    metodos_pago: ['Efectivo', 'Nequi', 'Daviplata', 'Transferencia', 'Tarjeta', 'Otro'].map((nombre, i) => ({
      id: i + 1, nombre, orden: (i + 1) * 10, activo: true, cuenta_tesoreria_id: nombre === 'Efectivo' ? 1 : nombre === 'Otro' ? null : 2,
    })),
    // --- Contabilidad (fase 1) ---
    cuentas_contables,
    terceros: ['Restaurante Pargo Rojo', 'Café Amada Mía', 'Los Arrayanes', 'Jerónimo'].map((nombre, i) => ({
      id: i + 1, cliente_id: i + 1, nombre, tipo_documento: null, numero_documento: null, digito_verificacion: null, direccion: null, municipio: null,
      telefono: null, correo: null, es_cliente: true, es_proveedor: false, es_socio: false, es_empleado: false, notas: null, activo: true,
      ...SIN_DATOS_TRIBUTARIOS,
    })),
    cuentas_tesoreria: [
      { id: 1, nombre: 'Caja menor (efectivo)', tipo: 'caja', cuenta_id: idCuenta('110505'), orden: 10, activo: true },
      { id: 2, nombre: 'Banco', tipo: 'banco', cuenta_id: idCuenta('111005'), orden: 20, activo: true },
    ],
    ajustes_contables: [{ id: 1, estado: 'practica', fecha_inicio_contable: '2026-01-01', cuenta_tesoreria_defecto_id: 1, dias_max_efectivo: 3, fondo_caja: 0,
      cuenta_inventario_insumos_id: idCuenta('140505'), cuenta_inventario_empaques_id: idCuenta('145505'), cuenta_activos_id: idCuenta('152005') }],
    periodos_contables: [],
    tipos_comprobante: ['AP', 'VE', 'RC', 'CE', 'NC', 'TR', 'AJ', 'CO'].map((codigo) => ({ codigo, ultimo_numero: 0 })),
    eventos_contables: [
      ['gasto', 'Gasto', 'Un gasto registrado en Finanzas.', 'CE'], ['ingreso', 'Otro ingreso', 'Un ingreso que no es venta.', 'RC'],
      ['cobro_pedido', 'Pago de un pedido', 'El cliente paga lo que debía.', 'RC'], ['aporte_capital', 'Aporte de capital', 'Un socio pone plata en la empresa.', 'RC'],
      ['venta_feria', 'Venta en feria', 'Venta de contado en una feria o evento.', 'VE'],
      ['traslado_tesoreria', 'Consignación o traslado', 'Plata que pasa de una caja o banco a otro.', 'TR'],
      ['sobrante_caja', 'Sobrante de caja', 'Al contar la caja hay más plata de la registrada.', 'AJ'],
      ['faltante_caja', 'Faltante de caja', 'Al contar la caja hay menos plata de la registrada.', 'AJ'],
      ['compra', 'Compra a proveedor', 'Lo comprado entra al inventario o al gasto y se le debe al proveedor.', 'CO'],
      ['pago_compra', 'Pago de una compra', 'Se le paga al proveedor lo que se le debía.', 'CE'],
    ].map(([codigo, nombre, descripcion, tipo_comprobante], i) => ({ codigo, nombre, descripcion, tipo_comprobante, orden: (i + 1) * 10 })),
    reglas_contables: [
      regla(1, 'gasto', 10, 'debito', 'categoria'), regla(2, 'gasto', 20, 'credito', 'tesoreria'),
      regla(3, 'ingreso', 10, 'debito', 'tesoreria'), regla(4, 'ingreso', 20, 'credito', 'categoria'),
      regla(5, 'cobro_pedido', 10, 'debito', 'tesoreria'), regla(6, 'cobro_pedido', 20, 'credito', 'fija', '130505', true),
      regla(7, 'aporte_capital', 10, 'debito', 'tesoreria'), regla(8, 'aporte_capital', 20, 'credito', 'fija', '310505', true),
      regla(9, 'venta_feria', 10, 'debito', 'tesoreria'), regla(10, 'venta_feria', 20, 'credito', 'producto_ingreso'),
      regla(11, 'traslado_tesoreria', 10, 'debito', 'tesoreria', null, false, 'entra'), regla(12, 'traslado_tesoreria', 20, 'credito', 'tesoreria', null, false, 'sale'),
      regla(13, 'sobrante_caja', 10, 'debito', 'tesoreria'), regla(14, 'sobrante_caja', 20, 'credito', 'fija', '429505'),
      regla(15, 'faltante_caja', 10, 'debito', 'fija', '539595'), regla(16, 'faltante_caja', 20, 'credito', 'tesoreria'),
      regla(17, 'compra', 10, 'debito', 'insumo_inventario', null, false, 'insumo'), regla(18, 'compra', 20, 'debito', 'categoria', null, false, 'gasto'),
      regla(19, 'compra', 30, 'credito', 'fija', '220505', true),
      regla(20, 'pago_compra', 10, 'debito', 'fija', '220505', true), regla(21, 'pago_compra', 20, 'credito', 'tesoreria'),
      regla(22, 'compra', 12, 'debito', 'cuenta_del_item', null, false, 'activo'), regla(23, 'compra', 25, 'debito', 'fija', '240810', false, 'iva_descontable'),
      regla(24, 'compra', 27, 'debito', 'fija', '531520', false, 'retencion_asumida'), regla(25, 'compra', 35, 'credito', 'cuenta_del_item', null, true, 'retencion'),
    ],
    traslados_tesoreria: [],
    arqueos_caja: [],
    // --- Compras (fase 3a) ---
    compras: [],
    compra_lineas: [],
    compra_pagos: [],
    // --- Impuestos (fase 3b): cifras sembradas "por confirmar" ---
    ajustes_tributarios: [{ id: 1, regimen_empresa: 'por_definir', iva_descontable: 'por_definir', rut_vigencia_meses: 12, tope_efectivo_uvt: 100 }],
    // En la base se siembra la de 2026; aquí, la del año en curso para que las pruebas no dependan de la fecha.
    uvt: [{ anio: new Date().getFullYear(), valor: 52374, confirmado: false }],
    tarifas_retencion: [
      ['compras', 'declarante', 2.5, 10, '236540'], ['compras', 'no_declarante', 3.5, 10, '236540'],
      ['servicios', 'declarante', 4, 2, '236525'], ['servicios', 'no_declarante', 6, 2, '236525'],
      ['honorarios', 'juridica', 11, null, '236515'], ['honorarios', 'natural', 10, null, '236515'],
    ].map(([concepto, condicion, tarifa, base_min_uvt, codigo], i) => ({ id: i + 1, concepto, condicion, tarifa, base_min_uvt, cuenta_id: idCuenta(codigo), confirmado: false })),
    compra_retenciones: [],
    activos_fijos: [],
    comprobantes: [],
    comprobante_lineas: [],
    cola_contable: [],
    archivos: [],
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
  const escrituras = []
  const control = { fallarSubidas: false }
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
    linea.subtotal = linea.precio_unitario === null ? null : linea.cantidad * linea.precio_unitario
  }
  function recalcular(pedidoId) {
    const p = db.pedidos.find((x) => x.id === pedidoId)
    if (!p) return
    const ls = db.pedido_lineas.filter((l) => l.pedido_id === pedidoId)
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
  // Igual que privado.asentar: periodo abierto, consecutivo por tipo y líneas.
  function asentar(tipo, fecha, descripcion, lineas, extra = {}) {
    const [anio, mes] = fecha.split('-').map(Number)
    let periodo = db.periodos_contables.find((x) => x.anio === anio && x.mes === mes)
    if (periodo?.estado === 'cerrado') throw new Error(`El mes de ${MESES[mes - 1]} de ${anio} está cerrado.`)
    const debitos = lineas.reduce((t, l) => t + (l.debito ?? 0), 0)
    const creditos = lineas.reduce((t, l) => t + (l.credito ?? 0), 0)
    if (debitos !== creditos || debitos <= 0) throw new Error('El comprobante no cuadra: los débitos y los créditos deben sumar lo mismo.')
    if (!periodo) {
      periodo = { id: sigId('periodos_contables'), anio, mes, estado: 'abierto', cerrado_en: null }
      db.periodos_contables.push(periodo)
    }
    const consecutivo = db.tipos_comprobante.find((x) => x.codigo === tipo)
    consecutivo.ultimo_numero += 1
    const c = { id: sigId('comprobantes'), tipo, numero: consecutivo.ultimo_numero, fecha, periodo_id: periodo.id, descripcion, evento: null,
      origen_tabla: null, origen_id: null, reversa_de: null, client_uuid: null, creado_en: ahora(), ...extra }
    db.comprobantes.push(c)
    lineas.forEach((l, i) => db.comprobante_lineas.push({ id: sigId('comprobante_lineas'), comprobante_id: c.id, orden: i + 1,
      tercero_id: null, debito: 0, credito: 0, detalle: null, ...l }))
    return c.id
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
    return asentar('VE', fechaBogota(v.vendido_en), `Venta en feria #${v.evento_id}`,
      [{ cuenta_id: cuentaDeTesoreria(tesoreria).cuenta_id, debito: v.total }, { cuenta_id: producto.cuenta_ingreso_id, credito: v.total }],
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
  }
  // Igual que privado.procesar_cola_item: nunca rechaza la operación; deja el motivo.
  function procesarItem(item) {
    try {
      item.comprobante_id = CONTABILIZAR[item.origen_tabla](db[item.origen_tabla].find((x) => x.id === item.origen_id))
      Object.assign(item, { estado: 'contabilizado', motivo: null })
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
    return procesarItem(item)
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
    const iva = Number(d.iva ?? 0)
    if (iva < 0 || (total > 0 && iva >= total)) throw new Error('El IVA no puede ser igual ni mayor que lo que pagaste.')
    const avisos = t ? avisosSoporte(t.id, d.tipo_soporte || 'otro') : []
    const retenciones = []
    if (a.regimen_empresa === 'ordinario' && total > 0 && t && t.regimen !== 'simple') {
      const uvt = uvtConfirmada(fecha)
      if (uvt === null) {
        avisos.push('falta_uvt')
      } else {
        let revisar = false
        const brutos = new Map()
        for (const l of lineas) {
          const concepto = l.destino === 'gasto' ? (db.categorias_finanzas.find((k) => k.id === l.categoria_id)?.concepto_retencion ?? null) : 'compras'
          if (concepto) brutos.set(concepto, (brutos.get(concepto) ?? 0) + (Number(l.valor) || 0))
        }
        for (const [concepto, bruto] of [...brutos].sort((x, y) => x[0].localeCompare(y[0]))) {
          // La base es lo comprado sin IVA.
          const base = Math.round((bruto - (iva * bruto) / total) * 100) / 100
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
    return { total, iva, iva_descontable: a.iva_descontable === 'si' && iva > 0, retenciones, retencion, a_pagar: total - retencion, avisos,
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
      retenciones: db.compra_retenciones.filter((r) => r.compra_id === c.id)
        .map(({ concepto, base, tarifa, valor, descontada }) => ({ concepto, base, tarifa, valor, descontada })),
      pagado, saldo: c.estado === 'anulada' ? 0 : c.total - c.retenido - pagado, ...comprobante('compras', c.id),
      por_contabilizar: !resultadoCompra(c, false).contabilizada,
      lineas: db.compra_lineas.filter((l) => l.compra_id === c.id).map((l) => ({
        id: l.id, destino: l.destino, insumo_id: l.insumo_id, categoria_id: l.categoria_id,
        nombre: l.destino === 'insumo' ? db.insumos.find((i) => i.id === l.insumo_id)?.nombre
          : l.destino === 'activo' ? l.descripcion : db.categorias_finanzas.find((k) => k.id === l.categoria_id)?.nombre,
        descripcion: l.descripcion, cantidad: l.cantidad, unidad: l.unidad, cantidad_base: l.cantidad_base,
        unidad_base: l.insumo_id ? db.insumos.find((i) => i.id === l.insumo_id)?.unidad_base : null, valor: l.valor, costo_unitario: l.costo_unitario,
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
      pedido_id: null, compra_id: null, client_uuid: null, creado_en: ahora(), ...f }
    db.movimientos_inventario.push(m)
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
  // Igual que el servidor: un día anterior queda al mediodía de Bogotá.
  const mediodia = (fecha) => new Date(`${fecha}T12:00:00-05:00`).toISOString()
  function nuevoPedido(clienteId, lineas, fecha, notas, origen, fechaPedido) {
    const cuando = fechaPedido && fechaPedido < hoy() ? mediodia(fechaPedido) : ahora()
    const p = { id: sigId('pedidos'), cliente_id: clienteId, fecha_pedido: cuando, fecha_solicitada: fecha ?? null, estado: 'recibido',
      notas: notas ?? null, origen, total: 0, precio_pendiente: false }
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
    if (tabla === 'activos_fijos') return veContabilidad() ? filas : []
    if (tabla === 'traslados_tesoreria') return veContabilidad() || puede('finanzas') ? filas : []
    if (tabla === 'arqueos_caja') return veContabilidad() || puede('finanzas') ? filas : puede('ferias') ? filas.filter((a) => a.evento_id !== null) : []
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
      const ruta = decodeURIComponent(url.pathname.replace('/storage/v1/object/sign/comprobantes/', ''))
      const propio = ruta.startsWith(`${cuentas[correoActual].id}/`)
      if (!db.archivos.includes(ruta) || !(propio || perfilActual().rol === 'admin' || veContabilidad() || (veCompras() && (db.compras.some((c) => c.soporte_path === ruta) || db.terceros.some((t) => t.rut_path === ruta))))) return responder({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400)
      return responder({ signedURL: `/object/sign/comprobantes/${ruta}?token=firmado` })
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
        const id = nuevoPedido(args.p_cliente_id, args.p_lineas, args.p_fecha_solicitada, args.p_notas, 'interno', args.p_fecha_pedido)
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
          procesos_por: args.p_procesos_por, nota: args.p_nota }
        db.producciones.push(produccion)
        movimiento({ fecha, tipo: 'produccion', presentacion_id: args.p_presentacion_id, cantidad: args.p_cantidad, produccion_id: produccion.id, client_uuid: args.p_client_uuid })
        const plan = planProduccion(args.p_presentacion_id, args.p_cantidad)
        const descontables = plan.filter((l) => l.motivo === null && l.cantidad > 0)
        for (const l of descontables) movimiento({ fecha, tipo: 'consumo_produccion', insumo_id: l.insumo_id, cantidad: -l.cantidad, produccion_id: produccion.id, motivo: `Producción #${produccion.id}` })
        return responder({ produccion_id: produccion.id, descontados: descontables.length,
          omitidos: plan.filter((l) => l.motivo !== null && !l.motivo.startsWith('proceso')).length, repetido: false })
      }
      // --- Contabilidad ---
      const sinPermiso = (mensaje) => responder({ code: '42501', message: mensaje }, 403)
      const regla = (mensaje) => responder({ code: 'P0001', message: mensaje }, 400)
      if (fn === 'mapa_contable') {
        if (!veContabilidad()) return sinPermiso('No tienes acceso a la contabilidad.')
        return responder({
          categorias: db.categorias_finanzas.map(({ id, nombre, tipo, uso, activo, cuenta_id, concepto_retencion }) => ({ id, nombre, tipo, uso, activo, cuenta_id, concepto_retencion })),
          activos_cuenta_id: db.ajustes_contables[0].cuenta_activos_id,
          metodos_pago: db.metodos_pago.map(({ id, nombre, activo, cuenta_tesoreria_id }) => ({ id, nombre, activo, cuenta_tesoreria_id })),
          productos: db.productos.map(({ id, nombre, activo, cuenta_ingreso_id }) => ({ id, nombre, activo, cuenta_id: cuenta_ingreso_id })),
          inventario: {
            insumos_cuenta_id: db.ajustes_contables[0].cuenta_inventario_insumos_id, empaques_cuenta_id: db.ajustes_contables[0].cuenta_inventario_empaques_id,
            insumos: db.insumos.filter((i) => i.tipo !== 'proceso').sort((a, b) => a.nombre.localeCompare(b.nombre))
              .map(({ id, nombre, tipo, activo, cuenta_inventario_id }) => ({ id, nombre, tipo, activo, cuenta_id: cuenta_inventario_id })),
          },
        })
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
        const t = { id: sigId('traslados_tesoreria'), fecha, origen_id: origen.id, destino_id: destino.id, valor: args.p_valor, nota: args.p_nota?.trim() || null,
          soporte_path: null, client_uuid: args.p_client_uuid, creado_por: cuentas[correoActual].id, creado_en: ahora() }
        db.traslados_tesoreria.push(t)
        const item = encolarTraslado(t)
        // Un traslado sin comprobante dejaría los saldos mal: o entra completo o no entra.
        if (item.estado === 'error') {
          db.traslados_tesoreria = db.traslados_tesoreria.filter((x) => x !== t)
          db.cola_contable = db.cola_contable.filter((i) => i !== item)
          return regla(item.motivo)
        }
        return responder(t.id)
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
        if (db.cola_contable.some((i) => i.estado !== 'contabilizado')) {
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
              numero_soporte: c.numero_soporte, tiene_soporte: c.soporte_path !== null, total: c.total, pagado, saldo: c.total - c.retenido - pagado, estado: c.estado,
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
            proveedor: db.terceros.find((t) => t.id === c?.tercero_id)?.nombre ?? null, cuenta: k ? `${k.codigo} ${k.nombre}` : null }
        }))
      }
      const PARAMETROS = ['guardar_ajustes_tributarios', 'guardar_uvt', 'guardar_tarifa_retencion', 'asignar_concepto_retencion']
      if (PARAMETROS.includes(fn)) {
        if (!puede('contabilidad')) return sinPermiso('No tienes permiso para cambiar la contabilidad.')
        if (fn === 'guardar_ajustes_tributarios') {
          const d = args.p_datos ?? {}
          const a = db.ajustes_tributarios[0]
          Object.assign(a, { regimen_empresa: d.regimen_empresa ?? a.regimen_empresa, iva_descontable: d.iva_descontable ?? a.iva_descontable,
            rut_vigencia_meses: d.rut_vigencia_meses ?? a.rut_vigencia_meses, tope_efectivo_uvt: 'tope_efectivo_uvt' in d ? d.tope_efectivo_uvt : a.tope_efectivo_uvt })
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
              valor: l.valor, costo_unitario: Math.round((l.valor / base) * 10000) / 10000 })
          } else if (l.destino === 'activo') {
            const descripcion = (l.descripcion ?? '').replace(/\s+/g, ' ').trim()
            if (!descripcion) return regla('Escribe qué equipo compraste.')
            lineas.push({ destino: 'activo', insumo_id: null, categoria_id: null, descripcion, cantidad: null, unidad: null, cantidad_base: null,
              valor: l.valor, costo_unitario: null })
          } else {
            const cat = db.categorias_finanzas.find((c) => c.id === l.categoria_id && c.tipo === 'gasto' && c.activo && c.uso === 'libre')
            if (!cat) return regla(`Ítem ${k + 1}: elige en qué se gastó.`)
            lineas.push({ destino: 'gasto', insumo_id: null, categoria_id: cat.id, descripcion: l.descripcion?.trim() || null, cantidad: null, unidad: null,
              cantidad_base: null, valor: l.valor, costo_unitario: null })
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
          avisos: [...imp.avisos, ...(imp.retencion > 0 && !descontada ? ['retencion_no_descontada'] : [])], avisos_resueltos: [], documento_soporte_numero: null }
        const pagar = d.pago ? (d.pago.toda ? c.total - c.retenido : d.pago.valor) : 0
        if (pagar > c.total - c.retenido) return regla('Pagaste más de lo que se le debe al proveedor. Revisa el valor.')
        db.compras.push(c)
        db.terceros.find((t) => t.id === c.tercero_id).es_proveedor = true
        for (const r of imp.retenciones) db.compra_retenciones.push({ id: sigId('compra_retenciones'), compra_id: c.id, ...r, descontada })
        // El IVA de la factura se reparte en proporción; el último renglón lleva el resto.
        let ivaResto = c.iva
        lineas.forEach((l, k) => {
          const ivaLinea = k === lineas.length - 1 ? ivaResto : Math.round((c.iva * l.valor) / total)
          ivaResto -= ivaLinea
          const fila = { id: sigId('compra_lineas'), compra_id: c.id, orden: k + 1, ...l, iva: ivaLinea, costo: l.valor - (c.iva_descontable ? ivaLinea : 0),
            movimiento_inventario_id: null }
          if (l.destino === 'insumo') {
            fila.movimiento_inventario_id = movimiento({ fecha, tipo: 'entrada', insumo_id: l.insumo_id, cantidad: l.cantidad_base, compra_id: c.id, motivo: `Compra #${c.id}` }).id
          }
          db.compra_lineas.push(fila)
          if (l.destino === 'activo') {
            db.activos_fijos.push({ id: sigId('activos_fijos'), descripcion: l.descripcion, fecha_compra: fecha, costo: fila.costo, cuenta_id: null,
              compra_linea_id: fila.id, estado: 'activo' })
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
          return responder({ compra_id: c.id, pagos_anulados: pagos.length, quedaron_en_negativo: [...new Set(negativos)], repetido: false })
        } catch (e) {
          return regla(e.message)
        }
      }
      const CONTABLES = ['procesar_cola_contable', 'asignar_cuenta_contable', 'registrar_aporte_capital', 'registrar_nota_contable', 'reversar_comprobante',
        'cerrar_periodo', 'reabrir_periodo', 'importar_catalogo', 'reiniciar_contabilidad']
      if (CONTABLES.includes(fn)) {
        if (!puede('contabilidad')) return sinPermiso('No tienes permiso para cambiar la contabilidad.')
        try {
          if (fn === 'procesar_cola_contable') return responder(procesarCola())
          if (fn === 'asignar_cuenta_contable') {
            if (args.p_que === 'inventario_insumos' || args.p_que === 'inventario_empaques') {
              db.ajustes_contables[0][args.p_que === 'inventario_insumos' ? 'cuenta_inventario_insumos_id' : 'cuenta_inventario_empaques_id'] = args.p_destino
              return responder(procesarCola())
            }
            if (args.p_que === 'activos') {
              db.ajustes_contables[0].cuenta_activos_id = args.p_destino
              return responder(procesarCola())
            }
            const [tabla, campo] = { categoria: ['categorias_finanzas', 'cuenta_id'], producto: ['productos', 'cuenta_ingreso_id'],
              metodo_pago: ['metodos_pago', 'cuenta_tesoreria_id'], insumo: ['insumos', 'cuenta_inventario_id'] }[args.p_que]
            db[tabla].find((x) => x.id === args.p_id)[campo] = args.p_destino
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
            const periodo = db.periodos_contables.find((x) => x.anio === args.p_anio && x.mes === args.p_mes)
            if (!periodo) return regla('Ese mes no tiene movimientos.')
            if (fn === 'reabrir_periodo') {
              if (perfilActual().rol !== 'admin') return sinPermiso('Solo la administración puede reabrir un mes.')
              Object.assign(periodo, { estado: 'abierto', cerrado_en: null })
            } else {
              if (db.cola_contable.some((i) => i.estado !== 'contabilizado')) return regla('Hay registros por contabilizar. Resuélvelos antes de cerrar el mes.')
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
            Object.assign(db, { comprobantes: [], comprobante_lineas: [], cola_contable: [], periodos_contables: [] })
            db.tipos_comprobante.forEach((t) => { t.ultimo_numero = 0 })
            Object.assign(db.ajustes_contables[0], { fecha_inicio_contable: args.p_fecha, estado: args.p_oficial ? 'oficial' : 'practica' })
            // Igual que privado.hechos_contables: todo lo operativo, en orden de fecha.
            ;[
              ...db.movimientos_financieros.map((m) => [m.fecha, 0, m.id, () => encolar(m)]),
              ...db.evento_ventas.map((v) => [fechaBogota(v.vendido_en), 1, v.id, () => encolarVenta(v)]),
              ...db.traslados_tesoreria.map((t) => [t.fecha, 2, t.id, () => encolarTraslado(t)]),
              ...db.arqueos_caja.map((a) => [a.fecha, 3, a.id, () => encolarArqueo(a)]),
              ...db.compras.filter((c) => c.estado === 'registrada').map((c) => [c.fecha, -2, c.id, () => encolarCompra(c)]),
              ...db.compra_pagos.filter((x) => x.estado === 'registrado').map((x) => [x.fecha, -1, x.id, () => encolarPagoCompra(x)]),
            ].sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1] || a[2] - b[2]).forEach((h) => h[3]())
            return responder({ contabilizados: db.cola_contable.filter((i) => i.estado === 'contabilizado').length,
              con_error: db.cola_contable.filter((i) => i.estado === 'error').length })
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
      'traslados_tesoreria', 'arqueos_caja']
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
          movimiento({ tipo: 'ajuste', presentacion_id: v.presentacion_id, cantidad: v.cantidad, evento_id: v.evento_id, motivo: `Venta anulada en evento #${v.evento_id}: se devuelve al inventario` })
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
      if (perfilActual().rol !== 'admin') {
        if (!lista) return responder({ code: 'P0001', message: `${nombre} no está en la lista de precios de este evento.` }, 400)
        if (lista.precio_unitario !== cuerpo.precio_unitario) {
          return responder({ code: 'P0001', message: `El precio de ${nombre} en el evento cambió (ahora $${lista.precio_unitario.toLocaleString('es-CO')}); revisa esta venta.` }, 400)
        }
      }
      const v = { id: sigId('evento_ventas'), ...cuerpo, total: cuerpo.cantidad * cuerpo.precio_unitario, creado_por: cuentas[correoActual].id }
      db.evento_ventas.push(v)
      encolarVenta(v)
      movimiento({ tipo: 'venta', presentacion_id: v.presentacion_id, cantidad: -v.cantidad, evento_id: v.evento_id, motivo: `Venta en evento #${v.evento_id}` })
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
      for (const f of filas) Object.assign(f, cuerpo)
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
