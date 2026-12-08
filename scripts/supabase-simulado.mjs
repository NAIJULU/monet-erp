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
}

export const USUARIOS = {
  'admin@monet.test': { id: '00000000-0000-0000-0000-00000000000a', perfil: { nombre: 'Dueña Monet', rol: 'admin' } },
  'feria@monet.test': { id: '00000000-0000-0000-0000-0000000000f1', perfil: { nombre: 'Laura Feria', rol: 'operador', perm_ferias: true } },
  'ventas@monet.test': { id: '00000000-0000-0000-0000-0000000000d1', perfil: { nombre: 'Andrés Ventas', rol: 'operador', perm_pedidos: true } },
  'caja@monet.test': { id: '00000000-0000-0000-0000-0000000000a1', perfil: { nombre: 'Sofía Caja', rol: 'operador', perm_finanzas: true } },
  'bodega@monet.test': { id: '00000000-0000-0000-0000-0000000000b1', perfil: { nombre: 'Marta Bodega', rol: 'operador', perm_inventario: true, perm_produccion: true } },
  'pargo@monet.test': { id: '00000000-0000-0000-0000-0000000000c1', perfil: { nombre: 'Compras Pargo Rojo', rol: 'mayorista', cliente_id: 1 } },
  'nuevo@monet.test': { id: '00000000-0000-0000-0000-0000000000e1', perfil: { nombre: '', rol: 'operador', activo: false } },
}

/** Datos iniciales: los mismos de supabase/migrations/…_datos_iniciales.sql */
function datosIniciales() {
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
      i = { id: insumos.length + 1, nombre, tipo, unidad_base: null, stock_minimo: null, activo: true, nota: null }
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
      { id: 1, nombre: 'Envuelto', descripcion: 'Envuelto de helado de arequipe.', activo: true },
      { id: 2, nombre: 'Quesadillo', descripcion: 'Paleta de quesadillo. Costos aproximados.', activo: true },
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
    ].map(([nombre, tipo], i) => ({ id: i + 1, nombre, tipo, activo: true })),
    metodos_pago: ['Efectivo', 'Nequi', 'Daviplata', 'Transferencia', 'Tarjeta', 'Otro'].map((nombre, i) => ({ id: i + 1, nombre, orden: (i + 1) * 10, activo: true })),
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
    } else if (op === 'gte') r = r.filter((f) => String(f[col]) >= valor)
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
  function movimiento(f) {
    const m = { id: sigId('movimientos_inventario'), fecha: hoy(), insumo_id: null, presentacion_id: null, motivo: null, produccion_id: null,
      pedido_id: null, client_uuid: null, creado_en: ahora(), ...f }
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
      if (!db.archivos.includes(ruta) || !(propio || perfilActual().rol === 'admin')) return responder({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400)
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
        perm_pedidos: !!p.pedidos, perm_produccion: !!p.produccion, perm_inventario: !!p.inventario, perm_finanzas: !!p.finanzas, perm_ferias: !!p.ferias } }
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
    if (tabla === 'evento_ventas') {
      if (metodo === 'DELETE') {
        if (perfilActual().rol !== 'admin') return route.fulfill({ status: 204, headers: cors, body: '' })
        const borrar = filtrar(db.evento_ventas, params)
        for (const v of borrar) movimiento({ tipo: 'ajuste', presentacion_id: v.presentacion_id, cantidad: v.cantidad, evento_id: v.evento_id, motivo: `Venta anulada en evento #${v.evento_id}: se devuelve al inventario` })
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
      const tipoOk = (puede('inventario') && ['entrada', 'ajuste', 'merma'].includes(cuerpo.tipo))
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
